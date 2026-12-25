import type { TimelineClip, TransitionType } from '../types/drive';

export const DEFAULT_TRANSITION_DURATION_SEC = 0.5;
export const MIN_TRANSITION_DURATION_SEC = 0.15;
export const MAX_TRANSITION_DURATION_SEC = 2.0;

export interface TransitionOptionMeta {
  id: TransitionType;
  label: string;
  shortLabel: string;
  category: 'none' | 'fade' | 'slide' | 'wipe';
  needsPrevClip: boolean;
}

export const TRANSITION_OPTIONS: ReadonlyArray<TransitionOptionMeta> = [
  { id: 'cut', label: 'Hard Cut', shortLabel: 'CUT', category: 'none', needsPrevClip: false },
  { id: 'crossfade', label: 'Crossfade (Dissolve)', shortLabel: 'CF', category: 'fade', needsPrevClip: true },
  { id: 'fade-black', label: 'Fade through Black', shortLabel: 'BLK', category: 'fade', needsPrevClip: false },
  { id: 'fade-white', label: 'Fade through White', shortLabel: 'WHT', category: 'fade', needsPrevClip: false },
  { id: 'slide-left', label: 'Slide Left', shortLabel: '← SL', category: 'slide', needsPrevClip: true },
  { id: 'slide-right', label: 'Slide Right', shortLabel: '→ SL', category: 'slide', needsPrevClip: true },
  { id: 'slide-up', label: 'Slide Up', shortLabel: '↑ SL', category: 'slide', needsPrevClip: true },
  { id: 'slide-down', label: 'Slide Down', shortLabel: '↓ SL', category: 'slide', needsPrevClip: true },
  { id: 'wipe-left', label: 'Wipe Left', shortLabel: '◁ WP', category: 'wipe', needsPrevClip: true },
  { id: 'wipe-right', label: 'Wipe Right', shortLabel: '▷ WP', category: 'wipe', needsPrevClip: true },
];

export const VALID_TRANSITION_TYPES: ReadonlySet<TransitionType> = new Set(
  TRANSITION_OPTIONS.map((opt) => opt.id)
);

const QUICK_CYCLE_TRANSITIONS: ReadonlyArray<TransitionType> = [
  'cut',
  'crossfade',
  'slide-left',
  'slide-right',
  'slide-up',
  'fade-black',
  'fade-white',
];

export function normalizeTransitionType(raw: unknown): TransitionType {
  if (typeof raw === 'string' && VALID_TRANSITION_TYPES.has(raw as TransitionType)) {
    return raw as TransitionType;
  }
  return 'crossfade';
}

export function clampTransitionDurationSec(raw?: number | null): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_TRANSITION_DURATION_SEC;
  }
  return Number(
    Math.min(MAX_TRANSITION_DURATION_SEC, Math.max(MIN_TRANSITION_DURATION_SEC, raw)).toFixed(2)
  );
}

export function getNextQuickTransition(current: TransitionType): TransitionType {
  const idx = QUICK_CYCLE_TRANSITIONS.indexOf(current);
  if (idx === -1) return 'crossfade';
  return QUICK_CYCLE_TRANSITIONS[(idx + 1) % QUICK_CYCLE_TRANSITIONS.length];
}

export function getTransitionMeta(type: TransitionType): TransitionOptionMeta {
  return TRANSITION_OPTIONS.find((opt) => opt.id === type) ?? TRANSITION_OPTIONS[0];
}

/** Smooth cinema ease-in-out cubic curve (0..1 -> 0..1). */
export function easeInOutCubic(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export interface LayerDrawTransform {
  alpha: number;
  translateX: number;
  translateY: number;
  clipRect?: { x: number; y: number; w: number; h: number };
}

export interface TransitionFramePlan {
  active: boolean;
  linearProgress: number;
  easedProgress: number;
  needsPrevClip: boolean;
  effectiveDurationSec: number;
  outgoing?: LayerDrawTransform;
  incoming: LayerDrawTransform;
  dipOverlay?: { color: '#000000' | '#FFFFFF'; alpha: number };
}

export function resolveEffectiveTransitionDurationSec(
  clip: Pick<TimelineClip, 'transition' | 'transitionDurationSec' | 'durationSec'>,
  prevClip?: Pick<TimelineClip, 'durationSec'> | null
): number {
  if (clip.transition === 'cut') return 0;
  const desired = clampTransitionDurationSec(clip.transitionDurationSec);
  const clipMax = Math.max(MIN_TRANSITION_DURATION_SEC, clip.durationSec * 0.45);
  const meta = getTransitionMeta(clip.transition);
  if (meta.needsPrevClip && prevClip) {
    const prevMax = Math.max(MIN_TRANSITION_DURATION_SEC, prevClip.durationSec * 0.45);
    return Number(Math.min(desired, clipMax, prevMax).toFixed(3));
  }
  return Number(Math.min(desired, clipMax).toFixed(3));
}

export interface TransitionAudioFadePlan {
  fadeInSec: number;
  fadeOutSec: number;
  fadeCurve: 'linear' | 'equal-power';
}

/**
 * Computes clip audio fade-in / fade-out durations synchronized with adjacent
 * visual slide, fade, dip, or wipe transitions using equal-power crossfade curves.
 */
export function computeTransitionAudioFades(
  clips: ReadonlyArray<Pick<TimelineClip, 'transition' | 'transitionDurationSec' | 'durationSec'>>,
  index: number
): TransitionAudioFadePlan {
  const clip = clips[index];
  if (!clip) {
    return { fadeInSec: 0.015, fadeOutSec: 0.015, fadeCurve: 'linear' };
  }
  const prevClip = index > 0 ? clips[index - 1] : null;
  const nextClip = index + 1 < clips.length ? clips[index + 1] : null;

  const incomingTrans =
    clip.transition !== 'cut' && (prevClip !== null || clip.transition === 'fade-black' || clip.transition === 'fade-white')
      ? resolveEffectiveTransitionDurationSec(clip, prevClip)
      : 0;
  const outgoingTrans =
    nextClip && nextClip.transition !== 'cut'
      ? resolveEffectiveTransitionDurationSec(nextClip, clip)
      : 0;

  const hasSmoothAudioTransition = incomingTrans > 0 || outgoingTrans > 0;
  return {
    fadeInSec: incomingTrans > 0 ? Math.max(0.015, incomingTrans) : 0.015,
    fadeOutSec: outgoingTrans > 0 ? Math.max(0.015, outgoingTrans) : 0.015,
    fadeCurve: hasSmoothAudioTransition ? 'equal-power' : 'linear',
  };
}

export function shouldSeekPrevClipForTransition(
  clip: Pick<TimelineClip, 'transition' | 'transitionDurationSec' | 'durationSec'>,
  localT: number,
  prevClip?: Pick<TimelineClip, 'durationSec'> | null
): { needed: boolean; prevLocalT: number; effectiveDurationSec: number } {
  if (!prevClip || clip.transition === 'cut') {
    return { needed: false, prevLocalT: 0, effectiveDurationSec: 0 };
  }
  const meta = getTransitionMeta(clip.transition);
  const isDipWithPrev = clip.transition === 'fade-black' || clip.transition === 'fade-white';
  if (!meta.needsPrevClip && !isDipWithPrev) {
    return { needed: false, prevLocalT: 0, effectiveDurationSec: 0 };
  }
  const effectiveDurationSec = resolveEffectiveTransitionDurationSec(clip, prevClip);
  if (localT >= effectiveDurationSec || effectiveDurationSec <= 0) {
    return { needed: false, prevLocalT: 0, effectiveDurationSec };
  }
  const prevLocalT = Math.max(0, prevClip.durationSec - (effectiveDurationSec - localT));
  return { needed: true, prevLocalT, effectiveDurationSec };
}

export function computeTransitionFramePlan(params: {
  clip: Pick<TimelineClip, 'transition' | 'transitionDurationSec' | 'durationSec'>;
  prevClip?: Pick<TimelineClip, 'durationSec'> | null;
  localT: number;
  width: number;
  height: number;
}): TransitionFramePlan {
  const { clip, prevClip, localT, width, height } = params;
  const fullIncoming: LayerDrawTransform = { alpha: 1, translateX: 0, translateY: 0 };

  if (clip.transition === 'cut') {
    return {
      active: false,
      linearProgress: 1,
      easedProgress: 1,
      needsPrevClip: false,
      effectiveDurationSec: 0,
      incoming: fullIncoming,
    };
  }

  const effectiveDurationSec = resolveEffectiveTransitionDurationSec(clip, prevClip);
  if (effectiveDurationSec <= 0 || localT >= effectiveDurationSec) {
    return {
      active: false,
      linearProgress: 1,
      easedProgress: 1,
      needsPrevClip: false,
      effectiveDurationSec,
      incoming: fullIncoming,
    };
  }

  const linearProgress = Math.min(1, Math.max(0, localT / effectiveDurationSec));
  const easedProgress = easeInOutCubic(linearProgress);
  const hasPrev = Boolean(prevClip);

  // Dip through black or white (smooth out -> hold -> smooth in)
  if (clip.transition === 'fade-black' || clip.transition === 'fade-white') {
    const color: '#000000' | '#FFFFFF' =
      clip.transition === 'fade-white' ? '#FFFFFF' : '#000000';
    if (!hasPrev) {
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: false,
        effectiveDurationSec,
        incoming: fullIncoming,
        dipOverlay: { color, alpha: Number((1 - easedProgress).toFixed(4)) },
      };
    }
    if (linearProgress < 0.5) {
      const dipIn = easeInOutCubic(linearProgress * 2);
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: 0 },
        incoming: { alpha: 0, translateX: 0, translateY: 0 },
        dipOverlay: { color, alpha: Number(dipIn.toFixed(4)) },
      };
    }
    const dipOut = easeInOutCubic((1 - linearProgress) * 2);
    return {
      active: true,
      linearProgress,
      easedProgress,
      needsPrevClip: false,
      effectiveDurationSec,
      incoming: fullIncoming,
      dipOverlay: { color, alpha: Number(dipOut.toFixed(4)) },
    };
  }

  // Overlapping transitions require a previous clip; fall back to soft fade-in on clip #1
  if (!hasPrev) {
    return {
      active: true,
      linearProgress,
      easedProgress,
      needsPrevClip: false,
      effectiveDurationSec,
      incoming: { alpha: easedProgress, translateX: 0, translateY: 0 },
    };
  }

  switch (clip.transition) {
    case 'crossfade':
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: 0 },
        incoming: { alpha: easedProgress, translateX: 0, translateY: 0 },
      };

    case 'slide-left':
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: -width * easedProgress, translateY: 0 },
        incoming: { alpha: 1, translateX: width * (1 - easedProgress), translateY: 0 },
      };

    case 'slide-right':
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: width * easedProgress, translateY: 0 },
        incoming: { alpha: 1, translateX: -width * (1 - easedProgress), translateY: 0 },
      };

    case 'slide-up':
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: -height * easedProgress },
        incoming: { alpha: 1, translateX: 0, translateY: height * (1 - easedProgress) },
      };

    case 'slide-down':
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: height * easedProgress },
        incoming: { alpha: 1, translateX: 0, translateY: -height * (1 - easedProgress) },
      };

    case 'wipe-left': {
      const revealW = width * easedProgress;
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: 0 },
        incoming: {
          alpha: 1,
          translateX: 0,
          translateY: 0,
          clipRect: { x: width - revealW, y: 0, w: revealW, h: height },
        },
      };
    }

    case 'wipe-right': {
      const revealW = width * easedProgress;
      return {
        active: true,
        linearProgress,
        easedProgress,
        needsPrevClip: true,
        effectiveDurationSec,
        outgoing: { alpha: 1, translateX: 0, translateY: 0 },
        incoming: {
          alpha: 1,
          translateX: 0,
          translateY: 0,
          clipRect: { x: 0, y: 0, w: revealW, h: height },
        },
      };
    }

    default:
      return {
        active: false,
        linearProgress: 1,
        easedProgress: 1,
        needsPrevClip: false,
        effectiveDurationSec,
        incoming: fullIncoming,
      };
  }
}
