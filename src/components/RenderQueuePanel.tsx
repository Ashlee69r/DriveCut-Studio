import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  Bell,
  BellRing,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileArchive,
  FileSpreadsheet,
  Film,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Timer,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { DesktopNotificationPermission } from '../lib/desktopNotifications';
import {
  BatchRenderDownloadProgress,
  buildRenderQueueCsvManifest,
  computeFrameRatioProgress,
  computeQueueJobCompletionEstimates,
  computeSelectedRenderJobsStats,
  executeBatchRenderZipDownload,
  formatEstimatedCompletionTime,
  formatTimeRemainingCountdown,
  getDownloadableRenderJobs,
  isRenderJobActive,
  isRenderJobDownloadable,
  reconcileSelectedRenderJobIds,
  RenderQueueJob,
  selectAllDownloadableRenderJobs,
  summarizeRenderQueue,
  toggleRenderJobSelection,
} from '../lib/renderQueue';
import { formatBytes } from '../lib/format';
import { formatRenderTimecode } from '../lib/videoPresets';
import { buildBatchRenderDownloadToast } from '../lib/videoRenderToast';
import { ToastItem } from '../types/drive';

interface RenderQueuePanelProps {
  mode: 'studio' | 'floating';
  jobs: RenderQueueJob[];
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onDismissFloating?: () => void;
  onOpenVideoStudio?: () => void;
  onCancelJob: (jobId: string) => void;
  onRemoveJob: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onMoveQueuedJob?: (jobId: string, direction: 'up' | 'down') => void;
  onUploadRenderedFile: (file: File) => void;
  onClearFinished: () => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
  desktopAlertsActive?: boolean;
  desktopNotificationPermission?: DesktopNotificationPermission;
  onToggleDesktopAlerts?: () => void;
  isPaused?: boolean;
  scheduledStartAt?: number | null;
  onTogglePause?: () => void;
  onScheduleStart?: (delayMs: number | null) => void;
  onRetryAllFailed?: (fallbackToSafeWebm?: boolean) => void;
}

export const RenderQueuePanel: React.FC<RenderQueuePanelProps> = ({
  mode,
  jobs,
  collapsed = false,
  onToggleCollapse,
  onDismissFloating,
  onOpenVideoStudio,
  onCancelJob,
  onRemoveJob,
  onRetryJob,
  onMoveQueuedJob,
  onUploadRenderedFile,
  onClearFinished,
  onNotify,
  desktopAlertsActive = false,
  desktopNotificationPermission = 'default',
  onToggleDesktopAlerts,
  isPaused = false,
  scheduledStartAt = null,
  onTogglePause,
  onScheduleStart,
  onRetryAllFailed,
}) => {
  const [rawSelectedIds, setRawSelectedIds] = useState<Set<string>>(() => new Set());
  const selectionAnchorRef = useRef<string | null>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);

  const [isBatchDownloading, setIsBatchDownloading] = useState(false);
  const [batchDownloadProgress, setBatchDownloadProgress] =
    useState<BatchRenderDownloadProgress | null>(null);
  const batchDownloadAbortRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const downloadableJobs = useMemo(() => getDownloadableRenderJobs(jobs), [jobs]);
  const downloadableIds = useMemo(
    () => downloadableJobs.map((j) => j.id),
    [downloadableJobs]
  );

  const selectedIds = useMemo(
    () => reconcileSelectedRenderJobIds(rawSelectedIds, jobs),
    [rawSelectedIds, jobs]
  );

  const selectedStats = useMemo(
    () => computeSelectedRenderJobsStats(jobs, selectedIds),
    [jobs, selectedIds]
  );

  const allDownloadableSelected =
    downloadableJobs.length > 0 && selectedStats.count === downloadableJobs.length;
  const someDownloadableSelected =
    selectedStats.count > 0 && selectedStats.count < downloadableJobs.length;

  const summary = useMemo(() => summarizeRenderQueue(jobs), [jobs]);
  const [clockNow, setClockNow] = useState<number>(() => Date.now());

  const [showScheduleMenu, setShowScheduleMenu] = useState(false);
  const scheduleMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showScheduleMenu) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (
        scheduleMenuRef.current &&
        !scheduleMenuRef.current.contains(event.target as Node)
      ) {
        setShowScheduleMenu(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowScheduleMenu(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showScheduleMenu]);

  useEffect(() => {
    const hasPendingDelay = scheduledStartAt !== null && scheduledStartAt > Date.now();
    if (summary.pendingCount === 0 && !hasPendingDelay) return;
    setClockNow(Date.now());
    const id = window.setInterval(() => {
      setClockNow(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [summary.pendingCount, scheduledStartAt]);

  const jobEstimates = useMemo(
    () => computeQueueJobCompletionEstimates(jobs, clockNow),
    [jobs, clockNow]
  );

  useEffect(() => {
    if (selectedStats.count === 0) {
      selectionAnchorRef.current = null;
    }
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = someDownloadableSelected;
    }
  }, [selectedStats.count, someDownloadableSelected]);

  if (jobs.length === 0) return null;

  const finishedCount =
    summary.completedCount + summary.failedCount + summary.cancelledCount;
  const queuedJobIds = jobs.filter((j) => j.status === 'queued').map((j) => j.id);
  const showSelectionControls = downloadableJobs.length > 0;

  const handleToggleSelectJob = (jobId: string, shiftKey = false) => {
    if (isBatchDownloading) return;
    setRawSelectedIds((prev) => {
      const { nextSelected, nextAnchorId } = toggleRenderJobSelection({
        orderedDownloadableIds: downloadableIds,
        currentSelected: prev,
        targetId: jobId,
        anchorId: selectionAnchorRef.current,
        shiftKey,
      });
      selectionAnchorRef.current = nextAnchorId;
      return nextSelected;
    });
  };

  const handleToggleSelectAll = () => {
    if (isBatchDownloading) return;
    selectionAnchorRef.current = null;
    if (allDownloadableSelected) {
      setRawSelectedIds(new Set());
    } else {
      setRawSelectedIds(selectAllDownloadableRenderJobs(jobs));
    }
  };

  const handleClearSelection = () => {
    if (isBatchDownloading) return;
    selectionAnchorRef.current = null;
    setRawSelectedIds(new Set());
  };

  const handleTriggerBatchDownload = async () => {
    if (isBatchDownloading || selectedStats.count === 0) return;

    const targetJobs = selectedStats.selectedJobs;
    batchDownloadAbortRef.current = false;
    setIsBatchDownloading(true);
    setBatchDownloadProgress({
      completed: 0,
      total: targetJobs.length,
      currentFileName: targetJobs[0]?.output.file.name ?? '',
    });

    try {
      const result = await executeBatchRenderZipDownload(targetJobs, {
        onProgress: (progress) => {
          if (isMountedRef.current) {
            setBatchDownloadProgress(progress);
          }
        },
        shouldAbort: () => batchDownloadAbortRef.current,
      });

      const toast = buildBatchRenderDownloadToast({
        downloadedCount: result.packaged.length,
        failedCount: result.error ? targetJobs.length : 0,
        totalRequested: targetJobs.length,
        totalBytes: result.zipSizeBytes,
        zipFileName: result.packaged.length > 0 ? result.zipFileName : undefined,
        errorMessage: result.error,
        cancelled: result.cancelled,
      });
      if (toast) {
        onNotify?.(toast);
      }

      if (isMountedRef.current && !result.cancelled && !result.error) {
        selectionAnchorRef.current = null;
        setRawSelectedIds(new Set());
      }
    } finally {
      if (isMountedRef.current) {
        setIsBatchDownloading(false);
        setBatchDownloadProgress(null);
      }
    }
  };

  const handleCancelBatchDownload = () => {
    batchDownloadAbortRef.current = true;
  };

  const handleExportCsvManifest = () => {
    const csv = buildRenderQueueCsvManifest(jobs);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `drivecut-render-manifest-${dateStamp}.csv`;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    onNotify?.({
      variant: 'success',
      title: 'Render manifest exported',
      description: `Downloaded CSV summary for ${jobs.length} queue job${jobs.length === 1 ? '' : 's'}.`,
    });
  };

  const activeJobCountdown = summary.activeJob
    ? formatTimeRemainingCountdown(summary.activeJob.remainingSeconds)
    : null;

  const scheduleRemainingSec =
    scheduledStartAt !== null && scheduledStartAt > clockNow
      ? Math.max(1, Math.ceil((scheduledStartAt - clockNow) / 1000))
      : null;

  const summaryParts: string[] = [];
  if (isPaused) {
    summaryParts.push('Paused');
  } else if (scheduleRemainingSec !== null) {
    summaryParts.push(`Starts in ${formatTimeRemainingCountdown(scheduleRemainingSec)}`);
  }
  if (summary.activeJob) {
    summaryParts.push(`Rendering ${Math.round(summary.activeJob.progress)}%`);
  }
  if (summary.queuedCount > 0) {
    summaryParts.push(`${summary.queuedCount} queued`);
  }
  if (summary.completedCount > 0) {
    summaryParts.push(`${summary.completedCount} ready`);
  }
  if (summary.failedCount > 0) {
    summaryParts.push(`${summary.failedCount} failed`);
  }

  const renderQueueControlStrip = (compact: boolean) => {
    const hasQueueControl = Boolean(onTogglePause || onScheduleStart) && summary.queuedCount > 0;
    const hasBulkRetry = Boolean(onRetryAllFailed) && summary.failedCount > 0;
    const hasScheduleActive = scheduleRemainingSec !== null;
    if (!hasQueueControl && !hasBulkRetry && !isPaused && !hasScheduleActive) return null;

    return (
      <div
        data-testid={compact ? 'floating-render-controls-bar' : 'studio-render-controls-bar'}
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/70 ${
          compact ? 'px-3.5 py-2' : 'px-4 py-2'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          {onTogglePause && (summary.queuedCount > 0 || isPaused) && (
            <button
              type="button"
              data-testid="render-queue-pause-toggle-btn"
              onClick={onTogglePause}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                isPaused
                  ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {isPaused ? 'Resume Queue' : 'Pause Queue'}
            </button>
          )}

          {onScheduleStart && (summary.queuedCount > 0 || hasScheduleActive) && (
            <div ref={scheduleMenuRef} className="inline-flex flex-wrap items-center gap-1">
              {hasScheduleActive ? (
                <button
                  type="button"
                  data-testid="render-queue-cancel-schedule-btn"
                  onClick={() => onScheduleStart(null)}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 px-2 py-1 font-mono text-[11px] font-medium tabular-nums text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 whitespace-nowrap shrink-0"
                >
                  <Timer className="h-3 w-3" />
                  Starts in {formatTimeRemainingCountdown(scheduleRemainingSec)} · Start Now
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    data-testid="render-queue-schedule-btn"
                    aria-expanded={showScheduleMenu}
                    onClick={() => setShowScheduleMenu((prev) => !prev)}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      showScheduleMenu
                        ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                    }`}
                  >
                    <Timer className="h-3 w-3" />
                    Delay Start
                  </button>
                  {showScheduleMenu && (
                    <div
                      role="group"
                      aria-label="Choose delay duration"
                      className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
                    >
                      {[
                        { label: '+5m', ms: 5 * 60_000 },
                        { label: '+15m', ms: 15 * 60_000 },
                        { label: '+30m', ms: 30 * 60_000 },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() => {
                            onScheduleStart(opt.ms);
                            setShowScheduleMenu(false);
                          }}
                          className="rounded px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-blue-50 hover:text-blue-700 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 whitespace-nowrap"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>

        {hasBulkRetry && onRetryAllFailed && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              data-testid="render-queue-retry-all-btn"
              onClick={() => onRetryAllFailed(false)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              Retry Failed ({summary.failedCount})
            </button>
            <button
              type="button"
              data-testid="render-queue-retry-fallback-btn"
              onClick={() => onRetryAllFailed(true)}
              title="Re-queue failed jobs using a safe 1080p max VP8 WebM fallback preset"
              className="inline-flex items-center gap-1 rounded-md border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 px-2 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0"
            >
              <ShieldAlert className="h-3 w-3" />
              Safe 1080p WebM Retry
            </button>
          </div>
        )}
      </div>
    );
  };

  const renderBatchToolbar = (compact: boolean) => {
    if (!showSelectionControls) return null;

    return (
      <div
        data-testid={
          compact ? 'floating-render-batch-bar' : 'studio-render-batch-bar'
        }
        className={`flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 ${
          selectedStats.count > 0
            ? 'bg-blue-50/70 dark:bg-blue-950/30'
            : 'bg-slate-50/40 dark:bg-slate-900/60'
        } ${compact ? 'px-3.5 py-2' : 'px-4 py-2'}`}
      >
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer select-none">
            <input
              ref={selectAllCheckboxRef}
              type="checkbox"
              data-testid="render-queue-select-all"
              checked={allDownloadableSelected}
              disabled={isBatchDownloading}
              onChange={handleToggleSelectAll}
              aria-label="Select All"
              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
            />
            <span className="font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
              Select All
            </span>
          </label>

          <span
            data-testid="render-queue-selected-summary"
            className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
          >
            {selectedStats.count > 0
              ? `(${selectedStats.count}/${downloadableJobs.length} · ${formatBytes(selectedStats.totalBytes)})`
              : `(${downloadableJobs.length} ready)`}
          </span>

          {selectedStats.count > 0 && !isBatchDownloading && (
            <button
              type="button"
              data-testid="render-queue-clear-selection-btn"
              onClick={handleClearSelection}
              className="text-[11px] font-medium text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline-offset-2 hover:underline whitespace-nowrap"
            >
              Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isBatchDownloading && batchDownloadProgress ? (
            <>
              <span
                data-testid="render-queue-batch-progress"
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600/10 dark:bg-blue-500/20 px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-blue-700 dark:text-blue-300 whitespace-nowrap"
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                Zipping {batchDownloadProgress.completed}/{batchDownloadProgress.total}
              </span>
              <button
                type="button"
                data-testid="render-queue-batch-cancel-btn"
                onClick={handleCancelBatchDownload}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-300 whitespace-nowrap shrink-0"
              >
                <X className="h-3 w-3" />
                Stop
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                data-testid="render-queue-export-csv-btn"
                onClick={handleExportCsvManifest}
                title="Download a spreadsheet-safe CSV manifest of render queue and batch 1080p transcode jobs"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
              >
                <FileSpreadsheet className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                CSV
              </button>
              <button
                type="button"
                data-testid="render-queue-batch-download-btn"
                disabled={selectedStats.count === 0}
                onClick={() => void handleTriggerBatchDownload()}
                title={
                  selectedStats.count > 0
                    ? `Download ${selectedStats.count} selected rendered video${selectedStats.count === 1 ? '' : 's'} (${formatBytes(selectedStats.totalBytes)}) as a .zip archive`
                    : 'Select one or more completed render jobs to download as a .zip archive'
                }
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0"
              >
                <FileArchive className="h-3 w-3" />
                {selectedStats.count > 0
                  ? `Download Selected (${selectedStats.count})`
                  : 'Download Selected'}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  const renderJobRow = (job: RenderQueueJob) => {
    const active = isRenderJobActive(job.status);
    const isQueued = job.status === 'queued';
    const downloadable = isRenderJobDownloadable(job);
    const isSelected = downloadable && selectedIds.has(job.id);
    const queuedIdx = queuedJobIds.indexOf(job.id);
    const estimate = jobEstimates.get(job.id) ?? {
      jobId: job.id,
      ...computeFrameRatioProgress(job),
      estimatedRemainingSeconds: job.remainingSeconds,
      estimatedCompletionAt: null,
    };
    const clampedPct = estimate.progressPct;
    const stageText =
      job.status === 'preparing'
        ? `Preparing (${job.preparedClips}/${job.snapshot.clips.length})`
        : job.status === 'finalizing'
          ? `Finalizing .${job.snapshot.exportFormat}`
          : `Rendering · ${formatRenderTimecode(job.renderedSec)} / ${formatRenderTimecode(job.snapshot.totalDurationSec)}`;

    return (
      <div
        key={job.id}
        data-testid={`render-queue-item-${job.id}`}
        data-render-status={job.status}
        data-selected={isSelected ? 'true' : 'false'}
        className={`flex flex-col gap-1.5 border-b border-slate-100 dark:border-slate-800/80 px-3.5 py-2.5 last:border-b-0 transition-colors ${
          isSelected ? 'bg-blue-50/50 dark:bg-blue-950/25' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-start gap-2">
            {showSelectionControls && (
              <div className="mt-0.5 shrink-0">
                {downloadable ? (
                  <input
                    type="checkbox"
                    data-testid={`render-queue-select-${job.id}`}
                    checked={isSelected}
                    disabled={isBatchDownloading}
                    onClick={(e) => {
                      if (e.shiftKey) {
                        e.preventDefault();
                        handleToggleSelectJob(job.id, true);
                      }
                    }}
                    onChange={() => handleToggleSelectJob(job.id, false)}
                    aria-label={`Select ${job.title} for batch download`}
                    className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600 cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
                  />
                ) : (
                  <input
                    type="checkbox"
                    disabled
                    checked={false}
                    aria-label={`${job.title} is not ready for download`}
                    title="Available for batch download once render completes"
                    className="h-3.5 w-3.5 rounded border-slate-200 dark:border-slate-700 dark:bg-slate-900 opacity-35 cursor-not-allowed"
                  />
                )}
              </div>
            )}

            <span className="mt-0.5 shrink-0" aria-hidden="true">
              {active ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
              ) : job.status === 'queued' ? (
                <Clock className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              ) : job.status === 'completed' ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : job.status === 'failed' ? (
                <AlertCircle className="h-3.5 w-3.5 text-red-600 dark:text-red-400" />
              ) : (
                <XCircle className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
              )}
            </span>

            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {job.title}
                </p>
                {job.snapshot.jobKind === 'batch-transcode' && (
                  <span className="shrink-0 rounded bg-cyan-50 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-700 dark:bg-cyan-950/70 dark:text-cyan-300">
                    1080p Transcode
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                <span>{job.snapshot.dimensionsLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{job.snapshot.fps} fps</span>
                <span aria-hidden="true">·</span>
                <span>
                  {job.status === 'queued'
                    ? `Queued #${queuedIdx + 1}`
                    : active
                      ? stageText
                      : job.status === 'completed' && job.output
                        ? `${formatBytes(job.output.file.size)} · Ready`
                        : job.status === 'cancelled'
                          ? 'Cancelled'
                          : 'Failed'}
                </span>
                {job.snapshot.autoUploadToDrive && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span
                      className={
                        job.autoUploadStatus === 'uploaded'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : job.autoUploadStatus === 'uploading'
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                      }
                    >
                      {job.autoUploadStatus === 'uploaded'
                        ? `Auto-uploaded → ${job.snapshot.destinationFolder.name}`
                        : job.autoUploadStatus === 'uploading'
                          ? `Uploading → ${job.snapshot.destinationFolder.name}…`
                          : `Auto-upload → ${job.snapshot.destinationFolder.name}`}
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {active && (
              <>
                <span
                  data-testid={`render-queue-item-pct-${job.id}`}
                  className="mr-1 font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400"
                >
                  {clampedPct}%
                </span>
                <button
                  type="button"
                  onClick={() => onCancelJob(job.id)}
                  aria-label={`Cancel ${job.title}`}
                  title="Cancel render"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-300 whitespace-nowrap shrink-0"
                >
                  <X className="h-3 w-3" />
                  Cancel
                </button>
              </>
            )}

            {job.status === 'queued' && (
              <>
                {onMoveQueuedJob && queuedJobIds.length > 1 && (
                  <>
                    <button
                      type="button"
                      disabled={queuedIdx === 0}
                      onClick={() => onMoveQueuedJob(job.id, 'up')}
                      aria-label={`Move ${job.title} earlier in queue`}
                      title="Move up in queue"
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 disabled:opacity-30"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={queuedIdx === queuedJobIds.length - 1}
                      onClick={() => onMoveQueuedJob(job.id, 'down')}
                      aria-label={`Move ${job.title} later in queue`}
                      title="Move down in queue"
                      className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 disabled:opacity-30"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onRemoveJob(job.id)}
                  aria-label={`Remove ${job.title} from queue`}
                  title="Remove from queue"
                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:text-slate-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {job.status === 'completed' && job.output && (
              <>
                <a
                  href={job.output.url}
                  download={job.output.file.name}
                  aria-label={`Download ${job.output.file.name}`}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3 w-3" />
                  Download
                </a>
                <button
                  type="button"
                  onClick={() => onUploadRenderedFile(job.output!.file)}
                  aria-label={`Upload ${job.output.file.name} to Google Drive`}
                  title="Upload to Google Drive"
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3 w-3" />
                  Drive
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveJob(job.id)}
                  aria-label={`Dismiss ${job.title}`}
                  title="Dismiss"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {(job.status === 'failed' || job.status === 'cancelled') && (
              <>
                <button
                  type="button"
                  onClick={() => onRetryJob(job.id)}
                  aria-label={`Retry ${job.title}`}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3 w-3" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveJob(job.id)}
                  aria-label={`Remove ${job.title}`}
                  title="Remove"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-300"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {(active || isQueued) && (
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <div
                data-testid={`render-queue-item-progress-${job.id}`}
                role="progressbar"
                aria-label={`${job.title} frame progress`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={clampedPct}
                aria-valuetext={`${estimate.processedFrames} of ${estimate.totalFrames} frames (${clampedPct}%)`}
                className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <div
                  className={`h-full w-full origin-left rounded-full transition-transform duration-100 ease-out ${
                    active
                      ? 'bg-blue-600 dark:bg-blue-500'
                      : 'bg-slate-400 dark:bg-slate-500'
                  }`}
                  style={{ transform: `scaleX(${estimate.frameRatio})` }}
                />
              </div>
              <span
                data-testid={`render-queue-item-frames-${job.id}`}
                className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0"
              >
                {estimate.processedFrames}/{estimate.totalFrames} frames ({clampedPct}%)
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              {active ? (
                <>
                  <span
                    data-testid={`render-queue-item-time-remaining-${job.id}`}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300"
                  >
                    <Clock
                      className="h-3 w-3 text-blue-600 dark:text-blue-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Time Remaining:</span>
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {formatTimeRemainingCountdown(job.remainingSeconds)}
                    </span>
                  </span>
                  <span
                    data-testid={`render-queue-item-eta-${job.id}`}
                    className="text-slate-500 dark:text-slate-400"
                  >
                    Est. completion:{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {formatEstimatedCompletionTime(estimate.estimatedCompletionAt)}
                    </span>
                  </span>
                </>
              ) : isPaused ? (
                <>
                  <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                    <Pause className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Queue paused · Waiting for resume</span>
                  </span>
                </>
              ) : scheduleRemainingSec !== null ? (
                <>
                  <span className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-300">
                    <Timer className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Scheduled start in {formatTimeRemainingCountdown(scheduleRemainingSec)}</span>
                  </span>
                </>
              ) : (
                <>
                  <span
                    data-testid={`render-queue-item-eta-${job.id}`}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-slate-300"
                  >
                    <Clock
                      className="h-3 w-3 text-slate-400 dark:text-slate-500 shrink-0"
                      aria-hidden="true"
                    />
                    <span>Est. completion:</span>
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      {formatEstimatedCompletionTime(estimate.estimatedCompletionAt)}
                    </span>
                  </span>
                  <span className="text-slate-500 dark:text-slate-400">
                    ~{formatTimeRemainingCountdown(estimate.estimatedRemainingSeconds)} total wait
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        {job.status === 'failed' && job.error && (
          <p className="text-[11px] leading-snug text-red-600 dark:text-red-400">
            {job.error}
          </p>
        )}
      </div>
    );
  };

  if (mode === 'floating') {
    return (
      <aside
        data-testid="floating-render-queue"
        aria-label="Background Render Queue"
        className="fixed bottom-5 right-5 z-40 w-[390px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg"
      >
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/60 px-3.5 py-2.5">
          <button
            type="button"
            onClick={onToggleCollapse}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            {summary.activeJob ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
            ) : (
              <Film className="h-4 w-4 shrink-0 text-slate-600 dark:text-slate-300" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <span className="truncate">Background Renders</span>
                <span className="font-mono text-[11px] font-medium tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  ({jobs.length})
                </span>
              </div>
              {summaryParts.length > 0 && (
                <p
                  data-testid="floating-render-queue-summary"
                  className="truncate font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
                >
                  {summaryParts.join(' · ')}
                </p>
              )}
              {activeJobCountdown && (
                <p
                  data-testid="floating-render-time-remaining"
                  className="mt-0.5 flex items-center gap-1 truncate font-mono text-[10px] tabular-nums text-blue-700 dark:text-blue-300"
                >
                  <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                  <span>Time Remaining:</span>
                  <span className="font-semibold">{activeJobCountdown}</span>
                </p>
              )}
            </div>
          </button>

          <div className="flex items-center gap-1 shrink-0">
            {summary.pendingCount > 0 &&
              onToggleDesktopAlerts &&
              desktopNotificationPermission !== 'unsupported' &&
              desktopNotificationPermission !== 'denied' && (
                <button
                  type="button"
                  data-testid="floating-render-desktop-alert-btn"
                  aria-pressed={desktopAlertsActive}
                  onClick={onToggleDesktopAlerts}
                  title={
                    desktopAlertsActive
                      ? 'Desktop notifications enabled for completed renders'
                      : 'Enable desktop notification when render completes'
                  }
                  className={`rounded-md border p-1 transition-colors shrink-0 ${
                    desktopAlertsActive
                      ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                  aria-label={
                    desktopAlertsActive
                      ? 'Disable desktop render notifications'
                      : 'Enable desktop render notifications'
                  }
                >
                  {desktopAlertsActive ? (
                    <BellRing className="h-3.5 w-3.5" />
                  ) : (
                    <Bell className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            {onOpenVideoStudio && (
              <button
                type="button"
                data-testid="floating-render-open-studio-btn"
                onClick={onOpenVideoStudio}
                className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Open Studio
              </button>
            )}
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label={collapsed ? 'Expand render queue' : 'Collapse render queue'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:bg-slate-700"
              >
                {collapsed ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            )}
            {summary.pendingCount === 0 && onDismissFloating && (
              <button
                type="button"
                onClick={onDismissFloating}
                aria-label="Close background render queue"
                className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {collapsed && summary.activeJob && (
          <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full w-full origin-left bg-blue-600 dark:bg-blue-500 transition-transform duration-100 ease-out"
              style={{
                transform: `scaleX(${Math.min(100, Math.max(0, summary.activeJob.progress)) / 100})`,
              }}
            />
          </div>
        )}

        {!collapsed && (
          <>
            {renderQueueControlStrip(true)}
            {renderBatchToolbar(true)}
            <div className="max-h-64 overflow-y-auto">{jobs.map(renderJobRow)}</div>
            {finishedCount > 0 && (
              <div className="flex items-center justify-end border-t border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900 px-3.5 py-2">
                <button
                  type="button"
                  onClick={onClearFinished}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap"
                >
                  <Trash2 className="h-3 w-3" />
                  Clear Finished ({finishedCount})
                </button>
              </div>
            )}
          </>
        )}
      </aside>
    );
  }

  // Inline Video Studio mode
  return (
    <section
      data-testid="studio-render-queue-panel"
      aria-label="Video Render Queue"
      className="mx-6 mt-3 overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs">
          <Film className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Render Queue
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          <span
            data-testid="studio-render-queue-summary"
            className="font-mono tabular-nums text-slate-600 dark:text-slate-300"
          >
            {summaryParts.length > 0 ? summaryParts.join(' · ') : `${jobs.length} jobs`}
          </span>
          {activeJobCountdown && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span
                data-testid="studio-render-time-remaining"
                className="inline-flex items-center gap-1 font-mono tabular-nums text-blue-700 dark:text-blue-300 whitespace-nowrap"
              >
                <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span>Time Remaining:</span>
                <span className="font-semibold">{activeJobCountdown}</span>
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {summary.pendingCount > 0 &&
            onToggleDesktopAlerts &&
            desktopNotificationPermission !== 'unsupported' &&
            desktopNotificationPermission !== 'denied' && (
              <button
                type="button"
                data-testid="studio-render-queue-desktop-alert-btn"
                aria-pressed={desktopAlertsActive}
                onClick={onToggleDesktopAlerts}
                title={
                  desktopAlertsActive
                    ? 'Desktop notification will alert you when renders complete (even if minimized)'
                    : 'Notify me with a desktop notification when renders complete'
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  desktopAlertsActive
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {desktopAlertsActive ? (
                  <BellRing className="h-3 w-3 shrink-0" />
                ) : (
                  <Bell className="h-3 w-3 shrink-0" />
                )}
                {desktopAlertsActive ? 'Desktop Alerts On' : 'Notify Me'}
              </button>
            )}
          {finishedCount > 0 && (
            <button
              type="button"
              data-testid="studio-render-queue-clear-btn"
              onClick={onClearFinished}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3 w-3" />
              Clear Finished
            </button>
          )}
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label={collapsed ? 'Expand render queue' : 'Collapse render queue'}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 whitespace-nowrap shrink-0"
            >
              {collapsed ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  Show
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  Hide
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <>
          {renderQueueControlStrip(false)}
          {renderBatchToolbar(false)}
          <div className="max-h-56 overflow-y-auto">{jobs.map(renderJobRow)}</div>
        </>
      )}
    </section>
  );
};
