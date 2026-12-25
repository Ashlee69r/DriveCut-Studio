import { DriveFile, FileCategoryFilter } from '../types/drive';
import { getEffectiveMimeType, getMediaKind } from './format';

export const MAX_SAVED_DRIVE_SEARCHES = 20;

export interface SavedDriveSearch {
  id: string;
  name: string;
  query: string;
  category: FileCategoryFilter;
  minSizeBytes?: number;
  builtIn?: boolean;
  createdAt: number;
}

export const BUILT_IN_SMART_SEARCHES: ReadonlyArray<SavedDriveSearch> = [
  {
    id: 'smart-large-videos',
    name: 'Large Videos (>50 MB)',
    query: '',
    category: 'video',
    minSizeBytes: 50 * 1024 * 1024,
    builtIn: true,
    createdAt: 0,
  },
  {
    id: 'smart-audio-tracks',
    name: 'Audio & Soundtracks',
    query: '',
    category: 'audio',
    builtIn: true,
    createdAt: 0,
  },
];

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function getSavedSearchesStorageKey(userKey: string): string {
  return `drivecut_saved_searches_v1_${userKey || 'default'}`;
}

export function loadSavedDriveSearches(userKey: string): SavedDriveSearch[] {
  try {
    const raw = getStorage()?.getItem(getSavedSearchesStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validCategories: FileCategoryFilter[] = [
      'all',
      'folders',
      'video',
      'image',
      'audio',
      'documents',
    ];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const category = validCategories.includes(item.category as FileCategoryFilter)
          ? (item.category as FileCategoryFilter)
          : 'all';
        const entry: SavedDriveSearch = {
          id:
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `ss-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name:
            typeof item.name === 'string' && item.name.trim()
              ? item.name.trim().slice(0, 60)
              : 'Saved Search',
          query: typeof item.query === 'string' ? item.query.trim() : '',
          category,
          builtIn: false,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        };
        if (typeof item.minSizeBytes === 'number' && item.minSizeBytes > 0) {
          entry.minSizeBytes = Math.round(item.minSizeBytes);
        }
        return entry;
      })
      .slice(0, MAX_SAVED_DRIVE_SEARCHES);
  } catch {
    return [];
  }
}

export function saveSavedDriveSearches(
  userKey: string,
  searches: ReadonlyArray<SavedDriveSearch>
): void {
  try {
    const customOnly = searches.filter((s) => !s.builtIn).slice(0, MAX_SAVED_DRIVE_SEARCHES);
    getStorage()?.setItem(
      getSavedSearchesStorageKey(userKey),
      JSON.stringify(customOnly)
    );
  } catch {
    // Ignore storage errors
  }
}

export function addSavedDriveSearch(
  existing: ReadonlyArray<SavedDriveSearch>,
  input: {
    name: string;
    query: string;
    category: FileCategoryFilter;
    minSizeBytes?: number;
  },
  now = Date.now()
): SavedDriveSearch[] {
  const cleanName = input.name.trim().slice(0, 60) || input.query.trim() || 'Smart Search';
  const entry: SavedDriveSearch = {
    id: `ss-${now}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    query: input.query.trim(),
    category: input.category,
    minSizeBytes:
      typeof input.minSizeBytes === 'number' && input.minSizeBytes > 0
        ? Math.round(input.minSizeBytes)
        : undefined,
    builtIn: false,
    createdAt: now,
  };
  const deduped = existing.filter(
    (s) => s.name.toLowerCase() !== cleanName.toLowerCase()
  );
  return [entry, ...deduped].slice(0, MAX_SAVED_DRIVE_SEARCHES);
}

export function removeSavedDriveSearch(
  existing: ReadonlyArray<SavedDriveSearch>,
  searchId: string
): SavedDriveSearch[] {
  return existing.filter((s) => s.id !== searchId);
}

export function fileMatchesMinSize(file: DriveFile, minSizeBytes?: number): boolean {
  if (!minSizeBytes || minSizeBytes <= 0) return true;
  const parsed = Number(file.size || 0);
  return Number.isFinite(parsed) && parsed >= minSizeBytes;
}

export function fileMatchesSmartSearch(
  file: DriveFile,
  search: Pick<SavedDriveSearch, 'query' | 'category' | 'minSizeBytes'>
): boolean {
  if (!fileMatchesMinSize(file, search.minSizeBytes)) return false;
  if (search.query.trim()) {
    if (!file.name.toLowerCase().includes(search.query.trim().toLowerCase())) {
      return false;
    }
  }
  if (search.category !== 'all') {
    const kind = getMediaKind(getEffectiveMimeType(file));
    if (search.category === 'folders') {
      return file.mimeType === 'application/vnd.google-apps.folder';
    }
    if (search.category === 'video') return kind === 'video';
    if (search.category === 'image') return kind === 'image';
    if (search.category === 'audio') return kind === 'audio';
    if (search.category === 'documents') {
      return (
        file.mimeType !== 'application/vnd.google-apps.folder' &&
        kind !== 'video' &&
        kind !== 'image' &&
        kind !== 'audio'
      );
    }
  }
  return true;
}
