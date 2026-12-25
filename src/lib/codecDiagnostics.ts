export type DiagnosticSupportStatus = 'supported' | 'fallback' | 'unsupported';

export interface CodecDiagnosticItem {
  id: string;
  label: string;
  category: 'webcodecs' | 'recorder' | 'gpu' | 'storage';
  status: DiagnosticSupportStatus;
  detail: string;
}

export interface BrowserCodecDiagnosticsReport {
  checkedAt: number;
  items: CodecDiagnosticItem[];
  recommendedPipeline: string;
  storageUsageBytes: number | null;
  storageQuotaBytes: number | null;
}

async function probeWebCodecsEncoder(
  codec: string,
  width = 1280,
  height = 720
): Promise<boolean> {
  try {
    const EncoderCtor = (globalThis as { VideoEncoder?: { isConfigSupported?: (cfg: unknown) => Promise<{ supported?: boolean }> } }).VideoEncoder;
    if (!EncoderCtor || typeof EncoderCtor.isConfigSupported !== 'function') {
      return false;
    }
    const res = await EncoderCtor.isConfigSupported({
      codec,
      width,
      height,
      bitrate: 4_000_000,
      framerate: 30,
    });
    return Boolean(res?.supported);
  } catch {
    return false;
  }
}

function probeMediaRecorderMime(mimeType: string): boolean {
  try {
    const RecorderCtor = (globalThis as { MediaRecorder?: { isTypeSupported?: (mime: string) => boolean } }).MediaRecorder;
    if (!RecorderCtor || typeof RecorderCtor.isTypeSupported !== 'function') {
      return false;
    }
    return Boolean(RecorderCtor.isTypeSupported(mimeType));
  } catch {
    return false;
  }
}

function probeWebGL2(): boolean {
  try {
    if (typeof document === 'undefined') return false;
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    return Boolean(gl);
  } catch {
    return false;
  }
}

async function probeWebGPU(): Promise<boolean> {
  try {
    const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { gpu?: { requestAdapter?: () => Promise<unknown> } }) : null;
    if (!nav?.gpu || typeof nav.gpu.requestAdapter !== 'function') {
      return false;
    }
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

/**
 * Probes live browser capabilities across WebCodecs, MediaRecorder, WebGPU/WebGL2,
 * and local browser storage quota. Safe in SSR/Node/headless test runtimes.
 */
export async function probeBrowserCodecDiagnostics(): Promise<BrowserCodecDiagnosticsReport> {
  const [h264Supported, vp9CodecsSupported, av1Supported, webgpuSupported] =
    await Promise.all([
      probeWebCodecsEncoder('avc1.42001f'),
      probeWebCodecsEncoder('vp09.00.10.08'),
      probeWebCodecsEncoder('av01.0.04M.08'),
      probeWebGPU(),
    ]);

  const webgl2Supported = probeWebGL2();
  const mrVp9Supported = probeMediaRecorderMime('video/webm;codecs=vp9');
  const mrVp8Supported = probeMediaRecorderMime('video/webm;codecs=vp8');

  let storageUsageBytes: number | null = null;
  let storageQuotaBytes: number | null = null;
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.storage &&
      typeof navigator.storage.estimate === 'function'
    ) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number' && Number.isFinite(est.usage)) {
        storageUsageBytes = est.usage;
      }
      if (typeof est.quota === 'number' && Number.isFinite(est.quota)) {
        storageQuotaBytes = est.quota;
      }
    }
  } catch {
    // Ignore storage estimate permission errors
  }

  const items: CodecDiagnosticItem[] = [
    {
      id: 'webcodecs-h264',
      label: 'WebCodecs H.264 (MP4)',
      category: 'webcodecs',
      status: h264Supported ? 'supported' : 'unsupported',
      detail: h264Supported
        ? 'Frame-accurate hardware/software MP4 encoding ready'
        : 'Unavailable — use WebM export instead',
    },
    {
      id: 'webcodecs-vp9',
      label: 'WebCodecs VP9',
      category: 'webcodecs',
      status: vp9CodecsSupported ? 'supported' : 'fallback',
      detail: vp9CodecsSupported
        ? 'High-efficiency VP9 hardware/software encoding available'
        : 'MediaRecorder fallback used for WebM renders',
    },
    {
      id: 'webcodecs-av1',
      label: 'WebCodecs AV1',
      category: 'webcodecs',
      status: av1Supported ? 'supported' : 'fallback',
      detail: av1Supported
        ? 'Next-gen AV1 encoding supported by this browser'
        : 'Not exposed by this browser/GPU',
    },
    {
      id: 'mediarecorder-webm',
      label: 'MediaRecorder WebM',
      category: 'recorder',
      status: mrVp9Supported ? 'supported' : mrVp8Supported ? 'fallback' : 'unsupported',
      detail: mrVp9Supported
        ? 'VP9 & VP8 real-time WebM capture supported'
        : mrVp8Supported
          ? 'VP8 capture supported (VP9 unavailable)'
          : 'MediaRecorder WebM unavailable in this browser',
    },
    {
      id: 'gpu-pipeline',
      label: 'GPU Filter Pipeline',
      category: 'gpu',
      status: webgpuSupported ? 'supported' : webgl2Supported ? 'supported' : 'fallback',
      detail: webgpuSupported
        ? 'WebGPU WGSL + WebGL2 hardware acceleration ready'
        : webgl2Supported
          ? 'WebGL2 GLSL shader acceleration ready'
          : '2D Canvas CPU filter fallback active',
    },
  ];

  let recommendedPipeline = '720p WebM (VP8/Auto) · 2D Canvas Fallback';
  if (h264Supported && (webgpuSupported || webgl2Supported)) {
    recommendedPipeline = `1080p MP4 (WebCodecs H.264) · ${
      webgpuSupported ? 'WebGPU' : 'WebGL2'
    } Accelerated`;
  } else if (mrVp9Supported && (webgpuSupported || webgl2Supported)) {
    recommendedPipeline = `1080p WebM (VP9) · ${
      webgpuSupported ? 'WebGPU' : 'WebGL2'
    } Accelerated`;
  } else if (mrVp9Supported || mrVp8Supported) {
    recommendedPipeline = '720p WebM (MediaRecorder) · Safe Stability Mode';
  }

  return {
    checkedAt: Date.now(),
    items,
    recommendedPipeline,
    storageUsageBytes,
    storageQuotaBytes,
  };
}
