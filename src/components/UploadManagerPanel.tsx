import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderUp,
  Gauge,
  ListChecks,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { UploadTask } from '../types/drive';
import { PendingUploadSession } from '../lib/uploadRecovery';
import { formatBytes, formatEta, formatSpeed } from '../lib/format';
import {
  DroppedUploadItem,
  extractDroppedUploadItems,
  extractUploadItemsFromFileList,
  groupUploadTasksForQueue,
} from '../lib/batchUploadDrop';
import {
  buildUploadSpeedBaselineSeries,
  buildUploadSpeedChartSeries,
  computeAggregateUploadSpeed,
  computeThroughputFluctuation,
  computeUploadSpeedSummary,
  filterUploadSpeedHistoryByWindow,
  UploadSpeedChartPoint,
  UploadSpeedChartSeries,
  UploadSpeedChartUnit,
  UploadSpeedSample,
  UploadSpeedWindowSeconds,
} from '../lib/uploadSpeedHistory';
import { FolderPickerModal } from './FolderPickerModal';

type UploadManagerTab = 'queue' | 'speed';

interface UploadManagerPanelProps {
  isOpen: boolean;
  onClose: () => void;
  tasks: UploadTask[];
  recoverableSessions?: PendingUploadSession[];
  onDismissRecoverableSession?: (id: string) => void;
  speedLimitBps: number;
  onChangeSpeedLimitBps: (bps: number) => void;
  speedHistory?: UploadSpeedSample[];
  onResetSpeedHistory?: () => void;
  defaultTargetFolder: { id: string; name: string };
  userCacheKey?: string;
  isOnline?: boolean;
  onEnqueueFiles: (files: File[], targetFolder: { id: string; name: string }) => void;
  onEnqueueFolderItems?: (
    items: DroppedUploadItem[],
    targetFolder: { id: string; name: string },
    options?: { preserveStructure?: boolean }
  ) => Promise<void> | void;
  onPauseTask: (id: string) => void;
  onResumeTask: (id: string) => void;
  onCancelTask: (id: string) => void;
  onPauseFolderBatch?: (batchId: string) => void;
  onResumeFolderBatch?: (batchId: string) => void;
  onCancelFolderBatch?: (batchId: string) => void;
  onClearFinished: () => void;
}

interface BandwidthPreset {
  id: string;
  name: string;
  rateLabel: string;
  bps: number;
  inputValue?: string;
  inputUnit?: 'KB' | 'MB';
}

const BANDWIDTH_PRESETS: BandwidthPreset[] = [
  {
    id: 'conservative',
    name: 'Conservative',
    rateLabel: '128 KB/s',
    bps: 128 * 1024,
    inputValue: '128',
    inputUnit: 'KB',
  },
  {
    id: 'balanced',
    name: 'Balanced',
    rateLabel: '2 MB/s',
    bps: 2 * 1024 * 1024,
    inputValue: '2',
    inputUnit: 'MB',
  },
  {
    id: 'high-speed',
    name: 'High-Speed',
    rateLabel: '10 MB/s',
    bps: 10 * 1024 * 1024,
    inputValue: '10',
    inputUnit: 'MB',
  },
  {
    id: 'unlimited',
    name: 'Unlimited',
    rateLabel: 'No Cap',
    bps: 0,
  },
];

interface SpeedTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: UploadSpeedChartPoint }>;
  unit: UploadSpeedChartUnit;
}

const UploadSpeedTooltip: React.FC<SpeedTooltipProps> = ({ active, payload, unit }) => {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }

  const point = payload[0].payload;
  const capPct =
    point.limitBps > 0
      ? Math.min(999, Math.round((point.throughputBps / point.limitBps) * 100))
      : null;

  return (
    <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] shadow-md dark:border-slate-700 dark:bg-slate-900">
      <div className="font-mono text-[10px] font-semibold tabular-nums text-slate-500 dark:text-slate-400">
        {point.timeLabel}
      </div>
      <div className="mt-1 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
          <span className="h-2 w-2 rounded-xs bg-blue-600" aria-hidden="true" />
          Throughput
        </span>
        <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
          {point.throughputBps > 0 ? formatSpeed(point.throughputBps) : '0 B/s'}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
          <span className="h-2 w-2 rounded-xs bg-amber-600" aria-hidden="true" />
          Bandwidth Cap
        </span>
        <span className="font-mono tabular-nums text-amber-700 dark:text-amber-400">
          {point.limitBps > 0 ? formatSpeed(point.limitBps) : 'Unlimited'}
        </span>
      </div>
      <div className="mt-1 border-t border-slate-100 pt-1 font-mono text-[10px] tabular-nums text-slate-500 dark:border-slate-800 dark:text-slate-400">
        {capPct !== null ? `${capPct}% of cap` : `Scale: ${unit}`} · {point.activeUploads} active
      </div>
    </div>
  );
};

interface UploadSpeedChartCanvasProps {
  series: UploadSpeedChartSeries;
  height: number;
  compact?: boolean;
  ariaLabel: string;
  testId: string;
}

const UploadSpeedChartCanvas: React.FC<UploadSpeedChartCanvasProps> = ({
  series,
  height,
  compact = false,
  ariaLabel,
  testId,
}) => {
  const areaGradientId = `upload-speed-fill-${testId}`;

  return (
    <div
      data-testid={testId}
      className="w-full min-w-[220px]"
      style={{ height }}
      role="img"
      aria-label={ariaLabel}
    >
      <ResponsiveContainer width="100%" height={height}>
        <ComposedChart
          data={series.points}
          margin={
            compact
              ? { top: 6, right: 8, left: -14, bottom: 2 }
              : { top: 8, right: 10, left: -10, bottom: 4 }
          }
        >
          <defs>
            <linearGradient id={areaGradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#2563EB" stopOpacity={0.28} />
              <stop offset="95%" stopColor="#2563EB" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="#94A3B8"
            strokeOpacity={0.28}
            vertical={false}
          />
          <XAxis
            dataKey="timeLabel"
            tick={{ fontSize: 10, fill: '#64748B' }}
            tickLine={false}
            axisLine={{ stroke: '#CBD5E1' }}
            minTickGap={compact ? 36 : 24}
          />
          <YAxis
            domain={[0, series.maxDomain]}
            tick={{ fontSize: 10, fill: '#64748B' }}
            tickLine={false}
            axisLine={false}
            width={compact ? 46 : 52}
          />
          <Tooltip
            content={<UploadSpeedTooltip unit={series.unit} />}
            wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
          />
          {series.currentLimitValue !== null && (
            <ReferenceLine
              y={series.currentLimitValue}
              stroke="#D97706"
              strokeOpacity={0.35}
              strokeDasharray="2 3"
            />
          )}
          <Area
            type="monotone"
            dataKey="throughputValue"
            fill={`url(#${areaGradientId})`}
            stroke="none"
            baseValue={0}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="throughputValue"
            name="Measured Throughput"
            stroke="#2563EB"
            strokeWidth={compact ? 2 : 2.25}
            dot={
              series.points.length <= 4
                ? { r: compact ? 2.5 : 3, fill: '#2563EB', strokeWidth: 0 }
                : false
            }
            activeDot={{
              r: 4,
              fill: '#2563EB',
              stroke: '#FFFFFF',
              strokeWidth: 1.5,
            }}
            isAnimationActive={false}
          />
          {series.hasCap && (
            <Line
              type="stepAfter"
              dataKey="limitValue"
              name="Bandwidth Limit"
              stroke="#D97706"
              strokeWidth={1.75}
              strokeDasharray="5 4"
              dot={false}
              connectNulls={false}
              isAnimationActive={false}
            />
          )}
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
};

const SPEED_WINDOW_OPTIONS: UploadSpeedWindowSeconds[] = [15, 30, 60];

export const UploadManagerPanel: React.FC<UploadManagerPanelProps> = ({
  isOpen,
  onClose,
  tasks,
  recoverableSessions = [],
  onDismissRecoverableSession,
  speedLimitBps,
  onChangeSpeedLimitBps,
  speedHistory = [],
  onResetSpeedHistory,
  defaultTargetFolder,
  userCacheKey = 'default',
  isOnline = true,
  onEnqueueFiles,
  onEnqueueFolderItems,
  onPauseTask,
  onResumeTask,
  onCancelTask,
  onPauseFolderBatch,
  onResumeFolderBatch,
  onCancelFolderBatch,
  onClearFinished,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const [activeTab, setActiveTab] = useState<UploadManagerTab>('queue');
  const [dragActive, setDragActive] = useState(false);
  const [customTarget, setCustomTarget] = useState<{ id: string; name: string } | null>(null);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [preserveStructure, setPreserveStructure] = useState<boolean>(true);
  const [preparingFolders, setPreparingFolders] = useState<boolean>(false);
  const [folderPrepError, setFolderPrepError] = useState<string | null>(null);
  const [collapsedBatches, setCollapsedBatches] = useState<Record<string, boolean>>({});
  const [showInlineSpeedChart, setShowInlineSpeedChart] = useState<boolean>(true);
  const [timeWindowSeconds, setTimeWindowSeconds] = useState<UploadSpeedWindowSeconds>(60);
  const [customValue, setCustomValue] = useState<string>('500');
  const [customUnit, setCustomUnit] = useState<'KB' | 'MB'>('KB');

  useEffect(() => {
    if (!isOpen || !folderInputRef.current) return;
    folderInputRef.current.setAttribute('webkitdirectory', '');
    folderInputRef.current.setAttribute('directory', '');
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || showFolderPicker) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, showFolderPicker, onClose]);

  const liveUploadingTasks = useMemo(
    () => tasks.filter((t) => t.status === 'uploading'),
    [tasks]
  );

  const { throughputBps: liveUploadingBps } = useMemo(
    () => computeAggregateUploadSpeed(tasks),
    [tasks]
  );

  const windowedSpeedHistory = useMemo(
    () => filterUploadSpeedHistoryByWindow(speedHistory, timeWindowSeconds),
    [speedHistory, timeWindowSeconds]
  );

  const chartSeries = useMemo(
    () => buildUploadSpeedChartSeries(windowedSpeedHistory, speedLimitBps),
    [windowedSpeedHistory, speedLimitBps]
  );

  const inlineChartSeries = useMemo(
    () =>
      speedHistory.length > 0
        ? buildUploadSpeedChartSeries(
            filterUploadSpeedHistoryByWindow(speedHistory, 30),
            speedLimitBps
          )
        : buildUploadSpeedBaselineSeries(speedLimitBps),
    [speedHistory, speedLimitBps]
  );

  const speedSummary = useMemo(
    () => computeUploadSpeedSummary(speedHistory, speedLimitBps, liveUploadingBps),
    [speedHistory, speedLimitBps, liveUploadingBps]
  );

  const throughputFluctuation = useMemo(
    () => computeThroughputFluctuation(speedHistory, liveUploadingBps),
    [speedHistory, liveUploadingBps]
  );

  const queueItems = useMemo(() => groupUploadTasksForQueue(tasks), [tasks]);

  const activeTarget = customTarget || defaultTargetFolder;

  if (!isOpen) return null;

  const handleApplyCustomSpeed = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = parseFloat(customValue);
    if (!Number.isFinite(numeric) || numeric <= 0) {
      onChangeSpeedLimitBps(0);
      return;
    }
    const multiplier = customUnit === 'MB' ? 1024 * 1024 : 1024;
    onChangeSpeedLimitBps(Math.max(32 * 1024, Math.round(numeric * multiplier)));
  };

  const enqueueItems = async (items: DroppedUploadItem[]) => {
    if (items.length === 0) return;
    setFolderPrepError(null);
    const hasNestedFolders = items.some((item) => item.relativeFolderParts.length > 0);

    if (onEnqueueFolderItems && (hasNestedFolders || !preserveStructure)) {
      if (hasNestedFolders && preserveStructure) {
        setPreparingFolders(true);
      }
      try {
        await onEnqueueFolderItems(items, activeTarget, { preserveStructure });
      } catch (err) {
        setFolderPrepError(
          err instanceof Error
            ? err.message
            : 'Failed to prepare folder structure in Google Drive.'
        );
      } finally {
        setPreparingFolders(false);
      }
      return;
    }

    onEnqueueFiles(
      items.map((item) => item.file),
      activeTarget
    );
  };

  const handleFilesSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const extracted = extractUploadItemsFromFileList(fileList);
    if (extracted.some((item) => item.relativeFolderParts.length > 0)) {
      void enqueueItems(extracted);
      return;
    }
    onEnqueueFiles(Array.from(fileList), activeTarget);
  };

  const handleFolderSelected = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const extracted = extractUploadItemsFromFileList(fileList);
    void enqueueItems(extracted);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const extracted = await extractDroppedUploadItems(e.dataTransfer);
    if (extracted.length > 0) {
      await enqueueItems(extracted);
      return;
    }
    handleFilesSelected(e.dataTransfer.files);
  };

  const toggleFolderBatchCollapsed = (batchId: string) => {
    setCollapsedBatches((prev) => ({
      ...prev,
      [batchId]: !prev[batchId],
    }));
  };

  const activeUploadsCount = tasks.filter(
    (t) => t.status === 'uploading' || t.status === 'queued' || t.status === 'paused'
  ).length;

  const formattedCapLabel = (() => {
    const matched = BANDWIDTH_PRESETS.find((p) => p.bps === speedLimitBps);
    if (speedLimitBps === 0) return 'Unlimited';
    return matched
      ? `${matched.name} · ${formatSpeed(speedLimitBps)}`
      : `Custom · ${formatSpeed(speedLimitBps)}`;
  })();

  return (
    <>
      <div
        className="fixed inset-y-0 right-0 z-40 flex w-full max-w-md flex-col border-l border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl"
        role="complementary"
        aria-label="Upload Manager"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Upload className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Upload Manager
            </h2>
            {activeUploadsCount > 0 && (
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                ({activeUploadsCount} active)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close Upload Manager (U or Esc)"
            className="rounded-md p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
            aria-label="Close upload manager"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Dedicated View Tabs */}
        <div
          role="tablist"
          aria-label="Upload Manager views"
          className="flex items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-5"
        >
          <button
            id="upload-tab-queue"
            data-testid="upload-tab-queue"
            type="button"
            role="tab"
            aria-selected={activeTab === 'queue'}
            aria-controls="upload-panel-queue"
            onClick={() => setActiveTab('queue')}
            className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'queue'
                ? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <ListChecks className="h-3.5 w-3.5 shrink-0" />
            <span>Queue</span>
            {tasks.length > 0 && (
              <span className="font-mono text-[11px] tabular-nums opacity-75">
                ({tasks.length})
              </span>
            )}
          </button>
          <button
            id="upload-tab-speed-chart"
            data-testid="upload-tab-speed-chart"
            type="button"
            role="tab"
            aria-selected={activeTab === 'speed'}
            aria-controls="upload-panel-speed"
            onClick={() => setActiveTab('speed')}
            className={`relative -mb-px flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'speed'
                ? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-400'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Activity className="h-3.5 w-3.5 shrink-0" />
            <span>Speed Chart</span>
            {liveUploadingBps > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-blue-700 dark:text-blue-400">
                · {formatSpeed(liveUploadingBps)}
              </span>
            )}
          </button>
        </div>

        {activeTab === 'queue' ? (
          <div
            id="upload-panel-queue"
            role="tabpanel"
            aria-labelledby="upload-tab-queue"
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
          >
            {/* Custom Upload Speed Controls */}
            <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-5 py-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Gauge className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Bandwidth Speed Cap
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                  {formattedCapLabel}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {BANDWIDTH_PRESETS.map((preset) => {
                  const isSelected = speedLimitBps === preset.bps;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        onChangeSpeedLimitBps(preset.bps);
                        if (preset.inputValue && preset.inputUnit) {
                          setCustomValue(preset.inputValue);
                          setCustomUnit(preset.inputUnit);
                        }
                      }}
                      className={`flex items-center justify-between rounded-lg px-3 py-2 text-xs transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="font-semibold">{preset.name}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {preset.rateLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleApplyCustomSpeed} className="mt-3 flex items-center gap-2">
                <label htmlFor="custom-speed-input" className="sr-only">
                  Custom upload speed
                </label>
                <input
                  id="custom-speed-input"
                  type="number"
                  min={customUnit === 'MB' ? '0.1' : '32'}
                  step="any"
                  value={customValue}
                  onChange={(e) => setCustomValue(e.target.value)}
                  className="w-24 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                />
                <select
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value as 'KB' | 'MB')}
                  aria-label="Speed unit"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
                >
                  <option value="KB">KB/s</option>
                  <option value="MB">MB/s</option>
                </select>
                <button
                  type="submit"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  Set Limit
                </button>
              </form>

              <div className="mt-3">
                <input
                  type="range"
                  min={64}
                  max={15360}
                  step={64}
                  value={
                    speedLimitBps === 0
                      ? 15360
                      : Math.min(14336, Math.max(64, Math.round(speedLimitBps / 1024)))
                  }
                  onChange={(e) => {
                    const kbps = Number(e.target.value);
                    if (kbps >= 15360) {
                      onChangeSpeedLimitBps(0);
                    } else {
                      onChangeSpeedLimitBps(kbps * 1024);
                      if (kbps >= 1024 && kbps % 1024 === 0) {
                        setCustomValue(String(kbps / 1024));
                        setCustomUnit('MB');
                      } else {
                        setCustomValue(String(kbps));
                        setCustomUnit('KB');
                      }
                    }
                  }}
                  aria-label="Upload speed slider"
                  className="h-1.5 w-full cursor-pointer accent-blue-600"
                />
                <div className="mt-1 flex justify-between font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                  <span>128 KB/s</span>
                  <span>2 MB/s</span>
                  <span>10 MB/s</span>
                  <span>Unlimited</span>
                </div>
              </div>

              {/* Inline Real-Time Upload Speed Graph */}
              <div
                data-testid="upload-queue-speed-chart"
                className="mt-3.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setShowInlineSpeedChart((prev) => !prev)}
                    aria-expanded={showInlineSpeedChart}
                    className="flex min-w-0 items-center gap-1.5 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    {showInlineSpeedChart ? (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    )}
                    <Activity className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span className="truncate">Live Throughput</span>
                    {liveUploadingTasks.length > 0 && (
                      <span
                        data-testid="upload-inline-live-dot"
                        title="Actively uploading"
                        className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600 animate-pulse dark:bg-blue-400"
                        aria-hidden="true"
                      />
                    )}
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      data-testid="upload-inline-current-speed"
                      className="font-mono text-[11px] font-semibold tabular-nums text-blue-700 dark:text-blue-400"
                    >
                      {speedSummary.currentBps > 0
                        ? formatSpeed(speedSummary.currentBps)
                        : '0 B/s'}
                    </span>
                    {liveUploadingTasks.length > 0 &&
                      throughputFluctuation.trend !== 'idle' && (
                        <span
                          data-testid="upload-inline-speed-trend"
                          className={`font-mono text-[10px] font-medium tabular-nums whitespace-nowrap ${
                            throughputFluctuation.trend === 'up'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : throughputFluctuation.trend === 'down'
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-400 dark:text-slate-500'
                          }`}
                        >
                          {throughputFluctuation.trend === 'up'
                            ? `↑ +${formatSpeed(Math.abs(throughputFluctuation.deltaBps))}`
                            : throughputFluctuation.trend === 'down'
                              ? `↓ -${formatSpeed(Math.abs(throughputFluctuation.deltaBps))}`
                              : '— Steady'}
                        </span>
                      )}
                    <span
                      aria-hidden="true"
                      className="text-slate-300 dark:text-slate-600"
                    >
                      /
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-amber-700 dark:text-amber-400">
                      {speedLimitBps > 0 ? formatSpeed(speedLimitBps) : '∞'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('speed')}
                      title="Open full Speed Chart view"
                      className="ml-1 inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
                    >
                      <Maximize2 className="h-2.5 w-2.5" />
                      Full Chart
                    </button>
                  </div>
                </div>

                {showInlineSpeedChart && (
                  <>
                    <div className="mt-2">
                      <UploadSpeedChartCanvas
                        series={inlineChartSeries}
                        height={120}
                        compact
                        testId="upload-queue-speed-line-chart"
                        ariaLabel={`Live upload speed chart in ${inlineChartSeries.unit}. Current ${
                          speedSummary.currentBps > 0
                            ? formatSpeed(speedSummary.currentBps)
                            : '0 B/s'
                        }, limit ${
                          speedLimitBps > 0 ? formatSpeed(speedLimitBps) : 'Unlimited'
                        }.`}
                      />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-500 dark:text-slate-400">
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span
                            className="inline-block h-0.5 w-3 bg-blue-600"
                            aria-hidden="true"
                          />
                          Throughput ({inlineChartSeries.unit})
                        </span>
                        <span className="inline-flex items-center gap-1 whitespace-nowrap">
                          <span
                            className="inline-block w-3 border-t-2 border-dashed border-amber-600"
                            aria-hidden="true"
                          />
                          {speedLimitBps > 0 ? 'Speed Limit' : 'No Cap'}
                        </span>
                      </div>
                      <span
                        data-testid="upload-inline-speed-stats"
                        className="truncate font-mono tabular-nums text-right"
                      >
                        {throughputFluctuation.minActiveBps > 0 &&
                        throughputFluctuation.maxActiveBps >
                          throughputFluctuation.minActiveBps
                          ? `Range ${formatSpeed(throughputFluctuation.minActiveBps)}–${formatSpeed(
                              throughputFluctuation.maxActiveBps
                            )}`
                          : speedHistory.length > 0
                            ? `Peak ${
                                speedSummary.peakBps > 0
                                  ? formatSpeed(speedSummary.peakBps)
                                  : '0 B/s'
                              }`
                            : `Max ${inlineChartSeries.maxDomain} ${inlineChartSeries.unit}`}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Target Destination & Dropzone */}
            <div className="border-b border-slate-200 dark:border-slate-800 px-5 py-4">
              <div className="mb-3 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  Destination:{' '}
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {activeTarget.name}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowFolderPicker(true)}
                  className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Change Folder
                </button>
              </div>

              <div
                data-testid="upload-manager-dropzone"
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click();
                }}
                className={`cursor-pointer rounded-lg border border-dashed px-4 py-5 text-center transition-colors ${
                  dragActive
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/50'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 hover:border-slate-400 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                <Upload className="mx-auto mb-1.5 h-5 w-5 text-slate-400 dark:text-slate-500" />
                <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                  Drop files or folders here
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Resumable chunked uploads preserve local directory trees
                </p>

                <div className="mt-3 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    data-testid="upload-files-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Select Files
                  </button>
                  <button
                    type="button"
                    data-testid="upload-folder-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      folderInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/50 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 whitespace-nowrap shrink-0"
                  >
                    <FolderUp className="h-3.5 w-3.5" />
                    Select Folder
                  </button>
                </div>

                <input
                  ref={fileInputRef}
                  data-testid="upload-files-input"
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    handleFilesSelected(e.target.files);
                    e.target.value = '';
                  }}
                />
              </div>

              <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300 select-none">
                <input
                  type="checkbox"
                  data-testid="preserve-structure-toggle"
                  checked={preserveStructure}
                  onChange={(e) => setPreserveStructure(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 accent-blue-600"
                />
                <span>Preserve local folder structure</span>
              </label>

              {preparingFolders && (
                <div
                  data-testid="preparing-folders-banner"
                  className="mt-2.5 flex items-center gap-2 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs text-blue-700 dark:text-blue-300"
                >
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                  <span>Preparing folder hierarchy in Google Drive...</span>
                </div>
              )}

              {folderPrepError && (
                <div className="mt-2.5 flex items-start gap-2 rounded-md border border-red-200 dark:border-red-900 bg-red-50/70 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{folderPrepError}</span>
                </div>
              )}
            </div>

            {/* Recoverable Interrupted Sessions */}
            {recoverableSessions.length > 0 && (
              <div className="border-b border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                  <span>Interrupted Uploads Ready to Resume ({recoverableSessions.length})</span>
                </div>
                <p className="mt-0.5 text-[11px] text-amber-800 dark:text-amber-300">
                  Re-select any matching file above to resume from its saved Drive byte offset.
                </p>
                <ul className="mt-1.5 space-y-1">
                  {recoverableSessions.map((session) => (
                    <li
                      key={session.id}
                      className="flex items-center justify-between gap-2 rounded border border-amber-200 dark:border-amber-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px]"
                    >
                      <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                        {session.fileName} ({formatBytes(session.bytesUploaded)} /{' '}
                        {formatBytes(session.fileSize)})
                      </span>
                      {onDismissRecoverableSession && (
                        <button
                          type="button"
                          onClick={() => onDismissRecoverableSession(session.id)}
                          className="text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                          title="Discard recovery session"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Upload Queue */}
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-5 py-2.5">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Transfer Queue ({tasks.length})
              </span>
              {tasks.some((t) =>
                ['completed', 'error', 'cancelled'].includes(t.status)
              ) && (
                <button
                  type="button"
                  onClick={onClearFinished}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  Clear finished
                </button>
              )}
            </div>

            <div className="min-h-[160px] flex-1 px-5 py-3">
              {tasks.length === 0 ? (
                <div className="flex h-40 flex-col items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                  <p>No active transfers.</p>
                  <p className="mt-1">Select files or folders above to start a throttled upload.</p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {queueItems.map((queueItem) => {
                    if (queueItem.kind === 'folder') {
                      const isCollapsed = Boolean(collapsedBatches[queueItem.batchId]);
                      const hasRunning = queueItem.activeFiles > 0;
                      const hasPaused = queueItem.pausedFiles > 0;
                      const hasCancellable = hasRunning || hasPaused;
                      const allDone =
                        queueItem.totalFiles > 0 &&
                        queueItem.completedFiles === queueItem.totalFiles;

                      return (
                        <li
                          key={queueItem.batchId}
                          data-testid="folder-upload-group"
                          data-folder-root={queueItem.rootName}
                          className="py-3"
                        >
                          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40">
                            {/* Folder Group Header */}
                            <div className="px-3 py-2.5">
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => toggleFolderBatchCollapsed(queueItem.batchId)}
                                  aria-expanded={!isCollapsed}
                                  className="flex min-w-0 flex-1 items-start gap-2 text-left"
                                >
                                  <span className="mt-0.5 text-slate-400 dark:text-slate-500 shrink-0">
                                    {isCollapsed ? (
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    ) : (
                                      <ChevronDown className="h-3.5 w-3.5" />
                                    )}
                                  </span>
                                  <Folder className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                                      {queueItem.rootName}
                                    </p>
                                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                      <span>
                                        {queueItem.completedFiles}/{queueItem.totalFiles}{' '}
                                        {queueItem.totalFiles === 1 ? 'file' : 'files'}
                                      </span>
                                      {queueItem.subfolderCount > 0 && (
                                        <>
                                          <span aria-hidden="true">·</span>
                                          <span>
                                            {queueItem.subfolderCount}{' '}
                                            {queueItem.subfolderCount === 1 ? 'folder' : 'folders'}
                                          </span>
                                        </>
                                      )}
                                      <span aria-hidden="true">·</span>
                                      <span>
                                        {formatBytes(queueItem.uploadedBytes)} /{' '}
                                        {formatBytes(queueItem.totalBytes)}
                                      </span>
                                    </p>
                                  </div>
                                </button>

                                <div className="flex items-center gap-1 shrink-0">
                                  {hasRunning && onPauseFolderBatch && (
                                    <button
                                      type="button"
                                      onClick={() => onPauseFolderBatch(queueItem.batchId)}
                                      title="Pause folder upload"
                                      aria-label={`Pause folder ${queueItem.rootName}`}
                                      className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-700 hover:text-slate-800 dark:hover:text-slate-100"
                                    >
                                      <Pause className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {hasPaused && onResumeFolderBatch && (
                                    <button
                                      type="button"
                                      onClick={() => onResumeFolderBatch(queueItem.batchId)}
                                      title="Resume folder upload"
                                      aria-label={`Resume folder ${queueItem.rootName}`}
                                      className="rounded p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-100/70 dark:hover:bg-blue-950/60"
                                    >
                                      <Play className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {hasCancellable && onCancelFolderBatch && (
                                    <button
                                      type="button"
                                      onClick={() => onCancelFolderBatch(queueItem.batchId)}
                                      title="Cancel folder upload"
                                      aria-label={`Cancel folder ${queueItem.rootName}`}
                                      className="rounded p-1 text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Aggregate Folder Progress Bar */}
                              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
                                <div
                                  className={`h-full transition-all duration-150 ${
                                    queueItem.failedFiles > 0
                                      ? 'bg-red-500'
                                      : allDone
                                        ? 'bg-emerald-600'
                                        : hasPaused && !hasRunning
                                          ? 'bg-amber-500'
                                          : 'bg-blue-600'
                                  }`}
                                  style={{
                                    width: `${Math.min(100, Math.max(0, queueItem.progress))}%`,
                                  }}
                                />
                              </div>

                              <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                                <span className="font-sans text-slate-600 dark:text-slate-400">
                                  {allDone
                                    ? 'Folder structure synced'
                                    : queueItem.failedFiles > 0
                                      ? `${queueItem.failedFiles} failed`
                                      : queueItem.aggregateSpeedBps > 0
                                        ? formatSpeed(queueItem.aggregateSpeedBps)
                                        : hasPaused && !hasRunning
                                          ? 'Folder paused'
                                          : 'Uploading folder...'}
                                </span>
                                <span className="text-slate-600 dark:text-slate-400">
                                  {queueItem.progress.toFixed(0)}%
                                </span>
                              </div>
                            </div>

                            {/* Child File Rows */}
                            {!isCollapsed && (
                              <ul className="divide-y divide-slate-200/70 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 px-3">
                                {queueItem.tasks.map((task) => {
                                  const remaining = Math.max(0, task.fileSize - task.bytesUploaded);
                                  const parentRelDir =
                                    task.relativePath && task.relativePath.includes('/')
                                      ? task.relativePath.slice(
                                          0,
                                          task.relativePath.lastIndexOf('/')
                                        )
                                      : null;
                                  return (
                                    <li key={task.id} className="py-2.5">
                                      <div className="flex items-start justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                          <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                                            {task.fileName}
                                          </p>
                                          {parentRelDir && (
                                            <p
                                              data-testid="upload-task-relative-path"
                                              className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400"
                                              title={task.relativePath}
                                            >
                                              {parentRelDir}
                                            </p>
                                          )}
                                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                            <span>{formatBytes(task.bytesUploaded)}</span>
                                            <span>/</span>
                                            <span>{formatBytes(task.fileSize)}</span>
                                            <span aria-hidden="true">·</span>
                                            <span className="font-sans text-slate-500 dark:text-slate-400">
                                              to {task.targetFolderName}
                                            </span>
                                          </p>
                                        </div>

                                        <div className="flex items-center gap-1 shrink-0">
                                          {task.status === 'uploading' && (
                                            <button
                                              type="button"
                                              onClick={() => onPauseTask(task.id)}
                                              title="Pause upload"
                                              className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200"
                                            >
                                              <Pause className="h-3 w-3" />
                                            </button>
                                          )}
                                          {task.status === 'paused' && (
                                            <button
                                              type="button"
                                              onClick={() => onResumeTask(task.id)}
                                              title="Resume upload"
                                              className="rounded p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50"
                                            >
                                              <Play className="h-3 w-3" />
                                            </button>
                                          )}
                                          {(task.status === 'uploading' ||
                                            task.status === 'paused' ||
                                            task.status === 'queued') && (
                                            <button
                                              type="button"
                                              onClick={() => onCancelTask(task.id)}
                                              title="Cancel upload"
                                              className="rounded p-1 text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                                            >
                                              <Trash2 className="h-3 w-3" />
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                                        <div
                                          className={`h-full transition-all duration-150 ${
                                            task.status === 'error'
                                              ? 'bg-red-500'
                                              : task.status === 'completed'
                                                ? 'bg-emerald-600'
                                                : task.status === 'paused'
                                                  ? 'bg-amber-500'
                                                  : 'bg-blue-600'
                                          }`}
                                          style={{
                                            width: `${Math.min(100, Math.max(0, task.progress))}%`,
                                          }}
                                        />
                                      </div>

                                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
                                        {task.status === 'completed' ? (
                                          <span className="inline-flex items-center gap-1 font-sans font-medium text-emerald-700 dark:text-emerald-400">
                                            <CheckCircle2 className="h-3 w-3" />
                                            Uploaded
                                          </span>
                                        ) : task.status === 'error' ? (
                                          <span className="inline-flex items-center gap-1 font-sans text-red-600 dark:text-red-400">
                                            <AlertCircle className="h-3 w-3" />
                                            {task.errorMessage || 'Upload failed'}
                                          </span>
                                        ) : task.status === 'cancelled' ? (
                                          <span className="font-sans text-slate-500 dark:text-slate-400">
                                            Cancelled
                                          </span>
                                        ) : task.status === 'paused' ? (
                                          <span className="font-sans font-medium text-amber-700 dark:text-amber-400">
                                            Paused
                                          </span>
                                        ) : (
                                          <span className="text-slate-600 dark:text-slate-400">
                                            {task.measuredBytesPerSec > 0
                                              ? `${formatSpeed(task.measuredBytesPerSec)} · ETA ${formatEta(
                                                  remaining,
                                                  task.measuredBytesPerSec
                                                )}`
                                              : 'Starting chunk...'}
                                          </span>
                                        )}
                                        <span className="text-slate-600 dark:text-slate-400">
                                          {task.progress.toFixed(0)}%
                                        </span>
                                      </div>
                                    </li>
                                  );
                                })}
                              </ul>
                            )}
                          </div>
                        </li>
                      );
                    }

                    const task = queueItem.task;
                    const remaining = Math.max(0, task.fileSize - task.bytesUploaded);
                    return (
                      <li key={task.id} className="py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                              {task.fileName}
                            </p>
                            <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                              <span>{formatBytes(task.bytesUploaded)}</span>
                              <span>/</span>
                              <span>{formatBytes(task.fileSize)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-sans text-slate-500 dark:text-slate-400">
                                to {task.targetFolderName}
                              </span>
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            {task.status === 'uploading' && (
                              <button
                                type="button"
                                onClick={() => onPauseTask(task.id)}
                                title="Pause upload"
                                className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200"
                              >
                                <Pause className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {task.status === 'paused' && (
                              <button
                                type="button"
                                onClick={() => onResumeTask(task.id)}
                                title="Resume upload"
                                className="rounded p-1 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50"
                              >
                                <Play className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {(task.status === 'uploading' ||
                              task.status === 'paused' ||
                              task.status === 'queued') && (
                              <button
                                type="button"
                                onClick={() => onCancelTask(task.id)}
                                title="Cancel upload"
                                className="rounded p-1 text-slate-400 dark:text-slate-500 hover:bg-red-50 dark:hover:bg-red-950/50 hover:text-red-600 dark:hover:text-red-400"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        {/* Progress bar */}
                        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={`h-full transition-all duration-150 ${
                              task.status === 'error'
                                ? 'bg-red-500'
                                : task.status === 'completed'
                                  ? 'bg-emerald-600'
                                  : task.status === 'paused'
                                    ? 'bg-amber-500'
                                    : 'bg-blue-600'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, task.progress))}%` }}
                          />
                        </div>

                        <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] tabular-nums">
                          {task.status === 'completed' ? (
                            <span className="inline-flex items-center gap-1 font-sans font-medium text-emerald-700 dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Uploaded
                            </span>
                          ) : task.status === 'error' ? (
                            <span className="inline-flex items-center gap-1 font-sans text-red-600 dark:text-red-400">
                              <AlertCircle className="h-3.5 w-3.5" />
                              {task.errorMessage || 'Upload failed'}
                            </span>
                          ) : task.status === 'cancelled' ? (
                            <span className="font-sans text-slate-500 dark:text-slate-400">
                              Cancelled
                            </span>
                          ) : task.status === 'paused' ? (
                            <span className="font-sans font-medium text-amber-700 dark:text-amber-400">
                              Paused
                            </span>
                          ) : (
                            <span className="text-slate-600 dark:text-slate-400">
                              {task.measuredBytesPerSec > 0
                                ? `${formatSpeed(task.measuredBytesPerSec)} · ETA ${formatEta(
                                    remaining,
                                    task.measuredBytesPerSec
                                  )}`
                                : 'Starting chunk...'}
                            </span>
                          )}
                          <span className="text-slate-600 dark:text-slate-400">
                            {task.progress.toFixed(0)}%
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : (
          <div
            id="upload-panel-speed"
            data-testid="upload-speed-chart-panel"
            role="tabpanel"
            aria-labelledby="upload-tab-speed-chart"
            className="flex-1 overflow-y-auto px-5 py-4 space-y-4"
          >
            {/* Real-Time Throughput KPI Grid */}
            <div className="grid grid-cols-2 divide-x divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-slate-50/70 dark:divide-slate-800 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="px-3 py-2.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Current Speed
                </div>
                <div
                  data-testid="speed-metric-current"
                  className="mt-1 font-mono text-sm font-semibold tabular-nums text-blue-700 dark:text-blue-400"
                >
                  {speedSummary.currentBps > 0
                    ? formatSpeed(speedSummary.currentBps)
                    : '0 B/s'}
                </div>
                <div className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  {liveUploadingTasks.length > 0
                    ? `${liveUploadingTasks.length} active stream${liveUploadingTasks.length === 1 ? '' : 's'}`
                    : 'Idle'}
                </div>
              </div>

              <div className="px-3 py-2.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Bandwidth Limit
                </div>
                <div
                  data-testid="speed-metric-limit"
                  className="mt-1 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400"
                >
                  {speedLimitBps > 0 ? formatSpeed(speedLimitBps) : 'Unlimited'}
                </div>
                <div
                  data-testid="speed-metric-utilization"
                  className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400"
                >
                  {speedSummary.utilizationPct !== null
                    ? `${speedSummary.utilizationPct.toFixed(0)}% of cap`
                    : 'Uncapped'}
                </div>
              </div>

              <div className="px-3 py-2.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Session Peak
                </div>
                <div
                  data-testid="speed-metric-peak"
                  className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                >
                  {speedSummary.peakBps > 0 ? formatSpeed(speedSummary.peakBps) : '0 B/s'}
                </div>
              </div>

              <div className="px-3 py-2.5">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Average Active
                </div>
                <div
                  data-testid="speed-metric-average"
                  className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100"
                >
                  {speedSummary.averageBps > 0
                    ? formatSpeed(speedSummary.averageBps)
                    : '0 B/s'}
                </div>
              </div>
            </div>

            {/* Real-Time Recharts LineChart */}
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Real-Time Throughput vs. Bandwidth Limit
                  </h3>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    Scale: {chartSeries.unit} · {windowedSpeedHistory.length} sample
                    {windowedSpeedHistory.length === 1 ? '' : 's'}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div
                    role="group"
                    aria-label="Chart time window"
                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    {SPEED_WINDOW_OPTIONS.map((windowSec) => {
                      const active = timeWindowSeconds === windowSec;
                      return (
                        <button
                          key={windowSec}
                          type="button"
                          data-testid={`speed-window-${windowSec}`}
                          onClick={() => setTimeWindowSeconds(windowSec)}
                          aria-pressed={active}
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums transition-colors whitespace-nowrap ${
                            active
                              ? 'bg-white text-blue-700 shadow-xs dark:bg-slate-700 dark:text-blue-300'
                              : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          {windowSec}s
                        </button>
                      );
                    })}
                  </div>
                  {speedHistory.length > 0 && onResetSpeedHistory && (
                    <button
                      type="button"
                      data-testid="clear-speed-history-btn"
                      onClick={onResetSpeedHistory}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-slate-100 whitespace-nowrap shrink-0"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {chartSeries.points.length === 0 ? (
                <div
                  data-testid="upload-speed-empty-state"
                  className="mt-3 flex h-[220px] flex-col items-center justify-center rounded-md border border-dashed border-slate-200 bg-slate-50/70 px-4 text-center dark:border-slate-800 dark:bg-slate-800/30"
                >
                  <Activity className="mb-2 h-5 w-5 text-slate-400 dark:text-slate-500" />
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    No upload telemetry recorded yet
                  </p>
                  <p className="mt-1 max-w-[260px] text-[11px] text-slate-500 dark:text-slate-400">
                    Start an upload from the Queue tab to plot live throughput against your{' '}
                    <span className="font-mono font-medium text-slate-700 dark:text-slate-300">
                      {speedLimitBps > 0 ? formatSpeed(speedLimitBps) : 'Unlimited'}
                    </span>{' '}
                    bandwidth limit.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('queue')}
                    className="mt-3 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
                  >
                    Go to Upload Queue
                  </button>
                </div>
              ) : (
                <>
                  <div className="mt-3">
                    <UploadSpeedChartCanvas
                      series={chartSeries}
                      height={220}
                      testId="upload-speed-line-chart"
                      ariaLabel={`Upload throughput line chart in ${chartSeries.unit}. Peak ${
                        speedSummary.peakBps > 0 ? formatSpeed(speedSummary.peakBps) : '0 B/s'
                      }, configured limit ${
                        speedLimitBps > 0 ? formatSpeed(speedLimitBps) : 'Unlimited'
                      }.`}
                    />
                  </div>

                  {/* Inline Series Legend */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-[11px] dark:border-slate-800">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                        <span
                          className="inline-block h-0.5 w-3.5 bg-blue-600"
                          aria-hidden="true"
                        />
                        Throughput
                      </span>
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400">
                        <span
                          className="inline-block w-3.5 border-t-2 border-dashed border-amber-600"
                          aria-hidden="true"
                        />
                        {speedLimitBps > 0 ? 'Bandwidth Limit' : 'Cap (Unlimited)'}
                      </span>
                    </div>
                    <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                      Max {chartSeries.maxDomain} {chartSeries.unit}
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* Live Bandwidth Cap Presets */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <Gauge className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Live Bandwidth Cap
                </span>
                <span className="font-mono text-[11px] font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                  {formattedCapLabel}
                </span>
              </div>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                {BANDWIDTH_PRESETS.map((preset) => {
                  const isSelected = speedLimitBps === preset.bps;
                  return (
                    <button
                      key={`speed-tab-${preset.id}`}
                      type="button"
                      onClick={() => {
                        onChangeSpeedLimitBps(preset.bps);
                        if (preset.inputValue && preset.inputUnit) {
                          setCustomValue(preset.inputValue);
                          setCustomUnit(preset.inputUnit);
                        }
                      }}
                      className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'bg-blue-600 text-white shadow-xs'
                          : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                      }`}
                    >
                      <span className="font-semibold">{preset.name}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isSelected ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {preset.rateLabel}
                      </span>
                    </button>
                  );
                })}
              </div>

              <form onSubmit={handleApplyCustomSpeed} className="mt-2.5 flex items-center gap-2">
                <label htmlFor="speed-tab-custom-input" className="sr-only">
                  Custom speed limit
                </label>
                <input
                  id="speed-tab-custom-input"
                  type="number"
                  min={customUnit === 'MB' ? '0.1' : '32'}
                  step="any"
                  value={customValue}
                  onChange={(e) => setCustomValue(e.target.value)}
                  className="w-24 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                />
                <select
                  value={customUnit}
                  onChange={(e) => setCustomUnit(e.target.value as 'KB' | 'MB')}
                  aria-label="Custom speed limit unit"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
                >
                  <option value="KB">KB/s</option>
                  <option value="MB">MB/s</option>
                </select>
                <button
                  type="submit"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
                >
                  Set Limit
                </button>
              </form>
            </div>

            {/* Active Transfers Breakdown */}
            <div className="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center justify-between text-xs">
                <h4 className="font-semibold text-slate-800 dark:text-slate-200">
                  Active Streams ({liveUploadingTasks.length})
                </h4>
                {speedSummary.averageBps > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                    Avg {formatSpeed(speedSummary.averageBps)}
                  </span>
                )}
              </div>
              {liveUploadingTasks.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No active uploads running. Throughput returns to 0 B/s when idle.
                </p>
              ) : (
                <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800">
                  {liveUploadingTasks.map((task) => (
                    <li
                      key={task.id}
                      className="flex items-center justify-between gap-2 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                          {task.fileName}
                        </p>
                        <p className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                          {Math.round(task.progress)}% · {formatBytes(task.bytesUploaded)} /{' '}
                          {formatBytes(task.fileSize)}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400">
                        {task.measuredBytesPerSec > 0
                          ? formatSpeed(task.measuredBytesPerSec)
                          : 'Starting...'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      <input
        ref={folderInputRef}
        data-testid="upload-folder-input"
        aria-label="Select folder to upload"
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFolderSelected(e.target.files);
          e.target.value = '';
        }}
      />

      <FolderPickerModal
        isOpen={showFolderPicker}
        userCacheKey={userCacheKey}
        isOnline={isOnline}
        title="Select Upload Destination"
        confirmLabel="Use This Folder"
        onClose={() => setShowFolderPicker(false)}
        onSelect={(folder) => {
          setCustomTarget({ id: folder.id, name: folder.name });
          setShowFolderPicker(false);
        }}
      />
    </>
  );
};
