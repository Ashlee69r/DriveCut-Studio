import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  Copy,
  File as FileIcon,
  Folder,
  FolderInput,
  FolderPlus,
  HardDrive,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  DriveFile,
  LogActivityInput,
  PendingConfirmation,
  ToastItem,
} from '../types/drive';
import {
  connectAdditionalGoogleAccount,
  ConnectedDriveAccount,
  disconnectAdditionalAccount,
  getAccountAccessToken,
  getAccountTokenRemainingMs,
  getConnectedAccounts,
  refreshGoogleAccountSession,
} from '../lib/auth';
import {
  buildDriveTransferPlan,
  classifyTransferTransport,
  createFolderForAccount,
  DriveTransferConflictPolicy,
  DriveTransferDestinationTarget,
  DriveTransferExecutionResult,
  DriveTransferOperation,
  DriveTransferProgress,
  executeDriveToDriveTransfer,
  formatTransportLabel,
  listAccountFolders,
  listAccountItems,
} from '../lib/driveTransfer';
import { formatBytes, formatRelativeDate, isFolder } from '../lib/format';
import {
  createScheduledSyncRule,
  executeScheduledSyncRule,
  getDueSyncRules,
  loadScheduledSyncRules,
  saveScheduledSyncRules,
  ScheduledDriveSyncRule,
  SYNC_INTERVAL_PRESETS,
} from '../lib/driveSyncScheduler';

interface DriveTransferViewProps {
  isOnline?: boolean;
  initialSourceFiles?: DriveFile[];
  onClearInitialSourceFiles?: () => void;
  onRequestConfirmation: (confirmation: PendingConfirmation) => void;
  onLogActivity?: (entry: LogActivityInput) => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
  onDriveMutated?: () => void;
}

interface DestinationRowState {
  id: string;
  accountId: string;
  folderId: string;
  folderName: string;
  folders: DriveFile[];
  loadingFolders: boolean;
  error: string | null;
}

export const DriveTransferView: React.FC<DriveTransferViewProps> = ({
  isOnline = true,
  initialSourceFiles = [],
  onClearInitialSourceFiles,
  onRequestConfirmation,
  onLogActivity,
  onNotify,
  onDriveMutated,
}) => {
  const [accounts, setAccounts] = useState<ConnectedDriveAccount[]>(() =>
    getConnectedAccounts()
  );
  const [connectingAccount, setConnectingAccount] = useState(false);
  const [refreshingAccountId, setRefreshingAccountId] = useState<string | null>(null);
  const [clockNow, setClockNow] = useState<number>(() => Date.now());
  const [accountError, setAccountError] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setClockNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const primaryAccount = accounts[0] ?? null;

  // Source browser state
  const [sourceAccountId, setSourceAccountId] = useState<string>(
    () => primaryAccount?.id || ''
  );
  const [sourceBreadcrumbs, setSourceBreadcrumbs] = useState<
    Array<{ id: string; name: string }>
  >([{ id: 'root', name: 'My Drive' }]);
  const [sourceItems, setSourceItems] = useState<DriveFile[]>([]);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [sourceSearch, setSourceSearch] = useState('');
  const [selectedSourceMap, setSelectedSourceMap] = useState<
    Record<string, DriveFile>
  >({});

  // Transfer options
  const [operation, setOperation] = useState<DriveTransferOperation>('copy');
  const [conflictPolicy, setConflictPolicy] =
    useState<DriveTransferConflictPolicy>('keep-both');

  // Scheduled recurring multi-account Drive sync rules
  const syncUserKey = primaryAccount?.email || primaryAccount?.id || 'default';
  const [syncRules, setSyncRules] = useState<ScheduledDriveSyncRule[]>(() =>
    loadScheduledSyncRules(syncUserKey)
  );
  const [newSyncRuleName, setNewSyncRuleName] = useState('');
  const [newSyncIntervalMin, setNewSyncIntervalMin] = useState<number>(360);
  const [runningSyncRuleId, setRunningSyncRuleId] = useState<string | null>(null);
  const syncRulesRef = useRef<ScheduledDriveSyncRule[]>(syncRules);
  syncRulesRef.current = syncRules;

  useEffect(() => {
    setSyncRules(loadScheduledSyncRules(syncUserKey));
  }, [syncUserKey]);

  const persistSyncRules = useCallback(
    (next: ScheduledDriveSyncRule[]) => {
      setSyncRules(next);
      saveScheduledSyncRules(syncUserKey, next);
    },
    [syncUserKey]
  );

  const handleRunSyncRule = useCallback(
    async (rule: ScheduledDriveSyncRule, silent = false) => {
      if (runningSyncRuleId) return;
      setRunningSyncRuleId(rule.id);
      try {
        const { updatedRule } = await executeScheduledSyncRule(rule, {
          getAccessTokenForAccount: getAccountAccessToken,
        });
        const nextList = syncRulesRef.current.map((r) =>
          r.id === rule.id ? updatedRule : r
        );
        persistSyncRules(nextList);
        if (!silent) {
          onNotify?.({
            variant: updatedRule.lastStatus === 'error' ? 'error' : 'success',
            title: `Sync Rule "${rule.name}" Finished`,
            description: updatedRule.lastSummary,
          });
        }
        if (updatedRule.lastStatus !== 'error') {
          onDriveMutated?.();
        }
      } finally {
        setRunningSyncRuleId(null);
      }
    },
    [runningSyncRuleId, persistSyncRules, onNotify, onDriveMutated]
  );

  // Automatic 60-second due-rule background checker while signed in and online
  useEffect(() => {
    if (!isOnline || accounts.length === 0) return;
    const timer = window.setInterval(() => {
      if (runningSyncRuleId) return;
      const due = getDueSyncRules(syncRulesRef.current, Date.now());
      if (due.length > 0) {
        void handleRunSyncRule(due[0], true);
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [isOnline, accounts.length, runningSyncRuleId, handleRunSyncRule]);

  const handleCreateSyncRuleFromCurrent = () => {
    const activeSourceAcc = accounts.find((a) => a.id === sourceAccountId);
    if (!activeSourceAcc || destinations.length === 0) return;
    const currentFolder =
      sourceBreadcrumbs[sourceBreadcrumbs.length - 1] ?? { id: 'root', name: 'My Drive' };
    const destConfigs = destinations
      .map((d) => {
        const acc = accounts.find((a) => a.id === d.accountId);
        if (!acc) return null;
        return {
          id: d.id,
          accountId: acc.id,
          email: acc.email,
          displayName: acc.displayName,
          folderId: d.folderId,
          folderName: d.folderName,
        };
      })
      .filter((d): d is NonNullable<typeof d> => d !== null);

    if (destConfigs.length === 0) return;
    const rule = createScheduledSyncRule({
      name:
        newSyncRuleName.trim() ||
        `${currentFolder.name} → ${destConfigs.map((d) => d.folderName).join(' + ')}`,
      sourceAccountId: activeSourceAcc.id,
      sourceEmail: activeSourceAcc.email,
      sourceFolderId: currentFolder.id,
      sourceFolderName: currentFolder.name,
      destinations: destConfigs,
      intervalMinutes: newSyncIntervalMin,
      conflictPolicy: 'skip-existing',
    });
    persistSyncRules([rule, ...syncRules]);
    setNewSyncRuleName('');
    onNotify?.({
      variant: 'success',
      title: 'Scheduled Sync Rule Saved',
      description: `"${rule.name}" will sync every ${
        SYNC_INTERVAL_PRESETS.find((p) => p.minutes === rule.intervalMinutes)?.label ??
        `${rule.intervalMinutes}m`
      }.`,
    });
  };

  // Destination rows (supports 1 or more destinations across same and/or different accounts)
  const [destinations, setDestinations] = useState<DestinationRowState[]>(() => {
    const initialId = primaryAccount?.id || '';
    return initialId
      ? [
          {
            id: 'dest-1',
            accountId: initialId,
            folderId: 'root',
            folderName: 'My Drive',
            folders: [],
            loadingFolders: false,
            error: null,
          },
        ]
      : [];
  });

  // Inline new folder state per destination row
  const [creatingFolderForDestId, setCreatingFolderForDestId] = useState<
    string | null
  >(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolderBusy, setCreatingFolderBusy] = useState(false);

  // Active execution & results state
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferProgress, setTransferProgress] =
    useState<DriveTransferProgress | null>(null);
  const [lastResult, setLastResult] =
    useState<DriveTransferExecutionResult | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Keep accounts synchronized with auth module on mount
  useEffect(() => {
    const current = getConnectedAccounts();
    setAccounts(current);
    if (!sourceAccountId && current[0]) {
      setSourceAccountId(current[0].id);
    }
    if (destinations.length === 0 && current[0]) {
      setDestinations([
        {
          id: 'dest-1',
          accountId: current[0].id,
          folderId: 'root',
          folderName: 'My Drive',
          folders: [],
          loadingFolders: false,
          error: null,
        },
      ]);
    }
  }, [sourceAccountId, destinations.length]);

  // Consume initial files sent from DriveBrowser
  useEffect(() => {
    if (initialSourceFiles.length === 0) return;
    const nextMap: Record<string, DriveFile> = {};
    for (const file of initialSourceFiles) {
      nextMap[file.id] = file;
    }
    setSelectedSourceMap((prev) => ({ ...prev, ...nextMap }));
    onClearInitialSourceFiles?.();
  }, [initialSourceFiles, onClearInitialSourceFiles]);

  const currentSourceFolder =
    sourceBreadcrumbs[sourceBreadcrumbs.length - 1] || {
      id: 'root',
      name: 'My Drive',
    };

  const loadSourceDirectory = useCallback(async () => {
    if (!sourceAccountId || !isOnline) return;
    const token = getAccountAccessToken(sourceAccountId);
    if (!token) {
      setSourceError('Session token unavailable. Reconnect this Google account.');
      return;
    }

    setSourceLoading(true);
    setSourceError(null);
    try {
      const items = await listAccountItems(token, currentSourceFolder.id);
      setSourceItems(items);
    } catch (err) {
      setSourceError(
        err instanceof Error ? err.message : 'Failed to load source Drive files.'
      );
    } finally {
      setSourceLoading(false);
    }
  }, [sourceAccountId, currentSourceFolder.id, isOnline]);

  useEffect(() => {
    void loadSourceDirectory();
  }, [loadSourceDirectory]);

  const loadFoldersForDestination = useCallback(
    async (destId: string, accountId: string) => {
      if (!accountId || !isOnline) return;
      const token = getAccountAccessToken(accountId);
      if (!token) return;

      setDestinations((prev) =>
        prev.map((row) =>
          row.id === destId
            ? { ...row, loadingFolders: true, error: null }
            : row
        )
      );

      try {
        const folders = await listAccountFolders(token, 'root');
        setDestinations((prev) =>
          prev.map((row) =>
            row.id === destId
              ? { ...row, folders, loadingFolders: false, error: null }
              : row
          )
        );
      } catch (err) {
        setDestinations((prev) =>
          prev.map((row) =>
            row.id === destId
              ? {
                  ...row,
                  loadingFolders: false,
                  error:
                    err instanceof Error
                      ? err.message
                      : 'Failed to load destination folders.',
                }
              : row
          )
        );
      }
    },
    [isOnline]
  );

  // Load destination folders whenever destination account list initializes or changes
  const destAccountSignature = destinations
    .map((d) => `${d.id}:${d.accountId}`)
    .join('|');
  useEffect(() => {
    for (const row of destinations) {
      if (row.accountId && row.folders.length === 0 && !row.loadingFolders && !row.error) {
        void loadFoldersForDestination(row.id, row.accountId);
      }
    }
  }, [destAccountSignature, loadFoldersForDestination, destinations]);

  const handleConnectAdditionalAccount = async () => {
    setConnectingAccount(true);
    setAccountError(null);
    try {
      const connected = await connectAdditionalGoogleAccount();
      const updated = getConnectedAccounts();
      setAccounts(updated);

      // Automatically point an existing same-account destination (if only 1 exists) OR append a new destination row
      setDestinations((prev) => {
        if (
          prev.length === 1 &&
          prev[0].accountId === sourceAccountId &&
          connected.id !== sourceAccountId
        ) {
          return [
            {
              ...prev[0],
              accountId: connected.id,
              folderId: 'root',
              folderName: 'My Drive',
              folders: [],
              error: null,
            },
          ];
        }
        return prev;
      });

      onNotify?.({
        variant: 'success',
        title: 'Google account connected',
        description: `${connected.email} is ready for Drive-to-Drive transfers (token kept in memory only).`,
      });
    } catch (err) {
      setAccountError(
        err instanceof Error
          ? err.message
          : 'Could not connect additional Google account.'
      );
    } finally {
      setConnectingAccount(false);
    }
  };

  const handleDisconnectAccount = (accountId: string) => {
    if (!disconnectAdditionalAccount(accountId)) return;
    const updated = getConnectedAccounts();
    setAccounts(updated);
    const fallbackId = updated[0]?.id || '';

    if (sourceAccountId === accountId && fallbackId) {
      setSourceAccountId(fallbackId);
      setSourceBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
      setSelectedSourceMap({});
    }

    setDestinations((prev) =>
      prev.map((row) =>
        row.accountId === accountId
          ? {
              ...row,
              accountId: fallbackId,
              folderId: 'root',
              folderName: 'My Drive',
              folders: [],
              error: null,
            }
          : row
      )
    );
  };

  const handleRefreshAccountSession = async (accountId: string) => {
    setRefreshingAccountId(accountId);
    setAccountError(null);
    try {
      const refreshed = await refreshGoogleAccountSession(accountId);
      setAccounts(getConnectedAccounts());
      setClockNow(Date.now());
      if (sourceAccountId === refreshed.id) {
        void loadSourceDirectory();
      }
      for (const row of destinations) {
        if (row.accountId === refreshed.id) {
          void loadFoldersForDestination(row.id, refreshed.id);
        }
      }
      onNotify?.({
        variant: 'success',
        title: 'Session refreshed',
        description: `Renewed Google Drive access token for ${refreshed.email}.`,
      });
    } catch (err) {
      setAccountError(
        err instanceof Error
          ? err.message
          : 'Could not refresh Google account session.'
      );
    } finally {
      setRefreshingAccountId(null);
    }
  };

  const handleAddDestination = () => {
    const usedIds = new Set(destinations.map((d) => d.accountId));
    const nextAccount =
      accounts.find((a) => !usedIds.has(a.id)) ||
      accounts.find((a) => a.id !== sourceAccountId) ||
      accounts[0];
    if (!nextAccount) return;

    const newRowId = `dest-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDestinations((prev) => [
      ...prev,
      {
        id: newRowId,
        accountId: nextAccount.id,
        folderId: 'root',
        folderName: 'My Drive',
        folders: [],
        loadingFolders: false,
        error: null,
      },
    ]);
  };

  const handleRemoveDestination = (destId: string) => {
    setDestinations((prev) =>
      prev.length > 1 ? prev.filter((d) => d.id !== destId) : prev
    );
  };

  const handleCreateDestinationFolder = async (dest: DestinationRowState) => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const token = getAccountAccessToken(dest.accountId);
    if (!token) return;

    setCreatingFolderBusy(true);
    try {
      const created = await createFolderForAccount(token, trimmed, 'root');
      setDestinations((prev) =>
        prev.map((row) =>
          row.id === dest.id
            ? {
                ...row,
                folders: [created, ...row.folders],
                folderId: created.id,
                folderName: created.name,
              }
            : row
        )
      );
      setCreatingFolderForDestId(null);
      setNewFolderName('');
    } catch (err) {
      setAccountError(
        err instanceof Error ? err.message : 'Failed to create destination folder.'
      );
    } finally {
      setCreatingFolderBusy(false);
    }
  };

  const filteredSourceItems = useMemo(() => {
    const q = sourceSearch.trim().toLowerCase();
    if (!q) return sourceItems;
    return sourceItems.filter((item) => item.name.toLowerCase().includes(q));
  }, [sourceItems, sourceSearch]);

  const selectedItems = useMemo(
    () => Object.values(selectedSourceMap),
    [selectedSourceMap]
  );

  const accountById = useMemo(() => {
    const map = new Map<string, ConnectedDriveAccount>();
    for (const acc of accounts) {
      map.set(acc.id, acc);
    }
    return map;
  }, [accounts]);

  const sourceAccount = accountById.get(sourceAccountId) ?? primaryAccount;

  const transferPlan = useMemo(() => {
    if (!sourceAccount || destinations.length === 0) return null;
    const planDestinations = destinations.map((d) => {
      const acc = accountById.get(d.accountId);
      return {
        id: d.id,
        accountId: d.accountId,
        email: acc?.email || d.accountId,
        folderId: d.folderId,
        folderName: d.folderName,
      };
    });
    return buildDriveTransferPlan(
      sourceAccount.id,
      planDestinations,
      selectedItems,
      operation
    );
  }, [sourceAccount, destinations, accountById, selectedItems, operation]);

  const toggleSelectItem = (item: DriveFile) => {
    setSelectedSourceMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    if (filteredSourceItems.length === 0) return;
    const allSelected = filteredSourceItems.every((f) => Boolean(selectedSourceMap[f.id]));
    if (allSelected) {
      setSelectedSourceMap((prev) => {
        const next = { ...prev };
        for (const f of filteredSourceItems) {
          delete next[f.id];
        }
        return next;
      });
    } else {
      setSelectedSourceMap((prev) => {
        const next = { ...prev };
        for (const f of filteredSourceItems) {
          next[f.id] = f;
        }
        return next;
      });
    }
  };

  const handleRequestTransfer = () => {
    if (!sourceAccount || selectedItems.length === 0 || destinations.length === 0 || !transferPlan) {
      return;
    }

    const sourceToken = getAccountAccessToken(sourceAccount.id);
    if (!sourceToken) {
      setAccountError('Source Google account session expired. Please reconnect.');
      return;
    }

    const resolvedDestinations: DriveTransferDestinationTarget[] = [];
    for (const row of destinations) {
      const acc = accountById.get(row.accountId);
      const token = getAccountAccessToken(row.accountId);
      if (!acc || !token) {
        setAccountError(
          `Destination account ${acc?.email || row.accountId} needs to be reconnected.`
        );
        return;
      }
      resolvedDestinations.push({
        id: row.id,
        accountId: acc.id,
        email: acc.email,
        displayName: acc.displayName,
        accessToken: token,
        folderId: row.folderId,
        folderName: row.folderName,
      });
    }

    const destDescriptionList = resolvedDestinations
      .map((d) => `${d.email} (${d.folderName})`)
      .join(', ');

    const verb = operation === 'move' ? 'Move' : 'Copy';

    onRequestConfirmation({
      title: `${verb} ${selectedItems.length} item${
        selectedItems.length === 1 ? '' : 's'
      } across Google Drive?`,
      description: `Source: ${sourceAccount.email}. Destination${
        resolvedDestinations.length > 1 ? 's' : ''
      }: ${destDescriptionList}.`,
      summaryLine: transferPlan.summaryLine,
      warningNote: transferPlan.warningNote,
      items: selectedItems.map((i) => i.name),
      itemMeta: selectedItems.map((item) => ({
        name: item.name,
        kind: isFolder(item) ? 'folder' : 'file',
        sizeLabel: isFolder(item)
          ? 'Folder'
          : item.size
            ? formatBytes(item.size)
            : undefined,
      })),
      confirmLabel: `${verb} to Drive (${selectedItems.length})`,
      destructive: operation === 'move',
      onConfirm: async () => {
        const controller = new AbortController();
        abortControllerRef.current = controller;
        setIsTransferring(true);
        setLastResult(null);
        setTransferProgress({
          completedTasks: 0,
          totalTasks: selectedItems.length * resolvedDestinations.length,
          currentItemName: selectedItems[0]?.name || '',
          currentDestinationLabel: `${resolvedDestinations[0].email} / ${resolvedDestinations[0].folderName}`,
          transport: transferPlan.targets[0].transport,
          bytesTransferred: 0,
        });

        try {
          const result = await executeDriveToDriveTransfer({
            source: {
              accountId: sourceAccount.id,
              email: sourceAccount.email,
              displayName: sourceAccount.displayName,
              accessToken: sourceToken,
            },
            destinations: resolvedDestinations,
            items: selectedItems,
            operation,
            conflictPolicy,
            signal: controller.signal,
            onProgress: (prog) => setTransferProgress(prog),
          });

          setLastResult(result);

          for (const item of result.completed) {
            onLogActivity?.({
              action: 'transfer',
              itemName: item.itemName,
              folderName: `${item.destinationEmail} / ${item.destinationFolderName}`,
              fileId: item.createdFileId || item.itemId,
              details: `${formatTransportLabel(item.transport)} from ${sourceAccount.email}`,
              status: 'success',
            });
          }

          for (const fail of result.failed) {
            onLogActivity?.({
              action: 'transfer',
              itemName: fail.itemName,
              folderName: `${fail.destinationEmail} / ${fail.destinationFolderName}`,
              fileId: fail.itemId,
              details: fail.message || 'Drive transfer failed',
              status: 'error',
            });
          }

          if (result.completed.length > 0) {
            onDriveMutated?.();
            if (operation === 'move') {
              setSelectedSourceMap({});
              void loadSourceDirectory();
            }
          }

          onNotify?.({
            variant:
              result.failed.length > 0
                ? 'warning'
                : result.cancelled
                  ? 'info'
                  : 'success',
            title: result.cancelled
              ? 'Drive transfer cancelled'
              : result.failed.length > 0
                ? `Transfer finished with ${result.failed.length} error(s)`
                : `Transferred ${result.completed.length} item${
                    result.completed.length === 1 ? '' : 's'
                  }`,
            description:
              result.skipped.length > 0
                ? `${result.completed.length} completed · ${result.skipped.length} skipped · ${result.failed.length} failed`
                : `Completed across ${resolvedDestinations.length} Drive destination${
                    resolvedDestinations.length === 1 ? '' : 's'
                  }.`,
          });
        } finally {
          abortControllerRef.current = null;
          setIsTransferring(false);
        }
      },
    });
  };

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900">
      {/* Top Workbench Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-slate-100">
            <ArrowLeftRight className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <span>Google Drive to Google Drive Transfer</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Copy or move files and folders within the same Google Drive account (instant server-side) or across multiple connected Google accounts simultaneously.
          </p>
        </div>

        <button
          type="button"
          data-testid="connect-extra-account-btn"
          disabled={!isOnline || connectingAccount || isTransferring}
          onClick={handleConnectAdditionalAccount}
          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-600 bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          {connectingAccount ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <UserPlus className="h-3.5 w-3.5" />
          )}
          <span>Connect Google Account</span>
        </button>
      </div>

      {/* Connected Accounts Strip */}
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 bg-slate-50 px-6 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/60">
        <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap shrink-0">
          <Users className="h-3.5 w-3.5" />
          Connected Accounts ({accounts.length}):
        </span>

        <div
          data-testid="connected-accounts-list"
          className="flex flex-wrap items-center gap-x-4 gap-y-1.5"
        >
          {accounts.map((acc) => {
            const remainingMs = getAccountTokenRemainingMs(acc, clockNow);
            const remainingMin = Math.ceil(remainingMs / 60_000);
            const expiringSoon = remainingMin <= 10;
            const isRefreshingThis = refreshingAccountId === acc.id;
            return (
              <div
                key={acc.id}
                data-testid={`connected-account-${acc.email}`}
                className="inline-flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200"
              >
                <span className="font-medium">{acc.email}</span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                  {acc.isPrimary ? 'Primary' : 'Linked'}
                </span>
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    expiringSoon
                      ? 'font-semibold text-amber-700 dark:text-amber-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                  title="Estimated remaining Google OAuth session time"
                >
                  {remainingMin > 0 ? `~${remainingMin}m` : 'Expired'}
                </span>
                <button
                  type="button"
                  data-testid={`refresh-account-${acc.email}`}
                  disabled={!isOnline || isTransferring || isRefreshingThis}
                  onClick={() => void handleRefreshAccountSession(acc.id)}
                  title={`Refresh OAuth session for ${acc.email}`}
                  aria-label={`Refresh session for ${acc.email}`}
                  className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-blue-600 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                >
                  <RefreshCw
                    className={`h-3 w-3 ${isRefreshingThis ? 'animate-spin' : ''}`}
                  />
                </button>
                {!acc.isPrimary && (
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={() => handleDisconnectAccount(acc.id)}
                    title={`Disconnect ${acc.email}`}
                    aria-label={`Disconnect ${acc.email}`}
                    className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-red-600 disabled:opacity-40 dark:hover:bg-slate-800 dark:hover:text-red-400"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {accountError && (
        <div className="mx-6 mt-4 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-700 dark:border-red-900/70 dark:bg-red-950/50 dark:text-red-300">
          <span>{accountError}</span>
          <button
            type="button"
            onClick={() => setAccountError(null)}
            className="font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Split Transfer Workbench */}
      <div className="grid flex-1 grid-cols-1 gap-6 overflow-y-auto p-6 lg:grid-cols-12">
        {/* Left Panel: Source Drive Account & File Picker */}
        <section
          aria-label="Source Google Drive"
          className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-6"
        >
          <div className="border-b border-slate-200 p-4 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                1. Source Google Drive
              </span>
              <button
                type="button"
                onClick={() => void loadSourceDirectory()}
                disabled={sourceLoading || !isOnline}
                aria-label="Refresh source Drive"
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
              >
                <RefreshCw className={`h-3 w-3 ${sourceLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="Source Google account"
                value={sourceAccountId}
                disabled={isTransferring}
                onChange={(e) => {
                  setSourceAccountId(e.target.value);
                  setSourceBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
                  setSelectedSourceMap({});
                }}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.email} {acc.isPrimary ? '(Primary)' : ''}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={sourceSearch}
                  onChange={(e) => setSourceSearch(e.target.value)}
                  placeholder="Filter source files..."
                  aria-label="Filter source files"
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Source Breadcrumbs + Selection Controls */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <nav
                aria-label="Source folder path"
                className="flex flex-wrap items-center gap-1 text-slate-600 dark:text-slate-400"
              >
                {sourceBreadcrumbs.map((crumb, idx) => (
                  <React.Fragment key={`${crumb.id}-${idx}`}>
                    {idx > 0 && <ChevronRight className="h-3 w-3 text-slate-400" />}
                    <button
                      type="button"
                      onClick={() =>
                        setSourceBreadcrumbs((prev) => prev.slice(0, idx + 1))
                      }
                      className={`hover:text-blue-600 dark:hover:text-blue-400 ${
                        idx === sourceBreadcrumbs.length - 1
                          ? 'font-semibold text-slate-900 dark:text-slate-100'
                          : ''
                      }`}
                    >
                      {crumb.name}
                    </button>
                  </React.Fragment>
                ))}
              </nav>

              <div className="flex items-center gap-2">
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {selectedItems.length} selected
                </span>
                {filteredSourceItems.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="font-semibold text-blue-600 hover:underline dark:text-blue-400"
                  >
                    {filteredSourceItems.every((f) => Boolean(selectedSourceMap[f.id]))
                      ? 'Unselect All'
                      : 'Select All'}
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Source Item List */}
          <div className="max-h-[380px] flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {sourceLoading ? (
              <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
                Loading files from {sourceAccount?.email}...
              </div>
            ) : sourceError ? (
              <div className="p-6 text-center text-xs text-red-600 dark:text-red-400">
                {sourceError}
              </div>
            ) : filteredSourceItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No files or folders in this location.
              </div>
            ) : (
              filteredSourceItems.map((item) => {
                const folder = isFolder(item);
                const checked = Boolean(selectedSourceMap[item.id]);
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors ${
                      checked
                        ? 'bg-blue-50/70 dark:bg-blue-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isTransferring}
                        onChange={() => toggleSelectItem(item)}
                        aria-label={`Select ${item.name} for transfer`}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600 dark:border-slate-600 dark:bg-slate-800"
                      />
                      {folder ? (
                        <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                      ) : (
                        <FileIcon className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                      {folder ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSourceBreadcrumbs((prev) => [
                              ...prev,
                              { id: item.id, name: item.name },
                            ])
                          }
                          className="truncate text-left font-medium text-slate-900 hover:text-blue-600 hover:underline dark:text-slate-100 dark:hover:text-blue-400"
                        >
                          {item.name}
                        </button>
                      ) : (
                        <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                          {item.name}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-3 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{folder ? 'Folder' : formatBytes(item.size)}</span>
                      {item.modifiedTime && (
                        <span className="hidden sm:inline">
                          {formatRelativeDate(item.modifiedTime)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Panel: Destination Account(s) & Execution */}
        <section
          aria-label="Destination Google Drive accounts"
          className="flex flex-col rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 lg:col-span-6"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 p-4 dark:border-slate-800">
            <div>
              <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                2. Destination Account(s) &amp; Folders
              </span>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Pick the same account for instant server-side copy/move, or add multiple accounts to fan out simultaneously.
              </p>
            </div>
            <button
              type="button"
              data-testid="add-destination-btn"
              disabled={isTransferring || accounts.length === 0}
              onClick={handleAddDestination}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Destination
            </button>
          </div>

          <div className="flex-1 space-y-3 p-4">
            {/* Destination Rows */}
            {destinations.map((dest, index) => {
              const transport = sourceAccount
                ? classifyTransferTransport(
                    sourceAccount.id,
                    dest.accountId,
                    operation,
                    destinations.length
                  )
                : 'same-account-server-copy';

              return (
                <div
                  key={dest.id}
                  data-testid={`destination-card-${index + 1}`}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <HardDrive className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Destination #{index + 1}
                      </span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span
                        data-testid={`destination-transport-${index + 1}`}
                        className="font-mono text-[11px] text-slate-600 dark:text-slate-300"
                      >
                        {formatTransportLabel(transport)}
                      </span>
                    </div>

                    {destinations.length > 1 && (
                      <button
                        type="button"
                        disabled={isTransferring}
                        onClick={() => handleRemoveDestination(dest.id)}
                        aria-label={`Remove destination #${index + 1}`}
                        className="rounded p-1 text-slate-400 hover:bg-slate-200 hover:text-red-600 disabled:opacity-40 dark:hover:bg-slate-700 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                        Target Account
                      </label>
                      <select
                        aria-label={`Destination ${index + 1} Google account`}
                        value={dest.accountId}
                        disabled={isTransferring}
                        onChange={(e) => {
                          const nextAccountId = e.target.value;
                          setDestinations((prev) =>
                            prev.map((row) =>
                              row.id === dest.id
                                ? {
                                    ...row,
                                    accountId: nextAccountId,
                                    folderId: 'root',
                                    folderName: 'My Drive',
                                    folders: [],
                                    error: null,
                                  }
                                : row
                            )
                          );
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {accounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.email}{' '}
                            {acc.id === sourceAccountId ? '(Same Account)' : '(Different Account)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between">
                        <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Target Folder
                        </label>
                        <button
                          type="button"
                          disabled={isTransferring}
                          onClick={() => {
                            setCreatingFolderForDestId(
                              creatingFolderForDestId === dest.id ? null : dest.id
                            );
                            setNewFolderName('');
                          }}
                          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
                        >
                          <FolderPlus className="h-3 w-3" />
                          New
                        </button>
                      </div>
                      <select
                        aria-label={`Destination ${index + 1} folder`}
                        value={dest.folderId}
                        disabled={isTransferring || dest.loadingFolders}
                        onChange={(e) => {
                          const folderId = e.target.value;
                          const matched = dest.folders.find((f) => f.id === folderId);
                          setDestinations((prev) =>
                            prev.map((row) =>
                              row.id === dest.id
                                ? {
                                    ...row,
                                    folderId,
                                    folderName: matched ? matched.name : 'My Drive',
                                  }
                                : row
                            )
                          );
                        }}
                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="root">My Drive (Root)</option>
                        {dest.folders.map((fld) => (
                          <option key={fld.id} value={fld.id}>
                            {fld.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {creatingFolderForDestId === dest.id && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="text"
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder="New destination folder name..."
                        className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                      <button
                        type="button"
                        disabled={!newFolderName.trim() || creatingFolderBusy}
                        onClick={() => void handleCreateDestinationFolder(dest)}
                        className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        {creatingFolderBusy ? 'Creating...' : 'Create'}
                      </button>
                    </div>
                  )}

                  {dest.error && (
                    <p className="mt-1.5 text-[11px] text-red-600 dark:text-red-400">
                      {dest.error}
                    </p>
                  )}
                </div>
              );
            })}

            {/* Transfer Mode & Conflict Policy */}
            <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-3 dark:border-slate-800 sm:grid-cols-2">
              <div>
                <span className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Transfer Action
                </span>
                <div
                  role="group"
                  aria-label="Transfer operation"
                  className="grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1 dark:bg-slate-800"
                >
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={() => setOperation('copy')}
                    className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      operation === 'copy'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy
                  </button>
                  <button
                    type="button"
                    disabled={isTransferring}
                    onClick={() => setOperation('move')}
                    className={`inline-flex items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      operation === 'move'
                        ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <FolderInput className="h-3.5 w-3.5" />
                    Move
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="transfer-conflict-policy"
                  className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Existing Filename Policy
                </label>
                <select
                  id="transfer-conflict-policy"
                  value={conflictPolicy}
                  disabled={isTransferring}
                  onChange={(e) =>
                    setConflictPolicy(e.target.value as DriveTransferConflictPolicy)
                  }
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-blue-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="keep-both">Keep Both (create copy)</option>
                  <option value="skip-existing">Skip Existing Names</option>
                </select>
              </div>
            </div>

            {/* Live Transfer Progress */}
            {isTransferring && transferProgress && (
              <div
                data-testid="drive-transfer-progress"
                className="rounded-lg border border-blue-200 bg-blue-50/70 p-3 dark:border-blue-900/70 dark:bg-blue-950/40"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-blue-900 dark:text-blue-200">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Transferring {transferProgress.currentItemName || '...'}
                  </span>
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="text-[11px] font-semibold text-red-600 hover:underline dark:text-red-400"
                  >
                    Cancel
                  </button>
                </div>
                <p className="mt-1 truncate font-mono text-[11px] tabular-nums text-blue-800 dark:text-blue-300">
                  {transferProgress.completedTasks} / {transferProgress.totalTasks} tasks ·{' '}
                  {transferProgress.currentDestinationLabel}
                </p>
              </div>
            )}

            {/* Transfer Results Summary */}
            {lastResult && !isTransferring && (
              <div
                data-testid="drive-transfer-results"
                className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Transfer Summary
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                    {lastResult.completed.length} completed · {lastResult.skipped.length} skipped ·{' '}
                    {lastResult.failed.length} failed
                  </span>
                </div>
                <ul className="mt-2 max-h-36 space-y-1 overflow-y-auto text-[11px]">
                  {[...lastResult.completed, ...lastResult.skipped, ...lastResult.failed].map(
                    (row, idx) => (
                      <li
                        key={`${row.itemId}-${row.destinationId}-${idx}`}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 text-slate-700 dark:text-slate-200">
                          {row.status === 'completed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          ) : row.status === 'failed' ? (
                            <XCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                          ) : (
                            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                          )}
                          <span className="truncate font-medium">{row.itemName}</span>
                          <span className="truncate text-slate-500 dark:text-slate-400">
                            → {row.destinationEmail} ({row.destinationFolderName})
                          </span>
                        </span>
                        <span className="shrink-0 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {row.status}
                        </span>
                      </li>
                    )
                  )}
                </ul>
              </div>
            )}
          </div>

          {/* Primary Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 dark:border-slate-800">
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {selectedItems.length > 0 && transferPlan
                ? transferPlan.summaryLine
                : 'Select files or folders on the left to begin'}
            </span>
            <button
              type="button"
              data-testid="start-drive-transfer-btn"
              disabled={
                !isOnline ||
                isTransferring ||
                selectedItems.length === 0 ||
                destinations.length === 0
              }
              onClick={handleRequestTransfer}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>
                {operation === 'move' ? 'Move' : 'Copy'} {selectedItems.length} Item
                {selectedItems.length === 1 ? '' : 's'}
              </span>
            </button>
          </div>
        </section>
      </div>

      {/* Scheduled Recurring Multi-Account Drive Sync Rules */}
      <section
        data-testid="scheduled-drive-sync-section"
        aria-label="Scheduled recurring Drive sync rules"
        className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Scheduled Recurring Multi-Account Sync Rules
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Automatically mirror the active source folder to one or more connected Google Drive accounts on a recurring delta schedule (skip-existing, non-destructive).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newSyncRuleName}
              onChange={(e) => setNewSyncRuleName(e.target.value)}
              placeholder="Rule name (e.g. Nightly Client Backup)"
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            />
            <select
              aria-label="Sync rule interval"
              value={newSyncIntervalMin}
              onChange={(e) => setNewSyncIntervalMin(Number(e.target.value))}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
            >
              {SYNC_INTERVAL_PRESETS.map((preset) => (
                <option key={preset.minutes} value={preset.minutes}>
                  {preset.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              data-testid="save-scheduled-sync-rule-btn"
              disabled={accounts.length === 0 || destinations.length === 0}
              onClick={handleCreateSyncRuleFromCurrent}
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40 dark:bg-blue-600"
            >
              <Plus className="h-3.5 w-3.5" />
              Save Current Mirror Rule
            </button>
          </div>
        </div>

        {syncRules.length === 0 ? (
          <p className="py-5 text-center text-xs text-slate-500 dark:text-slate-400">
            No recurring sync rules yet. Select a source folder and destination account(s) above, then click Save Current Mirror Rule.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
            {syncRules.map((rule) => {
              const isRunning = runningSyncRuleId === rule.id;
              const intervalLabel =
                SYNC_INTERVAL_PRESETS.find((p) => p.minutes === rule.intervalMinutes)?.label ??
                `Every ${rule.intervalMinutes}m`;
              return (
                <div
                  key={rule.id}
                  data-testid={`sync-rule-row-${rule.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        {rule.name}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {intervalLabel}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                          !rule.enabled
                            ? 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            : rule.lastStatus === 'error'
                              ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                              : rule.lastStatus === 'success'
                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                                : 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300'
                        }`}
                      >
                        {!rule.enabled ? 'PAUSED' : rule.lastStatus.toUpperCase()}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                      {rule.sourceEmail} ({rule.sourceFolderName}) →{' '}
                      {rule.destinations
                        .map((d) => `${d.email} (${d.folderName})`)
                        .join(', ')}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                      {rule.lastSummary} · Next run:{' '}
                      {new Date(rule.nextRunAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isRunning || !isOnline}
                      onClick={() => void handleRunSyncRule(rule)}
                      className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-40 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                    >
                      {isRunning ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3 w-3" />
                      )}
                      Run Now
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistSyncRules(
                          syncRules.map((r) =>
                            r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                          )
                        )
                      }
                      title={rule.enabled ? 'Pause recurring schedule' : 'Resume recurring schedule'}
                      className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      {rule.enabled ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        persistSyncRules(syncRules.filter((r) => r.id !== rule.id))
                      }
                      title="Delete sync rule"
                      className="rounded-md border border-slate-200 p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:border-slate-700 dark:hover:bg-red-950/50"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
