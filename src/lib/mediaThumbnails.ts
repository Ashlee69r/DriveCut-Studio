import { DriveFile } from '../types/drive';
import { getEffectiveFileId, getEffectiveMimeType, getMediaKind } from './format';

export const THUMBNAIL_PREVIEW_STORAGE_KEY = 'drivecut_media_bank_thumbnails_v1';
export const DEFAULT_THUMBNAIL_WIDTH = 320;
export const DEFAULT_THUMBNAIL_HEIGHT = 180;
export const DEFAULT_THUMBNAIL_QUALITY = 0.78;

const IMAGE_LOAD_TIMEOUT_MS = 10_000;
const VIDEO_LOAD_TIMEOUT_MS = 12_000;
const VIDEO_SEEK_TIMEOUT_MS = 1_800;

const generatedThumbnailCache = new Map<string, string>();
const inFlightThumbnailRequests = new Map<string, Promise<string | null>>();

export interface CoverCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

export interface ThumbnailGenerationOptions {
  width?: number;
  height?: number;
  quality?: number;
}

export function loadThumbnailPreviewPreference(
  storage?: Pick<Storage, 'getItem'> | null
): boolean {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!store) return true;
    const raw = store.getItem(THUMBNAIL_PREVIEW_STORAGE_KEY);
    if (raw === 'false' || raw === '0') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveThumbnailPreviewPreference(
  enabled: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  try {
    const store =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    if (!store) return;
    store.setItem(THUMBNAIL_PREVIEW_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function isThumbnailEligible(file: DriveFile): boolean {
  const kind = getMediaKind(getEffectiveMimeType(file));
  return kind === 'image' || kind === 'video';
}

export function getThumbnailCacheKey(file: DriveFile): string {
  return `${getEffectiveFileId(file)}::${file.modifiedTime || ''}`;
}

export function getCachedMediaThumbnail(file: DriveFile): string | undefined {
  return generatedThumbnailCache.get(getThumbnailCacheKey(file));
}

export function clearMediaThumbnailCache(): void {
  generatedThumbnailCache.clear();
  inFlightThumbnailRequests.clear();
}

export function computeCoverCropRect(
  srcWidth: number,
  srcHeight: number,
  targetWidth: number,
  targetHeight: number
): CoverCropRect {
  const safeSrcW = Math.max(1, srcWidth);
  const safeSrcH = Math.max(1, srcHeight);
  const safeTargetW = Math.max(1, targetWidth);
  const safeTargetH = Math.max(1, targetHeight);

  const srcRatio = safeSrcW / safeSrcH;
  const targetRatio = safeTargetW / safeTargetH;

  if (srcRatio > targetRatio) {
    const sw = safeSrcH * targetRatio;
    const sx = (safeSrcW - sw) / 2;
    return { sx, sy: 0, sw, sh: safeSrcH };
  }

  const sh = safeSrcW / targetRatio;
  const sy = (safeSrcH - sh) / 2;
  return { sx: 0, sy, sw: safeSrcW, sh };
}

export function computeRepresentativeVideoSeekTime(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0.15) {
    return 0;
  }
  const preferred = Math.min(1.5, Math.max(0.1, Number((durationSec * 0.15).toFixed(2))));
  return Math.min(preferred, Math.max(0, Number((durationSec - 0.05).toFixed(2))));
}

function drawSourceToThumbnailDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  srcWidth: number,
  srcHeight: number,
  width: number,
  height: number,
  quality: number
): string | null {
  if (typeof document === 'undefined' || srcWidth <= 0 || srcHeight <= 0) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, height);

  const { sx, sy, sw, sh } = computeCoverCropRect(srcWidth, srcHeight, width, height);
  try {
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}

async function generateImageThumbnailFromUrl(
  url: string,
  width: number,
  height: number,
  quality: number
): Promise<string | null> {
  if (typeof Image === 'undefined') return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    let settled = false;

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };

    const timer = window.setTimeout(() => finish(null), IMAGE_LOAD_TIMEOUT_MS);

    img.onload = () => {
      const naturalW = img.naturalWidth || img.width;
      const naturalH = img.naturalHeight || img.height;
      finish(drawSourceToThumbnailDataUrl(img, naturalW, naturalH, width, height, quality));
    };

    img.onerror = () => finish(null);
    img.src = url;
  });
}

async function generateVideoThumbnailFromUrl(
  url: string,
  width: number,
  height: number,
  quality: number
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    let seekTimer: number | null = null;

    const cleanup = () => {
      window.clearTimeout(loadTimer);
      if (seekTimer !== null) {
        window.clearTimeout(seekTimer);
        seekTimer = null;
      }
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      try {
        video.pause();
        video.removeAttribute('src');
        video.load();
      } catch {
        // Ignore cleanup errors on detached media elements
      }
    };

    const finish = (result: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const captureFrame = () => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      finish(drawSourceToThumbnailDataUrl(video, vw, vh, width, height, quality));
    };

    const loadTimer = window.setTimeout(() => finish(null), VIDEO_LOAD_TIMEOUT_MS);

    video.onloadeddata = () => {
      const targetSeek = computeRepresentativeVideoSeekTime(video.duration);
      if (targetSeek > 0 && Math.abs(video.currentTime - targetSeek) > 0.05) {
        video.onseeked = () => captureFrame();
        seekTimer = window.setTimeout(() => captureFrame(), VIDEO_SEEK_TIMEOUT_MS);
        try {
          video.currentTime = targetSeek;
        } catch {
          captureFrame();
        }
      } else {
        captureFrame();
      }
    };

    video.onerror = () => finish(null);
    video.src = url;
    try {
      video.load();
    } catch {
      // Some browsers begin loading automatically on src assignment
    }
  });
}

export async function generateMediaThumbnailDataUrl(
  file: DriveFile,
  loadBlobUrl: (file: DriveFile) => Promise<string>,
  options: ThumbnailGenerationOptions = {}
): Promise<string | null> {
  if (!isThumbnailEligible(file)) return null;

  const cacheKey = getThumbnailCacheKey(file);
  const cached = generatedThumbnailCache.get(cacheKey);
  if (cached) return cached;

  const existingPromise = inFlightThumbnailRequests.get(cacheKey);
  if (existingPromise) return existingPromise;

  const width = options.width ?? DEFAULT_THUMBNAIL_WIDTH;
  const height = options.height ?? DEFAULT_THUMBNAIL_HEIGHT;
  const quality = options.quality ?? DEFAULT_THUMBNAIL_QUALITY;
  const kind = getMediaKind(getEffectiveMimeType(file));

  const request = (async () => {
    try {
      const blobUrl = await loadBlobUrl(file);
      const dataUrl =
        kind === 'video'
          ? await generateVideoThumbnailFromUrl(blobUrl, width, height, quality)
          : await generateImageThumbnailFromUrl(blobUrl, width, height, quality);
      if (dataUrl) {
        generatedThumbnailCache.set(cacheKey, dataUrl);
      }
      return dataUrl;
    } catch {
      return null;
    } finally {
      inFlightThumbnailRequests.delete(cacheKey);
    }
  })();

  inFlightThumbnailRequests.set(cacheKey, request);
  return request;
}
