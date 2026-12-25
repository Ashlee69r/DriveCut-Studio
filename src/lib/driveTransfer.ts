import { DriveFile } from '../types/drive';
import {
  FOLDER_MIME,
  formatBytes,
  getEffectiveFileId,
  getEffectiveMimeType,
  isFolder,
} from './format';
import { escapeDriveQueryLiteral } from './globalSearchFilters';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FILE_FIELDS =
  'id,name,mimeType,size,modifiedTime,createdTime,parents,shared,owners(displayName,emailAddress,me),thumbnailLink,iconLink,webViewLink,starred,trashed,driveId,md5Checksum,sha256Checksum,capabilities(canEdit,canRename,canDelete,canTrash,canMoveItemWithinDrive,canAddChildren,canDownload,canShare),shortcutDetails(targetId,targetMimeType)';

const MAX_RECURSION_DEPTH = 12;
export const RESUMABLE_CHUNK_BYTES = 1024 * 1024; // 1 MB (multiple of 256 KB)
export const STREAMING_CHUNK_BYTES = 2 * 1024 * 1024; // 2 MB bounded window per Range chunk
export const STREAMING_RANGE_THRESHOLD_BYTES = 4 * 1024 * 1024; // Stream files larger than 4 MB via HTTP Range

export type DriveTransferOperation = 'copy' | 'move';
export type DriveTransferConflictPolicy = 'keep-both' | 'skip-existing';

export type DriveTransferTransport =
  | 'same-account-server-copy'
  | 'same-account-move'
  | 'cross-account-stream'
  | 'cross-account-move';

export interface DriveTransferAccountCredentials {
  accountId: string;
  email: string;
  displayName: string;
  accessToken: string;
}

export interface DriveTransferDestinationTarget
  extends DriveTransferAccountCredentials {
  id: string;
  folderId: string;
  folderName: string;
}

export interface DriveTransferPlanDestinationInput {
  id: string;
  accountId: string;
  email: string;
  folderId: string;
  folderName: string;
}

export interface DriveTransferPlanTarget extends DriveTransferPlanDestinationInput {
  transport: DriveTransferTransport;
  isSameAccount: boolean;
}

export interface DriveTransferPlan {
  folderCount: number;
  fileCount: number;
  totalBytes: number;
  isMultiDestination: boolean;
  hasSameAccount: boolean;
  hasCrossAccount: boolean;
  targets: DriveTransferPlanTarget[];
  summaryLine: string;
  warningNote?: string;
}

export interface DriveTransferProgress {
  completedTasks: number;
  totalTasks: number;
  currentItemName: string;
  currentDestinationLabel: string;
  transport: DriveTransferTransport;
  bytesTransferred: number;
}

export interface DriveTransferOutcomeRow {
  itemId: string;
  itemName: string;
  destinationId: string;
  destinationAccountId: string;
  destinationEmail: string;
  destinationFolderId: string;
  destinationFolderName: string;
  transport: DriveTransferTransport;
  status: 'completed' | 'skipped' | 'failed';
  createdFileId?: string;
  bytesTransferred: number;
  message?: string;
}

export interface DriveTransferExecutionResult {
  completed: DriveTransferOutcomeRow[];
  skipped: DriveTransferOutcomeRow[];
  failed: DriveTransferOutcomeRow[];
  sourceTrashedIds: string[];
  totalBytesTransferred: number;
  cancelled: boolean;
}

export interface DriveTransferAdapters {
  listChildren?: (token: string, parentId: string) => Promise<DriveFile[]>;
  createFolder?: (
    token: string,
    name: string,
    parentId: string
  ) => Promise<DriveFile>;
  copySameAccount?: (
    token: string,
    file: DriveFile,
    destFolderId: string
  ) => Promise<DriveFile>;
  moveSameAccount?: (
    token: string,
    file: DriveFile,
    destFolderId: string
  ) => Promise<DriveFile>;
  transferCrossAccount?: (
    sourceToken: string,
    destToken: string,
    file: DriveFile,
    destFolderId: string,
    signal?: AbortSignal
  ) => Promise<{ created: DriveFile; bytesTransferred: number }>;
  trashSourceFile?: (sourceToken: string, fileId: string) => Promise<void>;
}

export interface ExecuteDriveTransferInput {
  source: DriveTransferAccountCredentials;
  destinations: DriveTransferDestinationTarget[];
  items: DriveFile[];
  operation: DriveTransferOperation;
  conflictPolicy?: DriveTransferConflictPolicy;
  signal?: AbortSignal;
  onProgress?: (progress: DriveTransferProgress) => void;
  adapters?: DriveTransferAdapters;
}

export interface GoogleWorkspaceExportSpec {
  exportMimeType: string;
  extension: string;
}

const WORKSPACE_EXPORT_MAP: Record<string, GoogleWorkspaceExportSpec> = {
  'application/vnd.google-apps.document': {
    exportMimeType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extension: '.docx',
  },
  'application/vnd.google-apps.spreadsheet': {
    exportMimeType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extension: '.xlsx',
  },
  'application/vnd.google-apps.presentation': {
    exportMimeType:
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extension: '.pptx',
  },
  'application/vnd.google-apps.drawing': {
    exportMimeType: 'image/png',
    extension: '.png',
  },
  'application/vnd.google-apps.script': {
    exportMimeType: 'application/vnd.google-apps.script+json',
    extension: '.json',
  },
};

export function resolveGoogleWorkspaceExportSpec(
  mimeType: string
): GoogleWorkspaceExportSpec | null {
  return WORKSPACE_EXPORT_MAP[mimeType] || null;
}

export function normalizeExportFileName(
  fileName: string,
  spec: GoogleWorkspaceExportSpec
): string {
  if (!spec.extension) return fileName;
  if (fileName.toLowerCase().endsWith(spec.extension.toLowerCase())) {
    return fileName;
  }
  return `${fileName}${spec.extension}`;
}

export function classifyTransferTransport(
  sourceAccountId: string,
  destAccountId: string,
  operation: DriveTransferOperation,
  totalDestinationCount: number
): DriveTransferTransport {
  const isSame = sourceAccountId === destAccountId;
  if (isSame) {
    // Only use instant same-account move when there is a single same-account target;
    // with multiple destinations we copy so source remains available for sibling targets.
    return operation === 'move' && totalDestinationCount <= 1
      ? 'same-account-move'
      : 'same-account-server-copy';
  }
  return operation === 'move' ? 'cross-account-move' : 'cross-account-stream';
}

export function formatTransportLabel(transport: DriveTransferTransport): string {
  switch (transport) {
    case 'same-account-server-copy':
      return 'Server-side Copy';
    case 'same-account-move':
      return 'Instant Move';
    case 'cross-account-stream':
      return 'Cross-account Stream';
    case 'cross-account-move':
      return 'Cross-account Move';
  }
}

export function buildDriveTransferPlan(
  sourceAccountId: string,
  destinations: DriveTransferPlanDestinationInput[],
  items: DriveFile[],
  operation: DriveTransferOperation
): DriveTransferPlan {
  let folderCount = 0;
  let fileCount = 0;
  let totalBytes = 0;

  for (const item of items) {
    if (isFolder(item)) {
      folderCount += 1;
    } else {
      fileCount += 1;
      const sz = Number(item.size || 0);
      if (Number.isFinite(sz) && sz > 0) {
        totalBytes += sz;
      }
    }
  }

  const targets: DriveTransferPlanTarget[] = destinations.map((d) => ({
    ...d,
    isSameAccount: d.accountId === sourceAccountId,
    transport: classifyTransferTransport(
      sourceAccountId,
      d.accountId,
      operation,
      destinations.length
    ),
  }));

  const hasSameAccount = targets.some((t) => t.isSameAccount);
  const hasCrossAccount = targets.some((t) => !t.isSameAccount);
  const isMultiDestination = targets.length > 1;

  const parts: string[] = [];
  if (folderCount > 0) {
    parts.push(`${folderCount} folder${folderCount === 1 ? '' : 's'}`);
  }
  if (fileCount > 0) {
    parts.push(`${fileCount} file${fileCount === 1 ? '' : 's'}`);
  }
  if (totalBytes > 0) {
    parts.push(formatBytes(totalBytes));
  }
  parts.push(`${targets.length} destination${targets.length === 1 ? '' : 's'}`);

  const warnings: string[] = [];
  if (operation === 'move' && hasCrossAccount) {
    warnings.push(
      'Cross-account Move streams files to each destination account and only moves the source item to Trash after every destination succeeds.'
    );
  } else if (operation === 'move' && isMultiDestination) {
    warnings.push(
      'Multi-destination Move copies items to each target folder before moving the original source to Trash.'
    );
  }
  if (folderCount > 0 && hasCrossAccount) {
    warnings.push(
      'Selected folders will be recreated recursively in destination accounts, and Google Docs/Sheets/Slides will be exported as Office/PNG files.'
    );
  }

  return {
    folderCount,
    fileCount,
    totalBytes,
    isMultiDestination,
    hasSameAccount,
    hasCrossAccount,
    targets,
    summaryLine: parts.join(' · '),
    warningNote: warnings.length > 0 ? warnings.join(' ') : undefined,
  };
}

export class AccountDriveError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = status === 401 ? 'DriveAuthError' : 'AccountDriveError';
    this.status = status;
  }
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: { message?: string } };
    if (body?.error?.message) return body.error.message;
  } catch {
    // Ignore non-JSON bodies
  }
  return `${fallback} (HTTP ${res.status})`;
}

async function accountFetch(
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  if (!token) {
    throw new AccountDriveError(
      'Google Drive access token is missing. Reconnect this account to continue.',
      401
    );
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new AccountDriveError(
      'Google Drive session expired for this account. Please reconnect it.',
      401
    );
  }
  return res;
}

export async function listAccountItems(
  token: string,
  parentId = 'root',
  signal?: AbortSignal
): Promise<DriveFile[]> {
  const params = new URLSearchParams({
    q: `'${escapeDriveQueryLiteral(parentId)}' in parents and trashed = false`,
    fields: `nextPageToken,files(${FILE_FIELDS})`,
    orderBy: 'folder,name',
    pageSize: '150',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    corpora: 'allDrives',
  });
  const res = await accountFetch(token, `${DRIVE_API_BASE}/files?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, 'Failed to list Google Drive items'),
      res.status
    );
  }
  const data = (await res.json()) as { files?: DriveFile[] };
  return data.files || [];
}

export async function listAccountFolders(
  token: string,
  parentId = 'root',
  signal?: AbortSignal
): Promise<DriveFile[]> {
  const params = new URLSearchParams({
    q: `'${escapeDriveQueryLiteral(parentId)}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: `files(${FILE_FIELDS})`,
    orderBy: 'name',
    pageSize: '100',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    corpora: 'allDrives',
  });
  const res = await accountFetch(token, `${DRIVE_API_BASE}/files?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, 'Failed to list destination folders'),
      res.status
    );
  }
  const data = (await res.json()) as { files?: DriveFile[] };
  return (data.files || []).filter((item) => isFolder(item));
}

export async function createFolderForAccount(
  token: string,
  name: string,
  parentId = 'root',
  signal?: AbortSignal
): Promise<DriveFile> {
  const res = await accountFetch(
    token,
    `${DRIVE_API_BASE}/files?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: name.trim() || 'Untitled Folder',
        mimeType: FOLDER_MIME,
        parents: [parentId],
      }),
      signal,
    }
  );
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, `Failed to create folder "${name}"`),
      res.status
    );
  }
  return (await res.json()) as DriveFile;
}

export async function copyFileSameAccount(
  token: string,
  file: DriveFile,
  destFolderId: string,
  signal?: AbortSignal
): Promise<DriveFile> {
  const effectiveId = getEffectiveFileId(file);
  const res = await accountFetch(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}/copy?supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: file.name,
        parents: [destFolderId],
      }),
      signal,
    }
  );
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, `Failed to copy "${file.name}"`),
      res.status
    );
  }
  return (await res.json()) as DriveFile;
}

export async function moveFileSameAccount(
  token: string,
  file: DriveFile,
  destFolderId: string,
  signal?: AbortSignal
): Promise<DriveFile> {
  const params = new URLSearchParams({
    addParents: destFolderId,
    supportsAllDrives: 'true',
    fields: FILE_FIELDS,
  });
  const previousParents = (file.parents || []).filter((p) => p !== destFolderId);
  if (previousParents.length > 0) {
    params.set('removeParents', previousParents.join(','));
  }

  const res = await accountFetch(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(file.id)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal,
    }
  );
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, `Failed to move "${file.name}"`),
      res.status
    );
  }
  return (await res.json()) as DriveFile;
}

export async function trashFileForAccount(
  token: string,
  fileId: string,
  signal?: AbortSignal
): Promise<void> {
  const res = await accountFetch(
    token,
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
      signal,
    }
  );
  if (!res.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(res, 'Failed to move source item to Trash'),
      res.status
    );
  }
}

export interface CrossAccountTransferOptions {
  chunkBytes?: number;
  streamingThresholdBytes?: number;
  fetchFn?: typeof fetch;
}

async function accountFetchWithClient(
  fetchFn: typeof fetch,
  token: string,
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  if (!token) {
    throw new AccountDriveError(
      'Google Drive access token is missing. Reconnect this account to continue.',
      401
    );
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetchFn(url, { ...init, headers });
  if (res.status === 401) {
    throw new AccountDriveError(
      'Google Drive session expired for this account. Please reconnect it.',
      401
    );
  }
  return res;
}

async function initiateResumableDestinationUpload(
  fetchFn: typeof fetch,
  destToken: string,
  uploadName: string,
  uploadMimeType: string,
  totalSize: number,
  destFolderId: string,
  signal?: AbortSignal
): Promise<string> {
  const initRes = await accountFetchWithClient(
    fetchFn,
    destToken,
    `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&supportsAllDrives=true&fields=${encodeURIComponent(FILE_FIELDS)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': uploadMimeType,
        'X-Upload-Content-Length': String(totalSize),
      },
      body: JSON.stringify({
        name: uploadName,
        mimeType: uploadMimeType,
        parents: [destFolderId],
      }),
      signal,
    }
  );
  if (!initRes.ok) {
    throw new AccountDriveError(
      await parseErrorMessage(initRes, `Failed to start upload for "${uploadName}"`),
      initRes.status
    );
  }
  const uploadUri = initRes.headers.get('Location');
  if (!uploadUri) {
    throw new AccountDriveError(
      `Destination Drive did not return a resumable upload URI for "${uploadName}".`,
      500
    );
  }
  return uploadUri;
}

async function uploadBlobResumably(
  fetchFn: typeof fetch,
  destToken: string,
  uploadUri: string,
  blob: Blob,
  uploadName: string,
  uploadMimeType: string,
  chunkBytes: number,
  startOffset: number,
  signal?: AbortSignal
): Promise<{ created: DriveFile; bytesTransferred: number }> {
  const totalSize = blob.size;
  if (totalSize === 0) {
    const emptyRes = await accountFetchWithClient(fetchFn, destToken, uploadUri, {
      method: 'PUT',
      headers: {
        'Content-Type': uploadMimeType,
        'Content-Length': '0',
      },
      signal,
    });
    if (!emptyRes.ok) {
      throw new AccountDriveError(
        await parseErrorMessage(emptyRes, `Failed to upload empty file "${uploadName}"`),
        emptyRes.status
      );
    }
    const created = (await emptyRes.json()) as DriveFile;
    return { created, bytesTransferred: 0 };
  }

  let offset = startOffset;
  while (offset < totalSize) {
    if (signal?.aborted) {
      throw new DOMException('Transfer cancelled by user', 'AbortError');
    }
    const end = Math.min(offset + chunkBytes, totalSize);
    const chunk = blob.slice(offset, end);
    const putRes = await accountFetchWithClient(fetchFn, destToken, uploadUri, {
      method: 'PUT',
      headers: {
        'Content-Type': uploadMimeType,
        'Content-Range': `bytes ${offset}-${end - 1}/${totalSize}`,
      },
      body: chunk,
      signal,
    });

    if (putRes.status === 200 || putRes.status === 201) {
      const created = (await putRes.json()) as DriveFile;
      return { created, bytesTransferred: totalSize };
    }
    if (putRes.status === 308) {
      const rangeHeader = putRes.headers.get('Range');
      const match = rangeHeader?.match(/bytes=0-(\d+)/);
      offset = match ? Number(match[1]) + 1 : end;
      continue;
    }
    throw new AccountDriveError(
      await parseErrorMessage(putRes, `Upload chunk failed for "${uploadName}"`),
      putRes.status
    );
  }

  throw new AccountDriveError(
    `Resumable transfer ended unexpectedly for "${uploadName}".`,
    500
  );
}

export async function transferFileCrossAccount(
  sourceToken: string,
  destToken: string,
  file: DriveFile,
  destFolderId: string,
  signal?: AbortSignal,
  options?: CrossAccountTransferOptions
): Promise<{ created: DriveFile; bytesTransferred: number }> {
  const fetchFn = options?.fetchFn ?? fetch;
  const effectiveId = getEffectiveFileId(file);
  const effectiveMime = getEffectiveMimeType(file);
  const exportSpec = resolveGoogleWorkspaceExportSpec(effectiveMime);

  const declaredSize = Number(file.size || 0);
  const streamingThreshold =
    options?.streamingThresholdBytes ?? STREAMING_RANGE_THRESHOLD_BYTES;
  const streamingChunkBytes = Math.max(
    256 * 1024,
    options?.chunkBytes ?? STREAMING_CHUNK_BYTES
  );

  // Bounded-memory Range streaming path for large binary files (caps browser RAM to ~1 chunk)
  if (!exportSpec && Number.isFinite(declaredSize) && declaredSize > streamingThreshold) {
    const uploadName = file.name;
    const uploadMimeType = effectiveMime || 'application/octet-stream';
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}?alt=media&supportsAllDrives=true`;

    const uploadUri = await initiateResumableDestinationUpload(
      fetchFn,
      destToken,
      uploadName,
      uploadMimeType,
      declaredSize,
      destFolderId,
      signal
    );

    let offset = 0;
    while (offset < declaredSize) {
      if (signal?.aborted) {
        throw new DOMException('Transfer cancelled by user', 'AbortError');
      }
      const rangeEnd = Math.min(offset + streamingChunkBytes, declaredSize) - 1;
      const rangeRes = await accountFetchWithClient(fetchFn, sourceToken, mediaUrl, {
        headers: {
          Range: `bytes=${offset}-${rangeEnd}`,
        },
        signal,
      });

      if (!rangeRes.ok && rangeRes.status !== 206) {
        throw new AccountDriveError(
          await parseErrorMessage(rangeRes, `Failed to stream chunk of "${file.name}"`),
          rangeRes.status
        );
      }

      // If source ignored Range and sent full 200 OK body, finish gracefully from that Blob
      if (rangeRes.status === 200 && offset === 0) {
        const fullBlob = await rangeRes.blob();
        return uploadBlobResumably(
          fetchFn,
          destToken,
          uploadUri,
          fullBlob,
          uploadName,
          uploadMimeType,
          options?.chunkBytes ?? RESUMABLE_CHUNK_BYTES,
          0,
          signal
        );
      }

      const chunkBlob = await rangeRes.blob();
      if (chunkBlob.size === 0) {
        throw new AccountDriveError(
          `Source Drive returned an empty byte range for "${file.name}" at offset ${offset}.`,
          500
        );
      }

      const chunkEndInclusive = Math.min(declaredSize - 1, offset + chunkBlob.size - 1);
      const putRes = await accountFetchWithClient(fetchFn, destToken, uploadUri, {
        method: 'PUT',
        headers: {
          'Content-Type': uploadMimeType,
          'Content-Range': `bytes ${offset}-${chunkEndInclusive}/${declaredSize}`,
        },
        body: chunkBlob,
        signal,
      });

      if (putRes.status === 200 || putRes.status === 201) {
        const created = (await putRes.json()) as DriveFile;
        return { created, bytesTransferred: declaredSize };
      }
      if (putRes.status === 308) {
        const ackRange = putRes.headers.get('Range');
        const match = ackRange?.match(/bytes=0-(\d+)/);
        offset = match ? Number(match[1]) + 1 : chunkEndInclusive + 1;
        continue;
      }
      throw new AccountDriveError(
        await parseErrorMessage(putRes, `Upload chunk failed for "${uploadName}"`),
        putRes.status
      );
    }

    throw new AccountDriveError(
      `Resumable streaming transfer ended unexpectedly for "${uploadName}".`,
      500
    );
  }

  let blob: Blob;
  let uploadName: string;
  let uploadMimeType: string;

  if (exportSpec) {
    const exportUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}/export?mimeType=${encodeURIComponent(exportSpec.exportMimeType)}&supportsAllDrives=true`;
    const downloadRes = await accountFetchWithClient(fetchFn, sourceToken, exportUrl, {
      signal,
    });
    if (!downloadRes.ok) {
      throw new AccountDriveError(
        await parseErrorMessage(downloadRes, `Failed to export "${file.name}"`),
        downloadRes.status
      );
    }
    blob = await downloadRes.blob();
    uploadName = normalizeExportFileName(file.name, exportSpec);
    uploadMimeType = exportSpec.exportMimeType;
  } else {
    const mediaUrl = `${DRIVE_API_BASE}/files/${encodeURIComponent(effectiveId)}?alt=media&supportsAllDrives=true`;
    const downloadRes = await accountFetchWithClient(fetchFn, sourceToken, mediaUrl, {
      signal,
    });
    if (!downloadRes.ok) {
      throw new AccountDriveError(
        await parseErrorMessage(downloadRes, `Failed to download "${file.name}"`),
        downloadRes.status
      );
    }
    blob = await downloadRes.blob();
    uploadName = file.name;
    uploadMimeType = effectiveMime || blob.type || 'application/octet-stream';
  }

  const uploadUri = await initiateResumableDestinationUpload(
    fetchFn,
    destToken,
    uploadName,
    uploadMimeType,
    blob.size,
    destFolderId,
    signal
  );

  return uploadBlobResumably(
    fetchFn,
    destToken,
    uploadUri,
    blob,
    uploadName,
    uploadMimeType,
    options?.chunkBytes ?? RESUMABLE_CHUNK_BYTES,
    0,
    signal
  );
}

/**
 * Executes a Google Drive-to-Google Drive transfer across:
 * - Same account (instant server-side copy or move, recursive folder cloning)
 * - Different account or multiple accounts simultaneously (streaming download/export + resumable upload)
 *
 * Move mode enforces verify-before-trash: source items are only moved to Trash
 * after every destination succeeds without error.
 */
export async function executeDriveToDriveTransfer(
  input: ExecuteDriveTransferInput
): Promise<DriveTransferExecutionResult> {
  const {
    source,
    destinations,
    items,
    operation,
    conflictPolicy = 'keep-both',
    signal,
    onProgress,
    adapters,
  } = input;

  const listChildrenFn =
    adapters?.listChildren ??
    ((tok: string, parentId: string) => listAccountItems(tok, parentId, signal));
  const createFolderFn =
    adapters?.createFolder ??
    ((tok: string, name: string, parentId: string) =>
      createFolderForAccount(tok, name, parentId, signal));
  const copySameAccountFn =
    adapters?.copySameAccount ??
    ((tok: string, file: DriveFile, destFolderId: string) =>
      copyFileSameAccount(tok, file, destFolderId, signal));
  const moveSameAccountFn =
    adapters?.moveSameAccount ??
    ((tok: string, file: DriveFile, destFolderId: string) =>
      moveFileSameAccount(tok, file, destFolderId, signal));
  const transferCrossAccountFn =
    adapters?.transferCrossAccount ??
    ((srcTok: string, dstTok: string, file: DriveFile, destFolderId: string, sig?: AbortSignal) =>
      transferFileCrossAccount(srcTok, dstTok, file, destFolderId, sig));
  const trashSourceFileFn =
    adapters?.trashSourceFile ??
    ((srcTok: string, fileId: string) => trashFileForAccount(srcTok, fileId, signal));

  const completed: DriveTransferOutcomeRow[] = [];
  const skipped: DriveTransferOutcomeRow[] = [];
  const failed: DriveTransferOutcomeRow[] = [];
  const sourceTrashedIds: string[] = [];
  let totalBytesTransferred = 0;
  let cancelled = false;

  if (items.length === 0 || destinations.length === 0) {
    return {
      completed,
      skipped,
      failed,
      sourceTrashedIds,
      totalBytesTransferred,
      cancelled,
    };
  }

  const totalTasks = items.length * destinations.length;
  let completedTasks = 0;

  const existingNamesCache = new Map<string, Set<string>>();
  const getExistingNames = async (
    dest: DriveTransferDestinationTarget,
    folderId: string
  ): Promise<Set<string>> => {
    const cacheKey = `${dest.accountId}:${folderId}`;
    const cached = existingNamesCache.get(cacheKey);
    if (cached) return cached;
    const children = await listChildrenFn(dest.accessToken, folderId);
    const names = new Set(children.map((c) => c.name.toLowerCase()));
    existingNamesCache.set(cacheKey, names);
    return names;
  };

  const emitProgress = (
    itemName: string,
    dest: DriveTransferDestinationTarget,
    transport: DriveTransferTransport
  ) => {
    onProgress?.({
      completedTasks,
      totalTasks,
      currentItemName: itemName,
      currentDestinationLabel: `${dest.email} / ${dest.folderName}`,
      transport,
      bytesTransferred: totalBytesTransferred,
    });
  };

  const runRecursiveSameAccountCopy = async (
    item: DriveFile,
    dest: DriveTransferDestinationTarget,
    targetParentId: string,
    transport: DriveTransferTransport,
    depth: number
  ): Promise<void> => {
    if (depth > MAX_RECURSION_DEPTH) {
      throw new Error(`Maximum folder depth (${MAX_RECURSION_DEPTH}) exceeded.`);
    }
    if (signal?.aborted) {
      throw new DOMException('Transfer cancelled by user', 'AbortError');
    }

    if (!isFolder(item)) {
      const copied = await copySameAccountFn(source.accessToken, item, targetParentId);
      const bytes = Number(item.size || 0) || 0;
      totalBytesTransferred += bytes;
      completed.push({
        itemId: item.id,
        itemName: item.name,
        destinationId: dest.id,
        destinationAccountId: dest.accountId,
        destinationEmail: dest.email,
        destinationFolderId: targetParentId,
        destinationFolderName: dest.folderName,
        transport,
        status: 'completed',
        createdFileId: copied.id,
        bytesTransferred: bytes,
      });
      return;
    }

    const createdFolder = await createFolderFn(
      source.accessToken,
      item.name,
      targetParentId
    );
    completed.push({
      itemId: item.id,
      itemName: item.name,
      destinationId: dest.id,
      destinationAccountId: dest.accountId,
      destinationEmail: dest.email,
      destinationFolderId: targetParentId,
      destinationFolderName: dest.folderName,
      transport,
      status: 'completed',
      createdFileId: createdFolder.id,
      bytesTransferred: 0,
    });

    const children = await listChildrenFn(source.accessToken, getEffectiveFileId(item));
    for (const child of children) {
      await runRecursiveSameAccountCopy(
        child,
        dest,
        createdFolder.id,
        transport,
        depth + 1
      );
    }
  };

  const runRecursiveCrossAccount = async (
    item: DriveFile,
    dest: DriveTransferDestinationTarget,
    targetParentId: string,
    transport: DriveTransferTransport,
    depth: number
  ): Promise<void> => {
    if (depth > MAX_RECURSION_DEPTH) {
      throw new Error(`Maximum folder depth (${MAX_RECURSION_DEPTH}) exceeded.`);
    }
    if (signal?.aborted) {
      throw new DOMException('Transfer cancelled by user', 'AbortError');
    }

    if (!isFolder(item)) {
      const { created, bytesTransferred } = await transferCrossAccountFn(
        source.accessToken,
        dest.accessToken,
        item,
        targetParentId,
        signal
      );
      totalBytesTransferred += bytesTransferred;
      completed.push({
        itemId: item.id,
        itemName: item.name,
        destinationId: dest.id,
        destinationAccountId: dest.accountId,
        destinationEmail: dest.email,
        destinationFolderId: targetParentId,
        destinationFolderName: dest.folderName,
        transport,
        status: 'completed',
        createdFileId: created.id,
        bytesTransferred,
      });
      return;
    }

    const createdFolder = await createFolderFn(
      dest.accessToken,
      item.name,
      targetParentId
    );
    completed.push({
      itemId: item.id,
      itemName: item.name,
      destinationId: dest.id,
      destinationAccountId: dest.accountId,
      destinationEmail: dest.email,
      destinationFolderId: targetParentId,
      destinationFolderName: dest.folderName,
      transport,
      status: 'completed',
      createdFileId: createdFolder.id,
      bytesTransferred: 0,
    });

    const children = await listChildrenFn(source.accessToken, getEffectiveFileId(item));
    for (const child of children) {
      await runRecursiveCrossAccount(
        child,
        dest,
        createdFolder.id,
        transport,
        depth + 1
      );
    }
  };

  // Process item-by-item across all destinations so fan-out order is predictable
  // and verify-before-trash cleanly evaluates each item once all destinations complete.
  for (const item of items) {
    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    let allDestinationsSucceeded = true;
    let movedInPlaceSameAccount = false;

    for (const dest of destinations) {
      if (signal?.aborted) {
        cancelled = true;
        allDestinationsSucceeded = false;
        break;
      }

      const transport = classifyTransferTransport(
        source.accountId,
        dest.accountId,
        operation,
        destinations.length
      );
      emitProgress(item.name, dest, transport);

      try {
        if (conflictPolicy === 'skip-existing') {
          const existingNames = await getExistingNames(dest, dest.folderId);
          const effectiveMime = getEffectiveMimeType(item);
          const exportSpec =
            dest.accountId !== source.accountId && !isFolder(item)
              ? resolveGoogleWorkspaceExportSpec(effectiveMime)
              : null;
          const expectedName = exportSpec
            ? normalizeExportFileName(item.name, exportSpec)
            : item.name;
          if (existingNames.has(expectedName.toLowerCase())) {
            skipped.push({
              itemId: item.id,
              itemName: item.name,
              destinationId: dest.id,
              destinationAccountId: dest.accountId,
              destinationEmail: dest.email,
              destinationFolderId: dest.folderId,
              destinationFolderName: dest.folderName,
              transport,
              status: 'skipped',
              bytesTransferred: 0,
              message: 'Skipped — file with same name already exists in destination',
            });
            completedTasks += 1;
            emitProgress(item.name, dest, transport);
            continue;
          }
        }

        if (transport === 'same-account-move') {
          const moved = await moveSameAccountFn(
            source.accessToken,
            item,
            dest.folderId
          );
          const bytes = Number(item.size || 0) || 0;
          totalBytesTransferred += bytes;
          movedInPlaceSameAccount = true;
          completed.push({
            itemId: item.id,
            itemName: item.name,
            destinationId: dest.id,
            destinationAccountId: dest.accountId,
            destinationEmail: dest.email,
            destinationFolderId: dest.folderId,
            destinationFolderName: dest.folderName,
            transport,
            status: 'completed',
            createdFileId: moved.id,
            bytesTransferred: bytes,
          });
        } else if (transport === 'same-account-server-copy') {
          await runRecursiveSameAccountCopy(item, dest, dest.folderId, transport, 0);
        } else {
          await runRecursiveCrossAccount(item, dest, dest.folderId, transport, 0);
        }

        const cacheKey = `${dest.accountId}:${dest.folderId}`;
        existingNamesCache.get(cacheKey)?.add(item.name.toLowerCase());
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          cancelled = true;
          allDestinationsSucceeded = false;
          break;
        }
        allDestinationsSucceeded = false;
        failed.push({
          itemId: item.id,
          itemName: item.name,
          destinationId: dest.id,
          destinationAccountId: dest.accountId,
          destinationEmail: dest.email,
          destinationFolderId: dest.folderId,
          destinationFolderName: dest.folderName,
          transport,
          status: 'failed',
          bytesTransferred: 0,
          message: err instanceof Error ? err.message : 'Transfer failed',
        });
      }

      completedTasks += 1;
      emitProgress(item.name, dest, transport);
    }

    if (
      !cancelled &&
      operation === 'move' &&
      allDestinationsSucceeded &&
      !movedInPlaceSameAccount
    ) {
      try {
        await trashSourceFileFn(source.accessToken, item.id);
        sourceTrashedIds.push(item.id);
      } catch {
        // Destination copies succeeded; preserve source silently if trash fails
      }
    }
  }

  return {
    completed,
    skipped,
    failed,
    sourceTrashedIds,
    totalBytesTransferred,
    cancelled,
  };
}
