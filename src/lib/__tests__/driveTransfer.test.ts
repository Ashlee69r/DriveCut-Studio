import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveTransferPlan,
  classifyTransferTransport,
  executeDriveToDriveTransfer,
  normalizeExportFileName,
  resolveGoogleWorkspaceExportSpec,
  transferFileCrossAccount,
} from '../driveTransfer.ts';
import type { DriveFile } from '../../types/drive.ts';
import { FOLDER_MIME } from '../format.ts';

function makeDriveFile(overrides: Partial<DriveFile> = {}): DriveFile {
  return {
    id: 'file-1',
    name: 'demo-clip.mp4',
    mimeType: 'video/mp4',
    size: String(4 * 1024 * 1024),
    parents: ['root'],
    ...overrides,
  };
}

test('classifyTransferTransport and buildDriveTransferPlan classify same-account, cross-account, and multi-account transfers accurately', () => {
  assert.equal(
    classifyTransferTransport('acc-a', 'acc-a', 'copy', 1),
    'same-account-server-copy'
  );
  assert.equal(
    classifyTransferTransport('acc-a', 'acc-a', 'move', 1),
    'same-account-move'
  );
  assert.equal(
    classifyTransferTransport('acc-a', 'acc-a', 'move', 2),
    'same-account-server-copy'
  );
  assert.equal(
    classifyTransferTransport('acc-a', 'acc-b', 'copy', 1),
    'cross-account-stream'
  );
  assert.equal(
    classifyTransferTransport('acc-a', 'acc-b', 'move', 1),
    'cross-account-move'
  );

  const folder = makeDriveFile({
    id: 'fld-1',
    name: 'Client Footage',
    mimeType: FOLDER_MIME,
    size: undefined,
  });
  const clip = makeDriveFile({
    id: 'file-1',
    name: 'cut-01.mp4',
    size: String(2 * 1024 * 1024),
  });

  const plan = buildDriveTransferPlan(
    'acc-a',
    [
      {
        id: 'dest-1',
        accountId: 'acc-a',
        email: 'primary@example.com',
        folderId: 'archive-fld',
        folderName: 'Archive',
      },
      {
        id: 'dest-2',
        accountId: 'acc-b',
        email: 'client@example.com',
        folderId: 'root',
        folderName: 'My Drive',
      },
    ],
    [folder, clip],
    'move'
  );

  assert.equal(plan.folderCount, 1);
  assert.equal(plan.fileCount, 1);
  assert.equal(plan.isMultiDestination, true);
  assert.equal(plan.hasSameAccount, true);
  assert.equal(plan.hasCrossAccount, true);
  assert.equal(plan.summaryLine, '1 folder · 1 file · 2.0 MB · 2 destinations');
  assert.match(plan.warningNote || '', /Cross-account Move/i);
  assert.equal(plan.targets[0].transport, 'same-account-server-copy');
  assert.equal(plan.targets[1].transport, 'cross-account-move');
});

test('resolveGoogleWorkspaceExportSpec maps native Google Docs/Sheets/Slides to portable formats', () => {
  const docSpec = resolveGoogleWorkspaceExportSpec(
    'application/vnd.google-apps.document'
  );
  assert.ok(docSpec);
  assert.equal(docSpec.extension, '.docx');
  assert.equal(normalizeExportFileName('Production Brief', docSpec), 'Production Brief.docx');
  assert.equal(normalizeExportFileName('Brief.docx', docSpec), 'Brief.docx');

  assert.equal(resolveGoogleWorkspaceExportSpec('video/mp4'), null);
});

test('executeDriveToDriveTransfer handles same-account server copy and move with recursive folders', async () => {
  const folder = makeDriveFile({
    id: 'fld-src',
    name: 'Raw Shoots',
    mimeType: FOLDER_MIME,
    size: undefined,
  });
  const childClip = makeDriveFile({
    id: 'clip-child',
    name: 'take1.mp4',
    size: '1024',
  });

  const calls: string[] = [];
  const copyRes = await executeDriveToDriveTransfer({
    source: {
      accountId: 'acc-a',
      email: 'a@example.com',
      displayName: 'Account A',
      accessToken: 'tok-a',
    },
    destinations: [
      {
        id: 'd1',
        accountId: 'acc-a',
        email: 'a@example.com',
        displayName: 'Account A',
        accessToken: 'tok-a',
        folderId: 'dest-fld',
        folderName: 'Backups',
      },
    ],
    items: [folder],
    operation: 'copy',
    adapters: {
      listChildren: async (_tok, parentId) =>
        parentId === 'fld-src' ? [childClip] : [],
      createFolder: async (_tok, name, parentId) => {
        calls.push(`mkdir:${name}@${parentId}`);
        return makeDriveFile({ id: 'fld-copy-1', name, mimeType: FOLDER_MIME });
      },
      copySameAccount: async (_tok, file, destFolderId) => {
        calls.push(`copy:${file.name}@${destFolderId}`);
        return makeDriveFile({ id: 'clip-copy-1', name: file.name });
      },
    },
  });

  assert.equal(copyRes.failed.length, 0);
  assert.equal(copyRes.completed.length, 2);
  assert.deepEqual(calls, ['mkdir:Raw Shoots@dest-fld', 'copy:take1.mp4@fld-copy-1']);

  const moveCalls: string[] = [];
  const moveRes = await executeDriveToDriveTransfer({
    source: {
      accountId: 'acc-a',
      email: 'a@example.com',
      displayName: 'Account A',
      accessToken: 'tok-a',
    },
    destinations: [
      {
        id: 'd1',
        accountId: 'acc-a',
        email: 'a@example.com',
        displayName: 'Account A',
        accessToken: 'tok-a',
        folderId: 'dest-fld',
        folderName: 'Backups',
      },
    ],
    items: [folder],
    operation: 'move',
    adapters: {
      moveSameAccount: async (_tok, file, destFolderId) => {
        moveCalls.push(`move:${file.id}->${destFolderId}`);
        return { ...file, parents: [destFolderId] };
      },
    },
  });

  assert.equal(moveRes.completed.length, 1);
  assert.deepEqual(moveCalls, ['move:fld-src->dest-fld']);
});

test('executeDriveToDriveTransfer fans out across multiple different accounts and only trashes source on Move if all succeed', async () => {
  const file1 = makeDriveFile({ id: 'f1', name: 'final-cut.mp4', size: '2048' });
  const file2 = makeDriveFile({ id: 'f2', name: 'failing-clip.mp4', size: '1024' });

  const trashed: string[] = [];
  const transferred: string[] = [];

  const result = await executeDriveToDriveTransfer({
    source: {
      accountId: 'acc-a',
      email: 'a@example.com',
      displayName: 'Account A',
      accessToken: 'tok-a',
    },
    destinations: [
      {
        id: 'dest-b',
        accountId: 'acc-b',
        email: 'b@example.com',
        displayName: 'Account B',
        accessToken: 'tok-b',
        folderId: 'b-root',
        folderName: 'My Drive',
      },
      {
        id: 'dest-c',
        accountId: 'acc-c',
        email: 'c@example.com',
        displayName: 'Account C',
        accessToken: 'tok-c',
        folderId: 'c-inbox',
        folderName: 'Client Inbox',
      },
    ],
    items: [file1, file2],
    operation: 'move',
    adapters: {
      transferCrossAccount: async (_srcTok, destTok, file, destFolderId) => {
        if (file.id === 'f2' && destTok === 'tok-c') {
          throw new Error('Quota exceeded on Account C');
        }
        transferred.push(`${file.id}->${destTok}:${destFolderId}`);
        return {
          created: makeDriveFile({ id: `new-${file.id}-${destTok}`, name: file.name }),
          bytesTransferred: Number(file.size || 0),
        };
      },
      trashSourceFile: async (_srcTok, fileId) => {
        trashed.push(fileId);
      },
    },
  });

  assert.deepEqual(transferred, [
    'f1->tok-b:b-root',
    'f1->tok-c:c-inbox',
    'f2->tok-b:b-root',
  ]);
  assert.equal(result.completed.length, 3);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].itemId, 'f2');
  // f1 succeeded on BOTH B and C so it was trashed; f2 failed on C so source was preserved!
  assert.deepEqual(trashed, ['f1']);
  assert.deepEqual(result.sourceTrashedIds, ['f1']);
});

test('executeDriveToDriveTransfer respects skip-existing conflict policy', async () => {
  const file1 = makeDriveFile({ id: 'f1', name: 'existing.mp4' });
  const file2 = makeDriveFile({ id: 'f2', name: 'fresh.mp4' });

  const result = await executeDriveToDriveTransfer({
    source: {
      accountId: 'acc-a',
      email: 'a@example.com',
      displayName: 'Account A',
      accessToken: 'tok-a',
    },
    destinations: [
      {
        id: 'dest-b',
        accountId: 'acc-b',
        email: 'b@example.com',
        displayName: 'Account B',
        accessToken: 'tok-b',
        folderId: 'b-root',
        folderName: 'My Drive',
      },
    ],
    items: [file1, file2],
    operation: 'copy',
    conflictPolicy: 'skip-existing',
    adapters: {
      listChildren: async () => [makeDriveFile({ id: 'old', name: 'EXISTING.mp4' })],
      transferCrossAccount: async (_s, _d, file) => ({
        created: makeDriveFile({ id: `copied-${file.id}`, name: file.name }),
        bytesTransferred: 512,
      }),
    },
  });

  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].itemName, 'existing.mp4');
  assert.equal(result.completed.length, 1);
  assert.equal(result.completed[0].itemName, 'fresh.mp4');
});

test('transferFileCrossAccount streams large binary files via bounded HTTP Range chunks without buffering whole file', async () => {
  const chunkSize = 256 * 1024; // 256 KB
  const totalSize = 600 * 1024; // 600 KB -> 3 chunks (256 KB, 256 KB, 88 KB)
  const fullData = new Uint8Array(totalSize);
  for (let i = 0; i < totalSize; i++) {
    fullData[i] = i % 251;
  }

  const receivedRanges: string[] = [];
  const uploadedContentRanges: string[] = [];
  const assembled = new Uint8Array(totalSize);

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers || {});
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'POST' && url.includes('uploadType=resumable')) {
      assert.equal(headers.get('Authorization'), 'Bearer dst-tok');
      assert.equal(headers.get('X-Upload-Content-Length'), String(totalSize));
      return new Response(null, {
        status: 200,
        headers: { Location: 'https://upload.example.test/session-1' },
      });
    }

    if (method === 'GET' && url.includes('alt=media')) {
      assert.equal(headers.get('Authorization'), 'Bearer src-tok');
      const rangeHeader = headers.get('Range');
      assert.ok(rangeHeader, 'Expected HTTP Range header for large file streaming');
      receivedRanges.push(rangeHeader);
      const match = rangeHeader.match(/^bytes=(\d+)-(\d+)$/);
      assert.ok(match);
      const start = Number(match[1]);
      const end = Number(match[2]);
      const slice = fullData.slice(start, end + 1);
      return new Response(slice, {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        },
      });
    }

    if (method === 'PUT' && url === 'https://upload.example.test/session-1') {
      const contentRange = headers.get('Content-Range') || '';
      uploadedContentRanges.push(contentRange);
      const match = contentRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      assert.ok(match);
      const start = Number(match[1]);
      const end = Number(match[2]);
      const bodyBlob = init?.body as Blob;
      const bytes = new Uint8Array(await bodyBlob.arrayBuffer());
      assembled.set(bytes, start);

      if (end + 1 < totalSize) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${end}` },
        });
      }
      return new Response(
        JSON.stringify({
          id: 'dest-file-1',
          name: 'raw-4k-master.mov',
          mimeType: 'video/quicktime',
          size: String(totalSize),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;

  const largeFile = makeDriveFile({
    id: 'src-4k-1',
    name: 'raw-4k-master.mov',
    mimeType: 'video/quicktime',
    size: String(totalSize),
  });

  const res = await transferFileCrossAccount(
    'src-tok',
    'dst-tok',
    largeFile,
    'dest-folder-1',
    undefined,
    {
      streamingThresholdBytes: 300 * 1024,
      chunkBytes: chunkSize,
      fetchFn: mockFetch,
    }
  );

  assert.equal(res.created.id, 'dest-file-1');
  assert.equal(res.bytesTransferred, totalSize);
  assert.deepEqual(receivedRanges, [
    'bytes=0-262143',
    'bytes=262144-524287',
    'bytes=524288-614399',
  ]);
  assert.deepEqual(uploadedContentRanges, [
    'bytes 0-262143/614400',
    'bytes 262144-524287/614400',
    'bytes 524288-614399/614400',
  ]);
  assert.deepEqual(assembled, fullData);
});

test('transferFileCrossAccount falls back cleanly if source ignores Range and returns 200 OK', async () => {
  const totalSize = 300 * 1024;
  const payload = new Uint8Array(totalSize).fill(42);
  let putCalls = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    if (method === 'POST' && url.includes('uploadType=resumable')) {
      return new Response(null, {
        status: 200,
        headers: { Location: 'https://upload.example.test/session-fallback' },
      });
    }
    if (method === 'GET' && url.includes('alt=media')) {
      // Simulate server returning 200 OK full body instead of 206 Partial Content
      return new Response(payload, { status: 200 });
    }
    if (method === 'PUT' && url === 'https://upload.example.test/session-fallback') {
      putCalls += 1;
      const headers = new Headers(init?.headers || {});
      const contentRange = headers.get('Content-Range') || '';
      const match = contentRange.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
      assert.ok(match);
      const end = Number(match[2]);
      if (end + 1 < totalSize) {
        return new Response(null, { status: 308, headers: { Range: `bytes=0-${end}` } });
      }
      return new Response(
        JSON.stringify({ id: 'fallback-file', name: 'clip.mp4', mimeType: 'video/mp4' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    throw new Error(`Unexpected fetch: ${method} ${url}`);
  }) as typeof fetch;

  const res = await transferFileCrossAccount(
    'src-tok',
    'dst-tok',
    makeDriveFile({ id: 'f-fb', name: 'clip.mp4', size: String(totalSize) }),
    'dest-fld',
    undefined,
    {
      streamingThresholdBytes: 128 * 1024,
      chunkBytes: 256 * 1024,
      fetchFn: mockFetch,
    }
  );

  assert.equal(res.created.id, 'fallback-file');
  assert.equal(res.bytesTransferred, totalSize);
  assert.equal(putCalls, 2);
});
