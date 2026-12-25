import {
  AspectRatioOption,
  DriveFile,
  RenderPresetId,
  TimelineClip,
  WatermarkConfig,
} from '../types/drive';
import { DEFAULT_WATERMARK_CONFIG, normalizeWatermarkConfig } from './studioTemplates';
import { sanitizeAutosavedClip, sanitizeAutosavedDriveFile } from './studioAutosave';

export const MAX_STUDIO_PROJECTS = 30;

export interface StudioProjectDraft {
  id: string;
  name: string;
  updatedAt: number;
  createdAt: number;
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  presetId: RenderPresetId;
  exportFormat: 'webm' | 'mp4';
  bgAudioFile: DriveFile | null;
  bgAudioVolume: number;
  audioDuckingEnabled: boolean;
  audioDuckingLevel: number;
  watermark: WatermarkConfig;
}

export interface SaveStudioProjectInput {
  id?: string;
  name: string;
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  presetId: RenderPresetId;
  exportFormat: 'webm' | 'mp4';
  bgAudioFile: DriveFile | null;
  bgAudioVolume: number;
  audioDuckingEnabled?: boolean;
  audioDuckingLevel?: number;
  watermark?: WatermarkConfig;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function getStudioProjectsStorageKey(userKey: string): string {
  return `drivecut_studio_projects_v1_${userKey || 'default'}`;
}

function sanitizeProject(raw: unknown): StudioProjectDraft | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : '';
  if (!id || !name || !Array.isArray(obj.clips)) return null;

  const aspectRatio: AspectRatioOption =
    obj.aspectRatio === '9:16' || obj.aspectRatio === '1:1' ? obj.aspectRatio : '16:9';
  const presetId: RenderPresetId =
    obj.presetId === '720p-web' || obj.presetId === '480p-mobile'
      ? obj.presetId
      : '1080p-high';
  const exportFormat: 'webm' | 'mp4' = obj.exportFormat === 'mp4' ? 'mp4' : 'webm';

  const sanitizedClips = obj.clips
    .map((clip) => sanitizeAutosavedClip(clip))
    .filter((clip): clip is TimelineClip => clip !== null);

  return {
    id,
    name: name.slice(0, 80),
    createdAt: typeof obj.createdAt === 'number' ? obj.createdAt : Date.now(),
    updatedAt: typeof obj.updatedAt === 'number' ? obj.updatedAt : Date.now(),
    clips: sanitizedClips,
    aspectRatio,
    presetId,
    exportFormat,
    bgAudioFile: sanitizeAutosavedDriveFile(obj.bgAudioFile),
    bgAudioVolume:
      typeof obj.bgAudioVolume === 'number' && Number.isFinite(obj.bgAudioVolume)
        ? Math.min(1, Math.max(0, obj.bgAudioVolume))
        : 0.65,
    audioDuckingEnabled: Boolean(obj.audioDuckingEnabled),
    audioDuckingLevel:
      typeof obj.audioDuckingLevel === 'number' && Number.isFinite(obj.audioDuckingLevel)
        ? Math.min(0.8, Math.max(0.05, obj.audioDuckingLevel))
        : 0.25,
    watermark: normalizeWatermarkConfig(
      (obj.watermark as Partial<WatermarkConfig> | undefined) ?? DEFAULT_WATERMARK_CONFIG
    ),
  };
}

export function loadStudioProjects(userKey: string): StudioProjectDraft[] {
  try {
    const raw = getStorage()?.getItem(getStudioProjectsStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeProject)
      .filter((item): item is StudioProjectDraft => item !== null)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_STUDIO_PROJECTS);
  } catch {
    return [];
  }
}

export function saveStudioProjects(
  userKey: string,
  projects: ReadonlyArray<StudioProjectDraft>
): void {
  try {
    getStorage()?.setItem(
      getStudioProjectsStorageKey(userKey),
      JSON.stringify(projects.slice(0, MAX_STUDIO_PROJECTS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertStudioProject(
  projects: ReadonlyArray<StudioProjectDraft>,
  input: SaveStudioProjectInput,
  now = Date.now()
): { projects: StudioProjectDraft[]; saved: StudioProjectDraft } {
  const cleanName = input.name.trim().slice(0, 80) || 'Untitled Project';
  const existingById = input.id
    ? projects.find((p) => p.id === input.id)
    : projects.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());

  const saved: StudioProjectDraft = {
    id: existingById?.id ?? `proj-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: cleanName,
    createdAt: existingById?.createdAt ?? now,
    updatedAt: now,
    clips: input.clips.map((c) => ({ ...c })),
    aspectRatio: input.aspectRatio,
    presetId: input.presetId,
    exportFormat: input.exportFormat,
    bgAudioFile: input.bgAudioFile ? { ...input.bgAudioFile } : null,
    bgAudioVolume: input.bgAudioVolume,
    audioDuckingEnabled: Boolean(input.audioDuckingEnabled),
    audioDuckingLevel:
      typeof input.audioDuckingLevel === 'number' ? input.audioDuckingLevel : 0.25,
    watermark: normalizeWatermarkConfig(input.watermark ?? DEFAULT_WATERMARK_CONFIG),
  };

  const next = [saved, ...projects.filter((p) => p.id !== saved.id)].slice(
    0,
    MAX_STUDIO_PROJECTS
  );
  return { projects: next, saved };
}

export function deleteStudioProject(
  projects: ReadonlyArray<StudioProjectDraft>,
  projectId: string
): StudioProjectDraft[] {
  return projects.filter((p) => p.id !== projectId);
}
