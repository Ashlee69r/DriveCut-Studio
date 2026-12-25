import { DriveFile } from '../types/drive';
import {
  formatBytes,
  formatRelativeDate,
  getEffectiveMimeType,
  getFriendlyFileType,
  getMediaKind,
  isFolder,
} from './format';

export interface FilePreviewTooltipData {
  title: string;
  typeLabel: string;
  kind: 'folder' | 'image' | 'video' | 'audio' | 'document';
  dimensions: string | null;
  aspectRatio: string | null;
  duration: string | null;
  fileSize: string | null;
  modifiedLabel: string;
  thumbnailUrl: string | null;
  hasMediaMetadata: boolean;
}

export function formatMediaDimensions(
  width?: number | null,
  height?: number | null
): string | null {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return `${Math.round(width)} × ${Math.round(height)} px`;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function formatAspectRatioLabel(
  width?: number | null,
  height?: number | null
): string | null {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  const w = Math.round(width);
  const h = Math.round(height);
  const divisor = gcd(w, h);
  const rw = w / divisor;
  const rh = h / divisor;
  if (rw <= 32 && rh <= 32) {
    return `${rw}:${rh}`;
  }
  return `${(w / h).toFixed(2)}:1`;
}

export function formatVideoDurationText(
  durationMillis?: string | number | null
): string | null {
  if (durationMillis === undefined || durationMillis === null || durationMillis === '') {
    return null;
  }
  const ms =
    typeof durationMillis === 'string' ? Number(durationMillis) : durationMillis;
  if (!Number.isFinite(ms) || ms <= 0) {
    return null;
  }
  const totalSec = ms / 1000;
  if (totalSec < 1) {
    return `${totalSec.toFixed(1)}s`;
  }
  if (totalSec >= 3600) {
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = Math.round(totalSec % 60);
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  if (totalSec < 60 && Math.abs(totalSec - Math.round(totalSec)) >= 0.05) {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
  }
  const rounded = Math.round(totalSec);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function buildFilePreviewTooltipData(
  file: DriveFile,
  fallbackDimensions?: { width: number; height: number } | null
): FilePreviewTooltipData {
  const folderFlag = isFolder(file);
  const effectiveMime = getEffectiveMimeType(file);
  const mediaKind = getMediaKind(effectiveMime);
  const kind: FilePreviewTooltipData['kind'] = folderFlag
    ? 'folder'
    : mediaKind ?? 'document';

  const rawWidth =
    kind === 'video'
      ? file.videoMediaMetadata?.width ?? fallbackDimensions?.width
      : kind === 'image'
        ? file.imageMediaMetadata?.width ?? fallbackDimensions?.width
        : undefined;
  const rawHeight =
    kind === 'video'
      ? file.videoMediaMetadata?.height ?? fallbackDimensions?.height
      : kind === 'image'
        ? file.imageMediaMetadata?.height ?? fallbackDimensions?.height
        : undefined;

  const dimensions = formatMediaDimensions(rawWidth, rawHeight);
  const aspectRatio = formatAspectRatioLabel(rawWidth, rawHeight);
  const duration =
    kind === 'video'
      ? formatVideoDurationText(file.videoMediaMetadata?.durationMillis)
      : null;

  return {
    title: file.name,
    typeLabel: getFriendlyFileType(effectiveMime),
    kind,
    dimensions,
    aspectRatio,
    duration,
    fileSize: folderFlag ? null : formatBytes(file.size),
    modifiedLabel: formatRelativeDate(file.modifiedTime || file.sharedWithMeTime),
    thumbnailUrl: !folderFlag && file.thumbnailLink ? file.thumbnailLink : null,
    hasMediaMetadata: Boolean(dimensions || duration),
  };
}

export function computeTooltipCoordinates(
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
    width: number;
    height: number;
  },
  viewport: { width: number; height: number },
  tooltipSize: { width: number; height: number } = { width: 256, height: 220 }
): { top: number; left: number } {
  const margin = 12;
  const gap = 8;

  const preferredLeft = anchorRect.left;
  const maxLeft = Math.max(margin, viewport.width - tooltipSize.width - margin);
  const left = Math.max(margin, Math.min(preferredLeft, maxLeft));

  const fitsBelow =
    anchorRect.bottom + gap + tooltipSize.height <= viewport.height - margin;
  const top = fitsBelow
    ? anchorRect.bottom + gap
    : Math.max(margin, anchorRect.top - gap - tooltipSize.height);

  return {
    top: Math.round(top),
    left: Math.round(left),
  };
}
