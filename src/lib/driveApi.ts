import { clearAccessToken, getAccessToken } from './auth';
import {
  DriveFile,
  DrivePermission,
  DrivePermissionRole,
  DrivePermissionType,
  DriveStorageQuota,
  SharedDrive,
} from '../types/drive';
import { FOLDER_MIME, getEffectiveFileId, SHORTCUT_MIME } from './format';
import {
  computeStorageBreakdown,
  StorageCategoryBreakdown,
} from './storageBreakdown';
import {
  CLOUD_SYNC_FILENAME,
  CloudSyncPayload,
  parseCloudSyncPayload,
} from './cloudSync';
import {
  buildDriveSearchQuery,
  escapeDriveQueryLiteral,
  GlobalSearchFilters,
  matchesSearchFilters,
} from './globalSearchFilters';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

const FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,createdTime,parents,shared,sharedWithMeTime,sharingUser(displayName,emailAddress,photoLink),owners(displayName,emailAddress,photoLink,me),thumbnailLink,iconLink,webViewLink,starred,trashed,driveId,md5Checksum,sha256Checksum,capabilities(canEdit,canRename,canDelete,canTrash,canMoveItemWithinDrive,canAddChildren,canDownload,canShare),shortcutDetails(targetId,targetMimeType),videoMediaMetadata(width,height,durationMillis),imageMediaMetadata(width,height)';

export class DriveAuthError extends Error {
  constructor(message = 'Your Google Drive session expired. Please sign in again.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

async function requireToken(): Promise<string> {
  const token = await getAccessToken();
  if (!token) {
    throw new DriveAuthError('Please sign in with Google to access Google Drive.');
  }
  return token;
}

async function driveFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const token = await requireToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (res.status === 401) {
    clearAccessToken();
    throw new DriveAuthError();
  }

  if (!res.ok) {
    let message = `Google Drive request failed (${res.status})`;
    try {
      const errJson = await res.json();
      if (errJson?.error?.message) {
        message = errJson.error.message;
      }
    } catch {
      // ignore json parse errors
    }
    throw new Error(message);
  }

  return res;
}

export interface ListFilesParams {
  query: string;
  orderBy?: string;
  pageSize?: number;
  pageToken?: string;
  driveId?: string;
}

export async function listDriveFiles(params: ListFilesParams): Promise<{
  files: DriveFile[];
  nextPageToken?: string;
}> {
  const searchParams = new URLSearchParams({
    q: params.query,
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    pageSize: String(params.pageSize ?? 100),
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  if (params.orderBy) {
    searchParams.set('orderBy', params.orderBy);
  }
  if (params.pageToken) {
    searchParams.set('pageToken', params.pageToken);
  }
  if (params.driveId) {
    searchParams.set('corpora', 'drive');
    searchParams.set('driveId', params.driveId);
  } else {
    searchParams.set('corpora', 'allDrives');
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?${searchParams.toString()}`);
  const data = await res.json();
  return {
    files: (data.files as DriveFile[]) || [],
    nextPageToken: data.nextPageToken,
  };
}

export async function listSharedDrives(): Promise<SharedDrive[]> {
  const searchParams = new URLSearchParams({
    pageSize: '50',
    fields: 'drives(id,name,themeId,backgroundImageLink)',
  });
  const res = await driveFetch(`${DRIVE_API_BASE}/drives?${searchParams.toString()}`);
  const data = await res.json();
  return (data.drives as SharedDrive[]) || [];
}

export async function getStorageQuota(): Promise<DriveStorageQuota> {
  const res = await driveFetch(`${DRIVE_API_BASE}/about?fields=storageQuota`);
  const data = await res.json();
  return (
    (data.storageQuota as DriveStorageQuota) || {
      usage: '0',
    }
  );
}

export async function getStorageBreakdown(
  maxPages = 5
): Promise<StorageCategoryBreakdown> {
  const collected: Array<Pick<DriveFile, 'mimeType' | 'size'>> = [];
  let pageToken: string | undefined;
  let truncated = false;

  const query = `'me' in owners and trashed = false and mimeType != '${FOLDER_MIME}' and mimeType != '${SHORTCUT_MIME}'`;

  for (let page = 0; page < maxPages; page += 1) {
    const searchParams = new URLSearchParams({
      q: query,
      fields: 'nextPageToken,files(mimeType,size)',
      pageSize: '500',
      corpora: 'user',
    });
    if (pageToken) {
      searchParams.set('pageToken', pageToken);
    }

    const res = await driveFetch(`${DRIVE_API_BASE}/files?${searchParams.toString()}`);
    const data = await res.json();
    const files = (data.files as Array<Pick<DriveFile, 'mimeType' | 'size'>>) || [];
    collected.push(...files);

    pageToken = data.nextPageToken as string | undefined;
    if (!pageToken) {
      break;
    }
    if (page === maxPages - 1 && pageToken) {
      truncated = true;
    }
  }

  return computeStorageBreakdown(collected, truncated);
}

export async function searchDriveGlobal(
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

  const trimmed = searchTerm.trim();
  const hasFilter =
    (options.fileType && options.fileType !== 'all') ||
    Boolean(options.folderId?.trim());

  if (!trimmed && !hasFilter) return [];

  const q = buildDriveSearchQuery(trimmed, options);

  const res = await listDriveFiles({
    query: q,
    orderBy: 'folder,modifiedTime desc',
    pageSize: 30,
    driveId: options.driveId,
  });

  if (!hasFilter) {
    return res.files;
  }

  return res.files.filter((file) =>
    matchesSearchFilters(file, {
      fileType: options.fileType,
      folderId: Array.isArray(file.parents) ? options.folderId : null,
      scope: 'all',
    })
  );
}

export async function listFolders(parentId?: string, driveId?: string): Promise<DriveFile[]> {
  let q = `mimeType = '${FOLDER_MIME}' and trashed = false`;
  if (parentId) {
    q += ` and '${escapeDriveQueryLiteral(parentId)}' in parents`;
  } else if (!driveId) {
    q += ` and ('root' in parents or sharedWithMe = true)`;
  }

  const result = await listDriveFiles({
    query: q,
    orderBy: 'name',
    pageSize: 100,
    driveId,
  });
  return result.files;
}

export async function createFolder(name: string, parentId?: string): Promise<DriveFile> {
  const body: Record<string, unknown> = {
    name: name.trim(),
    mimeType: FOLDER_MIME,
  };
  if (parentId && parentId !== 'root') {
    body.parents = [parentId];
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function createShortcut(
  targetFile: DriveFile,
  parentId?: string,
  customName?: string
): Promise<DriveFile> {
  const body: Record<string, unknown> = {
    name: customName || targetFile.name,
    mimeType: 'application/vnd.google-apps.shortcut',
    shortcutDetails: {
      targetId: getEffectiveFileId(targetFile),
    },
  };
  if (parentId && parentId !== 'root') {
    body.parents = [parentId];
  }

  const res = await driveFetch(`${DRIVE_API_BASE}/files?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

export async function renameFile(fileId: string, newName: string): Promise<DriveFile> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName.trim() }),
    }
  );
  return res.json();
}

export async function duplicateFile(
  file: DriveFile,
  customName?: string
): Promise<DriveFile> {
  const effectiveId = getEffectiveFileId(file);
  const body: Record<string, unknown> = {};
  if (customName && customName.trim()) {
    body.name = customName.trim();
  }
  if (file.parents && file.parents.length > 0) {
    body.parents = file.parents;
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}/copy?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return res.json();
}

export async function moveFile(
  fileId: string,
  newParentId: string,
  previousParentIds: string[] = []
): Promise<DriveFile> {
  const searchParams = new URLSearchParams({
    addParents: newParentId,
    supportsAllDrives: 'true',
    fields: FILE_FIELDS,
  });
  if (previousParentIds.length > 0) {
    searchParams.set('removeParents', previousParentIds.join(','));
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${searchParams.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }
  );
  return res.json();
}

export async function toggleStarFile(fileId: string, starred: boolean): Promise<DriveFile> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred }),
    }
  );
  return res.json();
}

export async function trashFile(fileId: string): Promise<DriveFile> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    }
  );
  return res.json();
}

export async function restoreFromTrash(fileId: string): Promise<DriveFile> {
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: false }),
    }
  );
  return res.json();
}

export async function listTrashedFiles(): Promise<DriveFile[]> {
  const result = await listDriveFiles({
    query: 'trashed = true',
    orderBy: 'modifiedTime desc',
    pageSize: 100,
  });
  return result.files;
}

export async function fetchCloudSyncSnapshot(): Promise<{
  fileId: string;
  payload: CloudSyncPayload;
} | null> {
  const search = await listDriveFiles({
    query: `name = '${CLOUD_SYNC_FILENAME}' and trashed = false`,
    pageSize: 5,
  });
  const target = search.files[0];
  if (!target) return null;

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(target.id)}?alt=media`
  );
  const raw = await res.json().catch(() => null);
  const payload = parseCloudSyncPayload(raw);
  if (!payload) return null;
  return { fileId: target.id, payload };
}

export async function saveCloudSyncSnapshot(
  payload: CloudSyncPayload,
  existingFileId?: string
): Promise<string> {
  const token = await requireToken();
  const contentJson = JSON.stringify(payload);

  if (existingFileId) {
    const res = await fetch(
      `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(existingFileId)}?uploadType=media&fields=id`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: contentJson,
      }
    );
    if (res.status === 401) {
      clearAccessToken();
      throw new DriveAuthError();
    }
    if (res.ok) {
      const json = (await res.json()) as { id?: string };
      return json.id || existingFileId;
    }
  }

  const boundary = `drivecut_sync_${Date.now()}`;
  const metadata = JSON.stringify({
    name: CLOUD_SYNC_FILENAME,
    mimeType: 'application/json',
    parents: ['root'],
    appProperties: { drivecutSync: 'v1' },
  });
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metadata,
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    contentJson,
    `--${boundary}--`,
  ].join('\r\n');

  const createRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (createRes.status === 401) {
    clearAccessToken();
    throw new DriveAuthError();
  }
  if (!createRes.ok) {
    throw new Error(`Cloud sync save failed (${createRes.status})`);
  }
  const created = (await createRes.json()) as { id: string };
  return created.id;
}

export async function deleteFilePermanently(fileId: string): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`, {
    method: 'DELETE',
  });
}

export const permanentlyDeleteFile = deleteFilePermanently;
export const restoreFileFromTrash = restoreFromTrash;

export async function emptyDriveTrash(): Promise<void> {
  await driveFetch(`${DRIVE_API_BASE}/files/trash`, {
    method: 'DELETE',
  });
}

const PERMISSION_FIELDS =
  'id,type,role,emailAddress,domain,displayName,photoLink,allowFileDiscovery,expirationTime,deleted,pendingOwner';

export async function listFilePermissions(fileId: string): Promise<DrivePermission[]> {
  const searchParams = new URLSearchParams({
    supportsAllDrives: 'true',
    fields: `permissions(${PERMISSION_FIELDS})`,
  });
  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?${searchParams.toString()}`
  );
  const data = (await res.json()) as { permissions?: DrivePermission[] };
  return data.permissions || [];
}

export interface CreatePermissionInput {
  type: DrivePermissionType;
  role: Exclude<DrivePermissionRole, 'owner'>;
  emailAddress?: string;
  domain?: string;
  allowFileDiscovery?: boolean;
  sendNotificationEmail?: boolean;
  emailMessage?: string;
}

export async function createFilePermission(
  fileId: string,
  input: CreatePermissionInput
): Promise<DrivePermission> {
  const searchParams = new URLSearchParams({
    supportsAllDrives: 'true',
    fields: PERMISSION_FIELDS,
  });

  if (input.type === 'user' || input.type === 'group') {
    searchParams.set(
      'sendNotificationEmail',
      input.sendNotificationEmail === false ? 'false' : 'true'
    );
    if (input.sendNotificationEmail !== false && input.emailMessage?.trim()) {
      searchParams.set('emailMessage', input.emailMessage.trim());
    }
  }

  const body: Record<string, unknown> = {
    type: input.type,
    role: input.role,
  };
  if (input.emailAddress) body.emailAddress = input.emailAddress.trim();
  if (input.domain) body.domain = input.domain.trim();
  if (typeof input.allowFileDiscovery === 'boolean') {
    body.allowFileDiscovery = input.allowFileDiscovery;
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?${searchParams.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return res.json();
}

export async function updateFilePermission(
  fileId: string,
  permissionId: string,
  input: {
    role: Exclude<DrivePermissionRole, 'owner'>;
    allowFileDiscovery?: boolean;
  }
): Promise<DrivePermission> {
  const searchParams = new URLSearchParams({
    supportsAllDrives: 'true',
    fields: PERMISSION_FIELDS,
  });
  const body: Record<string, unknown> = {
    role: input.role,
  };
  if (typeof input.allowFileDiscovery === 'boolean') {
    body.allowFileDiscovery = input.allowFileDiscovery;
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?${searchParams.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }
  );
  return res.json();
}

export async function deleteFilePermission(
  fileId: string,
  permissionId: string
): Promise<void> {
  await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(permissionId)}?supportsAllDrives=true`,
    {
      method: 'DELETE',
    }
  );
}

// Bounded LRU in-memory cache of media Blob ObjectURLs for fast playback in Media Bank & Video Studio
interface CachedMediaBlobEntry {
  url: string;
  bytes: number;
}

const MAX_MEDIA_BLOB_CACHE_ENTRIES = 64;
const MAX_MEDIA_BLOB_CACHE_BYTES = 512 * 1024 * 1024; // 512 MB cap
const mediaBlobUrlCache = new Map<string, CachedMediaBlobEntry>();
let mediaBlobCacheTotalBytes = 0;

function evictMediaBlobCacheIfNeeded(protectedKey?: string) {
  while (
    mediaBlobUrlCache.size > MAX_MEDIA_BLOB_CACHE_ENTRIES ||
    (mediaBlobCacheTotalBytes > MAX_MEDIA_BLOB_CACHE_BYTES && mediaBlobUrlCache.size > 1)
  ) {
    let evicted = false;
    for (const [key, entry] of mediaBlobUrlCache.entries()) {
      if (key === protectedKey) continue;
      mediaBlobUrlCache.delete(key);
      mediaBlobCacheTotalBytes = Math.max(0, mediaBlobCacheTotalBytes - entry.bytes);
      URL.revokeObjectURL(entry.url);
      evicted = true;
      break;
    }
    if (!evicted) break;
  }
}

export async function fetchMediaBlobUrl(file: DriveFile): Promise<string> {
  const effectiveId = getEffectiveFileId(file);
  const cached = mediaBlobUrlCache.get(effectiveId);
  if (cached) {
    // Refresh LRU recency order
    mediaBlobUrlCache.delete(effectiveId);
    mediaBlobUrlCache.set(effectiveId, cached);
    return cached.url;
  }

  const res = await driveFetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}?alt=media&supportsAllDrives=true`
  );
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const bytes = Math.max(0, blob.size || 0);
  mediaBlobUrlCache.set(effectiveId, { url: objectUrl, bytes });
  mediaBlobCacheTotalBytes += bytes;
  evictMediaBlobCacheIfNeeded(effectiveId);
  return objectUrl;
}

export function getMediaBlobCacheStats(): { entries: number; totalBytes: number } {
  return {
    entries: mediaBlobUrlCache.size,
    totalBytes: mediaBlobCacheTotalBytes,
  };
}

export function revokeCachedMediaUrls() {
  for (const entry of mediaBlobUrlCache.values()) {
    URL.revokeObjectURL(entry.url);
  }
  mediaBlobUrlCache.clear();
  mediaBlobCacheTotalBytes = 0;
}

export interface ResumableUploadControls {
  getSpeedLimitBps: () => number; // 0 = unlimited
  isPaused: () => boolean;
  isCancelled: () => boolean;
  onProgress: (bytesUploaded: number, measuredBytesPerSec: number) => void;
  existingSessionUri?: string;
  onSessionCreated?: (sessionUri: string) => void;
}

function chooseChunkSize(speedLimitBps: number): number {
  const KB256 = 256 * 1024; // Google Drive resumable chunk minimum multiple
  if (speedLimitBps <= 0) return 2 * 1024 * 1024; // 2 MB when unlimited
  if (speedLimitBps <= 512 * 1024) return KB256; // 256 KB
  if (speedLimitBps <= 2 * 1024 * 1024) return 2 * KB256; // 512 KB
  return 4 * KB256; // 1 MB
}

async function interruptibleSleep(
  ms: number,
  isCancelled: () => boolean,
  isPaused: () => boolean
): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < ms) {
    if (isCancelled() || isPaused()) return;
    const step = Math.min(100, ms - (performance.now() - start));
    if (step > 0) {
      await new Promise((resolve) => setTimeout(resolve, step));
    }
  }
}

export async function resumableUploadWithSpeedControl(
  file: File,
  targetFolderId: string | undefined,
  controls: ResumableUploadControls
): Promise<DriveFile> {
  const token = await requireToken();
  const mimeType = file.type || 'application/octet-stream';

  const metadata: Record<string, unknown> = {
    name: file.name,
    mimeType,
  };
  if (targetFolderId && targetFolderId !== 'root') {
    metadata.parents = [targetFolderId];
  }

  let uploadUrl: string | null = controls.existingSessionUri || null;
  let offset = 0;

  // Step 0: If recovering an interrupted session URI, probe Google Drive for last acknowledged byte (308)
  if (uploadUrl && file.size > 0) {
    try {
      const probeRes = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Range': `bytes */${file.size}`,
        },
      });
      if (probeRes.status === 401) {
        clearAccessToken();
        throw new DriveAuthError();
      }
      if (probeRes.status === 200 || probeRes.status === 201) {
        const completed = (await probeRes.json()) as DriveFile;
        controls.onProgress(file.size, 0);
        return completed;
      }
      if (probeRes.status === 308) {
        const rangeHeader = probeRes.headers.get('Range');
        if (rangeHeader) {
          const match = rangeHeader.match(/bytes=0-(\d+)/);
          if (match) {
            offset = Math.min(file.size, Number(match[1]) + 1);
            controls.onProgress(offset, 0);
          }
        }
      } else {
        // Session expired (404/410) or invalid; fall back to creating a fresh session
        uploadUrl = null;
        offset = 0;
      }
    } catch (err) {
      if (err instanceof DriveAuthError) throw err;
      uploadUrl = null;
      offset = 0;
    }
  }

  // Step 1: Initiate resumable upload session if needed
  if (!uploadUrl) {
    const initRes = await fetch(
      `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(file.size),
        },
        body: JSON.stringify(metadata),
      }
    );

    if (initRes.status === 401) {
      clearAccessToken();
      throw new DriveAuthError();
    }
    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(`Failed to start upload (${initRes.status}): ${errText}`);
    }

    uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) {
      throw new Error('Google Drive did not return a resumable upload session URL.');
    }
    controls.onSessionCreated?.(uploadUrl);
  }

  // Handle zero-byte files cleanly
  if (file.size === 0) {
    const emptyRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Length': '0',
      },
    });
    if (!emptyRes.ok) {
      throw new Error(`Upload failed (${emptyRes.status})`);
    }
    controls.onProgress(0, 0);
    return emptyRes.json();
  }

  // Step 2: Upload in paced chunks according to custom speed limit
  while (offset < file.size) {
    if (controls.isCancelled()) {
      throw new Error('Upload cancelled by user.');
    }

    while (controls.isPaused()) {
      if (controls.isCancelled()) {
        throw new Error('Upload cancelled by user.');
      }
      controls.onProgress(offset, 0);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }

    const currentLimitBps = controls.getSpeedLimitBps();
    const chunkSize = chooseChunkSize(currentLimitBps);
    const end = Math.min(offset + chunkSize, file.size);
    const chunk = file.slice(offset, end);
    const chunkBytes = end - offset;

    const chunkStart = performance.now();

    // If a custom speed cap is active and file/chunk is small, pace before finishing
    const res = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Range': `bytes ${offset}-${end - 1}/${file.size}`,
      },
      body: chunk,
    });

    if (res.status === 401) {
      clearAccessToken();
      throw new DriveAuthError();
    }

    if (res.status === 308) {
      // Chunk acknowledged, check Range header to confirm exact byte offset
      const rangeHeader = res.headers.get('Range');
      let acknowledgedEnd = end;
      if (rangeHeader) {
        const match = rangeHeader.match(/bytes=0-(\d+)/);
        if (match) {
          acknowledgedEnd = Number(match[1]) + 1;
        }
      }

      const elapsedMs = Math.max(1, performance.now() - chunkStart);
      const updatedLimitBps = controls.getSpeedLimitBps();
      if (updatedLimitBps > 0) {
        const targetMs = (chunkBytes / updatedLimitBps) * 1000;
        const remainingWaitMs = targetMs - elapsedMs;
        if (remainingWaitMs > 15) {
          const effectiveSpeed = (chunkBytes / (elapsedMs + remainingWaitMs)) * 1000;
          controls.onProgress(acknowledgedEnd, effectiveSpeed);
          await interruptibleSleep(remainingWaitMs, controls.isCancelled, controls.isPaused);
        } else {
          controls.onProgress(acknowledgedEnd, (chunkBytes / elapsedMs) * 1000);
        }
      } else {
        controls.onProgress(acknowledgedEnd, (chunkBytes / elapsedMs) * 1000);
      }

      offset = acknowledgedEnd;
    } else if (res.status === 200 || res.status === 201) {
      // Final chunk uploaded! Still apply pacing delay if throttled so speed limit is respected accurately
      const elapsedMs = Math.max(1, performance.now() - chunkStart);
      const updatedLimitBps = controls.getSpeedLimitBps();
      if (updatedLimitBps > 0) {
        const targetMs = (chunkBytes / updatedLimitBps) * 1000;
        const remainingWaitMs = targetMs - elapsedMs;
        if (remainingWaitMs > 50 && !controls.isCancelled()) {
          const cappedWait = Math.min(remainingWaitMs, 15000);
          controls.onProgress(
            Math.max(offset, Math.round(file.size * 0.96)),
            updatedLimitBps
          );
          await interruptibleSleep(cappedWait, controls.isCancelled, controls.isPaused);
        }
      }
      const createdFile = (await res.json()) as DriveFile;
      controls.onProgress(file.size, (chunkBytes / Math.max(1, performance.now() - chunkStart)) * 1000);
      return createdFile;
    } else {
      const errText = await res.text().catch(() => '');
      throw new Error(`Upload failed at byte ${offset} (${res.status}): ${errText}`);
    }
  }

  throw new Error('Upload loop ended unexpectedly without completion response.');
}
