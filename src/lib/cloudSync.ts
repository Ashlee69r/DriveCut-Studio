import { DriveFile, FolderLabel, TaggedFolderEntry } from '../types/drive';
import { FolderTagStoreState } from './folderTags';
import { RenderProfile } from './renderProfiles';
import {
  mergeVideoExportLogs,
  VideoExportLogEntry,
} from './videoExportLog';
import { StudioProjectDraft } from './studioProjects';
import { SavedDriveSearch } from './savedSearches';
import { AutoTagRule, sanitizeAutoTagRule } from './autoTagRules';

export interface CloudSyncExtras {
  renderProfiles?: RenderProfile[];
  videoExportLog?: VideoExportLogEntry[];
  studioProjects?: StudioProjectDraft[];
  savedSearches?: SavedDriveSearch[];
  autoTagRules?: AutoTagRule[];
}

export interface CloudSyncPayload extends CloudSyncExtras {
  version: 1;
  updatedAt: number;
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
}

export const CLOUD_SYNC_FILENAME = '.drivecut-studio-sync.json';

export function buildCloudSyncPayload(
  folderTags: FolderTagStoreState,
  mediaBankFiles: DriveFile[],
  updatedAt = Date.now(),
  extras?: CloudSyncExtras
): CloudSyncPayload {
  const payload: CloudSyncPayload = {
    version: 1,
    updatedAt,
    folderTags,
    mediaBankFiles,
  };
  if (extras?.renderProfiles) payload.renderProfiles = extras.renderProfiles;
  if (extras?.videoExportLog) payload.videoExportLog = extras.videoExportLog;
  if (extras?.studioProjects) payload.studioProjects = extras.studioProjects;
  if (extras?.savedSearches) payload.savedSearches = extras.savedSearches;
  if (extras?.autoTagRules) payload.autoTagRules = extras.autoTagRules;
  return payload;
}

export function parseCloudSyncPayload(raw: unknown): CloudSyncPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return null;

  const updatedAt =
    typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : 0;

  const rawTags = obj.folderTags as Partial<FolderTagStoreState> | undefined;
  const labels: FolderLabel[] = Array.isArray(rawTags?.labels)
    ? rawTags.labels.filter(
        (l): l is FolderLabel =>
          Boolean(l) &&
          typeof l.id === 'string' &&
          typeof l.name === 'string' &&
          typeof l.color === 'string'
      )
    : [];

  const taggedFolders: Record<string, TaggedFolderEntry> = {};
  if (rawTags?.taggedFolders && typeof rawTags.taggedFolders === 'object') {
    for (const [k, v] of Object.entries(rawTags.taggedFolders)) {
      if (v && typeof v === 'object' && Array.isArray(v.labelIds)) {
        taggedFolders[k] = v;
      }
    }
  }

  const mediaBankFiles = Array.isArray(obj.mediaBankFiles)
    ? (obj.mediaBankFiles as DriveFile[]).filter(
        (f) => Boolean(f) && typeof f.id === 'string' && typeof f.name === 'string'
      )
    : [];

  const payload: CloudSyncPayload = {
    version: 1,
    updatedAt,
    folderTags: { labels, taggedFolders },
    mediaBankFiles,
  };

  if (Array.isArray(obj.renderProfiles)) {
    payload.renderProfiles = (obj.renderProfiles as RenderProfile[]).filter(
      (p) => Boolean(p) && typeof p.id === 'string' && typeof p.name === 'string'
    );
  }

  if (Array.isArray(obj.videoExportLog)) {
    payload.videoExportLog = mergeVideoExportLogs(
      [],
      obj.videoExportLog as VideoExportLogEntry[]
    );
  }

  if (Array.isArray(obj.studioProjects)) {
    payload.studioProjects = (obj.studioProjects as StudioProjectDraft[]).filter(
      (p) =>
        Boolean(p) &&
        typeof p.id === 'string' &&
        typeof p.name === 'string' &&
        Array.isArray(p.clips)
    );
  }

  if (Array.isArray(obj.savedSearches)) {
    payload.savedSearches = (obj.savedSearches as SavedDriveSearch[]).filter(
      (s) => Boolean(s) && typeof s.id === 'string' && typeof s.name === 'string'
    );
  }

  if (Array.isArray(obj.autoTagRules)) {
    payload.autoTagRules = obj.autoTagRules
      .map((r) => sanitizeAutoTagRule(r))
      .filter((r): r is AutoTagRule => r !== null);
  }

  return payload;
}

function mergeByIdWithTimestamp<T extends { id: string; updatedAt?: number; createdAt?: number }>(
  localList: T[] | undefined,
  remoteList: T[] | undefined,
  localUpdatedAt: number,
  remoteUpdatedAt: number
): T[] | undefined {
  if (!localList && !remoteList) return undefined;
  const map = new Map<string, T>();
  for (const item of remoteList ?? []) {
    map.set(item.id, item);
  }
  for (const item of localList ?? []) {
    const existing = map.get(item.id);
    if (!existing) {
      map.set(item.id, item);
    } else {
      const localTs = item.updatedAt ?? item.createdAt ?? localUpdatedAt;
      const remoteTs = existing.updatedAt ?? existing.createdAt ?? remoteUpdatedAt;
      if (localTs >= remoteTs) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values());
}

export function mergeCloudSyncPayloads(
  local: CloudSyncPayload,
  remote: CloudSyncPayload
): CloudSyncPayload {
  const labelsMap = new Map<string, FolderLabel>();
  for (const lbl of remote.folderTags.labels) {
    labelsMap.set(lbl.id, lbl);
  }
  for (const lbl of local.folderTags.labels) {
    if (!labelsMap.has(lbl.id) || local.updatedAt >= remote.updatedAt) {
      labelsMap.set(lbl.id, lbl);
    }
  }

  const taggedFolders: Record<string, TaggedFolderEntry> = {
    ...remote.folderTags.taggedFolders,
  };
  for (const [folderId, localEntry] of Object.entries(
    local.folderTags.taggedFolders
  )) {
    const remoteEntry = taggedFolders[folderId];
    if (!remoteEntry || localEntry.updatedAt >= remoteEntry.updatedAt) {
      taggedFolders[folderId] = localEntry;
    }
  }

  const mediaMap = new Map<string, DriveFile>();
  for (const file of remote.mediaBankFiles) {
    mediaMap.set(file.id, file);
  }
  for (const file of local.mediaBankFiles) {
    mediaMap.set(file.id, file);
  }

  const merged: CloudSyncPayload = {
    version: 1,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt, Date.now()),
    folderTags: {
      labels: Array.from(labelsMap.values()),
      taggedFolders,
    },
    mediaBankFiles: Array.from(mediaMap.values()),
  };

  const mergedProfiles = mergeByIdWithTimestamp(
    local.renderProfiles,
    remote.renderProfiles,
    local.updatedAt,
    remote.updatedAt
  );
  if (mergedProfiles) merged.renderProfiles = mergedProfiles;

  if (local.videoExportLog || remote.videoExportLog) {
    merged.videoExportLog = mergeVideoExportLogs(
      local.videoExportLog ?? [],
      remote.videoExportLog ?? []
    );
  }

  const mergedProjects = mergeByIdWithTimestamp(
    local.studioProjects,
    remote.studioProjects,
    local.updatedAt,
    remote.updatedAt
  );
  if (mergedProjects) merged.studioProjects = mergedProjects;

  const mergedSearches = mergeByIdWithTimestamp(
    local.savedSearches,
    remote.savedSearches,
    local.updatedAt,
    remote.updatedAt
  );
  if (mergedSearches) merged.savedSearches = mergedSearches;

  const mergedRules = mergeByIdWithTimestamp(
    local.autoTagRules,
    remote.autoTagRules,
    local.updatedAt,
    remote.updatedAt
  );
  if (mergedRules) merged.autoTagRules = mergedRules;

  return merged;
}
