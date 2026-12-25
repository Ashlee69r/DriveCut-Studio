import type { TimelineClip } from '../types/drive';

export interface StreamCopyEligibility {
  eligible: boolean;
  reason: string;
  clipId?: string;
  trimStartSec?: number;
  trimEndSec?: number;
  muted?: boolean;
}

export interface StreamCopyExportParams {
  sourceUrl: string;
  trimStartSec: number;
  trimEndSec: number;
  muted?: boolean;
  onProgress?: (pct: number) => void;
  shouldAbort?: () => boolean;
}

export interface StreamCopyExportResult {
  blob: Blob;
  mode: 'stream-copy';
  hasAudio: boolean;
  durationMs: number;
}

/**
 * Determines whether the current timeline can take the Mediabunny lossless
 * stream-copy fast path (zero video re-encoding — up to 10x-30x faster).
 */
export function evaluateStreamCopyEligibility(
  clips: TimelineClip[],
  options: {
    containerFormat: 'mp4' | 'webm';
    bgAudioFileId?: string | null;
    watermarkEnabled?: boolean;
  }
): StreamCopyEligibility {
  if (options.containerFormat !== 'mp4') {
    return {
      eligible: false,
      reason: 'Fast stream copy applies to MP4 exports only.',
    };
  }
  if (clips.length !== 1) {
    return {
      eligible: false,
      reason:
        clips.length === 0
          ? 'Add a video clip to enable fast stream copy.'
          : 'Multi-clip timelines require full WebCodecs compositing.',
    };
  }

  const clip = clips[0];
  if (clip.mediaKind !== 'video') {
    return {
      eligible: false,
      reason: 'Image clips require frame encoding.',
    };
  }
  if (options.bgAudioFileId) {
    return {
      eligible: false,
      reason: 'Background music track requires audio mixing.',
    };
  }
  if (options.watermarkEnabled) {
    return {
      eligible: false,
      reason: 'Watermark overlay requires frame compositing.',
    };
  }
  if (clip.overlayText && clip.overlayText.trim().length > 0) {
    return {
      eligible: false,
      reason: 'Text overlays require frame compositing.',
    };
  }
  if (clip.filterPreset && clip.filterPreset !== 'none') {
    return {
      eligible: false,
      reason: 'Color filter preset requires frame compositing.',
    };
  }
  if (
    (typeof clip.contrast === 'number' && Math.abs(clip.contrast - 1) > 0.001) ||
    (typeof clip.brightness === 'number' && Math.abs(clip.brightness - 1) > 0.001)
  ) {
    return {
      eligible: false,
      reason: 'Contrast/brightness adjustments require frame compositing.',
    };
  }
  if (clip.motion && clip.motion !== 'static') {
    return {
      eligible: false,
      reason: 'Motion pan/zoom effects require frame compositing.',
    };
  }
  if (typeof clip.playbackRate === 'number' && Math.abs(clip.playbackRate - 1) > 0.001) {
    return {
      eligible: false,
      reason: 'Speed changes require frame re-timing.',
    };
  }
  if (clip.transition && clip.transition !== 'cut') {
    return {
      eligible: false,
      reason: 'Fade transitions require frame compositing.',
    };
  }

  const trimStartSec = Math.max(0, clip.sourceStartSec || 0);
  const trimEndSec = Math.max(trimStartSec + 0.1, trimStartSec + Math.max(0.1, clip.durationSec));

  return {
    eligible: true,
    reason: 'Lossless zero-re-encode MP4 trim ready (instant stream copy).',
    clipId: clip.id,
    trimStartSec,
    trimEndSec,
    muted: Boolean(clip.muted),
  };
}

/**
 * Executes a lossless MP4 stream-copy trim using Mediabunny's Conversion pipeline.
 * Returns null if the input container/codecs are incompatible with direct MP4 packet copy
 * so the caller can seamlessly fall back to full WebCodecs compositing.
 */
export async function executeStreamCopyMp4Export(
  params: StreamCopyExportParams
): Promise<StreamCopyExportResult | null> {
  const startedAt = performance.now();
  const response = await fetch(params.sourceUrl);
  if (!response.ok) return null;
  const sourceBlob = await response.blob();
  if (sourceBlob.size === 0) return null;

  const {
    ALL_FORMATS,
    BlobSource,
    BufferTarget,
    Conversion,
    Input,
    Mp4OutputFormat,
    Output,
  } = await import('mediabunny');

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(sourceBlob),
  });

  try {
    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    const conversion = await Conversion.init({
      input,
      output,
      trim: {
        start: Math.max(0, params.trimStartSec),
        end: Math.max(params.trimStartSec + 0.1, params.trimEndSec),
      },
      video: {
        forceTranscode: false,
      },
      audio: params.muted
        ? { discard: true }
        : {
            forceTranscode: false,
          },
    });

    if (!conversion.isValid) {
      return null;
    }

    conversion.onProgress = (progress: number) => {
      if (params.shouldAbort?.()) {
        void conversion.cancel();
        return;
      }
      params.onProgress?.(Math.min(99, Math.max(0, Math.round(progress * 100))));
    };

    await conversion.execute();

    if (params.shouldAbort?.() || !target.buffer) {
      return null;
    }

    params.onProgress?.(100);
    const hasAudio = !params.muted && (await input.getAudioTracks()).length > 0;
    return {
      blob: new Blob([target.buffer], { type: 'video/mp4' }),
      mode: 'stream-copy',
      hasAudio,
      durationMs: Math.max(1, Math.round(performance.now() - startedAt)),
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}
