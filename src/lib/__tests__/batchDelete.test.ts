import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BatchDeleteProgress,
  executeBatchDelete,
  executeBatchRestore,
  partitionDeletableFiles,
  summarizeBatchDeleteSelection,
} from '../batchDelete.ts';
import { FOLDER_MIME } from '../format.ts';
import type { DriveFile } from '../../types/drive.ts';

function makeFile(overrides: Partial<DriveFile> & { id: string; name: string }): DriveFile {
  return {
    mimeType: 'video/mp4',
    size: '1048576',
    capabilities: { canTrash: true, canDelete: true },
    ...overrides,
  };
}

test('partitionDeletableFiles separates deletable and read-only items by mode', () => {
  const f1 = makeFile({ id: '1', name: 'a.mp4', capabilities: { canTrash: true, canDelete: false } });
  const f2 = makeFile({ id: '2', name: 'b.mp4', capabilities: { canTrash: false, canDelete: false } });
  const f3 = makeFile({ id: '3', name: 'c.mp4', capabilities: { canTrash: true, canDelete: true } });

  const trashPart = partitionDeletableFiles([f1, f2, f3], 'trash');
  assert.deepEqual(
    trashPart.deletable.map((f) => f.id),
    ['1', '3']
  );
  assert.deepEqual(
    trashPart.skipped.map((f) => f.id),
    ['2']
  );

  const permPart = partitionDeletableFiles([f1, f2, f3], 'permanent');
  assert.deepEqual(
    permPart.deletable.map((f) => f.id),
    ['3']
  );
  assert.deepEqual(
    permPart.skipped.map((f) => f.id),
    ['1', '2']
  );
});

test('summarizeBatchDeleteSelection computes folder/file counts, total bytes, and mode-aware warnings', () => {
  const folder = makeFile({
    id: 'dir-1',
    name: 'Client Cuts',
    mimeType: FOLDER_MIME,
    size: undefined,
  });
  const clip = makeFile({
    id: 'clip-1',
    name: 'intro.mp4',
    size: String(4 * 1024 * 1024),
  });

  const trashSummary = summarizeBatchDeleteSelection([folder, clip], 'trash');
  assert.equal(trashSummary.folderCount, 1);
  assert.equal(trashSummary.fileCount, 1);
  assert.equal(trashSummary.totalBytes, 4 * 1024 * 1024);
  assert.equal(trashSummary.summaryLine, '1 folder · 1 file · 4.0 MB');
  assert.match(trashSummary.warningNote || '', /Moving folders to Trash/);

  const permSummary = summarizeBatchDeleteSelection([clip], 'permanent');
  assert.equal(permSummary.folderCount, 0);
  assert.equal(permSummary.fileCount, 1);
  assert.match(permSummary.warningNote || '', /Permanent deletion bypasses Trash/);
});

test('executeBatchDelete respects concurrency, reports live progress, and isolates partial failures', async () => {
  const items = [
    makeFile({ id: '1', name: 'one.mp4' }),
    makeFile({ id: '2', name: 'two.mp4' }),
    makeFile({ id: '3', name: 'three.mp4' }),
    makeFile({ id: '4', name: 'four.mp4' }),
  ];

  let active = 0;
  let maxActive = 0;
  const progressEvents: BatchDeleteProgress[] = [];

  const result = await executeBatchDelete(
    items,
    async (file) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      if (file.id === '3') {
        throw new Error('Permission denied on three.mp4');
      }
    },
    {
      concurrency: 2,
      onProgress: (p) => progressEvents.push(p),
    }
  );

  assert.ok(maxActive <= 2, `Expected max concurrency <= 2, got ${maxActive}`);
  assert.deepEqual(
    result.succeeded.map((f) => f.id),
    ['1', '2', '4']
  );
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].file.id, '3');
  assert.equal(result.failed[0].message, 'Permission denied on three.mp4');
  assert.equal(progressEvents.length, 4);
  assert.equal(progressEvents[3].completed, 4);
  assert.equal(progressEvents[3].total, 4);
  assert.equal(progressEvents[3].succeededCount, 3);
  assert.equal(progressEvents[3].failedCount, 1);
  assert.ok(progressEvents.every((ev) => Boolean(ev.completedFileId)));
});

test('executeBatchRestore restores all items in a trashed batch in one operation', async () => {
  const items = [
    makeFile({ id: 'r1', name: 'a.mp4' }),
    makeFile({ id: 'r2', name: 'b.mp4' }),
  ];
  const restoredIds: string[] = [];

  const result = await executeBatchRestore(items, async (file) => {
    restoredIds.push(file.id);
  });

  assert.equal(result.failed.length, 0);
  assert.deepEqual(
    result.succeeded.map((f) => f.id),
    ['r1', 'r2']
  );
  assert.deepEqual(restoredIds, ['r1', 'r2']);
});
