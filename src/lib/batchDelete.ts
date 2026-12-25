import type { ConfirmationItemMeta, DriveFile } from '../types/drive';
import { formatBytes, isFolder } from './format';

export type BatchDeleteMode = 'trash' | 'permanent';

export interface PartitionDeletableResult {
  deletable: DriveFile[];
  skipped: DriveFile[];
}

export interface BatchDeleteFailure {
  file: DriveFile;
  error: Error;
  message: string;
}

export interface BatchDeleteResult {
  succeeded: DriveFile[];
  failed: BatchDeleteFailure[];
}

export interface BatchDeleteSelectionSummary {
  totalCount: number;
  folderCount: number;
  fileCount: number;
  totalBytes: number;
  summaryLine: string;
  warningNote?: string;
  itemMeta: ConfirmationItemMeta[];
}

export function partitionDeletableFiles(
  files: DriveFile[],
  mode: BatchDeleteMode
): PartitionDeletableResult {
  const deletable: DriveFile[] = [];
  const skipped: DriveFile[] = [];

  for (const file of files) {
    const allowed =
      mode === 'trash'
        ? file.capabilities?.canTrash !== false
        : file.capabilities?.canDelete !== false;
    if (allowed) {
      deletable.push(file);
    } else {
      skipped.push(file);
    }
  }

  return { deletable, skipped };
}

export function summarizeBatchDeleteSelection(
  files: DriveFile[],
  mode: BatchDeleteMode
): BatchDeleteSelectionSummary {
  let folderCount = 0;
  let fileCount = 0;
  let totalBytes = 0;

  const itemMeta: ConfirmationItemMeta[] = files.map((file) => {
    const folder = isFolder(file);
    if (folder) {
      folderCount += 1;
      return {
        name: file.name,
        kind: 'folder',
        sizeLabel: 'Folder',
      };
    }

    fileCount += 1;
    const numericSize = file.size ? Number(file.size) : NaN;
    const hasSize = Number.isFinite(numericSize) && numericSize > 0;
    if (hasSize) {
      totalBytes += numericSize;
    }
    return {
      name: file.name,
      kind: 'file',
      sizeLabel: hasSize ? formatBytes(numericSize) : undefined,
    };
  });

  const summaryParts: string[] = [];
  if (folderCount > 0) {
    summaryParts.push(`${folderCount} folder${folderCount === 1 ? '' : 's'}`);
  }
  if (fileCount > 0) {
    summaryParts.push(`${fileCount} file${fileCount === 1 ? '' : 's'}`);
  }
  if (totalBytes > 0) {
    summaryParts.push(formatBytes(totalBytes));
  }

  let warningNote: string | undefined;
  if (mode === 'permanent') {
    warningNote =
      folderCount > 0
        ? 'Permanent deletion bypasses Trash and immediately removes selected folders and all nested contents. This cannot be undone.'
        : 'Permanent deletion bypasses Trash and cannot be undone.';
  } else if (folderCount > 0) {
    warningNote =
      'Moving folders to Trash also moves all nested files and subfolders inside them. You can restore them later from Trash.';
  }

  return {
    totalCount: files.length,
    folderCount,
    fileCount,
    totalBytes,
    summaryLine: summaryParts.join(' · '),
    warningNote,
    itemMeta,
  };
}

export interface BatchDeleteProgress {
  completed: number;
  total: number;
  currentItemName?: string;
  completedFileId?: string;
  succeededCount?: number;
  failedCount?: number;
}

export interface ExecuteBatchDeleteOptions {
  concurrency?: number;
  onProgress?: (progress: BatchDeleteProgress) => void;
}

export async function executeBatchDelete(
  files: DriveFile[],
  deleteOne: (file: DriveFile) => Promise<void>,
  options: ExecuteBatchDeleteOptions = {}
): Promise<BatchDeleteResult> {
  if (files.length === 0) {
    return { succeeded: [], failed: [] };
  }

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 6, files.length));
  const outcomes: Array<
    | { ok: true; file: DriveFile }
    | { ok: false; failure: BatchDeleteFailure }
  > = new Array(files.length);

  let nextIndex = 0;
  let completed = 0;
  let succeededCount = 0;
  let failedCount = 0;

  const worker = async () => {
    while (true) {
      const currentIdx = nextIndex;
      nextIndex += 1;
      if (currentIdx >= files.length) break;

      const file = files[currentIdx];
      try {
        await deleteOne(file);
        outcomes[currentIdx] = { ok: true, file };
        succeededCount += 1;
      } catch (reason) {
        const error =
          reason instanceof Error
            ? reason
            : new Error(String(reason || 'Delete failed.'));
        outcomes[currentIdx] = {
          ok: false,
          failure: {
            file,
            error,
            message: error.message,
          },
        };
        failedCount += 1;
      } finally {
        completed += 1;
        options.onProgress?.({
          completed,
          total: files.length,
          currentItemName: file.name,
          completedFileId: file.id,
          succeededCount,
          failedCount,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const succeeded: DriveFile[] = [];
  const failed: BatchDeleteFailure[] = [];

  for (const outcome of outcomes) {
    if (!outcome) continue;
    if (outcome.ok) {
      succeeded.push(outcome.file);
    } else {
      failed.push(outcome.failure);
    }
  }

  return { succeeded, failed };
}

export async function executeBatchRestore(
  files: DriveFile[],
  restoreOne: (file: DriveFile) => Promise<void>,
  options: ExecuteBatchDeleteOptions = {}
): Promise<BatchDeleteResult> {
  return executeBatchDelete(files, restoreOne, options);
}

