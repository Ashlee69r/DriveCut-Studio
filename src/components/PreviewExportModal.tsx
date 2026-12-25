import React, { useEffect } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Download,
  Eye,
  Film,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import { formatBytes } from '../lib/format';
import {
  PREVIEW_PROXY_PRESETS,
  PreviewProxyConfig,
  PreviewProxyQualityId,
} from '../lib/previewExport';
import { RenderJobOutput } from '../lib/renderQueue';
import { formatRemainingTime, formatRenderTimecode } from '../lib/videoPresets';
import { VideoRenderStage } from './VideoRenderProgressBar';

export interface PreviewExportState {
  status: 'idle' | 'generating' | 'ready' | 'error';
  stage: VideoRenderStage;
  progress: number;
  remainingSeconds: number | null;
  renderedSec: number;
  totalDurationSec: number;
  renderedFrames: number;
  totalFrames: number;
  preparedClips: number;
  totalClips: number;
  quality: PreviewProxyQualityId;
  config: PreviewProxyConfig | null;
  outputConfig: PreviewProxyConfig | null;
  output: RenderJobOutput | null;
  generatedSignature: string | null;
  error: string | null;
}

interface PreviewExportModalProps {
  isOpen: boolean;
  state: PreviewExportState;
  isStale: boolean;
  fullRenderSummary: {
    presetLabel: string;
    dimensionsLabel: string;
    fps: number;
    bitrateMbps: number;
    exportFormat: 'webm' | 'mp4';
    codecLabel: string;
    estimatedBytes: number;
    clipCount: number;
    totalDurationSec: number;
  };
  canStartFullRender: boolean;
  isQueueBusy: boolean;
  onSelectQuality: (quality: PreviewProxyQualityId) => void;
  onRegenerate: (quality?: PreviewProxyQualityId) => void;
  onCancelGeneration: () => void;
  onStartFullRender: () => void;
  onClose: () => void;
}

export const PreviewExportModal: React.FC<PreviewExportModalProps> = ({
  isOpen,
  state,
  isStale,
  fullRenderSummary,
  canStartFullRender,
  isQueueBusy,
  onSelectQuality,
  onRegenerate,
  onCancelGeneration,
  onStartFullRender,
  onClose,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (state.status === 'generating') {
          onCancelGeneration();
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, state.status, onCancelGeneration, onClose]);

  if (!isOpen) return null;

  const isGenerating = state.status === 'generating';
  const isReady = state.status === 'ready' && state.output !== null;
  const clampedPct = Math.min(100, Math.max(0, Math.round(state.progress)));

  const stageHeading =
    state.stage === 'preparing'
      ? `Preparing timeline media (${state.preparedClips}/${state.totalClips})`
      : state.stage === 'finalizing'
        ? 'Finalizing low-resolution proxy (.webm)'
        : 'Generating low-resolution proxy clip';

  const handleClose = () => {
    if (isGenerating) {
      onCancelGeneration();
    }
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-xs"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="preview-export-modal-title"
        data-testid="preview-export-modal"
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Eye className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <div className="min-w-0">
              <h2
                id="preview-export-modal-title"
                className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
              >
                Preview Export
              </h2>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                Verify cuts, motion, overlays, and audio with a fast proxy before full render.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <div
              role="group"
              aria-label="Proxy resolution quality"
              data-testid="preview-export-quality-toggle"
              className="inline-flex items-center rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5"
            >
              {(['360p', '240p'] as PreviewProxyQualityId[]).map((q) => {
                const preset = PREVIEW_PROXY_PRESETS[q];
                const active = state.quality === q;
                return (
                  <button
                    key={q}
                    type="button"
                    data-testid={`preview-export-quality-${q}`}
                    aria-pressed={active}
                    disabled={isGenerating}
                    onClick={() => {
                      if (q !== state.quality) {
                        onSelectQuality(q);
                        onRegenerate(q);
                      }
                    }}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap disabled:opacity-50 ${
                      active
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label="Close Preview Export"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Stale edit warning */}
          {isReady && isStale && (
            <div
              data-testid="preview-export-stale-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-800/80 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200"
            >
              <span>
                Your timeline has been edited since this proxy was rendered. Regenerate to review the latest changes.
              </span>
              <button
                type="button"
                data-testid="preview-export-stale-regenerate-btn"
                onClick={() => onRegenerate()}
                className="inline-flex items-center gap-1.5 rounded-md bg-amber-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3 w-3" />
                Regenerate Proxy
              </button>
            </div>
          )}

          {/* Video / Progress / Error Stage */}
          <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950">
            {isGenerating ? (
              <div
                data-testid="preview-export-progress"
                className="flex min-h-[260px] flex-col items-center justify-center px-6 py-8 text-center"
              >
                <Loader2 className="h-7 w-7 animate-spin text-blue-400" />
                <p className="mt-3 text-sm font-semibold text-slate-100">
                  {stageHeading}
                </p>
                <p className="mt-1 font-mono text-xs tabular-nums text-slate-400">
                  {state.config
                    ? `${state.config.dimensionsLabel} · ${state.config.fps} fps · ${state.config.bitrateMbps} Mbps · .webm`
                    : 'Configuring low-resolution proxy...'}
                </p>

                <div className="mt-5 w-full max-w-md space-y-2">
                  <div className="flex items-center justify-between font-mono text-xs tabular-nums text-slate-300">
                    <span data-testid="preview-export-progress-pct" className="font-semibold text-blue-400">
                      {clampedPct}%
                    </span>
                    <span>
                      {formatRenderTimecode(state.renderedSec)} /{' '}
                      {formatRenderTimecode(state.totalDurationSec)}
                    </span>
                    <span>
                      {state.stage === 'preparing'
                        ? 'Loading...'
                        : state.stage === 'finalizing'
                          ? 'Finalizing...'
                          : `${formatRemainingTime(state.remainingSeconds)} left`}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Preview proxy render progress"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={clampedPct}
                    className="h-2 w-full overflow-hidden rounded-full bg-slate-800"
                  >
                    <div
                      className="h-full w-full origin-left rounded-full bg-blue-500 transition-transform duration-100 ease-out"
                      style={{ transform: `scaleX(${clampedPct / 100})` }}
                    />
                  </div>
                  {state.totalFrames > 0 && (
                    <p className="font-mono text-[11px] tabular-nums text-slate-500">
                      Frame {state.renderedFrames.toLocaleString()} /{' '}
                      {state.totalFrames.toLocaleString()}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="preview-export-cancel-btn"
                  onClick={onCancelGeneration}
                  className="mt-5 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:border-red-500/60 hover:bg-red-950/40 hover:text-red-200"
                >
                  <X className="h-3.5 w-3.5" />
                  Cancel Proxy
                </button>
              </div>
            ) : state.status === 'error' ? (
              <div
                data-testid="preview-export-error"
                className="flex min-h-[240px] flex-col items-center justify-center px-6 py-8 text-center"
              >
                <AlertCircle className="h-7 w-7 text-red-400" />
                <p className="mt-3 text-sm font-semibold text-slate-100">
                  Unable to generate proxy preview
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-400">
                  {state.error || 'An unexpected error occurred while rendering the preview clip.'}
                </p>
                <button
                  type="button"
                  onClick={() => onRegenerate()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Retry Proxy Preview
                </button>
              </div>
            ) : isReady && state.output ? (
              <div className="flex flex-col">
                <div className="flex items-center justify-center bg-black p-2">
                  <video
                    key={state.output.url}
                    data-testid="preview-export-video"
                    src={state.output.url}
                    controls
                    playsInline
                    autoPlay
                    className="max-h-[360px] w-full rounded object-contain bg-black"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-900/95 px-4 py-2 text-[11px] text-slate-300">
                  <span className="flex items-center gap-1.5 font-medium text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    Proxy ready for review
                  </span>
                  <span
                    data-testid="preview-export-ready-meta"
                    className="font-mono tabular-nums text-slate-400"
                  >
                    {state.output.dimensions} · {state.outputConfig?.fps ?? state.config?.fps ?? 15} fps ·{' '}
                    {formatBytes(state.output.file.size)} · .{state.output.format}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-8 text-center text-slate-400">
                <Film className="h-7 w-7 text-slate-500" />
                <p className="mt-2 text-xs">
                  Generate a low-resolution proxy clip to inspect your timeline before rendering at full quality.
                </p>
              </div>
            )}
          </div>

          {/* Comparison Table: Proxy Clip vs Full Render Target */}
          <div
            data-testid="preview-export-comparison"
            className="grid grid-cols-1 gap-3 border-t border-slate-200 dark:border-slate-800 pt-3.5 sm:grid-cols-2"
          >
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Proxy Preview
                </span>
                <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {state.config ? state.config.label : PREVIEW_PROXY_PRESETS[state.quality].label}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                <span>{state.config?.dimensionsLabel ?? '—'}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>{state.config?.fps ?? 15} fps</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>
                  {isReady && state.output
                    ? formatBytes(state.output.file.size)
                    : state.config
                      ? `~${formatBytes(state.config.estimatedBytes)}`
                      : '—'}
                </span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>.webm</span>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Full Render Target
                </span>
                <span className="truncate font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {fullRenderSummary.presetLabel}
                </span>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                <span>{fullRenderSummary.dimensionsLabel}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>{fullRenderSummary.fps} fps</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>~{formatBytes(fullRenderSummary.estimatedBytes)}</span>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>
                  .{fullRenderSummary.exportFormat} ({fullRenderSummary.codecLabel})
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="preview-export-back-btn"
              onClick={handleClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              Back to Edit
            </button>
            {isReady && state.output && (
              <>
                <button
                  type="button"
                  data-testid="preview-export-regenerate-btn"
                  onClick={() => onRegenerate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Regenerate
                </button>
                <a
                  href={state.output.url}
                  download={state.output.file.name}
                  data-testid="preview-export-download-proxy-btn"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Proxy
                </a>
              </>
            )}
          </div>

          <button
            type="button"
            data-testid="preview-export-start-full-render-btn"
            disabled={!canStartFullRender || isGenerating}
            onClick={() => {
              onClose();
              onStartFullRender();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Film className="h-3.5 w-3.5" />
            <span>
              {isQueueBusy
                ? `Queue Full Render (${fullRenderSummary.presetLabel})`
                : `Start Full Render (${fullRenderSummary.presetLabel})`}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
