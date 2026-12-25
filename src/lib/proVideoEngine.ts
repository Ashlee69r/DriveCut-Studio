import {
  AudioLaneId,
  ChromaKeyConfig,
  ClipKeyframe,
  DriveFile,
  KeyframeEasing,
  MultiTrackAudioMixState,
  V2OverlayClip,
} from '../types/drive';

// ---------------------------------------------------------------------------
// 1. Keyframe Animation Curves (Scale / Opacity / Volume)
// ---------------------------------------------------------------------------

export interface EvaluatedKeyframeState {
  scale: number;
  opacity: number;
  volume: number;
}

export function applyKeyframeEasing(t: number, easing: KeyframeEasing = 'ease-in-out'): number {
  const x = Math.max(0, Math.min(1, Number.isFinite(t) ? t : 0));
  switch (easing) {
    case 'linear':
      return x;
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - Math.pow(1 - x, 3);
    case 'ease-in-out':
    default:
      return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
  }
}

function interpolateChannel(
  sorted: ClipKeyframe[],
  timeSec: number,
  channel: 'scale' | 'opacity' | 'volume',
  defaultVal: number
): number {
  const active = sorted.filter(
    (kf) => typeof kf[channel] === 'number' && Number.isFinite(kf[channel])
  );
  if (active.length === 0) return defaultVal;
  if (timeSec <= active[0].timeSec) return active[0][channel] as number;
  const last = active[active.length - 1];
  if (timeSec >= last.timeSec) return last[channel] as number;

  for (let i = 0; i < active.length - 1; i += 1) {
    const a = active[i];
    const b = active[i + 1];
    if (timeSec >= a.timeSec && timeSec <= b.timeSec) {
      const span = b.timeSec - a.timeSec;
      if (span <= 1e-6) return b[channel] as number;
      const rawT = (timeSec - a.timeSec) / span;
      const easedT = applyKeyframeEasing(rawT, b.easing ?? a.easing ?? 'ease-in-out');
      const v0 = a[channel] as number;
      const v1 = b[channel] as number;
      return v0 + (v1 - v0) * easedT;
    }
  }
  return defaultVal;
}

export function evaluateClipKeyframes(
  keyframes: ClipKeyframe[] | undefined,
  localTimeSec: number
): EvaluatedKeyframeState {
  if (!keyframes || keyframes.length === 0) {
    return { scale: 1, opacity: 1, volume: 1 };
  }
  const sorted = [...keyframes].sort((a, b) => a.timeSec - b.timeSec);
  const t = Math.max(0, Number.isFinite(localTimeSec) ? localTimeSec : 0);

  const scale = Number(
    Math.max(0.25, Math.min(2.5, interpolateChannel(sorted, t, 'scale', 1))).toFixed(4)
  );
  const opacity = Number(
    Math.max(0, Math.min(1, interpolateChannel(sorted, t, 'opacity', 1))).toFixed(4)
  );
  const volume = Number(
    Math.max(0, Math.min(1.5, interpolateChannel(sorted, t, 'volume', 1))).toFixed(4)
  );
  return { scale, opacity, volume };
}

export function upsertClipKeyframe(
  existing: ClipKeyframe[] | undefined,
  nextKf: ClipKeyframe,
  clipDurationSec: number
): ClipKeyframe[] {
  const safeMax = Math.max(0.1, Number.isFinite(clipDurationSec) ? clipDurationSec : 1);
  const clampedTime = Number(Math.max(0, Math.min(safeMax, nextKf.timeSec)).toFixed(2));
  const normalized: ClipKeyframe = {
    ...nextKf,
    timeSec: clampedTime,
    scale:
      typeof nextKf.scale === 'number' && Number.isFinite(nextKf.scale)
        ? Number(Math.max(0.25, Math.min(2.5, nextKf.scale)).toFixed(2))
        : undefined,
    opacity:
      typeof nextKf.opacity === 'number' && Number.isFinite(nextKf.opacity)
        ? Number(Math.max(0, Math.min(1, nextKf.opacity)).toFixed(2))
        : undefined,
    volume:
      typeof nextKf.volume === 'number' && Number.isFinite(nextKf.volume)
        ? Number(Math.max(0, Math.min(1.5, nextKf.volume)).toFixed(2))
        : undefined,
    easing: nextKf.easing ?? 'ease-in-out',
  };

  const list = [...(existing ?? [])];
  const idx = list.findIndex(
    (k) => k.id === normalized.id || Math.abs(k.timeSec - normalized.timeSec) < 0.04
  );
  if (idx >= 0) {
    list[idx] = { ...list[idx], ...normalized, id: list[idx].id };
  } else {
    list.push(normalized);
  }
  return list.sort((a, b) => a.timeSec - b.timeSec);
}

export function removeClipKeyframe(
  existing: ClipKeyframe[] | undefined,
  keyframeId: string
): ClipKeyframe[] {
  return (existing ?? []).filter((k) => k.id !== keyframeId);
}

// ---------------------------------------------------------------------------
// 2. V2 Picture-in-Picture & Perceptual YCbCr Chroma-Key Compositor
// ---------------------------------------------------------------------------

export const DEFAULT_CHROMA_KEY: ChromaKeyConfig = {
  enabled: false,
  keyColor: '#00b140',
  similarity: 0.28,
  smoothness: 0.1,
  spillSuppression: 0.6,
};

export function createDefaultV2OverlayClip(params: {
  file: DriveFile;
  mediaKind: 'image' | 'video';
  startSec: number;
  durationSec: number;
}): V2OverlayClip {
  return {
    id: `v2-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    assetId: params.file.id,
    file: params.file,
    mediaKind: params.mediaKind,
    startSec: Number(Math.max(0, params.startSec).toFixed(2)),
    durationSec: Number(Math.max(0.5, params.durationSec).toFixed(2)),
    sourceStartSec: 0,
    xPct: 78,
    yPct: 76,
    scale: 0.34,
    opacity: 1,
    borderRadiusPx: 14,
    chromaKey: { ...DEFAULT_CHROMA_KEY },
  };
}

export function parseHexRgb(hex: string): { r: number; g: number; b: number } {
  const clean = (hex || '#00b140').trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return { r: 0, g: 177, b: 64 };
}

function rgbToCbCr(r: number, g: number, b: number): { cb: number; cr: number } {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return { cb, cr };
}

/**
 * Pure pixel-level YCbCr chroma-keying with smooth alpha feathering and green/blue spill suppression.
 * Mutates an RGBA Uint8ClampedArray in-place for zero extra allocation per frame.
 */
export function applyChromaKeyToRgbaBuffer(
  data: Uint8ClampedArray,
  config: ChromaKeyConfig
): void {
  if (!config.enabled) return;
  const keyRgb = parseHexRgb(config.keyColor);
  const keyChroma = rgbToCbCr(keyRgb.r, keyRgb.g, keyRgb.b);
  const similarity = Math.max(0.03, Math.min(0.8, config.similarity));
  const smoothness = Math.max(0.01, Math.min(0.5, config.smoothness));
  const spill = Math.max(0, Math.min(1, config.spillSuppression));
  const isGreenKey = keyRgb.g >= keyRgb.r && keyRgb.g >= keyRgb.b;
  const maxDist = 181; // max Euclidean distance in CbCr plane (~sqrt(128^2 + 128^2))

  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a === 0) continue;

    const { cb, cr } = rgbToCbCr(r, g, b);
    const dist = Math.hypot(cb - keyChroma.cb, cr - keyChroma.cr) / maxDist;

    let mask = 1;
    if (dist <= similarity) {
      mask = 0;
    } else if (dist < similarity + smoothness) {
      mask = (dist - similarity) / smoothness;
    }

    data[i + 3] = Math.round(a * mask);

    // Despill edge fringe so subjects don't carry green/blue halos
    if (spill > 0 && mask > 0 && mask < 1) {
      if (isGreenKey) {
        const avgRb = (r + b) * 0.5;
        if (g > avgRb) {
          data[i + 1] = Math.round(g - (g - avgRb) * spill * (1 - mask * 0.5));
        }
      } else {
        const avgRg = (r + g) * 0.5;
        if (b > avgRg) {
          data[i + 2] = Math.round(b - (b - avgRg) * spill * (1 - mask * 0.5));
        }
      }
    }
  }
}

let sharedChromaScratchCanvas: HTMLCanvasElement | null = null;

function getChromaScratchCanvas(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!sharedChromaScratchCanvas) {
    sharedChromaScratchCanvas = document.createElement('canvas');
  }
  const targetW = Math.min(640, Math.max(16, Math.round(w)));
  const targetH = Math.min(360, Math.max(16, Math.round(h)));
  if (sharedChromaScratchCanvas.width !== targetW) {
    sharedChromaScratchCanvas.width = targetW;
  }
  if (sharedChromaScratchCanvas.height !== targetH) {
    sharedChromaScratchCanvas.height = targetH;
  }
  return sharedChromaScratchCanvas;
}

export function compositeV2OverlaysOnCanvas(params: {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timelineTimeSec: number;
  overlays: V2OverlayClip[];
  resolveSource: (overlay: V2OverlayClip, localTimeSec: number) => {
    element: HTMLImageElement | HTMLVideoElement;
    srcW: number;
    srcH: number;
  } | null;
}): void {
  const { ctx, width, height, timelineTimeSec, overlays, resolveSource } = params;
  if (!overlays || overlays.length === 0) return;

  for (const ov of overlays) {
    if (timelineTimeSec < ov.startSec || timelineTimeSec > ov.startSec + ov.durationSec) {
      continue;
    }
    const localT = timelineTimeSec - ov.startSec;
    const resolved = resolveSource(ov, localT);
    if (!resolved || resolved.srcW <= 0 || resolved.srcH <= 0) continue;

    const aspect = resolved.srcW / resolved.srcH;
    const targetW = Math.max(32, width * Math.max(0.1, Math.min(1.5, ov.scale)));
    const targetH = targetW / aspect;
    const cx = (Math.max(0, Math.min(100, ov.xPct)) / 100) * width;
    const cy = (Math.max(0, Math.min(100, ov.yPct)) / 100) * height;
    const dx = cx - targetW / 2;
    const dy = cy - targetH / 2;

    let drawEl: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement = resolved.element;
    if (ov.chromaKey.enabled) {
      const scratch = getChromaScratchCanvas(targetW, targetH);
      const sCtx = scratch?.getContext('2d', { willReadFrequently: true });
      if (scratch && sCtx) {
        sCtx.clearRect(0, 0, scratch.width, scratch.height);
        sCtx.drawImage(resolved.element, 0, 0, scratch.width, scratch.height);
        try {
          const imgData = sCtx.getImageData(0, 0, scratch.width, scratch.height);
          applyChromaKeyToRgbaBuffer(imgData.data, ov.chromaKey);
          sCtx.putImageData(imgData, 0, 0);
          drawEl = scratch;
        } catch {
          // Cross-origin tainted frame fallback: draw unkeyed
        }
      }
    }

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, ov.opacity));
    const r = ov.chromaKey.enabled ? 0 : Math.min(ov.borderRadiusPx, targetW / 2, targetH / 2);
    if (r > 0) {
      ctx.beginPath();
      ctx.moveTo(dx + r, dy);
      ctx.lineTo(dx + targetW - r, dy);
      ctx.quadraticCurveTo(dx + targetW, dy, dx + targetW, dy + r);
      ctx.lineTo(dx + targetW, dy + targetH - r);
      ctx.quadraticCurveTo(dx + targetW, dy + targetH, dx + targetW - r, dy + targetH);
      ctx.lineTo(dx + r, dy + targetH);
      ctx.quadraticCurveTo(dx, dy + targetH, dx, dy + targetH - r);
      ctx.lineTo(dx, dy + r);
      ctx.quadraticCurveTo(dx, dy, dx + r, dy);
      ctx.closePath();
      ctx.clip();
    }
    ctx.drawImage(drawEl, dx, dy, targetW, targetH);
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// 3. Multi-Track Audio Mixer (A1 Voice + A2 Music + A3 SFX) + Auto-Ducking
// ---------------------------------------------------------------------------

export function createDefaultMultiTrackAudioMix(): MultiTrackAudioMixState {
  return {
    lanes: {
      A1: {
        id: 'A1',
        label: 'A1 Voice',
        role: 'voice',
        volume: 1,
        pan: 0,
        muted: false,
        solo: false,
        fadeInSec: 0,
        fadeOutSec: 0,
      },
      A2: {
        id: 'A2',
        label: 'A2 Music',
        role: 'music',
        volume: 0.7,
        pan: 0,
        muted: false,
        solo: false,
        fadeInSec: 0.5,
        fadeOutSec: 1.0,
      },
      A3: {
        id: 'A3',
        label: 'A3 SFX',
        role: 'sfx',
        volume: 0.9,
        pan: 0,
        muted: false,
        solo: false,
        fadeInSec: 0,
        fadeOutSec: 0,
      },
    },
    autoDucking: {
      enabled: true,
      thresholdDb: -26,
      reductionDb: -12,
      attackMs: 120,
      releaseMs: 380,
    },
  };
}

export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db) || db <= -60) return 0;
  return Math.pow(10, db / 20);
}

export function computeEnvelopeGainWithFades(
  timeSec: number,
  totalDurationSec: number,
  fadeInSec: number,
  fadeOutSec: number
): number {
  if (totalDurationSec <= 0) return 1;
  let gain = 1;
  if (fadeInSec > 0 && timeSec < fadeInSec) {
    gain = Math.min(gain, Math.max(0, timeSec / fadeInSec));
  }
  const remaining = totalDurationSec - timeSec;
  if (fadeOutSec > 0 && remaining < fadeOutSec) {
    gain = Math.min(gain, Math.max(0, remaining / fadeOutSec));
  }
  return Number(Math.max(0, Math.min(1, gain)).toFixed(4));
}

export function computeMultiTrackAudioGains(params: {
  mix: MultiTrackAudioMixState;
  timeSec: number;
  totalDurationSec: number;
  voiceEnergyDb: number;
}): {
  gains: Record<AudioLaneId, number>;
  duckingActive: boolean;
  duckingMultiplier: number;
} {
  const { mix, timeSec, totalDurationSec, voiceEnergyDb } = params;
  const anySolo =
    mix.lanes.A1.solo || mix.lanes.A2.solo || mix.lanes.A3.solo;

  const isLaneAudible = (id: AudioLaneId): boolean => {
    const lane = mix.lanes[id];
    if (lane.muted) return false;
    if (anySolo && !lane.solo) return false;
    return true;
  };

  const voiceAudible = isLaneAudible('A1') && mix.lanes.A1.volume > 0.01;
  const duckingActive =
    mix.autoDucking.enabled &&
    voiceAudible &&
    voiceEnergyDb >= mix.autoDucking.thresholdDb;

  const duckingMultiplier = duckingActive
    ? Number(dbToLinearGain(mix.autoDucking.reductionDb).toFixed(4))
    : 1;

  const gains = {} as Record<AudioLaneId, number>;
  for (const id of ['A1', 'A2', 'A3'] as AudioLaneId[]) {
    const lane = mix.lanes[id];
    if (!isLaneAudible(id)) {
      gains[id] = 0;
      continue;
    }
    const env = computeEnvelopeGainWithFades(
      timeSec,
      totalDurationSec,
      lane.fadeInSec,
      lane.fadeOutSec
    );
    const base = Math.max(0, Math.min(1.5, lane.volume)) * env;
    gains[id] = Number((id === 'A2' ? base * duckingMultiplier : base).toFixed(4));
  }

  return { gains, duckingActive, duckingMultiplier };
}

// ---------------------------------------------------------------------------
// 4. Automatic 540p Editing Proxies for 4K Footage (IndexedDB Cache)
// ---------------------------------------------------------------------------

export interface EditingProxyRecord {
  fileId: string;
  fileName: string;
  sourceWidth: number;
  sourceHeight: number;
  proxyWidth: number;
  proxyHeight: number;
  createdAt: number;
  sizeBytes: number;
  blob: Blob;
}

export function shouldGenerateEditingProxy(file: {
  mimeType?: string;
  size?: string | number;
  videoMediaMetadata?: { width?: number; height?: number };
}): boolean {
  const mime = (file.mimeType || '').toLowerCase();
  if (!mime.startsWith('video/')) return false;
  const w = file.videoMediaMetadata?.width ?? 0;
  const h = file.videoMediaMetadata?.height ?? 0;
  if (w >= 2560 || h >= 1440) return true;
  const sizeBytes = typeof file.size === 'number' ? file.size : Number(file.size || 0);
  return Number.isFinite(sizeBytes) && sizeBytes >= 80 * 1024 * 1024;
}

export function compute540pProxyDimensions(
  sourceWidth: number,
  sourceHeight: number
): { width: number; height: number } {
  const safeW = Math.max(16, Number.isFinite(sourceWidth) ? sourceWidth : 1920);
  const safeH = Math.max(16, Number.isFinite(sourceHeight) ? sourceHeight : 1080);
  const targetH = Math.min(540, safeH);
  const ratio = safeW / safeH;
  const rawW = Math.round(targetH * ratio);
  // Ensure even dimensions for hardware video encoders
  const width = Math.max(16, rawW - (rawW % 2));
  const height = Math.max(16, targetH - (targetH % 2));
  return { width, height };
}

const PROXY_DB_NAME = 'drivecut_editing_proxies_v1';
const PROXY_STORE_NAME = 'proxies';
const memoryProxyFallback = new Map<string, EditingProxyRecord>();

function openProxyDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PROXY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PROXY_STORE_NAME)) {
          db.createObjectStore(PROXY_STORE_NAME, { keyPath: 'fileId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveEditingProxyRecord(record: EditingProxyRecord): Promise<void> {
  memoryProxyFallback.set(record.fileId, record);
  const db = await openProxyDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PROXY_STORE_NAME, 'readwrite');
      tx.objectStore(PROXY_STORE_NAME).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function loadEditingProxyRecord(
  fileId: string
): Promise<EditingProxyRecord | null> {
  const cached = memoryProxyFallback.get(fileId);
  if (cached) return cached;
  const db = await openProxyDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PROXY_STORE_NAME, 'readonly');
      const req = tx.objectStore(PROXY_STORE_NAME).get(fileId);
      req.onsuccess = () => {
        const found = (req.result as EditingProxyRecord | undefined) ?? null;
        if (found) memoryProxyFallback.set(fileId, found);
        db.close();
        resolve(found);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function clearEditingProxyCache(): Promise<void> {
  memoryProxyFallback.clear();
  const db = await openProxyDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PROXY_STORE_NAME, 'readwrite');
      tx.objectStore(PROXY_STORE_NAME).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Generates a lightweight 540p editing proxy video from a loaded HTMLVideoElement
 * via Canvas + MediaRecorder and stores it in IndexedDB for responsive 4K timeline scrubbing.
 */
export async function generate540pEditingProxy(params: {
  fileId: string;
  fileName: string;
  videoEl: HTMLVideoElement;
  maxPreviewDurationSec?: number;
  onProgress?: (pct: number) => void;
}): Promise<EditingProxyRecord> {
  const { fileId, fileName, videoEl, maxPreviewDurationSec = 30, onProgress } = params;
  const srcW = videoEl.videoWidth || 3840;
  const srcH = videoEl.videoHeight || 2160;
  const { width, height } = compute540pProxyDimensions(srcW, srcH);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof MediaRecorder === 'undefined') {
    throw new Error('540p proxy encoding requires Canvas 2D and MediaRecorder support.');
  }

  const mimeCandidates = ['video/webm;codecs=vp8', 'video/webm'];
  const mimeType =
    mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const stream = canvas.captureStream(24);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 1_200_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const duration = Math.min(
    maxPreviewDurationSec,
    Math.max(1, Number.isFinite(videoEl.duration) ? videoEl.duration : 6)
  );
  const prevTime = videoEl.currentTime;
  const prevMuted = videoEl.muted;
  const prevRate = videoEl.playbackRate;

  const donePromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
    recorder.onerror = () => reject(new Error('Failed to encode 540p editing proxy.'));
  });

  videoEl.muted = true;
  videoEl.playbackRate = 2; // 2x faster offline-like proxy pass
  videoEl.currentTime = 0;
  recorder.start(250);

  let rafId = 0;
  const drawLoop = () => {
    ctx.drawImage(videoEl, 0, 0, width, height);
    const pct = Math.min(99, Math.round((videoEl.currentTime / duration) * 100));
    onProgress?.(pct);
    if (videoEl.currentTime >= duration - 0.05 || videoEl.ended) {
      cancelAnimationFrame(rafId);
      if (recorder.state !== 'inactive') recorder.stop();
      videoEl.pause();
      return;
    }
    rafId = requestAnimationFrame(drawLoop);
  };

  try {
    await videoEl.play();
    rafId = requestAnimationFrame(drawLoop);
    const blob = await donePromise;
    onProgress?.(100);
    const record: EditingProxyRecord = {
      fileId,
      fileName,
      sourceWidth: srcW,
      sourceHeight: srcH,
      proxyWidth: width,
      proxyHeight: height,
      createdAt: Date.now(),
      sizeBytes: blob.size,
      blob,
    };
    await saveEditingProxyRecord(record);
    return record;
  } finally {
    cancelAnimationFrame(rafId);
    videoEl.pause();
    videoEl.muted = prevMuted;
    videoEl.playbackRate = prevRate;
    videoEl.currentTime = prevTime;
  }
}
