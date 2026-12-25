import { DriveFile, FolderLabel, SharedDrive, TaggedFolderEntry } from '../types/drive';
import { getEffectiveFileId, isFolder } from './format';
import {
  GlobalSearchFilters,
  matchesSearchFilters,
} from './globalSearchFilters';

const DB_NAME = 'drivecut_metadata_cache_v1';
const DB_VERSION = 1;

const STORE_FOLDER_LISTINGS = 'folderListings';
const STORE_SHARED_DRIVES = 'sharedDrives';
const STORE_FOLDER_INDEX = 'folderIndex';
const STORE_TAG_SNAPSHOTS = 'tagSnapshots';

export interface CachedFolderListing {
  cacheKey: string;
  userKey: string;
  folderId: string;
  driveId?: string;
  files: DriveFile[];
  cachedAt: number;
}

export interface CachedSharedDrivesEntry {
  userKey: string;
  drives: SharedDrive[];
  cachedAt: number;
}

export interface CachedFolderIndexEntry {
  indexKey: string;
  userKey: string;
  folderId: string;
  folder: DriveFile;
  cachedAt: number;
}

export interface CachedTagSnapshot {
  userKey: string;
  labels: FolderLabel[];
  taggedFolders: Record<string, TaggedFolderEntry>;
  updatedAt: number;
}

export interface DriveCacheStats {
  cachedListingCount: number;
  cachedFolderCount: number;
  sharedDrivesCount: number;
  lastSyncedAt: number | null;
}

// In-memory fallback used when IndexedDB is unavailable (e.g., Node tests or restricted iframes)
const memoryFallback = {
  folderListings: new Map<string, CachedFolderListing>(),
  sharedDrives: new Map<string, CachedSharedDrivesEntry>(),
  folderIndex: new Map<string, CachedFolderIndexEntry>(),
  tagSnapshots: new Map<string, CachedTagSnapshot>(),
};

let dbPromise: Promise<IDBDatabase> | null = null;

function hasIndexedDB(): boolean {
  return typeof globalThis !== 'undefined' && typeof globalThis.indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_FOLDER_LISTINGS)) {
          const store = db.createObjectStore(STORE_FOLDER_LISTINGS, {
            keyPath: 'cacheKey',
          });
          store.createIndex('byUser', 'userKey', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_SHARED_DRIVES)) {
          db.createObjectStore(STORE_SHARED_DRIVES, { keyPath: 'userKey' });
        }
        if (!db.objectStoreNames.contains(STORE_FOLDER_INDEX)) {
          const store = db.createObjectStore(STORE_FOLDER_INDEX, {
            keyPath: 'indexKey',
          });
          store.createIndex('byUser', 'userKey', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_TAG_SNAPSHOTS)) {
          db.createObjectStore(STORE_TAG_SNAPSHOTS, { keyPath: 'userKey' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        reject(request.error || new Error('Failed to open IndexedDB cache.'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

export function buildFolderCacheKey(
  userKey: string,
  folderId: string,
  driveId?: string
): string {
  const safeUser = userKey || 'default';
  const scope = driveId ? `drive:${driveId}:${folderId}` : folderId;
  return `${safeUser}::${scope}`;
}

export function isNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('load failed') ||
      msg.includes('network request failed') ||
      msg.includes('internet disconnected') ||
      msg.includes('internet_disconnected') ||
      msg.includes('offline')
    );
  }
  return false;
}

export function resetMemoryDriveCacheForTests(): void {
  memoryFallback.folderListings.clear();
  memoryFallback.sharedDrives.clear();
  memoryFallback.folderIndex.clear();
  memoryFallback.tagSnapshots.clear();
}

export async function indexFoldersCache(
  userKey: string,
  items: DriveFile[],
  timestamp = Date.now()
): Promise<void> {
  const safeUser = userKey || 'default';
  const folders = items.filter((f) => isFolder(f) && !f.trashed);
  if (folders.length === 0) return;

  const entries: CachedFolderIndexEntry[] = folders.map((folder) => {
    const folderId = getEffectiveFileId(folder);
    return {
      indexKey: `${safeUser}::${folderId}`,
      userKey: safeUser,
      folderId,
      folder,
      cachedAt: timestamp,
    };
  });

  if (!hasIndexedDB()) {
    for (const entry of entries) {
      memoryFallback.folderIndex.set(entry.indexKey, entry);
    }
    return;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_FOLDER_INDEX, 'readwrite');
    const store = tx.objectStore(STORE_FOLDER_INDEX);
    for (const entry of entries) {
      store.put(entry);
    }
    await idbTransactionDone(tx);
  } catch {
    for (const entry of entries) {
      memoryFallback.folderIndex.set(entry.indexKey, entry);
    }
  }
}

export async function saveFolderListingCache(
  userKey: string,
  folderId: string,
  files: DriveFile[],
  driveId?: string
): Promise<void> {
  const safeUser = userKey || 'default';
  const now = Date.now();
  const entry: CachedFolderListing = {
    cacheKey: buildFolderCacheKey(safeUser, folderId, driveId),
    userKey: safeUser,
    folderId,
    driveId,
    files,
    cachedAt: now,
  };

  if (!hasIndexedDB()) {
    memoryFallback.folderListings.set(entry.cacheKey, entry);
  } else {
    try {
      const db = await openDatabase();
      const tx = db.transaction(STORE_FOLDER_LISTINGS, 'readwrite');
      tx.objectStore(STORE_FOLDER_LISTINGS).put(entry);
      await idbTransactionDone(tx);
    } catch {
      memoryFallback.folderListings.set(entry.cacheKey, entry);
    }
  }

  await indexFoldersCache(safeUser, files, now);
}

export async function getFolderListingCache(
  userKey: string,
  folderId: string,
  driveId?: string
): Promise<CachedFolderListing | null> {
  const safeUser = userKey || 'default';
  const key = buildFolderCacheKey(safeUser, folderId, driveId);

  if (!hasIndexedDB()) {
    return memoryFallback.folderListings.get(key) || null;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_FOLDER_LISTINGS, 'readonly');
    const result = await idbRequest<CachedFolderListing | undefined>(
      tx.objectStore(STORE_FOLDER_LISTINGS).get(key)
    );
    return result || memoryFallback.folderListings.get(key) || null;
  } catch {
    return memoryFallback.folderListings.get(key) || null;
  }
}

export async function saveSharedDrivesCache(
  userKey: string,
  drives: SharedDrive[]
): Promise<void> {
  const safeUser = userKey || 'default';
  const entry: CachedSharedDrivesEntry = {
    userKey: safeUser,
    drives,
    cachedAt: Date.now(),
  };

  if (!hasIndexedDB()) {
    memoryFallback.sharedDrives.set(safeUser, entry);
    return;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_SHARED_DRIVES, 'readwrite');
    tx.objectStore(STORE_SHARED_DRIVES).put(entry);
    await idbTransactionDone(tx);
  } catch {
    memoryFallback.sharedDrives.set(safeUser, entry);
  }
}

export async function getSharedDrivesCache(
  userKey: string
): Promise<CachedSharedDrivesEntry | null> {
  const safeUser = userKey || 'default';

  if (!hasIndexedDB()) {
    return memoryFallback.sharedDrives.get(safeUser) || null;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_SHARED_DRIVES, 'readonly');
    const result = await idbRequest<CachedSharedDrivesEntry | undefined>(
      tx.objectStore(STORE_SHARED_DRIVES).get(safeUser)
    );
    return result || memoryFallback.sharedDrives.get(safeUser) || null;
  } catch {
    return memoryFallback.sharedDrives.get(safeUser) || null;
  }
}

async function getAllIndexedFoldersForUser(
  userKey: string
): Promise<CachedFolderIndexEntry[]> {
  const safeUser = userKey || 'default';

  if (!hasIndexedDB()) {
    return Array.from(memoryFallback.folderIndex.values()).filter(
      (e) => e.userKey === safeUser
    );
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_FOLDER_INDEX, 'readonly');
    const index = tx.objectStore(STORE_FOLDER_INDEX).index('byUser');
    return await idbRequest<CachedFolderIndexEntry[]>(index.getAll(safeUser));
  } catch {
    return Array.from(memoryFallback.folderIndex.values()).filter(
      (e) => e.userKey === safeUser
    );
  }
}

export interface HierarchySyncResult {
  syncedFolders: number;
  syncedFiles: number;
  sharedDrivesCount: number;
  syncedAt: number;
}

export interface SyncDriveHierarchyParams {
  userKey: string;
  listFilesPage: (params: {
    query: string;
    orderBy?: string;
    pageSize?: number;
    pageToken?: string;
    driveId?: string;
  }) => Promise<{ files: DriveFile[]; nextPageToken?: string }>;
  listSharedDrives?: () => Promise<SharedDrive[]>;
  maxPages?: number;
  pageSize?: number;
  onProgress?: (progress: {
    pagesLoaded: number;
    filesCollected: number;
    currentScope?: string;
  }) => void;
}

export async function syncFilesIntoFolderCache(
  userKey: string,
  allFiles: DriveFile[],
  options?: {
    rootFiles?: DriveFile[];
    sharedDrives?: SharedDrive[];
  }
): Promise<HierarchySyncResult> {
  const safeUser = userKey || 'default';
  const now = Date.now();

  const dedupedMap = new Map<string, DriveFile>();
  for (const item of allFiles) {
    if (!item.trashed) {
      dedupedMap.set(item.id, item);
    }
  }
  if (options?.rootFiles) {
    for (const item of options.rootFiles) {
      if (!item.trashed) {
        dedupedMap.set(item.id, item);
      }
    }
  }

  const dedupedFiles = Array.from(dedupedMap.values());
  const grouped = new Map<
    string,
    { folderId: string; driveId?: string; filesMap: Map<string, DriveFile> }
  >();

  const ensureGroup = (folderId: string, driveId?: string) => {
    const key = buildFolderCacheKey(safeUser, folderId, driveId);
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { folderId, driveId, filesMap: new Map<string, DriveFile>() };
      grouped.set(key, bucket);
    }
    return bucket;
  };

  if (options?.rootFiles) {
    const rootBucket = ensureGroup('root');
    for (const f of options.rootFiles) {
      if (!f.trashed) {
        rootBucket.filesMap.set(f.id, f);
      }
    }
  }

  for (const file of dedupedFiles) {
    if (Array.isArray(file.parents)) {
      for (const parentId of file.parents) {
        if (!parentId) continue;
        ensureGroup(parentId, file.driveId).filesMap.set(file.id, file);
      }
    }
    if (file.shared) {
      ensureGroup('shared-root').filesMap.set(file.id, file);
    }
    if (file.starred) {
      ensureGroup('starred-root').filesMap.set(file.id, file);
    }
    // Ensure empty or leaf folders discovered during sync also have a browsable listing
    if (isFolder(file)) {
      ensureGroup(getEffectiveFileId(file), file.driveId);
    }
  }

  const folderEntries: CachedFolderIndexEntry[] = dedupedFiles
    .filter((f) => isFolder(f) && !f.trashed)
    .map((folder) => {
      const folderId = getEffectiveFileId(folder);
      return {
        indexKey: `${safeUser}::${folderId}`,
        userKey: safeUser,
        folderId,
        folder,
        cachedAt: now,
      };
    });

  const existingListings = await getAllListingsForUser(safeUser);
  const existingByKey = new Map(existingListings.map((l) => [l.cacheKey, l]));

  const listingsToPut: CachedFolderListing[] = [];
  for (const [cacheKey, bucket] of grouped.entries()) {
    // Preserve non-empty previously cached files if this sync pass only discovered the empty folder node
    const existing = existingByKey.get(cacheKey);
    const bucketFiles = Array.from(bucket.filesMap.values());
    const mergedFiles =
      bucketFiles.length > 0
        ? bucketFiles
        : existing && existing.files.length > 0
          ? existing.files
          : [];

    listingsToPut.push({
      cacheKey,
      userKey: safeUser,
      folderId: bucket.folderId,
      driveId: bucket.driveId,
      files: mergedFiles,
      cachedAt: now,
    });
  }

  const sharedDrivesEntry: CachedSharedDrivesEntry | null = options?.sharedDrives
    ? {
        userKey: safeUser,
        drives: options.sharedDrives,
        cachedAt: now,
      }
    : null;

  if (!hasIndexedDB()) {
    for (const listing of listingsToPut) {
      memoryFallback.folderListings.set(listing.cacheKey, listing);
    }
    for (const entry of folderEntries) {
      memoryFallback.folderIndex.set(entry.indexKey, entry);
    }
    if (sharedDrivesEntry) {
      memoryFallback.sharedDrives.set(safeUser, sharedDrivesEntry);
    }
  } else {
    try {
      const db = await openDatabase();
      const stores = sharedDrivesEntry
        ? [STORE_FOLDER_LISTINGS, STORE_FOLDER_INDEX, STORE_SHARED_DRIVES]
        : [STORE_FOLDER_LISTINGS, STORE_FOLDER_INDEX];
      const tx = db.transaction(stores, 'readwrite');
      const listingStore = tx.objectStore(STORE_FOLDER_LISTINGS);
      for (const listing of listingsToPut) {
        listingStore.put(listing);
      }
      const indexStore = tx.objectStore(STORE_FOLDER_INDEX);
      for (const entry of folderEntries) {
        indexStore.put(entry);
      }
      if (sharedDrivesEntry) {
        tx.objectStore(STORE_SHARED_DRIVES).put(sharedDrivesEntry);
      }
      await idbTransactionDone(tx);
    } catch {
      for (const listing of listingsToPut) {
        memoryFallback.folderListings.set(listing.cacheKey, listing);
      }
      for (const entry of folderEntries) {
        memoryFallback.folderIndex.set(entry.indexKey, entry);
      }
      if (sharedDrivesEntry) {
        memoryFallback.sharedDrives.set(safeUser, sharedDrivesEntry);
      }
    }
  }

  return {
    syncedFolders: listingsToPut.length,
    syncedFiles: dedupedFiles.length,
    sharedDrivesCount: options?.sharedDrives?.length || 0,
    syncedAt: now,
  };
}

export async function syncDriveHierarchy({
  userKey,
  listFilesPage,
  listSharedDrives,
  maxPages = 5,
  pageSize = 200,
  onProgress,
}: SyncDriveHierarchyParams): Promise<HierarchySyncResult> {
  const rootPromise = listFilesPage({
    query: "'root' in parents and trashed = false",
    orderBy: 'folder,name',
    pageSize,
  });

  const drivesPromise = listSharedDrives
    ? listSharedDrives().catch(() => [] as SharedDrive[])
    : Promise.resolve([] as SharedDrive[]);

  const [rootRes, sharedDrives] = await Promise.all([rootPromise, drivesPromise]);

  const collected: DriveFile[] = [...rootRes.files];
  let pageToken: string | undefined;
  let pagesLoaded = 1;
  onProgress?.({
    pagesLoaded,
    filesCollected: collected.length,
    currentScope: 'My Drive',
  });

  for (let page = 0; page < maxPages; page += 1) {
    const res = await listFilesPage({
      query: 'trashed = false',
      orderBy: 'folder,name',
      pageSize,
      pageToken,
    });
    collected.push(...res.files);
    pagesLoaded += 1;
    onProgress?.({
      pagesLoaded,
      filesCollected: collected.length,
      currentScope: 'My Drive',
    });

    pageToken = res.nextPageToken;
    if (!pageToken) {
      break;
    }
  }

  // Deep Shared Drives crawl: fetch hierarchy pages scoped to each Shared Drive
  for (const drive of sharedDrives) {
    let drivePageToken: string | undefined;
    for (let page = 0; page < 2; page += 1) {
      try {
        const res = await listFilesPage({
          query: 'trashed = false',
          orderBy: 'folder,name',
          pageSize,
          pageToken: drivePageToken,
          driveId: drive.id,
        });
        collected.push(...res.files);
        pagesLoaded += 1;
        onProgress?.({
          pagesLoaded,
          filesCollected: collected.length,
          currentScope: drive.name,
        });
        drivePageToken = res.nextPageToken;
        if (!drivePageToken) break;
      } catch {
        break;
      }
    }
  }

  return syncFilesIntoFolderCache(userKey, collected, {
    rootFiles: rootRes.files,
    sharedDrives: listSharedDrives ? sharedDrives : undefined,
  });
}

export async function getCachedHierarchyChildren(
  userKey: string,
  parentId: string,
  driveId?: string
): Promise<DriveFile[] | null> {
  const direct = await getFolderListingCache(userKey, parentId, driveId);
  if (direct) {
    return direct.files;
  }

  const [allListings, indexedFolders] = await Promise.all([
    getAllListingsForUser(userKey),
    getAllIndexedFoldersForUser(userKey),
  ]);

  const childrenMap = new Map<string, DriveFile>();
  for (const listing of allListings) {
    for (const file of listing.files) {
      if (file.trashed) continue;
      if (driveId && file.driveId !== driveId) continue;

      const matches =
        parentId === 'shared-root'
          ? Boolean(file.shared)
          : parentId === 'starred-root'
            ? Boolean(file.starred)
            : Array.isArray(file.parents) && file.parents.includes(parentId);

      if (matches) {
        childrenMap.set(file.id, file);
      }
    }
  }

  if (childrenMap.size > 0) {
    return Array.from(childrenMap.values());
  }

  const isKnownFolder =
    parentId === 'root' ||
    parentId === 'shared-root' ||
    parentId === 'starred-root' ||
    indexedFolders.some((entry) => entry.folderId === parentId);

  return isKnownFolder ? [] : null;
}

export async function getCachedSubfolders(
  userKey: string,
  parentId: string,
  driveId?: string
): Promise<DriveFile[]> {
  const listing = await getFolderListingCache(userKey, parentId, driveId);
  if (listing) {
    return listing.files.filter((f) => isFolder(f) && !f.trashed);
  }

  const allFolders = await getAllIndexedFoldersForUser(userKey);
  return allFolders
    .map((e) => e.folder)
    .filter((folder) => {
      if (driveId && folder.driveId !== driveId) return false;
      if (parentId === 'shared-root') return Boolean(folder.shared);
      return Array.isArray(folder.parents) && folder.parents.includes(parentId);
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function getCachedFolderOptions(
  userKey: string
): Promise<DriveFile[]> {
  const [allFolders, allListings] = await Promise.all([
    getAllIndexedFoldersForUser(userKey),
    getAllListingsForUser(userKey),
  ]);

  const byId = new Map<string, DriveFile>();
  for (const entry of allFolders) {
    if (!entry.folder.trashed) {
      byId.set(getEffectiveFileId(entry.folder), entry.folder);
    }
  }
  for (const listing of allListings) {
    for (const file of listing.files) {
      if (isFolder(file) && !file.trashed) {
        const id = getEffectiveFileId(file);
        if (!byId.has(id)) {
          byId.set(id, file);
        }
      }
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export async function searchCachedFolders(
  userKey: string,
  searchTerm: string,
  scopeOrOptions:
    | 'all'
    | 'my-drive'
    | 'shared'
    | Partial<GlobalSearchFilters> = 'all'
): Promise<DriveFile[]> {
  const options: Partial<GlobalSearchFilters> =
    typeof scopeOrOptions === 'string'
      ? { scope: scopeOrOptions }
      : scopeOrOptions;

  const q = searchTerm.trim().toLowerCase();
  const hasFilter =
    (options.fileType && options.fileType !== 'all') ||
    Boolean(options.folderId?.trim());

  if (!q && !hasFilter) return [];

  const [allFolders, allListings] = await Promise.all([
    getAllIndexedFoldersForUser(userKey),
    getAllListingsForUser(userKey),
  ]);

  const candidateMap = new Map<string, DriveFile>();
  for (const entry of allFolders) {
    if (!entry.folder.trashed) {
      candidateMap.set(entry.folder.id, entry.folder);
    }
  }
  for (const listing of allListings) {
    for (const file of listing.files) {
      if (!file.trashed) {
        const existing = candidateMap.get(file.id);
        if (!existing) {
          candidateMap.set(file.id, file);
        } else if (
          (!existing.parents || existing.parents.length === 0) &&
          Array.isArray(file.parents) &&
          file.parents.length > 0
        ) {
          candidateMap.set(file.id, file);
        }
      }
    }
  }

  return Array.from(candidateMap.values())
    .filter((item) => {
      if (q && !item.name.toLowerCase().includes(q)) return false;
      return matchesSearchFilters(item, options);
    })
    .sort((a, b) => a.name.localeCompare(b.name))
    .slice(0, 30);
}

async function getAllListingsForUser(
  userKey: string
): Promise<CachedFolderListing[]> {
  const safeUser = userKey || 'default';

  if (!hasIndexedDB()) {
    return Array.from(memoryFallback.folderListings.values()).filter(
      (l) => l.userKey === safeUser
    );
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_FOLDER_LISTINGS, 'readonly');
    const index = tx.objectStore(STORE_FOLDER_LISTINGS).index('byUser');
    return await idbRequest<CachedFolderListing[]>(index.getAll(safeUser));
  } catch {
    return Array.from(memoryFallback.folderListings.values()).filter(
      (l) => l.userKey === safeUser
    );
  }
}

export async function patchCachedItem(
  userKey: string,
  updatedFile: DriveFile
): Promise<void> {
  const safeUser = userKey || 'default';
  const listings = await getAllListingsForUser(safeUser);
  const modifiedListings: CachedFolderListing[] = [];

  for (const listing of listings) {
    let changed = false;
    const nextFiles = listing.files.map((item) => {
      if (item.id === updatedFile.id) {
        changed = true;
        return updatedFile;
      }
      return item;
    });
    if (changed) {
      modifiedListings.push({
        ...listing,
        files: nextFiles,
        cachedAt: Date.now(),
      });
    }
  }

  const effectiveId = getEffectiveFileId(updatedFile);
  const folderEntry: CachedFolderIndexEntry | null = isFolder(updatedFile)
    ? {
        indexKey: `${safeUser}::${effectiveId}`,
        userKey: safeUser,
        folderId: effectiveId,
        folder: updatedFile,
        cachedAt: Date.now(),
      }
    : null;

  if (!hasIndexedDB()) {
    for (const l of modifiedListings) {
      memoryFallback.folderListings.set(l.cacheKey, l);
    }
    if (folderEntry) {
      memoryFallback.folderIndex.set(folderEntry.indexKey, folderEntry);
    }
    return;
  }

  try {
    const db = await openDatabase();
    const stores = folderEntry
      ? [STORE_FOLDER_LISTINGS, STORE_FOLDER_INDEX]
      : [STORE_FOLDER_LISTINGS];
    const tx = db.transaction(stores, 'readwrite');
    const listingStore = tx.objectStore(STORE_FOLDER_LISTINGS);
    for (const l of modifiedListings) {
      listingStore.put(l);
    }
    if (folderEntry) {
      tx.objectStore(STORE_FOLDER_INDEX).put(folderEntry);
    }
    await idbTransactionDone(tx);
  } catch {
    for (const l of modifiedListings) {
      memoryFallback.folderListings.set(l.cacheKey, l);
    }
    if (folderEntry) {
      memoryFallback.folderIndex.set(folderEntry.indexKey, folderEntry);
    }
  }
}

export async function removeCachedItem(
  userKey: string,
  fileId: string
): Promise<void> {
  const safeUser = userKey || 'default';
  const listings = await getAllListingsForUser(safeUser);
  const modifiedListings: CachedFolderListing[] = [];

  for (const listing of listings) {
    const nextFiles = listing.files.filter(
      (item) => item.id !== fileId && getEffectiveFileId(item) !== fileId
    );
    if (nextFiles.length !== listing.files.length) {
      modifiedListings.push({
        ...listing,
        files: nextFiles,
        cachedAt: Date.now(),
      });
    }
  }

  const folderIndexKey = `${safeUser}::${fileId}`;
  const listingCacheKey = buildFolderCacheKey(safeUser, fileId);

  if (!hasIndexedDB()) {
    for (const l of modifiedListings) {
      memoryFallback.folderListings.set(l.cacheKey, l);
    }
    memoryFallback.folderIndex.delete(folderIndexKey);
    memoryFallback.folderListings.delete(listingCacheKey);
    return;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(
      [STORE_FOLDER_LISTINGS, STORE_FOLDER_INDEX],
      'readwrite'
    );
    const listingStore = tx.objectStore(STORE_FOLDER_LISTINGS);
    for (const l of modifiedListings) {
      listingStore.put(l);
    }
    listingStore.delete(listingCacheKey);
    tx.objectStore(STORE_FOLDER_INDEX).delete(folderIndexKey);
    await idbTransactionDone(tx);
  } catch {
    for (const l of modifiedListings) {
      memoryFallback.folderListings.set(l.cacheKey, l);
    }
    memoryFallback.folderIndex.delete(folderIndexKey);
    memoryFallback.folderListings.delete(listingCacheKey);
  }
}

export async function saveTagSnapshotCache(
  userKey: string,
  labels: FolderLabel[],
  taggedFolders: Record<string, TaggedFolderEntry>
): Promise<void> {
  const safeUser = userKey || 'default';
  const snapshot: CachedTagSnapshot = {
    userKey: safeUser,
    labels,
    taggedFolders,
    updatedAt: Date.now(),
  };

  if (!hasIndexedDB()) {
    memoryFallback.tagSnapshots.set(safeUser, snapshot);
    return;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_TAG_SNAPSHOTS, 'readwrite');
    tx.objectStore(STORE_TAG_SNAPSHOTS).put(snapshot);
    await idbTransactionDone(tx);
  } catch {
    memoryFallback.tagSnapshots.set(safeUser, snapshot);
  }
}

export async function getTagSnapshotCache(
  userKey: string
): Promise<CachedTagSnapshot | null> {
  const safeUser = userKey || 'default';

  if (!hasIndexedDB()) {
    return memoryFallback.tagSnapshots.get(safeUser) || null;
  }

  try {
    const db = await openDatabase();
    const tx = db.transaction(STORE_TAG_SNAPSHOTS, 'readonly');
    const result = await idbRequest<CachedTagSnapshot | undefined>(
      tx.objectStore(STORE_TAG_SNAPSHOTS).get(safeUser)
    );
    return result || memoryFallback.tagSnapshots.get(safeUser) || null;
  } catch {
    return memoryFallback.tagSnapshots.get(safeUser) || null;
  }
}

export async function getDriveCacheSnapshotForSuggestions(
  userKey: string
): Promise<{
  listings: CachedFolderListing[];
  indexedFolders: CachedFolderIndexEntry[];
}> {
  const safeUser = userKey || 'default';
  const [listings, indexedFolders] = await Promise.all([
    getAllListingsForUser(safeUser),
    getAllIndexedFoldersForUser(safeUser),
  ]);
  return { listings, indexedFolders };
}

export async function getDriveCacheStats(
  userKey: string
): Promise<DriveCacheStats> {
  const safeUser = userKey || 'default';
  const [listings, folders, drivesEntry] = await Promise.all([
    getAllListingsForUser(safeUser),
    getAllIndexedFoldersForUser(safeUser),
    getSharedDrivesCache(safeUser),
  ]);

  let lastSyncedAt: number | null = null;
  for (const l of listings) {
    if (lastSyncedAt === null || l.cachedAt > lastSyncedAt) {
      lastSyncedAt = l.cachedAt;
    }
  }
  if (drivesEntry && (lastSyncedAt === null || drivesEntry.cachedAt > lastSyncedAt)) {
    lastSyncedAt = drivesEntry.cachedAt;
  }

  return {
    cachedListingCount: listings.length,
    cachedFolderCount: folders.length,
    sharedDrivesCount: drivesEntry?.drives.length || 0,
    lastSyncedAt,
  };
}

export async function clearDriveCacheForUser(userKey: string): Promise<void> {
  const safeUser = userKey || 'default';
  const [listings, folders] = await Promise.all([
    getAllListingsForUser(safeUser),
    getAllIndexedFoldersForUser(safeUser),
  ]);

  for (const l of listings) {
    memoryFallback.folderListings.delete(l.cacheKey);
  }
  for (const f of folders) {
    memoryFallback.folderIndex.delete(f.indexKey);
  }
  memoryFallback.sharedDrives.delete(safeUser);
  memoryFallback.tagSnapshots.delete(safeUser);

  if (!hasIndexedDB()) return;

  try {
    const db = await openDatabase();
    const tx = db.transaction(
      [
        STORE_FOLDER_LISTINGS,
        STORE_FOLDER_INDEX,
        STORE_SHARED_DRIVES,
        STORE_TAG_SNAPSHOTS,
      ],
      'readwrite'
    );
    const listingStore = tx.objectStore(STORE_FOLDER_LISTINGS);
    for (const l of listings) {
      listingStore.delete(l.cacheKey);
    }
    const folderStore = tx.objectStore(STORE_FOLDER_INDEX);
    for (const f of folders) {
      folderStore.delete(f.indexKey);
    }
    tx.objectStore(STORE_SHARED_DRIVES).delete(safeUser);
    tx.objectStore(STORE_TAG_SNAPSHOTS).delete(safeUser);
    await idbTransactionDone(tx);
  } catch {
    // Ignore cleanup failures
  }
}
