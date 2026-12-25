import type {
  BufferTarget as MediabunnyBufferTarget,
  EncodedAudioPacketSource as MediabunnyEncodedAudioPacketSource,
  EncodedPacket as MediabunnyEncodedPacket,
  StreamTargetChunk,
} from 'mediabunny';
import { getWebCodecsAccelerationOrder } from './hardwareAcceleration';
import {
  createOpfsStreamSession,
  shouldPreferOpfsStreaming,
  type OpfsStreamSession,
} from './opfsExport';

/**
 * H.264 / AVC profiles tuned for Premiere Pro, iOS QuickTime,
 * WhatsApp, Instagram, TikTok, and YouTube compatibility.
 */
export const AVC_CODEC_CANDIDATES = [
  'avc1.4d002a', // Main Profile Level 4.2 (1080p60)
  'avc1.640028', // High Profile Level 4.0 (1080p30)
  'avc1.42001f', // Constrained Baseline Level 3.1 (<=720p30)
  'avc1.42e01f', // Constrained Baseline Explicit (iOS/WhatsApp broad support)
  'avc1.640033', // High Profile Level 5.1 (4K / UHD)
] as const;

export const AAC_CODEC = 'mp4a.40.2';

export interface EvenDimensions {
  width: number;
  height: number;
}

export interface AvcSupportMatch {
  codec: string;
  hardwareAcceleration: HardwareAcceleration;
}

export interface ClipAudioSegment {
  id: string;
  url: string;
  timelineStartSec: number;
  durationSec: number;
  sourceStartSec: number;
  playbackRate?: number;
  volume?: number;
  muted?: boolean;
  fadeInSec?: number;
  fadeOutSec?: number;
  fadeCurve?: 'linear' | 'equal-power';
}

/**
 * Generates an equal-power trigonometric gain curve (`sin` for fade-in, `cos` for fade-out)
 * so crossfading uncorrelated audio clips maintains constant perceived loudness (`sin² + cos² = 1`)
 * without the -3 dB midpoint dip of linear ramps.
 */
export function buildEqualPowerFadeCurve(
  direction: 'in' | 'out',
  targetVolume: number,
  steps = 32
): Float32Array {
  const safeSteps = Math.max(2, Math.round(steps));
  const safeVol = Math.max(0, Math.min(1.5, Number.isFinite(targetVolume) ? targetVolume : 1));
  const curve = new Float32Array(safeSteps);
  for (let i = 0; i < safeSteps; i += 1) {
    const t = i / (safeSteps - 1);
    const gain =
      direction === 'in'
        ? Math.sin(t * Math.PI * 0.5)
        : Math.cos(t * Math.PI * 0.5);
    curve[i] = Number((gain * safeVol).toFixed(6));
  }
  return curve;
}

export interface DuckingEnvelopePoint {
  timeSec: number;
  gain: number;
}

/**
 * H.264 YUV420p encoders require even frame dimensions >= 16px.
 */
export function toEvenDimensions(width: number, height: number): EvenDimensions {
  const safeW = Math.max(16, Math.round(Number.isFinite(width) ? width : 1280));
  const safeH = Math.max(16, Math.round(Number.isFinite(height) ? height : 720));
  return {
    width: safeW - (safeW % 2),
    height: safeH - (safeH % 2),
  };
}

/**
 * Order AVC profile/level candidates according to target pixel count so
 * 720p prefers universally playable Baseline/Main profiles while 1080p/4K
 * selects a matching H.264 Level (4.0/4.2/5.1) instead of overflowing Level 3.1.
 */
export function selectAvcCandidatesForDimensions(
  width: number,
  height: number
): string[] {
  const dims = toEvenDimensions(width, height);
  const pixels = dims.width * dims.height;

  if (pixels > 1920 * 1088) {
    // 1440p / 4K requires Level 5.1 before lower levels
    return [
      'avc1.640033',
      'avc1.4d002a',
      'avc1.640028',
      'avc1.42001f',
      'avc1.42e01f',
    ];
  }
  if (pixels > 1280 * 720) {
    // 1080p prefers Main L4.2 / High L4.0
    return [
      'avc1.4d002a',
      'avc1.640028',
      'avc1.640033',
      'avc1.42001f',
      'avc1.42e01f',
    ];
  }
  // 720p and below: Baseline & Main L3.1/L4.2 maximize Premiere + mobile compatibility
  return [
    'avc1.42001f',
    'avc1.42e01f',
    'avc1.4d002a',
    'avc1.640028',
    'avc1.640033',
  ];
}

export function supportsWebCodecsVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

export function supportsWebCodecsAudio(): boolean {
  return typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';
}

export async function selectSupportedAvcCodec(
  width: number,
  height: number,
  bitrateBps: number,
  fps: number,
  hardwareAccelerationEnabled = true
): Promise<AvcSupportMatch | null> {
  if (!supportsWebCodecsVideo()) return null;
  const dims = toEvenDimensions(width, height);
  const candidates = selectAvcCandidatesForDimensions(dims.width, dims.height);
  const accelModes = getWebCodecsAccelerationOrder(hardwareAccelerationEnabled);

  for (const hardwareAcceleration of accelModes) {
    for (const candidate of candidates) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec: candidate,
          width: dims.width,
          height: dims.height,
          bitrate: bitrateBps,
          framerate: fps,
          hardwareAcceleration,
          avc: { format: 'avc' },
        });
        if (support.supported) {
          return { codec: candidate, hardwareAcceleration };
        }
      } catch {
        // Try next H.264 profile / acceleration mode
      }
    }
  }
  return null;
}

export async function selectSupportedAacConfig(
  sampleRate = 48000,
  numberOfChannels = 2
): Promise<{
  codec: string;
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
} | null> {
  if (!supportsWebCodecsAudio()) return null;
  const config = {
    codec: AAC_CODEC,
    sampleRate,
    numberOfChannels,
    bitrate: 128_000,
  };
  try {
    const support = await AudioEncoder.isConfigSupported(config);
    return support.supported ? config : null;
  } catch {
    return null;
  }
}

export async function checkWebCodecsMp4Support(
  width: number,
  height: number,
  bitrateBps: number,
  fps: number,
  hardwareAccelerationEnabled = true
): Promise<{
  supported: boolean;
  avcCodec: string | null;
  hardwareAcceleration: HardwareAcceleration | null;
  aacSupported: boolean;
  mediaRecorderMp4: boolean;
}> {
  const [avcMatch, aacConfig] = await Promise.all([
    selectSupportedAvcCodec(
      width,
      height,
      bitrateBps,
      fps,
      hardwareAccelerationEnabled
    ),
    selectSupportedAacConfig(48000, 2),
  ]);
  const mediaRecorderMp4 =
    typeof MediaRecorder !== 'undefined' &&
    typeof MediaRecorder.isTypeSupported === 'function' &&
    MediaRecorder.isTypeSupported('video/mp4');

  return {
    supported: Boolean(avcMatch) || mediaRecorderMp4,
    avcCodec: avcMatch?.codec ?? null,
    hardwareAcceleration: avcMatch?.hardwareAcceleration ?? null,
    aacSupported: Boolean(aacConfig),
    mediaRecorderMp4,
  };
}

export class ExportCancelledError extends Error {
  constructor(message = 'Video export cancelled.') {
    super(message);
    this.name = 'ExportCancelledError';
  }
}

export interface Mp4EncodeParams {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
  totalDurationSec: number;
  hardwareAccelerationEnabled?: boolean;
  bgAudioUrl?: string;
  bgAudioVolume?: number;
  /** Automatically lower background music behind unmuted video clip dialogue (default true). */
  bgAudioDucking?: boolean;
  /** Ducking gain multiplier (0.1 .. 1.0, default 0.35) when bgAudioDucking is enabled. */
  bgAudioDuckRatio?: number;
  /** Source video clips whose embedded audio tracks should be mixed into the AAC track. */
  clipAudioSegments?: ClipAudioSegment[];
  /** Opt-in low-RAM OPFS streaming for large exports (auto-enabled above 96 MB when supported). */
  useOpfsStreaming?: boolean;
  /** Optional custom WritableStream target (e.g., File System Access API writer). */
  streamWritable?: WritableStream<StreamTargetChunk>;
  /** Run WebCodecs H.264/AAC encoding & Mediabunny muxing inside a Web Worker (default true when supported). */
  useOffMainThreadWorker?: boolean;
  prepareFrame?: (timeSec: number) => Promise<void> | void;
  drawFrame: (timeSec: number) => void;
  onProgress: (progressPct: number, remainingSeconds: number) => void;
  onFrameProgress?: (renderedFrames: number, totalFrames: number) => void;
  onStage?: (stage: 'rendering' | 'finalizing') => void;
  shouldAbort?: () => boolean;
}

export interface Mp4EncodeResult {
  blob: Blob;
  avcCodec: string;
  hasAudio: boolean;
  clipAudioTracksMixed: number;
  muxerEngine: 'mediabunny';
  streamedToDisk: boolean;
  hardwareAcceleration: HardwareAcceleration;
  usedWorker?: boolean;
}

/**
 * Builds smooth gain automation points for background music auto-ducking
 * whenever an unmuted video clip with audible dialogue/sound is active.
 */
export function computeBackgroundDuckingEnvelope(
  activeClipSpans: Array<{ startSec: number; endSec: number }>,
  totalDurationSec: number,
  baseVolume: number,
  duckRatio = 0.35,
  rampSec = 0.25
): DuckingEnvelopePoint[] {
  const safeBase = Math.max(0, Math.min(1, baseVolume));
  const safeTotal = Math.max(0, totalDurationSec);
  const duckedVolume = Number((safeBase * Math.max(0.1, Math.min(1, duckRatio))).toFixed(4));

  const sorted = activeClipSpans
    .map((s) => ({
      startSec: Math.max(0, Math.min(safeTotal, s.startSec)),
      endSec: Math.max(0, Math.min(safeTotal, s.endSec)),
    }))
    .filter((s) => s.endSec - s.startSec > 0.05)
    .sort((a, b) => a.startSec - b.startSec);

  if (sorted.length === 0) {
    return [{ timeSec: 0, gain: safeBase }];
  }

  // Merge overlapping or nearly-adjacent active speech/video spans
  const merged: Array<{ startSec: number; endSec: number }> = [];
  for (const span of sorted) {
    const prev = merged[merged.length - 1];
    if (prev && span.startSec <= prev.endSec + rampSec * 1.5) {
      prev.endSec = Math.max(prev.endSec, span.endSec);
    } else {
      merged.push({ ...span });
    }
  }

  const points: DuckingEnvelopePoint[] = [];
  const pushPoint = (timeSec: number, gain: number) => {
    const clampedT = Number(Math.max(0, Math.min(safeTotal, timeSec)).toFixed(4));
    const prev = points[points.length - 1];
    if (prev && Math.abs(prev.timeSec - clampedT) < 0.001) {
      prev.gain = gain;
      return;
    }
    points.push({ timeSec: clampedT, gain });
  };

  if (merged[0].startSec > 0.01) {
    pushPoint(0, safeBase);
  }

  for (const span of merged) {
    const rampInStart = Math.max(0, span.startSec - rampSec);
    const rampOutEnd = Math.min(safeTotal, span.endSec + rampSec);

    if (span.startSec > 0.01) {
      pushPoint(rampInStart, safeBase);
    }
    pushPoint(span.startSec, duckedVolume);
    pushPoint(span.endSec, duckedVolume);
    if (span.endSec < safeTotal - 0.01) {
      pushPoint(rampOutEnd, safeBase);
    }
  }

  return points;
}

interface OfflineAudioMixResult {
  buffer: AudioBuffer;
  clipAudioTracksMixed: number;
}

export async function prepareOfflineAudioMix(params: {
  clipAudioSegments: ClipAudioSegment[];
  bgAudioUrl?: string;
  bgAudioVolume: number;
  bgAudioDucking: boolean;
  bgAudioDuckRatio: number;
  totalDurationSec: number;
  targetSampleRate: number;
  channels: number;
}): Promise<OfflineAudioMixResult | null> {
  if (typeof OfflineAudioContext === 'undefined') return null;

  const activeClipSegments = params.clipAudioSegments.filter(
    (seg) => !seg.muted && Boolean(seg.url) && seg.durationSec > 0.02
  );

  if (activeClipSegments.length === 0 && !params.bgAudioUrl) {
    return null;
  }

  const totalSamples = Math.max(
    1,
    Math.ceil(params.totalDurationSec * params.targetSampleRate)
  );
  const offlineCtx = new OfflineAudioContext(
    params.channels,
    totalSamples,
    params.targetSampleRate
  );

  // Master broadcast true-peak limiter (-1.0 dBTP ceiling for YouTube/TikTok -14 LUFS compliance)
  const limiter = offlineCtx.createDynamicsCompressor();
  limiter.threshold.value = -1.0;
  limiter.knee.value = 4;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;
  limiter.connect(offlineCtx.destination);

  // Deduplicate fetches/decodes by URL for repeated clips
  const decodedByUrl = new Map<string, AudioBuffer | null>();
  const loadDecodedAudio = async (url: string): Promise<AudioBuffer | null> => {
    if (decodedByUrl.has(url)) {
      return decodedByUrl.get(url) ?? null;
    }
    try {
      const response = await fetch(url);
      if (!response.ok) {
        decodedByUrl.set(url, null);
        return null;
      }
      const rawBuffer = await response.arrayBuffer();
      if (rawBuffer.byteLength === 0) {
        decodedByUrl.set(url, null);
        return null;
      }
      const decoded = await offlineCtx.decodeAudioData(rawBuffer.slice(0));
      decodedByUrl.set(url, decoded);
      return decoded;
    } catch {
      // Video files without an audio stream legitimately fail decodeAudioData — skip gracefully
      decodedByUrl.set(url, null);
      return null;
    }
  };

  let clipAudioTracksMixed = 0;
  const activeAudioSpans: Array<{ startSec: number; endSec: number }> = [];

  for (const seg of activeClipSegments) {
    const decoded = await loadDecodedAudio(seg.url);
    if (!decoded || decoded.duration <= 0.01) continue;

    const rate = Math.min(2, Math.max(0.5, seg.playbackRate ?? 1));
    const sourceOffset = Math.max(0, Math.min(decoded.duration - 0.01, seg.sourceStartSec));
    const maxSourceSpan = Math.max(0, decoded.duration - sourceOffset);
    const desiredSourceSpan = Math.min(maxSourceSpan, seg.durationSec * rate);
    if (desiredSourceSpan <= 0.01) continue;

    const scheduledTimelineDuration = desiredSourceSpan / rate;
    const timelineStart = Math.max(0, seg.timelineStartSec);
    if (timelineStart >= params.totalDurationSec) continue;

    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.playbackRate.value = rate;

    const gainNode = offlineCtx.createGain();
    const targetVol = Math.max(0, Math.min(1.5, seg.volume ?? 1));
    const maxFadeCap = Math.max(0.015, scheduledTimelineDuration * 0.45);
    const fadeIn = Math.min(
      maxFadeCap,
      Math.max(0.015, seg.fadeInSec ?? 0.015)
    );
    const fadeOut = Math.min(
      maxFadeCap,
      Math.max(0.015, seg.fadeOutSec ?? 0.015)
    );
    const endTime = Math.min(params.totalDurationSec, timelineStart + scheduledTimelineDuration);
    const fadeOutStart = Math.max(timelineStart + fadeIn, endTime - fadeOut);
    const fadeOutDuration = Math.max(0, endTime - fadeOutStart);
    const supportsEqualPower =
      seg.fadeCurve === 'equal-power' &&
      typeof gainNode.gain.setValueCurveAtTime === 'function';

    if (supportsEqualPower && fadeIn > 0.03) {
      gainNode.gain.setValueCurveAtTime(
        buildEqualPowerFadeCurve('in', targetVol, 32),
        timelineStart,
        fadeIn
      );
    } else {
      gainNode.gain.setValueAtTime(0, timelineStart);
      gainNode.gain.linearRampToValueAtTime(targetVol, timelineStart + fadeIn);
    }

    gainNode.gain.setValueAtTime(targetVol, fadeOutStart);

    if (supportsEqualPower && fadeOutDuration > 0.03) {
      gainNode.gain.setValueCurveAtTime(
        buildEqualPowerFadeCurve('out', targetVol, 32),
        fadeOutStart,
        fadeOutDuration
      );
    } else {
      gainNode.gain.linearRampToValueAtTime(0, endTime);
    }

    source.connect(gainNode);
    gainNode.connect(limiter);
    source.start(timelineStart, sourceOffset, desiredSourceSpan);

    clipAudioTracksMixed += 1;
    activeAudioSpans.push({ startSec: timelineStart, endSec: endTime });
  }

  let hasBgAudio = false;
  if (params.bgAudioUrl) {
    const decodedBg = await loadDecodedAudio(params.bgAudioUrl);
    if (decodedBg && decodedBg.duration > 0) {
      const bgSource = offlineCtx.createBufferSource();
      bgSource.buffer = decodedBg;
      if (decodedBg.duration < params.totalDurationSec) {
        bgSource.loop = true;
      }

      const bgGain = offlineCtx.createGain();
      const baseVol = Math.max(0, Math.min(1, params.bgAudioVolume));
      if (params.bgAudioDucking && activeAudioSpans.length > 0) {
        const envelope = computeBackgroundDuckingEnvelope(
          activeAudioSpans,
          params.totalDurationSec,
          baseVol,
          params.bgAudioDuckRatio
        );
        bgGain.gain.setValueAtTime(envelope[0].gain, envelope[0].timeSec);
        for (let i = 1; i < envelope.length; i += 1) {
          bgGain.gain.linearRampToValueAtTime(envelope[i].gain, envelope[i].timeSec);
        }
      } else {
        bgGain.gain.setValueAtTime(baseVol, 0);
      }

      bgSource.connect(bgGain);
      bgGain.connect(limiter);
      bgSource.start(0);
      hasBgAudio = true;
    }
  }

  if (clipAudioTracksMixed === 0 && !hasBgAudio) {
    return null;
  }

  const buffer = await offlineCtx.startRendering();
  return { buffer, clipAudioTracksMixed };
}

function encodedChunkToPacket(
  EncodedPacketCtor: typeof import('mediabunny').EncodedPacket,
  chunk: EncodedVideoChunk | EncodedAudioChunk
): MediabunnyEncodedPacket {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  return new EncodedPacketCtor(
    data,
    chunk.type,
    chunk.timestamp / 1_000_000,
    (chunk.duration ?? 0) / 1_000_000
  );
}

export async function encodeTimelineToMp4WebCodecs(
  params: Mp4EncodeParams
): Promise<Mp4EncodeResult | null> {
  // Prefer dedicated Web Worker for WebCodecs encoding + Mediabunny muxing so UI stays at 60 fps
  if (
    params.useOffMainThreadWorker !== false &&
    !params.streamWritable &&
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      const { encodeTimelineToMp4InWorker } = await import('./mp4WorkerBridge');
      const workerResult = await encodeTimelineToMp4InWorker(params);
      if (workerResult) {
        return workerResult;
      }
    } catch (err) {
      if (err instanceof ExportCancelledError) {
        throw err;
      }
      // Fall back cleanly to main-thread Mediabunny WebCodecs encoding
    }
  }

  const dims = toEvenDimensions(params.width, params.height);
  const selectedAvc = await selectSupportedAvcCodec(
    dims.width,
    dims.height,
    params.bitrateBps,
    params.fps,
    params.hardwareAccelerationEnabled ?? true
  );
  if (!selectedAvc) {
    return null;
  }

  // Mix source clip embedded audio tracks + optional background music track into AAC
  const clipAudioSegments = params.clipAudioSegments ?? [];
  const wantsAudio =
    Boolean(params.bgAudioUrl) ||
    clipAudioSegments.some((seg) => !seg.muted && Boolean(seg.url));

  let audioConfig: Awaited<ReturnType<typeof selectSupportedAacConfig>> = null;
  let renderedAudioBuffer: AudioBuffer | null = null;
  let clipAudioTracksMixed = 0;

  if (wantsAudio) {
    audioConfig = await selectSupportedAacConfig(48000, 2);
    if (audioConfig) {
      try {
        const mix = await prepareOfflineAudioMix({
          clipAudioSegments,
          bgAudioUrl: params.bgAudioUrl,
          bgAudioVolume: params.bgAudioVolume ?? 0.6,
          bgAudioDucking: params.bgAudioDucking ?? true,
          bgAudioDuckRatio: params.bgAudioDuckRatio ?? 0.35,
          totalDurationSec: params.totalDurationSec,
          targetSampleRate: audioConfig.sampleRate,
          channels: audioConfig.numberOfChannels,
        });
        if (mix) {
          renderedAudioBuffer = mix.buffer;
          clipAudioTracksMixed = mix.clipAudioTracksMixed;
        }
      } catch {
        renderedAudioBuffer = null;
      }
    }
  }

  const hasAudio = Boolean(audioConfig && renderedAudioBuffer);

  // Lazily load Mediabunny only when an MP4 export actually starts
  const {
    BufferTarget,
    EncodedAudioPacketSource,
    EncodedPacket,
    EncodedVideoPacketSource,
    Mp4OutputFormat,
    Output,
    StreamTarget,
  } = await import('mediabunny');

  // Use OPFS / custom StreamTarget for large exports when supported; fallback to in-memory BufferTarget
  let opfsSession: OpfsStreamSession | null = null;
  let bufferTarget: MediabunnyBufferTarget | null = null;
  let streamedToDisk = false;

  const preferOpfs =
    !params.streamWritable &&
    (params.useOpfsStreaming === true ||
      (params.useOpfsStreaming !== false &&
        shouldPreferOpfsStreaming(params.totalDurationSec, params.bitrateBps)));

  if (preferOpfs) {
    opfsSession = await createOpfsStreamSession('drivecut-mp4');
  }

  const target = params.streamWritable
    ? new StreamTarget(params.streamWritable)
    : opfsSession
      ? new StreamTarget(opfsSession.writable)
      : (bufferTarget = new BufferTarget());

  streamedToDisk = Boolean(params.streamWritable || opfsSession);

  const output = new Output({
    format: new Mp4OutputFormat({
      fastStart: streamedToDisk ? 'fragmented' : 'in-memory',
    }),
    target,
  });

  const videoSource = new EncodedVideoPacketSource('avc');
  output.addVideoTrack(videoSource, {
    frameRate: params.fps,
  });

  let audioSource: MediabunnyEncodedAudioPacketSource | null = null;
  if (hasAudio) {
    audioSource = new EncodedAudioPacketSource('aac');
    output.addAudioTrack(audioSource);
  }

  await output.start();

  let encoderError: Error | null = null;
  let videoWriteChain: Promise<void> = Promise.resolve();
  let audioWriteChain: Promise<void> = Promise.resolve();

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      const packet = encodedChunkToPacket(EncodedPacket, chunk);
      videoWriteChain = videoWriteChain
        .then(() => videoSource.add(packet, meta))
        .catch((err) => {
          encoderError = err instanceof Error ? err : new Error(String(err));
        });
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: selectedAvc.codec,
    width: dims.width,
    height: dims.height,
    bitrate: params.bitrateBps,
    framerate: params.fps,
    hardwareAcceleration: selectedAvc.hardwareAcceleration,
    avc: { format: 'avc' },
  });

  let audioEncoder: AudioEncoder | null = null;
  if (hasAudio && audioConfig && audioSource) {
    const activeAudioSource = audioSource;
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        const packet = encodedChunkToPacket(EncodedPacket, chunk);
        audioWriteChain = audioWriteChain
          .then(() => activeAudioSource.add(packet, meta))
          .catch((err) => {
            encoderError = err instanceof Error ? err : new Error(String(err));
          });
      },
      error: (err) => {
        encoderError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure(audioConfig);
  }

  const cleanupOnAbort = async () => {
    try {
      videoEncoder.close();
    } catch {
      // ignore close error on abort
    }
    if (audioEncoder) {
      try {
        audioEncoder.close();
      } catch {
        // ignore close error on abort
      }
    }
    await output.cancel().catch(() => {});
    if (opfsSession) {
      await opfsSession.cleanup();
    }
  };

  try {
    params.onStage?.('rendering');
    const totalFrames = Math.max(1, Math.ceil(params.totalDurationSec * params.fps));
    const frameDurationUs = Math.round(1_000_000 / params.fps);
    const keyFrameInterval = Math.max(1, Math.round(params.fps * 2));
    const startWall = performance.now();

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx += 1) {
      if (params.shouldAbort?.()) {
        await cleanupOnAbort();
        throw new ExportCancelledError();
      }
      if (encoderError) throw encoderError;

      // Backpressure guard so large high-FPS exports don't exhaust memory
      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 8));
        if (params.shouldAbort?.()) {
          await cleanupOnAbort();
          throw new ExportCancelledError();
        }
        if (encoderError) throw encoderError;
      }

      const t = Math.min(params.totalDurationSec, frameIdx / params.fps);
      if (params.prepareFrame) {
        await params.prepareFrame(t);
      }
      params.drawFrame(t);

      const frame = new VideoFrame(params.canvas, {
        timestamp: frameIdx * frameDurationUs,
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: frameIdx % keyFrameInterval === 0 });
      frame.close();

      if (frameIdx % 4 === 0 || frameIdx === totalFrames - 1) {
        const renderedFrames = frameIdx + 1;
        const pct = Math.min(95, Math.round((renderedFrames / totalFrames) * 95));
        const elapsedWall = (performance.now() - startWall) / 1000;
        const estTotal = elapsedWall / Math.max(0.01, renderedFrames / totalFrames);
        params.onProgress(pct, Math.max(0, estTotal - elapsedWall));
        params.onFrameProgress?.(renderedFrames, totalFrames);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    // Feed planar Float32 audio chunks into AudioEncoder (1024-sample AAC alignment)
    if (audioEncoder && renderedAudioBuffer && audioConfig) {
      const chCount = audioConfig.numberOfChannels;
      const sampleRate = renderedAudioBuffer.sampleRate;
      const totalSamples = renderedAudioBuffer.length;
      const chunkFrames = 1024;

      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        if (params.shouldAbort?.()) {
          await cleanupOnAbort();
          throw new ExportCancelledError();
        }
        if (encoderError) throw encoderError;
        while (audioEncoder.encodeQueueSize > 16) {
          await new Promise((r) => setTimeout(r, 4));
          if (encoderError) throw encoderError;
        }

        const count = Math.min(chunkFrames, totalSamples - offset);
        const planar = new Float32Array(count * chCount);
        for (let ch = 0; ch < chCount; ch += 1) {
          const srcCh = renderedAudioBuffer.getChannelData(
            Math.min(ch, renderedAudioBuffer.numberOfChannels - 1)
          );
          planar.set(srcCh.subarray(offset, offset + count), ch * count);
        }

        const audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: count,
          numberOfChannels: chCount,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planar,
        });
        audioEncoder.encode(audioData);
        audioData.close();
      }
    }

    params.onStage?.('finalizing');
    await videoEncoder.flush();
    videoEncoder.close();
    if (audioEncoder) {
      await audioEncoder.flush();
      audioEncoder.close();
    }

    await Promise.all([videoWriteChain, audioWriteChain]);
    if (encoderError) throw encoderError;

    videoSource.close();
    audioSource?.close();
    await output.finalize();
    params.onProgress(100, 0);

    let blob: Blob;
    if (opfsSession) {
      const opfsBlob = await opfsSession.finalizeToBlob('video/mp4');
      // Materialize safely before removing temp OPFS entry so caller owns an independent Blob
      const materialized = new Blob([await opfsBlob.arrayBuffer()], {
        type: 'video/mp4',
      });
      await opfsSession.cleanup();
      blob = materialized;
    } else if (bufferTarget?.buffer) {
      blob = new Blob([bufferTarget.buffer], { type: 'video/mp4' });
    } else {
      blob = new Blob([], { type: 'video/mp4' });
    }

    return {
      blob,
      avcCodec: selectedAvc.codec,
      hasAudio,
      clipAudioTracksMixed,
      muxerEngine: 'mediabunny',
      streamedToDisk,
      hardwareAcceleration: selectedAvc.hardwareAcceleration,
    };
  } catch (err) {
    if (!(err instanceof ExportCancelledError)) {
      await cleanupOnAbort();
    }
    throw err;
  }
}
