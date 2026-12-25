import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUniqueBatchDownloadNames,
  cancelRenderJobInQueue,
  clearFinishedRenderJobs,
  computeFrameRatioProgress,
  computeQueueJobCompletionEstimates,
  computeSelectedRenderJobsStats,
  createRenderQueueJob,
  DownloadableRenderJob,
  enqueueRenderJob,
  executeBatchRenderDownload,
  executeBatchRenderZipDownload,
  formatEstimatedCompletionTime,
  formatTimeRemainingCountdown,
  getActiveRenderJob,
  getDownloadableRenderJobs,
  getNextQueuedRenderJob,
  isRenderJobDownloadable,
  moveQueuedRenderJob,
  reconcileSelectedRenderJobIds,
  removeRenderJob,
  RenderJobSnapshot,
  RenderQueueJob,
  requeueRenderJob,
  selectAllDownloadableRenderJobs,
  summarizeRenderQueue,
  toggleRenderJobSelection,
  updateRenderJob,
} from '../renderQueue.ts';

function makeSnapshot(overrides: Partial<RenderJobSnapshot> = {}): RenderJobSnapshot {
  return {
    clips: [
      {
        id: 'clip-1',
        assetId: 'asset-1',
        file: {
          id: 'asset-1',
          name: 'intro.png',
          mimeType: 'image/png',
        },
        mediaKind: 'image',
        durationSec: 3,
        sourceStartSec: 0,
        sourceDurationSec: 3,
        motion: 'static',
        transition: 'cut',
        overlayText: '',
        overlayPosition: 'lower-third',
        muted: false,
      },
    ],
    totalDurationSec: 3,
    width: 854,
    height: 480,
    fps: 30,
    bitrateBps: 2_500_000,
    exportFormat: 'webm',
    codec: 'vp9',
    presetLabel: '480p Mobile',
    codecShortLabel: 'VP9',
    dimensionsLabel: '854×480',
    hardwareAccelerationEnabled: true,
    bgAudioFile: null,
    bgAudioVolume: 0.7,
    destinationFolder: { id: 'folder-1', name: 'Client Projects' },
    ...overrides,
  };
}

function makeCompletedJob(
  fileName: string,
  sizeBytes: number,
  now: number,
  format: 'webm' | 'mp4' = 'webm'
): DownloadableRenderJob {
  const base = createRenderQueueJob(
    makeSnapshot({ exportFormat: format, presetLabel: format === 'mp4' ? '1080p High' : '720p HD' }),
    undefined,
    now
  );
  const file = new File([new Uint8Array(sizeBytes)], fileName, {
    type: format === 'mp4' ? 'video/mp4' : 'video/webm',
  });
  return {
    ...base,
    status: 'completed',
    progress: 100,
    completedAt: now + 500,
    output: {
      file,
      url: `blob:https://drivecut.local/${base.id}`,
      presetLabel: base.snapshot.presetLabel,
      dimensions: base.snapshot.dimensionsLabel,
      format,
    },
  };
}

test('createRenderQueueJob captures an immutable snapshot and computes default title and frame estimate', () => {
  const snapshot = makeSnapshot({ totalDurationSec: 4, fps: 24, presetLabel: '720p HD' });
  const job = createRenderQueueJob(snapshot, undefined, 1000);

  // Mutating original snapshot afterwards must not alter the queued job snapshot
  snapshot.clips[0].durationSec = 99;
  snapshot.destinationFolder.name = 'Mutated';

  assert.equal(job.status, 'queued');
  assert.equal(job.title, '720p HD (.webm) · 1 clip');
  assert.equal(job.totalFrames, 96);
  assert.equal(job.snapshot.clips[0].durationSec, 3);
  assert.equal(job.snapshot.destinationFolder.name, 'Client Projects');
});

test('enqueue, active lookup, FIFO next-queued lookup, and summary counts work across multiple jobs', () => {
  const j1 = createRenderQueueJob(makeSnapshot({ presetLabel: '480p Mobile' }), undefined, 1000);
  const j2 = createRenderQueueJob(makeSnapshot({ presetLabel: '720p HD' }), undefined, 2000);
  const j3 = createRenderQueueJob(makeSnapshot({ presetLabel: '1080p Full HD' }), undefined, 3000);

  let queue = enqueueRenderJob([], j1);
  queue = enqueueRenderJob(queue, j2);
  queue = enqueueRenderJob(queue, j3);

  assert.equal(getActiveRenderJob(queue), null);
  assert.equal(getNextQueuedRenderJob(queue)?.id, j1.id);

  // Start j1
  queue = updateRenderJob(queue, j1.id, (j) => ({ ...j, status: 'rendering', progress: 45 }));
  assert.equal(getActiveRenderJob(queue)?.id, j1.id);
  assert.equal(getNextQueuedRenderJob(queue)?.id, j2.id);

  const summary = summarizeRenderQueue(queue);
  assert.equal(summary.total, 3);
  assert.equal(summary.activeCount, 1);
  assert.equal(summary.queuedCount, 2);
  assert.equal(summary.pendingCount, 3);
  assert.equal(summary.activeJob?.id, j1.id);
});

test('moveQueuedRenderJob reorders only pending queued jobs without disturbing active or completed items', () => {
  const j1 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Active' }), undefined, 1000);
  const j2 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Second' }), undefined, 2000);
  const j3 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Third' }), undefined, 3000);

  let queue = [
    { ...j1, status: 'rendering' as const },
    j2,
    j3,
  ];

  queue = moveQueuedRenderJob(queue, j3.id, 'up');
  assert.deepEqual(
    queue.map((j) => j.id),
    [j1.id, j3.id, j2.id]
  );

  // Moving top queued job up further is a no-op
  const unchanged = moveQueuedRenderJob(queue, j3.id, 'up');
  assert.deepEqual(
    unchanged.map((j) => j.id),
    [j1.id, j3.id, j2.id]
  );

  queue = moveQueuedRenderJob(queue, j3.id, 'down');
  assert.deepEqual(
    queue.map((j) => j.id),
    [j1.id, j2.id, j3.id]
  );
});

test('cancel, retry, remove, and clearFinished manage lifecycle transitions cleanly', () => {
  const j1 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Job 1' }), undefined, 1000);
  const j2 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Job 2' }), undefined, 2000);
  const j3 = createRenderQueueJob(makeSnapshot({ presetLabel: 'Job 3' }), undefined, 3000);

  let queue = [
    { ...j1, status: 'completed' as const, progress: 100, completedAt: 1500 },
    { ...j2, status: 'failed' as const, error: 'Codec error', completedAt: 2500 },
    j3,
  ];

  // Retry failed job resets status back to queued
  queue = requeueRenderJob(queue, j2.id);
  const retried = queue.find((j) => j.id === j2.id);
  assert.equal(retried?.status, 'queued');
  assert.equal(retried?.error, undefined);
  assert.equal(retried?.progress, 0);

  // Cancel j3
  queue = cancelRenderJobInQueue(queue, j3.id, 3500);
  assert.equal(queue.find((j) => j.id === j3.id)?.status, 'cancelled');

  // Clear finished removes j1 (completed) and j3 (cancelled), leaving queued j2
  const { nextQueue, clearedJobs } = clearFinishedRenderJobs(queue);
  assert.equal(clearedJobs.length, 2);
  assert.deepEqual(
    nextQueue.map((j) => j.id),
    [j2.id]
  );

  // Remove remaining job
  const removed = removeRenderJob(nextQueue, j2.id);
  assert.equal(removed.removedJob?.id, j2.id);
  assert.equal(removed.nextQueue.length, 0);
});

test('multi-select helpers filter downloadable jobs, support Shift+click range selection, and reconcile removals', () => {
  const queued = createRenderQueueJob(makeSnapshot(), undefined, 1000);
  const completed1 = makeCompletedJob('cut-a.mp4', 1024, 2000, 'mp4');
  const completed2 = makeCompletedJob('cut-b.webm', 2048, 3000, 'webm');
  const completed3 = makeCompletedJob('cut-c.mp4', 4096, 4000, 'mp4');
  const failed: RenderQueueJob = {
    ...createRenderQueueJob(makeSnapshot(), undefined, 5000),
    status: 'failed',
    error: 'Encoder error',
  };

  const queue: RenderQueueJob[] = [queued, completed1, completed2, completed3, failed];

  assert.equal(isRenderJobDownloadable(queued), false);
  assert.equal(isRenderJobDownloadable(failed), false);
  assert.equal(isRenderJobDownloadable(completed1), true);

  const downloadable = getDownloadableRenderJobs(queue);
  assert.deepEqual(
    downloadable.map((j) => j.id),
    [completed1.id, completed2.id, completed3.id]
  );

  // Single click selects completed1
  const orderedIds = downloadable.map((j) => j.id);
  const step1 = toggleRenderJobSelection({
    orderedDownloadableIds: orderedIds,
    currentSelected: new Set(),
    targetId: completed1.id,
    anchorId: null,
    shiftKey: false,
  });
  assert.deepEqual([...step1.nextSelected], [completed1.id]);
  assert.equal(step1.nextAnchorId, completed1.id);

  // Shift+click completed3 selects range [completed1, completed2, completed3]
  const step2 = toggleRenderJobSelection({
    orderedDownloadableIds: orderedIds,
    currentSelected: step1.nextSelected,
    targetId: completed3.id,
    anchorId: step1.nextAnchorId,
    shiftKey: true,
  });
  assert.deepEqual([...step2.nextSelected], [completed1.id, completed2.id, completed3.id]);

  // Attempting to select non-downloadable job is a no-op
  const stepIgnored = toggleRenderJobSelection({
    orderedDownloadableIds: orderedIds,
    currentSelected: step2.nextSelected,
    targetId: queued.id,
    anchorId: step2.nextAnchorId,
    shiftKey: false,
  });
  assert.deepEqual([...stepIgnored.nextSelected], [completed1.id, completed2.id, completed3.id]);

  // Selected stats sums file sizes accurately
  const stats = computeSelectedRenderJobsStats(queue, step2.nextSelected);
  assert.equal(stats.count, 3);
  assert.equal(stats.totalBytes, 1024 + 2048 + 4096);

  // Removing completed2 from queue reconciles selection automatically
  const shortenedQueue = queue.filter((j) => j.id !== completed2.id);
  const reconciled = reconcileSelectedRenderJobIds(step2.nextSelected, shortenedQueue);
  assert.deepEqual([...reconciled], [completed1.id, completed3.id]);

  // selectAllDownloadableRenderJobs picks all ready jobs in shortenedQueue
  assert.deepEqual(
    [...selectAllDownloadableRenderJobs(shortenedQueue)],
    [completed1.id, completed3.id]
  );
});

test('buildUniqueBatchDownloadNames deduplicates colliding filenames while preserving extensions', () => {
  const j1 = makeCompletedJob('drivecut-720p.mp4', 512, 1000, 'mp4');
  const j2 = makeCompletedJob('drivecut-720p.mp4', 512, 1001, 'mp4');
  const j3 = makeCompletedJob('DRIVECUT-720P.MP4', 512, 1002, 'mp4');
  const j4 = makeCompletedJob('clip-no-ext', 256, 1003, 'webm');
  const j5 = makeCompletedJob('clip-no-ext', 256, 1004, 'webm');

  const resolved = buildUniqueBatchDownloadNames([j1, j2, j3, j4, j5]);
  assert.deepEqual(
    resolved.map((r) => r.downloadName),
    [
      'drivecut-720p.mp4',
      'drivecut-720p (2).mp4',
      'DRIVECUT-720P (3).MP4',
      'clip-no-ext',
      'clip-no-ext (2)',
    ]
  );
});

test('executeBatchRenderDownload triggers staggered downloads, isolates failures, and supports cancellation', async () => {
  const j1 = makeCompletedJob('promo.mp4', 1000, 1000, 'mp4');
  const j2 = makeCompletedJob('promo.mp4', 2000, 2000, 'mp4');
  const j3 = makeCompletedJob('teaser.webm', 3000, 3000, 'webm');
  const queued = createRenderQueueJob(makeSnapshot(), undefined, 4000);

  const triggered: Array<{ id: string; name: string }> = [];
  const sleeps: number[] = [];
  const progressEvents: Array<{ completed: number; total: number; currentFileName: string }> = [];

  const result = await executeBatchRenderDownload([j1, queued, j2, j3], {
    delayMs: 150,
    triggerDownload: (job, name) => {
      triggered.push({ id: job.id, name });
    },
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    onProgress: (p) => {
      progressEvents.push(p);
    },
  });

  assert.equal(result.cancelled, false);
  assert.equal(result.failed.length, 0);
  assert.equal(result.downloaded.length, 3);
  assert.equal(result.totalBytes, 6000);
  assert.deepEqual(triggered, [
    { id: j1.id, name: 'promo.mp4' },
    { id: j2.id, name: 'promo (2).mp4' },
    { id: j3.id, name: 'teaser.webm' },
  ]);
  // Sleep happens between files (N - 1 times)
  assert.deepEqual(sleeps, [150, 150]);
  assert.deepEqual(progressEvents, [
    { completed: 1, total: 3, currentFileName: 'promo.mp4' },
    { completed: 2, total: 3, currentFileName: 'promo (2).mp4' },
    { completed: 3, total: 3, currentFileName: 'teaser.webm' },
  ]);

  // Partial failure isolation
  const partialResult = await executeBatchRenderDownload([j1, j2], {
    delayMs: 0,
    triggerDownload: (job) => {
      if (job.id === j2.id) throw new Error('Blocked by browser');
    },
  });
  assert.equal(partialResult.downloaded.length, 1);
  assert.equal(partialResult.failed.length, 1);
  assert.equal(partialResult.failed[0].message, 'Blocked by browser');
  assert.equal(partialResult.totalBytes, 1000);

  // Cancellation stops remaining downloads cleanly
  let abort = false;
  const cancelledTriggered: string[] = [];
  const cancelResult = await executeBatchRenderDownload([j1, j2, j3], {
    delayMs: 100,
    shouldAbort: () => abort,
    triggerDownload: (job, name) => {
      cancelledTriggered.push(name);
      if (job.id === j1.id) abort = true;
    },
    sleep: async () => {},
  });
  assert.equal(cancelResult.cancelled, true);
  assert.deepEqual(cancelledTriggered, ['promo.mp4']);
  assert.equal(cancelResult.downloaded.length, 1);
});

test('executeBatchRenderZipDownload packages selected renders into a single ZIP and handles cancellation and errors', async () => {
  const j1 = makeCompletedJob('clip.mp4', 1200, 1000, 'mp4');
  const j2 = makeCompletedJob('clip.mp4', 2400, 2000, 'mp4');
  const queued = createRenderQueueJob(makeSnapshot(), undefined, 3000);

  let savedZip: { blob: Blob; fileName: string } | null = null;
  const progressLog: Array<{ completed: number; total: number; currentFileName: string }> = [];

  const result = await executeBatchRenderZipDownload([j1, queued, j2], {
    zipFileName: 'exports-batch.zip',
    onProgress: (p) => progressLog.push(p),
    triggerZipDownload: (blob, fileName) => {
      savedZip = { blob, fileName };
    },
  });

  assert.equal(result.cancelled, false);
  assert.equal(result.error, undefined);
  assert.equal(result.zipFileName, 'exports-batch.zip');
  assert.equal(result.packaged.length, 2);
  assert.deepEqual(
    result.packaged.map((p) => p.fileName),
    ['clip.mp4', 'clip (2).mp4']
  );
  assert.ok(savedZip !== null);
  assert.equal((savedZip as { blob: Blob; fileName: string }).fileName, 'exports-batch.zip');
  assert.equal((savedZip as { blob: Blob; fileName: string }).blob.type, 'application/zip');
  assert.ok(result.zipSizeBytes > 3600);
  assert.deepEqual(progressLog, [
    { completed: 1, total: 2, currentFileName: 'clip.mp4' },
    { completed: 2, total: 2, currentFileName: 'clip (2).mp4' },
  ]);

  // Cancellation aborts before saving ZIP
  const cancelledResult = await executeBatchRenderZipDownload([j1, j2], {
    shouldAbort: () => true,
    triggerZipDownload: () => {
      throw new Error('Should not download when cancelled');
    },
  });
  assert.equal(cancelledResult.cancelled, true);
  assert.equal(cancelledResult.packaged.length, 0);

  // Download trigger error is captured cleanly
  const errorResult = await executeBatchRenderZipDownload([j1], {
    triggerZipDownload: () => {
      throw new Error('Disk full');
    },
  });
  assert.equal(errorResult.cancelled, false);
  assert.equal(errorResult.error, 'Disk full');
  assert.equal(errorResult.packaged.length, 0);
});

test('formatTimeRemainingCountdown formats remainingSeconds into MM:SS, H:MM:SS, or Calculating...', () => {
  assert.equal(formatTimeRemainingCountdown(null), 'Calculating...');
  assert.equal(formatTimeRemainingCountdown(Number.NaN), 'Calculating...');
  assert.equal(formatTimeRemainingCountdown(-5), 'Calculating...');
  assert.equal(formatTimeRemainingCountdown(0), '00:00');
  assert.equal(formatTimeRemainingCountdown(0.2), '00:01');
  assert.equal(formatTimeRemainingCountdown(9), '00:09');
  assert.equal(formatTimeRemainingCountdown(59), '00:59');
  assert.equal(formatTimeRemainingCountdown(60), '01:00');
  assert.equal(formatTimeRemainingCountdown(125.4), '02:06');
  assert.equal(formatTimeRemainingCountdown(3661), '1:01:01');
});

test('computeFrameRatioProgress computes exact processed/total frame ratio and percentage', () => {
  assert.deepEqual(
    computeFrameRatioProgress({
      renderedFrames: 0,
      totalFrames: 300,
      status: 'queued',
    }),
    { processedFrames: 0, totalFrames: 300, frameRatio: 0, progressPct: 0 }
  );

  assert.deepEqual(
    computeFrameRatioProgress({
      renderedFrames: 150,
      totalFrames: 300,
      status: 'rendering',
    }),
    { processedFrames: 150, totalFrames: 300, frameRatio: 0.5, progressPct: 50 }
  );

  // Clamps over-reported frames and returns 100% on finalizing/completed
  assert.deepEqual(
    computeFrameRatioProgress({
      renderedFrames: 999,
      totalFrames: 240,
      status: 'rendering',
    }),
    { processedFrames: 240, totalFrames: 240, frameRatio: 1, progressPct: 100 }
  );

  assert.deepEqual(
    computeFrameRatioProgress({
      renderedFrames: 10,
      totalFrames: 120,
      status: 'completed',
    }),
    { processedFrames: 120, totalFrames: 120, frameRatio: 1, progressPct: 100 }
  );
});

test('computeQueueJobCompletionEstimates derives active and cumulative queued completion times from frame ratios', () => {
  const startEpoch = 1_700_000_000_000;
  // Active job: 10s @ 30fps = 300 frames, 150 processed (50%) after 10s elapsed (2x slower than realtime)
  const activeJob: RenderQueueJob = {
    ...createRenderQueueJob(
      makeSnapshot({ totalDurationSec: 10, fps: 30, presetLabel: 'Active' }),
      undefined,
      startEpoch
    ),
    status: 'rendering',
    startedAt: startEpoch,
    renderedFrames: 150,
    totalFrames: 300,
    progress: 50,
  };

  // Queued job 1: 5s @ 30fps = 150 frames, 0 processed
  const queued1 = createRenderQueueJob(
    makeSnapshot({ totalDurationSec: 5, fps: 30, presetLabel: 'Queued 1' }),
    undefined,
    startEpoch + 1000
  );

  // Queued job 2: 10s @ 30fps = 300 frames, 0 processed
  const queued2 = createRenderQueueJob(
    makeSnapshot({ totalDurationSec: 10, fps: 30, presetLabel: 'Queued 2' }),
    undefined,
    startEpoch + 2000
  );

  const now = startEpoch + 10_000; // 10s elapsed since activeJob started
  const estimates = computeQueueJobCompletionEstimates([activeJob, queued1, queued2], now);

  const estActive = estimates.get(activeJob.id)!;
  assert.equal(estActive.frameRatio, 0.5);
  assert.equal(estActive.progressPct, 50);
  // 10s elapsed for 50% frames => 10s remaining, throughput multiplier = 2.0
  assert.equal(estActive.estimatedRemainingSeconds, 10);
  assert.equal(estActive.estimatedCompletionAt, now + 10_000);

  const estQ1 = estimates.get(queued1.id)!;
  assert.equal(estQ1.processedFrames, 0);
  assert.equal(estQ1.totalFrames, 150);
  assert.equal(estQ1.frameRatio, 0);
  // Wait 10s for active + (5s * 2.0) own render = 20s total
  assert.equal(estQ1.estimatedRemainingSeconds, 20);
  assert.equal(estQ1.estimatedCompletionAt, now + 20_000);

  const estQ2 = estimates.get(queued2.id)!;
  assert.equal(estQ2.processedFrames, 0);
  assert.equal(estQ2.totalFrames, 300);
  // Wait 20s for active+q1 + (10s * 2.0) own render = 40s total
  assert.equal(estQ2.estimatedRemainingSeconds, 40);
  assert.equal(estQ2.estimatedCompletionAt, now + 40_000);

  // Formatting completion clock
  assert.equal(formatEstimatedCompletionTime(null), 'Calculating...');
  assert.ok(formatEstimatedCompletionTime(estQ2.estimatedCompletionAt).length > 0);
});

