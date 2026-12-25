import { AspectRatioOption, TimelineClip } from '../types/drive';
import { estimateExportBytesForBitrate } from './renderProfiles';
import { RenderJobSnapshot } from './renderQueue';

export type PreviewProxyQualityId = '360p' | '240p';

export interface PreviewProxyPreset {
  id: PreviewProxyQualityId;
  label: string;
  shortLabel: string;
  maxShortEdge: number;
  maxFps: number;
  maxBitrateBps: number;
}

export const PREVIEW_PROXY_PRESETS: Record<PreviewProxyQualityId, PreviewProxyPreset> = {
  '360p': {
    id: '360p',
    label: '360p Fast Proxy',
    shortLabel: '360p Fast',
    maxShortEdge: 360,
    maxFps: 15,
    maxBitrateBps: 600_000,
  },
  '240p': {
    id: '240p',
    label: '240p Draft Proxy',
    shortLabel: '240p Draft',
    maxShortEdge: 240,
    maxFps: 12,
    maxBitrateBps: 350_000,
  },
};

export interface PreviewProxyDimensions {
  width: number;
  height: number;
  scaleFactor: number;
}

export interface PreviewProxyConfig {
  quality: PreviewProxyQualityId;
  label: string;
  width: number;
  height: number;
  dimensionsLabel: string;
  scaleFactor: number;
  fps: number;
  bitrateBps: number;
  bitrateMbps: number;
  exportFormat: 'webm';
  codec: 'auto';
  estimatedBytes: number;
  fullEstimatedBytes: number;
  sizeSavingsPct: number;
}

function toEvenMinDimension(value: number, minEven = 160): number {
  const safe = Number.isFinite(value) && value > 0 ? value : minEven;
  const even = Math.round(safe / 2) * 2;
  return Math.max(minEven, even);
}

/**
 * Computes low-resolution proxy dimensions preserving the source aspect ratio,
 * snapping both width and height to even pixels and never upscaling beyond full dimensions.
 */
export function computeProxyDimensions(
  fullWidth: number,
  fullHeight: number,
  maxShortEdge = 360
): PreviewProxyDimensions {
  const safeW = toEvenMinDimension(fullWidth, 160);
  const safeH = toEvenMinDimension(fullHeight, 160);
  const safeTarget = Math.max(160, Math.round(maxShortEdge));
  const shortEdge = Math.min(safeW, safeH);

  if (shortEdge <= safeTarget) {
    return {
      width: safeW,
      height: safeH,
      scaleFactor: 1,
    };
  }

  const ratio = safeTarget / shortEdge;
  const scaledW = Math.min(safeW, toEvenMinDimension(safeW * ratio, 160));
  const scaledH = Math.min(safeH, toEvenMinDimension(safeH * ratio, 160));

  return {
    width: scaledW,
    height: scaledH,
    scaleFactor: Number((Math.min(scaledW, scaledH) / shortEdge).toFixed(3)),
  };
}

export function buildPreviewProxyConfig(
  input: {
    width: number;
    height: number;
    fps: number;
    bitrateBps: number;
    totalDurationSec: number;
  },
  quality: PreviewProxyQualityId = '360p'
): PreviewProxyConfig {
  const preset = PREVIEW_PROXY_PRESETS[quality] ?? PREVIEW_PROXY_PRESETS['360p'];
  const dims = computeProxyDimensions(input.width, input.height, preset.maxShortEdge);
  const safeFullFps = Number.isFinite(input.fps) && input.fps > 0 ? Math.round(input.fps) : 30;
  const proxyFps = Math.max(12, Math.min(safeFullFps, preset.maxFps));
  const safeFullBitrate =
    Number.isFinite(input.bitrateBps) && input.bitrateBps > 0 ? input.bitrateBps : 4_000_000;
  const proxyBitrateBps = Math.max(200_000, Math.min(safeFullBitrate, preset.maxBitrateBps));
  const proxyBitrateMbps = Number((proxyBitrateBps / 1_000_000).toFixed(2));

  const estimatedBytes = estimateExportBytesForBitrate(
    input.totalDurationSec,
    proxyBitrateBps
  );
  const fullEstimatedBytes = estimateExportBytesForBitrate(
    input.totalDurationSec,
    safeFullBitrate
  );
  const sizeSavingsPct =
    fullEstimatedBytes > 0
      ? Math.max(0, Math.min(99, Math.round((1 - estimatedBytes / fullEstimatedBytes) * 100)))
      : 0;

  return {
    quality: preset.id,
    label: preset.label,
    width: dims.width,
    height: dims.height,
    dimensionsLabel: `${dims.width}×${dims.height}`,
    scaleFactor: dims.scaleFactor,
    fps: proxyFps,
    bitrateBps: proxyBitrateBps,
    bitrateMbps: proxyBitrateMbps,
    exportFormat: 'webm',
    codec: 'auto',
    estimatedBytes,
    fullEstimatedBytes,
    sizeSavingsPct,
  };
}

export function buildPreviewProxyJobSnapshot(
  fullSnapshot: RenderJobSnapshot,
  quality: PreviewProxyQualityId = '360p'
): { snapshot: RenderJobSnapshot; config: PreviewProxyConfig } {
  const config = buildPreviewProxyConfig(
    {
      width: fullSnapshot.width,
      height: fullSnapshot.height,
      fps: fullSnapshot.fps,
      bitrateBps: fullSnapshot.bitrateBps,
      totalDurationSec: fullSnapshot.totalDurationSec,
    },
    quality
  );

  const proxySnapshot: RenderJobSnapshot = {
    ...fullSnapshot,
    clips: fullSnapshot.clips.map((c) => ({ ...c })),
    width: config.width,
    height: config.height,
    fps: config.fps,
    bitrateBps: config.bitrateBps,
    exportFormat: 'webm',
    codec: 'auto',
    presetLabel: `Proxy Preview ${config.quality}`,
    codecShortLabel: 'Auto',
    dimensionsLabel: config.dimensionsLabel,
    destinationFolder: { ...fullSnapshot.destinationFolder },
  };

  return { snapshot: proxySnapshot, config };
}

/**
 * Generates a deterministic fingerprint of the editable timeline composition
 * so the Preview Export modal can detect when edits occurred after a proxy render.
 */
export function computeTimelineEditSignature(input: {
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  bgAudioFileId: string;
  bgAudioVolume: number;
}): string {
  const clipParts = input.clips.map((c) =>
    [
      c.assetId,
      c.durationSec,
      c.sourceStartSec,
      c.motion,
      c.transition,
      c.overlayText,
      c.overlayPosition,
      c.muted ? 'm1' : 'm0',
      c.filterPreset ?? 'none',
      c.brightness ?? 0,
      c.contrast ?? 1,
    ].join('|')
  );
  return [
    input.aspectRatio,
    input.bgAudioFileId || 'no-audio',
    Number(input.bgAudioVolume.toFixed(2)),
    clipParts.join(';;'),
  ].join('::');
}
