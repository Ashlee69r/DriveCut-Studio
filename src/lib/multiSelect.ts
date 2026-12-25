import { DriveFile, DriveSection } from '../types/drive';
import { isFolder } from './format';

export interface MultiSelectChangeInput {
  orderedIds: string[];
  currentSelected: Set<string>;
  targetId: string;
  anchorId: string | null;
  shiftKey: boolean;
}

export interface MultiSelectChangeResult {
  nextSelected: Set<string>;
  nextAnchorId: string | null;
}

/**
 * Computes the next multi-selection set for checkbox, Ctrl/Cmd+click,
 * Batch Select click, or Shift+click contiguous range selection.
 */
export function computeMultiSelectChange({
  orderedIds,
  currentSelected,
  targetId,
  anchorId,
  shiftKey,
}: MultiSelectChangeInput): MultiSelectChangeResult {
  const nextSelected = new Set(currentSelected);

  if (shiftKey && anchorId) {
    const startIdx = orderedIds.indexOf(anchorId);
    const endIdx = orderedIds.indexOf(targetId);

    if (startIdx !== -1 && endIdx !== -1) {
      const low = Math.min(startIdx, endIdx);
      const high = Math.max(startIdx, endIdx);
      for (let i = low; i <= high; i++) {
        nextSelected.add(orderedIds[i]);
      }
      return {
        nextSelected,
        nextAnchorId: anchorId,
      };
    }
  }

  if (nextSelected.has(targetId)) {
    nextSelected.delete(targetId);
    return {
      nextSelected,
      nextAnchorId: nextSelected.size > 0 ? targetId : null,
    };
  }

  nextSelected.add(targetId);
  return {
    nextSelected,
    nextAnchorId: targetId,
  };
}

export interface BatchStarResolution {
  nextStarred: boolean;
  label: 'Star' | 'Unstar';
  targets: DriveFile[];
}

/**
 * Resolves the target star state for a multi-item selection.
 * If any selected item is unstarred, stars all unstarred items ("Star").
 * If every selected item is already starred, removes the star from all items ("Unstar").
 */
export function resolveBatchStarAction(items: DriveFile[]): BatchStarResolution {
  const unstarred = items.filter((item) => !item.starred);
  if (unstarred.length > 0) {
    return {
      nextStarred: true,
      label: 'Star',
      targets: unstarred,
    };
  }

  return {
    nextStarred: false,
    label: 'Unstar',
    targets: items,
  };
}

/**
 * Returns selected items eligible to be moved into another Drive folder.
 */
export function getMovableSelectedFiles(
  items: DriveFile[],
  section: DriveSection
): DriveFile[] {
  if (section === 'shared-with-me') return [];
  return items.filter((file) => file.capabilities?.canMoveItemWithinDrive !== false);
}

export interface PartitionDuplicatableResult {
  duplicatable: DriveFile[];
  skippedFolders: DriveFile[];
  skippedRestricted: DriveFile[];
}

/**
 * Separates selected items into duplicatable files vs. folders (not supported by Drive files.copy)
 * and files with copy permission disabled.
 */
export function partitionDuplicatableFiles(
  items: DriveFile[]
): PartitionDuplicatableResult {
  const duplicatable: DriveFile[] = [];
  const skippedFolders: DriveFile[] = [];
  const skippedRestricted: DriveFile[] = [];

  for (const item of items) {
    if (isFolder(item)) {
      skippedFolders.push(item);
      continue;
    }
    if (item.capabilities?.canCopy === false) {
      skippedRestricted.push(item);
      continue;
    }
    duplicatable.push(item);
  }

  return { duplicatable, skippedFolders, skippedRestricted };
}

export interface BatchOperationProgress {
  completed: number;
  total: number;
  currentItemName?: string;
}

export interface BatchOperationFailure {
  file: DriveFile;
  error: Error;
  message: string;
}

export interface BatchDuplicateSuccess {
  source: DriveFile;
  duplicated: DriveFile;
}

export interface BatchDuplicateResult {
  succeeded: BatchDuplicateSuccess[];
  failed: BatchOperationFailure[];
}

export interface BatchMoveResult {
  succeeded: DriveFile[];
  failed: BatchOperationFailure[];
}

export interface BatchExecutionOptions {
  concurrency?: number;
  onProgress?: (progress: BatchOperationProgress) => void;
}

/**
 * Duplicates multiple Drive files concurrently with bounded parallelism,
 * isolating individual failures so partial batches still succeed cleanly.
 */
export async function executeBatchDuplicate(
  files: DriveFile[],
  duplicateOne: (file: DriveFile) => Promise<DriveFile>,
  options: BatchExecutionOptions = {}
): Promise<BatchDuplicateResult> {
  if (files.length === 0) {
    return { succeeded: [], failed: [] };
  }

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, files.length));
  const outcomes: Array<
    | { ok: true; source: DriveFile; duplicated: DriveFile }
    | { ok: false; failure: BatchOperationFailure }
  > = new Array(files.length);

  let nextIndex = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= files.length) break;

      const file = files[idx];
      try {
        const duplicated = await duplicateOne(file);
        outcomes[idx] = { ok: true, source: file, duplicated };
      } catch (reason) {
        const error =
          reason instanceof Error
            ? reason
            : new Error(String(reason || 'Duplicate failed.'));
        outcomes[idx] = {
          ok: false,
          failure: {
            file,
            error,
            message: error.message,
          },
        };
      } finally {
        completed += 1;
        options.onProgress?.({
          completed,
          total: files.length,
          currentItemName: file.name,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const succeeded: BatchDuplicateSuccess[] = [];
  const failed: BatchOperationFailure[] = [];

  for (const outcome of outcomes) {
    if (!outcome) continue;
    if (outcome.ok) {
      succeeded.push({ source: outcome.source, duplicated: outcome.duplicated });
    } else {
      failed.push(outcome.failure);
    }
  }

  return { succeeded, failed };
}

/**
 * Moves multiple Drive files/folders concurrently with bounded parallelism,
 * isolating individual failures so partial batches still report accurately.
 */
export async function executeBatchMove(
  files: DriveFile[],
  moveOne: (file: DriveFile) => Promise<void>,
  options: BatchExecutionOptions = {}
): Promise<BatchMoveResult> {
  if (files.length === 0) {
    return { succeeded: [], failed: [] };
  }

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, files.length));
  const outcomes: Array<
    | { ok: true; file: DriveFile }
    | { ok: false; failure: BatchOperationFailure }
  > = new Array(files.length);

  let nextIndex = 0;
  let completed = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex;
      nextIndex += 1;
      if (idx >= files.length) break;

      const file = files[idx];
      try {
        await moveOne(file);
        outcomes[idx] = { ok: true, file };
      } catch (reason) {
        const error =
          reason instanceof Error
            ? reason
            : new Error(String(reason || 'Move failed.'));
        outcomes[idx] = {
          ok: false,
          failure: {
            file,
            error,
            message: error.message,
          },
        };
      } finally {
        completed += 1;
        options.onProgress?.({
          completed,
          total: files.length,
          currentItemName: file.name,
        });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const succeeded: DriveFile[] = [];
  const failed: BatchOperationFailure[] = [];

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

