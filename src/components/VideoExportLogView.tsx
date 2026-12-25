import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  Check,
  Clock,
  Download,
  FileJson,
  FileVideo,
  Film,
  HardDrive,
  Lightbulb,
  Play,
  Printer,
  RotateCcw,
  Search,
  ShieldAlert,
  StickyNote,
  Timer,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react';
import {
  buildPresetLeaderboard,
  buildVideoExportLogCsv,
  computeSessionTotalDurations,
  computeVideoExportProductivity,
  ExportLogDateRange,
  filterVideoExportLogByDateRange,
  formatExportDurationMs,
  formatRenderTimePerVideoSec,
  formatVideoDurationSec,
  formatVideoExportLogCsvFilename,
  formatVideoExportLogJsonFilename,
  getVideoExportStatus,
  parseVideoExportLogBackup,
  serializeVideoExportLogBackup,
  VideoExportFormat,
  VideoExportLogEntry,
  VideoExportStatus,
} from '../lib/videoExportLog';
import {
  analyzeRenderBottlenecks,
  buildFailureDiagnostics,
  computePeriodOverPeriodDeltas,
  PeriodDeltaMetric,
} from '../lib/exportLogInsights';
import { formatBytes, formatRelativeDate } from '../lib/format';
import { ToastItem } from '../types/drive';
import { WeeklyRenderSummaryChart } from './WeeklyRenderSummaryChart';
import { RenderVarianceChart } from './RenderVarianceChart';
import { RenderTimeHistogramChart } from './RenderTimeHistogramChart';
import { RenderStabilityPieChart } from './RenderStabilityPieChart';
import { RenderEfficiencyPanel } from './RenderEfficiencyPanel';
import { ExportSizeEfficiencyChart } from './ExportSizeEfficiencyChart';

type ExportLogSortKey = 'newest' | 'largest' | 'longest' | 'fastest';

export interface ReapplyExportPresetPayload {
  preset: string;
  resolution: string;
  width?: number;
  height?: number;
  fps?: number;
  format: VideoExportFormat;
  useSafeFallback?: boolean;
}

interface VideoExportLogViewProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  onDeleteEntry: (entryId: string) => void;
  onClearAll: () => void;
  onImportEntries?: (imported: VideoExportLogEntry[]) => void;
  onUpdateEntryNote?: (entryId: string, note: string) => void;
  onApplyPresetToEditor?: (payload: ReapplyExportPresetPayload) => void;
  onBackToEditor: () => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
}

function formatExactTimestamp(ts: number): string {
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const VideoExportLogView: React.FC<VideoExportLogViewProps> = ({
  entries,
  isDarkTheme = false,
  onDeleteEntry,
  onClearAll,
  onImportEntries,
  onUpdateEntryNote,
  onApplyPresetToEditor,
  onBackToEditor,
  onNotify,
}) => {
  const [dateRange, setDateRange] = useState<ExportLogDateRange>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<'all' | VideoExportFormat>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | VideoExportStatus>('all');
  const [sortBy, setSortBy] = useState<ExportLogSortKey>('newest');
  const [confirmClear, setConfirmClear] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const jsonFileInputRef = useRef<HTMLInputElement | null>(null);

  const rangeEntries = useMemo(
    () => filterVideoExportLogByDateRange(entries, dateRange),
    [entries, dateRange]
  );

  const stats = useMemo(
    () => computeVideoExportProductivity(rangeEntries),
    [rangeEntries]
  );
  const periodComparison = useMemo(
    () => computePeriodOverPeriodDeltas(entries, dateRange),
    [entries, dateRange]
  );
  const bottleneckInsights = useMemo(
    () => analyzeRenderBottlenecks(rangeEntries),
    [rangeEntries]
  );
  const failureDiagnostics = useMemo(
    () => buildFailureDiagnostics(rangeEntries),
    [rangeEntries]
  );
  const presetLeaderboard = useMemo(
    () => buildPresetLeaderboard(rangeEntries),
    [rangeEntries]
  );
  const sessionTotalsByEntryId = useMemo(
    () => computeSessionTotalDurations(rangeEntries),
    [rangeEntries]
  );

  const renderDeltaBadge = (
    delta: PeriodDeltaMetric,
    lowerIsBetter = false
  ) => {
    if (delta.direction === 'flat' && delta.currentValue === 0 && delta.previousValue === 0) {
      return null;
    }
    const isPositive =
      delta.direction === 'flat'
        ? null
        : lowerIsBetter
          ? delta.direction === 'down'
          : delta.direction === 'up';
    const colorClass =
      isPositive === null
        ? 'text-slate-500 dark:text-slate-400'
        : isPositive
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-amber-700 dark:text-amber-400';
    return (
      <span
        data-testid="kpi-period-delta"
        className={`font-mono text-[10px] font-semibold tabular-nums ${colorClass}`}
        title={`Change ${periodComparison.windowLabel}`}
      >
        {delta.label} {periodComparison.windowLabel}
      </span>
    );
  };

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = rangeEntries.filter((entry) => {
      if (formatFilter !== 'all' && entry.format !== formatFilter) return false;
      if (statusFilter !== 'all' && getVideoExportStatus(entry) !== statusFilter) {
        return false;
      }
      if (q) {
        const matchesName = entry.filename.toLowerCase().includes(q);
        const matchesPreset = entry.preset.toLowerCase().includes(q);
        const matchesRes = entry.resolution.toLowerCase().includes(q);
        const matchesErr = (entry.errorMessage ?? '').toLowerCase().includes(q);
        const matchesNotes = (entry.notes ?? '').toLowerCase().includes(q);
        if (!matchesName && !matchesPreset && !matchesRes && !matchesErr && !matchesNotes) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...list];
    if (sortBy === 'largest') {
      sorted.sort((a, b) => b.fileSizeBytes - a.fileSizeBytes || b.exportedAt - a.exportedAt);
    } else if (sortBy === 'longest') {
      sorted.sort((a, b) => b.durationSec - a.durationSec || b.exportedAt - a.exportedAt);
    } else if (sortBy === 'fastest') {
      sorted.sort((a, b) => a.exportTimeMs - b.exportTimeMs || b.exportedAt - a.exportedAt);
    } else {
      sorted.sort((a, b) => b.exportedAt - a.exportedAt);
    }
    return sorted;
  }, [rangeEntries, formatFilter, statusFilter, searchQuery, sortBy]);

  const hasActiveFilters =
    dateRange !== 'all' ||
    formatFilter !== 'all' ||
    statusFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const handleExportCsv = () => {
    const target = filteredEntries.length > 0 ? filteredEntries : rangeEntries;
    if (target.length === 0) return;

    const csvContent = buildVideoExportLogCsv(target, { includeBom: true });
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const filename = formatVideoExportLogCsvFilename(new Date());
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    onNotify?.({
      variant: 'success',
      title: 'Video Export Log exported',
      description: `Saved ${target.length} render ${target.length === 1 ? 'record' : 'records'} to ${filename}.`,
    });
  };

  const handleExportJson = () => {
    if (entries.length === 0) return;

    const jsonContent = serializeVideoExportLogBackup(entries, new Date());
    const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const filename = formatVideoExportLogJsonFilename(new Date());
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);

    onNotify?.({
      variant: 'success',
      title: 'Full analytics backup saved',
      description: `Backed up all ${entries.length} log ${entries.length === 1 ? 'entry' : 'entries'} to ${filename}.`,
    });
  };

  const handleImportJsonFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !onImportEntries) return;

    try {
      const text = await file.text();
      const { entries: parsed, error } = parseVideoExportLogBackup(text);
      if (error || parsed.length === 0) {
        onNotify?.({
          variant: 'error',
          title: 'Backup import failed',
          description: error || 'No valid export log records were found.',
        });
        return;
      }
      onImportEntries(parsed);
      onNotify?.({
        variant: 'success',
        title: 'Export log restored',
        description: `Imported ${parsed.length} render ${parsed.length === 1 ? 'record' : 'records'} from ${file.name}.`,
      });
    } catch {
      onNotify?.({
        variant: 'error',
        title: 'Backup import failed',
        description: 'Could not read the selected JSON file.',
      });
    }
  };

  const handlePrintReport = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  const dateRangeLabel =
    dateRange === '7d'
      ? 'Last 7 days'
      : dateRange === '30d'
        ? 'Last 30 days'
        : 'All time';

  return (
    <section
      data-testid="video-export-log-view"
      aria-label="Video Export Log"
      className="flex flex-1 flex-col gap-5 p-6"
    >
      {/* Print-only executive report header */}
      <div className="hidden print:block border-b border-slate-300 pb-3">
        <h1 className="text-lg font-bold text-slate-900">
          DriveCut Studio — Video Export Performance Report
        </h1>
        <p className="mt-0.5 font-mono text-xs text-slate-600">
          Timeframe: {dateRangeLabel} · Generated {new Date().toLocaleString()} ·{' '}
          {stats.totalExports} completed / {stats.totalAttempts} total attempts
        </p>
      </div>

      {/* Shared Timeframe & Analytics Report Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 print:hidden">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <CalendarRange className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
            <span>Timeframe</span>
          </div>
          <div
            role="group"
            aria-label="Analytics date range"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5"
          >
            {(
              [
                { id: '7d', label: 'Last 7 days' },
                { id: '30d', label: 'Last 30 days' },
                { id: 'all', label: 'All time' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`export-log-range-${opt.id}`}
                aria-pressed={dateRange === opt.id}
                onClick={() => setDateRange(opt.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  dateRange === opt.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            Showing {rangeEntries.length} of {entries.length}{' '}
            {entries.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 print:hidden">
          <input
            ref={jsonFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => {
              void handleImportJsonFile(e);
            }}
            className="hidden"
          />
          {onImportEntries && (
            <button
              type="button"
              data-testid="video-export-log-import-json-btn"
              onClick={() => jsonFileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </button>
          )}
          <button
            type="button"
            data-testid="video-export-log-export-json-btn"
            onClick={handleExportJson}
            disabled={entries.length === 0}
            title={`Download a complete JSON backup of all ${entries.length} export log records`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <FileJson className="h-3.5 w-3.5" />
            Backup JSON ({entries.length})
          </button>
          <button
            type="button"
            data-testid="video-export-log-print-btn"
            onClick={handlePrintReport}
            disabled={rangeEntries.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            Print Report
          </button>
        </div>
      </div>
      {/* Productivity Summary Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <div
          data-testid="export-log-stat-total"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Completed Renders</span>
            <Film className="h-4 w-4 text-blue-600 dark:text-blue-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stats.totalExports}
            </p>
            {renderDeltaBadge(periodComparison.exportsDelta)}
          </div>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {stats.exportsToday} today · {stats.exportsLast7Days} in 7d
            {stats.failedExports > 0 ? ` · ${stats.failedExports} failed` : ''}
          </p>
        </div>

        <div
          data-testid="export-log-stat-duration"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Footage Rendered</span>
            <Clock className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {formatVideoDurationSec(stats.totalDurationSec)}
            </p>
            {renderDeltaBadge(periodComparison.footageDelta)}
          </div>
          <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-slate-400">
            {stats.mostUsedPreset ? `Top preset: ${stats.mostUsedPreset}` : 'No preset history yet'}
          </p>
        </div>

        <div
          data-testid="export-log-stat-size"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Total Output Size</span>
            <HardDrive className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {formatBytes(stats.totalBytes)}
            </p>
            {renderDeltaBadge(periodComparison.bytesDelta)}
          </div>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            {stats.totalExports > 0
              ? `Avg ${formatBytes(Math.round(stats.totalBytes / stats.totalExports))} / export`
              : '0 B average'}
          </p>
        </div>

        <div
          data-testid="export-log-stat-time"
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"
        >
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Average Export Time</span>
            <Timer className="h-4 w-4 text-amber-600 dark:text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900 dark:text-slate-100">
              {stats.totalExports > 0 ? formatExportDurationMs(stats.avgExportTimeMs) : '—'}
            </p>
            {renderDeltaBadge(periodComparison.avgTimeDelta, true)}
          </div>
          <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
            Total render time: {stats.totalExports > 0 ? formatExportDurationMs(stats.totalExportTimeMs) : '0.0s'}
          </p>
        </div>
      </div>

      {/* Render Time per Second of Video & Future Duration Estimator */}
      <RenderEfficiencyPanel entries={rangeEntries} />

      {/* Automated Bottleneck & Outlier Diagnostics */}
      {bottleneckInsights.length > 0 && (
        <section
          data-testid="render-bottleneck-diagnostics"
          aria-label="Automated render bottleneck diagnostics"
          className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Lightbulb className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Render Bottleneck Diagnostics & Optimization Advice
              </h2>
            </div>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {bottleneckInsights.length} insight{bottleneckInsights.length === 1 ? '' : 's'}
            </span>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {bottleneckInsights.map((item) => (
              <li key={item.id} className="flex items-start gap-3 px-4 py-3 text-xs">
                <AlertTriangle
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    item.severity === 'high'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-blue-600 dark:text-blue-400'
                  }`}
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="font-semibold text-slate-900 dark:text-slate-100">
                    {item.title}
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    {item.detail}
                  </p>
                  <p className="text-[11px] font-medium text-blue-700 dark:text-blue-400">
                    Tip: {item.recommendation}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Analytics Charts: Past-Week Duration, Preset Variance, Render Stability, Time Distribution & Bitrate Efficiency */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <WeeklyRenderSummaryChart entries={rangeEntries} isDarkTheme={isDarkTheme} />
        <RenderVarianceChart
          entries={rangeEntries}
          isDarkTheme={isDarkTheme}
          onInspectExport={(filename) => {
            setFormatFilter('all');
            setStatusFilter('all');
            setSearchQuery(filename);
          }}
          onFilterByPreset={(preset) => {
            setFormatFilter('all');
            setStatusFilter('all');
            setSearchQuery(preset);
          }}
        />
        <RenderStabilityPieChart
          entries={rangeEntries}
          isDarkTheme={isDarkTheme}
          activeStatusFilter={statusFilter}
          onFilterByStatus={(nextStatus) => setStatusFilter(nextStatus)}
        />
        <RenderTimeHistogramChart
          entries={rangeEntries}
          isDarkTheme={isDarkTheme}
          onInspectProject={(filename) => {
            setFormatFilter('all');
            setStatusFilter('all');
            setSearchQuery(filename);
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <ExportSizeEfficiencyChart
          entries={rangeEntries}
          isDarkTheme={isDarkTheme}
          onInspectExport={(filename) => {
            setFormatFilter('all');
            setStatusFilter('all');
            setSearchQuery(filename);
          }}
        />

        {/* Failure Diagnostics Breakdown */}
        <section
          data-testid="failure-diagnostics-panel"
          aria-label="Export failure reason breakdown"
          className="flex flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-red-600 dark:text-red-400" />
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Failure Reason Breakdown
                </h2>
                <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  {failureDiagnostics.length > 0
                    ? `${stats.failedExports} failed attempt${stats.failedExports === 1 ? '' : 's'} grouped by root cause`
                    : 'No failed exports recorded in this timeframe'}
                </p>
              </div>
            </div>
            {onApplyPresetToEditor && failureDiagnostics.length > 0 && (
              <button
                type="button"
                data-testid="apply-safe-fallback-preset-btn"
                onClick={() =>
                  onApplyPresetToEditor({
                    preset: 'Safe 1080p WebM Fallback',
                    resolution: '1920×1080',
                    width: 1920,
                    height: 1080,
                    fps: 30,
                    format: 'webm',
                    useSafeFallback: true,
                  })
                }
                className="rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 whitespace-nowrap"
              >
                Apply Safe Fallback
              </button>
            )}
          </div>

          <div className="flex-1 p-4">
            {failureDiagnostics.length === 0 ? (
              <div className="flex h-full min-h-[168px] flex-col items-center justify-center text-center">
                <Check className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
                <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  100% clean render pipeline
                </p>
                <p className="mt-0.5 max-w-xs text-[11px] text-slate-500 dark:text-slate-400">
                  If an export ever fails, root causes and one-click safe fallback fixes will appear here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {failureDiagnostics.map((group) => (
                  <li key={group.category} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {group.category}
                      </span>
                      <span className="font-mono text-[11px] tabular-nums text-red-700 dark:text-red-400">
                        {group.count} ({group.sharePct}%)
                      </span>
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      Presets: {group.presets.join(', ')} · {group.latestMessage}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                      Fix: {group.recommendedAction}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      {/* Preset Comparison Leaderboard */}
      {presetLeaderboard.length > 0 && (
        <section
          data-testid="preset-leaderboard-section"
          aria-label="Preset performance comparison leaderboard"
          className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-2.5">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Preset Performance Leaderboard
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {presetLeaderboard.length}{' '}
                {presetLeaderboard.length === 1 ? 'preset' : 'presets'} · Click a row to filter log
              </span>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-2">Preset</th>
                  <th className="px-4 py-2 text-right">Attempts</th>
                  <th className="px-4 py-2 text-right">Speed (× RT)</th>
                  <th className="px-4 py-2 text-right">Render / 1s Video</th>
                  <th className="px-4 py-2 text-right">Avg Size / Min</th>
                  <th className="px-4 py-2 text-right">Avg Export Time</th>
                  <th className="px-4 py-2 text-right">Failure Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {presetLeaderboard.map((row) => {
                  const isActivePreset =
                    searchQuery.trim().toLowerCase() === row.preset.trim().toLowerCase();
                  return (
                  <tr
                    key={row.preset}
                    tabIndex={0}
                    aria-selected={isActivePreset}
                    onClick={() => {
                      setSearchQuery(isActivePreset ? '' : row.preset);
                      setStatusFilter('all');
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSearchQuery(isActivePreset ? '' : row.preset);
                        setStatusFilter('all');
                      }
                    }}
                    className={`cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                      isActivePreset
                        ? 'bg-blue-50/70 dark:bg-blue-950/35'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                      {row.preset}
                      {isActivePreset && (
                        <span className="ml-2 text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                          Filtered
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {row.successCount}/{row.totalAttempts}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-medium tabular-nums text-teal-700 dark:text-teal-400">
                      {row.realtimeSpeedMultiplier !== null
                        ? `${row.realtimeSpeedMultiplier}×`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {row.avgMsPerVideoSec > 0
                        ? `${formatRenderTimePerVideoSec(row.avgMsPerVideoSec)} / s`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {row.avgMbPerMin !== null ? `${row.avgMbPerMin} MB/min` : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-blue-700 dark:text-blue-300">
                      {row.successCount > 0
                        ? formatExportDurationMs(row.avgExportTimeMs)
                        : '—'}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono font-medium tabular-nums ${
                        row.failureRatePct > 0
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-emerald-700 dark:text-emerald-400'
                      }`}
                    >
                      {row.failureRatePct}%
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Main Log Card */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by filename, preset, resolution..."
                aria-label="Filter video export log"
                className="h-8 w-64 max-w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:focus:border-blue-500"
              />
            </div>

            <div
              role="group"
              aria-label="Filter by video format"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'mp4', label: 'MP4' },
                  { id: 'webm', label: 'WebM' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFormatFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    formatFilter === tab.id
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              role="group"
              aria-label="Filter by export status"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5"
            >
              {(
                [
                  { id: 'all', label: 'All Status' },
                  { id: 'success', label: 'Succeeded' },
                  { id: 'failed', label: 'Failed' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`export-log-status-filter-${tab.id}`}
                  onClick={() => setStatusFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === tab.id
                      ? tab.id === 'failed'
                        ? 'bg-red-600 text-white'
                        : 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as ExportLogSortKey)}
              aria-label="Sort video export log"
              className="h-8 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
            >
              <option value="newest">Newest first</option>
              <option value="largest">Largest file size</option>
              <option value="longest">Longest duration</option>
              <option value="fastest">Fastest export time</option>
            </select>

            {hasActiveFilters && (
              <button
                type="button"
                data-testid="export-log-reset-filters-btn"
                onClick={() => {
                  setDateRange('all');
                  setSearchQuery('');
                  setFormatFilter('all');
                  setStatusFilter('all');
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {entries.length > 0 && (
              <>
                <button
                  type="button"
                  data-testid="video-export-log-csv-btn"
                  onClick={handleExportCsv}
                  disabled={filteredEntries.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export CSV
                </button>

                {confirmClear ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 px-2.5 py-1">
                    <span className="text-[11px] font-medium text-red-700 dark:text-red-300">
                      Clear all?
                    </span>
                    <button
                      type="button"
                      data-testid="video-export-log-confirm-clear-btn"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearAll();
                      }}
                      className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="video-export-log-clear-btn"
                    onClick={() => setConfirmClear(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-red-300 hover:bg-red-50 hover:text-red-700 dark:hover:border-red-800 dark:hover:bg-red-950/40 dark:hover:text-red-300 whitespace-nowrap"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear Log
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={onBackToEditor}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Editor
            </button>
          </div>
        </div>

        {/* Table or Empty State */}
        {entries.length === 0 ? (
          <div
            data-testid="video-export-log-empty"
            className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center"
          >
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-400 dark:text-slate-500">
              <FileVideo className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-sm font-semibold text-slate-900 dark:text-slate-100">
              No completed video exports yet
            </h2>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              Every completed render job in Video Studio is automatically logged here with its filename, preset, resolution, duration, file size, and export time.
            </p>
            <button
              type="button"
              onClick={onBackToEditor}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Film className="h-3.5 w-3.5" />
              Go to Video Editor
            </button>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-14 text-center">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
              No export records match your current timeframe, search, format, or status filter.
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setDateRange('all');
                  setSearchQuery('');
                  setFormatFilter('all');
                  setStatusFilter('all');
                }}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  <th className="px-4 py-2.5">Filename</th>
                  <th className="px-4 py-2.5">Preset</th>
                  <th className="px-4 py-2.5">Resolution</th>
                  <th className="px-4 py-2.5 text-right">Duration</th>
                  <th
                    className="px-4 py-2.5 text-right"
                    title="Total length of all clips exported in this session"
                  >
                    Total Duration
                  </th>
                  <th className="px-4 py-2.5 text-right">File Size</th>
                  <th className="px-4 py-2.5 text-right">Export Time</th>
                  <th className="px-4 py-2.5 text-right">Completed</th>
                  <th className="w-10 px-3 py-2.5 text-right print:hidden">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {filteredEntries.map((entry) => {
                  const isFailed = getVideoExportStatus(entry) === 'failed';
                  const sessionTotal = sessionTotalsByEntryId.get(entry.id) ?? {
                    sessionKey: entry.id,
                    totalDurationSec: entry.totalClipsDurationSec ?? entry.durationSec,
                    exportCount: 1,
                    totalClips: entry.clipCount ?? 0,
                  };
                  const sessionSubtitle =
                    sessionTotal.exportCount > 1
                      ? `${sessionTotal.exportCount} exports in session`
                      : sessionTotal.totalClips > 0
                        ? `${sessionTotal.totalClips} clip${sessionTotal.totalClips === 1 ? '' : 's'}`
                        : '1 export';
                  const sessionTooltip =
                    sessionTotal.totalClips > 0
                      ? `Total length of all ${sessionTotal.totalClips} clip${sessionTotal.totalClips === 1 ? '' : 's'} across ${sessionTotal.exportCount} export${sessionTotal.exportCount === 1 ? '' : 's'} in this session`
                      : `Total exported clip length across ${sessionTotal.exportCount} export${sessionTotal.exportCount === 1 ? '' : 's'} in this session`;

                  return (
                    <tr
                      key={entry.id}
                      data-testid={`video-export-log-row-${entry.id}`}
                      className="transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <td className="max-w-xs px-4 py-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <FileVideo
                            className={`h-4 w-4 shrink-0 ${
                              isFailed
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-blue-600 dark:text-blue-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <p
                              title={entry.filename}
                              className="truncate font-semibold text-slate-900 dark:text-slate-100"
                            >
                              {entry.filename}
                            </p>
                            <p
                              title={isFailed ? entry.errorMessage : undefined}
                              className="mt-0.5 truncate font-mono text-[11px] text-slate-400 dark:text-slate-500"
                            >
                              <span className="uppercase">.{entry.format}</span>
                              {typeof entry.clipCount === 'number' && entry.clipCount > 0
                                ? ` · ${entry.clipCount} clip${entry.clipCount === 1 ? '' : 's'}`
                                : ''}
                              {isFailed && (
                                <span className="font-sans font-medium text-red-600 dark:text-red-400">
                                  {' · Failed'}
                                  {entry.errorMessage ? ` — ${entry.errorMessage}` : ''}
                                </span>
                              )}
                            </p>
                            {editingNoteId === entry.id ? (
                              <form
                                className="mt-1 flex items-center gap-1"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  onUpdateEntryNote?.(entry.id, editingNoteDraft);
                                  setEditingNoteId(null);
                                }}
                              >
                                <input
                                  type="text"
                                  value={editingNoteDraft}
                                  onChange={(e) => setEditingNoteDraft(e.target.value)}
                                  placeholder="Add project note or tag..."
                                  aria-label={`Project note for ${entry.filename}`}
                                  maxLength={240}
                                  autoFocus
                                  className="h-6 w-44 rounded border border-blue-500 bg-white dark:bg-slate-950 px-2 text-[11px] text-slate-900 dark:text-slate-100 focus:outline-none"
                                />
                                <button
                                  type="submit"
                                  className="rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-blue-700"
                                >
                                  Save
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="rounded px-1 py-0.5 text-[10px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
                                >
                                  Cancel
                                </button>
                              </form>
                            ) : entry.notes ? (
                              <p
                                data-testid={`export-log-note-${entry.id}`}
                                className="mt-0.5 truncate text-[11px] text-slate-600 dark:text-slate-300"
                                title={entry.notes}
                              >
                                Note: {entry.notes}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                        <span className="block max-w-[200px] truncate" title={entry.preset}>
                          {entry.preset}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        <span>{entry.resolution}</span>
                        {entry.fps ? (
                          <span className="ml-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                            {entry.fps} fps
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {formatVideoDurationSec(entry.durationSec)}
                      </td>
                      <td
                        data-testid={`video-export-log-total-duration-${entry.id}`}
                        title={sessionTooltip}
                        className="px-4 py-3 text-right whitespace-nowrap"
                      >
                        <p className="font-mono font-medium tabular-nums text-indigo-700 dark:text-indigo-300">
                          {formatVideoDurationSec(sessionTotal.totalDurationSec)}
                        </p>
                        <p className="mt-0.5 text-[10px] text-slate-400 dark:text-slate-500">
                          {sessionSubtitle}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                        {isFailed ? '—' : formatBytes(entry.fileSizeBytes)}
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-medium tabular-nums whitespace-nowrap ${
                          isFailed
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-blue-700 dark:text-blue-300'
                        }`}
                      >
                        {formatExportDurationMs(entry.exportTimeMs)}
                      </td>
                      <td
                        className="px-4 py-3 text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap"
                        title={formatExactTimestamp(entry.exportedAt)}
                      >
                        {formatRelativeDate(new Date(entry.exportedAt).toISOString())}
                      </td>
                      <td className="px-3 py-3 text-right print:hidden">
                        <div className="inline-flex items-center justify-end gap-0.5">
                          {onApplyPresetToEditor && (
                            <button
                              type="button"
                              data-testid={`reapply-preset-${entry.id}`}
                              onClick={() =>
                                onApplyPresetToEditor({
                                  preset: entry.preset,
                                  resolution: entry.resolution,
                                  width: entry.width,
                                  height: entry.height,
                                  fps: entry.fps,
                                  format: entry.format,
                                })
                              }
                              aria-label={`Apply ${entry.preset} settings to Video Studio`}
                              title={`Load ${entry.preset} (${entry.resolution}) in Video Studio`}
                              className="rounded p-1 text-slate-400 hover:bg-blue-50 hover:text-blue-600 dark:text-slate-500 dark:hover:bg-blue-950/40 dark:hover:text-blue-400"
                            >
                              <Play className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onUpdateEntryNote && (
                            <button
                              type="button"
                              data-testid={`edit-note-${entry.id}`}
                              onClick={() => {
                                setEditingNoteId(entry.id);
                                setEditingNoteDraft(entry.notes ?? '');
                              }}
                              aria-label={`Edit note for ${entry.filename}`}
                              title="Add or edit project note"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                            >
                              <StickyNote className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(entry.id)}
                            aria-label={`Remove ${entry.filename} from export log`}
                            title="Remove entry"
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:text-slate-500 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
