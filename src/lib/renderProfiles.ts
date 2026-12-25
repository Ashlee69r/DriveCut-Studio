import { AspectRatioOption } from '../types/drive';

export type RenderCodecId = 'auto' | 'vp9' | 'vp8' | 'h264';

export interface RenderCodecOption {
  id: RenderCodecId;
  label: string;
  shortLabel: string;
  mimeCandidates: string[];
}

export const RENDER_CODECS: Record<RenderCodecId, RenderCodecOption> = {
  auto: {
    id: 'auto',
    label: 'Auto (Best Supported)',
    shortLabel: 'Auto',
    mimeCandidates: [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
  },
  vp9: {
    id: 'vp9',
    label: 'VP9 (.webm)',
    shortLabel: 'VP9',
    mimeCandidates: [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp9',
      'video/webm',
    ],
  },
  vp8: {
    id: 'vp8',
    label: 'VP8 (.webm)',
    shortLabel: 'VP8',
    mimeCandidates: [
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
  },
  h264: {
    id: 'h264',
    label: 'H.264 (.webm)',
    shortLabel: 'H.264',
    mimeCandidates: [
      'video/webm;codecs=h264,opus',
      'video/webm;codecs=h264',
      'video/webm',
    ],
  },
};

export type ExportContainerFormat = 'webm' | 'mp4';

export interface RenderProfile {
  id: string;
  name: string;
  aspectRatio: AspectRatioOption;
  width: number;
  height: number;
  bitrateMbps: number;
  fps: number;
  codec: RenderCodecId;
  exportFormat?: ExportContainerFormat;
  isDefault?: boolean;
  updatedAt: number;
}

export interface UpsertRenderProfileInput {
  id?: string;
  name: string;
  aspectRatio: AspectRatioOption;
  width: number;
  height: number;
  bitrateMbps: number;
  fps: number;
  codec: RenderCodecId;
  exportFormat?: ExportContainerFormat;
  isDefault?: boolean;
}

const MAX_RENDER_PROFILES = 25;

function getStorageKey(userKey: string): string {
  return `drivecut_render_profiles_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function clampDimension(value: number, fallback = 1280): number {
  if (!Number.isFinite(value)) return fallback;
  const clamped = Math.min(3840, Math.max(160, Math.round(value)));
  // Keep even pixel dimensions for clean video encoder compatibility
  return clamped % 2 === 0 ? clamped : clamped + 1;
}

export function clampBitrateMbps(value: number, fallback = 4): number {
  if (!Number.isFinite(value)) return fallback;
  return Number(Math.min(50, Math.max(0.25, value)).toFixed(2));
}

export function clampFps(value: number, fallback = 30): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(60, Math.max(12, Math.round(value)));
}

export interface QuickResolutionPreset {
  id: string;
  label: string;
  width: number;
  height: number;
  aspectRatio: AspectRatioOption;
}

export const QUICK_RESOLUTION_PRESETS: QuickResolutionPreset[] = [
  { id: '4k-uhd', label: '4K UHD', width: 3840, height: 2160, aspectRatio: '16:9' },
  { id: '1440p-qhd', label: '1440p QHD', width: 2560, height: 1440, aspectRatio: '16:9' },
  { id: '1080p-fhd', label: '1080p FHD', width: 1920, height: 1080, aspectRatio: '16:9' },
  { id: '1080p-vertical', label: '1080p Vertical', width: 1080, height: 1920, aspectRatio: '9:16' },
  { id: '1080p-square', label: '1080p Square', width: 1080, height: 1080, aspectRatio: '1:1' },
];

export function inferAspectRatioFromDimensions(
  width: number,
  height: number
): AspectRatioOption {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return '16:9';
  }
  if (width === height) return '1:1';
  return height > width ? '9:16' : '16:9';
}

export function validateRenderProfileDraft(input: {
  name: string;
  width: number;
  height: number;
  bitrateMbps: number;
  fps: number;
}): string | null {
  if (!input.name.trim()) {
    return 'Enter a preset name (e.g., "YouTube 1440p60").';
  }
  if (!Number.isFinite(input.width) || input.width < 160 || input.width > 3840) {
    return 'Width must be between 160 and 3840 px.';
  }
  if (!Number.isFinite(input.height) || input.height < 160 || input.height > 3840) {
    return 'Height must be between 160 and 3840 px.';
  }
  if (
    !Number.isFinite(input.bitrateMbps) ||
    input.bitrateMbps < 0.25 ||
    input.bitrateMbps > 50
  ) {
    return 'Bitrate must be between 0.25 and 50 Mbps.';
  }
  if (!Number.isFinite(input.fps) || input.fps < 12 || input.fps > 60) {
    return 'Frame rate must be between 12 and 60 fps.';
  }
  return null;
}

export function formatRenderProfileSummary(profile: RenderProfile): string {
  const formatLabel = profile.exportFormat === 'mp4' ? 'MP4' : 'WebM';
  const codecLabel = RENDER_CODECS[profile.codec]?.shortLabel || 'Auto';
  return `${profile.width}×${profile.height} · ${profile.bitrateMbps} Mbps · ${profile.fps} fps · ${formatLabel} (${codecLabel})`;
}

function isValidAspectRatio(value: unknown): value is AspectRatioOption {
  return value === '16:9' || value === '9:16' || value === '1:1';
}

function isValidCodec(value: unknown): value is RenderCodecId {
  return value === 'auto' || value === 'vp9' || value === 'vp8' || value === 'h264';
}

function isValidExportFormat(value: unknown): value is ExportContainerFormat {
  return value === 'webm' || value === 'mp4';
}

export function resolveRecorderMimeType(
  codec: RenderCodecId,
  isTypeSupported?: (mime: string) => boolean
): string {
  const checker =
    isTypeSupported ||
    (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function'
      ? (mime: string) => MediaRecorder.isTypeSupported(mime)
      : () => false);

  const candidates = RENDER_CODECS[codec]?.mimeCandidates || RENDER_CODECS.auto.mimeCandidates;
  for (const candidate of candidates) {
    if (checker(candidate)) {
      return candidate;
    }
  }
  return 'video/webm';
}

export function estimateExportBytesForBitrate(
  durationSec: number,
  bitrateBps: number
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  if (!Number.isFinite(bitrateBps) || bitrateBps <= 0) return 0;
  return Math.round((bitrateBps / 8) * durationSec);
}

export function loadRenderProfiles(userKey: string): RenderProfile[] {
  try {
    const raw = getStorage()?.getItem(getStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    const valid: RenderProfile[] = [];
    let hasDefault = false;
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.id !== 'string' || !obj.id.trim()) continue;
      if (typeof obj.name !== 'string' || !obj.name.trim()) continue;
      const isDefault = obj.isDefault === true && !hasDefault;
      if (isDefault) hasDefault = true;
      valid.push({
        id: obj.id,
        name: obj.name.trim(),
        aspectRatio: isValidAspectRatio(obj.aspectRatio) ? obj.aspectRatio : '16:9',
        width: clampDimension(Number(obj.width), 1280),
        height: clampDimension(Number(obj.height), 720),
        bitrateMbps: clampBitrateMbps(Number(obj.bitrateMbps), 4),
        fps: clampFps(Number(obj.fps), 30),
        codec: isValidCodec(obj.codec) ? obj.codec : 'auto',
        ...(isValidExportFormat(obj.exportFormat)
          ? { exportFormat: obj.exportFormat }
          : {}),
        ...(isDefault ? { isDefault: true } : {}),
        updatedAt:
          typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
            ? obj.updatedAt
            : Date.now(),
      });
      if (valid.length >= MAX_RENDER_PROFILES) break;
    }
    return valid;
  } catch {
    return [];
  }
}

export function saveRenderProfiles(
  userKey: string,
  profiles: RenderProfile[]
): void {
  try {
    getStorage()?.setItem(
      getStorageKey(userKey),
      JSON.stringify(profiles.slice(0, MAX_RENDER_PROFILES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertRenderProfile(
  profiles: RenderProfile[],
  input: UpsertRenderProfileInput
): { profiles: RenderProfile[]; saved: RenderProfile } {
  const cleanName = input.name.trim();
  const normalizedName = cleanName.toLowerCase();

  const existing = profiles.find(
    (p) =>
      (input.id && p.id === input.id) ||
      p.name.trim().toLowerCase() === normalizedName
  );

  const resolvedIsDefault =
    input.isDefault !== undefined ? input.isDefault : Boolean(existing?.isDefault);

  const saved: RenderProfile = {
    id:
      existing?.id ||
      input.id ||
      `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName || 'Custom Profile',
    aspectRatio: input.aspectRatio,
    width: clampDimension(input.width),
    height: clampDimension(input.height),
    bitrateMbps: clampBitrateMbps(input.bitrateMbps),
    fps: clampFps(input.fps),
    codec: input.codec,
    ...(input.exportFormat ? { exportFormat: input.exportFormat } : {}),
    ...(resolvedIsDefault ? { isDefault: true } : {}),
    updatedAt: Date.now(),
  };

  const remaining = profiles
    .filter((p) => p.id !== saved.id)
    .map((p) => {
      if (!resolvedIsDefault || !p.isDefault) return p;
      const copy = { ...p };
      delete copy.isDefault;
      return copy;
    });
  const next = [saved, ...remaining].slice(0, MAX_RENDER_PROFILES);
  return { profiles: next, saved };
}

export function setDefaultRenderProfile(
  profiles: RenderProfile[],
  profileId: string | null
): RenderProfile[] {
  return profiles.map((p) => {
    const shouldBeDefault = profileId !== null && p.id === profileId;
    if (shouldBeDefault) {
      return { ...p, isDefault: true };
    }
    if (!p.isDefault) return p;
    const copy = { ...p };
    delete copy.isDefault;
    return copy;
  });
}

export function getDefaultRenderProfile(
  profiles: RenderProfile[]
): RenderProfile | null {
  return profiles.find((p) => p.isDefault === true) || null;
}

export function deleteRenderProfile(
  profiles: RenderProfile[],
  profileId: string
): RenderProfile[] {
  return profiles.filter((p) => p.id !== profileId);
}
