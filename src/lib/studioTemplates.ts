import {
  WatermarkBackdropStyle,
  WatermarkConfig,
  WatermarkMode,
  WatermarkPosition,
} from '../types/drive';

export interface StudioOverlayTemplate {
  id: string;
  name: string;
  kind: 'title-card' | 'lower-third' | 'watermark';
  builtIn?: boolean;
  overlayText?: string;
  overlayPosition?: 'center' | 'lower-third' | 'top';
  watermark?: WatermarkConfig;
  createdAt: number;
}

export const WATERMARK_POSITIONS: ReadonlyArray<WatermarkPosition> = [
  'top-left',
  'top-center',
  'top-right',
  'center-left',
  'center',
  'center-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export const WATERMARK_FONT_OPTIONS: ReadonlyArray<string> = [
  'Plus Jakarta Sans',
  'Inter',
  'Space Grotesk',
  'Playfair Display',
  'JetBrains Mono',
];

export const MAX_LOGO_FILE_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_LOGO_DATA_URL_LENGTH = 1_400_000; // ~1 MB binary payload encoded as base64

const SAFE_RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export const DEFAULT_WATERMARK_CONFIG: WatermarkConfig = {
  enabled: false,
  text: 'DriveCut Studio',
  position: 'bottom-right',
  opacity: 0.72,
  size: 'md',
};

export const BUILT_IN_STUDIO_TEMPLATES: ReadonlyArray<StudioOverlayTemplate> = [
  {
    id: 'tpl-title-hero',
    name: 'Opening Title Card',
    kind: 'title-card',
    builtIn: true,
    overlayText: 'Project Highlight',
    overlayPosition: 'center',
    createdAt: 0,
  },
  {
    id: 'tpl-lower-third-speaker',
    name: 'Speaker Lower Third',
    kind: 'lower-third',
    builtIn: true,
    overlayText: 'Speaker Name · Role',
    overlayPosition: 'lower-third',
    createdAt: 0,
  },
  {
    id: 'tpl-top-chapter-banner',
    name: 'Chapter Banner (Top)',
    kind: 'title-card',
    builtIn: true,
    overlayText: 'Chapter 01 · Overview',
    overlayPosition: 'top',
    createdAt: 0,
  },
  {
    id: 'tpl-watermark-corner',
    name: 'Corner Brand Watermark',
    kind: 'watermark',
    builtIn: true,
    watermark: {
      enabled: true,
      text: '© DriveCut Studio',
      position: 'bottom-right',
      opacity: 0.65,
      size: 'md',
      mode: 'text',
      backdropStyle: 'none',
    },
    createdAt: 0,
  },
  {
    id: 'tpl-watermark-draft',
    name: 'Review Draft Stamp',
    kind: 'watermark',
    builtIn: true,
    watermark: {
      enabled: true,
      text: 'DRAFT · DO NOT DISTRIBUTE',
      position: 'top-right',
      opacity: 0.75,
      size: 'sm',
      mode: 'text',
      backdropStyle: 'pill-dark',
    },
    createdAt: 0,
  },
  {
    id: 'tpl-watermark-tiled-proof',
    name: 'Diagonal Proof Tile',
    kind: 'watermark',
    builtIn: true,
    watermark: {
      enabled: true,
      text: 'CONFIDENTIAL PREVIEW',
      position: 'center',
      opacity: 0.24,
      size: 'md',
      mode: 'text',
      rotationDeg: -26,
      tiled: true,
      tileGapPct: 30,
      backdropStyle: 'none',
    },
    createdAt: 0,
  },
  {
    id: 'tpl-watermark-pill-badge',
    name: 'Corner Pill Badge',
    kind: 'watermark',
    builtIn: true,
    watermark: {
      enabled: true,
      text: 'DriveCut Studio',
      position: 'bottom-left',
      opacity: 0.88,
      size: 'sm',
      mode: 'text',
      backdropStyle: 'pill-dark',
      marginPct: 4,
      fadeSec: 0.5,
    },
    createdAt: 0,
  },
];

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function getStudioTemplatesStorageKey(userKey: string): string {
  return `drivecut_studio_templates_v1_${userKey || 'default'}`;
}

export function isValidSafeLogoDataUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    url.length > 0 &&
    url.length <= MAX_LOGO_DATA_URL_LENGTH &&
    SAFE_RASTER_DATA_URL_RE.test(url)
  );
}

export function validateLogoImageFile(file: {
  name?: string;
  type?: string;
  size: number;
}): { ok: boolean; error?: string } {
  const mime = (file.type || '').toLowerCase();
  const allowedMimes = [
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
    'image/svg+xml',
  ];
  if (mime && !allowedMimes.includes(mime)) {
    return {
      ok: false,
      error: 'Unsupported logo format. Choose a PNG, JPG, WebP, GIF, or SVG image.',
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, error: 'Selected logo file is empty.' };
  }
  if (file.size > MAX_LOGO_FILE_BYTES) {
    return {
      ok: false,
      error: 'Logo file must be 2 MB or smaller so it embeds cleanly into project exports.',
    };
  }
  return { ok: true };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

export function normalizeWatermarkConfig(
  raw?: Partial<WatermarkConfig> | null
): WatermarkConfig {
  const position: WatermarkPosition =
    raw?.position && WATERMARK_POSITIONS.includes(raw.position)
      ? raw.position
      : DEFAULT_WATERMARK_CONFIG.position;
  const size =
    raw?.size === 'sm' || raw?.size === 'md' || raw?.size === 'lg'
      ? raw.size
      : DEFAULT_WATERMARK_CONFIG.size;
  const opacityRaw =
    typeof raw?.opacity === 'number' && Number.isFinite(raw.opacity)
      ? raw.opacity
      : DEFAULT_WATERMARK_CONFIG.opacity;

  const result: WatermarkConfig = {
    enabled: Boolean(raw?.enabled),
    text: typeof raw?.text === 'string' ? raw.text.slice(0, 64) : DEFAULT_WATERMARK_CONFIG.text,
    position,
    opacity: Number(Math.min(1, Math.max(0.1, opacityRaw)).toFixed(2)),
    size,
  };

  const validModes: WatermarkMode[] = ['text', 'logo', 'both'];
  if (raw?.mode && validModes.includes(raw.mode)) {
    result.mode = raw.mode;
  }
  if (isValidSafeLogoDataUrl(raw?.logoDataUrl)) {
    result.logoDataUrl = raw.logoDataUrl;
  }
  if (typeof raw?.logoFileId === 'string' && raw.logoFileId.trim()) {
    result.logoFileId = raw.logoFileId.trim().slice(0, 128);
  }
  if (typeof raw?.logoFileName === 'string' && raw.logoFileName.trim()) {
    result.logoFileName = raw.logoFileName.trim().slice(0, 120);
  }
  if (typeof raw?.logoScalePct === 'number' && Number.isFinite(raw.logoScalePct)) {
    result.logoScalePct = Math.round(clampNum(raw.logoScalePct, 4, 35, 12));
  }
  if (raw?.logoLayout === 'left' || raw?.logoLayout === 'top') {
    result.logoLayout = raw.logoLayout;
  }
  if (typeof raw?.textColor === 'string' && HEX_COLOR_RE.test(raw.textColor.trim())) {
    result.textColor = raw.textColor.trim().toUpperCase();
  }
  if (typeof raw?.fontFamily === 'string' && WATERMARK_FONT_OPTIONS.includes(raw.fontFamily)) {
    result.fontFamily = raw.fontFamily;
  }
  const validBackdrops: WatermarkBackdropStyle[] = [
    'none',
    'pill-dark',
    'pill-light',
    'blur-bar',
  ];
  if (raw?.backdropStyle && validBackdrops.includes(raw.backdropStyle)) {
    result.backdropStyle = raw.backdropStyle;
  }
  if (typeof raw?.marginPct === 'number' && Number.isFinite(raw.marginPct)) {
    result.marginPct = Number(clampNum(raw.marginPct, 1, 15, 4).toFixed(1));
  }
  if (typeof raw?.offsetXPct === 'number' && Number.isFinite(raw.offsetXPct)) {
    result.offsetXPct = Number(clampNum(raw.offsetXPct, -20, 20, 0).toFixed(1));
  }
  if (typeof raw?.offsetYPct === 'number' && Number.isFinite(raw.offsetYPct)) {
    result.offsetYPct = Number(clampNum(raw.offsetYPct, -20, 20, 0).toFixed(1));
  }
  if (typeof raw?.rotationDeg === 'number' && Number.isFinite(raw.rotationDeg)) {
    result.rotationDeg = Math.round(clampNum(raw.rotationDeg, -45, 45, 0));
  }
  if (raw?.tiled) {
    result.tiled = true;
  }
  if (typeof raw?.tileGapPct === 'number' && Number.isFinite(raw.tileGapPct)) {
    result.tileGapPct = Math.round(clampNum(raw.tileGapPct, 12, 50, 28));
  }
  if (typeof raw?.startSec === 'number' && Number.isFinite(raw.startSec) && raw.startSec > 0) {
    result.startSec = Number(Math.max(0, raw.startSec).toFixed(2));
  }
  if (typeof raw?.endSec === 'number' && Number.isFinite(raw.endSec) && raw.endSec > 0) {
    const startVal = result.startSec ?? 0;
    if (raw.endSec > startVal) {
      result.endSec = Number(raw.endSec.toFixed(2));
    }
  }
  if (typeof raw?.fadeSec === 'number' && Number.isFinite(raw.fadeSec) && raw.fadeSec > 0) {
    result.fadeSec = Number(clampNum(raw.fadeSec, 0, 3, 0).toFixed(2));
  }

  return result;
}

export function loadCustomStudioTemplates(userKey: string): StudioOverlayTemplate[] {
  try {
    const raw = getStorage()?.getItem(getStudioTemplatesStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => {
        const kind =
          item.kind === 'title-card' || item.kind === 'lower-third' || item.kind === 'watermark'
            ? item.kind
            : 'lower-third';
        const tpl: StudioOverlayTemplate = {
          id:
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: typeof item.name === 'string' && item.name.trim() ? item.name.trim() : 'Custom Template',
          kind,
          builtIn: false,
          createdAt: typeof item.createdAt === 'number' ? item.createdAt : Date.now(),
        };
        if (typeof item.overlayText === 'string') tpl.overlayText = item.overlayText;
        if (
          item.overlayPosition === 'center' ||
          item.overlayPosition === 'lower-third' ||
          item.overlayPosition === 'top'
        ) {
          tpl.overlayPosition = item.overlayPosition;
        }
        if (item.watermark && typeof item.watermark === 'object') {
          tpl.watermark = normalizeWatermarkConfig(item.watermark as Partial<WatermarkConfig>);
        }
        return tpl;
      });
  } catch {
    return [];
  }
}

export function saveCustomStudioTemplates(
  userKey: string,
  templates: ReadonlyArray<StudioOverlayTemplate>
): void {
  try {
    const customOnly = templates.filter((t) => !t.builtIn).slice(0, 30);
    getStorage()?.setItem(
      getStudioTemplatesStorageKey(userKey),
      JSON.stringify(customOnly)
    );
  } catch {
    // Ignore quota errors
  }
}

// ---------------------------------------------------------------------------
// Logo image cache (ensures flicker-free 60fps Canvas preview & offline export)
// ---------------------------------------------------------------------------
const logoImageCache = new Map<string, HTMLImageElement>();

export function getCachedWatermarkLogoImage(
  logoDataUrl?: string | null
): HTMLImageElement | null {
  if (!logoDataUrl || !isValidSafeLogoDataUrl(logoDataUrl)) return null;
  const cached = logoImageCache.get(logoDataUrl);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  return null;
}

export async function loadWatermarkLogoImage(
  logoDataUrl?: string | null
): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined' || !isValidSafeLogoDataUrl(logoDataUrl)) {
    return null;
  }
  const existing = logoImageCache.get(logoDataUrl);
  if (existing && existing.complete && existing.naturalWidth > 0) {
    return existing;
  }
  return new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        if (logoImageCache.size >= 24) {
          const oldestKey = logoImageCache.keys().next().value;
          if (oldestKey) logoImageCache.delete(oldestKey);
        }
        logoImageCache.set(logoDataUrl, img);
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = logoDataUrl;
  });
}

/**
 * Reads an uploaded logo image file (PNG/JPG/WebP/GIF/SVG) and returns a safe
 * rasterized PNG/JPEG/WebP base64 data URL (capped to 512px max dimension for
 * fast canvas compositing and reliable project/autosave storage).
 */
export async function readAndRasterizeLogoFile(file: File): Promise<{
  dataUrl: string;
  width: number;
  height: number;
}> {
  const check = validateLogoImageFile(file);
  if (!check.ok) {
    throw new Error(check.error || 'Invalid logo file.');
  }
  const rawUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Could not read logo file.'));
    reader.onerror = () => reject(new Error('Failed reading logo file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Could not decode selected logo image.'));
    el.src = rawUrl;
  });

  const maxDim = 512;
  const srcW = Math.max(1, img.naturalWidth || 256);
  const srcH = Math.max(1, img.naturalHeight || 256);
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable for logo optimization.');
  }
  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let dataUrl = canvas.toDataURL('image/png');
  if (dataUrl.length > MAX_LOGO_DATA_URL_LENGTH) {
    dataUrl = canvas.toDataURL('image/webp', 0.88);
  }
  if (!isValidSafeLogoDataUrl(dataUrl)) {
    throw new Error('Optimized logo exceeded storage limit. Please use a simpler or smaller image.');
  }
  logoImageCache.set(dataUrl, img);
  return { dataUrl, width: targetW, height: targetH };
}

// ---------------------------------------------------------------------------
// Pure timing, fade & geometry math (unit-testable without a DOM)
// ---------------------------------------------------------------------------
export function computeWatermarkEffectiveOpacity(
  watermark: WatermarkConfig | null | undefined,
  timelineTimeSec?: number,
  totalDurationSec?: number
): number {
  if (!watermark || !watermark.enabled) return 0;
  const baseOpacity = Math.min(1, Math.max(0.1, watermark.opacity));
  if (typeof timelineTimeSec !== 'number' || !Number.isFinite(timelineTimeSec)) {
    return baseOpacity;
  }

  const t = Math.max(0, timelineTimeSec);
  const startSec = Math.max(0, watermark.startSec ?? 0);
  const hasExplicitEnd =
    typeof watermark.endSec === 'number' && Number.isFinite(watermark.endSec) && watermark.endSec > 0;
  const endSec = hasExplicitEnd
    ? Math.max(startSec, watermark.endSec!)
    : typeof totalDurationSec === 'number' && Number.isFinite(totalDurationSec) && totalDurationSec > 0
      ? Math.max(startSec, totalDurationSec)
      : Number.POSITIVE_INFINITY;

  if (t < startSec || t > endSec) return 0;

  const fadeSec = Math.min(3, Math.max(0, watermark.fadeSec ?? 0));
  if (fadeSec <= 0.001) return baseOpacity;

  const span = Number.isFinite(endSec) ? Math.max(0.01, endSec - startSec) : Number.POSITIVE_INFINITY;
  const effFade = Math.min(fadeSec, span / 2);

  let factor = 1;
  if (t - startSec < effFade) {
    factor = Math.min(factor, (t - startSec) / effFade);
  }
  if (Number.isFinite(endSec) && endSec - t < effFade) {
    factor = Math.min(factor, (endSec - t) / effFade);
  }
  return Number((baseOpacity * Math.max(0, Math.min(1, factor))).toFixed(4));
}

export interface WatermarkAnchorResult {
  centerX: number;
  centerY: number;
  boxX: number;
  boxY: number;
}

export function computeWatermarkAnchor(
  width: number,
  height: number,
  boxW: number,
  boxH: number,
  watermark: WatermarkConfig
): WatermarkAnchorResult {
  const marginPct = clampNum(watermark.marginPct, 1, 15, 4) / 100;
  const marginX = Math.round(width * marginPct);
  const marginY = Math.round(height * marginPct);
  const offsetX = Math.round(width * (clampNum(watermark.offsetXPct, -20, 20, 0) / 100));
  const offsetY = Math.round(height * (clampNum(watermark.offsetYPct, -20, 20, 0) / 100));

  let boxX: number;
  if (
    watermark.position === 'top-left' ||
    watermark.position === 'center-left' ||
    watermark.position === 'bottom-left'
  ) {
    boxX = marginX;
  } else if (
    watermark.position === 'top-right' ||
    watermark.position === 'center-right' ||
    watermark.position === 'bottom-right'
  ) {
    boxX = width - marginX - boxW;
  } else {
    boxX = (width - boxW) / 2;
  }

  let boxY: number;
  if (
    watermark.position === 'top-left' ||
    watermark.position === 'top-center' ||
    watermark.position === 'top-right'
  ) {
    boxY = marginY;
  } else if (
    watermark.position === 'bottom-left' ||
    watermark.position === 'bottom-center' ||
    watermark.position === 'bottom-right'
  ) {
    boxY = height - marginY - boxH;
  } else {
    boxY = (height - boxH) / 2;
  }

  boxX += offsetX;
  boxY += offsetY;

  return {
    boxX,
    boxY,
    centerX: boxX + boxW / 2,
    centerY: boxY + boxH / 2,
  };
}

export function isWatermarkConfigActive(watermark?: WatermarkConfig | null): boolean {
  if (!watermark || !watermark.enabled) return false;
  const mode: WatermarkMode = watermark.mode ?? 'text';
  const hasText = watermark.text.trim().length > 0;
  const hasLogo = Boolean(watermark.logoDataUrl || watermark.logoFileId);
  if (mode === 'logo') return hasLogo;
  if (mode === 'both') return hasLogo || hasText;
  return hasText;
}

export function snapWatermarkOffsetPct(offsetPct: number, thresholdPct = 1.2): number {
  const clamped = Math.min(20, Math.max(-20, Number.isFinite(offsetPct) ? offsetPct : 0));
  if (Math.abs(clamped) <= thresholdPct) return 0;
  return Number((Math.round(clamped * 2) / 2).toFixed(1));
}

export function getHexRelativeLuminance(hex: string): number {
  if (!HEX_COLOR_RE.test(hex.trim())) return 0;
  const clean = hex.trim().slice(1);
  const toLinear = (channelHex: string) => {
    const srgb = parseInt(channelHex, 16) / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
  };
  const r = toLinear(clean.slice(0, 2));
  const g = toLinear(clean.slice(2, 4));
  const b = toLinear(clean.slice(4, 6));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = getHexRelativeLuminance(hexA);
  const l2 = getHexRelativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export interface WatermarkContrastHint {
  ratio: number;
  isLowContrast: boolean;
  suggestedColor: string;
  backdropHex: string;
}

export function resolveWatermarkTextContrastHint(
  watermark?: WatermarkConfig | null
): WatermarkContrastHint | null {
  if (!watermark || !watermark.enabled) return null;
  const mode: WatermarkMode = watermark.mode ?? 'text';
  if (mode === 'logo') return null;
  const backdrop = watermark.backdropStyle ?? 'none';
  if (backdrop === 'none') return null;

  const backdropHex =
    backdrop === 'pill-light' ? '#F1F5F9' : backdrop === 'blur-bar' ? '#334155' : '#0F172A';
  const rawColor =
    watermark.textColor && HEX_COLOR_RE.test(watermark.textColor)
      ? watermark.textColor.toUpperCase()
      : '#FFFFFF';
  const effectiveColor =
    backdrop === 'pill-light' && rawColor === '#FFFFFF' ? '#0F172A' : rawColor;

  const ratio = computeContrastRatio(effectiveColor, backdropHex);
  const suggestedColor = backdrop === 'pill-light' ? '#0F172A' : '#FFFFFF';
  return {
    ratio,
    isLowContrast: ratio < 3.0,
    suggestedColor,
    backdropHex,
  };
}

export interface DrawWatermarkOptions {
  timelineTimeSec?: number;
  totalDurationSec?: number;
  logoImage?: CanvasImageSource | null;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function getSourceImageDimensions(src: CanvasImageSource | null | undefined): { w: number; h: number } | null {
  if (!src) return null;
  const anySrc = src as {
    naturalWidth?: number;
    naturalHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    width?: number;
    height?: number;
  };
  const w = anySrc.naturalWidth || anySrc.videoWidth || anySrc.width || 0;
  const h = anySrc.naturalHeight || anySrc.videoHeight || anySrc.height || 0;
  if (w <= 0 || h <= 0) return null;
  return { w, h };
}

export function drawWatermarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  watermark?: WatermarkConfig | null,
  options?: DrawWatermarkOptions
): void {
  if (!watermark || !watermark.enabled) return;

  const effectiveAlpha = computeWatermarkEffectiveOpacity(
    watermark,
    options?.timelineTimeSec,
    options?.totalDurationSec
  );
  if (effectiveAlpha <= 0.001) return;

  const mode: WatermarkMode = watermark.mode ?? 'text';
  const rawText = watermark.text.trim();
  const resolvedLogo =
    options?.logoImage ?? getCachedWatermarkLogoImage(watermark.logoDataUrl);
  const logoDims = getSourceImageDimensions(resolvedLogo);

  const showLogo = (mode === 'logo' || mode === 'both') && Boolean(resolvedLogo && logoDims);
  const showText = (mode === 'text' || mode === 'both') && rawText.length > 0;

  if (!showLogo && !showText) return;

  const sizeFactor =
    watermark.size === 'sm' ? 0.024 : watermark.size === 'lg' ? 0.042 : 0.032;
  const fontSize = Math.max(12, Math.round(height * sizeFactor));
  const fontFamily =
    watermark.fontFamily && WATERMARK_FONT_OPTIONS.includes(watermark.fontFamily)
      ? watermark.fontFamily
      : 'Plus Jakarta Sans';
  const textColor =
    watermark.textColor && HEX_COLOR_RE.test(watermark.textColor)
      ? watermark.textColor
      : '#FFFFFF';
  const backdropStyle: WatermarkBackdropStyle = watermark.backdropStyle ?? 'none';

  ctx.save();
  ctx.font = `600 ${fontSize}px "${fontFamily}", sans-serif`;

  const maxTextWidth = width * 0.48;
  const measuredTextWidth = showText
    ? Math.min(maxTextWidth, ctx.measureText(rawText).width)
    : 0;
  const textH = showText ? Math.round(fontSize * 1.2) : 0;

  let drawLogoW = 0;
  let drawLogoH = 0;
  if (showLogo && logoDims) {
    const scalePct = clampNum(watermark.logoScalePct, 4, 35, 12) / 100;
    const maxLogoH = Math.max(16, Math.round(height * scalePct));
    const maxLogoW = Math.max(24, Math.round(width * 0.35));
    const ratio = logoDims.w / logoDims.h;
    drawLogoH = maxLogoH;
    drawLogoW = drawLogoH * ratio;
    if (drawLogoW > maxLogoW) {
      drawLogoW = maxLogoW;
      drawLogoH = drawLogoW / ratio;
    }
    drawLogoW = Math.round(drawLogoW);
    drawLogoH = Math.round(drawLogoH);
  }

  const gap = showLogo && showText ? Math.max(6, Math.round(fontSize * 0.42)) : 0;
  const layoutTop = watermark.logoLayout === 'top';
  const contentW =
    showLogo && showText
      ? layoutTop
        ? Math.max(drawLogoW, measuredTextWidth)
        : drawLogoW + gap + measuredTextWidth
      : showLogo
        ? drawLogoW
        : measuredTextWidth;
  const contentH =
    showLogo && showText
      ? layoutTop
        ? drawLogoH + gap + textH
        : Math.max(drawLogoH, textH)
      : showLogo
        ? drawLogoH
        : textH;

  const hasBackdrop = backdropStyle !== 'none';
  const padX = hasBackdrop ? Math.max(10, Math.round(fontSize * 0.6)) : 0;
  const padY = hasBackdrop ? Math.max(6, Math.round(fontSize * 0.35)) : 0;
  const boxW = contentW + padX * 2;
  const boxH = contentH + padY * 2;
  const radius =
    backdropStyle === 'blur-bar'
      ? Math.max(6, Math.round(fontSize * 0.28))
      : Math.round(boxH / 2);

  const rotationRad = (clampNum(watermark.rotationDeg, -45, 45, 0) * Math.PI) / 180;

  const paintSingleStamp = (cx: number, cy: number) => {
    ctx.save();
    ctx.globalAlpha = effectiveAlpha;
    ctx.translate(cx, cy);
    if (Math.abs(rotationRad) > 0.001) {
      ctx.rotate(rotationRad);
    }

    if (hasBackdrop) {
      ctx.save();
      drawRoundedRectPath(ctx, -boxW / 2, -boxH / 2, boxW, boxH, radius);
      if (backdropStyle === 'pill-light') {
        ctx.fillStyle = 'rgba(255,255,255,0.82)';
      } else if (backdropStyle === 'blur-bar') {
        ctx.fillStyle = 'rgba(15,23,42,0.58)';
      } else {
        ctx.fillStyle = 'rgba(15,23,42,0.72)';
      }
      ctx.fill();
      ctx.strokeStyle =
        backdropStyle === 'pill-light' ? 'rgba(15,23,42,0.14)' : 'rgba(255,255,255,0.16)';
      ctx.lineWidth = Math.max(1, Math.round(height * 0.0015));
      ctx.stroke();
      ctx.restore();
    }

    const innerLeft = -contentW / 2;
    const innerTop = -contentH / 2;

    if (showLogo && resolvedLogo) {
      const lx =
        showText && layoutTop
          ? -drawLogoW / 2
          : innerLeft;
      const ly =
        showText && layoutTop
          ? innerTop
          : -drawLogoH / 2;
      ctx.save();
      if (!hasBackdrop) {
        ctx.shadowColor = 'rgba(0,0,0,0.45)';
        ctx.shadowBlur = 6;
      }
      ctx.drawImage(resolvedLogo, lx, ly, drawLogoW, drawLogoH);
      ctx.restore();
    }

    if (showText) {
      ctx.save();
      ctx.font = `600 ${fontSize}px "${fontFamily}", sans-serif`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = showLogo && layoutTop ? 'center' : 'left';
      if (!hasBackdrop) {
        ctx.shadowColor = 'rgba(0,0,0,0.65)';
        ctx.shadowBlur = 8;
      }
      ctx.fillStyle =
        backdropStyle === 'pill-light' && textColor === '#FFFFFF' ? '#0F172A' : textColor;
      const tx =
        showLogo && layoutTop
          ? 0
          : showLogo
            ? innerLeft + drawLogoW + gap
            : innerLeft;
      const ty =
        showLogo && layoutTop
          ? innerTop + drawLogoH + gap + textH / 2
          : 0;
      ctx.fillText(rawText, tx, ty, maxTextWidth);
      ctx.restore();
    }

    ctx.restore();
  };

  if (watermark.tiled) {
    const gapFactor = clampNum(watermark.tileGapPct, 12, 50, 28) / 100;
    const stepX = Math.max(boxW + 32, Math.round(width * gapFactor));
    const stepY = Math.max(boxH + 28, Math.round(height * gapFactor));
    let row = 0;
    for (let y = stepY * 0.5; y <= height + stepY * 0.5; y += stepY) {
      const stagger = row % 2 === 1 ? stepX * 0.5 : 0;
      for (let x = -stepX * 0.5 + stagger; x <= width + stepX * 0.5; x += stepX) {
        paintSingleStamp(x, y);
      }
      row += 1;
    }
  } else {
    const anchor = computeWatermarkAnchor(width, height, boxW, boxH, watermark);
    paintSingleStamp(anchor.centerX, anchor.centerY);
  }

  ctx.restore();
}

