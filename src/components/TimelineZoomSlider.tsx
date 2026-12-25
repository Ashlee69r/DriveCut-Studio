import React from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { clampTimelineZoom } from '../lib/timelineHistory';

interface TimelineZoomSliderProps {
  zoomPercent: number;
  minZoom?: number;
  maxZoom?: number;
  step?: number;
  buttonStep?: number;
  disabled?: boolean;
  onChange: (nextZoom: number) => void;
}

export const TimelineZoomSlider: React.FC<TimelineZoomSliderProps> = ({
  zoomPercent,
  minZoom = 50,
  maxZoom = 400,
  step = 10,
  buttonStep = 25,
  disabled = false,
  onChange,
}) => {
  const safeZoom = clampTimelineZoom(zoomPercent, minZoom, maxZoom);
  const span = Math.max(1, maxZoom - minZoom);
  const baselinePercent = Math.max(0, Math.min(100, ((100 - minZoom) / span) * 100));

  const applyZoom = (candidate: number) => {
    if (disabled) return;
    onChange(clampTimelineZoom(candidate, minZoom, maxZoom));
  };

  return (
    <div
      data-testid="timeline-zoom-slider-control"
      className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
      aria-label="Timeline zoom controls"
    >
      <button
        type="button"
        onClick={() => applyZoom(safeZoom - buttonStep)}
        disabled={disabled || safeZoom <= minZoom}
        aria-label="Zoom out timeline"
        title="Zoom out timeline (-)"
        className="rounded p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white shrink-0"
      >
        <ZoomOut className="h-3.5 w-3.5" />
      </button>

      <div className="relative flex w-28 items-center">
        <span
          aria-hidden="true"
          style={{ left: `${baselinePercent}%` }}
          className="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-slate-300 dark:bg-slate-600"
        />
        <input
          type="range"
          min={minZoom}
          max={maxZoom}
          step={step}
          value={safeZoom}
          disabled={disabled}
          onChange={(e) => applyZoom(Number(e.target.value))}
          onDoubleClick={() => applyZoom(100)}
          aria-label="Timeline zoom"
          aria-valuemin={minZoom}
          aria-valuemax={maxZoom}
          aria-valuenow={safeZoom}
          aria-valuetext={`${safeZoom}%`}
          title={`Timeline zoom: ${safeZoom}% (double-click to reset to 100%)`}
          className="relative z-10 h-1.5 w-full cursor-pointer accent-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
        />
      </div>

      <button
        type="button"
        onClick={() => applyZoom(safeZoom + buttonStep)}
        disabled={disabled || safeZoom >= maxZoom}
        aria-label="Zoom in timeline"
        title="Zoom in timeline (+)"
        className="rounded p-0.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-blue-600 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white shrink-0"
      >
        <ZoomIn className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        onClick={() => applyZoom(100)}
        disabled={disabled}
        title={
          safeZoom === 100
            ? 'Timeline zoom at 100% (Fit)'
            : 'Reset timeline zoom to 100% (Fit)'
        }
        aria-label="Reset timeline zoom"
        className={`min-w-[3rem] rounded px-1.5 py-0.5 text-center font-mono text-[11px] font-semibold tabular-nums transition-colors whitespace-nowrap shrink-0 ${
          safeZoom === 100
            ? 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
            : 'bg-blue-50 text-blue-700 hover:bg-blue-100 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-900/60'
        }`}
      >
        {safeZoom}%
      </button>
    </div>
  );
};
