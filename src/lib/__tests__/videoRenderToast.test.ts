import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBatchRenderDownloadToast,
  buildVideoRenderCompleteToast,
  buildVideoRenderFailedToast,
  DEFAULT_RENDER_FOLDER,
  resolveRenderDestinationFolder,
} from '../videoRenderToast.ts';

test('resolveRenderDestinationFolder prefers explicit folder, falls back to active folder, then My Drive', () => {
  assert.deepEqual(
    resolveRenderDestinationFolder(
      { id: 'folder-exports', name: '  Final Renders  ' },
      { id: 'folder-projects', name: 'Client Projects' }
    ),
    { id: 'folder-exports', name: 'Final Renders' }
  );

  assert.deepEqual(
    resolveRenderDestinationFolder(null, {
      id: 'folder-projects',
      name: 'Client Projects',
    }),
    { id: 'folder-projects', name: 'Client Projects' }
  );

  assert.deepEqual(
    resolveRenderDestinationFolder(undefined, undefined),
    DEFAULT_RENDER_FOLDER
  );
});

test('buildVideoRenderCompleteToast emits success toast with View in Folder and Download actions', () => {
  let viewedFolder: { id: string; name: string } | null = null;
  let downloaded = false;

  const toast = buildVideoRenderCompleteToast({
    fileName: 'drivecut-1080p-high.mp4',
    fileSizeBytes: 2 * 1024 * 1024,
    presetLabel: '1080p High · H.264',
    dimensions: '1920×1080',
    targetFolder: { id: 'folder-projects', name: 'Client Projects' },
    onViewInFolder: (folder) => {
      viewedFolder = folder;
    },
    onDownload: () => {
      downloaded = true;
    },
  });

  assert.equal(toast.variant, 'success');
  assert.equal(toast.title, 'Video render complete');
  assert.match(toast.description || '', /drivecut-1080p-high\.mp4/);
  assert.match(toast.description || '', /1080p High · H\.264/);
  assert.match(toast.description || '', /1920×1080/);
  assert.match(toast.description || '', /Client Projects/);

  assert.equal(toast.action?.label, 'View in Folder');
  assert.equal(toast.secondaryAction?.label, 'Download');

  toast.action?.onClick();
  assert.deepEqual(viewedFolder, {
    id: 'folder-projects',
    name: 'Client Projects',
  });

  toast.secondaryAction?.onClick();
  assert.equal(downloaded, true);
});

test('buildVideoRenderFailedToast emits error toast with Retry Render and Switch to WebM on MP4 failures', () => {
  let retried = false;
  let switchedToWebm = false;

  const toast = buildVideoRenderFailedToast({
    reason: 'H.264 encoder unavailable.',
    presetLabel: '1080p High',
    exportFormat: 'mp4',
    onRetry: () => {
      retried = true;
    },
    onSwitchToWebm: () => {
      switchedToWebm = true;
    },
  });

  assert.equal(toast.variant, 'error');
  assert.equal(toast.title, 'Video render failed');
  assert.match(toast.description || '', /1080p High · \.mp4 — H\.264 encoder unavailable\./);
  assert.equal(toast.action?.label, 'Retry Render');
  assert.equal(toast.secondaryAction?.label, 'Switch to WebM');

  toast.action?.onClick();
  toast.secondaryAction?.onClick();
  assert.equal(retried, true);
  assert.equal(switchedToWebm, true);
});

test('buildVideoRenderFailedToast omits Switch to WebM on WebM failures and handles empty reason', () => {
  const toast = buildVideoRenderFailedToast({
    reason: '   ',
    presetLabel: '480p Mobile',
    exportFormat: 'webm',
    onSwitchToWebm: () => {
      throw new Error('Should not be attached for webm');
    },
  });

  assert.equal(toast.variant, 'error');
  assert.equal(toast.title, 'Video render failed');
  assert.match(
    toast.description || '',
    /480p Mobile · \.webm — An unexpected error occurred while rendering your video\./
  );
  assert.equal(toast.action, undefined);
  assert.equal(toast.secondaryAction, undefined);
});

test('buildBatchRenderDownloadToast covers success, partial, failed, cancelled, and empty results', () => {
  assert.equal(
    buildBatchRenderDownloadToast({
      downloadedCount: 0,
      failedCount: 0,
      totalRequested: 0,
      totalBytes: 0,
    }),
    null
  );

  const successMulti = buildBatchRenderDownloadToast({
    downloadedCount: 3,
    failedCount: 0,
    totalRequested: 3,
    totalBytes: 5 * 1024 * 1024,
  });
  assert.equal(successMulti?.variant, 'success');
  assert.equal(successMulti?.title, 'Downloaded 3 rendered videos');
  assert.match(successMulti?.description || '', /3 files/);

  const partial = buildBatchRenderDownloadToast({
    downloadedCount: 2,
    failedCount: 1,
    totalRequested: 3,
    totalBytes: 2048,
  });
  assert.equal(partial?.variant, 'warning');
  assert.equal(partial?.title, 'Batch download partially complete');

  const allFailed = buildBatchRenderDownloadToast({
    downloadedCount: 0,
    failedCount: 2,
    totalRequested: 2,
    totalBytes: 0,
  });
  assert.equal(allFailed?.variant, 'error');
  assert.equal(allFailed?.title, 'Batch download failed');

  const cancelled = buildBatchRenderDownloadToast({
    downloadedCount: 1,
    failedCount: 0,
    totalRequested: 3,
    totalBytes: 1024,
    cancelled: true,
  });
  assert.equal(cancelled?.variant, 'info');
  assert.equal(cancelled?.title, 'Batch download stopped');
  assert.match(cancelled?.description || '', /1 of 3/);

  const zipSuccess = buildBatchRenderDownloadToast({
    downloadedCount: 2,
    failedCount: 0,
    totalRequested: 2,
    totalBytes: 4 * 1024 * 1024,
    zipFileName: 'drivecut-renders-2026-11-29.zip',
  });
  assert.equal(zipSuccess?.variant, 'success');
  assert.equal(zipSuccess?.title, 'Downloaded ZIP archive');
  assert.match(zipSuccess?.description || '', /drivecut-renders-2026-11-29\.zip/);
  assert.match(zipSuccess?.description || '', /2 videos/);

  const zipCancelled = buildBatchRenderDownloadToast({
    downloadedCount: 0,
    failedCount: 0,
    totalRequested: 2,
    totalBytes: 0,
    cancelled: true,
  });
  assert.equal(zipCancelled?.variant, 'info');
  assert.match(zipCancelled?.description || '', /Bulk ZIP download was cancelled/);
});
