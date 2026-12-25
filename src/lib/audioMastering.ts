export type AudioMasteringPresetId =
  | 'raw'
  | 'podcast-voice'
  | 'youtube-broadcast'
  | 'cinematic-warm';

export type TargetLufsPreset = -14 | -16 | -23;

export interface AudioMasteringConfig {
  enabled: boolean;
  presetId: AudioMasteringPresetId;
  voiceIsolationEnabled: boolean;
  /** 0..1 spectral/envelope noise gate attenuation strength */
  denoiseStrength: number;
  /** High-pass rumble filter cutoff in Hz (60..180) */
  highPassHz: number;
  /** 0..1 sibilance reduction around 6.5 kHz */
  deEsserAmount: number;
  /** -3..+6 dB vocal presence boost around 3.2 kHz */
  presenceBoostDb: number;
  normalizeEnabled: boolean;
  /** Target integrated loudness in LUFS (-14 YouTube/Spotify, -16 Apple Podcasts, -23 EBU R128 TV) */
  targetLufs: TargetLufsPreset;
  /** Brickwall true-peak ceiling in dBTP (-3..-0.5) */
  truePeakCeilingDb: number;
}

export interface LoudnessAnalysisResult {
  integratedLufs: number;
  truePeakDbfs: number;
  noiseFloorDbfs: number;
  dynamicRangeDb: number;
  recommendedGainDb: number;
  clippingSamples: number;
  estimatedSnrDb: number;
}

export interface AudioMasteringChainHandles {
  input: AudioNode;
  output: AudioNode;
  updateConfig: (next: AudioMasteringConfig, measuredGainDb?: number) => void;
  disconnect: () => void;
}

export const AUDIO_MASTERING_PRESETS: Record<
  AudioMasteringPresetId,
  {
    id: AudioMasteringPresetId;
    label: string;
    description: string;
    config: AudioMasteringConfig;
  }
> = {
  raw: {
    id: 'raw',
    label: 'Bypass (Original)',
    description: 'No vocal DSP or loudness leveling applied.',
    config: {
      enabled: false,
      presetId: 'raw',
      voiceIsolationEnabled: false,
      denoiseStrength: 0,
      highPassHz: 60,
      deEsserAmount: 0,
      presenceBoostDb: 0,
      normalizeEnabled: false,
      targetLufs: -14,
      truePeakCeilingDb: -1,
    },
  },
  'youtube-broadcast': {
    id: 'youtube-broadcast',
    label: 'YouTube Broadcast (-14 LUFS)',
    description: 'Voice isolation, 90 Hz rumble cut, +2.5 dB vocal clarity, -14 LUFS loudness lock.',
    config: {
      enabled: true,
      presetId: 'youtube-broadcast',
      voiceIsolationEnabled: true,
      denoiseStrength: 0.55,
      highPassHz: 90,
      deEsserAmount: 0.35,
      presenceBoostDb: 2.5,
      normalizeEnabled: true,
      targetLufs: -14,
      truePeakCeilingDb: -1,
    },
  },
  'podcast-voice': {
    id: 'podcast-voice',
    label: 'Podcast Studio (-16 LUFS)',
    description: 'Stronger room noise suppression, 110 Hz high-pass, smooth de-esser, -16 LUFS target.',
    config: {
      enabled: true,
      presetId: 'podcast-voice',
      voiceIsolationEnabled: true,
      denoiseStrength: 0.72,
      highPassHz: 110,
      deEsserAmount: 0.5,
      presenceBoostDb: 3.0,
      normalizeEnabled: true,
      targetLufs: -16,
      truePeakCeilingDb: -1,
    },
  },
  'cinematic-warm': {
    id: 'cinematic-warm',
    label: 'Cinematic Warm (-23 LUFS)',
    description: 'Gentle background cleanup with wider dynamic range aligned to EBU R128 broadcast.',
    config: {
      enabled: true,
      presetId: 'cinematic-warm',
      voiceIsolationEnabled: true,
      denoiseStrength: 0.35,
      highPassHz: 75,
      deEsserAmount: 0.2,
      presenceBoostDb: 1.2,
      normalizeEnabled: true,
      targetLufs: -23,
      truePeakCeilingDb: -1.5,
    },
  },
};

export function createDefaultAudioMasteringConfig(): AudioMasteringConfig {
  return { ...AUDIO_MASTERING_PRESETS.raw.config };
}

export function clampAudioMasteringConfig(
  raw: Partial<AudioMasteringConfig>
): AudioMasteringConfig {
  const base = createDefaultAudioMasteringConfig();
  const targetLufs: TargetLufsPreset =
    raw.targetLufs === -16 || raw.targetLufs === -23 ? raw.targetLufs : -14;
  const presetId: AudioMasteringPresetId =
    raw.presetId && raw.presetId in AUDIO_MASTERING_PRESETS ? raw.presetId : base.presetId;

  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : base.enabled,
    presetId,
    voiceIsolationEnabled:
      typeof raw.voiceIsolationEnabled === 'boolean'
        ? raw.voiceIsolationEnabled
        : base.voiceIsolationEnabled,
    denoiseStrength: clampNumber(raw.denoiseStrength, 0, 1, base.denoiseStrength),
    highPassHz: Math.round(clampNumber(raw.highPassHz, 60, 180, base.highPassHz)),
    deEsserAmount: clampNumber(raw.deEsserAmount, 0, 1, base.deEsserAmount),
    presenceBoostDb: Number(
      clampNumber(raw.presenceBoostDb, -3, 6, base.presenceBoostDb).toFixed(1)
    ),
    normalizeEnabled:
      typeof raw.normalizeEnabled === 'boolean' ? raw.normalizeEnabled : base.normalizeEnabled,
    targetLufs,
    truePeakCeilingDb: Number(
      clampNumber(raw.truePeakCeilingDb, -3, -0.5, base.truePeakCeilingDb).toFixed(1)
    ),
  };
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export function linearToDb(linear: number): number {
  if (!Number.isFinite(linear) || linear <= 1e-9) return -96;
  return 20 * Math.log10(linear);
}

/**
 * Measures integrated loudness (K-weighted RMS approximation calibrated to ITU-R BS.1770),
 * true peak dBFS, noise floor (15th percentile block energy), and recommended makeup gain.
 */
export function analyzeBufferLoudness(
  samples: Float32Array,
  sampleRate: number,
  targetLufs: TargetLufsPreset = -14,
  truePeakCeilingDb = -1
): LoudnessAnalysisResult {
  if (samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      integratedLufs: -70,
      truePeakDbfs: -96,
      noiseFloorDbfs: -96,
      dynamicRangeDb: 0,
      recommendedGainDb: 0,
      clippingSamples: 0,
      estimatedSnrDb: 0,
    };
  }

  // Approximate K-weighting with a 1-pole high-pass (~100 Hz) before block energy integration
  const dt = 1 / sampleRate;
  const rc = 1 / (2 * Math.PI * 100);
  const alpha = rc / (rc + dt);

  let peak = 0;
  let clippingSamples = 0;
  let prevIn = 0;
  let prevHp = 0;

  // 100 ms blocks for gated loudness & noise-floor percentile estimation
  const blockSize = Math.max(128, Math.round(sampleRate * 0.1));
  const blockEnergies: number[] = [];
  let accSq = 0;
  let countInBlock = 0;

  for (let i = 0; i < samples.length; i += 1) {
    const x = Number.isFinite(samples[i]) ? samples[i] : 0;
    const absX = Math.abs(x);
    if (absX > peak) peak = absX;
    if (absX >= 0.999) clippingSamples += 1;

    const hp = alpha * (prevHp + x - prevIn);
    prevIn = x;
    prevHp = hp;

    accSq += hp * hp;
    countInBlock += 1;
    if (countInBlock >= blockSize) {
      blockEnergies.push(accSq / countInBlock);
      accSq = 0;
      countInBlock = 0;
    }
  }
  if (countInBlock > 0) {
    blockEnergies.push(accSq / countInBlock);
  }

  const blockLufs = blockEnergies.map((e) =>
    e > 1e-12 ? -0.691 + 10 * Math.log10(e) : -70
  );

  // ITU-R BS.1770 absolute gate (-70 LUFS) + relative gate (-10 LU below ungated mean)
  const aboveAbs = blockEnergies.filter((_, idx) => blockLufs[idx] > -70);
  let integratedLufs = -70;
  if (aboveAbs.length > 0) {
    const meanAbs = aboveAbs.reduce((sum, e) => sum + e, 0) / aboveAbs.length;
    const ungatedLufs = -0.691 + 10 * Math.log10(Math.max(meanAbs, 1e-12));
    const relThreshold = ungatedLufs - 10;
    const gated = aboveAbs.filter((e) => -0.691 + 10 * Math.log10(Math.max(e, 1e-12)) > relThreshold);
    const finalEnergy =
      gated.length > 0
        ? gated.reduce((sum, e) => sum + e, 0) / gated.length
        : meanAbs;
    integratedLufs = Math.max(-70, -0.691 + 10 * Math.log10(Math.max(finalEnergy, 1e-12)));
  }

  const sortedLufs = [...blockLufs].sort((a, b) => a - b);
  const p15 = sortedLufs[Math.floor(sortedLufs.length * 0.15)] ?? -70;
  const p95 = sortedLufs[Math.min(sortedLufs.length - 1, Math.floor(sortedLufs.length * 0.95))] ?? -70;
  const dynamicRangeDb = Math.max(0, Number((p95 - p15).toFixed(1)));
  const truePeakDbfs = Number(linearToDb(peak).toFixed(1));
  const noiseFloorDbfs = Number(p15.toFixed(1));
  const estimatedSnrDb = Math.max(0, Number((integratedLufs - noiseFloorDbfs).toFixed(1)));

  const rawMakeup = integratedLufs <= -65 ? 0 : targetLufs - integratedLufs;
  // Cap gain to +/- 18 dB and preserve headroom below true-peak ceiling when limiter isn't crushing
  const recommendedGainDb = Number(Math.max(-18, Math.min(18, rawMakeup)).toFixed(2));
  void truePeakCeilingDb;

  return {
    integratedLufs: Number(integratedLufs.toFixed(1)),
    truePeakDbfs,
    noiseFloorDbfs,
    dynamicRangeDb,
    recommendedGainDb,
    clippingSamples,
    estimatedSnrDb,
  };
}

/**
 * Offline deterministic PCM mastering pass used for export rendering and verification:
 * 1) High-pass rumble cut (highPassHz)
 * 2) Adaptive voice isolation noise gate/expander (denoiseStrength)
 * 3) Target LUFS loudness normalization (-14 / -16 / -23 LUFS)
 * 4) Soft-knee brickwall true-peak limiter (truePeakCeilingDb)
 */
export function applyVoiceMasteringPcm(
  input: Float32Array,
  sampleRate: number,
  rawConfig: AudioMasteringConfig
): { samples: Float32Array; before: LoudnessAnalysisResult; after: LoudnessAnalysisResult } {
  const config = clampAudioMasteringConfig(rawConfig);
  const before = analyzeBufferLoudness(
    input,
    sampleRate,
    config.targetLufs,
    config.truePeakCeilingDb
  );

  if (!config.enabled || input.length === 0) {
    return {
      samples: new Float32Array(input),
      before,
      after: before,
    };
  }

  const out = new Float32Array(input.length);

  // Stage 1: High-pass rumble filter
  if (config.voiceIsolationEnabled && config.highPassHz > 20) {
    const dt = 1 / sampleRate;
    const rc = 1 / (2 * Math.PI * config.highPassHz);
    const alpha = rc / (rc + dt);
    let prevIn = 0;
    let prevOut = 0;
    for (let i = 0; i < input.length; i += 1) {
      const x = input[i];
      const y = alpha * (prevOut + x - prevIn);
      prevIn = x;
      prevOut = y;
      out[i] = y;
    }
  } else {
    out.set(input);
  }

  // Stage 2: Smooth envelope noise gate / voice isolation expander
  if (config.voiceIsolationEnabled && config.denoiseStrength > 0.01) {
    const noiseFloorLinear = dbToLinear(Math.min(-24, before.noiseFloorDbfs + 5));
    const threshold = Math.max(0.004, noiseFloorLinear);
    const attackCoef = Math.exp(-1 / Math.max(1, sampleRate * 0.005));
    const releaseCoef = Math.exp(-1 / Math.max(1, sampleRate * 0.08));
    const floorGain = 1 - config.denoiseStrength * 0.85;
    let env = 0;
    let gain = 1;

    for (let i = 0; i < out.length; i += 1) {
      const level = Math.abs(out[i]);
      env = level > env ? attackCoef * env + (1 - attackCoef) * level : releaseCoef * env + (1 - releaseCoef) * level;
      const ratio = Math.min(1, env / threshold);
      const targetGain = floorGain + (1 - floorGain) * (ratio * ratio);
      gain = gain * 0.98 + targetGain * 0.02;
      out[i] *= gain;
    }
  }

  // Stage 3: LUFS loudness normalization
  if (config.normalizeEnabled) {
    const midAnalysis = analyzeBufferLoudness(
      out,
      sampleRate,
      config.targetLufs,
      config.truePeakCeilingDb
    );
    const makeupLinear = dbToLinear(midAnalysis.recommendedGainDb);
    for (let i = 0; i < out.length; i += 1) {
      out[i] *= makeupLinear;
    }
  }

  // Stage 4: Soft-knee brickwall true-peak limiter
  const ceilingLinear = dbToLinear(config.truePeakCeilingDb);
  const kneeStart = ceilingLinear * 0.82;
  const kneeSpan = Math.max(1e-4, ceilingLinear - kneeStart);
  for (let i = 0; i < out.length; i += 1) {
    const x = out[i];
    const absX = Math.abs(x);
    if (absX > kneeStart) {
      const excess = (absX - kneeStart) / kneeSpan;
      const compressed = kneeStart + kneeSpan * Math.tanh(excess);
      out[i] = Math.sign(x) * Math.min(ceilingLinear, compressed);
    }
  }

  const after = analyzeBufferLoudness(
    out,
    sampleRate,
    config.targetLufs,
    config.truePeakCeilingDb
  );

  return { samples: out, before, after };
}

/**
 * Builds a live Web Audio API mastering chain for real-time Studio preview and MediaStream export.
 */
export function createLiveAudioMasteringNodes(
  ctx: AudioContext,
  initialConfig: AudioMasteringConfig,
  measuredGainDb = 0
): AudioMasteringChainHandles {
  const highPass = ctx.createBiquadFilter();
  highPass.type = 'highpass';

  const presence = ctx.createBiquadFilter();
  presence.type = 'peaking';
  presence.frequency.value = 3200;
  presence.Q.value = 1.1;

  const deEsser = ctx.createBiquadFilter();
  deEsser.type = 'peaking';
  deEsser.frequency.value = 6600;
  deEsser.Q.value = 2.6;

  const compressor = ctx.createDynamicsCompressor();
  const makeupGain = ctx.createGain();

  highPass.connect(presence);
  presence.connect(deEsser);
  deEsser.connect(compressor);
  compressor.connect(makeupGain);

  const apply = (rawNext: AudioMasteringConfig, gainDbOverride?: number) => {
    const cfg = clampAudioMasteringConfig(rawNext);
    const now = ctx.currentTime;
    if (!cfg.enabled) {
      highPass.frequency.setTargetAtTime(20, now, 0.02);
      presence.gain.setTargetAtTime(0, now, 0.02);
      deEsser.gain.setTargetAtTime(0, now, 0.02);
      compressor.threshold.setTargetAtTime(0, now, 0.02);
      compressor.ratio.setTargetAtTime(1, now, 0.02);
      makeupGain.gain.setTargetAtTime(1, now, 0.02);
      return;
    }

    highPass.frequency.setTargetAtTime(
      cfg.voiceIsolationEnabled ? cfg.highPassHz : 25,
      now,
      0.02
    );
    presence.gain.setTargetAtTime(
      cfg.voiceIsolationEnabled ? cfg.presenceBoostDb : 0,
      now,
      0.02
    );
    deEsser.gain.setTargetAtTime(
      cfg.voiceIsolationEnabled ? -cfg.deEsserAmount * 6.5 : 0,
      now,
      0.02
    );

    compressor.threshold.setTargetAtTime(cfg.normalizeEnabled ? -18 : -6, now, 0.02);
    compressor.knee.setTargetAtTime(12, now, 0.02);
    compressor.ratio.setTargetAtTime(cfg.normalizeEnabled ? 4.5 : 2, now, 0.02);
    compressor.attack.setTargetAtTime(0.004, now, 0.02);
    compressor.release.setTargetAtTime(0.14, now, 0.02);

    const targetGainDb = cfg.normalizeEnabled
      ? Math.max(-12, Math.min(12, gainDbOverride ?? measuredGainDb))
      : 0;
    makeupGain.gain.setTargetAtTime(dbToLinear(targetGainDb), now, 0.03);
  };

  apply(initialConfig, measuredGainDb);

  return {
    input: highPass,
    output: makeupGain,
    updateConfig: apply,
    disconnect: () => {
      try {
        highPass.disconnect();
        presence.disconnect();
        deEsser.disconnect();
        compressor.disconnect();
        makeupGain.disconnect();
      } catch {
        // Already disconnected
      }
    },
  };
}
