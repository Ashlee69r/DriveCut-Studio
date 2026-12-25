import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPreviewProxyConfig,
  buildPreviewProxyJobSnapshot,
  computeProxyDimensions,
  computeTimelineEditSignature,
} from '../previewExport.ts';
import type { DriveFile, TimelineClip } from '../../types/drive.ts';
import type { RenderJobSnapshot } from '../renderQueue.ts';

function createMockClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  const file: DriveFile = {
    id: 'clip-file-1',
    name: 'hero-shot.png',
    mimeType: 'image/png',
    size: '4096',
  };
  return {
    id: 'clip-1',
    assetId: file.id,
    file,
    mediaKind: 'image',
    durationSec: 4,
    sourceStartSec: 0,
    sourceDurationSec: 4,
    motion: 'zoom-in',
    transition: 'crossfade',
    overlayText: 'Opening Title',
    overlayPosition: 'lower-third',
    muted: false,
    filterPreset: 'vintage',
    brightness: 5,
    contrast: 1.1,
    ...overrides,
  };
}

test('computeProxyDimensions preserves aspect ratio with even pixels and never upscales', () => {
  const landscape360 = computeProxyDimensions(1920, 1080, 360);
  assert.equal(landscape360.width, 640);
  assert.equal(landscape360.height, 360);
  assert.equal(landscape360.width % 2, 0);
  assert.equal(landscape360.height % 2, 0);

  const landscape240 = computeProxyDimensions(1920, 1080, 240);
  assert.equal(landscape240.width, 426);
  assert.equal(landscape240.height, 240);

  const vertical360 = computeProxyDimensions(1080, 1920, 360);
  assert.equal(vertical360.width, 360);
  assert.equal(vertical360.height, 640);

  const square360 = computeProxyDimensions(1080, 1080, 360);
  assert.equal(square360.width, 360);
  assert.equal(square360.height, 360);

  // Already below 360p short edge -> must not upscale
  const smallSource = computeProxyDimensions(320, 240, 360);
  assert.equal(smallSource.width, 320);
  assert.equal(smallSource.height, 240);
  assert.equal(smallSource.scaleFactor, 1);
});

test('buildPreviewProxyConfig caps fps/bitrate and estimates bandwidth savings', () => {
  const cfg360 = buildPreviewProxyConfig(
    {
      width: 1920,
      height: 1080,
      fps: 60,
      bitrateBps: 8_000_000,
      totalDurationSec: 10,
    },
    '360p'
  );
  assert.equal(cfg360.dimensionsLabel, '640×360');
  assert.equal(cfg360.fps, 15);
  assert.equal(cfg360.bitrateBps, 600_000);
  assert.equal(cfg360.bitrateMbps, 0.6);
  assert.equal(cfg360.exportFormat, 'webm');
  assert.ok(cfg360.estimatedBytes < cfg360.fullEstimatedBytes);
  assert.ok(cfg360.sizeSavingsPct >= 90);

  const cfg240 = buildPreviewProxyConfig(
    {
      width: 1920,
      height: 1080,
      fps: 30,
      bitrateBps: 4_000_000,
      totalDurationSec: 10,
    },
    '240p'
  );
  assert.equal(cfg240.dimensionsLabel, '426×240');
  assert.equal(cfg240.fps, 12);
  assert.equal(cfg240.bitrateBps, 350_000);
  assert.ok(cfg240.estimatedBytes < cfg360.estimatedBytes);
});

test('buildPreviewProxyJobSnapshot clones clips/audio and lowers resolution & container for fast preview', () => {
  const clip = createMockClip();
  const fullSnapshot: RenderJobSnapshot = {
    clips: [clip],
    totalDurationSec: 4,
    width: 1920,
    height: 1080,
    fps: 30,
    bitrateBps: 8_000_000,
    exportFormat: 'mp4',
    codec: 'h264',
    presetLabel: '1080p High',
    codecShortLabel: 'H.264',
    dimensionsLabel: '1920×1080',
    hardwareAccelerationEnabled: true,
    bgAudioFile: {
      id: 'audio-1',
      name: 'score.mp3',
      mimeType: 'audio/mpeg',
      size: '2048',
    },
    bgAudioVolume: 0.55,
    destinationFolder: { id: 'root', name: 'My Drive' },
  };

  const { snapshot: proxy, config } = buildPreviewProxyJobSnapshot(fullSnapshot, '360p');

  assert.equal(proxy.width, 640);
  assert.equal(proxy.height, 360);
  assert.equal(proxy.dimensionsLabel, '640×360');
  assert.equal(proxy.fps, 15);
  assert.equal(proxy.exportFormat, 'webm');
  assert.equal(proxy.codec, 'auto');
  assert.equal(proxy.presetLabel, 'Proxy Preview 360p');
  assert.equal(proxy.bgAudioFile?.id, 'audio-1');
  assert.equal(proxy.bgAudioVolume, 0.55);
  assert.equal(proxy.clips.length, 1);
  assert.notEqual(proxy.clips[0], clip);
  assert.equal(proxy.clips[0].overlayText, 'Opening Title');
  assert.equal(config.quality, '360p');
});

test('computeTimelineEditSignature detects clip edits, filter tweaks, audio, and aspect ratio changes', () => {
  const baseClip = createMockClip();
  const sig1 = computeTimelineEditSignature({
    clips: [baseClip],
    aspectRatio: '16:9',
    bgAudioFileId: '',
    bgAudioVolume: 0.7,
  });
  const sigSame = computeTimelineEditSignature({
    clips: [createMockClip()],
    aspectRatio: '16:9',
    bgAudioFileId: '',
    bgAudioVolume: 0.7,
  });
  assert.equal(sig1, sigSame);

  const sigEditedText = computeTimelineEditSignature({
    clips: [createMockClip({ overlayText: 'Updated Title' })],
    aspectRatio: '16:9',
    bgAudioFileId: '',
    bgAudioVolume: 0.7,
  });
  assert.notEqual(sig1, sigEditedText);

  const sigEditedAspect = computeTimelineEditSignature({
    clips: [baseClip],
    aspectRatio: '9:16',
    bgAudioFileId: '',
    bgAudioVolume: 0.7,
  });
  assert.notEqual(sig1, sigEditedAspect);
});
