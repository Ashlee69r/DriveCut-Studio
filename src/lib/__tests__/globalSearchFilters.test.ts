import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveSearchQuery,
  countActiveSearchFilters,
  DEFAULT_GLOBAL_SEARCH_FILTERS,
  formatActiveFilterSummary,
  getLocationFilterLabel,
  matchesSearchFilters,
} from '../globalSearchFilters';
import {
  getCachedFolderOptions,
  resetMemoryDriveCacheForTests,
  saveFolderListingCache,
  searchCachedFolders,
} from '../driveCache';
import { DriveFile } from '../../types/drive';

const sampleFiles: DriveFile[] = [
  {
    id: 'folder-projects',
    name: 'Client Projects',
    mimeType: 'application/vnd.google-apps.folder',
    parents: ['root'],
  },
  {
    id: 'vid-intro',
    name: 'studio-intro.mp4',
    mimeType: 'video/mp4',
    parents: ['root'],
    owners: [{ displayName: 'Me', me: true }],
  },
  {
    id: 'aud-theme',
    name: 'studio-theme.mp3',
    mimeType: 'audio/mpeg',
    parents: ['folder-projects'],
  },
  {
    id: 'img-banner',
    name: 'studio-banner.png',
    mimeType: 'image/png',
    parents: ['folder-projects'],
  },
  {
    id: 'doc-brief',
    name: 'studio-brief.pdf',
    mimeType: 'application/pdf',
    parents: ['folder-projects'],
  },
  {
    id: 'shared-vid',
    name: 'studio-broll.mov',
    mimeType: 'video/quicktime',
    shared: true,
    parents: ['shared-folder-1'],
  },
  {
    id: 'shortcut-audio',
    name: 'studio-voiceover-link',
    mimeType: 'application/vnd.google-apps.shortcut',
    shortcutDetails: {
      targetId: 'real-audio-1',
      targetMimeType: 'audio/wav',
    },
    parents: ['root'],
  },
  {
    id: 'owned-but-shared',
    name: 'studio-collab.mp4',
    mimeType: 'video/mp4',
    shared: true,
    owners: [{ displayName: 'Me', me: true }],
    parents: ['root'],
  },
  {
    id: 'trashed-vid',
    name: 'studio-deleted.mp4',
    mimeType: 'video/mp4',
    trashed: true,
    parents: ['root'],
  },
];

describe('globalSearchFilters', () => {
  it('builds Google Drive v3 search queries with file type and folder location filters', () => {
    assert.equal(
      buildDriveSearchQuery('studio', { scope: 'all', fileType: 'all' }),
      "trashed = false and name contains 'studio'"
    );

    assert.equal(
      buildDriveSearchQuery("client's cut", {
        scope: 'my-drive',
        fileType: 'video',
      }),
      "trashed = false and name contains 'client\\'s cut' and mimeType contains 'video/' and 'me' in owners"
    );

    assert.equal(
      buildDriveSearchQuery('theme', {
        scope: 'shared',
        fileType: 'audio',
      }),
      "trashed = false and name contains 'theme' and mimeType contains 'audio/' and sharedWithMe = true"
    );

    assert.equal(
      buildDriveSearchQuery('', {
        scope: 'shared',
        fileType: 'image',
        folderId: 'folder-projects',
      }),
      "trashed = false and mimeType contains 'image/' and 'folder-projects' in parents"
    );

    const docQuery = buildDriveSearchQuery('brief', { fileType: 'document' });
    assert.match(docQuery, /application\/pdf/);
    assert.match(docQuery, /application\/vnd\.google-apps\.document/);

    assert.equal(
      buildDriveSearchQuery('Client', { fileType: 'folder' }),
      "trashed = false and name contains 'Client' and mimeType = 'application/vnd.google-apps.folder'"
    );
  });

  it('matches files accurately across media types, shortcuts, folders, documents, scopes, and parents', () => {
    const videos = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { fileType: 'video' })
    );
    assert.deepEqual(
      videos.map((f) => f.id),
      ['vid-intro', 'shared-vid', 'owned-but-shared']
    );

    const audio = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { fileType: 'audio' })
    );
    assert.deepEqual(
      audio.map((f) => f.id),
      ['aud-theme', 'shortcut-audio']
    );

    const images = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { fileType: 'image' })
    );
    assert.deepEqual(
      images.map((f) => f.id),
      ['img-banner']
    );

    const docs = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { fileType: 'document' })
    );
    assert.deepEqual(
      docs.map((f) => f.id),
      ['doc-brief']
    );

    const inProjects = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { folderId: 'folder-projects' })
    );
    assert.deepEqual(
      inProjects.map((f) => f.id),
      ['aud-theme', 'img-banner', 'doc-brief']
    );

    const audioInProjects = sampleFiles.filter((f) =>
      matchesSearchFilters(f, {
        fileType: 'audio',
        folderId: 'folder-projects',
      })
    );
    assert.deepEqual(
      audioInProjects.map((f) => f.id),
      ['aud-theme']
    );

    // Owned files that have also been shared should still match my-drive scope
    const myDriveVideos = sampleFiles.filter((f) =>
      matchesSearchFilters(f, { scope: 'my-drive', fileType: 'video' })
    );
    assert.deepEqual(
      myDriveVideos.map((f) => f.id),
      ['vid-intro', 'owned-but-shared']
    );
  });

  it('counts and formats active filter summaries cleanly', () => {
    assert.equal(countActiveSearchFilters(DEFAULT_GLOBAL_SEARCH_FILTERS), 0);
    assert.equal(formatActiveFilterSummary(DEFAULT_GLOBAL_SEARCH_FILTERS), '');
    assert.equal(
      getLocationFilterLabel(DEFAULT_GLOBAL_SEARCH_FILTERS),
      'All Drive'
    );

    const combined = {
      scope: 'all' as const,
      fileType: 'video' as const,
      folderId: 'folder-projects',
      folderName: 'Client Projects',
    };
    assert.equal(countActiveSearchFilters(combined), 2);
    assert.equal(formatActiveFilterSummary(combined), 'Video · Client Projects');
    assert.equal(getLocationFilterLabel(combined), 'Client Projects');
  });
});

describe('offline searchCachedFolders with global search filters', () => {
  beforeEach(() => {
    resetMemoryDriveCacheForTests();
  });

  it('filters cached files by file type and folder location offline', async () => {
    await saveFolderListingCache('user-test', 'root', [
      sampleFiles[0],
      sampleFiles[1],
      sampleFiles[6],
    ]);
    await saveFolderListingCache('user-test', 'folder-projects', [
      sampleFiles[2],
      sampleFiles[3],
      sampleFiles[4],
    ]);

    const folderOptions = await getCachedFolderOptions('user-test');
    assert.deepEqual(
      folderOptions.map((f) => f.id),
      ['folder-projects']
    );

    const audioInProjects = await searchCachedFolders('user-test', 'studio', {
      scope: 'all',
      fileType: 'audio',
      folderId: 'folder-projects',
    });
    assert.deepEqual(
      audioInProjects.map((f) => f.id),
      ['aud-theme']
    );

    // Filter-only offline search (empty query string)
    const allImages = await searchCachedFolders('user-test', '', {
      scope: 'all',
      fileType: 'image',
      folderId: null,
    });
    assert.deepEqual(
      allImages.map((f) => f.id),
      ['img-banner']
    );
  });
});
