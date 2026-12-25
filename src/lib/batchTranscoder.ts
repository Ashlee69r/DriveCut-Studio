import { DriveFile, TimelineClip } from '../types/drive';
import { getEffectiveFileId, getEffectiveMimeType, getMediaKind } from './format';
import {
  clampBitrateMbps,
  estimateExportBytesForBitrate,
  RENDER_CODECS,
  RenderCodecId,
} from './renderProfiles';
import { RenderJobSnapshot } from './renderQueue';

export type BatchTranscodeFormat = 'mp4' | 'webm';
export type BatchTranscodeOrientation = '16:9' | '9:16' | '1:1';
export type BatchTranscodeScalingMode = 'contain' | 'cover';
export type BatchTranscodeFps = 24 | 30 | 60;

export interface Standard1080pProfile {
  orientation: BatchTranscodeOrientation;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  dimensionsLabel: string;
  description: string;
}

export const STANDARD_1080P_PROFILES: Record<
  BatchTranscodeOrientation,
  Standard1080pProfile
> = {
  '16:9': {
    orientation: '16:9',
    label: '1080p Landscape (16:9)',
    shortLabel: '16:9 HD',
    width: 1920,
    height: 1080,
    dimensionsLabel: '1920×1080',
    description: 'Widescreen standard for YouTube, web players, and desktop editing.',
  },
  '9:16': {
    orientation: '9:16',
    label: '1080p Vertical (9:16)',
    shortLabel: '9:16 Vertical',
    width: 1080,
    height: 1920,
    dimensionsLabel: '1080×1920',
    description: 'Full-HD portrait standard for Reels, Shorts, TikTok, and Stories.',
  },
  '1:1': {
    orientation: '1:1',
    label: '1080p Square (1:1)',
    shortLabel: '1:1 Square',
    width: 1080,
    height: 1080,
    dimensionsLabel: '1080×1080',
    description: 'Square Full-HD format for social feeds and product showcases.',
  },
};

export interface BatchTranscodeBitratePreset {
  id: 'standard' | 'high' | 'master';
  label: string;
  bitrateMbps: number;
  description: string;
}

export const BATCH_TRANSCODE_BITRATE_PRESETS: BatchTranscodeBitratePreset[] = [
  {
    id: 'standard',
    label: 'Standard (6 Mbps)',
    bitrateMbps: 6,
    description: 'Compact files for fast web streaming and quick Drive sharing.',
  },
  {
    id: 'high',
    label: 'High (8 Mbps)',
    bitrateMbps: 8,
    description: 'Recommended 1080p broadcast-ready quality and file size balance.',
  },
  {
    id: 'master',
    label: 'Master (12 Mbps)',
    bitrateMbps: 12,
    description: 'High-bitrate archive output for sharp motion and re-editing.',
  },
];

export const BATCH_TRANSCODE_FPS_OPTIONS: BatchTranscodeFps[] = [24, 30, 60];

export interface BatchTranscodeQuickPreset {
  id: 'youtube-1080p' | 'reels-1080p' | 'web-webm' | 'archive-60fps';
  label: string;
  badge: string;
  patch: Partial<BatchTranscodeConfig>;
}

export const BATCH_TRANSCODE_QUICK_PRESETS: BatchTranscodeQuickPreset[] = [
  {
    id: 'youtube-1080p',
    label: 'YouTube 1080p',
    badge: 'MP4 · 16:9 · 8 Mbps',
    patch: {
      format: 'mp4',
      orientation: '16:9',
      scalingMode: 'contain',
      fps: 30,
      bitrateMbps: 8,
      preserveAudio: true,
      fileNameSuffix: '_1080p',
    },
  },
  {
    id: 'reels-1080p',
    label: 'Reels / Shorts',
    badge: 'MP4 · 9:16 · Fill',
    patch: {
      format: 'mp4',
      orientation: '9:16',
      scalingMode: 'cover',
      fps: 30,
      bitrateMbps: 8,
      preserveAudio: true,
      fileNameSuffix: '_1080p_vertical',
    },
  },
  {
    id: 'web-webm',
    label: 'Web Lightweight',
    badge: 'WebM VP9 · 6 Mbps',
    patch: {
      format: 'webm',
      webmCodec: 'vp9',
      orientation: '16:9',
      scalingMode: 'contain',
      fps: 30,
      bitrateMbps: 6,
      preserveAudio: true,
      fileNameSuffix: '_1080p_web',
    },
  },
  {
    id: 'archive-60fps',
    label: 'Master 60fps',
    badge: 'MP4 · 60fps · 12 Mbps',
    patch: {
      format: 'mp4',
      orientation: '16:9',
      scalingMode: 'contain',
      fps: 60,
      bitrateMbps: 12,
      preserveAudio: true,
      fileNameSuffix: '_1080p60',
    },
  },
];

export function applyBatchTranscodeQuickPreset(
  current: BatchTranscodeConfig,
  presetId: BatchTranscodeQuickPreset['id']
): BatchTranscodeConfig {
  const preset = BATCH_TRANSCODE_QUICK_PRESETS.find((p) => p.id === presetId);
  if (!preset) return current;
  return {
    ...current,
    ...preset.patch,
  };
}

export interface BatchTranscodeConfig {
  format: BatchTranscodeFormat;
  webmCodec: RenderCodecId;
  orientation: BatchTranscodeOrientation;
  scalingMode: BatchTranscodeScalingMode;
  fps: BatchTranscodeFps;
  bitrateMbps: number;
  preserveAudio: boolean;
  imageDurationSec: number;
  fileNameSuffix: string;
  autoUploadToDrive: boolean;
}

export const DEFAULT_BATCH_TRANSCODE_CONFIG: BatchTranscodeConfig = {
  format: 'mp4',
  webmCodec: 'vp9',
  orientation: '16:9',
  scalingMode: 'contain',
  fps: 30,
  bitrateMbps: 8,
  preserveAudio: true,
  imageDurationSec: 5,
  fileNameSuffix: '_1080p',
  autoUploadToDrive: true,
};

const BATCH_TRANSCODE_STORAGE_KEY = 'drivecut.batchTranscodeConfig.v1';

export function getStandard1080pProfile(
  orientation: BatchTranscodeOrientation
): Standard1080pProfile {
  return STANDARD_1080P_PROFILES[orientation] ?? STANDARD_1080P_PROFILES['16:9'];
}

export function isTranscodableDriveFile(file: DriveFile): boolean {
  if (!file || file.trashed) return false;
  const mime = getEffectiveMimeType(file);
  if (mime === 'application/vnd.google-apps.folder') return false;
  const kind = getMediaKind(mime);
  return kind === 'video' || kind === 'image';
}

export interface TranscodeSourceCompatibility {
  sourceWidth: number | null;
  sourceHeight: number | null;
  sourceTierLabel: '4K' | '1440p' | '1080p' | '720p' | 'SD' | null;
  alreadyStandardized: boolean;
  needsDownscale: boolean;
  needsUpscale: boolean;
}

export function inspectTranscodeSourceCompatibility(
  file: DriveFile,
  config: Pick<BatchTranscodeConfig, 'format' | 'orientation'>
): TranscodeSourceCompatibility {
  const mime = getEffectiveMimeType(file).toLowerCase();
  const kind = getMediaKind(mime);
  const profile = getStandard1080pProfile(config.orientation);
  const rawW = file.videoMediaMetadata?.width ?? file.imageMediaMetadata?.width;
  const rawH = file.videoMediaMetadata?.height ?? file.imageMediaMetadata?.height;
  const sourceWidth =
    typeof rawW === 'number' && Number.isFinite(rawW) && rawW > 0 ? Math.round(rawW) : null;
  const sourceHeight =
    typeof rawH === 'number' && Number.isFinite(rawH) && rawH > 0 ? Math.round(rawH) : null;

  let sourceTierLabel: TranscodeSourceCompatibility['sourceTierLabel'] = null;
  if (sourceWidth !== null && sourceHeight !== null) {
    const shortSide = Math.min(sourceWidth, sourceHeight);
    if (shortSide >= 2000) sourceTierLabel = '4K';
    else if (shortSide >= 1400) sourceTierLabel = '1440p';
    else if (shortSide >= 1000) sourceTierLabel = '1080p';
    else if (shortSide >= 700) sourceTierLabel = '720p';
    else sourceTierLabel = 'SD';
  }

  const targetMime = config.format === 'mp4' ? 'video/mp4' : 'video/webm';
  const matchesTargetDimensions =
    sourceWidth === profile.width && sourceHeight === profile.height;
  const alreadyStandardized =
    kind === 'video' && matchesTargetDimensions && mime === targetMime;
  const needsDownscale =
    sourceWidth !== null &&
    sourceHeight !== null &&
    (sourceWidth > profile.width || sourceHeight > profile.height);
  const needsUpscale =
    sourceWidth !== null &&
    sourceHeight !== null &&
    sourceWidth < profile.width &&
    sourceHeight < profile.height;

  return {
    sourceWidth,
    sourceHeight,
    sourceTierLabel,
    alreadyStandardized,
    needsDownscale,
    needsUpscale,
  };
}

export function clampImageDurationSec(seconds: number): number {
  if (!Number.isFinite(seconds)) return 5;
  return Math.min(30, Math.max(1, Math.round(seconds)));
}

export function extractDriveFileDurationSec(
  file: DriveFile,
  options?: {
    fallbackVideoSec?: number;
    imageDurationSec?: number;
    knownDurationSec?: number;
  }
): { durationSec: number; isKnown: boolean } {
  const fallbackVideoSec = options?.fallbackVideoSec ?? 10;
  const imageDurationSec = clampImageDurationSec(options?.imageDurationSec ?? 5);
  const kind = getMediaKind(getEffectiveMimeType(file));

  if (kind === 'image') {
    return { durationSec: imageDurationSec, isKnown: true };
  }

  if (
    typeof options?.knownDurationSec === 'number' &&
    Number.isFinite(options.knownDurationSec) &&
    options.knownDurationSec > 0.05
  ) {
    return { durationSec: Math.max(0.5, options.knownDurationSec), isKnown: true };
  }

  const rawMillis = file.videoMediaMetadata?.durationMillis;
  if (rawMillis !== undefined && rawMillis !== null && String(rawMillis).trim() !== '') {
    const parsedMs = Number(rawMillis);
    if (Number.isFinite(parsedMs) && parsedMs > 0) {
      return { durationSec: Math.max(0.5, parsedMs / 1000), isKnown: true };
    }
  }

  return { durationSec: Math.max(1, fallbackVideoSec), isKnown: false };
}

export function sanitizeFileNameStem(name: string): string {
  const trimmed = name.trim();
  const lastDot = trimmed.lastIndexOf('.');
  const withoutExt = lastDot > 0 ? trimmed.slice(0, lastDot) : trimmed;
  const cleaned = withoutExt
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'media';
}

export function sanitizeFileNameSuffix(suffix: string): string {
  const cleaned = suffix
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .slice(0, 24);
  return cleaned;
}

export function buildStandardizedOutputFileName(
  sourceName: string,
  format: BatchTranscodeFormat,
  suffix = '_1080p',
  usedNames?: Set<string>
): string {
  const stem = sanitizeFileNameStem(sourceName);
  const cleanSuffix = sanitizeFileNameSuffix(suffix);
  const baseStem =
    cleanSuffix && !stem.toLowerCase().endsWith(cleanSuffix.toLowerCase())
      ? `${stem}${cleanSuffix}`
      : stem;

  let candidate = `${baseStem}.${format}`;
  if (usedNames) {
    let counter = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${baseStem}_${counter}.${format}`;
      counter += 1;
    }
    usedNames.add(candidate.toLowerCase());
  }
  return candidate;
}

export function computeTranscodeFrameRect(
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  scalingMode: BatchTranscodeScalingMode
): { drawW: number; drawH: number; dx: number; dy: number; scale: number } {
  const safeSrcW = Math.max(1, srcW);
  const safeSrcH = Math.max(1, srcH);
  const safeTargetW = Math.max(1, targetW);
  const safeTargetH = Math.max(1, targetH);

  const scale =
    scalingMode === 'contain'
      ? Math.min(safeTargetW / safeSrcW, safeTargetH / safeSrcH)
      : Math.max(safeTargetW / safeSrcW, safeTargetH / safeSrcH);

  const drawW = safeSrcW * scale;
  const drawH = safeSrcH * scale;
  const dx = (safeTargetW - drawW) / 2;
  const dy = (safeTargetH - drawH) / 2;

  return { drawW, drawH, dx, dy, scale };
}

export function estimateTranscodeFileBytes(
  durationSec: number,
  bitrateMbps: number,
  preserveAudio: boolean
): number {
  const clampedMbps = clampBitrateMbps(bitrateMbps);
  const totalBps =
    Math.round(clampedMbps * 1_000_000) + (preserveAudio ? 128_000 : 0);
  return estimateExportBytesForBitrate(Math.max(0.5, durationSec), totalBps);
}

export interface BatchTranscodeSummary {
  fileCount: number;
  videoCount: number;
  imageCount: number;
  totalDurationSec: number;
  hasUnknownDuration: boolean;
  estimatedTotalBytes: number;
  dimensionsLabel: string;
  formatLabel: string;
}

export function estimateBatchTranscodeSummary(
  files: DriveFile[],
  config: BatchTranscodeConfig,
  knownDurationsByFileId?: Map<string, number>
): BatchTranscodeSummary {
  const profile = getStandard1080pProfile(config.orientation);
  let videoCount = 0;
  let imageCount = 0;
  let totalDurationSec = 0;
  let hasUnknownDuration = false;
  let estimatedTotalBytes = 0;

  for (const file of files) {
    if (!isTranscodableDriveFile(file)) continue;
    const kind = getMediaKind(getEffectiveMimeType(file));
    if (kind === 'video') {
      videoCount += 1;
    } else if (kind === 'image') {
      imageCount += 1;
    }

    const assetId = getEffectiveFileId(file);
    const knownSec =
      knownDurationsByFileId?.get(file.id) ?? knownDurationsByFileId?.get(assetId);
    const { durationSec, isKnown } = extractDriveFileDurationSec(file, {
      imageDurationSec: config.imageDurationSec,
      knownDurationSec: knownSec,
    });
    if (!isKnown) hasUnknownDuration = true;
    totalDurationSec += durationSec;
    estimatedTotalBytes += estimateTranscodeFileBytes(
      durationSec,
      config.bitrateMbps,
      kind === 'video' && config.preserveAudio
    );
  }

  const codecInfo = RENDER_CODECS[config.webmCodec];
  const formatLabel =
    config.format === 'mp4'
      ? '1080p MP4 (H.264)'
      : `1080p WebM (${codecInfo?.shortLabel ?? 'VP9'})`;

  return {
    fileCount: videoCount + imageCount,
    videoCount,
    imageCount,
    totalDurationSec,
    hasUnknownDuration,
    estimatedTotalBytes,
    dimensionsLabel: profile.dimensionsLabel,
    formatLabel,
  };
}

export interface BuiltBatchTranscodeJob {
  title: string;
  outputFileName: string;
  sourceFile: DriveFile;
  snapshot: RenderJobSnapshot;
}

export function buildBatchTranscodeJobs(
  files: DriveFile[],
  config: BatchTranscodeConfig,
  context: {
    hardwareAccelerationEnabled: boolean;
    destinationFolder: { id: string; name: string };
    knownDurationsByFileId?: Map<string, number>;
  }
): BuiltBatchTranscodeJob[] {
  const validFiles = files.filter(isTranscodableDriveFile);
  if (validFiles.length === 0) return [];

  const profile = getStandard1080pProfile(config.orientation);
  const bitrateMbps = clampBitrateMbps(config.bitrateMbps);
  const bitrateBps = Math.round(bitrateMbps * 1_000_000);
  const codec: RenderCodecId = config.format === 'mp4' ? 'auto' : config.webmCodec;
  const webmCodecMeta = RENDER_CODECS[codec];
  const codecShortLabel =
    config.format === 'mp4' ? 'H.264' : (webmCodecMeta?.shortLabel ?? 'VP9');
  const presetLabel = `1080p ${profile.shortLabel} Transcode`;
  const usedNames = new Set<string>();

  return validFiles.map((file, index) => {
    const assetId = getEffectiveFileId(file);
    const kind = getMediaKind(getEffectiveMimeType(file)) === 'image' ? 'image' : 'video';
    const knownSec =
      context.knownDurationsByFileId?.get(file.id) ??
      context.knownDurationsByFileId?.get(assetId);
    const { durationSec } = extractDriveFileDurationSec(file, {
      imageDurationSec: config.imageDurationSec,
      knownDurationSec: knownSec,
    });

    const outputFileName = buildStandardizedOutputFileName(
      file.name,
      config.format,
      config.fileNameSuffix,
      usedNames
    );

    const clip: TimelineClip = {
      id: `transcode-${index + 1}-${assetId}`,
      assetId,
      file,
      mediaKind: kind,
      durationSec,
      sourceDurationSec: durationSec,
      sourceStartSec: 0,
      playbackRate: 1,
      muted: kind === 'video' ? !config.preserveAudio : true,
      transition: 'cut',
      motion: 'static',
      filterPreset: 'none',
      overlayText: '',
      overlayPosition: 'lower-third',
    };

    const snapshot: RenderJobSnapshot = {
      clips: [clip],
      totalDurationSec: durationSec,
      width: profile.width,
      height: profile.height,
      fps: config.fps,
      bitrateBps,
      exportFormat: config.format,
      codec,
      presetLabel,
      codecShortLabel,
      dimensionsLabel: profile.dimensionsLabel,
      hardwareAccelerationEnabled: context.hardwareAccelerationEnabled,
      bgAudioFile: null,
      bgAudioVolume: 0,
      audioDuckingEnabled: false,
      audioDuckingLevel: 0.35,
      autoUploadToDrive: config.autoUploadToDrive,
      destinationFolder: {
        id: context.destinationFolder.id || 'root',
        name: context.destinationFolder.name || 'My Drive',
      },
      outputFileName,
      useSourceDuration: kind === 'video',
      scalingMode: config.scalingMode,
      jobKind: 'batch-transcode',
      sourceFileId: file.id,
    };

    return {
      title: `Transcode · ${outputFileName}`,
      outputFileName,
      sourceFile: file,
      snapshot,
    };
  });
}

export function loadBatchTranscodeConfig(): BatchTranscodeConfig {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_BATCH_TRANSCODE_CONFIG };
    }
    const raw = window.localStorage.getItem(BATCH_TRANSCODE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_BATCH_TRANSCODE_CONFIG };
    const parsed = JSON.parse(raw) as Partial<BatchTranscodeConfig>;
    return {
      format: parsed.format === 'webm' ? 'webm' : 'mp4',
      webmCodec:
        parsed.webmCodec === 'vp8' ||
        parsed.webmCodec === 'vp9' ||
        parsed.webmCodec === 'h264' ||
        parsed.webmCodec === 'auto'
          ? parsed.webmCodec
          : DEFAULT_BATCH_TRANSCODE_CONFIG.webmCodec,
      orientation:
        parsed.orientation === '9:16' || parsed.orientation === '1:1'
          ? parsed.orientation
          : '16:9',
      scalingMode: parsed.scalingMode === 'cover' ? 'cover' : 'contain',
      fps: parsed.fps === 24 || parsed.fps === 60 ? parsed.fps : 30,
      bitrateMbps: clampBitrateMbps(
        typeof parsed.bitrateMbps === 'number'
          ? parsed.bitrateMbps
          : DEFAULT_BATCH_TRANSCODE_CONFIG.bitrateMbps
      ),
      preserveAudio:
        typeof parsed.preserveAudio === 'boolean'
          ? parsed.preserveAudio
          : DEFAULT_BATCH_TRANSCODE_CONFIG.preserveAudio,
      imageDurationSec: clampImageDurationSec(
        typeof parsed.imageDurationSec === 'number'
          ? parsed.imageDurationSec
          : DEFAULT_BATCH_TRANSCODE_CONFIG.imageDurationSec
      ),
      fileNameSuffix:
        typeof parsed.fileNameSuffix === 'string'
          ? sanitizeFileNameSuffix(parsed.fileNameSuffix)
          : DEFAULT_BATCH_TRANSCODE_CONFIG.fileNameSuffix,
      autoUploadToDrive:
        typeof parsed.autoUploadToDrive === 'boolean'
          ? parsed.autoUploadToDrive
          : DEFAULT_BATCH_TRANSCODE_CONFIG.autoUploadToDrive,
    };
  } catch {
    return { ...DEFAULT_BATCH_TRANSCODE_CONFIG };
  }
}

export function saveBatchTranscodeConfig(config: BatchTranscodeConfig): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(BATCH_TRANSCODE_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}
