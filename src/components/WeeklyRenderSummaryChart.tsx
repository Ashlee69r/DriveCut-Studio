import React, { useMemo, useState } from 'react';
import { BarChart3, Clock, Film, X } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildWeeklyRenderDurationSeries,
  formatExportDurationMs,
  formatVideoDurationSec,
  VideoExportLogEntry,
  WeeklyRenderDurationDayPoint,
} from '../lib/videoExportLog';
import { formatBytes } from '../lib/format';

export type WeeklyChartMetric = 'render-time' | 'video-duration';

interface WeeklyRenderSummaryChartProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  compact?: boolean;
  now?: number;
  onClose?: () => void;
  onOpenExportLog?: () => void;
}

function formatAxisSeconds(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0s';
  if (seconds < 60) {
    return seconds >= 10 ? `${Math.round(seconds)}s` : `${Number(seconds.toFixed(1))}s`;
  }
  const minutes = seconds / 60;
  if (minutes < 60) {
    return `${Number(minutes.toFixed(1))}m`;
  }
  return `${Number((minutes / 60).toFixed(1))}h`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: WeeklyRenderDurationDayPoint }>;
  metric: WeeklyChartMetric;
}

const WeeklyRenderTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  metric,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xs">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-1.5">
        <span className="font-semibold text-slate-900 dark:text-slate-100">
          {point.fullDateLabel}
          {point.isToday ? ' (Today)' : ''}
        </span>
        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
          {point.jobCount} {point.jobCount === 1 ? 'render' : 'renders'}
        </span>
      </div>

      {point.jobCount === 0 ? (
        <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
          No completed renders
        </p>
      ) : (
        <div className="mt-1.5 space-y-1">
          <div className="flex items-center justify-between gap-4">
            <span
              className={
                metric === 'render-time'
                  ? 'font-medium text-blue-700 dark:text-blue-400'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              Render Time
            </span>
            <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {formatExportDurationMs(point.totalExportTimeMs)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span
              className={
                metric === 'video-duration'
                  ? 'font-medium text-indigo-700 dark:text-indigo-400'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              Video Duration
            </span>
            <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
              {formatVideoDurationSec(point.totalVideoDurationSec)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 border-t border-slate-100 dark:border-slate-800 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
            <span>Avg / job</span>
            <span className="font-mono tabular-nums">
              {formatExportDurationMs(point.avgExportTimeMs)} · {formatBytes(point.totalBytes)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export const WeeklyRenderSummaryChart: React.FC<WeeklyRenderSummaryChartProps> = ({
  entries,
  isDarkTheme = false,
  compact = false,
  now,
  onClose,
  onOpenExportLog,
}) => {
  const [metric, setMetric] = useState<WeeklyChartMetric>('render-time');

  const summary = useMemo(
    () => buildWeeklyRenderDurationSeries(entries, now),
    [entries, now]
  );

  const dataKey =
    metric === 'render-time' ? 'totalExportTimeSec' : 'totalVideoDurationSec';

  const maxValue = useMemo(() => {
    let highest = 0;
    for (const day of summary.days) {
      const value =
        metric === 'render-time'
          ? day.totalExportTimeSec
          : day.totalVideoDurationSec;
      if (value > highest) highest = value;
    }
    return highest > 0 ? Math.ceil(highest * 1.15) : 10;
  }, [summary.days, metric]);

  const activePeakDay = useMemo(() => {
    let best: WeeklyRenderDurationDayPoint | null = null;
    let bestVal = 0;
    for (const day of summary.days) {
      const value =
        metric === 'render-time'
          ? day.totalExportTimeMs
          : day.totalVideoDurationSec;
      if (value > bestVal) {
        bestVal = value;
        best = day;
      }
    }
    return best;
  }, [summary.days, metric]);

  const activeBarColor = metric === 'render-time' ? '#2563EB' : '#4F46E5';
  const secondaryBarColor =
    metric === 'render-time'
      ? isDarkTheme
        ? '#3B82F6'
        : '#60A5FA'
      : isDarkTheme
        ? '#6366F1'
        : '#818CF8';
  const emptyBarColor = isDarkTheme ? '#1E293B' : '#E2E8F0';
  const axisTickColor = isDarkTheme ? '#94A3B8' : '#64748B';
  const axisLineColor = isDarkTheme ? '#334155' : '#CBD5E1';
  const cursorFill = isDarkTheme ? 'rgba(51, 65, 85, 0.35)' : 'rgba(226, 232, 240, 0.45)';

  const chartHeight = compact ? 184 : 224;

  return (
    <section
      data-testid="weekly-render-summary-chart"
      aria-label="Past 7 days render job durations"
      className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BarChart3 className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Weekly Render Duration Summary
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                Past 7 days
              </span>
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                {summary.totalJobs} {summary.totalJobs === 1 ? 'render' : 'renders'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {metric === 'render-time'
                  ? `${formatExportDurationMs(summary.totalExportTimeMs)} render time`
                  : `${formatVideoDurationSec(summary.totalVideoDurationSec)} rendered footage`}
              </span>
              {activePeakDay && (
                <>
                  <span aria-hidden="true">·</span>
                  <span data-testid="weekly-chart-peak-day">
                    Peak: {activePeakDay.dayLabel} (
                    {metric === 'render-time'
                      ? formatExportDurationMs(activePeakDay.totalExportTimeMs)
                      : formatVideoDurationSec(activePeakDay.totalVideoDurationSec)}
                    )
                  </span>
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Chart duration metric"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
          >
            <button
              type="button"
              data-testid="weekly-chart-metric-render-time"
              aria-pressed={metric === 'render-time'}
              onClick={() => setMetric('render-time')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                metric === 'render-time'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Clock className="h-3 w-3" />
              Render Time
            </button>
            <button
              type="button"
              data-testid="weekly-chart-metric-video-duration"
              aria-pressed={metric === 'video-duration'}
              onClick={() => setMetric('video-duration')}
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                metric === 'video-duration'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Film className="h-3 w-3" />
              Video Length
            </button>
          </div>

          {onOpenExportLog && (
            <button
              type="button"
              onClick={onOpenExportLog}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Full Log
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Hide weekly render summary"
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Bar Chart Body */}
      <div className={compact ? 'px-4 pt-3 pb-3' : 'px-4 pt-4 pb-3.5'}>
        <div
          data-testid="weekly-render-bar-chart-canvas"
          role="img"
          aria-label={`Bar chart showing daily ${
            metric === 'render-time' ? 'render processing time' : 'exported video length'
          } over the past 7 days`}
          className={compact ? 'h-[184px] w-full min-w-[240px]' : 'h-[224px] w-full min-w-[240px]'}
        >
          <ResponsiveContainer width="100%" height={chartHeight}>
            <BarChart
              data={summary.days}
              margin={{ top: 8, right: 12, left: -10, bottom: 2 }}
              barCategoryGap="26%"
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#94A3B8"
                strokeOpacity={0.25}
                vertical={false}
              />
              <XAxis
                dataKey="dayLabel"
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={{ stroke: axisLineColor }}
              />
              <YAxis
                domain={[0, maxValue]}
                tickFormatter={formatAxisSeconds}
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={false}
                width={48}
              />
              <Tooltip
                content={<WeeklyRenderTooltip metric={metric} />}
                cursor={{ fill: cursorFill }}
                wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
              />
              <Bar
                dataKey={dataKey}
                name={metric === 'render-time' ? 'Render Time' : 'Video Length'}
                radius={[5, 5, 0, 0]}
                maxBarSize={44}
                isAnimationActive={false}
              >
                {summary.days.map((day) => {
                  const val =
                    metric === 'render-time'
                      ? day.totalExportTimeSec
                      : day.totalVideoDurationSec;
                  const fill =
                    val <= 0
                      ? emptyBarColor
                      : day.isToday
                        ? activeBarColor
                        : secondaryBarColor;
                  return <Cell key={day.dateKey} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Footer Legend & Empty-Week Hint */}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {summary.totalJobs === 0 ? (
            <span data-testid="weekly-render-chart-empty-hint">
              Complete a render job in Video Studio to populate daily render durations over the past 7 days.
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2.5 w-2.5 rounded-xs ${
                    metric === 'render-time' ? 'bg-blue-600' : 'bg-indigo-600'
                  }`}
                  aria-hidden="true"
                />
                Today
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`h-2.5 w-2.5 rounded-xs ${
                    metric === 'render-time'
                      ? 'bg-blue-400 dark:bg-blue-500'
                      : 'bg-indigo-400 dark:bg-indigo-500'
                  }`}
                  aria-hidden="true"
                />
                Prior 6 days
              </span>
            </div>
          )}

          <span className="font-mono tabular-nums">
            {summary.activeDaysCount}/7 active days
            {summary.totalJobs > 0
              ? ` · Avg ${formatExportDurationMs(summary.avgExportTimeMs)} / job`
              : ''}
          </span>
        </div>
      </div>
    </section>
  );
};
