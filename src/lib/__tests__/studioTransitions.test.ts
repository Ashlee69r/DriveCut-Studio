import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  clampTransitionDurationSec,
  computeTransitionAudioFades,
  computeTransitionFramePlan,
  easeInOutCubic,
  getNextQuickTransition,
  getTransitionMeta,
  resolveEffectiveTransitionDurationSec,
  shouldSeekPrevClipForTransition,
  TRANSITION_OPTIONS,
} from '../studioTransitions';
import { buildEqualPowerFadeCurve } from '../mp4Export';
import { sanitizeAutosavedClip } from '../studioAutosave';
import { evaluateStreamCopyEligibility } from '../streamCopyExport';
import type { TimelineClip } from '../../types/drive';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: overrides.id ?? 'c1',
    assetId: overrides.assetId ?? 'a1',
    file: overrides.file ?? { id: 'a1', name: 'clip.mp4', mimeType: 'video/mp4' },
    mediaKind: overrides.mediaKind ?? 'video',
    durationSec: overrides.durationSec ?? 5,
    sourceStartSec: overrides.sourceStartSec ?? 0,
    sourceDurationSec: overrides.sourceDurationSec ?? 5,
    motion: overrides.motion ?? 'static',
    transition: overrides.transition ?? 'crossfade',
    transitionDurationSec: overrides.transitionDurationSec,
    overlayText: overrides.overlayText ?? '',
    overlayPosition: overrides.overlayPosition ?? 'lower-third',
    muted: overrides.muted ?? false,
  };
}

describe('Slide, Fade & Wipe Timeline Transitions', () => {
  it('provides smooth cubic easing boundaries and monotonicity', () => {
    assert.equal(easeInOutCubic(0), 0);
    assert.equal(easeInOutCubic(0.5), 0.5);
    assert.equal(easeInOutCubic(1), 1);
    assert.ok(easeInOutCubic(0.25) < 0.25);
    assert.ok(easeInOutCubic(0.75) > 0.75);
    assert.equal(easeInOutCubic(-2), 0);
    assert.equal(easeInOutCubic(5), 1);
  });

  it('clamps transition durations to safe bounds and caps at 45% of short clips', () => {
    assert.equal(clampTransitionDurationSec(undefined), 0.5);
    assert.equal(clampTransitionDurationSec(0.05), 0.15);
    assert.equal(clampTransitionDurationSec(4.0), 2.0);
    assert.equal(clampTransitionDurationSec(0.85), 0.85);

    const shortPrev = makeClip({ id: 'p', durationSec: 1.0 });
    const shortCurr = makeClip({ id: 'c', durationSec: 2.0, transition: 'slide-left', transitionDurationSec: 1.5 });
    assert.equal(resolveEffectiveTransitionDurationSec(shortCurr, shortPrev), 0.45);
    assert.equal(resolveEffectiveTransitionDurationSec(makeClip({ transition: 'cut' }), shortPrev), 0);
  });

  it('computes seamless push-slide coordinates with zero gap across all 4 directions', () => {
    const prev = makeClip({ id: 'p', durationSec: 5 });

    const left = computeTransitionFramePlan({
      clip: makeClip({ transition: 'slide-left', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1920,
      height: 1080,
    });
    assert.equal(left.active, true);
    assert.equal(left.needsPrevClip, true);
    assert.ok(left.outgoing);
    assert.equal(left.outgoing.translateX, -960);
    assert.equal(left.incoming.translateX, 960);

    const right = computeTransitionFramePlan({
      clip: makeClip({ transition: 'slide-right', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1920,
      height: 1080,
    });
    assert.equal(right.outgoing?.translateX, 960);
    assert.equal(right.incoming.translateX, -960);

    const up = computeTransitionFramePlan({
      clip: makeClip({ transition: 'slide-up', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1920,
      height: 1080,
    });
    assert.equal(up.outgoing?.translateY, -540);
    assert.equal(up.incoming.translateY, 540);

    const down = computeTransitionFramePlan({
      clip: makeClip({ transition: 'slide-down', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1920,
      height: 1080,
    });
    assert.equal(down.outgoing?.translateY, 540);
    assert.equal(down.incoming.translateY, -540);
  });

  it('computes dip-through-black and dip-through-white fade curves cleanly', () => {
    const prev = makeClip({ id: 'p', durationSec: 5 });

    // First half dips outgoing clip to solid black
    const dipIn = computeTransitionFramePlan({
      clip: makeClip({ transition: 'fade-black', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.25,
      width: 1280,
      height: 720,
    });
    assert.equal(dipIn.needsPrevClip, true);
    assert.equal(dipIn.dipOverlay?.color, '#000000');
    assert.equal(dipIn.dipOverlay?.alpha, 0.5);

    // Second half lifts incoming clip out of solid white
    const dipOutWhite = computeTransitionFramePlan({
      clip: makeClip({ transition: 'fade-white', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.75,
      width: 1280,
      height: 720,
    });
    assert.equal(dipOutWhite.needsPrevClip, false);
    assert.equal(dipOutWhite.dipOverlay?.color, '#FFFFFF');
    assert.equal(dipOutWhite.dipOverlay?.alpha, 0.5);

    // First clip on timeline fades smoothly in from black without needing a previous clip
    const firstClipFade = computeTransitionFramePlan({
      clip: makeClip({ transition: 'fade-black', transitionDurationSec: 1.0 }),
      prevClip: null,
      localT: 0.5,
      width: 1280,
      height: 720,
    });
    assert.equal(firstClipFade.needsPrevClip, false);
    assert.equal(firstClipFade.dipOverlay?.alpha, 0.5);
  });

  it('computes wipe reveal clipping rectangles and falls back gracefully on clip #1', () => {
    const prev = makeClip({ id: 'p', durationSec: 5 });

    const wipeL = computeTransitionFramePlan({
      clip: makeClip({ transition: 'wipe-left', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1000,
      height: 500,
    });
    assert.deepEqual(wipeL.incoming.clipRect, { x: 500, y: 0, w: 500, h: 500 });

    const wipeR = computeTransitionFramePlan({
      clip: makeClip({ transition: 'wipe-right', transitionDurationSec: 1.0 }),
      prevClip: prev,
      localT: 0.5,
      width: 1000,
      height: 500,
    });
    assert.deepEqual(wipeR.incoming.clipRect, { x: 0, y: 0, w: 500, h: 500 });

    // No previous clip: slide falls back to soft fade-in
    const fallbackFirst = computeTransitionFramePlan({
      clip: makeClip({ transition: 'slide-left', transitionDurationSec: 1.0 }),
      prevClip: null,
      localT: 0.5,
      width: 1000,
      height: 500,
    });
    assert.equal(fallbackFirst.needsPrevClip, false);
    assert.equal(fallbackFirst.incoming.alpha, 0.5);
  });

  it('identifies when MP4 frame export must pre-seek the outgoing clip', () => {
    const prev = makeClip({ id: 'p', durationSec: 6 });
    const slideClip = makeClip({ transition: 'slide-left', transitionDurationSec: 0.8 });

    const active = shouldSeekPrevClipForTransition(slideClip, 0.2, prev);
    assert.equal(active.needed, true);
    assert.ok(Math.abs(active.prevLocalT - 5.4) < 0.001);

    const after = shouldSeekPrevClipForTransition(slideClip, 1.0, prev);
    assert.equal(after.needed, false);

    const cutClip = makeClip({ transition: 'cut' });
    assert.equal(shouldSeekPrevClipForTransition(cutClip, 0.1, prev).needed, false);
  });

  it('persists new transition types and durations through autosave and cycles seam badges', () => {
    assert.ok(TRANSITION_OPTIONS.length >= 10);
    assert.equal(getTransitionMeta('slide-left').shortLabel, '← SL');
    assert.equal(getNextQuickTransition('cut'), 'crossfade');
    assert.equal(getNextQuickTransition('crossfade'), 'slide-left');

    const sanitized = sanitizeAutosavedClip(
      makeClip({ transition: 'slide-up', transitionDurationSec: 1.25 })
    );
    assert.ok(sanitized);
    assert.equal(sanitized.transition, 'slide-up');
    assert.equal(sanitized.transitionDurationSec, 1.25);

    const clamped = sanitizeAutosavedClip(
      makeClip({ transition: 'fade-white', transitionDurationSec: 9.0 })
    );
    assert.equal(clamped?.transition, 'fade-white');
    assert.equal(clamped?.transitionDurationSec, 2.0);

    // Ensures slide/fade transitions bypass lossless stream copy so animations render into MP4
    const sc = evaluateStreamCopyEligibility([makeClip({ transition: 'slide-right' })], {
      containerFormat: 'mp4',
    });
    assert.equal(sc.eligible, false);
  });

  it('builds constant-power trigonometric audio fade curves (sin² + cos² ≈ 1)', () => {
    const fadeIn = buildEqualPowerFadeCurve('in', 1.0, 33);
    const fadeOut = buildEqualPowerFadeCurve('out', 1.0, 33);

    assert.equal(fadeIn.length, 33);
    assert.equal(fadeIn[0], 0);
    assert.ok(Math.abs(fadeIn[32] - 1) < 0.0001);
    assert.ok(Math.abs(fadeOut[0] - 1) < 0.0001);
    assert.ok(Math.abs(fadeOut[32]) < 0.0001);

    // Midpoint gain ~0.7071 (-3 dB each -> 0 dB summed power)
    assert.ok(Math.abs(fadeIn[16] - Math.SQRT1_2) < 0.001);
    assert.ok(Math.abs(fadeOut[16] - Math.SQRT1_2) < 0.001);

    for (let i = 0; i < fadeIn.length; i += 1) {
      const powerSum = fadeIn[i] * fadeIn[i] + fadeOut[i] * fadeOut[i];
      assert.ok(Math.abs(powerSum - 1) < 0.001, `expected constant power at index ${i}, got ${powerSum}`);
    }
  });

  it('synchronizes clip audio fade-in/out durations and equal-power curves with adjacent visual transitions', () => {
    const timeline = [
      makeClip({ id: 'c1', durationSec: 5, transition: 'cut' }),
      makeClip({ id: 'c2', durationSec: 5, transition: 'slide-left', transitionDurationSec: 0.8 }),
      makeClip({ id: 'c3', durationSec: 5, transition: 'cut' }),
    ];

    const f0 = computeTransitionAudioFades(timeline, 0);
    assert.equal(f0.fadeInSec, 0.015);
    assert.equal(f0.fadeOutSec, 0.8);
    assert.equal(f0.fadeCurve, 'equal-power');

    const f1 = computeTransitionAudioFades(timeline, 1);
    assert.equal(f1.fadeInSec, 0.8);
    assert.equal(f1.fadeOutSec, 0.015);
    assert.equal(f1.fadeCurve, 'equal-power');

    const f2 = computeTransitionAudioFades(timeline, 2);
    assert.equal(f2.fadeInSec, 0.015);
    assert.equal(f2.fadeOutSec, 0.015);
    assert.equal(f2.fadeCurve, 'linear');
  });
});
