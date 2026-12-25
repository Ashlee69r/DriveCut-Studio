import { FolderLabel, TaggedFolderEntry } from '../types/drive';

export const LABEL_COLOR_PALETTE: { name: string; hex: string }[] = [
  { name: 'Cobalt', hex: '#2563EB' },
  { name: 'Emerald', hex: '#059669' },
  { name: 'Amber', hex: '#D97706' },
  { name: 'Crimson', hex: '#DC2626' },
  { name: 'Indigo', hex: '#4F46E5' },
  { name: 'Teal', hex: '#0D9488' },
  { name: 'Rose', hex: '#E11D48' },
  { name: 'Slate', hex: '#475569' },
];

export const DEFAULT_FOLDER_LABELS: FolderLabel[] = [
  { id: 'lbl-priority', name: 'Priority', color: '#DC2626' },
  { id: 'lbl-shared-media', name: 'Shared Media', color: '#2563EB' },
  { id: 'lbl-client', name: 'Client Assets', color: '#059669' },
  { id: 'lbl-archive', name: 'Archive', color: '#D97706' },
];

export interface FolderTagStoreState {
  labels: FolderLabel[];
  taggedFolders: Record<string, TaggedFolderEntry>;
}

function getStorageKey(userKey: string): string {
  return `drivecut_folder_tags_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function loadFolderTagStore(userKey: string): FolderTagStoreState {
  try {
    const storage = getStorage();
    const raw = storage?.getItem(getStorageKey(userKey));
    if (!raw) {
      return {
        labels: DEFAULT_FOLDER_LABELS,
        taggedFolders: {},
      };
    }
    const parsed = JSON.parse(raw) as Partial<FolderTagStoreState>;
    return {
      labels:
        Array.isArray(parsed.labels) && parsed.labels.length > 0
          ? parsed.labels
          : DEFAULT_FOLDER_LABELS,
      taggedFolders:
        parsed.taggedFolders && typeof parsed.taggedFolders === 'object'
          ? parsed.taggedFolders
          : {},
    };
  } catch {
    return {
      labels: DEFAULT_FOLDER_LABELS,
      taggedFolders: {},
    };
  }
}

export function saveFolderTagStore(userKey: string, state: FolderTagStoreState): void {
  try {
    getStorage()?.setItem(getStorageKey(userKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}
