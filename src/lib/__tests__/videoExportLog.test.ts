import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendVideoExportLogEntry,
  buildRecentExportVarianceSeries,
  buildRenderStabilitySummary,
  buildRenderTimeHistogram,
  buildVideoExportLogCsv,
  buildWeeklyRenderDurationSeries,
  clearVideoExportLog,
  computeRenderTimePerVideoSecond,
  computeSessionTotalDurations,
  computeVideoExportProductivity,
  createFailedVideoExportInputFromRenderJob,
  createVideoExportInputFromRenderJob,
  estimateRenderDurationMs,
  formatExportDurationMs,
  formatRenderTimePerVideoSec,
  formatVideoDurationSec,
  formatVideoExportLogCsvFilename,
  getVideoExportLogStorageKey,
  loadVideoExportLog,
  MAX_VIDEO_EXPORT_LOG_ENTRIES,
  removeVideoExportLogEntry,
  saveVideoExportLog,
  VideoExportLogEntry,
} from '../videoExportLog';
import type { RenderJobOutput, RenderQueueJob } from '../renderQueue';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) as string) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('loadVideoExportLog and saveVideoExportLog isolate users, recover from corrupt JSON, and clear cleanly', () => {
  const originalStorage = globalThis.localStorage;
  const mockStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });

  try {
    let entries: VideoExportLogEntry[] = [];
    entries = appendVideoExportLogEntry(entries, {
      jobId: 'job-1',
      filename: 'drivecut-youtube-1080p.mp4',
      preset: '1080p HD · H.264',
      resolution: '1920×1080',
      width: 1920,
      height: 1080,
      fps: 30,
      format: 'mp4',
      durationSec: 42.5,
      fileSizeBytes: 18_500_000,
      exportTimeMs: 14_200,
      exportedAt: 1_700_000_000_000,
      clipCount: 4,
    });

    saveVideoExportLog('user-alice', entries);
    const loadedAlice = loadVideoExportLog('user-alice');
    assert.deepEqual(loadedAlice, entries);
    assert.deepEqual(loadVideoExportLog('user-bob'), []);

    // Corrupt storage recovery
    mockStorage.setItem(getVideoExportLogStorageKey('user-corrupt'), '{bad-json');
    assert.deepEqual(loadVideoExportLog('user-corrupt'), []);

    // Clear removes only target user
    clearVideoExportLog('user-alice');
    assert.deepEqual(loadVideoExportLog('user-alice'), []);

    // Quota error resilience
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        ...mockStorage,
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
    });
    assert.doesNotThrow(() => saveVideoExportLog('user-alice', entries));
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalStorage,
    });
  }
});

test('appendVideoExportLogEntry deduplicates by jobId, orders newest first, and enforces max cap', () => {
  let entries: VideoExportLogEntry[] = [];

  for (let i = 1; i <= MAX_VIDEO_EXPORT_LOG_ENTRIES + 5; i += 1) {
    entries = appendVideoExportLogEntry(entries, {
      jobId: `render-${i}`,
      filename: `export-${i}.webm`,
      preset: '720p Web',
      resolution: '1280×720',
      durationSec: 10,
      fileSizeBytes: 2_000_000,
      exportTimeMs: 3_000,
      exportedAt: i * 1000,
    });
  }

  assert.equal(entries.length, MAX_VIDEO_EXPORT_LOG_ENTRIES);
  assert.equal(entries[0].filename, `export-${MAX_VIDEO_EXPORT_LOG_ENTRIES + 5}.webm`);

  // Re-appending same jobId replaces prior entry instead of duplicating
  const updated = appendVideoExportLogEntry(entries, {
    jobId: `render-${MAX_VIDEO_EXPORT_LOG_ENTRIES + 5}`,
    filename: 'export-updated.mp4',
    preset: '4K Master',
    resolution: '3840×2160',
    durationSec: 12,
    fileSizeBytes: 9_000_000,
    exportTimeMs: 8_500,
    exportedAt: 999_999_999,
  });

  assert.equal(updated.length, MAX_VIDEO_EXPORT_LOG_ENTRIES);
  assert.equal(updated[0].filename, 'export-updated.mp4');
  assert.equal(
    updated.filter((e) => e.jobId === `render-${MAX_VIDEO_EXPORT_LOG_ENTRIES + 5}`).length,
    1
  );

  // Removing entry by id works cleanly
  const afterRemove = removeVideoExportLogEntry(updated, updated[0].id);
  assert.equal(afterRemove.length, MAX_VIDEO_EXPORT_LOG_ENTRIES - 1);
});

test('createVideoExportInputFromRenderJob extracts all required metadata accurately', () => {
  const startedAt = 1_700_000_010_000;
  const completedAt = 1_700_000_028_450;

  const job: RenderQueueJob = {
    id: 'render-42',
    title: '1080p HD (.mp4) · 3 clips',
    createdAt: 1_700_000_000_000,
    startedAt,
    status: 'completed',
    progress: 100,
    remainingSeconds: 0,
    renderedSec: 25,
    renderedFrames: 750,
    totalFrames: 750,
    preparedClips: 3,
    snapshot: {
      clips: [{}, {}, {}] as RenderQueueJob['snapshot']['clips'],
      totalDurationSec: 25,
      width: 1920,
      height: 1080,
      fps: 30,
      bitrateBps: 8_000_000,
      exportFormat: 'mp4',
      codec: 'vp9',
      presetLabel: '1080p HD',
      codecShortLabel: 'H.264',
      dimensionsLabel: '1920×1080',
      hardwareAccelerationEnabled: true,
      bgAudioFile: null,
      bgAudioVolume: 0.6,
      destinationFolder: { id: 'root', name: 'My Drive' },
    },
  };

  const mockFile = { name: 'drivecut-1080p-hd-2026.mp4', size: 12_345_678 } as File;
  const output: RenderJobOutput = {
    file: mockFile,
    url: 'blob:mock-video',
    presetLabel: '1080p HD · H.264',
    dimensions: '1920×1080',
    format: 'mp4',
  };

  const input = createVideoExportInputFromRenderJob(job, output, completedAt);
  assert.equal(input.jobId, 'render-42');
  assert.equal(input.filename, 'drivecut-1080p-hd-2026.mp4');
  assert.equal(input.preset, '1080p HD · H.264');
  assert.equal(input.resolution, '1920×1080');
  assert.equal(input.durationSec, 25);
  assert.equal(input.fileSizeBytes, 12_345_678);
  assert.equal(input.exportTimeMs, 18_450);
  assert.equal(input.exportedAt, completedAt);
  assert.equal(input.fps, 30);
  assert.equal(input.clipCount, 3);
});

test('computeVideoExportProductivity aggregates render totals, recency, averages, and top preset', () => {
  const now = new Date(2026, 10, 29, 15, 0, 0).getTime();
  const entries: VideoExportLogEntry[] = [
    {
      id: 'e1',
      filename: 'promo-1.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 30,
      fileSizeBytes: 10_000_000,
      exportTimeMs: 12_000,
      exportedAt: now - 30 * 60 * 1000, // today
    },
    {
      id: 'e2',
      filename: 'promo-2.webm',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'webm',
      durationSec: 60,
      fileSizeBytes: 20_000_000,
      exportTimeMs: 18_000,
      exportedAt: now - 2 * 24 * 60 * 60 * 1000, // 2 days ago
    },
    {
      id: 'e3',
      filename: 'old-draft.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      durationSec: 15,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 6_000,
      exportedAt: now - 14 * 24 * 60 * 60 * 1000, // 14 days ago
    },
  ];

  const stats = computeVideoExportProductivity(entries, now);
  assert.equal(stats.totalExports, 3);
  assert.equal(stats.exportsToday, 1);
  assert.equal(stats.exportsLast7Days, 2);
  assert.equal(stats.totalDurationSec, 105);
  assert.equal(stats.totalBytes, 35_000_000);
  assert.equal(stats.totalExportTimeMs, 36_000);
  assert.equal(stats.avgExportTimeMs, 12_000);
  assert.equal(stats.mostUsedPreset, '1080p HD');
});

test('formatting helpers and CSV export neutralize formulas and format times cleanly', () => {
  assert.equal(formatExportDurationMs(450), '450ms');
  assert.equal(formatExportDurationMs(4250), '4.3s');
  assert.equal(formatExportDurationMs(75_000), '1m 15s');
  assert.equal(formatExportDurationMs(3_665_000), '1h 01m 05s');

  assert.equal(formatVideoDurationSec(8), '0:08');
  assert.equal(formatVideoDurationSec(95), '1:35');
  assert.equal(formatVideoDurationSec(3665), '1:01:05');

  const csv = buildVideoExportLogCsv(
    [
      {
        id: 'c1',
        filename: '=HYPERLINK("bad").mp4',
        preset: '1080p HD',
        resolution: '1920×1080',
        fps: 30,
        format: 'mp4',
        durationSec: 12.5,
        fileSizeBytes: 4096,
        exportTimeMs: 2500,
        exportedAt: Date.UTC(2026, 10, 29, 12, 0, 0),
        clipCount: 2,
      },
    ],
    { includeBom: false }
  );

  assert.match(csv, /^Exported At \(ISO\),Filename,Preset,Resolution/);
  assert.match(csv, /'=HYPERLINK/);
  assert.equal(
    formatVideoExportLogCsvFilename(new Date(Date.UTC(2026, 10, 29))),
    'drivecut-video-export-log-2026-11-29.csv'
  );
});

test('buildWeeklyRenderDurationSeries builds 7 consecutive local days, aggregates jobs per day, and ignores older entries', () => {
  // Anchor: Sunday, Nov 29, 2026 15:00 local time
  const anchor = new Date(2026, 10, 29, 15, 0, 0).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const entries: VideoExportLogEntry[] = [
    // Today (Nov 29): 2 jobs
    {
      id: 'w1',
      filename: 'today-1.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 30,
      fileSizeBytes: 10_000_000,
      exportTimeMs: 12_000,
      exportedAt: new Date(2026, 10, 29, 10, 0, 0).getTime(),
    },
    {
      id: 'w2',
      filename: 'today-2.webm',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'webm',
      durationSec: 15,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 8_000,
      exportedAt: new Date(2026, 10, 29, 14, 30, 0).getTime(),
    },
    // 3 days ago (Nov 26): 1 long job (should be peak day)
    {
      id: 'w3',
      filename: 'midweek-4k.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      format: 'mp4',
      durationSec: 120,
      fileSizeBytes: 50_000_000,
      exportTimeMs: 45_000,
      exportedAt: new Date(2026, 10, 26, 18, 0, 0).getTime(),
    },
    // 6 days ago (Nov 23): boundary day included
    {
      id: 'w4',
      filename: 'boundary.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      durationSec: 20,
      fileSizeBytes: 4_000_000,
      exportTimeMs: 5_000,
      exportedAt: new Date(2026, 10, 23, 9, 0, 0).getTime(),
    },
    // 7 days ago (Nov 22): outside trailing 7-day calendar window -> excluded
    {
      id: 'w5',
      filename: 'too-old.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 90,
      fileSizeBytes: 30_000_000,
      exportTimeMs: 90_000,
      exportedAt: anchor - 7 * dayMs,
    },
  ];

  const summary = buildWeeklyRenderDurationSeries(entries, anchor);
  assert.equal(summary.days.length, 7);
  assert.equal(summary.days[0].dateKey, '2026-11-23');
  assert.equal(summary.days[0].isToday, false);
  assert.equal(summary.days[6].dateKey, '2026-11-29');
  assert.equal(summary.days[6].isToday, true);

  // Today bucket
  assert.equal(summary.days[6].jobCount, 2);
  assert.equal(summary.days[6].totalExportTimeMs, 20_000);
  assert.equal(summary.days[6].totalExportTimeSec, 20);
  assert.equal(summary.days[6].avgExportTimeMs, 10_000);
  assert.equal(summary.days[6].totalVideoDurationSec, 45);
  assert.equal(summary.days[6].totalBytes, 15_000_000);

  // Peak day is Nov 26 (45s export time)
  assert.equal(summary.peakDay?.dateKey, '2026-11-26');
  assert.equal(summary.peakDay?.totalExportTimeSec, 45);

  // Totals exclude Nov 22
  assert.equal(summary.totalJobs, 4);
  assert.equal(summary.activeDaysCount, 3);
  assert.equal(summary.totalExportTimeMs, 70_000);
  assert.equal(summary.totalVideoDurationSec, 185);
  assert.equal(summary.avgExportTimeMs, 17_500);

  // Empty log returns 7 zeroed days and null peakDay
  const empty = buildWeeklyRenderDurationSeries([], anchor);
  assert.equal(empty.days.length, 7);
  assert.equal(empty.totalJobs, 0);
  assert.equal(empty.activeDaysCount, 0);
  assert.equal(empty.peakDay, null);
});

test('computeSessionTotalDurations sums clip lengths per session for explicit sessionId and legacy entries', () => {
  const baseTs = Date.UTC(2026, 10, 29, 12, 0, 0);
  const entries: VideoExportLogEntry[] = [
    // Session A: 2 exports with explicit sessionId
    {
      id: 's1',
      sessionId: 'sess-alpha',
      filename: 'cut-1.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 20,
      totalClipsDurationSec: 22.5,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 4_000,
      exportedAt: baseTs,
      clipCount: 3,
    },
    {
      id: 's2',
      sessionId: 'sess-alpha',
      filename: 'cut-2.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 35,
      totalClipsDurationSec: 35,
      fileSizeBytes: 8_000_000,
      exportTimeMs: 6_000,
      exportedAt: baseTs + 5 * 60 * 1000,
      clipCount: 4,
    },
    // Session B: separate explicit sessionId
    {
      id: 's3',
      sessionId: 'sess-beta',
      filename: 'trailer.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      durationSec: 15,
      fileSizeBytes: 3_000_000,
      exportTimeMs: 2_500,
      exportedAt: baseTs + 6 * 60 * 1000,
      clipCount: 2,
    },
    // Legacy entries without sessionId: first two within 30 min, third > 30 min later
    {
      id: 'l1',
      filename: 'legacy-a.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      durationSec: 12,
      fileSizeBytes: 2_000_000,
      exportTimeMs: 2_000,
      exportedAt: baseTs - 3 * 60 * 60 * 1000,
      clipCount: 2,
    },
    {
      id: 'l2',
      filename: 'legacy-b.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      durationSec: 18,
      fileSizeBytes: 3_000_000,
      exportTimeMs: 3_000,
      exportedAt: baseTs - 3 * 60 * 60 * 1000 + 10 * 60 * 1000,
      clipCount: 3,
    },
    {
      id: 'l3',
      filename: 'legacy-c.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      format: 'mp4',
      durationSec: 40,
      fileSizeBytes: 9_000_000,
      exportTimeMs: 7_000,
      exportedAt: baseTs - 60 * 60 * 1000,
      clipCount: 1,
    },
  ];

  const totals = computeSessionTotalDurations(entries);

  // Session A sums 22.5 + 35 = 57.5s across 2 exports & 7 clips
  assert.equal(totals.get('s1')?.totalDurationSec, 57.5);
  assert.equal(totals.get('s1')?.exportCount, 2);
  assert.equal(totals.get('s1')?.totalClips, 7);
  assert.equal(totals.get('s2')?.totalDurationSec, 57.5);

  // Session B is isolated despite close timestamp
  assert.equal(totals.get('s3')?.totalDurationSec, 15);
  assert.equal(totals.get('s3')?.exportCount, 1);
  assert.equal(totals.get('s3')?.totalClips, 2);

  // Legacy entries l1 + l2 grouped together (12 + 18 = 30s, 5 clips); l3 separate (40s)
  assert.equal(totals.get('l1')?.totalDurationSec, 30);
  assert.equal(totals.get('l1')?.exportCount, 2);
  assert.equal(totals.get('l1')?.totalClips, 5);
  assert.equal(totals.get('l2')?.totalDurationSec, 30);
  assert.equal(totals.get('l3')?.totalDurationSec, 40);
  assert.equal(totals.get('l3')?.exportCount, 1);
});

test('createVideoExportInputFromRenderJob sums individual clip durations and includes sessionId', () => {
  const job: RenderQueueJob = {
    id: 'render-clips-sum',
    title: 'Multi-clip render',
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_005_000,
    status: 'completed',
    progress: 100,
    remainingSeconds: 0,
    renderedSec: 27.5,
    renderedFrames: 825,
    totalFrames: 825,
    preparedClips: 3,
    snapshot: {
      clips: [
        { durationSec: 8.5 },
        { durationSec: 12 },
        { durationSec: 7 },
      ] as RenderQueueJob['snapshot']['clips'],
      totalDurationSec: 27.5,
      width: 1920,
      height: 1080,
      fps: 30,
      bitrateBps: 8_000_000,
      exportFormat: 'mp4',
      codec: 'vp9',
      presetLabel: '1080p HD',
      codecShortLabel: 'H.264',
      dimensionsLabel: '1920×1080',
      hardwareAccelerationEnabled: true,
      bgAudioFile: null,
      bgAudioVolume: 0.6,
      destinationFolder: { id: 'root', name: 'My Drive' },
    },
  };

  const mockFile = { name: 'session-cut.mp4', size: 10_000_000 } as File;
  const output: RenderJobOutput = {
    file: mockFile,
    url: 'blob:mock',
    presetLabel: '1080p HD · H.264',
    dimensions: '1920×1080',
    format: 'mp4',
  };

  const input = createVideoExportInputFromRenderJob(
    job,
    output,
    1_700_000_015_000,
    undefined,
    'sess-explicit-test'
  );
  assert.equal(input.sessionId, 'sess-explicit-test');
  assert.equal(input.totalClipsDurationSec, 27.5);
});

test('buildRecentExportVarianceSeries computes FPS and render duration variance, outliers, and fastestPreset', () => {
  const baseTs = Date.UTC(2026, 10, 29, 12, 0, 0);
  const entries: VideoExportLogEntry[] = [
    // Newest (exportedAt = +4000)
    {
      id: 'v4',
      filename: 'clip-4.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      fps: 60,
      format: 'mp4',
      durationSec: 20,
      fileSizeBytes: 30_000_000,
      exportTimeMs: 40_000, // 40s (slow outlier)
      exportedAt: baseTs + 4000,
    },
    // Middle-newer (+3000)
    {
      id: 'v3',
      filename: 'clip-3.webm',
      preset: '720p Web',
      resolution: '1280×720',
      fps: 30,
      format: 'webm',
      durationSec: 20,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 10_000, // 10s
      exportedAt: baseTs + 3000,
    },
    // Middle-older (+2000)
    {
      id: 'v2',
      filename: 'clip-2.webm',
      preset: '720p Web',
      resolution: '1280×720',
      fps: 30,
      format: 'webm',
      durationSec: 20,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 10_000, // 10s
      exportedAt: baseTs + 2000,
    },
    // Older (+1000)
    {
      id: 'v1',
      filename: 'clip-1.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      fps: 30,
      format: 'mp4',
      durationSec: 20,
      fileSizeBytes: 10_000_000,
      exportTimeMs: 20_000, // 20s
      exportedAt: baseTs + 1000,
    },
    // Oldest (+0) -> excluded when limit = 4
    {
      id: 'v0',
      filename: 'clip-0.mp4',
      preset: 'Old Preset',
      resolution: '1920×1080',
      fps: 24,
      format: 'mp4',
      durationSec: 10,
      fileSizeBytes: 4_000_000,
      exportTimeMs: 5_000,
      exportedAt: baseTs,
    },
  ];

  const summary = buildRecentExportVarianceSeries(entries, 4);
  assert.equal(summary.points.length, 4);

  // Ordered chronologically oldest -> newest within the recent 4 window
  assert.deepEqual(
    summary.points.map((p) => p.entryId),
    ['v1', 'v2', 'v3', 'v4']
  );
  assert.deepEqual(
    summary.points.map((p) => p.label),
    ['#1', '#2', '#3', '#4']
  );

  // Render durations: [20, 10, 10, 40] -> mean 20, min 10, max 40, spread 30, stdDev sqrt((0+100+100+400)/4) = sqrt(150) ≈ 12.25
  assert.equal(summary.renderDurationStats.mean, 20);
  assert.equal(summary.renderDurationStats.min, 10);
  assert.equal(summary.renderDurationStats.max, 40);
  assert.equal(summary.renderDurationStats.spread, 30);
  assert.equal(summary.renderDurationStats.stdDev, 12.25);

  // v4 (40s, delta +20s > 12.25s) is flagged as a duration outlier; v1 (20s) is not
  assert.equal(summary.points[0].isDurationOutlier, false);
  assert.equal(summary.points[3].isDurationOutlier, true);
  assert.equal(summary.points[3].durationDeltaFromMeanSec, 20);

  // FPS: [30, 30, 30, 60] -> mean 37.5, min 30, max 60, spread 30, stdDev 12.99
  assert.equal(summary.fpsStats.mean, 37.5);
  assert.equal(summary.fpsStats.min, 30);
  assert.equal(summary.fpsStats.max, 60);
  assert.equal(summary.fpsStats.spread, 30);
  assert.equal(summary.fpsStats.stdDev, 12.99);
  assert.equal(summary.points[3].isFpsOutlier, true);

  // Effective throughput for v3: (20s * 30fps) / 10s = 60.0 fps
  assert.equal(summary.points[2].effectiveRenderFps, 60);

  // Fastest preset in window is '720p Web' (avg 10s)
  assert.equal(summary.fastestPreset, '720p Web');

  // Empty log handled cleanly
  const empty = buildRecentExportVarianceSeries([]);
  assert.deepEqual(empty.points, []);
  assert.equal(empty.fastestPreset, null);
  assert.equal(empty.fpsStats.mean, 0);
  assert.equal(empty.renderDurationStats.stdDev, 0);
});

test('buildRenderTimeHistogram bins render durations, detects IQR and stddev outliers, and handles edge cases', () => {
  const baseTs = Date.UTC(2026, 10, 29, 14, 0, 0);
  const makeEntry = (id: string, filename: string, exportTimeMs: number): VideoExportLogEntry => ({
    id,
    filename,
    preset: '1080p HD',
    resolution: '1920×1080',
    fps: 30,
    format: 'mp4',
    durationSec: 30,
    fileSizeBytes: 12_000_000,
    exportTimeMs,
    exportedAt: baseTs,
  });

  // 7 normal projects clustered around 8s–13s, plus 1 severe 65s outlier
  const entries: VideoExportLogEntry[] = [
    makeEntry('h1', 'intro-cut.mp4', 8_000),
    makeEntry('h2', 'reel-a.mp4', 9_000),
    makeEntry('h3', 'reel-b.mp4', 10_000),
    makeEntry('h4', 'reel-c.mp4', 10_500),
    makeEntry('h5', 'reel-d.mp4', 11_000),
    makeEntry('h6', 'reel-e.mp4', 12_000),
    makeEntry('h7', 'outro-cut.mp4', 13_000),
    makeEntry('h8', '4k-feature-master.mp4', 65_000),
  ];

  const hist = buildRenderTimeHistogram(entries, 6);
  assert.equal(hist.totalExports, 8);
  assert.equal(hist.bins.length, 6);
  assert.equal(hist.minSec, 8);
  assert.equal(hist.maxSec, 65);
  assert.equal(hist.outlierMethod, 'iqr');
  assert.ok(hist.outlierThresholdSec !== null && hist.outlierThresholdSec < 65);
  assert.equal(hist.outlierCount, 1);
  assert.equal(hist.outliers[0].filename, '4k-feature-master.mp4');
  assert.equal(hist.outliers[0].isOutlier, true);

  // Total counts across bins match totalExports
  const totalBinned = hist.bins.reduce((acc, bin) => acc + bin.count, 0);
  const totalOutlierBinned = hist.bins.reduce((acc, bin) => acc + bin.outlierCount, 0);
  assert.equal(totalBinned, 8);
  assert.equal(totalOutlierBinned, 1);
  assert.equal(hist.bins[hist.bins.length - 1].isFullyOutlier, true);
  assert.equal(hist.bins[hist.bins.length - 1].projects[0].filename, '4k-feature-master.mp4');
  assert.ok(hist.medianBinLabel !== null);
  assert.equal(hist.outlierCutoffBinLabel, hist.bins[hist.bins.length - 1].label);

  // Clustered identical values with 1 outlier (IQR === 0 -> falls back to stddev)
  const clusteredEntries: VideoExportLogEntry[] = [
    makeEntry('c1', 'a.mp4', 10_000),
    makeEntry('c2', 'b.mp4', 10_000),
    makeEntry('c3', 'c.mp4', 10_000),
    makeEntry('c4', 'd.mp4', 10_000),
    makeEntry('c5', 'massive-project.mp4', 90_000),
  ];
  const clusteredHist = buildRenderTimeHistogram(clusteredEntries);
  assert.equal(clusteredHist.iqrSec, 0);
  assert.equal(clusteredHist.outlierMethod, 'stddev');
  assert.equal(clusteredHist.outlierCount, 1);
  assert.equal(clusteredHist.outliers[0].filename, 'massive-project.mp4');

  // Single / identical durations collapse cleanly to 1 bin with no outliers
  const identicalHist = buildRenderTimeHistogram([
    makeEntry('i1', 'same-1.mp4', 5_000),
    makeEntry('i2', 'same-2.mp4', 5_000),
  ]);
  assert.equal(identicalHist.bins.length, 1);
  assert.equal(identicalHist.bins[0].count, 2);
  assert.equal(identicalHist.outlierCount, 0);
  assert.equal(identicalHist.outlierThresholdSec, null);

  // Empty log
  const emptyHist = buildRenderTimeHistogram([]);
  assert.deepEqual(emptyHist.bins, []);
  assert.equal(emptyHist.totalExports, 0);
  assert.equal(emptyHist.outlierCount, 0);
  assert.equal(emptyHist.medianBinLabel, null);
});

test('buildRenderStabilitySummary computes success/failure ratios, recent failures, and excludes failed entries from duration charts', () => {
  const baseTs = Date.UTC(2026, 11, 1, 15, 0, 0);
  const entries: VideoExportLogEntry[] = [
    {
      id: 'st-1',
      filename: 'launch-cut.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      fps: 30,
      format: 'mp4',
      status: 'success',
      durationSec: 45,
      fileSizeBytes: 16_000_000,
      exportTimeMs: 12_000,
      exportedAt: baseTs + 4000,
    },
    {
      id: 'st-2',
      filename: 'drivecut-4k-master.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      fps: 60,
      format: 'mp4',
      status: 'failed',
      errorMessage: 'WebCodecs VideoEncoder quota exceeded.',
      durationSec: 120,
      fileSizeBytes: 0,
      exportTimeMs: 3_500,
      exportedAt: baseTs + 3000,
    },
    {
      id: 'st-3',
      filename: 'social-reel.webm',
      preset: '720p Web',
      resolution: '1280×720',
      fps: 30,
      format: 'webm',
      // legacy entry without explicit status defaults to success
      durationSec: 20,
      fileSizeBytes: 6_000_000,
      exportTimeMs: 6_000,
      exportedAt: baseTs + 2000,
    },
    {
      id: 'st-4',
      filename: 'drivecut-4k-master-2.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      fps: 60,
      format: 'mp4',
      status: 'failed',
      errorMessage: 'Out of GPU memory.',
      durationSec: 90,
      fileSizeBytes: 0,
      exportTimeMs: 2_000,
      exportedAt: baseTs + 1000,
    },
    {
      id: 'st-5',
      filename: 'teaser.mp4',
      preset: '1080p HD',
      resolution: '1920×1080',
      fps: 30,
      format: 'mp4',
      status: 'success',
      durationSec: 30,
      fileSizeBytes: 10_000_000,
      exportTimeMs: 9_000,
      exportedAt: baseTs,
    },
  ];

  const stability = buildRenderStabilitySummary(entries);
  assert.equal(stability.totalAttempts, 5);
  assert.equal(stability.successCount, 3);
  assert.equal(stability.failedCount, 2);
  assert.equal(stability.successRatePct, 60);
  assert.equal(stability.failureRatePct, 40);
  assert.equal(stability.recentSuccessRatePct, 60);
  assert.equal(stability.topFailurePreset, '4K Master');
  assert.equal(stability.recentFailures.length, 2);
  assert.equal(stability.recentFailures[0].entryId, 'st-2');
  assert.equal(stability.slices[0].count, 3);
  assert.equal(stability.slices[1].count, 2);

  // Productivity stats count only successful exports for totals while exposing failed count
  const prod = computeVideoExportProductivity(entries, baseTs + 5000);
  assert.equal(prod.totalExports, 3);
  assert.equal(prod.failedExports, 2);
  assert.equal(prod.totalAttempts, 5);
  assert.equal(prod.successRatePct, 60);
  assert.equal(prod.totalBytes, 32_000_000);
  assert.equal(prod.avgExportTimeMs, 9_000);

  // Histogram & variance exclude failed attempts so partial aborted times don't skew distributions
  const hist = buildRenderTimeHistogram(entries);
  assert.equal(hist.totalExports, 3);
  const variance = buildRecentExportVarianceSeries(entries);
  assert.equal(variance.points.length, 3);

  // Failed render job input builder captures error reason and zero file size
  const failedJob: RenderQueueJob = {
    id: 'render-fail-1',
    title: '4K Master (.mp4)',
    createdAt: baseTs,
    startedAt: baseTs + 1000,
    status: 'failed',
    progress: 35,
    remainingSeconds: null,
    renderedSec: 12,
    renderedFrames: 360,
    totalFrames: 900,
    preparedClips: 2,
    snapshot: {
      clips: [{ durationSec: 15 }, { durationSec: 15 }] as RenderQueueJob['snapshot']['clips'],
      totalDurationSec: 30,
      width: 3840,
      height: 2160,
      fps: 30,
      bitrateBps: 20_000_000,
      exportFormat: 'mp4',
      codec: 'vp9',
      presetLabel: '4K Master',
      codecShortLabel: 'H.264',
      dimensionsLabel: '3840×2160',
      hardwareAccelerationEnabled: true,
      bgAudioFile: null,
      bgAudioVolume: 0.6,
      destinationFolder: { id: 'root', name: 'My Drive' },
    },
  };

  const failedInput = createFailedVideoExportInputFromRenderJob(
    failedJob,
    'Codec initialization failed',
    baseTs + 6000
  );
  assert.equal(failedInput.status, 'failed');
  assert.equal(failedInput.errorMessage, 'Codec initialization failed');
  assert.equal(failedInput.fileSizeBytes, 0);
  assert.equal(failedInput.exportTimeMs, 5_000);
  assert.equal(failedInput.filename, 'drivecut-4k-master.mp4');

  // Empty log
  const emptyStability = buildRenderStabilitySummary([]);
  assert.equal(emptyStability.totalAttempts, 0);
  assert.equal(emptyStability.successRatePct, 0);
  assert.equal(emptyStability.recentSuccessRatePct, null);
  assert.equal(emptyStability.topFailurePreset, null);
});

test('computeRenderTimePerVideoSecond calculates weighted render rate, preset breakdown, and duration estimates', () => {
  const baseTs = Date.UTC(2026, 11, 6, 12, 0, 0);
  const entries: VideoExportLogEntry[] = [
    // 20s video took 10s -> 500 ms / sec (2.0x real-time)
    {
      id: 'eff-1',
      filename: 'clip-a.mp4',
      preset: '720p Web',
      resolution: '1280×720',
      fps: 30,
      format: 'mp4',
      status: 'success',
      durationSec: 20,
      fileSizeBytes: 5_000_000,
      exportTimeMs: 10_000,
      exportedAt: baseTs,
    },
    // 40s video took 20s -> 500 ms / sec
    {
      id: 'eff-2',
      filename: 'clip-b.mp4',
      preset: '720p Web',
      resolution: '1280×720',
      fps: 30,
      format: 'mp4',
      status: 'success',
      durationSec: 40,
      fileSizeBytes: 10_000_000,
      exportTimeMs: 20_000,
      exportedAt: baseTs + 1000,
    },
    // 60s video took 90s -> 1500 ms / sec (0.67x real-time)
    {
      id: 'eff-3',
      filename: 'feature-4k.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      fps: 60,
      format: 'mp4',
      status: 'success',
      durationSec: 60,
      fileSizeBytes: 60_000_000,
      exportTimeMs: 90_000,
      exportedAt: baseTs + 2000,
    },
    // Failed export -> excluded from efficiency calculation
    {
      id: 'eff-failed',
      filename: 'broken.mp4',
      preset: '4K Master',
      resolution: '3840×2160',
      format: 'mp4',
      status: 'failed',
      errorMessage: 'Encoder error',
      durationSec: 120,
      fileSizeBytes: 0,
      exportTimeMs: 1_000,
      exportedAt: baseTs + 3000,
    },
    // Zero-duration entry -> excluded to prevent division by zero
    {
      id: 'eff-zero',
      filename: 'empty.webm',
      preset: '720p Web',
      resolution: '1280×720',
      format: 'webm',
      status: 'success',
      durationSec: 0,
      fileSizeBytes: 1000,
      exportTimeMs: 500,
      exportedAt: baseTs + 4000,
    },
  ];

  // Weighted total: 120_000ms / 120s = 1000ms per second of video (1.0x real-time)
  const eff = computeRenderTimePerVideoSecond(entries);
  assert.equal(eff.sampleCount, 3);
  assert.equal(eff.totalExportTimeMs, 120_000);
  assert.equal(eff.totalVideoDurationSec, 120);
  assert.equal(eff.avgMsPerVideoSec, 1000);
  assert.equal(eff.avgSecPerVideoSec, 1);
  assert.equal(eff.fastestMsPerVideoSec, 500);
  assert.equal(eff.slowestMsPerVideoSec, 1500);
  assert.equal(eff.realtimeSpeedMultiplier, 1);

  // Preset breakdown sorted fastest -> slowest
  assert.equal(eff.presetRates.length, 2);
  assert.equal(eff.presetRates[0].preset, '720p Web');
  assert.equal(eff.presetRates[0].avgMsPerVideoSec, 500);
  assert.equal(eff.presetRates[0].realtimeSpeedMultiplier, 2);
  assert.equal(eff.presetRates[1].preset, '4K Master');
  assert.equal(eff.presetRates[1].avgMsPerVideoSec, 1500);
  assert.equal(eff.presetRates[1].realtimeSpeedMultiplier, 0.67);

  // Estimation & formatting helpers
  assert.equal(estimateRenderDurationMs(120, eff.presetRates[0].avgMsPerVideoSec), 60_000);
  assert.equal(estimateRenderDurationMs(120, eff.presetRates[1].avgMsPerVideoSec), 180_000);
  assert.equal(estimateRenderDurationMs(0, 500), 0);
  assert.equal(formatRenderTimePerVideoSec(450), '450ms');
  assert.equal(formatRenderTimePerVideoSec(1250), '1.25s');
  assert.equal(formatRenderTimePerVideoSec(75_000), '1m 15s');

  // Empty log
  const emptyEff = computeRenderTimePerVideoSecond([]);
  assert.equal(emptyEff.sampleCount, 0);
  assert.equal(emptyEff.avgMsPerVideoSec, 0);
  assert.equal(emptyEff.realtimeSpeedMultiplier, null);
  assert.deepEqual(emptyEff.presetRates, []);
});






