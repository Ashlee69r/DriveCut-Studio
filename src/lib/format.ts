import { DriveFile } from '../types/drive';

export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';

export function isFolder(file: DriveFile): boolean {
  return (
    file.mimeType === FOLDER_MIME ||
    (file.mimeType === SHORTCUT_MIME && file.shortcutDetails?.targetMimeType === FOLDER_MIME)
  );
}

export function isShortcut(file: DriveFile): boolean {
  return file.mimeType === SHORTCUT_MIME;
}

export function getEffectiveMimeType(file: DriveFile): string {
  if (file.mimeType === SHORTCUT_MIME && file.shortcutDetails?.targetMimeType) {
    return file.shortcutDetails.targetMimeType;
  }
  return file.mimeType;
}

export function getEffectiveFileId(file: DriveFile): string {
  if (file.mimeType === SHORTCUT_MIME && file.shortcutDetails?.targetId) {
    return file.shortcutDetails.targetId;
  }
  return file.id;
}

export function getMediaKind(mimeType: string): 'image' | 'video' | 'audio' | null {
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('audio/')) return 'audio';
  return null;
}

export function formatBytes(bytes?: number | string): string {
  if (bytes === undefined || bytes === null || bytes === '') return '—';
  const num = typeof bytes === 'string' ? Number(bytes) : bytes;
  if (!Number.isFinite(num) || num < 0) return '—';
  if (num === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
  const value = num / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 KB/s';
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  }
  return `${(bytesPerSec / 1024).toFixed(0)} KB/s`;
}

export function formatDuration(seconds?: number): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '00:00.0';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

export function formatDurationMs(durationMillis?: string | number): string {
  if (durationMillis === undefined || durationMillis === null || durationMillis === '') return '—';
  const ms = typeof durationMillis === 'string' ? Number(durationMillis) : durationMillis;
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const totalSec = Math.round(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (bytesPerSec <= 0 || remainingBytes <= 0) return '—';
  const secs = Math.ceil(remainingBytes / bytesPerSec);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

export function formatRelativeDate(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getFriendlyFileType(mimeType: string): string {
  if (mimeType === FOLDER_MIME) return 'Folder';
  if (mimeType === SHORTCUT_MIME) return 'Shortcut';
  if (mimeType === 'application/vnd.google-apps.document') return 'Google Doc';
  if (mimeType === 'application/vnd.google-apps.spreadsheet') return 'Google Sheet';
  if (mimeType === 'application/vnd.google-apps.presentation') return 'Google Slides';
  if (mimeType.startsWith('video/')) return mimeType.replace('video/', '').toUpperCase() + ' Video';
  if (mimeType.startsWith('image/')) return mimeType.replace('image/', '').toUpperCase() + ' Image';
  if (mimeType.startsWith('audio/')) return mimeType.replace('audio/', '').toUpperCase() + ' Audio';
  if (mimeType === 'application/pdf') return 'PDF';
  if (mimeType.includes('zip') || mimeType.includes('compressed')) return 'Archive';
  const parts = mimeType.split('/');
  return parts[parts.length - 1]?.slice(0, 18) || 'File';
}

/**
 * Validates that an external URL uses a safe http(s) scheme before binding to href
 * or navigating, blocking javascript:, data:, or other unexpected schemes.
 */
export function getSafeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Opens a validated http(s) URL in a new browsing context using an anchor element
 * with rel="noopener noreferrer" rather than window.open.
 */
export function openSafeExternalUrl(raw?: string | null): boolean {
  const safeUrl = getSafeExternalUrl(raw);
  if (!safeUrl || typeof document === 'undefined') return false;
  const anchor = document.createElement('a');
  anchor.href = safeUrl;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return true;
}

