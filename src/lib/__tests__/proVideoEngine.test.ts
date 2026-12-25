import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyChromaKeyToRgbaBuffer,
  applyKeyframeEasing,
  clearEditingProxyCache,
  compute540pProxyDimensions,
  computeEnvelopeGainWithFades,
  computeMultiTrackAudioGains,
  createDefaultMultiTrackAudioMix,
  DEFAULT_CHROMA_KEY,
  evaluateClipKeyframes,
  loadEditingProxyRecord,
  removeClipKeyframe,
  saveEditingProxyRecord,
  shouldGenerateEditingProxy,
  upsertClipKeyframe,
} from '../proVideoEngine';

describe('proVideoEngine: keyframe animation curves', () => {
  it('applies linear and cubic easing functions cleanly within [0, 1]', () => {
    assert.equal(applyKeyframeEasing(0, 'linear'), 0);
    assert.equal(applyKeyframeEasing(0.5, 'linear'), 0.5);
    assert.equal(applyKeyframeEasing(1, 'ease-in-out'), 1);
    assert.ok(applyKeyframeEasing(0.25, 'ease-in') < 0.25);
    assert.ok(applyKeyframeEasing(0.25, 'ease-out') > 0.25);
  });

  it('interpolates scale, opacity, and volume across sorted keyframes', () => {
    const kfs = [
      { id: 'k1', timeSec: 0, scale: 1.0, opacity: 0, volume: 0.2, easing: 'linear' as const },
      { id: 'k2', timeSec: 4, scale: 2.0, opacity: 1, volume: 1.0, easing: 'linear' as const },
    ];
    const mid = evaluateClipKeyframes(kfs, 2);
    assert.equal(mid.scale, 1.5);
    assert.equal(mid.opacity, 0.5);
    assert.equal(mid.volume, 0.6);
  });

  it('upserts, clamps, sorts, and removes clip keyframes', () => {
    let kfs = upsertClipKeyframe([], { id: 'a', timeSec: 8, scale: 1.5, easing: 'ease-out' }, 5);
    assert.equal(kfs[0].timeSec, 5);
    kfs = upsertClipKeyframe(kfs, { id: 'b', timeSec: 1, opacity: 0.4, easing: 'linear' }, 5);
    assert.equal(kfs.length, 2);
    assert.equal(kfs[0].id, 'b');
    kfs = removeClipKeyframe(kfs, 'b');
    assert.equal(kfs.length, 1);
    assert.equal(kfs[0].id, 'a');
  });
});

describe('proVideoEngine: YCbCr chroma-key compositor', () => {
  it('keys out matching green screen pixels while preserving non-green foreground', () => {
    // Pixel 0: pure studio green (#00b140 -> 0, 177, 64, 255)
    // Pixel 1: warm skin/red foreground (210, 90, 75, 255)
    const rgba = new Uint8ClampedArray([0, 177, 64, 255, 210, 90, 75, 255]);
    applyChromaKeyToRgbaBuffer(rgba, {
      ...DEFAULT_CHROMA_KEY,
      enabled: true,
      keyColor: '#00b140',
      similarity: 0.25,
      smoothness: 0.08,
      spillSuppression: 0.7,
    });
    assert.equal(rgba[3], 0, 'Green key pixel should become fully transparent');
    assert.equal(rgba[7], 255, 'Foreground subject pixel should remain fully opaque');
  });

  it('leaves buffer untouched when chroma-key is disabled', () => {
    const rgba = new Uint8ClampedArray([0, 177, 64, 255]);
    applyChromaKeyToRgbaBuffer(rgba, { ...DEFAULT_CHROMA_KEY, enabled: false });
    assert.equal(rgba[3], 255);
  });
});

describe('proVideoEngine: A1/A2/A3 multi-track audio mixer & auto-ducking', () => {
  it('ducks A2 Music under active A1 Voice energy above threshold', () => {
    const mix = createDefaultMultiTrackAudioMix();
    mix.lanes.A2.fadeInSec = 0;
    mix.lanes.A2.fadeOutSec = 0;
    const silentVoice = computeMultiTrackAudioGains({
      mix,
      timeSec: 5,
      totalDurationSec: 20,
      voiceEnergyDb: -55,
    });
    const activeVoice = computeMultiTrackAudioGains({
      mix,
      timeSec: 5,
      totalDurationSec: 20,
      voiceEnergyDb: -12,
    });

    assert.equal(silentVoice.duckingActive, false);
    assert.equal(activeVoice.duckingActive, true);
    assert.ok(activeVoice.gains.A2 < silentVoice.gains.A2);
    assert.equal(activeVoice.gains.A3, silentVoice.gains.A3);
  });

  it('respects solo and mute states plus fade-in/fade-out envelopes', () => {
    const mix = createDefaultMultiTrackAudioMix();
    mix.lanes.A3.solo = true;
    const soloed = computeMultiTrackAudioGains({
      mix,
      timeSec: 2,
      totalDurationSec: 10,
      voiceEnergyDb: -10,
    });
    assert.equal(soloed.gains.A1, 0);
    assert.equal(soloed.gains.A2, 0);
    assert.ok(soloed.gains.A3 > 0);
    assert.equal(computeEnvelopeGainWithFades(0.5, 10, 1.0, 1.0), 0.5);
    assert.equal(computeEnvelopeGainWithFades(9.5, 10, 1.0, 1.0), 0.5);
  });
});

describe('proVideoEngine: 540p editing proxies for 4K footage', () => {
  it('flags 4K/1440p or large video files for proxy generation and computes even 540p dimensions', () => {
    assert.equal(
      shouldGenerateEditingProxy({
        mimeType: 'video/mp4',
        videoMediaMetadata: { width: 3840, height: 2160 },
      }),
      true
    );
    assert.equal(
      shouldGenerateEditingProxy({
        mimeType: 'video/mp4',
        size: String(100 * 1024 * 1024),
        videoMediaMetadata: { width: 1920, height: 1080 },
      }),
      true
    );
    assert.equal(
      shouldGenerateEditingProxy({
        mimeType: 'image/png',
        videoMediaMetadata: { width: 4000, height: 3000 },
      }),
      false
    );

    const dims16x9 = compute540pProxyDimensions(3840, 2160);
    assert.equal(dims16x9.width, 960);
    assert.equal(dims16x9.height, 540);
    assert.equal(dims16x9.width % 2, 0);
    assert.equal(dims16x9.height % 2, 0);
  });

  it('saves, loads, and clears editing proxy records via fallback store', async () => {
    await clearEditingProxyCache();
    await saveEditingProxyRecord({
      fileId: 'file-4k-1',
      fileName: 'drone-4k.mp4',
      sourceWidth: 3840,
      sourceHeight: 2160,
      proxyWidth: 960,
      proxyHeight: 540,
      createdAt: Date.now(),
      sizeBytes: 1024,
      blob: new Blob(['proxy-bytes'], { type: 'video/webm' }),
    });
    const loaded = await loadEditingProxyRecord('file-4k-1');
    assert.ok(loaded);
    assert.equal(loaded?.proxyWidth, 960);
    await clearEditingProxyCache();
    assert.equal(await loadEditingProxyRecord('file-4k-1'), null);
  });
});
