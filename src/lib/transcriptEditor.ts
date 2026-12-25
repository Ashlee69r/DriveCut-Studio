import { getAuthHeaders } from './auth';

export interface TranscriptWord {
  id: string;
  text: string;
  startSec: number;
  endSec: number;
  isFiller: boolean;
  deleted: boolean;
}

export type KaraokeCaptionStyle = 'bold-pop' | 'neon-pill' | 'classic-box';

export interface KaraokeCaptionConfig {
  enabled: boolean;
  style: KaraokeCaptionStyle;
  accentColor?: string;
  words: TranscriptWord[];
}

export interface TranscriptKeepRange {
  startSec: number;
  endSec: number;
}

export interface WordTranscriptResponse {
  fullText: string;
  words: TranscriptWord[];
  durationSec: number;
  model: string;
}

const FILLER_REGEX = /^(um+|uh+|ah+|er+|erm+|hmm+|mhm+|you\s+know)$/i;

export function isLikelyFillerWord(word: string): boolean {
  const cleaned = word.replace(/[^a-zA-Z\s]/g, '').trim();
  return FILLER_REGEX.test(cleaned);
}

/**
 * Computes contiguous kept time ranges from non-deleted transcript words,
 * merging tiny gaps (< 0.15s) so ripple cuts feel natural rather than choppy.
 */
export function computeKeepRangesFromTranscript(
  words: ReadonlyArray<TranscriptWord>,
  totalDurationSec: number,
  mergeGapSec = 0.18
): TranscriptKeepRange[] {
  const kept = words
    .filter((w) => !w.deleted && w.endSec > w.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  if (kept.length === 0) return [];

  const ranges: TranscriptKeepRange[] = [];
  for (const w of kept) {
    const start = Math.max(0, w.startSec);
    const end = Math.min(totalDurationSec, w.endSec);
    if (end <= start) continue;
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.endSec + mergeGapSec) {
      prev.endSec = Math.max(prev.endSec, end);
    } else {
      ranges.push({
        startSec: Number(start.toFixed(2)),
        endSec: Number(end.toFixed(2)),
      });
    }
  }
  return ranges;
}

export interface KaraokeLineGroup {
  startSec: number;
  endSec: number;
  words: TranscriptWord[];
}

export function buildKaraokeGroups(
  words: ReadonlyArray<TranscriptWord>,
  maxWordsPerLine = 4
): KaraokeLineGroup[] {
  const active = words.filter((w) => !w.deleted);
  const groups: KaraokeLineGroup[] = [];
  for (let i = 0; i < active.length; i += maxWordsPerLine) {
    const slice = active.slice(i, i + maxWordsPerLine);
    if (slice.length === 0) continue;
    groups.push({
      startSec: slice[0].startSec,
      endSec: slice[slice.length - 1].endSec,
      words: slice,
    });
  }
  return groups;
}

function formatSrtTimestamp(sec: number): string {
  const safe = Math.max(0, sec);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function exportWordsToSrt(words: ReadonlyArray<TranscriptWord>): string {
  const groups = buildKaraokeGroups(words, 5);
  return groups
    .map(
      (g, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(g.startSec)} --> ${formatSrtTimestamp(g.endSec)}\n${g.words
          .map((w) => w.text)
          .join(' ')}`
    )
    .join('\n\n');
}

/**
 * Draws word-by-word highlighted karaoke captions onto the Studio preview/export canvas.
 */
export function drawKaraokeCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  currentTimeSec: number,
  config: KaraokeCaptionConfig
): void {
  if (!config.enabled || config.words.length === 0) return;

  const groups = buildKaraokeGroups(config.words, 4);
  const activeGroup = groups.find(
    (g) => currentTimeSec >= g.startSec - 0.05 && currentTimeSec <= g.endSec + 0.12
  );
  if (!activeGroup) return;

  const fontSize = Math.max(22, Math.round(canvasHeight * 0.048));
  const wordGap = Math.round(fontSize * 0.34);
  const padX = Math.round(fontSize * 0.45);
  const padY = Math.round(fontSize * 0.25);

  ctx.save();
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  const measurements = activeGroup.words.map((w) => ({
    word: w,
    width: ctx.measureText(w.text).width,
  }));
  const totalWidth =
    measurements.reduce((acc, item) => acc + item.width, 0) +
    Math.max(0, measurements.length - 1) * wordGap;

  const centerY = Math.round(canvasHeight * 0.84);
  let cursorX = Math.round((canvasWidth - totalWidth) / 2);

  if (config.style === 'classic-box') {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.beginPath();
    ctx.roundRect(
      cursorX - padX,
      centerY - fontSize * 0.72 - padY * 0.3,
      totalWidth + padX * 2,
      fontSize * 1.44 + padY * 0.6,
      14
    );
    ctx.fill();
  }

  for (const item of measurements) {
    const isCurrent =
      currentTimeSec >= item.word.startSec - 0.02 &&
      currentTimeSec <= item.word.endSec + 0.05;
    const isSpoken = currentTimeSec > item.word.endSec + 0.05;

    if (isCurrent && config.style === 'neon-pill') {
      ctx.fillStyle = '#2563EB';
      ctx.beginPath();
      ctx.roundRect(
        cursorX - padX * 0.45,
        centerY - fontSize * 0.68,
        item.width + padX * 0.9,
        fontSize * 1.36,
        10
      );
      ctx.fill();
    }

    const scale = isCurrent && config.style === 'bold-pop' ? 1.12 : 1;
    ctx.save();
    ctx.translate(cursorX + item.width / 2, centerY);
    ctx.scale(scale, scale);

    ctx.lineWidth = Math.max(4, Math.round(fontSize * 0.14));
    ctx.strokeStyle = 'rgba(2, 6, 23, 0.92)';
    ctx.lineJoin = 'round';
    ctx.strokeText(item.word.text, -item.width / 2, 0);

    const accentHex =
      config.accentColor && /^#[0-9A-Fa-f]{6}$/.test(config.accentColor)
        ? config.accentColor
        : '#FACC15';

    if (isCurrent) {
      ctx.fillStyle = config.style === 'neon-pill' ? '#FFFFFF' : accentHex;
    } else if (isSpoken) {
      ctx.fillStyle = '#FFFFFF';
    } else {
      ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    }
    ctx.fillText(item.word.text, -item.width / 2, 0);
    ctx.restore();

    cursorX += item.width + wordGap;
  }

  ctx.restore();
}

function encodeMono16BitWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
    offset += 2;
  }

  return new Uint8Array(buffer);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Extracts a compact 16 kHz mono WAV audio clip from a video/audio blob URL
 * so Gemini's gemini-3.5-transcribe model can transcribe it quickly.
 */
export async function extractAudioWavBase64FromMediaUrl(
  mediaUrl: string,
  maxDurationSec = 75
): Promise<{ mimeType: 'audio/wav'; data: string; durationSec: number } | null> {
  if (typeof AudioContext === 'undefined' || typeof OfflineAudioContext === 'undefined') {
    return null;
  }
  const resp = await fetch(mediaUrl);
  if (!resp.ok) return null;
  const arrayBuf = await resp.arrayBuffer();
  const actx = new AudioContext();
  try {
    const decoded = await actx.decodeAudioData(arrayBuf.slice(0));
    const targetRate = 16000;
    const clippedDur = Math.min(decoded.duration, maxDurationSec);
    const frameCount = Math.max(1, Math.ceil(clippedDur * targetRate));
    const offline = new OfflineAudioContext(1, frameCount, targetRate);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0, 0, clippedDur);
    const rendered = await offline.startRendering();
    const wavBytes = encodeMono16BitWav(rendered.getChannelData(0), targetRate);
    return {
      mimeType: 'audio/wav',
      data: uint8ToBase64(wavBytes),
      durationSec: Number(clippedDur.toFixed(2)),
    };
  } catch {
    return null;
  } finally {
    await actx.close().catch(() => {});
  }
}

export async function requestWordLevelTranscript(params: {
  clipName: string;
  durationSec: number;
  audioInlineData?: { mimeType: string; data: string };
  transcriptText?: string;
}): Promise<WordTranscriptResponse> {
  const authHeaders = await getAuthHeaders();
  const response = await fetch('/api/gemini/transcribe-words', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(params),
  });

  const payload = (await response.json().catch(() => null)) as
    | (WordTranscriptResponse & { error?: string })
    | null;

  if (!response.ok || !payload) {
    throw new Error(
      payload?.error || `Word-level transcription failed (${response.status}).`
    );
  }
  return payload;
}
