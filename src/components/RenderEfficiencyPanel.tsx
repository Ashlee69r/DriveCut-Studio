import React, { useMemo, useState } from 'react';
import { Calculator, Gauge } from 'lucide-react';
import {
  computeRenderTimePerVideoSecond,
  estimateRenderDurationMs,
  formatExportDurationMs,
  formatRenderTimePerVideoSec,
  formatVideoDurationSec,
  VideoExportLogEntry,
} from '../lib/videoExportLog';

interface RenderEfficiencyPanelProps {
  entries: VideoExportLogEntry[];
}

const QUICK_DURATION_PRESETS = [
  { label: '30s', seconds: 30 },
  { label: '1m', seconds: 60 },
  { label: '5m', seconds: 300 },
  { label: '10m', seconds: 600 },
] as const;

export const RenderEfficiencyPanel: React.FC<RenderEfficiencyPanelProps> = ({
  entries,
}) => {
  const [targetDurationSec, setTargetDurationSec] = useState<number>(60);
  const [selectedPreset, setSelectedPreset] = useState<string>('all');

  const efficiency = useMemo(
    () => computeRenderTimePerVideoSecond(entries),
    [entries]
  );

  // If the previously selected preset was deleted from the log, fall back to 'all'
  const effectiveSelectedPreset = useMemo(() => {
    if (selectedPreset === 'all') return 'all';
    return efficiency.presetRates.some((item) => item.preset === selectedPreset)
      ? selectedPreset
      : 'all';
  }, [efficiency.presetRates, selectedPreset]);

  const activePresetRate = useMemo(() => {
    if (effectiveSelectedPreset === 'all') return null;
    return (
      efficiency.presetRates.find((item) => item.preset === effectiveSelectedPreset) ??
      null
    );
  }, [efficiency.presetRates, effectiveSelectedPreset]);

  const activeRateMsPerSec = activePresetRate
    ? activePresetRate.avgMsPerVideoSec
    : efficiency.avgMsPerVideoSec;

  const estimatedMs = useMemo(
    () => estimateRenderDurationMs(targetDurationSec, activeRateMsPerSec),
    [targetDurationSec, activeRateMsPerSec]
  );

  const hasData = efficiency.sampleCount > 0;

  return (
    <section
      data-testid="render-efficiency-panel"
      aria-label="Average render time per second of video"
      className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      <div className="grid grid-cols-1 divide-y divide-slate-100 dark:divide-slate-800 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Zone 1: Core Metric Readout */}
        <div className="flex flex-col justify-between p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">Avg Render Time / Sec of Video</span>
            <Gauge className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
          </div>

          <div className="mt-2.5 flex items-baseline gap-1.5">
            <p
              data-testid="render-time-per-sec-value"
              className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100"
            >
              {hasData ? formatRenderTimePerVideoSec(efficiency.avgMsPerVideoSec) : '—'}
            </p>
            {hasData && (
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                / 1s video
              </span>
            )}
          </div>

          <div className="mt-2 space-y-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {hasData ? (
              <>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  {efficiency.realtimeSpeedMultiplier !== null && (
                    <span className="font-medium text-teal-700 dark:text-teal-400">
                      {efficiency.realtimeSpeedMultiplier}× real-time
                    </span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    {efficiency.sampleCount}{' '}
                    {efficiency.sampleCount === 1 ? 'export' : 'exports'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatVideoDurationSec(efficiency.totalVideoDurationSec)} footage</span>
                </p>
                {efficiency.sampleCount > 1 && (
                  <p>
                    Range {formatRenderTimePerVideoSec(efficiency.fastestMsPerVideoSec)}–
                    {formatRenderTimePerVideoSec(efficiency.slowestMsPerVideoSec)} / s
                  </p>
                )}
              </>
            ) : (
              <p className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                Complete a video export to calculate processing time per second of footage.
              </p>
            )}
          </div>
        </div>

        {/* Zone 2: Future Render Duration Estimator */}
        <div className="flex flex-col justify-between p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">Future Render Estimator</span>
            <Calculator className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="render-estimator-duration-input">
              Target video duration in seconds
            </label>
            <div className="relative flex items-center">
              <input
                id="render-estimator-duration-input"
                data-testid="render-estimator-duration-input"
                type="number"
                min={1}
                max={86400}
                step={1}
                value={targetDurationSec || ''}
                onChange={(e) => {
                  const parsed = Number(e.target.value);
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    setTargetDurationSec(Math.min(86400, Math.round(parsed)));
                  } else if (e.target.value === '') {
                    setTargetDurationSec(0);
                  }
                }}
                aria-label="Target video length in seconds"
                className="h-8 w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-2.5 pr-7 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none dark:focus:border-blue-500"
              />
              <span className="pointer-events-none absolute right-2.5 font-mono text-[11px] text-slate-400 dark:text-slate-500">
                sec
              </span>
            </div>

            <div
              role="group"
              aria-label="Quick target video durations"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5"
            >
              {QUICK_DURATION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`render-estimator-quick-${preset.label}`}
                  aria-pressed={targetDurationSec === preset.seconds}
                  onClick={() => setTargetDurationSec(preset.seconds)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    targetDurationSec === preset.seconds
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex items-baseline justify-between gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-2">
            <span className="truncate text-[11px] text-slate-500 dark:text-slate-400">
              {targetDurationSec > 0 ? (
                <>
                  Est. render for{' '}
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {formatVideoDurationSec(targetDurationSec)}
                  </span>
                  {activePresetRate ? ` (${activePresetRate.preset})` : ''}
                </>
              ) : (
                'Enter a target video length'
              )}
            </span>
            <span
              data-testid="estimated-render-duration"
              className="shrink-0 font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400"
            >
              {hasData && targetDurationSec > 0
                ? `~${formatExportDurationMs(estimatedMs)}`
                : '—'}
            </span>
          </div>
        </div>

        {/* Zone 3: Per-Preset Speed Breakdown */}
        <div className="flex flex-col justify-between p-4 lg:col-span-4">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate">Rate by Preset</span>
            {effectiveSelectedPreset !== 'all' ? (
              <button
                type="button"
                onClick={() => setSelectedPreset('all')}
                className="font-mono text-[11px] text-blue-600 hover:underline dark:text-blue-400 whitespace-nowrap shrink-0"
              >
                Use overall avg
              </button>
            ) : (
              <span className="font-mono text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                Fastest first
              </span>
            )}
          </div>

          {efficiency.presetRates.length === 0 ? (
            <p className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
              Preset-specific rates will appear here once you complete exports across presets.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800/80">
              {efficiency.presetRates.slice(0, 3).map((item) => {
                const isSelected = effectiveSelectedPreset === item.preset;
                const presetSpeedMultiplier =
                  item.avgMsPerVideoSec > 0
                    ? Number((1000 / item.avgMsPerVideoSec).toFixed(1))
                    : null;
                return (
                  <li key={item.preset}>
                    <button
                      type="button"
                      data-testid={`render-efficiency-preset-${item.preset}`}
                      aria-pressed={isSelected}
                      onClick={() =>
                        setSelectedPreset(isSelected ? 'all' : item.preset)
                      }
                      className={`flex w-full items-center justify-between gap-3 py-1.5 text-left text-xs transition-colors ${
                        isSelected
                          ? 'text-blue-700 dark:text-blue-300'
                          : 'text-slate-700 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium">{item.preset}</span>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                          ({item.sampleCount})
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums">
                        {presetSpeedMultiplier !== null && (
                          <span className="mr-1.5 text-[10px] text-teal-700 dark:text-teal-400">
                            {presetSpeedMultiplier}× RT
                          </span>
                        )}
                        {formatRenderTimePerVideoSec(item.avgMsPerVideoSec)} / s
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
};
