import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyConfigBackupRestore,
  buildConfigBackup,
  CONFIG_BACKUP_SCHEMA,
  CONFIG_BACKUP_VERSION,
  formatConfigBackupFilename,
  getConfigBackupSummary,
  parseConfigBackup,
  serializeConfigBackup,
} from '../configBackup.ts';
import type { DriveFile } from '../../types/drive.ts';
import type { FolderTagStoreState } from '../folderTags.ts';
import type { RenderProfile } from '../renderProfiles.ts';

function makeSampleData() {
  const folderTags: FolderTagStoreState = {
    labels: [
      { id: 'lbl-priority', name: 'Priority', color: '#DC2626' },
      { id: 'lbl-custom', name: 'Social Cuts', color: '#4F46E5' },
    ],
    taggedFolders: {
      'folder-1': {
        folderId: 'folder-1',
        folderName: 'Client Footage',
        section: 'my-drive',
        labelIds: ['lbl-priority', 'lbl-custom'],
        updatedAt: 1700000000000,
      },
    },
  };

  const mediaBankFiles: DriveFile[] = [
    {
      id: 'media-1',
      name: 'intro.mp4',
      mimeType: 'video/mp4',
      size: '4194304',
    },
    {
      id: 'media-2',
      name: 'cover.png',
      mimeType: 'image/png',
      size: '102400',
    },
  ];

  const renderProfiles: RenderProfile[] = [
    {
      id: 'prof-1',
      name: 'Reels 1080x1920',
      aspectRatio: '9:16',
      width: 1080,
      height: 1920,
      bitrateMbps: 10,
      fps: 60,
      codec: 'vp9',
      exportFormat: 'mp4',
      updatedAt: 1700000001000,
    },
  ];

  return { folderTags, mediaBankFiles, renderProfiles };
}

test('buildConfigBackup, serializeConfigBackup, and parseConfigBackup round-trip full configuration cleanly', () => {
  const sample = makeSampleData();
  const backup = buildConfigBackup({
    ...sample,
    exportedBy: 'editor@drivecut.app',
    exportedAt: '2026-11-20T05:55:00.000Z',
  });

  assert.equal(backup.schema, CONFIG_BACKUP_SCHEMA);
  assert.equal(backup.version, CONFIG_BACKUP_VERSION);
  assert.equal(backup.exportedBy, 'editor@drivecut.app');

  const json = serializeConfigBackup(backup);
  const parsed = parseConfigBackup(json);

  assert.deepEqual(parsed.folderTags, sample.folderTags);
  assert.deepEqual(parsed.mediaBankFiles, sample.mediaBankFiles);
  assert.deepEqual(parsed.renderProfiles, sample.renderProfiles);

  const summary = getConfigBackupSummary(parsed);
  assert.deepEqual(summary, {
    labelsCount: 2,
    taggedFoldersCount: 1,
    mediaBankCount: 2,
    renderProfilesCount: 1,
  });
});

test('formatConfigBackupFilename generates dated drivecut-config JSON filenames', () => {
  const filename = formatConfigBackupFilename(new Date('2026-11-20T12:00:00.000Z'));
  assert.match(filename, /^drivecut-config-\d{4}-\d{2}-\d{2}\.json$/);
});

test('parseConfigBackup rejects empty, invalid JSON, wrong schema/version, or unrecognized payloads', () => {
  assert.throws(() => parseConfigBackup(''), /empty/i);
  assert.throws(() => parseConfigBackup('{bad-json'), /Invalid JSON/i);
  assert.throws(() => parseConfigBackup('[]'), /JSON object/i);
  assert.throws(
    () => parseConfigBackup({ schema: 'other-app', folderTags: {} }),
    /Unsupported configuration schema/i
  );
  assert.throws(
    () => parseConfigBackup({ schema: CONFIG_BACKUP_SCHEMA, version: 99, folderTags: {} }),
    /Unsupported configuration version/i
  );
  assert.throws(
    () => parseConfigBackup({ schema: CONFIG_BACKUP_SCHEMA, version: 1 }),
    /does not contain/i
  );
});

test('parseConfigBackup sanitizes malformed entries and clamps out-of-range render profile parameters', () => {
  const parsed = parseConfigBackup({
    schema: CONFIG_BACKUP_SCHEMA,
    version: 1,
    folderTags: {
      labels: [
        { id: 'lbl-a', name: 'Valid Label', color: '#2563EB' },
        { id: '', name: 'Broken Label', color: '#000' },
      ],
      taggedFolders: {
        f1: {
          folderId: 'f1',
          folderName: 'Folder One',
          section: 'unknown-section',
          labelIds: ['lbl-a', 'lbl-a'],
          updatedAt: 100,
        },
        f2: { folderId: 'f2', folderName: '', labelIds: ['lbl-a'] },
      },
    },
    mediaBankFiles: [
      { id: 'm1', name: 'clip.mp4', mimeType: 'video/mp4' },
      { id: 'm1', name: 'duplicate.mp4', mimeType: 'video/mp4' },
      { id: 'bad-file', name: 'no-mime' },
    ],
    renderProfiles: [
      {
        id: 'p1',
        name: 'Odd Resolution Profile',
        aspectRatio: 'invalid-ratio',
        width: 1921,
        height: 1079,
        bitrateMbps: 999,
        fps: 120,
        codec: 'vp9',
        exportFormat: 'mp4',
        updatedAt: 500,
      },
    ],
  });

  assert.equal(parsed.folderTags.labels.length, 1);
  assert.deepEqual(parsed.folderTags.taggedFolders.f1.labelIds, ['lbl-a']);
  assert.equal(parsed.folderTags.taggedFolders.f1.section, 'my-drive');
  assert.equal(parsed.folderTags.taggedFolders.f2, undefined);
  assert.equal(parsed.mediaBankFiles.length, 1);
  assert.equal(parsed.renderProfiles[0].aspectRatio, '16:9');
  assert.equal(parsed.renderProfiles[0].width % 2, 0);
  assert.equal(parsed.renderProfiles[0].height % 2, 0);
  assert.equal(parsed.renderProfiles[0].bitrateMbps, 50);
  assert.equal(parsed.renderProfiles[0].fps, 60);
});

test('applyConfigBackupRestore supports both merge and replace restore strategies cleanly', () => {
  const current = {
    folderTags: {
      labels: [{ id: 'lbl-local', name: 'Local', color: '#059669' }],
      taggedFolders: {
        'folder-1': {
          folderId: 'folder-1',
          folderName: 'Client Footage',
          section: 'my-drive' as const,
          labelIds: ['lbl-local'],
          updatedAt: 1600000000000,
        },
      },
    },
    mediaBankFiles: [
      { id: 'media-1', name: 'intro.mp4', mimeType: 'video/mp4' },
      { id: 'media-local', name: 'local-only.wav', mimeType: 'audio/wav' },
    ],
    renderProfiles: [
      {
        id: 'prof-local',
        name: 'Draft 480p',
        aspectRatio: '16:9' as const,
        width: 854,
        height: 480,
        bitrateMbps: 1.5,
        fps: 24,
        codec: 'auto' as const,
        updatedAt: 1600000000000,
      },
    ],
  };

  const incomingBackup = buildConfigBackup(makeSampleData());

  const merged = applyConfigBackupRestore(current, incomingBackup, 'merge');
  assert.equal(merged.folderTags.labels.length, 3);
  assert.deepEqual(
    merged.folderTags.taggedFolders['folder-1'].labelIds.sort(),
    ['lbl-custom', 'lbl-local', 'lbl-priority']
  );
  assert.equal(merged.mediaBankFiles.length, 3);
  assert.equal(merged.renderProfiles.length, 2);

  const replaced = applyConfigBackupRestore(current, incomingBackup, 'replace');
  assert.equal(replaced.folderTags.labels.length, 2);
  assert.deepEqual(
    replaced.folderTags.taggedFolders['folder-1'].labelIds,
    ['lbl-priority', 'lbl-custom']
  );
  assert.equal(replaced.mediaBankFiles.length, 2);
  assert.equal(replaced.renderProfiles.length, 1);
  assert.equal(replaced.renderProfiles[0].id, 'prof-1');
});

test('parseConfigBackup blocks prototype-pollution keys, unsafe URLs, extra properties, and invalid label colors', async () => {
  const { sanitizeAutosavedDriveFile } = await import('../studioAutosave');

  const maliciousJson = JSON.stringify({
    schema: CONFIG_BACKUP_SCHEMA,
    version: CONFIG_BACKUP_VERSION,
    folderTags: {
      labels: [
        { id: 'lbl-safe', name: 'Safe', color: '#10B981' },
        { id: 'lbl-css', name: 'Injected', color: 'red; background:url(javascript:alert(1))' },
        { id: '__proto__', name: 'ProtoLabel', color: '#000000' },
      ],
      taggedFolders: {
        __proto__: {
          folderId: '__proto__',
          folderName: 'Polluted',
          section: 'my-drive',
          labelIds: ['lbl-safe'],
        },
        constructor: {
          folderId: 'constructor',
          folderName: 'Polluted2',
          section: 'my-drive',
          labelIds: ['lbl-safe'],
        },
        'folder-ok': {
          folderId: 'folder-ok',
          folderName: 'Legit Folder',
          section: 'my-drive',
          labelIds: ['lbl-safe'],
        },
      },
    },
    mediaBankFiles: [
      {
        id: 'vid-1',
        name: 'clip.mp4',
        mimeType: 'video/mp4',
        webViewLink: 'javascript:alert(1)',
        thumbnailLink: 'data:text/html,<script>alert(1)</script>',
        iconLink: 'https://drive.google.com/icon.png',
        injectedProp: 'should-be-stripped',
      },
    ],
    renderProfiles: [],
  });

  const parsed = parseConfigBackup(maliciousJson);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.folderTags.taggedFolders, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(parsed.folderTags.taggedFolders, 'constructor'), false);
  assert.equal(parsed.folderTags.taggedFolders['folder-ok']?.folderName, 'Legit Folder');

  const cssLabel = parsed.folderTags.labels.find((l) => l.id === 'lbl-css');
  assert.equal(cssLabel?.color, '#2563EB');
  assert.equal(parsed.folderTags.labels.some((l) => l.id === '__proto__'), false);

  assert.equal(parsed.mediaBankFiles.length, 1);
  assert.equal(parsed.mediaBankFiles[0].webViewLink, undefined);
  assert.equal(parsed.mediaBankFiles[0].thumbnailLink, undefined);
  assert.equal(parsed.mediaBankFiles[0].iconLink, 'https://drive.google.com/icon.png');
  assert.equal('injectedProp' in parsed.mediaBankFiles[0], false);

  const sanitizedAutosaveFile = sanitizeAutosavedDriveFile({
    id: 'aud-1',
    name: 'track.mp3',
    mimeType: 'audio/mpeg',
    webViewLink: 'javascript:void(0)',
    thumbnailLink: 'https://lh3.googleusercontent.com/thumb.jpg',
  });
  assert.ok(sanitizedAutosaveFile);
  assert.equal(sanitizedAutosaveFile.webViewLink, undefined);
  assert.equal(sanitizedAutosaveFile.thumbnailLink, 'https://lh3.googleusercontent.com/thumb.jpg');
});

