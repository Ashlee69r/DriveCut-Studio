import React, { useMemo, useState } from 'react';
import { AlertTriangle, BarChart2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildRenderTimeHistogram,
  formatExportDurationMs,
  RenderTimeHistogramBin,
  VideoExportLogEntry,
} from '../lib/videoExportLog';

type HistogramBinMode = 'auto' | 6 | 10;

interface RenderTimeHistogramChartProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  onInspectProject?: (filename: string) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: RenderTimeHistogramBin }>;
  outlierThresholdSec: number | null;
  canInspect: boolean;
}

const RenderTimeHistogramTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  outlierThresholdSec,
  canInspect,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const bin = payload[0]?.payload;
  if (!bin) return null;

  const previewProjects = bin.projects.slice(0, 4);
  const remainingCount = Math.max(0, bin.projects.length - previewProjects.length);

  return (
    <div className="max-w-[290px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xs">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-1.5">
        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {bin.rangeLabel}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
          {bin.count} {bin.count === 1 ? 'project' : 'projects'} ({bin.percentage}%)
        </span>
      </div>

      {bin.count === 0 ? (
        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          No exports in this duration range
        </p>
      ) : (
        <div className="mt-1.5 space-y-1.5">
          {bin.hasOutliers && (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3 w-3 shrink-0" />
              <span>
                {bin.outlierCount} outlier{bin.outlierCount === 1 ? '' : 's'}
                {outlierThresholdSec !== null
                  ? ` (> ${formatExportDurationMs(outlierThresholdSec * 1000)})`
                  : ''}
              </span>
            </div>
          )}

          <ul className="space-y-1">
            {previewProjects.map((project) => (
              <li
                key={project.entryId}
                className="flex items-center justify-between gap-3 text-[11px]"
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-800 dark:text-slate-100">
                    {project.filename}
                  </p>
                  <p className="truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {project.preset} · {project.resolution}
                  </p>
                </div>
                <div className="shrink-0 text-right font-mono tabular-nums">
                  <span
                    className={
                      project.isOutlier
                        ? 'font-semibold text-amber-700 dark:text-amber-400'
                        : 'text-slate-700 dark:text-slate-200'
                    }
                  >
                    {formatExportDurationMs(project.exportTimeMs)}
                  </span>
                  {project.isOutlier && (
                    <span className="block text-[10px] font-sans font-medium text-amber-700 dark:text-amber-400">
                      Outlier
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {remainingCount > 0 && (
            <p className="text-[10px] text-slate-500 dark:text-slate-400">
              +{remainingCount} more export{remainingCount === 1 ? '' : 's'} in range
            </p>
          )}

          {canInspect && (
            <p className="border-t border-slate-100 dark:border-slate-800 pt-1 text-[10px] text-slate-400 dark:text-slate-500">
              Click bar to filter matching project in log
            </p>
          )}
        </div>
      )}
    </div>
  );
};

export const RenderTimeHistogramChart: React.FC<RenderTimeHistogramChartProps> = ({
  entries,
  isDarkTheme = false,
  onInspectProject,
}) => {
  const [binMode, setBinMode] = useState<HistogramBinMode>('auto');

  const summary = useMemo(
    () => buildRenderTimeHistogram(entries, binMode === 'auto' ? undefined : binMode),
    [entries, binMode]
  );

  const yMax = useMemo(() => {
    let highest = 0;
    for (const bin of summary.bins) {
      if (bin.count > highest) highest = bin.count;
    }
    return highest > 0 ? Math.max(highest + 1, Math.ceil(highest * 1.15)) : 4;
  }, [summary.bins]);

  const normalBarColor = isDarkTheme ? '#38BDF8' : '#0284C7';
  const outlierBarColor = isDarkTheme ? '#F59E0B' : '#D97706';
  const axisTickColor = isDarkTheme ? '#94A3B8' : '#64748B';
  const axisLineColor = isDarkTheme ? '#334155' : '#CBD5E1';
  const medianLineColor = isDarkTheme ? '#94A3B8' : '#475569';
  const cursorFill = isDarkTheme
    ? 'rgba(51, 65, 85, 0.35)'
    : 'rgba(226, 232, 240, 0.45)';

  const handleBarClick = (barData: unknown) => {
    if (!onInspectProject || !barData || typeof barData !== 'object') return;
    const payload = (barData as { payload?: RenderTimeHistogramBin }).payload;
    if (!payload || payload.projects.length === 0) return;
    // Prioritize inspecting the slowest outlier in the bucket, otherwise slowest project
    const targetProject =
      payload.projects.find((p) => p.isOutlier) ?? payload.projects[0];
    if (targetProject) {
      onInspectProject(targetProject.filename);
    }
  };

  const showOutlierCutoffLine =
    Boolean(summary.outlierCutoffBinLabel) &&
    summary.outlierCutoffBinLabel !== summary.medianBinLabel;

  return (
    <section
      data-testid="render-time-histogram-chart"
      aria-label="Render time distribution histogram"
      className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BarChart2 className="h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Render Time Distribution
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {summary.totalExports > 0
                  ? `${summary.totalExports} ${summary.totalExports === 1 ? 'export' : 'exports'} · ${summary.bins.length} ${summary.bins.length === 1 ? 'bin' : 'bins'}`
                  : 'Histogram'}
              </span>
            </div>

            <p
              data-testid="render-time-histogram-stats"
              className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
            >
              {summary.totalExports === 0 ? (
                <span>
                  Spot processing duration clusters and outlier projects across your export history
                </span>
              ) : (
                <>
                  <span>Median {formatExportDurationMs(summary.medianSec * 1000)}</span>
                  <span aria-hidden="true">·</span>
                  <span>P90 {formatExportDurationMs(summary.p90Sec * 1000)}</span>
                  <span aria-hidden="true">·</span>
                  <span>Avg {formatExportDurationMs(summary.meanSec * 1000)}</span>
                  {summary.outlierThresholdSec !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          summary.outlierCount > 0
                            ? 'font-medium text-amber-700 dark:text-amber-400'
                            : ''
                        }
                      >
                        Outlier fence &gt; {formatExportDurationMs(summary.outlierThresholdSec * 1000)}
                      </span>
                    </>
                  )}
                </>
              )}
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Histogram bin granularity"
          className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0"
        >
          {(
            [
              { id: 'auto', label: 'Auto' },
              { id: 6, label: '6 bins' },
              { id: 10, label: '10 bins' },
            ] as const
          ).map((option) => (
            <button
              key={String(option.id)}
              type="button"
              data-testid={`histogram-bins-${option.id}`}
              aria-pressed={binMode === option.id}
              onClick={() => setBinMode(option.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                binMode === option.id
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      {/* Histogram Canvas */}
      <div className="px-4 pt-4 pb-3.5">
        <div
          data-testid="render-time-histogram-canvas"
          role="img"
          aria-label="Histogram showing the frequency distribution of video render durations and highlighting outlier projects"
          className="h-[232px] w-full min-w-[240px]"
        >
          <ResponsiveContainer width="100%" height={232}>
            <BarChart
              data={summary.bins}
              margin={{ top: 18, right: 16, left: -12, bottom: 4 }}
              barCategoryGap="6%"
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#94A3B8"
                strokeOpacity={0.25}
                vertical={false}
              />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={{ stroke: axisLineColor }}
                interval="preserveStartEnd"
              />
              <YAxis
                domain={[0, yMax]}
                allowDecimals={false}
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={false}
                width={42}
              />
              <Tooltip
                content={
                  <RenderTimeHistogramTooltip
                    outlierThresholdSec={summary.outlierThresholdSec}
                    canInspect={Boolean(onInspectProject)}
                  />
                }
                cursor={{ fill: cursorFill }}
                wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
              />
              {summary.medianBinLabel && summary.bins.length > 1 && (
                <ReferenceLine
                  x={summary.medianBinLabel}
                  stroke={medianLineColor}
                  strokeDasharray="4 4"
                  strokeOpacity={0.7}
                  label={{
                    value: 'Median',
                    position: 'top',
                    fill: axisTickColor,
                    fontSize: 10,
                  }}
                />
              )}
              {showOutlierCutoffLine && summary.outlierCutoffBinLabel && (
                <ReferenceLine
                  x={summary.outlierCutoffBinLabel}
                  stroke={outlierBarColor}
                  strokeDasharray="3 3"
                  strokeOpacity={0.85}
                  label={{
                    value: 'Outlier',
                    position: 'top',
                    fill: outlierBarColor,
                    fontSize: 10,
                  }}
                />
              )}
              <Bar
                dataKey="normalCount"
                stackId="distribution"
                name="Typical renders"
                fill={normalBarColor}
                radius={[2, 2, 0, 0]}
                isAnimationActive={false}
                onClick={handleBarClick}
                className={onInspectProject ? 'cursor-pointer' : undefined}
              />
              <Bar
                dataKey="outlierCount"
                stackId="distribution"
                name="Outlier renders"
                fill={outlierBarColor}
                radius={[3, 3, 0, 0]}
                isAnimationActive={false}
                onClick={handleBarClick}
                className={onInspectProject ? 'cursor-pointer' : undefined}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Footer Legend & Flagged Outliers */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {summary.totalExports === 0 ? (
            <span data-testid="render-time-histogram-empty-hint">
              Complete render jobs in Video Studio to plot render time distribution and flag slow outlier projects.
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-xs bg-sky-600 dark:bg-sky-400"
                  aria-hidden="true"
                />
                Typical range
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-xs bg-amber-600 dark:bg-amber-500"
                  aria-hidden="true"
                />
                Outlier project
              </span>
              {summary.bins.length > 1 && (
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-0.5 w-3.5 border-t border-dashed border-slate-500 dark:border-slate-400"
                    aria-hidden="true"
                  />
                  Median bin
                </span>
              )}
            </div>
          )}

          {summary.outliers.length > 0 ? (
            <div
              data-testid="render-time-histogram-outliers"
              className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]"
            >
              <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                {summary.outlierCount} outlier{summary.outlierCount === 1 ? '' : 's'}:
              </span>
              {summary.outliers.slice(0, 3).map((project, idx) => (
                <React.Fragment key={project.entryId}>
                  {idx > 0 && (
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                      ·
                    </span>
                  )}
                  {onInspectProject ? (
                    <button
                      type="button"
                      onClick={() => onInspectProject(project.filename)}
                      title={`Filter export log for ${project.filename}`}
                      className="max-w-[180px] truncate font-mono tabular-nums text-slate-700 dark:text-slate-200 underline-offset-2 hover:text-amber-700 hover:underline dark:hover:text-amber-400"
                    >
                      {project.filename} ({formatExportDurationMs(project.exportTimeMs)})
                    </button>
                  ) : (
                    <span className="max-w-[180px] truncate font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {project.filename} ({formatExportDurationMs(project.exportTimeMs)})
                    </span>
                  )}
                </React.Fragment>
              ))}
              {summary.outliers.length > 3 && (
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  +{summary.outliers.length - 3} more
                </span>
              )}
            </div>
          ) : summary.totalExports >= 3 ? (
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              No processing-time outliers detected
            </span>
          ) : summary.totalExports > 0 ? (
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {3 - summary.totalExports} more export{3 - summary.totalExports === 1 ? '' : 's'} needed for outlier detection
            </span>
          ) : (
            <span className="font-mono tabular-nums">Range: —</span>
          )}
        </div>
      </div>
    </section>
  );
};
