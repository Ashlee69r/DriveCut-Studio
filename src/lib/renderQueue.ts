import { DriveFile, TimelineClip, V2OverlayClip, WatermarkConfig } from '../types/drive';
import { compositeV2OverlaysOnCanvas, evaluateClipKeyframes } from './proVideoEngine';
import { fetchMediaBlobUrl } from './driveApi';
import { getEffectiveFileId, getEffectiveMimeType, getMediaKind } from './format';
import {
  encodeTimelineToMp4WebCodecs,
  ExportCancelledError,
  toEvenDimensions,
} from './mp4Export';
import { RenderCodecId, resolveRecorderMimeType } from './renderProfiles';
import { computeRenderProgress } from './videoPresets';
import { computeMultiSelectChange } from './multiSelect';
import {
  buildRenderZipFileName,
  createStoreZipBlob,
  triggerZipBlobDownload,
  ZipArchiveCancelledError,
} from './zipArchive';
import {
  buildCssFilterFallback,
  hasActiveClipFilter,
  normalizeClipFilter,
  WebGLFilterProcessor,
} from './webglFilters';
import { drawWatermarkOnCanvas, loadWatermarkLogoImage } from './studioTemplates';
import { drawStyledOverlayText } from './studioAdvancedTools';
import {
  computeTransitionAudioFades,
  computeTransitionFramePlan,
  shouldSeekPrevClipForTransition,
  type LayerDrawTransform,
} from './studioTransitions';

export type RenderJobStatus =
  | 'queued'
  | 'preparing'
  | 'rendering'
  | 'finalizing'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface RenderJobSnapshot {
  clips: TimelineClip[];
  totalDurationSec: number;
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
  exportFormat: 'webm' | 'mp4';
  codec: RenderCodecId;
  presetLabel: string;
  codecShortLabel: string;
  dimensionsLabel: string;
  hardwareAccelerationEnabled: boolean;
  bgAudioFile: DriveFile | null;
  bgAudioVolume: number;
  audioDuckingEnabled?: boolean;
  audioDuckingLevel?: number;
  watermark?: WatermarkConfig;
  autoUploadToDrive?: boolean;
  destinationFolder: { id: string; name: string };
  outputFileName?: string;
  useSourceDuration?: boolean;
  scalingMode?: 'cover' | 'contain';
  jobKind?: 'timeline' | 'batch-transcode';
  sourceFileId?: string;
  v2Overlays?: V2OverlayClip[];
}

export interface RenderJobOutput {
  file: File;
  url: string;
  presetLabel: string;
  dimensions: string;
  format: 'webm' | 'mp4';
  durationSec?: number;
}

export interface RenderQueueJob {
  id: string;
  title: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  status: RenderJobStatus;
  progress: number;
  remainingSeconds: number | null;
  renderedSec: number;
  renderedFrames: number;
  totalFrames: number;
  preparedClips: number;
  snapshot: RenderJobSnapshot;
  output?: RenderJobOutput;
  error?: string;
  autoUploadStatus?: 'idle' | 'uploading' | 'uploaded' | 'error';
}

export interface RenderQueueSummary {
  total: number;
  activeCount: number;
  queuedCount: number;
  pendingCount: number;
  completedCount: number;
  failedCount: number;
  cancelledCount: number;
  activeJob: RenderQueueJob | null;
  latestCompletedJob: RenderQueueJob | null;
}

export function isRenderJobActive(status: RenderJobStatus): boolean {
  return status === 'preparing' || status === 'rendering' || status === 'finalizing';
}

export function isRenderJobFinished(status: RenderJobStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

/**
 * Formats a render job's `remainingSeconds` value into a live countdown string
 * (`MM:SS`, or `H:MM:SS` for renders >= 1 hour). Returns `"Calculating..."` when unavailable.
 */
export function formatTimeRemainingCountdown(remainingSeconds: number | null): string {
  if (remainingSeconds === null || !Number.isFinite(remainingSeconds) || remainingSeconds < 0) {
    return 'Calculating...';
  }
  if (remainingSeconds <= 0) {
    return '00:00';
  }

  const totalSec = Math.ceil(remainingSeconds);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export interface RenderJobFrameProgress {
  processedFrames: number;
  totalFrames: number;
  frameRatio: number; // 0..1
  progressPct: number; // 0..100
}

/**
 * Calculates visual render progress directly from the ratio of processed frames
 * (`renderedFrames`) to total frames (`totalFrames`).
 */
export function computeFrameRatioProgress(
  job: Pick<RenderQueueJob, 'renderedFrames' | 'totalFrames' | 'status'>
): RenderJobFrameProgress {
  const totalFrames = Math.max(
    1,
    Number.isFinite(job.totalFrames) ? Math.round(job.totalFrames) : 1
  );

  if (job.status === 'completed' || job.status === 'finalizing') {
    return {
      processedFrames: totalFrames,
      totalFrames,
      frameRatio: 1,
      progressPct: 100,
    };
  }

  const rawProcessed = Number.isFinite(job.renderedFrames)
    ? Math.round(job.renderedFrames)
    : 0;
  const processedFrames = Math.min(totalFrames, Math.max(0, rawProcessed));
  const frameRatio = Math.min(1, Math.max(0, processedFrames / totalFrames));
  const progressPct = Math.min(100, Math.max(0, Math.round(frameRatio * 100)));

  return {
    processedFrames,
    totalFrames,
    frameRatio,
    progressPct,
  };
}

export interface RenderJobCompletionEstimate extends RenderJobFrameProgress {
  jobId: string;
  estimatedRemainingSeconds: number | null;
  estimatedCompletionAt: number | null;
}

/**
 * Computes frame-ratio progress and estimated completion time (both remaining duration
 * and wall-clock ETA timestamp) for every active and queued job in FIFO execution order.
 */
export function computeQueueJobCompletionEstimates(
  queue: ReadonlyArray<RenderQueueJob>,
  now = Date.now()
): Map<string, RenderJobCompletionEstimate> {
  const estimates = new Map<string, RenderJobCompletionEstimate>();

  // Derive throughput multiplier from the active job's processed/total frame ratio when available
  let cumulativeRemainingSec = 0;
  let throughputMultiplier = 1;

  const activeJob = queue.find((j) => isRenderJobActive(j.status)) ?? null;
  if (activeJob) {
    const frameProgress = computeFrameRatioProgress(activeJob);
    const totalDurationSec = Math.max(0.1, activeJob.snapshot.totalDurationSec || 0.1);
    const elapsedSec =
      typeof activeJob.startedAt === 'number' && now > activeJob.startedAt
        ? (now - activeJob.startedAt) / 1000
        : 0;

    let remainingSec: number | null;
    if (activeJob.status === 'finalizing') {
      remainingSec = 0;
    } else if (frameProgress.processedFrames > 0 && frameProgress.frameRatio > 0) {
      if (elapsedSec > 0.25 && frameProgress.frameRatio < 1) {
        // Estimate remaining time directly from processed/total frame ratio and elapsed time
        remainingSec = elapsedSec * ((1 - frameProgress.frameRatio) / frameProgress.frameRatio);
        const expectedElapsedAtRealtime = frameProgress.frameRatio * totalDurationSec;
        if (expectedElapsedAtRealtime > 0.1) {
          throughputMultiplier = Math.min(
            10,
            Math.max(0.2, elapsedSec / expectedElapsedAtRealtime)
          );
        }
      } else {
        remainingSec = (1 - frameProgress.frameRatio) * totalDurationSec;
      }
    } else if (
      typeof activeJob.remainingSeconds === 'number' &&
      Number.isFinite(activeJob.remainingSeconds) &&
      activeJob.remainingSeconds >= 0
    ) {
      remainingSec = activeJob.remainingSeconds;
    } else {
      remainingSec = totalDurationSec;
    }

    const safeRemaining = remainingSec !== null ? Math.max(0, remainingSec) : null;
    cumulativeRemainingSec = safeRemaining ?? 0;

    estimates.set(activeJob.id, {
      jobId: activeJob.id,
      ...frameProgress,
      estimatedRemainingSeconds: safeRemaining,
      estimatedCompletionAt:
        safeRemaining !== null ? now + Math.round(safeRemaining * 1000) : null,
    });
  }

  for (const job of queue) {
    if (activeJob && job.id === activeJob.id) continue;

    const frameProgress = computeFrameRatioProgress(job);

    if (job.status === 'queued') {
      const totalDurationSec = Math.max(0.1, job.snapshot.totalDurationSec || 0.1);
      const ownRemainingSec = Math.max(
        0,
        (1 - frameProgress.frameRatio) * totalDurationSec * throughputMultiplier
      );
      const totalWaitAndRenderSec = cumulativeRemainingSec + ownRemainingSec;
      cumulativeRemainingSec = totalWaitAndRenderSec;

      estimates.set(job.id, {
        jobId: job.id,
        ...frameProgress,
        estimatedRemainingSeconds: totalWaitAndRenderSec,
        estimatedCompletionAt: now + Math.round(totalWaitAndRenderSec * 1000),
      });
    } else {
      estimates.set(job.id, {
        jobId: job.id,
        ...frameProgress,
        estimatedRemainingSeconds: null,
        estimatedCompletionAt: null,
      });
    }
  }

  return estimates;
}

/**
 * Formats an estimated completion epoch timestamp into a concise local clock string.
 */
export function formatEstimatedCompletionTime(epochMs: number | null): string {
  if (epochMs === null || !Number.isFinite(epochMs)) {
    return 'Calculating...';
  }
  return new Date(epochMs).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

let renderJobCounter = 0;

export function buildDefaultRenderJobTitle(snapshot: RenderJobSnapshot): string {
  const clipCount = snapshot.clips.length;
  return `${snapshot.presetLabel} (.${snapshot.exportFormat}) · ${clipCount} clip${clipCount === 1 ? '' : 's'}`;
}

export function createRenderQueueJob(
  snapshot: RenderJobSnapshot,
  customTitle?: string,
  now = Date.now()
): RenderQueueJob {
  renderJobCounter += 1;
  const clonedClips: TimelineClip[] = snapshot.clips.map((c) => ({ ...c }));
  const clonedSnapshot: RenderJobSnapshot = {
    ...snapshot,
    clips: clonedClips,
    destinationFolder: { ...snapshot.destinationFolder },
  };
  const totalFrames = Math.max(
    1,
    Math.ceil(Math.max(0.1, clonedSnapshot.totalDurationSec) * clonedSnapshot.fps)
  );

  return {
    id: `render-${now}-${renderJobCounter}`,
    title: customTitle?.trim() || buildDefaultRenderJobTitle(clonedSnapshot),
    createdAt: now,
    status: 'queued',
    progress: 0,
    remainingSeconds: clonedSnapshot.totalDurationSec,
    renderedSec: 0,
    renderedFrames: 0,
    totalFrames,
    preparedClips: 0,
    snapshot: clonedSnapshot,
  };
}

export function enqueueRenderJob(
  queue: RenderQueueJob[],
  job: RenderQueueJob
): RenderQueueJob[] {
  return [...queue, job];
}

export function getActiveRenderJob(queue: RenderQueueJob[]): RenderQueueJob | null {
  return queue.find((j) => isRenderJobActive(j.status)) ?? null;
}

export function getNextQueuedRenderJob(queue: RenderQueueJob[]): RenderQueueJob | null {
  return queue.find((j) => j.status === 'queued') ?? null;
}

export function updateRenderJob(
  queue: RenderQueueJob[],
  jobId: string,
  updater: (job: RenderQueueJob) => RenderQueueJob
): RenderQueueJob[] {
  let changed = false;
  const next = queue.map((job) => {
    if (job.id !== jobId) return job;
    changed = true;
    return updater(job);
  });
  return changed ? next : queue;
}

export function cancelRenderJobInQueue(
  queue: RenderQueueJob[],
  jobId: string,
  now = Date.now()
): RenderQueueJob[] {
  return updateRenderJob(queue, jobId, (job) => {
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return job;
    }
    return {
      ...job,
      status: 'cancelled',
      completedAt: now,
      remainingSeconds: null,
      error: undefined,
    };
  });
}

export function removeRenderJob(
  queue: RenderQueueJob[],
  jobId: string
): { nextQueue: RenderQueueJob[]; removedJob: RenderQueueJob | null } {
  const removedJob = queue.find((j) => j.id === jobId) ?? null;
  if (!removedJob) return { nextQueue: queue, removedJob: null };
  return {
    nextQueue: queue.filter((j) => j.id !== jobId),
    removedJob,
  };
}

export function requeueRenderJob(
  queue: RenderQueueJob[],
  jobId: string,
  overrides?: Partial<Pick<RenderJobSnapshot, 'exportFormat' | 'codec' | 'codecShortLabel'>>
): RenderQueueJob[] {
  return updateRenderJob(queue, jobId, (job) => {
    if (job.status !== 'failed' && job.status !== 'cancelled') return job;
    const nextSnapshot: RenderJobSnapshot = overrides
      ? { ...job.snapshot, ...overrides }
      : job.snapshot;
    return {
      ...job,
      title: overrides ? buildDefaultRenderJobTitle(nextSnapshot) : job.title,
      status: 'queued',
      progress: 0,
      remainingSeconds: nextSnapshot.totalDurationSec,
      renderedSec: 0,
      renderedFrames: 0,
      preparedClips: 0,
      startedAt: undefined,
      completedAt: undefined,
      error: undefined,
      output: undefined,
      autoUploadStatus: nextSnapshot.autoUploadToDrive ? 'idle' : undefined,
      snapshot: nextSnapshot,
    };
  });
}

function capTo1080pDimensions(width: number, height: number): { width: number; height: number } {
  const safeW = Math.max(2, Math.round(width));
  const safeH = Math.max(2, Math.round(height));
  const isPortrait = safeH > safeW;
  const maxW = isPortrait ? 1080 : 1920;
  const maxH = isPortrait ? 1920 : 1080;
  const scale = Math.min(1, maxW / safeW, maxH / safeH);
  return toEvenDimensions(Math.max(2, Math.round(safeW * scale)), Math.max(2, Math.round(safeH * scale)));
}

export function retryAllFailedRenderJobs(
  queue: RenderQueueJob[],
  options?: { fallbackToSafeWebm?: boolean }
): RenderQueueJob[] {
  const fallback = Boolean(options?.fallbackToSafeWebm);
  return queue.map((job) => {
    if (job.status !== 'failed') return job;
    let nextSnapshot: RenderJobSnapshot = job.snapshot;
    if (fallback) {
      const capped = capTo1080pDimensions(job.snapshot.width, job.snapshot.height);
      nextSnapshot = {
        ...job.snapshot,
        width: capped.width,
        height: capped.height,
        dimensionsLabel: `${capped.width}×${capped.height}`,
        exportFormat: 'webm',
        codec: 'vp8',
        codecShortLabel: 'VP8',
        hardwareAccelerationEnabled: false,
        bitrateBps: Math.min(job.snapshot.bitrateBps, 8_000_000),
      };
    }
    return {
      ...job,
      title: fallback ? buildDefaultRenderJobTitle(nextSnapshot) : job.title,
      status: 'queued',
      progress: 0,
      remainingSeconds: nextSnapshot.totalDurationSec,
      renderedSec: 0,
      renderedFrames: 0,
      preparedClips: 0,
      startedAt: undefined,
      completedAt: undefined,
      error: undefined,
      output: undefined,
      autoUploadStatus: nextSnapshot.autoUploadToDrive ? 'idle' : undefined,
      snapshot: nextSnapshot,
    };
  });
}

export function moveQueuedRenderJob(
  queue: RenderQueueJob[],
  jobId: string,
  direction: 'up' | 'down'
): RenderQueueJob[] {
  const queuedIndices: number[] = [];
  queue.forEach((job, idx) => {
    if (job.status === 'queued') queuedIndices.push(idx);
  });

  const posInQueued = queuedIndices.findIndex((idx) => queue[idx].id === jobId);
  if (posInQueued === -1) return queue;

  const swapPos = direction === 'up' ? posInQueued - 1 : posInQueued + 1;
  if (swapPos < 0 || swapPos >= queuedIndices.length) return queue;

  const fromIdx = queuedIndices[posInQueued];
  const toIdx = queuedIndices[swapPos];
  const copy = [...queue];
  const temp = copy[fromIdx];
  copy[fromIdx] = copy[toIdx];
  copy[toIdx] = temp;
  return copy;
}

export function clearFinishedRenderJobs(queue: RenderQueueJob[]): {
  nextQueue: RenderQueueJob[];
  clearedJobs: RenderQueueJob[];
} {
  const nextQueue: RenderQueueJob[] = [];
  const clearedJobs: RenderQueueJob[] = [];
  for (const job of queue) {
    if (isRenderJobFinished(job.status)) {
      clearedJobs.push(job);
    } else {
      nextQueue.push(job);
    }
  }
  return { nextQueue, clearedJobs };
}

export function summarizeRenderQueue(queue: RenderQueueJob[]): RenderQueueSummary {
  let activeCount = 0;
  let queuedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let activeJob: RenderQueueJob | null = null;
  let latestCompletedJob: RenderQueueJob | null = null;

  for (const job of queue) {
    if (isRenderJobActive(job.status)) {
      activeCount += 1;
      if (!activeJob) activeJob = job;
    } else if (job.status === 'queued') {
      queuedCount += 1;
    } else if (job.status === 'completed') {
      completedCount += 1;
      if (
        !latestCompletedJob ||
        (job.completedAt ?? job.createdAt) >=
          (latestCompletedJob.completedAt ?? latestCompletedJob.createdAt)
      ) {
        latestCompletedJob = job;
      }
    } else if (job.status === 'failed') {
      failedCount += 1;
    } else if (job.status === 'cancelled') {
      cancelledCount += 1;
    }
  }

  return {
    total: queue.length,
    activeCount,
    queuedCount,
    pendingCount: activeCount + queuedCount,
    completedCount,
    failedCount,
    cancelledCount,
    activeJob,
    latestCompletedJob,
  };
}

export type DownloadableRenderJob = RenderQueueJob & { output: RenderJobOutput };

export function isRenderJobDownloadable(
  job: RenderQueueJob
): job is DownloadableRenderJob {
  return job.status === 'completed' && Boolean(job.output?.file && job.output?.url);
}

export function getDownloadableRenderJobs(
  queue: RenderQueueJob[]
): DownloadableRenderJob[] {
  return queue.filter(isRenderJobDownloadable);
}

/**
 * Drops any selected job IDs that no longer exist in the queue or are no longer downloadable.
 */
export function reconcileSelectedRenderJobIds(
  selectedIds: ReadonlySet<string>,
  queue: RenderQueueJob[]
): Set<string> {
  if (selectedIds.size === 0) return new Set();
  const downloadableIds = new Set(getDownloadableRenderJobs(queue).map((j) => j.id));
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (downloadableIds.has(id)) {
      next.add(id);
    }
  }
  return next;
}

export interface ToggleRenderJobSelectionInput {
  orderedDownloadableIds: string[];
  currentSelected: ReadonlySet<string>;
  targetId: string;
  anchorId: string | null;
  shiftKey: boolean;
}

export interface ToggleRenderJobSelectionResult {
  nextSelected: Set<string>;
  nextAnchorId: string | null;
}

/**
 * Toggles a completed render job's selection state with Shift+click range support.
 */
export function toggleRenderJobSelection({
  orderedDownloadableIds,
  currentSelected,
  targetId,
  anchorId,
  shiftKey,
}: ToggleRenderJobSelectionInput): ToggleRenderJobSelectionResult {
  const downloadableSet = new Set(orderedDownloadableIds);
  const prunedCurrent = new Set<string>();
  for (const id of currentSelected) {
    if (downloadableSet.has(id)) prunedCurrent.add(id);
  }

  if (!downloadableSet.has(targetId)) {
    return {
      nextSelected: prunedCurrent,
      nextAnchorId: anchorId && downloadableSet.has(anchorId) ? anchorId : null,
    };
  }

  return computeMultiSelectChange({
    orderedIds: orderedDownloadableIds,
    currentSelected: prunedCurrent,
    targetId,
    anchorId: anchorId && downloadableSet.has(anchorId) ? anchorId : null,
    shiftKey,
  });
}

export function selectAllDownloadableRenderJobs(
  queue: RenderQueueJob[]
): Set<string> {
  return new Set(getDownloadableRenderJobs(queue).map((j) => j.id));
}

export interface SelectedRenderJobsStats {
  selectedJobs: DownloadableRenderJob[];
  count: number;
  totalBytes: number;
}

export function computeSelectedRenderJobsStats(
  queue: RenderQueueJob[],
  selectedIds: ReadonlySet<string>
): SelectedRenderJobsStats {
  const selectedJobs = getDownloadableRenderJobs(queue).filter((job) =>
    selectedIds.has(job.id)
  );
  const totalBytes = selectedJobs.reduce(
    (sum, job) => sum + (Number.isFinite(job.output.file.size) ? Math.max(0, job.output.file.size) : 0),
    0
  );
  return {
    selectedJobs,
    count: selectedJobs.length,
    totalBytes,
  };
}

/**
 * Deduplicates filenames within a batch so identical output names (e.g. renders completed
 * in the same second with the same preset) receive distinct local download names.
 */
export function buildUniqueBatchDownloadNames(
  jobs: ReadonlyArray<DownloadableRenderJob>
): Array<{ job: DownloadableRenderJob; downloadName: string }> {
  const seenCounts = new Map<string, number>();

  return jobs.map((job) => {
    const rawName = (job.output.file.name || `drivecut-render.${job.output.format}`).trim();
    const key = rawName.toLowerCase();
    const prior = seenCounts.get(key) ?? 0;
    seenCounts.set(key, prior + 1);

    if (prior === 0) {
      return { job, downloadName: rawName };
    }

    const dotIdx = rawName.lastIndexOf('.');
    const hasExtension = dotIdx > 0 && dotIdx < rawName.length - 1;
    const base = hasExtension ? rawName.slice(0, dotIdx) : rawName;
    const ext = hasExtension ? rawName.slice(dotIdx) : '';

    let suffixNum = prior + 1;
    let candidate = `${base} (${suffixNum})${ext}`;
    while (seenCounts.has(candidate.toLowerCase())) {
      suffixNum += 1;
      candidate = `${base} (${suffixNum})${ext}`;
    }
    seenCounts.set(candidate.toLowerCase(), 1);
    return { job, downloadName: candidate };
  });
}

export interface BatchRenderDownloadProgress {
  completed: number;
  total: number;
  currentFileName: string;
}

export interface BatchRenderDownloadItemSuccess {
  jobId: string;
  fileName: string;
  sizeBytes: number;
}

export interface BatchRenderDownloadItemFailure {
  jobId: string;
  fileName: string;
  message: string;
}

export interface BatchRenderDownloadResult {
  downloaded: BatchRenderDownloadItemSuccess[];
  failed: BatchRenderDownloadItemFailure[];
  cancelled: boolean;
  totalBytes: number;
}

export interface ExecuteBatchRenderDownloadOptions {
  delayMs?: number;
  onProgress?: (progress: BatchRenderDownloadProgress) => void;
  shouldAbort?: () => boolean;
  triggerDownload?: (
    job: DownloadableRenderJob,
    downloadName: string
  ) => void | Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

export const DEFAULT_BATCH_DOWNLOAD_DELAY_MS = 220;

/**
 * Triggers a browser download for a completed render job output using its object URL
 * (falling back to a temporary URL if needed).
 */
export function triggerRenderOutputDownload(
  job: DownloadableRenderJob,
  downloadName?: string
): void {
  if (typeof document === 'undefined') {
    throw new Error('Browser document is unavailable for file download.');
  }

  let href = job.output.url;
  let shouldRevokeTemp = false;
  if (!href && job.output.file) {
    href = URL.createObjectURL(job.output.file);
    shouldRevokeTemp = true;
  }
  if (!href) {
    throw new Error(`Rendered output for "${job.title}" is no longer available.`);
  }

  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = downloadName || job.output.file.name;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  if (shouldRevokeTemp) {
    window.setTimeout(() => URL.revokeObjectURL(href), 1500);
  }
}

/**
 * Sequentially triggers local downloads for multiple completed render jobs with a small
 * stagger delay so browsers do not throttle or drop concurrent downloads.
 */
export async function executeBatchRenderDownload(
  jobs: ReadonlyArray<RenderQueueJob>,
  options: ExecuteBatchRenderDownloadOptions = {}
): Promise<BatchRenderDownloadResult> {
  const downloadable = jobs.filter(isRenderJobDownloadable);
  if (downloadable.length === 0) {
    return {
      downloaded: [],
      failed: [],
      cancelled: false,
      totalBytes: 0,
    };
  }

  const entries = buildUniqueBatchDownloadNames(downloadable);
  const delayMs = Math.max(0, options.delayMs ?? DEFAULT_BATCH_DOWNLOAD_DELAY_MS);
  const triggerDownload = options.triggerDownload ?? triggerRenderOutputDownload;
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  const downloaded: BatchRenderDownloadItemSuccess[] = [];
  const failed: BatchRenderDownloadItemFailure[] = [];
  let cancelled = false;
  let totalBytes = 0;

  for (let i = 0; i < entries.length; i += 1) {
    if (options.shouldAbort?.()) {
      cancelled = true;
      break;
    }

    const { job, downloadName } = entries[i];
    try {
      await triggerDownload(job, downloadName);
      const sizeBytes = Number.isFinite(job.output.file.size)
        ? Math.max(0, job.output.file.size)
        : 0;
      downloaded.push({
        jobId: job.id,
        fileName: downloadName,
        sizeBytes,
      });
      totalBytes += sizeBytes;
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : String(reason || 'Download failed.');
      failed.push({
        jobId: job.id,
        fileName: downloadName,
        message,
      });
    }

    options.onProgress?.({
      completed: i + 1,
      total: entries.length,
      currentFileName: downloadName,
    });

    if (i < entries.length - 1 && delayMs > 0) {
      if (options.shouldAbort?.()) {
        cancelled = true;
        break;
      }
      await sleep(delayMs);
    }
  }

  return {
    downloaded,
    failed,
    cancelled,
    totalBytes,
  };
}

export interface BatchRenderZipDownloadResult {
  zipFileName: string;
  zipSizeBytes: number;
  packaged: BatchRenderDownloadItemSuccess[];
  cancelled: boolean;
  error?: string;
}

export interface ExecuteBatchRenderZipDownloadOptions {
  zipFileName?: string;
  onProgress?: (progress: BatchRenderDownloadProgress) => void;
  shouldAbort?: () => boolean;
  triggerZipDownload?: (blob: Blob, fileName: string) => void | Promise<void>;
}

/**
 * Packages multiple completed render job video files into a single ZIP archive
 * and triggers a single local download to the user's machine.
 */
export async function executeBatchRenderZipDownload(
  jobs: ReadonlyArray<RenderQueueJob>,
  options: ExecuteBatchRenderZipDownloadOptions = {}
): Promise<BatchRenderZipDownloadResult> {
  const downloadable = jobs.filter(isRenderJobDownloadable);
  const zipFileName = options.zipFileName?.trim() || buildRenderZipFileName();

  if (downloadable.length === 0) {
    return {
      zipFileName,
      zipSizeBytes: 0,
      packaged: [],
      cancelled: false,
    };
  }

  const uniqueEntries = buildUniqueBatchDownloadNames(downloadable);
  const triggerZipDownload = options.triggerZipDownload ?? triggerZipBlobDownload;

  try {
    const zipBlob = await createStoreZipBlob(
      uniqueEntries.map(({ job, downloadName }) => ({
        name: downloadName,
        data: job.output.file,
        lastModified: job.completedAt ?? job.output.file.lastModified ?? Date.now(),
      })),
      {
        onProgress: options.onProgress,
        shouldAbort: options.shouldAbort,
      }
    );

    if (options.shouldAbort?.()) {
      return {
        zipFileName,
        zipSizeBytes: 0,
        packaged: [],
        cancelled: true,
      };
    }

    await triggerZipDownload(zipBlob, zipFileName);

    const packaged: BatchRenderDownloadItemSuccess[] = uniqueEntries.map(
      ({ job, downloadName }) => ({
        jobId: job.id,
        fileName: downloadName,
        sizeBytes: Number.isFinite(job.output.file.size)
          ? Math.max(0, job.output.file.size)
          : 0,
      })
    );

    return {
      zipFileName,
      zipSizeBytes: zipBlob.size,
      packaged,
      cancelled: false,
    };
  } catch (reason) {
    if (reason instanceof ZipArchiveCancelledError) {
      return {
        zipFileName,
        zipSizeBytes: 0,
        packaged: [],
        cancelled: true,
      };
    }
    const message =
      reason instanceof Error ? reason.message : String(reason || 'ZIP packaging failed.');
    return {
      zipFileName,
      zipSizeBytes: 0,
      packaged: [],
      cancelled: false,
      error: message,
    };
  }
}

interface OffscreenLoadedMedia {
  url: string;
  kind: 'image' | 'video' | 'audio';
  imageEl?: HTMLImageElement;
  videoEl?: HTMLVideoElement;
  durationSec?: number;
}

interface ClipSegment {
  clip: TimelineClip;
  start: number;
  end: number;
}

async function loadOffscreenMediaElement(
  file: DriveFile,
  cache: Map<string, OffscreenLoadedMedia>
): Promise<OffscreenLoadedMedia> {
  const effectiveId = getEffectiveFileId(file);
  const existing = cache.get(effectiveId);
  if (existing) return existing;

  const kind = getMediaKind(getEffectiveMimeType(file));
  if (!kind) throw new Error(`Unsupported media type for "${file.name}".`);

  const url = await fetchMediaBlobUrl(file);
  if (kind === 'image') {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
      el.src = url;
    });
    const entry: OffscreenLoadedMedia = { url, kind: 'image', imageEl: img };
    cache.set(effectiveId, entry);
    return entry;
  }

  if (kind === 'video') {
    const video = await new Promise<HTMLVideoElement>((resolve, reject) => {
      const el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.onloadedmetadata = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not decode video "${file.name}".`));
      el.src = url;
    });
    const dur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : file.videoMediaMetadata?.durationMillis
          ? Number(file.videoMediaMetadata.durationMillis) / 1000
          : 5;
    const entry: OffscreenLoadedMedia = {
      url,
      kind: 'video',
      videoEl: video,
      durationSec: dur,
    };
    cache.set(effectiveId, entry);
    return entry;
  }

  const entry: OffscreenLoadedMedia = { url, kind: 'audio' };
  cache.set(effectiveId, entry);
  return entry;
}

function drawOffscreenTimelineFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  t: number,
  clipSegments: ClipSegment[],
  loadedMedia: Map<string, OffscreenLoadedMedia>,
  renderMode: 'realtime-export' | 'frame-export',
  hardwareAccelerationEnabled: boolean,
  getWebGLProcessor: () => WebGLFilterProcessor | null,
  watermark?: WatermarkConfig,
  scalingMode: 'cover' | 'contain' = 'cover',
  capturedAudioAssetIds?: Set<string>,
  v2Overlays?: V2OverlayClip[],
  totalDurationSec?: number,
  watermarkLogoImage?: CanvasImageSource | null
) {
  ctx.fillStyle = '#090D16';
  ctx.fillRect(0, 0, width, height);

  if (clipSegments.length === 0) return;

  const activeSegIndex = clipSegments.findIndex(
    (seg, idx) => t >= seg.start && (t < seg.end || idx === clipSegments.length - 1)
  );
  if (activeSegIndex === -1) return;

  const seg = clipSegments[activeSegIndex];
  const clip = seg.clip;
  const localT = Math.max(0, t - seg.start);
  const progress = Math.min(1, localT / Math.max(0.01, clip.durationSec));

  const drawVisual = (
    targetClip: TimelineClip,
    clipLocalT: number,
    clipProgress: number,
    alpha: number,
    transform?: Partial<LayerDrawTransform>
  ) => {
    const entry = loadedMedia.get(targetClip.assetId);
    if (!entry) return;

    const sourceEl = entry.kind === 'image' ? entry.imageEl : entry.videoEl;
    if (!sourceEl) return;

    const srcW =
      entry.kind === 'image'
        ? (sourceEl as HTMLImageElement).naturalWidth
        : (sourceEl as HTMLVideoElement).videoWidth;
    const srcH =
      entry.kind === 'image'
        ? (sourceEl as HTMLImageElement).naturalHeight
        : (sourceEl as HTMLVideoElement).videoHeight;

    if (!srcW || !srcH) return;

    if (entry.kind === 'video') {
      const vEl = sourceEl as HTMLVideoElement;
      const shouldUnmuteForCapture =
        renderMode === 'realtime-export' &&
        !targetClip.muted &&
        Boolean(capturedAudioAssetIds?.has(targetClip.assetId));
      vEl.muted = !shouldUnmuteForCapture;
      const clipRate = Math.min(2, Math.max(0.5, targetClip.playbackRate ?? 1));
      const desiredVideoTime = Math.min(
        Math.max(0, targetClip.sourceStartSec + clipLocalT * clipRate),
        Math.max(0.1, (entry.durationSec || 5) - 0.05)
      );
      if (renderMode === 'frame-export') {
        if (!vEl.paused) vEl.pause();
      } else {
        if (Math.abs(vEl.playbackRate - clipRate) > 0.01) {
          vEl.playbackRate = clipRate;
        }
        if (vEl.paused) {
          vEl.currentTime = desiredVideoTime;
          vEl.play().catch(() => {});
        } else if (Math.abs(vEl.currentTime - desiredVideoTime) > 0.35) {
          vEl.currentTime = desiredVideoTime;
        }
      }
      if (vEl.readyState < 2) return;
    }

    const baseScale =
      scalingMode === 'contain'
        ? Math.min(width / srcW, height / srcH)
        : Math.max(width / srcW, height / srcH);
    let zoom = 1;
    let offsetX = 0;

    if (targetClip.motion === 'zoom-in') {
      zoom = 1 + 0.12 * clipProgress;
    } else if (targetClip.motion === 'zoom-out') {
      zoom = 1.12 - 0.12 * clipProgress;
    } else if (targetClip.motion === 'pan-left') {
      zoom = 1.1;
      offsetX = (0.5 - clipProgress) * width * 0.08;
    } else if (targetClip.motion === 'pan-right') {
      zoom = 1.1;
      offsetX = (clipProgress - 0.5) * width * 0.08;
    }

    const kfEval = evaluateClipKeyframes(targetClip.keyframes, clipLocalT);
    const drawW = srcW * baseScale * zoom * kfEval.scale;
    const drawH = srcH * baseScale * zoom * kfEval.scale;
    const dx = (width - drawW) / 2 + offsetX;
    const dy = (height - drawH) / 2;

    const clipFilter = normalizeClipFilter(targetClip);
    const needsFilter = hasActiveClipFilter(clipFilter);
    let drawSource: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement = sourceEl;
    let usedCssFallback = false;

    if (needsFilter) {
      if (hardwareAccelerationEnabled) {
        const glOutput = getWebGLProcessor()?.applyFilter(sourceEl, srcW, srcH, clipFilter);
        if (glOutput) {
          drawSource = glOutput;
        } else {
          usedCssFallback = true;
        }
      } else {
        usedCssFallback = true;
      }
    }

    ctx.save();
    if (transform?.clipRect) {
      ctx.beginPath();
      ctx.rect(
        transform.clipRect.x,
        transform.clipRect.y,
        transform.clipRect.w,
        transform.clipRect.h
      );
      ctx.clip();
    }
    if (transform?.translateX || transform?.translateY) {
      ctx.translate(transform.translateX ?? 0, transform.translateY ?? 0);
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha * kfEval.opacity));
    if (usedCssFallback) {
      ctx.filter = buildCssFilterFallback(clipFilter);
    }
    ctx.drawImage(drawSource, dx, dy, drawW, drawH);
    if (usedCssFallback) {
      ctx.filter = 'none';
    }

    if (targetClip.overlayText.trim()) {
      const ovStart = Math.max(0, targetClip.overlayStartOffsetSec ?? 0);
      const ovDur = Math.max(
        0.2,
        Math.min(
          targetClip.durationSec - ovStart,
          targetClip.overlayDurationSec ?? targetClip.durationSec
        )
      );
      if (clipLocalT >= ovStart && clipLocalT <= ovStart + ovDur) {
        drawStyledOverlayText(ctx, width, height, {
          text: targetClip.overlayText,
          position: targetClip.overlayPosition,
          stylePreset: targetClip.overlayStyle,
          animation: targetClip.overlayAnimation,
          elapsedInClipSec: clipLocalT - ovStart,
          clipDurationSec: ovDur,
        });
      }
    }

    ctx.restore();
  };

  const prevSeg = activeSegIndex > 0 ? clipSegments[activeSegIndex - 1] : null;
  const txPlan = computeTransitionFramePlan({
    clip,
    prevClip: prevSeg?.clip ?? null,
    localT,
    width,
    height,
  });

  if (txPlan.needsPrevClip && prevSeg && txPlan.outgoing) {
    const prevLocal = Math.max(
      0,
      prevSeg.clip.durationSec - (txPlan.effectiveDurationSec - localT)
    );
    drawVisual(prevSeg.clip, prevLocal, 1, txPlan.outgoing.alpha, txPlan.outgoing);
  }
  if (txPlan.incoming.alpha > 0.001) {
    drawVisual(clip, localT, progress, txPlan.incoming.alpha, txPlan.incoming);
  }
  if (txPlan.dipOverlay && txPlan.dipOverlay.alpha > 0.001) {
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, txPlan.dipOverlay.alpha));
    ctx.fillStyle = txPlan.dipOverlay.color;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  if (v2Overlays && v2Overlays.length > 0) {
    compositeV2OverlaysOnCanvas({
      ctx,
      width,
      height,
      timelineTimeSec: t,
      overlays: v2Overlays,
      resolveSource: (ov, localOvTime) => {
        const entry = loadedMedia.get(getEffectiveFileId(ov.file)) ?? loadedMedia.get(ov.assetId);
        if (!entry) return null;
        if (entry.kind === 'image' && entry.imageEl) {
          return {
            element: entry.imageEl,
            srcW: entry.imageEl.naturalWidth,
            srcH: entry.imageEl.naturalHeight,
          };
        }
        if (entry.kind === 'video' && entry.videoEl) {
          const vEl = entry.videoEl;
          vEl.muted = true;
          const desired = Math.min(
            Math.max(0, ov.sourceStartSec + localOvTime),
            Math.max(0.1, (entry.durationSec || 5) - 0.05)
          );
          if (Math.abs(vEl.currentTime - desired) > 0.25) {
            vEl.currentTime = desired;
          }
          if (vEl.readyState < 2) return null;
          return {
            element: vEl,
            srcW: vEl.videoWidth,
            srcH: vEl.videoHeight,
          };
        }
        return null;
      },
    });
  }

  if (watermark?.enabled) {
    drawWatermarkOnCanvas(ctx, width, height, watermark, {
      timelineTimeSec: t,
      totalDurationSec,
      logoImage: watermarkLogoImage,
    });
  }
}

export interface ExecuteRenderJobCallbacks {
  onStage: (stage: 'preparing' | 'rendering' | 'finalizing') => void;
  onPreparedClips: (count: number) => void;
  onProgress: (metrics: {
    progress: number;
    remainingSeconds: number | null;
    renderedSec: number;
    renderedFrames: number;
    totalFrames: number;
  }) => void;
  shouldAbort: () => boolean;
}

export async function executeRenderQueueJob(
  job: RenderQueueJob,
  callbacks: ExecuteRenderJobCallbacks
): Promise<RenderJobOutput> {
  const { snapshot } = job;
  const {
    clips,
    totalDurationSec,
    fps,
    bitrateBps,
    exportFormat,
    codec,
    presetLabel,
    codecShortLabel,
    hardwareAccelerationEnabled,
    bgAudioFile,
    bgAudioVolume,
    audioDuckingEnabled,
    audioDuckingLevel,
    watermark,
    useSourceDuration,
    scalingMode = 'cover',
    outputFileName,
  } = snapshot;

  if (clips.length === 0 || totalDurationSec <= 0) {
    throw new Error('Timeline has no clips to render.');
  }
  if (typeof document === 'undefined') {
    throw new Error('Canvas rendering requires a browser environment.');
  }

  let effectiveTotalDurationSec = totalDurationSec;
  let totalFramesEstimate = Math.max(1, Math.ceil(effectiveTotalDurationSec * fps));
  const loadedMedia = new Map<string, OffscreenLoadedMedia>();
  const webglHolder: { current: WebGLFilterProcessor | null } = { current: null };
  let webglAttempted = false;

  const getWebGLProcessor = () => {
    if (!webglAttempted) {
      webglAttempted = true;
      try {
        webglHolder.current = new WebGLFilterProcessor();
      } catch {
        webglHolder.current = null;
      }
    }
    return webglHolder.current;
  };

  let clipSegments: ClipSegment[] = [];
  const rebuildClipSegments = (sourceClips: TimelineClip[]) => {
    const nextSegments: ClipSegment[] = [];
    let cursor = 0;
    for (const clip of sourceClips) {
      nextSegments.push({ clip, start: cursor, end: cursor + clip.durationSec });
      cursor += clip.durationSec;
    }
    clipSegments = nextSegments;
    effectiveTotalDurationSec = Math.max(0.1, cursor);
    totalFramesEstimate = Math.max(1, Math.ceil(effectiveTotalDurationSec * fps));
  };
  rebuildClipSegments(clips);

  callbacks.onStage('preparing');
  callbacks.onProgress({
    progress: 0,
    remainingSeconds: effectiveTotalDurationSec,
    renderedSec: 0,
    renderedFrames: 0,
    totalFrames: totalFramesEstimate,
  });

  try {
    for (let i = 0; i < clips.length; i += 1) {
      if (callbacks.shouldAbort()) throw new ExportCancelledError();
      await loadOffscreenMediaElement(clips[i].file, loadedMedia);
      callbacks.onPreparedClips(i + 1);
    }
    const v2Overlays = snapshot.v2Overlays ?? [];
    for (const ov of v2Overlays) {
      if (callbacks.shouldAbort()) throw new ExportCancelledError();
      await loadOffscreenMediaElement(ov.file, loadedMedia).catch(() => {});
    }
    let watermarkLogoImage: CanvasImageSource | null = null;
    if (watermark?.enabled && (watermark.mode === 'logo' || watermark.mode === 'both')) {
      if (watermark.logoDataUrl) {
        watermarkLogoImage = await loadWatermarkLogoImage(watermark.logoDataUrl);
      } else if (watermark.logoFileId) {
        const logoFileEntry = await loadOffscreenMediaElement(
          {
            id: watermark.logoFileId,
            name: watermark.logoFileName || 'watermark-logo.png',
            mimeType: 'image/png',
          },
          loadedMedia
        ).catch(() => null);
        watermarkLogoImage = logoFileEntry?.imageEl ?? null;
      }
    }
    if (callbacks.shouldAbort()) throw new ExportCancelledError();

    if (useSourceDuration) {
      const resolvedClips = clips.map((clip) => {
        const entry = loadedMedia.get(clip.assetId);
        if (
          entry &&
          entry.kind === 'video' &&
          typeof entry.durationSec === 'number' &&
          Number.isFinite(entry.durationSec) &&
          entry.durationSec > 0.05
        ) {
          const resolvedSourceDuration = entry.durationSec;
          const playbackRate = Math.min(2, Math.max(0.5, clip.playbackRate ?? 1));
          const availableSec = Math.max(0.1, resolvedSourceDuration - clip.sourceStartSec);
          const resolvedDurationSec = Math.max(0.1, availableSec / playbackRate);
          return {
            ...clip,
            durationSec: resolvedDurationSec,
            sourceDurationSec: resolvedSourceDuration,
          };
        }
        return clip;
      });
      rebuildClipSegments(resolvedClips);
      callbacks.onProgress({
        progress: 0,
        remainingSeconds: effectiveTotalDurationSec,
        renderedSec: 0,
        renderedFrames: 0,
        totalFrames: totalFramesEstimate,
      });
    }

    const dims =
      exportFormat === 'mp4'
        ? toEvenDimensions(snapshot.width, snapshot.height)
        : { width: snapshot.width, height: snapshot.height };

    const canvas = document.createElement('canvas');
    canvas.width = dims.width;
    canvas.height = dims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Offscreen Canvas 2D context unavailable.');

    let blob: Blob;
    let outputMime = 'video/webm';
    let mp4HasAudio = false;

    const runRealtimeMediaRecorder = async (
      mimeType: string,
      outputBlobType: string,
      bgAudioUrl?: string
    ): Promise<Blob> => {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error(
          'Video recording is not supported in this browser (MediaRecorder unavailable).'
        );
      }

      const stream = canvas.captureStream(fps);
      let audioCtx: AudioContext | null = null;
      let exportAudioEl: HTMLAudioElement | null = null;
      let bgGainNode: GainNode | null = null;
      const capturedAudioAssetIds = new Set<string>();
      const clipAudioGainNodes = new Map<string, GainNode>();

      const unmutedVideoAssetIds = Array.from(
        new Set(
          clipSegments
            .filter((seg) => seg.clip.mediaKind === 'video' && !seg.clip.muted)
            .map((seg) => seg.clip.assetId)
        )
      );

      const updateDuckingGain = (t: number) => {
        const activeSeg = clipSegments.find(
          (seg, idx) => t >= seg.start && (t < seg.end || idx === clipSegments.length - 1)
        );
        for (const [assetId, gainNode] of clipAudioGainNodes.entries()) {
          const isActiveUnmuted = Boolean(
            activeSeg &&
              activeSeg.clip.assetId === assetId &&
              activeSeg.clip.mediaKind === 'video' &&
              !activeSeg.clip.muted
          );
          gainNode.gain.value = isActiveUnmuted ? 1 : 0;
        }
        if (!bgGainNode) return;
        if (!audioDuckingEnabled) {
          bgGainNode.gain.value = bgAudioVolume;
          return;
        }
        const shouldDuck = Boolean(
          activeSeg && activeSeg.clip.mediaKind === 'video' && !activeSeg.clip.muted
        );
        const duckFactor = Math.min(1, Math.max(0.05, audioDuckingLevel ?? 0.25));
        bgGainNode.gain.value = shouldDuck ? bgAudioVolume * duckFactor : bgAudioVolume;
      };

      if (
        (bgAudioUrl || unmutedVideoAssetIds.length > 0) &&
        typeof AudioContext !== 'undefined'
      ) {
        try {
          audioCtx = new AudioContext();
          const dest = audioCtx.createMediaStreamDestination();

          if (bgAudioUrl) {
            exportAudioEl = new Audio(bgAudioUrl);
            exportAudioEl.crossOrigin = 'anonymous';
            const source = audioCtx.createMediaElementSource(exportAudioEl);
            const gain = audioCtx.createGain();
            gain.gain.value = bgAudioVolume;
            bgGainNode = gain;
            source.connect(gain);
            gain.connect(dest);
          }

          for (const assetId of unmutedVideoAssetIds) {
            const entry = loadedMedia.get(assetId);
            if (!entry || entry.kind !== 'video' || !entry.videoEl) continue;
            try {
              const videoSource = audioCtx.createMediaElementSource(entry.videoEl);
              const clipGain = audioCtx.createGain();
              clipGain.gain.value = 1;
              videoSource.connect(clipGain);
              clipGain.connect(dest);
              capturedAudioAssetIds.add(assetId);
              clipAudioGainNodes.set(assetId, clipGain);
            } catch {
              // If browser disallows media element audio capture for a clip, continue video-only
            }
          }

          if (bgGainNode || capturedAudioAssetIds.size > 0) {
            dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
          }
        } catch {
          // AudioContext unavailable in headless or restricted context; proceed video-only
        }
      }

      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: bitrateBps,
      });
      const chunks: Blob[] = [];
      let recorderError: Error | null = null;
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      const recordingDone = new Promise<Blob>((resolve, reject) => {
        recorder.onerror = (e: Event) => {
          const mediaErr = (e as Event & { error?: DOMException }).error;
          const errObj = new Error(
            mediaErr?.message || `MediaRecorder encoding failed for ${outputBlobType}.`
          );
          recorderError = errObj;
          reject(errObj);
        };
        recorder.onstop = () => {
          if (recorderError) {
            reject(recorderError);
          } else {
            resolve(new Blob(chunks, { type: outputBlobType }));
          }
        };
      });

      updateDuckingGain(0);
      drawOffscreenTimelineFrame(
        ctx,
        dims.width,
        dims.height,
        0,
        clipSegments,
        loadedMedia,
        'realtime-export',
        hardwareAccelerationEnabled,
        getWebGLProcessor,
        watermark,
        scalingMode,
        capturedAudioAssetIds,
        v2Overlays,
        effectiveTotalDurationSec,
        watermarkLogoImage
      );
      if (audioCtx && audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      recorder.start(200);
      if (exportAudioEl) {
        await exportAudioEl.play().catch(() => {});
      }

      callbacks.onStage('rendering');
      const startPerf = performance.now();
      let lastReportedPct = -1;
      let lastReportedRemCeil = -1;
      let lastReportedTenth = -1;
      let cancelled = false;

      await new Promise<void>((resolve) => {
        let finished = false;
        let rafId: number | null = null;
        let timerId: number | null = null;

        const doneLoop = () => {
          if (finished) return;
          finished = true;
          if (rafId !== null) cancelAnimationFrame(rafId);
          if (timerId !== null) window.clearTimeout(timerId);
          resolve();
        };

        const tick = () => {
          if (finished) return;
          if (rafId !== null) {
            cancelAnimationFrame(rafId);
            rafId = null;
          }
          if (timerId !== null) {
            window.clearTimeout(timerId);
            timerId = null;
          }

          if (recorderError) {
            doneLoop();
            return;
          }
          if (callbacks.shouldAbort()) {
            cancelled = true;
            doneLoop();
            return;
          }

          const elapsedSec = (performance.now() - startPerf) / 1000;
          const { progressPct, remainingSeconds } = computeRenderProgress(
            elapsedSec,
            effectiveTotalDurationSec
          );
          const remCeil = Math.ceil(remainingSeconds);
          const tenthTick = Math.floor(elapsedSec * 10);

          if (elapsedSec >= effectiveTotalDurationSec) {
            updateDuckingGain(effectiveTotalDurationSec);
            drawOffscreenTimelineFrame(
              ctx,
              dims.width,
              dims.height,
              effectiveTotalDurationSec,
              clipSegments,
              loadedMedia,
              'realtime-export',
              hardwareAccelerationEnabled,
              getWebGLProcessor,
              watermark,
              scalingMode,
              capturedAudioAssetIds,
              v2Overlays,
              effectiveTotalDurationSec,
              watermarkLogoImage
            );
            callbacks.onProgress({
              progress: 100,
              remainingSeconds: 0,
              renderedSec: effectiveTotalDurationSec,
              renderedFrames: totalFramesEstimate,
              totalFrames: totalFramesEstimate,
            });
            doneLoop();
            return;
          }

          updateDuckingGain(elapsedSec);
          drawOffscreenTimelineFrame(
            ctx,
            dims.width,
            dims.height,
            elapsedSec,
            clipSegments,
            loadedMedia,
            'realtime-export',
            hardwareAccelerationEnabled,
            getWebGLProcessor,
            watermark,
            scalingMode,
            capturedAudioAssetIds,
            v2Overlays,
            effectiveTotalDurationSec,
            watermarkLogoImage
          );

          if (
            progressPct !== lastReportedPct ||
            remCeil !== lastReportedRemCeil ||
            tenthTick !== lastReportedTenth
          ) {
            lastReportedPct = progressPct;
            lastReportedRemCeil = remCeil;
            lastReportedTenth = tenthTick;
            callbacks.onProgress({
              progress: progressPct,
              remainingSeconds,
              renderedSec: Math.min(effectiveTotalDurationSec, elapsedSec),
              renderedFrames: Math.min(totalFramesEstimate, Math.round(elapsedSec * fps)),
              totalFrames: totalFramesEstimate,
            });
          }

          // Schedule both rAF (smooth foreground frames) and a timer safety net (background tab resilience)
          rafId = requestAnimationFrame(tick);
          timerId = window.setTimeout(tick, Math.max(40, Math.round(1000 / Math.min(fps, 15))));
        };

        rafId = requestAnimationFrame(tick);
      });

      if (cancelled) {
        exportAudioEl?.pause();
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
          } catch {
            // ignore stop errors on abort
          }
        }
        stream.getTracks().forEach((track) => track.stop());
        if (audioCtx) await audioCtx.close().catch(() => {});
        throw new ExportCancelledError();
      }

      callbacks.onStage('finalizing');
      exportAudioEl?.pause();
      if (recorder.state !== 'inactive') {
        recorder.stop();
      }
      try {
        return await recordingDone;
      } finally {
        stream.getTracks().forEach((track) => track.stop());
        if (audioCtx) await audioCtx.close().catch(() => {});
      }
    };

    let bgAudioUrl: string | undefined;
    if (bgAudioFile) {
      const audioEntry = await loadOffscreenMediaElement(bgAudioFile, loadedMedia);
      bgAudioUrl = audioEntry.url;
    }

    if (exportFormat === 'mp4') {
      const seekVideosForFrame = async (t: number) => {
        const segIdx = clipSegments.findIndex(
          (seg, idx) => t >= seg.start && (t < seg.end || idx === clipSegments.length - 1)
        );
        if (segIdx === -1) return;

        const seg = clipSegments[segIdx];
        const targets: Array<{ clip: TimelineClip; localT: number }> = [
          { clip: seg.clip, localT: Math.max(0, t - seg.start) },
        ];
        const prevSeg = segIdx > 0 ? clipSegments[segIdx - 1] : null;
        const seekCheck = shouldSeekPrevClipForTransition(
          seg.clip,
          Math.max(0, t - seg.start),
          prevSeg?.clip ?? null
        );
        if (seekCheck.needed && prevSeg) {
          targets.push({
            clip: prevSeg.clip,
            localT: seekCheck.prevLocalT,
          });
        }

        await Promise.all(
          targets.map(({ clip, localT }) => {
            const entry = loadedMedia.get(clip.assetId);
            if (!entry || entry.kind !== 'video' || !entry.videoEl) return Promise.resolve();
            const vEl = entry.videoEl;
            if (!vEl.paused) vEl.pause();
            const clipRate = Math.min(2, Math.max(0.5, clip.playbackRate ?? 1));
            const desired = Math.min(
              Math.max(0, clip.sourceStartSec + localT * clipRate),
              Math.max(0.1, (entry.durationSec || 5) - 0.05)
            );
            if (Math.abs(vEl.currentTime - desired) <= 0.03) return Promise.resolve();
            return new Promise<void>((resolve) => {
              let done = false;
              const finish = () => {
                if (done) return;
                done = true;
                vEl.removeEventListener('seeked', finish);
                resolve();
              };
              const timer = window.setTimeout(finish, 200);
              vEl.addEventListener(
                'seeked',
                () => {
                  window.clearTimeout(timer);
                  finish();
                },
                { once: true }
              );
              vEl.currentTime = desired;
            });
          })
        );
      };

      let latestPct = 0;
      let latestRem: number | null = effectiveTotalDurationSec;
      let latestFrames = 0;
      let latestTotalFrames = totalFramesEstimate;

      const orderedQueueClips = clipSegments.map((s) => s.clip);
      const clipAudioSegments = clipSegments
        .map((seg, idx) => {
          if (seg.clip.mediaKind !== 'video' || seg.clip.muted) return null;
          const entry = loadedMedia.get(seg.clip.assetId);
          if (!entry || !entry.url) return null;
          const audioFade = computeTransitionAudioFades(orderedQueueClips, idx);
          return {
            id: seg.clip.id,
            url: entry.url,
            timelineStartSec: seg.start,
            durationSec: seg.clip.durationSec,
            sourceStartSec: seg.clip.sourceStartSec,
            playbackRate: seg.clip.playbackRate ?? 1,
            muted: seg.clip.muted,
            fadeInSec: audioFade.fadeInSec,
            fadeOutSec: audioFade.fadeOutSec,
            fadeCurve: audioFade.fadeCurve,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null);

      const webCodecsResult = await encodeTimelineToMp4WebCodecs({
        canvas,
        width: dims.width,
        height: dims.height,
        fps,
        bitrateBps,
        totalDurationSec: effectiveTotalDurationSec,
        hardwareAccelerationEnabled,
        bgAudioUrl,
        bgAudioVolume,
        bgAudioDucking: snapshot.audioDuckingEnabled ?? true,
        bgAudioDuckRatio: snapshot.audioDuckingLevel ?? 0.35,
        clipAudioSegments,
        prepareFrame: seekVideosForFrame,
        drawFrame: (t) =>
          drawOffscreenTimelineFrame(
            ctx,
            dims.width,
            dims.height,
            t,
            clipSegments,
            loadedMedia,
            'frame-export',
            hardwareAccelerationEnabled,
            getWebGLProcessor,
            watermark,
            scalingMode,
            undefined,
            v2Overlays,
            effectiveTotalDurationSec,
            watermarkLogoImage
          ),
        onProgress: (pct, remainingSec) => {
          latestPct = pct;
          latestRem = remainingSec;
          callbacks.onProgress({
            progress: latestPct,
            remainingSeconds: latestRem,
            renderedSec: Math.min(effectiveTotalDurationSec, latestFrames / fps),
            renderedFrames: latestFrames,
            totalFrames: latestTotalFrames,
          });
        },
        onFrameProgress: (renderedFrames, totalFrames) => {
          latestFrames = renderedFrames;
          latestTotalFrames = totalFrames;
          callbacks.onProgress({
            progress: latestPct,
            remainingSeconds: latestRem,
            renderedSec: Math.min(effectiveTotalDurationSec, renderedFrames / fps),
            renderedFrames,
            totalFrames,
          });
        },
        onStage: (stage) => callbacks.onStage(stage),
        shouldAbort: callbacks.shouldAbort,
      });

      if (webCodecsResult) {
        blob = webCodecsResult.blob;
        outputMime = 'video/mp4';
        mp4HasAudio = webCodecsResult.hasAudio;
      } else if (
        typeof MediaRecorder !== 'undefined' &&
        MediaRecorder.isTypeSupported('video/mp4')
      ) {
        blob = await runRealtimeMediaRecorder('video/mp4', 'video/mp4', bgAudioUrl);
        outputMime = 'video/mp4';
      } else {
        throw new Error(
          'H.264 MP4 encoding requires WebCodecs H.264 support (Chrome/Edge desktop). Switch Export Format to .webm on this browser.'
        );
      }
    } else {
      const mimeType = resolveRecorderMimeType(codec);
      blob = await runRealtimeMediaRecorder(mimeType, 'video/webm', bgAudioUrl);
      outputMime = 'video/webm';
    }

    const codecDisplay =
      exportFormat === 'mp4'
        ? mp4HasAudio
          ? 'H.264 + AAC'
          : 'H.264'
        : codecShortLabel;
    const exportPresetDisplay = `${presetLabel} · ${codecDisplay}`;
    const presetSlug =
      presetLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'custom';
    const sanitizedCustomName = outputFileName
      ?.trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const fileName =
      sanitizedCustomName && sanitizedCustomName.length > 0
        ? sanitizedCustomName.toLowerCase().endsWith(`.${exportFormat}`)
          ? sanitizedCustomName
          : `${sanitizedCustomName}.${exportFormat}`
        : `drivecut-${presetSlug}-${new Date()
            .toISOString()
            .slice(0, 19)
            .replace(/[:T]/g, '-')}.${exportFormat}`;
    const renderedFile = new File([blob], fileName, { type: outputMime });
    const url = URL.createObjectURL(blob);
    const dimsLabel = `${dims.width}×${dims.height}`;

    return {
      file: renderedFile,
      url,
      presetLabel: exportPresetDisplay,
      dimensions: dimsLabel,
      format: exportFormat,
      durationSec: Number(effectiveTotalDurationSec.toFixed(2)),
    };
  } finally {
    for (const entry of loadedMedia.values()) {
      if (entry.kind === 'video' && entry.videoEl) {
        try {
          entry.videoEl.pause();
          entry.videoEl.removeAttribute('src');
          entry.videoEl.load();
        } catch {
          // ignore media teardown error
        }
      }
    }
    webglHolder.current?.dispose();
  }
}

function escapeCsvManifestCell(value: unknown): string {
  const raw = String(value ?? '').replace(/[\r\n]+/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Generates a spreadsheet-safe CSV summary manifest of render queue and batch transcode jobs.
 */
export function buildRenderQueueCsvManifest(jobs: ReadonlyArray<RenderQueueJob>): string {
  const header = [
    'Job ID',
    'Kind',
    'Title',
    'Status',
    'Output File',
    'Format',
    'Dimensions',
    'FPS',
    'Duration (s)',
    'Output Size (bytes)',
    'Auto Upload Folder',
    'Completed At',
  ].join(',');

  const rows = jobs.map((job) => {
    const kind = job.snapshot.jobKind === 'batch-transcode' ? '1080p Batch Transcode' : 'Timeline Render';
    const outputName = job.output?.file.name ?? job.snapshot.outputFileName ?? '';
    const format = (job.output?.format ?? job.snapshot.exportFormat).toUpperCase();
    const dimensions = job.output?.dimensions ?? job.snapshot.dimensionsLabel;
    const durationSec = job.output?.durationSec ?? job.snapshot.totalDurationSec;
    const sizeBytes = job.output?.file.size ?? '';
    const uploadFolder = job.snapshot.autoUploadToDrive
      ? job.snapshot.destinationFolder?.name || 'My Drive'
      : 'Local Only';
    const completedAt = job.completedAt ? new Date(job.completedAt).toISOString() : '';

    return [
      job.id,
      kind,
      job.title,
      job.status,
      outputName,
      format,
      dimensions,
      job.snapshot.fps,
      Number(durationSec.toFixed(2)),
      sizeBytes,
      uploadFolder,
      completedAt,
    ]
      .map(escapeCsvManifestCell)
      .join(',');
  });

  return [header, ...rows].join('\n') + '\n';
}

