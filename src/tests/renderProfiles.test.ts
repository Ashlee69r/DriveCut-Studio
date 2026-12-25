import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampBitrateMbps,
  clampDimension,
  clampFps,
  deleteRenderProfile,
  estimateExportBytesForBitrate,
  formatRenderProfileSummary,
  getDefaultRenderProfile,
  inferAspectRatioFromDimensions,
  loadRenderProfiles,
  QUICK_RESOLUTION_PRESETS,
  resolveRecorderMimeType,
  saveRenderProfiles,
  setDefaultRenderProfile,
  upsertRenderProfile,
  validateRenderProfileDraft,
} from '../lib/renderProfiles';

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

test('clamping enforces even dimensions, valid bitrate, and valid FPS bounds', () => {
  assert.equal(clampDimension(1921), 1922);
  assert.equal(clampDimension(80), 160);
  assert.equal(clampDimension(5000), 3840);
  assert.equal(clampDimension(Number.NaN, 1280), 1280);

  assert.equal(clampBitrateMbps(0.1), 0.25);
  assert.equal(clampBitrateMbps(12.345), 12.35);
  assert.equal(clampBitrateMbps(120), 50);

  assert.equal(clampFps(5), 12);
  assert.equal(clampFps(59.6), 60);
  assert.equal(clampFps(90), 60);
});

test('upsertRenderProfile creates, updates case-insensitively by name, and deleteRenderProfile removes profiles', () => {
  const { profiles: afterAdd, saved } = upsertRenderProfile([], {
    name: 'YouTube 1080p60',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    bitrateMbps: 12,
    fps: 60,
    codec: 'vp9',
  });

  assert.equal(afterAdd.length, 1);
  assert.equal(saved.name, 'YouTube 1080p60');
  assert.equal(saved.width, 1920);
  assert.equal(saved.bitrateMbps, 12);
  assert.equal(saved.fps, 60);
  assert.equal(saved.codec, 'vp9');

  const { profiles: afterUpdate, saved: updated } = upsertRenderProfile(afterAdd, {
    name: 'youtube 1080p60',
    aspectRatio: '16:9',
    width: 2560,
    height: 1440,
    bitrateMbps: 18,
    fps: 60,
    codec: 'h264',
  });

  assert.equal(afterUpdate.length, 1);
  assert.equal(updated.id, saved.id);
  assert.equal(updated.width, 2560);
  assert.equal(updated.codec, 'h264');

  const afterDelete = deleteRenderProfile(afterUpdate, updated.id);
  assert.equal(afterDelete.length, 0);
});

test('loadRenderProfiles and saveRenderProfiles isolate per user and recover from corrupt JSON', () => {
  const store = installMockLocalStorage();

  const { profiles } = upsertRenderProfile([], {
    name: 'Vertical Reels',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    bitrateMbps: 10,
    fps: 60,
    codec: 'vp9',
  });
  saveRenderProfiles('alice@example.com', profiles);

  assert.equal(loadRenderProfiles('alice@example.com').length, 1);
  assert.equal(loadRenderProfiles('bob@example.com').length, 0);
  assert.equal(loadRenderProfiles('alice@example.com')[0].name, 'Vertical Reels');

  store.set('drivecut_render_profiles_v1_corrupt', '{not-valid-json');
  assert.deepEqual(loadRenderProfiles('corrupt'), []);
});

test('resolveRecorderMimeType selects first supported candidate or falls back to video/webm', () => {
  assert.equal(
    resolveRecorderMimeType('vp9', (mime) => mime === 'video/webm;codecs=vp9'),
    'video/webm;codecs=vp9'
  );
  assert.equal(
    resolveRecorderMimeType('h264', (mime) => mime === 'video/webm;codecs=h264,opus'),
    'video/webm;codecs=h264,opus'
  );
  assert.equal(
    resolveRecorderMimeType('vp8', () => false),
    'video/webm'
  );
});

test('estimateExportBytesForBitrate calculates byte size accurately from duration and bitrate', () => {
  // 8 Mbps for 10 seconds = 10 MB = 10,000,000 bytes
  assert.equal(estimateExportBytesForBitrate(10, 8_000_000), 10_000_000);
  assert.equal(estimateExportBytesForBitrate(0, 8_000_000), 0);
  assert.equal(estimateExportBytesForBitrate(10, 0), 0);
});

test('inferAspectRatioFromDimensions, validateRenderProfileDraft, and formatRenderProfileSummary support Settings custom presets', () => {
  assert.equal(inferAspectRatioFromDimensions(3840, 2160), '16:9');
  assert.equal(inferAspectRatioFromDimensions(1080, 1920), '9:16');
  assert.equal(inferAspectRatioFromDimensions(1080, 1080), '1:1');
  assert.ok(QUICK_RESOLUTION_PRESETS.some((p) => p.width === 3840 && p.height === 2160));

  assert.match(
    validateRenderProfileDraft({
      name: '   ',
      width: 1920,
      height: 1080,
      bitrateMbps: 12,
      fps: 30,
    }) || '',
    /preset name/i
  );
  assert.match(
    validateRenderProfileDraft({
      name: 'Too Wide',
      width: 5000,
      height: 1080,
      bitrateMbps: 12,
      fps: 30,
    }) || '',
    /Width/i
  );
  assert.match(
    validateRenderProfileDraft({
      name: 'Too Fast Bitrate',
      width: 1920,
      height: 1080,
      bitrateMbps: 80,
      fps: 30,
    }) || '',
    /Bitrate/i
  );
  assert.equal(
    validateRenderProfileDraft({
      name: 'Valid 4K',
      width: 3840,
      height: 2160,
      bitrateMbps: 24,
      fps: 60,
    }),
    null
  );

  const summary = formatRenderProfileSummary({
    id: 'p1',
    name: '4K Cinema',
    aspectRatio: '16:9',
    width: 3840,
    height: 2160,
    bitrateMbps: 24,
    fps: 60,
    codec: 'auto',
    exportFormat: 'mp4',
    updatedAt: 1,
  });
  assert.equal(summary, '3840×2160 · 24 Mbps · 60 fps · MP4 (Auto)');
});

test('setDefaultRenderProfile enforces a single default preset and persists across reloads', () => {
  installMockLocalStorage();
  const { profiles: p1, saved: first } = upsertRenderProfile([], {
    name: 'Preset A',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    bitrateMbps: 10,
    fps: 30,
    codec: 'auto',
  });
  const { profiles: p2, saved: second } = upsertRenderProfile(p1, {
    name: 'Preset B',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    bitrateMbps: 14,
    fps: 60,
    codec: 'vp9',
    exportFormat: 'mp4',
  });

  const withDefaultA = setDefaultRenderProfile(p2, first.id);
  assert.equal(getDefaultRenderProfile(withDefaultA)?.id, first.id);

  const withDefaultB = setDefaultRenderProfile(withDefaultA, second.id);
  assert.equal(getDefaultRenderProfile(withDefaultB)?.id, second.id);
  assert.equal(withDefaultB.filter((p) => p.isDefault).length, 1);

  saveRenderProfiles('default-tester', withDefaultB);
  const reloaded = loadRenderProfiles('default-tester');
  assert.equal(getDefaultRenderProfile(reloaded)?.id, second.id);

  const cleared = setDefaultRenderProfile(reloaded, null);
  assert.equal(getDefaultRenderProfile(cleared), null);
});
