import {
  AspectRatioOption,
  DriveFile,
  FolderLabel,
  TaggedFolderEntry,
} from '../types/drive';
import { DEFAULT_FOLDER_LABELS, FolderTagStoreState } from './folderTags';
import { getEffectiveFileId, getSafeExternalUrl } from './format';
import {
  clampBitrateMbps,
  clampDimension,
  clampFps,
  ExportContainerFormat,
  RenderCodecId,
  RenderProfile,
} from './renderProfiles';

export const CONFIG_BACKUP_SCHEMA = 'drivecut-studio-config' as const;
export const CONFIG_BACKUP_VERSION = 1 as const;
const MAX_RENDER_PROFILES = 25;
const MAX_FOLDER_LABELS = 100;
const MAX_TAGGED_FOLDERS = 1000;
const MAX_MEDIA_BANK_FILES = 500;
const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_LABEL_COLOR_RE =
  /^(#[0-9A-Fa-f]{3}|#[0-9A-Fa-f]{6}|[a-zA-Z]{3,20})$/;

export interface DriveCutConfigBackup {
  schema: typeof CONFIG_BACKUP_SCHEMA;
  version: typeof CONFIG_BACKUP_VERSION;
  exportedAt: string;
  exportedBy?: string;
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
  renderProfiles: RenderProfile[];
}

export type ConfigBackupRestoreMode = 'merge' | 'replace';

export interface ConfigBackupSummary {
  labelsCount: number;
  taggedFoldersCount: number;
  mediaBankCount: number;
  renderProfilesCount: number;
}

function isSafeObjectKey(key: string): boolean {
  return key.length > 0 && key.length <= 256 && !FORBIDDEN_OBJECT_KEYS.has(key);
}

function isValidAspectRatio(value: unknown): value is AspectRatioOption {
  return value === '16:9' || value === '9:16' || value === '1:1';
}

function isValidCodec(value: unknown): value is RenderCodecId {
  return value === 'auto' || value === 'vp9' || value === 'vp8' || value === 'h264';
}

function isValidExportFormat(value: unknown): value is ExportContainerFormat {
  return value === 'webm' || value === 'mp4';
}

function isValidTaggedSection(
  value: unknown
): value is TaggedFolderEntry['section'] {
  return (
    value === 'my-drive' ||
    value === 'shared-with-me' ||
    value === 'shared-drives'
  );
}

function sanitizeLabels(rawLabels: unknown): FolderLabel[] {
  if (!Array.isArray(rawLabels)) return [];
  const seen = new Set<string>();
  const out: FolderLabel[] = [];
  for (const item of rawLabels) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
    const rawColor = typeof obj.color === 'string' ? obj.color.trim() : '';
    const color = SAFE_LABEL_COLOR_RE.test(rawColor) ? rawColor : '#2563EB';
    if (!id || !isSafeObjectKey(id) || !name || !rawColor || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name, color });
    if (out.length >= MAX_FOLDER_LABELS) break;
  }
  return out;
}

function sanitizeTaggedFolders(
  rawTagged: unknown
): Record<string, TaggedFolderEntry> {
  if (!rawTagged || typeof rawTagged !== 'object' || Array.isArray(rawTagged)) {
    return {};
  }
  const out: Record<string, TaggedFolderEntry> = Object.create(null);
  let count = 0;
  for (const [key, val] of Object.entries(rawTagged as Record<string, unknown>)) {
    if (!isSafeObjectKey(key)) continue;
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue;
    const obj = val as Record<string, unknown>;
    const folderId =
      typeof obj.folderId === 'string' && obj.folderId.trim()
        ? obj.folderId.trim().slice(0, 200)
        : key.trim().slice(0, 200);
    const folderName =
      typeof obj.folderName === 'string' ? obj.folderName.trim().slice(0, 200) : '';
    if (!isSafeObjectKey(folderId) || !folderName || !Array.isArray(obj.labelIds)) continue;
    const labelIds = Array.from(
      new Set(
        obj.labelIds
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          .map((id) => id.trim().slice(0, 80))
      )
    ).slice(0, 50);
    if (labelIds.length === 0) continue;
    out[folderId] = {
      folderId,
      folderName,
      ...(typeof obj.driveId === 'string' && obj.driveId.trim()
        ? { driveId: obj.driveId.trim().slice(0, 200) }
        : {}),
      section: isValidTaggedSection(obj.section) ? obj.section : 'my-drive',
      labelIds,
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
          ? obj.updatedAt
          : Date.now(),
    };
    count += 1;
    if (count >= MAX_TAGGED_FOLDERS) break;
  }
  return { ...out };
}

function sanitizeMediaBankFiles(rawFiles: unknown): DriveFile[] {
  if (!Array.isArray(rawFiles)) return [];
  const seen = new Set<string>();
  const out: DriveFile[] = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Partial<DriveFile>;
    if (
      typeof obj.id !== 'string' ||
      !obj.id.trim() ||
      typeof obj.name !== 'string' ||
      !obj.name.trim() ||
      typeof obj.mimeType !== 'string' ||
      !obj.mimeType.trim()
    ) {
      continue;
    }
    const cleanFile: DriveFile = {
      id: obj.id.trim().slice(0, 256),
      name: obj.name.trim().slice(0, 256),
      mimeType: obj.mimeType.trim().slice(0, 128),
    };
    if (typeof obj.size === 'string' && obj.size.trim()) {
      cleanFile.size = obj.size.trim().slice(0, 32);
    }
    if (typeof obj.modifiedTime === 'string' && obj.modifiedTime.trim()) {
      cleanFile.modifiedTime = obj.modifiedTime.trim().slice(0, 64);
    }
    if (typeof obj.createdTime === 'string' && obj.createdTime.trim()) {
      cleanFile.createdTime = obj.createdTime.trim().slice(0, 64);
    }
    if (Array.isArray(obj.parents)) {
      cleanFile.parents = obj.parents
        .filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
        .map((p) => p.trim().slice(0, 256))
        .slice(0, 20);
    }
    if (typeof obj.shared === 'boolean') cleanFile.shared = obj.shared;
    if (typeof obj.starred === 'boolean') cleanFile.starred = obj.starred;
    if (typeof obj.trashed === 'boolean') cleanFile.trashed = obj.trashed;
    if (typeof obj.driveId === 'string' && obj.driveId.trim()) {
      cleanFile.driveId = obj.driveId.trim().slice(0, 256);
    }
    if (typeof obj.md5Checksum === 'string' && obj.md5Checksum.trim()) {
      cleanFile.md5Checksum = obj.md5Checksum.trim().slice(0, 128);
    }
    if (typeof obj.sha256Checksum === 'string' && obj.sha256Checksum.trim()) {
      cleanFile.sha256Checksum = obj.sha256Checksum.trim().slice(0, 128);
    }
    const safeThumb = getSafeExternalUrl(obj.thumbnailLink);
    if (safeThumb) cleanFile.thumbnailLink = safeThumb;
    const safeIcon = getSafeExternalUrl(obj.iconLink);
    if (safeIcon) cleanFile.iconLink = safeIcon;
    const safeWebView = getSafeExternalUrl(obj.webViewLink);
    if (safeWebView) cleanFile.webViewLink = safeWebView;
    if (
      obj.shortcutDetails &&
      typeof obj.shortcutDetails.targetId === 'string' &&
      obj.shortcutDetails.targetId.trim() &&
      typeof obj.shortcutDetails.targetMimeType === 'string' &&
      obj.shortcutDetails.targetMimeType.trim()
    ) {
      cleanFile.shortcutDetails = {
        targetId: obj.shortcutDetails.targetId.trim().slice(0, 256),
        targetMimeType: obj.shortcutDetails.targetMimeType.trim().slice(0, 128),
      };
    }
    if (obj.videoMediaMetadata && typeof obj.videoMediaMetadata === 'object') {
      cleanFile.videoMediaMetadata = {
        width:
          typeof obj.videoMediaMetadata.width === 'number' &&
          Number.isFinite(obj.videoMediaMetadata.width)
            ? obj.videoMediaMetadata.width
            : undefined,
        height:
          typeof obj.videoMediaMetadata.height === 'number' &&
          Number.isFinite(obj.videoMediaMetadata.height)
            ? obj.videoMediaMetadata.height
            : undefined,
        durationMillis:
          typeof obj.videoMediaMetadata.durationMillis === 'string'
            ? obj.videoMediaMetadata.durationMillis.slice(0, 32)
            : undefined,
      };
    }
    if (obj.imageMediaMetadata && typeof obj.imageMediaMetadata === 'object') {
      cleanFile.imageMediaMetadata = {
        width:
          typeof obj.imageMediaMetadata.width === 'number' &&
          Number.isFinite(obj.imageMediaMetadata.width)
            ? obj.imageMediaMetadata.width
            : undefined,
        height:
          typeof obj.imageMediaMetadata.height === 'number' &&
          Number.isFinite(obj.imageMediaMetadata.height)
            ? obj.imageMediaMetadata.height
            : undefined,
      };
    }

    const effectiveId = getEffectiveFileId(cleanFile);
    if (seen.has(effectiveId)) continue;
    seen.add(effectiveId);
    out.push(cleanFile);
    if (out.length >= MAX_MEDIA_BANK_FILES) break;
  }
  return out;
}

function sanitizeRenderProfiles(rawProfiles: unknown): RenderProfile[] {
  if (!Array.isArray(rawProfiles)) return [];
  const seenIds = new Set<string>();
  const out: RenderProfile[] = [];
  for (const item of rawProfiles) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 80) : '';
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 80) : '';
    if (!id || !isSafeObjectKey(id) || !name || seenIds.has(id)) continue;
    seenIds.add(id);
    out.push({
      id,
      name,
      aspectRatio: isValidAspectRatio(obj.aspectRatio) ? obj.aspectRatio : '16:9',
      width: clampDimension(Number(obj.width), 1280),
      height: clampDimension(Number(obj.height), 720),
      bitrateMbps: clampBitrateMbps(Number(obj.bitrateMbps), 4),
      fps: clampFps(Number(obj.fps), 30),
      codec: isValidCodec(obj.codec) ? obj.codec : 'auto',
      ...(isValidExportFormat(obj.exportFormat)
        ? { exportFormat: obj.exportFormat }
        : {}),
      updatedAt:
        typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
          ? obj.updatedAt
          : Date.now(),
    });
    if (out.length >= MAX_RENDER_PROFILES) break;
  }
  return out;
}

export function buildConfigBackup(input: {
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
  renderProfiles: RenderProfile[];
  exportedBy?: string;
  exportedAt?: string;
}): DriveCutConfigBackup {
  const labels = sanitizeLabels(input.folderTags.labels);
  const taggedFolders = sanitizeTaggedFolders(input.folderTags.taggedFolders);
  const mediaBankFiles = sanitizeMediaBankFiles(input.mediaBankFiles);
  const renderProfiles = sanitizeRenderProfiles(input.renderProfiles);

  return {
    schema: CONFIG_BACKUP_SCHEMA,
    version: CONFIG_BACKUP_VERSION,
    exportedAt: input.exportedAt || new Date().toISOString(),
    ...(input.exportedBy?.trim() ? { exportedBy: input.exportedBy.trim() } : {}),
    folderTags: {
      labels: labels.length > 0 ? labels : DEFAULT_FOLDER_LABELS.map((l) => ({ ...l })),
      taggedFolders,
    },
    mediaBankFiles,
    renderProfiles,
  };
}

export function serializeConfigBackup(backup: DriveCutConfigBackup): string {
  return JSON.stringify(backup, null, 2);
}

export function formatConfigBackupFilename(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `drivecut-config-${year}-${month}-${day}.json`;
}

export function getConfigBackupSummary(backup: {
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
  renderProfiles: RenderProfile[];
}): ConfigBackupSummary {
  return {
    labelsCount: backup.folderTags.labels.length,
    taggedFoldersCount: Object.keys(backup.folderTags.taggedFolders).length,
    mediaBankCount: backup.mediaBankFiles.length,
    renderProfilesCount: backup.renderProfiles.length,
  };
}

export function parseConfigBackup(raw: string | unknown): DriveCutConfigBackup {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      throw new Error('The selected JSON file is empty.');
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON syntax. Please choose a valid DriveCut configuration file.');
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Configuration file must contain a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schema !== undefined && obj.schema !== CONFIG_BACKUP_SCHEMA) {
    throw new Error(
      `Unsupported configuration schema "${String(obj.schema)}". Expected "${CONFIG_BACKUP_SCHEMA}".`
    );
  }
  if (obj.version !== undefined && obj.version !== CONFIG_BACKUP_VERSION) {
    throw new Error(
      `Unsupported configuration version "${String(obj.version)}".`
    );
  }

  const hasAnySection =
    obj.folderTags !== undefined ||
    obj.mediaBankFiles !== undefined ||
    obj.renderProfiles !== undefined;
  if (!hasAnySection) {
    throw new Error(
      'JSON object does not contain DriveCut folder labels, Media Bank contents, or render profiles.'
    );
  }

  const rawFolderTags =
    obj.folderTags && typeof obj.folderTags === 'object'
      ? (obj.folderTags as Partial<FolderTagStoreState>)
      : undefined;

  const labels = sanitizeLabels(rawFolderTags?.labels);
  const taggedFolders = sanitizeTaggedFolders(rawFolderTags?.taggedFolders);
  const mediaBankFiles = sanitizeMediaBankFiles(obj.mediaBankFiles);
  const renderProfiles = sanitizeRenderProfiles(obj.renderProfiles);

  return {
    schema: CONFIG_BACKUP_SCHEMA,
    version: CONFIG_BACKUP_VERSION,
    exportedAt:
      typeof obj.exportedAt === 'string' && !Number.isNaN(Date.parse(obj.exportedAt))
        ? obj.exportedAt
        : new Date().toISOString(),
    ...(typeof obj.exportedBy === 'string' && obj.exportedBy.trim()
      ? { exportedBy: obj.exportedBy.trim() }
      : {}),
    folderTags: {
      labels:
        labels.length > 0
          ? labels
          : DEFAULT_FOLDER_LABELS.map((l) => ({ ...l })),
      taggedFolders,
    },
    mediaBankFiles,
    renderProfiles,
  };
}

export function applyConfigBackupRestore(
  current: {
    folderTags: FolderTagStoreState;
    mediaBankFiles: DriveFile[];
    renderProfiles: RenderProfile[];
  },
  backup: DriveCutConfigBackup,
  mode: ConfigBackupRestoreMode
): {
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
  renderProfiles: RenderProfile[];
  summary: ConfigBackupSummary;
} {
  if (mode === 'replace') {
    const nextFolderTags: FolderTagStoreState = {
      labels:
        backup.folderTags.labels.length > 0
          ? backup.folderTags.labels.map((l) => ({ ...l }))
          : DEFAULT_FOLDER_LABELS.map((l) => ({ ...l })),
      taggedFolders: { ...backup.folderTags.taggedFolders },
    };
    const nextMediaBankFiles = backup.mediaBankFiles.map((f) => ({ ...f }));
    const nextRenderProfiles = backup.renderProfiles
      .slice(0, MAX_RENDER_PROFILES)
      .map((p) => ({ ...p }));

    return {
      folderTags: nextFolderTags,
      mediaBankFiles: nextMediaBankFiles,
      renderProfiles: nextRenderProfiles,
      summary: getConfigBackupSummary({
        folderTags: nextFolderTags,
        mediaBankFiles: nextMediaBankFiles,
        renderProfiles: nextRenderProfiles,
      }),
    };
  }

  // Merge mode: combine labels, tagged folders, Media Bank items, and render profiles
  const labelMap = new Map<string, FolderLabel>();
  for (const lbl of current.folderTags.labels) {
    labelMap.set(lbl.id, { ...lbl });
  }
  for (const lbl of backup.folderTags.labels) {
    labelMap.set(lbl.id, { ...lbl });
  }

  const nextTaggedFolders: Record<string, TaggedFolderEntry> = {
    ...current.folderTags.taggedFolders,
  };
  for (const [folderId, incoming] of Object.entries(backup.folderTags.taggedFolders)) {
    const existing = nextTaggedFolders[folderId];
    if (!existing) {
      nextTaggedFolders[folderId] = {
        ...incoming,
        labelIds: [...incoming.labelIds],
      };
    } else {
      const mergedIds = Array.from(
        new Set([...existing.labelIds, ...incoming.labelIds])
      );
      const newer =
        incoming.updatedAt >= existing.updatedAt ? incoming : existing;
      nextTaggedFolders[folderId] = {
        ...newer,
        labelIds: mergedIds,
        updatedAt: Math.max(existing.updatedAt, incoming.updatedAt),
      };
    }
  }

  const mediaMap = new Map<string, DriveFile>();
  for (const file of current.mediaBankFiles) {
    mediaMap.set(getEffectiveFileId(file), { ...file });
  }
  for (const file of backup.mediaBankFiles) {
    mediaMap.set(getEffectiveFileId(file), { ...file });
  }

  const profileById = new Map<string, RenderProfile>();
  const profileIdByName = new Map<string, string>();
  for (const profile of current.renderProfiles) {
    profileById.set(profile.id, { ...profile });
    profileIdByName.set(profile.name.trim().toLowerCase(), profile.id);
  }
  for (const incoming of backup.renderProfiles) {
    const normName = incoming.name.trim().toLowerCase();
    const existingIdForName = profileIdByName.get(normName);
    const matchedId = profileById.has(incoming.id)
      ? incoming.id
      : existingIdForName;

    if (matchedId) {
      const existing = profileById.get(matchedId)!;
      if (incoming.updatedAt >= existing.updatedAt) {
        profileById.set(matchedId, { ...incoming, id: matchedId });
      }
    } else {
      profileById.set(incoming.id, { ...incoming });
      profileIdByName.set(normName, incoming.id);
    }
  }

  const nextRenderProfiles = Array.from(profileById.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_RENDER_PROFILES);

  const nextFolderTags: FolderTagStoreState = {
    labels: Array.from(labelMap.values()),
    taggedFolders: nextTaggedFolders,
  };
  const nextMediaBankFiles = Array.from(mediaMap.values());

  return {
    folderTags: nextFolderTags,
    mediaBankFiles: nextMediaBankFiles,
    renderProfiles: nextRenderProfiles,
    summary: getConfigBackupSummary({
      folderTags: nextFolderTags,
      mediaBankFiles: nextMediaBankFiles,
      renderProfiles: nextRenderProfiles,
    }),
  };
}
