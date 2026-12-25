import { GlobalSearchFileType } from './globalSearchFilters';

export const MAX_RECENT_SEARCHES = 10;

export type RecentSearchScope = 'all' | 'my-drive' | 'shared';

export interface RecentSearchTarget {
  id: string;
  name: string;
  driveId?: string;
  shared?: boolean;
}

export interface RecentSearchEntry {
  query: string;
  scope: RecentSearchScope;
  timestamp: number;
  targetFolder?: RecentSearchTarget;
  fileType?: GlobalSearchFileType;
  folder?: RecentSearchTarget;
}

export interface RecordRecentSearchInput {
  query: string;
  scope: RecentSearchScope;
  targetFolder?: RecentSearchTarget;
  fileType?: GlobalSearchFileType;
  folder?: RecentSearchTarget | null;
  timestamp?: number;
}

function getStorageKey(userKey: string): string {
  return `drivecut_recent_searches_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

function isValidScope(value: unknown): value is RecentSearchScope {
  return value === 'all' || value === 'my-drive' || value === 'shared';
}

function isValidFileType(value: unknown): value is GlobalSearchFileType {
  return (
    value === 'all' ||
    value === 'video' ||
    value === 'audio' ||
    value === 'image' ||
    value === 'folder' ||
    value === 'document'
  );
}

function sanitizeTarget(raw: unknown): RecentSearchTarget | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return undefined;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return undefined;
  const target: RecentSearchTarget = {
    id: obj.id,
    name: obj.name,
  };
  if (typeof obj.driveId === 'string' && obj.driveId) {
    target.driveId = obj.driveId;
  }
  if (typeof obj.shared === 'boolean') {
    target.shared = obj.shared;
  }
  return target;
}

export function loadRecentSearches(userKey: string): RecentSearchEntry[] {
  try {
    const raw = getStorage()?.getItem(getStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const sanitized: RecentSearchEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.query !== 'string' || !obj.query.trim()) continue;
      const entry: RecentSearchEntry = {
        query: obj.query.trim(),
        scope: isValidScope(obj.scope) ? obj.scope : 'all',
        timestamp:
          typeof obj.timestamp === 'number' && Number.isFinite(obj.timestamp)
            ? obj.timestamp
            : Date.now(),
      };
      const targetFolder = sanitizeTarget(obj.targetFolder);
      if (targetFolder) {
        entry.targetFolder = targetFolder;
      }
      if (isValidFileType(obj.fileType) && obj.fileType !== 'all') {
        entry.fileType = obj.fileType;
      }
      const folder = sanitizeTarget(obj.folder);
      if (folder) {
        entry.folder = folder;
      }
      sanitized.push(entry);
      if (sanitized.length >= MAX_RECENT_SEARCHES) break;
    }
    return sanitized;
  } catch {
    return [];
  }
}

export function saveRecentSearches(
  userKey: string,
  entries: RecentSearchEntry[]
): void {
  try {
    getStorage()?.setItem(
      getStorageKey(userKey),
      JSON.stringify(entries.slice(0, MAX_RECENT_SEARCHES))
    );
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function recordRecentSearch(
  entries: RecentSearchEntry[],
  input: RecordRecentSearchInput
): RecentSearchEntry[] {
  const trimmed = input.query.trim();
  if (!trimmed) return entries.slice(0, MAX_RECENT_SEARCHES);

  const normalized = trimmed.toLowerCase();
  const existing = entries.find((e) => e.query.trim().toLowerCase() === normalized);
  const remaining = entries.filter(
    (e) => e.query.trim().toLowerCase() !== normalized
  );

  const nextEntry: RecentSearchEntry = {
    query: trimmed,
    scope: input.scope,
    timestamp: input.timestamp ?? Date.now(),
  };

  const resolvedTargetFolder = input.targetFolder ?? existing?.targetFolder;
  if (resolvedTargetFolder) {
    nextEntry.targetFolder = resolvedTargetFolder;
  }

  const resolvedFileType =
    input.fileType !== undefined ? input.fileType : existing?.fileType;
  if (resolvedFileType && resolvedFileType !== 'all') {
    nextEntry.fileType = resolvedFileType;
  }

  const resolvedFolder =
    input.folder === null
      ? undefined
      : input.folder !== undefined
        ? input.folder
        : existing?.folder;
  if (resolvedFolder) {
    nextEntry.folder = resolvedFolder;
  }

  return [nextEntry, ...remaining].slice(0, MAX_RECENT_SEARCHES);
}

export function removeRecentSearch(
  entries: RecentSearchEntry[],
  queryToRemove: string
): RecentSearchEntry[] {
  const normalized = queryToRemove.trim().toLowerCase();
  return entries.filter((e) => e.query.trim().toLowerCase() !== normalized);
}

/**
 * Filters recent search history entries against the user's current input,
 * prioritizing prefix matches before substring matches and excluding exact duplicates.
 */
export function filterRecentSearches(
  entries: ReadonlyArray<RecentSearchEntry>,
  query: string,
  limit = 4
): RecentSearchEntry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized || limit <= 0) return [];

  const prefixMatches: RecentSearchEntry[] = [];
  const substringMatches: RecentSearchEntry[] = [];

  for (const entry of entries) {
    const candidate = entry.query.trim().toLowerCase();
    if (!candidate || candidate === normalized) continue;
    if (candidate.startsWith(normalized)) {
      prefixMatches.push(entry);
    } else if (candidate.includes(normalized)) {
      substringMatches.push(entry);
    }
  }

  return [...prefixMatches, ...substringMatches].slice(0, limit);
}
