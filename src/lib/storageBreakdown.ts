import { DriveFile, DriveStorageQuota } from '../types/drive';
import { FOLDER_MIME, SHORTCUT_MIME } from './format';

export type StorageCategoryId =
  | 'video'
  | 'audio'
  | 'image'
  | 'documents'
  | 'other';

export type StorageVisualizationSliceId = StorageCategoryId | 'free';
export type StorageVisualizationScope = 'used' | 'quota';

export interface StorageCategorySegment {
  id: StorageCategoryId;
  label: string;
  bytes: number;
  fileCount: number;
  percentage: number;
  colorHex: string;
  barClass: string;
  dotClass: string;
}

export interface StorageCategoryBreakdown {
  segments: StorageCategorySegment[];
  totalCategorizedBytes: number;
  scannedFileCount: number;
  truncated: boolean;
}

export interface StoragePieDatum {
  id: StorageVisualizationSliceId;
  name: string;
  value: number;
  fileCount: number;
  percentage: number;
  quotaPercentage: number | null;
  colorHex: string;
  fill: string;
  isFreeSpace?: boolean;
}

export const FREE_SPACE_COLOR_HEX = '#94A3B8';

const CATEGORY_META: Record<
  StorageCategoryId,
  { label: string; colorHex: string; barClass: string; dotClass: string }
> = {
  video: {
    label: 'Video',
    colorHex: '#2563EB',
    barClass: 'bg-blue-600',
    dotClass: 'bg-blue-600',
  },
  audio: {
    label: 'Audio',
    colorHex: '#0891B2',
    barClass: 'bg-cyan-600',
    dotClass: 'bg-cyan-600',
  },
  image: {
    label: 'Images',
    colorHex: '#059669',
    barClass: 'bg-emerald-600',
    dotClass: 'bg-emerald-600',
  },
  documents: {
    label: 'Documents',
    colorHex: '#D97706',
    barClass: 'bg-amber-500',
    dotClass: 'bg-amber-500',
  },
  other: {
    label: 'Other',
    colorHex: '#64748B',
    barClass: 'bg-slate-500',
    dotClass: 'bg-slate-500',
  },
};

const DOCUMENT_MIME_EXACT = new Set([
  'application/pdf',
  'application/msword',
  'application/rtf',
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.spreadsheet',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.form',
  'application/vnd.google-apps.drawing',
]);

const DOCUMENT_MIME_PREFIXES = [
  'text/',
  'application/vnd.ms-',
  'application/vnd.openxmlformats-officedocument.',
  'application/vnd.oasis.opendocument.',
];

export function classifyStorageCategory(mimeType?: string): StorageCategoryId {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  if (
    DOCUMENT_MIME_EXACT.has(mime) ||
    DOCUMENT_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))
  ) {
    return 'documents';
  }
  return 'other';
}

export function formatCategoryPercentage(
  percentage: number,
  bytes?: number,
  decimals = 0
): string {
  if ((bytes !== undefined && bytes <= 0) || !Number.isFinite(percentage) || percentage <= 0) {
    return '0%';
  }
  if (percentage < 1) {
    return '<1%';
  }
  return `${percentage.toFixed(decimals)}%`;
}

export function computeStorageBreakdown(
  files: Array<Pick<DriveFile, 'mimeType' | 'size'>>,
  truncated = false
): StorageCategoryBreakdown {
  const totals: Record<StorageCategoryId, { bytes: number; fileCount: number }> = {
    video: { bytes: 0, fileCount: 0 },
    audio: { bytes: 0, fileCount: 0 },
    image: { bytes: 0, fileCount: 0 },
    documents: { bytes: 0, fileCount: 0 },
    other: { bytes: 0, fileCount: 0 },
  };

  let scannedFileCount = 0;

  for (const file of files) {
    if (file.mimeType === FOLDER_MIME || file.mimeType === SHORTCUT_MIME) {
      continue;
    }
    scannedFileCount += 1;
    const cat = classifyStorageCategory(file.mimeType);
    const parsedBytes = file.size !== undefined ? Number(file.size) : 0;
    const safeBytes = Number.isFinite(parsedBytes) && parsedBytes > 0 ? parsedBytes : 0;
    totals[cat].bytes += safeBytes;
    totals[cat].fileCount += 1;
  }

  const totalCategorizedBytes =
    totals.video.bytes +
    totals.audio.bytes +
    totals.image.bytes +
    totals.documents.bytes +
    totals.other.bytes;

  const order: StorageCategoryId[] = [
    'video',
    'audio',
    'image',
    'documents',
    'other',
  ];
  const segments: StorageCategorySegment[] = order.map((id) => {
    const meta = CATEGORY_META[id];
    const { bytes, fileCount } = totals[id];
    const percentage =
      totalCategorizedBytes > 0 ? (bytes / totalCategorizedBytes) * 100 : 0;

    return {
      id,
      label: meta.label,
      bytes,
      fileCount,
      percentage,
      colorHex: meta.colorHex,
      barClass: meta.barClass,
      dotClass: meta.dotClass,
    };
  });

  return {
    segments,
    totalCategorizedBytes,
    scannedFileCount,
    truncated,
  };
}

export function buildStoragePieChartData(
  breakdown: StorageCategoryBreakdown | null,
  quota?: DriveStorageQuota | null
): StoragePieDatum[] {
  if (!breakdown || breakdown.totalCategorizedBytes <= 0) {
    return [];
  }

  const limitBytes = quota?.limit ? Number(quota.limit) : 0;
  const hasLimit = Number.isFinite(limitBytes) && limitBytes > 0;

  return breakdown.segments
    .filter((seg) => seg.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .map((seg) => ({
      id: seg.id,
      name: seg.label,
      value: seg.bytes,
      fileCount: seg.fileCount,
      percentage: seg.percentage,
      quotaPercentage: hasLimit ? Math.min(100, (seg.bytes / limitBytes) * 100) : null,
      colorHex: seg.colorHex,
      fill: seg.colorHex,
    }));
}

export function buildStorageVisualizationPieData(
  breakdown: StorageCategoryBreakdown | null,
  options: {
    scope?: StorageVisualizationScope;
    quota?: DriveStorageQuota | null;
  } = {}
): StoragePieDatum[] {
  const scope = options.scope ?? 'used';
  const quota = options.quota ?? null;
  const limitBytes = quota?.limit ? Number(quota.limit) : 0;
  const hasLimit = Number.isFinite(limitBytes) && limitBytes > 0;

  if (scope === 'used' || !hasLimit) {
    return buildStoragePieChartData(breakdown, quota);
  }

  if (!breakdown || breakdown.totalCategorizedBytes <= 0) {
    return [];
  }

  const categorySlices: StoragePieDatum[] = breakdown.segments
    .filter((seg) => seg.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes)
    .map((seg) => {
      const pctOfQuota = Math.min(100, (seg.bytes / limitBytes) * 100);
      return {
        id: seg.id,
        name: seg.label,
        value: seg.bytes,
        fileCount: seg.fileCount,
        percentage: pctOfQuota,
        quotaPercentage: pctOfQuota,
        colorHex: seg.colorHex,
        fill: seg.colorHex,
      };
    });

  const usedBytes = Math.max(
    breakdown.totalCategorizedBytes,
    quota?.usage ? Number(quota.usage) || 0 : 0
  );
  const freeBytes = Math.max(0, limitBytes - usedBytes);
  if (freeBytes > 0) {
    const freePct = Math.min(100, (freeBytes / limitBytes) * 100);
    categorySlices.push({
      id: 'free',
      name: 'Available',
      value: freeBytes,
      fileCount: 0,
      percentage: freePct,
      quotaPercentage: freePct,
      colorHex: FREE_SPACE_COLOR_HEX,
      fill: FREE_SPACE_COLOR_HEX,
      isFreeSpace: true,
    });
  }

  return categorySlices;
}
