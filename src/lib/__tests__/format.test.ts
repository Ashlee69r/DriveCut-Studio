import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FOLDER_MIME,
  SHORTCUT_MIME,
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
  getEffectiveFileId,
  getEffectiveMimeType,
  getFriendlyFileType,
  getMediaKind,
  isFolder,
  isShortcut,
} from '../format.ts';
import { DriveFile } from '../../types/drive.ts';

test('folder and shortcut helpers handle direct folders and shortcuts accurately', () => {
  const folder: DriveFile = { id: 'f1', name: 'Assets', mimeType: FOLDER_MIME };
  const folderShortcut: DriveFile = {
    id: 's1',
    name: 'Shared Assets',
    mimeType: SHORTCUT_MIME,
    shortcutDetails: { targetId: 'target-f1', targetMimeType: FOLDER_MIME },
  };
  const videoShortcut: DriveFile = {
    id: 's2',
    name: 'Clip Shortcut',
    mimeType: SHORTCUT_MIME,
    shortcutDetails: { targetId: 'target-v1', targetMimeType: 'video/mp4' },
  };

  assert.equal(isFolder(folder), true);
  assert.equal(isFolder(folderShortcut), true);
  assert.equal(isFolder(videoShortcut), false);

  assert.equal(isShortcut(folder), false);
  assert.equal(isShortcut(folderShortcut), true);

  assert.equal(getEffectiveFileId(folder), 'f1');
  assert.equal(getEffectiveFileId(folderShortcut), 'target-f1');
  assert.equal(getEffectiveMimeType(videoShortcut), 'video/mp4');
  assert.equal(getMediaKind(getEffectiveMimeType(videoShortcut)), 'video');
  assert.equal(getMediaKind('application/pdf'), null);
});

test('formatBytes formats byte magnitudes cleanly', () => {
  assert.equal(formatBytes(undefined), '—');
  assert.equal(formatBytes(-5), '—');
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(128 * 1024), '128 KB');
  assert.equal(formatBytes(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatBytes(String(1024 * 1024 * 1024)), '1.0 GB');
});

test('formatSpeed, formatDuration, and formatEta format telemetry', () => {
  assert.equal(formatSpeed(0), '0 KB/s');
  assert.equal(formatSpeed(128 * 1024), '128 KB/s');
  assert.equal(formatSpeed(2 * 1024 * 1024), '2.00 MB/s');

  assert.equal(formatDuration(undefined), '00:00.0');
  assert.equal(formatDuration(65.4), '01:05.4');

  assert.equal(formatEta(0, 1024), '—');
  assert.equal(formatEta(1024, 0), '—');
  assert.equal(formatEta(45 * 1024, 1024), '45s');
  assert.equal(formatEta(125 * 1024, 1024), '2m 5s');
});

test('getFriendlyFileType returns clear human labels', () => {
  assert.equal(getFriendlyFileType(FOLDER_MIME), 'Folder');
  assert.equal(getFriendlyFileType('video/webm'), 'WEBM Video');
  assert.equal(getFriendlyFileType('image/png'), 'PNG Image');
  assert.equal(getFriendlyFileType('audio/mpeg'), 'MPEG Audio');
  assert.equal(getFriendlyFileType('application/pdf'), 'PDF');
});
