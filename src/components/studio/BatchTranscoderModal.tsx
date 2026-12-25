import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  CloudUpload,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  ListVideo,
  Loader2,
  Maximize2,
  Minimize2,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DriveFile } from '../../types/drive';
import { formatBytes, formatDuration, getEffectiveFileId, getEffectiveMimeType, getMediaKind } from '../../lib/format';
import { RENDER_CODECS, RenderCodecId } from '../../lib/renderProfiles';
import { RenderQueueJob } from '../../lib/renderQueue';
import {
  applyBatchTranscodeQuickPreset,
  BATCH_TRANSCODE_BITRATE_PRESETS,
  BATCH_TRANSCODE_FPS_OPTIONS,
  BATCH_TRANSCODE_QUICK_PRESETS,
  BatchTranscodeConfig,
  BatchTranscodeOrientation,
  buildStandardizedOutputFileName,
  clampImageDurationSec,
  estimateBatchTranscodeSummary,
  extractDriveFileDurationSec,
  inspectTranscodeSourceCompatibility,
  isTranscodableDriveFile,
  loadBatchTranscodeConfig,
  saveBatchTranscodeConfig,
  STANDARD_1080P_PROFILES,
} from '../../lib/batchTranscoder';
import { FolderPickerModal } from '../FolderPickerModal';

interface BatchTranscoderModalProps {
  open: boolean;
  onClose: () => void;
  bankFiles: DriveFile[];
  knownDurationsByFileId?: Map<string, number>;
  destinationFolder: { id: string; name: string };
  userCacheKey?: string;
  hardwareAccelerationEnabled: boolean;
  renderQueue: RenderQueueJob[];
  onStartBatchTranscode: (
    files: DriveFile[],
    config: BatchTranscodeConfig,
    targetFolder: { id: string; name: string }
  ) => void;
  onOpenRenderQueue: () => void;
  onGoToMediaBank: () => void;
}

type MediaFilterTab = 'all' | 'video' | 'image';

const ORIENTATION_KEYS: BatchTranscodeOrientation[] = ['16:9', '9:16', '1:1'];

export const BatchTranscoderModal: React.FC<BatchTranscoderModalProps> = ({
  open,
  onClose,
  bankFiles,
  knownDurationsByFileId,
  destinationFolder,
  userCacheKey = 'default',
  renderQueue,
  onStartBatchTranscode,
  onOpenRenderQueue,
  onGoToMediaBank,
}) => {
  const [config, setConfig] = useState<BatchTranscodeConfig>(() => loadBatchTranscodeConfig());
  const [searchQuery, setSearchQuery] = useState('');
  const [mediaFilter, setMediaFilter] = useState<MediaFilterTab>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetFolder, setTargetFolder] = useState<{ id: string; name: string }>(
    () => destinationFolder || { id: 'root', name: 'My Drive' }
  );
  const [showFolderPicker, setShowFolderPicker] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTargetFolder((prev) =>
      prev.id ? prev : destinationFolder || { id: 'root', name: 'My Drive' }
    );
  }, [open, destinationFolder]);

  const transcodableFiles = useMemo(
    () => bankFiles.filter(isTranscodableDriveFile),
    [bankFiles]
  );

  // Auto-select video files (or all media if only images exist) the first time modal opens
  useEffect(() => {
    if (!open) return;
    setSelectedIds((prev) => {
      const validExisting = new Set<string>();
      const availableSet = new Set(transcodableFiles.map((f) => f.id));
      prev.forEach((id) => {
        if (availableSet.has(id)) validExisting.add(id);
      });
      if (validExisting.size > 0) return validExisting;

      const videoFiles = transcodableFiles.filter(
        (f) => getMediaKind(getEffectiveMimeType(f)) === 'video'
      );
      const initial = videoFiles.length > 0 ? videoFiles : transcodableFiles;
      return new Set(initial.slice(0, 12).map((f) => f.id));
    });
  }, [open, transcodableFiles]);

  // Persist user preferences when config changes
  useEffect(() => {
    saveBatchTranscodeConfig(config);
  }, [config]);

  // Close on Escape (defer to nested FolderPickerModal when open)
  useEffect(() => {
    if (!open || showFolderPicker) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, showFolderPicker, onClose]);

  const filteredFiles = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return transcodableFiles.filter((file) => {
      const kind = getMediaKind(getEffectiveMimeType(file));
      if (mediaFilter !== 'all' && kind !== mediaFilter) return false;
      if (query && !file.name.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [transcodableFiles, mediaFilter, searchQuery]);

  const selectedFiles = useMemo(
    () => transcodableFiles.filter((f) => selectedIds.has(f.id)),
    [transcodableFiles, selectedIds]
  );

  // Precompute deduplicated output filenames for selected files
  const previewOutputNameById = useMemo(() => {
    const map = new Map<string, string>();
    const used = new Set<string>();
    for (const file of selectedFiles) {
      map.set(
        file.id,
        buildStandardizedOutputFileName(
          file.name,
          config.format,
          config.fileNameSuffix,
          used
        )
      );
    }
    return map;
  }, [selectedFiles, config.format, config.fileNameSuffix]);

  const summary = useMemo(
    () => estimateBatchTranscodeSummary(selectedFiles, config, knownDurationsByFileId),
    [selectedFiles, config, knownDurationsByFileId]
  );

  const webCodecsSupported =
    typeof window !== 'undefined' && typeof window.VideoEncoder !== 'undefined';

  const batchJobsInQueue = useMemo(
    () => renderQueue.filter((job) => job.snapshot.jobKind === 'batch-transcode'),
    [renderQueue]
  );

  const activeBatchJob = useMemo(
    () =>
      batchJobsInQueue.find(
        (job) =>
          job.status === 'preparing' ||
          job.status === 'rendering' ||
          job.status === 'finalizing'
      ) ?? null,
    [batchJobsInQueue]
  );

  const queuedBatchCount = useMemo(
    () => batchJobsInQueue.filter((job) => job.status === 'queued').length,
    [batchJobsInQueue]
  );

  const completedBatchCount = useMemo(
    () => batchJobsInQueue.filter((job) => job.status === 'completed').length,
    [batchJobsInQueue]
  );

  const videoCountInBank = useMemo(
    () =>
      transcodableFiles.filter(
        (f) => getMediaKind(getEffectiveMimeType(f)) === 'video'
      ).length,
    [transcodableFiles]
  );

  const batchJobStatusBySourceId = useMemo(() => {
    const map = new Map<string, RenderQueueJob>();
    for (const job of batchJobsInQueue) {
      const srcId = job.snapshot.sourceFileId;
      if (!srcId) continue;
      // Prefer active or queued jobs over historical completed/failed jobs
      const existing = map.get(srcId);
      const isPriority =
        job.status === 'preparing' ||
        job.status === 'rendering' ||
        job.status === 'finalizing' ||
        job.status === 'queued';
      if (!existing || isPriority || job.createdAt >= existing.createdAt) {
        map.set(srcId, job);
      }
    }
    return map;
  }, [batchJobsInQueue]);

  const unconvertedCount = useMemo(
    () =>
      transcodableFiles.filter((f) => {
        const job = batchJobStatusBySourceId.get(f.id);
        return (
          !job ||
          job.status === 'failed' ||
          job.status === 'cancelled'
        );
      }).length,
    [transcodableFiles, batchJobStatusBySourceId]
  );

  const imageCountInBank = transcodableFiles.length - videoCountInBank;

  const compatibilityById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof inspectTranscodeSourceCompatibility>>();
    for (const file of transcodableFiles) {
      map.set(file.id, inspectTranscodeSourceCompatibility(file, config));
    }
    return map;
  }, [transcodableFiles, config.format, config.orientation]);

  const alreadyStandardizedCount = useMemo(
    () =>
      transcodableFiles.filter((f) => compatibilityById.get(f.id)?.alreadyStandardized)
        .length,
    [transcodableFiles, compatibilityById]
  );

  const needsStandardizationCount = transcodableFiles.length - alreadyStandardizedCount;

  if (!open) return null;

  const toggleFile = (fileId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) {
        next.delete(fileId);
      } else {
        next.add(fileId);
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      filteredFiles.forEach((f) => next.add(f.id));
      return next;
    });
  };

  const handleSelectAllVideos = () => {
    setSelectedIds(
      new Set(
        transcodableFiles
          .filter((f) => getMediaKind(getEffectiveMimeType(f)) === 'video')
          .map((f) => f.id)
      )
    );
  };

  const handleSelectUnconverted = () => {
    setSelectedIds(
      new Set(
        transcodableFiles
          .filter((f) => {
            const job = batchJobStatusBySourceId.get(f.id);
            return !job || job.status === 'failed' || job.status === 'cancelled';
          })
          .map((f) => f.id)
      )
    );
  };

  const handleSelectNeedsStandardization = () => {
    setSelectedIds(
      new Set(
        transcodableFiles
          .filter((f) => !compatibilityById.get(f.id)?.alreadyStandardized)
          .map((f) => f.id)
      )
    );
  };

  const handleClearSelection = () => {
    setSelectedIds(new Set());
  };

  const handleSubmit = () => {
    if (selectedFiles.length === 0) return;
    onStartBatchTranscode(selectedFiles, config, targetFolder);
  };

  const samplePreviewFileName = buildStandardizedOutputFileName(
    selectedFiles[0]?.name ?? 'camera_clip.mov',
    config.format,
    config.fileNameSuffix
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-transcoder-title"
      data-testid="batch-transcoder-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600 dark:bg-cyan-950/60 dark:text-cyan-400">
              <RefreshCw className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="batch-transcoder-title"
                className="text-base font-semibold text-slate-900 dark:text-white"
              >
                Batch 1080p Transcoder
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Standardize multiple Google Drive media files into 1080p MP4 or WebM in the background.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Batch Transcoder"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Live Background Queue Strip (if any batch transcode jobs exist) */}
        {batchJobsInQueue.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/60">
            <div className="flex items-center gap-2.5 text-slate-700 dark:text-slate-200">
              {activeBatchJob ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-600 dark:text-cyan-400" />
                  <span className="font-medium">
                    Transcoding: {activeBatchJob.title.replace(/^Transcode · /, '')}
                  </span>
                  <span className="rounded bg-cyan-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300">
                    {Math.round(activeBatchJob.progress)}%
                  </span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="font-medium">Background Transcode Queue</span>
                </>
              )}
              <span className="text-slate-500 dark:text-slate-400">
                {queuedBatchCount > 0 ? `${queuedBatchCount} queued · ` : ''}
                {completedBatchCount} completed
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenRenderQueue();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ListVideo className="h-3.5 w-3.5" />
              Open Render Queue
            </button>
          </div>
        )}

        {/* Main 2-Column Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Left Panel: Drive Media Picker */}
          <div className="flex min-h-0 flex-col lg:col-span-6">
            <div className="space-y-3 border-b border-slate-200 p-4 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  1. Select Google Drive Files
                </span>
                <span className="text-xs font-medium text-cyan-700 dark:text-cyan-300">
                  {selectedFiles.length} of {transcodableFiles.length} selected
                </span>
              </div>

              {/* Search & Filter Row */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[160px]">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter Drive files by name..."
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </div>
                <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-800/80">
                  {(
                    [
                      { id: 'all', label: `All (${transcodableFiles.length})` },
                      { id: 'video', label: `Videos (${videoCountInBank})` },
                      { id: 'image', label: `Images (${imageCountInBank})` },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMediaFilter(tab.id)}
                      className={`rounded-md px-2 py-1 font-medium transition-colors ${
                        mediaFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quick Selection Controls */}
              {transcodableFiles.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {videoCountInBank > 0 && (
                    <button
                      type="button"
                      onClick={handleSelectAllVideos}
                      className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    >
                      Select Videos ({videoCountInBank})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleSelectAllFiltered}
                    className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  >
                    Select Visible ({filteredFiles.length})
                  </button>
                  {alreadyStandardizedCount > 0 && needsStandardizationCount > 0 && (
                    <button
                      type="button"
                      data-testid="batch-transcode-select-non1080p-btn"
                      onClick={handleSelectNeedsStandardization}
                      className="rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                    >
                      Needs 1080p ({needsStandardizationCount})
                    </button>
                  )}
                  {batchJobStatusBySourceId.size > 0 && unconvertedCount > 0 && (
                    <button
                      type="button"
                      onClick={handleSelectUnconverted}
                      className="rounded-md border border-cyan-200 bg-cyan-50 px-2.5 py-1 font-medium text-cyan-800 hover:bg-cyan-100 dark:border-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-300"
                    >
                      Select Remaining ({unconvertedCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={selectedIds.size === 0}
                    className="rounded-md px-2 py-1 font-medium text-slate-500 hover:text-slate-800 disabled:opacity-40 dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {/* File List */}
            <div className="flex-1 overflow-y-auto p-3 space-y-1.5 min-h-[260px] max-h-[460px]">
              {transcodableFiles.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 p-8 text-center dark:border-slate-700">
                  <Layers className="mb-2 h-8 w-8 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    No Google Drive media loaded yet
                  </p>
                  <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">
                    Open your Media Bank to load Google Drive videos and images for batch 1080p transcoding.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onGoToMediaBank();
                    }}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-cyan-700"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Browse Media Bank
                  </button>
                </div>
              ) : filteredFiles.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center text-xs text-slate-500 dark:text-slate-400">
                  No files match &ldquo;{searchQuery}&rdquo;.
                </div>
              ) : (
                filteredFiles.map((file) => {
                  const isSelected = selectedIds.has(file.id);
                  const kind = getMediaKind(getEffectiveMimeType(file));
                  const assetId = getEffectiveFileId(file);
                  const knownDuration =
                    knownDurationsByFileId?.get(file.id) ??
                    knownDurationsByFileId?.get(assetId);
                  const { durationSec, isKnown } = extractDriveFileDurationSec(file, {
                    imageDurationSec: config.imageDurationSec,
                    knownDurationSec: knownDuration,
                  });
                  const srcW =
                    file.videoMediaMetadata?.width ?? file.imageMediaMetadata?.width;
                  const srcH =
                    file.videoMediaMetadata?.height ?? file.imageMediaMetadata?.height;
                  const fileSizeBytes = file.size ? Number(file.size) : 0;
                  const outputPreview = previewOutputNameById.get(file.id);
                  const existingJob = batchJobStatusBySourceId.get(file.id);
                  const compat = compatibilityById.get(file.id);

                  return (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => toggleFile(file.id)}
                      data-testid={`batch-transcode-file-${file.id}`}
                      className={`flex w-full items-center gap-3 rounded-xl border p-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-cyan-500 bg-cyan-50/70 dark:border-cyan-500/70 dark:bg-cyan-950/35'
                          : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/70'
                      }`}
                    >
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                          isSelected
                            ? 'border-cyan-600 bg-cyan-600 text-white'
                            : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-800'
                        }`}
                      >
                        {isSelected && <Check className="h-3.5 w-3.5" />}
                      </div>

                      <div className="relative flex h-10 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-slate-900 text-slate-300">
                        {file.thumbnailLink ? (
                          <img
                            src={file.thumbnailLink}
                            alt=""
                            referrerPolicy="no-referrer"
                            className="h-full w-full object-cover"
                          />
                        ) : kind === 'video' ? (
                          <Film className="h-4 w-4 text-cyan-400" />
                        ) : (
                          <ImageIcon className="h-4 w-4 text-violet-400" />
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {file.name}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {compat?.alreadyStandardized && (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                Already 1080p
                              </span>
                            )}
                            {!compat?.alreadyStandardized && compat?.needsDownscale && compat.sourceTierLabel && (
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:bg-blue-950/60 dark:text-blue-300">
                                {compat.sourceTierLabel} → 1080p
                              </span>
                            )}
                            {!compat?.alreadyStandardized && compat?.needsUpscale && (
                              <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
                                Upscale
                              </span>
                            )}
                            {existingJob && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  existingJob.status === 'completed'
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                                    : existingJob.status === 'failed'
                                      ? 'bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300'
                                      : existingJob.status === 'queued'
                                        ? 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200'
                                        : 'bg-cyan-100 text-cyan-800 dark:bg-cyan-950 dark:text-cyan-300'
                                }`}
                              >
                                {existingJob.status === 'completed'
                                  ? 'Done'
                                  : existingJob.status === 'queued'
                                    ? 'Queued'
                                    : existingJob.status === 'failed'
                                      ? 'Failed'
                                      : existingJob.status === 'cancelled'
                                        ? 'Cancelled'
                                        : `${Math.round(existingJob.progress)}%`}
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          <span className="uppercase font-medium text-slate-600 dark:text-slate-300">
                            {kind}
                          </span>
                          {srcW && srcH ? <span>{srcW}×{srcH}</span> : null}
                          {isKnown ? (
                            <span>{formatDuration(durationSec)}</span>
                          ) : (
                            <span>Full length (auto)</span>
                          )}
                          {fileSizeBytes > 0 ? <span>{formatBytes(fileSizeBytes)}</span> : null}
                        </div>
                        {isSelected && outputPreview && (
                          <div className="mt-1 truncate font-mono text-[10px] text-cyan-700 dark:text-cyan-300">
                            → {outputPreview}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel: Standardized 1080p Output Settings */}
          <div className="space-y-4 p-4 overflow-y-auto lg:col-span-6">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              2. Standardized 1080p Output Format
            </div>

            {/* One-Click 1080p Quick Presets */}
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {BATCH_TRANSCODE_QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`batch-transcode-preset-${preset.id}`}
                  onClick={() =>
                    setConfig((prev) => applyBatchTranscodeQuickPreset(prev, preset.id))
                  }
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-left transition-colors hover:border-cyan-400 hover:bg-cyan-50/60 dark:border-slate-700 dark:bg-slate-800/70 dark:hover:border-cyan-600 dark:hover:bg-cyan-950/30"
                >
                  <div className="truncate text-[11px] font-semibold text-slate-800 dark:text-slate-100">
                    {preset.label}
                  </div>
                  <div className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {preset.badge}
                  </div>
                </button>
              ))}
            </div>

            {/* Format Toggle: MP4 vs WebM */}
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                data-testid="batch-transcode-format-mp4"
                onClick={() => setConfig((prev) => ({ ...prev, format: 'mp4' }))}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  config.format === 'mp4'
                    ? 'border-cyan-500 bg-cyan-50/70 dark:border-cyan-500 dark:bg-cyan-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    1080p MP4
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-200">
                    H.264 / AAC
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Universal playback across iOS, macOS, Windows, and social platforms.
                </p>
              </button>

              <button
                type="button"
                data-testid="batch-transcode-format-webm"
                onClick={() => setConfig((prev) => ({ ...prev, format: 'webm' }))}
                className={`rounded-xl border p-3 text-left transition-colors ${
                  config.format === 'webm'
                    ? 'border-cyan-500 bg-cyan-50/70 dark:border-cyan-500 dark:bg-cyan-950/40'
                    : 'border-slate-200 bg-white hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    1080p WebM
                  </span>
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-200">
                    VP9 / VP8
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                  Lightweight open web video optimized for browsers and streaming.
                </p>
              </button>
            </div>

            {config.format === 'mp4' && !webCodecsSupported && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                WebCodecs H.264 encoder is unavailable in this browser. Switch to <strong>1080p WebM</strong> for guaranteed browser encoding.
              </div>
            )}

            {config.format === 'webm' && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  WebM Video Codec
                </label>
                <div className="grid grid-cols-4 gap-1.5">
                  {Object.values(RENDER_CODECS).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({ ...prev, webmCodec: c.id as RenderCodecId }))
                      }
                      className={`rounded-lg border px-2 py-1.5 text-center text-xs font-medium transition-colors ${
                        config.webmCodec === c.id
                          ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:border-cyan-500 dark:bg-cyan-950/50 dark:text-cyan-300'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {c.shortLabel}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 1080p Orientation / Aspect */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                1080p Aspect &amp; Dimensions
              </label>
              <div className="grid grid-cols-3 gap-2">
                {ORIENTATION_KEYS.map((key) => {
                  const profile = STANDARD_1080P_PROFILES[key];
                  const active = config.orientation === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, orientation: key }))}
                      className={`rounded-lg border p-2 text-left transition-colors ${
                        active
                          ? 'border-cyan-500 bg-cyan-50/70 text-cyan-800 dark:border-cyan-500 dark:bg-cyan-950/40 dark:text-cyan-200'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold">{profile.shortLabel}</div>
                      <div className="font-mono text-[11px] opacity-80">
                        {profile.dimensionsLabel}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Framing Mode + FPS */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Scaling / Framing
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, scalingMode: 'contain' }))}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      config.scalingMode === 'contain'
                        ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:border-cyan-500 dark:bg-cyan-950/50 dark:text-cyan-300'
                        : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                    Fit (No Crop)
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig((prev) => ({ ...prev, scalingMode: 'cover' }))}
                    className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      config.scalingMode === 'cover'
                        ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:border-cyan-500 dark:bg-cyan-950/50 dark:text-cyan-300'
                        : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    Fill (Crop)
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Target Frame Rate
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {BATCH_TRANSCODE_FPS_OPTIONS.map((fpsOption) => (
                    <button
                      key={fpsOption}
                      type="button"
                      onClick={() => setConfig((prev) => ({ ...prev, fps: fpsOption }))}
                      className={`rounded-lg border py-1.5 text-xs font-medium transition-colors ${
                        config.fps === fpsOption
                          ? 'border-cyan-500 bg-cyan-50 text-cyan-700 dark:border-cyan-500 dark:bg-cyan-950/50 dark:text-cyan-300'
                          : 'border-slate-200 bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {fpsOption} fps
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Quality / Bitrate Presets */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                Quality &amp; Target Bitrate
              </label>
              <div className="grid grid-cols-3 gap-2">
                {BATCH_TRANSCODE_BITRATE_PRESETS.map((preset) => {
                  const active = config.bitrateMbps === preset.bitrateMbps;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({ ...prev, bitrateMbps: preset.bitrateMbps }))
                      }
                      className={`rounded-lg border p-2 text-left transition-colors ${
                        active
                          ? 'border-cyan-500 bg-cyan-50/70 text-cyan-800 dark:border-cyan-500 dark:bg-cyan-950/40 dark:text-cyan-200'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      <div className="text-xs font-semibold capitalize">{preset.id}</div>
                      <div className="font-mono text-[11px] opacity-80">
                        {preset.bitrateMbps} Mbps
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Filename Suffix + Audio + Optional Image Duration */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="batch-transcode-suffix"
                  className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Output Filename Suffix
                </label>
                <input
                  id="batch-transcode-suffix"
                  type="text"
                  value={config.fileNameSuffix}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, fileNameSuffix: e.target.value }))
                  }
                  placeholder="_1080p"
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <p className="mt-1 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  Preview: {samplePreviewFileName}
                </p>
              </div>

              <div className="flex flex-col justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Source Audio Track
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setConfig((prev) => ({ ...prev, preserveAudio: !prev.preserveAudio }))
                  }
                  className={`inline-flex items-center justify-between rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                    config.preserveAudio
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    {config.preserveAudio ? (
                      <Volume2 className="h-3.5 w-3.5" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5" />
                    )}
                    {config.preserveAudio ? 'Preserve Audio' : 'Mute Output'}
                  </span>
                  <span className="text-[10px] uppercase font-semibold">
                    {config.preserveAudio ? 'On' : 'Off'}
                  </span>
                </button>
              </div>
            </div>

            {summary.imageCount > 0 && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-800/50">
                <div>
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    Still Image Clip Duration
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Applied to the {summary.imageCount} selected image{summary.imageCount === 1 ? '' : 's'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={config.imageDurationSec}
                    onChange={(e) =>
                      setConfig((prev) => ({
                        ...prev,
                        imageDurationSec: clampImageDurationSec(Number(e.target.value)),
                      }))
                    }
                    className="w-16 rounded-lg border border-slate-200 bg-white px-2 py-1 text-center text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                  />
                  <span className="text-xs text-slate-500">sec</span>
                </div>
              </div>
            )}

            {/* Google Drive Auto-Upload Toggle & Folder Picker */}
            <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
              <label className="flex flex-1 cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={config.autoUploadToDrive}
                  onChange={(e) =>
                    setConfig((prev) => ({ ...prev, autoUploadToDrive: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                    <CloudUpload className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                    Auto-upload transcoded files to Google Drive
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Destination folder:{' '}
                    <span className="font-medium text-slate-700 dark:text-slate-200">
                      {targetFolder.name || 'My Drive'}
                    </span>
                  </p>
                </div>
              </label>
              <button
                type="button"
                data-testid="batch-transcode-change-folder-btn"
                onClick={() => setShowFolderPicker(true)}
                className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Change
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/80 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div className="text-xs text-slate-600 dark:text-slate-300">
            {summary.fileCount > 0 ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {summary.fileCount} file{summary.fileCount === 1 ? '' : 's'}
                </span>
                <span>·</span>
                <span>{summary.dimensionsLabel}</span>
                <span>·</span>
                <span>{summary.formatLabel}</span>
                <span>·</span>
                <span>{config.fps} fps</span>
                <span>·</span>
                <span>
                  ~{formatBytes(summary.estimatedTotalBytes)}
                  {summary.hasUnknownDuration ? ' (est.)' : ''}
                </span>
              </div>
            ) : (
              <span>Select one or more Google Drive files to queue background transcoding.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              data-testid="batch-transcode-start-btn"
              disabled={selectedFiles.length === 0}
              onClick={handleSubmit}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-cyan-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Queue {selectedFiles.length > 0 ? `${selectedFiles.length} ` : ''}Background Transcode
              {selectedFiles.length === 1 ? '' : 's'}
            </button>
          </div>
        </div>
      </div>

      <FolderPickerModal
        isOpen={showFolderPicker}
        title="Choose Google Drive Upload Folder"
        confirmLabel="Use This Folder"
        userCacheKey={userCacheKey}
        onClose={() => setShowFolderPicker(false)}
        onSelect={(folder) => {
          setTargetFolder({ id: folder.id, name: folder.name });
          setShowFolderPicker(false);
        }}
      />
    </div>
  );
};
