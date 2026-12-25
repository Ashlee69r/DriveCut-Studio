import { AspectRatioOption, RenderPresetId } from '../types/drive';

export interface RenderPresetConfig {
  id: RenderPresetId;
  label: string;
  description: string;
  bitrateBps: number;
  bitrateLabel: string;
  fps: number;
}

export const RENDER_PRESETS: Record<RenderPresetId, RenderPresetConfig> = {
  '1080p-high': {
    id: '1080p-high',
    label: '1080p High',
    description: 'Full HD · Best for desktop & archive',
    bitrateBps: 8_000_000,
    bitrateLabel: '8 Mbps',
    fps: 30,
  },
  '720p-web': {
    id: '720p-web',
    label: '720p Web',
    description: 'HD · Balanced size & clarity',
    bitrateBps: 4_000_000,
    bitrateLabel: '4 Mbps',
    fps: 30,
  },
  '480p-mobile': {
    id: '480p-mobile',
    label: '480p Mobile',
    description: 'SD · Fast export & small upload',
    bitrateBps: 1_500_000,
    bitrateLabel: '1.5 Mbps',
    fps: 24,
  },
};

export const ASPECT_LABELS: Record<AspectRatioOption, string> = {
  '16:9': '16:9 Landscape',
  '9:16': '9:16 Vertical',
  '1:1': '1:1 Square',
};

export function getOutputDimensions(
  aspectRatio: AspectRatioOption,
  presetId: RenderPresetId
): { width: number; height: number } {
  if (presetId === '1080p-high') {
    if (aspectRatio === '16:9') return { width: 1920, height: 1080 };
    if (aspectRatio === '9:16') return { width: 1080, height: 1920 };
    return { width: 1080, height: 1080 };
  }
  if (presetId === '480p-mobile') {
    if (aspectRatio === '16:9') return { width: 854, height: 480 };
    if (aspectRatio === '9:16') return { width: 480, height: 854 };
    return { width: 480, height: 480 };
  }
  // 720p-web
  if (aspectRatio === '16:9') return { width: 1280, height: 720 };
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  return { width: 720, height: 720 };
}

export function estimateExportBytes(
  durationSec: number,
  presetId: RenderPresetId
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const preset = RENDER_PRESETS[presetId];
  return Math.round((preset.bitrateBps / 8) * durationSec);
}

export function computeRenderProgress(
  elapsedSec: number,
  totalDurationSec: number
): { progressPct: number; remainingSeconds: number } {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return { progressPct: 0, remainingSeconds: 0 };
  }
  const safeElapsed = Number.isFinite(elapsedSec) ? Math.max(0, elapsedSec) : 0;
  if (safeElapsed >= totalDurationSec) {
    return { progressPct: 100, remainingSeconds: 0 };
  }
  const rawPct = Math.round((safeElapsed / totalDurationSec) * 100);
  return {
    progressPct: Math.min(99, Math.max(0, rawPct)),
    remainingSeconds: Math.max(0, totalDurationSec - safeElapsed),
  };
}

export function formatRemainingTime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) {
    return 'Calculating...';
  }
  if (seconds <= 0) return '0s';
  const ceiled = Math.ceil(seconds);
  if (ceiled < 60) return `${ceiled}s`;
  const mins = Math.floor(ceiled / 60);
  const rem = ceiled % 60;
  return `${mins}m ${rem}s`;
}

export function formatRenderTimecode(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const totalTenths = Math.floor(safe * 10);
  const tenths = totalTenths % 10;
  const totalWholeSec = Math.floor(totalTenths / 10);
  const mins = Math.floor(totalWholeSec / 60);
  const secs = totalWholeSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export interface VideoExportFrameStats {
  progressPct: number;
  renderedSec: number;
  totalDurationSec: number;
  renderedFrames: number;
  totalFrames: number;
}

export function computeVideoExportFrameStats(input: {
  elapsedTimelineSec: number;
  totalDurationSec: number;
  fps: number;
  stage: 'preparing' | 'rendering' | 'finalizing';
}): VideoExportFrameStats {
  const safeDuration =
    Number.isFinite(input.totalDurationSec) && input.totalDurationSec > 0
      ? input.totalDurationSec
      : 0;
  const safeFps = Number.isFinite(input.fps) && input.fps > 0 ? input.fps : 30;
  const totalFrames = Math.max(1, Math.ceil(safeDuration * safeFps));

  if (input.stage === 'preparing') {
    return {
      progressPct: 0,
      renderedSec: 0,
      totalDurationSec: safeDuration,
      renderedFrames: 0,
      totalFrames,
    };
  }

  if (input.stage === 'finalizing') {
    return {
      progressPct: 100,
      renderedSec: safeDuration,
      totalDurationSec: safeDuration,
      renderedFrames: totalFrames,
      totalFrames,
    };
  }

  const clampedSec = Math.min(
    safeDuration,
    Math.max(0, Number.isFinite(input.elapsedTimelineSec) ? input.elapsedTimelineSec : 0)
  );
  const { progressPct } = computeRenderProgress(clampedSec, safeDuration);
  const renderedFrames = Math.min(totalFrames, Math.max(0, Math.round(clampedSec * safeFps)));

  return {
    progressPct,
    renderedSec: clampedSec,
    totalDurationSec: safeDuration,
    renderedFrames,
    totalFrames,
  };
}


