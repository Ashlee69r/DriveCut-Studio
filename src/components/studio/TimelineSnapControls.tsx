import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Flag, Magnet, Sparkles } from 'lucide-react';
import { TimelineSnapSettings } from '../../lib/timelineHistory';

interface TimelineSnapControlsProps {
  settings: TimelineSnapSettings;
  onToggleEnabled: () => void;
  onUpdateSettings: (patch: Partial<TimelineSnapSettings>) => void;
  onAddMarkerAtPlayhead: () => void;
  markerCount: number;
  canAddMarker: boolean;
}

const SENSITIVITY_PRESETS: Array<{ label: string; px: number; hint: string }> = [
  { label: 'Tight', px: 8, hint: '8px' },
  { label: 'Standard', px: 14, hint: '14px' },
  { label: 'Strong', px: 24, hint: '24px' },
];

const SNAP_TARGET_OPTIONS: Array<{
  key: keyof Pick<
    TimelineSnapSettings,
    | 'snapToPlayhead'
    | 'snapToClipCuts'
    | 'snapToAudioPeaks'
    | 'snapToMarkers'
    | 'snapToGrid'
  >;
  label: string;
  dotClass: string;
}> = [
  { key: 'snapToPlayhead', label: 'Playhead', dotClass: 'bg-blue-500' },
  { key: 'snapToClipCuts', label: 'Clip Cuts & Durations', dotClass: 'bg-amber-500' },
  { key: 'snapToMarkers', label: 'Markers & T1 Overlays', dotClass: 'bg-fuchsia-500' },
  { key: 'snapToAudioPeaks', label: 'Audio Peaks & Silences', dotClass: 'bg-emerald-500' },
  { key: 'snapToGrid', label: 'Ruler Grid Ticks', dotClass: 'bg-cyan-500' },
];

export const TimelineSnapControls: React.FC<TimelineSnapControlsProps> = ({
  settings,
  onToggleEnabled,
  onUpdateSettings,
  onAddMarkerAtPlayhead,
  markerCount,
  canAddMarker,
}) => {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!popoverOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setPopoverOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPopoverOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [popoverOpen]);

  const activeTargetsCount = SNAP_TARGET_OPTIONS.filter(
    (opt) => settings[opt.key]
  ).length;

  return (
    <div ref={containerRef} className="relative inline-flex items-center gap-1">
      <div
        className={`inline-flex items-center rounded-md border transition-colors ${
          settings.enabled
            ? 'border-amber-300 bg-amber-50 dark:border-amber-500/40 dark:bg-amber-950/40'
            : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800'
        }`}
      >
        <button
          type="button"
          onClick={onToggleEnabled}
          aria-pressed={settings.enabled}
          aria-label="Toggle timeline snapping"
          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-l-md transition-colors ${
            settings.enabled
              ? 'text-amber-700 dark:text-amber-300 hover:bg-amber-100/70 dark:hover:bg-amber-900/40'
              : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
          }`}
          title="Magnetic timeline snapping (M) — snap playhead, V1 clip cuts, T1 titles, A1 peaks, and markers. Hold Alt while dragging to bypass."
        >
          <Magnet className="w-3 h-3" />
          <span>{settings.enabled ? 'Snap On' : 'Snap Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => setPopoverOpen((prev) => !prev)}
          aria-expanded={popoverOpen}
          aria-label="Snap settings"
          data-testid="timeline-snap-settings-btn"
          className={`inline-flex items-center gap-0.5 px-1.5 py-1 text-[10px] font-medium border-l rounded-r-md transition-colors ${
            settings.enabled
              ? 'border-amber-200 text-amber-700 hover:bg-amber-100/70 dark:border-amber-500/30 dark:text-amber-300 dark:hover:bg-amber-900/40'
              : 'border-slate-200 text-slate-500 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-400 dark:hover:bg-slate-700'
          }`}
          title="Configure magnetic snap targets, sensitivity, and alignment guides"
        >
          <span className="tabular-nums opacity-80">{activeTargetsCount}</span>
          <ChevronDown
            className={`w-3 h-3 transition-transform ${
              popoverOpen ? 'rotate-180' : ''
            }`}
          />
        </button>
      </div>

      <button
        type="button"
        onClick={onAddMarkerAtPlayhead}
        disabled={!canAddMarker}
        data-testid="timeline-add-marker-btn"
        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 disabled:opacity-40 disabled:pointer-events-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 dark:hover:border-rose-500/40 transition-colors"
        title="Pin a magnetic alignment marker at the current playhead (or double-click the timeline ruler)"
      >
        <Flag className="w-3 h-3 text-rose-500" />
        <span>Marker</span>
        {markerCount > 0 && (
          <span className="px-1 py-0.2 rounded bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 text-[9px] font-bold tabular-nums">
            {markerCount}
          </span>
        )}
      </button>

      {popoverOpen && (
        <div
          data-testid="timeline-snap-settings-popover"
          className="absolute right-0 top-full mt-1.5 z-50 w-64 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-xl p-3 text-xs space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Magnet className="w-3.5 h-3.5 text-amber-500" />
              <span>Magnetic Snap Targets</span>
            </div>
            <button
              type="button"
              onClick={onToggleEnabled}
              className={`px-1.5 py-0.5 rounded text-[10px] font-semibold transition-colors ${
                settings.enabled
                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              }`}
            >
              {settings.enabled ? 'Active' : 'Muted'}
            </button>
          </div>

          <div className="space-y-1.5">
            {SNAP_TARGET_OPTIONS.map((opt) => (
              <label
                key={opt.key}
                className="flex items-center justify-between gap-2 py-0.5 cursor-pointer select-none group"
              >
                <span className="inline-flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-200 group-hover:text-slate-900 dark:group-hover:text-white">
                  <span className={`w-2 h-2 rounded-full ${opt.dotClass}`} />
                  {opt.label}
                </span>
                <input
                  type="checkbox"
                  checked={settings[opt.key]}
                  onChange={(e) =>
                    onUpdateSettings({ [opt.key]: e.target.checked })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-amber-600 focus:ring-amber-500 dark:border-slate-600 dark:bg-slate-800"
                />
              </label>
            ))}
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Magnet Pull
              </span>
              <span className="text-[10px] font-mono text-slate-400">
                {settings.sensitivityPx}px
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {SENSITIVITY_PRESETS.map((preset) => {
                const isSelected = settings.sensitivityPx === preset.px;
                return (
                  <button
                    key={preset.px}
                    type="button"
                    onClick={() => onUpdateSettings({ sensitivityPx: preset.px })}
                    className={`py-1 px-1.5 rounded-md text-[10px] font-semibold border transition-colors ${
                      isSelected
                        ? 'border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-500/60 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <label className="flex items-center justify-between gap-2 cursor-pointer select-none">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200">
                <Sparkles className="w-3 h-3 text-indigo-500" />
                Cross-track alignment guides
              </span>
              <input
                type="checkbox"
                checked={settings.showAlignmentGuides}
                onChange={(e) =>
                  onUpdateSettings({ showAlignmentGuides: e.target.checked })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 dark:border-slate-600 dark:bg-slate-800"
              />
            </label>
            <p className="text-[10px] text-slate-400 dark:text-slate-500 leading-snug">
              Hold <kbd className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[9px] text-slate-600 dark:text-slate-300">Alt</kbd> while dragging to temporarily bypass magnetic snapping.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
