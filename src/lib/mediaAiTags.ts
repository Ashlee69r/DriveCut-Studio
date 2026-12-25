import { DriveFile, FolderLabel } from '../types/drive';
import { fetchMediaBlobUrl } from './driveApi';
import { getEffectiveFileId, getEffectiveMimeType, getMediaKind } from './format';

export interface MediaAiAnalysis {
  fileId: string;
  summary: string;
  tags: string[];
  suggestedLabels: string[];
  dismissedLabels: string[];
  category?: string;
  mood?: string;
  analyzedAt: number;
  model: string;
  usedMediaSample?: boolean;
}

export interface MediaAiStoreState {
  analyses: Record<string, MediaAiAnalysis>;
}

export interface MediaInlineSample {
  mimeType: string;
  data: string;
}

export interface AnalyzeMediaRequest {
  fileId: string;
  fileName: string;
  mimeType: string;
  mediaKind: 'video' | 'image' | 'audio';
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
  existingLabels?: string[];
  inlineData?: MediaInlineSample;
}

export interface AnalyzeMediaResponse {
  fileId: string;
  summary: string;
  tags: string[];
  suggestedLabels: string[];
  category?: string;
  mood?: string;
  analyzedAt: number;
  model: string;
  usedMediaSample?: boolean;
}

export class MediaAiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'MediaAiError';
    this.status = status;
  }
}

function getStorageKey(userKey: string): string {
  return `drivecut_media_ai_tags_v1_${userKey || 'default'}`;
}

function getAutoAnalyzeStorageKey(userKey: string): string {
  return `drivecut_media_ai_auto_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function normalizeAiTag(raw: string): string {
  return raw
    .replace(/^#+/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, 32);
}

export function normalizeSuggestedLabel(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 36);
}

export function dedupeNormalizedStrings(
  items: string[],
  normalizer: (s: string) => string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const cleaned = normalizer(item);
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

export function loadMediaAiStore(userKey: string): MediaAiStoreState {
  try {
    const raw = getStorage()?.getItem(getStorageKey(userKey));
    if (!raw) return { analyses: {} };
    const parsed = JSON.parse(raw) as Partial<MediaAiStoreState>;
    if (!parsed.analyses || typeof parsed.analyses !== 'object') {
      return { analyses: {} };
    }
    const sanitized: Record<string, MediaAiAnalysis> = {};
    for (const [id, entry] of Object.entries(parsed.analyses)) {
      if (!entry || typeof entry !== 'object') continue;
      sanitized[id] = {
        fileId: typeof entry.fileId === 'string' && entry.fileId ? entry.fileId : id,
        summary: typeof entry.summary === 'string' ? entry.summary : '',
        tags: Array.isArray(entry.tags)
          ? dedupeNormalizedStrings(
              entry.tags.filter((t): t is string => typeof t === 'string'),
              normalizeAiTag
            )
          : [],
        suggestedLabels: Array.isArray(entry.suggestedLabels)
          ? dedupeNormalizedStrings(
              entry.suggestedLabels.filter((l): l is string => typeof l === 'string'),
              normalizeSuggestedLabel
            )
          : [],
        dismissedLabels: Array.isArray(entry.dismissedLabels)
          ? dedupeNormalizedStrings(
              entry.dismissedLabels.filter((l): l is string => typeof l === 'string'),
              normalizeSuggestedLabel
            )
          : [],
        category: typeof entry.category === 'string' ? entry.category : undefined,
        mood: typeof entry.mood === 'string' ? entry.mood : undefined,
        analyzedAt: typeof entry.analyzedAt === 'number' ? entry.analyzedAt : Date.now(),
        model: typeof entry.model === 'string' ? entry.model : 'gemini-4-hydrogen',
        usedMediaSample: Boolean(entry.usedMediaSample),
      };
    }
    return { analyses: sanitized };
  } catch {
    return { analyses: {} };
  }
}

export function saveMediaAiStore(userKey: string, state: MediaAiStoreState): void {
  try {
    getStorage()?.setItem(getStorageKey(userKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadAutoAnalyzeMedia(userKey: string): boolean {
  try {
    const raw = getStorage()?.getItem(getAutoAnalyzeStorageKey(userKey));
    if (raw === null || raw === undefined) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveAutoAnalyzeMedia(userKey: string, enabled: boolean): void {
  try {
    getStorage()?.setItem(getAutoAnalyzeStorageKey(userKey), enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertMediaAiAnalysis(
  store: MediaAiStoreState,
  response: AnalyzeMediaResponse
): MediaAiStoreState {
  const existing = store.analyses[response.fileId];
  const dismissedSet = new Set(
    (existing?.dismissedLabels || []).map((l) => l.toLowerCase())
  );
  const cleanedTags = dedupeNormalizedStrings(response.tags || [], normalizeAiTag);
  const cleanedSuggested = dedupeNormalizedStrings(
    response.suggestedLabels || [],
    normalizeSuggestedLabel
  ).filter((label) => !dismissedSet.has(label.toLowerCase()));

  return {
    analyses: {
      ...store.analyses,
      [response.fileId]: {
        fileId: response.fileId,
        summary: response.summary || '',
        tags: cleanedTags,
        suggestedLabels: cleanedSuggested,
        dismissedLabels: existing?.dismissedLabels || [],
        category: response.category,
        mood: response.mood,
        analyzedAt: response.analyzedAt || Date.now(),
        model: response.model || 'gemini-4-hydrogen',
        usedMediaSample: response.usedMediaSample,
      },
    },
  };
}

export function removeAiTagFromAnalysis(
  store: MediaAiStoreState,
  fileId: string,
  tagToRemove: string
): MediaAiStoreState {
  const existing = store.analyses[fileId];
  if (!existing) return store;
  const targetKey = normalizeAiTag(tagToRemove);
  const nextTags = existing.tags.filter((t) => normalizeAiTag(t) !== targetKey);
  if (nextTags.length === existing.tags.length) return store;
  return {
    analyses: {
      ...store.analyses,
      [fileId]: {
        ...existing,
        tags: nextTags,
      },
    },
  };
}

export function dismissSuggestedLabelFromAnalysis(
  store: MediaAiStoreState,
  fileId: string,
  labelName: string,
  rememberDismissal = true
): MediaAiStoreState {
  const existing = store.analyses[fileId];
  if (!existing) return store;
  const targetKey = normalizeSuggestedLabel(labelName).toLowerCase();
  const nextSuggested = existing.suggestedLabels.filter(
    (l) => normalizeSuggestedLabel(l).toLowerCase() !== targetKey
  );
  const nextDismissed = rememberDismissal
    ? dedupeNormalizedStrings([...existing.dismissedLabels, labelName], normalizeSuggestedLabel)
    : existing.dismissedLabels;

  return {
    analyses: {
      ...store.analyses,
      [fileId]: {
        ...existing,
        suggestedLabels: nextSuggested,
        dismissedLabels: nextDismissed,
      },
    },
  };
}

export function removeMediaAiAnalysis(
  store: MediaAiStoreState,
  fileId: string
): MediaAiStoreState {
  if (!store.analyses[fileId]) return store;
  const next = { ...store.analyses };
  delete next[fileId];
  return { analyses: next };
}

export function getPendingSuggestedLabels(
  analysis: MediaAiAnalysis | undefined,
  appliedLabels: FolderLabel[]
): string[] {
  if (!analysis || analysis.suggestedLabels.length === 0) return [];
  const appliedKeys = new Set(appliedLabels.map((l) => l.name.trim().toLowerCase()));
  return analysis.suggestedLabels.filter(
    (label) => !appliedKeys.has(label.trim().toLowerCase())
  );
}

export const DEFAULT_AI_BATCH_CONCURRENCY = 4;

export interface MediaAiBatchProgress {
  total: number;
  completed: number;
  succeeded: number;
  failed: number;
  activeCount: number;
}

export function selectAllVisibleFileIds(files: DriveFile[]): Set<string> {
  return new Set(files.map((file) => file.id));
}

export function selectUnanalyzedVisibleFileIds(
  files: DriveFile[],
  store: MediaAiStoreState
): Set<string> {
  const ids = new Set<string>();
  for (const file of files) {
    if (!store.analyses[getEffectiveFileId(file)]) {
      ids.add(file.id);
    }
  }
  return ids;
}

export async function runConcurrentBatch<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  if (items.length === 0) return;
  const maxWorkers = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
  let cursor = 0;

  const runner = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: maxWorkers }, () => runner()));
}

export function collectMediaAiTagCounts(
  files: DriveFile[],
  store: MediaAiStoreState
): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const file of files) {
    const analysis = store.analyses[getEffectiveFileId(file)];
    if (!analysis) continue;
    for (const tag of analysis.tags) {
      const normalized = normalizeAiTag(tag);
      if (!normalized) continue;
      counts.set(normalized, (counts.get(normalized) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function matchesMediaBankFilters(options: {
  file: DriveFile;
  analysis?: MediaAiAnalysis;
  appliedLabels: FolderLabel[];
  searchQuery: string;
  activeTagFilter?: string | null;
  activeLabelFilterId?: string | null;
}): boolean {
  const {
    file,
    analysis,
    appliedLabels,
    searchQuery,
    activeTagFilter,
    activeLabelFilterId,
  } = options;

  if (activeTagFilter) {
    const targetTag = normalizeAiTag(activeTagFilter);
    const hasTag = Boolean(
      analysis?.tags.some((t) => normalizeAiTag(t) === targetTag)
    );
    if (!hasTag) return false;
  }

  if (activeLabelFilterId) {
    const hasLabel = appliedLabels.some((l) => l.id === activeLabelFilterId);
    if (!hasLabel) return false;
  }

  const q = searchQuery.trim().toLowerCase();
  if (!q) return true;

  const normalizedQ = q.startsWith('#') ? q.slice(1) : q;
  if (!normalizedQ) return true;

  if (file.name.toLowerCase().includes(normalizedQ)) return true;

  if (appliedLabels.some((l) => l.name.toLowerCase().includes(normalizedQ))) {
    return true;
  }

  if (analysis) {
    if (analysis.summary.toLowerCase().includes(normalizedQ)) return true;
    if (analysis.category?.toLowerCase().includes(normalizedQ)) return true;
    if (analysis.mood?.toLowerCase().includes(normalizedQ)) return true;
    if (analysis.tags.some((t) => t.toLowerCase().includes(normalizedQ))) return true;
    if (analysis.suggestedLabels.some((l) => l.toLowerCase().includes(normalizedQ))) {
      return true;
    }
  }

  return false;
}

const MAX_CANVAS_EDGE = 768;
const MAX_AUDIO_SAMPLE_BYTES = 3.5 * 1024 * 1024;
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
]);

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Unable to read media blob.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.readAsDataURL(blob);
  });
}

async function encodeImageUrlToJpegSample(url: string): Promise<MediaInlineSample | undefined> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return undefined;
  return new Promise<MediaInlineSample | undefined>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timeout = window.setTimeout(() => resolve(undefined), 4000);
    img.onload = () => {
      window.clearTimeout(timeout);
      try {
        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;
        if (!naturalW || !naturalH) {
          resolve(undefined);
          return;
        }
        const scale = Math.min(1, MAX_CANVAS_EDGE / Math.max(naturalW, naturalH));
        const targetW = Math.max(1, Math.round(naturalW * scale));
        const targetH = Math.max(1, Math.round(naturalH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        const commaIdx = dataUrl.indexOf(',');
        if (commaIdx < 0) {
          resolve(undefined);
          return;
        }
        resolve({ mimeType: 'image/jpeg', data: dataUrl.slice(commaIdx + 1) });
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timeout);
      resolve(undefined);
    };
    img.src = url;
  });
}

async function captureVideoFrameSample(url: string): Promise<MediaInlineSample | undefined> {
  if (typeof document === 'undefined') return undefined;
  return new Promise<MediaInlineSample | undefined>((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (sample?: MediaInlineSample) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      video.pause();
      video.removeAttribute('src');
      video.load();
      resolve(sample);
    };

    const timeout = window.setTimeout(() => finish(undefined), 4500);

    const captureCurrentFrame = () => {
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) {
          finish(undefined);
          return;
        }
        const scale = Math.min(1, MAX_CANVAS_EDGE / Math.max(vw, vh));
        const targetW = Math.max(1, Math.round(vw * scale));
        const targetH = Math.max(1, Math.round(vh * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(undefined);
          return;
        }
        ctx.drawImage(video, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        const commaIdx = dataUrl.indexOf(',');
        finish(
          commaIdx >= 0
            ? { mimeType: 'image/jpeg', data: dataUrl.slice(commaIdx + 1) }
            : undefined
        );
      } catch {
        finish(undefined);
      }
    };

    video.onloadeddata = () => {
      const targetTime =
        Number.isFinite(video.duration) && video.duration > 0.5
          ? Math.min(1.5, video.duration * 0.2)
          : 0;
      if (targetTime > 0.05) {
        video.onseeked = captureCurrentFrame;
        try {
          video.currentTime = targetTime;
        } catch {
          captureCurrentFrame();
        }
      } else {
        captureCurrentFrame();
      }
    };

    video.onerror = () => finish(undefined);
    video.src = url;
  });
}

/**
 * Best-effort extraction of an inline visual/audio sample to send to Gemini.
 * Prefers local upload File bytes when available, then Drive media/thumbnail.
 * Gracefully returns undefined if bytes are unavailable or too large (metadata-only fallback).
 */
export async function extractMediaInlineSample(
  file: DriveFile,
  localFile?: Blob
): Promise<MediaInlineSample | undefined> {
  const effectiveMime = getEffectiveMimeType(file).toLowerCase();
  const kind = getMediaKind(effectiveMime);
  if (!kind) return undefined;

  if (localFile) {
    if (kind === 'image') {
      const objectUrl = URL.createObjectURL(localFile);
      try {
        const resized = await encodeImageUrlToJpegSample(objectUrl);
        if (resized) return resized;
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
      if (localFile.size <= MAX_AUDIO_SAMPLE_BYTES) {
        const mime = localFile.type || effectiveMime;
        if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime)) {
          return { mimeType: mime, data: await blobToBase64(localFile) };
        }
      }
      return undefined;
    }

    if (kind === 'video') {
      const objectUrl = URL.createObjectURL(localFile);
      try {
        return await captureVideoFrameSample(objectUrl);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    }

    if (kind === 'audio') {
      const mime = (localFile.type || effectiveMime).toLowerCase();
      if (localFile.size <= MAX_AUDIO_SAMPLE_BYTES && ALLOWED_AUDIO_MIMES.has(mime)) {
        return { mimeType: mime, data: await blobToBase64(localFile) };
      }
      return undefined;
    }
  }

  // If no local file, try Drive thumbnail or media blob for reasonably sized files
  const sizeBytes = Number(file.size || 0);
  if (kind === 'image' && sizeBytes > 0 && sizeBytes <= 10 * 1024 * 1024) {
    try {
      const blobUrl = await fetchMediaBlobUrl(file);
      const resized = await encodeImageUrlToJpegSample(blobUrl);
      if (resized) return resized;
    } catch {
      // Fall back to thumbnail or metadata
    }
  }

  if (kind === 'video' && sizeBytes > 0 && sizeBytes <= 20 * 1024 * 1024) {
    try {
      const blobUrl = await fetchMediaBlobUrl(file);
      const frame = await captureVideoFrameSample(blobUrl);
      if (frame) return frame;
    } catch {
      // Fall back to thumbnail or metadata
    }
  }

  if (kind === 'audio' && sizeBytes > 0 && sizeBytes <= MAX_AUDIO_SAMPLE_BYTES) {
    try {
      const blobUrl = await fetchMediaBlobUrl(file);
      const res = await fetch(blobUrl);
      if (res.ok) {
        const blob = await res.blob();
        const mime = (blob.type || effectiveMime).toLowerCase();
        if (blob.size <= MAX_AUDIO_SAMPLE_BYTES && ALLOWED_AUDIO_MIMES.has(mime)) {
          return { mimeType: mime, data: await blobToBase64(blob) };
        }
      }
    } catch {
      // Fall back to metadata
    }
  }

  return undefined;
}

export function buildAnalyzeMediaRequest(
  file: DriveFile,
  existingLabels: FolderLabel[],
  inlineData?: MediaInlineSample
): AnalyzeMediaRequest | null {
  const mimeType = getEffectiveMimeType(file);
  const mediaKind = getMediaKind(mimeType);
  if (!mediaKind) return null;

  const sizeNum = Number(file.size);
  const durationMillis = Number(file.videoMediaMetadata?.durationMillis);
  const width =
    file.videoMediaMetadata?.width ?? file.imageMediaMetadata?.width;
  const height =
    file.videoMediaMetadata?.height ?? file.imageMediaMetadata?.height;

  return {
    fileId: getEffectiveFileId(file),
    fileName: file.name,
    mimeType,
    mediaKind,
    sizeBytes: Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : undefined,
    width: typeof width === 'number' && width > 0 ? width : undefined,
    height: typeof height === 'number' && height > 0 ? height : undefined,
    durationSec:
      Number.isFinite(durationMillis) && durationMillis > 0
        ? Number((durationMillis / 1000).toFixed(1))
        : undefined,
    existingLabels: existingLabels.map((l) => l.name),
    inlineData,
  };
}

export async function analyzeMediaWithGemini(
  request: AnalyzeMediaRequest,
  signal?: AbortSignal
): Promise<AnalyzeMediaResponse> {
  let response: Response;
  try {
    let authHeaders: Record<string, string> = {};
    try {
      const { getAuthHeaders } = await import('./auth');
      authHeaders = await getAuthHeaders();
    } catch {
      authHeaders = {};
    }
    response = await fetch('/api/gemini/analyze-media', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify(request),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new MediaAiError(
      'Unable to reach the Gemini analysis service. Check your connection and try again.',
      0
    );
  }

  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const message =
      (payload && typeof payload.error === 'string' && payload.error) ||
      `Gemini analysis failed (HTTP ${response.status}).`;
    throw new MediaAiError(message, response.status);
  }

  if (!payload || typeof payload.summary !== 'string' || !Array.isArray(payload.tags)) {
    throw new MediaAiError('Invalid analysis payload returned by server.', 502);
  }

  return {
    fileId:
      typeof payload.fileId === 'string' && payload.fileId
        ? payload.fileId
        : request.fileId,
    summary: payload.summary,
    tags: dedupeNormalizedStrings(
      payload.tags.filter((t): t is string => typeof t === 'string'),
      normalizeAiTag
    ),
    suggestedLabels: Array.isArray(payload.suggestedLabels)
      ? dedupeNormalizedStrings(
          payload.suggestedLabels.filter((l): l is string => typeof l === 'string'),
          normalizeSuggestedLabel
        )
      : [],
    category: typeof payload.category === 'string' ? payload.category : undefined,
    mood: typeof payload.mood === 'string' ? payload.mood : undefined,
    analyzedAt:
      typeof payload.analyzedAt === 'number' ? payload.analyzedAt : Date.now(),
    model: typeof payload.model === 'string' ? payload.model : 'gemini-4-hydrogen',
    usedMediaSample: Boolean(payload.usedMediaSample),
  };
}
