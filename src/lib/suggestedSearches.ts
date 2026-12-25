import { DriveFile } from '../types/drive';
import {
  CachedFolderIndexEntry,
  CachedFolderListing,
  getDriveCacheSnapshotForSuggestions,
} from './driveCache';
import {
  formatRelativeDate,
  getEffectiveFileId,
  getEffectiveMimeType,
  getFriendlyFileType,
  isFolder,
} from './format';

export interface SuggestedSearchItem {
  id: string;
  query: string;
  reason: 'folder' | 'recent-file';
  subtitle: string;
  file: DriveFile;
}

export interface BuildSuggestedSearchesInput {
  listings: CachedFolderListing[];
  indexedFolders: CachedFolderIndexEntry[];
  excludeQueries?: string[];
  limit?: number;
}

function parseTimestamp(iso?: string): number {
  if (!iso) return 0;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? t : 0;
}

export function buildSuggestedSearches({
  listings,
  indexedFolders,
  excludeQueries = [],
  limit = 6,
}: BuildSuggestedSearchesInput): SuggestedSearchItem[] {
  if (limit <= 0) return [];

  const excluded = new Set(
    excludeQueries.map((q) => q.trim().toLowerCase()).filter(Boolean)
  );

  // Build map of cached child count per folderId from listings
  const listingChildCounts = new Map<string, number>();
  for (const listing of listings) {
    const activeCount = listing.files.filter((f) => !f.trashed).length;
    const prev = listingChildCounts.get(listing.folderId) ?? 0;
    if (activeCount > prev) {
      listingChildCounts.set(listing.folderId, activeCount);
    }
  }

  // Collect deduplicated folders (by effective ID) + name frequency across cache
  const folderById = new Map<
    string,
    { file: DriveFile; cachedAt: number; childCount: number }
  >();
  const folderNameFrequency = new Map<string, number>();

  const registerFolder = (file: DriveFile, cachedAt: number) => {
    if (!isFolder(file) || file.trashed || !file.name.trim()) return;
    const id = getEffectiveFileId(file);
    const normalizedName = file.name.trim().toLowerCase();
    const childCount = listingChildCounts.get(id) ?? 0;
    const existing = folderById.get(id);
    if (!existing) {
      folderNameFrequency.set(
        normalizedName,
        (folderNameFrequency.get(normalizedName) ?? 0) + 1
      );
      folderById.set(id, { file, cachedAt, childCount });
    } else if (cachedAt > existing.cachedAt || childCount > existing.childCount) {
      folderById.set(id, {
        file,
        cachedAt: Math.max(cachedAt, existing.cachedAt),
        childCount: Math.max(childCount, existing.childCount),
      });
    }
  };

  for (const entry of indexedFolders) {
    registerFolder(entry.folder, entry.cachedAt);
  }
  for (const listing of listings) {
    for (const file of listing.files) {
      if (isFolder(file)) {
        registerFolder(file, listing.cachedAt);
      }
    }
  }

  // Rank folders by common-name frequency, cached children count, starred, and recency
  const rankedFolders = Array.from(folderById.values())
    .map((entry) => {
      const normalized = entry.file.name.trim().toLowerCase();
      const frequency = folderNameFrequency.get(normalized) ?? 1;
      const modifiedTs = parseTimestamp(
        entry.file.modifiedTime || entry.file.sharedWithMeTime || entry.file.createdTime
      );
      const score =
        (frequency > 1 ? frequency * 1000 : 0) +
        entry.childCount * 50 +
        (entry.file.starred ? 25 : 0);
      return {
        ...entry,
        frequency,
        modifiedTs,
        score,
      };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.modifiedTs !== a.modifiedTs) return b.modifiedTs - a.modifiedTs;
      if (b.cachedAt !== a.cachedAt) return b.cachedAt - a.cachedAt;
      return a.file.name.localeCompare(b.file.name);
    });

  // Collect recently accessed / modified non-folder files from cached listings
  const fileById = new Map<
    string,
    { file: DriveFile; accessTs: number; cachedAt: number }
  >();
  for (const listing of listings) {
    for (const file of listing.files) {
      if (isFolder(file) || file.trashed || !file.name.trim()) continue;
      const id = getEffectiveFileId(file);
      const accessTs = Math.max(
        parseTimestamp(file.modifiedTime),
        parseTimestamp(file.sharedWithMeTime),
        parseTimestamp(file.createdTime)
      );
      const existing = fileById.get(id);
      if (
        !existing ||
        accessTs > existing.accessTs ||
        (accessTs === existing.accessTs && listing.cachedAt > existing.cachedAt)
      ) {
        fileById.set(id, {
          file,
          accessTs,
          cachedAt: listing.cachedAt,
        });
      }
    }
  }

  const rankedFiles = Array.from(fileById.values()).sort((a, b) => {
    if (b.accessTs !== a.accessTs) return b.accessTs - a.accessTs;
    if (b.cachedAt !== a.cachedAt) return b.cachedAt - a.cachedAt;
    return a.file.name.localeCompare(b.file.name);
  });

  const seenQueries = new Set<string>(excluded);
  const folderSuggestions: SuggestedSearchItem[] = [];
  const fileSuggestions: SuggestedSearchItem[] = [];

  for (const entry of rankedFolders) {
    const query = entry.file.name.trim();
    const key = query.toLowerCase();
    if (seenQueries.has(key)) continue;
    seenQueries.add(key);

    const subtitle =
      entry.frequency > 1
        ? `Common folder · ${entry.frequency} locations`
        : entry.childCount > 0
          ? `Cached folder · ${entry.childCount} item${entry.childCount === 1 ? '' : 's'}`
          : 'Cached folder';

    folderSuggestions.push({
      id: `folder:${getEffectiveFileId(entry.file)}`,
      query,
      reason: 'folder',
      subtitle,
      file: entry.file,
    });
  }

  for (const entry of rankedFiles) {
    const query = entry.file.name.trim();
    const key = query.toLowerCase();
    if (seenQueries.has(key)) continue;
    seenQueries.add(key);

    const typeLabel = getFriendlyFileType(getEffectiveMimeType(entry.file));
    const dateIso =
      entry.file.modifiedTime ||
      entry.file.sharedWithMeTime ||
      entry.file.createdTime;
    const subtitle = dateIso
      ? `Recent file · ${typeLabel} · ${formatRelativeDate(dateIso)}`
      : `Recent file · ${typeLabel}`;

    fileSuggestions.push({
      id: `file:${getEffectiveFileId(entry.file)}`,
      query,
      reason: 'recent-file',
      subtitle,
      file: entry.file,
    });
  }

  // Balance folder suggestions and recent-file suggestions up to limit
  const maxFolders = Math.ceil(limit / 2);
  const maxFiles = Math.floor(limit / 2);

  const selectedFolders = folderSuggestions.slice(0, maxFolders);
  const selectedFiles = fileSuggestions.slice(0, maxFiles);
  const combined: SuggestedSearchItem[] = [...selectedFolders, ...selectedFiles];

  if (combined.length < limit) {
    const usedIds = new Set(combined.map((item) => item.id));
    for (const extra of [...folderSuggestions, ...fileSuggestions]) {
      if (combined.length >= limit) break;
      if (!usedIds.has(extra.id)) {
        usedIds.add(extra.id);
        combined.push(extra);
      }
    }
  }

  return combined.slice(0, limit);
}

export async function getSuggestedSearches(
  userKey: string,
  excludeQueries: string[] = [],
  limit = 6
): Promise<SuggestedSearchItem[]> {
  const snapshot = await getDriveCacheSnapshotForSuggestions(userKey);
  return buildSuggestedSearches({
    listings: snapshot.listings,
    indexedFolders: snapshot.indexedFolders,
    excludeQueries,
    limit,
  });
}
