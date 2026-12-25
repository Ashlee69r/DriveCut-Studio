import { DriveFile } from '../types/drive';
import {
  FOLDER_MIME,
  getEffectiveMimeType,
  getMediaKind,
  isFolder,
} from './format';
import { RecentSearchScope } from './recentSearches';

export type GlobalSearchFileType =
  | 'all'
  | 'video'
  | 'audio'
  | 'image'
  | 'folder'
  | 'document';

export interface GlobalSearchFolderOption {
  id: string;
  name: string;
  driveId?: string;
  shared?: boolean;
}

export interface GlobalSearchFilters {
  scope: RecentSearchScope;
  fileType: GlobalSearchFileType;
  folderId: string | null;
  folderName: string | null;
  driveId?: string;
}

export const DEFAULT_GLOBAL_SEARCH_FILTERS: GlobalSearchFilters = {
  scope: 'all',
  fileType: 'all',
  folderId: null,
  folderName: null,
};

export interface FileTypeOptionMeta {
  id: GlobalSearchFileType;
  label: string;
  shortLabel: string;
}

export const FILE_TYPE_FILTER_OPTIONS: FileTypeOptionMeta[] = [
  { id: 'all', label: 'All Types', shortLabel: 'All' },
  { id: 'video', label: 'Video', shortLabel: 'Video' },
  { id: 'audio', label: 'Audio', shortLabel: 'Audio' },
  { id: 'image', label: 'Image', shortLabel: 'Image' },
  { id: 'folder', label: 'Folders', shortLabel: 'Folders' },
  { id: 'document', label: 'Documents', shortLabel: 'Docs' },
];

const DOCUMENT_MIME_EXACT = new Set<string>([
  'application/pdf',
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.form',
  'application/msword',
  'application/vnd.ms-excel',
  'application/vnd.ms-powerpoint',
  'application/rtf',
  'application/json',
]);

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export function isDocumentMimeType(mimeType?: string): boolean {
  if (!mimeType) return false;
  const lower = mimeType.toLowerCase();
  if (DOCUMENT_MIME_EXACT.has(lower)) return true;
  if (lower.startsWith('text/')) return true;
  if (lower.includes('officedocument')) return true;
  if (lower.includes('opendocument')) return true;
  return false;
}

export function buildDriveSearchQuery(
  searchTerm: string,
  options: Partial<GlobalSearchFilters> = {}
): string {
  const scope = options.scope ?? 'all';
  const fileType = options.fileType ?? 'all';
  const folderId = options.folderId?.trim() || null;

  const clauses: string[] = ['trashed = false'];

  const trimmed = searchTerm.trim();
  if (trimmed.length > 0) {
    clauses.push(`name contains '${escapeDriveQueryLiteral(trimmed)}'`);
  }

  if (fileType === 'video') {
    clauses.push("mimeType contains 'video/'");
  } else if (fileType === 'audio') {
    clauses.push("mimeType contains 'audio/'");
  } else if (fileType === 'image') {
    clauses.push("mimeType contains 'image/'");
  } else if (fileType === 'folder') {
    clauses.push(`mimeType = '${FOLDER_MIME}'`);
  } else if (fileType === 'document') {
    clauses.push(
      "(mimeType = 'application/pdf' or mimeType = 'application/vnd.google-apps.document' or mimeType = 'application/vnd.google-apps.spreadsheet' or mimeType = 'application/vnd.google-apps.presentation' or mimeType contains 'text/' or mimeType contains 'officedocument')"
    );
  }

  if (folderId) {
    clauses.push(`'${escapeDriveQueryLiteral(folderId)}' in parents`);
  } else if (scope === 'shared') {
    clauses.push('sharedWithMe = true');
  } else if (scope === 'my-drive') {
    clauses.push("'me' in owners");
  }

  return clauses.join(' and ');
}

export function matchesSearchFilters(
  file: DriveFile,
  options: Partial<GlobalSearchFilters> = {}
): boolean {
  if (file.trashed) return false;

  const fileType = options.fileType ?? 'all';
  const folderId = options.folderId?.trim() || null;
  const scope = options.scope ?? 'all';

  const effectiveMime = getEffectiveMimeType(file);
  const folderFlag = isFolder(file);
  const mediaKind = getMediaKind(effectiveMime);

  if (fileType === 'video' && mediaKind !== 'video') {
    return false;
  }
  if (fileType === 'audio' && mediaKind !== 'audio') {
    return false;
  }
  if (fileType === 'image' && mediaKind !== 'image') {
    return false;
  }
  if (fileType === 'folder' && !folderFlag) {
    return false;
  }
  if (fileType === 'document') {
    if (folderFlag || mediaKind !== null || !isDocumentMimeType(effectiveMime)) {
      return false;
    }
  }

  if (folderId) {
    if (!Array.isArray(file.parents) || !file.parents.includes(folderId)) {
      return false;
    }
  } else if (scope === 'shared') {
    if (!file.shared) return false;
  } else if (scope === 'my-drive') {
    if (Array.isArray(file.owners) && file.owners.length > 0) {
      if (!file.owners.some((owner) => owner.me)) return false;
    } else if (file.shared || file.driveId) {
      return false;
    }
  }

  return true;
}

export function countActiveSearchFilters(filters: GlobalSearchFilters): number {
  let count = 0;
  if (filters.fileType !== 'all') count += 1;
  if (filters.folderId !== null || filters.scope !== 'all') count += 1;
  return count;
}

export function hasActiveSearchFilters(filters: GlobalSearchFilters): boolean {
  return countActiveSearchFilters(filters) > 0;
}

export function getFileTypeLabel(fileType: GlobalSearchFileType): string {
  const match = FILE_TYPE_FILTER_OPTIONS.find((opt) => opt.id === fileType);
  return match ? match.label : 'All Types';
}

export function getLocationFilterLabel(filters: GlobalSearchFilters): string {
  if (filters.folderId) {
    return filters.folderName || (filters.folderId === 'root' ? 'My Drive (root)' : 'Selected folder');
  }
  if (filters.scope === 'my-drive') return 'My Drive';
  if (filters.scope === 'shared') return 'Shared with Me';
  return 'All Drive';
}

export function formatActiveFilterSummary(filters: GlobalSearchFilters): string {
  const parts: string[] = [];
  if (filters.fileType !== 'all') {
    parts.push(getFileTypeLabel(filters.fileType));
  }
  if (filters.folderId !== null || filters.scope !== 'all') {
    parts.push(getLocationFilterLabel(filters));
  }
  return parts.join(' · ');
}
