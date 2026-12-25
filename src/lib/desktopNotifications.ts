import { formatBytes } from './format';
import {
  resolveRenderDestinationFolder,
  VideoRenderDestinationFolder,
} from './videoRenderToast';

export type DesktopNotificationPermission =
  | 'granted'
  | 'denied'
  | 'default'
  | 'unsupported';

export interface NotificationConstructorLike {
  readonly permission: NotificationPermission;
  requestPermission?: (
    callback?: NotificationPermissionCallback
  ) => Promise<NotificationPermission> | void;
  new (title: string, options?: NotificationOptions): {
    onclick: ((this: Notification, ev: Event) => unknown) | null;
    close?: () => void;
  };
}

export interface DesktopRenderNotificationPayload {
  title: string;
  body: string;
  tag: string;
}

export interface SendDesktopNotificationOptions {
  enabled: boolean;
  onlyWhenBackgrounded?: boolean;
  onClick?: () => void;
  notificationApi?: NotificationConstructorLike | null;
  doc?: Pick<Document, 'visibilityState' | 'hidden' | 'hasFocus'> | null;
  win?: Pick<Window, 'focus'> | null;
}

export interface SendDesktopNotificationResult {
  sent: boolean;
  reason?:
    | 'disabled'
    | 'unsupported'
    | 'permission-not-granted'
    | 'tab-focused'
    | 'error';
}

const STORAGE_KEY_PREFIX = 'drivecut_desktop_render_alerts_v1_';

function getStorageKey(userKey: string): string {
  return `${STORAGE_KEY_PREFIX}${userKey || 'default'}`;
}

function getDefaultStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

function getDefaultNotificationApi(): NotificationConstructorLike | null {
  if (typeof globalThis === 'undefined') return null;
  const candidate = (globalThis as unknown as { Notification?: unknown }).Notification;
  return typeof candidate === 'function'
    ? (candidate as NotificationConstructorLike)
    : null;
}

export function isDesktopNotificationSupported(
  notificationApi: NotificationConstructorLike | null = getDefaultNotificationApi()
): boolean {
  return notificationApi !== null;
}

export function getDesktopNotificationPermission(
  notificationApi: NotificationConstructorLike | null = getDefaultNotificationApi()
): DesktopNotificationPermission {
  if (!notificationApi) return 'unsupported';
  const perm = notificationApi.permission;
  if (perm === 'granted' || perm === 'denied' || perm === 'default') {
    return perm;
  }
  return 'default';
}

export function isAppTabUnfocused(
  doc: Pick<Document, 'visibilityState' | 'hidden' | 'hasFocus'> | null = typeof document !==
  'undefined'
    ? document
    : null
): boolean {
  if (!doc) return true;
  if (doc.visibilityState === 'hidden' || doc.hidden === true) {
    return true;
  }
  if (typeof doc.hasFocus === 'function') {
    try {
      return !doc.hasFocus();
    } catch {
      return false;
    }
  }
  return false;
}

export function hasStoredDesktopRenderAlertsPreference(
  userKey: string,
  storage: Storage | undefined = getDefaultStorage()
): boolean {
  try {
    const raw = storage?.getItem(getStorageKey(userKey));
    return raw === 'true' || raw === 'false';
  } catch {
    return false;
  }
}

export function loadDesktopRenderAlertsEnabled(
  userKey: string,
  storage: Storage | undefined = getDefaultStorage()
): boolean {
  try {
    const raw = storage?.getItem(getStorageKey(userKey));
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return false;
  } catch {
    return false;
  }
}

export function saveDesktopRenderAlertsEnabled(
  userKey: string,
  enabled: boolean,
  storage: Storage | undefined = getDefaultStorage()
): void {
  try {
    storage?.setItem(getStorageKey(userKey), enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota / security errors
  }
}

export async function requestDesktopNotificationPermission(
  notificationApi: NotificationConstructorLike | null = getDefaultNotificationApi()
): Promise<DesktopNotificationPermission> {
  if (!notificationApi) return 'unsupported';
  if (notificationApi.permission === 'granted') return 'granted';
  if (notificationApi.permission === 'denied') return 'denied';
  if (typeof notificationApi.requestPermission !== 'function') {
    return getDesktopNotificationPermission(notificationApi);
  }

  try {
    const result = await new Promise<NotificationPermission>((resolve) => {
      let settled = false;
      const done = (perm: NotificationPermission) => {
        if (settled) return;
        settled = true;
        resolve(perm);
      };
      const maybePromise = notificationApi.requestPermission?.(done);
      if (maybePromise && typeof (maybePromise as Promise<NotificationPermission>).then === 'function') {
        (maybePromise as Promise<NotificationPermission>)
          .then(done)
          .catch(() => done('denied'));
      }
    });
    if (result === 'granted' || result === 'denied' || result === 'default') {
      return result;
    }
    return getDesktopNotificationPermission(notificationApi);
  } catch {
    return getDesktopNotificationPermission(notificationApi);
  }
}

export function buildRenderCompleteDesktopNotification(input: {
  fileName: string;
  fileSizeBytes: number;
  presetLabel: string;
  dimensions: string;
  targetFolder?: VideoRenderDestinationFolder | null;
  jobId?: string;
}): DesktopRenderNotificationPayload {
  const folder = resolveRenderDestinationFolder(input.targetFolder);
  const metaParts = [
    input.presetLabel,
    input.dimensions,
    formatBytes(input.fileSizeBytes),
  ].filter(Boolean);

  return {
    title: 'Video render complete',
    body: `${input.fileName} (${metaParts.join(' · ')}) is ready in ${folder.name}.`,
    tag: `drivecut-render-complete-${input.jobId || input.fileName}`,
  };
}

export function buildRenderFailedDesktopNotification(input: {
  reason?: string;
  presetLabel?: string;
  exportFormat?: 'mp4' | 'webm';
  jobId?: string;
}): DesktopRenderNotificationPayload {
  const cleanReason =
    (input.reason || '').trim() ||
    'An unexpected error occurred while rendering your video.';
  const contextParts = [
    input.presetLabel?.trim(),
    input.exportFormat ? `.${input.exportFormat}` : undefined,
  ].filter(Boolean);
  const body =
    contextParts.length > 0
      ? `${contextParts.join(' · ')} — ${cleanReason}`
      : cleanReason;

  return {
    title: 'Video render failed',
    body,
    tag: `drivecut-render-failed-${input.jobId || Date.now()}`,
  };
}

export function sendDesktopRenderNotification(
  payload: DesktopRenderNotificationPayload,
  options: SendDesktopNotificationOptions
): SendDesktopNotificationResult {
  if (!options.enabled) {
    return { sent: false, reason: 'disabled' };
  }

  const api =
    options.notificationApi !== undefined
      ? options.notificationApi
      : getDefaultNotificationApi();
  if (!api) {
    return { sent: false, reason: 'unsupported' };
  }

  if (getDesktopNotificationPermission(api) !== 'granted') {
    return { sent: false, reason: 'permission-not-granted' };
  }

  if (options.onlyWhenBackgrounded) {
    const doc =
      options.doc !== undefined
        ? options.doc
        : typeof document !== 'undefined'
          ? document
          : null;
    if (!isAppTabUnfocused(doc)) {
      return { sent: false, reason: 'tab-focused' };
    }
  }

  try {
    const notification = new api(payload.title, {
      body: payload.body,
      tag: payload.tag,
      icon: '/pwa-192x192.png',
    });
    const win =
      options.win !== undefined
        ? options.win
        : typeof window !== 'undefined'
          ? window
          : null;

    notification.onclick = () => {
      try {
        win?.focus();
      } catch {
        // ignore focus restrictions
      }
      options.onClick?.();
      try {
        notification.close?.();
      } catch {
        // ignore close error
      }
    };

    return { sent: true };
  } catch {
    return { sent: false, reason: 'error' };
  }
}
