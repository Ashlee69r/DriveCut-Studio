import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeRenderBottlenecks,
  buildFailureDiagnostics,
  buildSizeEfficiencyScatterSeries,
  computePeriodOverPeriodDeltas,
} from '../exportLogInsights';
import {
  computeAutoTrimSilenceEdits,
  SOCIAL_PACK_TARGETS,
} from '../studioAdvancedTools';
import {
  createAutoTagRule,
  evaluateAutoTagRules,
  sanitizeAutoTagRule,
} from '../autoTagRules';
import { probeBrowserCodecDiagnostics } from '../codecDiagnostics';
import {
  buildCloudSyncPayload,
  mergeCloudSyncPayloads,
  parseCloudSyncPayload,
} from '../cloudSync';
import {
  appendVideoExportLogEntry,
  updateVideoExportLogEntryNote,
  VideoExportLogEntry,
} from '../videoExportLog';
import { buildSrtFromAiCaptions, buildVttFromAiCaptions } from '../geminiStudioMetadata';
import { DriveFile, TimelineClip } from '../../types/drive';

function makeEntry(overrides: Partial<VideoExportLogEntry> = {}): VideoExportLogEntry {
  return {
    id: overrides.id ?? `exp-${Math.random().toString(36).slice(2, 7)}`,
    exportedAt: overrides.exportedAt ?? Date.now(),
    filename: overrides.filename ?? 'project_export.mp4',
    resolution: overrides.resolution ?? '1920×1080',
    width: overrides.width ?? 1920,
    height: overrides.height ?? 1080,
    format: overrides.format ?? 'mp4',
    preset: overrides.preset ?? '1080p High',
    fps: overrides.fps ?? 30,
    fileSizeBytes: overrides.fileSizeBytes ?? 24 * 1024 * 1024,
    durationSec: overrides.durationSec ?? 60,
    exportTimeMs: overrides.exportTimeMs ?? 30_000,
    status: overrides.status ?? 'success',
    errorMessage: overrides.errorMessage,
    notes: overrides.notes,
  };
}

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  const file: DriveFile = overrides.file ?? {
    id: 'clip-file-1',
    name: 'interview_take1.mp4',
    mimeType: 'video/mp4',
    size: '45000000',
  };
  return {
    id: overrides.id ?? 'clip-1',
    assetId: overrides.assetId ?? file.id,
    file,
    mediaKind: overrides.mediaKind ?? 'video',
    durationSec: overrides.durationSec ?? 12,
    sourceStartSec: overrides.sourceStartSec ?? 0,
    sourceDurationSec: overrides.sourceDurationSec ?? 15,
    motion: overrides.motion ?? 'static',
    transition: overrides.transition ?? 'cut',
    overlayText: overrides.overlayText ?? '',
    overlayPosition: overrides.overlayPosition ?? 'lower-third',
    muted: overrides.muted ?? false,
    ...overrides,
  };
}

test('computePeriodOverPeriodDeltas computes 7-day trend deltas accurately', () => {
  const now = Date.UTC(2026, 5, 20, 12, 0, 0);
  const day = 24 * 60 * 60 * 1000;

  const entries: VideoExportLogEntry[] = [
    // Current 7 days: 2 successes, faster render (20s avg)
    makeEntry({ exportedAt: now - 1 * day, durationSec: 50, exportTimeMs: 20_000, fileSizeBytes: 20_000_000 }),
    makeEntry({ exportedAt: now - 2 * day, durationSec: 50, exportTimeMs: 20_000, fileSizeBytes: 20_000_000 }),
    // Previous 7 days: 1 success, slower render (40s avg)
    makeEntry({ exportedAt: now - 9 * day, durationSec: 40, exportTimeMs: 40_000, fileSizeBytes: 15_000_000 }),
  ];

  const deltas = computePeriodOverPeriodDeltas(entries, '7d', now);
  assert.equal(deltas.windowLabel, 'vs prior 7d');
  assert.equal(deltas.exportsDelta.currentValue, 2);
  assert.equal(deltas.exportsDelta.previousValue, 1);
  assert.equal(deltas.exportsDelta.direction, 'up');
  // Avg render time improved (dropped from 40s to 20s) -> direction 'down'
  assert.equal(deltas.avgTimeDelta.direction, 'down');
});

test('analyzeRenderBottlenecks flags 4K bottlenecks and failed attempts', () => {
  const entries: VideoExportLogEntry[] = [
    makeEntry({ id: 'a', preset: '720p Web', resolution: '1280×720', width: 1280, height: 720, durationSec: 60, exportTimeMs: 18_000 }),
    makeEntry({ id: 'b', preset: '720p Web', resolution: '1280×720', width: 1280, height: 720, durationSec: 60, exportTimeMs: 20_000 }),
    makeEntry({ id: 'c', preset: '1080p High', resolution: '1920×1080', width: 1920, height: 1080, durationSec: 60, exportTimeMs: 24_000 }),
    makeEntry({ id: 'd', preset: '4K Ultra', resolution: '3840×2160', width: 3840, height: 2160, durationSec: 60, exportTimeMs: 180_000, filename: 'heavy_4k.mp4' }),
    makeEntry({ id: 'e', status: 'failed', errorMessage: 'WebCodecs encoder failed', fileSizeBytes: 0 }),
  ];

  const insights = analyzeRenderBottlenecks(entries);
  assert.ok(insights.length >= 2);
  assert.ok(insights.some((i) => i.id === 'bottleneck-high-res'));
});

test('buildSizeEfficiencyScatterSeries and buildFailureDiagnostics categorize cleanly', () => {
  const entries: VideoExportLogEntry[] = [
    makeEntry({ id: 's1', preset: '1080p High', durationSec: 60, fileSizeBytes: 30 * 1024 * 1024 }),
    makeEntry({ id: 'f1', status: 'failed', errorMessage: 'WebCodecs MP4 encoder unsupported', fileSizeBytes: 0 }),
    makeEntry({ id: 'f2', status: 'failed', errorMessage: 'Out of memory / quota exceeded', fileSizeBytes: 0 }),
  ];

  const series = buildSizeEfficiencyScatterSeries(entries);
  assert.equal(series.length, 1);
  assert.equal(series[0].points.length, 1);
  assert.ok(series[0].points[0].fileSizeMb > 29 && series[0].points[0].fileSizeMb < 31);
  assert.ok(series[0].points[0].mbPerMin > 29 && series[0].points[0].mbPerMin < 31);

  const failures = buildFailureDiagnostics(entries);
  assert.equal(failures.length, 2);
  assert.equal(
    failures.reduce((sum, g) => sum + g.count, 0),
    2
  );
});

test('updateVideoExportLogEntryNote persists and trims inline notes', () => {
  const list = appendVideoExportLogEntry([], {
    filename: 'client_cut.mp4',
    resolution: '1920×1080',
    format: 'mp4',
    preset: '1080p High',
    fileSizeBytes: 12_000_000,
    durationSec: 30,
    exportTimeMs: 15_000,
  });
  const id = list[0].id;
  const updated = updateVideoExportLogEntryNote(list, id, '  Final client v2 approved  ');
  assert.equal(updated[0].notes, 'Final client v2 approved');
  const cleared = updateVideoExportLogEntryNote(updated, id, '   ');
  assert.equal(cleared[0].notes, undefined);
});

test('computeAutoTrimSilenceEdits removes leading and trailing silence with 0.15s pad', () => {
  const clip = makeClip({ sourceStartSec: 2, durationSec: 10, sourceDurationSec: 15 });
  const result = computeAutoTrimSilenceEdits(clip, [
    { startSec: 1.5, endSec: 4.0 }, // leading silence through 4.0s
    { startSec: 10.5, endSec: 12.5 }, // trailing silence starting at 10.5s
  ]);

  assert.equal(result.changed, true);
  assert.equal(result.updatedClip.sourceStartSec, 3.85);
  assert.equal(result.updatedClip.durationSec, 6.8);
  assert.equal(result.removedSec, 3.2);
});

test('SOCIAL_PACK_TARGETS covers 16:9, 9:16, and 1:1 formats', () => {
  assert.equal(SOCIAL_PACK_TARGETS.length, 3);
  assert.deepEqual(
    SOCIAL_PACK_TARGETS.map((t) => t.aspectRatio),
    ['16:9', '9:16', '1:1']
  );
});

test('AI caption SRT and VTT formatters output valid timed subtitle blocks', () => {
  const captions = [
    { clipIndex: 0, startSec: 0, endSec: 3.5, text: 'Welcome to DriveCut Studio' },
    { clipIndex: 1, startSec: 3.5, endSec: 7.25, text: 'Edit directly from Google Drive' },
  ];
  const srt = buildSrtFromAiCaptions(captions);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:03,500'));
  assert.ok(srt.includes('Welcome to DriveCut Studio'));

  const vtt = buildVttFromAiCaptions(captions);
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:03.500 --> 00:00:07.250'));
});

test('Auto-Tag Rules sanitize and evaluate filename, kind, and min size correctly', () => {
  const rule = createAutoTagRule({
    name: 'Heavy B-Roll',
    enabled: true,
    namePattern: 'broll|drone',
    fileKind: 'video',
    minSizeMb: 50,
    applyLabel: 'B-Roll',
    addToMediaBank: true,
  });

  assert.ok(sanitizeAutoTagRule(rule));

  const files: DriveFile[] = [
    { id: 'f1', name: 'city_drone_shot.mp4', mimeType: 'video/mp4', size: String(80 * 1024 * 1024) },
    { id: 'f2', name: 'small_broll.mp4', mimeType: 'video/mp4', size: String(10 * 1024 * 1024) },
    { id: 'f3', name: 'notes_drone.pdf', mimeType: 'application/pdf', size: String(90 * 1024 * 1024) },
  ];

  const summary = evaluateAutoTagRules(files, [rule]);
  assert.equal(summary.totalFilesMatched, 1);
  assert.equal(summary.matches[0].file.id, 'f1');
  assert.deepEqual(summary.matches[0].labelsToAdd, ['B-Roll']);
  assert.equal(summary.totalBankAdditions, 1);
});

test('probeBrowserCodecDiagnostics safely returns structured report in Node runtime', async () => {
  const report = await probeBrowserCodecDiagnostics();
  assert.ok(report.checkedAt > 0);
  assert.equal(report.items.length, 5);
  assert.ok(report.recommendedPipeline.length > 0);
});

test('Expanded CloudSyncPayload parses and merges render profiles, export logs, projects, searches, and auto-tag rules', () => {
  const baseTags = { labels: [], taggedFolders: {} };
  const ruleA = createAutoTagRule({
    name: 'Rule A',
    enabled: true,
    namePattern: 'intro',
    fileKind: 'video',
    applyLabel: 'Intro',
    addToMediaBank: false,
  });
  const entryLocal = makeEntry({ id: 'exp-local', filename: 'local.mp4' });
  const entryRemote = makeEntry({ id: 'exp-remote', filename: 'remote.mp4' });

  const localPayload = buildCloudSyncPayload(baseTags, [], 2000, {
    videoExportLog: [entryLocal],
    autoTagRules: [ruleA],
    savedSearches: [
      { id: 's1', name: 'Clips', query: 'clip', category: 'video', createdAt: 1000 },
    ],
  });
  const remotePayload = buildCloudSyncPayload(baseTags, [], 1500, {
    videoExportLog: [entryRemote],
    savedSearches: [
      { id: 's2', name: 'Audio', query: 'bgm', category: 'audio', createdAt: 1200 },
    ],
  });

  const reparsed = parseCloudSyncPayload(JSON.parse(JSON.stringify(localPayload)));
  assert.ok(reparsed);
  assert.equal(reparsed?.autoTagRules?.length, 1);
  assert.equal(reparsed?.videoExportLog?.length, 1);

  const merged = mergeCloudSyncPayloads(localPayload, remotePayload);
  assert.equal(merged.videoExportLog?.length, 2);
  assert.equal(merged.savedSearches?.length, 2);
  assert.equal(merged.autoTagRules?.length, 1);
});
