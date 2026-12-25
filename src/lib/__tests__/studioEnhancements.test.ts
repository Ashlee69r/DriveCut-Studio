import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPresetLeaderboard,
  filterVideoExportLogByDateRange,
  mergeVideoExportLogs,
  parseVideoExportLogBackup,
  serializeVideoExportLogBackup,
  VideoExportLogEntry,
} from '../videoExportLog';
import { retryAllFailedRenderJobs, RenderQueueJob } from '../renderQueue';
import {
  deleteStudioProject,
  getStudioProjectsStorageKey,
  loadStudioProjects,
  upsertStudioProject,
} from '../studioProjects';
import {
  buildStudioAutosaveFingerprint,
  sanitizeAutosavedClip,
  sanitizeAutosavedDraft,
  VideoStudioAutosaveDraft,
} from '../studioAutosave';
import {
  BUILT_IN_STUDIO_TEMPLATES,
  normalizeWatermarkConfig,
} from '../studioTemplates';
import {
  buildSubtitleCuesFromClips,
  buildTimelineChapters,
  formatSrtSubtitles,
  formatVttSubtitles,
  formatYouTubeChapters,
} from '../subtitlesAndChapters';
import {
  addSavedDriveSearch,
  fileMatchesMinSize,
  fileMatchesSmartSearch,
  removeSavedDriveSearch,
} from '../savedSearches';
import { DriveFile, TimelineClip } from '../../types/drive';
import { getSafeExternalUrl } from '../format';

function makeFile(id: string, name: string, mimeType: string, size: string): DriveFile {
  return { id, name, mimeType, size };
}

function makeClip(overrides: Partial<TimelineClip> & { id: string; name: string }): TimelineClip {
  const { name, ...rest } = overrides;
  const file = makeFile(overrides.id, name, 'video/mp4', '10485760');
  return {
    assetId: overrides.id,
    file,
    mediaKind: 'video',
    sourceStartSec: 0,
    durationSec: 5,
    sourceDurationSec: 20,
    playbackRate: 1,
    motion: 'static',
    transition: 'cut',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
    filterPreset: 'none',
    contrast: 1,
    brightness: 1,
    ...rest,
  };
}

test('Suite A: filterVideoExportLogByDateRange, buildPresetLeaderboard, and JSON backup roundtrip', () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;
  const entries: VideoExportLogEntry[] = [
    {
      id: 'e1',
      filename: 'recent-fast.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      status: 'success',
      durationSec: 60,
      fileSizeBytes: 24_000_000,
      exportTimeMs: 30_000, // 0.5s/s -> 2x RT
      exportedAt: now - 2 * dayMs,
    },
    {
      id: 'e2',
      filename: 'recent-fail.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      status: 'failed',
      errorMessage: 'WebCodecs encoder error',
      durationSec: 60,
      fileSizeBytes: 0,
      exportTimeMs: 4_000,
      exportedAt: now - 3 * dayMs,
    },
    {
      id: 'e3',
      filename: 'mid-webm.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      status: 'success',
      durationSec: 30,
      fileSizeBytes: 9_000_000,
      exportTimeMs: 30_000, // 1.0s/s -> 1x RT
      exportedAt: now - 15 * dayMs,
    },
    {
      id: 'e4',
      filename: 'old-archive.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      format: 'mp4',
      status: 'success',
      durationSec: 20,
      fileSizeBytes: 50_000_000,
      exportTimeMs: 40_000,
      exportedAt: now - 45 * dayMs,
    },
  ];

  assert.equal(filterVideoExportLogByDateRange(entries, '7d', now).length, 2);
  assert.equal(filterVideoExportLogByDateRange(entries, '30d', now).length, 3);
  assert.equal(filterVideoExportLogByDateRange(entries, 'all', now).length, 4);

  const leaderboard = buildPresetLeaderboard(entries);
  assert.equal(leaderboard.length, 3);
  // Fastest preset (1080p HD at 2.0x RT) ranked first
  assert.equal(leaderboard[0].preset, '1080p HD');
  assert.equal(leaderboard[0].successCount, 1);
  assert.equal(leaderboard[0].failedCount, 1);
  assert.equal(leaderboard[0].failureRatePct, 50);
  assert.equal(leaderboard[0].realtimeSpeedMultiplier, 2);
  assert.ok(leaderboard[0].avgMbPerMin !== null && Math.abs(leaderboard[0].avgMbPerMin - 24_000_000 / (1024 * 1024)) < 0.05);

  // Backup serialize -> parse -> merge dedupes existing IDs
  const json = serializeVideoExportLogBackup(entries, new Date(now));
  const parsed = parseVideoExportLogBackup(json);
  assert.equal(parsed.error, undefined);
  assert.equal(parsed.entries.length, 4);

  const merged = mergeVideoExportLogs(entries.slice(0, 2), parsed.entries);
  assert.equal(merged.length, 4);
  assert.equal(merged[0].id, 'e1');

  const badParsed = parseVideoExportLogBackup('{not valid json');
  assert.ok(badParsed.error);
});

test('Suite B: retryAllFailedRenderJobs retries failed jobs and applies safe 1080p VP8 WebM fallback', () => {
  const failed4kPortrait: RenderQueueJob = {
    id: 'job-fail-1',
    title: '4K Portrait MP4',
    createdAt: 1000,
    status: 'failed',
    progress: 40,
    remainingSeconds: null,
    renderedSec: 4,
    renderedFrames: 120,
    totalFrames: 300,
    preparedClips: 2,
    error: 'WebCodecs H.264 unsupported at 2160x3840',
    snapshot: {
      clips: [makeClip({ id: 'c1', name: 'vertical.mp4', durationSec: 10 })],
      totalDurationSec: 10,
      width: 2160,
      height: 3840,
      fps: 30,
      bitrateBps: 20_000_000,
      exportFormat: 'mp4',
      codec: 'vp9',
      presetLabel: '4K Vertical',
      codecShortLabel: 'H.264',
      dimensionsLabel: '2160×3840',
      hardwareAccelerationEnabled: true,
      bgAudioFile: null,
      bgAudioVolume: 0.5,
      autoUploadToDrive: true,
      destinationFolder: { id: 'root', name: 'My Drive' },
    },
  };

  const completedJob: RenderQueueJob = {
    ...failed4kPortrait,
    id: 'job-done-1',
    status: 'completed',
    progress: 100,
    error: undefined,
  };

  const retriedFallback = retryAllFailedRenderJobs([failed4kPortrait, completedJob], {
    fallbackToSafeWebm: true,
  });

  assert.equal(retriedFallback[0].status, 'queued');
  assert.equal(retriedFallback[0].error, undefined);
  assert.equal(retriedFallback[0].snapshot.exportFormat, 'webm');
  assert.equal(retriedFallback[0].snapshot.codec, 'vp8');
  assert.equal(retriedFallback[0].snapshot.width, 1080);
  assert.equal(retriedFallback[0].snapshot.height, 1920);
  assert.equal(retriedFallback[0].snapshot.hardwareAccelerationEnabled, false);
  assert.equal(retriedFallback[0].snapshot.bitrateBps, 8_000_000);
  assert.equal(retriedFallback[0].autoUploadStatus, 'idle');

  // Completed job remains untouched
  assert.equal(retriedFallback[1].status, 'completed');
});

test('Suite C: project drafts, templates, YouTube chapters, and SRT/VTT caption export', () => {
  const clips: TimelineClip[] = [
    makeClip({ id: 'c1', name: '01_intro_hook.mp4', durationSec: 5, overlayText: 'Welcome to DriveCut' }),
    makeClip({ id: 'c2', name: '02_product_demo.mp4', durationSec: 12.5, overlayText: '' }),
    makeClip({ id: 'c3', name: '03_outro.mp4', durationSec: 4, overlayText: 'Subscribe for More' }),
  ];

  // Chapters
  const chapters = buildTimelineChapters(clips);
  assert.equal(chapters.length, 3);
  assert.equal(chapters[0].timestamp, '00:00');
  assert.equal(chapters[0].title, 'Welcome to DriveCut');
  assert.equal(chapters[1].timestamp, '00:05');
  assert.equal(chapters[1].title, '02 product demo');
  assert.equal(chapters[2].timestamp, '00:17');

  const yt = formatYouTubeChapters(chapters);
  assert.ok(yt.includes('00:00 Welcome to DriveCut'));
  assert.ok(yt.includes('00:17 Subscribe for More'));

  // Subtitles
  const cuesTextOnly = buildSubtitleCuesFromClips(clips, { includeUntextedClips: false });
  assert.equal(cuesTextOnly.length, 2);
  const srt = formatSrtSubtitles(cuesTextOnly);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:05,000'));
  assert.ok(srt.includes('00:00:17,500 --> 00:00:21,500'));

  const vtt = formatVttSubtitles(cuesTextOnly);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:00.000 --> 00:00:05.000'));

  // Project draft upsert & delete
  const { projects: p1, saved } = upsertStudioProject([], {
    name: 'Launch Cut',
    clips,
    aspectRatio: '16:9',
    presetId: '1080p-high',
    exportFormat: 'mp4',
    bgAudioFile: null,
    bgAudioVolume: 0.6,
    audioDuckingEnabled: true,
    audioDuckingLevel: 0.25,
    watermark: normalizeWatermarkConfig({ enabled: true, text: '© Acme', opacity: 5 }),
  });
  assert.equal(p1.length, 1);
  assert.equal(saved.watermark.opacity, 1);
  assert.equal(saved.audioDuckingEnabled, true);
  assert.equal(deleteStudioProject(p1, saved.id).length, 0);

  // Built-in templates exist
  assert.ok(BUILT_IN_STUDIO_TEMPLATES.length >= 4);
});

test('Suite D: saved Drive smart searches matching and CRUD', () => {
  const bigVideo = makeFile('f1', 'drone_4k_reel.mp4', 'video/mp4', String(120 * 1024 * 1024));
  const smallVideo = makeFile('f2', 'clip_small.mp4', 'video/mp4', String(8 * 1024 * 1024));
  const audioFile = makeFile('f3', 'theme_score.mp3', 'audio/mpeg', String(6 * 1024 * 1024));

  assert.equal(fileMatchesMinSize(bigVideo, 50 * 1024 * 1024), true);
  assert.equal(fileMatchesMinSize(smallVideo, 50 * 1024 * 1024), false);

  const list1 = addSavedDriveSearch([], {
    name: 'Big Drone Footage',
    query: 'drone',
    category: 'video',
    minSizeBytes: 50 * 1024 * 1024,
  });
  assert.equal(list1.length, 1);
  assert.equal(fileMatchesSmartSearch(bigVideo, list1[0]), true);
  assert.equal(fileMatchesSmartSearch(smallVideo, list1[0]), false);
  assert.equal(fileMatchesSmartSearch(audioFile, list1[0]), false);

  const list2 = removeSavedDriveSearch(list1, list1[0].id);
  assert.equal(list2.length, 0);
});

test('Regression: studioAutosave preserves playbackRate, ducking, watermark, and activeProjectName', () => {
  const fastClip = makeClip({ id: 'c-fast', name: 'speed.mp4', playbackRate: 1.5 });
  const overFastClip = makeClip({ id: 'c-over', name: 'too_fast.mp4', playbackRate: 9.5 });
  const slowClip = makeClip({ id: 'c-slow', name: 'too_slow.mp4', playbackRate: 0.1 });

  assert.equal(sanitizeAutosavedClip(fastClip)?.playbackRate, 1.5);
  assert.equal(sanitizeAutosavedClip(overFastClip)?.playbackRate, 2);
  assert.equal(sanitizeAutosavedClip(slowClip)?.playbackRate, 0.5);

  const baseDraft: VideoStudioAutosaveDraft = {
    clips: [fastClip],
    composition: {
      aspectRatio: '16:9',
      bgAudioFileId: '',
      bgAudioVolume: 0.65,
    },
    bgAudioFile: null,
    selectedClipId: 'c-fast',
    playheadSec: 1.25,
    timelineZoom: 100,
    renderSettings: {
      renderPreset: '1080p-high',
      customWidth: 1920,
      customHeight: 1080,
      bitrateMbps: 8,
      fps: 30,
      codec: 'auto',
      exportFormat: 'mp4',
      activeProfileId: '',
    },
    audioDuckingEnabled: true,
    audioDuckingLevel: 0.99, // should clamp to 0.8
    watermark: {
      enabled: true,
      text: '  Brand Studio  ',
      position: 'top-left',
      opacity: 2, // should clamp to 1
      size: 'md',
    },
    activeProjectName: '  Q4 Launch Cut  ',
  };

  const sanitized = sanitizeAutosavedDraft(baseDraft);
  assert.ok(sanitized);
  assert.equal(sanitized.clips[0].playbackRate, 1.5);
  assert.equal(sanitized.audioDuckingEnabled, true);
  assert.equal(sanitized.audioDuckingLevel, 0.8);
  assert.equal(sanitized.watermark?.enabled, true);
  assert.equal(sanitized.watermark?.position, 'top-left');
  assert.equal(sanitized.watermark?.opacity, 1);
  assert.equal(sanitized.activeProjectName, 'Q4 Launch Cut');

  const fp1 = buildStudioAutosaveFingerprint(baseDraft);
  const fp2 = buildStudioAutosaveFingerprint({
    ...baseDraft,
    watermark: { ...baseDraft.watermark!, enabled: false },
  });
  assert.notEqual(fp1, fp2);
});

test('Regression: loadStudioProjects sanitizes corrupt and out-of-range clip fields', () => {
  const storageMap = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return storageMap.size;
    },
    clear() {
      storageMap.clear();
    },
    getItem(key: string) {
      return storageMap.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(storageMap.keys())[index] ?? null;
    },
    removeItem(key: string) {
      storageMap.delete(key);
    },
    setItem(key: string, value: string) {
      storageMap.set(key, value);
    },
  };

  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });

  try {
    const userKey = 'test-user-sanitize';
    const payload = [
      {
        id: 'proj-corrupt',
        name: 'Recovered Project',
        createdAt: 1000,
        updatedAt: 2000,
        aspectRatio: '16:9',
        presetId: '1080p-high',
        exportFormat: 'mp4',
        bgAudioFile: null,
        bgAudioVolume: 0.5,
        audioDuckingEnabled: true,
        audioDuckingLevel: 0.3,
        clips: [
          {
            ...makeClip({ id: 'c1', name: 'valid.mp4' }),
            durationSec: -10,
            playbackRate: 5,
          },
          {
            id: 'broken-clip-no-file',
            durationSec: 5,
          },
        ],
      },
    ];
    mockStorage.setItem(getStudioProjectsStorageKey(userKey), JSON.stringify(payload));

    const loaded = loadStudioProjects(userKey);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].clips.length, 1);
    assert.equal(loaded[0].clips[0].durationSec, 0.5);
    assert.equal(loaded[0].clips[0].playbackRate, 2);
  } finally {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', originalDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
});

test('Regression: multi-line overlayText normalizes to single-line YouTube chapter markers', () => {
  const clips: TimelineClip[] = [
    makeClip({
      id: 'c-multi',
      name: 'intro.mp4',
      durationSec: 6,
      overlayText: 'Chapter One\r\nDeep   Dive\nOverview',
    }),
  ];

  const chapters = buildTimelineChapters(clips);
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].title, 'Chapter One Deep Dive Overview');

  const yt = formatYouTubeChapters(chapters);
  assert.equal(yt, '00:00 Chapter One Deep Dive Overview');

  const cues = buildSubtitleCuesFromClips(clips, { includeUntextedClips: false });
  assert.equal(cues.length, 1);
  assert.ok(formatSrtSubtitles(cues).includes('00:00:00,000 --> 00:00:06,000'));
  assert.ok(formatVttSubtitles(cues).includes('00:00:00.000 --> 00:00:06.000'));
});

test('Security: getSafeExternalUrl allows http/https and blocks dangerous protocols', () => {
  assert.equal(
    getSafeExternalUrl('https://drive.google.com/file/d/abc123/view'),
    'https://drive.google.com/file/d/abc123/view'
  );
  assert.equal(
    getSafeExternalUrl('  http://example.com/clip?id=1  '),
    'http://example.com/clip?id=1'
  );
  assert.equal(getSafeExternalUrl('javascript:alert(1)'), null);
  assert.equal(getSafeExternalUrl('JAVASCRIPT:void(0)'), null);
  assert.equal(getSafeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(getSafeExternalUrl('vbscript:msgbox(1)'), null);
  assert.equal(getSafeExternalUrl('file:///etc/passwd'), null);
  assert.equal(getSafeExternalUrl(''), null);
  assert.equal(getSafeExternalUrl('   '), null);
  assert.equal(getSafeExternalUrl('not-a-valid-url'), null);
  assert.equal(getSafeExternalUrl(null), null);
  assert.equal(getSafeExternalUrl(undefined), null);
});


