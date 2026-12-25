import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStudioAutosaveFingerprint,
  deleteStudioAutosave,
  formatAutosaveTimestamp,
  hasAutosavableStudioContent,
  loadStudioAutosave,
  resetStudioAutosaveForTests,
  sanitizeAutosavedDraft,
  sanitizeAutosavedRecord,
  saveStudioAutosave,
  STUDIO_AUTOSAVE_DB_NAME,
  STUDIO_AUTOSAVE_STORE,
  VideoStudioAutosaveDraft,
} from '../studioAutosave.ts';
import type { DriveFile, TimelineClip } from '../../types/drive.ts';

function makeDriveFile(overrides: Partial<DriveFile> = {}): DriveFile {
  return {
    id: 'img-1',
    name: 'sunset-frame.png',
    mimeType: 'image/png',
    size: '2048',
    modifiedTime: '2026-11-20T12:00:00.000Z',
    parents: ['root'],
    ...overrides,
  };
}

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  const file = overrides.file ?? makeDriveFile();
  return {
    id: 'clip-1',
    assetId: file.id,
    file,
    mediaKind: 'image',
    durationSec: 4.5,
    sourceStartSec: 0,
    sourceDurationSec: 4.5,
    motion: 'zoom-in',
    transition: 'crossfade',
    overlayText: 'Opening Scene',
    overlayPosition: 'lower-third',
    muted: false,
    filterPreset: 'sepia',
    contrast: 1.25,
    brightness: 0.1,
    ...overrides,
  };
}

function makeDraft(
  overrides: Partial<VideoStudioAutosaveDraft> = {}
): VideoStudioAutosaveDraft {
  return {
    clips: [makeClip()],
    composition: {
      aspectRatio: '9:16',
      bgAudioFileId: 'audio-1',
      bgAudioVolume: 0.65,
    },
    bgAudioFile: makeDriveFile({
      id: 'audio-1',
      name: 'score.wav',
      mimeType: 'audio/wav',
    }),
    selectedClipId: 'clip-1',
    playheadSec: 1.5,
    timelineZoom: 150,
    renderSettings: {
      renderPreset: '1080p-high',
      customWidth: 1080,
      customHeight: 1920,
      bitrateMbps: 8,
      fps: 60,
      codec: 'vp9',
      exportFormat: 'mp4',
      activeProfileId: 'profile-vertical',
    },
    ...overrides,
  };
}

test('saves, loads, isolates per user, and deletes Video Studio timeline drafts', async () => {
  resetStudioAutosaveForTests();

  const draftA = makeDraft();
  const draftB = makeDraft({
    clips: [
      makeClip({
        id: 'clip-b',
        overlayText: 'Second User Draft',
        filterPreset: 'grayscale',
      }),
    ],
    selectedClipId: 'clip-b',
    composition: {
      aspectRatio: '1:1',
      bgAudioFileId: '',
      bgAudioVolume: 0.8,
    },
    bgAudioFile: null,
  });

  const savedA = await saveStudioAutosave('user-a', draftA, 1_763_640_000_000);
  await saveStudioAutosave('user-b', draftB, 1_763_640_005_000);

  assert.equal(savedA.userKey, 'user-a');
  assert.equal(savedA.savedAt, 1_763_640_000_000);

  const loadedA = await loadStudioAutosave('user-a');
  const loadedB = await loadStudioAutosave('user-b');
  assert.ok(loadedA);
  assert.ok(loadedB);

  assert.equal(loadedA.clips.length, 1);
  assert.equal(loadedA.clips[0].overlayText, 'Opening Scene');
  assert.equal(loadedA.clips[0].filterPreset, 'sepia');
  assert.equal(loadedA.clips[0].contrast, 1.25);
  assert.equal(loadedA.clips[0].brightness, 0.1);
  assert.equal(loadedA.composition.aspectRatio, '9:16');
  assert.equal(loadedA.bgAudioFile?.name, 'score.wav');
  assert.equal(loadedA.renderSettings.exportFormat, 'mp4');
  assert.equal(loadedA.timelineZoom, 150);

  assert.equal(loadedB.clips[0].overlayText, 'Second User Draft');
  assert.equal(loadedB.composition.aspectRatio, '1:1');
  assert.equal(loadedB.bgAudioFile, null);

  await deleteStudioAutosave('user-a');
  assert.equal(await loadStudioAutosave('user-a'), null);
  assert.ok(await loadStudioAutosave('user-b'));

  resetStudioAutosaveForTests();
});

test('hasAutosavableStudioContent detects empty vs non-empty projects', () => {
  const emptyDraft = makeDraft({
    clips: [],
    composition: {
      aspectRatio: '16:9',
      bgAudioFileId: '',
      bgAudioVolume: 0.7,
    },
    bgAudioFile: null,
  });
  assert.equal(hasAutosavableStudioContent(emptyDraft), false);

  const audioOnlyDraft = makeDraft({
    clips: [],
    composition: {
      aspectRatio: '16:9',
      bgAudioFileId: 'audio-1',
      bgAudioVolume: 0.7,
    },
  });
  assert.equal(hasAutosavableStudioContent(audioOnlyDraft), true);
  assert.equal(hasAutosavableStudioContent(makeDraft()), true);
});

test('buildStudioAutosaveFingerprint ignores playhead ticks and detects project edits', () => {
  const base = makeDraft({ playheadSec: 0.25 });
  const movedPlayhead = makeDraft({ playheadSec: 3.75 });
  assert.equal(
    buildStudioAutosaveFingerprint(base),
    buildStudioAutosaveFingerprint(movedPlayhead)
  );

  const editedFilter = makeDraft({
    clips: [makeClip({ filterPreset: 'vintage' })],
  });
  assert.notEqual(
    buildStudioAutosaveFingerprint(base),
    buildStudioAutosaveFingerprint(editedFilter)
  );

  const editedFormat = makeDraft({
    renderSettings: { ...base.renderSettings, exportFormat: 'webm' },
  });
  assert.notEqual(
    buildStudioAutosaveFingerprint(base),
    buildStudioAutosaveFingerprint(editedFormat)
  );
});

test('sanitizeAutosavedDraft clamps invalid values, deduplicates clip IDs, and drops malformed clips', () => {
  const raw = {
    clips: [
      {
        id: 'dup-clip',
        assetId: 'img-1',
        file: makeDriveFile(),
        mediaKind: 'image',
        durationSec: 9999,
        sourceStartSec: -4,
        sourceDurationSec: 0.1,
        motion: 'unknown-motion',
        transition: 'invalid-transition',
        overlayText: 'Valid caption',
        overlayPosition: 'nowhere',
        muted: 1,
        filterPreset: 'not-a-preset',
        contrast: 99,
        brightness: -99,
      },
      {
        id: 'dup-clip',
        assetId: 'img-2',
        file: makeDriveFile({ id: 'img-2', name: 'second.png' }),
        mediaKind: 'image',
        durationSec: 0.01,
      },
      {
        id: 'broken-clip',
        file: null,
      },
    ],
    composition: {
      aspectRatio: '4:3',
      bgAudioFileId: 'audio-missing',
      bgAudioVolume: 4.5,
    },
    bgAudioFile: makeDriveFile({ id: 'different-audio', mimeType: 'audio/wav' }),
    selectedClipId: 'non-existent',
    playheadSec: 5000,
    timelineZoom: 9999,
    renderSettings: {
      renderPreset: '8k-ultra',
      customWidth: 99999,
      customHeight: 10,
      bitrateMbps: 500,
      fps: 240,
      codec: 'invalid-codec',
      exportFormat: 'avi',
      activeProfileId: 'custom-1',
    },
  };

  const sanitized = sanitizeAutosavedDraft(raw);
  assert.ok(sanitized);
  assert.equal(sanitized.clips.length, 2);
  assert.equal(sanitized.clips[0].durationSec, 300);
  assert.equal(sanitized.clips[0].sourceStartSec, 0);
  assert.equal(sanitized.clips[0].motion, 'zoom-in');
  assert.equal(sanitized.clips[0].transition, 'crossfade');
  assert.equal(sanitized.clips[0].overlayPosition, 'lower-third');
  assert.equal(sanitized.clips[0].filterPreset, 'none');
  assert.equal(sanitized.clips[0].contrast, 2);
  assert.equal(sanitized.clips[0].brightness, -0.3);
  assert.equal(sanitized.clips[1].id, 'dup-clip-1');
  assert.equal(sanitized.clips[1].durationSec, 0.5);

  assert.equal(sanitized.composition.aspectRatio, '16:9');
  assert.equal(sanitized.composition.bgAudioVolume, 1);
  assert.equal(sanitized.bgAudioFile, null);
  assert.equal(sanitized.selectedClipId, 'dup-clip');
  assert.equal(sanitized.playheadSec, 300.5);
  assert.equal(sanitized.timelineZoom, 400);
  assert.equal(sanitized.renderSettings.renderPreset, '720p-web');
  assert.equal(sanitized.renderSettings.exportFormat, 'webm');
  assert.equal(sanitized.renderSettings.codec, 'auto');

  assert.equal(sanitizeAutosavedRecord({ clips: [] }), null);
});

test('uses IndexedDB object store when indexedDB is available', async () => {
  resetStudioAutosaveForTests();

  const backingStore = new Map<string, unknown>();
  const createdStores: string[] = [];

  const originalIndexedDB = (globalThis as { indexedDB?: IDBFactory }).indexedDB;

  const mockIndexedDB = {
    open(name: string) {
      assert.equal(name, STUDIO_AUTOSAVE_DB_NAME);
      const req: Record<string, unknown> = {};
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => createdStores.includes(storeName),
        },
        createObjectStore: (storeName: string) => {
          createdStores.push(storeName);
          return {};
        },
        close: () => {},
        transaction: (storeName: string) => {
          assert.equal(storeName, STUDIO_AUTOSAVE_STORE);
          const tx: Record<string, unknown> = {
            objectStore: () => ({
              put: (value: { userKey: string }) => {
                backingStore.set(value.userKey, value);
                queueMicrotask(() => {
                  (tx.oncomplete as (() => void) | undefined)?.();
                });
                return {};
              },
              get: (key: string) => {
                const getReq: Record<string, unknown> = {};
                queueMicrotask(() => {
                  getReq.result = backingStore.get(key);
                  (getReq.onsuccess as (() => void) | undefined)?.();
                });
                return getReq;
              },
              delete: (key: string) => {
                backingStore.delete(key);
                queueMicrotask(() => {
                  (tx.oncomplete as (() => void) | undefined)?.();
                });
                return {};
              },
            }),
          };
          return tx;
        },
      };

      queueMicrotask(() => {
        req.result = db;
        (req.onupgradeneeded as (() => void) | undefined)?.();
        (req.onsuccess as (() => void) | undefined)?.();
      });
      return req;
    },
  };

  Object.defineProperty(globalThis, 'indexedDB', {
    value: mockIndexedDB,
    configurable: true,
    writable: true,
  });

  try {
    await saveStudioAutosave('idb-user', makeDraft(), 1_763_650_000_000);
    assert.ok(createdStores.includes(STUDIO_AUTOSAVE_STORE));
    assert.ok(backingStore.has('idb-user'));

    const restored = await loadStudioAutosave('idb-user');
    assert.ok(restored);
    assert.equal(restored.userKey, 'idb-user');
    assert.equal(restored.clips[0].overlayText, 'Opening Scene');

    await deleteStudioAutosave('idb-user');
    assert.equal(backingStore.has('idb-user'), false);
    assert.equal(await loadStudioAutosave('idb-user'), null);
  } finally {
    resetStudioAutosaveForTests();
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true,
    });
  }
});

test('formatAutosaveTimestamp formats HH:MM:SS and handles invalid timestamps', () => {
  const formatted = formatAutosaveTimestamp(new Date(2026, 10, 23, 9, 5, 7).getTime());
  assert.equal(formatted, '09:05:07');
  assert.equal(formatAutosaveTimestamp(0), '');
  assert.equal(formatAutosaveTimestamp(Number.NaN), '');
});
