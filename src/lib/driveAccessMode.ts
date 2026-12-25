import type { DriveFile } from '../types/drive';

export type DriveAccessMode = 'full-drive' | 'instant-picker';

export const DRIVE_INSTANT_PICKER_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

export const DRIVE_FULL_WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const DRIVE_ACCESS_MODE_STORAGE_KEY = 'drivecut_drive_access_mode_v1';

export function getScopesForDriveAccessMode(mode: DriveAccessMode): string[] {
  return mode === 'instant-picker'
    ? [...DRIVE_INSTANT_PICKER_SCOPES]
    : [...DRIVE_FULL_WORKSPACE_SCOPES];
}

export function loadDriveAccessMode(): DriveAccessMode {
  if (typeof window === 'undefined' || !window.localStorage) {
    return 'full-drive';
  }
  try {
    const raw = window.localStorage.getItem(DRIVE_ACCESS_MODE_STORAGE_KEY);
    return raw === 'instant-picker' ? 'instant-picker' : 'full-drive';
  } catch {
    return 'full-drive';
  }
}

export function saveDriveAccessMode(mode: DriveAccessMode): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DRIVE_ACCESS_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage quota failures
  }
}

/**
 * Resolves the top-most ancestor origin for Google Picker iframe handshakes,
 * required when running inside embedded preview iframes.
 */
export function resolveGooglePickerOrigin(
  loc?: Pick<Location, 'origin' | 'ancestorOrigins'>
): string {
  const target = loc ?? (typeof window !== 'undefined' ? window.location : undefined);
  if (!target) return '';
  if (target.ancestorOrigins && target.ancestorOrigins.length > 0) {
    return target.ancestorOrigins[target.ancestorOrigins.length - 1];
  }
  return target.origin;
}

export interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  url?: string;
  iconUrl?: string;
  lastEditedUtc?: number;
}

export function mapPickerDocToDriveFile(doc: GooglePickerDoc): DriveFile {
  return {
    id: doc.id,
    name: doc.name || 'Untitled Drive File',
    mimeType: doc.mimeType || 'application/octet-stream',
    size: typeof doc.sizeBytes === 'number' ? String(doc.sizeBytes) : undefined,
    webViewLink: doc.url,
    iconLink: doc.iconUrl,
    modifiedTime:
      typeof doc.lastEditedUtc === 'number'
        ? new Date(doc.lastEditedUtc).toISOString()
        : undefined,
  };
}

interface GooglePickerGlobal {
  gapi?: {
    load: (api: string, cb: () => void | { callback: () => void; onerror?: () => void }) => void;
  };
  google?: {
    picker?: {
      Action: { PICKED: string; CANCEL: string };
      Feature: { MULTISELECT_ENABLED: string; SUPPORT_DRIVES: string };
      ViewId: { DOCS: string; DOCS_IMAGES_AND_VIDEOS: string };
      DocsView: new (viewId?: string) => {
        setIncludeFolders: (flag: boolean) => unknown;
        setSelectFolderEnabled: (flag: boolean) => unknown;
        setMimeTypes: (mimes: string) => unknown;
      };
      PickerBuilder: new () => {
        addView: (view: unknown) => unknown;
        enableFeature: (feature: string) => unknown;
        setOAuthToken: (token: string) => unknown;
        setOrigin: (origin: string) => unknown;
        setTitle: (title: string) => unknown;
        setCallback: (cb: (data: { action: string; docs?: GooglePickerDoc[] }) => void) => unknown;
        build: () => { setVisible: (visible: boolean) => void };
      };
    };
  };
  __DRIVECUT_E2E_PICKER_DOCS__?: GooglePickerDoc[];
}

let pickerLoaderPromise: Promise<void> | null = null;

function ensureGooglePickerLoaded(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Picker is only available in a browser.'));
  }

  const win = window as unknown as GooglePickerGlobal;
  if (win.google?.picker?.PickerBuilder) {
    return Promise.resolve();
  }

  if (pickerLoaderPromise) {
    return pickerLoaderPromise;
  }

  pickerLoaderPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!win.gapi || typeof win.gapi.load !== 'function') {
        pickerLoaderPromise = null;
        reject(new Error('Google API script loaded without gapi.load support.'));
        return;
      }
      win.gapi.load('picker', () => {
        if (win.google?.picker?.PickerBuilder) {
          resolve();
        } else {
          pickerLoaderPromise = null;
          reject(new Error('Google Picker library failed to initialize.'));
        }
      });
    };

    if (win.gapi) {
      loadPickerModule();
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existingScript) {
      existingScript.addEventListener('load', loadPickerModule, { once: true });
      existingScript.addEventListener(
        'error',
        () => {
          pickerLoaderPromise = null;
          reject(new Error('Unable to load Google Picker script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoaderPromise = null;
      reject(new Error('Unable to load Google Picker script.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoaderPromise;
}

export interface OpenGooglePickerOptions {
  title?: string;
  multiSelect?: boolean;
  mediaOnly?: boolean;
}

/**
 * Opens Google Picker with the user's active OAuth access token (no developer key required)
 * and returns the selected Drive files mapped into DriveFile records.
 */
export async function openGoogleDrivePicker(
  accessToken: string,
  options: OpenGooglePickerOptions = {}
): Promise<DriveFile[]> {
  const win = window as unknown as GooglePickerGlobal;

  if (
    import.meta.env.VITE_E2E_TEST === 'true' &&
    Array.isArray(win.__DRIVECUT_E2E_PICKER_DOCS__)
  ) {
    return win.__DRIVECUT_E2E_PICKER_DOCS__.map(mapPickerDocToDriveFile);
  }

  if (!accessToken || !accessToken.trim()) {
    throw new Error('Sign in with Google before opening Google Picker.');
  }

  await ensureGooglePickerLoaded();
  const pickerApi = win.google?.picker;
  if (!pickerApi) {
    throw new Error('Google Picker is unavailable in this browser.');
  }

  const pickerOrigin = resolveGooglePickerOrigin();

  return new Promise<DriveFile[]>((resolve) => {
    const builder = new pickerApi.PickerBuilder();

    if (options.mediaOnly && pickerApi.DocsView) {
      const mediaView = new pickerApi.DocsView(pickerApi.ViewId.DOCS);
      mediaView.setIncludeFolders(true);
      mediaView.setMimeTypes(
        'video/mp4,video/webm,video/quicktime,video/x-matroska,image/jpeg,image/png,image/webp,image/gif,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/webm'
      );
      builder.addView(mediaView);
    } else {
      builder.addView(pickerApi.ViewId.DOCS);
    }

    if (options.multiSelect !== false && pickerApi.Feature?.MULTISELECT_ENABLED) {
      builder.enableFeature(pickerApi.Feature.MULTISELECT_ENABLED);
    }
    if (pickerApi.Feature?.SUPPORT_DRIVES) {
      builder.enableFeature(pickerApi.Feature.SUPPORT_DRIVES);
    }

    builder.setOAuthToken(accessToken);
    if (pickerOrigin) {
      builder.setOrigin(pickerOrigin);
    }
    if (options.title) {
      builder.setTitle(options.title);
    }

    builder.setCallback((data) => {
      if (data.action === pickerApi.Action.PICKED && Array.isArray(data.docs)) {
        resolve(data.docs.map(mapPickerDocToDriveFile));
      } else if (data.action === pickerApi.Action.CANCEL) {
        resolve([]);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}
