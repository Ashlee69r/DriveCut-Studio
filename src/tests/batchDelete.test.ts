import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeBatchDelete,
  partitionDeletableFiles,
  summarizeBatchDeleteSelection,
} from '../lib/batchDelete.js';
import { DriveFile } from '../types/drive.js';

function makeFile(
  id: string,
  name: string,
  capabilities?: DriveFile['capabilities'],
  overrides: Partial<DriveFile> = {}
): DriveFile {
  return {
    id,
    name,
    mimeType: 'video/mp4',
    capabilities,
    ...overrides,
  };
}

test('partitionDeletableFiles separates allowed and disallowed files for trash and permanent modes', () => {
  const f1 = makeFile('f1', 'clip-a.mp4', { canTrash: true, canDelete: true });
  const f2 = makeFile('f2', 'readonly.mp4', { canTrash: false, canDelete: false });
  const f3 = makeFile('f3', 'shared-edit.mp4', { canTrash: true, canDelete: false });
  const f4 = makeFile('f4', 'default-caps.mp4');

  const trashSplit = partitionDeletableFiles([f1, f2, f3, f4], 'trash');
  assert.deepEqual(
    trashSplit.deletable.map((f) => f.id),
    ['f1', 'f3', 'f4']
  );
  assert.deepEqual(
    trashSplit.skipped.map((f) => f.id),
    ['f2']
  );

  const permSplit = partitionDeletableFiles([f1, f2, f3, f4], 'permanent');
  assert.deepEqual(
    permSplit.deletable.map((f) => f.id),
    ['f1', 'f4']
  );
  assert.deepEqual(
    permSplit.skipped.map((f) => f.id),
    ['f2', 'f3']
  );
});

test('summarizeBatchDeleteSelection computes folder/file counts, total size, item metadata, and safety warnings', () => {
  const folder = makeFile('fld-1', 'Client Projects', undefined, {
    mimeType: 'application/vnd.google-apps.folder',
  });
  const clip = makeFile('file-1', 'intro.mp4', undefined, {
    size: String(2 * 1024 * 1024),
  });
  const img = makeFile('file-2', 'poster.png', undefined, {
    mimeType: 'image/png',
    size: String(512 * 1024),
  });

  const mixedTrash = summarizeBatchDeleteSelection([folder, clip, img], 'trash');
  assert.equal(mixedTrash.folderCount, 1);
  assert.equal(mixedTrash.fileCount, 2);
  assert.equal(mixedTrash.totalCount, 3);
  assert.equal(mixedTrash.summaryLine, '1 folder · 2 files · 2.5 MB');
  assert.match(mixedTrash.warningNote || '', /nested files and subfolders/i);
  assert.deepEqual(mixedTrash.itemMeta, [
    { name: 'Client Projects', kind: 'folder', sizeLabel: 'Folder' },
    { name: 'intro.mp4', kind: 'file', sizeLabel: '2.0 MB' },
    { name: 'poster.png', kind: 'file', sizeLabel: '512 KB' },
  ]);

  const filesOnlyTrash = summarizeBatchDeleteSelection([clip], 'trash');
  assert.equal(filesOnlyTrash.folderCount, 0);
  assert.equal(filesOnlyTrash.fileCount, 1);
  assert.equal(filesOnlyTrash.summaryLine, '1 file · 2.0 MB');
  assert.equal(filesOnlyTrash.warningNote, undefined);

  const permanentWithFolder = summarizeBatchDeleteSelection(
    [folder, clip],
    'permanent'
  );
  assert.match(
    permanentWithFolder.warningNote || '',
    /bypasses Trash.*nested contents.*cannot be undone/i
  );

  const permanentFilesOnly = summarizeBatchDeleteSelection([clip], 'permanent');
  assert.match(
    permanentFilesOnly.warningNote || '',
    /bypasses Trash and cannot be undone/i
  );
});

test('executeBatchDelete dispatches deletions simultaneously and handles empty input', async () => {
  const emptyRes = await executeBatchDelete([], async () => {});
  assert.deepEqual(emptyRes, { succeeded: [], failed: [] });

  const files = [
    makeFile('a', 'clip-1.mp4'),
    makeFile('b', 'clip-2.mp4'),
    makeFile('c', 'clip-3.mp4'),
  ];

  let activeInFlight = 0;
  let maxConcurrent = 0;

  const result = await executeBatchDelete(files, async () => {
    activeInFlight += 1;
    maxConcurrent = Math.max(maxConcurrent, activeInFlight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    activeInFlight -= 1;
  });

  assert.equal(maxConcurrent, 3);
  assert.equal(result.succeeded.length, 3);
  assert.equal(result.failed.length, 0);
});

test('executeBatchDelete isolates partial failures without aborting remaining files', async () => {
  const files = [
    makeFile('ok-1', 'first.mp4'),
    makeFile('fail-2', 'locked.mp4'),
    makeFile('ok-3', 'third.mp4'),
  ];

  const result = await executeBatchDelete(files, async (file) => {
    if (file.id === 'fail-2') {
      throw new Error('Insufficient permissions for locked.mp4');
    }
  });

  assert.deepEqual(
    result.succeeded.map((f) => f.id),
    ['ok-1', 'ok-3']
  );
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].file.id, 'fail-2');
  assert.equal(
    result.failed[0].message,
    'Insufficient permissions for locked.mp4'
  );
});
