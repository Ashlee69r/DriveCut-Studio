import React from 'react';
import {
  TimelineAlignmentGuide,
  TimelineSnapKind,
} from '../../lib/timelineHistory';

interface TimelineAlignmentGuidesProps {
  totalDurationSec: number;
  activeGuides: TimelineAlignmentGuide[];
  cutTimesSec: number[];
  markerTimesSec: number[];
  showPersistentGuides: boolean;
}

interface GuideTheme {
  line: string;
  glow: string;
  diamond: string;
  badge: string;
}

const GUIDE_THEME_BY_KIND: Record<TimelineSnapKind, GuideTheme> = {
  'clip-boundary': {
    line: 'bg-amber-500 dark:bg-amber-400',
    glow: 'shadow-[0_0_8px_rgba(245,158,11,0.85)]',
    diamond: 'bg-amber-500 border-white dark:border-slate-900',
    badge:
      'bg-amber-600 text-white border-amber-400/60 shadow-amber-900/20',
  },
  playhead: {
    line: 'bg-blue-500 dark:bg-blue-400',
    glow: 'shadow-[0_0_8px_rgba(59,130,246,0.85)]',
    diamond: 'bg-blue-500 border-white dark:border-slate-900',
    badge:
      'bg-blue-600 text-white border-blue-400/60 shadow-blue-900/20',
  },
  'audio-marker': {
    line: 'bg-emerald-500 dark:bg-emerald-400',
    glow: 'shadow-[0_0_8px_rgba(16,185,129,0.85)]',
    diamond: 'bg-emerald-500 border-white dark:border-slate-900',
    badge:
      'bg-emerald-600 text-white border-emerald-400/60 shadow-emerald-900/20',
  },
  'overlay-edge': {
    line: 'bg-fuchsia-500 dark:bg-fuchsia-400',
    glow: 'shadow-[0_0_8px_rgba(217,70,239,0.85)]',
    diamond: 'bg-fuchsia-500 border-white dark:border-slate-900',
    badge:
      'bg-fuchsia-600 text-white border-fuchsia-400/60 shadow-fuchsia-900/20',
  },
  'chapter-marker': {
    line: 'bg-rose-500 dark:bg-rose-400',
    glow: 'shadow-[0_0_8px_rgba(244,63,94,0.85)]',
    diamond: 'bg-rose-500 border-white dark:border-slate-900',
    badge:
      'bg-rose-600 text-white border-rose-400/60 shadow-rose-900/20',
  },
  'grid-tick': {
    line: 'bg-cyan-500 dark:bg-cyan-400',
    glow: 'shadow-[0_0_8px_rgba(6,182,212,0.85)]',
    diamond: 'bg-cyan-500 border-white dark:border-slate-900',
    badge:
      'bg-cyan-600 text-white border-cyan-400/60 shadow-cyan-900/20',
  },
  'clip-duration': {
    line: 'bg-violet-500 dark:bg-violet-400',
    glow: 'shadow-[0_0_8px_rgba(139,92,246,0.85)]',
    diamond: 'bg-violet-500 border-white dark:border-slate-900',
    badge:
      'bg-violet-600 text-white border-violet-400/60 shadow-violet-900/20',
  },
};

function formatGuideTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

export const TimelineAlignmentGuides: React.FC<TimelineAlignmentGuidesProps> = ({
  totalDurationSec,
  activeGuides,
  cutTimesSec,
  markerTimesSec,
  showPersistentGuides,
}) => {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return null;
  }

  return (
    <div
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
      aria-hidden="true"
    >
      {/* Subtle always-on vertical cut hairlines spanning Ruler + T1 + V1 + A1 */}
      {showPersistentGuides &&
        cutTimesSec.map((cutSec, idx) => {
          if (cutSec <= 0.01 || cutSec >= totalDurationSec - 0.01) return null;
          const pct = Math.min(100, Math.max(0, (cutSec / totalDurationSec) * 100));
          return (
            <div
              key={`cut-hairline-${idx}-${cutSec}`}
              data-testid="timeline-cut-hairline"
              className="absolute inset-y-0 border-l border-dashed border-amber-400/35 dark:border-amber-400/25"
              style={{ left: `${pct}%` }}
            />
          );
        })}

      {/* Subtle always-on vertical custom/chapter marker hairlines */}
      {showPersistentGuides &&
        markerTimesSec.map((markerSec, idx) => {
          if (markerSec < 0 || markerSec > totalDurationSec) return null;
          const pct = Math.min(100, Math.max(0, (markerSec / totalDurationSec) * 100));
          return (
            <div
              key={`marker-hairline-${idx}-${markerSec}`}
              data-testid="timeline-marker-hairline"
              className="absolute inset-y-0 border-l border-dashed border-rose-400/45 dark:border-rose-400/35"
              style={{ left: `${pct}%` }}
            />
          );
        })}

      {/* Active illuminated magnetic alignment guides */}
      {activeGuides.map((guide, index) => {
        const pct = Math.min(
          100,
          Math.max(0, (guide.timeSec / totalDurationSec) * 100)
        );
        const theme =
          GUIDE_THEME_BY_KIND[guide.kind] ?? GUIDE_THEME_BY_KIND['clip-boundary'];
        const edgeTag =
          guide.edge === 'start'
            ? 'IN'
            : guide.edge === 'end'
            ? 'OUT'
            : guide.edge === 'seam'
            ? 'CUT'
            : null;

        // Avoid clipping the floating badge near left/right track boundaries
        const badgeTranslateClass =
          pct < 12
            ? 'translate-x-1'
            : pct > 88
            ? '-translate-x-[calc(100%+4px)]'
            : '-translate-x-1/2';

        return (
          <div
            key={`active-guide-${index}-${guide.kind}-${guide.timeSec}`}
            data-testid={
              index === 0
                ? 'timeline-snap-guide'
                : 'timeline-snap-guide-secondary'
            }
            data-snap-kind={guide.kind}
            className="absolute inset-y-0"
            style={{ left: `${pct}%` }}
          >
            {/* Full-height crisp alignment laser spanning Ruler, T1, V1, A1 */}
            <div
              className={`absolute inset-y-0 -translate-x-1/2 w-[2px] ${theme.line} ${theme.glow}`}
            />

            {/* Top intersection diamond */}
            <span
              className={`absolute -top-1 -translate-x-1/2 w-2 h-2 rotate-45 border ${theme.diamond}`}
            />

            {/* Mid-track intersection node */}
            <span
              className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rotate-45 border ${theme.diamond}`}
            />

            {/* Bottom intersection diamond */}
            <span
              className={`absolute -bottom-1 -translate-x-1/2 w-2 h-2 rotate-45 border ${theme.diamond}`}
            />

            {/* Floating callout tag */}
            <div
              className={`absolute ${
                index === 0 ? 'top-1' : 'top-7'
              } ${badgeTranslateClass} inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9px] font-semibold tracking-tight whitespace-nowrap shadow-md ${theme.badge}`}
            >
              {edgeTag && (
                <span className="px-1 py-0.2 rounded bg-black/20 text-[8px] font-bold uppercase tracking-wider">
                  {edgeTag}
                </span>
              )}
              <span>{guide.label}</span>
              <span className="font-mono opacity-85">
                {formatGuideTimecode(guide.timeSec)}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};
