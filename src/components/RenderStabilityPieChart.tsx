import React, { useMemo } from 'react';
import { AlertCircle, CheckCircle2, PieChart as PieChartIcon } from 'lucide-react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  buildRenderStabilitySummary,
  RenderStabilitySlice,
  VideoExportLogEntry,
  VideoExportStatus,
} from '../lib/videoExportLog';

interface RenderStabilityPieChartProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  activeStatusFilter?: 'all' | VideoExportStatus;
  onFilterByStatus?: (status: 'all' | VideoExportStatus) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: RenderStabilitySlice }>;
  totalAttempts: number;
  canFilter: boolean;
}

const RenderStabilityTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  totalAttempts,
  canFilter,
}) => {
  if (!active || !payload || payload.length === 0 || totalAttempts === 0) return null;
  const slice = payload[0]?.payload;
  if (!slice) return null;

  const isFailed = slice.key === 'failed';

  return (
    <div className="max-w-[240px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xs">
      <div className="flex items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-1.5">
        <span
          className={`font-semibold ${
            isFailed
              ? 'text-red-700 dark:text-red-400'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {isFailed ? 'Failed Attempts' : 'Successful Exports'}
        </span>
        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {slice.percentage}%
        </span>
      </div>
      <div className="mt-1.5 flex items-center justify-between gap-4 text-[11px]">
        <span className="text-slate-500 dark:text-slate-400">Volume</span>
        <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
          {slice.count} of {totalAttempts} {totalAttempts === 1 ? 'attempt' : 'attempts'}
        </span>
      </div>
      {canFilter && (
        <p className="mt-1.5 border-t border-slate-100 dark:border-slate-800 pt-1 text-[10px] text-slate-400 dark:text-slate-500">
          Click slice to filter log table
        </p>
      )}
    </div>
  );
};

export const RenderStabilityPieChart: React.FC<RenderStabilityPieChartProps> = ({
  entries,
  isDarkTheme = false,
  activeStatusFilter = 'all',
  onFilterByStatus,
}) => {
  const summary = useMemo(() => buildRenderStabilitySummary(entries), [entries]);

  const successColor = isDarkTheme ? '#22C55E' : '#16A34A';
  const failedColor = isDarkTheme ? '#EF4444' : '#DC2626';
  const emptyTrackColor = isDarkTheme ? '#1E293B' : '#E2E8F0';

  const chartData = useMemo(() => {
    if (summary.totalAttempts === 0) {
      return [{ key: 'empty', name: 'No attempts', count: 1, percentage: 0 }];
    }
    return summary.slices.filter((slice) => slice.count > 0);
  }, [summary.slices, summary.totalAttempts]);

  const handleToggleStatus = (status: VideoExportStatus) => {
    if (!onFilterByStatus) return;
    onFilterByStatus(activeStatusFilter === status ? 'all' : status);
  };

  const stabilityTone =
    summary.totalAttempts === 0
      ? 'text-slate-500 dark:text-slate-400'
      : summary.successRatePct >= 90
        ? 'text-emerald-700 dark:text-emerald-400'
        : summary.successRatePct >= 70
          ? 'text-amber-700 dark:text-amber-400'
          : 'text-red-700 dark:text-red-400';

  const stabilityLabel =
    summary.totalAttempts === 0
      ? 'No data'
      : summary.successRatePct >= 90
        ? 'Healthy'
        : summary.successRatePct >= 70
          ? 'Degraded'
          : 'Attention needed';

  const latestFailure = summary.recentFailures[0] ?? null;

  return (
    <section
      data-testid="render-stability-pie-chart"
      aria-label="Successful versus failed render export ratio"
      className="flex flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <PieChartIcon className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Render Stability Ratio
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {summary.totalAttempts > 0
                  ? `${summary.totalAttempts} ${summary.totalAttempts === 1 ? 'attempt' : 'attempts'}`
                  : 'Success vs. Failed'}
              </span>
            </div>

            <p
              data-testid="render-stability-stats"
              className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400"
            >
              {summary.totalAttempts === 0 ? (
                <span>Track export reliability across completed and failed renders</span>
              ) : (
                <>
                  <span>{summary.successCount} succeeded</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      summary.failedCount > 0
                        ? 'font-medium text-red-700 dark:text-red-400'
                        : ''
                    }
                  >
                    {summary.failedCount} failed
                  </span>
                  {summary.totalAttempts > 10 && summary.recentSuccessRatePct !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Last 10: {summary.recentSuccessRatePct}%</span>
                    </>
                  )}
                </>
              )}
            </p>
          </div>
        </div>

        {onFilterByStatus && activeStatusFilter !== 'all' ? (
          <button
            type="button"
            data-testid="render-stability-clear-filter"
            onClick={() => onFilterByStatus('all')}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Showing {activeStatusFilter === 'failed' ? 'Failed' : 'Succeeded'} · Reset
          </button>
        ) : (
          <span
            data-testid="render-stability-status-label"
            className={`font-mono text-[11px] font-medium whitespace-nowrap shrink-0 ${stabilityTone}`}
          >
            {stabilityLabel}
          </span>
        )}
      </div>

      {/* Body: Donut Chart + Breakdown */}
      <div className="flex flex-1 flex-col justify-between px-4 pt-4 pb-3.5">
        <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[196px_1fr]">
          {/* Donut Chart */}
          <div
            data-testid="render-stability-pie-canvas"
            role="img"
            aria-label={
              summary.totalAttempts === 0
                ? 'Pie chart showing no recorded render attempts yet'
                : `Pie chart showing ${summary.successRatePct}% successful exports (${summary.successCount}) versus ${summary.failureRatePct}% failed attempts (${summary.failedCount})`
            }
            className="relative mx-auto h-[200px] w-[196px] shrink-0"
          >
            <ResponsiveContainer width="100%" height={200}>
              <PieChart>
                <Pie
                  data={chartData}
                  dataKey="count"
                  nameKey="name"
                  cx="50%"
                  cy="50%"
                  innerRadius={58}
                  outerRadius={84}
                  startAngle={90}
                  endAngle={-270}
                  paddingAngle={
                    summary.successCount > 0 && summary.failedCount > 0 ? 3 : 0
                  }
                  stroke="none"
                  isAnimationActive={false}
                  onClick={(entry: unknown) => {
                    if (summary.totalAttempts === 0 || !onFilterByStatus) return;
                    const key = (entry as { key?: string } | null)?.key;
                    if (key === 'success' || key === 'failed') {
                      handleToggleStatus(key);
                    }
                  }}
                >
                  {chartData.map((slice) => {
                    const fill =
                      slice.key === 'empty'
                        ? emptyTrackColor
                        : slice.key === 'failed'
                          ? failedColor
                          : successColor;
                    const isDimmed =
                      activeStatusFilter !== 'all' &&
                      slice.key !== 'empty' &&
                      activeStatusFilter !== slice.key;
                    return (
                      <Cell
                        key={slice.key}
                        fill={fill}
                        fillOpacity={isDimmed ? 0.35 : 1}
                        className={
                          summary.totalAttempts > 0 && onFilterByStatus
                            ? 'cursor-pointer transition-opacity'
                            : undefined
                        }
                      />
                    );
                  })}
                </Pie>
                {summary.totalAttempts > 0 && (
                  <Tooltip
                    content={
                      <RenderStabilityTooltip
                        totalAttempts={summary.totalAttempts}
                        canFilter={Boolean(onFilterByStatus)}
                      />
                    }
                    wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
                  />
                )}
              </PieChart>
            </ResponsiveContainer>

            {/* Centered KPI Readout */}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span
                data-testid="render-stability-rate-value"
                className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100"
              >
                {summary.totalAttempts > 0 ? `${summary.successRatePct}%` : '—'}
              </span>
              <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Success rate
              </span>
            </div>
          </div>

          {/* Right Breakdown */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              <button
                type="button"
                data-testid="render-stability-row-success"
                disabled={summary.totalAttempts === 0 || !onFilterByStatus}
                onClick={() => handleToggleStatus('success')}
                className={`flex w-full items-center justify-between gap-3 py-2 text-left transition-colors ${
                  activeStatusFilter === 'success'
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white'
                } disabled:cursor-default disabled:hover:text-slate-700 dark:disabled:hover:text-slate-200`}
              >
                <span className="flex min-w-0 items-center gap-2 text-xs font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="truncate">Successful exports</span>
                </span>
                <span className="flex shrink-0 items-baseline gap-2 font-mono tabular-nums">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {summary.successCount}
                  </span>
                  <span className="w-11 text-right text-[11px] text-slate-500 dark:text-slate-400">
                    {summary.totalAttempts > 0 ? `${summary.successRatePct}%` : '0%'}
                  </span>
                </span>
              </button>

              <button
                type="button"
                data-testid="render-stability-row-failed"
                disabled={summary.totalAttempts === 0 || !onFilterByStatus}
                onClick={() => handleToggleStatus('failed')}
                className={`flex w-full items-center justify-between gap-3 py-2 text-left transition-colors ${
                  activeStatusFilter === 'failed'
                    ? 'text-red-700 dark:text-red-300'
                    : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white'
                } disabled:cursor-default disabled:hover:text-slate-700 dark:disabled:hover:text-slate-200`}
              >
                <span className="flex min-w-0 items-center gap-2 text-xs font-medium">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
                  <span className="truncate">Failed attempts</span>
                </span>
                <span className="flex shrink-0 items-baseline gap-2 font-mono tabular-nums">
                  <span
                    className={`text-sm font-semibold ${
                      summary.failedCount > 0
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {summary.failedCount}
                  </span>
                  <span className="w-11 text-right text-[11px] text-slate-500 dark:text-slate-400">
                    {summary.totalAttempts > 0 ? `${summary.failureRatePct}%` : '0%'}
                  </span>
                </span>
              </button>
            </div>

            {/* Latest Failure Insight or Stability Note */}
            <div className="border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px]">
              {latestFailure ? (
                <div className="space-y-0.5">
                  <p className="font-medium text-slate-700 dark:text-slate-200">
                    Latest failure · <span className="font-mono">{latestFailure.preset}</span>
                  </p>
                  <p
                    title={latestFailure.errorMessage}
                    className="line-clamp-2 text-slate-500 dark:text-slate-400"
                  >
                    {latestFailure.errorMessage}
                  </p>
                </div>
              ) : summary.totalAttempts > 0 ? (
                <p className="text-slate-500 dark:text-slate-400">
                  All {summary.totalAttempts} recorded render{' '}
                  {summary.totalAttempts === 1 ? 'attempt' : 'attempts'} finished without errors.
                </p>
              ) : (
                <p className="text-slate-500 dark:text-slate-400">
                  Export results will automatically populate stability metrics as jobs finish or fail.
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Footer Legend */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {summary.totalAttempts === 0 ? (
            <span data-testid="render-stability-empty-hint">
              Complete or attempt a render in Video Studio to measure export stability.
            </span>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-xs bg-emerald-600 dark:bg-emerald-500"
                  aria-hidden="true"
                />
                Successful
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="h-2.5 w-2.5 rounded-xs bg-red-600 dark:bg-red-500"
                  aria-hidden="true"
                />
                Failed
              </span>
            </div>
          )}

          {summary.topFailurePreset ? (
            <span className="truncate font-mono text-[11px] text-slate-600 dark:text-slate-300">
              Most failures: {summary.topFailurePreset}
            </span>
          ) : (
            <span className="font-mono tabular-nums">
              Failure rate: {summary.totalAttempts > 0 ? `${summary.failureRatePct}%` : '—'}
            </span>
          )}
        </div>
      </div>
    </section>
  );
};
