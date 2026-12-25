import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMediaThumbnailCache,
  computeCoverCropRect,
  computeRepresentativeVideoSeekTime,
  getThumbnailCacheKey,
  isThumbnailEligible,
  loadThumbnailPreviewPreference,
  saveThumbnailPreviewPreference,
  THUMBNAIL_PREVIEW_STORAGE_KEY,
} from '../mediaThumbnails.ts';
import { DriveFile } from '../../types/drive.ts';

function makeFile(overrides: Partial<DriveFile>): DriveFile {
  return {
    id: 'file-1',
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    ...overrides,
  };
}

test('isThumbnailEligible returns true for images, videos, and media shortcuts, and false for audio/folders/docs', () => {
  clearMediaThumbnailCache();
  assert.equal(isThumbnailEligible(makeFile({ mimeType: 'video/mp4' })), true);
  assert.equal(isThumbnailEligible(makeFile({ mimeType: 'image/png' })), true);
  assert.equal(
    isThumbnailEligible(
      makeFile({
        mimeType: 'application/vnd.google-apps.shortcut',
        shortcutDetails: {
          targetId: 'target-img',
          targetMimeType: 'image/jpeg',
        },
      })
    ),
    true
  );

  assert.equal(isThumbnailEligible(makeFile({ mimeType: 'audio/mpeg' })), false);
  assert.equal(
    isThumbnailEligible(makeFile({ mimeType: 'application/vnd.google-apps.folder' })),
    false
  );
  assert.equal(isThumbnailEligible(makeFile({ mimeType: 'application/pdf' })), false);
});

test('getThumbnailCacheKey incorporates effective file id and modifiedTime', () => {
  const shortcut = makeFile({
    id: 'shortcut-1',
    mimeType: 'application/vnd.google-apps.shortcut',
    modifiedTime: '2026-05-01T10:00:00Z',
    shortcutDetails: { targetId: 'real-99', targetMimeType: 'video/mp4' },
  });
  assert.equal(getThumbnailCacheKey(shortcut), 'real-99::2026-05-01T10:00:00Z');
});

test('computeCoverCropRect computes centered cover crops for wide, tall, and matching aspect ratios', () => {
  const wide = computeCoverCropRect(2000, 500, 320, 180);
  assert.equal(wide.sy, 0);
  assert.equal(wide.sh, 500);
  assert.ok(Math.abs(wide.sw - 500 * (320 / 180)) < 1e-4);
  assert.ok(Math.abs(wide.sx - (2000 - wide.sw) / 2) < 1e-4);

  const tall = computeCoverCropRect(600, 1200, 320, 180);
  assert.equal(tall.sx, 0);
  assert.equal(tall.sw, 600);
  assert.ok(Math.abs(tall.sh - 600 / (320 / 180)) < 1e-4);
  assert.ok(Math.abs(tall.sy - (1200 - tall.sh) / 2) < 1e-4);

  const matching = computeCoverCropRect(1920, 1080, 320, 180);
  assert.deepEqual(matching, { sx: 0, sy: 0, sw: 1920, sh: 1080 });
});

test('computeRepresentativeVideoSeekTime picks safe seek offsets across clip durations', () => {
  assert.equal(computeRepresentativeVideoSeekTime(0), 0);
  assert.equal(computeRepresentativeVideoSeekTime(Number.NaN), 0);
  assert.equal(computeRepresentativeVideoSeekTime(0.1), 0);
  assert.equal(computeRepresentativeVideoSeekTime(4), 0.6);
  assert.equal(computeRepresentativeVideoSeekTime(30), 1.5);
  assert.equal(computeRepresentativeVideoSeekTime(0.5), 0.1);
  assert.equal(computeRepresentativeVideoSeekTime(0.2), 0.1);
});

test('loadThumbnailPreviewPreference defaults to true and persists false/true cleanly', () => {
  const map = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };

  assert.equal(loadThumbnailPreviewPreference(mockStorage), true);

  saveThumbnailPreviewPreference(false, mockStorage);
  assert.equal(map.get(THUMBNAIL_PREVIEW_STORAGE_KEY), 'false');
  assert.equal(loadThumbnailPreviewPreference(mockStorage), false);

  saveThumbnailPreviewPreference(true, mockStorage);
  assert.equal(map.get(THUMBNAIL_PREVIEW_STORAGE_KEY), 'true');
  assert.equal(loadThumbnailPreviewPreference(mockStorage), true);
});
