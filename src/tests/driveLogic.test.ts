import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLDER_MIME,
  SHORTCUT_MIME,
  formatBytes,
  getEffectiveFileId,
  getMediaKind,
} from '../lib/format.ts';
import type { DriveFile } from '../types/drive.ts';

function makeDriveFile(overrides: Partial<DriveFile> = {}): DriveFile {
  return {
    id: 'file-123',
    name: 'example.mp4',
    mimeType: 'video/mp4',
    ...overrides,
  };
}

test('getEffectiveFileId resolves regular files, folders, and shortcuts', () => {
  const regularFile = makeDriveFile({ id: 'doc-1', mimeType: 'application/pdf' });
  assert.equal(getEffectiveFileId(regularFile), 'doc-1');

  const folder = makeDriveFile({ id: 'folder-9', name: 'Assets', mimeType: FOLDER_MIME });
  assert.equal(getEffectiveFileId(folder), 'folder-9');

  const shortcut = makeDriveFile({
    id: 'shortcut-42',
    mimeType: SHORTCUT_MIME,
    shortcutDetails: {
      targetId: 'target-file-777',
      targetMimeType: 'video/mp4',
    },
  });
  assert.equal(getEffectiveFileId(shortcut), 'target-file-777');
});

test('getEffectiveFileId falls back to file.id on incomplete shortcuts or non-shortcuts', () => {
  const missingDetailsShortcut = makeDriveFile({
    id: 'shortcut-no-details',
    mimeType: SHORTCUT_MIME,
  });
  assert.equal(getEffectiveFileId(missingDetailsShortcut), 'shortcut-no-details');

  const emptyTargetShortcut = makeDriveFile({
    id: 'shortcut-empty-target',
    mimeType: SHORTCUT_MIME,
    shortcutDetails: {
      targetId: '',
      targetMimeType: FOLDER_MIME,
    },
  });
  assert.equal(getEffectiveFileId(emptyTargetShortcut), 'shortcut-empty-target');

  const regularWithStaleDetails = makeDriveFile({
    id: 'real-file-1',
    mimeType: 'image/png',
    shortcutDetails: {
      targetId: 'should-be-ignored',
      targetMimeType: 'image/png',
    },
  });
  assert.equal(getEffectiveFileId(regularWithStaleDetails), 'real-file-1');
});

test('getMediaKind classifies video, image, and audio MIME types', () => {
  assert.equal(getMediaKind('video/mp4'), 'video');
  assert.equal(getMediaKind('video/quicktime'), 'video');
  assert.equal(getMediaKind('video/webm;codecs=vp9'), 'video');

  assert.equal(getMediaKind('image/png'), 'image');
  assert.equal(getMediaKind('image/jpeg'), 'image');
  assert.equal(getMediaKind('image/webp'), 'image');
  assert.equal(getMediaKind('image/svg+xml'), 'image');

  assert.equal(getMediaKind('audio/mpeg'), 'audio');
  assert.equal(getMediaKind('audio/wav'), 'audio');
  assert.equal(getMediaKind('audio/ogg;codecs=opus'), 'audio');
});

test('getMediaKind returns null for non-media, empty, and non-matching MIME strings', () => {
  assert.equal(getMediaKind(FOLDER_MIME), null);
  assert.equal(getMediaKind(SHORTCUT_MIME), null);
  assert.equal(getMediaKind('application/pdf'), null);
  assert.equal(getMediaKind('application/vnd.google-apps.document'), null);
  assert.equal(getMediaKind('text/plain'), null);
  assert.equal(getMediaKind(''), null);
  assert.equal(getMediaKind('Video/mp4'), null);
  assert.equal(getMediaKind('application/video'), null);
});

test('formatBytes handles missing, empty, negative, and non-finite inputs', () => {
  assert.equal(formatBytes(undefined), '—');
  assert.equal(formatBytes(null as unknown as number), '—');
  assert.equal(formatBytes(''), '—');
  assert.equal(formatBytes('not-a-number'), '—');
  assert.equal(formatBytes(-1), '—');
  assert.equal(formatBytes(-1024), '—');
  assert.equal(formatBytes(Number.NaN), '—');
  assert.equal(formatBytes(Number.POSITIVE_INFINITY), '—');
  assert.equal(formatBytes(Number.NEGATIVE_INFINITY), '—');
});

test('formatBytes formats zero, bytes, KB, MB, GB, TB, and numeric strings accurately', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes('0'), '0 B');
  assert.equal(formatBytes(1), '1 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(1023), '1023 B');

  assert.equal(formatBytes(1024), '1.0 KB');
  assert.equal(formatBytes(1536), '1.5 KB');
  assert.equal(formatBytes(99 * 1024), '99.0 KB');
  assert.equal(formatBytes(100 * 1024), '100 KB');

  assert.equal(formatBytes(1024 * 1024), '1.0 MB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(250 * 1024 * 1024), '250 MB');

  assert.equal(formatBytes(String(5 * 1024 ** 3)), '5.0 GB');
  assert.equal(formatBytes(2 * 1024 ** 4), '2.0 TB');
  assert.equal(formatBytes(2048 * 1024 ** 4), '2048 TB');
});
