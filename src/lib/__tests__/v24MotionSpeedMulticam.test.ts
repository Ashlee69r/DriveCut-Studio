import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSpeedRampFromPreset,
  computeAudioOffsetCorrelationSec,
  computeSpeedRampedDurationSec,
  createMotionGraphicItem,
  evaluateMotionGraphicState,
  flattenMultiCamToTimelineClips,
  mapOutputTimeToSourceTime,
  resolveActiveMultiCamAngle,
  type MultiCamGroup,
} from '../motionSpeedMulticam.ts';
import { DEFAULT_BRAND_KIT } from '../brandKit.ts';
import type { DriveFile } from '../../types/drive.ts';

function mockVideoFile(id: string, name: string): DriveFile {
  return {
    id,
    name,
    mimeType: 'video/mp4',
    videoMediaMetadata: { width: 1920, height: 1080, durationMillis: '30000' },
  };
}

describe('v2.4 Motion Graphics & Lower-Thirds', () => {
  it('evaluates enter, steady hold, exit, and outside visibility windows cleanly', () => {
    const item = createMotionGraphicItem('lower-third-bar', 5.0, {
      ...DEFAULT_BRAND_KIT,
      primaryColor: '#16A34A',
    });
    item.durationSec = 4.0;

    assert.equal(item.accentColor, '#16A34A');
    assert.equal(evaluateMotionGraphicState(item, 4.9).visible, false);
    assert.equal(evaluateMotionGraphicState(item, 9.1).visible, false);

    const entering = evaluateMotionGraphicState(item, 5.1);
    assert.equal(entering.visible, true);
    assert.ok(entering.opacity > 0 && entering.opacity < 1);

    const mid = evaluateMotionGraphicState(item, 7.0);
    assert.equal(mid.visible, true);
    assert.equal(mid.opacity, 1);
    assert.equal(mid.translateXNorm, 0);
  });
});

describe('v2.4 Speed Ramping & Freeze-Frame Holds', () => {
  it('extends output duration for hero-slowmo and shortens duration for montage-burst', () => {
    const slowmo = buildSpeedRampFromPreset('clip-1', 'hero-slowmo');
    const burst = buildSpeedRampFromPreset('clip-1', 'montage-burst');
    const linear = buildSpeedRampFromPreset('clip-1', 'linear-1x');

    const baseDur = computeSpeedRampedDurationSec(10, linear.points);
    const slowDur = computeSpeedRampedDurationSec(10, slowmo.points);
    const fastDur = computeSpeedRampedDurationSec(10, burst.points);

    assert.ok(Math.abs(baseDur - 10) < 0.05);
    assert.ok(slowDur > 14, `expected slowmo > 14s, got ${slowDur}`);
    assert.ok(fastDur < 7, `expected montage burst < 7s, got ${fastDur}`);
  });

  it('pauses source playhead during freeze-frame holds and resumes afterward', () => {
    const linear = buildSpeedRampFromPreset('clip-1', 'linear-1x');
    const holds = [
      { id: 'h1', atSourceSec: 3.0, holdDurationSec: 2.0, label: 'Dramatic Pause' },
    ];
    const totalOut = computeSpeedRampedDurationSec(10, linear.points, holds);
    assert.ok(Math.abs(totalOut - 12.0) < 0.1);

    const duringFreeze = mapOutputTimeToSourceTime(4.0, 10, linear.points, holds);
    assert.equal(duringFreeze.isFrozen, true);
    assert.equal(duringFreeze.activeSpeed, 0);
    assert.equal(duringFreeze.sourceTimeSec, 3.0);
    assert.equal(duringFreeze.freezeLabel, 'Dramatic Pause');

    const afterFreeze = mapOutputTimeToSourceTime(7.0, 10, linear.points, holds);
    assert.equal(afterFreeze.isFrozen, false);
    assert.ok(Math.abs(afterFreeze.sourceTimeSec - 5.0) < 0.15);
  });
});

describe('v2.4 Multi-Cam Sync & Angle Flattening', () => {
  it('recovers time alignment lag via audio envelope cross-correlation', () => {
    // Impulse burst at index 10 in ref, and index 16 in target (+6 bins = +0.30s at 0.05s/bin)
    const ref = Array.from({ length: 40 }, (_, i) => (i >= 10 && i <= 14 ? 0.9 : 0.05));
    const target = Array.from({ length: 40 }, (_, i) => (i >= 16 && i <= 20 ? 0.9 : 0.05));
    const result = computeAudioOffsetCorrelationSec(ref, target, 0.05, 2);
    assert.ok(Math.abs(result.offsetSec - 0.3) <= 0.06, `expected ~0.30s, got ${result.offsetSec}`);
    assert.ok(result.confidence > 0.9);
  });

  it('resolves switched angles and flattens cuts into trimmed V1 TimelineClips', () => {
    const group: MultiCamGroup = {
      id: 'mc-1',
      name: 'Podcast 2-Cam',
      angles: [
        { id: 'camA', label: 'Cam A', file: mockVideoFile('fA', 'camA.mp4'), syncOffsetSec: 0, durationSec: 30 },
        { id: 'camB', label: 'Cam B', file: mockVideoFile('fB', 'camB.mp4'), syncOffsetSec: 1.5, durationSec: 30 },
      ],
      cuts: [
        { id: 'c1', timelineStartSec: 0, angleId: 'camA' },
        { id: 'c2', timelineStartSec: 5, angleId: 'camB' },
        { id: 'c3', timelineStartSec: 12, angleId: 'camA' },
      ],
    };

    const at7s = resolveActiveMultiCamAngle(group, 7.0);
    assert.equal(at7s?.angle.id, 'camB');
    assert.equal(at7s?.sourceTimeSec, 8.5);

    const clips = flattenMultiCamToTimelineClips(group, 20);
    assert.equal(clips.length, 3);
    assert.equal(clips[0].assetId, 'fA');
    assert.equal(clips[0].durationSec, 5);
    assert.equal(clips[1].assetId, 'fB');
    assert.equal(clips[1].sourceStartSec, 6.5);
    assert.equal(clips[1].sourceDurationSec, 30);
    assert.equal(clips[1].overlayPosition, 'lower-third');
    assert.equal(clips[1].durationSec, 7);
    assert.equal(clips[2].assetId, 'fA');
    assert.equal(clips[2].durationSec, 8);
  });
});
