import { escapeCsvCell } from './activityLog';
import type { RenderJobOutput, RenderQueueJob } from './renderQueue';

export const MAX_VIDEO_EXPORT_LOG_ENTRIES = 250;
export const EXPORT_SESSION_GAP_MS = 30 * 60 * 1000;

export type VideoExportFormat = 'mp4' | 'webm';
export type VideoExportStatus = 'success' | 'failed';

export interface VideoExportLogEntry {
  id: string;
  jobId?: string;
  sessionId?: string;
  status?: VideoExportStatus;
  errorMessage?: string;
  filename: string;
  preset: string;
  resolution: string;
  width?: number;
  height?: number;
  fps?: number;
  format: VideoExportFormat;
  durationSec: number;
  totalClipsDurationSec?: number;
  fileSizeBytes: number;
  exportTimeMs: number;
  exportedAt: number;
  clipCount?: number;
  notes?: string;
}

export interface RecordVideoExportInput {
  jobId?: string;
  sessionId?: string;
  status?: VideoExportStatus;
  errorMessage?: string;
  filename: string;
  preset: string;
  resolution: string;
  width?: number;
  height?: number;
  fps?: number;
  format?: VideoExportFormat;
  durationSec: number;
  totalClipsDurationSec?: number;
  fileSizeBytes: number;
  exportTimeMs: number;
  exportedAt?: number;
  clipCount?: number;
  notes?: string;
}

export interface VideoExportSessionTotal {
  sessionKey: string;
  totalDurationSec: number;
  exportCount: number;
  totalClips: number;
}

export interface VideoExportProductivityStats {
  totalExports: number;
  failedExports: number;
  totalAttempts: number;
  successRatePct: number;
  exportsToday: number;
  exportsLast7Days: number;
  totalDurationSec: number;
  totalBytes: number;
  totalExportTimeMs: number;
  avgExportTimeMs: number;
  mostUsedPreset: string | null;
}

export function getVideoExportStatus(
  entry: Pick<VideoExportLogEntry, 'status'>
): VideoExportStatus {
  return entry.status === 'failed' ? 'failed' : 'success';
}

export function getVideoExportLogStorageKey(userKey: string): string {
  return `drivecut_video_export_log_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

const SESSION_STORAGE_KEY = 'drivecut_video_export_session_id';
let fallbackSessionId: string | null = null;

/**
 * Returns a stable identifier for the active Video Studio session so multiple
 * completed renders in the same session can be aggregated together.
 */
export function getCurrentVideoExportSessionId(): string {
  try {
    if (typeof globalThis !== 'undefined' && 'sessionStorage' in globalThis) {
      const existing = globalThis.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (existing && existing.trim()) return existing.trim();
      const created = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      globalThis.sessionStorage.setItem(SESSION_STORAGE_KEY, created);
      return created;
    }
  } catch {
    // Ignore restricted storage contexts
  }
  if (!fallbackSessionId) {
    fallbackSessionId = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
  return fallbackSessionId;
}

function inferExportFormat(filename: string, rawFormat?: unknown): VideoExportFormat {
  if (rawFormat === 'mp4' || rawFormat === 'webm') return rawFormat;
  return filename.trim().toLowerCase().endsWith('.mp4') ? 'mp4' : 'webm';
}

function toSafeNonNegative(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

function sanitizeEntry(raw: unknown): VideoExportLogEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const filename = typeof obj.filename === 'string' ? obj.filename.trim() : '';
  if (!filename) return null;

  const id =
    typeof obj.id === 'string' && obj.id.trim()
      ? obj.id.trim()
      : `vexp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const preset =
    typeof obj.preset === 'string' && obj.preset.trim() ? obj.preset.trim() : 'Custom';
  const resolution =
    typeof obj.resolution === 'string' && obj.resolution.trim()
      ? obj.resolution.trim()
      : 'Unknown';

  const entry: VideoExportLogEntry = {
    id,
    filename,
    preset,
    resolution,
    format: inferExportFormat(filename, obj.format),
    durationSec: toSafeNonNegative(obj.durationSec, 0),
    fileSizeBytes: Math.round(toSafeNonNegative(obj.fileSizeBytes, 0)),
    exportTimeMs: Math.round(toSafeNonNegative(obj.exportTimeMs, 0)),
    exportedAt:
      typeof obj.exportedAt === 'number' && Number.isFinite(obj.exportedAt)
        ? obj.exportedAt
        : Date.now(),
  };

  if (typeof obj.jobId === 'string' && obj.jobId.trim()) {
    entry.jobId = obj.jobId.trim();
  }
  if (typeof obj.sessionId === 'string' && obj.sessionId.trim()) {
    entry.sessionId = obj.sessionId.trim();
  }
  if (obj.status === 'failed' || obj.status === 'success') {
    entry.status = obj.status;
  }
  if (typeof obj.errorMessage === 'string' && obj.errorMessage.trim()) {
    entry.errorMessage = obj.errorMessage.trim();
  }
  if (
    typeof obj.totalClipsDurationSec === 'number' &&
    Number.isFinite(obj.totalClipsDurationSec) &&
    obj.totalClipsDurationSec >= 0
  ) {
    entry.totalClipsDurationSec = obj.totalClipsDurationSec;
  }
  if (typeof obj.width === 'number' && Number.isFinite(obj.width) && obj.width > 0) {
    entry.width = Math.round(obj.width);
  }
  if (typeof obj.height === 'number' && Number.isFinite(obj.height) && obj.height > 0) {
    entry.height = Math.round(obj.height);
  }
  if (typeof obj.fps === 'number' && Number.isFinite(obj.fps) && obj.fps > 0) {
    entry.fps = Math.round(obj.fps);
  }
  if (
    typeof obj.clipCount === 'number' &&
    Number.isFinite(obj.clipCount) &&
    obj.clipCount >= 0
  ) {
    entry.clipCount = Math.round(obj.clipCount);
  }
  if (typeof obj.notes === 'string' && obj.notes.trim()) {
    entry.notes = obj.notes.trim().slice(0, 240);
  }

  return entry;
}

export function updateVideoExportLogEntryNote(
  entries: ReadonlyArray<VideoExportLogEntry>,
  entryId: string,
  rawNote: string
): VideoExportLogEntry[] {
  const cleaned = rawNote.replace(/\s+/g, ' ').trim().slice(0, 240);
  return entries.map((entry) => {
    if (entry.id !== entryId) return entry;
    if (!cleaned) {
      const { notes: _removed, ...rest } = entry;
      return rest;
    }
    return { ...entry, notes: cleaned };
  });
}

export function loadVideoExportLog(userKey: string): VideoExportLogEntry[] {
  try {
    const raw = getStorage()?.getItem(getVideoExportLogStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const entries: VideoExportLogEntry[] = [];
    for (const item of parsed) {
      const clean = sanitizeEntry(item);
      if (clean) {
        entries.push(clean);
        if (entries.length >= MAX_VIDEO_EXPORT_LOG_ENTRIES) break;
      }
    }
    return entries;
  } catch {
    return [];
  }
}

export function saveVideoExportLog(
  userKey: string,
  entries: ReadonlyArray<VideoExportLogEntry>
): void {
  try {
    getStorage()?.setItem(
      getVideoExportLogStorageKey(userKey),
      JSON.stringify(entries.slice(0, MAX_VIDEO_EXPORT_LOG_ENTRIES))
    );
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function clearVideoExportLog(userKey: string): void {
  try {
    getStorage()?.removeItem(getVideoExportLogStorageKey(userKey));
  } catch {
    // Ignore storage errors
  }
}

export function createVideoExportLogEntry(
  input: RecordVideoExportInput
): VideoExportLogEntry {
  const filename = input.filename.trim() || 'drivecut-export.webm';
  const exportedAt =
    typeof input.exportedAt === 'number' && Number.isFinite(input.exportedAt)
      ? input.exportedAt
      : Date.now();

  const entry: VideoExportLogEntry = {
    id: `vexp-${exportedAt}-${Math.random().toString(36).slice(2, 7)}`,
    filename,
    preset: input.preset.trim() || 'Custom',
    resolution: input.resolution.trim() || 'Unknown',
    format: inferExportFormat(filename, input.format),
    durationSec: toSafeNonNegative(input.durationSec, 0),
    fileSizeBytes: Math.round(toSafeNonNegative(input.fileSizeBytes, 0)),
    exportTimeMs: Math.round(toSafeNonNegative(input.exportTimeMs, 0)),
    exportedAt,
  };

  if (input.jobId && input.jobId.trim()) {
    entry.jobId = input.jobId.trim();
  }
  if (input.sessionId && input.sessionId.trim()) {
    entry.sessionId = input.sessionId.trim();
  }
  if (input.status === 'failed' || input.status === 'success') {
    entry.status = input.status;
  }
  if (input.errorMessage && input.errorMessage.trim()) {
    entry.errorMessage = input.errorMessage.trim();
  }
  if (
    typeof input.totalClipsDurationSec === 'number' &&
    Number.isFinite(input.totalClipsDurationSec) &&
    input.totalClipsDurationSec >= 0
  ) {
    entry.totalClipsDurationSec = input.totalClipsDurationSec;
  }
  if (typeof input.width === 'number' && Number.isFinite(input.width) && input.width > 0) {
    entry.width = Math.round(input.width);
  }
  if (typeof input.height === 'number' && Number.isFinite(input.height) && input.height > 0) {
    entry.height = Math.round(input.height);
  }
  if (typeof input.fps === 'number' && Number.isFinite(input.fps) && input.fps > 0) {
    entry.fps = Math.round(input.fps);
  }
  if (
    typeof input.clipCount === 'number' &&
    Number.isFinite(input.clipCount) &&
    input.clipCount >= 0
  ) {
    entry.clipCount = Math.round(input.clipCount);
  }

  return entry;
}

export function appendVideoExportLogEntry(
  entries: ReadonlyArray<VideoExportLogEntry>,
  input: RecordVideoExportInput
): VideoExportLogEntry[] {
  const nextEntry = createVideoExportLogEntry(input);
  const filtered = nextEntry.jobId
    ? entries.filter((item) => item.jobId !== nextEntry.jobId)
    : entries.slice();
  return [nextEntry, ...filtered].slice(0, MAX_VIDEO_EXPORT_LOG_ENTRIES);
}

export function removeVideoExportLogEntry(
  entries: ReadonlyArray<VideoExportLogEntry>,
  entryId: string
): VideoExportLogEntry[] {
  return entries.filter((item) => item.id !== entryId);
}

export function createVideoExportInputFromRenderJob(
  job: RenderQueueJob,
  output: RenderJobOutput,
  completedAt = Date.now(),
  startedAtOverride?: number,
  sessionId?: string
): RecordVideoExportInput {
  const startTs =
    typeof startedAtOverride === 'number' && Number.isFinite(startedAtOverride)
      ? startedAtOverride
      : typeof job.startedAt === 'number' && Number.isFinite(job.startedAt)
        ? job.startedAt
        : job.createdAt;
  const exportTimeMs = Math.max(0, Math.round(completedAt - startTs));

  let clipsDurationSum = 0;
  let hasExplicitClipDurations = false;
  for (const clip of job.snapshot.clips) {
    if (
      clip &&
      typeof clip.durationSec === 'number' &&
      Number.isFinite(clip.durationSec) &&
      clip.durationSec > 0
    ) {
      clipsDurationSum += clip.durationSec;
      hasExplicitClipDurations = true;
    }
  }
  const resolvedOutputDurationSec =
    typeof output.durationSec === 'number' &&
    Number.isFinite(output.durationSec) &&
    output.durationSec > 0
      ? Number(output.durationSec.toFixed(2))
      : null;

  const effectiveDurationSec =
    resolvedOutputDurationSec ?? toSafeNonNegative(job.snapshot.totalDurationSec, 0);

  const totalClipsDurationSec =
    job.snapshot.useSourceDuration && resolvedOutputDurationSec !== null
      ? resolvedOutputDurationSec
      : hasExplicitClipDurations
        ? Number(clipsDurationSum.toFixed(2))
        : effectiveDurationSec;

  return {
    jobId: job.id,
    sessionId: sessionId?.trim() || getCurrentVideoExportSessionId(),
    status: 'success',
    filename: output.file.name || `drivecut-render.${output.format}`,
    preset: output.presetLabel || job.snapshot.presetLabel,
    resolution:
      output.dimensions ||
      job.snapshot.dimensionsLabel ||
      `${job.snapshot.width}×${job.snapshot.height}`,
    width: job.snapshot.width,
    height: job.snapshot.height,
    fps: job.snapshot.fps,
    format: output.format || job.snapshot.exportFormat,
    durationSec: effectiveDurationSec,
    totalClipsDurationSec,
    fileSizeBytes: output.file.size,
    exportTimeMs,
    exportedAt: completedAt,
    clipCount: job.snapshot.clips.length,
  };
}

export function createFailedVideoExportInputFromRenderJob(
  job: RenderQueueJob,
  errorMessage: string,
  failedAt = Date.now(),
  startedAtOverride?: number,
  sessionId?: string
): RecordVideoExportInput {
  const startTs =
    typeof startedAtOverride === 'number' && Number.isFinite(startedAtOverride)
      ? startedAtOverride
      : typeof job.startedAt === 'number' && Number.isFinite(job.startedAt)
        ? job.startedAt
        : job.createdAt;
  const exportTimeMs = Math.max(0, Math.round(failedAt - startTs));

  let clipsDurationSum = 0;
  let hasExplicitClipDurations = false;
  for (const clip of job.snapshot.clips) {
    if (
      clip &&
      typeof clip.durationSec === 'number' &&
      Number.isFinite(clip.durationSec) &&
      clip.durationSec > 0
    ) {
      clipsDurationSum += clip.durationSec;
      hasExplicitClipDurations = true;
    }
  }
  const totalClipsDurationSec = hasExplicitClipDurations
    ? Number(clipsDurationSum.toFixed(2))
    : toSafeNonNegative(job.snapshot.totalDurationSec, 0);

  const presetSlug = job.snapshot.presetLabel
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'render';

  return {
    sessionId: sessionId?.trim() || getCurrentVideoExportSessionId(),
    status: 'failed',
    errorMessage: errorMessage.trim() || 'Failed to render video export.',
    filename: `drivecut-${presetSlug}.${job.snapshot.exportFormat}`,
    preset: job.snapshot.presetLabel,
    resolution:
      job.snapshot.dimensionsLabel ||
      `${job.snapshot.width}×${job.snapshot.height}`,
    width: job.snapshot.width,
    height: job.snapshot.height,
    fps: job.snapshot.fps,
    format: job.snapshot.exportFormat,
    durationSec: job.snapshot.totalDurationSec,
    totalClipsDurationSec,
    fileSizeBytes: 0,
    exportTimeMs,
    exportedAt: failedAt,
    clipCount: job.snapshot.clips.length,
  };
}

/**
 * Calculates the total duration of all clips exported within each export session.
 * Entries sharing an explicit `sessionId` are grouped together; legacy entries without a
 * `sessionId` are grouped into sessions when exported within `sessionGapMs` of one another.
 */
export function computeSessionTotalDurations(
  entries: ReadonlyArray<VideoExportLogEntry>,
  sessionGapMs = EXPORT_SESSION_GAP_MS
): Map<string, VideoExportSessionTotal> {
  const result = new Map<string, VideoExportSessionTotal>();
  if (entries.length === 0) return result;

  const entrySessionKeys = new Map<string, string>();
  const legacyEntries: VideoExportLogEntry[] = [];

  for (const entry of entries) {
    if (entry.sessionId && entry.sessionId.trim()) {
      entrySessionKeys.set(entry.id, `session:${entry.sessionId.trim()}`);
    } else {
      legacyEntries.push(entry);
    }
  }

  if (legacyEntries.length > 0) {
    const chronological = [...legacyEntries].sort((a, b) => a.exportedAt - b.exportedAt);
    let legacyGroupIndex = 0;
    let prevExportedAt: number | null = null;
    for (const entry of chronological) {
      if (
        prevExportedAt !== null &&
        Math.abs(entry.exportedAt - prevExportedAt) > sessionGapMs
      ) {
        legacyGroupIndex += 1;
      }
      entrySessionKeys.set(entry.id, `inferred:${legacyGroupIndex}`);
      prevExportedAt = entry.exportedAt;
    }
  }

  const aggregates = new Map<string, VideoExportSessionTotal>();
  for (const entry of entries) {
    const sessionKey = entrySessionKeys.get(entry.id) ?? `single:${entry.id}`;
    const clipDuration =
      typeof entry.totalClipsDurationSec === 'number' &&
      Number.isFinite(entry.totalClipsDurationSec) &&
      entry.totalClipsDurationSec >= 0
        ? entry.totalClipsDurationSec
        : toSafeNonNegative(entry.durationSec, 0);
    const clipsInJob =
      typeof entry.clipCount === 'number' &&
      Number.isFinite(entry.clipCount) &&
      entry.clipCount > 0
        ? Math.round(entry.clipCount)
        : 0;

    const existing = aggregates.get(sessionKey);
    if (existing) {
      existing.totalDurationSec = Number(
        (existing.totalDurationSec + clipDuration).toFixed(2)
      );
      existing.exportCount += 1;
      existing.totalClips += clipsInJob;
    } else {
      aggregates.set(sessionKey, {
        sessionKey,
        totalDurationSec: Number(clipDuration.toFixed(2)),
        exportCount: 1,
        totalClips: clipsInJob,
      });
    }
  }

  for (const entry of entries) {
    const sessionKey = entrySessionKeys.get(entry.id) ?? `single:${entry.id}`;
    const summary = aggregates.get(sessionKey);
    if (summary) {
      result.set(entry.id, summary);
    }
  }

  return result;
}

export function computeVideoExportProductivity(
  entries: ReadonlyArray<VideoExportLogEntry>,
  now = Date.now()
): VideoExportProductivityStats {
  if (entries.length === 0) {
    return {
      totalExports: 0,
      failedExports: 0,
      totalAttempts: 0,
      successRatePct: 0,
      exportsToday: 0,
      exportsLast7Days: 0,
      totalDurationSec: 0,
      totalBytes: 0,
      totalExportTimeMs: 0,
      avgExportTimeMs: 0,
      mostUsedPreset: null,
    };
  }

  const nowDate = new Date(now);
  const startOfTodayMs = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate()
  ).getTime();
  const sevenDaysAgoMs = now - 7 * 24 * 60 * 60 * 1000;

  let successfulCount = 0;
  let failedExports = 0;
  let exportsToday = 0;
  let exportsLast7Days = 0;
  let totalDurationSec = 0;
  let totalBytes = 0;
  let totalExportTimeMs = 0;
  const presetCounts = new Map<string, number>();

  for (const entry of entries) {
    if (getVideoExportStatus(entry) === 'failed') {
      failedExports += 1;
      continue;
    }

    successfulCount += 1;
    if (entry.exportedAt >= startOfTodayMs) {
      exportsToday += 1;
    }
    if (entry.exportedAt >= sevenDaysAgoMs) {
      exportsLast7Days += 1;
    }
    totalDurationSec += toSafeNonNegative(entry.durationSec, 0);
    totalBytes += toSafeNonNegative(entry.fileSizeBytes, 0);
    totalExportTimeMs += toSafeNonNegative(entry.exportTimeMs, 0);

    const presetName = entry.preset.trim();
    if (presetName) {
      presetCounts.set(presetName, (presetCounts.get(presetName) ?? 0) + 1);
    }
  }

  let mostUsedPreset: string | null = null;
  let highestCount = 0;
  for (const [presetName, count] of presetCounts.entries()) {
    if (count > highestCount) {
      highestCount = count;
      mostUsedPreset = presetName;
    }
  }

  const totalAttempts = entries.length;
  const successRatePct =
    totalAttempts > 0
      ? Number(((successfulCount / totalAttempts) * 100).toFixed(1))
      : 0;

  return {
    totalExports: successfulCount,
    failedExports,
    totalAttempts,
    successRatePct,
    exportsToday,
    exportsLast7Days,
    totalDurationSec,
    totalBytes,
    totalExportTimeMs,
    avgExportTimeMs:
      successfulCount > 0 ? Math.round(totalExportTimeMs / successfulCount) : 0,
    mostUsedPreset,
  };
}

export function formatExportDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSec = ms / 1000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const roundedSec = Math.round(totalSec);
  const hours = Math.floor(roundedSec / 3600);
  const minutes = Math.floor((roundedSec % 3600) / 60);
  const seconds = roundedSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function formatVideoDurationSec(durationSec: number): string {
  if (!Number.isFinite(durationSec) || durationSec < 0) return '0:00';
  const rounded = Math.round(durationSec);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function buildVideoExportLogCsv(
  entries: ReadonlyArray<VideoExportLogEntry>,
  options: { includeBom?: boolean } = {}
): string {
  const { includeBom = true } = options;
  const sessionTotals = computeSessionTotalDurations(entries);
  const headers = [
    'Exported At (ISO)',
    'Filename',
    'Preset',
    'Resolution',
    'FPS',
    'Format',
    'Duration (s)',
    'Total Duration (Session s)',
    'File Size (Bytes)',
    'Export Time (ms)',
    'Export Time',
    'Clips',
    'Status',
    'Error',
  ];

  const rows = entries.map((entry) => {
    const iso = Number.isFinite(entry.exportedAt)
      ? new Date(entry.exportedAt).toISOString()
      : '';
    const sessionTotalSec =
      sessionTotals.get(entry.id)?.totalDurationSec ?? entry.durationSec;
    const status = getVideoExportStatus(entry);
    return [
      iso,
      entry.filename,
      entry.preset,
      entry.resolution,
      entry.fps ?? '',
      entry.format.toUpperCase(),
      Number(entry.durationSec.toFixed(2)),
      Number(sessionTotalSec.toFixed(2)),
      entry.fileSizeBytes,
      entry.exportTimeMs,
      formatExportDurationMs(entry.exportTimeMs),
      entry.clipCount ?? '',
      status,
      entry.errorMessage ?? '',
    ];
  });

  const body = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ].join('\r\n');

  return includeBom ? `\uFEFF${body}` : body;
}

export function formatVideoExportLogCsvFilename(date: Date = new Date()): string {
  const isoDate = Number.isNaN(date.getTime())
    ? new Date().toISOString().slice(0, 10)
    : date.toISOString().slice(0, 10);
  return `drivecut-video-export-log-${isoDate}.csv`;
}

export interface WeeklyRenderDurationDayPoint {
  dateKey: string;
  dayLabel: string;
  fullDateLabel: string;
  isToday: boolean;
  jobCount: number;
  totalExportTimeMs: number;
  totalExportTimeSec: number;
  avgExportTimeMs: number;
  totalVideoDurationSec: number;
  totalBytes: number;
}

export interface WeeklyRenderDurationSummary {
  days: WeeklyRenderDurationDayPoint[];
  totalJobs: number;
  totalExportTimeMs: number;
  totalVideoDurationSec: number;
  avgExportTimeMs: number;
  activeDaysCount: number;
  peakDay: WeeklyRenderDurationDayPoint | null;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Aggregates completed render job durations across the trailing 7 local calendar days
 * (from 6 days ago through today) for the Video Studio weekly bar chart.
 */
export function buildWeeklyRenderDurationSeries(
  entries: ReadonlyArray<VideoExportLogEntry>,
  now = Date.now()
): WeeklyRenderDurationSummary {
  const anchor = new Date(now);
  const startOfToday = new Date(
    anchor.getFullYear(),
    anchor.getMonth(),
    anchor.getDate()
  );

  const days: WeeklyRenderDurationDayPoint[] = [];
  const bucketByKey = new Map<string, WeeklyRenderDurationDayPoint>();

  for (let offset = 6; offset >= 0; offset -= 1) {
    const dayDate = new Date(
      startOfToday.getFullYear(),
      startOfToday.getMonth(),
      startOfToday.getDate() - offset
    );
    const dateKey = toLocalDateKey(dayDate);
    const dayLabel = dayDate.toLocaleDateString(undefined, { weekday: 'short' });
    const fullDateLabel = dayDate.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

    const bucket: WeeklyRenderDurationDayPoint = {
      dateKey,
      dayLabel,
      fullDateLabel,
      isToday: offset === 0,
      jobCount: 0,
      totalExportTimeMs: 0,
      totalExportTimeSec: 0,
      avgExportTimeMs: 0,
      totalVideoDurationSec: 0,
      totalBytes: 0,
    };
    days.push(bucket);
    bucketByKey.set(dateKey, bucket);
  }

  for (const entry of entries) {
    if (getVideoExportStatus(entry) === 'failed') continue;
    if (!Number.isFinite(entry.exportedAt)) continue;
    const entryDate = new Date(entry.exportedAt);
    if (Number.isNaN(entryDate.getTime())) continue;
    const bucket = bucketByKey.get(toLocalDateKey(entryDate));
    if (!bucket) continue;

    bucket.jobCount += 1;
    bucket.totalExportTimeMs += Math.round(toSafeNonNegative(entry.exportTimeMs, 0));
    bucket.totalVideoDurationSec += toSafeNonNegative(entry.durationSec, 0);
    bucket.totalBytes += Math.round(toSafeNonNegative(entry.fileSizeBytes, 0));
  }

  let totalJobs = 0;
  let totalExportTimeMs = 0;
  let totalVideoDurationSec = 0;
  let activeDaysCount = 0;
  let peakDay: WeeklyRenderDurationDayPoint | null = null;

  for (const bucket of days) {
    bucket.totalExportTimeSec = Number((bucket.totalExportTimeMs / 1000).toFixed(2));
    bucket.totalVideoDurationSec = Number(bucket.totalVideoDurationSec.toFixed(2));
    bucket.avgExportTimeMs =
      bucket.jobCount > 0 ? Math.round(bucket.totalExportTimeMs / bucket.jobCount) : 0;

    if (bucket.jobCount > 0) {
      activeDaysCount += 1;
      totalJobs += bucket.jobCount;
      totalExportTimeMs += bucket.totalExportTimeMs;
      totalVideoDurationSec += bucket.totalVideoDurationSec;
      if (
        !peakDay ||
        bucket.totalExportTimeMs > peakDay.totalExportTimeMs ||
        (bucket.totalExportTimeMs === peakDay.totalExportTimeMs &&
          bucket.jobCount > peakDay.jobCount)
      ) {
        peakDay = bucket;
      }
    }
  }

  return {
    days,
    totalJobs,
    totalExportTimeMs,
    totalVideoDurationSec: Number(totalVideoDurationSec.toFixed(2)),
    avgExportTimeMs: totalJobs > 0 ? Math.round(totalExportTimeMs / totalJobs) : 0,
    activeDaysCount,
    peakDay,
  };
}

export const DEFAULT_RECENT_VARIANCE_LIMIT = 15;

export type RenderVarianceMetric = 'fps' | 'render-duration';

export interface RecentExportVariancePoint {
  entryId: string;
  index: number;
  label: string;
  shortFilename: string;
  filename: string;
  preset: string;
  resolution: string;
  format: VideoExportFormat;
  fps: number;
  hasRecordedFps: boolean;
  effectiveRenderFps: number;
  renderDurationSec: number;
  videoDurationSec: number;
  fpsDeltaFromMean: number;
  durationDeltaFromMeanSec: number;
  isFpsOutlier: boolean;
  isDurationOutlier: boolean;
  exportedAt: number;
}

export interface MetricVarianceStats {
  mean: number;
  min: number;
  max: number;
  spread: number;
  stdDev: number;
}

export interface RecentExportVarianceSummary {
  points: RecentExportVariancePoint[];
  fpsStats: MetricVarianceStats;
  renderDurationStats: MetricVarianceStats;
  fastestPreset: string | null;
}

function computeMetricVariance(values: ReadonlyArray<number>): MetricVarianceStats {
  if (values.length === 0) {
    return { mean: 0, min: 0, max: 0, spread: 0, stdDev: 0 };
  }
  let sum = 0;
  let min = values[0];
  let max = values[0];
  for (const val of values) {
    sum += val;
    if (val < min) min = val;
    if (val > max) max = val;
  }
  const mean = sum / values.length;
  let sqDiffSum = 0;
  for (const val of values) {
    const diff = val - mean;
    sqDiffSum += diff * diff;
  }
  const stdDev = Math.sqrt(sqDiffSum / values.length);

  return {
    mean: Number(mean.toFixed(2)),
    min: Number(min.toFixed(2)),
    max: Number(max.toFixed(2)),
    spread: Number((max - min).toFixed(2)),
    stdDev: Number(stdDev.toFixed(2)),
  };
}

function truncateExportLabel(filename: string, maxLen = 18): string {
  const clean = filename.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

/**
 * Builds chronological FPS and render duration variance series across the most recent
 * completed exports so users can compare preset stability and performance.
 */
export function buildRecentExportVarianceSeries(
  entries: ReadonlyArray<VideoExportLogEntry>,
  limit = DEFAULT_RECENT_VARIANCE_LIMIT
): RecentExportVarianceSummary {
  const safeLimit = Math.max(1, Math.round(limit));
  const successfulEntries = entries.filter(
    (entry) => getVideoExportStatus(entry) !== 'failed'
  );
  if (successfulEntries.length === 0) {
    const emptyStats: MetricVarianceStats = {
      mean: 0,
      min: 0,
      max: 0,
      spread: 0,
      stdDev: 0,
    };
    return {
      points: [],
      fpsStats: emptyStats,
      renderDurationStats: { ...emptyStats },
      fastestPreset: null,
    };
  }

  // Pick newest `safeLimit` successful exports, then order chronologically (oldest -> newest)
  const newestSlice = [...successfulEntries]
    .sort((a, b) => b.exportedAt - a.exportedAt)
    .slice(0, safeLimit)
    .reverse();

  const rawFpsValues: number[] = [];
  const rawDurationValues: number[] = [];
  const presetDurationMap = new Map<string, { totalSec: number; count: number }>();

  const preliminary = newestSlice.map((entry, idx) => {
    const hasRecordedFps =
      typeof entry.fps === 'number' && Number.isFinite(entry.fps) && entry.fps > 0;
    const fps = hasRecordedFps ? Math.round(entry.fps as number) : 30;
    const renderDurationSec = Number(
      (toSafeNonNegative(entry.exportTimeMs, 0) / 1000).toFixed(2)
    );
    const videoDurationSec = Number(toSafeNonNegative(entry.durationSec, 0).toFixed(2));
    const totalFrames = videoDurationSec * fps;
    const effectiveRenderFps =
      renderDurationSec > 0 && totalFrames > 0
        ? Number((totalFrames / renderDurationSec).toFixed(1))
        : 0;

    rawFpsValues.push(fps);
    rawDurationValues.push(renderDurationSec);

    const presetName = entry.preset.trim();
    if (presetName) {
      const existing = presetDurationMap.get(presetName);
      if (existing) {
        existing.totalSec += renderDurationSec;
        existing.count += 1;
      } else {
        presetDurationMap.set(presetName, { totalSec: renderDurationSec, count: 1 });
      }
    }

    return {
      entry,
      index: idx + 1,
      fps,
      hasRecordedFps,
      effectiveRenderFps,
      renderDurationSec,
      videoDurationSec,
    };
  });

  const fpsStats = computeMetricVariance(rawFpsValues);
  const renderDurationStats = computeMetricVariance(rawDurationValues);

  const points: RecentExportVariancePoint[] = preliminary.map((item) => {
    const fpsDeltaFromMean = Number((item.fps - fpsStats.mean).toFixed(2));
    const durationDeltaFromMeanSec = Number(
      (item.renderDurationSec - renderDurationStats.mean).toFixed(2)
    );
    const isFpsOutlier =
      fpsStats.stdDev > 0 && Math.abs(fpsDeltaFromMean) > fpsStats.stdDev;
    const isDurationOutlier =
      renderDurationStats.stdDev > 0 &&
      Math.abs(durationDeltaFromMeanSec) > renderDurationStats.stdDev;

    return {
      entryId: item.entry.id,
      index: item.index,
      label: `#${item.index}`,
      shortFilename: truncateExportLabel(item.entry.filename),
      filename: item.entry.filename,
      preset: item.entry.preset,
      resolution: item.entry.resolution,
      format: item.entry.format,
      fps: item.fps,
      hasRecordedFps: item.hasRecordedFps,
      effectiveRenderFps: item.effectiveRenderFps,
      renderDurationSec: item.renderDurationSec,
      videoDurationSec: item.videoDurationSec,
      fpsDeltaFromMean,
      durationDeltaFromMeanSec,
      isFpsOutlier,
      isDurationOutlier,
      exportedAt: item.entry.exportedAt,
    };
  });

  let fastestPreset: string | null = null;
  let lowestAvgDuration = Number.POSITIVE_INFINITY;
  for (const [presetName, stats] of presetDurationMap.entries()) {
    const avg = stats.totalSec / stats.count;
    if (avg < lowestAvgDuration) {
      lowestAvgDuration = avg;
      fastestPreset = presetName;
    }
  }

  return {
    points,
    fpsStats,
    renderDurationStats,
    fastestPreset,
  };
}

export interface RenderTimeHistogramProject {
  entryId: string;
  filename: string;
  preset: string;
  resolution: string;
  format: VideoExportFormat;
  renderTimeSec: number;
  exportTimeMs: number;
  isOutlier: boolean;
}

export interface RenderTimeHistogramBin {
  binIndex: number;
  rangeStartSec: number;
  rangeEndSec: number;
  label: string;
  rangeLabel: string;
  count: number;
  normalCount: number;
  outlierCount: number;
  percentage: number;
  hasOutliers: boolean;
  isFullyOutlier: boolean;
  projects: RenderTimeHistogramProject[];
}

export interface RenderTimeHistogramSummary {
  bins: RenderTimeHistogramBin[];
  totalExports: number;
  minSec: number;
  maxSec: number;
  meanSec: number;
  medianSec: number;
  p90Sec: number;
  q1Sec: number;
  q3Sec: number;
  iqrSec: number;
  stdDevSec: number;
  outlierThresholdSec: number | null;
  outlierMethod: 'iqr' | 'stddev' | null;
  outlierCount: number;
  outliers: RenderTimeHistogramProject[];
  medianBinLabel: string | null;
  outlierCutoffBinLabel: string | null;
}

function computePercentile(sortedAsc: ReadonlyArray<number>, p: number): number {
  if (sortedAsc.length === 0) return 0;
  if (sortedAsc.length === 1) return sortedAsc[0];
  const clamped = Math.min(1, Math.max(0, p));
  const pos = (sortedAsc.length - 1) * clamped;
  const base = Math.floor(pos);
  const rest = pos - base;
  const next = sortedAsc[base + 1];
  if (next === undefined) return sortedAsc[base];
  return sortedAsc[base] + rest * (next - sortedAsc[base]);
}

function formatCompactHistogramSec(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  if (seconds < 10) {
    return `${Number(seconds.toFixed(1))}s`;
  }
  if (seconds < 60) {
    return `${Math.round(seconds)}s`;
  }
  const minutes = seconds / 60;
  if (minutes < 60) {
    return `${Number(minutes.toFixed(1))}m`;
  }
  return `${Number((minutes / 60).toFixed(1))}h`;
}

function formatHistogramBinLabel(startSec: number, endSec: number): string {
  if (Math.abs(endSec - startSec) < 0.05) {
    return formatCompactHistogramSec(startSec);
  }
  return `${formatCompactHistogramSec(startSec)}–${formatCompactHistogramSec(endSec)}`;
}

/**
 * Builds a render-time distribution histogram from Video Export Log entries and flags
 * statistical processing-duration outliers using Tukey's upper fence (Q3 + 1.5 × IQR),
 * falling back to mean + 1.5σ when IQR is zero across clustered samples.
 */
export function buildRenderTimeHistogram(
  entries: ReadonlyArray<VideoExportLogEntry>,
  requestedBins?: number
): RenderTimeHistogramSummary {
  const successfulEntries = entries.filter(
    (entry) => getVideoExportStatus(entry) !== 'failed'
  );
  if (successfulEntries.length === 0) {
    return {
      bins: [],
      totalExports: 0,
      minSec: 0,
      maxSec: 0,
      meanSec: 0,
      medianSec: 0,
      p90Sec: 0,
      q1Sec: 0,
      q3Sec: 0,
      iqrSec: 0,
      stdDevSec: 0,
      outlierThresholdSec: null,
      outlierMethod: null,
      outlierCount: 0,
      outliers: [],
      medianBinLabel: null,
      outlierCutoffBinLabel: null,
    };
  }

  const normalized = successfulEntries.map((entry) => {
    const exportTimeMs = Math.round(toSafeNonNegative(entry.exportTimeMs, 0));
    const renderTimeSec = Number((exportTimeMs / 1000).toFixed(2));
    return {
      entry,
      exportTimeMs,
      renderTimeSec,
    };
  });

  const sortedValues = normalized
    .map((item) => item.renderTimeSec)
    .sort((a, b) => a - b);

  const n = sortedValues.length;
  const minSec = sortedValues[0];
  const maxSec = sortedValues[n - 1];
  const sum = sortedValues.reduce((acc, v) => acc + v, 0);
  const meanSec = Number((sum / n).toFixed(2));
  const medianSec = Number(computePercentile(sortedValues, 0.5).toFixed(2));
  const p90Sec = Number(computePercentile(sortedValues, 0.9).toFixed(2));
  const q1Sec = Number(computePercentile(sortedValues, 0.25).toFixed(2));
  const q3Sec = Number(computePercentile(sortedValues, 0.75).toFixed(2));
  const iqrSec = Number(Math.max(0, q3Sec - q1Sec).toFixed(2));

  let sqDiffSum = 0;
  for (const val of sortedValues) {
    const diff = val - meanSec;
    sqDiffSum += diff * diff;
  }
  const stdDevSec = Number(Math.sqrt(sqDiffSum / n).toFixed(2));

  let outlierThresholdSec: number | null = null;
  let outlierMethod: 'iqr' | 'stddev' | null = null;

  if (n >= 3 && maxSec > minSec) {
    if (iqrSec > 0) {
      outlierThresholdSec = Number((q3Sec + 1.5 * iqrSec).toFixed(2));
      outlierMethod = 'iqr';
    } else if (stdDevSec > 0) {
      outlierThresholdSec = Number((meanSec + 1.5 * stdDevSec).toFixed(2));
      outlierMethod = 'stddev';
    }
  }

  const projects: RenderTimeHistogramProject[] = normalized.map((item) => ({
    entryId: item.entry.id,
    filename: item.entry.filename,
    preset: item.entry.preset,
    resolution: item.entry.resolution,
    format: item.entry.format,
    renderTimeSec: item.renderTimeSec,
    exportTimeMs: item.exportTimeMs,
    isOutlier:
      outlierThresholdSec !== null && item.renderTimeSec > outlierThresholdSec,
  }));

  const outliers = projects
    .filter((project) => project.isOutlier)
    .sort((a, b) => b.renderTimeSec - a.renderTimeSec);

  const autoBins = Math.min(10, Math.max(5, Math.ceil(Math.log2(n) + 1)));
  const binCount =
    maxSec <= minSec
      ? 1
      : typeof requestedBins === 'number' && Number.isFinite(requestedBins)
        ? Math.min(16, Math.max(2, Math.round(requestedBins)))
        : autoBins;

  const span = maxSec - minSec;
  const binWidth = binCount > 0 ? span / binCount : 0;

  const bins: RenderTimeHistogramBin[] = Array.from({ length: binCount }, (_, idx) => {
    const startSec = Number((minSec + idx * binWidth).toFixed(2));
    const endSec =
      idx === binCount - 1
        ? Number(maxSec.toFixed(2))
        : Number((minSec + (idx + 1) * binWidth).toFixed(2));
    const label = formatHistogramBinLabel(startSec, endSec);
    const rangeLabel =
      Math.abs(endSec - startSec) < 0.05
        ? formatExportDurationMs(startSec * 1000)
        : `${formatExportDurationMs(startSec * 1000)} – ${formatExportDurationMs(endSec * 1000)}`;

    return {
      binIndex: idx,
      rangeStartSec: startSec,
      rangeEndSec: endSec,
      label,
      rangeLabel,
      count: 0,
      normalCount: 0,
      outlierCount: 0,
      percentage: 0,
      hasOutliers: false,
      isFullyOutlier: false,
      projects: [],
    };
  });

  for (const project of projects) {
    let targetIdx = 0;
    if (binCount > 1 && binWidth > 0) {
      targetIdx = Math.floor((project.renderTimeSec - minSec) / binWidth);
      if (targetIdx >= binCount) targetIdx = binCount - 1;
      if (targetIdx < 0) targetIdx = 0;
    }
    const bucket = bins[targetIdx];
    bucket.count += 1;
    if (project.isOutlier) {
      bucket.outlierCount += 1;
    } else {
      bucket.normalCount += 1;
    }
    bucket.projects.push(project);
  }

  for (const bucket of bins) {
    bucket.percentage = Number(((bucket.count / n) * 100).toFixed(1));
    bucket.hasOutliers = bucket.outlierCount > 0;
    bucket.isFullyOutlier = bucket.outlierCount > 0 && bucket.normalCount === 0;
    bucket.projects.sort((a, b) => b.renderTimeSec - a.renderTimeSec);
  }

  let medianBinLabel: string | null = null;
  if (bins.length > 0) {
    const medianIdx =
      binCount > 1 && binWidth > 0
        ? Math.min(binCount - 1, Math.max(0, Math.floor((medianSec - minSec) / binWidth)))
        : 0;
    medianBinLabel = bins[medianIdx]?.label ?? null;
  }

  let outlierCutoffBinLabel: string | null = null;
  if (outlierThresholdSec !== null && outliers.length > 0 && bins.length > 0) {
    const firstOutlierBin = bins.find((b) => b.hasOutliers);
    outlierCutoffBinLabel = firstOutlierBin?.label ?? null;
  }

  return {
    bins,
    totalExports: n,
    minSec,
    maxSec,
    meanSec,
    medianSec,
    p90Sec,
    q1Sec,
    q3Sec,
    iqrSec,
    stdDevSec,
    outlierThresholdSec,
    outlierMethod,
    outlierCount: outliers.length,
    outliers,
    medianBinLabel,
    outlierCutoffBinLabel,
  };
}

export interface RenderStabilitySlice {
  key: VideoExportStatus;
  name: string;
  count: number;
  percentage: number;
}

export interface RenderFailureDetail {
  entryId: string;
  filename: string;
  preset: string;
  resolution: string;
  errorMessage: string;
  exportedAt: number;
}

export interface RenderStabilitySummary {
  totalAttempts: number;
  successCount: number;
  failedCount: number;
  successRatePct: number;
  failureRatePct: number;
  recentSuccessRatePct: number | null;
  slices: RenderStabilitySlice[];
  topFailurePreset: string | null;
  recentFailures: RenderFailureDetail[];
}

/**
 * Summarizes successful exports versus failed export attempts for the
 * Render Stability pie chart in the Video Studio Export Log view.
 */
export function buildRenderStabilitySummary(
  entries: ReadonlyArray<VideoExportLogEntry>
): RenderStabilitySummary {
  if (entries.length === 0) {
    return {
      totalAttempts: 0,
      successCount: 0,
      failedCount: 0,
      successRatePct: 0,
      failureRatePct: 0,
      recentSuccessRatePct: null,
      slices: [
        { key: 'success', name: 'Successful', count: 0, percentage: 0 },
        { key: 'failed', name: 'Failed', count: 0, percentage: 0 },
      ],
      topFailurePreset: null,
      recentFailures: [],
    };
  }

  let successCount = 0;
  let failedCount = 0;
  const failedPresetCounts = new Map<string, number>();
  const failures: RenderFailureDetail[] = [];

  for (const entry of entries) {
    if (getVideoExportStatus(entry) === 'failed') {
      failedCount += 1;
      const presetName = entry.preset.trim();
      if (presetName) {
        failedPresetCounts.set(presetName, (failedPresetCounts.get(presetName) ?? 0) + 1);
      }
      failures.push({
        entryId: entry.id,
        filename: entry.filename,
        preset: entry.preset,
        resolution: entry.resolution,
        errorMessage: entry.errorMessage || 'Render attempt failed.',
        exportedAt: entry.exportedAt,
      });
    } else {
      successCount += 1;
    }
  }

  const totalAttempts = entries.length;
  const successRatePct = Number(((successCount / totalAttempts) * 100).toFixed(1));
  const failureRatePct = Number(((failedCount / totalAttempts) * 100).toFixed(1));

  // Trailing 10 attempts stability rate (newest first)
  const recentWindow = [...entries]
    .sort((a, b) => b.exportedAt - a.exportedAt)
    .slice(0, 10);
  const recentSuccesses = recentWindow.filter(
    (entry) => getVideoExportStatus(entry) !== 'failed'
  ).length;
  const recentSuccessRatePct = Number(
    ((recentSuccesses / recentWindow.length) * 100).toFixed(1)
  );

  let topFailurePreset: string | null = null;
  let highestFailureCount = 0;
  for (const [presetName, count] of failedPresetCounts.entries()) {
    if (count > highestFailureCount) {
      highestFailureCount = count;
      topFailurePreset = presetName;
    }
  }

  failures.sort((a, b) => b.exportedAt - a.exportedAt);

  return {
    totalAttempts,
    successCount,
    failedCount,
    successRatePct,
    failureRatePct,
    recentSuccessRatePct,
    slices: [
      {
        key: 'success',
        name: 'Successful',
        count: successCount,
        percentage: successRatePct,
      },
      {
        key: 'failed',
        name: 'Failed',
        count: failedCount,
        percentage: failureRatePct,
      },
    ],
    topFailurePreset,
    recentFailures: failures.slice(0, 5),
  };
}

export interface PresetRenderEfficiency {
  preset: string;
  sampleCount: number;
  totalExportTimeMs: number;
  totalVideoDurationSec: number;
  avgMsPerVideoSec: number;
  avgSecPerVideoSec: number;
  realtimeSpeedMultiplier: number | null;
}

export interface RenderEfficiencySummary {
  sampleCount: number;
  totalExportTimeMs: number;
  totalVideoDurationSec: number;
  avgMsPerVideoSec: number;
  avgSecPerVideoSec: number;
  fastestMsPerVideoSec: number;
  slowestMsPerVideoSec: number;
  realtimeSpeedMultiplier: number | null;
  presetRates: PresetRenderEfficiency[];
}

/**
 * Formats milliseconds of render processing required per 1 second of exported video.
 */
export function formatRenderTimePerVideoSec(msPerVideoSec: number): string {
  if (!Number.isFinite(msPerVideoSec) || msPerVideoSec < 0) return '—';
  if (msPerVideoSec < 1000) {
    return `${Math.round(msPerVideoSec)}ms`;
  }
  const seconds = msPerVideoSec / 1000;
  if (seconds < 60) {
    return `${seconds.toFixed(2)}s`;
  }
  return formatExportDurationMs(msPerVideoSec);
}

/**
 * Estimates future render duration in milliseconds given a target video length in seconds
 * and an observed render rate (ms of render time per second of video).
 */
export function estimateRenderDurationMs(
  targetVideoDurationSec: number,
  msPerVideoSec: number
): number {
  if (
    !Number.isFinite(targetVideoDurationSec) ||
    !Number.isFinite(msPerVideoSec) ||
    targetVideoDurationSec <= 0 ||
    msPerVideoSec <= 0
  ) {
    return 0;
  }
  return Math.round(targetVideoDurationSec * msPerVideoSec);
}

/**
 * Computes the weighted average render time per second of exported video across
 * successful exports (plus fastest/slowest export rates and per-preset breakdowns)
 * to help users estimate future render durations.
 */
export function computeRenderTimePerVideoSecond(
  entries: ReadonlyArray<VideoExportLogEntry>
): RenderEfficiencySummary {
  const validEntries = entries.filter(
    (entry) =>
      getVideoExportStatus(entry) !== 'failed' &&
      Number.isFinite(entry.durationSec) &&
      entry.durationSec > 0 &&
      Number.isFinite(entry.exportTimeMs) &&
      entry.exportTimeMs >= 0
  );

  if (validEntries.length === 0) {
    return {
      sampleCount: 0,
      totalExportTimeMs: 0,
      totalVideoDurationSec: 0,
      avgMsPerVideoSec: 0,
      avgSecPerVideoSec: 0,
      fastestMsPerVideoSec: 0,
      slowestMsPerVideoSec: 0,
      realtimeSpeedMultiplier: null,
      presetRates: [],
    };
  }

  let totalExportTimeMs = 0;
  let totalVideoDurationSec = 0;
  let fastestMsPerVideoSec = Number.POSITIVE_INFINITY;
  let slowestMsPerVideoSec = 0;

  const byPreset = new Map<
    string,
    { sampleCount: number; totalExportTimeMs: number; totalVideoDurationSec: number }
  >();

  for (const entry of validEntries) {
    const exportMs = Math.round(toSafeNonNegative(entry.exportTimeMs, 0));
    const videoSec = toSafeNonNegative(entry.durationSec, 0);
    if (videoSec <= 0) continue;

    totalExportTimeMs += exportMs;
    totalVideoDurationSec += videoSec;

    const entryRateMs = exportMs / videoSec;
    if (entryRateMs < fastestMsPerVideoSec) fastestMsPerVideoSec = entryRateMs;
    if (entryRateMs > slowestMsPerVideoSec) slowestMsPerVideoSec = entryRateMs;

    const presetName = entry.preset.trim() || 'Custom';
    const existing = byPreset.get(presetName);
    if (existing) {
      existing.sampleCount += 1;
      existing.totalExportTimeMs += exportMs;
      existing.totalVideoDurationSec += videoSec;
    } else {
      byPreset.set(presetName, {
        sampleCount: 1,
        totalExportTimeMs: exportMs,
        totalVideoDurationSec: videoSec,
      });
    }
  }

  const avgMsPerVideoSec =
    totalVideoDurationSec > 0
      ? Number((totalExportTimeMs / totalVideoDurationSec).toFixed(1))
      : 0;
  const avgSecPerVideoSec = Number((avgMsPerVideoSec / 1000).toFixed(2));
  const realtimeSpeedMultiplier =
    avgMsPerVideoSec > 0 ? Number((1000 / avgMsPerVideoSec).toFixed(2)) : null;

  const presetRates: PresetRenderEfficiency[] = Array.from(byPreset.entries())
    .map(([preset, acc]) => {
      const presetAvgMs =
        acc.totalVideoDurationSec > 0
          ? Number((acc.totalExportTimeMs / acc.totalVideoDurationSec).toFixed(1))
          : 0;
      return {
        preset,
        sampleCount: acc.sampleCount,
        totalExportTimeMs: acc.totalExportTimeMs,
        totalVideoDurationSec: Number(acc.totalVideoDurationSec.toFixed(2)),
        avgMsPerVideoSec: presetAvgMs,
        avgSecPerVideoSec: Number((presetAvgMs / 1000).toFixed(2)),
        realtimeSpeedMultiplier:
          presetAvgMs > 0 ? Number((1000 / presetAvgMs).toFixed(2)) : null,
      };
    })
    .sort((a, b) => a.avgMsPerVideoSec - b.avgMsPerVideoSec || b.sampleCount - a.sampleCount);

  return {
    sampleCount: validEntries.length,
    totalExportTimeMs,
    totalVideoDurationSec: Number(totalVideoDurationSec.toFixed(2)),
    avgMsPerVideoSec,
    avgSecPerVideoSec,
    fastestMsPerVideoSec:
      Number.isFinite(fastestMsPerVideoSec) ? Number(fastestMsPerVideoSec.toFixed(1)) : 0,
    slowestMsPerVideoSec: Number(slowestMsPerVideoSec.toFixed(1)),
    realtimeSpeedMultiplier,
    presetRates,
  };
}

export type ExportLogDateRange = '7d' | '30d' | 'all';

/**
 * Filters Video Export Log entries by a shared trailing timeframe (`7d`, `30d`, or `all`).
 */
export function filterVideoExportLogByDateRange(
  entries: ReadonlyArray<VideoExportLogEntry>,
  range: ExportLogDateRange,
  now = Date.now()
): VideoExportLogEntry[] {
  if (range === 'all') return entries.slice();
  const days = range === '7d' ? 7 : 30;
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  return entries.filter(
    (entry) => Number.isFinite(entry.exportedAt) && entry.exportedAt >= cutoff
  );
}

export interface PresetLeaderboardRow {
  preset: string;
  totalAttempts: number;
  successCount: number;
  failedCount: number;
  failureRatePct: number;
  avgExportTimeMs: number;
  avgMsPerVideoSec: number;
  realtimeSpeedMultiplier: number | null;
  avgMbPerMin: number | null;
  totalBytes: number;
}

/**
 * Aggregates side-by-side performance, output efficiency (MB/min), and stability
 * metrics for every preset recorded in the export log.
 */
export function buildPresetLeaderboard(
  entries: ReadonlyArray<VideoExportLogEntry>
): PresetLeaderboardRow[] {
  if (entries.length === 0) return [];

  const buckets = new Map<
    string,
    {
      totalAttempts: number;
      successCount: number;
      failedCount: number;
      totalExportTimeMs: number;
      totalVideoSec: number;
      totalBytes: number;
      bytesVideoSec: number;
    }
  >();

  for (const entry of entries) {
    const preset = entry.preset.trim() || 'Custom';
    const isFailed = getVideoExportStatus(entry) === 'failed';
    let acc = buckets.get(preset);
    if (!acc) {
      acc = {
        totalAttempts: 0,
        successCount: 0,
        failedCount: 0,
        totalExportTimeMs: 0,
        totalVideoSec: 0,
        totalBytes: 0,
        bytesVideoSec: 0,
      };
      buckets.set(preset, acc);
    }

    acc.totalAttempts += 1;
    if (isFailed) {
      acc.failedCount += 1;
    } else {
      acc.successCount += 1;
      acc.totalExportTimeMs += Math.round(toSafeNonNegative(entry.exportTimeMs, 0));
      const durSec = toSafeNonNegative(entry.durationSec, 0);
      if (durSec > 0) {
        acc.totalVideoSec += durSec;
        const bytes = Math.round(toSafeNonNegative(entry.fileSizeBytes, 0));
        acc.totalBytes += bytes;
        acc.bytesVideoSec += durSec;
      } else {
        acc.totalBytes += Math.round(toSafeNonNegative(entry.fileSizeBytes, 0));
      }
    }
  }

  return Array.from(buckets.entries())
    .map(([preset, acc]) => {
      const failureRatePct =
        acc.totalAttempts > 0
          ? Number(((acc.failedCount / acc.totalAttempts) * 100).toFixed(1))
          : 0;
      const avgExportTimeMs =
        acc.successCount > 0 ? Math.round(acc.totalExportTimeMs / acc.successCount) : 0;
      const avgMsPerVideoSec =
        acc.totalVideoSec > 0
          ? Number((acc.totalExportTimeMs / acc.totalVideoSec).toFixed(1))
          : 0;
      const realtimeSpeedMultiplier =
        avgMsPerVideoSec > 0 ? Number((1000 / avgMsPerVideoSec).toFixed(2)) : null;
      const avgMbPerMin =
        acc.bytesVideoSec > 0 && acc.totalBytes > 0
          ? Number(
              ((acc.totalBytes / (1024 * 1024)) / (acc.bytesVideoSec / 60)).toFixed(1)
            )
          : null;

      return {
        preset,
        totalAttempts: acc.totalAttempts,
        successCount: acc.successCount,
        failedCount: acc.failedCount,
        failureRatePct,
        avgExportTimeMs,
        avgMsPerVideoSec,
        realtimeSpeedMultiplier,
        avgMbPerMin,
        totalBytes: acc.totalBytes,
      };
    })
    .sort((a, b) => {
      // Rank presets with successful exports by fastest speed first, then usage count
      if (a.avgMsPerVideoSec > 0 && b.avgMsPerVideoSec > 0) {
        return a.avgMsPerVideoSec - b.avgMsPerVideoSec || b.totalAttempts - a.totalAttempts;
      }
      if (a.avgMsPerVideoSec > 0) return -1;
      if (b.avgMsPerVideoSec > 0) return 1;
      return b.totalAttempts - a.totalAttempts;
    });
}

export interface VideoExportLogBackupPayload {
  version: 1;
  exportedAt: string;
  count: number;
  entries: VideoExportLogEntry[];
}

export function serializeVideoExportLogBackup(
  entries: ReadonlyArray<VideoExportLogEntry>,
  now = new Date()
): string {
  const payload: VideoExportLogBackupPayload = {
    version: 1,
    exportedAt: now.toISOString(),
    count: entries.length,
    entries: entries.slice(0, MAX_VIDEO_EXPORT_LOG_ENTRIES),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseVideoExportLogBackup(
  rawJson: string
): { entries: VideoExportLogEntry[]; error?: string } {
  try {
    const parsed = JSON.parse(rawJson);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as Record<string, unknown>).entries)
        ? ((parsed as Record<string, unknown>).entries as unknown[])
        : null;
    if (!list) {
      return { entries: [], error: 'Invalid backup file: expected an entries array.' };
    }
    const sanitized: VideoExportLogEntry[] = [];
    for (const item of list) {
      const clean = sanitizeEntry(item);
      if (clean) {
        sanitized.push(clean);
        if (sanitized.length >= MAX_VIDEO_EXPORT_LOG_ENTRIES) break;
      }
    }
    if (sanitized.length === 0) {
      return { entries: [], error: 'No valid video export entries found in backup file.' };
    }
    return { entries: sanitized };
  } catch {
    return { entries: [], error: 'Could not parse JSON backup file.' };
  }
}

export function mergeVideoExportLogs(
  existing: ReadonlyArray<VideoExportLogEntry>,
  imported: ReadonlyArray<VideoExportLogEntry>
): VideoExportLogEntry[] {
  const byId = new Map<string, VideoExportLogEntry>();
  const byJobId = new Set<string>();

  for (const entry of existing) {
    byId.set(entry.id, entry);
    if (entry.jobId) byJobId.add(entry.jobId);
  }

  for (const entry of imported) {
    if (byId.has(entry.id)) continue;
    if (entry.jobId && byJobId.has(entry.jobId)) continue;
    byId.set(entry.id, entry);
    if (entry.jobId) byJobId.add(entry.jobId);
  }

  return Array.from(byId.values())
    .sort((a, b) => b.exportedAt - a.exportedAt)
    .slice(0, MAX_VIDEO_EXPORT_LOG_ENTRIES);
}

export function formatVideoExportLogJsonFilename(date: Date = new Date()): string {
  const isoDate = Number.isNaN(date.getTime())
    ? new Date().toISOString().slice(0, 10)
    : date.toISOString().slice(0, 10);
  return `drivecut-video-export-log-${isoDate}.json`;
}






