import { StudioBrandKit } from './brandKit';
import { DriveFile, KeyframeEasing, TimelineClip } from '../types/drive';

// ---------------------------------------------------------------------------
// 1. Brand-Synced Motion Graphics & Lower-Thirds Templates
// ---------------------------------------------------------------------------

export type MotionGraphicTemplateId =
  | 'lower-third-bar'
  | 'chapter-callout'
  | 'subscribe-cta'
  | 'quote-card'
  | 'stat-callout';

export type MotionGraphicPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'center';
export type MotionGraphicAnimation = 'slide-in' | 'fade-scale' | 'wipe-reveal';

export interface MotionGraphicItem {
  id: string;
  templateId: MotionGraphicTemplateId;
  title: string;
  subtitle: string;
  startSec: number;
  durationSec: number;
  position: MotionGraphicPosition;
  animation: MotionGraphicAnimation;
  accentColor: string;
  fontFamily: string;
}

export interface MotionGraphicRenderState {
  visible: boolean;
  opacity: number;
  translateXNorm: number;
  translateYNorm: number;
  scale: number;
  revealProgress: number;
}

export const MOTION_GRAPHIC_TEMPLATES: Array<{
  id: MotionGraphicTemplateId;
  label: string;
  defaultTitle: string;
  defaultSubtitle: string;
  defaultPosition: MotionGraphicPosition;
  defaultAnimation: MotionGraphicAnimation;
}> = [
  {
    id: 'lower-third-bar',
    label: 'Lower Third Speaker Bar',
    defaultTitle: 'Alex Rivera',
    defaultSubtitle: 'Creative Director · DriveCut Studio',
    defaultPosition: 'bottom-left',
    defaultAnimation: 'slide-in',
  },
  {
    id: 'chapter-callout',
    label: 'Chapter Title Banner',
    defaultTitle: '01. Zero-Upload Workflow',
    defaultSubtitle: 'Stream straight from Google Drive',
    defaultPosition: 'top-left',
    defaultAnimation: 'wipe-reveal',
  },
  {
    id: 'subscribe-cta',
    label: 'Subscribe / Follow Callout',
    defaultTitle: 'Subscribe for Weekly Breakdowns',
    defaultSubtitle: 'New tutorials every Thursday',
    defaultPosition: 'bottom-right',
    defaultAnimation: 'fade-scale',
  },
  {
    id: 'quote-card',
    label: 'Editorial Pull Quote',
    defaultTitle: 'Cut review turnaround from days to minutes.',
    defaultSubtitle: '— Production Team Benchmark',
    defaultPosition: 'center',
    defaultAnimation: 'fade-scale',
  },
  {
    id: 'stat-callout',
    label: 'Metric Spotlight',
    defaultTitle: '60 fps 4K Export',
    defaultSubtitle: 'Hardware WebCodecs + GPU FFmpeg',
    defaultPosition: 'bottom-left',
    defaultAnimation: 'slide-in',
  },
];

export function createMotionGraphicItem(
  templateId: MotionGraphicTemplateId,
  startSec: number,
  brandKit?: StudioBrandKit
): MotionGraphicItem {
  const tpl =
    MOTION_GRAPHIC_TEMPLATES.find((t) => t.id === templateId) ?? MOTION_GRAPHIC_TEMPLATES[0];
  return {
    id: `mg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    templateId: tpl.id,
    title: tpl.defaultTitle,
    subtitle: tpl.defaultSubtitle,
    startSec: Math.max(0, Number(startSec.toFixed(2))),
    durationSec: 4.0,
    position: tpl.defaultPosition,
    animation: tpl.defaultAnimation,
    accentColor: brandKit?.primaryColor || '#2563EB',
    fontFamily: brandKit?.fontFamily || 'Plus Jakarta Sans',
  };
}

function easeOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export function evaluateMotionGraphicState(
  item: MotionGraphicItem,
  timeSec: number
): MotionGraphicRenderState {
  const endSec = item.startSec + Math.max(0.2, item.durationSec);
  if (timeSec < item.startSec || timeSec > endSec) {
    return {
      visible: false,
      opacity: 0,
      translateXNorm: 0,
      translateYNorm: 0,
      scale: 1,
      revealProgress: 0,
    };
  }

  const elapsed = timeSec - item.startSec;
  const remaining = endSec - timeSec;
  const inDur = Math.min(0.4, item.durationSec * 0.25);
  const outDur = Math.min(0.35, item.durationSec * 0.25);

  const enterP = inDur > 0 ? easeOutCubic(elapsed / inDur) : 1;
  const exitP = outDur > 0 ? easeOutCubic(remaining / outDur) : 1;
  const progress = Math.min(enterP, exitP);

  let translateXNorm = 0;
  let translateYNorm = 0;
  let scale = 1;
  if (item.animation === 'slide-in') {
    translateXNorm = item.position === 'bottom-right' ? (1 - progress) * 0.14 : -(1 - progress) * 0.14;
  } else if (item.animation === 'fade-scale') {
    scale = 0.92 + 0.08 * progress;
    translateYNorm = (1 - progress) * 0.04;
  }

  return {
    visible: true,
    opacity: Number(progress.toFixed(4)),
    translateXNorm: Number(translateXNorm.toFixed(4)),
    translateYNorm: Number(translateYNorm.toFixed(4)),
    scale: Number(scale.toFixed(4)),
    revealProgress: Number(progress.toFixed(4)),
  };
}

export function renderMotionGraphicsOnCanvas(
  ctx: CanvasRenderingContext2D,
  items: MotionGraphicItem[],
  timeSec: number,
  width: number,
  height: number
): void {
  for (const item of items) {
    const state = evaluateMotionGraphicState(item, timeSec);
    if (!state.visible || state.opacity <= 0.01) continue;

    ctx.save();
    ctx.globalAlpha = state.opacity;

    const accent = /^#[0-9a-fA-F]{6}$/.test(item.accentColor) ? item.accentColor : '#2563EB';
    const fontStack = `"${item.fontFamily || 'Plus Jakarta Sans'}", system-ui, sans-serif`;
    const titlePx = Math.max(18, Math.round(height * 0.042));
    const subPx = Math.max(13, Math.round(height * 0.025));

    ctx.font = `700 ${titlePx}px ${fontStack}`;
    const titleWidth = ctx.measureText(item.title || 'Title').width;
    ctx.font = `500 ${subPx}px ${fontStack}`;
    const subWidth = ctx.measureText(item.subtitle || '').width;

    const padX = Math.round(width * 0.024);
    const padY = Math.round(height * 0.022);
    const cardW = Math.min(width * 0.72, Math.max(titleWidth, subWidth) + padX * 2 + 16);
    const cardH = titlePx + (item.subtitle ? subPx + 10 : 0) + padY * 2;
    const marginX = Math.round(width * 0.045);
    const marginY = Math.round(height * 0.065);

    let x = marginX;
    let y = height - marginY - cardH;
    if (item.position === 'bottom-right') {
      x = width - marginX - cardW;
      y = height - marginY - cardH;
    } else if (item.position === 'top-left') {
      x = marginX;
      y = marginY;
    } else if (item.position === 'center') {
      x = (width - cardW) / 2;
      y = (height - cardH) / 2;
    }

    x += state.translateXNorm * width;
    y += state.translateYNorm * height;

    if (item.animation === 'wipe-reveal') {
      ctx.beginPath();
      ctx.rect(x, y, cardW * state.revealProgress, cardH + 4);
      ctx.clip();
    } else if (state.scale !== 1) {
      const cx = x + cardW / 2;
      const cy = y + cardH / 2;
      ctx.translate(cx, cy);
      ctx.scale(state.scale, state.scale);
      ctx.translate(-cx, -cy);
    }

    // Crisp translucent surface card with subtle top accent rule (no thick left bar)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.86)';
    roundRectPath(ctx, x, y, cardW, cardH, 10);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    roundRectPath(ctx, x, y, cardW, cardH, 10);
    ctx.stroke();

    ctx.fillStyle = accent;
    ctx.fillRect(x + padX, y + padY * 0.45, Math.min(48, cardW * 0.18), 3);

    ctx.font = `700 ${titlePx}px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(item.title, x + padX, y + padY + titlePx * 0.88);

    if (item.subtitle) {
      ctx.font = `500 ${subPx}px ${fontStack}`;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.88)';
      ctx.fillText(item.subtitle, x + padX, y + padY + titlePx + subPx * 0.95 + 4);
    }

    ctx.restore();
  }
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// 2. Variable Speed Ramping & Freeze-Frame Holds
// ---------------------------------------------------------------------------

export interface SpeedRampPoint {
  id: string;
  /** Position along source clip playback (0..1 normalized progress) */
  normalizedTime: number;
  /** Playback speed multiplier (0.25x .. 4.0x) */
  speed: number;
  easing: KeyframeEasing;
}

export interface FreezeFrameHold {
  id: string;
  /** Source offset inside the clip (seconds) where the frame freezes */
  atSourceSec: number;
  /** Duration of the freeze hold in seconds (0.25 .. 10) */
  holdDurationSec: number;
  label: string;
}

export interface ClipSpeedRampConfig {
  clipId: string;
  enabled: boolean;
  points: SpeedRampPoint[];
  freezeHolds: FreezeFrameHold[];
}

export type SpeedRampPresetId = 'hero-slowmo' | 'montage-burst' | 'bullet-ramp' | 'linear-1x';

export const SPEED_RAMP_PRESETS: Record<
  SpeedRampPresetId,
  { id: SpeedRampPresetId; label: string; points: Omit<SpeedRampPoint, 'id'>[] }
> = {
  'linear-1x': {
    id: 'linear-1x',
    label: 'Constant 1.0x',
    points: [
      { normalizedTime: 0, speed: 1, easing: 'linear' },
      { normalizedTime: 1, speed: 1, easing: 'linear' },
    ],
  },
  'hero-slowmo': {
    id: 'hero-slowmo',
    label: 'Hero Slow-Mo (1x → 0.4x → 1x)',
    points: [
      { normalizedTime: 0, speed: 1, easing: 'ease-in-out' },
      { normalizedTime: 0.35, speed: 0.4, easing: 'ease-in-out' },
      { normalizedTime: 0.7, speed: 0.4, easing: 'ease-in-out' },
      { normalizedTime: 1, speed: 1, easing: 'ease-in-out' },
    ],
  },
  'montage-burst': {
    id: 'montage-burst',
    label: 'Montage Burst (1x → 2.5x → 1x)',
    points: [
      { normalizedTime: 0, speed: 1, easing: 'ease-in-out' },
      { normalizedTime: 0.3, speed: 2.5, easing: 'ease-in-out' },
      { normalizedTime: 0.75, speed: 2.5, easing: 'ease-in-out' },
      { normalizedTime: 1, speed: 1, easing: 'ease-in-out' },
    ],
  },
  'bullet-ramp': {
    id: 'bullet-ramp',
    label: 'Bullet Time (2x → 0.35x → 1.6x)',
    points: [
      { normalizedTime: 0, speed: 2.0, easing: 'ease-in-out' },
      { normalizedTime: 0.4, speed: 0.35, easing: 'ease-in-out' },
      { normalizedTime: 0.72, speed: 0.35, easing: 'ease-in-out' },
      { normalizedTime: 1, speed: 1.6, easing: 'ease-in-out' },
    ],
  },
};

export function buildSpeedRampFromPreset(
  clipId: string,
  presetId: SpeedRampPresetId
): ClipSpeedRampConfig {
  const preset = SPEED_RAMP_PRESETS[presetId] ?? SPEED_RAMP_PRESETS['linear-1x'];
  return {
    clipId,
    enabled: presetId !== 'linear-1x',
    points: preset.points.map((pt, idx) => ({
      id: `sr-${clipId}-${idx}`,
      normalizedTime: pt.normalizedTime,
      speed: pt.speed,
      easing: pt.easing,
    })),
    freezeHolds: [],
  };
}

function applyEasing(t: number, easing: KeyframeEasing): number {
  const u = Math.max(0, Math.min(1, t));
  if (easing === 'ease-in') return u * u;
  if (easing === 'ease-out') return 1 - (1 - u) * (1 - u);
  if (easing === 'ease-in-out') return u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  return u;
}

export function evaluateSpeedAtNormalizedTime(
  points: SpeedRampPoint[],
  normalizedTime: number
): number {
  if (!points || points.length === 0) return 1;
  const sorted = [...points].sort((a, b) => a.normalizedTime - b.normalizedTime);
  const t = Math.max(0, Math.min(1, normalizedTime));
  if (t <= sorted[0].normalizedTime) return clampSpeed(sorted[0].speed);
  if (t >= sorted[sorted.length - 1].normalizedTime) {
    return clampSpeed(sorted[sorted.length - 1].speed);
  }

  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (t >= a.normalizedTime && t <= b.normalizedTime) {
      const span = Math.max(1e-5, b.normalizedTime - a.normalizedTime);
      const localT = applyEasing((t - a.normalizedTime) / span, b.easing || 'linear');
      return clampSpeed(a.speed + (b.speed - a.speed) * localT);
    }
  }
  return 1;
}

function clampSpeed(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(0.25, Math.min(4, value));
}

/**
 * Computes effective output playback duration of a source clip under a variable speed curve
 * plus any freeze-frame holds using numerical Simpson/midpoint integration (64 slices).
 */
export function computeSpeedRampedDurationSec(
  sourceDurationSec: number,
  points: SpeedRampPoint[],
  freezeHolds: FreezeFrameHold[] = []
): number {
  const srcDur = Math.max(0.1, sourceDurationSec);
  const slices = 64;
  const dSrc = srcDur / slices;
  let totalOut = 0;

  for (let i = 0; i < slices; i += 1) {
    const norm = (i + 0.5) / slices;
    const speed = evaluateSpeedAtNormalizedTime(points, norm);
    totalOut += dSrc / speed;
  }

  const freezeTotal = freezeHolds.reduce(
    (sum, hold) =>
      hold.atSourceSec >= 0 && hold.atSourceSec <= srcDur
        ? sum + Math.max(0.2, Math.min(10, hold.holdDurationSec))
        : sum,
    0
  );

  return Number((totalOut + freezeTotal).toFixed(3));
}

/**
 * Maps an output timeline offset (within the clip) to the exact source frame timestamp,
 * reporting active speed and whether the playhead is currently inside a freeze-frame hold.
 */
export function mapOutputTimeToSourceTime(
  outputOffsetSec: number,
  sourceDurationSec: number,
  points: SpeedRampPoint[],
  freezeHolds: FreezeFrameHold[] = []
): { sourceTimeSec: number; activeSpeed: number; isFrozen: boolean; freezeLabel?: string } {
  const srcDur = Math.max(0.1, sourceDurationSec);
  const targetOut = Math.max(0, outputOffsetSec);
  const sortedHolds = [...freezeHolds]
    .filter((h) => h.atSourceSec >= 0 && h.atSourceSec <= srcDur && h.holdDurationSec > 0)
    .sort((a, b) => a.atSourceSec - b.atSourceSec);

  const slices = 100;
  const dSrc = srcDur / slices;
  let elapsedOut = 0;
  let holdIdx = 0;

  for (let i = 0; i < slices; i += 1) {
    const sliceStartSrc = i * dSrc;
    const sliceEndSrc = (i + 1) * dSrc;

    // Trigger any freeze holds that occur in this slice
    while (holdIdx < sortedHolds.length && sortedHolds[holdIdx].atSourceSec <= sliceStartSrc + dSrc * 0.5) {
      const hold = sortedHolds[holdIdx];
      const holdDur = Math.max(0.2, Math.min(10, hold.holdDurationSec));
      if (targetOut <= elapsedOut + holdDur) {
        return {
          sourceTimeSec: Number(hold.atSourceSec.toFixed(3)),
          activeSpeed: 0,
          isFrozen: true,
          freezeLabel: hold.label,
        };
      }
      elapsedOut += holdDur;
      holdIdx += 1;
    }

    const speed = evaluateSpeedAtNormalizedTime(points, (i + 0.5) / slices);
    const sliceOutDur = dSrc / speed;

    if (targetOut <= elapsedOut + sliceOutDur) {
      const frac = sliceOutDur > 0 ? (targetOut - elapsedOut) / sliceOutDur : 0;
      return {
        sourceTimeSec: Number(Math.min(srcDur, sliceStartSrc + frac * (sliceEndSrc - sliceStartSrc)).toFixed(3)),
        activeSpeed: Number(speed.toFixed(2)),
        isFrozen: false,
      };
    }

    elapsedOut += sliceOutDur;
  }

  return {
    sourceTimeSec: Number(srcDur.toFixed(3)),
    activeSpeed: Number(evaluateSpeedAtNormalizedTime(points, 1).toFixed(2)),
    isFrozen: false,
  };
}

// ---------------------------------------------------------------------------
// 3. Multi-Cam Angle Sync & Live Switching
// ---------------------------------------------------------------------------

export interface MultiCamAngle {
  id: string;
  label: string;
  file: DriveFile;
  /** Offset in seconds added to group timeline time to align with this camera's recording */
  syncOffsetSec: number;
  durationSec: number;
}

export interface MultiCamCut {
  id: string;
  timelineStartSec: number;
  angleId: string;
}

export interface MultiCamGroup {
  id: string;
  name: string;
  angles: MultiCamAngle[];
  cuts: MultiCamCut[];
}

/**
 * Estimates the time offset (in seconds) that aligns `targetPeaks` to `referencePeaks`
 * using normalized cross-correlation over +/- maxLagSec.
 */
export function computeAudioOffsetCorrelationSec(
  referencePeaks: number[],
  targetPeaks: number[],
  binDurationSec = 0.05,
  maxLagSec = 5
): { offsetSec: number; confidence: number } {
  if (referencePeaks.length < 4 || targetPeaks.length < 4 || binDurationSec <= 0) {
    return { offsetSec: 0, confidence: 0 };
  }

  const refMean = referencePeaks.reduce((s, v) => s + v, 0) / referencePeaks.length;
  const tgtMean = targetPeaks.reduce((s, v) => s + v, 0) / targetPeaks.length;
  const refCentered = referencePeaks.map((v) => v - refMean);
  const tgtCentered = targetPeaks.map((v) => v - tgtMean);

  const minLen = Math.min(referencePeaks.length, targetPeaks.length);
  const maxLagBins = Math.min(
    Math.floor(maxLagSec / binDurationSec),
    Math.max(1, Math.floor(minLen * 0.65))
  );

  let bestLag = 0;
  let bestScore = -Infinity;

  for (let lag = -maxLagBins; lag <= maxLagBins; lag += 1) {
    let dot = 0;
    let refNorm = 0;
    let tgtNorm = 0;
    let overlap = 0;

    for (let i = 0; i < refCentered.length; i += 1) {
      const j = i + lag;
      if (j < 0 || j >= tgtCentered.length) continue;
      const r = refCentered[i];
      const t = tgtCentered[j];
      dot += r * t;
      refNorm += r * r;
      tgtNorm += t * t;
      overlap += 1;
    }

    if (overlap < 4 || refNorm <= 1e-9 || tgtNorm <= 1e-9) continue;
    const score = dot / Math.sqrt(refNorm * tgtNorm);
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  if (!Number.isFinite(bestScore)) {
    return { offsetSec: 0, confidence: 0 };
  }

  return {
    offsetSec: Number((bestLag * binDurationSec).toFixed(2)),
    confidence: Number(Math.max(0, Math.min(1, bestScore)).toFixed(3)),
  };
}

export function resolveActiveMultiCamAngle(
  group: MultiCamGroup,
  timelineSec: number
): { angle: MultiCamAngle; sourceTimeSec: number } | null {
  if (!group.angles.length) return null;
  const sortedCuts = [...group.cuts].sort((a, b) => a.timelineStartSec - b.timelineStartSec);
  let activeAngleId = group.angles[0].id;

  for (const cut of sortedCuts) {
    if (cut.timelineStartSec <= timelineSec + 1e-4) {
      activeAngleId = cut.angleId;
    } else {
      break;
    }
  }

  const angle = group.angles.find((a) => a.id === activeAngleId) ?? group.angles[0];
  const sourceTimeSec = Math.max(
    0,
    Math.min(angle.durationSec, Number((timelineSec + angle.syncOffsetSec).toFixed(3)))
  );
  return { angle, sourceTimeSec };
}

/**
 * Flattens a Multi-Cam sequence's angle switches into sequential V1 TimelineClips ready
 * for standard editing, transitions, captions, and MP4 export.
 */
export function flattenMultiCamToTimelineClips(
  group: MultiCamGroup,
  totalDurationSec: number
): TimelineClip[] {
  if (!group.angles.length || totalDurationSec <= 0.1) return [];
  const sortedCuts = [...group.cuts]
    .filter((c) => c.timelineStartSec >= 0 && c.timelineStartSec < totalDurationSec)
    .sort((a, b) => a.timelineStartSec - b.timelineStartSec);

  const effectiveCuts: MultiCamCut[] =
    sortedCuts.length === 0 || sortedCuts[0].timelineStartSec > 0.05
      ? [{ id: 'mc-start', timelineStartSec: 0, angleId: group.angles[0].id }, ...sortedCuts]
      : sortedCuts;

  const result: TimelineClip[] = [];
  for (let i = 0; i < effectiveCuts.length; i += 1) {
    const cut = effectiveCuts[i];
    const nextStart =
      i + 1 < effectiveCuts.length ? effectiveCuts[i + 1].timelineStartSec : totalDurationSec;
    const segDur = Number(Math.max(0.2, nextStart - cut.timelineStartSec).toFixed(2));
    const angle = group.angles.find((a) => a.id === cut.angleId) ?? group.angles[0];
    const sourceStartSec = Number(
      Math.max(0, Math.min(Math.max(0, angle.durationSec - 0.2), cut.timelineStartSec + angle.syncOffsetSec)).toFixed(2)
    );
    const sourceEndSec = Number(Math.min(angle.durationSec, sourceStartSec + segDur).toFixed(2));

    result.push({
      id: `mc-clip-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      assetId: angle.file.id,
      file: angle.file,
      mediaKind: 'video',
      durationSec: Number(Math.max(0.2, sourceEndSec - sourceStartSec).toFixed(2)),
      sourceStartSec,
      sourceDurationSec: Number(Math.max(0.2, angle.durationSec).toFixed(2)),
      motion: 'static',
      transition: 'cut',
      muted: false,
      playbackRate: 1,
      overlayText: '',
      overlayPosition: 'lower-third',
    });
  }

  return result;
}
