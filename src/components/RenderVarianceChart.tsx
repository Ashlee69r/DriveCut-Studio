import React, { useMemo, useState } from 'react';
import { Activity, Gauge, Timer } from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildRecentExportVarianceSeries,
  DEFAULT_RECENT_VARIANCE_LIMIT,
  formatExportDurationMs,
  formatVideoDurationSec,
  RecentExportVariancePoint,
  RenderVarianceMetric,
  VideoExportLogEntry,
} from '../lib/videoExportLog';

interface RenderVarianceChartProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  limit?: number;
  onInspectExport?: (filename: string) => void;
  onFilterByPreset?: (preset: string) => void;
}

function formatAxisMetricValue(value: number, metric: RenderVarianceMetric): string {
  if (!Number.isFinite(value)) return '0';
  if (metric === 'fps') {
    return `${Math.round(value)}`;
  }
  if (value <= 0) return '0s';
  if (value < 60) {
    return value >= 10 ? `${Math.round(value)}s` : `${Number(value.toFixed(1))}s`;
  }
  return `${Number((value / 60).toFixed(1))}m`;
}

function formatSignedDelta(delta: number, unit: 'fps' | 's'): string {
  if (Math.abs(delta) < 0.05) return `0${unit === 'fps' ? ' fps' : 's'} vs avg`;
  const sign = delta > 0 ? '+' : '';
  const rounded = unit === 'fps' ? Number(delta.toFixed(1)) : Number(delta.toFixed(1));
  return `${sign}${rounded}${unit === 'fps' ? ' fps' : 's'} vs avg`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: RecentExportVariancePoint }>;
  metric: RenderVarianceMetric;
  interactive?: boolean;
}

const RenderVarianceTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  metric,
  interactive = false,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  const isOutlier =
    metric === 'fps' ? point.isFpsOutlier : point.isDurationOutlier;

  return (
    <div className="max-w-[260px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xs">
      <div className="border-b border-slate-100 dark:border-slate-800 pb-1.5">
        <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
          {point.label} · {point.filename}
        </p>
        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
          {point.preset} · {point.resolution} (.{point.format})
        </p>
      </div>

      <div className="mt-1.5 space-y-1">
        <div className="flex items-center justify-between gap-4">
          <span
            className={
              metric === 'fps'
                ? 'font-medium text-emerald-700 dark:text-emerald-400'
                : 'text-slate-600 dark:text-slate-300'
            }
          >
            Preset FPS
          </span>
          <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
            {point.fps} fps
            {!point.hasRecordedFps ? ' (est.)' : ''}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <span
            className={
              metric === 'render-duration'
                ? 'font-medium text-violet-700 dark:text-violet-400'
                : 'text-slate-600 dark:text-slate-300'
            }
          >
            Render Duration
          </span>
          <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
            {formatExportDurationMs(point.renderDurationSec * 1000)}
          </span>
        </div>

        {point.effectiveRenderFps > 0 && (
          <div className="flex items-center justify-between gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Render Throughput</span>
            <span className="font-mono tabular-nums">
              {point.effectiveRenderFps} fps ({formatVideoDurationSec(point.videoDurationSec)} clip)
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-4 border-t border-slate-100 dark:border-slate-800 pt-1 text-[11px]">
          <span className="text-slate-500 dark:text-slate-400">Variance</span>
          <span
            className={`font-mono font-medium tabular-nums ${
              isOutlier
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-slate-700 dark:text-slate-300'
            }`}
          >
            {metric === 'fps'
              ? formatSignedDelta(point.fpsDeltaFromMean, 'fps')
              : formatSignedDelta(point.durationDeltaFromMeanSec, 's')}
          </span>
        </div>
        {interactive && (
          <p className="pt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
            Click point to filter this export in log
          </p>
        )}
      </div>
    </div>
  );
};

interface CustomDotProps {
  cx?: number;
  cy?: number;
  payload?: RecentExportVariancePoint;
  metric: RenderVarianceMetric;
  primaryColor: string;
  onInspectExport?: (filename: string) => void;
}

const VarianceDot: React.FC<CustomDotProps> = ({
  cx,
  cy,
  payload,
  metric,
  primaryColor,
  onInspectExport,
}) => {
  if (typeof cx !== 'number' || typeof cy !== 'number' || !payload) return null;
  const isOutlier =
    metric === 'fps' ? payload.isFpsOutlier : payload.isDurationOutlier;
  return (
    <circle
      cx={cx}
      cy={cy}
      r={isOutlier ? 4.5 : 3.5}
      fill={isOutlier ? '#D97706' : primaryColor}
      stroke="#FFFFFF"
      strokeWidth={1.5}
      className={onInspectExport ? 'cursor-pointer' : undefined}
      onClick={
        onInspectExport
          ? () => {
              onInspectExport(payload.filename);
            }
          : undefined
      }
    />
  );
};

export const RenderVarianceChart: React.FC<RenderVarianceChartProps> = ({
  entries,
  isDarkTheme = false,
  limit = DEFAULT_RECENT_VARIANCE_LIMIT,
  onInspectExport,
  onFilterByPreset,
}) => {
  const [metric, setMetric] = useState<RenderVarianceMetric>('render-duration');

  const summary = useMemo(
    () => buildRecentExportVarianceSeries(entries, limit),
    [entries, limit]
  );

  const activeStats =
    metric === 'fps' ? summary.fpsStats : summary.renderDurationStats;
  const dataKey = metric === 'fps' ? 'fps' : 'renderDurationSec';
  const primaryColor = metric === 'fps' ? '#059669' : '#7C3AED';
  const gradientId = `render-variance-gradient-${metric}`;

  const yDomain = useMemo<[number, number]>(() => {
    if (summary.points.length === 0) {
      return metric === 'fps' ? [0, 60] : [0, 10];
    }
    if (metric === 'fps') {
      const upper = Math.max(60, Math.ceil((activeStats.max + 10) / 10) * 10);
      return [0, upper];
    }
    const upper = Math.max(5, Math.ceil(activeStats.max * 1.2));
    return [0, upper];
  }, [summary.points.length, metric, activeStats.max]);

  const bandLower = Math.max(0, Number((activeStats.mean - activeStats.stdDev).toFixed(2)));
  const bandUpper = Math.min(
    yDomain[1],
    Number((activeStats.mean + activeStats.stdDev).toFixed(2))
  );

  const axisTickColor = isDarkTheme ? '#94A3B8' : '#64748B';
  const axisLineColor = isDarkTheme ? '#334155' : '#CBD5E1';
  const bandFill =
    metric === 'fps'
      ? isDarkTheme
        ? 'rgba(16, 185, 129, 0.14)'
        : 'rgba(16, 185, 129, 0.10)'
      : isDarkTheme
        ? 'rgba(139, 92, 246, 0.16)'
        : 'rgba(124, 58, 237, 0.09)';

  return (
    <section
      data-testid="render-variance-chart"
      aria-label="Recent exports FPS and render duration variance"
      className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Activity
            className={`h-4 w-4 shrink-0 ${
              metric === 'fps'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-violet-600 dark:text-violet-400'
            }`}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Preset Performance Variance
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {summary.points.length > 0
                  ? `Last ${summary.points.length} export${summary.points.length === 1 ? '' : 's'}`
                  : `Up to ${limit} exports`}
              </span>
            </div>

            <p
              data-testid="render-variance-stats-line"
              className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
            >
              {summary.points.length === 0 ? (
                <span>Compare FPS and render duration consistency across presets</span>
              ) : metric === 'fps' ? (
                <>
                  <span>Avg {activeStats.mean} fps</span>
                  <span aria-hidden="true">·</span>
                  <span>σ ±{activeStats.stdDev} fps</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Range {activeStats.min}–{activeStats.max} fps
                  </span>
                </>
              ) : (
                <>
                  <span>Avg {formatExportDurationMs(activeStats.mean * 1000)}</span>
                  <span aria-hidden="true">·</span>
                  <span>σ ±{activeStats.stdDev}s</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Range {formatExportDurationMs(activeStats.min * 1000)}–
                    {formatExportDurationMs(activeStats.max * 1000)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Variance chart metric"
          className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5 shrink-0"
        >
          <button
            type="button"
            data-testid="variance-metric-render-duration"
            aria-pressed={metric === 'render-duration'}
            onClick={() => setMetric('render-duration')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              metric === 'render-duration'
                ? 'bg-violet-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Timer className="h-3 w-3" />
            Render Duration
          </button>
          <button
            type="button"
            data-testid="variance-metric-fps"
            aria-pressed={metric === 'fps'}
            onClick={() => setMetric('fps')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              metric === 'fps'
                ? 'bg-emerald-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Gauge className="h-3 w-3" />
            FPS
          </button>
        </div>
      </div>

      {/* Chart Canvas */}
      <div className="px-4 pt-4 pb-3.5">
        <div
          data-testid="render-variance-chart-canvas"
          role="img"
          aria-label={`Line chart displaying ${
            metric === 'fps' ? 'frames per second (FPS)' : 'render duration'
          } variance across recent exports`}
          className="h-[224px] w-full min-w-[240px]"
        >
          <ResponsiveContainer width="100%" height={224}>
            <ComposedChart
              data={summary.points}
              margin={{ top: 8, right: 14, left: -10, bottom: 2 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={primaryColor} stopOpacity={0.22} />
                  <stop offset="95%" stopColor={primaryColor} stopOpacity={0.01} />
                </linearGradient>
              </defs>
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
              />
              <YAxis
                domain={yDomain}
                tickFormatter={(val: number) => formatAxisMetricValue(val, metric)}
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={false}
                width={48}
              />
              <Tooltip
                content={
                  <RenderVarianceTooltip
                    metric={metric}
                    interactive={Boolean(onInspectExport)}
                  />
                }
                wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
              />
              {summary.points.length >= 2 && activeStats.stdDev > 0 && (
                <ReferenceArea
                  y1={bandLower}
                  y2={bandUpper}
                  fill={bandFill}
                  strokeOpacity={0}
                />
              )}
              {summary.points.length >= 1 && (
                <ReferenceLine
                  y={activeStats.mean}
                  stroke={primaryColor}
                  strokeOpacity={0.55}
                  strokeDasharray="4 4"
                />
              )}
              <Area
                type="monotone"
                dataKey={dataKey}
                fill={`url(#${gradientId})`}
                stroke="none"
                baseValue={0}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey={dataKey}
                name={metric === 'fps' ? 'FPS' : 'Render Duration'}
                stroke={primaryColor}
                strokeWidth={2.25}
                dot={(dotProps) => (
                  <VarianceDot
                    key={`dot-${dotProps.index}`}
                    cx={dotProps.cx}
                    cy={dotProps.cy}
                    payload={dotProps.payload as RecentExportVariancePoint | undefined}
                    metric={metric}
                    primaryColor={primaryColor}
                    onInspectExport={onInspectExport}
                  />
                )}
                activeDot={(dotProps) => {
                  const point = (dotProps as { payload?: RecentExportVariancePoint }).payload;
                  if (typeof dotProps.cx !== 'number' || typeof dotProps.cy !== 'number') {
                    return <g />;
                  }
                  return (
                    <circle
                      cx={dotProps.cx}
                      cy={dotProps.cy}
                      r={5.5}
                      fill={primaryColor}
                      stroke="#FFFFFF"
                      strokeWidth={2}
                      className={onInspectExport ? 'cursor-pointer' : undefined}
                      onClick={
                        onInspectExport && point?.filename
                          ? () => {
                              onInspectExport(point.filename);
                            }
                          : undefined
                      }
                    />
                  );
                }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Footer Legend & Preset Takeaway */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {summary.points.length === 0 ? (
            <span data-testid="render-variance-chart-empty-hint">
              Export two or more videos to compare FPS and render duration variance across presets.
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    metric === 'fps' ? 'bg-emerald-600' : 'bg-violet-600'
                  }`}
                  aria-hidden="true"
                />
                Within ±1σ
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-600" aria-hidden="true" />
                Outlier (&gt;1σ)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-0.5 w-3.5 border-t border-dashed ${
                    metric === 'fps'
                      ? 'border-emerald-600 dark:border-emerald-400'
                      : 'border-violet-600 dark:border-violet-400'
                  }`}
                  aria-hidden="true"
                />
                Mean
              </span>
            </div>
          )}

          {summary.fastestPreset ? (
            onFilterByPreset ? (
              <button
                type="button"
                data-testid="variance-fastest-preset-btn"
                onClick={() => onFilterByPreset(summary.fastestPreset!)}
                title={`Filter export log by ${summary.fastestPreset}`}
                className="truncate rounded font-mono text-[11px] text-blue-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 dark:text-blue-400"
              >
                Fastest preset: {summary.fastestPreset}
              </button>
            ) : (
              <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
                Fastest preset: {summary.fastestPreset}
              </span>
            )
          ) : (
            <span className="font-mono tabular-nums">Spread: —</span>
          )}
        </div>
      </div>
    </section>
  );
};
