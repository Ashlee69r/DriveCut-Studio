export type OfflineMutationType = 'star' | 'rename';

export interface OfflineMutationItem {
  id: string;
  type: OfflineMutationType;
  fileId: string;
  fileName: string;
  previousName?: string;
  folderName?: string;
  starred?: boolean;
  isFolder?: boolean;
  updatedAt: number;
}

export type EnqueueOfflineMutationInput = Omit<
  OfflineMutationItem,
  'id' | 'updatedAt'
>;

export interface OfflineSyncBatchResult {
  synced: OfflineMutationItem[];
  failed: Array<{ item: OfflineMutationItem; error: string }>;
  remaining: OfflineMutationItem[];
}

function getQueueStorageKey(userKey: string): string {
  return `drivecut_offline_sync_queue_v1_${userKey || 'default'}`;
}

function getDirtyLabelsStorageKey(userKey: string): string {
  return `drivecut_offline_labels_dirty_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function loadOfflineSyncQueue(userKey: string): OfflineMutationItem[] {
  try {
    const raw = getStorage()?.getItem(getQueueStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is OfflineMutationItem =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.fileId === 'string' &&
        typeof item.fileName === 'string' &&
        (item.type === 'star' || item.type === 'rename')
    );
  } catch {
    return [];
  }
}

export function saveOfflineSyncQueue(
  userKey: string,
  items: OfflineMutationItem[]
): void {
  try {
    getStorage()?.setItem(getQueueStorageKey(userKey), JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function enqueueOfflineMutation(
  userKey: string,
  input: EnqueueOfflineMutationInput
): OfflineMutationItem[] {
  const existing = loadOfflineSyncQueue(userKey);
  const now = Date.now();

  const matchIndex = existing.findIndex(
    (entry) => entry.fileId === input.fileId && entry.type === input.type
  );

  const nextEntry: OfflineMutationItem = {
    id:
      matchIndex >= 0
        ? existing[matchIndex].id
        : `offmut-${now}-${Math.random().toString(36).slice(2, 7)}`,
    type: input.type,
    fileId: input.fileId,
    fileName: input.fileName,
    updatedAt: now,
  };

  if (input.previousName !== undefined) {
    nextEntry.previousName =
      matchIndex >= 0 && existing[matchIndex].previousName !== undefined
        ? existing[matchIndex].previousName
        : input.previousName;
  }
  if (input.folderName !== undefined) {
    nextEntry.folderName = input.folderName;
  }
  if (input.starred !== undefined) {
    nextEntry.starred = input.starred;
  }
  if (input.isFolder !== undefined) {
    nextEntry.isFolder = input.isFolder;
  }

  const next =
    matchIndex >= 0
      ? existing.map((entry, idx) => (idx === matchIndex ? nextEntry : entry))
      : [...existing, nextEntry];

  saveOfflineSyncQueue(userKey, next);
  return next;
}

export function clearOfflineSyncQueue(userKey: string): void {
  saveOfflineSyncQueue(userKey, []);
}

export function isOfflineMetadataDirty(userKey: string): boolean {
  try {
    return getStorage()?.getItem(getDirtyLabelsStorageKey(userKey)) === '1';
  } catch {
    return false;
  }
}

export function setOfflineMetadataDirty(userKey: string, dirty: boolean): void {
  try {
    const key = getDirtyLabelsStorageKey(userKey);
    if (dirty) {
      getStorage()?.setItem(key, '1');
    } else {
      getStorage()?.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function executeOfflineMetadataSync(params: {
  userKey: string;
  applyStar: (fileId: string, starred: boolean) => Promise<void>;
  applyRename: (fileId: string, newName: string) => Promise<void>;
  isNetworkError?: (err: unknown) => boolean;
}): Promise<OfflineSyncBatchResult> {
  const queue = loadOfflineSyncQueue(params.userKey);
  if (queue.length === 0) {
    return { synced: [], failed: [], remaining: [] };
  }

  const synced: OfflineMutationItem[] = [];
  const failed: Array<{ item: OfflineMutationItem; error: string }> = [];
  const remaining: OfflineMutationItem[] = [];

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    try {
      if (item.type === 'star') {
        await params.applyStar(item.fileId, Boolean(item.starred));
      } else if (item.type === 'rename') {
        await params.applyRename(item.fileId, item.fileName);
      }
      synced.push(item);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      if (params.isNetworkError?.(err)) {
        // Connection dropped again; preserve this item and everything after it
        remaining.push(...queue.slice(i));
        failed.push({ item, error: msg });
        break;
      }
      failed.push({ item, error: msg });
      remaining.push(item);
    }
  }

  saveOfflineSyncQueue(params.userKey, remaining);
  return { synced, failed, remaining };
}
