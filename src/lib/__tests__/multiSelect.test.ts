import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DriveFile } from '../../types/drive';
import {
  computeMultiSelectChange,
  executeBatchDuplicate,
  executeBatchMove,
  getMovableSelectedFiles,
  partitionDuplicatableFiles,
  resolveBatchStarAction,
} from '../multiSelect';

function makeFile(overrides: Partial<DriveFile> & { id: string; name: string }): DriveFile {
  return {
    mimeType: 'video/mp4',
    ...overrides,
  };
}

describe('computeMultiSelectChange', () => {
  const orderedIds = ['a', 'b', 'c', 'd', 'e'];

  it('toggles individual items and updates anchor', () => {
    const first = computeMultiSelectChange({
      orderedIds,
      currentSelected: new Set(),
      targetId: 'b',
      anchorId: null,
      shiftKey: false,
    });
    assert.deepEqual([...first.nextSelected], ['b']);
    assert.equal(first.nextAnchorId, 'b');

    const second = computeMultiSelectChange({
      orderedIds,
      currentSelected: first.nextSelected,
      targetId: 'd',
      anchorId: first.nextAnchorId,
      shiftKey: false,
    });
    assert.deepEqual([...second.nextSelected], ['b', 'd']);
    assert.equal(second.nextAnchorId, 'd');

    const deselected = computeMultiSelectChange({
      orderedIds,
      currentSelected: second.nextSelected,
      targetId: 'b',
      anchorId: second.nextAnchorId,
      shiftKey: false,
    });
    assert.deepEqual([...deselected.nextSelected], ['d']);
    assert.equal(deselected.nextAnchorId, 'b');
  });

  it('selects an inclusive contiguous range on Shift+click forward and backward', () => {
    const forward = computeMultiSelectChange({
      orderedIds,
      currentSelected: new Set(['b']),
      targetId: 'e',
      anchorId: 'b',
      shiftKey: true,
    });
    assert.deepEqual([...forward.nextSelected], ['b', 'c', 'd', 'e']);
    assert.equal(forward.nextAnchorId, 'b');

    const backward = computeMultiSelectChange({
      orderedIds,
      currentSelected: new Set(['d']),
      targetId: 'a',
      anchorId: 'd',
      shiftKey: true,
    });
    assert.deepEqual(new Set(backward.nextSelected), new Set(['a', 'b', 'c', 'd']));
    assert.equal(backward.nextAnchorId, 'd');
  });

  it('falls back to toggling when Shift+click has no valid anchor', () => {
    const result = computeMultiSelectChange({
      orderedIds,
      currentSelected: new Set(),
      targetId: 'c',
      anchorId: null,
      shiftKey: true,
    });
    assert.deepEqual([...result.nextSelected], ['c']);
    assert.equal(result.nextAnchorId, 'c');
  });
});

describe('resolveBatchStarAction', () => {
  it('stars only unstarred items when selection contains mixed star states', () => {
    const files = [
      makeFile({ id: '1', name: 'one.mp4', starred: true }),
      makeFile({ id: '2', name: 'two.mp4', starred: false }),
      makeFile({ id: '3', name: 'three.mp4' }),
    ];

    const res = resolveBatchStarAction(files);
    assert.equal(res.nextStarred, true);
    assert.equal(res.label, 'Star');
    assert.deepEqual(
      res.targets.map((f) => f.id),
      ['2', '3']
    );
  });

  it('unstars all items when every selected item is already starred', () => {
    const files = [
      makeFile({ id: '1', name: 'one.mp4', starred: true }),
      makeFile({ id: '2', name: 'two.mp4', starred: true }),
    ];

    const res = resolveBatchStarAction(files);
    assert.equal(res.nextStarred, false);
    assert.equal(res.label, 'Unstar');
    assert.deepEqual(
      res.targets.map((f) => f.id),
      ['1', '2']
    );
  });
});

describe('getMovableSelectedFiles', () => {
  const files = [
    makeFile({ id: '1', name: 'movable.mp4', capabilities: { canMoveItemWithinDrive: true } }),
    makeFile({ id: '2', name: 'default.mp4' }),
    makeFile({ id: '3', name: 'locked.mp4', capabilities: { canMoveItemWithinDrive: false } }),
  ];

  it('filters out non-movable items in My Drive', () => {
    const movable = getMovableSelectedFiles(files, 'my-drive');
    assert.deepEqual(
      movable.map((f) => f.id),
      ['1', '2']
    );
  });

  it('returns empty array in Shared with me section', () => {
    const movable = getMovableSelectedFiles(files, 'shared-with-me');
    assert.deepEqual(movable, []);
  });
});

describe('partitionDuplicatableFiles', () => {
  it('separates duplicatable files from folders and non-copyable items', () => {
    const items = [
      makeFile({ id: 'f1', name: 'intro.mp4' }),
      makeFile({
        id: 'dir1',
        name: 'Client Projects',
        mimeType: 'application/vnd.google-apps.folder',
      }),
      makeFile({
        id: 'f2',
        name: 'locked.pdf',
        mimeType: 'application/pdf',
        capabilities: { canCopy: false },
      }),
      makeFile({
        id: 'f3',
        name: 'broll.mp4',
        capabilities: { canCopy: true },
      }),
    ];

    const result = partitionDuplicatableFiles(items);
    assert.deepEqual(
      result.duplicatable.map((f) => f.id),
      ['f1', 'f3']
    );
    assert.deepEqual(
      result.skippedFolders.map((f) => f.id),
      ['dir1']
    );
    assert.deepEqual(
      result.skippedRestricted.map((f) => f.id),
      ['f2']
    );
  });
});

describe('executeBatchDuplicate', () => {
  it('duplicates files concurrently, preserves order, reports progress, and isolates failures', async () => {
    const files = [
      makeFile({ id: '1', name: 'one.mp4' }),
      makeFile({ id: '2', name: 'two.mp4' }),
      makeFile({ id: '3', name: 'three.mp4' }),
    ];

    const progressUpdates: Array<{ completed: number; total: number }> = [];
    const result = await executeBatchDuplicate(
      files,
      async (file) => {
        if (file.id === '2') {
          throw new Error('Quota exceeded');
        }
        return makeFile({
          id: `${file.id}-copy`,
          name: `${file.name.replace('.mp4', '')} (Copy).mp4`,
        });
      },
      {
        concurrency: 2,
        onProgress: ({ completed, total }) => {
          progressUpdates.push({ completed, total });
        },
      }
    );

    assert.deepEqual(
      result.succeeded.map((entry) => ({
        sourceId: entry.source.id,
        copyId: entry.duplicated.id,
      })),
      [
        { sourceId: '1', copyId: '1-copy' },
        { sourceId: '3', copyId: '3-copy' },
      ]
    );
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].file.id, '2');
    assert.equal(result.failed[0].message, 'Quota exceeded');
    assert.deepEqual(progressUpdates, [
      { completed: 1, total: 3 },
      { completed: 2, total: 3 },
      { completed: 3, total: 3 },
    ]);
  });
});

describe('executeBatchMove', () => {
  it('moves items concurrently and isolates individual errors', async () => {
    const files = [
      makeFile({ id: 'a', name: 'alpha.mp4' }),
      makeFile({ id: 'b', name: 'beta.mp4' }),
      makeFile({ id: 'c', name: 'gamma.mp4' }),
    ];

    const movedIds: string[] = [];
    const result = await executeBatchMove(
      files,
      async (file) => {
        if (file.id === 'b') {
          throw new Error('Insufficient permission');
        }
        movedIds.push(file.id);
      },
      { concurrency: 2 }
    );

    assert.deepEqual(
      result.succeeded.map((f) => f.id),
      ['a', 'c']
    );
    assert.deepEqual(new Set(movedIds), new Set(['a', 'c']));
    assert.equal(result.failed.length, 1);
    assert.equal(result.failed[0].file.id, 'b');
    assert.equal(result.failed[0].message, 'Insufficient permission');
  });
});
