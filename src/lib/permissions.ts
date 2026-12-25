import {
  DriveFile,
  DrivePermission,
  DrivePermissionRole,
} from '../types/drive';
import { getEffectiveFileId, isFolder } from './format';

export const SHARE_ROLE_LABELS: Record<DrivePermissionRole, string> = {
  owner: 'Owner',
  organizer: 'Manager',
  fileOrganizer: 'Content Manager',
  writer: 'Editor',
  commenter: 'Commenter',
  reader: 'Viewer',
};

export const ASSIGNABLE_SHARE_ROLES: Array<{
  value: 'reader' | 'commenter' | 'writer';
  label: string;
}> = [
  { value: 'reader', label: 'Viewer' },
  { value: 'commenter', label: 'Commenter' },
  { value: 'writer', label: 'Editor' },
];

const ROLE_PRIORITY: Record<DrivePermissionRole, number> = {
  owner: 0,
  organizer: 1,
  fileOrganizer: 2,
  writer: 3,
  commenter: 4,
  reader: 5,
};

export function isValidShareEmail(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export function partitionDrivePermissions(permissions: DrivePermission[]): {
  collaborators: DrivePermission[];
  anyonePermission: DrivePermission | null;
} {
  let anyonePermission: DrivePermission | null = null;
  const collaborators: DrivePermission[] = [];

  for (const perm of permissions) {
    if (perm.deleted) continue;
    if (perm.type === 'anyone') {
      anyonePermission = perm;
    } else {
      collaborators.push(perm);
    }
  }

  collaborators.sort((a, b) => {
    const rankDiff = (ROLE_PRIORITY[a.role] ?? 9) - (ROLE_PRIORITY[b.role] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    const labelA = (a.displayName || a.emailAddress || a.domain || a.id).toLowerCase();
    const labelB = (b.displayName || b.emailAddress || b.domain || b.id).toLowerCase();
    return labelA.localeCompare(labelB);
  });

  return { collaborators, anyonePermission };
}

export function getDriveShareUrl(file: DriveFile): string {
  if (file.webViewLink) return file.webViewLink;
  const targetId = getEffectiveFileId(file);
  return isFolder(file)
    ? `https://drive.google.com/drive/folders/${encodeURIComponent(targetId)}`
    : `https://drive.google.com/file/d/${encodeURIComponent(targetId)}/view`;
}

export function normalizeEditablePermissionRole(
  role: DrivePermissionRole
): 'reader' | 'commenter' | 'writer' {
  if (role === 'writer' || role === 'organizer' || role === 'fileOrganizer') {
    return 'writer';
  }
  if (role === 'commenter') {
    return 'commenter';
  }
  return 'reader';
}
