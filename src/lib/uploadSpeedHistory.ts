import { UploadTask } from '../types/drive';

export interface UploadSpeedSample {
  timestamp: number;
  timeLabel: string;
  throughputBps: number;
  limitBps: number;
  activeUploads: number;
}

export type UploadSpeedChartUnit = 'KB/s' | 'MB/s';

export interface UploadSpeedChartPoint {
  index: number;
  timestamp: number;
  timeLabel: string;
  throughputBps: number;
  limitBps: number;
  activeUploads: number;
  throughputValue: number;
  limitValue: number | null;
}

export interface UploadSpeedChartSeries {
  unit: UploadSpeedChartUnit;
  divisor: number;
  maxDomain: number;
  hasCap: boolean;
  currentLimitValue: number | null;
  points: UploadSpeedChartPoint[];
}

export interface UploadSpeedSummary {
  currentBps: number;
  peakBps: number;
  averageBps: number;
  utilizationPct: number | null;
  sampleCount: number;
}

export const MAX_SPEED_HISTORY_SAMPLES = 60;

const KB = 1024;
const MB = 1024 * 1024;

function sanitizeNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value;
}

function roundTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeAggregateUploadSpeed(
  tasks: Array<Pick<UploadTask, 'status' | 'measuredBytesPerSec'>>
): { throughputBps: number; activeUploads: number } {
  let throughputBps = 0;
  let activeUploads = 0;

  for (const task of tasks) {
    if (task.status === 'uploading') {
      activeUploads += 1;
      throughputBps += sanitizeNonNegative(task.measuredBytesPerSec);
    }
  }

  return { throughputBps, activeUploads };
}

export function formatSampleTimeLabel(timestamp: number): string {
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function appendUploadSpeedSample(
  history: UploadSpeedSample[],
  input: {
    timestamp?: number;
    throughputBps: number;
    limitBps: number;
    activeUploads: number;
  },
  maxSamples: number = MAX_SPEED_HISTORY_SAMPLES
): UploadSpeedSample[] {
  const ts =
    typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
      ? input.timestamp
      : Date.now();
  const nextSample: UploadSpeedSample = {
    timestamp: ts,
    timeLabel: formatSampleTimeLabel(ts),
    throughputBps: sanitizeNonNegative(input.throughputBps),
    limitBps: sanitizeNonNegative(input.limitBps),
    activeUploads: Math.max(0, Math.floor(sanitizeNonNegative(input.activeUploads))),
  };

  const limit = Math.max(1, Math.floor(maxSamples));
  const combined = [...history, nextSample];
  return combined.length > limit ? combined.slice(combined.length - limit) : combined;
}

function computeNiceAxisMax(peakScaled: number, unit: UploadSpeedChartUnit): number {
  const minCeiling = unit === 'MB/s' ? 1 : 64;
  if (peakScaled <= 0) return minCeiling;
  const padded = peakScaled * 1.15;
  if (unit === 'MB/s') {
    if (padded <= 1) return 1;
    if (padded <= 2) return 2;
    if (padded <= 5) return Math.ceil(padded * 2) / 2;
    return Math.ceil(padded);
  }
  if (padded <= 128) return Math.max(64, Math.ceil(padded / 32) * 32);
  if (padded <= 512) return Math.ceil(padded / 64) * 64;
  return Math.ceil(padded / 128) * 128;
}

export type UploadSpeedWindowSeconds = 15 | 30 | 60;

export function filterUploadSpeedHistoryByWindow(
  samples: UploadSpeedSample[],
  windowSeconds: UploadSpeedWindowSeconds
): UploadSpeedSample[] {
  if (samples.length <= 1 || windowSeconds >= 60) {
    return samples;
  }
  const latestTimestamp = samples[samples.length - 1].timestamp;
  const cutoff = latestTimestamp - windowSeconds * 1000;
  const withinWindow = samples.filter((sample) => sample.timestamp >= cutoff);
  if (withinWindow.length >= 2) {
    return withinWindow;
  }
  return samples.slice(-2);
}

export function buildUploadSpeedBaselineSeries(
  currentSpeedLimitBps: number,
  referenceTimestamp: number = Date.now()
): UploadSpeedChartSeries {
  const sanitizedLimit = sanitizeNonNegative(currentSpeedLimitBps);
  const startTs = referenceTimestamp - 15_000;
  const baselineSamples: UploadSpeedSample[] = [
    {
      timestamp: startTs,
      timeLabel: formatSampleTimeLabel(startTs),
      throughputBps: 0,
      limitBps: sanitizedLimit,
      activeUploads: 0,
    },
    {
      timestamp: referenceTimestamp,
      timeLabel: formatSampleTimeLabel(referenceTimestamp),
      throughputBps: 0,
      limitBps: sanitizedLimit,
      activeUploads: 0,
    },
  ];
  return buildUploadSpeedChartSeries(baselineSamples, sanitizedLimit);
}

export function buildUploadSpeedChartSeries(
  samples: UploadSpeedSample[],
  currentSpeedLimitBps: number
): UploadSpeedChartSeries {
  const sanitizedCurrentLimit = sanitizeNonNegative(currentSpeedLimitBps);

  let maxBps = sanitizedCurrentLimit;
  let hasCap = sanitizedCurrentLimit > 0;

  for (const s of samples) {
    if (s.throughputBps > maxBps) maxBps = s.throughputBps;
    if (s.limitBps > maxBps) maxBps = s.limitBps;
    if (s.limitBps > 0) hasCap = true;
  }

  const unit: UploadSpeedChartUnit = maxBps >= MB ? 'MB/s' : 'KB/s';
  const divisor = unit === 'MB/s' ? MB : KB;

  const points: UploadSpeedChartPoint[] = samples.map((sample, index) => ({
    index,
    timestamp: sample.timestamp,
    timeLabel: sample.timeLabel,
    throughputBps: sample.throughputBps,
    limitBps: sample.limitBps,
    activeUploads: sample.activeUploads,
    throughputValue: roundTwoDecimals(sample.throughputBps / divisor),
    limitValue: sample.limitBps > 0 ? roundTwoDecimals(sample.limitBps / divisor) : null,
  }));

  const currentLimitValue =
    sanitizedCurrentLimit > 0 ? roundTwoDecimals(sanitizedCurrentLimit / divisor) : null;

  const maxScaled = maxBps / divisor;
  const maxDomain = computeNiceAxisMax(maxScaled, unit);

  return {
    unit,
    divisor,
    maxDomain,
    hasCap,
    currentLimitValue,
    points,
  };
}

export function computeUploadSpeedSummary(
  samples: UploadSpeedSample[],
  currentSpeedLimitBps: number,
  liveUploadingBps?: number
): UploadSpeedSummary {
  const sanitizedLimit = sanitizeNonNegative(currentSpeedLimitBps);
  const currentBps =
    typeof liveUploadingBps === 'number'
      ? sanitizeNonNegative(liveUploadingBps)
      : samples.length > 0
        ? sanitizeNonNegative(samples[samples.length - 1].throughputBps)
        : 0;

  let peakBps = currentBps;
  let nonZeroSum = 0;
  let nonZeroCount = 0;

  for (const sample of samples) {
    const bps = sanitizeNonNegative(sample.throughputBps);
    if (bps > peakBps) peakBps = bps;
    if (bps > 0) {
      nonZeroSum += bps;
      nonZeroCount += 1;
    }
  }

  const averageBps = nonZeroCount > 0 ? nonZeroSum / nonZeroCount : 0;
  const utilizationPct =
    sanitizedLimit > 0
      ? Math.min(999, roundTwoDecimals((currentBps / sanitizedLimit) * 100))
      : null;

  return {
    currentBps,
    peakBps,
    averageBps,
    utilizationPct,
    sampleCount: samples.length,
  };
}

export type UploadThroughputTrend = 'up' | 'down' | 'steady' | 'idle';

export interface UploadThroughputFluctuation {
  minActiveBps: number;
  maxActiveBps: number;
  deltaBps: number;
  trend: UploadThroughputTrend;
}

export function computeThroughputFluctuation(
  samples: UploadSpeedSample[],
  liveUploadingBps?: number
): UploadThroughputFluctuation {
  let minActiveBps = Number.POSITIVE_INFINITY;
  let maxActiveBps = 0;

  for (const sample of samples) {
    const bps = sanitizeNonNegative(sample.throughputBps);
    if (bps > 0) {
      if (bps < minActiveBps) minActiveBps = bps;
      if (bps > maxActiveBps) maxActiveBps = bps;
    }
  }

  const hasLiveOverride = typeof liveUploadingBps === 'number';
  const liveBps = hasLiveOverride ? sanitizeNonNegative(liveUploadingBps) : 0;
  if (liveBps > 0) {
    if (liveBps < minActiveBps) minActiveBps = liveBps;
    if (liveBps > maxActiveBps) maxActiveBps = liveBps;
  }

  const resolvedMin = Number.isFinite(minActiveBps) ? minActiveBps : 0;
  const lastSampleBps =
    samples.length > 0 ? sanitizeNonNegative(samples[samples.length - 1].throughputBps) : 0;
  const currentBps = hasLiveOverride ? liveBps : lastSampleBps;

  if (currentBps <= 0) {
    return {
      minActiveBps: resolvedMin,
      maxActiveBps,
      deltaBps: 0,
      trend: 'idle',
    };
  }

  let previousBps: number | null = null;
  if (hasLiveOverride && samples.length > 0 && Math.abs(liveBps - lastSampleBps) >= 1) {
    previousBps = lastSampleBps;
  } else if (samples.length >= 2) {
    previousBps = sanitizeNonNegative(samples[samples.length - 2].throughputBps);
  }

  if (previousBps === null) {
    return {
      minActiveBps: resolvedMin,
      maxActiveBps,
      deltaBps: 0,
      trend: 'steady',
    };
  }

  const deltaBps = currentBps - previousBps;
  const threshold = Math.max(8 * KB, previousBps * 0.05);
  let trend: UploadThroughputTrend = 'steady';
  if (deltaBps >= threshold) {
    trend = 'up';
  } else if (deltaBps <= -threshold) {
    trend = 'down';
  }

  return {
    minActiveBps: resolvedMin,
    maxActiveBps,
    deltaBps,
    trend,
  };
}

