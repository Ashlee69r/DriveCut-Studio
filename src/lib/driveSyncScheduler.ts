import {
  DriveTransferConflictPolicy,
  DriveTransferDestinationTarget,
  DriveTransferExecutionResult,
  executeDriveToDriveTransfer,
  listAccountItems,
} from './driveTransfer';

export interface ScheduledSyncDestination {
  id: string;
  accountId: string;
  email: string;
  displayName: string;
  folderId: string;
  folderName: string;
}

export interface ScheduledSyncRunRecord {
  ranAt: number;
  status: 'success' | 'partial' | 'error';
  copiedCount: number;
  skippedCount: number;
  failedCount: number;
  bytesTransferred: number;
  summary: string;
}

export interface ScheduledDriveSyncRule {
  id: string;
  name: string;
  sourceAccountId: string;
  sourceEmail: string;
  sourceFolderId: string;
  sourceFolderName: string;
  destinations: ScheduledSyncDestination[];
  intervalMinutes: number; // e.g., 60, 360, 1440, 10080
  conflictPolicy: DriveTransferConflictPolicy;
  enabled: boolean;
  createdAt: number;
  lastRunAt: number | null;
  nextRunAt: number;
  lastStatus: 'idle' | 'success' | 'partial' | 'error';
  lastSummary: string;
  runHistory: ScheduledSyncRunRecord[];
}

export const SYNC_INTERVAL_PRESETS = [
  { minutes: 60, label: 'Every Hour' },
  { minutes: 360, label: 'Every 6 Hours' },
  { minutes: 1440, label: 'Daily (24h)' },
  { minutes: 10080, label: 'Weekly (7d)' },
] as const;

const STORAGE_PREFIX = 'drivecut_scheduled_sync_rules_v1:';
const MAX_HISTORY_PER_RULE = 10;

function getStorageKey(userCacheKey: string): string {
  return `${STORAGE_PREFIX}${(userCacheKey || 'default').trim().toLowerCase()}`;
}

export function computeNextSyncRunAt(fromMs: number, intervalMinutes: number): number {
  const safeInterval = Math.max(5, Number.isFinite(intervalMinutes) ? intervalMinutes : 60);
  return fromMs + safeInterval * 60 * 1000;
}

export function createScheduledSyncRule(input: {
  name: string;
  sourceAccountId: string;
  sourceEmail: string;
  sourceFolderId: string;
  sourceFolderName: string;
  destinations: ScheduledSyncDestination[];
  intervalMinutes: number;
  conflictPolicy?: DriveTransferConflictPolicy;
  now?: number;
}): ScheduledDriveSyncRule {
  const now = input.now ?? Date.now();
  const safeInterval = Math.max(5, Math.round(input.intervalMinutes || 60));
  return {
    id: `sync-${now}-${Math.random().toString(36).slice(2, 7)}`,
    name: input.name.trim() || `${input.sourceFolderName} Mirror`,
    sourceAccountId: input.sourceAccountId,
    sourceEmail: input.sourceEmail,
    sourceFolderId: input.sourceFolderId,
    sourceFolderName: input.sourceFolderName,
    destinations: input.destinations.map((d) => ({ ...d })),
    intervalMinutes: safeInterval,
    conflictPolicy: input.conflictPolicy ?? 'skip-existing',
    enabled: true,
    createdAt: now,
    lastRunAt: null,
    nextRunAt: computeNextSyncRunAt(now, safeInterval),
    lastStatus: 'idle',
    lastSummary: 'Scheduled — awaiting first sync run.',
    runHistory: [],
  };
}

export function loadScheduledSyncRules(userCacheKey: string): ScheduledDriveSyncRule[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(userCacheKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (r): r is ScheduledDriveSyncRule =>
        Boolean(r && typeof r.id === 'string' && typeof r.sourceAccountId === 'string')
    );
  } catch {
    return [];
  }
}

export function saveScheduledSyncRules(
  userCacheKey: string,
  rules: ScheduledDriveSyncRule[]
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(getStorageKey(userCacheKey), JSON.stringify(rules));
  } catch {
    // Ignore storage quota errors
  }
}

export function getDueSyncRules(
  rules: ScheduledDriveSyncRule[],
  now = Date.now()
): ScheduledDriveSyncRule[] {
  return rules.filter((r) => r.enabled && r.destinations.length > 0 && now >= r.nextRunAt);
}

export function recordScheduledSyncRun(
  rule: ScheduledDriveSyncRule,
  record: ScheduledSyncRunRecord,
  now = Date.now()
): ScheduledDriveSyncRule {
  return {
    ...rule,
    lastRunAt: record.ranAt,
    nextRunAt: computeNextSyncRunAt(now, rule.intervalMinutes),
    lastStatus: record.status,
    lastSummary: record.summary,
    runHistory: [record, ...(rule.runHistory ?? [])].slice(0, MAX_HISTORY_PER_RULE),
  };
}

export interface ExecuteSyncRuleDependencies {
  getAccessTokenForAccount: (accountId: string) => string | null;
  listChildren?: typeof listAccountItems;
  transferExecutor?: typeof executeDriveToDriveTransfer;
}

/**
 * Runs a single recurring multi-account Drive-to-Drive sync rule using strict per-account
 * in-memory OAuth Bearer tokens. Always runs in non-destructive `copy` mode (default `skip-existing`
 * delta sync) so source files are never deleted automatically.
 */
export async function executeScheduledSyncRule(
  rule: ScheduledDriveSyncRule,
  deps: ExecuteSyncRuleDependencies,
  now = Date.now()
): Promise<{ updatedRule: ScheduledDriveSyncRule; result?: DriveTransferExecutionResult }> {
  const sourceToken = deps.getAccessTokenForAccount(rule.sourceAccountId);
  if (!sourceToken) {
    const summary = `Source account (${rule.sourceEmail}) is not signed in. Reconnect to run sync.`;
    return {
      updatedRule: recordScheduledSyncRun(
        rule,
        {
          ranAt: now,
          status: 'error',
          copiedCount: 0,
          skippedCount: 0,
          failedCount: 1,
          bytesTransferred: 0,
          summary,
        },
        now
      ),
    };
  }

  const resolvedDestinations: DriveTransferDestinationTarget[] = [];
  const missingDestEmails: string[] = [];

  for (const dest of rule.destinations) {
    const token = deps.getAccessTokenForAccount(dest.accountId);
    if (!token) {
      missingDestEmails.push(dest.email);
      continue;
    }
    resolvedDestinations.push({
      id: dest.id,
      accountId: dest.accountId,
      email: dest.email,
      displayName: dest.displayName || dest.email,
      accessToken: token,
      folderId: dest.folderId,
      folderName: dest.folderName,
    });
  }

  if (resolvedDestinations.length === 0) {
    const summary = `Destination account(s) disconnected (${missingDestEmails.join(', ')}). Reconnect to sync.`;
    return {
      updatedRule: recordScheduledSyncRun(
        rule,
        {
          ranAt: now,
          status: 'error',
          copiedCount: 0,
          skippedCount: 0,
          failedCount: rule.destinations.length,
          bytesTransferred: 0,
          summary,
        },
        now
      ),
    };
  }

  try {
    const listFn = deps.listChildren ?? listAccountItems;
    const transferFn = deps.transferExecutor ?? executeDriveToDriveTransfer;
    const items = await listFn(sourceToken, rule.sourceFolderId);

    if (items.length === 0) {
      const summary = `Source folder "${rule.sourceFolderName}" has 0 items to sync.`;
      return {
        updatedRule: recordScheduledSyncRun(
          rule,
          {
            ranAt: now,
            status: missingDestEmails.length > 0 ? 'partial' : 'success',
            copiedCount: 0,
            skippedCount: 0,
            failedCount: missingDestEmails.length,
            bytesTransferred: 0,
            summary,
          },
          now
        ),
      };
    }

    const result = await transferFn({
      source: {
        accountId: rule.sourceAccountId,
        email: rule.sourceEmail,
        displayName: rule.sourceEmail,
        accessToken: sourceToken,
      },
      destinations: resolvedDestinations,
      items,
      operation: 'copy',
      conflictPolicy: rule.conflictPolicy,
    });

    const failedTotal = result.failed.length + missingDestEmails.length;
    const status: ScheduledSyncRunRecord['status'] =
      failedTotal === 0
        ? 'success'
        : result.completed.length > 0 || result.skipped.length > 0
          ? 'partial'
          : 'error';
    const summary = `Copied ${result.completed.length}, skipped ${result.skipped.length}${
      failedTotal > 0 ? `, failed ${failedTotal}` : ''
    }.`;

    return {
      result,
      updatedRule: recordScheduledSyncRun(
        rule,
        {
          ranAt: now,
          status,
          copiedCount: result.completed.length,
          skippedCount: result.skipped.length,
          failedCount: failedTotal,
          bytesTransferred: result.totalBytesTransferred,
          summary,
        },
        now
      ),
    };
  } catch (err) {
    const summary = err instanceof Error ? err.message : 'Scheduled sync failed.';
    return {
      updatedRule: recordScheduledSyncRun(
        rule,
        {
          ranAt: now,
          status: 'error',
          copiedCount: 0,
          skippedCount: 0,
          failedCount: 1,
          bytesTransferred: 0,
          summary,
        },
        now
      ),
    };
  }
}
