import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBatchRenameRows,
  formatRenameCase,
  sortFilesForBatchRename,
  splitExtension,
} from '../batchRename.ts';
import { DriveFile } from '../../types/drive.ts';

test('splitExtension preserves extensions properly', () => {
  assert.deepEqual(splitExtension('clip.mp4'), { base: 'clip', ext: '.mp4' });
  assert.deepEqual(splitExtension('scene.01.webm'), { base: 'scene.01', ext: '.webm' });
  assert.deepEqual(splitExtension('.env'), { base: '.env', ext: '' });
  assert.deepEqual(splitExtension('README'), { base: 'README', ext: '' });
  assert.deepEqual(splitExtension('file.'), { base: 'file.', ext: '' });
});

test('computeBatchRenameRows handles search-replace with extension preservation and regex escaping', () => {
  const files: DriveFile[] = [
    { id: '1', name: 'raw_[cam1]_01.mp4', mimeType: 'video/mp4' },
    { id: '2', name: 'RAW_[cam1]_02.MP4', mimeType: 'video/mp4' },
    {
      id: '3',
      name: 'raw_[cam1]_locked.mp4',
      mimeType: 'video/mp4',
      capabilities: { canRename: false },
    },
  ];

  const insensitive = computeBatchRenameRows(files, {
    mode: 'search-replace',
    findText: 'raw_[cam1]_',
    replaceText: 'Take_',
    caseSensitive: false,
    pattern: '',
    startNumber: 1,
    padDigits: 2,
    preserveExtension: true,
  });

  assert.equal(insensitive[0].newName, 'Take_01.mp4');
  assert.equal(insensitive[0].changed, true);
  assert.equal(insensitive[1].newName, 'Take_02.MP4');
  assert.equal(insensitive[1].changed, true);
  assert.equal(insensitive[2].canRename, false);
  assert.equal(insensitive[2].changed, false);

  const sensitive = computeBatchRenameRows(files, {
    mode: 'search-replace',
    findText: 'raw_',
    replaceText: 'Final_',
    caseSensitive: true,
    pattern: '',
    startNumber: 1,
    padDigits: 2,
    preserveExtension: true,
  });

  assert.equal(sensitive[0].newName, 'Final_[cam1]_01.mp4');
  assert.equal(sensitive[1].changed, false); // uppercase RAW_ left unchanged
});

test('computeBatchRenameRows handles sequential numbering tokens', () => {
  const files: DriveFile[] = [
    { id: '1', name: 'intro.mov', mimeType: 'video/quicktime' },
    { id: '2', name: 'outro.png', mimeType: 'image/png' },
  ];

  const rows = computeBatchRenameRows(files, {
    mode: 'sequential',
    findText: '',
    replaceText: '',
    caseSensitive: false,
    pattern: 'Scene_{n}_{name}',
    startNumber: 5,
    padDigits: 3,
    preserveExtension: true,
  });

  assert.equal(rows[0].newName, 'Scene_005_intro.mov');
  assert.equal(rows[1].newName, 'Scene_006_outro.png');
});

test('computeBatchRenameRows handles prefix-suffix mode while preserving file extensions and folder dots', () => {
  const files: DriveFile[] = [
    { id: '1', name: 'interview.mp4', mimeType: 'video/mp4' },
    {
      id: '2',
      name: 'Release v2.1',
      mimeType: 'application/vnd.google-apps.folder',
    },
    {
      id: '3',
      name: 'locked.pdf',
      mimeType: 'application/pdf',
      capabilities: { canRename: false },
    },
  ];

  const rows = computeBatchRenameRows(files, {
    mode: 'prefix-suffix',
    findText: '',
    replaceText: '',
    caseSensitive: false,
    pattern: '',
    startNumber: 1,
    padDigits: 2,
    prefix: '2026_',
    suffix: '_FINAL',
    preserveExtension: true,
  });

  assert.equal(rows[0].newName, '2026_interview_FINAL.mp4');
  assert.equal(rows[0].changed, true);
  assert.equal(rows[1].newName, '2026_Release v2.1_FINAL');
  assert.equal(rows[1].changed, true);
  assert.equal(rows[2].canRename, false);
  assert.equal(rows[2].changed, false);
});

test('computeBatchRenameRows supports custom increment step, date/type tokens, and case transforms', () => {
  const files: DriveFile[] = [
    {
      id: '1',
      name: 'Raw Clip A.mp4',
      mimeType: 'video/mp4',
      modifiedTime: '2026-08-14T10:00:00.000Z',
    },
    {
      id: '2',
      name: 'Hero Shot B.png',
      mimeType: 'image/png',
      modifiedTime: '2026-08-15T12:00:00.000Z',
    },
    {
      id: '3',
      name: 'Voiceover C.mp3',
      mimeType: 'audio/mpeg',
      modifiedTime: '2026-08-16T08:00:00.000Z',
    },
  ];

  const rows = computeBatchRenameRows(files, {
    mode: 'sequential',
    findText: '',
    replaceText: '',
    caseSensitive: false,
    pattern: '{date}_{type}_{n}_{name}',
    startNumber: 10,
    step: 5,
    padDigits: 3,
    caseTransform: 'slug',
    preserveExtension: true,
  });

  assert.equal(rows[0].newName, '2026-08-14-video-010-raw-clip-a.mp4');
  assert.equal(rows[1].newName, '2026-08-15-image-015-hero-shot-b.png');
  assert.equal(rows[2].newName, '2026-08-16-audio-020-voiceover-c.mp3');
  assert.equal(rows.every((r) => !r.hasCollision), true);
  assert.equal(formatRenameCase('Hello World 01', 'upper'), 'HELLO WORLD 01');
  assert.equal(formatRenameCase('Hello World 01', 'lower'), 'hello world 01');
});

test('sortFilesForBatchRename sorts files by name and modified timestamp', () => {
  const files: DriveFile[] = [
    { id: 'b', name: 'Scene 10.mp4', mimeType: 'video/mp4', modifiedTime: '2026-08-10T00:00:00.000Z' },
    { id: 'a', name: 'Scene 2.mp4', mimeType: 'video/mp4', modifiedTime: '2026-08-12T00:00:00.000Z' },
    { id: 'c', name: 'Scene 1.mp4', mimeType: 'video/mp4', modifiedTime: '2026-08-11T00:00:00.000Z' },
  ];

  assert.deepEqual(
    sortFilesForBatchRename(files, 'name-asc').map((f) => f.id),
    ['c', 'a', 'b']
  );
  assert.deepEqual(
    sortFilesForBatchRename(files, 'name-desc').map((f) => f.id),
    ['b', 'a', 'c']
  );
  assert.deepEqual(
    sortFilesForBatchRename(files, 'modified-asc').map((f) => f.id),
    ['b', 'c', 'a']
  );
  assert.deepEqual(
    sortFilesForBatchRename(files, 'modified-desc').map((f) => f.id),
    ['a', 'c', 'b']
  );
});

test('computeBatchRenameRows flags intra-batch duplicates and folder sibling collisions', () => {
  const files: DriveFile[] = [
    { id: '1', name: 'clip-a.mp4', mimeType: 'video/mp4' },
    { id: '2', name: 'clip-b.mp4', mimeType: 'video/mp4' },
  ];

  // Pattern without {n} produces duplicate video.mp4
  const dupRows = computeBatchRenameRows(files, {
    mode: 'sequential',
    findText: '',
    replaceText: '',
    caseSensitive: false,
    pattern: '{type}',
    startNumber: 1,
    padDigits: 2,
    preserveExtension: true,
  });
  assert.equal(dupRows[0].hasCollision, true);
  assert.equal(dupRows[0].collisionReason, 'duplicate-in-batch');
  assert.equal(dupRows[1].hasCollision, true);

  // Sibling collision with an unselected file in the same folder
  const siblingRows = computeBatchRenameRows(files, {
    mode: 'sequential',
    findText: '',
    replaceText: '',
    caseSensitive: false,
    pattern: 'Take_{n}',
    startNumber: 1,
    padDigits: 2,
    preserveExtension: true,
    existingSiblings: [
      ...files,
      { id: 'sibling-existing', name: 'Take_01.mp4' },
    ],
  });
  assert.equal(siblingRows[0].hasCollision, true);
  assert.equal(siblingRows[0].collisionReason, 'exists-in-folder');
  assert.equal(siblingRows[1].hasCollision, false);
});

