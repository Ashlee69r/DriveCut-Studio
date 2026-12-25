import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStoragePieChartData,
  buildStorageVisualizationPieData,
  classifyStorageCategory,
  computeStorageBreakdown,
  formatCategoryPercentage,
  FREE_SPACE_COLOR_HEX,
} from '../storageBreakdown.ts';
import { FOLDER_MIME, SHORTCUT_MIME } from '../format.ts';

test('classifyStorageCategory categorizes video, audio, image, documents, and other MIME types', () => {
  assert.equal(classifyStorageCategory('video/mp4'), 'video');
  assert.equal(classifyStorageCategory('video/webm'), 'video');
  assert.equal(classifyStorageCategory('audio/mpeg'), 'audio');
  assert.equal(classifyStorageCategory('audio/wav'), 'audio');
  assert.equal(classifyStorageCategory('image/png'), 'image');
  assert.equal(classifyStorageCategory('image/jpeg'), 'image');
  assert.equal(classifyStorageCategory('application/pdf'), 'documents');
  assert.equal(
    classifyStorageCategory('application/vnd.google-apps.document'),
    'documents'
  );
  assert.equal(
    classifyStorageCategory(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ),
    'documents'
  );
  assert.equal(classifyStorageCategory('text/plain'), 'documents');
  assert.equal(classifyStorageCategory('application/zip'), 'other');
});

test('computeStorageBreakdown aggregates bytes and percentages accurately across all 5 categories while skipping folders/shortcuts', () => {
  const breakdown = computeStorageBreakdown(
    [
      { mimeType: FOLDER_MIME, size: undefined },
      { mimeType: SHORTCUT_MIME, size: '100' },
      { mimeType: 'video/mp4', size: '5000' },
      { mimeType: 'audio/mp3', size: '1000' },
      { mimeType: 'image/jpeg', size: '2500' },
      { mimeType: 'application/pdf', size: '1000' },
      { mimeType: 'application/zip', size: '500' },
    ],
    false
  );

  assert.equal(breakdown.scannedFileCount, 5);
  assert.equal(breakdown.totalCategorizedBytes, 10000);
  assert.equal(breakdown.truncated, false);

  const byId = new Map(breakdown.segments.map((s) => [s.id, s]));
  assert.equal(byId.get('video')?.bytes, 5000);
  assert.equal(byId.get('video')?.percentage, 50);
  assert.equal(byId.get('audio')?.bytes, 1000);
  assert.equal(byId.get('audio')?.percentage, 10);
  assert.equal(byId.get('image')?.bytes, 2500);
  assert.equal(byId.get('image')?.percentage, 25);
  assert.equal(byId.get('documents')?.bytes, 1000);
  assert.equal(byId.get('documents')?.percentage, 10);
  assert.equal(byId.get('other')?.bytes, 500);
  assert.equal(byId.get('other')?.percentage, 5);

  const pieData = buildStoragePieChartData(breakdown);
  assert.deepEqual(
    pieData.map((d) => d.id),
    ['video', 'image', 'audio', 'documents', 'other']
  );
  assert.equal(pieData[0].name, 'Video');
  assert.equal(pieData[0].value, 5000);
  assert.equal(pieData[0].fill, pieData[0].colorHex);
});

test('computeStorageBreakdown and buildStoragePieChartData handle empty or zero-byte file lists safely', () => {
  const breakdown = computeStorageBreakdown([{ mimeType: 'text/plain', size: '0' }], true);
  assert.equal(breakdown.scannedFileCount, 1);
  assert.equal(breakdown.totalCategorizedBytes, 0);
  assert.equal(breakdown.truncated, true);
  for (const seg of breakdown.segments) {
    assert.equal(seg.percentage, 0);
  }
  assert.deepEqual(buildStoragePieChartData(breakdown), []);
  assert.deepEqual(buildStoragePieChartData(null), []);
});

test('formatCategoryPercentage formats zero, sub-1%, integer, and decimal percentages cleanly', () => {
  assert.equal(formatCategoryPercentage(0), '0%');
  assert.equal(formatCategoryPercentage(-5), '0%');
  assert.equal(formatCategoryPercentage(Number.NaN), '0%');
  assert.equal(formatCategoryPercentage(12, 0), '0%');
  assert.equal(formatCategoryPercentage(0.42, 200), '<1%');
  assert.equal(formatCategoryPercentage(49.6, 5000), '50%');
  assert.equal(formatCategoryPercentage(49.64, 5000, 1), '49.6%');
});

test('buildStorageVisualizationPieData supports Used Share vs Total Quota scopes with Available free space slice', () => {
  const breakdown = computeStorageBreakdown([
    { mimeType: 'video/mp4', size: '6000' },
    { mimeType: 'image/png', size: '2000' },
    { mimeType: 'application/pdf', size: '2000' },
  ]);
  const quota = {
    limit: '20000',
    usage: '10000',
    usageInDrive: '10000',
    usageInDriveTrash: '0',
  };

  // Used Share scope: percentages sum to 100% of categorized bytes, while quotaPercentage tracks share of total quota
  const usedSlices = buildStorageVisualizationPieData(breakdown, {
    scope: 'used',
    quota,
  });
  assert.deepEqual(
    usedSlices.map((s) => s.id),
    ['video', 'image', 'documents']
  );
  assert.equal(usedSlices[0].percentage, 60);
  assert.equal(usedSlices[0].quotaPercentage, 30);
  assert.equal(usedSlices.some((s) => s.isFreeSpace), false);

  // Total Quota scope: percentages are computed against quota.limit and include an Available free space slice
  const quotaSlices = buildStorageVisualizationPieData(breakdown, {
    scope: 'quota',
    quota,
  });
  assert.deepEqual(
    quotaSlices.map((s) => s.id),
    ['video', 'image', 'documents', 'free']
  );
  assert.equal(quotaSlices[0].percentage, 30);
  assert.equal(quotaSlices[1].percentage, 10);
  assert.equal(quotaSlices[2].percentage, 10);
  const freeSlice = quotaSlices[3];
  assert.equal(freeSlice.name, 'Available');
  assert.equal(freeSlice.value, 10000);
  assert.equal(freeSlice.percentage, 50);
  assert.equal(freeSlice.quotaPercentage, 50);
  assert.equal(freeSlice.colorHex, FREE_SPACE_COLOR_HEX);
  assert.equal(freeSlice.isFreeSpace, true);

  // Unlimited quota (no limit) falls back gracefully to Used Share slices without a free slice
  const unlimitedSlices = buildStorageVisualizationPieData(breakdown, {
    scope: 'quota',
    quota: { usage: '10000', usageInDrive: '10000', usageInDriveTrash: '0' },
  });
  assert.deepEqual(
    unlimitedSlices.map((s) => s.id),
    ['video', 'image', 'documents']
  );
  assert.equal(unlimitedSlices[0].percentage, 60);
  assert.equal(unlimitedSlices[0].quotaPercentage, null);
});
