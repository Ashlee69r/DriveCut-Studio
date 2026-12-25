import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSuggestedSearches,
  getSuggestedSearches,
} from '../lib/suggestedSearches.js';
import {
  resetMemoryDriveCacheForTests,
  saveFolderListingCache,
} from '../lib/driveCache.js';
import { FOLDER_MIME } from '../lib/format.js';
import { DriveFile } from '../types/drive.js';

function makeFolder(
  id: string,
  name: string,
  extra?: Partial<DriveFile>
): DriveFile {
  return {
    id,
    name,
    mimeType: FOLDER_MIME,
    ...extra,
  };
}

function makeFile(
  id: string,
  name: string,
  mimeType = 'video/mp4',
  modifiedTime = '2026-11-18T10:00:00.000Z'
): DriveFile {
  return {
    id,
    name,
    mimeType,
    modifiedTime,
    size: '1048576',
  };
}

test('buildSuggestedSearches prioritizes common folder names and recently modified files', () => {
  const brollOne = makeFolder('f-broll-1', 'B-Roll', {
    modifiedTime: '2026-11-15T10:00:00.000Z',
  });
  const brollTwo = makeFolder('f-broll-2', 'B-Roll', {
    modifiedTime: '2026-11-16T10:00:00.000Z',
  });
  const exportsFolder = makeFolder('f-exports', 'Exports', {
    modifiedTime: '2026-11-17T10:00:00.000Z',
  });

  const oldestClip = makeFile(
    'v-old',
    'archive-rough-cut.mp4',
    'video/mp4',
    '2026-11-10T08:00:00.000Z'
  );
  const newestClip = makeFile(
    'v-new',
    'hero-intro-final.mp4',
    'video/mp4',
    '2026-11-18T21:00:00.000Z'
  );
  const recentDoc = makeFile(
    'd-new',
    'client-notes.pdf',
    'application/pdf',
    '2026-11-18T18:00:00.000Z'
  );

  const suggestions = buildSuggestedSearches({
    listings: [
      {
        cacheKey: 'u1::root',
        userKey: 'u1',
        folderId: 'root',
        files: [brollOne, exportsFolder, oldestClip],
        cachedAt: 1000,
      },
      {
        cacheKey: 'u1::f-exports',
        userKey: 'u1',
        folderId: 'f-exports',
        files: [brollTwo, newestClip, recentDoc],
        cachedAt: 2000,
      },
    ],
    indexedFolders: [
      {
        indexKey: 'u1::f-broll-1',
        userKey: 'u1',
        folderId: 'f-broll-1',
        folder: brollOne,
        cachedAt: 1000,
      },
      {
        indexKey: 'u1::f-broll-2',
        userKey: 'u1',
        folderId: 'f-broll-2',
        folder: brollTwo,
        cachedAt: 2000,
      },
      {
        indexKey: 'u1::f-exports',
        userKey: 'u1',
        folderId: 'f-exports',
        folder: exportsFolder,
        cachedAt: 2000,
      },
    ],
    limit: 4,
  });

  assert.equal(suggestions.length, 4);

  const folderSuggestions = suggestions.filter((s) => s.reason === 'folder');
  const fileSuggestions = suggestions.filter((s) => s.reason === 'recent-file');

  assert.equal(folderSuggestions[0].query, 'B-Roll');
  assert.match(folderSuggestions[0].subtitle, /Common folder · 2 locations/);
  assert.equal(folderSuggestions[1].query, 'Exports');
  assert.match(folderSuggestions[1].subtitle, /Cached folder · 3 items/);

  assert.equal(fileSuggestions[0].query, 'hero-intro-final.mp4');
  assert.equal(fileSuggestions[1].query, 'client-notes.pdf');
});

test('buildSuggestedSearches excludes recent queries and skips trashed items', () => {
  const activeFolder = makeFolder('f-active', 'Active Cuts');
  const trashedFolder = makeFolder('f-trashed', 'Old Trash', { trashed: true });
  const recentVideo = makeFile('v-1', 'promo-v1.mp4');
  const trashedFile = makeFile('v-2', 'deleted-take.mp4');
  trashedFile.trashed = true;

  const suggestions = buildSuggestedSearches({
    listings: [
      {
        cacheKey: 'u1::root',
        userKey: 'u1',
        folderId: 'root',
        files: [activeFolder, trashedFolder, recentVideo, trashedFile],
        cachedAt: 5000,
      },
    ],
    indexedFolders: [],
    excludeQueries: ['active cuts'],
    limit: 6,
  });

  assert.deepEqual(
    suggestions.map((s) => s.query),
    ['promo-v1.mp4']
  );
});

test('getSuggestedSearches reads cached Drive listings for the active user only', async () => {
  resetMemoryDriveCacheForTests();

  await saveFolderListingCache('user-a', 'root', [
    makeFolder('fa-1', 'Alpha Projects'),
    makeFile('va-1', 'alpha-edit.mp4', 'video/mp4', '2026-11-18T12:00:00.000Z'),
  ]);
  await saveFolderListingCache('user-b', 'root', [
    makeFolder('fb-1', 'Beta Secret'),
  ]);

  const userASuggestions = await getSuggestedSearches('user-a');
  assert.deepEqual(
    userASuggestions.map((s) => s.query),
    ['Alpha Projects', 'alpha-edit.mp4']
  );

  const userBSuggestions = await getSuggestedSearches('user-b');
  assert.deepEqual(
    userBSuggestions.map((s) => s.query),
    ['Beta Secret']
  );
});
