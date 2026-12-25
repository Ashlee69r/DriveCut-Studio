import {
  AspectRatioOption,
  OverlayAnimationPreset,
  OverlayStylePreset,
  TimelineClip,
} from '../types/drive';
import { ExportContainerFormat } from './renderProfiles';

export interface SocialPackTarget {
  id: string;
  label: string;
  aspectRatio: AspectRatioOption;
  width: number;
  height: number;
  bitrateBps: number;
  fps: number;
  exportFormat: ExportContainerFormat;
  description: string;
}

export const SOCIAL_PACK_TARGETS: ReadonlyArray<SocialPackTarget> = [
  {
    id: 'social-youtube-16-9',
    label: 'YouTube 1080p (16:9)',
    aspectRatio: '16:9',
    width: 1920,
    height: 1080,
    bitrateBps: 10_000_000,
    fps: 30,
    exportFormat: 'mp4',
    description: 'Standard widescreen HD for YouTube, LinkedIn, and desktop.',
  },
  {
    id: 'social-reels-9-16',
    label: 'Reels / Shorts (9:16)',
    aspectRatio: '9:16',
    width: 1080,
    height: 1920,
    bitrateBps: 8_000_000,
    fps: 30,
    exportFormat: 'mp4',
    description: 'Vertical full-screen for TikTok, Instagram Reels, and YouTube Shorts.',
  },
  {
    id: 'social-square-1-1',
    label: 'Square Feed (1:1)',
    aspectRatio: '1:1',
    width: 1080,
    height: 1080,
    bitrateBps: 8_000_000,
    fps: 30,
    exportFormat: 'mp4',
    description: 'Compact square format for Instagram, X, and LinkedIn feeds.',
  },
];

export interface SilenceInterval {
  startSec: number;
  endSec: number;
}

export interface AutoTrimSilenceResult {
  updatedClip: TimelineClip;
  removedSec: number;
  trimmedLeadSec: number;
  trimmedTailSec: number;
  changed: boolean;
}

/**
 * Computes a Smart Cut trim for a clip by removing leading and trailing silence
 * segments detected in the clip's audio waveform while keeping a natural 0.15s pad.
 */
export function computeAutoTrimSilenceEdits(
  clip: TimelineClip,
  silenceIntervals: ReadonlyArray<SilenceInterval>,
  options?: { padSec?: number; minClipDurationSec?: number }
): AutoTrimSilenceResult {
  const padSec = options?.padSec ?? 0.15;
  const minClipDurationSec = options?.minClipDurationSec ?? 0.8;

  if (!silenceIntervals.length || clip.durationSec <= minClipDurationSec) {
    return {
      updatedClip: clip,
      removedSec: 0,
      trimmedLeadSec: 0,
      trimmedTailSec: 0,
      changed: false,
    };
  }

  const clipStart = clip.sourceStartSec;
  const clipEnd = clipStart + clip.durationSec;

  const sorted = [...silenceIntervals]
    .filter((seg) => Number.isFinite(seg.startSec) && Number.isFinite(seg.endSec) && seg.endSec > seg.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  let newStart = clipStart;
  let newEnd = clipEnd;

  // Trim leading silence overlapping clipStart
  for (const seg of sorted) {
    if (seg.startSec <= newStart + 0.05 && seg.endSec > newStart) {
      const candidate = Math.max(newStart, seg.endSec - padSec);
      if (newEnd - candidate >= minClipDurationSec) {
        newStart = candidate;
      }
      break;
    }
  }

  // Trim trailing silence overlapping clipEnd
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const seg = sorted[i];
    if (seg.endSec >= newEnd - 0.05 && seg.startSec < newEnd) {
      const candidate = Math.min(newEnd, seg.startSec + padSec);
      if (candidate - newStart >= minClipDurationSec) {
        newEnd = candidate;
      }
      break;
    }
  }

  const trimmedLeadSec = Number(Math.max(0, newStart - clipStart).toFixed(2));
  const trimmedTailSec = Number(Math.max(0, clipEnd - newEnd).toFixed(2));
  const removedSec = Number((trimmedLeadSec + trimmedTailSec).toFixed(2));

  if (removedSec < 0.1) {
    return {
      updatedClip: clip,
      removedSec: 0,
      trimmedLeadSec: 0,
      trimmedTailSec: 0,
      changed: false,
    };
  }

  const nextDuration = Number(Math.max(minClipDurationSec, newEnd - newStart).toFixed(2));

  return {
    updatedClip: {
      ...clip,
      sourceStartSec: Number(newStart.toFixed(2)),
      durationSec: nextDuration,
    },
    removedSec,
    trimmedLeadSec,
    trimmedTailSec,
    changed: true,
  };
}

export interface DrawStyledOverlayOptions {
  text: string;
  position: 'center' | 'lower-third' | 'top';
  stylePreset?: OverlayStylePreset;
  animation?: OverlayAnimationPreset;
  elapsedInClipSec?: number;
  clipDurationSec?: number;
}

/**
 * Renders styled & animated title overlays identically on live preview and
 * WebCodecs/MediaRecorder export canvases.
 */
export function drawStyledOverlayText(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  options: DrawStyledOverlayOptions
): void {
  const cleanText = options.text.trim();
  if (!cleanText) return;

  const stylePreset: OverlayStylePreset = options.stylePreset ?? 'clean';
  const animation: OverlayAnimationPreset = options.animation ?? 'none';
  const elapsed = Math.max(0, options.elapsedInClipSec ?? 0);
  const duration = Math.max(0.5, options.clipDurationSec ?? 4);

  // Compute animation progress (0..1)
  const animWindow = Math.min(0.45, duration * 0.25);
  let alpha = 1;
  let offsetY = 0;

  if (animation === 'fade') {
    if (elapsed < animWindow) {
      alpha = Math.min(1, elapsed / animWindow);
    } else if (elapsed > duration - animWindow) {
      alpha = Math.max(0, (duration - elapsed) / animWindow);
    }
  } else if (animation === 'slide-up') {
    if (elapsed < animWindow) {
      const t = Math.min(1, elapsed / animWindow);
      const eased = 1 - Math.pow(1 - t, 3);
      alpha = eased;
      offsetY = (1 - eased) * Math.round(canvasHeight * 0.045);
    }
  }

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));

  const baseFontSize = Math.max(
    18,
    Math.round(canvasHeight * (stylePreset === 'headline' ? 0.062 : 0.046))
  );
  ctx.font = `${stylePreset === 'headline' ? '800' : '600'} ${baseFontSize}px "Inter", system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';

  const padX = Math.round(baseFontSize * 0.65);
  const padY = Math.round(baseFontSize * 0.42);
  const measured = ctx.measureText(cleanText);
  const maxBoxWidth = canvasWidth * 0.86;
  const textWidth = Math.min(measured.width, maxBoxWidth - padX * 2);
  const boxW = textWidth + padX * 2;
  const boxH = baseFontSize + padY * 2;

  let centerY = canvasHeight * 0.84;
  if (options.position === 'top') centerY = canvasHeight * 0.14;
  else if (options.position === 'center') centerY = canvasHeight * 0.5;
  centerY += offsetY;

  if (stylePreset === 'lower-third-card') {
    const leftX = Math.round(canvasWidth * 0.06);
    const accentW = Math.max(4, Math.round(canvasWidth * 0.006));
    const cardW = Math.min(maxBoxWidth, boxW + accentW + 10);
    const topY = Math.round(centerY - boxH / 2);

    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    ctx.fillRect(leftX, topY, cardW, boxH);
    ctx.fillStyle = '#2563EB';
    ctx.fillRect(leftX, topY, accentW, boxH);

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'left';
    ctx.fillText(cleanText, leftX + accentW + padX * 0.7, centerY, cardW - accentW - padX * 1.4);
  } else if (stylePreset === 'headline') {
    const leftX = Math.round((canvasWidth - boxW) / 2);
    const topY = Math.round(centerY - boxH / 2);

    ctx.fillStyle = '#2563EB';
    ctx.fillRect(leftX, topY, boxW, boxH);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(cleanText.toUpperCase(), canvasWidth / 2, centerY, maxBoxWidth - padX * 2);
  } else if (stylePreset === 'chapter-badge') {
    const leftX = Math.round(canvasWidth * 0.05);
    const topY = Math.round(centerY - boxH / 2);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
    ctx.fillRect(leftX, topY, boxW, boxH);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.15)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(leftX, topY, boxW, boxH);
    ctx.fillStyle = '#0F172A';
    ctx.textAlign = 'left';
    ctx.fillText(cleanText, leftX + padX, centerY, maxBoxWidth - padX * 2);
  } else {
    // 'clean' default
    const leftX = Math.round((canvasWidth - boxW) / 2);
    const topY = Math.round(centerY - boxH / 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(leftX, topY, boxW, boxH);
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText(cleanText, canvasWidth / 2, centerY, maxBoxWidth - padX * 2);
  }

  ctx.restore();
}
