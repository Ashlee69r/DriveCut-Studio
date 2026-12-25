import {
  AspectRatioOption,
  DriveFile,
  MotionPreset,
  OverlayAnimationPreset,
  OverlayStylePreset,
  RenderPresetId,
  TimelineClip,
  TransitionType,
  VideoFilterPreset,
  WatermarkConfig,
} from '../types/drive';
import { getSafeExternalUrl } from './format';
import { normalizeWatermarkConfig } from './studioTemplates';
import {
  clampBitrateMbps,
  clampDimension,
  clampFps,
  RENDER_CODECS,
  RenderCodecId,
} from './renderProfiles';
import {
  clampTimelineZoom,
  DEFAULT_STUDIO_COMPOSITION,
  StudioCompositionState,
} from './timelineHistory';
import { RENDER_PRESETS } from './videoPresets';
import {
  clampFilterBrightness,
  clampFilterContrast,
  DEFAULT_CLIP_FILTER,
  VIDEO_FILTER_PRESETS,
} from './webglFilters';

export const STUDIO_AUTOSAVE_DB_NAME = 'drivecut_studio_projects_v1';
export const STUDIO_AUTOSAVE_DB_VERSION = 1;
export const STUDIO_AUTOSAVE_STORE = 'timelineProjects';
export const STUDIO_AUTOSAVE_SCHEMA_VERSION = 1;

/** Periodic interval (ms) for persisting pending Video Studio timeline edits. */
export const STUDIO_AUTOSAVE_INTERVAL_MS = 10_000;
/** Debounce delay (ms) after timeline or composition edits before writing to IndexedDB. */
export const STUDIO_AUTOSAVE_DEBOUNCE_MS = 1_000;

export type StudioAutosaveStatus =
  | 'idle'
  | 'dirty'
  | 'saving'
  | 'saved'
  | 'restored'
  | 'error';

export interface VideoStudioRenderSettingsSnapshot {
  renderPreset: RenderPresetId;
  customWidth: number;
  customHeight: number;
  bitrateMbps: number;
  fps: number;
  codec: RenderCodecId;
  exportFormat: 'webm' | 'mp4';
  activeProfileId: string;
}

export interface VideoStudioAutosaveDraft {
  clips: TimelineClip[];
  composition: StudioCompositionState;
  bgAudioFile: DriveFile | null;
  selectedClipId: string | null;
  playheadSec: number;
  timelineZoom: number;
  renderSettings: VideoStudioRenderSettingsSnapshot;
  audioDuckingEnabled?: boolean;
  audioDuckingLevel?: number;
  watermark?: WatermarkConfig;
  activeProjectName?: string;
}

export interface VideoStudioAutosaveRecord extends VideoStudioAutosaveDraft {
  userKey: string;
  schemaVersion: number;
  savedAt: number;
}

const VALID_ASPECT_RATIOS = new Set<AspectRatioOption>(['16:9', '9:16', '1:1']);
const VALID_MOTIONS = new Set<MotionPreset>([
  'static',
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
]);
const VALID_TRANSITIONS = new Set<TransitionType>([
  'cut',
  'crossfade',
  'fade-black',
  'fade-white',
  'slide-left',
  'slide-right',
  'slide-up',
  'slide-down',
  'wipe-left',
  'wipe-right',
]);
const VALID_OVERLAY_POSITIONS = new Set<TimelineClip['overlayPosition']>([
  'center',
  'lower-third',
  'top',
]);
const VALID_OVERLAY_STYLES = new Set<OverlayStylePreset>([
  'clean',
  'headline',
  'lower-third-card',
  'chapter-badge',
]);
const VALID_OVERLAY_ANIMATIONS = new Set<OverlayAnimationPreset>([
  'none',
  'fade',
  'slide-up',
]);
const VALID_FILTER_PRESETS = new Set<VideoFilterPreset>(
  VIDEO_FILTER_PRESETS.map((p) => p.id)
);
const VALID_RENDER_PRESETS = new Set<RenderPresetId>(
  Object.keys(RENDER_PRESETS) as RenderPresetId[]
);
const VALID_RENDER_CODECS = new Set<RenderCodecId>(
  Object.keys(RENDER_CODECS) as RenderCodecId[]
);

const DEFAULT_RENDER_SETTINGS: VideoStudioRenderSettingsSnapshot = {
  renderPreset: '720p-web',
  customWidth: 1280,
  customHeight: 720,
  bitrateMbps: 4,
  fps: 30,
  codec: 'auto',
  exportFormat: 'webm',
  activeProfileId: '',
};

let dbPromise: Promise<IDBDatabase | null> | null = null;
const memoryFallback = new Map<string, VideoStudioAutosaveRecord>();

function normalizeUserKey(userKey?: string): string {
  const trimmed = (userKey || '').trim();
  return trimmed || 'default';
}

function isIndexedDbSupported(): boolean {
  return (
    typeof globalThis !== 'undefined' &&
    typeof globalThis.indexedDB !== 'undefined' &&
    globalThis.indexedDB !== null
  );
}

async function openAutosaveDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbSupported()) {
    return null;
  }
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = globalThis.indexedDB.open(
        STUDIO_AUTOSAVE_DB_NAME,
        STUDIO_AUTOSAVE_DB_VERSION
      );

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STUDIO_AUTOSAVE_STORE)) {
          db.createObjectStore(STUDIO_AUTOSAVE_STORE, { keyPath: 'userKey' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function idbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function idbTransactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export function sanitizeAutosavedDriveFile(raw: unknown): DriveFile | null {
  return sanitizeDriveFile(raw);
}

function sanitizeDriveFile(raw: unknown): DriveFile | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<DriveFile>;
  if (
    typeof candidate.id !== 'string' ||
    !candidate.id.trim() ||
    typeof candidate.name !== 'string' ||
    !candidate.name.trim() ||
    typeof candidate.mimeType !== 'string' ||
    !candidate.mimeType.trim()
  ) {
    return null;
  }

  const sanitized: DriveFile = {
    id: candidate.id,
    name: candidate.name,
    mimeType: candidate.mimeType,
  };

  if (typeof candidate.size === 'string') sanitized.size = candidate.size;
  if (typeof candidate.modifiedTime === 'string') {
    sanitized.modifiedTime = candidate.modifiedTime;
  }
  if (typeof candidate.createdTime === 'string') {
    sanitized.createdTime = candidate.createdTime;
  }
  if (Array.isArray(candidate.parents)) {
    sanitized.parents = candidate.parents.filter((p): p is string => typeof p === 'string');
  }
  if (typeof candidate.shared === 'boolean') sanitized.shared = candidate.shared;
  const safeThumb = getSafeExternalUrl(candidate.thumbnailLink);
  if (safeThumb) sanitized.thumbnailLink = safeThumb;
  const safeIcon = getSafeExternalUrl(candidate.iconLink);
  if (safeIcon) sanitized.iconLink = safeIcon;
  const safeWebView = getSafeExternalUrl(candidate.webViewLink);
  if (safeWebView) sanitized.webViewLink = safeWebView;
  if (typeof candidate.starred === 'boolean') sanitized.starred = candidate.starred;
  if (typeof candidate.trashed === 'boolean') sanitized.trashed = candidate.trashed;
  if (typeof candidate.driveId === 'string') sanitized.driveId = candidate.driveId;
  if (typeof candidate.md5Checksum === 'string') {
    sanitized.md5Checksum = candidate.md5Checksum;
  }
  if (typeof candidate.sha256Checksum === 'string') {
    sanitized.sha256Checksum = candidate.sha256Checksum;
  }
  if (
    candidate.shortcutDetails &&
    typeof candidate.shortcutDetails.targetId === 'string' &&
    typeof candidate.shortcutDetails.targetMimeType === 'string'
  ) {
    sanitized.shortcutDetails = {
      targetId: candidate.shortcutDetails.targetId,
      targetMimeType: candidate.shortcutDetails.targetMimeType,
    };
  }
  if (candidate.videoMediaMetadata && typeof candidate.videoMediaMetadata === 'object') {
    sanitized.videoMediaMetadata = {
      width:
        typeof candidate.videoMediaMetadata.width === 'number'
          ? candidate.videoMediaMetadata.width
          : undefined,
      height:
        typeof candidate.videoMediaMetadata.height === 'number'
          ? candidate.videoMediaMetadata.height
          : undefined,
      durationMillis:
        typeof candidate.videoMediaMetadata.durationMillis === 'string'
          ? candidate.videoMediaMetadata.durationMillis
          : undefined,
    };
  }
  if (candidate.imageMediaMetadata && typeof candidate.imageMediaMetadata === 'object') {
    sanitized.imageMediaMetadata = {
      width:
        typeof candidate.imageMediaMetadata.width === 'number'
          ? candidate.imageMediaMetadata.width
          : undefined,
      height:
        typeof candidate.imageMediaMetadata.height === 'number'
          ? candidate.imageMediaMetadata.height
          : undefined,
    };
  }
  if (candidate.capabilities && typeof candidate.capabilities === 'object') {
    sanitized.capabilities = { ...candidate.capabilities };
  }

  return sanitized;
}

export function sanitizeAutosavedClip(raw: unknown): TimelineClip | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<TimelineClip>;
  const file = sanitizeDriveFile(candidate.file);
  if (!file) return null;

  const id =
    typeof candidate.id === 'string' && candidate.id.trim()
      ? candidate.id
      : `${file.id}-restored`;
  const assetId =
    typeof candidate.assetId === 'string' && candidate.assetId.trim()
      ? candidate.assetId
      : file.shortcutDetails?.targetId || file.id;
  const mediaKind =
    candidate.mediaKind === 'video' || candidate.mediaKind === 'image'
      ? candidate.mediaKind
      : file.mimeType.startsWith('video/')
        ? 'video'
        : 'image';

  const rawDuration =
    typeof candidate.durationSec === 'number' && Number.isFinite(candidate.durationSec)
      ? candidate.durationSec
      : 4;
  const durationSec = Number(Math.min(300, Math.max(0.5, rawDuration)).toFixed(2));

  const rawSourceStart =
    typeof candidate.sourceStartSec === 'number' &&
    Number.isFinite(candidate.sourceStartSec)
      ? candidate.sourceStartSec
      : 0;
  const sourceStartSec = Number(Math.max(0, rawSourceStart).toFixed(2));

  const rawSourceDur =
    typeof candidate.sourceDurationSec === 'number' &&
    Number.isFinite(candidate.sourceDurationSec)
      ? candidate.sourceDurationSec
      : durationSec;
  const sourceDurationSec = Number(
    Math.max(durationSec, Math.max(0.5, rawSourceDur)).toFixed(2)
  );

  const motion: MotionPreset =
    typeof candidate.motion === 'string' &&
    VALID_MOTIONS.has(candidate.motion as MotionPreset)
      ? (candidate.motion as MotionPreset)
      : mediaKind === 'image'
        ? 'zoom-in'
        : 'static';

  const transition: TransitionType =
    typeof candidate.transition === 'string' &&
    VALID_TRANSITIONS.has(candidate.transition as TransitionType)
      ? (candidate.transition as TransitionType)
      : 'crossfade';

  const overlayPosition: TimelineClip['overlayPosition'] =
    typeof candidate.overlayPosition === 'string' &&
    VALID_OVERLAY_POSITIONS.has(candidate.overlayPosition as TimelineClip['overlayPosition'])
      ? (candidate.overlayPosition as TimelineClip['overlayPosition'])
      : 'lower-third';

  const filterPreset: VideoFilterPreset =
    typeof candidate.filterPreset === 'string' &&
    VALID_FILTER_PRESETS.has(candidate.filterPreset as VideoFilterPreset)
      ? (candidate.filterPreset as VideoFilterPreset)
      : DEFAULT_CLIP_FILTER.preset;

  const rawPlaybackRate =
    typeof candidate.playbackRate === 'number' && Number.isFinite(candidate.playbackRate)
      ? candidate.playbackRate
      : undefined;
  const playbackRate =
    rawPlaybackRate !== undefined
      ? Number(Math.min(2, Math.max(0.5, rawPlaybackRate)).toFixed(2))
      : undefined;

  const sanitizedClip: TimelineClip = {
    id,
    assetId,
    file,
    mediaKind,
    durationSec,
    sourceStartSec,
    sourceDurationSec,
    motion,
    transition,
    overlayText:
      typeof candidate.overlayText === 'string'
        ? candidate.overlayText.slice(0, 240)
        : '',
    overlayPosition,
    muted: Boolean(candidate.muted),
    filterPreset,
    contrast: clampFilterContrast(
      typeof candidate.contrast === 'number'
        ? candidate.contrast
        : DEFAULT_CLIP_FILTER.contrast
    ),
    brightness: clampFilterBrightness(
      typeof candidate.brightness === 'number'
        ? candidate.brightness
        : DEFAULT_CLIP_FILTER.brightness
    ),
  };

  if (
    typeof candidate.transitionDurationSec === 'number' &&
    Number.isFinite(candidate.transitionDurationSec)
  ) {
    sanitizedClip.transitionDurationSec = Number(
      Math.min(2.0, Math.max(0.15, candidate.transitionDurationSec)).toFixed(2)
    );
  }

  if (
    typeof candidate.overlayStyle === 'string' &&
    VALID_OVERLAY_STYLES.has(candidate.overlayStyle as OverlayStylePreset)
  ) {
    sanitizedClip.overlayStyle = candidate.overlayStyle as OverlayStylePreset;
  }

  if (
    typeof candidate.overlayAnimation === 'string' &&
    VALID_OVERLAY_ANIMATIONS.has(candidate.overlayAnimation as OverlayAnimationPreset)
  ) {
    sanitizedClip.overlayAnimation = candidate.overlayAnimation as OverlayAnimationPreset;
  }

  if (
    typeof candidate.overlayStartOffsetSec === 'number' &&
    Number.isFinite(candidate.overlayStartOffsetSec)
  ) {
    sanitizedClip.overlayStartOffsetSec = Number(
      Math.max(0, Math.min(durationSec - 0.2, candidate.overlayStartOffsetSec)).toFixed(2)
    );
  }

  if (
    typeof candidate.overlayDurationSec === 'number' &&
    Number.isFinite(candidate.overlayDurationSec)
  ) {
    const startOff = sanitizedClip.overlayStartOffsetSec ?? 0;
    const maxOverlayDur = Math.max(0.2, durationSec - startOff);
    sanitizedClip.overlayDurationSec = Number(
      Math.max(0.2, Math.min(maxOverlayDur, candidate.overlayDurationSec)).toFixed(2)
    );
  }

  if (playbackRate !== undefined && playbackRate !== 1) {
    sanitizedClip.playbackRate = playbackRate;
  } else if (rawPlaybackRate !== undefined) {
    sanitizedClip.playbackRate = 1;
  }

  return sanitizedClip;
}

export function sanitizeAutosavedDraft(
  raw: unknown
): VideoStudioAutosaveDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<VideoStudioAutosaveDraft>;

  const rawClips = Array.isArray(candidate.clips) ? candidate.clips : [];
  const seenClipIds = new Set<string>();
  const clips: TimelineClip[] = [];
  for (const item of rawClips) {
    const clean = sanitizeAutosavedClip(item);
    if (!clean) continue;
    let uniqueId = clean.id;
    let suffix = 1;
    while (seenClipIds.has(uniqueId)) {
      uniqueId = `${clean.id}-${suffix}`;
      suffix += 1;
    }
    seenClipIds.add(uniqueId);
    clips.push(uniqueId === clean.id ? clean : { ...clean, id: uniqueId });
  }

  const rawComp =
    candidate.composition && typeof candidate.composition === 'object'
      ? (candidate.composition as Partial<StudioCompositionState>)
      : {};

  const aspectRatio: AspectRatioOption =
    typeof rawComp.aspectRatio === 'string' &&
    VALID_ASPECT_RATIOS.has(rawComp.aspectRatio as AspectRatioOption)
      ? (rawComp.aspectRatio as AspectRatioOption)
      : DEFAULT_STUDIO_COMPOSITION.aspectRatio;

  const bgAudioFileId =
    typeof rawComp.bgAudioFileId === 'string' ? rawComp.bgAudioFileId.trim() : '';

  const rawVolume =
    typeof rawComp.bgAudioVolume === 'number' && Number.isFinite(rawComp.bgAudioVolume)
      ? rawComp.bgAudioVolume
      : DEFAULT_STUDIO_COMPOSITION.bgAudioVolume;
  const bgAudioVolume = Number(Math.min(1, Math.max(0, rawVolume)).toFixed(2));

  const parsedBgAudioFile = sanitizeDriveFile(candidate.bgAudioFile);
  const bgAudioFile =
    bgAudioFileId && parsedBgAudioFile && parsedBgAudioFile.id === bgAudioFileId
      ? parsedBgAudioFile
      : null;

  const totalDurationSec = clips.reduce((sum, clip) => sum + clip.durationSec, 0);
  const rawPlayhead =
    typeof candidate.playheadSec === 'number' && Number.isFinite(candidate.playheadSec)
      ? candidate.playheadSec
      : 0;
  const playheadSec =
    totalDurationSec > 0
      ? Number(Math.min(totalDurationSec, Math.max(0, rawPlayhead)).toFixed(2))
      : 0;

  const selectedClipId =
    typeof candidate.selectedClipId === 'string' &&
    clips.some((clip) => clip.id === candidate.selectedClipId)
      ? candidate.selectedClipId
      : clips[0]?.id ?? null;

  const timelineZoom = clampTimelineZoom(
    typeof candidate.timelineZoom === 'number' ? candidate.timelineZoom : 100
  );

  const rawRender =
    candidate.renderSettings && typeof candidate.renderSettings === 'object'
      ? (candidate.renderSettings as Partial<VideoStudioRenderSettingsSnapshot>)
      : {};

  const renderPreset: RenderPresetId =
    typeof rawRender.renderPreset === 'string' &&
    VALID_RENDER_PRESETS.has(rawRender.renderPreset as RenderPresetId)
      ? (rawRender.renderPreset as RenderPresetId)
      : DEFAULT_RENDER_SETTINGS.renderPreset;

  const codec: RenderCodecId =
    typeof rawRender.codec === 'string' &&
    VALID_RENDER_CODECS.has(rawRender.codec as RenderCodecId)
      ? (rawRender.codec as RenderCodecId)
      : DEFAULT_RENDER_SETTINGS.codec;

  const exportFormat: 'webm' | 'mp4' =
    rawRender.exportFormat === 'mp4' ? 'mp4' : 'webm';

  const renderSettings: VideoStudioRenderSettingsSnapshot = {
    renderPreset,
    customWidth: clampDimension(
      typeof rawRender.customWidth === 'number'
        ? rawRender.customWidth
        : DEFAULT_RENDER_SETTINGS.customWidth,
      DEFAULT_RENDER_SETTINGS.customWidth
    ),
    customHeight: clampDimension(
      typeof rawRender.customHeight === 'number'
        ? rawRender.customHeight
        : DEFAULT_RENDER_SETTINGS.customHeight,
      DEFAULT_RENDER_SETTINGS.customHeight
    ),
    bitrateMbps: clampBitrateMbps(
      typeof rawRender.bitrateMbps === 'number'
        ? rawRender.bitrateMbps
        : DEFAULT_RENDER_SETTINGS.bitrateMbps,
      DEFAULT_RENDER_SETTINGS.bitrateMbps
    ),
    fps: clampFps(
      typeof rawRender.fps === 'number'
        ? rawRender.fps
        : DEFAULT_RENDER_SETTINGS.fps,
      DEFAULT_RENDER_SETTINGS.fps
    ),
    codec,
    exportFormat,
    activeProfileId:
      typeof rawRender.activeProfileId === 'string'
        ? rawRender.activeProfileId
        : '',
  };

  const result: VideoStudioAutosaveDraft = {
    clips,
    composition: {
      aspectRatio,
      bgAudioFileId,
      bgAudioVolume,
    },
    bgAudioFile,
    selectedClipId,
    playheadSec,
    timelineZoom,
    renderSettings,
  };

  if (typeof candidate.audioDuckingEnabled === 'boolean') {
    result.audioDuckingEnabled = candidate.audioDuckingEnabled;
  }
  if (
    typeof candidate.audioDuckingLevel === 'number' &&
    Number.isFinite(candidate.audioDuckingLevel)
  ) {
    result.audioDuckingLevel = Number(
      Math.min(0.8, Math.max(0.05, candidate.audioDuckingLevel)).toFixed(2)
    );
  }
  if (candidate.watermark && typeof candidate.watermark === 'object') {
    result.watermark = normalizeWatermarkConfig(candidate.watermark);
  }
  if (typeof candidate.activeProjectName === 'string' && candidate.activeProjectName.trim()) {
    result.activeProjectName = candidate.activeProjectName.trim().slice(0, 80);
  }

  return result;
}

export function sanitizeAutosavedRecord(
  raw: unknown
): VideoStudioAutosaveRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<VideoStudioAutosaveRecord>;
  if (typeof candidate.userKey !== 'string' || !candidate.userKey.trim()) {
    return null;
  }
  const draft = sanitizeAutosavedDraft(candidate);
  if (!draft) return null;
  const savedAt =
    typeof candidate.savedAt === 'number' &&
    Number.isFinite(candidate.savedAt) &&
    candidate.savedAt > 0
      ? candidate.savedAt
      : Date.now();
  return {
    ...draft,
    userKey: normalizeUserKey(candidate.userKey),
    schemaVersion:
      typeof candidate.schemaVersion === 'number'
        ? candidate.schemaVersion
        : STUDIO_AUTOSAVE_SCHEMA_VERSION,
    savedAt,
  };
}

export function hasAutosavableStudioContent(
  draft: Pick<VideoStudioAutosaveDraft, 'clips' | 'composition'>
): boolean {
  return (
    draft.clips.length > 0 ||
    Boolean(draft.composition.bgAudioFileId && draft.composition.bgAudioFileId.trim())
  );
}

/**
 * Deterministic project fingerprint used for dirty detection.
 * Intentionally excludes `savedAt` and `playheadSec` so live playback ticks
 * do not trigger continuous IndexedDB writes while real edits always do.
 */
export function buildStudioAutosaveFingerprint(
  draft: VideoStudioAutosaveDraft
): string {
  const sanitized = sanitizeAutosavedDraft(draft);
  if (!sanitized) return '';
  return JSON.stringify({
    clips: sanitized.clips,
    composition: sanitized.composition,
    bgAudioFileIdRef: sanitized.bgAudioFile?.id ?? null,
    selectedClipId: sanitized.selectedClipId,
    timelineZoom: sanitized.timelineZoom,
    renderSettings: sanitized.renderSettings,
    audioDuckingEnabled: sanitized.audioDuckingEnabled ?? false,
    audioDuckingLevel: sanitized.audioDuckingLevel ?? 0.25,
    watermark: sanitized.watermark ?? null,
    activeProjectName: sanitized.activeProjectName ?? '',
  });
}

export function formatAutosaveTimestamp(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return '';
  const date = new Date(timestampMs);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export async function saveStudioAutosave(
  userKey: string | undefined,
  draft: VideoStudioAutosaveDraft,
  savedAt = Date.now()
): Promise<VideoStudioAutosaveRecord> {
  const key = normalizeUserKey(userKey);
  const sanitized = sanitizeAutosavedDraft(draft);
  if (!sanitized) {
    throw new Error('Invalid Video Studio project snapshot.');
  }

  const record: VideoStudioAutosaveRecord = {
    ...sanitized,
    userKey: key,
    schemaVersion: STUDIO_AUTOSAVE_SCHEMA_VERSION,
    savedAt,
  };

  memoryFallback.set(key, record);

  const db = await openAutosaveDatabase();
  if (!db) {
    return record;
  }

  try {
    const tx = db.transaction(STUDIO_AUTOSAVE_STORE, 'readwrite');
    tx.objectStore(STUDIO_AUTOSAVE_STORE).put(record);
    await idbTransactionDone(tx);
  } catch {
    // Keep memory fallback intact if IndexedDB quota or private-mode error occurs
  }

  return record;
}

export async function loadStudioAutosave(
  userKey: string | undefined
): Promise<VideoStudioAutosaveRecord | null> {
  const key = normalizeUserKey(userKey);
  const db = await openAutosaveDatabase();

  if (db) {
    try {
      const tx = db.transaction(STUDIO_AUTOSAVE_STORE, 'readonly');
      const raw = await idbRequest<unknown>(
        tx.objectStore(STUDIO_AUTOSAVE_STORE).get(key)
      );
      if (raw) {
        const sanitized = sanitizeAutosavedRecord(raw);
        if (sanitized && hasAutosavableStudioContent(sanitized)) {
          memoryFallback.set(key, sanitized);
          return sanitized;
        }
        return null;
      }
      return null;
    } catch {
      // Fall through to memory fallback
    }
  }

  const fallback = memoryFallback.get(key);
  if (!fallback) return null;
  const sanitized = sanitizeAutosavedRecord(fallback);
  return sanitized && hasAutosavableStudioContent(sanitized) ? sanitized : null;
}

export async function deleteStudioAutosave(
  userKey: string | undefined
): Promise<void> {
  const key = normalizeUserKey(userKey);
  memoryFallback.delete(key);

  const db = await openAutosaveDatabase();
  if (!db) return;

  try {
    const tx = db.transaction(STUDIO_AUTOSAVE_STORE, 'readwrite');
    tx.objectStore(STUDIO_AUTOSAVE_STORE).delete(key);
    await idbTransactionDone(tx);
  } catch {
    // Ignore cleanup errors when storage is unavailable
  }
}

export function resetStudioAutosaveForTests(): void {
  memoryFallback.clear();
  if (dbPromise) {
    dbPromise
      .then((db) => db?.close())
      .catch(() => {});
    dbPromise = null;
  }
}
