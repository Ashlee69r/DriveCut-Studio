import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRenderProgress,
  computeVideoExportFrameStats,
  estimateExportBytes,
  formatRemainingTime,
  formatRenderTimecode,
  getOutputDimensions,
  RENDER_PRESETS,
} from '../videoPresets.ts';

test('RENDER_PRESETS defines expected quality tiers', () => {
  assert.equal(RENDER_PRESETS['1080p-high'].label, '1080p High');
  assert.equal(RENDER_PRESETS['1080p-high'].bitrateBps, 8_000_000);
  assert.equal(RENDER_PRESETS['720p-web'].label, '720p Web');
  assert.equal(RENDER_PRESETS['720p-web'].bitrateBps, 4_000_000);
  assert.equal(RENDER_PRESETS['480p-mobile'].label, '480p Mobile');
  assert.equal(RENDER_PRESETS['480p-mobile'].bitrateBps, 1_500_000);
  assert.equal(RENDER_PRESETS['480p-mobile'].fps, 24);
});

test('getOutputDimensions maps aspect ratios across presets cleanly', () => {
  assert.deepEqual(getOutputDimensions('16:9', '1080p-high'), { width: 1920, height: 1080 });
  assert.deepEqual(getOutputDimensions('9:16', '1080p-high'), { width: 1080, height: 1920 });
  assert.deepEqual(getOutputDimensions('1:1', '1080p-high'), { width: 1080, height: 1080 });

  assert.deepEqual(getOutputDimensions('16:9', '720p-web'), { width: 1280, height: 720 });
  assert.deepEqual(getOutputDimensions('9:16', '720p-web'), { width: 720, height: 1280 });
  assert.deepEqual(getOutputDimensions('1:1', '720p-web'), { width: 720, height: 720 });

  assert.deepEqual(getOutputDimensions('16:9', '480p-mobile'), { width: 854, height: 480 });
  assert.deepEqual(getOutputDimensions('9:16', '480p-mobile'), { width: 480, height: 854 });
  assert.deepEqual(getOutputDimensions('1:1', '480p-mobile'), { width: 480, height: 480 });
});

test('estimateExportBytes computes approximate byte sizes safely', () => {
  assert.equal(estimateExportBytes(0, '720p-web'), 0);
  assert.equal(estimateExportBytes(-4, '720p-web'), 0);
  assert.equal(estimateExportBytes(10, '720p-web'), 5_000_000); // 4 Mbps * 10s / 8 = 5 MB
  assert.equal(estimateExportBytes(10, '1080p-high'), 10_000_000);
});

test('computeRenderProgress returns clamped percentages and remaining seconds', () => {
  assert.deepEqual(computeRenderProgress(0, 0), { progressPct: 0, remainingSeconds: 0 });
  assert.deepEqual(computeRenderProgress(-1, 10), { progressPct: 0, remainingSeconds: 10 });
  assert.deepEqual(computeRenderProgress(4.5, 10), { progressPct: 45, remainingSeconds: 5.5 });
  // Caps at 99% until totalDurationSec is actually reached
  const nearEnd = computeRenderProgress(9.99, 10);
  assert.equal(nearEnd.progressPct, 99);
  assert.ok(Math.abs(nearEnd.remainingSeconds - 0.01) < 1e-6);
  assert.deepEqual(computeRenderProgress(10, 10), { progressPct: 100, remainingSeconds: 0 });
  assert.deepEqual(computeRenderProgress(12, 10), { progressPct: 100, remainingSeconds: 0 });
});

test('formatRemainingTime formats seconds, minutes, and fallback states cleanly', () => {
  assert.equal(formatRemainingTime(null), 'Calculating...');
  assert.equal(formatRemainingTime(0), '0s');
  assert.equal(formatRemainingTime(0.2), '1s');
  assert.equal(formatRemainingTime(14.3), '15s');
  assert.equal(formatRemainingTime(60), '1m 0s');
  assert.equal(formatRemainingTime(125.1), '2m 6s');
});

test('formatRenderTimecode formats tenths-of-second timecodes cleanly', () => {
  assert.equal(formatRenderTimecode(0), '00:00.0');
  assert.equal(formatRenderTimecode(-2), '00:00.0');
  assert.equal(formatRenderTimecode(2.45), '00:02.4');
  assert.equal(formatRenderTimecode(65.9), '01:05.9');
});

test('computeVideoExportFrameStats calculates stage-aware progress and frame counts', () => {
  const preparing = computeVideoExportFrameStats({
    elapsedTimelineSec: 0,
    totalDurationSec: 4,
    fps: 30,
    stage: 'preparing',
  });
  assert.equal(preparing.progressPct, 0);
  assert.equal(preparing.renderedFrames, 0);
  assert.equal(preparing.totalFrames, 120);

  const midRender = computeVideoExportFrameStats({
    elapsedTimelineSec: 2,
    totalDurationSec: 4,
    fps: 30,
    stage: 'rendering',
  });
  assert.equal(midRender.progressPct, 50);
  assert.equal(midRender.renderedSec, 2);
  assert.equal(midRender.renderedFrames, 60);
  assert.equal(midRender.totalFrames, 120);

  const finalizing = computeVideoExportFrameStats({
    elapsedTimelineSec: 3.8,
    totalDurationSec: 4,
    fps: 30,
    stage: 'finalizing',
  });
  assert.equal(finalizing.progressPct, 100);
  assert.equal(finalizing.renderedFrames, 120);
  assert.equal(finalizing.renderedSec, 4);
});


