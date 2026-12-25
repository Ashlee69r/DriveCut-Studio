import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSIGNABLE_SHARE_ROLES,
  getDriveShareUrl,
  isValidShareEmail,
  normalizeEditablePermissionRole,
  partitionDrivePermissions,
  SHARE_ROLE_LABELS,
} from '../permissions.ts';
import type { DriveFile, DrivePermission } from '../../types/drive.ts';

test('isValidShareEmail validates standard addresses and rejects blanks or malformed inputs', () => {
  assert.equal(isValidShareEmail('editor@company.com'), true);
  assert.equal(isValidShareEmail('  alex.rivera+drive@sub.domain.org  '), true);
  assert.equal(isValidShareEmail(''), false);
  assert.equal(isValidShareEmail('   '), false);
  assert.equal(isValidShareEmail('missing-at-symbol.com'), false);
  assert.equal(isValidShareEmail('user@'), false);
  assert.equal(isValidShareEmail('user name@company.com'), false);
});

test('partitionDrivePermissions separates anyone link permission, excludes deleted, and sorts owner-first', () => {
  const raw: DrivePermission[] = [
    {
      id: 'perm-reader',
      type: 'user',
      role: 'reader',
      emailAddress: 'zeta@example.com',
      displayName: 'Zeta Viewer',
    },
    {
      id: 'perm-anyone',
      type: 'anyone',
      role: 'reader',
      allowFileDiscovery: false,
    },
    {
      id: 'perm-deleted',
      type: 'user',
      role: 'writer',
      emailAddress: 'removed@example.com',
      deleted: true,
    },
    {
      id: 'perm-writer',
      type: 'user',
      role: 'writer',
      emailAddress: 'alpha@example.com',
      displayName: 'Alpha Editor',
    },
    {
      id: 'perm-owner',
      type: 'user',
      role: 'owner',
      emailAddress: 'owner@example.com',
      displayName: 'DriveCut Owner',
    },
    {
      id: 'perm-commenter',
      type: 'user',
      role: 'commenter',
      emailAddress: 'beta@example.com',
      displayName: 'Beta Reviewer',
    },
  ];

  const { collaborators, anyonePermission } = partitionDrivePermissions(raw);

  assert.equal(anyonePermission?.id, 'perm-anyone');
  assert.equal(collaborators.length, 4);
  assert.deepEqual(
    collaborators.map((c) => c.id),
    ['perm-owner', 'perm-writer', 'perm-commenter', 'perm-reader']
  );
});

test('getDriveShareUrl prefers webViewLink and constructs folder/file/shortcut fallback URLs', () => {
  const directFile: DriveFile = {
    id: 'file-1',
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    webViewLink: 'https://drive.google.com/file/d/file-1/view?usp=sharing',
  };
  assert.equal(
    getDriveShareUrl(directFile),
    'https://drive.google.com/file/d/file-1/view?usp=sharing'
  );

  const folderNoLink: DriveFile = {
    id: 'folder-abc',
    name: 'Footage',
    mimeType: 'application/vnd.google-apps.folder',
  };
  assert.equal(
    getDriveShareUrl(folderNoLink),
    'https://drive.google.com/drive/folders/folder-abc'
  );

  const shortcutFile: DriveFile = {
    id: 'shortcut-9',
    name: 'Shortcut Clip',
    mimeType: 'application/vnd.google-apps.shortcut',
    shortcutDetails: {
      targetId: 'target-clip-42',
      targetMimeType: 'video/mp4',
    },
  };
  assert.equal(
    getDriveShareUrl(shortcutFile),
    'https://drive.google.com/file/d/target-clip-42/view'
  );
});

test('normalizeEditablePermissionRole and role constants cover all assignable Google Drive roles', () => {
  assert.equal(normalizeEditablePermissionRole('reader'), 'reader');
  assert.equal(normalizeEditablePermissionRole('commenter'), 'commenter');
  assert.equal(normalizeEditablePermissionRole('writer'), 'writer');
  assert.equal(normalizeEditablePermissionRole('organizer'), 'writer');
  assert.equal(normalizeEditablePermissionRole('fileOrganizer'), 'writer');
  assert.equal(normalizeEditablePermissionRole('owner'), 'reader');

  assert.deepEqual(
    ASSIGNABLE_SHARE_ROLES.map((r) => r.value),
    ['reader', 'commenter', 'writer']
  );
  assert.equal(SHARE_ROLE_LABELS.owner, 'Owner');
  assert.equal(SHARE_ROLE_LABELS.writer, 'Editor');
  assert.equal(SHARE_ROLE_LABELS.commenter, 'Commenter');
  assert.equal(SHARE_ROLE_LABELS.reader, 'Viewer');
});
