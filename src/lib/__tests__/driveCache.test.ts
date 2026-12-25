import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFolderCacheKey,
  clearDriveCacheForUser,
  getCachedHierarchyChildren,
  getCachedSubfolders,
  getDriveCacheStats,
  getFolderListingCache,
  getSharedDrivesCache,
  getTagSnapshotCache,
  indexFoldersCache,
  isNetworkOfflineError,
  patchCachedItem,
  removeCachedItem,
  resetMemoryDriveCacheForTests,
  saveFolderListingCache,
  saveSharedDrivesCache,
  saveTagSnapshotCache,
  searchCachedFolders,
  syncDriveHierarchy,
  syncFilesIntoFolderCache,
} from '../driveCache.ts';
import { FOLDER_MIME } from '../format.ts';
import type { DriveFile, FolderLabel, SharedDrive, TaggedFolderEntry } from '../../types/drive.ts';

function makeFolder(
  id: string,
  name: string,
  opts: Partial<DriveFile> = {}
): DriveFile {
  return {
    id,
    name,
    mimeType: FOLDER_MIME,
    ...opts,
  };
}

function makeFile(
  id: string,
  name: string,
  mimeType = 'video/mp4',
  opts: Partial<DriveFile> = {}
): DriveFile {
  return {
    id,
    name,
    mimeType,
    size: '1048576',
    ...opts,
  };
}

test('buildFolderCacheKey scopes by user, folder, and optional shared driveId', () => {
  assert.equal(buildFolderCacheKey('u1', 'root'), 'u1::root');
  assert.equal(buildFolderCacheKey('', 'root'), 'default::root');
  assert.equal(
    buildFolderCacheKey('u1', 'folder-9', 'drive-7'),
    'u1::drive:drive-7:folder-9'
  );
});

test('isNetworkOfflineError identifies network failures without flagging auth/API errors', () => {
  assert.equal(isNetworkOfflineError(new TypeError('Failed to fetch')), true);
  assert.equal(isNetworkOfflineError(new Error('Load failed')), true);
  assert.equal(isNetworkOfflineError(new Error('NetworkError when attempting to fetch resource.')), true);
  assert.equal(isNetworkOfflineError(new Error('ERR_INTERNET_DISCONNECTED')), true);
  assert.equal(isNetworkOfflineError(new Error('Insufficient permissions for file')), false);
  assert.equal(isNetworkOfflineError('unexpected string'), false);
});

test('saveFolderListingCache populates folder listings and searchable folderIndex per scope', async () => {
  resetMemoryDriveCacheForTests();

  const myFolder = makeFolder('f-my-1', 'Project Footage', { parents: ['root'] });
  const sharedFolder = makeFolder('f-shared-1', 'Client Footage', {
    shared: true,
    parents: ['shared-root'],
  });
  const clip = makeFile('file-1', 'Intro Cut.mp4', 'video/mp4', { parents: ['root'] });

  await saveFolderListingCache('user-1', 'root', [myFolder, clip]);
  await saveFolderListingCache('user-1', 'shared-root', [sharedFolder]);

  const cachedRoot = await getFolderListingCache('user-1', 'root');
  assert.ok(cachedRoot);
  assert.equal(cachedRoot.files.length, 2);
  assert.equal(cachedRoot.files[0].name, 'Project Footage');

  // Offline search across scopes
  const allMatches = await searchCachedFolders('user-1', 'footage', 'all');
  assert.equal(allMatches.length, 2);

  const myMatches = await searchCachedFolders('user-1', 'footage', 'my-drive');
  assert.equal(myMatches.length, 1);
  assert.equal(myMatches[0].id, 'f-my-1');

  const sharedMatches = await searchCachedFolders('user-1', 'footage', 'shared');
  assert.equal(sharedMatches.length, 1);
  assert.equal(sharedMatches[0].id, 'f-shared-1');

  // Different user sees empty results
  const otherUserMatches = await searchCachedFolders('user-2', 'footage', 'all');
  assert.equal(otherUserMatches.length, 0);
});

test('getCachedSubfolders resolves both direct cached listings and indexed parent hierarchies', async () => {
  resetMemoryDriveCacheForTests();

  const childFolder = makeFolder('f-sub-1', 'Raw Clips', { parents: ['f-parent'] });
  const childFile = makeFile('file-2', 'Shot.mp4', 'video/mp4', { parents: ['f-parent'] });

  // Direct listing hit returns only non-trashed subfolders
  await saveFolderListingCache('user-1', 'f-parent', [childFolder, childFile]);
  const directSubs = await getCachedSubfolders('user-1', 'f-parent');
  assert.equal(directSubs.length, 1);
  assert.equal(directSubs[0].id, 'f-sub-1');

  // Fallback to folderIndex when listing for parent wasn't directly cached
  const indexedOnly = makeFolder('f-sub-2', 'Audio Stems', { parents: ['f-unlisted-parent'] });
  await indexFoldersCache('user-1', [indexedOnly]);
  const fallbackSubs = await getCachedSubfolders('user-1', 'f-unlisted-parent');
  assert.equal(fallbackSubs.length, 1);
  assert.equal(fallbackSubs[0].id, 'f-sub-2');
});

test('saveSharedDrivesCache stores and retrieves Shared Drives per user', async () => {
  resetMemoryDriveCacheForTests();
  const drives: SharedDrive[] = [
    { id: 'sd-1', name: 'Marketing Team' },
    { id: 'sd-2', name: 'Studio Archive' },
  ];

  await saveSharedDrivesCache('user-1', drives);
  const loaded = await getSharedDrivesCache('user-1');
  assert.ok(loaded);
  assert.equal(loaded.drives.length, 2);
  assert.equal(loaded.drives[0].name, 'Marketing Team');
  assert.equal(await getSharedDrivesCache('user-2'), null);
});

test('patchCachedItem and removeCachedItem keep folder listings and folderIndex synchronized', async () => {
  resetMemoryDriveCacheForTests();

  const folder = makeFolder('f-10', 'Draft Exports', { parents: ['root'], starred: false });
  const clip = makeFile('v-10', 'Cut1.mp4', 'video/mp4', { parents: ['root'] });
  await saveFolderListingCache('user-1', 'root', [folder, clip]);
  await saveFolderListingCache('user-1', 'f-10', []);

  // Rename & star folder
  const renamedFolder = makeFolder('f-10', 'Final Exports', {
    parents: ['root'],
    starred: true,
  });
  await patchCachedItem('user-1', renamedFolder);

  const listingAfterPatch = await getFolderListingCache('user-1', 'root');
  assert.equal(listingAfterPatch?.files[0].name, 'Final Exports');
  assert.equal(listingAfterPatch?.files[0].starred, true);

  const searchRenamed = await searchCachedFolders('user-1', 'final exports');
  assert.equal(searchRenamed.length, 1);

  // Trash folder
  await removeCachedItem('user-1', 'f-10');
  const listingAfterRemove = await getFolderListingCache('user-1', 'root');
  assert.equal(listingAfterRemove?.files.length, 1);
  assert.equal(listingAfterRemove?.files[0].id, 'v-10');
  assert.equal(await getFolderListingCache('user-1', 'f-10'), null);
  assert.equal((await searchCachedFolders('user-1', 'final exports')).length, 0);
});

test('saveTagSnapshotCache, getDriveCacheStats, and clearDriveCacheForUser work per user', async () => {
  resetMemoryDriveCacheForTests();

  const labels: FolderLabel[] = [{ id: 'lbl-1', name: 'Urgent', color: '#DC2626' }];
  const taggedFolders: Record<string, TaggedFolderEntry> = {
    'f-1': {
      folderId: 'f-1',
      folderName: 'Client Shoot',
      section: 'my-drive',
      labelIds: ['lbl-1'],
      updatedAt: 1700000000000,
    },
  };

  await saveFolderListingCache('user-1', 'root', [makeFolder('f-1', 'Client Shoot')]);
  await saveSharedDrivesCache('user-1', [{ id: 'sd-1', name: 'Production' }]);
  await saveTagSnapshotCache('user-1', labels, taggedFolders);

  const snapshot = await getTagSnapshotCache('user-1');
  assert.ok(snapshot);
  assert.equal(snapshot.labels[0].name, 'Urgent');
  assert.equal(snapshot.taggedFolders['f-1'].folderName, 'Client Shoot');

  const stats = await getDriveCacheStats('user-1');
  assert.equal(stats.cachedListingCount, 1);
  assert.equal(stats.cachedFolderCount, 1);
  assert.equal(stats.sharedDrivesCount, 1);
  assert.ok(stats.lastSyncedAt !== null);

  await clearDriveCacheForUser('user-1');
  const clearedStats = await getDriveCacheStats('user-1');
  assert.equal(clearedStats.cachedListingCount, 0);
  assert.equal(clearedStats.cachedFolderCount, 0);
  assert.equal(clearedStats.sharedDrivesCount, 0);
  assert.equal(await getTagSnapshotCache('user-1'), null);
});

test('syncFilesIntoFolderCache groups multi-level hierarchies, shared/starred views, and empty folders', async () => {
  resetMemoryDriveCacheForTests();

  const projectsFolder = makeFolder('f-projects', 'Projects', {
    parents: ['drive-root-id'],
    starred: true,
  });
  const emptyArchive = makeFolder('f-archive', 'Empty Archive', {
    parents: ['f-projects'],
  });
  const rawClip = makeFile('clip-raw', 'A-Cam.mp4', 'video/mp4', {
    parents: ['f-projects'],
    starred: true,
  });
  const sharedBrief = makeFile('doc-shared', 'Client Brief.pdf', 'application/pdf', {
    parents: ['shared-parent'],
    shared: true,
  });

  const result = await syncFilesIntoFolderCache(
    'sync-user',
    [projectsFolder, emptyArchive, rawClip, sharedBrief],
    {
      rootFiles: [projectsFolder],
      sharedDrives: [{ id: 'sd-team', name: 'Team Drive' }],
    }
  );

  assert.equal(result.syncedFiles, 4);
  assert.equal(result.sharedDrivesCount, 1);
  assert.ok(result.syncedFolders >= 4);

  const rootChildren = await getCachedHierarchyChildren('sync-user', 'root');
  assert.equal(rootChildren?.length, 1);
  assert.equal(rootChildren?.[0].id, 'f-projects');

  const projectChildren = await getCachedHierarchyChildren('sync-user', 'f-projects');
  assert.equal(projectChildren?.length, 2);

  const emptyChildren = await getCachedHierarchyChildren('sync-user', 'f-archive');
  assert.deepEqual(emptyChildren, []);

  const sharedChildren = await getCachedHierarchyChildren('sync-user', 'shared-root');
  assert.equal(sharedChildren?.length, 1);
  assert.equal(sharedChildren?.[0].id, 'doc-shared');

  const starredChildren = await getCachedHierarchyChildren('sync-user', 'starred-root');
  assert.equal(starredChildren?.length, 2);

  assert.equal(await getCachedHierarchyChildren('sync-user', 'non-existent-folder'), null);
});

test('syncDriveHierarchy paginates listFilesPage and persists entire tree for offline navigation', async () => {
  resetMemoryDriveCacheForTests();

  const rootFolder = makeFolder('f-root-1', 'Productions', { parents: ['0ARoot'] });
  const nestedFolder = makeFolder('f-nested-1', 'Episode 01', { parents: ['f-root-1'] });
  const episodeVideo = makeFile('v-ep1', 'ep1-rough.mp4', 'video/mp4', {
    parents: ['f-nested-1'],
  });

  const progressUpdates: Array<{ pagesLoaded: number; filesCollected: number }> = [];

  const summary = await syncDriveHierarchy({
    userKey: 'paginated-user',
    listFilesPage: async ({ query, pageToken }) => {
      if (query.includes("'root' in parents")) {
        return { files: [rootFolder] };
      }
      if (!pageToken) {
        return { files: [rootFolder, nestedFolder], nextPageToken: 'page-2' };
      }
      return { files: [episodeVideo] };
    },
    listSharedDrives: async () => [{ id: 'sd-9', name: 'Studio Shared' }],
    onProgress: (p) => progressUpdates.push(p),
  });

  assert.equal(summary.syncedFiles, 3);
  assert.equal(summary.sharedDrivesCount, 1);
  assert.equal(progressUpdates.length, 5);

  const nestedItems = await getCachedHierarchyChildren('paginated-user', 'f-nested-1');
  assert.equal(nestedItems?.length, 1);
  assert.equal(nestedItems?.[0].name, 'ep1-rough.mp4');

  const sharedDrives = await getSharedDrivesCache('paginated-user');
  assert.equal(sharedDrives?.drives[0].name, 'Studio Shared');
});
