import React, { useMemo } from 'react';
import { HardDrive } from 'lucide-react';
import {
  CartesianGrid,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import {
  buildSizeEfficiencyScatterSeries,
  SizeEfficiencyScatterPoint,
} from '../lib/exportLogInsights';
import { formatVideoDurationSec, VideoExportLogEntry } from '../lib/videoExportLog';

interface ExportSizeEfficiencyChartProps {
  entries: VideoExportLogEntry[];
  isDarkTheme?: boolean;
  onInspectExport?: (filename: string) => void;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload?: SizeEfficiencyScatterPoint }>;
  interactive?: boolean;
}

const SizeScatterTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  interactive,
}) => {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="max-w-[250px] rounded-lg border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 px-3 py-2 text-xs shadow-lg backdrop-blur-xs">
      <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
        {pt.filename}
      </p>
      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
        {pt.preset} · {pt.resolution} (.{pt.format})
      </p>
      <div className="mt-1.5 space-y-1 border-t border-slate-100 dark:border-slate-800 pt-1.5 font-mono text-[11px] tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Duration</span>
          <span className="text-slate-900 dark:text-slate-100">
            {formatVideoDurationSec(pt.durationSec)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Output Size</span>
          <span className="text-slate-900 dark:text-slate-100">{pt.fileSizeMb} MB</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="font-sans text-slate-500 dark:text-slate-400">Bitrate Density</span>
          <span className="font-semibold text-blue-700 dark:text-blue-400">
            {pt.mbPerMin} MB/min
          </span>
        </div>
      </div>
      {interactive && (
        <p className="mt-1.5 border-t border-slate-100 dark:border-slate-800 pt-1 text-[10px] text-slate-400 dark:text-slate-500">
          Click dot to filter this export in log
        </p>
      )}
    </div>
  );
};

export const ExportSizeEfficiencyChart: React.FC<ExportSizeEfficiencyChartProps> = ({
  entries,
  isDarkTheme = false,
  onInspectExport,
}) => {
  const series = useMemo(() => buildSizeEfficiencyScatterSeries(entries), [entries]);
  const allPoints = useMemo(() => series.flatMap((s) => s.points), [series]);

  const avgMbPerMin = useMemo(() => {
    if (allPoints.length === 0) return null;
    const totalMb = allPoints.reduce((s, p) => s + p.fileSizeMb, 0);
    const totalMin = allPoints.reduce((s, p) => s + p.durationSec / 60, 0);
    return totalMin > 0 ? Number((totalMb / totalMin).toFixed(1)) : null;
  }, [allPoints]);

  const axisTickColor = isDarkTheme ? '#94A3B8' : '#64748B';
  const axisLineColor = isDarkTheme ? '#334155' : '#CBD5E1';

  return (
    <section
      data-testid="export-size-efficiency-chart"
      aria-label="Output file size versus video duration efficiency"
      className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <HardDrive className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                File Size vs. Duration Efficiency
              </h2>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {allPoints.length} {allPoints.length === 1 ? 'export' : 'exports'}
              </span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {avgMbPerMin !== null
                ? `Avg density ${avgMbPerMin} MB/min · Lower dots mean tighter compression`
                : 'Spot bloated bitrates by comparing file size (MB) against video length'}
            </p>
          </div>
        </div>
      </div>

      <div className="px-4 pt-4 pb-3.5">
        <div
          data-testid="export-size-efficiency-canvas"
          role="img"
          aria-label="Scatter chart comparing output file size in megabytes against exported video duration by preset"
          className="h-[224px] w-full min-w-[240px]"
        >
          <ResponsiveContainer width="100%" height={224}>
            <ScatterChart margin={{ top: 10, right: 16, left: -8, bottom: 4 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#94A3B8"
                strokeOpacity={0.25}
              />
              <XAxis
                type="number"
                dataKey="durationSec"
                name="Duration"
                unit="s"
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={{ stroke: axisLineColor }}
              />
              <YAxis
                type="number"
                dataKey="fileSizeMb"
                name="File Size"
                unit=" MB"
                tick={{ fontSize: 11, fill: axisTickColor }}
                tickLine={false}
                axisLine={false}
                width={56}
              />
              <ZAxis range={[44, 72]} />
              <Tooltip
                cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                content={
                  <SizeScatterTooltip interactive={Boolean(onInspectExport)} />
                }
                wrapperStyle={{ zIndex: 30, pointerEvents: 'none' }}
              />
              {series.map((group) => (
                <Scatter
                  key={group.preset}
                  name={group.preset}
                  data={group.points}
                  fill={group.color}
                  isAnimationActive={false}
                  className={onInspectExport ? 'cursor-pointer' : undefined}
                  onClick={(pointData: unknown) => {
                    if (!onInspectExport || !pointData || typeof pointData !== 'object') return;
                    const payload =
                      (pointData as { payload?: SizeEfficiencyScatterPoint }).payload ??
                      (pointData as SizeEfficiencyScatterPoint);
                    if (payload?.filename) {
                      onInspectExport(payload.filename);
                    }
                  }}
                />
              ))}
            </ScatterChart>
          </ResponsiveContainer>
        </div>

        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400">
          {series.length === 0 ? (
            <span>Complete exports to plot file size efficiency across presets.</span>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              {series.map((group) => (
                <span key={group.preset} className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: group.color }}
                    aria-hidden="true"
                  />
                  <span className="truncate max-w-[120px]">{group.preset}</span>
                </span>
              ))}
            </div>
          )}
          <span className="font-mono tabular-nums">
            {avgMbPerMin !== null ? `Mean ${avgMbPerMin} MB/min` : '—'}
          </span>
        </div>
      </div>
    </section>
  );
};
