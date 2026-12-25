import {
  buildRenderTimeHistogram,
  computeVideoExportProductivity,
  ExportLogDateRange,
  formatExportDurationMs,
  getVideoExportStatus,
  VideoExportLogEntry,
} from './videoExportLog';

export interface PeriodDeltaMetric {
  currentValue: number;
  previousValue: number;
  pctChange: number | null; // null when previous === 0
  direction: 'up' | 'down' | 'flat';
  label: string;
}

export interface ExportLogPeriodComparison {
  windowLabel: string;
  exportsDelta: PeriodDeltaMetric;
  footageDelta: PeriodDeltaMetric;
  bytesDelta: PeriodDeltaMetric;
  avgTimeDelta: PeriodDeltaMetric;
}

export interface BottleneckDiagnosticItem {
  id: string;
  severity: 'high' | 'medium' | 'info';
  title: string;
  detail: string;
  recommendation: string;
}

export interface SizeEfficiencyScatterPoint {
  entryId: string;
  filename: string;
  preset: string;
  resolution: string;
  format: 'mp4' | 'webm';
  durationSec: number;
  fileSizeMb: number;
  mbPerMin: number;
}

export interface SizeEfficiencyPresetSeries {
  preset: string;
  color: string;
  points: SizeEfficiencyScatterPoint[];
}

export interface FailureReasonGroup {
  category: string;
  count: number;
  sharePct: number;
  presets: string[];
  latestMessage: string;
  recommendedAction: string;
}

function makeDelta(currentValue: number, previousValue: number): PeriodDeltaMetric {
  if (previousValue <= 0) {
    if (currentValue <= 0) {
      return { currentValue, previousValue, pctChange: 0, direction: 'flat', label: '0%' };
    }
    return { currentValue, previousValue, pctChange: null, direction: 'up', label: 'New' };
  }
  const rawPct = ((currentValue - previousValue) / previousValue) * 100;
  const rounded = Math.round(rawPct);
  if (rounded === 0) {
    return { currentValue, previousValue, pctChange: 0, direction: 'flat', label: '0%' };
  }
  return {
    currentValue,
    previousValue,
    pctChange: rounded,
    direction: rounded > 0 ? 'up' : 'down',
    label: `${rounded > 0 ? '+' : ''}${rounded}%`,
  };
}

/**
 * Compares the active timeframe window against the immediately preceding window
 * (e.g., last 7d vs prior 7d, last 30d vs prior 30d; for 'all', compares last 7d vs prior 7d).
 */
export function computePeriodOverPeriodDeltas(
  allEntries: VideoExportLogEntry[],
  dateRange: ExportLogDateRange,
  now = Date.now()
): ExportLogPeriodComparison {
  const days = dateRange === '30d' ? 30 : 7;
  const windowMs = days * 24 * 60 * 60 * 1000;
  const currentStart = now - windowMs;
  const prevStart = now - windowMs * 2;

  const currentWindow = allEntries.filter(
    (e) => e.exportedAt >= currentStart && e.exportedAt <= now
  );
  const previousWindow = allEntries.filter(
    (e) => e.exportedAt >= prevStart && e.exportedAt < currentStart
  );

  const cur = computeVideoExportProductivity(currentWindow, now);
  const prev = computeVideoExportProductivity(previousWindow, now);

  return {
    windowLabel: `vs prior ${days}d`,
    exportsDelta: makeDelta(cur.totalExports, prev.totalExports),
    footageDelta: makeDelta(cur.totalDurationSec, prev.totalDurationSec),
    bytesDelta: makeDelta(cur.totalBytes, prev.totalBytes),
    avgTimeDelta: makeDelta(cur.avgExportTimeMs, prev.avgExportTimeMs),
  };
}

/**
 * Inspects export history to diagnose why outlier or slow renders occurred
 * and surfaces concrete, quantified optimization guidance.
 */
export function analyzeRenderBottlenecks(
  entries: VideoExportLogEntry[]
): BottleneckDiagnosticItem[] {
  const insights: BottleneckDiagnosticItem[] = [];
  const successful = entries.filter((e) => getVideoExportStatus(e) === 'success');
  const failed = entries.filter((e) => getVideoExportStatus(e) === 'failed');

  if (successful.length === 0 && failed.length === 0) return [];

  const histogram = buildRenderTimeHistogram(successful);

  // 1. High-resolution (4K / 1440p) vs 1080p or lower bottleneck
  const highRes = successful.filter(
    (e) => (e.width ?? 0) >= 2560 || (e.height ?? 0) >= 1440 || /4k|2160|1440/i.test(e.resolution + ' ' + e.preset)
  );
  const standardRes = successful.filter(
    (e) => !highRes.includes(e) && e.durationSec > 0 && e.exportTimeMs > 0
  );
  const highResWithDur = highRes.filter((e) => e.durationSec > 0 && e.exportTimeMs > 0);
  if (highResWithDur.length > 0 && standardRes.length > 0) {
    const highRate =
      highResWithDur.reduce((sum, e) => sum + e.exportTimeMs, 0) /
      highResWithDur.reduce((sum, e) => sum + e.durationSec, 0);
    const stdRate =
      standardRes.reduce((sum, e) => sum + e.exportTimeMs, 0) /
      standardRes.reduce((sum, e) => sum + e.durationSec, 0);

    if (highRate > stdRate * 1.4) {
      const speedupPct = Math.round(((highRate - stdRate) / highRate) * 100);
      insights.push({
        id: 'bottleneck-high-res',
        severity: 'high',
        title: `Ultra-HD / 4K exports are ${Number((highRate / stdRate).toFixed(1))}× slower per second of footage`,
        detail: `${highResWithDur.length} high-res render${highResWithDur.length === 1 ? '' : 's'} averaged ${(highRate / 1000).toFixed(2)}s per 1s of video vs ${(stdRate / 1000).toFixed(2)}s on standard HD presets.`,
        recommendation: `Use 1080p for drafts and social deliverables to save ~${speedupPct}% render time.`,
      });
    }
  }

  // 2. Container comparison (WebM vs MP4)
  const mp4Entries = successful.filter((e) => e.format === 'mp4' && e.durationSec > 0 && e.exportTimeMs > 0);
  const webmEntries = successful.filter((e) => e.format === 'webm' && e.durationSec > 0 && e.exportTimeMs > 0);
  if (mp4Entries.length > 0 && webmEntries.length > 0) {
    const mp4Rate =
      mp4Entries.reduce((s, e) => s + e.exportTimeMs, 0) /
      mp4Entries.reduce((s, e) => s + e.durationSec, 0);
    const webmRate =
      webmEntries.reduce((s, e) => s + e.exportTimeMs, 0) /
      webmEntries.reduce((s, e) => s + e.durationSec, 0);
    if (webmRate > mp4Rate * 1.35) {
      const pct = Math.round(((webmRate - mp4Rate) / webmRate) * 100);
      insights.push({
        id: 'bottleneck-container',
        severity: 'medium',
        title: `Hardware MP4 encoding outperforms WebM by ~${pct}%`,
        detail: `MP4 exports averaged ${(mp4Rate / 1000).toFixed(2)}s/s vs ${(webmRate / 1000).toFixed(2)}s/s for WebM.`,
        recommendation: 'Prefer MP4 (H.264 WebCodecs) with Hardware Acceleration enabled for faster turnaround.',
      });
    } else if (mp4Rate > webmRate * 1.35) {
      const pct = Math.round(((mp4Rate - webmRate) / mp4Rate) * 100);
      insights.push({
        id: 'bottleneck-container',
        severity: 'medium',
        title: `WebM renders are ~${pct}% faster on this browser`,
        detail: `WebM averaged ${(webmRate / 1000).toFixed(2)}s/s vs ${(mp4Rate / 1000).toFixed(2)}s/s for MP4.`,
        recommendation: 'Use WebM (VP8/VP9) for rapid review cuts on this hardware profile.',
      });
    }
  }

  // 3. Outlier alert
  if (histogram.outliers.length > 0) {
    const slowest = histogram.outliers[0];
    const outlierEntry = successful.find((e) => e.id === slowest.entryId);
    const reasons: string[] = [];
    if (/4k|2160|3840/i.test(slowest.resolution + ' ' + slowest.preset)) reasons.push('4K resolution');
    if ((outlierEntry?.clipCount ?? 0) >= 5) reasons.push(`${outlierEntry?.clipCount} clips`);
    if (slowest.format === 'webm') reasons.push('WebM software encoding');
    const reasonText =
      reasons.length > 0 ? `Likely driven by ${reasons.join(' + ')}.` : 'Significantly above your median render duration.';
    insights.push({
      id: 'bottleneck-outlier',
      severity: 'high',
      title: `Slow outlier detected: ${slowest.filename} (${formatExportDurationMs(slowest.exportTimeMs)})`,
      detail: `${reasonText} Median render time is ${formatExportDurationMs(histogram.medianSec * 1000)}.`,
      recommendation: 'Run a 360p Proxy Preview first before committing to full-resolution renders on heavy projects.',
    });
  }

  // 4. Failure rate alert
  if (failed.length > 0) {
    const failRate = Math.round((failed.length / entries.length) * 100);
    insights.push({
      id: 'bottleneck-failures',
      severity: failRate >= 20 ? 'high' : 'medium',
      title: `${failed.length} failed export attempt${failed.length === 1 ? '' : 's'} (${failRate}% failure rate)`,
      detail: `Most recent error: ${failed[0].errorMessage || 'Encoder error'} (${failed[0].preset}).`,
      recommendation: 'Switch to Safe Fallback (1080p VP8 WebM · 8 Mbps) or inspect browser codecs in Settings.',
    });
  }

  return insights.slice(0, 3);
}

const SCATTER_PRESET_COLORS = [
  '#2563EB', // blue
  '#0D9488', // teal
  '#7C3AED', // violet
  '#D97706', // amber
  '#E11D48', // rose
];

/**
 * Builds grouped scatter series of File Size (MB) vs. Video Duration (seconds)
 * so editors can spot oversized bitrates across presets.
 */
export function buildSizeEfficiencyScatterSeries(
  entries: VideoExportLogEntry[]
): SizeEfficiencyPresetSeries[] {
  const grouped = new Map<string, SizeEfficiencyScatterPoint[]>();

  for (const entry of entries) {
    if (getVideoExportStatus(entry) !== 'success') continue;
    if (entry.durationSec <= 0 || entry.fileSizeBytes <= 0) continue;

    const fileSizeMb = Number((entry.fileSizeBytes / (1024 * 1024)).toFixed(2));
    const mbPerMin = Number((fileSizeMb / (entry.durationSec / 60)).toFixed(1));
    const presetKey = entry.preset || 'Custom';

    const list = grouped.get(presetKey) ?? [];
    list.push({
      entryId: entry.id,
      filename: entry.filename,
      preset: presetKey,
      resolution: entry.resolution,
      format: entry.format,
      durationSec: Number(entry.durationSec.toFixed(1)),
      fileSizeMb,
      mbPerMin,
    });
    grouped.set(presetKey, list);
  }

  return Array.from(grouped.entries())
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 5)
    .map(([preset, points], idx) => ({
      preset,
      color: SCATTER_PRESET_COLORS[idx % SCATTER_PRESET_COLORS.length],
      points,
    }));
}

function classifyFailureMessage(msg?: string): { category: string; action: string } {
  const lower = (msg || '').toLowerCase();
  if (/timeout|timed out|stall|hang/i.test(lower)) {
    return {
      category: 'Encoder Timeout',
      action: 'Lower resolution to 1080p or switch to 1080p VP8 WebM software fallback.',
    };
  }
  if (/unsupported|codec|avc|h\.264|webcodecs|profile|level/i.test(lower)) {
    return {
      category: 'Unsupported Codec / Profile',
      action: 'Use 1080p WebM (VP8) or check the live Codec Matrix in Settings.',
    };
  }
  if (/memory|oom|allocation|quota|buffer/i.test(lower)) {
    return {
      category: 'Memory / Buffer Limit',
      action: 'Close extra tabs, lower bitrate to 8 Mbps, or render shorter segments.',
    };
  }
  if (/cancel|abort/i.test(lower)) {
    return {
      category: 'Cancelled / Interrupted',
      action: 'Retry from the Render Queue when ready.',
    };
  }
  return {
    category: 'General Render Error',
    action: 'Apply the Safe 1080p WebM Fallback preset and retry.',
  };
}

/**
 * Groups failed exports by normalized root cause for quick diagnostics.
 */
export function buildFailureDiagnostics(
  entries: VideoExportLogEntry[]
): FailureReasonGroup[] {
  const failed = entries.filter((e) => getVideoExportStatus(e) === 'failed');
  if (failed.length === 0) return [];

  const map = new Map<
    string,
    {
      count: number;
      presets: Set<string>;
      latestMessage: string;
      latestTs: number;
      recommendedAction: string;
    }
  >();

  for (const entry of failed) {
    const { category, action } = classifyFailureMessage(entry.errorMessage);
    const existing = map.get(category);
    if (!existing) {
      map.set(category, {
        count: 1,
        presets: new Set([entry.preset]),
        latestMessage: entry.errorMessage || 'Unknown render failure',
        latestTs: entry.exportedAt,
        recommendedAction: action,
      });
    } else {
      existing.count += 1;
      existing.presets.add(entry.preset);
      if (entry.exportedAt >= existing.latestTs) {
        existing.latestTs = entry.exportedAt;
        existing.latestMessage = entry.errorMessage || existing.latestMessage;
      }
    }
  }

  return Array.from(map.entries())
    .map(([category, data]) => ({
      category,
      count: data.count,
      sharePct: Math.round((data.count / failed.length) * 100),
      presets: Array.from(data.presets),
      latestMessage: data.latestMessage,
      recommendedAction: data.recommendedAction,
    }))
    .sort((a, b) => b.count - a.count);
}
