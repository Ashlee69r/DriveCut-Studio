import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  appendUploadSpeedSample,
  buildUploadSpeedBaselineSeries,
  buildUploadSpeedChartSeries,
  computeAggregateUploadSpeed,
  computeThroughputFluctuation,
  computeUploadSpeedSummary,
  filterUploadSpeedHistoryByWindow,
  formatSampleTimeLabel,
  type UploadSpeedSample,
} from '../uploadSpeedHistory';

describe('uploadSpeedHistory', () => {
  it('computes aggregate throughput only across actively uploading tasks', () => {
    const result = computeAggregateUploadSpeed([
      { status: 'uploading', measuredBytesPerSec: 512 * 1024 },
      { status: 'uploading', measuredBytesPerSec: 1024 * 1024 },
      { status: 'paused', measuredBytesPerSec: 999 * 1024 },
      { status: 'completed', measuredBytesPerSec: 2048 * 1024 },
      { status: 'queued', measuredBytesPerSec: 0 },
    ]);

    assert.equal(result.activeUploads, 2);
    assert.equal(result.throughputBps, 1536 * 1024);
  });

  it('appends samples and enforces sliding window maxSamples', () => {
    let history: UploadSpeedSample[] = [];
    for (let i = 0; i < 5; i += 1) {
      history = appendUploadSpeedSample(
        history,
        {
          timestamp: 1700000000000 + i * 1000,
          throughputBps: (i + 1) * 100 * 1024,
          limitBps: 500 * 1024,
          activeUploads: 1,
        },
        3
      );
    }

    assert.equal(history.length, 3);
    assert.equal(history[0].throughputBps, 300 * 1024);
    assert.equal(history[2].throughputBps, 500 * 1024);
    assert.match(formatSampleTimeLabel(history[0].timestamp), /^\d{2}:\d{2}:\d{2}$/);
  });

  it('auto-scales chart series to KB/s for sub-MB/s speeds and MB/s for >= 1 MB/s', () => {
    const kbSeries = buildUploadSpeedChartSeries(
      [
        {
          timestamp: 1700000000000,
          timeLabel: '12:00:00',
          throughputBps: 120 * 1024,
          limitBps: 256 * 1024,
          activeUploads: 1,
        },
      ],
      128 * 1024
    );
    assert.equal(kbSeries.unit, 'KB/s');
    assert.equal(kbSeries.divisor, 1024);
    assert.equal(kbSeries.points[0].throughputValue, 120);
    assert.equal(kbSeries.points[0].limitValue, 256);

    const mbSeries = buildUploadSpeedChartSeries(
      [
        {
          timestamp: 1700000000000,
          timeLabel: '12:00:00',
          throughputBps: 2 * 1024 * 1024,
          limitBps: 0,
          activeUploads: 1,
        },
        {
          timestamp: 1700000001000,
          timeLabel: '12:00:01',
          throughputBps: 1.5 * 1024 * 1024,
          limitBps: 2 * 1024 * 1024,
          activeUploads: 1,
        },
      ],
      2 * 1024 * 1024
    );
    assert.equal(mbSeries.unit, 'MB/s');
    assert.equal(mbSeries.divisor, 1024 * 1024);
    assert.equal(mbSeries.points[0].throughputValue, 2);
    assert.equal(mbSeries.points[0].limitValue, null);
    assert.equal(mbSeries.points[1].throughputValue, 1.5);
    assert.equal(mbSeries.points[1].limitValue, 2);
    assert.equal(mbSeries.currentLimitValue, 2);
    assert.ok(mbSeries.maxDomain >= 2);
  });

  it('summarizes peak, non-zero average, and bandwidth cap utilization percentage', () => {
    const samples: UploadSpeedSample[] = [
      {
        timestamp: 1700000000000,
        timeLabel: '12:00:00',
        throughputBps: 0,
        limitBps: 2 * 1024 * 1024,
        activeUploads: 0,
      },
      {
        timestamp: 1700000001000,
        timeLabel: '12:00:01',
        throughputBps: 1 * 1024 * 1024,
        limitBps: 2 * 1024 * 1024,
        activeUploads: 1,
      },
      {
        timestamp: 1700000002000,
        timeLabel: '12:00:02',
        throughputBps: 2 * 1024 * 1024,
        limitBps: 2 * 1024 * 1024,
        activeUploads: 1,
      },
    ];

    const cappedSummary = computeUploadSpeedSummary(
      samples,
      2 * 1024 * 1024,
      1.5 * 1024 * 1024
    );
    assert.equal(cappedSummary.peakBps, 2 * 1024 * 1024);
    assert.equal(cappedSummary.averageBps, 1.5 * 1024 * 1024);
    assert.equal(cappedSummary.utilizationPct, 75);
    assert.equal(cappedSummary.sampleCount, 3);

    const uncappedSummary = computeUploadSpeedSummary(samples, 0, 1024 * 1024);
    assert.equal(uncappedSummary.utilizationPct, null);
  });

  it('filters upload speed history to recent 15s / 30s / 60s time windows', () => {
    const baseTs = 1700000000000;
    const samples: UploadSpeedSample[] = [0, 20, 40, 50, 55].map((sec) => ({
      timestamp: baseTs + sec * 1000,
      timeLabel: formatSampleTimeLabel(baseTs + sec * 1000),
      throughputBps: (sec + 10) * 1024,
      limitBps: 512 * 1024,
      activeUploads: 1,
    }));

    const last15 = filterUploadSpeedHistoryByWindow(samples, 15);
    assert.equal(last15.length, 3);
    assert.equal(last15[0].timestamp, baseTs + 40_000);

    const last30 = filterUploadSpeedHistoryByWindow(samples, 30);
    assert.equal(last30.length, 3);

    const full60 = filterUploadSpeedHistoryByWindow(samples, 60);
    assert.equal(full60.length, 5);
  });

  it('builds a two-point baseline series reflecting active speed cap before samples arrive', () => {
    const cappedBaseline = buildUploadSpeedBaselineSeries(2 * 1024 * 1024, 1700000020000);
    assert.equal(cappedBaseline.unit, 'MB/s');
    assert.equal(cappedBaseline.hasCap, true);
    assert.equal(cappedBaseline.currentLimitValue, 2);
    assert.equal(cappedBaseline.points.length, 2);
    assert.equal(cappedBaseline.points[0].throughputValue, 0);
    assert.equal(cappedBaseline.points[1].limitValue, 2);

    const uncappedBaseline = buildUploadSpeedBaselineSeries(0, 1700000020000);
    assert.equal(uncappedBaseline.unit, 'KB/s');
    assert.equal(uncappedBaseline.hasCap, false);
    assert.equal(uncappedBaseline.currentLimitValue, null);
  });

  it('tracks real-time throughput fluctuation range, delta, and trend across samples', () => {
    // Idle when no active throughput
    const idle = computeThroughputFluctuation([], 0);
    assert.equal(idle.trend, 'idle');
    assert.equal(idle.minActiveBps, 0);
    assert.equal(idle.maxActiveBps, 0);
    assert.equal(idle.deltaBps, 0);

    // Rising throughput across samples
    const risingSamples: UploadSpeedSample[] = [
      {
        timestamp: 1700000000000,
        timeLabel: '12:00:00',
        throughputBps: 200 * 1024,
        limitBps: 1024 * 1024,
        activeUploads: 1,
      },
      {
        timestamp: 1700000000500,
        timeLabel: '12:00:00',
        throughputBps: 450 * 1024,
        limitBps: 1024 * 1024,
        activeUploads: 1,
      },
    ];
    const rising = computeThroughputFluctuation(risingSamples, 450 * 1024);
    assert.equal(rising.trend, 'up');
    assert.equal(rising.deltaBps, 250 * 1024);
    assert.equal(rising.minActiveBps, 200 * 1024);
    assert.equal(rising.maxActiveBps, 450 * 1024);

    // Dipping throughput via fresher live reading
    const dipping = computeThroughputFluctuation(risingSamples, 300 * 1024);
    assert.equal(dipping.trend, 'down');
    assert.equal(dipping.deltaBps, -150 * 1024);
    assert.equal(dipping.minActiveBps, 200 * 1024);
    assert.equal(dipping.maxActiveBps, 450 * 1024);

    // Steady throughput within 5% noise band
    const steady = computeThroughputFluctuation(risingSamples, 455 * 1024);
    assert.equal(steady.trend, 'steady');
    assert.equal(steady.maxActiveBps, 455 * 1024);
  });
});

