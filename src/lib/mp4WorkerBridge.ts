import {
  ExportCancelledError,
  type Mp4EncodeParams,
  type Mp4EncodeResult,
  prepareOfflineAudioMix,
  selectSupportedAacConfig,
  selectSupportedAvcCodec,
  toEvenDimensions,
} from './mp4Export';
import { shouldPreferOpfsStreaming } from './opfsExport';

export function supportsOffMainThreadMp4Worker(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

/**
 * Runs WebCodecs H.264 + AAC encoding, OPFS streaming, and Mediabunny MP4 muxing
 * inside a dedicated Module Worker while transferring zero-copy ImageBitmaps
 * from the render canvas. Returns null if worker encoding is unavailable or fails
 * during initialization so the caller can fall back seamlessly to main-thread encoding.
 */
export async function encodeTimelineToMp4InWorker(
  params: Mp4EncodeParams
): Promise<Mp4EncodeResult | null> {
  if (!supportsOffMainThreadMp4Worker()) {
    return null;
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
  const preferOpfs =
    params.useOpfsStreaming === true ||
    (params.useOpfsStreaming !== false &&
      shouldPreferOpfsStreaming(params.totalDurationSec, params.bitrateBps));

  let worker: Worker;
  try {
    worker = new Worker(new URL('../workers/mp4EncodeWorker.ts', import.meta.url), {
      type: 'module',
    });
  } catch {
    return null;
  }

  let pendingResolve: ((value: Record<string, unknown>) => void) | null = null;
  let pendingReject: ((reason?: unknown) => void) | null = null;

  const waitForMessage = (expectedType: string): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      pendingResolve = (msg) => {
        if (msg.type === expectedType) {
          resolve(msg);
        } else {
          reject(new Error(`Unexpected worker response "${String(msg.type)}"`));
        }
      };
      pendingReject = reject;
    });

  worker.onmessage = (e: MessageEvent<Record<string, unknown>>) => {
    const msg = e.data;
    if (msg.type === 'error') {
      const err = new Error(String(msg.message || 'Worker MP4 encoding error'));
      pendingReject?.(err);
      pendingResolve = null;
      pendingReject = null;
      return;
    }
    const r = pendingResolve;
    pendingResolve = null;
    pendingReject = null;
    r?.(msg);
  };

  worker.onerror = (e) => {
    const err = new Error(e.message || 'Worker crashed during MP4 export.');
    pendingReject?.(err);
    pendingResolve = null;
    pendingReject = null;
  };

  try {
    const readyPromise = waitForMessage('ready');
    worker.postMessage({
      type: 'init',
      width: dims.width,
      height: dims.height,
      fps: params.fps,
      bitrateBps: params.bitrateBps,
      avcCodec: selectedAvc.codec,
      hardwareAcceleration: selectedAvc.hardwareAcceleration,
      hasAudio,
      audioSampleRate: audioConfig?.sampleRate,
      audioChannels: audioConfig?.numberOfChannels,
      audioBitrate: audioConfig?.bitrate,
      preferOpfs,
    });

    const readyMsg = await readyPromise;
    let streamedToDisk = Boolean(readyMsg.streamedToDisk);

    params.onStage?.('rendering');
    const totalFrames = Math.max(1, Math.ceil(params.totalDurationSec * params.fps));
    const frameDurationUs = Math.round(1_000_000 / params.fps);
    const keyFrameInterval = Math.max(1, Math.round(params.fps * 2));
    const startWall = performance.now();

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx += 1) {
      if (params.shouldAbort?.()) {
        worker.postMessage({ type: 'abort' });
        throw new ExportCancelledError();
      }

      const tSec = Math.min(params.totalDurationSec, frameIdx / params.fps);
      if (params.prepareFrame) {
        await params.prepareFrame(tSec);
      }
      params.drawFrame(tSec);

      const bitmap = await createImageBitmap(params.canvas);
      const ackPromise = waitForMessage('frame-ack');
      worker.postMessage(
        {
          type: 'frame',
          bitmap,
          timestampUs: frameIdx * frameDurationUs,
          durationUs: frameDurationUs,
          keyFrame: frameIdx % keyFrameInterval === 0,
        },
        [bitmap]
      );
      await ackPromise;

      params.onFrameProgress?.(frameIdx + 1, totalFrames);

      if (frameIdx % 4 === 0 || frameIdx === totalFrames - 1) {
        const cap = hasAudio ? 88 : 94;
        const pct = Math.min(cap, Math.round(((frameIdx + 1) / totalFrames) * cap));
        const elapsedMs = performance.now() - startWall;
        const rate = (frameIdx + 1) / Math.max(elapsedMs, 1);
        const remainingFrames = totalFrames - (frameIdx + 1);
        const etaSec = remainingFrames / Math.max(rate * 1000, 0.001);
        params.onProgress(pct, Number.isFinite(etaSec) ? Math.max(0, etaSec) : 0);
      }
    }

    if (hasAudio && renderedAudioBuffer && audioConfig) {
      const totalSamples = renderedAudioBuffer.length;
      const chunkFrames = 1024;
      const numChannels = Math.min(
        audioConfig.numberOfChannels,
        renderedAudioBuffer.numberOfChannels
      );

      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        if (params.shouldAbort?.()) {
          worker.postMessage({ type: 'abort' });
          throw new ExportCancelledError();
        }
        const frames = Math.min(chunkFrames, totalSamples - offset);
        const planar = new Float32Array(frames * numChannels);
        for (let ch = 0; ch < numChannels; ch += 1) {
          const channelSlice = renderedAudioBuffer
            .getChannelData(ch)
            .subarray(offset, offset + frames);
          planar.set(channelSlice, ch * frames);
        }
        const timestampUs = Math.round((offset / audioConfig.sampleRate) * 1_000_000);
        const ackPromise = waitForMessage('audio-ack');
        worker.postMessage(
          {
            type: 'audio',
            planarData: planar.buffer,
            numberOfFrames: frames,
            numberOfChannels: numChannels,
            sampleRate: audioConfig.sampleRate,
            timestampUs,
          },
          [planar.buffer]
        );
        await ackPromise;
      }
      params.onProgress(95, 1);
    }

    params.onStage?.('finalizing');
    const donePromise = waitForMessage('done');
    worker.postMessage({ type: 'finalize' });
    const doneMsg = await donePromise;
    streamedToDisk = Boolean(doneMsg.streamedToDisk);

    const blob =
      doneMsg.blob instanceof Blob
        ? doneMsg.blob
        : new Blob([doneMsg.buffer as ArrayBuffer], { type: 'video/mp4' });

    params.onProgress(100, 0);
    return {
      blob,
      avcCodec: selectedAvc.codec,
      hasAudio,
      clipAudioTracksMixed,
      muxerEngine: 'mediabunny',
      streamedToDisk,
      hardwareAcceleration: selectedAvc.hardwareAcceleration,
      usedWorker: true,
    };
  } finally {
    worker.terminate();
  }
}
