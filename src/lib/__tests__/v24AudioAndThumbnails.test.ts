import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_MASTERING_PRESETS,
  analyzeBufferLoudness,
  applyVoiceMasteringPcm,
  clampAudioMasteringConfig,
  dbToLinear,
} from '../audioMastering.ts';
import {
  createDefaultThumbnailOverlay,
  scoreThumbnailFrameImageData,
} from '../thumbnailStudio.ts';
import { DEFAULT_BRAND_KIT } from '../brandKit.ts';

function buildVoiceWithRumble(sampleRate: number, seconds: number, amplitude: number): Float32Array {
  const len = Math.round(sampleRate * seconds);
  const samples = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const talking = Math.floor(t * 2) % 2 === 0;
    const voice = talking
      ? amplitude * Math.sin(2 * Math.PI * 240 * t) + amplitude * 0.5 * Math.sin(2 * Math.PI * 620 * t)
      : 0;
    const lowRumble = 0.012 * Math.sin(2 * Math.PI * 45 * t);
    const floorHiss = 0.004 * Math.sin(2 * Math.PI * 1900 * t + i * 0.37);
    samples[i] = voice + lowRumble + floorHiss;
  }
  return samples;
}

describe('v2.4 AI Audio Mastering (-14 LUFS & Voice Isolation)', () => {
  it('measures quiet speech accurately and normalizes toward -14 LUFS without exceeding true-peak ceiling', () => {
    const sampleRate = 24000;
    const raw = buildVoiceWithRumble(sampleRate, 2.0, 0.04);
    const config = { ...AUDIO_MASTERING_PRESETS['youtube-broadcast'].config };

    const result = applyVoiceMasteringPcm(raw, sampleRate, config);

    assert.ok(result.before.integratedLufs < -20, `expected quiet input, got ${result.before.integratedLufs}`);
    assert.ok(
      Math.abs(result.after.integratedLufs - -14) <= 2.5,
      `expected mastered LUFS near -14, got ${result.after.integratedLufs}`
    );
    assert.ok(
      result.after.truePeakDbfs <= config.truePeakCeilingDb + 0.15,
      `expected peak <= ${config.truePeakCeilingDb}, got ${result.after.truePeakDbfs}`
    );
  });

  it('brickwall limits hot clipping peaks below truePeakCeilingDb', () => {
    const sampleRate = 24000;
    const hot = buildVoiceWithRumble(sampleRate, 1.0, 1.4);
    const config = clampAudioMasteringConfig({
      enabled: true,
      voiceIsolationEnabled: false,
      normalizeEnabled: false,
      truePeakCeilingDb: -1.0,
    });
    const { samples, after } = applyVoiceMasteringPcm(hot, sampleRate, config);
    const ceiling = dbToLinear(-1.0);
    let maxPeak = 0;
    for (let i = 0; i < samples.length; i += 1) {
      maxPeak = Math.max(maxPeak, Math.abs(samples[i]));
    }
    assert.ok(maxPeak <= ceiling + 1e-4, `expected peak <= ${ceiling}, got ${maxPeak}`);
    assert.equal(after.clippingSamples, 0);
  });

  it('returns safe baseline metrics on empty input buffers', () => {
    const empty = analyzeBufferLoudness(new Float32Array(0), 48000);
    assert.equal(empty.integratedLufs, -70);
    assert.equal(empty.recommendedGainDb, 0);
  });
});

describe('v2.4 AI Thumbnail Studio Frame Scorer & Overlay Defaults', () => {
  it('ranks crisp high-contrast colorful frames above pitch-black or flat low-contrast frames', () => {
    const w = 32;
    const h = 18;
    const dark = new Uint8ClampedArray(w * h * 4);
    const flatGray = new Uint8ClampedArray(w * h * 4);
    const crisp = new Uint8ClampedArray(w * h * 4);

    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = (y * w + x) * 4;
        dark[idx] = 4;
        dark[idx + 1] = 4;
        dark[idx + 2] = 4;
        dark[idx + 3] = 255;

        flatGray[idx] = 128;
        flatGray[idx + 1] = 128;
        flatGray[idx + 2] = 128;
        flatGray[idx + 3] = 255;

        const checker = (x + y) % 2 === 0;
        crisp[idx] = checker ? 245 : 22;
        crisp[idx + 1] = checker ? 225 : 42;
        crisp[idx + 2] = checker ? 85 : 95;
        crisp[idx + 3] = 255;
      }
    }

    const darkScore = scoreThumbnailFrameImageData(dark, w, h);
    const flatScore = scoreThumbnailFrameImageData(flatGray, w, h);
    const crispScore = scoreThumbnailFrameImageData(crisp, w, h);

    assert.ok(crispScore.overallScore > flatScore.overallScore);
    assert.ok(crispScore.overallScore > darkScore.overallScore);
    assert.ok(crispScore.sharpness > 50);
  });

  it('inherits Brand Kit colors, font, and watermark text into default thumbnail overlay', () => {
    const overlay = createDefaultThumbnailOverlay({
      ...DEFAULT_BRAND_KIT,
      primaryColor: '#DC2626',
      fontFamily: 'Playfair Display',
      defaultWatermarkText: 'Acme Media',
    });
    assert.equal(overlay.accentColor, '#DC2626');
    assert.equal(overlay.fontFamily, 'Playfair Display');
    assert.equal(overlay.watermarkText, 'Acme Media');
    assert.equal(overlay.showBrandWatermark, true);
  });
});
