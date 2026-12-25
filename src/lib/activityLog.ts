import {
  ActivityActionType,
  ActivityLogEntry,
  LogActivityInput,
} from '../types/drive';

const MAX_ACTIVITY_ENTRIES = 250;

export const ACTIVITY_ACTION_LABELS: Record<ActivityActionType, string> = {
  upload: 'Uploaded',
  rename: 'Renamed',
  delete: 'Moved to Trash',
  move: 'Moved',
  duplicate: 'Duplicated',
  'create-folder': 'Created Folder',
  shortcut: 'Shortcut Added',
  star: 'Starred',
  share: 'Shared',
  'offline-sync': 'Offline Sync',
  transfer: 'Drive Transfer',
};

function getStorageKey(userKey: string): string {
  return `drivecut_activity_log_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function loadActivityLog(userKey: string): ActivityLogEntry[] {
  try {
    const raw = getStorage()?.getItem(getStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, MAX_ACTIVITY_ENTRIES);
  } catch {
    return [];
  }
}

export function saveActivityLog(
  userKey: string,
  entries: ActivityLogEntry[]
): void {
  try {
    getStorage()?.setItem(
      getStorageKey(userKey),
      JSON.stringify(entries.slice(0, MAX_ACTIVITY_ENTRIES))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function createActivityEntry(input: LogActivityInput): ActivityLogEntry {
  return {
    ...input,
    id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
  };
}

export function escapeCsvCell(val: string | number | undefined | null): string {
  if (val === undefined || val === null) return '';
  let str = String(val);

  // Neutralize spreadsheet formula injection when opened in Excel / Sheets
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  if (
    str.includes(',') ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r')
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatCsvTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp)) return '';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString();
}

export function buildActivityLogCsv(
  entries: ActivityLogEntry[],
  options: { includeBom?: boolean } = {}
): string {
  const { includeBom = true } = options;
  const headers = [
    'Timestamp',
    'Action',
    'Item Name',
    'Location / Folder',
    'Size (Bytes)',
    'Details',
    'Status',
  ];

  const rows = entries.map((entry) => [
    formatCsvTimestamp(entry.timestamp),
    ACTIVITY_ACTION_LABELS[entry.action] || entry.action,
    entry.itemName,
    entry.folderName || '',
    entry.fileSize ?? '',
    entry.details || '',
    entry.status === 'success' ? 'Completed' : 'Failed',
  ]);

  const body = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ].join('\r\n');

  return includeBom ? `\uFEFF${body}` : body;
}

export function formatActivityCsvFilename(
  date: Date = new Date(),
  suffix?: string
): string {
  const isoDate = Number.isNaN(date.getTime())
    ? new Date().toISOString().slice(0, 10)
    : date.toISOString().slice(0, 10);
  const cleanSuffix = suffix
    ? `-${suffix.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-|-$/g, '')}`
    : '';
  return `drivecut-activity-log${cleanSuffix}-${isoDate}.csv`;
}
