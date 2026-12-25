import test from 'node:test';
import assert from 'node:assert/strict';
import { DriveFile } from '../../types/drive';
import {
  buildFilePreviewTooltipData,
  computeTooltipCoordinates,
  formatAspectRatioLabel,
  formatMediaDimensions,
  formatVideoDurationText,
} from '../filePreviewTooltip.ts';

test('formatMediaDimensions and formatAspectRatioLabel handle valid and invalid dimensions', () => {
  assert.equal(formatMediaDimensions(1920, 1080), '1920 × 1080 px');
  assert.equal(formatMediaDimensions(1080.4, 1919.7), '1080 × 1920 px');
  assert.equal(formatMediaDimensions(0, 1080), null);
  assert.equal(formatMediaDimensions(undefined, 720), null);

  assert.equal(formatAspectRatioLabel(1920, 1080), '16:9');
  assert.equal(formatAspectRatioLabel(1080, 1080), '1:1');
  assert.equal(formatAspectRatioLabel(1200, 900), '4:3');
  assert.equal(formatAspectRatioLabel(undefined, 100), null);
});

test('formatVideoDurationText formats sub-second, MM:SS, fractional seconds, and HH:MM:SS cleanly', () => {
  assert.equal(formatVideoDurationText('85000'), '01:25');
  assert.equal(formatVideoDurationText('4500'), '00:04.5');
  assert.equal(formatVideoDurationText('600'), '0.6s');
  assert.equal(formatVideoDurationText(3725000), '1:02:05');
  assert.equal(formatVideoDurationText('0'), null);
  assert.equal(formatVideoDurationText(undefined), null);
});

test('buildFilePreviewTooltipData extracts image dimensions, video duration, and fallback dimensions', () => {
  const imageFile: DriveFile = {
    id: 'img-1',
    name: 'banner.png',
    mimeType: 'image/png',
    size: '204800',
    modifiedTime: '2026-11-18T10:00:00.000Z',
    thumbnailLink: 'https://example.com/thumb.png',
    imageMediaMetadata: { width: 1920, height: 1080 },
  };
  const imgData = buildFilePreviewTooltipData(imageFile);
  assert.equal(imgData.kind, 'image');
  assert.equal(imgData.dimensions, '1920 × 1080 px');
  assert.equal(imgData.aspectRatio, '16:9');
  assert.equal(imgData.duration, null);
  assert.equal(imgData.hasMediaMetadata, true);
  assert.equal(imgData.thumbnailUrl, 'https://example.com/thumb.png');

  const videoFile: DriveFile = {
    id: 'vid-1',
    name: 'cut.mp4',
    mimeType: 'video/mp4',
    size: '10485760',
    modifiedTime: '2026-11-18T10:00:00.000Z',
    videoMediaMetadata: { width: 1280, height: 720, durationMillis: '94000' },
  };
  const vidData = buildFilePreviewTooltipData(videoFile);
  assert.equal(vidData.kind, 'video');
  assert.equal(vidData.dimensions, '1280 × 720 px');
  assert.equal(vidData.duration, '01:34');
  assert.equal(vidData.hasMediaMetadata, true);

  const fallbackImgData = buildFilePreviewTooltipData(
    { id: 'img-2', name: 'raw.jpg', mimeType: 'image/jpeg' },
    { width: 800, height: 600 }
  );
  assert.equal(fallbackImgData.dimensions, '800 × 600 px');
  assert.equal(fallbackImgData.aspectRatio, '4:3');

  const folderData = buildFilePreviewTooltipData({
    id: 'fld-1',
    name: 'Assets',
    mimeType: 'application/vnd.google-apps.folder',
  });
  assert.equal(folderData.kind, 'folder');
  assert.equal(folderData.fileSize, null);
  assert.equal(folderData.hasMediaMetadata, false);
});

test('computeTooltipCoordinates flips above when near bottom and clamps horizontally inside viewport', () => {
  const belowPos = computeTooltipCoordinates(
    { top: 100, bottom: 128, left: 140, right: 168, width: 28, height: 28 },
    { width: 1280, height: 720 }
  );
  assert.equal(belowPos.top, 136);
  assert.equal(belowPos.left, 140);

  const flippedPos = computeTooltipCoordinates(
    { top: 620, bottom: 648, left: 1180, right: 1208, width: 28, height: 28 },
    { width: 1280, height: 720 },
    { width: 256, height: 220 }
  );
  assert.equal(flippedPos.top, 392);
  assert.equal(flippedPos.left, 1012);
});
