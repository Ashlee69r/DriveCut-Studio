import { ToastItem } from '../types/drive';
import { formatBytes } from './format';

export interface VideoRenderDestinationFolder {
  id: string;
  name: string;
}

export interface BuildVideoRenderCompleteToastInput {
  fileName: string;
  fileSizeBytes: number;
  presetLabel: string;
  dimensions: string;
  targetFolder?: VideoRenderDestinationFolder | null;
  onViewInFolder: (folder: VideoRenderDestinationFolder) => void;
  onDownload: () => void;
}

export const DEFAULT_RENDER_FOLDER: VideoRenderDestinationFolder = {
  id: 'root',
  name: 'My Drive',
};

export function resolveRenderDestinationFolder(
  preferredFolder?: VideoRenderDestinationFolder | null,
  fallbackFolder?: VideoRenderDestinationFolder | null
): VideoRenderDestinationFolder {
  if (preferredFolder && preferredFolder.id && preferredFolder.name.trim()) {
    return {
      id: preferredFolder.id,
      name: preferredFolder.name.trim(),
    };
  }
  if (fallbackFolder && fallbackFolder.id && fallbackFolder.name.trim()) {
    return {
      id: fallbackFolder.id,
      name: fallbackFolder.name.trim(),
    };
  }
  return DEFAULT_RENDER_FOLDER;
}

/**
 * Builds the success toast configuration emitted when a Video Studio rendering
 * job finishes, providing immediate "View in Folder" and "Download" actions.
 */
export function buildVideoRenderCompleteToast({
  fileName,
  fileSizeBytes,
  presetLabel,
  dimensions,
  targetFolder,
  onViewInFolder,
  onDownload,
}: BuildVideoRenderCompleteToastInput): Omit<ToastItem, 'id'> {
  const resolvedFolder = resolveRenderDestinationFolder(targetFolder);
  const metaParts = [presetLabel, dimensions, formatBytes(fileSizeBytes)].filter(Boolean);

  return {
    variant: 'success',
    title: 'Video render complete',
    description: `${fileName} (${metaParts.join(' · ')}) is ready in ${resolvedFolder.name}.`,
    durationMs: 10000,
    action: {
      label: 'View in Folder',
      onClick: () => onViewInFolder(resolvedFolder),
    },
    secondaryAction: {
      label: 'Download',
      onClick: onDownload,
    },
  };
}

export interface BuildVideoRenderFailedToastInput {
  reason?: string;
  presetLabel?: string;
  exportFormat?: 'mp4' | 'webm';
  onRetry?: () => void;
  onSwitchToWebm?: () => void;
}

/**
 * Builds the error toast configuration emitted when a Video Studio rendering
 * job fails, offering immediate retry and format-fallback recovery actions.
 */
export function buildVideoRenderFailedToast({
  reason,
  presetLabel,
  exportFormat,
  onRetry,
  onSwitchToWebm,
}: BuildVideoRenderFailedToastInput): Omit<ToastItem, 'id'> {
  const cleanReason =
    (reason || '').trim() ||
    'An unexpected error occurred while rendering your video.';
  const contextParts = [
    presetLabel?.trim(),
    exportFormat ? `.${exportFormat}` : undefined,
  ].filter(Boolean);
  const description =
    contextParts.length > 0
      ? `${contextParts.join(' · ')} — ${cleanReason}`
      : cleanReason;

  return {
    variant: 'error',
    title: 'Video render failed',
    description,
    durationMs: 10000,
    action: onRetry
      ? {
          label: 'Retry Render',
          onClick: onRetry,
        }
      : undefined,
    secondaryAction:
      exportFormat === 'mp4' && onSwitchToWebm
        ? {
            label: 'Switch to WebM',
            onClick: onSwitchToWebm,
          }
        : undefined,
  };
}

/**
 * Triggers an immediate browser file download for a rendered video File object.
 */
export function triggerRenderedVideoDownload(file: File): void {
  const tempUrl = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = tempUrl;
  anchor.download = file.name;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(tempUrl), 1500);
}

export interface BatchRenderDownloadToastInput {
  downloadedCount: number;
  failedCount: number;
  totalRequested: number;
  totalBytes: number;
  firstFileName?: string;
  zipFileName?: string;
  errorMessage?: string;
  cancelled?: boolean;
}

/**
 * Builds the toast notification emitted after a batch download of rendered videos finishes.
 */
export function buildBatchRenderDownloadToast({
  downloadedCount,
  failedCount,
  totalRequested,
  totalBytes,
  firstFileName,
  zipFileName,
  errorMessage,
  cancelled = false,
}: BatchRenderDownloadToastInput): Omit<ToastItem, 'id'> | null {
  if (cancelled) {
    return {
      variant: 'info',
      title: 'Batch download stopped',
      description:
        downloadedCount > 0
          ? `Downloaded ${downloadedCount} of ${totalRequested} rendered video${totalRequested === 1 ? '' : 's'} (${formatBytes(totalBytes)}) before cancelling.`
          : 'Bulk ZIP download was cancelled before saving.',
      durationMs: 5000,
    };
  }

  if (downloadedCount === 0 && failedCount === 0 && !errorMessage) {
    return null;
  }

  if ((failedCount > 0 || errorMessage) && downloadedCount === 0) {
    return {
      variant: 'error',
      title: 'Batch download failed',
      description:
        errorMessage?.trim() ||
        `Could not download ${failedCount} selected rendered video${failedCount === 1 ? '' : 's'}.`,
      durationMs: 6000,
    };
  }

  if (failedCount > 0) {
    return {
      variant: 'warning',
      title: 'Batch download partially complete',
      description: `Downloaded ${downloadedCount} rendered video${downloadedCount === 1 ? '' : 's'} (${formatBytes(totalBytes)}); ${failedCount} failed.`,
      durationMs: 6500,
    };
  }

  if (zipFileName) {
    return {
      variant: 'success',
      title: 'Downloaded ZIP archive',
      description: `${zipFileName} (${downloadedCount} video${downloadedCount === 1 ? '' : 's'} · ${formatBytes(totalBytes)}) saved to your local downloads.`,
      durationMs: 5500,
    };
  }

  return {
    variant: 'success',
    title:
      downloadedCount === 1
        ? 'Downloaded rendered video'
        : `Downloaded ${downloadedCount} rendered videos`,
    description:
      downloadedCount === 1 && firstFileName
        ? `${firstFileName} (${formatBytes(totalBytes)}) saved to your local downloads.`
        : `${downloadedCount} files (${formatBytes(totalBytes)}) triggered for local download.`,
    durationMs: 5000,
  };
}

