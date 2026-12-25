import type { KaraokeCaptionStyle } from './transcriptEditor';
import type { OverlayStylePreset } from '../types/drive';
import { parseCubeLut, type CustomBrandLutRecord } from './lutEngine';

export type SafeZoneGuideMode =
  | 'off'
  | 'tiktok-reels'
  | 'youtube-shorts'
  | 'youtube-16x9'
  | 'title-safe';

export type BrandFontFamily =
  | 'Plus Jakarta Sans'
  | 'Inter'
  | 'Space Grotesk'
  | 'Playfair Display'
  | 'JetBrains Mono';

export const BRAND_FONT_OPTIONS: readonly BrandFontFamily[] = [
  'Plus Jakarta Sans',
  'Inter',
  'Space Grotesk',
  'Playfair Display',
  'JetBrains Mono',
] as const;

export const BRAND_KIT_DRIVE_FILENAME = 'drivecut-team-brand-kit.json';

export interface StudioBrandKit {
  brandName: string;
  primaryColor: string;
  accentColor: string;
  fontFamily?: BrandFontFamily;
  defaultKaraokeStyle: KaraokeCaptionStyle;
  defaultOverlayStyle: OverlayStylePreset;
  defaultWatermarkText: string;
  safeZoneGuide: SafeZoneGuideMode;
  introClipFileId?: string;
  introClipName?: string;
  outroClipFileId?: string;
  outroClipName?: string;
  activeLutId?: string;
  lutIntensity?: number;
  customLuts?: CustomBrandLutRecord[];
  driveSyncFileId?: string;
  lastSyncedAt?: number;
  updatedAt: number;
}

export const DEFAULT_BRAND_KIT: StudioBrandKit = {
  brandName: 'DriveCut Studio',
  primaryColor: '#2563EB',
  accentColor: '#FACC15',
  fontFamily: 'Plus Jakarta Sans',
  defaultKaraokeStyle: 'bold-pop',
  defaultOverlayStyle: 'headline',
  defaultWatermarkText: 'DriveCut Studio',
  safeZoneGuide: 'off',
  introClipFileId: '',
  introClipName: '',
  outroClipFileId: '',
  outroClipName: '',
  activeLutId: '',
  lutIntensity: 0.85,
  customLuts: [],
  updatedAt: 0,
};

export interface BrandKitPreset {
  id: string;
  label: string;
  tagline: string;
  primaryColor: string;
  accentColor: string;
  fontFamily?: BrandFontFamily;
  activeLutId?: string;
  defaultKaraokeStyle: KaraokeCaptionStyle;
  defaultOverlayStyle: OverlayStylePreset;
}

export const BRAND_KIT_PRESETS: BrandKitPreset[] = [
  {
    id: 'creator-blue',
    label: 'Creator Cobalt',
    tagline: 'Clean YouTube & SaaS tutorials',
    primaryColor: '#2563EB',
    accentColor: '#FACC15',
    fontFamily: 'Plus Jakarta Sans',
    activeLutId: 'clean-rec709-punch',
    defaultKaraokeStyle: 'bold-pop',
    defaultOverlayStyle: 'headline',
  },
  {
    id: 'shorts-neon',
    label: 'Shorts Electric',
    tagline: 'High-retention TikTok & Reels',
    primaryColor: '#7C3AED',
    accentColor: '#22D3EE',
    fontFamily: 'Space Grotesk',
    activeLutId: 'cinematic-teal-orange',
    defaultKaraokeStyle: 'neon-pill',
    defaultOverlayStyle: 'chapter-badge',
  },
  {
    id: 'agency-editorial',
    label: 'Agency Slate',
    tagline: 'Executive decks & client promos',
    primaryColor: '#0F172A',
    accentColor: '#38BDF8',
    fontFamily: 'Inter',
    activeLutId: 'noir-silver-chrome',
    defaultKaraokeStyle: 'classic-box',
    defaultOverlayStyle: 'lower-third-card',
  },
  {
    id: 'cinema-amber',
    label: 'Cinema Gold',
    tagline: 'Documentary & podcast clips',
    primaryColor: '#B45309',
    accentColor: '#FDE047',
    fontFamily: 'Playfair Display',
    activeLutId: 'kodak-warm-film',
    defaultKaraokeStyle: 'bold-pop',
    defaultOverlayStyle: 'clean',
  },
];

export const SAFE_ZONE_GUIDE_OPTIONS: Array<{
  id: SafeZoneGuideMode;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { id: 'off', label: 'Guides Off', shortLabel: 'Off', description: 'Clean unobstructed preview' },
  {
    id: 'tiktok-reels',
    label: 'TikTok / IG Reels (9:16)',
    shortLabel: 'TikTok/Reels',
    description: 'Masks right action stack & bottom caption area',
  },
  {
    id: 'youtube-shorts',
    label: 'YouTube Shorts (9:16)',
    shortLabel: 'YT Shorts',
    description: 'Masks right thumbs/remix rail & lower title bar',
  },
  {
    id: 'youtube-16x9',
    label: 'YouTube Player (16:9)',
    shortLabel: 'YT 16:9',
    description: 'Masks bottom scrub bar & top-right info cards',
  },
  {
    id: 'title-safe',
    label: 'Broadcast Title Safe (90%)',
    shortLabel: 'Title Safe',
    description: 'Standard 90% title-safe & 93% action-safe grid',
  },
];

const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

export function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && HEX_COLOR_RE.test(raw.trim())) {
    return raw.trim().toUpperCase();
  }
  return fallback;
}

function sanitizeCustomLuts(raw: unknown): CustomBrandLutRecord[] {
  if (!Array.isArray(raw)) return [];
  const valid: CustomBrandLutRecord[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<CustomBrandLutRecord>;
    if (typeof rec.cubeText !== 'string' || rec.cubeText.length > 350_000) continue;
    try {
      const parsed = parseCubeLut(rec.cubeText, {
        id: typeof rec.id === 'string' ? rec.id : undefined,
        fallbackName: typeof rec.name === 'string' ? rec.name : 'Custom LUT',
      });
      valid.push({
        id: parsed.id,
        name: parsed.name,
        size: parsed.size,
        cubeText: rec.cubeText,
      });
    } catch {
      // Skip invalid LUT record
    }
  }
  return valid;
}

export function sanitizeBrandKitPayload(parsed: Partial<StudioBrandKit>): StudioBrandKit {
  const safeGuide = SAFE_ZONE_GUIDE_OPTIONS.some((o) => o.id === parsed.safeZoneGuide)
    ? (parsed.safeZoneGuide as SafeZoneGuideMode)
    : 'off';
  const karaokeStyle: KaraokeCaptionStyle =
    parsed.defaultKaraokeStyle === 'neon-pill' ||
    parsed.defaultKaraokeStyle === 'classic-box' ||
    parsed.defaultKaraokeStyle === 'bold-pop'
      ? parsed.defaultKaraokeStyle
      : DEFAULT_BRAND_KIT.defaultKaraokeStyle;
  const overlayStyle: OverlayStylePreset =
    parsed.defaultOverlayStyle === 'clean' ||
    parsed.defaultOverlayStyle === 'headline' ||
    parsed.defaultOverlayStyle === 'lower-third-card' ||
    parsed.defaultOverlayStyle === 'chapter-badge'
      ? parsed.defaultOverlayStyle
      : DEFAULT_BRAND_KIT.defaultOverlayStyle;
  const fontFamily: BrandFontFamily = BRAND_FONT_OPTIONS.includes(
    parsed.fontFamily as BrandFontFamily
  )
    ? (parsed.fontFamily as BrandFontFamily)
    : 'Plus Jakarta Sans';
  const lutIntensity =
    typeof parsed.lutIntensity === 'number' && Number.isFinite(parsed.lutIntensity)
      ? Math.max(0, Math.min(1, parsed.lutIntensity))
      : 0.85;

  return {
    brandName:
      typeof parsed.brandName === 'string' && parsed.brandName.trim()
        ? parsed.brandName.trim().slice(0, 60)
        : DEFAULT_BRAND_KIT.brandName,
    primaryColor: sanitizeHexColor(parsed.primaryColor, DEFAULT_BRAND_KIT.primaryColor),
    accentColor: sanitizeHexColor(parsed.accentColor, DEFAULT_BRAND_KIT.accentColor),
    fontFamily,
    defaultKaraokeStyle: karaokeStyle,
    defaultOverlayStyle: overlayStyle,
    defaultWatermarkText:
      typeof parsed.defaultWatermarkText === 'string'
        ? parsed.defaultWatermarkText.trim().slice(0, 48)
        : DEFAULT_BRAND_KIT.defaultWatermarkText,
    safeZoneGuide: safeGuide,
    introClipFileId:
      typeof parsed.introClipFileId === 'string' ? parsed.introClipFileId.trim().slice(0, 128) : '',
    introClipName:
      typeof parsed.introClipName === 'string' ? parsed.introClipName.trim().slice(0, 120) : '',
    outroClipFileId:
      typeof parsed.outroClipFileId === 'string' ? parsed.outroClipFileId.trim().slice(0, 128) : '',
    outroClipName:
      typeof parsed.outroClipName === 'string' ? parsed.outroClipName.trim().slice(0, 120) : '',
    activeLutId:
      typeof parsed.activeLutId === 'string' ? parsed.activeLutId.trim().slice(0, 80) : '',
    lutIntensity,
    customLuts: sanitizeCustomLuts(parsed.customLuts),
    driveSyncFileId:
      typeof parsed.driveSyncFileId === 'string' ? parsed.driveSyncFileId.trim().slice(0, 128) : undefined,
    lastSyncedAt:
      typeof parsed.lastSyncedAt === 'number' && Number.isFinite(parsed.lastSyncedAt)
        ? parsed.lastSyncedAt
        : undefined,
    updatedAt:
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt)
        ? parsed.updatedAt
        : Date.now(),
  };
}

function getStorageKey(userKey: string): string {
  return `drivecut_brand_kit_v1_${userKey || 'default'}`;
}

export function loadBrandKit(userKey = 'default'): StudioBrandKit {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_BRAND_KIT };
  }
  try {
    const raw = window.localStorage.getItem(getStorageKey(userKey));
    if (!raw) return { ...DEFAULT_BRAND_KIT };
    const parsed = JSON.parse(raw) as Partial<StudioBrandKit>;
    return sanitizeBrandKitPayload(parsed);
  } catch {
    return { ...DEFAULT_BRAND_KIT };
  }
}

export function saveBrandKit(userKey: string, kit: StudioBrandKit): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = sanitizeBrandKitPayload({ ...kit, updatedAt: Date.now() });
    window.localStorage.setItem(getStorageKey(userKey), JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}

export function serializeBrandKitForDrive(kit: StudioBrandKit): string {
  const clean = sanitizeBrandKitPayload(kit);
  return JSON.stringify(
    {
      schemaVersion: 'drivecut-brand-kit-v2.3',
      exportedAt: new Date().toISOString(),
      brandKit: clean,
    },
    null,
    2
  );
}

export function parseBrandKitFromDriveJson(rawJson: string): StudioBrandKit {
  const parsed = JSON.parse(rawJson) as
    | { brandKit?: Partial<StudioBrandKit> }
    | Partial<StudioBrandKit>;
  const candidate =
    parsed && typeof parsed === 'object' && 'brandKit' in parsed && parsed.brandKit
      ? parsed.brandKit
      : (parsed as Partial<StudioBrandKit>);
  return sanitizeBrandKitPayload(candidate);
}

/**
 * Uploads or updates `drivecut-team-brand-kit.json` inside the user's Google Drive folder
 * so every editor on a shared Google Drive workspace pulls the exact same colors, fonts, bumpers, and 3D LUTs.
 */
export async function syncTeamBrandKitToDrive(params: {
  accessToken: string;
  kit: StudioBrandKit;
  folderId?: string;
}): Promise<{ fileId: string; syncedAt: number; name: string }> {
  const token = params.accessToken.trim();
  if (!token) {
    throw new Error('Connect Google Drive first to sync your Team Brand Kit.');
  }
  const payload = serializeBrandKitForDrive(params.kit);

  // Locate existing brand kit file in target folder (or root) if driveSyncFileId not set
  let targetFileId = params.kit.driveSyncFileId?.trim() || '';
  if (!targetFileId) {
    const folderClause =
      params.folderId && params.folderId !== 'root'
        ? ` and '${params.folderId.replace(/'/g, "\\'")}' in parents`
        : '';
    const q = `name='${BRAND_KIT_DRIVE_FILENAME}' and trashed=false${folderClause}`;
    const listUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`;
    const listRes = await fetch(listUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (listRes.ok) {
      const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
      if (listData.files?.[0]?.id) {
        targetFileId = listData.files[0].id;
      }
    }
  }

  if (targetFileId) {
    const updateRes = await fetch(
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(targetFileId)}?uploadType=media&fields=id,name`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: payload,
      }
    );
    if (!updateRes.ok) {
      throw new Error(`Drive Brand Kit update failed (HTTP ${updateRes.status}).`);
    }
    const updated = (await updateRes.json()) as { id: string; name?: string };
    return {
      fileId: updated.id || targetFileId,
      syncedAt: Date.now(),
      name: updated.name || BRAND_KIT_DRIVE_FILENAME,
    };
  }

  const boundary = `drivecut_brandkit_${Date.now()}`;
  const metadata: Record<string, unknown> = {
    name: BRAND_KIT_DRIVE_FILENAME,
    mimeType: 'application/json',
  };
  if (params.folderId && params.folderId !== 'root') {
    metadata.parents = [params.folderId];
  }
  const multipartBody = [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    payload,
    `--${boundary}--`,
  ].join('\r\n');

  const createRes = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    }
  );
  if (!createRes.ok) {
    throw new Error(`Drive Brand Kit upload failed (HTTP ${createRes.status}).`);
  }
  const created = (await createRes.json()) as { id: string; name?: string };
  return {
    fileId: created.id,
    syncedAt: Date.now(),
    name: created.name || BRAND_KIT_DRIVE_FILENAME,
  };
}

/**
 * Pulls `drivecut-team-brand-kit.json` from the active Google Drive folder or workspace.
 */
export async function pullTeamBrandKitFromDrive(params: {
  accessToken: string;
  folderId?: string;
  fileId?: string;
}): Promise<{ kit: StudioBrandKit; fileId: string }> {
  const token = params.accessToken.trim();
  if (!token) {
    throw new Error('Connect Google Drive first to pull a Team Brand Kit.');
  }

  let fileId = params.fileId?.trim() || '';
  if (!fileId) {
    const folderClause =
      params.folderId && params.folderId !== 'root'
        ? ` and '${params.folderId.replace(/'/g, "\\'")}' in parents`
        : '';
    const q = `name='${BRAND_KIT_DRIVE_FILENAME}' and trashed=false${folderClause}`;
    const listRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&orderBy=modifiedTime desc&pageSize=1`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    if (!listRes.ok) {
      throw new Error(`Could not query Drive for Team Brand Kit (HTTP ${listRes.status}).`);
    }
    const listData = (await listRes.json()) as { files?: Array<{ id: string }> };
    fileId = listData.files?.[0]?.id || '';
  }

  if (!fileId) {
    throw new Error(
      `No ${BRAND_KIT_DRIVE_FILENAME} found in Google Drive yet. Push your Brand Kit first.`
    );
  }

  const dlRes = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  if (!dlRes.ok) {
    throw new Error(`Could not download Team Brand Kit (HTTP ${dlRes.status}).`);
  }
  const raw = await dlRes.text();
  const parsed = parseBrandKitFromDriveJson(raw);
  return {
    kit: {
      ...parsed,
      driveSyncFileId: fileId,
      lastSyncedAt: Date.now(),
    },
    fileId,
  };
}

/**
 * Draws preview-only social platform UI exclusion zones and title-safe guides.
 * Never invoked during export passes so rendered videos remain 100% clean.
 */
export function drawSafeZoneGuideOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: SafeZoneGuideMode
): void {
  if (mode === 'off' || width <= 0 || height <= 0) return;

  ctx.save();

  const drawMaskedZone = (
    x: number,
    y: number,
    w: number,
    h: number,
    label?: string
  ) => {
    ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.72)';
    ctx.lineWidth = Math.max(1, Math.round(Math.min(width, height) * 0.002));
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(x, y, w, h);
    ctx.setLineDash([]);
    if (label) {
      const fontSize = Math.max(11, Math.round(Math.min(width, height) * 0.022));
      ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, x + w / 2, y + h / 2);
    }
  };

  if (mode === 'tiktok-reels' || mode === 'youtube-shorts') {
    const topH = Math.round(height * 0.11);
    const bottomH = Math.round(height * (mode === 'tiktok-reels' ? 0.22 : 0.20));
    const rightW = Math.round(width * 0.17);
    const rightTop = Math.round(height * 0.36);
    const rightH = height - rightTop - bottomH;

    drawMaskedZone(0, 0, width, topH, 'TOP UI / SEARCH');
    drawMaskedZone(
      0,
      height - bottomH,
      width,
      bottomH,
      mode === 'tiktok-reels' ? 'CAPTIONS & AUDIO BAR' : 'SHORTS TITLE & CHANNEL'
    );
    drawMaskedZone(
      width - rightW,
      rightTop,
      rightW,
      Math.max(24, rightH),
      'UI'
    );

    // Safe inner box
    const safeX = Math.round(width * 0.05);
    const safeY = topH + 6;
    const safeW = width - safeX - rightW - 8;
    const safeH = height - topH - bottomH - 12;
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(safeX, safeY, Math.max(20, safeW), Math.max(20, safeH));
    ctx.setLineDash([]);
  } else if (mode === 'youtube-16x9') {
    const bottomH = Math.round(height * 0.12);
    const cardW = Math.round(width * 0.22);
    const cardH = Math.round(height * 0.11);
    drawMaskedZone(0, height - bottomH, width, bottomH, 'YOUTUBE SCRUB BAR & CONTROLS');
    drawMaskedZone(width - cardW - 12, 12, cardW, cardH, 'INFO CARD');

    const padX = Math.round(width * 0.05);
    const padY = Math.round(height * 0.05);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 6]);
    ctx.strokeRect(padX, padY, width - padX * 2, height - bottomH - padY - 8);
    ctx.setLineDash([]);
  } else if (mode === 'title-safe') {
    // 93% action safe + 90% title safe
    const actionX = Math.round(width * 0.035);
    const actionY = Math.round(height * 0.035);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(actionX, actionY, width - actionX * 2, height - actionY * 2);

    const titleX = Math.round(width * 0.05);
    const titleY = Math.round(height * 0.05);
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.9)';
    ctx.lineWidth = 2;
    ctx.strokeRect(titleX, titleY, width - titleX * 2, height - titleY * 2);
    ctx.setLineDash([]);

    // Center crosshair
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(width / 2 - 14, height / 2);
    ctx.lineTo(width / 2 + 14, height / 2);
    ctx.moveTo(width / 2, height / 2 - 14);
    ctx.lineTo(width / 2, height / 2 + 14);
    ctx.stroke();
  }

  // Preview-only badge
  const badgeFont = Math.max(10, Math.round(Math.min(width, height) * 0.02));
  ctx.font = `700 ${badgeFont}px "Plus Jakarta Sans", sans-serif`;
  const badgeText = 'SAFE ZONE PREVIEW (NOT EXPORTED)';
  const tw = ctx.measureText(badgeText).width;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
  ctx.fillRect(10, 10, tw + 16, badgeFont + 12);
  ctx.fillStyle = '#34D399';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, 18, 10 + (badgeFont + 12) / 2);

  ctx.restore();
}
