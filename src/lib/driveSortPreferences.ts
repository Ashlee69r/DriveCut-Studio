import { SortDirection, SortField } from '../types/drive';

export interface DriveSortPreference {
  field: SortField;
  direction: SortDirection;
}

export interface DriveSortOptionMeta {
  field: 'name' | 'modifiedTime' | 'size';
  label: string;
  defaultDirection: SortDirection;
  ascLabel: string;
  descLabel: string;
}

export const DRIVE_SORT_OPTIONS: readonly DriveSortOptionMeta[] = [
  {
    field: 'name',
    label: 'Name',
    defaultDirection: 'asc',
    ascLabel: 'A–Z',
    descLabel: 'Z–A',
  },
  {
    field: 'modifiedTime',
    label: 'Date Modified',
    defaultDirection: 'desc',
    ascLabel: 'Oldest first',
    descLabel: 'Newest first',
  },
  {
    field: 'size',
    label: 'Size',
    defaultDirection: 'desc',
    ascLabel: 'Smallest first',
    descLabel: 'Largest first',
  },
] as const;

export const DEFAULT_DRIVE_SORT_PREFERENCE: DriveSortPreference = {
  field: 'name',
  direction: 'asc',
};

const STORAGE_KEY_PREFIX = 'drivecut_drive_sort_pref_v1';
const VALID_SORT_FIELDS = new Set<SortField>(['name', 'modifiedTime', 'size', 'owner']);
const VALID_SORT_DIRECTIONS = new Set<SortDirection>(['asc', 'desc']);

export function getDriveSortStorageKey(userKey: string): string {
  const safeUser = (userKey || 'default').trim() || 'default';
  return `${STORAGE_KEY_PREFIX}::${safeUser}`;
}

function resolveBrowserStorage(storage?: Pick<Storage, 'getItem' | 'setItem'>): Pick<Storage, 'getItem' | 'setItem'> | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadDriveSortPreference(
  userKey: string,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
): DriveSortPreference {
  const targetStorage = resolveBrowserStorage(storage);
  if (!targetStorage) return { ...DEFAULT_DRIVE_SORT_PREFERENCE };

  try {
    const raw = targetStorage.getItem(getDriveSortStorageKey(userKey));
    if (!raw) return { ...DEFAULT_DRIVE_SORT_PREFERENCE };

    const parsed = JSON.parse(raw) as Partial<DriveSortPreference> | null;
    if (
      parsed &&
      typeof parsed.field === 'string' &&
      VALID_SORT_FIELDS.has(parsed.field as SortField) &&
      typeof parsed.direction === 'string' &&
      VALID_SORT_DIRECTIONS.has(parsed.direction as SortDirection)
    ) {
      return {
        field: parsed.field as SortField,
        direction: parsed.direction as SortDirection,
      };
    }
  } catch {
    // Ignore malformed JSON or restricted storage environments
  }

  return { ...DEFAULT_DRIVE_SORT_PREFERENCE };
}

export function saveDriveSortPreference(
  userKey: string,
  preference: DriveSortPreference,
  storage?: Pick<Storage, 'getItem' | 'setItem'>
): void {
  const targetStorage = resolveBrowserStorage(storage);
  if (!targetStorage) return;

  try {
    targetStorage.setItem(
      getDriveSortStorageKey(userKey),
      JSON.stringify({
        field: VALID_SORT_FIELDS.has(preference.field)
          ? preference.field
          : DEFAULT_DRIVE_SORT_PREFERENCE.field,
        direction: VALID_SORT_DIRECTIONS.has(preference.direction)
          ? preference.direction
          : DEFAULT_DRIVE_SORT_PREFERENCE.direction,
      })
    );
  } catch {
    // Ignore storage quota or security errors
  }
}

export function getDefaultSortDirection(field: SortField): SortDirection {
  return field === 'modifiedTime' || field === 'size' ? 'desc' : 'asc';
}

export function selectDriveSortField(
  current: DriveSortPreference,
  nextField: SortField
): DriveSortPreference {
  if (current.field === nextField) {
    return {
      field: nextField,
      direction: current.direction === 'asc' ? 'desc' : 'asc',
    };
  }
  return {
    field: nextField,
    direction: getDefaultSortDirection(nextField),
  };
}

export function getDriveSortDisplay(pref: DriveSortPreference): {
  fieldLabel: string;
  directionLabel: string;
  ascLabel: string;
  descLabel: string;
} {
  const matched = DRIVE_SORT_OPTIONS.find((opt) => opt.field === pref.field);
  if (matched) {
    return {
      fieldLabel: matched.label,
      directionLabel: pref.direction === 'asc' ? matched.ascLabel : matched.descLabel,
      ascLabel: matched.ascLabel,
      descLabel: matched.descLabel,
    };
  }

  return {
    fieldLabel: 'Owner',
    directionLabel: pref.direction === 'asc' ? 'A–Z' : 'Z–A',
    ascLabel: 'A–Z',
    descLabel: 'Z–A',
  };
}
