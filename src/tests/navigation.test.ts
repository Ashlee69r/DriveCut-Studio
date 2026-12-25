import { expect, test, type Page, type Route } from '@playwright/test';
import { deflateSync } from 'node:zlib';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': 'Location, Range',
};

interface MockDriveState {
  myDriveFiles: Array<Record<string, unknown>>;
  sharedFiles: Array<Record<string, unknown>>;
  trashedFiles: Array<Record<string, unknown>>;
  uploadInitRequests: Array<{ url: string; body: Record<string, unknown> }>;
  uploadPutRequests: number;
  createdFolders: Array<Record<string, unknown>>;
  trashedIds: string[];
  restoredIds: string[];
  starredUpdates: Array<{ id: string; starred: boolean }>;
  deletedIds: string[];
  permissionsByFileId: Record<string, Array<Record<string, unknown>>>;
  createdPermissions: Array<{ fileId: string; body: Record<string, unknown> }>;
  copiedFiles: Array<{ sourceId: string; body: Record<string, unknown>; created: Record<string, unknown> }>;
  downloadedFileIds: string[];
  movedFiles: Array<{ id: string; addParents: string; removeParents: string }>;
}

function createInitialMockState(): MockDriveState {
  return {
    myDriveFiles: [
      {
        id: 'folder-projects',
        name: 'Client Projects',
        mimeType: 'application/vnd.google-apps.folder',
        modifiedTime: '2026-11-18T10:00:00.000Z',
        parents: ['root'],
        capabilities: {
          canEdit: true,
          canRename: true,
          canTrash: true,
          canAddChildren: true,
        },
      },
      {
        id: 'file-intro-clip',
        name: 'studio-intro.mp4',
        mimeType: 'video/mp4',
        size: '4194304',
        modifiedTime: '2026-11-18T09:30:00.000Z',
        parents: ['root'],
        capabilities: {
          canEdit: true,
          canRename: true,
          canTrash: true,
          canDownload: true,
        },
      },
    ],
    sharedFiles: [
      {
        id: 'shared-folder-broll',
        name: 'Shared B-Roll Footage',
        mimeType: 'application/vnd.google-apps.folder',
        modifiedTime: '2026-11-17T15:20:00.000Z',
        shared: true,
        sharingUser: {
          displayName: 'Alex Rivera',
          emailAddress: 'alex@example.com',
        },
      },
      {
        id: 'shared-clip-1',
        name: 'shared-aerial.mp4',
        mimeType: 'video/mp4',
        size: '8388608',
        modifiedTime: '2026-11-17T14:00:00.000Z',
        shared: true,
        sharingUser: {
          displayName: 'Alex Rivera',
          emailAddress: 'alex@example.com',
        },
      },
    ],
    trashedFiles: [
      {
        id: 'trashed-clip-1',
        name: 'old-draft-cut.mp4',
        mimeType: 'video/mp4',
        size: '2097152',
        modifiedTime: '2026-11-10T10:00:00.000Z',
        trashed: true,
      },
    ],
    uploadInitRequests: [],
    uploadPutRequests: 0,
    createdFolders: [],
    trashedIds: [],
    restoredIds: [],
    starredUpdates: [],
    deletedIds: [],
    permissionsByFileId: {
      'file-intro-clip': [
        {
          id: 'perm-owner-1',
          type: 'user',
          role: 'owner',
          emailAddress: 'karmanarchy1978@gmail.com',
          displayName: 'DriveCut Tester',
        },
        {
          id: 'perm-existing-viewer',
          type: 'user',
          role: 'reader',
          emailAddress: 'alex@example.com',
          displayName: 'Alex Rivera',
        },
      ],
      'folder-projects': [
        {
          id: 'perm-owner-folder',
          type: 'user',
          role: 'owner',
          emailAddress: 'karmanarchy1978@gmail.com',
          displayName: 'DriveCut Tester',
        },
      ],
    },
    createdPermissions: [],
    copiedFiles: [],
    downloadedFileIds: [],
    movedFiles: [],
  };
}

async function setupMockEnvironment(page: Page): Promise<MockDriveState> {
  const state = createInitialMockState();

  await page.addInitScript(() => {
    window.__DRIVECUT_E2E_AUTH__ = {
      user: {
        uid: 'e2e-user-01',
        email: 'karmanarchy1978@gmail.com',
        displayName: 'DriveCut Tester',
      },
      accessToken: 'e2e-mock-oauth-token',
    };
  });

  await page.route('https://www.googleapis.com/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (request.method() === 'OPTIONS') {
      await route.fulfill({
        status: 204,
        headers: CORS_HEADERS,
      });
      return;
    }

    // Shared Drives endpoint
    if (url.pathname === '/drive/v3/drives' && request.method() === 'GET') {
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ drives: [] }),
      });
      return;
    }

    // Quota monitor endpoint
    if (url.pathname === '/drive/v3/about') {
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storageQuota: {
            limit: String(15 * 1024 * 1024 * 1024),
            usage: String(2 * 1024 * 1024 * 1024),
            usageInDrive: String(1900 * 1024 * 1024),
            usageInDriveTrash: String(148 * 1024 * 1024),
          },
        }),
      });
      return;
    }

    // Multipart cloud sync create/update vs Resumable upload initiation
    if (
      url.pathname === '/upload/drive/v3/files' &&
      request.method() === 'POST'
    ) {
      if (url.searchParams.get('uploadType') === 'multipart') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: 'cloud-sync-file-1' }),
        });
        return;
      }

      const metadata = JSON.parse(request.postData() || '{}') as Record<string, unknown>;
      state.uploadInitRequests.push({ url: request.url(), body: metadata });
      const sessionIdx = state.uploadInitRequests.length;
      await route.fulfill({
        status: 200,
        headers: {
          ...CORS_HEADERS,
          Location: `https://www.googleapis.com/upload/drive/v3/resumable-session-e2e-${sessionIdx}`,
        },
        body: '',
      });
      return;
    }

    if (
      url.pathname.startsWith('/upload/drive/v3/files/') &&
      request.method() === 'PATCH'
    ) {
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'cloud-sync-file-1' }),
      });
      return;
    }

    // Resumable upload chunk PUT
    const resumableMatch = url.pathname.match(
      /^\/upload\/drive\/v3\/resumable-session-e2e-(\d+)$/
    );
    if (resumableMatch && request.method() === 'PUT') {
      state.uploadPutRequests += 1;
      const sessionIndex = Number(resumableMatch[1]) - 1;
      const matchedMeta =
        state.uploadInitRequests[sessionIndex]?.body ??
        state.uploadInitRequests[state.uploadInitRequests.length - 1]?.body;
      const uploadedName =
        typeof matchedMeta?.name === 'string' ? matchedMeta.name : 'uploaded-asset.mp4';
      const uploadedMime =
        typeof matchedMeta?.mimeType === 'string' ? matchedMeta.mimeType : 'video/mp4';
      const parents = Array.isArray(matchedMeta?.parents) ? matchedMeta.parents : ['root'];

      const createdFile = {
        id: `uploaded-e2e-${state.uploadPutRequests}`,
        name: uploadedName,
        mimeType: uploadedMime,
        size: String(request.postDataBuffer()?.byteLength ?? 1024),
        modifiedTime: '2026-11-18T22:00:00.000Z',
        parents,
        capabilities: {
          canEdit: true,
          canRename: true,
          canTrash: true,
          canDownload: true,
        },
      };
      if (parents.includes('root')) {
        state.myDriveFiles.unshift(createdFile);
      }

      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify(createdFile),
      });
      return;
    }

    // Drive folder creation
    if (url.pathname === '/drive/v3/files' && request.method() === 'POST') {
      const body = JSON.parse(request.postData() || '{}') as Record<string, unknown>;
      const parents = Array.isArray(body.parents) ? body.parents : ['root'];
      const createdFolder = {
        id: `created-folder-e2e-${state.createdFolders.length + 1}`,
        name: typeof body.name === 'string' ? body.name : 'Untitled Folder',
        mimeType:
          typeof body.mimeType === 'string'
            ? body.mimeType
            : 'application/vnd.google-apps.folder',
        modifiedTime: '2026-11-21T18:00:00.000Z',
        parents,
        capabilities: {
          canEdit: true,
          canRename: true,
          canTrash: true,
          canAddChildren: true,
        },
      };
      state.createdFolders.push(createdFolder);
      if (parents.includes('root')) {
        state.myDriveFiles.unshift(createdFolder);
      }
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify(createdFolder),
      });
      return;
    }

    // Drive file listing & search
    if (url.pathname === '/drive/v3/files' && request.method() === 'GET') {
      const query = url.searchParams.get('q') || '';
      const fields = url.searchParams.get('fields') || '';

      // Storage breakdown query asks only for mimeType,size
      if (fields === 'nextPageToken,files(mimeType,size)') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              { mimeType: 'video/mp4', size: '1200000000' },
              { mimeType: 'audio/mpeg', size: '250000000' },
              { mimeType: 'image/png', size: '300000000' },
              { mimeType: 'application/pdf', size: '400000000' },
            ],
          }),
        });
        return;
      }

      if (query.includes('.drivecut-studio-sync.json')) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: [] }),
        });
        return;
      }

      if (query.includes('trashed = true')) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: state.trashedFiles }),
        });
        return;
      }

      const containsMatch = query.match(/name contains '([^']*)'/);
      let files: Array<Record<string, unknown>>;

      if (containsMatch) {
        const needle = containsMatch[1].toLowerCase();
        const pool = query.includes('sharedWithMe = true')
          ? state.sharedFiles
          : query.includes("'me' in owners")
            ? state.myDriveFiles
            : [...state.myDriveFiles, ...state.sharedFiles];
        files = pool.filter((f) =>
          String(f.name || '')
            .toLowerCase()
            .includes(needle)
        );
      } else if (query.includes("'folder-projects' in parents")) {
        const movedIntoProjects = state.myDriveFiles.filter(
          (f) => Array.isArray(f.parents) && f.parents.includes('folder-projects')
        );
        files = [
          ...movedIntoProjects,
          {
            id: 'proj-brief-1',
            name: 'project-brief.pdf',
            mimeType: 'application/pdf',
            size: '102400',
            modifiedTime: '2026-11-18T11:00:00.000Z',
            parents: ['folder-projects'],
          },
        ];
      } else if (query.includes("'root' in parents")) {
        files = state.myDriveFiles.filter(
          (f) => !Array.isArray(f.parents) || f.parents.includes('root')
        );
      } else {
        files = query.includes('sharedWithMe = true')
          ? state.sharedFiles
          : state.myDriveFiles;
      }

      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      });
      return;
    }

    // Google Drive Permissions API v3 (/drive/v3/files/{fileId}/permissions[/{permId}])
    const permMatch = url.pathname.match(
      /^\/drive\/v3\/files\/([^/]+)\/permissions(?:\/([^/]+))?$/
    );
    if (permMatch) {
      const targetFileId = decodeURIComponent(permMatch[1]);
      const permId = permMatch[2] ? decodeURIComponent(permMatch[2]) : null;
      const currentList = state.permissionsByFileId[targetFileId] || [
        {
          id: `perm-owner-${targetFileId}`,
          type: 'user',
          role: 'owner',
          emailAddress: 'karmanarchy1978@gmail.com',
          displayName: 'DriveCut Tester',
        },
      ];

      if (request.method() === 'GET' && !permId) {
        state.permissionsByFileId[targetFileId] = currentList;
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({ permissions: currentList }),
        });
        return;
      }

      if (request.method() === 'POST' && !permId) {
        const body = JSON.parse(request.postData() || '{}') as Record<string, unknown>;
        const newPerm: Record<string, unknown> = {
          id:
            body.type === 'anyone'
              ? 'anyoneWithLink'
              : `perm-${Date.now()}-${state.createdPermissions.length + 1}`,
          type: body.type,
          role: body.role,
          ...(typeof body.emailAddress === 'string'
            ? {
                emailAddress: body.emailAddress,
                displayName: body.emailAddress.split('@')[0],
              }
            : {}),
          ...(typeof body.allowFileDiscovery === 'boolean'
            ? { allowFileDiscovery: body.allowFileDiscovery }
            : {}),
        };
        state.permissionsByFileId[targetFileId] = [
          ...currentList.filter((p) => p.id !== newPerm.id),
          newPerm,
        ];
        state.createdPermissions.push({ fileId: targetFileId, body });
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify(newPerm),
        });
        return;
      }

      if (request.method() === 'PATCH' && permId) {
        const body = JSON.parse(request.postData() || '{}') as Record<string, unknown>;
        let updatedPerm: Record<string, unknown> | null = null;
        state.permissionsByFileId[targetFileId] = currentList.map((p) => {
          if (p.id === permId) {
            updatedPerm = { ...p, ...body };
            return updatedPerm;
          }
          return p;
        });
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify(updatedPerm || { id: permId, ...body }),
        });
        return;
      }

      if (request.method() === 'DELETE' && permId) {
        state.permissionsByFileId[targetFileId] = currentList.filter(
          (p) => p.id !== permId
        );
        await route.fulfill({
          status: 204,
          headers: CORS_HEADERS,
          body: '',
        });
        return;
      }
    }

    // Google Drive file copy endpoint: POST /drive/v3/files/{fileId}/copy
    const copyMatch = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)\/copy$/);
    if (copyMatch && request.method() === 'POST') {
      const sourceId = decodeURIComponent(copyMatch[1]);
      const body = JSON.parse(request.postData() || '{}') as Record<string, unknown>;
      const source = [...state.myDriveFiles, ...state.sharedFiles].find(
        (f) => f.id === sourceId
      );
      const copyId = `copy-e2e-${state.copiedFiles.length + 1}`;
      const copyName =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim()
          : `${String(source?.name || 'file')} (Copy)`;
      const duplicated: Record<string, unknown> = {
        ...(source || { mimeType: 'video/mp4', size: '4194304' }),
        id: copyId,
        name: copyName,
        modifiedTime: '2026-11-22T11:00:00.000Z',
        webViewLink: `https://drive.google.com/file/d/${copyId}/view`,
        parents: Array.isArray(body.parents)
          ? body.parents
          : Array.isArray(source?.parents)
            ? source.parents
            : ['root'],
      };
      state.myDriveFiles.unshift(duplicated);
      state.copiedFiles.push({ sourceId, body, created: duplicated });
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify(duplicated),
      });
      return;
    }

    // Trash / restore / star / rename / delete / media download file endpoints
    if (url.pathname.startsWith('/drive/v3/files/')) {
      const targetId = decodeURIComponent(
        url.pathname.replace('/drive/v3/files/', '')
      );
      if (request.method() === 'GET' && url.searchParams.get('alt') === 'media') {
        state.downloadedFileIds.push(targetId);
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'video/mp4' },
          body: Buffer.from(`mock-drive-media-payload-${targetId}`),
        });
        return;
      }
      if (request.method() === 'PATCH') {
        const body = JSON.parse(request.postData() || '{}') as Record<
          string,
          unknown
        >;
        if (body.trashed === true) {
          state.trashedIds.push(targetId);
          const item = state.myDriveFiles.find((f) => f.id === targetId);
          if (item) {
            state.trashedFiles.unshift({ ...item, trashed: true });
          }
          state.myDriveFiles = state.myDriveFiles.filter(
            (f) => f.id !== targetId
          );
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: targetId, trashed: true }),
          });
          return;
        }
        if (body.trashed === false) {
          state.restoredIds.push(targetId);
          const item = state.trashedFiles.find((f) => f.id === targetId);
          state.trashedFiles = state.trashedFiles.filter((f) => f.id !== targetId);
          const restored = item ? { ...item, trashed: false, parents: ['root'] } : { id: targetId, trashed: false };
          state.myDriveFiles.unshift(restored);
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(restored),
          });
          return;
        }
        if (typeof body.starred === 'boolean') {
          state.starredUpdates.push({ id: targetId, starred: body.starred });
          let updatedFile: Record<string, unknown> | null = null;
          state.myDriveFiles = state.myDriveFiles.map((f) => {
            if (f.id === targetId) {
              updatedFile = { ...f, starred: body.starred };
              return updatedFile;
            }
            return f;
          });
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(
              updatedFile || { id: targetId, starred: body.starred }
            ),
          });
          return;
        }
        if (typeof body.name === 'string') {
          let updatedFile: Record<string, unknown> | null = null;
          state.myDriveFiles = state.myDriveFiles.map((f) => {
            if (f.id === targetId) {
              updatedFile = { ...f, name: body.name };
              return updatedFile;
            }
            return f;
          });
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(
              updatedFile || { id: targetId, name: body.name }
            ),
          });
          return;
        }
        const addParents = url.searchParams.get('addParents');
        if (addParents) {
          const removeParents = url.searchParams.get('removeParents') || '';
          state.movedFiles.push({ id: targetId, addParents, removeParents });
          let movedFile: Record<string, unknown> | null = null;
          state.myDriveFiles = state.myDriveFiles.map((f) => {
            if (f.id === targetId) {
              movedFile = { ...f, parents: [addParents] };
              return movedFile;
            }
            return f;
          });
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
            body: JSON.stringify(
              movedFile || { id: targetId, parents: [addParents] }
            ),
          });
          return;
        }
      }
      if (request.method() === 'DELETE') {
        state.deletedIds.push(targetId);
        state.myDriveFiles = state.myDriveFiles.filter(
          (f) => f.id !== targetId
        );
        state.trashedFiles = state.trashedFiles.filter(
          (f) => f.id !== targetId
        );
        await route.fulfill({
          status: 204,
          headers: CORS_HEADERS,
          body: '',
        });
        return;
      }
    }

    await route.fulfill({
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
  });

  return state;
}

test.describe('Critical Navigation, Tab Switching, and Upload E2E Flow', () => {
  test('signs in, switches across all main tabs, and initiates a file upload', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // 1. Land on unauthenticated welcome screen and sign in
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        name: /Organize shared Drive folders, throttle uploads, and cut videos/i,
      })
    ).toBeVisible();

    const signInButton = page.getByRole('button', {
      name: 'Sign in with Google to Connect Drive',
    });
    await expect(signInButton).toBeVisible();
    await signInButton.click();

    // Workspace loads with authenticated user and My Drive listing
    await expect(page.getByText('karmanarchy1978@gmail.com')).toBeVisible();
    await expect(page.getByText('Client Projects')).toBeVisible();
    await expect(page.getByText('studio-intro.mp4')).toBeVisible();

    // 2. Switch between all main tabs via header navigation
    const headerNav = page.locator('header nav');

    const mainRegion = page.getByRole('main');

    await headerNav.getByRole('button', { name: 'Shared Folders' }).click();
    await expect(
      mainRegion.getByRole('button', { name: 'Shared with me' })
    ).toBeVisible();
    await expect(mainRegion.getByText('Shared B-Roll Footage')).toBeVisible();

    await headerNav.getByRole('button', { name: 'Media Bank' }).click();
    await expect(mainRegion.getByRole('button', { name: /^Active Bin \(/ })).toBeVisible();
    await expect(mainRegion.getByRole('button', { name: /^All Drive Media \(/ })).toBeVisible();

    await headerNav.getByRole('button', { name: 'Video Studio' }).click();
    await expect(
      mainRegion.getByRole('button', { name: 'Browse Media Bank' })
    ).toBeVisible();
    await expect(
      mainRegion.getByRole('combobox', { name: 'Canvas aspect ratio' })
    ).toBeVisible();

    await headerNav.getByRole('button', { name: 'Activity Log' }).click();
    await expect(
      mainRegion.getByRole('heading', { name: 'Activity Log' })
    ).toBeVisible();

    // Verify Alt+1..5 keyboard shortcut switching works across main tabs
    await page.keyboard.press('Alt+2');
    await expect(mainRegion.getByText('Shared B-Roll Footage')).toBeVisible();

    await page.keyboard.press('Alt+1');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // 3. Open Upload Manager and initiate a file upload
    await page.getByRole('button', { name: /^Upload$/ }).click();
    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await expect(uploadPanel).toBeVisible();
    await expect(uploadPanel.getByText('Destination: My Drive')).toBeVisible();

    // Select a bandwidth preset before queuing the file
    await uploadPanel.getByRole('button', { name: /High-Speed/i }).click();
    await expect(uploadPanel.getByText('High-Speed · 10.00 MB/s')).toBeVisible();

    // Initiate file upload via the dropzone file input
    const fileInput = uploadPanel.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'e2e-upload-clip.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('mock-video-bytes-for-drivecut-e2e-upload-test'),
    });

    // Verify upload API was called and UI reflects transfer completion + toast + Activity Log
    await expect.poll(() => mockState.uploadInitRequests.length).toBe(1);
    await expect.poll(() => mockState.uploadPutRequests).toBe(1);
    expect(mockState.uploadInitRequests[0].body.name).toBe('e2e-upload-clip.mp4');

    await expect(uploadPanel.getByText('e2e-upload-clip.mp4', { exact: true })).toBeVisible();
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible();
    await expect(page.getByText('Upload complete', { exact: true })).toBeVisible();

    // Close Upload Manager with Esc, switch to Activity Log, and verify upload was logged
    await page.keyboard.press('Escape');
    await expect(uploadPanel).toBeHidden();

    await headerNav.getByRole('button', { name: 'Activity Log' }).click();
    await expect(mainRegion.getByText('e2e-upload-clip.mp4')).toBeVisible();
  });

  test('activates Batch Select mode and deletes multiple files simultaneously with confirmation safety', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Activate Batch Select mode
    const batchSelectBtn = mainRegion.getByRole('button', {
      name: 'Batch Select',
      exact: true,
    });
    await batchSelectBtn.click();
    await expect(batchSelectBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(
      mainRegion.getByText(/Batch Select Mode — click rows or cards/i)
    ).toBeVisible();
    await expect(
      mainRegion.getByRole('button', { name: 'Delete Selected', exact: true })
    ).toBeDisabled();

    // Select both items by clicking rows/items in Batch Select mode
    await mainRegion.getByText('Client Projects').click();
    await mainRegion.getByText('studio-intro.mp4').click();
    await expect(mainRegion.getByText('2 items selected')).toBeVisible();

    const deleteSelectedBtn = mainRegion.getByRole('button', {
      name: 'Delete Selected (2)',
    });
    await expect(deleteSelectedBtn).toBeEnabled();

    // Trigger Delete Selected and test confirmation Cancel guardrail first
    await deleteSelectedBtn.click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(
      confirmDialog.getByRole('heading', { name: 'Move 2 items to Trash?' })
    ).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).toBeHidden();
    expect(mockState.trashedIds).toHaveLength(0);

    // Re-open confirmation and confirm simultaneous batch delete
    await deleteSelectedBtn.click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog
      .getByRole('button', { name: 'Move to Trash (2)' })
      .click();

    await expect.poll(() => mockState.trashedIds.length).toBe(2);
    expect(new Set(mockState.trashedIds)).toEqual(
      new Set(['folder-projects', 'file-intro-clip'])
    );
    await expect(mainRegion.getByText('Client Projects')).toBeHidden();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeHidden();

    // Verify deletions were logged in Activity Log
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Activity Log' })
      .click();
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
  });

  test('persists Recent Searches in localStorage and lets users jump back to previous navigation points', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    const searchInput = page.getByRole('searchbox', {
      name: 'Global Google Drive search',
    });

    // Search for a folder and click it to jump there and record the navigation point
    await searchInput.click();
    await expect(
      page.getByRole('region', { name: 'Recent searches' })
    ).toBeVisible();

    await searchInput.fill('Client');
    const resultsPopover = page.getByRole('region', { name: 'Search results' });
    await expect(resultsPopover.getByText('Client Projects')).toBeVisible();
    await resultsPopover.getByText('Client Projects').click();

    // Navigated inside Client Projects
    await expect(mainRegion.getByText('project-brief.pdf')).toBeVisible();

    // Also record a direct Enter search
    await searchInput.fill('studio');
    await searchInput.press('Enter');
    await searchInput.press('Escape');

    // Reload the app and sign in again to verify localStorage persistence
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Focus empty search bar to inspect persisted Recent Searches
    await searchInput.click();
    const recentRegion = page.getByRole('region', { name: 'Recent searches' });
    await expect(recentRegion).toBeVisible();
    await expect(recentRegion.getByText('studio')).toBeVisible();
    await expect(recentRegion.getByText('Client', { exact: true })).toBeVisible();

    // Quick-jump back to the previous folder navigation point directly from Recent Searches
    await recentRegion
      .getByRole('button', { name: /Client Projects/i })
      .click();
    await expect(mainRegion.getByText('project-brief.pdf')).toBeVisible();
  });

  test('shows Suggested Searches from Drive cache based on cached folders and recent files', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    const searchInput = page.getByRole('searchbox', {
      name: 'Global Google Drive search',
    });
    await searchInput.click();

    const suggestedRegion = page.getByRole('region', {
      name: 'Suggested searches',
    });
    await expect(suggestedRegion).toBeVisible();
    await expect(suggestedRegion.getByText('Client Projects')).toBeVisible();
    await expect(suggestedRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Clicking a suggested folder search runs that query and shows search results
    await suggestedRegion.getByText('Client Projects').click();
    const resultsPopover = page.getByRole('region', { name: 'Search results' });
    await expect(resultsPopover).toBeVisible();
    await expect(resultsPopover.getByText('Client Projects')).toBeVisible();
  });

  test('batch renames multiple selected items in DriveBrowser and logs an Activity Log entry per change', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Activate Batch Select and select multiple items
    await mainRegion
      .getByRole('button', { name: 'Batch Select', exact: true })
      .click();
    await mainRegion.getByText('Client Projects').click();
    await mainRegion.getByText('studio-intro.mp4').click();

    // Open Batch Rename modal from the DriveBrowser multi-selection toolbar
    await mainRegion
      .getByRole('button', { name: 'Rename', exact: true })
      .click();
    const renameDialog = page.getByRole('dialog');
    await expect(renameDialog).toBeVisible();
    await expect(
      renameDialog.getByRole('heading', { name: 'Batch Rename Selected Items' })
    ).toBeVisible();

    // Define a Prefix/Suffix naming pattern
    await renameDialog
      .getByPlaceholder('e.g. 2026_Final_')
      .fill('2026_');
    await expect(renameDialog.getByText('2026_Client Projects')).toBeVisible();
    await expect(renameDialog.getByText('2026_studio-intro.mp4')).toBeVisible();

    // Apply batch rename in Google Drive
    await renameDialog
      .getByRole('button', { name: 'Confirm & Rename 2 Files' })
      .click();
    await expect(renameDialog).toBeHidden();

    await expect(mainRegion.getByText('2026_Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('2026_studio-intro.mp4')).toBeVisible();

    // Verify individual Activity Log entries were recorded for each renamed item
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Activity Log' })
      .click();
    await expect(
      mainRegion.getByText('Batch rename: Client Projects → 2026_Client Projects')
    ).toBeVisible();
    await expect(
      mainRegion.getByText('Batch rename: studio-intro.mp4 → 2026_studio-intro.mp4')
    ).toBeVisible();
  });

  test('saves, loads across page reloads, and deletes custom Render Profiles in Video Studio', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();

    await expect(mainRegion.getByLabel('Render Profiles')).toBeVisible();

    // Configure custom resolution, bitrate, FPS, and codec
    await mainRegion.getByLabel('Export width').fill('1920');
    await mainRegion.getByLabel('Export height').fill('1080');
    await mainRegion.getByLabel('Target bitrate Mbps').fill('12');
    await mainRegion.getByLabel('Frame rate fps').fill('60');
    await mainRegion.getByLabel('Video codec').selectOption('vp9');

    // Save custom combination as a named Render Profile
    await mainRegion.getByRole('button', { name: 'Save Profile' }).click();
    await mainRegion.getByLabel('Render profile name').fill('YouTube 1080p60');
    await mainRegion.getByRole('button', { name: 'Confirm Save' }).click();

    await expect(
      mainRegion.getByText('1920×1080', { exact: true })
    ).toBeVisible();
    await expect(
      mainRegion.getByText('12 Mbps · 60 fps · VP9', { exact: true })
    ).toBeVisible();

    // Switch to a built-in Render Preset to change active output settings
    await mainRegion.locator('#render-preset-select').selectOption('480p-mobile');
    await expect(mainRegion.getByLabel('Export width')).toHaveValue('854');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('480');
    await expect(mainRegion.getByLabel('Target bitrate Mbps')).toHaveValue('1.5');
    await expect(mainRegion.getByLabel('Frame rate fps')).toHaveValue('24');

    // Reload page and sign back in to verify Render Profiles persist in localStorage
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();

    // Load the saved Render Profile
    const profileSelect = mainRegion.getByLabel('Render Profiles');
    await profileSelect.selectOption({
      label: 'YouTube 1080p60 (1920×1080 · 12M · VP9)',
    });

    await expect(mainRegion.getByLabel('Export width')).toHaveValue('1920');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('1080');
    await expect(mainRegion.getByLabel('Target bitrate Mbps')).toHaveValue('12');
    await expect(mainRegion.getByLabel('Frame rate fps')).toHaveValue('60');
    await expect(mainRegion.getByLabel('Video codec')).toHaveValue('vp9');

    // Delete the saved Render Profile
    await mainRegion
      .getByRole('button', { name: 'Delete render profile' })
      .click();
    await expect(profileSelect).toHaveValue('');
    await expect(
      profileSelect.locator('option', { hasText: 'YouTube 1080p60' })
    ).toHaveCount(0);
  });

  test('exports Activity Log history to a local CSV file with accurate records', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Generate an upload activity record
    await page.getByRole('button', { name: /^Upload$/ }).click();
    const uploadPanel = page.getByRole('complementary', {
      name: 'Upload Manager',
    });
    await uploadPanel.locator('input[type="file"]').setInputFiles({
      name: 'audit-record-clip.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.from('csv-export-audit-bytes'),
    });
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // Navigate to Activity Log and trigger Export CSV
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Activity Log' })
      .click();
    await expect(
      mainRegion.getByRole('heading', { name: 'Activity Log' })
    ).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await mainRegion.getByRole('button', { name: 'Export CSV' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toMatch(
      /^drivecut-activity-log-\d{4}-\d{2}-\d{2}\.csv$/
    );

    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const csvText = Buffer.concat(chunks).toString('utf8');

    expect(csvText).toContain(
      'Timestamp,Action,Item Name,Location / Folder,Size (Bytes),Details,Status'
    );
    expect(csvText).toContain('Uploaded,audit-record-clip.mp4');
    expect(csvText).toContain('Completed');
  });

  test('queues offline metadata star edit, auto-syncs on reconnection, and logs Offline Sync in Activity Log', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Go offline
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(
      page.getByText(/Offline mode — viewing cached Drive folders/i)
    ).toBeVisible();

    // Queue a Star edit while offline
    await mainRegion
      .getByRole('row', { name: /studio-intro\.mp4/i })
      .getByRole('button', { name: /Toggle star offline/i })
      .click();

    await expect(page.getByText('Star queued for Offline Sync')).toBeVisible();
    expect(mockState.starredUpdates).toHaveLength(0);

    // Reconnect and verify queued metadata sync + Offline Sync log entry
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));

    await expect.poll(() => mockState.starredUpdates.length).toBe(1);
    expect(mockState.starredUpdates[0]).toEqual({
      id: 'file-intro-clip',
      starred: true,
    });

    await page
      .locator('header nav')
      .getByRole('button', { name: 'Activity Log' })
      .click();
    await expect(
      mainRegion.getByRole('button', { name: 'Offline Sync' })
    ).toBeVisible();
    await mainRegion.getByRole('button', { name: 'Offline Sync' }).click();
    await expect(mainRegion.getByText(/Offline Queue \(1 edit\)/i)).toBeVisible();
  });

  test('opens Trash & Duplicates to restore trashed files and exposes Video Studio MP4/Undo controls', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .getByRole('button', { name: 'Trash & Duplicates' })
      .click();

    await expect(
      mainRegion.getByRole('heading', { name: 'Trash & Duplicate Finder' })
    ).toBeVisible();
    await expect(mainRegion.getByText('old-draft-cut.mp4')).toBeVisible();

    // Restore trashed file in 1 click
    await mainRegion.getByRole('button', { name: 'Restore' }).click();
    await expect.poll(() => mockState.restoredIds.length).toBe(1);
    expect(mockState.restoredIds[0]).toBe('trashed-clip-1');
    await expect(mainRegion.getByText('old-draft-cut.mp4')).toBeHidden();

    // Check Duplicate Finder tab inside Trash & Duplicates
    await mainRegion.getByRole('button', { name: /Duplicate Finder/i }).click();
    await expect(
      mainRegion.getByRole('button', { name: /Rescan Drive/i })
    ).toBeVisible();

    // Check Video Studio MP4 export format selector + Undo/Redo controls
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    await expect(mainRegion.getByLabel('Export format')).toBeVisible();
    await mainRegion.getByLabel('Export format').selectOption('mp4');
    await expect(mainRegion.getByLabel('Export format')).toHaveValue('mp4');
    await expect(mainRegion.getByText('4 Mbps · 30 fps · H.264')).toBeVisible();
    await expect(
      mainRegion.getByText(/WebCodecs H\.264|H\.264 WebCodecs unavailable/i)
    ).toBeVisible();
    await expect(
      mainRegion.getByRole('button', { name: 'Undo' })
    ).toBeDisabled();
    await expect(
      mainRegion.getByRole('button', { name: 'Redo' })
    ).toBeDisabled();
  });

  test('decodes audio PCM and renders interactive canvas waveform with peaks, silence gaps, and scrub needle', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    // Build a real 2.0s 8kHz 16-bit mono PCM WAV:
    // [0.0..0.6s] loud 440Hz tone (0.95), [0.6..1.4s] silence (0.0), [1.4..2.0s] tone (0.45)
    const sampleRate = 8000;
    const totalSamples = sampleRate * 2;
    const wavBytes = Buffer.alloc(44 + totalSamples * 2);
    wavBytes.write('RIFF', 0);
    wavBytes.writeUInt32LE(36 + totalSamples * 2, 4);
    wavBytes.write('WAVE', 8);
    wavBytes.write('fmt ', 12);
    wavBytes.writeUInt32LE(16, 16); // PCM chunk size
    wavBytes.writeUInt16LE(1, 20); // PCM format
    wavBytes.writeUInt16LE(1, 22); // mono
    wavBytes.writeUInt32LE(sampleRate, 24);
    wavBytes.writeUInt32LE(sampleRate * 2, 28);
    wavBytes.writeUInt16LE(2, 32);
    wavBytes.writeUInt16LE(16, 34);
    wavBytes.write('data', 36);
    wavBytes.writeUInt32LE(totalSamples * 2, 40);
    for (let i = 0; i < totalSamples; i += 1) {
      const t = i / sampleRate;
      let sample = 0;
      if (t < 0.6) {
        sample = Math.sin(2 * Math.PI * 440 * t) * 0.95;
      } else if (t >= 1.4) {
        sample = Math.sin(2 * Math.PI * 440 * t) * 0.45;
      }
      wavBytes.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
    }

    // Valid 1x1 transparent PNG for timeline still clip
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1sAAAAASUVORK5CYII=',
      'base64'
    );

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'file-still-1',
                name: 'cover-frame.png',
                mimeType: 'image/png',
                size: String(pngBytes.byteLength),
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
              },
              {
                id: 'file-audio-bed',
                name: 'audio-bed.wav',
                mimeType: 'audio/wav',
                size: String(wavBytes.byteLength),
                modifiedTime: '2026-11-18T10:05:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/file-audio-bed*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'audio/wav' },
          body: wavBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/file-still-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();

    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('cover-frame.png')).toBeVisible();
    await expect(mainRegion.getByText('audio-bed.wav')).toBeVisible();

    // Add both assets to Media Bank and open in Video Studio
    const addToBinButtons = mainRegion.getByRole('button', { name: 'Add to Bin' });
    await addToBinButtons.first().click();
    await addToBinButtons.first().click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(2\)/i })
      .click();

    // Verify Audio Waveform panel decoded the WAV and rendered peak + silence gap markers
    await expect(mainRegion.getByText('Audio Waveform')).toBeVisible();
    await expect(mainRegion.getByText('Bg Music: audio-bed.wav')).toBeVisible();
    await expect(mainRegion.getByText(/^[1-9]\d* peaks?$/)).toBeVisible();
    await expect(mainRegion.getByText(/^[1-9]\d*% silence$/)).toBeVisible();

    const firstPeakBtn = mainRegion.getByRole('button', { name: /^Peak 00:/ }).first();
    await expect(firstPeakBtn).toBeVisible();
    await firstPeakBtn.click();

    const firstGapBtn = mainRegion.getByRole('button', { name: /^Gap 00:/ }).first();
    await expect(firstGapBtn).toBeVisible();
    await firstGapBtn.click();
    await expect(mainRegion.getByText(/00:00\.[56] \/ 00:04\.0/)).toBeVisible();

    const zoomControl = mainRegion.getByTestId('timeline-zoom-slider-control');
    await expect(zoomControl).toBeVisible();
    const zoomTrack = mainRegion.getByTestId('timeline-zoom-track');
    const zoomSlider = zoomControl.getByRole('slider', { name: 'Timeline zoom' });
    await expect(zoomSlider).toBeVisible();
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('100%');

    const waveformCanvas = mainRegion.getByLabel('Timeline audio waveform');
    await expect(waveformCanvas).toBeVisible();
    const box = await waveformCanvas.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThan(100);
    const baseTrackBox = await zoomTrack.boundingBox();
    expect(baseTrackBox).not.toBeNull();

    // Expand timeline horizontally via zoom slider (300%) for finer cut inspection
    await zoomSlider.fill('300');
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('300%');
    const expandedTrackBox = await zoomTrack.boundingBox();
    const expandedCanvasBox = await waveformCanvas.boundingBox();
    expect(expandedTrackBox!.width).toBeGreaterThan(baseTrackBox!.width * 2.2);
    expect(expandedCanvasBox!.width).toBeGreaterThan(box!.width * 2.2);
    await expect(mainRegion.getByRole('slider', { name: 'Timeline ruler' })).toBeVisible();

    // Step in via '+' keyboard shortcut (300% -> 325%) and step back via Zoom out button (325% -> 300%)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('=');
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('325%');
    await zoomControl.getByRole('button', { name: 'Zoom out timeline' }).click();
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('300%');

    // Contract timeline horizontally (50%) and then reset cleanly back to 100%
    await zoomSlider.fill('50');
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('50%');
    const contractedTrackBox = await zoomTrack.boundingBox();
    expect(contractedTrackBox!.width).toBeLessThan(baseTrackBox!.width * 0.7);

    await zoomControl.getByRole('button', { name: 'Reset timeline zoom' }).click();
    await expect(zoomControl.getByRole('button', { name: 'Reset timeline zoom' })).toHaveText('100%');

    // Clicking halfway across the waveform canvas scrubs the timeline playhead to ~00:02.0
    const resetCanvasBox = await waveformCanvas.boundingBox();
    await page.mouse.click(
      resetCanvasBox!.x + resetCanvasBox!.width * 0.5,
      resetCanvasBox!.y + resetCanvasBox!.height * 0.5
    );
    await expect(mainRegion.getByText('00:02.0 / 00:04.0')).toBeVisible();

    // Align clip cut boundary directly to the playhead's audio marker position (4.0s -> 2.0s)
    const alignCutBtn = mainRegion.getByRole('button', { name: 'Align Cut' });
    await expect(alignCutBtn).toBeEnabled();
    await alignCutBtn.click();
    await expect(mainRegion.getByText('00:02.0 / 00:02.0')).toBeVisible();
    await expect(mainRegion.getByText('#1 · 2.0s')).toBeVisible();
  });

  test('tracks timeline commands and reverts/re-applies edits with Undo and Redo in Video Studio header', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1sAAAAASUVORK5CYII=',
      'base64'
    );

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'cmd-clip-1',
                name: 'scene-one.png',
                mimeType: 'image/png',
                size: String(pngBytes.byteLength),
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/cmd-clip-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await mainRegion.getByRole('button', { name: 'Add to Bin' }).click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(1\)/i })
      .click();

    const headerUndoRedo = mainRegion.getByRole('group', {
      name: 'Timeline undo and redo',
    });
    const undoBtn = headerUndoRedo.getByRole('button', { name: 'Undo' });
    const redoBtn = headerUndoRedo.getByRole('button', { name: 'Redo' });

    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await expect(undoBtn).toBeEnabled();
    await expect(redoBtn).toBeDisabled();

    // Command 2: Duplicate clip
    await mainRegion.getByRole('button', { name: 'Duplicate clip' }).click();
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();
    await expect(mainRegion.getByText('Last action: Duplicate scene-one.png')).toBeVisible();

    // Command 3: Change Entry Transition of selected duplicate clip
    await mainRegion
      .locator('select', { has: page.locator('option[value="fade-black"]') })
      .selectOption('fade-black');
    await expect(
      mainRegion.getByText('Last action: Set entry transition (scene-one.png)')
    ).toBeVisible();

    // Undo Entry Transition -> reverts last action to Duplicate
    await undoBtn.click();
    await expect(mainRegion.getByText('Last action: Duplicate scene-one.png')).toBeVisible();
    await expect(redoBtn).toBeEnabled();

    // Undo Duplicate -> back to 1 clip
    await undoBtn.click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await expect(mainRegion.getByText('Last action: Add scene-one.png')).toBeVisible();

    // Redo Duplicate + Redo Entry Transition via header Redo button
    await redoBtn.click();
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();
    await redoBtn.click();
    await expect(
      mainRegion.getByText('Last action: Set entry transition (scene-one.png)')
    ).toBeVisible();
    await expect(redoBtn).toBeDisabled();

    // Command 4: Change Canvas Aspect Ratio to 9:16 and undo/redo via header buttons
    const aspectSelect = mainRegion.getByLabel('Canvas aspect ratio');
    await aspectSelect.selectOption('9:16');
    await expect(aspectSelect).toHaveValue('9:16');
    await expect(
      mainRegion.getByText('Last action: Set aspect ratio (9:16 Vertical)')
    ).toBeVisible();

    await undoBtn.click();
    await expect(aspectSelect).toHaveValue('16:9');
    await expect(redoBtn).toBeEnabled();

    await redoBtn.click();
    await expect(aspectSelect).toHaveValue('9:16');

    // Command 5: Clear timeline and restore both clips via header Undo button
    await mainRegion.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(mainRegion.getByText('Storyboard Timeline (0 clips)')).toBeVisible();
    await expect(
      mainRegion.getByText('Last action: Clear timeline (2 clips)')
    ).toBeVisible();

    await undoBtn.click();
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();
  });

  test('scans My Drive and Trash for hash and name duplicates in TrashView and permanently deletes selected copies', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Populate My Drive + Trash with hash-matched renamed copies and name-matched copies
    mockState.myDriveFiles.push(
      {
        id: 'dup-hash-original',
        name: 'master-reel.mp4',
        mimeType: 'video/mp4',
        size: '10485760',
        md5Checksum: '9988776655443322',
        modifiedTime: '2026-11-01T10:00:00.000Z',
        parents: ['root'],
      },
      {
        id: 'dup-hash-renamed',
        name: 'master-reel-final-export.mp4',
        mimeType: 'video/mp4',
        size: '10485760',
        md5Checksum: '9988776655443322',
        modifiedTime: '2026-11-05T10:00:00.000Z',
        parents: ['root'],
      },
      {
        id: 'dup-name-active',
        name: 'old-draft-cut (1).mp4',
        mimeType: 'video/mp4',
        size: '2097152',
        md5Checksum: 'differenthash001',
        modifiedTime: '2026-11-09T10:00:00.000Z',
        parents: ['root'],
      }
    );

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page.getByRole('button', { name: 'Trash & Duplicates' }).click();

    await mainRegion.getByRole('button', { name: /Duplicate Finder/i }).click();

    // Verify scope scans both My Drive & Trash and flags both hash and name duplicate groups
    await expect(mainRegion.getByText(/My Drive \+ 1 Trash/)).toBeVisible();
    await expect(mainRegion.getByText('Hash Match')).toBeVisible();
    await expect(mainRegion.getByText('Name Match')).toBeVisible();
    await expect(mainRegion.getByText('master-reel-final-export.mp4')).toBeVisible();
    await expect(mainRegion.getByText('old-draft-cut.mp4')).toBeVisible();
    await expect(mainRegion.getByText('In Trash')).toBeVisible();

    // Filter to Identical Hash only, then return to All Matches
    await mainRegion.getByRole('button', { name: /Identical Hash \(1\)/ }).click();
    await expect(mainRegion.getByText('master-reel-final-export.mp4')).toBeVisible();
    await expect(mainRegion.getByText('old-draft-cut.mp4')).toBeHidden();
    await mainRegion.getByRole('button', { name: /All Matches \(2\)/ }).click();

    // Select extra/trashed duplicates while keeping primary originals
    await mainRegion
      .getByRole('button', { name: 'Select Duplicates (Keep 1st)' })
      .click();
    await expect(
      mainRegion.getByText(/Selected: 2 files · 12\.0 MB to free/i)
    ).toBeVisible();

    // Permanently delete selected duplicates to free Drive storage
    await mainRegion
      .getByRole('button', { name: 'Delete Forever (2)' })
      .click();
    const confirmDialog = page.getByRole('dialog');
    await expect(
      confirmDialog.getByRole('heading', { name: 'Permanently delete 2 duplicate files?' })
    ).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete Forever (2)' }).click();

    await expect.poll(() => mockState.deletedIds.length).toBe(2);
    expect(new Set(mockState.deletedIds)).toEqual(
      new Set(['dup-hash-renamed', 'trashed-clip-1'])
    );
    await expect(
      mainRegion.getByText('No matching duplicate files detected')
    ).toBeVisible();
  });

  test('supports full keyboard shortcuts across Navigation, Media Bank, Video Studio timeline, and KeyboardShortcutsModal', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1sAAAAASUVORK5CYII=',
      'base64'
    );

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'shortcut-img-1',
                name: 'hero-frame.png',
                mimeType: 'image/png',
                size: String(pngBytes.byteLength),
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/shortcut-img-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('hero-frame.png')).toBeVisible();

    // 1. Open KeyboardShortcutsModal with '?' and inspect all 3 groups + category filters
    await page.keyboard.press('?');
    const shortcutsDialog = page.getByRole('dialog', { name: 'Keyboard Shortcuts' });
    await expect(shortcutsDialog).toBeVisible();
    await expect(shortcutsDialog.getByText('Open Workspace Settings & Backup')).toBeVisible();
    await expect(shortcutsDialog.getByText('Navigation & Workspace', { exact: true })).toBeVisible();
    await expect(shortcutsDialog.getByText('Media Bank Interactions', { exact: true })).toBeVisible();
    await expect(shortcutsDialog.getByText('Video Studio Timeline Controls', { exact: true })).toBeVisible();

    await shortcutsDialog.getByRole('button', { name: 'Video Studio', exact: true }).click();
    await expect(shortcutsDialog.getByText('Video Studio Timeline Controls', { exact: true })).toBeVisible();
    await expect(shortcutsDialog.getByText('Mute or unmute selected video clip audio')).toBeVisible();
    await expect(shortcutsDialog.getByText('Align clip cut boundary to playback playhead')).toBeVisible();
    await expect(shortcutsDialog.getByText('Navigation & Workspace', { exact: true })).toBeHidden();

    // Close modal with '?'
    await page.keyboard.press('?');
    await expect(shortcutsDialog).toBeHidden();

    // Open Workspace Settings with Alt+, and close with Escape
    await page.keyboard.press('Alt+,');
    const settingsDialog = page.getByRole('dialog', { name: 'Workspace Settings' });
    await expect(settingsDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(settingsDialog).toBeHidden();

    // 2. Extended navigation Alt+8 -> Trash & Duplicates, then Alt+3 -> Media Bank
    await page.keyboard.press('Alt+8');
    await expect(
      mainRegion.getByRole('heading', { name: 'Trash & Duplicate Finder' })
    ).toBeVisible();

    await page.keyboard.press('Alt+3');
    await expect(mainRegion.getByRole('button', { name: /^Active Bin \(/ })).toBeVisible();

    // 3. Media Bank shortcuts: 'd' for All Drive Media, '3' for Images filter, '/' to focus search
    await page.keyboard.press('d');
    await expect(mainRegion.getByText('hero-frame.png')).toBeVisible();

    await page.keyboard.press('/');
    const bankSearch = mainRegion.getByPlaceholder(/Search name, AI tags, labels/i);
    await expect(bankSearch).toBeFocused();
    await bankSearch.evaluate((el) => (el as HTMLInputElement).blur());

    await mainRegion.getByRole('button', { name: 'Add to Bin' }).click();
    await page.keyboard.press('b');
    await expect(mainRegion.getByText('hero-frame.png')).toBeVisible();

    // Send active bin clips straight to Video Studio with Enter (ensure no button holds focus)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Enter');
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // 4. Video Studio timeline shortcuts: duplicate (Ctrl+D), undo (Ctrl+Z), redo (Ctrl+Shift+Z), scrub (L / Shift+ArrowRight / Home), zoom (+ / f), align cut (c), snap (s)
    await page.keyboard.press('Control+d');
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();

    await page.keyboard.press('Control+z');
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    await page.keyboard.press('Control+Shift+Z');
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();

    await page.keyboard.press('l');
    await expect(mainRegion.getByText('00:00.5 / 00:08.0')).toBeVisible();
    await page.keyboard.press('Shift+ArrowRight');
    await expect(mainRegion.getByText('00:02.5 / 00:08.0')).toBeVisible();

    await page.keyboard.press('=');
    await expect(mainRegion.getByText('125%')).toBeVisible();
    await page.keyboard.press('f');
    await expect(
      mainRegion.getByRole('button', { name: 'Reset timeline zoom' })
    ).toHaveText('100%');

    await page.keyboard.press('c');
    await expect(mainRegion.getByText('00:02.5 / 00:06.5')).toBeVisible();

    const snapBtn = mainRegion.getByRole('button', {
      name: 'Toggle timeline snapping',
    });
    await expect(snapBtn).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('s');
    await expect(snapBtn).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('s');
    await expect(snapBtn).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('Home');
    await expect(mainRegion.getByText('00:00.0 / 00:06.5')).toBeVisible();

    // 5. Open shortcuts modal inside Video Studio and confirm Active badge is shown
    await page.keyboard.press('?');
    await expect(shortcutsDialog).toBeVisible();
    await expect(shortcutsDialog.getByText('Active', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(shortcutsDialog).toBeHidden();
  });

  test('opens Share context menu for selected files in DriveBrowser and manages Google Drive permissions', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    const clipRow = mainRegion.getByRole('row', { name: /studio-intro\.mp4/i });
    await expect(clipRow).toBeVisible();

    // Select the file via checkbox, then right-click the row to open context menu
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await clipRow.click({ button: 'right' });

    const contextMenu = page.getByRole('menu', { name: 'File context menu' });
    await expect(contextMenu).toBeVisible();
    const shareMenuItem = contextMenu.getByRole('menuitem', { name: /^Share/ });
    await expect(shareMenuItem).toBeVisible();
    await shareMenuItem.click();

    // ShareModal loads Google Drive permissions for studio-intro.mp4
    const shareDialog = page.getByRole('dialog', { name: /Share "studio-intro\.mp4"/i });
    await expect(shareDialog).toBeVisible();
    await expect(shareDialog.getByText('Alex Rivera')).toBeVisible();
    await expect(shareDialog.getByText('2 people')).toBeVisible();

    // Invite a new collaborator as Editor
    await shareDialog
      .getByPlaceholder(/Enter email address/i)
      .fill('editor@example.com');
    await shareDialog.getByLabel('Invite role').selectOption('writer');
    await shareDialog.getByRole('button', { name: 'Add Access' }).click();

    await expect(shareDialog.getByText('editor@example.com', { exact: true })).toBeVisible();
    await expect(shareDialog.getByText('3 people')).toBeVisible();
    expect(mockState.createdPermissions[0]).toMatchObject({
      fileId: 'file-intro-clip',
      body: {
        type: 'user',
        role: 'writer',
        emailAddress: 'editor@example.com',
      },
    });

    // Update existing collaborator role from Viewer -> Commenter
    await shareDialog.getByLabel('Role for Alex Rivera').selectOption('commenter');
    await expect(
      shareDialog.getByText(/Updated role for alex@example\.com to Commenter/i)
    ).toBeVisible();

    // Toggle General Access from Restricted -> Anyone with the link (and upgrade to Commenter)
    await shareDialog.getByLabel('General access mode').selectOption('anyone');
    await expect(
      shareDialog.getByText(/Anyone on the internet with the link can view/i)
    ).toBeVisible();
    await shareDialog.getByLabel('General access role').selectOption('commenter');
    await expect(
      shareDialog.getByText(/Anyone on the internet with the link can comment on/i)
    ).toBeVisible();

    // Remove collaborator access
    await shareDialog.getByRole('button', { name: 'Remove access for Alex Rivera' }).click();
    await expect(shareDialog.getByText('Alex Rivera')).toBeHidden();
    await expect(shareDialog.getByText('2 people')).toBeVisible();

    await shareDialog.getByRole('button', { name: 'Done' }).click();
    await expect(shareDialog).toBeHidden();

    // Verify Share events were recorded in Activity Log
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Activity Log' })
      .click();
    await expect(
      mainRegion.getByText(/Granted Editor access to editor@example\.com/i)
    ).toBeVisible();
    await expect(
      mainRegion.getByText(/Removed access for alex@example\.com/i)
    ).toBeVisible();
  });

  test('exports and imports DriveCut configuration JSON (folder labels, Media Bank, and render profiles) in Settings', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // 1. Tag 'Client Projects' with a custom Folder Label ('Broadcast Cuts')
    const folderRow = mainRegion.getByRole('row', { name: /Client Projects/i });
    await folderRow.getByTitle('Assign folder labels').click();
    const tagDialog = page.getByRole('dialog');
    await expect(tagDialog).toBeVisible();
    await tagDialog
      .getByPlaceholder(/New label name/i)
      .fill('Broadcast Cuts');
    await tagDialog.getByRole('button', { name: 'Create' }).click();
    await tagDialog
      .locator('label', { hasText: 'Broadcast Cuts' })
      .locator('input[type="checkbox"]')
      .check();
    await tagDialog.getByRole('button', { name: 'Done' }).click();
    await expect(tagDialog).toBeHidden();

    // 2. Add 'studio-intro.mp4' to Media Bank
    const clipRow = mainRegion.getByRole('row', { name: /studio-intro\.mp4/i });
    await clipRow.getByTitle('Add to Media Bank').click();
    await expect(
      mainRegion.getByText('In Media Bank', { exact: true })
    ).toBeVisible();

    // 3. Create a custom Render Profile in Video Studio
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    await mainRegion.getByLabel('Export width').fill('1920');
    await mainRegion.getByLabel('Export height').fill('1080');
    await mainRegion.getByLabel('Target bitrate Mbps').fill('8');
    await mainRegion.getByRole('button', { name: 'Save Profile' }).click();
    await mainRegion
      .getByLabel('Render profile name')
      .fill('Broadcast 1080p');
    await mainRegion.getByRole('button', { name: 'Confirm Save' }).click();
    await expect(
      mainRegion.getByLabel('Render Profiles').locator('option', {
        hasText: 'Broadcast 1080p',
      })
    ).toHaveCount(1);

    // 4. Open Settings modal and export configuration JSON
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settingsDialog = page.getByRole('dialog', { name: 'Workspace Settings' });
    await expect(settingsDialog).toBeVisible();
    await expect(settingsDialog.getByText('5 · 1 folders')).toBeVisible();
    await expect(settingsDialog.getByText('1 item', { exact: true })).toBeVisible();
    await expect(settingsDialog.getByText('1 profile', { exact: true })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await settingsDialog.getByRole('button', { name: 'Export JSON' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^drivecut-config-\d{4}-\d{2}-\d{2}\.json$/
    );

    const stream = await download.createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const exportedJsonText = Buffer.concat(chunks).toString('utf8');
    const parsedExport = JSON.parse(exportedJsonText) as {
      schema: string;
      version: number;
      folderTags: { labels: Array<{ name: string }>; taggedFolders: Record<string, unknown> };
      mediaBankFiles: Array<{ name: string }>;
      renderProfiles: Array<{ name: string }>;
    };
    expect(parsedExport.schema).toBe('drivecut-studio-config');
    expect(parsedExport.version).toBe(1);
    expect(parsedExport.folderTags.labels.some((l) => l.name === 'Broadcast Cuts')).toBe(true);
    expect(Object.keys(parsedExport.folderTags.taggedFolders)).toContain('folder-projects');
    expect(parsedExport.mediaBankFiles.map((f) => f.name)).toContain('studio-intro.mp4');
    expect(parsedExport.renderProfiles.map((p) => p.name)).toContain('Broadcast 1080p');

    await settingsDialog.getByRole('button', { name: 'Done' }).click();

    // 5. Simulate a fresh session / device by clearing localStorage + IndexedDB & reloading
    await page.evaluate(async () => {
      localStorage.clear();
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase('drivecut_metadata_cache_v1');
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    });
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // Open Settings and verify fresh session has default empty state
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(settingsDialog).toBeVisible();
    await expect(settingsDialog.getByText('4 · 0 folders')).toBeVisible();
    await expect(settingsDialog.getByText('0 items', { exact: true })).toBeVisible();
    await expect(settingsDialog.getByText('0 profiles', { exact: true })).toBeVisible();

    // Verify invalid JSON file displays a clear validation error
    const fileInput = settingsDialog.getByLabel('Import configuration JSON file');
    await fileInput.setInputFiles({
      name: 'corrupt-config.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{not valid json'),
    });
    await expect(settingsDialog.getByText(/Invalid JSON syntax/i)).toBeVisible();

    // Upload valid exported JSON backup and restore
    await fileInput.setInputFiles({
      name: 'backup.json',
      mimeType: 'application/json',
      buffer: Buffer.from(exportedJsonText, 'utf8'),
    });
    await expect(settingsDialog.getByText('backup.json', { exact: true })).toBeVisible();
    await settingsDialog
      .getByRole('radio', { name: /Replace existing/i })
      .check();
    await settingsDialog
      .getByRole('button', { name: 'Restore Configuration' })
      .click();

    await expect(settingsDialog.getByText('5 · 1 folders')).toBeVisible();
    await expect(settingsDialog.getByText('1 item', { exact: true })).toBeVisible();
    await expect(settingsDialog.getByText('1 profile', { exact: true })).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Done' }).click();

    // 6. Verify restored Folder Labels, Media Bank items, and Render Profiles across views
    await page.getByRole('button', { name: /Broadcast Cuts/i }).click();
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    const profileSelect = mainRegion.getByLabel('Render Profiles');
    await expect(
      profileSelect.locator('option', { hasText: 'Broadcast 1080p' })
    ).toHaveCount(1);
    await profileSelect.selectOption({
      label: 'Broadcast 1080p (1920×1080 · 8M · Auto)',
    });
    await expect(mainRegion.getByLabel('Export width')).toHaveValue('1920');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('1080');
  });

  test('magnetically snaps playhead to clip cut boundaries and clip trim edges to playback playhead with Snap toggle', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1sAAAAASUVORK5CYII=',
      'base64'
    );

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'snap-clip-1',
                name: 'snap-clip-1.png',
                mimeType: 'image/png',
                size: String(pngBytes.byteLength),
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
              },
              {
                id: 'snap-clip-2',
                name: 'snap-clip-2.png',
                mimeType: 'image/png',
                size: String(pngBytes.byteLength),
                modifiedTime: '2026-11-18T10:02:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/snap-clip-*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();

    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('snap-clip-1.png')).toBeVisible();
    await expect(mainRegion.getByText('snap-clip-2.png')).toBeVisible();

    const addButtons = mainRegion.getByRole('button', { name: 'Add to Bin' });
    await addButtons.first().click();
    await addButtons.first().click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(2\)/i })
      .click();

    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();
    await expect(mainRegion.getByText('00:00.0 / 00:08.0')).toBeVisible();

    // 1. Verify Snap On toggle is active by default and ruler displays magnetic cut markers
    const snapToggle = mainRegion.getByRole('button', {
      name: 'Toggle timeline snapping',
    });
    await expect(snapToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(snapToggle).toContainText('Snap On');
    await expect(mainRegion.getByTestId('timeline-ruler-snap-marker')).toHaveCount(1);

    // 2. Click Timeline Ruler slightly left of 4.0s cut seam (0.49 * width -> ~3.92s)
    //    Magnetic snapping pulls playhead directly to 00:04.0 and shows the snap guide & badge
    const ruler = mainRegion.getByRole('slider', { name: 'Timeline ruler' });
    await ruler.scrollIntoViewIfNeeded();
    const rulerBox = await ruler.boundingBox();
    expect(rulerBox).not.toBeNull();
    await ruler.click({
      position: {
        x: Math.round(rulerBox!.width * 0.49),
        y: Math.round(rulerBox!.height * 0.5),
      },
    });
    await expect(mainRegion.getByText('00:04.0 / 00:08.0')).toBeVisible();
    await expect(mainRegion.getByTestId('timeline-snap-badge')).toContainText(
      'Cut #1 / #2'
    );
    await expect(mainRegion.getByTestId('timeline-snap-guide')).toBeVisible();

    // 3. Toggle Snap Off and verify ruler cut markers hide and free scrubbing does NOT snap to 4.0s
    await snapToggle.click();
    await expect(snapToggle).toHaveAttribute('aria-pressed', 'false');
    await expect(snapToggle).toContainText('Snap Off');
    await expect(mainRegion.getByTestId('timeline-ruler-snap-marker')).toHaveCount(0);
    await ruler.scrollIntoViewIfNeeded();
    await ruler.click({
      position: {
        x: Math.round(rulerBox!.width * 0.49),
        y: Math.round(rulerBox!.height * 0.5),
      },
    });
    await expect(mainRegion.getByText(/00:03\.[89] \/ 00:08\.0/)).toBeVisible();
    await expect(mainRegion.getByTestId('timeline-snap-badge')).toHaveCount(0);

    // 4. Re-enable Snap On via keyboard shortcut 'S', move playhead to ~6.0s inside Clip #2, then drag Clip #2's
    //    right-edge trim handle left toward the playhead (6.0s) to magnetically align the cut
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('s');
    await expect(snapToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(mainRegion.getByTestId('timeline-ruler-snap-marker')).toHaveCount(1);
    await ruler.scrollIntoViewIfNeeded();
    await ruler.click({
      position: {
        x: Math.round(rulerBox!.width * 0.75),
        y: Math.round(rulerBox!.height * 0.5),
      },
    });
    await expect(mainRegion.getByText('00:06.0 / 00:08.0')).toBeVisible();

    const trimHandle = mainRegion.getByRole('separator', {
      name: 'Trim end of clip #2',
    });
    await trimHandle.scrollIntoViewIfNeeded();
    const rulerBoxAfterScroll = await ruler.boundingBox();
    const handleBox = await trimHandle.boundingBox();
    expect(rulerBoxAfterScroll).not.toBeNull();
    expect(handleBox).not.toBeNull();
    const handleCenterX = handleBox!.x + handleBox!.width / 2;
    const handleCenterY = handleBox!.y + handleBox!.height / 2;
    // Target X slightly off 6.0s (at ~5.95s) so magnetic snap locks onto Playhead (6.0s -> 2.0s clip duration)
    const targetSnapX = rulerBoxAfterScroll!.x + rulerBoxAfterScroll!.width * 0.745;

    await page.mouse.move(handleCenterX, handleCenterY);
    await page.mouse.down();
    await page.mouse.move(targetSnapX, handleCenterY, { steps: 10 });
    await expect(mainRegion.getByTestId('timeline-snap-badge')).toContainText(
      'Playhead'
    );
    await page.mouse.up();

    await expect(mainRegion.getByText('#2 · 2.0s')).toBeVisible();
    await expect(mainRegion.getByText('00:06.0 / 00:06.0')).toBeVisible();

    // 5. Undo restores Clip #2 back to 4.0s
    await mainRegion.getByRole('button', { name: 'Undo' }).click();
    await expect(mainRegion.getByText('#2 · 4.0s')).toBeVisible();
    await expect(mainRegion.getByText('00:06.0 / 00:08.0')).toBeVisible();

    // 6. Transport Playhead scrubber also snaps magnetically to cut boundary (4.0s)
    const transportSlider = mainRegion.getByRole('slider', {
      name: 'Timeline playhead',
    });
    await transportSlider.fill('3.95');
    await expect(mainRegion.getByText('00:04.0 / 00:08.0')).toBeVisible();
    await expect(mainRegion.getByTestId('timeline-snap-badge')).toContainText(
      'Cut #1 / #2'
    );

    // 7. Toggle Snap Off persists across page reload
    await snapToggle.click();
    await expect(snapToggle).toHaveAttribute('aria-pressed', 'false');
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    await expect(
      mainRegion.getByRole('button', { name: 'Toggle timeline snapping' })
    ).toHaveAttribute('aria-pressed', 'false');
  });

  test('displays real-time stereo L/R peak audio meters on audio-containing clips updating during playback and mute/undo', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    // Build a real 2.0s 8kHz 16-bit STEREO PCM WAV:
    // [0.0..1.0s]: L = 0.95 amplitude, R = 0.20 amplitude
    // [1.0..2.0s]: L = 0.15 amplitude, R = 0.85 amplitude
    const sampleRate = 8000;
    const totalFrames = sampleRate * 2;
    const dataBytes = totalFrames * 4; // 2 channels * 2 bytes
    const stereoWavBytes = Buffer.alloc(44 + dataBytes);
    stereoWavBytes.write('RIFF', 0);
    stereoWavBytes.writeUInt32LE(36 + dataBytes, 4);
    stereoWavBytes.write('WAVE', 8);
    stereoWavBytes.write('fmt ', 12);
    stereoWavBytes.writeUInt32LE(16, 16);
    stereoWavBytes.writeUInt16LE(1, 20); // PCM
    stereoWavBytes.writeUInt16LE(2, 22); // stereo (2 channels)
    stereoWavBytes.writeUInt32LE(sampleRate, 24);
    stereoWavBytes.writeUInt32LE(sampleRate * 4, 28);
    stereoWavBytes.writeUInt16LE(4, 32);
    stereoWavBytes.writeUInt16LE(16, 34);
    stereoWavBytes.write('data', 36);
    stereoWavBytes.writeUInt32LE(dataBytes, 40);
    for (let i = 0; i < totalFrames; i += 1) {
      const t = i / sampleRate;
      const carrier = Math.sin(2 * Math.PI * 440 * t);
      const ampL = t < 1.0 ? 0.95 : 0.15;
      const ampR = t < 1.0 ? 0.2 : 0.85;
      stereoWavBytes.writeInt16LE(Math.round(carrier * ampL * 32767), 44 + i * 4);
      stereoWavBytes.writeInt16LE(Math.round(carrier * ampR * 32767), 44 + i * 4 + 2);
    }

    // Visit initial page first so browser APIs (AudioContext, MediaRecorder) can synthesize a real stereo video/webm
    await page.goto('/');

    const webmBase64 = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      const cctx = canvas.getContext('2d')!;
      cctx.fillStyle = '#2563EB';
      cctx.fillRect(0, 0, 64, 48);

      const audioCtx = new AudioContext();
      const dest = audioCtx.createMediaStreamDestination();
      const oscL = audioCtx.createOscillator();
      const oscR = audioCtx.createOscillator();
      oscL.frequency.value = 440;
      oscR.frequency.value = 550;

      const gainL = audioCtx.createGain();
      const gainR = audioCtx.createGain();
      const t0 = audioCtx.currentTime;
      // Loud Left (0.95) & quiet Right (0.25) for first 0.7s, then silence through 2.2s
      gainL.gain.setValueAtTime(0.95, t0);
      gainL.gain.setValueAtTime(0.0, t0 + 0.7);
      gainR.gain.setValueAtTime(0.25, t0);
      gainR.gain.setValueAtTime(0.0, t0 + 0.7);

      const merger = audioCtx.createChannelMerger(2);
      oscL.connect(gainL);
      gainL.connect(merger, 0, 0);
      oscR.connect(gainR);
      gainR.connect(merger, 0, 1);
      merger.connect(dest);

      const stream = new MediaStream([
        ...canvas.captureStream(15).getVideoTracks(),
        ...dest.stream.getAudioTracks(),
      ]);

      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')
        ? 'video/webm;codecs=vp8,opus'
        : 'video/webm';
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream, { mimeType: mime });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const done = new Promise<string>((resolve) => {
        recorder.onstop = async () => {
          const blob = new Blob(chunks, { type: 'video/webm' });
          const arr = new Uint8Array(await blob.arrayBuffer());
          let bin = '';
          for (let i = 0; i < arr.length; i += 1) {
            bin += String.fromCharCode(arr[i]);
          }
          resolve(btoa(bin));
        };
      });

      recorder.start();
      oscL.start(t0);
      oscR.start(t0);
      await new Promise((r) => setTimeout(r, 2200));
      oscL.stop();
      oscR.stop();
      recorder.stop();
      const b64 = await done;
      await audioCtx.close().catch(() => {});
      return b64;
    });
    const stereoWebmBytes = Buffer.from(webmBase64, 'base64');

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'meter-video-1',
                name: 'stereo-interview.webm',
                mimeType: 'video/webm',
                size: String(stereoWebmBytes.byteLength),
                videoMediaMetadata: { durationMillis: '2200' },
                modifiedTime: '2026-11-20T10:00:00.000Z',
                parents: ['root'],
              },
              {
                id: 'meter-audio-bg',
                name: 'stereo-bed.wav',
                mimeType: 'audio/wav',
                size: String(stereoWavBytes.byteLength),
                modifiedTime: '2026-11-20T10:05:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/meter-video-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'video/webm' },
          body: stereoWebmBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/meter-audio-bg*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'audio/wav' },
          body: stereoWavBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();

    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('stereo-interview.webm')).toBeVisible();
    await expect(mainRegion.getByText('stereo-bed.wav')).toBeVisible();

    const addButtons = mainRegion.getByRole('button', { name: 'Add to Bin' });
    await addButtons.first().click();
    await addButtons.first().click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(2\)/i })
      .click();

    // 1. Verify clip #1 real-time L/R meter panel appears once audio is decoded
    const clipMeter = mainRegion.getByTestId('clip-audio-meter-1');
    await expect(clipMeter).toBeVisible();
    await expect(clipMeter.getByText('L/R Live')).toBeVisible();

    const clipLeftMeter = mainRegion.getByRole('meter', {
      name: 'Clip #1 left channel peak',
    });
    const clipRightMeter = mainRegion.getByRole('meter', {
      name: 'Clip #1 right channel peak',
    });
    await expect(clipLeftMeter).toBeVisible();
    await expect(clipRightMeter).toBeVisible();

    // Verify independent L/R channels on stereo background wav & clip
    const bgMeter = mainRegion.getByTestId('bg-audio-meter');
    await expect(bgMeter).toBeVisible();
    const bgLeftMeter = mainRegion.getByRole('meter', {
      name: 'Background audio left channel peak',
    });
    const bgRightMeter = mainRegion.getByRole('meter', {
      name: 'Background audio right channel peak',
    });

    const bgL0 = Number(await bgLeftMeter.getAttribute('aria-valuenow'));
    const bgR0 = Number(await bgRightMeter.getAttribute('aria-valuenow'));
    expect(bgL0).toBeGreaterThan(bgR0);

    // 2. Start live playback and verify meters dynamically update as playhead advances into quiet region
    const playBtn = mainRegion.getByRole('button', { name: 'Play preview' });
    await playBtn.scrollIntoViewIfNeeded();
    await playBtn.click();
    await expect
      .poll(async () => Number(await clipLeftMeter.getAttribute('aria-valuenow')), {
        timeout: 4000,
      })
      .toBeGreaterThan(25);

    // Wait until playback enters silent segment (> 0.8s, well before 2.2s end)
    await expect
      .poll(async () => Number(await clipLeftMeter.getAttribute('aria-valuenow')), {
        timeout: 4000,
      })
      .toBeLessThan(15);

    // Pause playback if still playing, reset playhead to 0.2s, and test Mute -> Undo
    const pauseBtn = mainRegion.getByRole('button', { name: 'Pause preview' });
    if (await pauseBtn.isVisible()) {
      await pauseBtn.click();
    }
    await mainRegion.getByRole('slider', { name: 'Timeline playhead' }).fill('0.2');
    await expect
      .poll(async () => Number(await clipLeftMeter.getAttribute('aria-valuenow')))
      .toBeGreaterThan(25);

    // Mute clip #1 directly from its L/R meter toggle
    await clipMeter.getByRole('button', { name: 'Mute clip #1', exact: true }).click();
    await expect(mainRegion.getByTestId('clip-audio-meter-db-1')).toHaveText('MUTED');
    await expect(clipLeftMeter).toHaveAttribute('aria-valuenow', '0');
    await expect(clipRightMeter).toHaveAttribute('aria-valuenow', '0');

    // Undo restores unmuted L/R live metering
    await mainRegion.getByRole('button', { name: 'Undo' }).click();
    await expect(clipMeter.getByText('L/R Live')).toBeVisible();
    await expect
      .poll(async () => Number(await clipLeftMeter.getAttribute('aria-valuenow')))
      .toBeGreaterThan(25);
  });

  test('applies WebGL shader filters (Grayscale, Sepia, Contrast adjust) to Video Studio preview canvas and exported video', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const buildSolidColorPng = (r: number, g: number, b: number): Buffer => {
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
          c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        crcTable[n] = c >>> 0;
      }
      const crc32 = (buf: Buffer): number => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i += 1) {
          c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
      };
      const makeChunk = (type: string, data: Buffer): Buffer => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const crcInput = Buffer.concat([typeBuf, data]);
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc32(crcInput), 0);
        return Buffer.concat([len, typeBuf, data, crcBuf]);
      };

      const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(4, 0);
      ihdr.writeUInt32BE(4, 4);
      ihdr[8] = 8; // bit depth
      ihdr[9] = 6; // RGBA
      const rawScanlines = Buffer.alloc(4 * (1 + 4 * 4));
      for (let y = 0; y < 4; y += 1) {
        const rowOffset = y * 17;
        rawScanlines[rowOffset] = 0;
        for (let x = 0; x < 4; x += 1) {
          const px = rowOffset + 1 + x * 4;
          rawScanlines[px] = r;
          rawScanlines[px + 1] = g;
          rawScanlines[px + 2] = b;
          rawScanlines[px + 3] = 255;
        }
      }
      const compressed = deflateSync(rawScanlines);
      return Buffer.concat([
        sig,
        makeChunk('IHDR', ihdr),
        makeChunk('IDAT', compressed),
        makeChunk('IEND', Buffer.alloc(0)),
      ]);
    };

    const orangePng = buildSolidColorPng(220, 90, 40);

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'shader-img-1',
                name: 'shader-sample.png',
                mimeType: 'image/png',
                size: String(orangePng.byteLength),
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/shader-img-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: orangePng,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('shader-sample.png')).toBeVisible();
    await mainRegion.getByRole('button', { name: 'Add to Bin' }).click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(1\)/i })
      .click();

    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    const previewCanvas = mainRegion.locator('canvas').first();
    await expect(previewCanvas).toHaveAttribute('data-filter-engine', 'webgl');

    const sampleCenterPixel = async () => {
      return previewCanvas.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const ctx = c.getContext('2d');
        if (!ctx) return null;
        const data = ctx.getImageData(
          Math.floor(c.width / 2),
          Math.floor(c.height / 2),
          1,
          1
        ).data;
        return { r: data[0], g: data[1], b: data[2], a: data[3] };
      });
    };

    // 1. Original image renders orange-red pixels
    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return px && px.r > 190 && px.g > 60 && px.g < 120 && px.b < 70;
      })
      .toBe(true);

    const filtersPanel = mainRegion.getByRole('region', { name: 'Video Filters' });
    await expect(filtersPanel).toBeVisible();
    await expect(filtersPanel.getByText('WebGL GLSL')).toBeVisible();

    const filterGroup = filtersPanel.getByRole('group', {
      name: 'WebGL color filter preset',
    });

    // 2. Apply Grayscale WebGL shader -> R, G, B equalize near Rec.709 luminance (~114)
    await filterGroup.getByRole('button', { name: 'Grayscale' }).click();
    await expect(
      filterGroup.getByRole('button', { name: 'Grayscale' })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(mainRegion.getByText(/FX: Grayscale/)).toBeVisible();

    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return (
          px !== null &&
          Math.abs(px.r - px.g) <= 2 &&
          Math.abs(px.g - px.b) <= 2 &&
          px.r > 95 &&
          px.r < 140
        );
      })
      .toBe(true);

    // 2b. Toggle Compare Raw to temporarily bypass shader, then restore
    const compareRawButton = filtersPanel.getByRole('button', { name: /Compare Raw/i });
    await compareRawButton.click();
    await expect(
      filtersPanel.getByRole('button', { name: /Bypassing FX/i })
    ).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return px && px.r > 190 && px.g > 60 && px.g < 120 && px.b < 70;
      })
      .toBe(true);
    await filtersPanel.getByRole('button', { name: /Bypassing FX/i }).click();
    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return px !== null && Math.abs(px.r - px.g) <= 2;
      })
      .toBe(true);

    // 3. Apply Sepia WebGL shader -> warm R > G > B ordering
    await filterGroup.getByRole('button', { name: 'Sepia' }).click();
    await expect(mainRegion.getByText(/FX: Sepia/)).toBeVisible();

    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return px !== null && px.r > px.g && px.g > px.b && px.r > 140;
      })
      .toBe(true);

    const sepiaPixelBeforeContrast = await sampleCenterPixel();

    // 4. Adjust Contrast slider to 150% -> updates pixel output and timeline metadata
    const contrastSlider = filtersPanel.getByRole('slider', { name: 'Clip contrast' });
    await contrastSlider.fill('1.5');
    await expect(filtersPanel.getByTestId('clip-contrast-value')).toHaveText('150%');
    await expect(mainRegion.getByText(/FX: Sepia · 150%/)).toBeVisible();

    await expect
      .poll(async () => {
        const px = await sampleCenterPixel();
        return (
          px !== null &&
          sepiaPixelBeforeContrast !== null &&
          (px.r !== sepiaPixelBeforeContrast.r ||
            px.g !== sepiaPixelBeforeContrast.g ||
            px.b !== sepiaPixelBeforeContrast.b)
        );
      })
      .toBe(true);

    // 5. Undo reverts contrast edit back to 100%, and Brightness adjusts shader output
    await mainRegion.getByRole('button', { name: 'Undo' }).click();
    await expect(filtersPanel.getByTestId('clip-contrast-value')).toHaveText('100%');

    const brightnessSlider = filtersPanel.getByRole('slider', { name: 'Clip brightness' });
    await brightnessSlider.fill('0.2');
    await expect(filtersPanel.getByTestId('clip-brightness-value')).toHaveText('+20%');
    await expect(mainRegion.getByText(/FX: Sepia · Bright \+20%/)).toBeVisible();

    // 5b. Add second clip and test Apply to All Clips + Undo
    await mainRegion.getByRole('button', { name: 'Add clip to timeline' }).first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (2 clips)')).toBeVisible();
    await filtersPanel.getByRole('button', { name: 'Select Clip #1' }).waitFor({ state: 'hidden' }).catch(() => {});
    // New clip #2 is selected and has no filters; switch to clip #1 and Apply to All Clips
    await mainRegion.getByText('#1 ·').first().click();
    await filtersPanel.getByRole('button', { name: 'Apply to All Clips (2)' }).click();
    await expect(mainRegion.getByText(/FX: Sepia · Bright \+20%/)).toHaveCount(2);
    // Remove clip #2 so export remains 1s fast
    await mainRegion.getByRole('button', { name: 'Undo' }).click();
    await mainRegion.getByRole('button', { name: 'Undo' }).click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // 6. Export rendered video through the WebGL-filtered canvas pipeline
    await mainRegion.getByLabel('Render Presets').selectOption('480p-mobile');
    await mainRegion
      .locator('input[type="range"][min="1"][max="15"]')
      .fill('1');
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();

    await expect(
      mainRegion.getByRole('link', { name: /Download \.webm/i })
    ).toBeVisible({ timeout: 15000 });
  });

  test('shows expanded preview tooltip with image dimensions and video duration when hovering DriveBrowser file icons', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW1sAAAAASUVORK5CYII=',
      'base64'
    );

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'hover-img-1',
                name: 'keyframe-1080p.png',
                mimeType: 'image/png',
                size: '512000',
                modifiedTime: '2026-11-18T10:00:00.000Z',
                parents: ['root'],
                imageMediaMetadata: { width: 1920, height: 1080 },
              },
              {
                id: 'hover-vid-1',
                name: 'trailer-cut.mp4',
                mimeType: 'video/mp4',
                size: '4194304',
                modifiedTime: '2026-11-18T11:00:00.000Z',
                parents: ['root'],
                videoMediaMetadata: {
                  width: 1280,
                  height: 720,
                  durationMillis: '94000',
                },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files/hover-img-1*', async (route) => {
      if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('keyframe-1080p.png')).toBeVisible();
    await expect(mainRegion.getByText('trailer-cut.mp4')).toBeVisible();

    const tooltip = mainRegion.getByTestId('file-preview-tooltip');
    await expect(tooltip).toBeHidden();

    // 1. Hover image file icon in Table view -> shows dimensions & 16:9 aspect ratio without opening modal
    await mainRegion.getByTestId('file-icon-trigger-hover-img-1').hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByText('keyframe-1080p.png')).toBeVisible();
    await expect(tooltip.getByText('1920 × 1080 px').first()).toBeVisible();
    await expect(tooltip.getByText('16:9')).toBeVisible();
    await expect(mainRegion.getByRole('dialog')).toHaveCount(0);

    // 2. Hover video file icon in Table view -> shows duration (01:34) & resolution (1280 × 720 px)
    await mainRegion.getByTestId('file-icon-trigger-hover-vid-1').hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByText('trailer-cut.mp4')).toBeVisible();
    await expect(tooltip.getByText('01:34').first()).toBeVisible();
    await expect(tooltip.getByText('1280 × 720 px')).toBeVisible();

    // 3. Move mouse away -> tooltip dismisses cleanly
    await mainRegion.getByRole('button', { name: 'Upload Here' }).hover();
    await expect(tooltip).toBeHidden();

    // 4. Switch to Grid view and verify hovering thumbnail card shows expanded preview tooltip
    await mainRegion.getByTitle('Grid view').click();
    await mainRegion.getByTestId('file-grid-preview-hover-vid-1').hover();
    await expect(tooltip).toBeVisible();
    await expect(tooltip.getByText('01:34').first()).toBeVisible();
    await expect(tooltip.getByText('1280 × 720 px')).toBeVisible();
  });

  test('displays interactive Media Bank and Video Studio tooltips and a dynamic Cheat Sheet view in KeyboardShortcutsModal', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // Open KeyboardShortcutsModal with '?'
    await page.keyboard.press('?');
    const shortcutsDialog = page.getByRole('dialog', {
      name: 'Keyboard Shortcuts',
    });
    await expect(shortcutsDialog).toBeVisible();

    // 1. Hover & click Media Bank section interactive tooltip
    const mediaBankTipsBtn = shortcutsDialog.getByRole('button', {
      name: 'Media Bank section tips',
    });
    await mediaBankTipsBtn.hover();
    const mediaBankTooltip = shortcutsDialog.getByTestId(
      'section-tooltip-media-bank'
    );
    await expect(mediaBankTooltip).toBeVisible();
    await expect(
      mediaBankTooltip.getByText('Media Bank Shortcut Scope')
    ).toBeVisible();
    await expect(
      mediaBankTooltip.getByText(/Active whenever Media Bank \(Alt\+3\)/)
    ).toBeVisible();

    // 2. Pin & inspect Video Studio section interactive tooltip
    const videoStudioTipsBtn = shortcutsDialog.getByRole('button', {
      name: 'Video Studio section tips',
    });
    await videoStudioTipsBtn.click();
    const videoStudioTooltip = shortcutsDialog.getByTestId(
      'section-tooltip-video-studio'
    );
    await expect(videoStudioTooltip).toBeVisible();
    await expect(
      videoStudioTooltip.getByText('Video Studio Timeline Scope')
    ).toBeVisible();
    await expect(
      videoStudioTooltip.getByText(/J \/ K \/ L/)
    ).toBeVisible();

    // Dismiss pinned Video Studio section tooltip
    await shortcutsDialog
      .getByRole('button', { name: 'Dismiss Video Studio section tips' })
      .click();
    await expect(videoStudioTooltip).toBeHidden();

    // 3. Hover an individual Video Studio shortcut row info trigger
    const snapTipBtn = shortcutsDialog.getByRole('button', {
      name: 'Details for Toggle magnetic timeline snapping',
    });
    await snapTipBtn.hover();
    await expect(
      shortcutsDialog.getByRole('tooltip').getByText(/Snaps playhead and clip trim edges/)
    ).toBeVisible();

    // 4. Switch to Cheat Sheet view and verify all current bindings dynamically render
    await shortcutsDialog.getByRole('tab', { name: 'Cheat Sheet' }).click();
    const cheatSheet = shortcutsDialog.getByTestId('shortcuts-cheat-sheet');
    await expect(cheatSheet).toBeVisible();
    await expect(
      cheatSheet.getByRole('region', { name: 'Navigation cheat sheet' })
    ).toBeVisible();
    await expect(
      cheatSheet.getByRole('region', { name: 'Media Bank cheat sheet' })
    ).toBeVisible();
    await expect(
      cheatSheet.getByRole('region', { name: 'Video Studio cheat sheet' })
    ).toBeVisible();
    await expect(shortcutsDialog.getByText('37 of 37 bindings')).toBeVisible();

    // 5. Filter bindings dynamically inside Cheat Sheet (including typing '?' without closing modal)
    const filterInput = shortcutsDialog.getByRole('textbox', {
      name: 'Filter keyboard bindings',
    });
    await filterInput.fill('?');
    await expect(shortcutsDialog).toBeVisible();
    await expect(shortcutsDialog.getByText('1 of 37 bindings')).toBeVisible();
    await expect(
      cheatSheet.getByText('Open or close Keyboard Shortcuts')
    ).toBeVisible();

    await filterInput.fill('magnetic');
    await expect(shortcutsDialog.getByText('1 of 37 bindings')).toBeVisible();
    await expect(
      cheatSheet.getByText('Toggle magnetic timeline snapping')
    ).toBeVisible();

    // Empty search state + reset
    await filterInput.fill('nonexistent-binding-xyz');
    await expect(
      cheatSheet.getByText(/No keyboard bindings match/)
    ).toBeVisible();
    await cheatSheet.getByRole('button', { name: 'Reset Filter' }).click();
    await expect(shortcutsDialog.getByText('37 of 37 bindings')).toBeVisible();

    // Copy Cheat Sheet action confirmation
    await shortcutsDialog
      .getByRole('button', { name: 'Copy Cheat Sheet' })
      .click();
    await expect(
      shortcutsDialog.getByRole('button', { name: 'Copied Cheat Sheet' })
    ).toBeVisible();

    // Close modal cleanly with Done button
    await shortcutsDialog.getByRole('button', { name: 'Done' }).click();
    await expect(shortcutsDialog).toBeHidden();
  });

  test('supports batch drag-and-drop multi-file and nested folder uploads in DriveBrowser', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    const dropzone = mainRegion.getByTestId('drive-browser-dropzone');
    await expect(dropzone).toBeVisible();
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // 1. Drag multiple files over DriveBrowser root and verify drop overlay feedback
    await dropzone.evaluate((el) => {
      const f1 = new File(['video-bytes-1'], 'batch-clip-1.mp4', {
        type: 'video/mp4',
      });
      const f2 = new File(['image-bytes-2'], 'batch-thumb-2.png', {
        type: 'image/png',
      });
      const dt = {
        types: ['Files'],
        dropEffect: 'none',
        files: [f1, f2],
        items: [
          { kind: 'file', getAsFile: () => f1, webkitGetAsEntry: () => null },
          { kind: 'file', getAsFile: () => f2, webkitGetAsEntry: () => null },
        ],
      };
      const dragEnter = new DragEvent('dragenter', {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(dragEnter, 'dataTransfer', { value: dt });
      el.dispatchEvent(dragEnter);
    });

    const overlay = mainRegion.getByTestId('drive-drop-overlay');
    await expect(overlay).toBeVisible();
    await expect(
      overlay.getByText('Drop files or folders to upload to "My Drive"')
    ).toBeVisible();

    // Drop the batch of multiple files onto DriveBrowser
    await dropzone.evaluate((el) => {
      const f1 = new File(['video-bytes-1'], 'batch-clip-1.mp4', {
        type: 'video/mp4',
      });
      const f2 = new File(['image-bytes-2'], 'batch-thumb-2.png', {
        type: 'image/png',
      });
      const dt = {
        types: ['Files'],
        dropEffect: 'copy',
        files: [f1, f2],
        items: [
          { kind: 'file', getAsFile: () => f1, webkitGetAsEntry: () => null },
          { kind: 'file', getAsFile: () => f2, webkitGetAsEntry: () => null },
        ],
      };
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: dt });
      el.dispatchEvent(drop);
    });

    await expect(overlay).toBeHidden();
    const uploadPanel = page.getByRole('complementary', {
      name: 'Upload Manager',
    });
    await expect(uploadPanel).toBeVisible();

    // Both files should queue as individual UploadTask rows and complete
    await expect.poll(() => mockState.uploadInitRequests.length).toBe(2);
    await expect.poll(() => mockState.uploadPutRequests).toBe(2);
    await expect(
      uploadPanel.getByText('batch-clip-1.mp4', { exact: true })
    ).toBeVisible();
    await expect(
      uploadPanel.getByText('batch-thumb-2.png', { exact: true })
    ).toBeVisible();
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toHaveCount(2);

    // Close Upload Manager before folder drop test
    await page.keyboard.press('Escape');
    await expect(uploadPanel).toBeHidden();

    // 2. Drag a nested folder directly over the "Client Projects" folder row
    const projectsRow = mainRegion.locator('[data-folder-drop-id="folder-projects"]');
    await expect(projectsRow).toBeVisible();

    await projectsRow.evaluate((row) => {
      const dt = {
        types: ['Files'],
        dropEffect: 'none',
        files: [],
        items: [],
      };
      const dragEnter = new DragEvent('dragenter', {
        bubbles: true,
        cancelable: true,
      });
      Object.defineProperty(dragEnter, 'dataTransfer', { value: dt });
      row.dispatchEvent(dragEnter);
    });

    await expect(projectsRow.getByText('Drop to upload here')).toBeVisible();
    await expect(
      mainRegion
        .getByTestId('drive-drop-overlay')
        .getByText('Drop files or folders to upload to "Client Projects"')
    ).toBeVisible();

    // Drop a nested folder hierarchy via webkitGetAsEntry directory traversal
    await projectsRow.evaluate((row) => {
      const sceneFile = new File(['scene-raw-bytes'], 'scene-01.mp4', {
        type: 'video/mp4',
      });
      const notesFile = new File(['shoot notes'], 'notes.txt', {
        type: 'text/plain',
      });

      const makeFileEntry = (file: File) => ({
        isFile: true,
        isDirectory: false,
        name: file.name,
        file: (cb: (f: File) => void) => cb(file),
      });

      const makeDirEntry = (name: string, children: unknown[]) => ({
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => {
          let read = false;
          return {
            readEntries: (cb: (entries: unknown[]) => void) => {
              if (!read) {
                read = true;
                cb(children);
              } else {
                cb([]);
              }
            },
          };
        },
      });

      const campaignEntry = makeDirEntry('Campaign', [
        makeDirEntry('Raw', [makeFileEntry(sceneFile)]),
        makeFileEntry(notesFile),
      ]);

      const dt = {
        types: ['Files'],
        dropEffect: 'copy',
        files: [],
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => campaignEntry,
            getAsFile: () => null,
          },
        ],
      };
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: dt });
      row.dispatchEvent(drop);
    });

    // Subfolders "Campaign" -> "Raw" created inside folder-projects, then both files queued individually
    await expect.poll(() => mockState.createdFolders.length).toBe(2);
    expect(mockState.createdFolders[0]).toMatchObject({
      name: 'Campaign',
      parents: ['folder-projects'],
    });
    expect(mockState.createdFolders[1]).toMatchObject({
      name: 'Raw',
      parents: ['created-folder-e2e-1'],
    });

    await expect(uploadPanel).toBeVisible();
    await expect.poll(() => mockState.uploadInitRequests.length).toBe(4);
    await expect.poll(() => mockState.uploadPutRequests).toBe(4);

    await expect(uploadPanel.getByText('scene-01.mp4', { exact: true })).toBeVisible();
    await expect(uploadPanel.getByText('notes.txt', { exact: true })).toBeVisible();
    await expect(uploadPanel.getByText('to Raw')).toBeVisible();
    await expect(uploadPanel.getByText('to Campaign')).toBeVisible();
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toHaveCount(4);

    const folderUploads = mockState.uploadInitRequests.slice(2);
    expect(folderUploads[0].body).toMatchObject({
      name: 'scene-01.mp4',
      parents: ['created-folder-e2e-2'],
    });
    expect(folderUploads[1].body).toMatchObject({
      name: 'notes.txt',
      parents: ['created-folder-e2e-1'],
    });
  });

  test('supports selecting multiple files in DriveBrowser and batch-tagging them via the toolbar Batch Tag button', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);
    mockState.myDriveFiles.push({
      id: 'file-broll-clip',
      name: 'b-roll-shot.mp4',
      mimeType: 'video/mp4',
      size: '6291456',
      modifiedTime: '2026-11-18T11:15:00.000Z',
      parents: ['root'],
      capabilities: {
        canEdit: true,
        canRename: true,
        canTrash: true,
        canDownload: true,
      },
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('b-roll-shot.mp4')).toBeVisible();

    // 1. Toolbar Batch Tag button is visible and initially disabled with no selection
    const batchTagBtn = mainRegion.getByRole('button', { name: /^Batch Tag/ });
    await expect(batchTagBtn).toBeVisible();
    await expect(batchTagBtn).toBeDisabled();

    // 2. Select two regular files via row checkboxes -> Batch Tag (2) activates
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select b-roll-shot.mp4' })
      .check();

    await expect(batchTagBtn).toBeEnabled();
    await expect(batchTagBtn).toHaveText('Batch Tag(2)');

    // 3. Click toolbar Batch Tag button -> FolderTagModal opens for both files
    await batchTagBtn.click();
    const tagDialog = page.getByRole('dialog', {
      name: 'Assign Labels to 2 Files',
    });
    await expect(tagDialog).toBeVisible();
    await expect(
      tagDialog.getByText('Selected: b-roll-shot.mp4, studio-intro.mp4')
    ).toBeVisible();

    // 4. Assign existing label "Priority" and create new label "B-Roll Selects"
    const priorityCheckbox = tagDialog.getByRole('checkbox', {
      name: 'Priority',
    });
    await priorityCheckbox.check();
    await expect(priorityCheckbox).toBeChecked();

    await tagDialog
      .getByPlaceholder('New label name (e.g. Raw Footage)...')
      .fill('B-Roll Selects');
    await tagDialog.getByRole('button', { name: 'Create' }).click();

    const selectsCheckbox = tagDialog.getByRole('checkbox', {
      name: 'B-Roll Selects',
    });
    await expect(selectsCheckbox).toBeChecked();

    await tagDialog.getByRole('button', { name: 'Done' }).click();
    await expect(tagDialog).toBeHidden();

    // 5. Verify both files display assigned labels inline in Table view
    const introRow = mainRegion.locator('tbody tr', {
      hasText: 'studio-intro.mp4',
    });
    const brollRow = mainRegion.locator('tbody tr', {
      hasText: 'b-roll-shot.mp4',
    });
    const folderRow = mainRegion.locator('tbody tr', {
      hasText: 'Client Projects',
    });

    await expect(introRow.getByText('Priority')).toBeVisible();
    await expect(introRow.getByText('B-Roll Selects')).toBeVisible();
    await expect(brollRow.getByText('Priority')).toBeVisible();
    await expect(brollRow.getByText('B-Roll Selects')).toBeVisible();
    await expect(folderRow.getByText('B-Roll Selects')).toHaveCount(0);

    // 6. Filter DriveBrowser by the newly created label -> shows only the 2 tagged files
    const labelFilterSelect = mainRegion.getByRole('combobox', {
      name: 'Filter by folder label',
    });
    await labelFilterSelect.selectOption({ label: 'Label: B-Roll Selects' });
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('b-roll-shot.mp4')).toBeVisible();
    await expect(mainRegion.getByText('Client Projects')).toBeHidden();

    // Reset filter and select the folder as well (3 mixed items: 2 tagged files + 1 untagged folder)
    await labelFilterSelect.selectOption('all');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    await mainRegion
      .getByRole('checkbox', { name: 'Select Client Projects' })
      .check();
    await expect(batchTagBtn).toHaveText('Batch Tag(3)');

    // 7. Reopen via toolbar Batch Tag -> shows mixed "3 Items" title and 2/3 partial indicator
    await batchTagBtn.click();
    const mixedDialog = page.getByRole('dialog', {
      name: 'Assign Labels to 3 Items',
    });
    await expect(mixedDialog).toBeVisible();

    const mixedPriorityCheckbox = mixedDialog.getByRole('checkbox', {
      name: /Priority/,
    });
    await expect(
      mixedDialog.locator('label', { hasText: 'Priority' }).getByText('2/3')
    ).toBeVisible();
    const isIndeterminate = await mixedPriorityCheckbox.evaluate(
      (el) => (el as HTMLInputElement).indeterminate
    );
    expect(isIndeterminate).toBe(true);

    // Apply Priority to all 3 items (including Client Projects)
    await mixedPriorityCheckbox.check();
    await expect(mixedPriorityCheckbox).toBeChecked();
    await mixedDialog.getByRole('button', { name: 'Done' }).click();
    await expect(mixedDialog).toBeHidden();

    await expect(folderRow.getByText('Priority')).toBeVisible();

    // 8. Reload and verify batch-assigned file & folder labels persist
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(
      mainRegion
        .locator('tbody tr', { hasText: 'studio-intro.mp4' })
        .getByText('B-Roll Selects')
    ).toBeVisible();
    await expect(
      mainRegion
        .locator('tbody tr', { hasText: 'b-roll-shot.mp4' })
        .getByText('Priority')
    ).toBeVisible();
    await expect(
      mainRegion
        .locator('tbody tr', { hasText: 'Client Projects' })
        .getByText('Priority')
    ).toBeVisible();
  });

  test('provides Quick Action popover menu on Media Bank cards for Duplicate, Copy Drive URL, and Download', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Intercept clipboard writes reliably in headless Playwright
    await page.addInitScript(() => {
      (window as unknown as { __copiedClipboardText?: string }).__copiedClipboardText = '';
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            (window as unknown as { __copiedClipboardText?: string }).__copiedClipboardText = text;
          },
        },
      });
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Switch to Media Bank -> All Drive Media so studio-intro.mp4 card is rendered
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();

    const introCard = mainRegion.getByTestId('media-bank-card-file-intro-clip');
    await expect(introCard).toBeVisible();

    // 1. Open Quick Actions popover and verify all three options render cleanly
    const quickTrigger = introCard.getByTestId(
      'media-quick-actions-trigger-file-intro-clip'
    );
    await quickTrigger.click();

    const quickMenu = introCard.getByRole('menu', {
      name: 'Quick actions for studio-intro.mp4',
    });
    await expect(quickMenu).toBeVisible();
    await expect(quickMenu.getByRole('menuitem', { name: 'Duplicate' })).toBeVisible();
    await expect(
      quickMenu.getByRole('menuitem', { name: 'Copy Drive URL' })
    ).toBeVisible();
    await expect(quickMenu.getByRole('menuitem', { name: 'Download' })).toBeVisible();

    // Escape closes the popover cleanly
    await page.keyboard.press('Escape');
    await expect(quickMenu).toBeHidden();

    // 2. Copy Drive URL action
    await quickTrigger.click();
    await quickMenu.getByRole('menuitem', { name: 'Copy Drive URL' }).click();
    await expect(quickMenu).toBeHidden();
    await expect(page.getByText('Drive URL copied', { exact: true })).toBeVisible();

    const copiedUrl = await page.evaluate(
      () => (window as unknown as { __copiedClipboardText?: string }).__copiedClipboardText
    );
    expect(copiedUrl).toBe('https://drive.google.com/file/d/file-intro-clip/view');

    // 3. Duplicate action calls Drive files.copy and surfaces the duplicated card
    await quickTrigger.click();
    await quickMenu.getByRole('menuitem', { name: 'Duplicate' }).click();
    await expect.poll(() => mockState.copiedFiles.length).toBe(1);
    expect(mockState.copiedFiles[0].sourceId).toBe('file-intro-clip');
    expect(mockState.copiedFiles[0].body.name).toBe('studio-intro (Copy).mp4');

    await expect(page.getByText('File duplicated', { exact: true })).toBeVisible();
    await expect(
      mainRegion.getByTestId('media-bank-card-copy-e2e-1')
    ).toBeVisible();
    await expect(
      mainRegion.getByText('studio-intro (Copy).mp4', { exact: true })
    ).toBeVisible();

    // Also verify duplicated copy was added to Active Bin automatically
    await expect(
      mainRegion.getByRole('button', { name: 'Active Bin (1)' })
    ).toBeVisible();

    // 4. Download action fetches media blob and triggers browser file download
    await quickTrigger.click();
    const downloadPromise = page.waitForEvent('download');
    await quickMenu.getByRole('menuitem', { name: 'Download' }).click();
    const download = await downloadPromise;

    expect(download.suggestedFilename()).toBe('studio-intro.mp4');
    expect(mockState.downloadedFileIds).toContain('file-intro-clip');
    await expect(page.getByText('Download started', { exact: true })).toBeVisible();
  });

  test('switches Light, Dark, and System themes in SettingsModal with dark UI surfaces and reload persistence', async ({
    page,
  }) => {
    await setupMockEnvironment(page);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/');

    // 1. Verify initial Light theme state on sign-in screen and after signing in
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(false);

    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await expect(page.getByRole('banner')).toBeVisible();

    // Open Workspace Settings
    await page.getByRole('button', { name: 'Settings' }).click();
    const settingsDialog = page.getByRole('dialog', {
      name: 'Workspace Settings',
    });
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByTestId('active-theme-label')
    ).toHaveText('Active: Light');
    await expect(
      settingsDialog.getByTestId('theme-option-light')
    ).toHaveAttribute('aria-pressed', 'true');

    // 2. Switch to Dark theme and verify Tailwind dark class + computed dark surfaces
    await settingsDialog.getByTestId('theme-option-dark').click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(true);
    await expect(
      settingsDialog.getByTestId('active-theme-label')
    ).toHaveText('Active: Dark');
    await expect(
      settingsDialog.getByTestId('theme-option-dark')
    ).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('drivecut_theme_v1'))
      )
      .toBe('dark');

    const toRgbInBrowser = (cssColor: string): number[] => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) return [255, 255, 255];
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 1, 1);
      ctx.fillStyle = cssColor;
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      return [data[0], data[1], data[2]];
    };

    const darkSurfaceMetrics = await settingsDialog
      .locator('> div')
      .evaluate((el, fnBody) => {
        const toRgb = new Function('cssColor', `return (${fnBody})(cssColor);`) as (
          c: string
        ) => number[];
        const modalStyle = window.getComputedStyle(el);
        const bodyStyle = window.getComputedStyle(document.body);
        return {
          modalBg: toRgb(modalStyle.backgroundColor),
          bodyBg: toRgb(bodyStyle.backgroundColor),
          bodyText: toRgb(bodyStyle.color),
        };
      }, toRgbInBrowser.toString());

    expect(Math.max(...darkSurfaceMetrics.modalBg)).toBeLessThan(60);
    expect(Math.max(...darkSurfaceMetrics.bodyBg)).toBeLessThan(60);
    expect(Math.min(...darkSurfaceMetrics.bodyText)).toBeGreaterThan(180);

    // 3. Close modal and verify Drive Browser & Video Studio render in Dark mode
    await settingsDialog.getByRole('button', { name: 'Done' }).click();
    await expect(settingsDialog).toBeHidden();

    const headerBgRgb = await page.getByRole('banner').evaluate((el, fnBody) => {
      const toRgb = new Function('cssColor', `return (${fnBody})(cssColor);`) as (
        c: string
      ) => number[];
      return toRgb(window.getComputedStyle(el).backgroundColor);
    }, toRgbInBrowser.toString());
    expect(Math.max(...headerBgRgb)).toBeLessThan(60);

    await page
      .getByRole('banner')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    await expect(
      page.getByRole('heading', { name: /Video Studio/i })
    ).toBeVisible();

    // 4. Reopen Settings, switch to System preference, and test OS colorScheme changes
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByTestId('theme-option-system').click();
    await expect(
      settingsDialog.getByTestId('theme-option-system')
    ).toHaveAttribute('aria-pressed', 'true');
    // Currently emulated light
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(false);
    await expect(
      settingsDialog.getByTestId('active-theme-label')
    ).toHaveText('Active: Light');

    // Emulate OS switching to dark
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(true);
    await expect(
      settingsDialog.getByTestId('active-theme-label')
    ).toHaveText('Active: Dark');

    // Emulate OS switching back to light
    await page.emulateMedia({ colorScheme: 'light' });
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(false);

    // 5. Persist explicit Dark preference across full page reload (applied on boot before sign-in)
    await settingsDialog.getByTestId('theme-option-dark').click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(true);

    await page.reload();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(true);

    // Sign back in and confirm Settings still reflects Dark
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(settingsDialog).toBeVisible();
    await expect(
      settingsDialog.getByTestId('theme-option-dark')
    ).toHaveAttribute('aria-pressed', 'true');
    await expect(
      settingsDialog.getByTestId('active-theme-label')
    ).toHaveText('Active: Dark');

    // 6. Switch back to Light cleanly
    await settingsDialog.getByTestId('theme-option-light').click();
    await expect
      .poll(() =>
        page.evaluate(() => document.documentElement.classList.contains('dark'))
      )
      .toBe(false);
    await expect
      .poll(() =>
        page.evaluate(() => window.localStorage.getItem('drivecut_theme_v1'))
      )
      .toBe('light');
  });

  test('toggles Hardware Acceleration in SettingsModal to control WebGL/WebGPU vs 2D fallback and WebCodecs pipeline in VideoStudioView', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.addInitScript(() => {
      const w = window as unknown as {
        __recordedEncoderAccel?: Array<string | undefined>;
        VideoEncoder?: {
          isConfigSupported?: (cfg: {
            codec?: string;
            hardwareAcceleration?: string;
          }) => Promise<{ supported: boolean }>;
        };
      };
      w.__recordedEncoderAccel = [];
      if (
        w.VideoEncoder &&
        typeof w.VideoEncoder.isConfigSupported === 'function'
      ) {
        const orig = w.VideoEncoder.isConfigSupported.bind(w.VideoEncoder);
        w.VideoEncoder.isConfigSupported = async (cfg) => {
          w.__recordedEncoderAccel!.push(cfg.hardwareAcceleration);
          const res = await orig(cfg).catch(() => ({ supported: false }));
          if (res?.supported) return res;
          return { supported: cfg.codec === 'avc1.42001f' };
        };
      }
    });

    // 4x4 solid opaque orange-red PNG (R=220, G=90, B=40) served via mock Drive download route
    const crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
    const makeChunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length, 0);
      const typeBuf = Buffer.from(type, 'ascii');
      const crcInput = Buffer.concat([typeBuf, data]);
      let crc = 0xffffffff;
      for (let i = 0; i < crcInput.length; i += 1) {
        crc = crcTable[(crc ^ crcInput[i]) & 0xff] ^ (crc >>> 8);
      }
      const crcBuf = Buffer.alloc(4);
      crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
      return Buffer.concat([len, typeBuf, data, crcBuf]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(4, 0);
    ihdr.writeUInt32BE(4, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const rawScanlines = Buffer.alloc(4 * (1 + 4 * 4));
    for (let y = 0; y < 4; y += 1) {
      const rowOffset = y * 17;
      rawScanlines[rowOffset] = 0;
      for (let x = 0; x < 4; x += 1) {
        const px = rowOffset + 1 + x * 4;
        rawScanlines[px] = 220;
        rawScanlines[px + 1] = 90;
        rawScanlines[px + 2] = 40;
        rawScanlines[px + 3] = 255;
      }
    }
    const orangePng = Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      makeChunk('IHDR', ihdr),
      makeChunk('IDAT', deflateSync(rawScanlines)),
      makeChunk('IEND', Buffer.alloc(0)),
    ]);

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const url = route.request().url();
      if (url.includes('alt=media')) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: orangePng,
        });
        return;
      }

      const files = [
        {
          id: 'hw-accel-img-1',
          name: 'hw-accel-sample.png',
          mimeType: 'image/png',
          size: String(orangePng.length),
          modifiedTime: '2026-03-01T12:00:00.000Z',
        },
      ];

      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify({ files }),
      });
    });

    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const url = route.request().url();
      if (url.includes('alt=media')) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: orangePng,
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // 1. Verify Hardware Acceleration defaults to Enabled in SettingsModal
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const settingsDialog = page.getByRole('dialog', {
      name: 'Workspace Settings',
    });
    await expect(settingsDialog).toBeVisible();

    const hwToggle = settingsDialog.getByTestId('hardware-acceleration-toggle');
    await expect(hwToggle).toHaveAttribute('aria-checked', 'true');
    await expect(
      settingsDialog.getByTestId('hardware-acceleration-status')
    ).toHaveText('Enabled');
    await expect(
      settingsDialog.getByText('Pipeline: GPU Shaders + HW VideoEncoder')
    ).toBeVisible();

    await settingsDialog.getByRole('button', { name: 'Done' }).click();

    // 2. Open sample image in Video Studio and confirm GPU shader engine is active
    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('hw-accel-sample.png')).toBeVisible();
    await mainRegion.getByRole('button', { name: 'Add to Bin' }).click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(1\)/i })
      .click();

    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    const previewCanvas = mainRegion.locator('canvas').first();
    await expect(previewCanvas).toHaveAttribute(
      'data-hardware-acceleration',
      'enabled'
    );
    await expect(previewCanvas).toHaveAttribute(
      'data-filter-engine',
      /^(webgl|webgpu)$/
    );
    await expect(previewCanvas).toHaveAttribute(
      'data-webcodecs-accel',
      'prefer-hardware'
    );

    // Apply Grayscale filter and confirm Output Settings .mp4 mode displays HW Accel
    const filtersPanel = mainRegion.getByRole('region', { name: 'Video Filters' });
    await filtersPanel
      .getByRole('group', { name: 'WebGL color filter preset' })
      .getByRole('button', { name: 'Grayscale' })
      .click();

    await mainRegion.getByLabel('Export format').selectOption('mp4');
    await expect(mainRegion.getByTestId('mp4-acceleration-note')).toContainText(
      'HW Accel'
    );

    // 3. Disable Hardware Acceleration in SettingsModal and verify immediate 2D Fallback + Software mode
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(settingsDialog).toBeVisible();
    await hwToggle.click();

    await expect(hwToggle).toHaveAttribute('aria-checked', 'false');
    await expect(
      settingsDialog.getByTestId('hardware-acceleration-status')
    ).toHaveText('Disabled');
    await expect(
      settingsDialog.getByText('Pipeline: 2D Software + SW VideoEncoder')
    ).toBeVisible();

    await expect
      .poll(() =>
        page.evaluate(() =>
          window.localStorage.getItem('drivecut_hardware_accel_v1_e2e-user-01')
        )
      )
      .toBe('false');

    await settingsDialog.getByRole('button', { name: 'Done' }).click();

    await expect(previewCanvas).toHaveAttribute(
      'data-hardware-acceleration',
      'disabled'
    );
    await expect(previewCanvas).toHaveAttribute('data-filter-engine', '2d-fallback');
    await expect(previewCanvas).toHaveAttribute(
      'data-webcodecs-accel',
      'prefer-software'
    );
    await expect(mainRegion.getByTestId('video-filter-engine-label')).toHaveText(
      '2D Fallback'
    );
    await expect(mainRegion.getByTestId('mp4-acceleration-note')).toContainText(
      'Software'
    );
    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as { __recordedEncoderAccel?: string[] };
          return (w.__recordedEncoderAccel ?? []).includes('prefer-software');
        })
      )
      .toBe(true);

    // Verify 2D software fallback still renders Grayscale pixels accurately on canvas
    await expect
      .poll(async () => {
        const px = await previewCanvas.evaluate((el) => {
          const c = el as HTMLCanvasElement;
          const ctx = c.getContext('2d');
          if (!ctx) return null;
          const data = ctx.getImageData(
            Math.floor(c.width / 2),
            Math.floor(c.height / 2),
            1,
            1
          ).data;
          return { r: data[0], g: data[1], b: data[2] };
        });
        return (
          px !== null &&
          Math.abs(px.r - px.g) <= 2 &&
          Math.abs(px.g - px.b) <= 2 &&
          px.r > 90 &&
          px.r < 150
        );
      })
      .toBe(true);

    // 4. Reload page and verify disabled state persists cleanly, then re-enable
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page.getByRole('button', { name: 'Settings' }).click();
    await expect(settingsDialog).toBeVisible();
    await expect(hwToggle).toHaveAttribute('aria-checked', 'false');
    await expect(
      settingsDialog.getByTestId('hardware-acceleration-status')
    ).toHaveText('Disabled');

    await hwToggle.click();
    await expect(hwToggle).toHaveAttribute('aria-checked', 'true');
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.localStorage.getItem('drivecut_hardware_accel_v1_e2e-user-01')
        )
      )
      .toBe('true');
  });

  test('auto-saves Video Studio timeline project to IndexedDB and restores clips, filters, overlays, and output settings after page refresh', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const buildSolidColorPng = (r: number, g: number, b: number): Buffer => {
      const crcTable = new Uint32Array(256);
      for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
          c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        }
        crcTable[n] = c >>> 0;
      }
      const crc32 = (buf: Buffer): number => {
        let c = 0xffffffff;
        for (let i = 0; i < buf.length; i += 1) {
          c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
        }
        return (c ^ 0xffffffff) >>> 0;
      };
      const makeChunk = (type: string, data: Buffer): Buffer => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length, 0);
        const typeBuf = Buffer.from(type, 'ascii');
        const crcInput = Buffer.concat([typeBuf, data]);
        const crcBuf = Buffer.alloc(4);
        crcBuf.writeUInt32BE(crc32(crcInput), 0);
        return Buffer.concat([len, typeBuf, data, crcBuf]);
      };

      const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
      const ihdr = Buffer.alloc(13);
      ihdr.writeUInt32BE(4, 0);
      ihdr.writeUInt32BE(4, 4);
      ihdr[8] = 8;
      ihdr[9] = 6;
      const rawScanlines = Buffer.alloc(4 * (1 + 4 * 4));
      for (let y = 0; y < 4; y += 1) {
        const rowOffset = y * 17;
        rawScanlines[rowOffset] = 0;
        for (let x = 0; x < 4; x += 1) {
          const px = rowOffset + 1 + x * 4;
          rawScanlines[px] = r;
          rawScanlines[px + 1] = g;
          rawScanlines[px + 2] = b;
          rawScanlines[px + 3] = 255;
        }
      }
      const compressed = deflateSync(rawScanlines);
      return Buffer.concat([
        sig,
        makeChunk('IHDR', ihdr),
        makeChunk('IDAT', compressed),
        makeChunk('IEND', Buffer.alloc(0)),
      ]);
    };

    const tealPng = buildSolidColorPng(30, 175, 190);

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        !reqUrl.searchParams.get('q')?.includes('.drivecut-studio-sync.json') &&
        !reqUrl.searchParams.get('q')?.includes('trashed = true') &&
        reqUrl.searchParams.get('fields') !== 'nextPageToken,files(mimeType,size)'
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'autosave-img-1',
                name: 'autosave-scene.png',
                mimeType: 'image/png',
                size: String(tealPng.byteLength),
                modifiedTime: '2026-11-23T10:00:00.000Z',
                parents: ['root'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route(
      'https://www.googleapis.com/drive/v3/files/autosave-img-1*',
      async (route) => {
        if (new URL(route.request().url()).searchParams.get('alt') === 'media') {
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
            body: tealPng,
          });
          return;
        }
        await route.fallback();
      }
    );

    const readAutosaveRecord = async () =>
      page.evaluate(
        () =>
          new Promise<Record<string, unknown> | null>((resolve) => {
            const req = window.indexedDB.open('drivecut_studio_projects_v1', 1);
            req.onupgradeneeded = () => {
              const db = req.result;
              if (!db.objectStoreNames.contains('timelineProjects')) {
                db.createObjectStore('timelineProjects', { keyPath: 'userKey' });
              }
            };
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction('timelineProjects', 'readonly');
              const getReq = tx.objectStore('timelineProjects').get('e2e-user-01');
              getReq.onsuccess = () => {
                db.close();
                resolve((getReq.result as Record<string, unknown>) ?? null);
              };
              getReq.onerror = () => {
                db.close();
                resolve(null);
              };
            };
            req.onerror = () => resolve(null);
          })
      );

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Media Bank' })
      .click();
    await mainRegion.getByRole('button', { name: /^All Drive Media \(/ }).click();
    await expect(mainRegion.getByText('autosave-scene.png')).toBeVisible();
    await mainRegion.getByRole('button', { name: 'Add to Bin' }).click();
    await mainRegion
      .getByRole('button', { name: /Open in Video Studio \(1\)/i })
      .click();

    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // 1. Customize clip overlay caption, WebGL filter, aspect ratio, and export format
    await mainRegion
      .getByPlaceholder('Optional title caption...')
      .fill('Recovered Scene Title');

    const filtersPanel = mainRegion.getByRole('region', { name: 'Video Filters' });
    await filtersPanel
      .getByRole('group', { name: 'WebGL color filter preset' })
      .getByRole('button', { name: 'Sepia' })
      .click();

    await mainRegion.getByLabel('Canvas aspect ratio').selectOption('9:16');
    await mainRegion.getByLabel('Export format').selectOption('mp4');

    // 2. Wait for automatic debounced IndexedDB save to complete
    const autosaveStatus = mainRegion.getByTestId('studio-autosave-status');
    await expect(autosaveStatus).toHaveAttribute('data-autosave-state', 'saved', {
      timeout: 5000,
    });
    await expect(autosaveStatus).toContainText(/Auto-saved \d{2}:\d{2}:\d{2}/);

    // Confirm IndexedDB stores the complete timeline snapshot
    await expect
      .poll(async () => {
        const record = await readAutosaveRecord();
        if (!record) return null;
        const clips = record.clips as Array<Record<string, unknown>>;
        const comp = record.composition as Record<string, unknown>;
        const render = record.renderSettings as Record<string, unknown>;
        return {
          clipCount: clips?.length ?? 0,
          overlayText: clips?.[0]?.overlayText,
          filterPreset: clips?.[0]?.filterPreset,
          aspectRatio: comp?.aspectRatio,
          exportFormat: render?.exportFormat,
        };
      })
      .toEqual({
        clipCount: 1,
        overlayText: 'Recovered Scene Title',
        filterPreset: 'sepia',
        aspectRatio: '9:16',
        exportFormat: 'mp4',
      });

    // 3. Reload the browser completely, reconnect, and go straight to Video Studio
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();

    // Verify full timeline state restored automatically from IndexedDB
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await expect(autosaveStatus).toHaveAttribute('data-autosave-state', 'restored');
    await expect(autosaveStatus).toContainText(/Draft restored · \d{2}:\d{2}:\d{2}/);
    await expect(
      mainRegion.getByPlaceholder('Optional title caption...')
    ).toHaveValue('Recovered Scene Title');
    await expect(mainRegion.getByLabel('Canvas aspect ratio')).toHaveValue('9:16');
    await expect(mainRegion.getByLabel('Export format')).toHaveValue('mp4');
    await expect(mainRegion.getByText('FX: Sepia')).toBeVisible();

    // Verify restored media decoded and painted onto preview canvas
    const previewCanvas = mainRegion.locator('canvas').first();
    await expect
      .poll(async () => {
        const px = await previewCanvas.evaluate((el) => {
          const c = el as HTMLCanvasElement;
          const ctx = c.getContext('2d');
          if (!ctx) return null;
          const data = ctx.getImageData(
            Math.floor(c.width / 2),
            Math.floor(c.height / 2),
            1,
            1
          ).data;
          return { r: data[0], g: data[1], b: data[2], a: data[3] };
        });
        return px !== null && px.a === 255 && px.r > 20;
      })
      .toBe(true);

    // 4. Clearing the timeline removes the saved IndexedDB draft so refresh opens empty
    await mainRegion.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(mainRegion.getByText('Storyboard Timeline (0 clips)')).toBeVisible();
    await expect.poll(async () => readAutosaveRecord()).toBeNull();

    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    await expect(mainRegion.getByText('Storyboard Timeline (0 clips)')).toBeVisible();
  });

  test('supports toolbar Batch Delete in DriveBrowser with folder/file confirmation breakdown and simultaneous removal', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // 1. Toolbar Batch Delete button starts disabled until items are selected
    const batchDeleteBtn = mainRegion.getByTestId('toolbar-batch-delete-btn');
    await expect(batchDeleteBtn).toBeVisible();
    await expect(batchDeleteBtn).toBeDisabled();
    await expect(batchDeleteBtn).toHaveText('Batch Delete');

    // 2. Select both a folder and a file via row checkboxes
    await mainRegion
      .getByRole('checkbox', { name: 'Select Client Projects' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();

    await expect(batchDeleteBtn).toBeEnabled();
    await expect(batchDeleteBtn).toContainText('Batch Delete');
    await expect(batchDeleteBtn).toContainText('(2)');

    // 3. Click toolbar Batch Delete -> confirmation modal shows summary, folder warning & itemized list
    await batchDeleteBtn.click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(
      confirmDialog.getByRole('heading', { name: 'Move 2 items to Trash?' })
    ).toBeVisible();
    await expect(confirmDialog.getByTestId('confirm-modal-summary')).toContainText(
      '1 folder · 1 file'
    );
    await expect(confirmDialog.getByTestId('confirm-modal-warning')).toContainText(
      'Moving folders to Trash also moves all nested files and subfolders inside them.'
    );
    await expect(confirmDialog.getByText('Client Projects')).toBeVisible();
    await expect(confirmDialog.getByText('studio-intro.mp4')).toBeVisible();

    // 4. Cancel prevents accidental loss and keeps items intact
    await confirmDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(confirmDialog).toBeHidden();
    expect(mockState.trashedIds).toHaveLength(0);
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // 5. Re-open via Batch Delete button and confirm simultaneous removal
    await batchDeleteBtn.click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog
      .getByRole('button', { name: 'Move to Trash (2)' })
      .click();

    await expect.poll(() => mockState.trashedIds.length).toBe(2);
    expect(new Set(mockState.trashedIds)).toEqual(
      new Set(['folder-projects', 'file-intro-clip'])
    );
    await expect(mainRegion.getByText('Client Projects')).toBeHidden();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeHidden();
    await expect(batchDeleteBtn).toBeDisabled();

    // 6. Verify feedback toast with Open Trash action appears
    await expect(page.getByText('Moved 2 items to Trash')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open Trash' })).toBeVisible();
  });

  test('renders interactive Recharts storage usage pie chart breakdown (Video, Audio, Images, Documents) in StorageQuotaMonitor', async ({
    page,
  }) => {
    await setupMockEnvironment(page);
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const sidebar = page.locator('aside');
    const pieContainer = sidebar.getByTestId('storage-pie-chart');
    await expect(pieContainer).toBeVisible();

    // Recharts renders an <svg> with pie sector paths for Video, Documents, Images, and Audio
    await expect(pieContainer.locator('svg.recharts-surface')).toBeVisible();
    await expect
      .poll(async () => pieContainer.locator('path.recharts-sector').count())
      .toBeGreaterThanOrEqual(4);

    // Center summary starts on the top storage consumer (Video)
    const centerSummary = sidebar.getByTestId('storage-pie-center-summary');
    await expect(centerSummary).toContainText('Video');

    // Breakdown legend displays all categories including Audio
    const legend = sidebar.getByTestId('storage-breakdown-legend');
    await expect(legend.getByTestId('storage-legend-video')).toContainText('Video');
    await expect(legend.getByTestId('storage-legend-audio')).toContainText('Audio');
    await expect(legend.getByTestId('storage-legend-image')).toContainText('Images');
    await expect(legend.getByTestId('storage-legend-documents')).toContainText(
      'Documents'
    );

    // Hovering Audio updates the donut center readout dynamically
    await legend.getByTestId('storage-legend-audio').hover();
    await expect(centerSummary).toContainText('Audio');
  });

  test('transfers Drive files to same account (server copy) and additional linked Google accounts (multi-account fan-out)', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    // Register a secondary Google account in the E2E extra-account queue
    await page.addInitScript(() => {
      window.__DRIVECUT_E2E_EXTRA_ACCOUNTS__ = [
        {
          user: {
            uid: 'e2e-user-02',
            email: 'archive.team@example.com',
            displayName: 'Archive Team Drive',
          },
          accessToken: 'e2e-token-account-b',
        },
      ];
    });

    const recordedCalls: Array<{
      kind: 'copy' | 'download' | 'upload-init' | 'upload-put';
      auth: string;
      url: string;
      body?: Record<string, unknown>;
    }> = [];

    // Intercept multi-account calls ahead of the base route handler
    await page.route('https://www.googleapis.com/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const auth = req.headers()['authorization'] || '';

      if (req.method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }

      if (
        url.pathname.match(/^\/drive\/v3\/files\/[^/]+\/copy$/) &&
        req.method() === 'POST'
      ) {
        const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
        recordedCalls.push({ kind: 'copy', auth, url: req.url(), body });
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'copied-same-acct-1',
            name: body.name || 'studio-intro.mp4',
            mimeType: 'video/mp4',
            parents: body.parents || ['root'],
          }),
        });
        return;
      }

      if (
        url.pathname === '/drive/v3/files/file-intro-clip' &&
        url.searchParams.get('alt') === 'media' &&
        req.method() === 'GET'
      ) {
        recordedCalls.push({ kind: 'download', auth, url: req.url() });
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'video/mp4' },
          body: Buffer.from('mock-video-bytes-for-transfer'),
        });
        return;
      }

      if (
        url.pathname === '/upload/drive/v3/files' &&
        req.method() === 'POST' &&
        url.searchParams.get('uploadType') === 'resumable'
      ) {
        const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
        recordedCalls.push({ kind: 'upload-init', auth, url: req.url(), body });
        await route.fulfill({
          status: 200,
          headers: {
            ...CORS_HEADERS,
            Location: 'https://www.googleapis.com/upload/drive/v3/xfer-session-b-1',
          },
          body: '',
        });
        return;
      }

      if (
        url.pathname === '/upload/drive/v3/xfer-session-b-1' &&
        req.method() === 'PUT'
      ) {
        recordedCalls.push({ kind: 'upload-put', auth, url: req.url() });
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: 'uploaded-acct-b-1',
            name: 'studio-intro.mp4',
            mimeType: 'video/mp4',
            parents: ['acct-b-archive'],
          }),
        });
        return;
      }

      // Return Account B's dedicated folders when queried with Account B's token
      if (
        url.pathname === '/drive/v3/files' &&
        req.method() === 'GET' &&
        auth.includes('e2e-token-account-b')
      ) {
        const q = url.searchParams.get('q') || '';
        const isRootFolderQuery = q.includes("'root' in parents");
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: isRootFolderQuery
              ? [
                  {
                    id: 'acct-b-archive',
                    name: 'Account B Archive',
                    mimeType: 'application/vnd.google-apps.folder',
                    modifiedTime: '2026-11-20T12:00:00.000Z',
                    parents: ['root'],
                  },
                ]
              : [],
          }),
        });
        return;
      }

      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // Navigate to Drive Transfer from the left sidebar
    await page
      .locator('aside')
      .getByRole('button', { name: 'Drive Transfer' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(
      mainRegion.getByRole('heading', { name: 'Google Drive to Google Drive Transfer' })
    ).toBeVisible();

    // 1. Connect a 2nd Google account (Archive Team Drive)
    await mainRegion.getByTestId('connect-extra-account-btn').click();
    const accountsList = mainRegion.getByTestId('connected-accounts-list');
    await expect(accountsList).toContainText('karmanarchy1978@gmail.com');
    await expect(accountsList).toContainText('archive.team@example.com');

    // 2. Select 'studio-intro.mp4' from Primary Account source listing
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4 for transfer' })
      .check();

    // 3. Destination #1 automatically targets newly linked Account B (Cross-account Stream) -> select 'Account B Archive'
    const dest1 = mainRegion.getByTestId('destination-card-1');
    await expect(dest1).toContainText('Cross-account Stream');
    const dest1FolderSelect = dest1.getByLabel('Destination 1 folder');
    await expect(
      dest1FolderSelect.locator('option[value="acct-b-archive"]')
    ).toBeAttached();
    await dest1FolderSelect.selectOption('acct-b-archive');

    // 4. Add Destination #2 -> automatically targets unused Primary Account (Same-Account Server-side Copy) -> select 'Client Projects'
    await mainRegion.getByTestId('add-destination-btn').click();
    const dest2 = mainRegion.getByTestId('destination-card-2');
    await expect(dest2).toContainText('Server-side Copy');
    const dest2FolderSelect = dest2.getByLabel('Destination 2 folder');
    await expect(
      dest2FolderSelect.locator('option[value="folder-projects"]')
    ).toBeAttached();
    await dest2FolderSelect.selectOption('folder-projects');

    // 5. Launch transfer -> mandatory ConfirmationModal appears first
    await mainRegion.getByTestId('start-drive-transfer-btn').click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(confirmDialog).toContainText('Copy 1 item across Google Drive?');
    await confirmDialog.getByRole('button', { name: 'Copy to Drive (1)' }).click();

    // 6. Wait for both same-account copy and cross-account stream upload to finish
    const resultsPanel = mainRegion.getByTestId('drive-transfer-results');
    await expect(resultsPanel).toBeVisible();
    await expect(resultsPanel).toContainText('2 completed');

    // Verify exact Bearer token isolation between Account A and Account B
    const sameAcctCopy = recordedCalls.find((c) => c.kind === 'copy');
    const crossDownload = recordedCalls.find((c) => c.kind === 'download');
    const crossUploadInit = recordedCalls.find((c) => c.kind === 'upload-init');
    const crossUploadPut = recordedCalls.find((c) => c.kind === 'upload-put');

    expect(sameAcctCopy?.auth).toBe('Bearer e2e-mock-oauth-token');
    expect(sameAcctCopy?.body?.parents).toEqual(['folder-projects']);
    expect(crossDownload?.auth).toBe('Bearer e2e-mock-oauth-token');
    expect(crossUploadInit?.auth).toBe('Bearer e2e-token-account-b');
    expect(crossUploadInit?.body?.parents).toEqual(['acct-b-archive']);
    expect(crossUploadPut).toBeDefined();

    // 7. Activity Log records Drive Transfer entries under the Transfers filter
    await page
      .locator('aside')
      .getByRole('button', { name: /Activity Log/ })
      .click();
    await mainRegion.getByRole('button', { name: 'Transfers' }).click();
    await expect(mainRegion.getByText('studio-intro.mp4').first()).toBeVisible();
  });

  test('visualizes real-time upload throughput against bandwidth limit in Upload Manager Speed Chart tab', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // Open Upload Manager drawer
    await page.getByRole('button', { name: /^Upload$/ }).click();
    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await expect(uploadPanel).toBeVisible();

    // Verify inline Recharts LineChart is immediately visible on the default Queue tab
    const inlineChartCard = uploadPanel.getByTestId('upload-queue-speed-chart');
    await expect(inlineChartCard).toBeVisible();
    await expect(
      inlineChartCard.getByTestId('upload-queue-speed-line-chart').locator('svg.recharts-surface').first()
    ).toBeVisible();

    // Verify empty state in Speed Chart tab before any uploads
    await uploadPanel.getByTestId('upload-tab-speed-chart').click();
    const speedPanel = uploadPanel.getByTestId('upload-speed-chart-panel');
    await expect(speedPanel).toBeVisible();
    await expect(speedPanel.getByTestId('upload-speed-empty-state')).toBeVisible();
    await expect(speedPanel.getByTestId('speed-metric-limit')).toContainText('Unlimited');

    // Return to Queue tab, select Balanced (2 MB/s) cap, verify 2 curves (throughput + speed limit) inline, and upload a file
    await speedPanel.getByRole('button', { name: 'Go to Upload Queue' }).click();
    await uploadPanel.getByRole('button', { name: /Balanced/i }).click();
    await expect(uploadPanel.getByText('Balanced · 2.00 MB/s')).toBeVisible();
    await expect(
      uploadPanel
        .getByTestId('upload-queue-speed-line-chart')
        .locator('path.recharts-line-curve')
    ).toHaveCount(2);

    const fileInput = uploadPanel.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'speed-chart-sample.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.alloc(64 * 1024, 0x41),
    });

    await expect.poll(() => mockState.uploadPutRequests).toBe(1);
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible();

    // Jump to the dedicated Speed Chart tab via Full Chart and verify Recharts LineChart + time windows
    await uploadPanel.getByRole('button', { name: 'Full Chart' }).click();
    await expect(speedPanel).toBeVisible();

    const chartContainer = speedPanel.getByTestId('upload-speed-line-chart');
    await expect(chartContainer).toBeVisible();
    await expect(chartContainer.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(chartContainer.locator('path.recharts-line-curve')).toHaveCount(2);
    await expect(speedPanel.getByTestId('speed-metric-limit')).toContainText('2.00 MB/s');
    await expect(speedPanel.getByTestId('speed-metric-peak')).not.toHaveText('0 B/s');

    // Toggle time window selector (15s / 30s / 60s)
    await speedPanel.getByTestId('speed-window-15').click();
    await expect(speedPanel.getByTestId('speed-window-15')).toHaveAttribute('aria-pressed', 'true');
    await speedPanel.getByTestId('speed-window-60').click();
    await expect(speedPanel.getByTestId('speed-window-60')).toHaveAttribute('aria-pressed', 'true');

    // Adjust bandwidth cap live from the Speed Chart tab (preset + custom input) and verify readout updates
    await speedPanel.getByRole('button', { name: /High-Speed/i }).click();
    await expect(speedPanel.getByTestId('speed-metric-limit')).toContainText('10.00 MB/s');

    await speedPanel.locator('#speed-tab-custom-input').fill('4');
    await speedPanel.getByLabel('Custom speed limit unit').selectOption('MB');
    await speedPanel.getByRole('button', { name: 'Set Limit' }).click();
    await expect(speedPanel.getByTestId('speed-metric-limit')).toContainText('4.00 MB/s');

    await speedPanel.getByRole('button', { name: /Unlimited/i }).click();
    await expect(speedPanel.getByTestId('speed-metric-limit')).toContainText('Unlimited');
    await expect(speedPanel.getByTestId('speed-metric-utilization')).toContainText('Uncapped');

    // Reset clears samples cleanly back to empty state
    await speedPanel.getByTestId('clear-speed-history-btn').click();
    await expect(speedPanel.getByTestId('upload-speed-empty-state')).toBeVisible();
  });

  test('scans Media Bank and connected Drive folders for identical MD5 hashes with side-by-side comparison and batch delete', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Give studio-intro.mp4 an MD5 checksum and add a renamed duplicate inside 'Client Projects' folder
    const sharedMd5 = '5f4dcc3b5aa765d61d8327deb882cf99';
    mockState.myDriveFiles[1].md5Checksum = sharedMd5;
    mockState.myDriveFiles.push({
      id: 'dup-folder-copy',
      name: 'studio-intro-client-backup.mp4',
      mimeType: 'video/mp4',
      size: '4194304',
      md5Checksum: sharedMd5,
      modifiedTime: '2026-11-19T12:00:00.000Z',
      parents: ['folder-projects'],
      capabilities: {
        canEdit: true,
        canRename: true,
        canTrash: true,
        canDelete: true,
      },
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // Add studio-intro.mp4 to the Media Bank first
    await mainRegion
      .getByRole('button', { name: /Add studio-intro\.mp4 to Media Bank/i })
      .click();

    // Open Trash & Duplicates -> Duplicate Finder
    await page.getByRole('button', { name: 'Trash & Duplicates' }).click();
    await mainRegion.getByRole('button', { name: /Duplicate Finder/i }).click();

    // Verify MD5 side-by-side comparison renders automatically for identical MD5 matches
    const comparePanel = mainRegion.getByTestId('duplicate-side-by-side-comparison');
    await expect(comparePanel).toBeVisible();
    await expect(comparePanel.getByText('Identical MD5 Verified')).toBeVisible();
    await expect(comparePanel.getByText(sharedMd5).first()).toBeVisible();

    // Primary pane should show Media Bank asset; candidate pane should show Client Projects copy
    const primaryCard = comparePanel.getByTestId('duplicate-compare-primary');
    const candidateCard = comparePanel.getByTestId('duplicate-compare-candidate');
    await expect(primaryCard).toContainText('studio-intro.mp4');
    await expect(primaryCard).toContainText('Media Bank');
    await expect(candidateCard).toContainText('studio-intro-client-backup.mp4');
    await expect(candidateCard).toContainText('Client Projects');

    // Test swapping Keep copy and swapping back
    await candidateCard.getByTestId('swap-keep-btn').click();
    await expect(primaryCard).toContainText('studio-intro-client-backup.mp4');
    await candidateCard.getByTestId('swap-keep-btn').click();
    await expect(primaryCard).toContainText('studio-intro.mp4');

    // Select the redundant Drive folder copy for batch delete and execute permanent delete
    await candidateCard.getByRole('button', { name: /Select for Batch Delete/i }).click();
    await mainRegion.getByRole('button', { name: 'Delete Forever (1)' }).click();

    const confirmDialog = page.getByRole('dialog');
    await expect(
      confirmDialog.getByRole('heading', { name: 'Permanently delete 1 duplicate file?' })
    ).toBeVisible();
    await confirmDialog.getByRole('button', { name: 'Delete Forever (1)' }).click();

    await expect.poll(() => mockState.deletedIds).toContain('dup-folder-copy');
    await expect(
      mainRegion.getByText('No matching duplicate files detected')
    ).toBeVisible();
  });

  test('sorts DriveBrowser files by Name, Date Modified, and Size via toolbar dropdown and persists preference in localStorage', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Replace My Drive root files with distinct names, modified timestamps, and sizes
    mockState.myDriveFiles = [
      {
        id: 'file-alpha',
        name: 'alpha-small-old.mp4',
        mimeType: 'video/mp4',
        size: '1048576', // 1 MB
        modifiedTime: '2026-11-01T10:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true },
      },
      {
        id: 'file-zeta',
        name: 'zeta-medium-newest.mp4',
        mimeType: 'video/mp4',
        size: '5242880', // 5 MB
        modifiedTime: '2026-11-22T15:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true },
      },
      {
        id: 'file-middle',
        name: 'middle-largest-mid.mp4',
        mimeType: 'video/mp4',
        size: '20971520', // 20 MB
        modifiedTime: '2026-11-12T12:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true },
      },
    ];

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    const rows = mainRegion.locator('tbody tr');
    await expect(rows).toHaveCount(3);

    const getRowNames = async () => {
      const texts = await rows.allInnerTexts();
      return texts.map((t) => {
        if (t.includes('alpha-small-old.mp4')) return 'alpha-small-old.mp4';
        if (t.includes('zeta-medium-newest.mp4')) return 'zeta-medium-newest.mp4';
        return 'middle-largest-mid.mp4';
      });
    };

    // Default sort: Name (A-Z)
    const sortTrigger = mainRegion.getByTestId('drive-sort-menu-trigger');
    await expect(sortTrigger).toContainText('Sort: Name');
    expect(await getRowNames()).toEqual([
      'alpha-small-old.mp4',
      'middle-largest-mid.mp4',
      'zeta-medium-newest.mp4',
    ]);

    // 1. Sort by Date Modified (defaults to Newest first)
    await sortTrigger.click();
    const sortMenu = mainRegion.getByTestId('drive-sort-menu');
    await expect(sortMenu).toBeVisible();
    await sortMenu.getByTestId('sort-option-modifiedTime').click();
    await expect(sortMenu).toBeHidden();
    await expect(sortTrigger).toContainText('Sort: Date Modified');
    expect(await getRowNames()).toEqual([
      'zeta-medium-newest.mp4',
      'middle-largest-mid.mp4',
      'alpha-small-old.mp4',
    ]);

    // 2. Sort by Size (defaults to Largest first)
    await sortTrigger.click();
    await mainRegion.getByTestId('sort-option-size').click();
    await expect(sortTrigger).toContainText('Sort: Size');
    expect(await getRowNames()).toEqual([
      'middle-largest-mid.mp4',
      'zeta-medium-newest.mp4',
      'alpha-small-old.mp4',
    ]);

    // 3. Switch order to Ascending (Smallest first)
    await sortTrigger.click();
    await mainRegion.getByTestId('sort-direction-asc').click();
    expect(await getRowNames()).toEqual([
      'alpha-small-old.mp4',
      'zeta-medium-newest.mp4',
      'middle-largest-mid.mp4',
    ]);

    // 4. Reload the page and sign back in — verify Size (Ascending) persisted in localStorage
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await expect(rows).toHaveCount(3);
    await expect(mainRegion.getByTestId('drive-sort-menu-trigger')).toContainText(
      'Sort: Size'
    );
    expect(await getRowNames()).toEqual([
      'alpha-small-old.mp4',
      'zeta-medium-newest.mp4',
      'middle-largest-mid.mp4',
    ]);

    // 5. Switch back to Name via dropdown menu
    await mainRegion.getByTestId('drive-sort-menu-trigger').click();
    await mainRegion.getByTestId('sort-option-name').click();
    await expect(mainRegion.getByTestId('drive-sort-menu-trigger')).toContainText(
      'Sort: Name'
    );
    expect(await getRowNames()).toEqual([
      'alpha-small-old.mp4',
      'middle-largest-mid.mp4',
      'zeta-medium-newest.mp4',
    ]);
  });

  test('defines custom video export resolution and bitrate presets in Settings and selects them in Video Studio', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // 1. Open Workspace Settings and define a custom 4K / 24 Mbps / 60 fps MP4 export preset
    await page.getByRole('button', { name: 'Settings' }).click();
    const settingsDialog = page.getByRole('dialog', { name: 'Workspace Settings' });
    await expect(settingsDialog).toBeVisible();

    await settingsDialog.getByTestId('settings-preset-name-input').fill('4K Cinema Master');
    await settingsDialog.getByTestId('settings-preset-width-input').fill('3840');
    await settingsDialog.getByTestId('settings-preset-height-input').fill('2160');
    await settingsDialog.getByTestId('settings-preset-bitrate-input').fill('24');
    await settingsDialog.getByTestId('settings-preset-fps-input').fill('60');
    await settingsDialog.getByTestId('settings-preset-format-select').selectOption('mp4');
    await settingsDialog.getByTestId('settings-preset-save-btn').click();

    const savedList = settingsDialog.getByTestId('settings-custom-presets-list');
    await expect(savedList).toContainText('4K Cinema Master');
    await expect(savedList).toContainText('3840×2160 · 24 Mbps · 60 fps · MP4');

    // Close Settings modal
    await settingsDialog.getByRole('button', { name: 'Done' }).click();
    await expect(settingsDialog).toBeHidden();

    // 2. Navigate to Video Studio and select the new preset directly in Render Presets
    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    const mainRegion = page.getByRole('main');
    const presetSelect = mainRegion.locator('#render-preset-select');
    await expect(presetSelect).toBeVisible();

    const customOption = presetSelect.locator('option', { hasText: '4K Cinema Master' });
    const customOptionValue = await customOption.getAttribute('value');
    expect(customOptionValue).toMatch(/^custom:/);
    await presetSelect.selectOption(customOptionValue!);

    await expect(mainRegion.getByLabel('Export width')).toHaveValue('3840');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('2160');
    await expect(mainRegion.getByLabel('Target bitrate Mbps')).toHaveValue('24');
    await expect(mainRegion.getByLabel('Frame rate fps')).toHaveValue('60');

    // 3. Click "Manage in Settings" from Video Studio, edit the preset to 2560x1440 @ 18 Mbps and mark it Default
    await mainRegion.getByTestId('manage-presets-settings-btn').click();
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Edit preset 4K Cinema Master' }).click();
    await settingsDialog.getByTestId('settings-preset-width-input').fill('2560');
    await settingsDialog.getByTestId('settings-preset-height-input').fill('1440');
    await settingsDialog.getByTestId('settings-preset-bitrate-input').fill('18');
    await settingsDialog.getByTestId('settings-preset-save-btn').click();
    await expect(savedList).toContainText('2560×1440 · 18 Mbps · 60 fps · MP4');
    await settingsDialog
      .getByRole('button', { name: 'Set preset 4K Cinema Master as default' })
      .click();
    await expect(savedList).toContainText('Default');
    await settingsDialog.getByRole('button', { name: 'Done' }).click();

    // Verify Video Studio immediately reflects the edited custom preset values
    await expect(mainRegion.getByLabel('Export width')).toHaveValue('2560');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('1440');
    await expect(mainRegion.getByLabel('Target bitrate Mbps')).toHaveValue('18');

    // 4. Reload and confirm the Default custom preset auto-applies on Video Studio startup
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    const reloadedOption = mainRegion
      .locator('#render-preset-select option', { hasText: '4K Cinema Master [Default]' });
    await expect(reloadedOption).toHaveCount(1);
    await expect(mainRegion.getByLabel('Export width')).toHaveValue('2560');
    await expect(mainRegion.getByLabel('Export height')).toHaveValue('1440');
    await expect(mainRegion.getByLabel('Target bitrate Mbps')).toHaveValue('18');

    // 5. Delete preset from Settings and verify removal from Video Studio
    await mainRegion.getByTestId('manage-presets-settings-btn').click();
    await expect(settingsDialog).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Delete preset 4K Cinema Master' }).click();
    await expect(settingsDialog.getByText('No custom export presets saved yet.')).toBeVisible();
    await settingsDialog.getByRole('button', { name: 'Done' }).click();
    await expect(
      mainRegion.locator('#render-preset-select option', { hasText: '4K Cinema Master' })
    ).toHaveCount(0);
  });

  test('supports folder-level uploads in Upload Manager with collapsible directory groups and preserves local folder structures on DriveBrowser drops', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // 1. Drop a nested local folder into DriveBrowser and verify automatic directory structure preservation + grouped Upload Manager card
    const dropzone = mainRegion.getByTestId('drive-browser-dropzone');
    await dropzone.evaluate((el) => {
      const aRoll = new File(['aroll-video-data'], 'take-01.mp4', {
        type: 'video/mp4',
      });
      const audioMix = new File(['audio-mix-data'], 'mix.wav', {
        type: 'audio/wav',
      });

      const makeFileEntry = (file: File) => ({
        isFile: true,
        isDirectory: false,
        name: file.name,
        file: (cb: (f: File) => void) => cb(file),
      });

      const makeDirEntry = (name: string, children: unknown[]) => ({
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => {
          let read = false;
          return {
            readEntries: (cb: (entries: unknown[]) => void) => {
              if (!read) {
                read = true;
                cb(children);
              } else {
                cb([]);
              }
            },
          };
        },
      });

      const shootEntry = makeDirEntry('DocuShoot', [
        makeDirEntry('CameraA', [makeFileEntry(aRoll)]),
        makeDirEntry('Audio', [makeFileEntry(audioMix)]),
      ]);

      const dt = {
        types: ['Files'],
        dropEffect: 'copy',
        files: [],
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => shootEntry,
            getAsFile: () => null,
          },
        ],
      };
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: dt });
      el.dispatchEvent(drop);
    });

    // Should create DocuShoot -> CameraA and DocuShoot -> Audio inside root
    await expect.poll(() => mockState.createdFolders.length).toBe(3);
    expect(mockState.createdFolders[0]).toMatchObject({
      name: 'DocuShoot',
      parents: ['root'],
    });
    expect(mockState.createdFolders[1]).toMatchObject({
      name: 'CameraA',
      parents: ['created-folder-e2e-1'],
    });
    expect(mockState.createdFolders[2]).toMatchObject({
      name: 'Audio',
      parents: ['created-folder-e2e-1'],
    });

    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await expect(uploadPanel).toBeVisible();
    await expect.poll(() => mockState.uploadPutRequests).toBe(2);

    const driveDropGroup = uploadPanel.locator(
      '[data-testid="folder-upload-group"][data-folder-root="DocuShoot"]'
    );
    await expect(driveDropGroup).toBeVisible();
    await expect(driveDropGroup).toContainText('2/2 files');
    await expect(driveDropGroup).toContainText('Folder structure synced');
    await expect(driveDropGroup.getByText('take-01.mp4', { exact: true })).toBeVisible();
    await expect(driveDropGroup.getByText('DocuShoot/CameraA', { exact: true })).toBeVisible();
    await expect(driveDropGroup.getByText('mix.wav', { exact: true })).toBeVisible();
    await expect(driveDropGroup.getByText('DocuShoot/Audio', { exact: true })).toBeVisible();

    // Verify collapsible toggle hides and shows child file rows
    await driveDropGroup.getByRole('button', { name: /DocuShoot/ }).click();
    await expect(driveDropGroup.getByText('take-01.mp4', { exact: true })).toBeHidden();
    await driveDropGroup.getByRole('button', { name: /DocuShoot/ }).click();
    await expect(driveDropGroup.getByText('take-01.mp4', { exact: true })).toBeVisible();

    // 2. Verify Upload Manager's Select Folder button and folder drop preserve nested structure
    await expect(uploadPanel.getByTestId('upload-folder-btn')).toBeVisible();
    await expect(uploadPanel.getByTestId('preserve-structure-toggle')).toBeChecked();

    const umDropzone = uploadPanel.getByTestId('upload-manager-dropzone');
    await umDropzone.evaluate((el) => {
      const clipFile = new File(['broll-bytes'], 'broll-01.mp4', {
        type: 'video/mp4',
      });
      const makeFileEntry = (file: File) => ({
        isFile: true,
        isDirectory: false,
        name: file.name,
        file: (cb: (f: File) => void) => cb(file),
      });
      const makeDirEntry = (name: string, children: unknown[]) => ({
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => {
          let read = false;
          return {
            readEntries: (cb: (entries: unknown[]) => void) => {
              if (!read) {
                read = true;
                cb(children);
              } else {
                cb([]);
              }
            },
          };
        },
      });
      const panelFolderEntry = makeDirEntry('Deliverables', [
        makeDirEntry('FinalCut', [makeFileEntry(clipFile)]),
      ]);
      const dt = {
        types: ['Files'],
        dropEffect: 'copy',
        files: [],
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => panelFolderEntry,
            getAsFile: () => null,
          },
        ],
      };
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: dt });
      el.dispatchEvent(drop);
    });

    await expect.poll(() => mockState.createdFolders.length).toBe(5);
    expect(mockState.createdFolders[3]).toMatchObject({
      name: 'Deliverables',
      parents: ['root'],
    });
    expect(mockState.createdFolders[4]).toMatchObject({
      name: 'FinalCut',
      parents: ['created-folder-e2e-4'],
    });
    await expect.poll(() => mockState.uploadPutRequests).toBe(3);

    const umFolderGroup = uploadPanel.locator(
      '[data-testid="folder-upload-group"][data-folder-root="Deliverables"]'
    );
    await expect(umFolderGroup).toBeVisible();
    await expect(umFolderGroup.getByText('broll-01.mp4', { exact: true })).toBeVisible();
    await expect(umFolderGroup.getByText('Deliverables/FinalCut', { exact: true })).toBeVisible();

    // 3. Uncheck "Preserve local folder structure" and drop a nested folder -> uploads flat into root without creating new Drive folders
    await uploadPanel.getByTestId('preserve-structure-toggle').uncheck();
    await expect(uploadPanel.getByTestId('preserve-structure-toggle')).not.toBeChecked();

    await umDropzone.evaluate((el) => {
      const flatFile = new File(['flat-bytes'], 'flat-export.mp4', {
        type: 'video/mp4',
      });
      const makeFileEntry = (file: File) => ({
        isFile: true,
        isDirectory: false,
        name: file.name,
        file: (cb: (f: File) => void) => cb(file),
      });
      const makeDirEntry = (name: string, children: unknown[]) => ({
        isFile: false,
        isDirectory: true,
        name,
        createReader: () => {
          let read = false;
          return {
            readEntries: (cb: (entries: unknown[]) => void) => {
              if (!read) {
                read = true;
                cb(children);
              } else {
                cb([]);
              }
            },
          };
        },
      });
      const flatFolderEntry = makeDirEntry('IgnoredParent', [makeFileEntry(flatFile)]);
      const dt = {
        types: ['Files'],
        dropEffect: 'copy',
        files: [],
        items: [
          {
            kind: 'file',
            webkitGetAsEntry: () => flatFolderEntry,
            getAsFile: () => null,
          },
        ],
      };
      const drop = new DragEvent('drop', { bubbles: true, cancelable: true });
      Object.defineProperty(drop, 'dataTransfer', { value: dt });
      el.dispatchEvent(drop);
    });

    await expect.poll(() => mockState.uploadPutRequests).toBe(4);
    expect(mockState.createdFolders.length).toBe(5);
    expect(mockState.uploadInitRequests[3].body.name).toBe('flat-export.mp4');
    expect(mockState.uploadInitRequests[3].body.parents).toBeUndefined();
    await expect(uploadPanel.getByText('flat-export.mp4', { exact: true })).toBeVisible();
  });

  test('supports multi-file selection in DriveBrowser (list, grid, and keyboard), single batch deletion, and 1-click batch Undo restore', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);
    mockState.myDriveFiles.push({
      id: 'file-broll-02',
      name: 'broll-scene-02.mp4',
      mimeType: 'video/mp4',
      size: '2097152',
      modifiedTime: '2026-11-20T09:00:00.000Z',
      parents: ['root'],
      capabilities: {
        canEdit: true,
        canRename: true,
        canTrash: true,
        canDelete: true,
      },
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('broll-scene-02.mp4')).toBeVisible();

    // 1. Select multiple files via checkboxes and verify multi-select toolbar shows count & combined byte size
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select broll-scene-02.mp4' })
      .check();

    const multiToolbar = mainRegion.getByTestId('multi-select-toolbar');
    await expect(multiToolbar).toBeVisible();
    await expect(multiToolbar).toContainText('2 items selected');
    await expect(multiToolbar).toContainText('6.0 MB');

    // 2. Press Delete keyboard shortcut to trigger single batch delete confirmation
    await page.keyboard.press('Delete');
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(
      confirmDialog.getByRole('heading', { name: 'Move 2 items to Trash?' })
    ).toBeVisible();

    await confirmDialog.getByRole('button', { name: 'Move to Trash (2)' }).click();
    await expect(confirmDialog).toBeHidden();

    // 3. Verify both files were deleted in a single batch and removed from the UI
    await expect.poll(() => mockState.trashedIds.length).toBe(2);
    expect(new Set(mockState.trashedIds)).toEqual(
      new Set(['file-intro-clip', 'file-broll-02'])
    );
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeHidden();
    await expect(mainRegion.getByText('broll-scene-02.mp4')).toBeHidden();
    await expect(multiToolbar).toBeHidden();

    // 4. Inline Undo banner restores the entire deleted batch in one click and updates the UI
    const undoBanner = mainRegion.getByTestId('batch-delete-undo-banner');
    await expect(undoBanner).toBeVisible();
    await expect(undoBanner).toContainText('Deleted 2 items (in Trash)');

    await undoBanner.getByTestId('batch-delete-undo-btn').click();
    await expect.poll(() => mockState.restoredIds.length).toBe(2);
    expect(new Set(mockState.restoredIds)).toEqual(
      new Set(['file-intro-clip', 'file-broll-02'])
    );
    await expect(undoBanner).toBeHidden();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('broll-scene-02.mp4')).toBeVisible();

    // 5. Switch to Grid View, use Grid View Select All checkbox, and clear selection with Escape
    await mainRegion.getByTitle('Grid view').click();
    const gridSelectAll = mainRegion.getByRole('checkbox', { name: 'Select all items' });
    await expect(gridSelectAll).toBeVisible();
    await gridSelectAll.check();
    await expect(multiToolbar).toBeVisible();
    await expect(multiToolbar).toContainText('3 items selected');

    await page.keyboard.press('Escape');
    await expect(multiToolbar).toBeHidden();
  });

  test('displays a toast notification when Video Studio rendering completes with working Download and View in Folder actions', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media' &&
        reqUrl.pathname.endsWith('/img-toast-render')
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        q.includes("'folder-projects' in parents")
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-toast-render',
                name: 'render-slide.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-20T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1280, height: 720 },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // 1. Open "Client Projects" folder so it becomes the active folder, add image to Media Bank, and open Video Studio
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('render-slide.png')).toBeVisible();
    await mainRegion.getByRole('checkbox', { name: 'Select render-slide.png' }).check();
    await mainRegion.getByRole('button', { name: 'Add 1 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    await expect(mainRegion.getByText('Media Bank Bin (1)')).toBeVisible();

    // Add slide to timeline with 1s duration and export .webm
    await mainRegion.getByTitle('Add clip to timeline').first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await mainRegion.getByLabel('Render Presets').selectOption('480p-mobile');
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('1');

    // 2. Render video and verify completion toast with "View in Folder" and "Download" actions
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();

    const renderToast = page
      .getByTestId('toast-item')
      .filter({ hasText: 'Video render complete' })
      .first();
    await expect(renderToast).toBeVisible({ timeout: 15000 });
    await expect(renderToast).toContainText('Client Projects');
    await expect(
      renderToast.getByRole('button', { name: 'View in Folder', exact: true })
    ).toBeVisible();
    await expect(
      renderToast.getByRole('button', { name: 'Download', exact: true })
    ).toBeVisible();

    // 3. Click "Download" inside the toast and verify real file download triggers
    const downloadPromise = page.waitForEvent('download');
    await renderToast.getByRole('button', { name: 'Download', exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^drivecut-.*\.webm$/);

    // 4. Render again and click "View in Folder" -> navigates straight into "Client Projects" in DriveBrowser
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();

    const secondRenderToast = page
      .getByTestId('toast-item')
      .filter({ hasText: 'Video render complete' })
      .first();
    await expect(secondRenderToast).toBeVisible({ timeout: 15000 });
    await secondRenderToast
      .getByRole('button', { name: 'View in Folder', exact: true })
      .click();

    await expect(mainRegion.getByText('render-slide.png')).toBeVisible();
    await expect(mainRegion.getByRole('navigation', { name: 'Breadcrumb' })).toContainText(
      'Client Projects'
    );
  });

  test('automatically analyzes uploaded media in Media Bank with Gemini AI, applies suggested labels, and filters by AI tags', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const aiRequests: Array<{ fileId: string; fileName: string; mediaKind: string }> = [];
    let failNextAiRequest = false;

    await page.route('**/api/gemini/analyze-media', async (route) => {
      const payload = route.request().postDataJSON() as {
        fileId: string;
        fileName: string;
        mediaKind: string;
      };
      aiRequests.push({
        fileId: payload.fileId,
        fileName: payload.fileName,
        mediaKind: payload.mediaKind,
      });

      if (failNextAiRequest) {
        failNextAiRequest = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'GEMINI_API_KEY is not configured on the server.',
          }),
        });
        return;
      }

      if (payload.fileName.includes('sunset')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            fileId: payload.fileId,
            summary: 'Golden-hour ocean horizon frame ideal for title openers.',
            tags: ['sunset', 'ocean horizon', 'golden hour'],
            suggestedLabels: ['Hero B-Roll', 'Client Assets'],
            category: 'B-Roll',
            mood: 'Cinematic',
            analyzedAt: Date.now(),
            model: 'gemini-4-hydrogen',
            usedMediaSample: true,
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fileId: payload.fileId,
          summary: 'High-energy studio intro sequence for product announcements.',
          tags: ['studio intro', 'product launch'],
          suggestedLabels: ['Priority'],
          category: 'Intro',
          mood: 'Energetic',
          analyzedAt: Date.now(),
          model: 'gemini-4-hydrogen',
          usedMediaSample: false,
        }),
      });
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // 1. Navigate to Media Bank and upload a new image via Upload Media
    await page
      .locator('header nav')
      .getByRole('button', { name: /Media Bank/ })
      .click();
    await expect(mainRegion.getByRole('heading', { name: 'Media Bank' })).toBeVisible();
    await expect(mainRegion.getByTestId('media-ai-auto-toggle')).toHaveAttribute(
      'aria-checked',
      'true'
    );

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await mainRegion.getByRole('button', { name: 'Upload Media' }).first().click();
    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await uploadPanel.locator('input[type="file"]').setInputFiles({
      name: 'coastal-sunset-cover.png',
      mimeType: 'image/png',
      buffer: pngBytes,
    });
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');

    // 2. Verify uploaded media is auto-added to Media Bank & auto-analyzed by Gemini AI
    await expect(mainRegion.getByText('coastal-sunset-cover.png')).toBeVisible();
    await expect.poll(() => aiRequests.length).toBeGreaterThanOrEqual(1);
    expect(aiRequests.some((r) => r.fileName === 'coastal-sunset-cover.png')).toBe(true);

    await expect(
      mainRegion.getByText('Golden-hour ocean horizon frame ideal for title openers.')
    ).toBeVisible();
    await expect(mainRegion.getByText('#ocean horizon').first()).toBeVisible();
    await expect(
      mainRegion.getByRole('button', { name: 'Hero B-Roll', exact: true })
    ).toBeVisible();

    // 3. Apply a suggested label with 1 click -> graduates to applied workspace label
    await mainRegion.getByRole('button', { name: 'Hero B-Roll', exact: true }).click();
    await expect(
      mainRegion.getByTestId('media-ai-filter-bar').getByRole('button', { name: /Hero B-Roll/ })
    ).toBeVisible();

    // 4. Add a second Drive media asset from All Drive Media to test tag/label filtering
    await mainRegion.getByRole('button', { name: /All Drive Media/ }).click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await mainRegion
      .getByTestId('media-bank-card-file-intro-clip')
      .getByRole('button', { name: 'Add to Bin' })
      .click();

    await mainRegion.getByRole('button', { name: /Active Bin \(2\)/ }).click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(
      mainRegion.getByText('High-energy studio intro sequence for product announcements.')
    ).toBeVisible();

    // 5. Filter by AI tag in filter bar -> only matching asset stays visible
    await mainRegion
      .getByTestId('media-ai-filter-bar')
      .getByRole('button', { name: /#ocean horizon/ })
      .click();
    await expect(mainRegion.getByText('coastal-sunset-cover.png')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeHidden();

    await mainRegion.getByRole('button', { name: 'Clear tag filter' }).click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    // 6. Search by AI tag text in search box
    await mainRegion
      .getByPlaceholder('Search name, AI tags, labels...')
      .fill('product launch');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('coastal-sunset-cover.png')).toBeHidden();
    await mainRegion.getByPlaceholder('Search name, AI tags, labels...').fill('');

    // 7. Verify inline error + Retry when server reports Gemini unavailable
    failNextAiRequest = true;
    await mainRegion.getByTestId('media-quick-actions-trigger-file-intro-clip').click();
    await mainRegion
      .getByTestId('media-quick-actions-menu-file-intro-clip')
      .getByRole('menuitem', { name: 'Re-analyze with AI' })
      .click();
    await expect(
      mainRegion.getByText(/GEMINI_API_KEY is not configured/i).first()
    ).toBeVisible();
  });

  test('renders inline real-time Recharts upload speed line chart in Upload Manager Queue view and navigates to Full Chart', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    await page.getByRole('button', { name: /^Upload$/ }).click();
    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await expect(uploadPanel).toBeVisible();

    // Select a 2 MB/s cap and start an upload directly from the Queue tab
    await uploadPanel.getByRole('button', { name: /Balanced/i }).click();
    await uploadPanel.locator('input[type="file"]').setInputFiles({
      name: 'live-throughput-check.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.alloc(64 * 1024, 0x42),
    });

    await expect.poll(() => mockState.uploadPutRequests).toBe(1);
    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible();

    // Verify inline Recharts LineChart renders directly on the Queue tab with throughput & speed limit curves
    const inlineChart = uploadPanel.getByTestId('upload-queue-speed-chart');
    await expect(inlineChart).toBeVisible();
    await expect(inlineChart.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(inlineChart.locator('path.recharts-line-curve')).toHaveCount(2);

    // Click "Full Chart" inside the inline widget -> switches to the dedicated Speed Chart tab
    await inlineChart.getByRole('button', { name: 'Full Chart' }).click();
    const speedPanel = uploadPanel.getByTestId('upload-speed-chart-panel');
    await expect(speedPanel).toBeVisible();
    await expect(
      speedPanel.getByTestId('upload-speed-line-chart').locator('path.recharts-line-curve')
    ).toHaveCount(2);
  });

  test('supports Batch Select and Select All in Media Bank to initiate simultaneous Gemini AI analysis on multiple assets', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Seed two additional media files in Drive so All Drive Media has 3 media assets
    mockState.myDriveFiles.push(
      {
        id: 'media-batch-photo',
        name: 'studio-lighting-rig.png',
        mimeType: 'image/png',
        size: '420000',
        modifiedTime: '2026-11-22T10:00:00.000Z',
        imageMediaMetadata: { width: 1920, height: 1080 },
      },
      {
        id: 'media-batch-audio',
        name: 'ambient-intro-bed.mp3',
        mimeType: 'audio/mpeg',
        size: '1250000',
        modifiedTime: '2026-11-23T10:00:00.000Z',
      }
    );

    let inFlight = 0;
    let peakInFlight = 0;
    const analyzedFileNames: string[] = [];

    await page.route('**/api/gemini/analyze-media', async (route) => {
      const payload = route.request().postDataJSON() as {
        fileId: string;
        fileName: string;
      };
      inFlight += 1;
      if (inFlight > peakInFlight) peakInFlight = inFlight;
      analyzedFileNames.push(payload.fileName);

      // Slight delay so concurrent batch requests overlap deterministically
      await new Promise((resolve) => setTimeout(resolve, 180));
      inFlight -= 1;

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          fileId: payload.fileId,
          summary: `AI summary for ${payload.fileName}`,
          tags: ['batch-analyzed', payload.fileName.split('.')[0].toLowerCase()],
          suggestedLabels: ['Batch Tagged'],
          category: 'Media Asset',
          mood: 'Clean',
          analyzedAt: Date.now(),
          model: 'gemini-4-hydrogen',
        }),
      });
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();

    await page
      .locator('header nav')
      .getByRole('button', { name: /Media Bank/ })
      .click();
    await expect(mainRegion.getByRole('heading', { name: 'Media Bank' })).toBeVisible();

    // Disable auto-tag so we explicitly verify Batch Select + Select All triggering simultaneous analysis
    await mainRegion.getByTestId('media-ai-auto-toggle').click();
    await expect(mainRegion.getByTestId('media-ai-auto-toggle')).toHaveAttribute(
      'aria-checked',
      'false'
    );

    // Switch to All Drive Media where all 3 media assets are visible
    await mainRegion.getByRole('button', { name: /^All Drive Media/ }).click();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('studio-lighting-rig.png')).toBeVisible();
    await expect(mainRegion.getByText('ambient-intro-bed.mp3')).toBeVisible();

    // 1. Activate Batch Select Mode and verify clicking a card toggles selection
    await mainRegion.getByTestId('media-bank-batch-select-btn').click();
    const batchBar = mainRegion.getByTestId('media-bank-batch-bar');
    await expect(batchBar).toBeVisible();
    await expect(batchBar).toContainText('Batch Select Mode');

    await mainRegion.getByTestId('media-bank-card-media-batch-photo').click();
    await expect(batchBar).toContainText('1 of 3 media asset selected');

    // 2. Use Select All to select all 3 visible media assets at once
    await mainRegion.getByTestId('media-bank-select-all-btn').click();
    await expect(batchBar).toContainText('3 of 3 media assets selected');

    // 3. Initiate simultaneous Gemini AI analysis on all 3 selected assets
    const analyzeSelectedBtn = batchBar.getByTestId('media-bank-batch-analyze-btn');
    await expect(analyzeSelectedBtn).toContainText('Analyze Selected with AI (3)');
    await analyzeSelectedBtn.click();

    // Verify all 3 assets were analyzed concurrently (peakInFlight >= 2) and display their AI summaries
    await expect(
      mainRegion.getByText('AI summary for studio-intro.mp4')
    ).toBeVisible();
    await expect(
      mainRegion.getByText('AI summary for studio-lighting-rig.png')
    ).toBeVisible();
    await expect(
      mainRegion.getByText('AI summary for ambient-intro-bed.mp3')
    ).toBeVisible();

    expect(peakInFlight).toBeGreaterThanOrEqual(2);
    expect(analyzedFileNames).toHaveLength(3);

    // 4. Press Escape to exit Batch Select mode cleanly
    await page.keyboard.press('Escape');
    await expect(batchBar).toBeHidden();
  });

  test('shows multi-select action toolbar in DriveBrowser to bulk apply labels, duplicate, and move selected files', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);
    // Add a second regular file at My Drive root so we can select multiple files
    mockState.myDriveFiles.push({
      id: 'file-broll-bulk',
      name: 'broll-scene-02.mp4',
      mimeType: 'video/mp4',
      size: '2097152',
      modifiedTime: '2026-11-18T09:15:00.000Z',
      parents: ['root'],
      owners: [{ displayName: 'Studio Editor', emailAddress: 'editor@example.com' }],
      capabilities: {
        canEdit: true,
        canRename: true,
        canTrash: true,
        canDelete: true,
        canMoveItemWithinDrive: true,
        canShare: true,
        canCopy: true,
      },
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('broll-scene-02.mp4')).toBeVisible();
    await expect(mainRegion.getByText('Client Projects')).toBeVisible();

    // 1. Select multiple files -> multi-select action toolbar appears with Apply Labels, Move, and Duplicate
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select broll-scene-02.mp4' })
      .check();

    const multiToolbar = mainRegion.getByTestId('multi-select-toolbar');
    await expect(multiToolbar).toBeVisible();
    await expect(multiToolbar).toContainText('2 items selected');

    const applyLabelsBtn = multiToolbar.getByTestId('multi-select-labels-btn');
    const moveBtn = multiToolbar.getByTestId('multi-select-move-btn');
    const duplicateBtn = multiToolbar.getByTestId('multi-select-duplicate-btn');

    await expect(applyLabelsBtn).toBeVisible();
    await expect(moveBtn).toBeVisible();
    await expect(duplicateBtn).toBeVisible();

    // 2. Bulk Apply Labels to both selected files in one operation
    await applyLabelsBtn.click();
    const tagDialog = page.getByRole('dialog');
    await expect(tagDialog).toBeVisible();
    await expect(
      tagDialog.getByRole('heading', { name: 'Assign Labels to 2 Files' })
    ).toBeVisible();

    await tagDialog
      .getByPlaceholder('New label name (e.g. Raw Footage)...')
      .fill('Campaign B');
    await tagDialog.getByRole('button', { name: 'Create' }).click();
    await expect(
      tagDialog.getByRole('checkbox', { name: 'Campaign B' })
    ).toBeChecked();
    await tagDialog.getByRole('button', { name: 'Done' }).click();
    await expect(tagDialog).toBeHidden();

    // Both selected rows should display the newly applied label badge
    const introRow = mainRegion.locator('tbody tr', { hasText: 'studio-intro.mp4' });
    const brollRow = mainRegion.locator('tbody tr', { hasText: 'broll-scene-02.mp4' });
    await expect(introRow.getByText('Campaign B')).toBeVisible();
    await expect(brollRow.getByText('Campaign B')).toBeVisible();

    // 3. Bulk Duplicate both selected files in a single batch operation
    await duplicateBtn.click();
    const dupDialog = page.getByRole('dialog');
    await expect(dupDialog).toBeVisible();
    await expect(
      dupDialog.getByRole('heading', { name: 'Duplicate 2 files?' })
    ).toBeVisible();
    await dupDialog.getByRole('button', { name: 'Duplicate (2)' }).click();
    await expect(dupDialog).toBeHidden();

    await expect.poll(() => mockState.copiedFiles.length).toBe(2);
    await expect(mainRegion.getByText('studio-intro (Copy).mp4')).toBeVisible();
    await expect(mainRegion.getByText('broll-scene-02 (Copy).mp4')).toBeVisible();
    await expect(multiToolbar).toBeHidden();

    // 4. Select both duplicated copies and bulk Move them into "Client Projects"
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro (Copy).mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select broll-scene-02 (Copy).mp4' })
      .check();
    await expect(multiToolbar).toBeVisible();

    await multiToolbar.getByTestId('multi-select-move-btn').click();
    const pickerDialog = page.getByRole('dialog');
    await expect(pickerDialog).toBeVisible();
    await expect(
      pickerDialog.getByRole('heading', { name: 'Move Items to Folder' })
    ).toBeVisible();

    await pickerDialog.getByRole('button', { name: 'Client Projects' }).click();
    await pickerDialog.getByRole('button', { name: 'Move Here' }).click();

    const moveConfirmDialog = page.getByRole('dialog');
    await expect(
      moveConfirmDialog.getByRole('heading', { name: 'Move 2 items to "Client Projects"?' })
    ).toBeVisible();
    await moveConfirmDialog.getByRole('button', { name: 'Confirm Move' }).click();
    await expect(moveConfirmDialog).toBeHidden();

    await expect.poll(() => mockState.movedFiles.length).toBe(2);
    expect(
      mockState.movedFiles.every((entry) => entry.addParents === 'folder-projects')
    ).toBe(true);
    await expect(mainRegion.getByText('studio-intro (Copy).mp4')).toBeHidden();
    await expect(mainRegion.getByText('broll-scene-02 (Copy).mp4')).toBeHidden();
  });

  test('shows an actionable error toast when Video Studio rendering fails and a success toast when recovered render completes', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    // Simulate a browser without H.264 MP4 WebCodecs / MP4 MediaRecorder support so .mp4 render fails deterministically
    await page.addInitScript(() => {
      Object.defineProperty(window, 'VideoEncoder', {
        value: undefined,
        configurable: true,
        writable: true,
      });
      if (typeof window.MediaRecorder !== 'undefined') {
        const origIsTypeSupported = window.MediaRecorder.isTypeSupported.bind(
          window.MediaRecorder
        );
        window.MediaRecorder.isTypeSupported = (mime: string) => {
          if (mime.includes('mp4')) return false;
          return origIsTypeSupported(mime);
        };
      }
    });

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media' &&
        reqUrl.pathname.endsWith('/img-toast-fail-test')
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        q.includes("'folder-projects' in parents")
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-toast-fail-test',
                name: 'fail-recovery-slide.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-20T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1280, height: 720 },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('fail-recovery-slide.png')).toBeVisible();
    await mainRegion
      .getByRole('checkbox', { name: 'Select fail-recovery-slide.png' })
      .check();
    await mainRegion.getByRole('button', { name: 'Add 1 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    await mainRegion.getByTitle('Add clip to timeline').first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await mainRegion.getByLabel('Render Presets').selectOption('480p-mobile');
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('1');

    // 1. Switch export format to .mp4 and trigger render -> expect error alert toast with recovery actions
    await mainRegion.getByLabel('Export format').selectOption('mp4');
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.mp4\)/i })
      .first()
      .click();

    const errorToast = page
      .getByTestId('toast-item')
      .filter({ hasText: 'Video render failed' })
      .first();
    await expect(errorToast).toBeVisible({ timeout: 10000 });
    await expect(errorToast).toHaveAttribute('role', 'alert');
    await expect(errorToast).toHaveAttribute('data-toast-variant', 'error');
    await expect(errorToast).toContainText('480p Mobile · .mp4');
    await expect(
      errorToast.getByRole('button', { name: 'Retry Render', exact: true })
    ).toBeVisible();
    await expect(
      errorToast.getByRole('button', { name: 'Switch to WebM', exact: true })
    ).toBeVisible();

    // 2. Click "Switch to WebM" inside the error toast -> switches format to .webm cleanly
    await errorToast.getByRole('button', { name: 'Switch to WebM', exact: true }).click();
    await expect(mainRegion.getByLabel('Export format')).toHaveValue('webm');

    // 3. Re-export as .webm -> expect success completion toast
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();

    const successToast = page
      .getByTestId('toast-item')
      .filter({ hasText: 'Video render complete' })
      .first();
    await expect(successToast).toBeVisible({ timeout: 15000 });
    await expect(successToast).toHaveAttribute('role', 'status');
    await expect(successToast).toHaveAttribute('data-toast-variant', 'success');
    await expect(
      successToast.getByRole('button', { name: 'View in Folder', exact: true })
    ).toBeVisible();
    await expect(
      successToast.getByRole('button', { name: 'Download', exact: true })
    ).toBeVisible();
  });

  test('executes Bulk Delete in DriveBrowser with confirmation step and live unobstructed progress indicator', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);
    mockState.myDriveFiles.push(
      {
        id: 'file-bulk-del-2',
        name: 'clip-take-02.mp4',
        mimeType: 'video/mp4',
        size: '2097152',
        modifiedTime: '2026-11-20T09:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true, canDelete: true },
      },
      {
        id: 'file-bulk-del-3',
        name: 'clip-take-03.mp4',
        mimeType: 'video/mp4',
        size: '1048576',
        modifiedTime: '2026-11-20T09:10:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true, canDelete: true },
      }
    );

    // Gate PATCH trash requests so we can observe the live progress bar updating step-by-step
    const pendingTrashResolvers = new Map<string, () => void>();
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const req = route.request();
      const reqUrl = new URL(req.url());
      if (req.method() === 'PATCH') {
        const body = JSON.parse(req.postData() || '{}') as Record<string, unknown>;
        if (body.trashed === true) {
          const targetId = decodeURIComponent(
            reqUrl.pathname.replace('/drive/v3/files/', '')
          );
          await new Promise<void>((resolve) => {
            pendingTrashResolvers.set(targetId, resolve);
          });
        }
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('clip-take-02.mp4')).toBeVisible();
    await expect(mainRegion.getByText('clip-take-03.mp4')).toBeVisible();

    // 1. Select 3 files via checkboxes
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select clip-take-02.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select clip-take-03.mp4' })
      .check();

    const multiToolbar = mainRegion.getByTestId('multi-select-toolbar');
    await expect(multiToolbar).toBeVisible();
    await expect(multiToolbar).toContainText('3 items selected');

    // 2. Click Bulk Delete ("Delete Selected (3)") -> confirmation modal appears with itemized summary
    await multiToolbar.getByTestId('multi-select-delete-btn').click();
    const confirmDialog = page.getByRole('dialog');
    await expect(confirmDialog).toBeVisible();
    await expect(
      confirmDialog.getByRole('heading', { name: 'Move 3 items to Trash?' })
    ).toBeVisible();
    await expect(confirmDialog.getByTestId('confirm-modal-summary')).toContainText(
      '3 files'
    );

    // 3. Confirm -> modal closes immediately and live unobstructed progress indicator appears
    await confirmDialog.getByRole('button', { name: 'Move to Trash (3)' }).click();
    await expect(confirmDialog).toBeHidden();

    const progressBanner = mainRegion.getByTestId('batch-delete-progress');
    await expect(progressBanner).toBeVisible();
    const progressBar = progressBanner.getByRole('progressbar', {
      name: 'Bulk delete progress',
    });
    await expect(progressBar).toHaveAttribute('aria-valuemax', '3');
    await expect(progressBar).toHaveAttribute('aria-valuenow', '0');
    await expect(progressBanner).toContainText('0/3');

    // Wait for all 3 concurrent trash requests to arrive
    await expect.poll(() => pendingTrashResolvers.size).toBe(3);

    // Resolve 1st file -> progress advances to 1/3 (33%)
    pendingTrashResolvers.get('file-intro-clip')?.();
    await expect(progressBar).toHaveAttribute('aria-valuenow', '1');
    await expect(progressBanner).toContainText('1/3');
    await expect(progressBanner).toContainText('(33%)');

    // Resolve 2nd file -> progress advances to 2/3 (67%)
    pendingTrashResolvers.get('file-bulk-del-2')?.();
    await expect(progressBar).toHaveAttribute('aria-valuenow', '2');
    await expect(progressBanner).toContainText('2/3');
    await expect(progressBanner).toContainText('(67%)');

    // Resolve 3rd file -> progress completes, banner hides, files removed, Undo banner shown
    pendingTrashResolvers.get('file-bulk-del-3')?.();
    await expect(progressBanner).toBeHidden();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeHidden();
    await expect(mainRegion.getByText('clip-take-02.mp4')).toBeHidden();
    await expect(mainRegion.getByText('clip-take-03.mp4')).toBeHidden();
    await expect(multiToolbar).toBeHidden();

    const undoBanner = mainRegion.getByTestId('batch-delete-undo-banner');
    await expect(undoBanner).toBeVisible();
    await expect(undoBanner).toContainText('Deleted 3 items (in Trash)');
  });

  test('visualizes live throughput fluctuations in the compact Recharts speed graph while files are uploading', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);

    // Gate multi-chunk PUT requests with distinct latencies so the file remains actively uploading
    // across multiple chunks and throughput visibly fluctuates on the compact inline graph.
    let chunkIndex = 0;
    const chunkGates: Array<() => void> = [];
    await page.route('https://www.googleapis.com/upload/drive/v3/resumable-session-e2e-*', async (route) => {
      if (route.request().method() !== 'PUT') {
        await route.fallback();
        return;
      }
      chunkIndex += 1;
      const currentChunk = chunkIndex;
      const contentRange = route.request().headers()['content-range'] || '';
      const rangeMatch = contentRange.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/);

      if (rangeMatch) {
        const endByte = Number(rangeMatch[2]);
        const totalBytes = Number(rangeMatch[3]);
        const isFinalChunk = endByte + 1 >= totalBytes;

        if (!isFinalChunk) {
          // Wait briefly on chunk 1, then gate chunk 2 so we can assert live uploading state mid-transfer
          if (currentChunk === 1) {
            await new Promise((r) => setTimeout(r, 120));
          } else {
            await new Promise<void>((resolve) => {
              chunkGates.push(resolve);
            });
          }
          mockState.uploadPutRequests += 1;
          await route.fulfill({
            status: 308,
            headers: {
              ...CORS_HEADERS,
              Range: `bytes=0-${endByte}`,
            },
            body: '',
          });
          return;
        }
      }

      // Hold the final chunk slightly longer so throughput changes between chunks
      await new Promise((r) => setTimeout(r, 260));
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    // Open Upload Manager drawer
    await page.getByRole('button', { name: /^Upload$/ }).click();
    const uploadPanel = page.getByRole('complementary', { name: 'Upload Manager' });
    await expect(uploadPanel).toBeVisible();

    // Apply a 2 MB/s cap so the dashed limit reference line renders alongside the throughput area+line
    await uploadPanel.getByRole('button', { name: /Balanced/i }).click();

    const inlineCard = uploadPanel.getByTestId('upload-queue-speed-chart');
    const inlineChart = inlineCard.getByTestId('upload-queue-speed-line-chart');
    await expect(inlineCard).toBeVisible();
    await expect(inlineChart.locator('svg.recharts-surface').first()).toBeVisible();
    await expect(inlineChart.locator('path.recharts-area-area')).toHaveCount(1);
    await expect(inlineChart.locator('path.recharts-line-curve')).toHaveCount(2);

    // Enqueue a 1.5 MB file (3 x 512 KB chunks at Balanced 2 MB/s) so we can observe live uploading metrics and fluctuations
    await uploadPanel.getByTestId('upload-files-input').setInputFiles({
      name: 'live-wave-footage.mp4',
      mimeType: 'video/mp4',
      buffer: Buffer.alloc(1536 * 1024, 0x55),
    });

    // Wait until chunk 2 is in flight so the upload is actively running after chunk 1 completed
    await expect.poll(() => chunkGates.length).toBeGreaterThanOrEqual(1);

    // Verify live indicator dot, non-zero real-time speed readout, trend indicator, and Recharts area + line curves
    await expect(inlineCard.getByTestId('upload-inline-live-dot')).toBeVisible();
    await expect(inlineCard.getByTestId('upload-inline-current-speed')).not.toHaveText('0 B/s');
    await expect(inlineCard.getByTestId('upload-inline-speed-trend')).toBeVisible();
    await expect(inlineChart.locator('path.recharts-area-area')).toHaveCount(1);
    await expect(inlineChart.locator('path.recharts-line-curve')).toHaveCount(2);

    // Release gated chunk 2 so chunk 3 finishes and upload completes
    while (chunkGates.length > 0) {
      chunkGates.shift()?.();
    }

    await expect(uploadPanel.getByText('Uploaded', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(inlineCard.getByTestId('upload-inline-live-dot')).toBeHidden();
    await expect(inlineCard.getByTestId('upload-inline-speed-stats')).toContainText(/Range|Peak/);
  });

  test('applies a consistent naming pattern with incrementing counters, collision guard, and undo in DriveBrowser batch rename', async ({
    page,
  }) => {
    const mockState = await setupMockEnvironment(page);
    mockState.myDriveFiles.push(
      {
        id: 'file-pattern-b',
        name: 'zebra-take.mp4',
        mimeType: 'video/mp4',
        size: '2048000',
        modifiedTime: '2026-11-19T10:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true },
      },
      {
        id: 'file-pattern-c',
        name: 'alpha-take.mp4',
        mimeType: 'video/mp4',
        size: '1024000',
        modifiedTime: '2026-11-17T10:00:00.000Z',
        parents: ['root'],
        capabilities: { canEdit: true, canRename: true, canTrash: true },
      }
    );

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('zebra-take.mp4')).toBeVisible();
    await expect(mainRegion.getByText('alpha-take.mp4')).toBeVisible();

    // 1. Select 3 video files and open Batch Rename from the multi-select toolbar
    await mainRegion
      .getByRole('checkbox', { name: 'Select studio-intro.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select zebra-take.mp4' })
      .check();
    await mainRegion
      .getByRole('checkbox', { name: 'Select alpha-take.mp4' })
      .check();

    const multiToolbar = mainRegion.getByTestId('multi-select-toolbar');
    await expect(multiToolbar).toBeVisible();
    await multiToolbar.getByTestId('multi-select-rename-btn').click();

    const renameDialog = page.getByRole('dialog');
    await expect(renameDialog).toBeVisible();

    // 2. Switch to Pattern & Counter mode
    await renameDialog.getByTestId('rename-mode-sequential').click();

    // 3. Verify collision detection blocks duplicate output when pattern omits {n}
    const patternInput = renameDialog.getByTestId('batch-rename-pattern-input');
    await patternInput.fill('{type}');
    await expect(
      renameDialog.getByTestId('batch-rename-collision-warning')
    ).toBeVisible();
    await expect(
      renameDialog.getByRole('button', { name: 'Confirm & Rename 3 Files' })
    ).toBeDisabled();

    // 4. Configure consistent pattern with custom start, increment step, zero padding, and A→Z counter order
    await patternInput.fill('Shoot_{n}_{type}');
    await renameDialog.getByTestId('batch-rename-start-input').fill('10');
    await renameDialog.getByTestId('batch-rename-step-input').fill('5');
    await renameDialog.getByTestId('batch-rename-pad-select').selectOption('3');
    await renameDialog.getByTestId('batch-rename-order-select').selectOption('name-asc');

    await expect(
      renameDialog.getByTestId('batch-rename-collision-warning')
    ).toBeHidden();
    await expect(
      renameDialog.getByTestId('batch-rename-row-file-pattern-c')
    ).toContainText('Shoot_010_video.mp4');
    await expect(
      renameDialog.getByTestId('batch-rename-row-file-intro-clip')
    ).toContainText('Shoot_015_video.mp4');
    await expect(
      renameDialog.getByTestId('batch-rename-row-file-pattern-b')
    ).toContainText('Shoot_020_video.mp4');

    // 5. Confirm rename -> verify all 3 files updated in DriveBrowser
    await renameDialog
      .getByRole('button', { name: 'Confirm & Rename 3 Files' })
      .click();
    await expect(renameDialog).toBeHidden();

    await expect(mainRegion.getByText('Shoot_010_video.mp4')).toBeVisible();
    await expect(mainRegion.getByText('Shoot_015_video.mp4')).toBeVisible();
    await expect(mainRegion.getByText('Shoot_020_video.mp4')).toBeVisible();

    // 6. Verify Undo Rename banner restores original filenames
    const undoBanner = mainRegion.getByTestId('batch-rename-undo-banner');
    await expect(undoBanner).toBeVisible();
    await expect(undoBanner).toContainText('Renamed 3 items');
    await undoBanner.getByTestId('batch-rename-undo-btn').click();
    await expect(undoBanner).toBeHidden();

    await expect(mainRegion.getByText('alpha-take.mp4')).toBeVisible();
    await expect(mainRegion.getByText('studio-intro.mp4')).toBeVisible();
    await expect(mainRegion.getByText('zebra-take.mp4')).toBeVisible();
  });

  test('displays a real-time progress bar, percentage indicator, frame counter, and cancel control during Video Studio export', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media' &&
        reqUrl.pathname.endsWith('/img-progress-test')
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        q.includes("'folder-projects' in parents")
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-progress-test',
                name: 'render-progress-slide.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-21T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1280, height: 720 },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('render-progress-slide.png')).toBeVisible();
    await mainRegion
      .getByRole('checkbox', { name: 'Select render-progress-slide.png' })
      .check();
    await mainRegion.getByRole('button', { name: 'Add 1 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    await mainRegion.getByTitle('Add clip to timeline').first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();
    await mainRegion.getByLabel('Render Presets').selectOption('480p-mobile');
    await mainRegion.getByLabel('Export format').selectOption('webm');
    // Set 3s duration so real-time progress bar visibly ticks up before completion
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('3');

    // 1. Start export and observe live progress bar, percentage indicator, inline sidebar progress bar, and frame stats
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();

    const progressBanner = mainRegion.getByTestId('video-export-progress-banner');
    const progressBar = progressBanner.getByTestId('video-export-progressbar');
    const pctIndicator = progressBanner.getByTestId('video-export-percentage');
    const inlineProgress = mainRegion.getByTestId('video-export-inline-progress');

    await expect(progressBanner).toBeVisible();
    await expect(progressBar).toHaveAttribute('role', 'progressbar');
    await expect(inlineProgress).toBeVisible();
    await expect(progressBanner.getByTestId('video-export-frame-stats')).toContainText('frames');

    // Poll until real-time progress visibly advances above 15%
    await expect
      .poll(async () => {
        const val = await progressBar.getAttribute('aria-valuenow');
        return Number(val ?? 0);
      })
      .toBeGreaterThan(15);

    const midPctText = await pctIndicator.textContent();
    expect(midPctText).toMatch(/^\d+%$/);

    // Wait for export to finish and show completion banner
    await expect(progressBanner).toBeHidden({ timeout: 15000 });
    await expect(mainRegion.getByText(/Download \.webm/i)).toBeVisible();

    // 2. Start a second 6-second export and verify Cancel aborts cleanly without error toast
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('6');
    await mainRegion
      .getByRole('button', { name: /Export 480p Mobile \(\.webm\)/i })
      .first()
      .click();
    await expect(progressBanner).toBeVisible();
    await progressBanner.getByTestId('video-export-cancel-btn').click();
    await expect(progressBanner).toBeHidden({ timeout: 5000 });
    await expect(
      page.getByTestId('toast-item').filter({ hasText: 'Video render failed' })
    ).toHaveCount(0);
  });

  test('toggles Thumbnail Previews in Media Bank, generates small previews for images and videos, and persists preference', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    let generatedWebmBytes: Buffer | null = null;
    let mediaDownloadCount = 0;

    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media'
      ) {
        if (reqUrl.pathname.endsWith('/img-thumb-test')) {
          mediaDownloadCount += 1;
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
            body: pngBytes,
          });
          return;
        }
        if (reqUrl.pathname.endsWith('/vid-thumb-test') && generatedWebmBytes) {
          mediaDownloadCount += 1;
          await route.fulfill({
            status: 200,
            headers: { ...CORS_HEADERS, 'Content-Type': 'video/webm' },
            body: generatedWebmBytes,
          });
          return;
        }
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        (q.includes("'folder-projects' in parents") || q.includes("mimeType contains 'video/'"))
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-thumb-test',
                name: 'poster-frame.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-22T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1280, height: 720 },
              },
              {
                id: 'vid-thumb-test',
                name: 'teaser-clip.webm',
                mimeType: 'video/webm',
                size: String(generatedWebmBytes?.length || 12000),
                modifiedTime: '2026-11-22T11:55:00.000Z',
                parents: ['folder-projects'],
                videoMediaMetadata: { width: 320, height: 180, durationMillis: '400' },
              },
              {
                id: 'audio-thumb-test',
                name: 'narration.mp3',
                mimeType: 'audio/mpeg',
                size: '64000',
                modifiedTime: '2026-11-22T11:50:00.000Z',
                parents: ['folder-projects'],
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');

    // Create a genuine short WebM video clip inside Chromium so <video> frame capture runs end-to-end
    const webmBase64 = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 90;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(0, 0, 160, 90);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(40, 20, 80, 50);

      const stream = canvas.captureStream(15);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const done = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });
      recorder.start();
      await new Promise((r) => setTimeout(r, 260));
      recorder.stop();
      stream.getTracks().forEach((t) => t.stop());
      const blob = await done;
      const buf = new Uint8Array(await blob.arrayBuffer());
      let binary = '';
      for (let i = 0; i < buf.length; i += 1) binary += String.fromCharCode(buf[i]);
      return btoa(binary);
    });
    generatedWebmBytes = Buffer.from(webmBase64, 'base64');

    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('poster-frame.png')).toBeVisible();
    await mainRegion.getByRole('checkbox', { name: 'Select poster-frame.png' }).check();
    await mainRegion.getByRole('checkbox', { name: 'Select teaser-clip.webm' }).check();
    await mainRegion.getByRole('checkbox', { name: 'Select narration.mp3' }).check();
    await mainRegion.getByRole('button', { name: 'Add 3 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Media Bank' }).first().click();

    const thumbToggle = mainRegion.getByTestId('media-bank-thumbnails-toggle');
    await expect(thumbToggle).toBeVisible();
    await expect(thumbToggle).toHaveAttribute('aria-checked', 'true');

    // Both image and video cards (with no Drive thumbnailLink) generate real JPEG data URL previews
    const imageCard = mainRegion.getByTestId('media-bank-card-img-thumb-test');
    const videoCard = mainRegion.getByTestId('media-bank-card-vid-thumb-test');
    const audioCard = mainRegion.getByTestId('media-bank-card-audio-thumb-test');

    await expect(imageCard.getByTestId('media-thumbnail-img')).toBeVisible({ timeout: 8000 });
    await expect(imageCard.getByTestId('media-thumbnail-img')).toHaveAttribute(
      'src',
      /^data:image\/jpeg;base64,/
    );
    await expect(videoCard.getByTestId('media-thumbnail-img')).toBeVisible({ timeout: 8000 });
    await expect(videoCard.getByTestId('media-thumbnail-img')).toHaveAttribute(
      'src',
      /^data:image\/jpeg;base64,/
    );
    await expect(audioCard.getByTestId('media-thumbnail-img')).toHaveCount(0);
    expect(mediaDownloadCount).toBe(2);

    // Toggle Thumbnail Previews OFF -> switches all cards to compact icon-header layout with no preview images
    await thumbToggle.click();
    await expect(thumbToggle).toHaveAttribute('aria-checked', 'false');
    await expect(mainRegion.getByTestId('media-card-thumbnail-preview')).toHaveCount(0);
    await expect(mainRegion.getByTestId('media-thumbnail-img')).toHaveCount(0);
    await expect(mainRegion.getByTestId('media-card-compact-header')).toHaveCount(3);
    // Selection and Preview actions remain accessible in compact mode
    await expect(imageCard.getByRole('checkbox', { name: 'Select poster-frame.png' })).toBeVisible();
    await expect(imageCard.getByTitle('Preview asset')).toBeVisible();

    // Reload and sign back in: OFF preference persists from localStorage and skips preview generation
    const downloadsBeforeReload = mediaDownloadCount;
    await page.reload();
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();
    await page.getByRole('button', { name: 'Media Bank' }).first().click();

    await expect(thumbToggle).toHaveAttribute('aria-checked', 'false');
    await mainRegion.getByRole('button', { name: /^All Drive Media/i }).click();
    await expect(mainRegion.getByTestId('media-card-compact-header')).toHaveCount(3);
    await expect(mainRegion.getByTestId('media-card-thumbnail-preview')).toHaveCount(0);
    await expect(mainRegion.getByTestId('media-thumbnail-img')).toHaveCount(0);
    expect(mediaDownloadCount).toBe(downloadsBeforeReload);

    // Toggle Thumbnail Previews back ON -> previews regenerate and appear again
    await thumbToggle.click();
    await expect(thumbToggle).toHaveAttribute('aria-checked', 'true');
    await expect(imageCard.getByTestId('media-thumbnail-img')).toBeVisible({ timeout: 8000 });
    await expect(videoCard.getByTestId('media-thumbnail-img')).toBeVisible({ timeout: 8000 });
  });

  test('queues multiple Video Studio exports and continues processing them in the background while browsing Media Bank', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media' &&
        reqUrl.pathname.endsWith('/img-bg-queue-test')
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        q.includes("'folder-projects' in parents")
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-bg-queue-test',
                name: 'queue-hero-slide.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-23T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1280, height: 720 },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('queue-hero-slide.png')).toBeVisible();
    await mainRegion
      .getByRole('checkbox', { name: 'Select queue-hero-slide.png' })
      .check();
    await mainRegion.getByRole('button', { name: 'Add 1 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    await mainRegion.getByTitle('Add clip to timeline').first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // Configure first export: 480p Mobile (.webm), 3s duration
    await mainRegion.getByLabel('Render Presets').selectOption('480p-mobile');
    await mainRegion.getByLabel('Export format').selectOption('webm');
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('3');

    // Start first export
    await mainRegion.getByTestId('video-studio-export-btn').click();
    await expect(mainRegion.getByTestId('video-export-progress-banner')).toBeVisible();

    // While first render is running, switch preset to 720p Web and queue a second export!
    await mainRegion.getByLabel('Render Presets').selectOption('720p-web');
    const exportBtn = mainRegion.getByTestId('video-studio-export-btn');
    await expect(exportBtn).toContainText('Queue 720p Web (.webm)');
    await exportBtn.click();

    // Inline Render Queue panel opens in Video Studio showing 2 jobs (1 active + 1 queued)
    const studioQueue = mainRegion.getByTestId('studio-render-queue-panel');
    await expect(studioQueue).toBeVisible();
    await expect(studioQueue.locator('[data-testid^="render-queue-item-"]')).toHaveCount(2);
    await expect(studioQueue).toContainText('480p Mobile (.webm)');
    await expect(studioQueue).toContainText('720p Web (.webm)');

    // Navigate away to Media Bank while renders are still processing!
    await mainRegion.getByRole('button', { name: 'Browse Media Bank' }).click();
    await expect(mainRegion.getByTestId('media-bank-thumbnails-toggle')).toBeVisible();
    await expect(mainRegion.getByText('queue-hero-slide.png')).toBeVisible();

    // Floating Background Renders dock is visible over Media Bank tracking both jobs
    const floatingQueue = page.getByTestId('floating-render-queue');
    await expect(floatingQueue).toBeVisible();
    await expect(floatingQueue).toContainText('Background Renders');
    await expect(floatingQueue.locator('[data-testid^="render-queue-item-"]')).toHaveCount(2);

    // Both background jobs complete sequentially while staying in Media Bank!
    await expect(
      floatingQueue.locator('[data-render-status="completed"]')
    ).toHaveCount(2, { timeout: 25000 });
    await expect(floatingQueue).toContainText('2 ready');

    // Jump back into Video Studio from floating dock and clear finished jobs
    await floatingQueue.getByTestId('floating-render-open-studio-btn').click();
    await expect(mainRegion.getByTestId('studio-render-queue-panel')).toBeVisible();
    await mainRegion.getByTestId('studio-render-queue-clear-btn').click();
    await expect(mainRegion.getByTestId('studio-render-queue-panel')).toHaveCount(0);
  });

  test('renders Visualization section in StorageQuotaMonitor with Used Share / Total Quota toggle, click-to-pin, and collapse/expand', async ({
    page,
  }) => {
    await setupMockEnvironment(page);
    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const sidebar = page.locator('aside');
    const vizSection = sidebar.getByTestId('storage-visualization-section');
    await expect(vizSection).toBeVisible();
    await expect(vizSection).toContainText('Visualization');

    const pieContainer = vizSection.getByTestId('storage-pie-chart');
    await expect(pieContainer.locator('svg.recharts-surface')).toBeVisible();
    await expect
      .poll(async () => pieContainer.locator('path.recharts-sector').count())
      .toBeGreaterThanOrEqual(4);

    // Click Documents legend row to pin it in the center readout, then move cursor away
    const legend = vizSection.getByTestId('storage-breakdown-legend');
    const centerSummary = vizSection.getByTestId('storage-pie-center-summary');
    await legend.getByTestId('storage-legend-documents').click();
    await expect(centerSummary).toContainText('Documents');
    await page.mouse.move(0, 0);
    await expect(centerSummary).toContainText('Documents');

    // Switch scope from Used Share to Total Quota and verify Available free-space slice appears
    const quotaBtn = vizSection.getByTestId('storage-viz-scope-quota');
    const usedBtn = vizSection.getByTestId('storage-viz-scope-used');
    await expect(usedBtn).toHaveAttribute('aria-pressed', 'true');
    await quotaBtn.click();
    await expect(quotaBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(legend.getByTestId('storage-legend-free')).toBeVisible();
    await expect(legend.getByTestId('storage-legend-free')).toContainText('Available');
    await expect
      .poll(async () => pieContainer.locator('path.recharts-sector').count())
      .toBeGreaterThanOrEqual(5);

    // Collapse and expand the Visualization section
    const toggleBtn = vizSection.getByTestId('storage-viz-toggle');
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
    await expect(pieContainer).toBeHidden();

    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
    await expect(pieContainer).toBeVisible();
  });

  test('generates a low-resolution Preview Export proxy clip in Video Studio before launching full render', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    await page.route('https://www.googleapis.com/drive/v3/files/*', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (
        route.request().method() === 'GET' &&
        reqUrl.searchParams.get('alt') === 'media' &&
        reqUrl.pathname.endsWith('/img-proxy-preview-test')
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'image/png' },
          body: pngBytes,
        });
        return;
      }
      await route.fallback();
    });

    await page.route('https://www.googleapis.com/drive/v3/files*', async (route) => {
      const reqUrl = new URL(route.request().url());
      const q = reqUrl.searchParams.get('q') || '';
      if (
        route.request().method() === 'GET' &&
        reqUrl.pathname === '/drive/v3/files' &&
        q.includes("'folder-projects' in parents")
      ) {
        await route.fulfill({
          status: 200,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            files: [
              {
                id: 'img-proxy-preview-test',
                name: 'proxy-review-frame.png',
                mimeType: 'image/png',
                size: String(pngBytes.length),
                modifiedTime: '2026-11-29T12:00:00.000Z',
                parents: ['folder-projects'],
                imageMediaMetadata: { width: 1920, height: 1080 },
              },
            ],
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    const mainRegion = page.getByRole('main');
    await mainRegion.getByRole('button', { name: 'Client Projects' }).first().click();
    await expect(mainRegion.getByText('proxy-review-frame.png')).toBeVisible();
    await mainRegion
      .getByRole('checkbox', { name: 'Select proxy-review-frame.png' })
      .check();
    await mainRegion.getByRole('button', { name: 'Add 1 to Media Bank' }).click();

    await page.getByRole('button', { name: 'Video Studio' }).first().click();
    await mainRegion.getByTitle('Add clip to timeline').first().click();
    await expect(mainRegion.getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // Configure full render target to 1080p High (.webm), 2s duration
    await mainRegion.getByLabel('Render Presets').selectOption('1080p-high');
    await mainRegion.getByLabel('Export format').selectOption('webm');
    await mainRegion.locator('input[type="range"][min="1"][max="15"]').fill('2');

    // Launch Preview Export
    await mainRegion.getByTestId('video-studio-preview-export-btn').click();
    const modal = page.getByTestId('preview-export-modal');
    await expect(modal).toBeVisible();

    // Wait for 360p low-resolution proxy clip (640x360) to finish generating and render in <video>
    const previewVideo = modal.getByTestId('preview-export-video');
    await expect(previewVideo).toBeVisible({ timeout: 15000 });
    await expect(previewVideo).toHaveAttribute('src', /^blob:/);
    await expect(modal.getByTestId('preview-export-ready-meta')).toContainText('640×360');
    await expect(modal.getByTestId('preview-export-ready-meta')).toContainText('15 fps');
    await expect(modal.getByTestId('preview-export-comparison')).toContainText('1920×1080');

    // Switch proxy tier to 240p Draft (426x240) and confirm regeneration
    await modal.getByTestId('preview-export-quality-240p').click();
    await expect(modal.getByTestId('preview-export-ready-meta')).toContainText('426×240', {
      timeout: 15000,
    });
    await expect(modal.getByTestId('preview-export-ready-meta')).toContainText('12 fps');

    // Proceed directly from proxy review to Start Full Render (1080p High)
    await modal.getByTestId('preview-export-start-full-render-btn').click();
    await expect(modal).toBeHidden();

    // Full render progress banner appears for 1080p High (1920x1080) and completes
    const progressBanner = mainRegion.getByTestId('video-export-progress-banner');
    await expect(progressBanner).toBeVisible();
    await expect(progressBanner).toContainText('1920×1080');
    await expect(mainRegion.getByText(/drivecut-1080p-high-.*\.webm/i)).toBeVisible({
      timeout: 15000,
    });
  });

  test('Video Export Log analytics suite: efficiency estimator, weekly metric peak day, variance, stability pie, histogram outliers, leaderboard, and backups', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.addInitScript(() => {
      const now = Date.now();
      const dayMs = 24 * 60 * 60 * 1000;
      const seededEntries = [
        {
          id: 'log-fast-1',
          filename: 'quick-clip.mp4',
          preset: '720p Web',
          resolution: '1280×720',
          fps: 30,
          format: 'mp4',
          status: 'success',
          durationSec: 120,
          fileSizeBytes: 18_000_000,
          exportTimeMs: 24_000,
          exportedAt: now - 60_000,
          clipCount: 2,
        },
        {
          id: 'log-fast-2',
          filename: 'social-reel.mp4',
          preset: '720p Web',
          resolution: '1280×720',
          fps: 30,
          format: 'mp4',
          status: 'success',
          durationSec: 120,
          fileSizeBytes: 19_000_000,
          exportTimeMs: 26_000,
          exportedAt: now - 120_000,
          clipCount: 3,
        },
        {
          id: 'log-fail-1',
          filename: 'corrupt-encode.mp4',
          preset: '4K Master',
          resolution: '3840×2160',
          fps: 60,
          format: 'mp4',
          status: 'failed',
          errorMessage: 'Hardware encoder timeout',
          durationSec: 45,
          fileSizeBytes: 0,
          exportTimeMs: 5_000,
          exportedAt: now - 1 * dayMs,
          clipCount: 2,
        },
        {
          id: 'log-hd-1',
          filename: 'product-launch.mp4',
          preset: '1080p High',
          resolution: '1920×1080',
          fps: 60,
          format: 'mp4',
          status: 'success',
          durationSec: 30,
          fileSizeBytes: 32_000_000,
          exportTimeMs: 30_000,
          exportedAt: now - 2 * dayMs,
          clipCount: 4,
        },
        {
          id: 'log-hd-2',
          filename: 'demo-cut.mp4',
          preset: '1080p High',
          resolution: '1920×1080',
          fps: 60,
          format: 'mp4',
          status: 'success',
          durationSec: 30,
          fileSizeBytes: 30_000_000,
          exportTimeMs: 28_000,
          exportedAt: now - 2 * dayMs - 30_000,
          clipCount: 3,
        },
        {
          id: 'log-outlier',
          filename: 'heavy-4k-master.webm',
          preset: '4K Master',
          resolution: '3840×2160',
          fps: 60,
          format: 'webm',
          status: 'success',
          durationSec: 20,
          fileSizeBytes: 95_000_000,
          exportTimeMs: 320_000,
          exportedAt: now - 2 * dayMs - 60_000,
          clipCount: 5,
        },
        {
          id: 'log-old-1',
          filename: 'archive-cut.mp4',
          preset: '1080p High',
          resolution: '1920×1080',
          fps: 30,
          format: 'mp4',
          status: 'success',
          durationSec: 60,
          fileSizeBytes: 40_000_000,
          exportTimeMs: 45_000,
          exportedAt: now - 20 * dayMs,
          clipCount: 2,
        },
      ];
      window.localStorage.setItem(
        'drivecut_video_export_log_v1_e2e-user-01',
        JSON.stringify(seededEntries)
      );
    });

    await page.goto('/');
    await page
      .getByRole('button', { name: 'Sign in with Google to Connect Drive' })
      .click();

    await page
      .locator('header nav')
      .getByRole('button', { name: 'Video Studio' })
      .click();
    const mainRegion = page.getByRole('main');
    await mainRegion.getByTestId('video-studio-tab-export-log').click();

    const exportLogView = mainRegion.getByTestId('video-export-log-view');
    await expect(exportLogView).toBeVisible();
    await expect(exportLogView.getByText('Showing 7 of 7 records')).toBeVisible();

    // 1. Timeframe switcher narrows to Last 7 days (6 of 7) and restores All time
    await exportLogView.getByTestId('export-log-range-7d').click();
    await expect(exportLogView.getByText('Showing 6 of 7 records')).toBeVisible();
    await exportLogView.getByTestId('export-log-range-all').click();
    await expect(exportLogView.getByText('Showing 7 of 7 records')).toBeVisible();

    // 2. Render Efficiency Panel + Future Render Estimator + Per-Preset Speed Multiplier
    const efficiencyPanel = exportLogView.getByTestId('render-efficiency-panel');
    await expect(efficiencyPanel.getByTestId('render-time-per-sec-value')).not.toHaveText('—');
    const estimate1m = await efficiencyPanel
      .getByTestId('estimated-render-duration')
      .textContent();
    await efficiencyPanel.getByTestId('render-estimator-quick-5m').click();
    await expect(
      efficiencyPanel.getByTestId('render-estimator-quick-5m')
    ).toHaveAttribute('aria-pressed', 'true');
    const estimate5m = await efficiencyPanel
      .getByTestId('estimated-render-duration')
      .textContent();
    expect(estimate5m).not.toBe(estimate1m);

    // Clear target duration -> shows helpful prompt and dash
    await efficiencyPanel.getByTestId('render-estimator-duration-input').fill('');
    await expect(efficiencyPanel.getByText('Enter a target video length')).toBeVisible();
    await expect(efficiencyPanel.getByTestId('estimated-render-duration')).toHaveText('—');
    await efficiencyPanel.getByTestId('render-estimator-quick-1m').click();

    // Select fastest preset (720p Web) with real-time multiplier readout
    const fastPresetBtn = efficiencyPanel.getByTestId('render-efficiency-preset-720p Web');
    await expect(fastPresetBtn).toContainText('× RT');
    await fastPresetBtn.click();
    await expect(efficiencyPanel.getByText(/\(720p Web\)/)).toBeVisible();

    // 3. Weekly Render Summary Chart updates Peak Day when switching Render Time -> Video Length
    const weeklyChart = exportLogView.getByTestId('weekly-render-summary-chart');
    const renderTimePeakText = await weeklyChart
      .getByTestId('weekly-chart-peak-day')
      .textContent();
    await weeklyChart.getByTestId('weekly-chart-metric-video-duration').click();
    const videoLengthPeakText = await weeklyChart
      .getByTestId('weekly-chart-peak-day')
      .textContent();
    expect(videoLengthPeakText).not.toBe(renderTimePeakText);

    // 4. Preset Performance Variance Chart toggles FPS and filters log by Fastest Preset
    const varianceChart = exportLogView.getByTestId('render-variance-chart');
    await varianceChart.getByTestId('variance-metric-fps').click();
    await expect(varianceChart.getByTestId('render-variance-stats-line')).toContainText('fps');
    await varianceChart.getByTestId('variance-fastest-preset-btn').click();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fast-1')).toBeVisible();
    await expect(exportLogView.getByTestId('video-export-log-row-log-outlier')).toBeHidden();
    await exportLogView.getByTestId('export-log-reset-filters-btn').click();
    await expect(exportLogView.getByTestId('video-export-log-row-log-outlier')).toBeVisible();

    // 5. Render Stability Pie Chart shows ratio and filters Failed attempts
    const stabilityChart = exportLogView.getByTestId('render-stability-pie-chart');
    await expect(stabilityChart.getByTestId('render-stability-stats')).toContainText('6 succeeded');
    await expect(stabilityChart.getByTestId('render-stability-stats')).toContainText('1 failed');
    await stabilityChart.getByTestId('render-stability-row-failed').click();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fail-1')).toBeVisible();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fast-1')).toBeHidden();
    await stabilityChart.getByTestId('render-stability-clear-filter').click();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fast-1')).toBeVisible();

    // 6. Render Time Histogram flags slow outlier project and filters log on click
    const histogramChart = exportLogView.getByTestId('render-time-histogram-chart');
    await histogramChart.getByTestId('histogram-bins-6').click();
    await expect(histogramChart.getByTestId('histogram-bins-6')).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const outliersSection = histogramChart.getByTestId('render-time-histogram-outliers');
    await expect(outliersSection).toContainText('heavy-4k-master.webm');
    await outliersSection.getByRole('button', { name: /heavy-4k-master\.webm/i }).click();
    await expect(exportLogView.getByTestId('video-export-log-row-log-outlier')).toBeVisible();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fast-1')).toBeHidden();
    await exportLogView.getByTestId('export-log-reset-filters-btn').click();

    // 7. Preset Performance Leaderboard keyboard-accessible row filtering
    const leaderboard = exportLogView.getByTestId('preset-leaderboard-section');
    const hdLeaderboardRow = leaderboard.locator('tbody tr', { hasText: '1080p High' });
    await hdLeaderboardRow.focus();
    await page.keyboard.press('Enter');
    await expect(exportLogView.getByTestId('video-export-log-row-log-hd-1')).toBeVisible();
    await expect(exportLogView.getByTestId('video-export-log-row-log-fast-1')).toBeHidden();
    await exportLogView.getByTestId('export-log-reset-filters-btn').click();

    // 8. Export CSV & Backup JSON downloads
    const csvDownloadPromise = page.waitForEvent('download');
    await exportLogView.getByTestId('video-export-log-csv-btn').click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/i);

    const jsonDownloadPromise = page.waitForEvent('download');
    await exportLogView.getByTestId('video-export-log-export-json-btn').click();
    const jsonDownload = await jsonDownloadPromise;
    expect(jsonDownload.suggestedFilename()).toMatch(/\.json$/i);
  });

  test('Google Picker Instant Mode toggle, Settings switch, and Pick-from-Drive import into Video Studio', async ({
    page,
  }) => {
    await setupMockEnvironment(page);

    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__DRIVECUT_E2E_PICKER_DOCS__ = [
        {
          id: 'picker-video-1',
          name: 'instant-picked-clip.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 12_500_000,
          lastEditedUtc: Date.now(),
        },
      ];
    });

    await page.goto('/');

    // Select Instant Mode (Google Picker) before signing in
    const instantModeBtn = page.getByTestId('signin-mode-instant-picker');
    await expect(instantModeBtn).toBeVisible();
    await instantModeBtn.click();

    await page
      .getByRole('button', { name: 'Sign in with Google (Instant Picker)' })
      .click();

    // Open Settings and verify Instant Mode is persisted & switchable
    await page.getByRole('button', { name: 'Settings' }).click();
    const settingsInstantBtn = page.getByTestId('drive-access-mode-instant-picker');
    const settingsFullBtn = page.getByTestId('drive-access-mode-full-drive');
    await expect(settingsInstantBtn).toBeVisible();
    await expect(settingsInstantBtn).toHaveAttribute('aria-pressed', 'true');
    await settingsFullBtn.click();
    await expect(settingsFullBtn).toHaveAttribute('aria-pressed', 'true');
    await settingsInstantBtn.click();
    await expect(settingsInstantBtn).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');

    // Trigger sidebar Pick from Drive and confirm it routes the picked MP4 to Video Studio
    const sidebarPickerBtn = page.getByTestId('sidebar-google-picker-btn');
    await expect(sidebarPickerBtn).toBeVisible();
    await sidebarPickerBtn.click();

    // Should navigate into Video Studio and show toast confirming import
    await expect(page.getByText(/instant-picked-clip\.mp4|Imported 1 media item/i).first()).toBeVisible({
      timeout: 8000,
    });
  });

  test('Phase 2 suite: Plans & ROI Calculator, Recorder/Teleprompter, Publish Hub, Account-Free Client Review Portal, and Live WebSocket Collab Room', async ({
    page,
  }) => {
    await setupMockEnvironment(page);
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__DRIVECUT_E2E_PICKER_DOCS__ = [
        {
          id: 'phase2-clip-1',
          name: 'studio-launch-demo.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 8_400_000,
          lastEditedUtc: Date.now(),
        },
      ];
    });
    await page.goto('/');

    // 1. Open Plans & ROI modal from unauthenticated landing page
    await page.getByTestId('landing-plans-roi-btn').click();
    const plansModal = page.getByTestId('launch-plans-roi-modal');
    await expect(plansModal).toBeVisible();
    await plansModal.getByTestId('launch-tab-roi').click();
    await expect(plansModal.getByTestId('roi-annual-savings')).toBeVisible();
    await plansModal.getByTestId('launch-tab-launch').click();
    await expect(plansModal.getByTestId('oauth-launch-checklist')).toBeVisible();
    await plansModal.getByRole('button', { name: 'Close plans and launch modal' }).click();

    // 2. Sign in, pick a clip into Media Bank, open Video Studio, and add clip to timeline
    await page.getByRole('button', { name: /Sign in with Google/i }).first().click();
    await page.getByTestId('sidebar-google-picker-btn').click();
    await page.locator('header nav').getByRole('button', { name: 'Video Studio' }).click();
    await expect(page.getByTestId('studio-open-recorder-btn')).toBeVisible({ timeout: 8000 });
    await page.getByRole('main').getByTitle('Add clip to timeline').first().click();
    await expect(page.getByRole('main').getByText('Storyboard Timeline (1 clip)')).toBeVisible();

    // 3. Open Studio Recorder & Teleprompter modal
    await page.getByTestId('studio-open-recorder-btn').click();
    const recorderModal = page.getByTestId('studio-recorder-modal');
    await expect(recorderModal).toBeVisible();
    await expect(recorderModal.getByTestId('recorder-teleprompter-overlay')).toBeVisible();
    await recorderModal.getByTestId('recorder-mode-screen-pip').click();
    await recorderModal.getByRole('button', { name: 'Close recorder' }).click();

    // 3b. Open Transcript & Karaoke Caption Editor modal
    await page.getByTestId('studio-open-transcript-btn').click();
    const transcriptModal = page.getByTestId('transcript-karaoke-modal');
    await expect(transcriptModal).toBeVisible();
    await transcriptModal.getByRole('button', { name: 'Close transcript editor' }).click();

    // 4. Open Direct Publish Hub and inspect platform readiness
    await page.getByTestId('studio-open-publish-hub-btn').click();
    const publishModal = page.getByTestId('direct-publish-hub-modal');
    await expect(publishModal).toBeVisible();
    await publishModal.getByTestId('publish-platform-youtube-shorts').click();
    await expect(publishModal.getByTestId('publish-readiness-card')).toContainText('9:16');
    await publishModal.getByRole('button', { name: 'Close publish hub' }).click();

    // 4b. Open Brand Kit, enable TikTok/Reels Safe-Zone Guide, and save
    await page.getByTestId('studio-open-brand-kit-btn').click();
    const brandKitModal = page.getByTestId('brand-kit-modal');
    await expect(brandKitModal).toBeVisible();
    await brandKitModal.getByTestId('brand-preset-shorts-neon').click();
    await brandKitModal.getByTestId('safe-zone-option-tiktok-reels').click();
    await brandKitModal.getByTestId('brand-kit-apply-timeline-btn').click();
    await expect(brandKitModal).toBeHidden();

    // 4c. Open Viral Retention Audit & YouTube Chapters modal
    await page.getByTestId('studio-open-retention-btn').click();
    const retentionModal = page.getByTestId('retention-chapters-modal');
    await expect(retentionModal).toBeVisible();
    await expect(retentionModal.getByTestId('retention-overall-score')).toBeVisible();
    await expect(retentionModal.getByTestId('youtube-chapters-list')).toContainText('00:00');
    await retentionModal.getByRole('button', { name: 'Close retention audit' }).click();

    // 5. Open Review & Collab modal → Join real WebSocket Live Room & send a real-time note
    await page.getByTestId('studio-open-review-collab-btn').click();
    const reviewCollabModal = page.getByTestId('client-review-collab-modal');
    await expect(reviewCollabModal).toBeVisible();
    await reviewCollabModal.getByTestId('review-collab-tab-collab').click();
    await reviewCollabModal.getByTestId('collab-join-room-btn').click();
    await expect(reviewCollabModal.getByTestId('collab-connection-status')).toContainText('Live');
    await reviewCollabModal.getByTestId('collab-note-input').fill('Sync intro beat at 0:02');
    await reviewCollabModal.getByTestId('collab-note-send-btn').click();
    await expect(reviewCollabModal.getByTestId('collab-notes-list')).toContainText(
      'Sync intro beat at 0:02'
    );

    // 6. Create a Client Review Link, pin comments to timeline, then open standalone Public Review Portal
    await reviewCollabModal.getByTestId('review-collab-tab-review').click();
    await reviewCollabModal.getByTestId('review-link-title-input').fill('E2E Client Cut v1');
    await reviewCollabModal.getByTestId('create-review-link-btn').click();
    await reviewCollabModal.getByTestId('pin-review-comments-timeline-btn').click();
    await expect(page.getByTestId('timeline-pinned-review-strip')).toContainText(
      'E2E Client Cut v1'
    );

    // Re-open Review modal to launch the standalone Account-Free Portal
    await page.getByTestId('studio-open-review-collab-btn').click();
    const openPortalBtn = page
      .getByTestId('client-review-collab-modal')
      .locator('[data-testid^="open-review-portal-"]')
      .first();
    await expect(openPortalBtn).toBeVisible();
    await openPortalBtn.click();

    const portal = page.getByTestId('public-review-portal');
    await expect(portal).toBeVisible();
    await portal.getByTestId('review-portal-comment-input').fill('Love the pacing — ship it!');
    await portal.getByTestId('review-portal-comment-submit').click();
    await expect(portal.getByTestId('review-portal-comments')).toContainText(
      'Love the pacing — ship it!'
    );
    await portal.getByTestId('review-portal-approve-btn').click();
    await expect(portal.getByTestId('review-portal-status-badge')).toContainText('Approved');
  });
});
