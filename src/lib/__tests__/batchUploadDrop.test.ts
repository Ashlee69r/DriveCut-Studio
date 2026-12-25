import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DropDataTransferLike,
  DropFileSystemEntryLike,
  ensureDriveFolderHierarchy,
  extractDroppedUploadItems,
  extractUploadItemsFromFileList,
  groupUploadTasksForQueue,
  inferFolderUploadBatchMeta,
  isFileDragEvent,
  parseRelativePathParts,
  summarizeBatchUploadDrop,
} from '../batchUploadDrop.ts';
import { FOLDER_MIME } from '../format.ts';
import type { DriveFile, UploadTask } from '../../types/drive.ts';

function makeFileEntry(file: File): DropFileSystemEntryLike {
  return {
    isFile: true,
    isDirectory: false,
    name: file.name,
    file: (onSuccess) => onSuccess(file),
  };
}

function makeDirectoryEntry(
  name: string,
  children: DropFileSystemEntryLike[],
  chunkSize = 2
): DropFileSystemEntryLike {
  return {
    isFile: false,
    isDirectory: true,
    name,
    createReader: () => {
      let cursor = 0;
      return {
        readEntries: (onSuccess) => {
          const next = children.slice(cursor, cursor + chunkSize);
          cursor += next.length;
          onSuccess(next);
        },
      };
    },
  };
}

test('isFileDragEvent returns true only when Files type is present', () => {
  assert.equal(isFileDragEvent({ types: ['Files'] }), true);
  assert.equal(isFileDragEvent({ types: ['text/plain', 'Files'] }), true);
  assert.equal(isFileDragEvent({ types: ['text/plain'] }), false);
  assert.equal(isFileDragEvent(null), false);
});

test('parseRelativePathParts parses forward/backslash paths and handles root filenames', () => {
  assert.deepEqual(
    parseRelativePathParts('Campaign/Raw/clip.mp4', 'clip.mp4'),
    {
      relativeFolderParts: ['Campaign', 'Raw'],
      relativePath: 'Campaign/Raw/clip.mp4',
    }
  );
  assert.deepEqual(
    parseRelativePathParts('Campaign\\B-Roll\\shot.mov', 'shot.mov'),
    {
      relativeFolderParts: ['Campaign', 'B-Roll'],
      relativePath: 'Campaign/B-Roll/shot.mov',
    }
  );
  assert.deepEqual(parseRelativePathParts('', 'intro.mp4'), {
    relativeFolderParts: [],
    relativePath: 'intro.mp4',
  });
  assert.deepEqual(parseRelativePathParts('intro.mp4', 'intro.mp4'), {
    relativeFolderParts: [],
    relativePath: 'intro.mp4',
  });
});

test('extractDroppedUploadItems extracts multiple files via dataTransfer.files fallback', async () => {
  const a = new File(['aaa'], 'a.mp4', { type: 'video/mp4', lastModified: 100 });
  const b = new File(['bbbb'], 'b.png', { type: 'image/png', lastModified: 200 });

  const dt: DropDataTransferLike = {
    types: ['Files'],
    files: [a, b],
  };

  const extracted = await extractDroppedUploadItems(dt);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].file, a);
  assert.equal(extracted[0].relativePath, 'a.mp4');
  assert.deepEqual(extracted[0].relativeFolderParts, []);

  assert.equal(extracted[1].file, b);
  assert.equal(extracted[1].relativePath, 'b.png');
  assert.deepEqual(extracted[1].relativeFolderParts, []);
});

test('extractDroppedUploadItems reconstructs nested folders from webkitRelativePath fallback', async () => {
  const f1 = new File(['v1'], 'take1.mp4', { type: 'video/mp4', lastModified: 1 });
  const f2 = new File(['v2'], 'cover.jpg', { type: 'image/jpeg', lastModified: 2 });
  Object.defineProperty(f1, 'webkitRelativePath', {
    value: 'ShootDay1/Videos/take1.mp4',
  });
  Object.defineProperty(f2, 'webkitRelativePath', {
    value: 'ShootDay1/cover.jpg',
  });

  const dt: DropDataTransferLike = {
    types: ['Files'],
    files: [f1, f2],
  };

  const extracted = await extractDroppedUploadItems(dt);
  assert.equal(extracted.length, 2);
  assert.deepEqual(extracted[0].relativeFolderParts, ['ShootDay1', 'Videos']);
  assert.equal(extracted[0].relativePath, 'ShootDay1/Videos/take1.mp4');
  assert.deepEqual(extracted[1].relativeFolderParts, ['ShootDay1']);
  assert.equal(extracted[1].relativePath, 'ShootDay1/cover.jpg');
});

test('extractDroppedUploadItems recursively traverses directories via webkitGetAsEntry with paginated readEntries', async () => {
  const f1 = new File(['1'], 'clip1.mp4', { type: 'video/mp4', lastModified: 10 });
  const f2 = new File(['22'], 'clip2.mp4', { type: 'video/mp4', lastModified: 20 });
  const f3 = new File(['333'], 'script.txt', { type: 'text/plain', lastModified: 30 });
  const f4 = new File(['4444'], 'loose.png', { type: 'image/png', lastModified: 40 });

  const subDir = makeDirectoryEntry('Sub', [makeFileEntry(f2)], 1);
  const rootDir = makeDirectoryEntry(
    'LaunchAssets',
    [makeFileEntry(f1), subDir, makeFileEntry(f3)],
    1
  );

  const dt: DropDataTransferLike = {
    types: ['Files'],
    items: [
      { kind: 'file', webkitGetAsEntry: () => rootDir },
      { kind: 'file', webkitGetAsEntry: () => makeFileEntry(f4) },
    ],
  };

  const extracted = await extractDroppedUploadItems(dt);
  assert.deepEqual(
    extracted.map((i) => i.relativePath),
    [
      'LaunchAssets/clip1.mp4',
      'LaunchAssets/Sub/clip2.mp4',
      'LaunchAssets/script.txt',
      'loose.png',
    ]
  );
  assert.deepEqual(extracted[1].relativeFolderParts, ['LaunchAssets', 'Sub']);
  assert.deepEqual(extracted[3].relativeFolderParts, []);
});

test('extractDroppedUploadItems returns empty array for empty directories without leaking phantom files', async () => {
  const emptyDir = makeDirectoryEntry('EmptyFolder', []);
  const phantomFolderFile = new File([''], 'EmptyFolder', { lastModified: 1 });
  const dt: DropDataTransferLike = {
    types: ['Files'],
    items: [{ kind: 'file', webkitGetAsEntry: () => emptyDir }],
    files: [phantomFolderFile],
  };

  const extracted = await extractDroppedUploadItems(dt);
  assert.equal(extracted.length, 0);
});

test('ensureDriveFolderHierarchy creates Drive subfolders once per unique path and maps each file individually', async () => {
  let idCounter = 1;
  const calls: Array<{ name: string; parentId?: string }> = [];
  const createFolderFn = async (name: string, parentId?: string): Promise<DriveFile> => {
    calls.push({ name, parentId });
    return {
      id: `created-folder-${idCounter++}`,
      name,
      mimeType: FOLDER_MIME,
      parents: parentId ? [parentId] : ['root'],
    };
  };

  const items = [
    {
      file: new File(['a'], 'a.mp4', { type: 'video/mp4' }),
      relativePath: 'ProjectX/Raw/a.mp4',
      relativeFolderParts: ['ProjectX', 'Raw'],
    },
    {
      file: new File(['b'], 'b.mp4', { type: 'video/mp4' }),
      relativePath: 'ProjectX/Raw/b.mp4',
      relativeFolderParts: ['ProjectX', 'Raw'],
    },
    {
      file: new File(['c'], 'notes.txt', { type: 'text/plain' }),
      relativePath: 'ProjectX/notes.txt',
      relativeFolderParts: ['ProjectX'],
    },
    {
      file: new File(['d'], 'root.png', { type: 'image/png' }),
      relativePath: 'root.png',
      relativeFolderParts: [],
    },
  ];

  const result = await ensureDriveFolderHierarchy(
    items,
    { id: 'folder-dest', name: 'Client Projects' },
    { createFolderFn }
  );

  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { name: 'ProjectX', parentId: 'folder-dest' });
  assert.deepEqual(calls[1], { name: 'Raw', parentId: 'created-folder-1' });

  assert.equal(result.createdFolderCount, 2);
  assert.equal(result.uploads.length, 4);
  assert.deepEqual(result.uploads[0].targetFolder, {
    id: 'created-folder-2',
    name: 'Raw',
  });
  assert.deepEqual(result.uploads[1].targetFolder, {
    id: 'created-folder-2',
    name: 'Raw',
  });
  assert.deepEqual(result.uploads[2].targetFolder, {
    id: 'created-folder-1',
    name: 'ProjectX',
  });
  assert.deepEqual(result.uploads[3].targetFolder, {
    id: 'folder-dest',
    name: 'Client Projects',
  });
});

test('ensureDriveFolderHierarchy reuses existing subfolders inside root target without recreating them', async () => {
  const calls: Array<{ name: string; parentId?: string }> = [];
  const createFolderFn = async (name: string, parentId?: string): Promise<DriveFile> => {
    calls.push({ name, parentId });
    return {
      id: `new-${name}`,
      name,
      mimeType: FOLDER_MIME,
      parents: parentId ? [parentId] : ['root'],
    };
  };

  const existingRootFolders: DriveFile[] = [
    {
      id: 'existing-campaign',
      name: 'Campaign',
      mimeType: FOLDER_MIME,
    },
  ];

  const result = await ensureDriveFolderHierarchy(
    [
      {
        file: new File(['1'], 'cut1.mp4', { type: 'video/mp4' }),
        relativePath: 'Campaign/Exports/cut1.mp4',
        relativeFolderParts: ['Campaign', 'Exports'],
      },
    ],
    { id: 'root', name: 'My Drive' },
    { createFolderFn, existingRootFolders }
  );

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { name: 'Exports', parentId: 'existing-campaign' });
  assert.deepEqual(result.uploads[0].targetFolder, {
    id: 'new-Exports',
    name: 'Exports',
  });
});

test('summarizeBatchUploadDrop formats concise queue summary strings', () => {
  const summaryWithFolders = summarizeBatchUploadDrop(
    [
      {
        file: new File(['a'], 'a.mp4'),
        targetFolder: { id: 'f1', name: 'Sub' },
        relativePath: 'Sub/a.mp4',
      },
      {
        file: new File(['b'], 'b.mp4'),
        targetFolder: { id: 'f1', name: 'Sub' },
        relativePath: 'Sub/b.mp4',
      },
    ],
    1,
    'My Drive'
  );
  assert.equal(
    summaryWithFolders,
    'Queued 2 files into My Drive (created 1 folder).'
  );

  const summaryFilesOnly = summarizeBatchUploadDrop(
    [
      {
        file: new File(['a'], 'a.mp4'),
        targetFolder: { id: 'root', name: 'My Drive' },
        relativePath: 'a.mp4',
      },
    ],
    0,
    'My Drive'
  );
  assert.equal(summaryFilesOnly, 'Queued 1 file for upload to My Drive.');
});

test('extractUploadItemsFromFileList preserves webkitRelativePath directory hierarchies from folder picker inputs', () => {
  const f1 = new File(['abc'], 'a-roll.mp4', { type: 'video/mp4', lastModified: 10 });
  const f2 = new File(['defg'], 'lut.cube', { type: 'text/plain', lastModified: 20 });
  Object.defineProperty(f1, 'webkitRelativePath', {
    value: 'Documentary/Day1/CameraA/a-roll.mp4',
  });
  Object.defineProperty(f2, 'webkitRelativePath', {
    value: 'Documentary/Color/lut.cube',
  });

  const extracted = extractUploadItemsFromFileList([f1, f2]);
  assert.equal(extracted.length, 2);
  assert.deepEqual(extracted[0].relativeFolderParts, ['Documentary', 'Day1', 'CameraA']);
  assert.equal(extracted[0].relativePath, 'Documentary/Day1/CameraA/a-roll.mp4');
  assert.deepEqual(extracted[1].relativeFolderParts, ['Documentary', 'Color']);
  assert.equal(extracted[1].relativePath, 'Documentary/Color/lut.cube');

  const meta = inferFolderUploadBatchMeta(extracted);
  assert.deepEqual(meta, {
    isFolderBatch: true,
    folderRootName: 'Documentary',
    uniqueFolderCount: 4,
  });
});

test('ensureDriveFolderHierarchy uses listChildFoldersFn to reuse pre-existing deep subfolders without querying newly created folders', async () => {
  const createdCalls: Array<{ name: string; parentId?: string }> = [];
  const listedParentIds: string[] = [];

  const createFolderFn = async (name: string, parentId?: string): Promise<DriveFile> => {
    createdCalls.push({ name, parentId });
    return {
      id: `created-${name}`,
      name,
      mimeType: FOLDER_MIME,
      parents: parentId ? [parentId] : ['root'],
    };
  };

  const listChildFoldersFn = async (parentId: string): Promise<DriveFile[]> => {
    listedParentIds.push(parentId);
    if (parentId === 'root') {
      return [
        {
          id: 'existing-campaign',
          name: 'Campaign',
          mimeType: FOLDER_MIME,
          parents: ['root'],
        },
      ];
    }
    if (parentId === 'existing-campaign') {
      return [
        {
          id: 'existing-raw',
          name: 'Raw',
          mimeType: FOLDER_MIME,
          parents: ['existing-campaign'],
        },
      ];
    }
    return [];
  };

  const result = await ensureDriveFolderHierarchy(
    [
      {
        file: new File(['1'], 'clip1.mp4', { type: 'video/mp4' }),
        relativePath: 'Campaign/Raw/Day2/clip1.mp4',
        relativeFolderParts: ['Campaign', 'Raw', 'Day2'],
      },
      {
        file: new File(['2'], 'clip2.mp4', { type: 'video/mp4' }),
        relativePath: 'Campaign/Raw/Day2/Sub/clip2.mp4',
        relativeFolderParts: ['Campaign', 'Raw', 'Day2', 'Sub'],
      },
    ],
    { id: 'root', name: 'My Drive' },
    { createFolderFn, listChildFoldersFn }
  );

  // Existing Campaign & Raw reused; only Day2 and Sub created
  assert.deepEqual(createdCalls, [
    { name: 'Day2', parentId: 'existing-raw' },
    { name: 'Sub', parentId: 'created-Day2' },
  ]);
  // Newly created folders (created-Day2) are NOT queried via listChildFoldersFn
  assert.deepEqual(listedParentIds, ['root', 'existing-campaign', 'existing-raw']);
  assert.equal(result.createdFolderCount, 2);
  assert.deepEqual(result.uploads[0].targetFolder, { id: 'created-Day2', name: 'Day2' });
  assert.deepEqual(result.uploads[1].targetFolder, { id: 'created-Sub', name: 'Sub' });
});

test('groupUploadTasksForQueue aggregates folder batches while keeping standalone files ungrouped', () => {
  const makeTask = (overrides: Partial<UploadTask>): UploadTask => ({
    id: overrides.id || 't1',
    file: new File(['x'], overrides.fileName || 'f.mp4'),
    fileName: overrides.fileName || 'f.mp4',
    fileSize: overrides.fileSize ?? 1000,
    mimeType: 'video/mp4',
    targetFolderId: 'dest',
    targetFolderName: 'Dest',
    bytesUploaded: overrides.bytesUploaded ?? 0,
    progress: overrides.progress ?? 0,
    measuredBytesPerSec: overrides.measuredBytesPerSec ?? 0,
    status: overrides.status || 'uploading',
    createdAt: 100,
    ...overrides,
  });

  const tasks: UploadTask[] = [
    makeTask({
      id: 't1',
      fileName: 'a.mp4',
      relativePath: 'Shoot/Raw/a.mp4',
      folderBatchId: 'batch-1',
      folderRootName: 'Shoot',
      fileSize: 1000,
      bytesUploaded: 1000,
      progress: 100,
      status: 'completed',
    }),
    makeTask({
      id: 't2',
      fileName: 'b.mp4',
      relativePath: 'Shoot/Audio/b.mp4',
      folderBatchId: 'batch-1',
      folderRootName: 'Shoot',
      fileSize: 1000,
      bytesUploaded: 500,
      progress: 50,
      measuredBytesPerSec: 250,
      status: 'uploading',
    }),
    makeTask({
      id: 't3',
      fileName: 'loose.png',
      fileSize: 400,
      bytesUploaded: 400,
      progress: 100,
      status: 'completed',
    }),
  ];

  const grouped = groupUploadTasksForQueue(tasks);
  assert.equal(grouped.length, 2);
  assert.equal(grouped[0].kind, 'folder');
  if (grouped[0].kind === 'folder') {
    assert.equal(grouped[0].rootName, 'Shoot');
    assert.equal(grouped[0].totalFiles, 2);
    assert.equal(grouped[0].completedFiles, 1);
    assert.equal(grouped[0].activeFiles, 1);
    assert.equal(grouped[0].subfolderCount, 3);
    assert.equal(grouped[0].progress, 75);
    assert.equal(grouped[0].aggregateSpeedBps, 250);
  }
  assert.equal(grouped[1].kind, 'file');
  if (grouped[1].kind === 'file') {
    assert.equal(grouped[1].task.id, 't3');
  }
});

