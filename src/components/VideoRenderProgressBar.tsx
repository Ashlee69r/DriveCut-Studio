import React from 'react';
import { Bell, BellRing, Check, Loader2, X } from 'lucide-react';
import { DesktopNotificationPermission } from '../lib/desktopNotifications';
import { formatRemainingTime, formatRenderTimecode } from '../lib/videoPresets';

export type VideoRenderStage = 'preparing' | 'rendering' | 'finalizing';

interface VideoRenderProgressBarProps {
  progress: number;
  remainingSeconds: number | null;
  stage: VideoRenderStage;
  presetLabel: string;
  dimensions: string;
  exportFormat?: 'webm' | 'mp4';
  renderedSec?: number;
  totalDurationSec?: number;
  renderedFrames?: number;
  totalFrames?: number;
  fps?: number;
  preparedClips?: number;
  totalClips?: number;
  desktopAlertsActive?: boolean;
  desktopNotificationPermission?: DesktopNotificationPermission;
  onToggleDesktopAlerts?: () => void;
  onCancel?: () => void;
  compact?: boolean;
}

const STAGE_STEPS: Array<{ id: VideoRenderStage; label: string }> = [
  { id: 'preparing', label: 'Preparing' },
  { id: 'rendering', label: 'Rendering' },
  { id: 'finalizing', label: 'Finalizing' },
];

export const VideoRenderProgressBar: React.FC<VideoRenderProgressBarProps> = ({
  progress,
  remainingSeconds,
  stage,
  presetLabel,
  dimensions,
  exportFormat = 'webm',
  renderedSec,
  totalDurationSec,
  renderedFrames,
  totalFrames,
  fps,
  preparedClips,
  totalClips,
  desktopAlertsActive = false,
  desktopNotificationPermission = 'default',
  onToggleDesktopAlerts,
  onCancel,
  compact = false,
}) => {
  const clampedProgress = Math.min(100, Math.max(0, Math.round(progress)));
  const activeStageIndex = STAGE_STEPS.findIndex((s) => s.id === stage);

  const stageHeading =
    stage === 'preparing'
      ? totalClips && totalClips > 0
        ? `Preparing clips (${Math.min(preparedClips ?? 0, totalClips)}/${totalClips}) for ${presetLabel}...`
        : `Preparing media assets for ${presetLabel}...`
      : stage === 'finalizing'
        ? `Finalizing ${presetLabel} (.${exportFormat})...`
        : `Rendering ${presetLabel} (.${exportFormat})...`;

  const stageShortLabel =
    stage === 'preparing'
      ? 'Preparing'
      : stage === 'finalizing'
        ? `Finalizing .${exportFormat}`
        : 'Rendering';

  const remainingLabel =
    stage === 'preparing'
      ? 'Loading assets...'
      : stage === 'finalizing'
        ? 'Wrapping up...'
        : `Est. ${formatRemainingTime(remainingSeconds)} left`;

  const hasFrameMetrics =
    typeof totalDurationSec === 'number' &&
    totalDurationSec > 0 &&
    typeof renderedSec === 'number';

  if (compact) {
    return (
      <div
        data-testid="video-export-inline-progress"
        role="status"
        aria-live="polite"
        className="rounded-lg border border-blue-200 dark:border-blue-800/80 bg-blue-50/50 dark:bg-blue-950/30 p-2.5"
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className="truncate font-medium text-slate-700 dark:text-slate-200">
            {stageShortLabel}
          </span>
          <span
            data-testid="video-export-inline-percentage"
            className="font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-400 shrink-0"
          >
            {clampedProgress}%
          </span>
        </div>

        <div
          data-testid="video-export-sidebar-progressbar"
          role="progressbar"
          aria-label="Export settings video progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={clampedProgress}
          aria-valuetext={`${clampedProgress}% — ${stageShortLabel}`}
          className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-slate-800"
        >
          <div
            className="h-full w-full origin-left rounded-full bg-blue-600 dark:bg-blue-500 transition-transform duration-100 ease-out"
            style={{ transform: `scaleX(${clampedProgress / 100})` }}
          />
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
          <span>
            {hasFrameMetrics
              ? `${formatRenderTimecode(renderedSec)} / ${formatRenderTimecode(totalDurationSec)}`
              : dimensions}
          </span>
          <span>{remainingLabel}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="video-export-progress-banner"
      className="mx-6 mt-3 rounded-xl border border-blue-200 bg-white px-4 py-3.5 dark:border-blue-800/80 dark:bg-slate-900"
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
          <span
            data-testid="video-export-stage-heading"
            className="truncate font-semibold text-slate-900 dark:text-slate-100"
          >
            {stageHeading}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
            {dimensions}
            {fps ? ` · ${fps} fps` : ''}
          </span>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span
            data-testid="video-export-remaining"
            className="font-mono tabular-nums text-slate-600 dark:text-slate-300"
          >
            {remainingLabel}
          </span>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          <span
            data-testid="video-export-percentage"
            className="min-w-[3.25rem] text-right font-mono text-sm font-bold tabular-nums text-blue-700 dark:text-blue-400"
          >
            {clampedProgress}%
          </span>
          {onToggleDesktopAlerts &&
            desktopNotificationPermission !== 'unsupported' &&
            desktopNotificationPermission !== 'denied' && (
              <button
                type="button"
                data-testid="video-export-desktop-alert-btn"
                aria-pressed={desktopAlertsActive}
                onClick={onToggleDesktopAlerts}
                title={
                  desktopAlertsActive
                    ? 'Desktop push notification armed for this export'
                    : 'Notify me via browser desktop notification when this export finishes'
                }
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  desktopAlertsActive
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {desktopAlertsActive ? (
                  <BellRing className="h-3 w-3 shrink-0" />
                ) : (
                  <Bell className="h-3 w-3 shrink-0" />
                )}
                {desktopAlertsActive ? 'Alerts On' : 'Notify Me'}
              </button>
            )}
          {onCancel && (
            <button
              type="button"
              data-testid="video-export-cancel-btn"
              onClick={onCancel}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-800 dark:hover:bg-red-950/50 dark:hover:text-red-300 whitespace-nowrap shrink-0"
            >
              <X className="h-3 w-3 shrink-0" />
              Cancel
            </button>
          )}
        </div>
      </div>

      <div
        data-testid="video-export-progressbar"
        role="progressbar"
        aria-label="Video export progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedProgress}
        aria-valuetext={`${clampedProgress}% — ${stageShortLabel}`}
        className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
      >
        <div
          className="h-full w-full origin-left rounded-full bg-blue-600 dark:bg-blue-500 transition-transform duration-100 ease-out"
          style={{ transform: `scaleX(${clampedProgress / 100})` }}
        />
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <ol
          aria-label="Export stages"
          className="flex items-center gap-2 text-slate-500 dark:text-slate-400"
        >
          {STAGE_STEPS.map((step, idx) => {
            const isDone = idx < activeStageIndex;
            const isActive = idx === activeStageIndex;
            return (
              <li key={step.id} className="inline-flex items-center gap-1.5">
                {idx > 0 && (
                  <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                    /
                  </span>
                )}
                <span
                  className={`inline-flex items-center gap-1 whitespace-nowrap ${
                    isActive
                      ? 'font-semibold text-blue-700 dark:text-blue-400'
                      : isDone
                        ? 'font-medium text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                  }`}
                >
                  {isDone && <Check className="h-3 w-3 shrink-0" aria-hidden="true" />}
                  {step.label}
                </span>
              </li>
            );
          })}
        </ol>

        <div
          data-testid="video-export-frame-stats"
          className="flex items-center gap-2 font-mono tabular-nums text-slate-500 dark:text-slate-400"
        >
          {hasFrameMetrics && (
            <span>
              {formatRenderTimecode(renderedSec)} / {formatRenderTimecode(totalDurationSec)}
            </span>
          )}
          {typeof renderedFrames === 'number' &&
            typeof totalFrames === 'number' &&
            totalFrames > 0 && (
              <>
                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                  ·
                </span>
                <span>
                  {renderedFrames} / {totalFrames} frames
                </span>
              </>
            )}
        </div>
      </div>
    </div>
  );
};
