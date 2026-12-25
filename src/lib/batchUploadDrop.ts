import { DriveFile, UploadTask } from '../types/drive';
import { getEffectiveFileId, isFolder } from './format';

export interface DropFileSystemDirectoryReaderLike {
  readEntries: (
    successCallback: (entries: DropFileSystemEntryLike[]) => void,
    errorCallback?: (error: unknown) => void
  ) => void;
}

export interface DropFileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (
    successCallback: (file: File) => void,
    errorCallback?: (error: unknown) => void
  ) => void;
  createReader?: () => DropFileSystemDirectoryReaderLike;
}

export interface DropDataTransferItemLike {
  kind?: string;
  webkitGetAsEntry?: () => DropFileSystemEntryLike | null;
  getAsFile?: () => File | null;
}

export interface DropDataTransferLike {
  types?: ArrayLike<string> | Iterable<string>;
  items?: ArrayLike<DropDataTransferItemLike>;
  files?: ArrayLike<File>;
}

export interface DroppedUploadItem {
  file: File;
  relativePath: string;
  relativeFolderParts: string[];
}

export interface ResolvedBatchUploadItem {
  file: File;
  targetFolder: { id: string; name: string };
  relativePath: string;
}

export interface EnsureDriveFolderHierarchyOptions {
  createFolderFn: (name: string, parentId?: string) => Promise<DriveFile>;
  existingRootFolders?: DriveFile[];
  listChildFoldersFn?: (parentId: string) => Promise<DriveFile[]>;
  onFolderCreated?: (folder: DriveFile, parentFolder: { id: string; name: string }) => void;
}

export interface EnsureDriveFolderHierarchyResult {
  uploads: ResolvedBatchUploadItem[];
  createdFolders: DriveFile[];
  createdFolderCount: number;
}

export interface FolderUploadBatchMeta {
  isFolderBatch: boolean;
  folderRootName: string;
  uniqueFolderCount: number;
}

export interface FolderUploadGroup {
  kind: 'folder';
  batchId: string;
  rootName: string;
  tasks: UploadTask[];
  totalFiles: number;
  completedFiles: number;
  activeFiles: number;
  pausedFiles: number;
  failedFiles: number;
  totalBytes: number;
  uploadedBytes: number;
  progress: number;
  aggregateSpeedBps: number;
  subfolderCount: number;
  createdFoldersCount: number;
}

export type UploadQueueDisplayItem =
  | FolderUploadGroup
  | { kind: 'file'; task: UploadTask };

export function isFileDragEvent(
  dataTransfer?: Pick<DropDataTransferLike, 'types'> | null
): boolean {
  if (!dataTransfer?.types) return false;
  const types = Array.from(dataTransfer.types);
  return types.includes('Files');
}

export function parseRelativePathParts(
  rawPath: string | undefined | null,
  fallbackFileName: string
): { relativeFolderParts: string[]; relativePath: string } {
  const normalized = (rawPath || '').replace(/\\/g, '/').trim();
  if (!normalized) {
    return {
      relativeFolderParts: [],
      relativePath: fallbackFileName,
    };
  }

  const segments = normalized
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && part !== '.' && part !== '..');

  if (segments.length <= 1) {
    return {
      relativeFolderParts: [],
      relativePath: segments[0] || fallbackFileName,
    };
  }

  return {
    relativeFolderParts: segments.slice(0, -1),
    relativePath: segments.join('/'),
  };
}

function readEntryAsFile(entry: DropFileSystemEntryLike): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!entry.file) {
      reject(new Error(`File entry "${entry.name}" does not implement file()`));
      return;
    }
    entry.file(resolve, reject);
  });
}

async function readAllDirectoryEntries(
  reader: DropFileSystemDirectoryReaderLike
): Promise<DropFileSystemEntryLike[]> {
  const allEntries: DropFileSystemEntryLike[] = [];

  while (true) {
    const batch = await new Promise<DropFileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch || batch.length === 0) {
      break;
    }
    allEntries.push(...batch);
  }

  return allEntries;
}

async function traverseFileSystemEntry(
  entry: DropFileSystemEntryLike,
  parentParts: string[],
  out: DroppedUploadItem[]
): Promise<void> {
  if (entry.isFile) {
    const file = await readEntryAsFile(entry);
    const relativeFolderParts = [...parentParts];
    const relativePath =
      relativeFolderParts.length > 0
        ? `${relativeFolderParts.join('/')}/${file.name}`
        : file.name;
    out.push({
      file,
      relativePath,
      relativeFolderParts,
    });
    return;
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const children = await readAllDirectoryEntries(reader);
    const nextParentParts = entry.name ? [...parentParts, entry.name] : [...parentParts];
    for (const child of children) {
      await traverseFileSystemEntry(child, nextParentParts, out);
    }
  }
}

function buildFallbackItems(
  files: File[],
  itemFallbackFiles: File[]
): DroppedUploadItem[] {
  const source = files.length > 0 ? files : itemFallbackFiles;
  const result: DroppedUploadItem[] = [];

  for (const file of source) {
    const relRaw = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    const { relativeFolderParts, relativePath } = parseRelativePathParts(
      relRaw,
      file.name
    );
    result.push({
      file,
      relativePath,
      relativeFolderParts,
    });
  }

  return result;
}

function deduplicateUploadItems(items: DroppedUploadItem[]): DroppedUploadItem[] {
  const seen = new Set<string>();
  const deduped: DroppedUploadItem[] = [];
  for (const item of items) {
    const key = `${item.relativePath}::${item.file.size}::${item.file.lastModified}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

/**
 * Extracts individual upload items from a drag-and-drop DataTransfer payload.
 * Supports multi-file drops, nested folders via webkitGetAsEntry, and
 * webkitRelativePath fallbacks for environments without FileSystemEntry APIs.
 */
export async function extractDroppedUploadItems(
  dataTransfer?: DropDataTransferLike | null
): Promise<DroppedUploadItem[]> {
  if (!dataTransfer) return [];

  // Snapshot synchronous handles BEFORE awaiting anything (browsers clear DataTransfer after tick).
  const itemsArray = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const snapshotFiles = dataTransfer.files ? Array.from(dataTransfer.files) : [];

  const collectedEntries: DropFileSystemEntryLike[] = [];
  const itemFallbackFiles: File[] = [];

  for (const item of itemsArray) {
    if (item.kind && item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.();
    if (entry) {
      collectedEntries.push(entry);
    } else {
      const f = item.getAsFile?.();
      if (f) itemFallbackFiles.push(f);
    }
  }

  if (collectedEntries.length > 0) {
    const traversed: DroppedUploadItem[] = [];
    for (const entry of collectedEntries) {
      await traverseFileSystemEntry(entry, [], traversed);
    }

    // Also include any trailing itemFallbackFiles if mixed items occurred
    if (itemFallbackFiles.length > 0) {
      traversed.push(...buildFallbackItems(itemFallbackFiles, []));
    }

    return deduplicateUploadItems(traversed);
  }

  return deduplicateUploadItems(buildFallbackItems(snapshotFiles, itemFallbackFiles));
}

/**
 * Extracts DroppedUploadItem entries from a FileList / File array selected via
 * a standard file input or a directory picker (<input webkitdirectory multiple />),
 * automatically preserving nested directory paths carried in webkitRelativePath.
 */
export function extractUploadItemsFromFileList(
  files?: ArrayLike<File> | null
): DroppedUploadItem[] {
  if (!files || files.length === 0) return [];
  return deduplicateUploadItems(buildFallbackItems(Array.from(files), []));
}

/**
 * Computes root folder naming & unique folder count for a batch of upload items.
 */
export function inferFolderUploadBatchMeta(
  items: Array<{ relativePath?: string; relativeFolderParts?: string[] }>
): FolderUploadBatchMeta {
  const topLevelFolders = new Set<string>();
  const uniqueFolderPaths = new Set<string>();

  for (const item of items) {
    const parts =
      item.relativeFolderParts && item.relativeFolderParts.length > 0
        ? item.relativeFolderParts
        : item.relativePath
          ? parseRelativePathParts(item.relativePath, '').relativeFolderParts
          : [];
    if (parts.length === 0) continue;
    topLevelFolders.add(parts[0]);
    for (let i = 0; i < parts.length; i++) {
      uniqueFolderPaths.add(parts.slice(0, i + 1).join('/'));
    }
  }

  if (topLevelFolders.size === 0) {
    return {
      isFolderBatch: false,
      folderRootName: '',
      uniqueFolderCount: 0,
    };
  }

  const folderRootName =
    topLevelFolders.size === 1
      ? Array.from(topLevelFolders)[0]
      : `${topLevelFolders.size} Folders`;

  return {
    isFolderBatch: true,
    folderRootName,
    uniqueFolderCount: uniqueFolderPaths.size,
  };
}

/**
 * Ensures any nested folder paths carried by dropped items exist in Google Drive,
 * deduplicating folder creation calls across sibling/nested files, and returns one
 * individual upload descriptor per file targeted to its resolved Drive folder.
 */
export async function ensureDriveFolderHierarchy(
  items: DroppedUploadItem[],
  rootTarget: { id: string; name: string },
  options: EnsureDriveFolderHierarchyOptions
): Promise<EnsureDriveFolderHierarchyResult> {
  const folderMap = new Map<string, { id: string; name: string }>();
  const inFlight = new Map<string, Promise<{ id: string; name: string }>>();
  const createdFolders: DriveFile[] = [];
  const scannedParentIds = new Set<string>();
  const newlyCreatedFolderIds = new Set<string>();

  const registerExistingChildren = (parentId: string, children: DriveFile[]) => {
    for (const existing of children) {
      if (!isFolder(existing) || existing.trashed) continue;
      if (
        existing.parents &&
        existing.parents.length > 0 &&
        !existing.parents.includes(parentId)
      ) {
        continue;
      }
      const key = `${parentId}::${existing.name.trim()}`;
      if (!folderMap.has(key)) {
        folderMap.set(key, {
          id: getEffectiveFileId(existing),
          name: existing.name,
        });
      }
    }
  };

  if (options.existingRootFolders) {
    registerExistingChildren(rootTarget.id, options.existingRootFolders);
    scannedParentIds.add(rootTarget.id);
  }

  const ensureParentScanned = async (parentId: string) => {
    if (
      !options.listChildFoldersFn ||
      scannedParentIds.has(parentId) ||
      newlyCreatedFolderIds.has(parentId)
    ) {
      return;
    }
    scannedParentIds.add(parentId);
    try {
      const children = await options.listChildFoldersFn(parentId);
      registerExistingChildren(parentId, children);
    } catch {
      // Fall back to folder creation if child lookup is unavailable
    }
  };

  const getOrCreateFolder = async (
    parent: { id: string; name: string },
    folderName: string
  ): Promise<{ id: string; name: string }> => {
    await ensureParentScanned(parent.id);

    const trimmed = folderName.trim() || 'Untitled Folder';
    const cacheKey = `${parent.id}::${trimmed}`;

    const cached = folderMap.get(cacheKey);
    if (cached) return cached;

    const existingPromise = inFlight.get(cacheKey);
    if (existingPromise) return existingPromise;

    const promise = (async () => {
      const created = await options.createFolderFn(trimmed, parent.id);
      const createdId = getEffectiveFileId(created);
      const resolved = {
        id: createdId,
        name: created.name || trimmed,
      };
      newlyCreatedFolderIds.add(createdId);
      folderMap.set(cacheKey, resolved);
      createdFolders.push(created);
      options.onFolderCreated?.(created, parent);
      return resolved;
    })();

    inFlight.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      inFlight.delete(cacheKey);
    }
  };

  const uploads: ResolvedBatchUploadItem[] = [];

  for (const item of items) {
    let currentFolder = rootTarget;
    for (const segment of item.relativeFolderParts) {
      currentFolder = await getOrCreateFolder(currentFolder, segment);
    }
    uploads.push({
      file: item.file,
      targetFolder: currentFolder,
      relativePath: item.relativePath,
    });
  }

  return {
    uploads,
    createdFolders,
    createdFolderCount: createdFolders.length,
  };
}

export function groupUploadTasksForQueue(
  tasks: UploadTask[]
): UploadQueueDisplayItem[] {
  const result: UploadQueueDisplayItem[] = [];
  const folderGroups = new Map<string, FolderUploadGroup>();
  const folderSubPaths = new Map<string, Set<string>>();

  for (const task of tasks) {
    if (!task.folderBatchId) {
      result.push({ kind: 'file', task });
      continue;
    }

    let group = folderGroups.get(task.folderBatchId);
    if (!group) {
      group = {
        kind: 'folder',
        batchId: task.folderBatchId,
        rootName: task.folderRootName || task.targetFolderName || 'Folder Upload',
        tasks: [],
        totalFiles: 0,
        completedFiles: 0,
        activeFiles: 0,
        pausedFiles: 0,
        failedFiles: 0,
        totalBytes: 0,
        uploadedBytes: 0,
        progress: 0,
        aggregateSpeedBps: 0,
        subfolderCount: 0,
        createdFoldersCount: task.createdFoldersCount || 0,
      };
      folderGroups.set(task.folderBatchId, group);
      folderSubPaths.set(task.folderBatchId, new Set<string>());
      result.push(group);
    }

    group.tasks.push(task);
    group.totalFiles += 1;
    group.totalBytes += task.fileSize;
    group.uploadedBytes +=
      task.status === 'completed'
        ? task.fileSize
        : Math.min(task.fileSize, task.bytesUploaded);
    if (task.status === 'completed') group.completedFiles += 1;
    if (task.status === 'uploading' || task.status === 'queued') {
      group.activeFiles += 1;
    }
    if (task.status === 'paused') group.pausedFiles += 1;
    if (task.status === 'error') group.failedFiles += 1;
    if (task.status === 'uploading' && task.measuredBytesPerSec > 0) {
      group.aggregateSpeedBps += task.measuredBytesPerSec;
    }
    if (task.createdFoldersCount && task.createdFoldersCount > group.createdFoldersCount) {
      group.createdFoldersCount = task.createdFoldersCount;
    }

    if (task.relativePath) {
      const { relativeFolderParts } = parseRelativePathParts(
        task.relativePath,
        task.fileName
      );
      const set = folderSubPaths.get(task.folderBatchId)!;
      for (let i = 0; i < relativeFolderParts.length; i++) {
        set.add(relativeFolderParts.slice(0, i + 1).join('/'));
      }
    }
  }

  for (const [batchId, group] of folderGroups.entries()) {
    group.subfolderCount = folderSubPaths.get(batchId)?.size || 0;
    if (group.totalBytes > 0) {
      group.progress = Math.min(
        100,
        Math.max(0, (group.uploadedBytes / group.totalBytes) * 100)
      );
    } else if (group.totalFiles > 0) {
      group.progress = (group.completedFiles / group.totalFiles) * 100;
    }
  }

  return result;
}

export function summarizeBatchUploadDrop(
  uploads: ResolvedBatchUploadItem[],
  createdFolderCount: number,
  rootTargetName: string
): string {
  const fileCount = uploads.length;
  const fileWord = fileCount === 1 ? 'file' : 'files';
  if (createdFolderCount > 0) {
    const folderWord = createdFolderCount === 1 ? 'folder' : 'folders';
    return `Queued ${fileCount} ${fileWord} into ${rootTargetName} (created ${createdFolderCount} ${folderWord}).`;
  }
  return `Queued ${fileCount} ${fileWord} for upload to ${rootTargetName}.`;
}
