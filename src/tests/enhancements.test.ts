import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearOfflineSyncQueue,
  enqueueOfflineMutation,
  executeOfflineMetadataSync,
  isOfflineMetadataDirty,
  loadOfflineSyncQueue,
  setOfflineMetadataDirty,
} from '../lib/offlineSync';
import {
  buildUploadFingerprint,
  findMatchingUploadSession,
  loadPendingUploadSessions,
  removePendingUploadSession,
  upsertPendingUploadSession,
} from '../lib/uploadRecovery';
import { findDuplicateFiles } from '../lib/duplicateFinder';
import {
  buildCloudSyncPayload,
  mergeCloudSyncPayloads,
  parseCloudSyncPayload,
} from '../lib/cloudSync';
import {
  amplitudeToDb,
  buildCompositeClipsWaveformAnalysis,
  buildTimelineRulerTicks,
  buildTimelineWaveformAnalysis,
  clampTimelineZoom,
  computeClipReorderTarget,
  computeClipStereoMeterReading,
  computeTimelineSnapToleranceSec,
  createAddClipCommand,
  createClearTimelineCommand,
  createCommandHistory,
  createDuplicateClipCommand,
  createRemoveClipCommand,
  createReorderClipCommand,
  createTimelineHistory,
  createUpdateClipCommand,
  createUpdateCompositionCommand,
  executeTimelineCommand,
  findClipTrimSnapMatch,
  findPlayheadSnapMatch,
  loadTimelineSnapEnabled,
  normalizeWaveformPeaks,
  patchTimelineClipWithoutHistory,
  pushTimelineHistory,
  redoTimelineCommand,
  redoTimelineHistory,
  reorderTimelineClips,
  saveTimelineSnapEnabled,
  undoTimelineCommand,
  undoTimelineHistory,
  updateStereoMeterPeakHold,
} from '../lib/timelineHistory';
import {
  ACTIVITY_ACTION_LABELS,
  buildActivityLogCsv,
  createActivityEntry,
} from '../lib/activityLog';
import {
  getCachedHierarchyChildren,
  resetMemoryDriveCacheForTests,
  syncDriveHierarchy,
} from '../lib/driveCache';
import {
  AVC_CODEC_CANDIDATES,
  AAC_CODEC,
  checkWebCodecsMp4Support,
  encodeTimelineToMp4WebCodecs,
  selectAvcCandidatesForDimensions,
  selectSupportedAvcCodec,
  toEvenDimensions,
} from '../lib/mp4Export';
import { resolveVideoStudioShortcutAction } from '../lib/keyboardShortcuts';
import { DriveFile, TimelineClip } from '../types/drive';

function installMockLocalStorage(): Map<string, string> {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
      clear: () => {
        store.clear();
      },
    },
  });
  return store;
}

test('offlineSync coalesces queued mutations, persists per-user, and replays on reconnection', async () => {
  installMockLocalStorage();
  clearOfflineSyncQueue('user-a');

  enqueueOfflineMutation('user-a', {
    type: 'star',
    fileId: 'f1',
    fileName: 'clip.mp4',
    starred: true,
  });
  enqueueOfflineMutation('user-a', {
    type: 'star',
    fileId: 'f1',
    fileName: 'clip.mp4',
    starred: false,
  });
  enqueueOfflineMutation('user-a', {
    type: 'rename',
    fileId: 'f2',
    previousName: 'draft.mp4',
    fileName: 'final-v1.mp4',
  });
  enqueueOfflineMutation('user-a', {
    type: 'rename',
    fileId: 'f2',
    previousName: 'final-v1.mp4',
    fileName: 'final-v2.mp4',
  });

  const queue = loadOfflineSyncQueue('user-a');
  assert.equal(queue.length, 2);
  assert.equal(queue.find((q) => q.fileId === 'f1')?.starred, false);
  assert.equal(queue.find((q) => q.fileId === 'f2')?.previousName, 'draft.mp4');
  assert.equal(queue.find((q) => q.fileId === 'f2')?.fileName, 'final-v2.mp4');

  setOfflineMetadataDirty('user-a', true);
  assert.equal(isOfflineMetadataDirty('user-a'), true);

  const applied: string[] = [];
  const res = await executeOfflineMetadataSync({
    userKey: 'user-a',
    applyStar: async (id, starred) => {
      applied.push(`star:${id}:${starred}`);
    },
    applyRename: async (id, name) => {
      applied.push(`rename:${id}:${name}`);
    },
  });

  assert.equal(res.synced.length, 2);
  assert.equal(res.remaining.length, 0);
  assert.deepEqual(applied, ['star:f1:false', 'rename:f2:final-v2.mp4']);
  assert.equal(loadOfflineSyncQueue('user-a').length, 0);

  setOfflineMetadataDirty('user-a', false);
  assert.equal(isOfflineMetadataDirty('user-a'), false);
});

test('activityLog supports offline-sync action label and CSV export serialization', () => {
  assert.equal(ACTIVITY_ACTION_LABELS['offline-sync'], 'Offline Sync');
  const entry = createActivityEntry({
    action: 'offline-sync',
    itemName: 'Offline Queue (2 edits)',
    details: 'Synced 2 offline metadata edits · refreshed 4 folders',
    status: 'success',
  });
  const csv = buildActivityLogCsv([entry]);
  assert.ok(csv.includes('Offline Sync'));
  assert.ok(csv.includes('Offline Queue (2 edits)'));
});

test('uploadRecovery stores, matches, and cleans up resumable session fingerprints', () => {
  installMockLocalStorage();
  const fp = buildUploadFingerprint({
    name: 'render.mp4',
    size: 10_485_760,
    lastModified: 1700000,
  });

  upsertPendingUploadSession('u1', {
    id: 'task-1',
    fingerprint: fp,
    fileName: 'render.mp4',
    fileSize: 10_485_760,
    mimeType: 'video/mp4',
    targetFolderId: 'root',
    targetFolderName: 'My Drive',
    sessionUri: 'https://www.googleapis.com/upload/drive/v3/session-abc',
    bytesUploaded: 2_621_440,
  });

  assert.equal(loadPendingUploadSessions('u1').length, 1);
  const found = findMatchingUploadSession('u1', {
    name: 'render.mp4',
    size: 10_485_760,
    lastModified: 1700000,
  });
  assert.ok(found);
  assert.equal(found.sessionUri, 'https://www.googleapis.com/upload/drive/v3/session-abc');

  removePendingUploadSession('u1', fp);
  assert.equal(loadPendingUploadSessions('u1').length, 0);
});

test('findDuplicateFiles groups non-folder copies by normalized name, size, and mimeType', () => {
  const sample: DriveFile[] = [
    {
      id: 'd1',
      name: 'intro.mp4',
      mimeType: 'video/mp4',
      size: '5000',
      modifiedTime: '2026-10-01T10:00:00Z',
    },
    {
      id: 'd2',
      name: 'intro.mp4',
      mimeType: 'video/mp4',
      size: '5000',
      modifiedTime: '2026-10-02T10:00:00Z',
    },
    {
      id: 'folder-1',
      name: 'Media',
      mimeType: 'application/vnd.google-apps.folder',
    },
    {
      id: 'folder-2',
      name: 'Media',
      mimeType: 'application/vnd.google-apps.folder',
    },
    {
      id: 'unique-1',
      name: 'other.jpg',
      mimeType: 'image/jpeg',
      size: '1200',
    },
  ];

  const report = findDuplicateFiles(sample);
  assert.equal(report.groups.length, 1);
  assert.equal(report.totalDuplicateFiles, 1);
  assert.equal(report.totalReclaimableBytes, 5000);
  assert.equal(report.groups[0].files[0].id, 'd1');
  assert.equal(report.groups[0].files[1].id, 'd2');
});

test('cloudSync builds, parses, and merges Folder Labels and Media Bank across devices', () => {
  const local = buildCloudSyncPayload(
    {
      labels: [{ id: 'lbl-1', name: 'Priority', color: '#2563EB' }],
      taggedFolders: {
        'fld-a': {
          folderId: 'fld-a',
          folderName: 'Client A',
          section: 'my-drive',
          labelIds: ['lbl-1'],
          updatedAt: 200,
        },
      },
    },
    [{ id: 'm1', name: 'a.mp4', mimeType: 'video/mp4' }],
    200
  );

  const remoteParsed = parseCloudSyncPayload({
    version: 1,
    updatedAt: 150,
    folderTags: {
      labels: [{ id: 'lbl-2', name: 'Archive', color: '#059669' }],
      taggedFolders: {
        'fld-b': {
          folderId: 'fld-b',
          folderName: 'Archive 2025',
          section: 'shared-with-me',
          labelIds: ['lbl-2'],
          updatedAt: 150,
        },
      },
    },
    mediaBankFiles: [{ id: 'm2', name: 'b.jpg', mimeType: 'image/jpeg' }],
  });
  assert.ok(remoteParsed);

  const merged = mergeCloudSyncPayloads(local, remoteParsed);
  assert.equal(merged.folderTags.labels.length, 2);
  assert.ok(merged.folderTags.taggedFolders['fld-a']);
  assert.ok(merged.folderTags.taggedFolders['fld-b']);
  assert.equal(merged.mediaBankFiles.length, 2);
});

test('timelineHistory supports push, undo, redo, drag reordering, and waveform normalization', () => {
  const makeClip = (id: string): TimelineClip => ({
    id,
    assetId: id,
    file: { id, name: `${id}.mp4`, mimeType: 'video/mp4' },
    mediaKind: 'video',
    durationSec: 4,
    sourceStartSec: 0,
    sourceDurationSec: 4,
    motion: 'static',
    transition: 'cut',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
  });

  const c1 = makeClip('c1');
  const c2 = makeClip('c2');
  const c3 = makeClip('c3');

  let state = createTimelineHistory([c1, c2]);
  state = pushTimelineHistory(state, [c1, c2, c3]);
  assert.equal(state.present.length, 3);

  const reordered = reorderTimelineClips(state.present, 2, 0);
  state = pushTimelineHistory(state, reordered);
  assert.deepEqual(
    state.present.map((c) => c.id),
    ['c3', 'c1', 'c2']
  );

  state = undoTimelineHistory(state);
  assert.deepEqual(
    state.present.map((c) => c.id),
    ['c1', 'c2', 'c3']
  );

  state = redoTimelineHistory(state);
  assert.deepEqual(
    state.present.map((c) => c.id),
    ['c3', 'c1', 'c2']
  );

  const peaks = normalizeWaveformPeaks(new Float32Array([0.1, -0.5, 1.0, -0.25]), 16);
  assert.equal(peaks.length, 16);
  assert.ok(peaks.every((p) => p >= 0.08 && p <= 1));
});

test('syncDriveHierarchy crawls discovered Shared Drives and reports live progress', async () => {
  resetMemoryDriveCacheForTests();
  const progressEvents: Array<{ pagesLoaded: number; filesCollected: number; currentScope?: string }> = [];

  const result = await syncDriveHierarchy({
    userKey: 'sync-user',
    listSharedDrives: async () => [{ id: 'sd-1', name: 'Production Team Drive' }],
    listFilesPage: async ({ driveId, query }) => {
      if (driveId === 'sd-1') {
        return {
          files: [
            {
              id: 'sd-folder-1',
              name: 'Season 01',
              mimeType: 'application/vnd.google-apps.folder',
              parents: ['sd-1'],
              driveId: 'sd-1',
            },
          ],
        };
      }
      if (query.includes("'root' in parents")) {
        return {
          files: [
            {
              id: 'my-root-folder',
              name: 'Rushes',
              mimeType: 'application/vnd.google-apps.folder',
              parents: ['root'],
            },
          ],
        };
      }
      return { files: [] };
    },
    onProgress: (p) => progressEvents.push(p),
  });

  assert.ok(result.syncedFolders >= 2);
  assert.ok(progressEvents.some((e) => e.currentScope === 'Production Team Drive'));

  const sdChildren = await getCachedHierarchyChildren('sync-user', 'sd-1', 'sd-1');
  assert.ok(sdChildren && sdChildren.some((f) => f.id === 'sd-folder-1'));
});

test('mp4Export enforces even YUV420p dimensions and selects resolution-aware H.264/AAC profiles', () => {
  assert.deepEqual(toEvenDimensions(1921, 1081), { width: 1920, height: 1080 });
  assert.deepEqual(toEvenDimensions(855, 480), { width: 854, height: 480 });
  assert.deepEqual(toEvenDimensions(8, 10), { width: 16, height: 16 });
  assert.ok(AVC_CODEC_CANDIDATES.includes('avc1.42001f'));
  assert.ok(AVC_CODEC_CANDIDATES.includes('avc1.4d002a'));
  assert.equal(selectAvcCandidatesForDimensions(1280, 720)[0], 'avc1.42001f');
  assert.equal(selectAvcCandidatesForDimensions(1920, 1080)[0], 'avc1.4d002a');
  assert.equal(selectAvcCandidatesForDimensions(3840, 2160)[0], 'avc1.640033');
  assert.equal(AAC_CODEC, 'mp4a.40.2');
});

test('encodeTimelineToMp4WebCodecs encodes frames and muxes an MP4 ISO BMFF blob via mp4-muxer', async () => {
  const origVideoEncoder = globalThis.VideoEncoder;
  const origVideoFrame = globalThis.VideoFrame;
  const origEncodedVideoChunk = globalThis.EncodedVideoChunk;

  let closedFrameCount = 0;
  const drawnTimestamps: number[] = [];

  class MockEncodedVideoChunk {
    type: 'key' | 'delta';
    timestamp: number;
    duration: number | null;
    byteLength: number;
    private payload: Uint8Array;
    constructor(init: {
      type: 'key' | 'delta';
      timestamp: number;
      duration?: number;
      data: Uint8Array;
    }) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration ?? null;
      this.payload = init.data;
      this.byteLength = init.data.byteLength;
    }
    copyTo(dest: ArrayBuffer | ArrayBufferView) {
      const view =
        dest instanceof ArrayBuffer
          ? new Uint8Array(dest)
          : new Uint8Array(dest.buffer, dest.byteOffset, dest.byteLength);
      view.set(this.payload);
    }
  }

  class MockVideoFrame {
    timestamp: number;
    duration: number | null;
    constructor(_source: unknown, init: { timestamp: number; duration?: number }) {
      this.timestamp = init.timestamp;
      this.duration = init.duration ?? null;
    }
    close() {
      closedFrameCount += 1;
    }
  }

  class MockVideoEncoder {
    encodeQueueSize = 0;
    private outputCb: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
    private configuredCodec = 'avc1.4d002a';

    static async isConfigSupported(config: { codec: string }) {
      return { supported: config.codec === 'avc1.4d002a' };
    }

    constructor(init: {
      output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
    }) {
      this.outputCb = init.output;
    }

    configure(config: { codec: string }) {
      this.configuredCodec = config.codec;
    }

    encode(frame: MockVideoFrame, options?: { keyFrame?: boolean }) {
      const samplePayload = new Uint8Array([0, 0, 0, 4, 0x65, 0x88, 0x80, 0x20]);
      const fakeChunk = new MockEncodedVideoChunk({
        type: options?.keyFrame ? 'key' : 'delta',
        timestamp: frame.timestamp,
        duration: frame.duration ?? 33_333,
        data: samplePayload,
      }) as unknown as EncodedVideoChunk;

      const meta: EncodedVideoChunkMetadata = options?.keyFrame
        ? {
            decoderConfig: {
              codec: this.configuredCodec,
              codedWidth: 1920,
              codedHeight: 1080,
              description: new Uint8Array([
                1, 0x4d, 0, 0x2a, 0xff, 0xe1, 0, 4, 0x67, 0x4d, 0, 0x2a, 1, 0, 2,
                0x68, 0xee,
              ]),
            },
          }
        : {};

      this.outputCb(fakeChunk, meta);
    }

    async flush() {}
    close() {}
  }

  Object.defineProperty(globalThis, 'EncodedVideoChunk', {
    configurable: true,
    value: MockEncodedVideoChunk,
  });
  Object.defineProperty(globalThis, 'VideoEncoder', {
    configurable: true,
    value: MockVideoEncoder,
  });
  Object.defineProperty(globalThis, 'VideoFrame', {
    configurable: true,
    value: MockVideoFrame,
  });

  try {
    const stages: string[] = [];
    const res = await encodeTimelineToMp4WebCodecs({
      canvas: {} as HTMLCanvasElement,
      width: 1921,
      height: 1080,
      fps: 24,
      bitrateBps: 8_000_000,
      totalDurationSec: 0.25,
      drawFrame: (t) => drawnTimestamps.push(t),
      onProgress: () => {},
      onStage: (s) => stages.push(s),
    });

    assert.ok(res);
    assert.equal(res.avcCodec, 'avc1.4d002a');
    assert.equal(res.blob.type, 'video/mp4');
    assert.equal(drawnTimestamps.length, 6);
    assert.equal(closedFrameCount, 6);
    assert.deepEqual(stages, ['rendering', 'finalizing']);

    const bytes = new Uint8Array(await res.blob.arrayBuffer());
    assert.ok(bytes.byteLength > 64);
    const ftypTag = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    assert.equal(ftypTag, 'ftyp');
  } finally {
    Object.defineProperty(globalThis, 'EncodedVideoChunk', {
      configurable: true,
      value: origEncodedVideoChunk,
    });
    Object.defineProperty(globalThis, 'VideoEncoder', {
      configurable: true,
      value: origVideoEncoder,
    });
    Object.defineProperty(globalThis, 'VideoFrame', {
      configurable: true,
      value: origVideoFrame,
    });
  }
});

test('selectSupportedAvcCodec and checkWebCodecsMp4Support honor hardwareAccelerationEnabled toggle', async () => {
  const origVideoEncoder = globalThis.VideoEncoder;
  const origVideoFrame = globalThis.VideoFrame;

  const probedModes: Array<HardwareAcceleration | undefined> = [];

  class ProbeVideoFrame {}
  class ProbeVideoEncoder {
    static async isConfigSupported(config: {
      codec: string;
      hardwareAcceleration?: HardwareAcceleration;
    }) {
      probedModes.push(config.hardwareAcceleration);
      return {
        supported: config.codec === 'avc1.4d002a',
      };
    }
  }

  Object.defineProperty(globalThis, 'VideoEncoder', {
    configurable: true,
    value: ProbeVideoEncoder,
  });
  Object.defineProperty(globalThis, 'VideoFrame', {
    configurable: true,
    value: ProbeVideoFrame,
  });

  try {
    const hwMatch = await selectSupportedAvcCodec(
      1920,
      1080,
      8_000_000,
      30,
      true
    );
    assert.ok(hwMatch);
    assert.equal(hwMatch.hardwareAcceleration, 'prefer-hardware');
    assert.equal(probedModes[0], 'prefer-hardware');

    probedModes.length = 0;
    const swMatch = await selectSupportedAvcCodec(
      1920,
      1080,
      8_000_000,
      30,
      false
    );
    assert.ok(swMatch);
    assert.equal(swMatch.hardwareAcceleration, 'prefer-software');
    assert.equal(probedModes[0], 'prefer-software');
    assert.equal(probedModes.includes('prefer-hardware'), false);

    const hwSummary = await checkWebCodecsMp4Support(
      1920,
      1080,
      8_000_000,
      30,
      true
    );
    assert.equal(hwSummary.hardwareAcceleration, 'prefer-hardware');

    const swSummary = await checkWebCodecsMp4Support(
      1920,
      1080,
      8_000_000,
      30,
      false
    );
    assert.equal(swSummary.hardwareAcceleration, 'prefer-software');
  } finally {
    Object.defineProperty(globalThis, 'VideoEncoder', {
      configurable: true,
      value: origVideoEncoder,
    });
    Object.defineProperty(globalThis, 'VideoFrame', {
      configurable: true,
      value: origVideoFrame,
    });
  }
});

test('buildTimelineWaveformAnalysis identifies audio peaks, contiguous silence segments, volume scaling, and looping', () => {
  // 4 seconds at 100 Hz:
  // [0..1s) loud peak burst (~0.95)
  // [1..2.5s) true silence (0)
  // [2.5..4s) moderate signal (~0.45)
  const sampleRate = 100;
  const samples = new Float32Array(400);
  for (let i = 0; i < 100; i += 1) {
    samples[i] = i % 2 === 0 ? 0.95 : -0.92;
  }
  for (let i = 250; i < 400; i += 1) {
    samples[i] = i % 2 === 0 ? 0.45 : -0.45;
  }

  const analysis = buildTimelineWaveformAnalysis({
    samples,
    sampleRate,
    totalDurationSec: 4,
    volume: 0.5,
    bucketCount: 32,
    loopAudio: false,
  });

  assert.equal(analysis.peaks.length, 32);
  assert.ok(analysis.peakBucketCount >= 6);
  assert.ok(analysis.silentPercent >= 30 && analysis.silentPercent <= 45);
  assert.ok(analysis.silenceSegments.length >= 1);
  assert.ok(analysis.silenceSegments[0].startSec >= 0.9 && analysis.silenceSegments[0].startSec <= 1.2);
  assert.ok(analysis.silenceSegments[0].endSec >= 2.3 && analysis.silenceSegments[0].endSec <= 2.6);
  // Volume 0.5 halves un-normalized raw scaled levels
  assert.ok(analysis.scaledLevels[0] <= 0.5 && analysis.scaledLevels[0] >= 0.45);

  // Looping 2s audio over 6s timeline repeats the pattern cleanly
  const shortSamples = new Float32Array(200);
  for (let i = 0; i < 100; i += 1) shortSamples[i] = 0.8;
  const looped = buildTimelineWaveformAnalysis({
    samples: shortSamples,
    sampleRate,
    totalDurationSec: 6,
    bucketCount: 24,
    loopAudio: true,
  });
  assert.equal(looped.silenceSegments.length, 3);

  // Empty audio sample buffer yields 100% silence with zero peaks
  const empty = buildTimelineWaveformAnalysis({
    samples: new Float32Array(0),
    sampleRate: 44100,
    totalDurationSec: 5,
    bucketCount: 16,
  });
  assert.equal(empty.silentPercent, 100);
  assert.equal(empty.peakBucketCount, 0);
  assert.ok(empty.peaks.every((p) => p === 0));
  assert.deepEqual(empty.silenceSegments, [{ startSec: 0, endSec: 5 }]);
  assert.deepEqual(empty.peakMarkers, []);
});

test('buildCompositeClipsWaveformAnalysis analyzes multiple imported clips with trim offsets, mutes, and peak markers', () => {
  const sampleRate = 100;
  // Clip A: [0..1s] quiet (0.1), [1..3s] loud peak (0.96)
  const clipASamples = new Float32Array(300);
  for (let i = 0; i < 100; i += 1) clipASamples[i] = 0.1;
  for (let i = 100; i < 300; i += 1) clipASamples[i] = 0.96;

  // Clip B: [0..2s] loud audio that will be muted on timeline
  const clipBSamples = new Float32Array(200);
  clipBSamples.fill(0.9);

  // Clip C: [0..2s] moderate tone (0.5)
  const clipCSamples = new Float32Array(200);
  clipCSamples.fill(0.5);

  const analysis = buildCompositeClipsWaveformAnalysis({
    clipSegments: [
      {
        startSec: 0,
        endSec: 2,
        sourceStartSec: 1, // skips [0..1s] quiet intro -> [0..2s] timeline is loud!
        muted: false,
        samples: clipASamples,
        sampleRate,
      },
      {
        startSec: 2,
        endSec: 4,
        sourceStartSec: 0,
        muted: true, // muted segment -> detected as silence on timeline!
        samples: clipBSamples,
        sampleRate,
      },
      {
        startSec: 4,
        endSec: 6,
        sourceStartSec: 0,
        muted: false,
        samples: clipCSamples,
        sampleRate,
      },
    ],
    totalDurationSec: 6,
    bucketCount: 48,
  });

  assert.equal(analysis.peaks.length, 48);
  assert.ok(analysis.peakMarkers.length >= 1);
  assert.ok(analysis.peakMarkers[0].timeSec < 2.0);
  assert.ok(
    analysis.silenceSegments.some(
      (seg) => seg.startSec >= 1.8 && seg.endSec <= 4.2 && seg.endSec - seg.startSec >= 1.5
    )
  );
  assert.ok(analysis.silentPercent >= 25 && analysis.silentPercent <= 45);
});

test('clampTimelineZoom and buildTimelineRulerTicks refine ruler granularity across zoom levels', () => {
  assert.equal(clampTimelineZoom(12), 50);
  assert.equal(clampTimelineZoom(999), 400);
  assert.equal(clampTimelineZoom(Number.NaN), 100);
  assert.equal(clampTimelineZoom(225.4), 225);

  const zoomedOut = buildTimelineRulerTicks(8, 50); // effective 16s
  const normal = buildTimelineRulerTicks(8, 100); // effective 8s
  const zoomedIn = buildTimelineRulerTicks(8, 400); // effective 2s -> 0.2s ticks!

  assert.equal(zoomedOut.stepSec, 1);
  assert.equal(normal.stepSec, 1);
  assert.equal(zoomedIn.stepSec, 0.2);
  assert.ok(zoomedIn.ticks.length > normal.ticks.length);
  assert.equal(zoomedIn.ticks[0].timeSec, 0);
  assert.equal(zoomedIn.ticks[0].isMajor, true);
  assert.equal(buildTimelineRulerTicks(0, 100).ticks.length, 0);
});

test('timeline snapping aligns playhead to clip cut boundaries and clip trim edges to playhead or sibling clips', () => {
  const tolDefault = computeTimelineSnapToleranceSec(10, 100);
  const tolZoomedIn = computeTimelineSnapToleranceSec(10, 400);
  assert.ok(tolZoomedIn <= tolDefault);

  const playheadMatch = findPlayheadSnapMatch({
    rawTimeSec: 3.92,
    clipSegments: [
      { startSec: 0, endSec: 4 },
      { startSec: 4, endSec: 8 },
    ],
    toleranceSec: 0.2,
  });
  assert.ok(playheadMatch);
  assert.equal(playheadMatch.snappedSec, 4);
  assert.equal(playheadMatch.candidate.label, 'Cut #1 / #2');

  const noMatch = findPlayheadSnapMatch({
    rawTimeSec: 2.0,
    clipSegments: [
      { startSec: 0, endSec: 4 },
      { startSec: 4, endSec: 8 },
    ],
    toleranceSec: 0.2,
  });
  assert.equal(noMatch, null);

  // Clip #2 [start=4.0] trimmed near playhead at 6.5s -> snaps duration to 2.5s
  const trimToPlayhead = findClipTrimSnapMatch({
    clipStartSec: 4,
    rawDurationSec: 2.41,
    minDurationSec: 0.5,
    maxDurationSec: 30,
    playheadSec: 6.5,
    otherClips: [{ durationSec: 4, label: '#1' }],
    toleranceSec: 0.2,
  });
  assert.ok(trimToPlayhead);
  assert.equal(trimToPlayhead.snappedDurationSec, 2.5);
  assert.equal(trimToPlayhead.guideTimeSec, 6.5);
  assert.equal(trimToPlayhead.candidate.kind, 'playhead');

  // Trim near sibling clip #1 duration (4.0s) when playhead is elsewhere -> snaps to match #1
  const trimToSibling = findClipTrimSnapMatch({
    clipStartSec: 4,
    rawDurationSec: 3.91,
    minDurationSec: 0.5,
    maxDurationSec: 30,
    playheadSec: 1.0,
    otherClips: [{ durationSec: 4, label: '#1' }],
    toleranceSec: 0.2,
  });
  assert.ok(trimToSibling);
  assert.equal(trimToSibling.snappedDurationSec, 4);
  assert.equal(trimToSibling.candidate.kind, 'clip-duration');
  assert.equal(trimToSibling.candidate.label, 'Match #1');

  // Magnetic adjacent-clip seam docking target calculations
  assert.equal(
    computeClipReorderTarget({ fromIndex: 0, targetIndex: 2, side: 'left', clipCount: 3 }),
    1
  );
  assert.equal(
    computeClipReorderTarget({ fromIndex: 0, targetIndex: 2, side: 'right', clipCount: 3 }),
    2
  );
  assert.equal(
    computeClipReorderTarget({ fromIndex: 2, targetIndex: 0, side: 'left', clipCount: 3 }),
    0
  );
  assert.equal(
    computeClipReorderTarget({ fromIndex: 2, targetIndex: 0, side: 'right', clipCount: 3 }),
    1
  );
  // Adjacent seam right where dragged clip already sits is a no-op
  assert.equal(
    computeClipReorderTarget({ fromIndex: 0, targetIndex: 1, side: 'left', clipCount: 3 }),
    0
  );

  // Snap preference defaults true cleanly in non-DOM/node environments
  assert.equal(loadTimelineSnapEnabled('unit-user'), true);
  saveTimelineSnapEnabled('unit-user', false);
});

test('Timeline Command Pattern executes, undoes, redoes, and coalesces add/duplicate/reorder/update/remove actions', () => {
  const makeClip = (id: string, name: string): TimelineClip => ({
    id,
    assetId: id,
    file: { id, name, mimeType: 'image/png' },
    mediaKind: 'image',
    durationSec: 4,
    sourceStartSec: 0,
    sourceDurationSec: 4,
    motion: 'zoom-in',
    transition: 'crossfade',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
  });

  const c1 = makeClip('c1', 'intro.png');
  const c2 = makeClip('c2', 'outro.png');
  const c1Copy = makeClip('c1-copy', 'intro.png');

  let state = createCommandHistory();
  state = executeTimelineCommand(state, createAddClipCommand(c1));
  state = executeTimelineCommand(state, createAddClipCommand(c2));
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c1', 'c2']
  );
  assert.equal(state.undoStack.length, 2);

  // Duplicate c1 right after index 0
  state = executeTimelineCommand(state, createDuplicateClipCommand(c1Copy, 1));
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c1', 'c1-copy', 'c2']
  );

  // Reorder c2 from index 2 to 0
  state = executeTimelineCommand(state, createReorderClipCommand(2, 0, 'outro.png'));
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c2', 'c1', 'c1-copy']
  );

  // Update c2 duration twice within coalesce window -> merges into single Undo step reverting back to 4s
  const cmdDur1 = {
    ...createUpdateClipCommand('c2', { durationSec: 4 }, { durationSec: 6 }, 'Adjust duration'),
    timestamp: 1000,
  };
  const cmdDur2 = {
    ...createUpdateClipCommand('c2', { durationSec: 6 }, { durationSec: 8 }, 'Adjust duration'),
    timestamp: 1200,
  };
  state = executeTimelineCommand(state, cmdDur1, { coalesceWindowMs: 450 });
  state = executeTimelineCommand(state, cmdDur2, { coalesceWindowMs: 450 });
  assert.equal(state.clips[0].durationSec, 8);

  // Remove middle clip c1 (index 1)
  state = executeTimelineCommand(state, createRemoveClipCommand(state.clips[1], 1));
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c2', 'c1-copy']
  );

  // Undo Remove restores c1 at exact original index 1
  state = undoTimelineCommand(state);
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c2', 'c1', 'c1-copy']
  );
  assert.equal(state.redoStack.length, 1);

  // Undo coalesced duration update reverts directly from 8s back to initial 4s
  state = undoTimelineCommand(state);
  assert.equal(state.clips[0].durationSec, 4);

  // Undo Reorder returns ['c1', 'c1-copy', 'c2']
  state = undoTimelineCommand(state);
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c1', 'c1-copy', 'c2']
  );

  // Redo Reorder and Redo duration update
  state = redoTimelineCommand(state);
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c2', 'c1', 'c1-copy']
  );
  state = redoTimelineCommand(state);
  assert.equal(state.clips[0].durationSec, 8);

  // New execute clears redoStack cleanly
  state = undoTimelineCommand(state);
  assert.equal(state.redoStack.length, 2);
  state = executeTimelineCommand(
    state,
    createUpdateClipCommand('c1', { motion: 'zoom-in' }, { motion: 'pan-left' })
  );
  assert.equal(state.redoStack.length, 0);

  // Async metadata patch does not create spurious undo entry
  const prevLen = state.undoStack.length;
  state = patchTimelineClipWithoutHistory(state, 'c1', { sourceDurationSec: 12 });
  assert.equal(state.undoStack.length, prevLen);
  assert.equal(state.clips.find((c) => c.id === 'c1')?.sourceDurationSec, 12);
});

test('Timeline Command Pattern tracks composition settings (aspect ratio, bg audio, coalesced volume) and clear-timeline actions', () => {
  const makeClip = (id: string, name: string): TimelineClip => ({
    id,
    assetId: id,
    file: { id, name, mimeType: 'image/png' },
    mediaKind: 'image',
    durationSec: 4,
    sourceStartSec: 0,
    sourceDurationSec: 4,
    motion: 'zoom-in',
    transition: 'crossfade',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
  });

  let state = createCommandHistory([makeClip('c1', 'a.png'), makeClip('c2', 'b.png')]);
  assert.equal(state.composition.aspectRatio, '16:9');
  assert.equal(state.composition.bgAudioFileId, '');
  assert.equal(state.composition.bgAudioVolume, 0.6);

  // Aspect ratio change
  state = executeTimelineCommand(
    state,
    createUpdateCompositionCommand(
      { aspectRatio: '16:9' },
      { aspectRatio: '9:16' },
      'Set aspect ratio (Vertical 9:16)'
    )
  );
  assert.equal(state.composition.aspectRatio, '9:16');

  // Background audio track selection
  state = executeTimelineCommand(
    state,
    createUpdateCompositionCommand(
      { bgAudioFileId: '' },
      { bgAudioFileId: 'audio-track-1' },
      'Set background audio (theme.mp3)'
    )
  );
  assert.equal(state.composition.bgAudioFileId, 'audio-track-1');

  // Coalesced background audio volume drag (0.6 -> 0.4 -> 0.25 within 450ms)
  state = executeTimelineCommand(
    state,
    {
      ...createUpdateCompositionCommand(
        { bgAudioVolume: 0.6 },
        { bgAudioVolume: 0.4 },
        'Set background volume (40%)'
      ),
      timestamp: 2000,
    },
    { coalesceWindowMs: 450 }
  );
  state = executeTimelineCommand(
    state,
    {
      ...createUpdateCompositionCommand(
        { bgAudioVolume: 0.4 },
        { bgAudioVolume: 0.25 },
        'Set background volume (25%)'
      ),
      timestamp: 2250,
    },
    { coalesceWindowMs: 450 }
  );
  assert.equal(state.composition.bgAudioVolume, 0.25);
  assert.equal(state.undoStack.length, 3);

  // Clear timeline in one command
  state = executeTimelineCommand(state, createClearTimelineCommand(state.clips));
  assert.equal(state.clips.length, 0);
  assert.equal(state.undoStack.length, 4);

  // Undo Clear restores both clips and preserves composition settings
  state = undoTimelineCommand(state);
  assert.deepEqual(
    state.clips.map((c) => c.id),
    ['c1', 'c2']
  );
  assert.equal(state.composition.aspectRatio, '9:16');
  assert.equal(state.composition.bgAudioVolume, 0.25);

  // Undo coalesced volume reverts straight back to 0.6
  state = undoTimelineCommand(state);
  assert.equal(state.composition.bgAudioVolume, 0.6);

  // Undo background audio & aspect ratio
  state = undoTimelineCommand(state);
  assert.equal(state.composition.bgAudioFileId, '');
  state = undoTimelineCommand(state);
  assert.equal(state.composition.aspectRatio, '16:9');
  assert.equal(state.undoStack.length, 0);
  assert.equal(state.redoStack.length, 4);

  // Redo all 4 steps
  state = redoTimelineCommand(state);
  assert.equal(state.composition.aspectRatio, '9:16');
  state = redoTimelineCommand(state);
  assert.equal(state.composition.bgAudioFileId, 'audio-track-1');
  state = redoTimelineCommand(state);
  assert.equal(state.composition.bgAudioVolume, 0.25);
  state = redoTimelineCommand(state);
  assert.equal(state.clips.length, 0);
});

test('findDuplicateFiles flags identical hashes across renames and cross-scans Trash and My Drive', () => {
  const sample: DriveFile[] = [
    {
      id: 'hash-active-original',
      name: 'master_cut.mp4',
      mimeType: 'video/mp4',
      size: '10000',
      sha256Checksum: 'deadbeef00112233',
      modifiedTime: '2026-11-01T10:00:00Z',
      trashed: false,
    },
    {
      id: 'hash-trashed-renamed',
      name: 'final_export_copy.mp4',
      mimeType: 'video/mp4',
      size: '10000',
      sha256Checksum: 'deadbeef00112233',
      modifiedTime: '2026-10-15T10:00:00Z',
      trashed: true,
    },
    {
      id: 'name-active',
      name: 'client-brief.pdf',
      mimeType: 'application/pdf',
      size: '4000',
      md5Checksum: 'aaaa1111',
      modifiedTime: '2026-11-02T10:00:00Z',
      trashed: false,
    },
    {
      id: 'name-trashed',
      name: 'client-brief (1).pdf',
      mimeType: 'application/pdf',
      size: '4200',
      md5Checksum: 'bbbb2222',
      modifiedTime: '2026-11-03T10:00:00Z',
      trashed: true,
    },
  ];

  const report = findDuplicateFiles(sample, { includeTrashed: true });
  assert.equal(report.groups.length, 2);
  assert.equal(report.hashMatchGroupCount, 1);
  assert.equal(report.nameMatchGroupCount, 1);
  assert.equal(report.totalDuplicateFiles, 2);
  assert.equal(report.totalReclaimableBytes, 14200);

  // Hash group prioritizes active non-trashed copy as index 0 even when trashed copy is older
  const hashGroup = report.groups.find((g) => g.matchReason === 'hash');
  assert.ok(hashGroup);
  assert.equal(hashGroup.files[0].id, 'hash-active-original');
  assert.equal(hashGroup.files[1].id, 'hash-trashed-renamed');
  assert.equal(hashGroup.hasTrashedFiles, true);
  assert.equal(hashGroup.hasActiveFiles, true);

  // Excluding Trash leaves no cross-Trash pairs
  const activeOnly = findDuplicateFiles(sample, { includeTrashed: false });
  assert.equal(activeOnly.groups.length, 0);
});

test('computeClipStereoMeterReading measures independent L/R peaks, dBFS levels, mute gating, and peak-hold decay', () => {
  assert.equal(amplitudeToDb(0), -60);
  assert.equal(amplitudeToDb(1), 0);
  assert.ok(Math.abs(amplitudeToDb(0.5) - -6) < 0.15);

  const sampleRate = 1000;
  // 2.0s stereo buffer:
  // [0..1s] Left = 0.96 (clipping), Right = 0.25
  // [1..2s] Left = 0.10, Right = 0.84
  const left = new Float32Array(2000);
  const right = new Float32Array(2000);
  for (let i = 0; i < 1000; i += 1) {
    left[i] = 0.96;
    right[i] = 0.25;
  }
  for (let i = 1000; i < 2000; i += 1) {
    left[i] = 0.1;
    right[i] = 0.84;
  }

  // Inside first second (clip spans timeline 2.0..4.0 with sourceStartSec=0)
  const r1 = computeClipStereoMeterReading({
    leftSamples: left,
    rightSamples: right,
    sampleRate,
    sourceStartSec: 0,
    clipStartSec: 2,
    clipEndSec: 4,
    playheadSec: 2.4,
    muted: false,
  });
  assert.equal(r1.isActive, true);
  assert.equal(r1.isClipping, true);
  assert.ok(r1.leftPeak >= 0.95);
  assert.ok(Math.abs(r1.rightPeak - 0.25) < 0.01);
  assert.ok(r1.leftDb > r1.rightDb);

  // Inside second half of clip (timeline 3.5s -> source 1.5s)
  const r2 = computeClipStereoMeterReading({
    leftSamples: left,
    rightSamples: right,
    sampleRate,
    sourceStartSec: 0,
    clipStartSec: 2,
    clipEndSec: 4,
    playheadSec: 3.5,
    muted: false,
    volume: 0.5,
  });
  assert.equal(r2.isActive, true);
  assert.equal(r2.isClipping, false);
  assert.ok(Math.abs(r2.leftPeak - 0.05) < 0.01);
  assert.ok(Math.abs(r2.rightPeak - 0.42) < 0.01);

  // Muted clip zeroes meter even when playhead is inside clip
  const mutedReading = computeClipStereoMeterReading({
    leftSamples: left,
    rightSamples: right,
    sampleRate,
    sourceStartSec: 0,
    clipStartSec: 2,
    clipEndSec: 4,
    playheadSec: 2.4,
    muted: true,
  });
  assert.equal(mutedReading.isActive, false);
  assert.equal(mutedReading.leftPeak, 0);
  assert.equal(mutedReading.rightPeak, 0);
  assert.equal(mutedReading.leftDb, -60);

  // Playhead outside clip bounds reads inactive
  const outsideReading = computeClipStereoMeterReading({
    leftSamples: left,
    rightSamples: right,
    sampleRate,
    sourceStartSec: 0,
    clipStartSec: 2,
    clipEndSec: 4,
    playheadSec: 1.5,
    muted: false,
  });
  assert.equal(outsideReading.isActive, false);

  // Peak-hold decays smoothly when signal drops
  const decayed = updateStereoMeterPeakHold(
    { left: 0.96, right: 0.5 },
    { leftPeak: 0.1, rightPeak: 0.6 },
    0.2,
    0.75
  );
  assert.ok(Math.abs(decayed.left - 0.81) < 0.01);
  assert.equal(decayed.right, 0.6);
});

test('resolveVideoStudioShortcutAction maps +/= and - keys to timeline horizontal zoom actions and s to snap toggle', () => {
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: '=' }, null),
    { type: 'studio-zoom-in' }
  );
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: '+' }, null),
    { type: 'studio-zoom-in' }
  );
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: '-' }, null),
    { type: 'studio-zoom-out' }
  );
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: 's', code: 'KeyS' }, null),
    { type: 'studio-toggle-snap' }
  );
});

test('timeline snapping aligns playhead and clip trim edges to audio markers while prioritizing clip cuts and playhead', () => {
  const audioSnap = findPlayheadSnapMatch({
    rawTimeSec: 2.38,
    clipSegments: [
      { startSec: 0, endSec: 4 },
      { startSec: 4, endSec: 8 },
    ],
    extraMarkers: [{ timeSec: 2.45, label: 'Peak 00:02.5' }],
    toleranceSec: 0.2,
  });
  assert.ok(audioSnap);
  assert.equal(audioSnap.snappedSec, 2.45);
  assert.equal(audioSnap.candidate.kind, 'audio-marker');

  // When both a clip cut boundary (4.0s) and an audio peak (3.99s) are within tolerance, cut boundary wins priority
  const cutPrioritySnap = findPlayheadSnapMatch({
    rawTimeSec: 3.99,
    clipSegments: [
      { startSec: 0, endSec: 4 },
      { startSec: 4, endSec: 8 },
    ],
    extraMarkers: [{ timeSec: 3.99, label: 'Peak 00:04.0' }],
    toleranceSec: 0.2,
  });
  assert.ok(cutPrioritySnap);
  assert.equal(cutPrioritySnap.snappedSec, 4);
  assert.equal(cutPrioritySnap.candidate.kind, 'clip-boundary');

  // Clip #2 [start=4.0] trimmed near audio peak at 5.75s snaps duration to 1.75s
  const trimAudioSnap = findClipTrimSnapMatch({
    clipStartSec: 4,
    rawDurationSec: 1.68,
    minDurationSec: 0.5,
    maxDurationSec: 30,
    playheadSec: 0,
    otherClips: [{ durationSec: 4, label: '#1' }],
    extraMarkers: [{ timeSec: 5.75, label: 'Peak 00:05.8' }],
    toleranceSec: 0.2,
  });
  assert.ok(trimAudioSnap);
  assert.equal(trimAudioSnap.snappedDurationSec, 1.75);
  assert.equal(trimAudioSnap.candidate.kind, 'audio-marker');
});






