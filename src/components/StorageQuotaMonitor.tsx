import React, { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Database,
  PieChart as PieChartIcon,
  RefreshCw,
} from 'lucide-react';
import {
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import { DriveStorageQuota } from '../types/drive';
import { formatBytes } from '../lib/format';
import {
  buildStorageVisualizationPieData,
  formatCategoryPercentage,
  FREE_SPACE_COLOR_HEX,
  StorageCategoryBreakdown,
  StoragePieDatum,
  StorageVisualizationScope,
  StorageVisualizationSliceId,
} from '../lib/storageBreakdown';

interface StorageQuotaMonitorProps {
  quota: DriveStorageQuota | null;
  breakdown: StorageCategoryBreakdown | null;
  loading: boolean;
  breakdownLoading?: boolean;
  error: string | null;
  isOnline?: boolean;
  onRefresh: () => void;
  onInspectCategory?: (categoryId: StorageVisualizationSliceId) => void;
  onOpenTrash?: () => void;
}

interface PieTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: StoragePieDatum }>;
  scope: StorageVisualizationScope;
}

const StoragePieTooltip: React.FC<PieTooltipProps> = ({ active, payload, scope }) => {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }

  const datum = payload[0].payload;
  const pctText = formatCategoryPercentage(datum.percentage, datum.value, 1);

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] shadow-md dark:border-slate-700 dark:bg-slate-900">
      <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
        <span
          className="h-2 w-2 shrink-0 rounded-xs"
          style={{ backgroundColor: datum.colorHex }}
          aria-hidden="true"
        />
        <span>{datum.name}</span>
      </div>
      <div className="mt-1 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
        {formatBytes(datum.value)} · {pctText} {scope === 'quota' ? 'of quota' : 'of used'}
      </div>
      {!datum.isFreeSpace && datum.quotaPercentage !== null && scope === 'used' && (
        <div className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
          {formatCategoryPercentage(datum.quotaPercentage, datum.value, 1)} of total quota
        </div>
      )}
      {!datum.isFreeSpace && (
        <div className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
          {datum.fileCount.toLocaleString()} file{datum.fileCount === 1 ? '' : 's'}
        </div>
      )}
    </div>
  );
};

export const StorageQuotaMonitor: React.FC<StorageQuotaMonitorProps> = ({
  quota,
  breakdown,
  loading,
  breakdownLoading = false,
  error,
  isOnline = true,
  onRefresh,
  onInspectCategory,
  onOpenTrash,
}) => {
  const [hoveredCategoryId, setHoveredCategoryId] =
    useState<StorageVisualizationSliceId | null>(null);
  const [selectedCategoryId, setSelectedCategoryId] =
    useState<StorageVisualizationSliceId | null>(null);
  const [vizScope, setVizScope] = useState<StorageVisualizationScope>('used');
  const [vizCollapsed, setVizCollapsed] = useState(false);

  const usageBytes = quota ? Number(quota.usage || 0) : 0;
  const limitBytes = quota?.limit ? Number(quota.limit) : 0;
  const driveBytes = quota?.usageInDrive ? Number(quota.usageInDrive) : null;
  const trashBytes = quota?.usageInDriveTrash ? Number(quota.usageInDriveTrash) : null;

  const hasLimit = Number.isFinite(limitBytes) && limitBytes > 0;
  const rawPct = hasLimit ? (usageBytes / limitBytes) * 100 : 0;
  const clampedPct = Math.min(100, Math.max(0, rawPct));

  const isCritical = hasLimit && rawPct >= 95;
  const isWarning = hasLimit && rawPct >= 80 && rawPct < 95;

  const barColorClass = isCritical
    ? 'bg-red-600'
    : isWarning
      ? 'bg-amber-600'
      : 'bg-blue-600';

  const statusTextColorClass = isCritical
    ? 'text-red-700 dark:text-red-400'
    : isWarning
      ? 'text-amber-700 dark:text-amber-400'
      : 'text-slate-900 dark:text-slate-100';

  const effectiveScope: StorageVisualizationScope = hasLimit ? vizScope : 'used';

  const pieData = useMemo(
    () =>
      buildStorageVisualizationPieData(breakdown, {
        scope: effectiveScope,
        quota,
      }),
    [breakdown, effectiveScope, quota]
  );

  const activeCategoryId = hoveredCategoryId ?? selectedCategoryId;

  const focusedSlice = useMemo(() => {
    if (pieData.length === 0) return null;
    if (activeCategoryId) {
      const matched = pieData.find((d) => d.id === activeCategoryId);
      if (matched) return matched;
    }
    return pieData[0];
  }, [pieData, activeCategoryId]);

  const freeSlice = useMemo(
    () => pieData.find((d) => d.id === 'free') ?? null,
    [pieData]
  );

  const breakdownSummaryLabel = pieData
    .map((seg) => `${seg.name} ${formatCategoryPercentage(seg.percentage, seg.value, 0)}`)
    .join(', ');

  const toggleCategorySelection = (id: StorageVisualizationSliceId, hasBytes: boolean) => {
    if (!hasBytes) return;
    setSelectedCategoryId((prev) => (prev === id ? null : id));
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
          <Database className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          <span>Drive Storage</span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {quota && (
            <span className={`font-mono font-semibold tabular-nums ${statusTextColorClass}`}>
              {hasLimit ? `${clampedPct.toFixed(1)}%` : 'Unlimited'}
            </span>
          )}
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || breakdownLoading || !isOnline}
            title={isOnline ? 'Refresh storage quota & category breakdown' : 'Offline'}
            aria-label="Refresh storage quota"
            className="rounded p-0.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-700 dark:hover:text-slate-200"
          >
            <RefreshCw
              className={`h-3 w-3 ${loading || breakdownLoading ? 'animate-spin' : ''}`}
            />
          </button>
        </div>
      </div>

      {!isOnline && !quota ? (
        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
          Offline — quota check paused.
        </p>
      ) : error && !quota ? (
        <div className="mt-2 text-[11px] text-red-600 dark:text-red-400">
          <span>Unable to load quota.</span>{' '}
          <button
            type="button"
            onClick={onRefresh}
            className="font-semibold underline hover:text-red-700 dark:hover:text-red-300"
          >
            Retry
          </button>
        </div>
      ) : loading && !quota ? (
        <div className="mt-2.5 space-y-2 animate-pulse">
          <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-700" />
          <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-700" />
        </div>
      ) : quota ? (
        <>
          {hasLimit && (
            <div
              className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
              role="progressbar"
              aria-valuenow={Math.round(clampedPct)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Google Drive storage used percentage"
            >
              <div
                className={`h-full w-full origin-left transition-transform duration-200 ${barColorClass}`}
                style={{ transform: `scaleX(${clampedPct / 100})` }}
              />
            </div>
          )}

          <p className="mt-2 font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
            {hasLimit
              ? `${formatBytes(usageBytes)} of ${formatBytes(limitBytes)}`
              : `${formatBytes(usageBytes)} used`}
          </p>

          {(isCritical || isWarning) && (
            <p
              className={`mt-1 text-[11px] font-medium ${
                isCritical ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'
              }`}
            >
              {isCritical ? 'Storage almost full' : 'Approaching storage limit'}
            </p>
          )}

          {(driveBytes !== null || trashBytes !== null) && (
            <p className="mt-1 flex items-center gap-1.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
              {driveBytes !== null && <span>Drive {formatBytes(driveBytes)}</span>}
              {driveBytes !== null && trashBytes !== null && (
                <span aria-hidden="true">·</span>
              )}
              {trashBytes !== null &&
                (onOpenTrash ? (
                  <button
                    type="button"
                    data-testid="storage-open-trash-btn"
                    onClick={onOpenTrash}
                    className="underline decoration-slate-300 underline-offset-2 hover:text-blue-600 dark:decoration-slate-600 dark:hover:text-blue-400"
                    title="Inspect trashed files to reclaim storage"
                  >
                    Trash {formatBytes(trashBytes)}
                  </button>
                ) : (
                  <span>Trash {formatBytes(trashBytes)}</span>
                ))}
            </p>
          )}

          {/* Visualization Section: Recharts Storage Breakdown Pie Chart */}
          <section
            data-testid="storage-visualization-section"
            aria-label="Storage Visualization"
            className="mt-2.5 border-t border-slate-200 pt-2.5 dark:border-slate-700"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                data-testid="storage-viz-toggle"
                aria-expanded={!vizCollapsed}
                onClick={() => setVizCollapsed((c) => !c)}
                className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-800 hover:text-slate-950 dark:text-slate-200 dark:hover:text-white"
              >
                <PieChartIcon
                  className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400"
                  aria-hidden="true"
                />
                <span className="truncate">Visualization</span>
                {vizCollapsed ? (
                  <ChevronDown className="h-3 w-3 shrink-0 text-slate-400" />
                ) : (
                  <ChevronUp className="h-3 w-3 shrink-0 text-slate-400" />
                )}
              </button>

              {breakdown && breakdown.totalCategorizedBytes > 0 && (
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  {breakdown.scannedFileCount.toLocaleString()} files
                </span>
              )}
            </div>

            {!vizCollapsed && (
              <>
                {hasLimit && breakdown && pieData.length > 0 && (
                  <div
                    data-testid="storage-viz-scope-toggle"
                    role="group"
                    aria-label="Visualization percentage basis"
                    className="mt-2 grid grid-cols-2 gap-1 rounded-md bg-slate-200/70 p-0.5 dark:bg-slate-900/70"
                  >
                    <button
                      type="button"
                      data-testid="storage-viz-scope-used"
                      aria-pressed={effectiveScope === 'used'}
                      onClick={() => {
                        setVizScope('used');
                        setSelectedCategoryId(null);
                      }}
                      className={`rounded px-2 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        effectiveScope === 'used'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      Used Share
                    </button>
                    <button
                      type="button"
                      data-testid="storage-viz-scope-quota"
                      aria-pressed={effectiveScope === 'quota'}
                      onClick={() => {
                        setVizScope('quota');
                        setSelectedCategoryId(null);
                      }}
                      className={`rounded px-2 py-1 text-[10px] font-medium transition-colors whitespace-nowrap ${
                        effectiveScope === 'quota'
                          ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      Total Quota
                    </button>
                  </div>
                )}

                {breakdownLoading && !breakdown ? (
                  <div className="mt-2.5 flex flex-col items-center gap-2 animate-pulse">
                    <div className="h-28 w-28 rounded-full border-[14px] border-slate-200 dark:border-slate-700" />
                    <div className="h-2.5 w-full rounded bg-slate-200 dark:bg-slate-700" />
                    <div className="h-2.5 w-5/6 rounded bg-slate-200 dark:bg-slate-700" />
                  </div>
                ) : breakdown && pieData.length > 0 ? (
                  <>
                    <div
                      data-testid="storage-pie-chart"
                      className="relative mt-2 h-[148px] w-full min-w-[140px]"
                      role="img"
                      aria-label={`Storage usage by category: ${breakdownSummaryLabel}`}
                      onMouseLeave={() => setHoveredCategoryId(null)}
                    >
                      <ResponsiveContainer width="100%" height={148}>
                        <PieChart>
                          <Pie
                            data={pieData}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            innerRadius={40}
                            outerRadius={60}
                            paddingAngle={pieData.length > 1 ? 2 : 0}
                            stroke="none"
                            isAnimationActive={false}
                            onMouseEnter={(_, index) => {
                              const item = pieData[index];
                              if (item) setHoveredCategoryId(item.id);
                            }}
                            onClick={(_, index) => {
                              const item = pieData[index];
                              if (item) toggleCategorySelection(item.id, item.value > 0);
                            }}
                          >
                            {pieData.map((entry) => (
                              <Cell
                                key={entry.id}
                                fill={entry.colorHex}
                                fillOpacity={
                                  activeCategoryId && activeCategoryId !== entry.id
                                    ? 0.32
                                    : 1
                                }
                                style={{
                                  cursor: 'pointer',
                                  transition: 'fill-opacity 150ms ease',
                                }}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            content={<StoragePieTooltip scope={effectiveScope} />}
                            wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
                          />
                        </PieChart>
                      </ResponsiveContainer>

                      {focusedSlice && (
                        <div
                          data-testid="storage-pie-center-summary"
                          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center"
                        >
                          <span className="font-mono text-xs font-bold tabular-nums text-slate-900 dark:text-slate-100">
                            {formatCategoryPercentage(
                              focusedSlice.percentage,
                              focusedSlice.value,
                              0
                            )}
                          </span>
                          <span className="max-w-[70px] truncate text-[10px] font-medium text-slate-600 dark:text-slate-300">
                            {focusedSlice.name}
                          </span>
                          <span className="font-mono text-[9px] tabular-nums text-slate-400 dark:text-slate-500">
                            {formatBytes(focusedSlice.value)}
                          </span>
                        </div>
                      )}
                    </div>

                    <ul
                      data-testid="storage-breakdown-legend"
                      className="mt-1.5 space-y-1.5"
                      onMouseLeave={() => setHoveredCategoryId(null)}
                    >
                      {breakdown.segments.map((seg) => {
                        const displayPct =
                          effectiveScope === 'quota' && hasLimit
                            ? Math.min(100, (seg.bytes / limitBytes) * 100)
                            : seg.percentage;
                        const pctLabel = formatCategoryPercentage(displayPct, seg.bytes, 0);
                        const isHighlighted = activeCategoryId === seg.id;
                        const isPinned = selectedCategoryId === seg.id;

                        return (
                          <li
                            key={seg.id}
                            data-testid={`storage-legend-${seg.id}`}
                            onMouseEnter={() => {
                              if (seg.bytes > 0) setHoveredCategoryId(seg.id);
                            }}
                            onClick={() => toggleCategorySelection(seg.id, seg.bytes > 0)}
                            className={`rounded px-1.5 py-1 text-[11px] transition-colors ${
                              seg.bytes > 0 ? 'cursor-pointer' : ''
                            } ${
                              isHighlighted
                                ? 'bg-slate-200/75 dark:bg-slate-700/60'
                                : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-xs ${seg.dotClass}`}
                                  aria-hidden="true"
                                />
                                <span
                                  className={`truncate ${
                                    isPinned ? 'font-semibold text-slate-900 dark:text-white' : ''
                                  }`}
                                >
                                  {seg.label}
                                </span>
                              </span>
                              <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-700 dark:text-slate-200">
                                {formatBytes(seg.bytes)}{' '}
                                <span className="text-slate-500 dark:text-slate-400">
                                  ({pctLabel})
                                </span>
                              </span>
                            </div>
                            <div
                              aria-hidden="true"
                              className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/70"
                            >
                              <div
                                className="h-full w-full origin-left rounded-full transition-transform duration-150"
                                style={{
                                  backgroundColor: seg.colorHex,
                                  transform: `scaleX(${Math.min(1, Math.max(0, displayPct / 100))})`,
                                }}
                              />
                            </div>
                          </li>
                        );
                      })}

                      {effectiveScope === 'quota' && freeSlice && (
                        <li
                          data-testid="storage-legend-free"
                          onMouseEnter={() => setHoveredCategoryId('free')}
                          onClick={() => toggleCategorySelection('free', freeSlice.value > 0)}
                          className={`cursor-pointer rounded px-1.5 py-1 text-[11px] transition-colors ${
                            activeCategoryId === 'free'
                              ? 'bg-slate-200/75 dark:bg-slate-700/60'
                              : 'hover:bg-slate-100/80 dark:hover:bg-slate-800/80'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex min-w-0 items-center gap-1.5 text-slate-600 dark:text-slate-400">
                              <span
                                className="h-2 w-2 shrink-0 rounded-xs"
                                style={{ backgroundColor: FREE_SPACE_COLOR_HEX }}
                                aria-hidden="true"
                              />
                              <span className="truncate">Available</span>
                            </span>
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-300">
                              {formatBytes(freeSlice.value)}{' '}
                              <span className="text-slate-500 dark:text-slate-400">
                                ({formatCategoryPercentage(freeSlice.percentage, freeSlice.value, 0)})
                              </span>
                            </span>
                          </div>
                          <div
                            aria-hidden="true"
                            className="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-700/70"
                          >
                            <div
                              className="h-full w-full origin-left rounded-full transition-transform duration-150"
                              style={{
                                backgroundColor: FREE_SPACE_COLOR_HEX,
                                transform: `scaleX(${Math.min(1, Math.max(0, freeSlice.percentage / 100))})`,
                              }}
                            />
                          </div>
                        </li>
                      )}
                    </ul>

                    {onInspectCategory &&
                      selectedCategoryId &&
                      selectedCategoryId !== 'free' && (
                        <div
                          data-testid="storage-category-drilldown-bar"
                          className="mt-2 flex items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-1.5 text-[11px] dark:border-blue-800/70 dark:bg-blue-950/40"
                        >
                          <span className="truncate font-medium text-blue-900 dark:text-blue-200">
                            {breakdown.segments.find((s) => s.id === selectedCategoryId)?.label ??
                              selectedCategoryId}
                          </span>
                          <button
                            type="button"
                            data-testid="storage-category-inspect-btn"
                            onClick={() => onInspectCategory(selectedCategoryId)}
                            className="inline-flex items-center gap-1 shrink-0 rounded bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                          >
                            Filter in Drive
                            <ArrowUpRight className="h-3 w-3" />
                          </button>
                        </div>
                      )}

                    {breakdown.truncated && (
                      <p className="mt-1.5 text-[10px] text-slate-400 dark:text-slate-500">
                        Based on first {breakdown.scannedFileCount.toLocaleString()} files
                      </p>
                    )}
                  </>
                ) : breakdown ? (
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    No file size usage recorded yet.
                  </p>
                ) : !isOnline ? (
                  <p className="mt-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    Reconnect to load category breakdown.
                  </p>
                ) : null}
              </>
            )}
          </section>
        </>
      ) : null}
    </div>
  );
};
