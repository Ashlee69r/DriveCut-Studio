import { DriveFile } from '../types/drive';
import { getEffectiveFileId } from './format';

/**
 * Builds a clean copy filename that preserves extensions and increments existing "(Copy)" suffixes.
 * Examples:
 * - "studio-intro.mp4" -> "studio-intro (Copy).mp4"
 * - "studio-intro (Copy).mp4" -> "studio-intro (Copy 2).mp4"
 * - "studio-intro (Copy 2).mp4" -> "studio-intro (Copy 3).mp4"
 * - "storyboard" -> "storyboard (Copy)"
 */
export function buildDuplicateFileName(originalName: string): string {
  const trimmed = originalName.trim() || 'Untitled';
  const lastDot = trimmed.lastIndexOf('.');
  const hasExtension = lastDot > 0 && lastDot < trimmed.length - 1;
  const stem = hasExtension ? trimmed.slice(0, lastDot) : trimmed;
  const ext = hasExtension ? trimmed.slice(lastDot) : '';

  const numberedCopyMatch = stem.match(/^(.*)\s+\(Copy (\d+)\)$/);
  if (numberedCopyMatch) {
    const base = numberedCopyMatch[1];
    const nextNum = Number(numberedCopyMatch[2]) + 1;
    return `${base} (Copy ${nextNum})${ext}`;
  }

  const plainCopyMatch = stem.match(/^(.*)\s+\(Copy\)$/);
  if (plainCopyMatch) {
    return `${plainCopyMatch[1]} (Copy 2)${ext}`;
  }

  return `${stem} (Copy)${ext}`;
}

/**
 * Resolves the canonical shareable/viewable Google Drive URL for a media item.
 * Prefers Drive's webViewLink when present, otherwise constructs the standard Drive file URL
 * targeting the effective file ID (dereferencing Drive shortcuts).
 */
export function resolveDriveFileUrl(
  file: Pick<DriveFile, 'id' | 'mimeType' | 'webViewLink' | 'shortcutDetails'>
): string {
  const webLink = file.webViewLink?.trim();
  if (webLink) {
    return webLink;
  }
  const effectiveId = getEffectiveFileId(file as DriveFile);
  return `https://drive.google.com/file/d/${encodeURIComponent(effectiveId)}/view`;
}

/**
 * Copies text to the clipboard with a safe DOM fallback when navigator.clipboard is unavailable.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined' || !document.body) {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Triggers a local browser download for a media blob URL with the target filename.
 */
export function triggerBrowserFileDownload(blobUrl: string, fileName: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = fileName || 'download';
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
