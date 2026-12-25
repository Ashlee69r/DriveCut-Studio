import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Files,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { listDriveFiles, trashFile } from '../lib/driveApi';
import { DuplicateScanReport, findDuplicateFiles } from '../lib/duplicateFinder';
import { formatBytes } from '../lib/format';

type KeepStrategy = 'newest' | 'oldest' | 'organized';

interface DuplicateCleanupModalProps {
  isOpen: boolean;
  mediaBankFiles: DriveFile[];
  onFilesTrashed: (trashedIds: string[]) => void;
  onNotify?: (toast: {
    variant: 'success' | 'info' | 'warning' | 'error';
    title: string;
    description?: string;
  }) => void;
  onClose: () => void;
}

function chooseKeepFileId(
  files: DriveFile[],
  strategy: KeepStrategy,
  mediaBankIds: ReadonlySet<string>
): string {
  const active = files.filter((f) => !f.trashed);
  const pool = active.length > 0 ? active : files;
  const sorted = [...pool].sort((a, b) => {
    if (strategy === 'organized') {
      const aBank = mediaBankIds.has(a.id) ? 0 : 1;
      const bBank = mediaBankIds.has(b.id) ? 0 : 1;
      if (aBank !== bBank) return aBank - bBank;
      const aParent = a.parents && a.parents.length > 0 ? 0 : 1;
      const bParent = b.parents && b.parents.length > 0 ? 0 : 1;
      if (aParent !== bParent) return aParent - bParent;
    }
    const aTime = a.modifiedTime ? new Date(a.modifiedTime).getTime() : 0;
    const bTime = b.modifiedTime ? new Date(b.modifiedTime).getTime() : 0;
    return strategy === 'newest' ? bTime - aTime : aTime - bTime;
  });
  return sorted[0]?.id ?? files[0].id;
}

export const DuplicateCleanupModal: React.FC<DuplicateCleanupModalProps> = ({
  isOpen,
  mediaBankFiles,
  onFilesTrashed,
  onNotify,
  onClose,
}) => {
  const [scanning, setScanning] = useState(false);
  const [trashing, setTrashing] = useState(false);
  const [trashProgress, setTrashProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DuplicateScanReport | null>(null);
  const [strategy, setStrategy] = useState<KeepStrategy>('organized');
  const [selectedToTrash, setSelectedToTrash] = useState<Set<string>>(() => new Set());
  const [groupSearch, setGroupSearch] = useState('');
  const scanSeqRef = useRef(0);

  const mediaBankIds = useMemo(
    () => new Set(mediaBankFiles.map((f) => f.id)),
    [mediaBankFiles]
  );

  const applyStrategySelection = useCallback(
    (nextReport: DuplicateScanReport, nextStrategy: KeepStrategy) => {
      const toTrash = new Set<string>();
      for (const group of nextReport.groups) {
        const keepId = chooseKeepFileId(group.files, nextStrategy, mediaBankIds);
        for (const file of group.files) {
          if (file.id !== keepId && !file.trashed) {
            toTrash.add(file.id);
          }
        }
      }
      setSelectedToTrash(toTrash);
    },
    [mediaBankIds]
  );

  const runScan = useCallback(async () => {
    const seq = ++scanSeqRef.current;
    setScanning(true);
    setError(null);
    try {
      const collected: DriveFile[] = [...mediaBankFiles];
      let pageToken: string | undefined;
      for (let page = 0; page < 4; page += 1) {
        const res = await listDriveFiles({
          query: "trashed = false and mimeType != 'application/vnd.google-apps.folder'",
          pageSize: 200,
          pageToken,
          orderBy: 'quotaBytesUsed desc',
        });
        if (scanSeqRef.current !== seq) return;
        collected.push(...res.files);
        if (!res.nextPageToken) break;
        pageToken = res.nextPageToken;
      }

      if (scanSeqRef.current !== seq) return;
      const scan = findDuplicateFiles(collected, {
        includeTrashed: false,
        mediaBankFileIds: mediaBankIds,
      });
      setReport(scan);
      applyStrategySelection(scan, strategy);
    } catch (err) {
      if (scanSeqRef.current !== seq) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to scan Google Drive for duplicate files.'
      );
    } finally {
      if (scanSeqRef.current === seq) {
        setScanning(false);
      }
    }
  }, [mediaBankFiles, mediaBankIds, applyStrategySelection, strategy]);

  useEffect(() => {
    if (!isOpen) {
      scanSeqRef.current += 1;
      setGroupSearch('');
      return;
    }
    void runScan();
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !trashing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, trashing, onClose]);

  const fileSizeById = useMemo(() => {
    const map = new Map<string, number>();
    if (!report) return map;
    for (const g of report.groups) {
      for (const f of g.files) {
        map.set(f.id, Number(f.size || 0) || 0);
      }
    }
    return map;
  }, [report]);

  const selectedBytes = useMemo(() => {
    let total = 0;
    for (const id of selectedToTrash) {
      total += fileSizeById.get(id) ?? 0;
    }
    return total;
  }, [fileSizeById, selectedToTrash]);

  const visibleGroups = useMemo(() => {
    if (!report) return [];
    const q = groupSearch.trim().toLowerCase();
    if (!q) return report.groups;
    return report.groups.filter(
      (g) =>
        g.displayName.toLowerCase().includes(q) ||
        g.files.some((f) => f.name.toLowerCase().includes(q))
    );
  }, [report, groupSearch]);

  if (!isOpen) return null;

  const handleStrategyChange = (nextStrategy: KeepStrategy) => {
    setStrategy(nextStrategy);
    if (report) {
      applyStrategySelection(report, nextStrategy);
    }
  };

  const toggleFileTrashSelection = (groupFiles: DriveFile[], fileId: string) => {
    setSelectedToTrash((prev) => {
      const next = new Set(prev);
      if (next.has(fileId)) {
        next.delete(fileId);
      } else {
        // Ensure at least one file in the group remains kept
        const remainingKept = groupFiles.filter(
          (f) => f.id !== fileId && !next.has(f.id)
        );
        if (remainingKept.length === 0) return prev;
        next.add(fileId);
      }
      return next;
    });
  };

  const handleTrashSelected = async () => {
    const ids = Array.from(selectedToTrash);
    if (ids.length === 0 || trashing) return;

    setTrashing(true);
    setTrashProgress({ done: 0, total: ids.length });
    setError(null);
    const trashedIds: string[] = [];
    let reclaimedBytes = 0;
    let failedCount = 0;
    try {
      for (let i = 0; i < ids.length; i += 1) {
        const id = ids[i];
        try {
          await trashFile(id);
          trashedIds.push(id);
          reclaimedBytes += fileSizeById.get(id) ?? 0;
        } catch {
          failedCount += 1;
        }
        setTrashProgress({ done: i + 1, total: ids.length });
      }
      if (trashedIds.length > 0) {
        onFilesTrashed(trashedIds);
        onNotify?.({
          variant: failedCount > 0 ? 'warning' : 'success',
          title: `Moved ${trashedIds.length} duplicate${trashedIds.length === 1 ? '' : 's'} to Trash`,
          description:
            failedCount > 0
              ? `Reclaimed ~${formatBytes(reclaimedBytes)}. ${failedCount} file(s) could not be trashed due to Drive permissions.`
              : `Reclaimed approximately ${formatBytes(reclaimedBytes)} in Google Drive.`,
        });
        await runScan();
      } else if (failedCount > 0) {
        setError('Could not move selected files to Trash. Check file edit permissions in Drive.');
      }
    } finally {
      setTrashing(false);
      setTrashProgress(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Cross-Folder Duplicate Cleanup Wizard"
      data-testid="duplicate-cleanup-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !trashing) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Files className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Cross-Folder Duplicate Cleanup Wizard
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Scans across My Drive and your Media Bank using MD5 checksums and normalized filenames. Duplicates are safely moved to Drive Trash.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={scanning || trashing}
              onClick={() => void runScan()}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
              Rescan
            </button>
            <button
              type="button"
              disabled={trashing}
              onClick={onClose}
              aria-label="Close Duplicate Cleanup Wizard"
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Strategy & KPI bar */}
        {report && !scanning && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div>
                <span className="text-slate-500 dark:text-slate-400">Scanned: </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {report.scannedCount}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Duplicate Groups: </span>
                <span className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {report.groupCount}
                </span>
              </div>
              <div>
                <span className="text-slate-500 dark:text-slate-400">Reclaimable: </span>
                <span className="font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatBytes(report.reclaimableBytes)}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'organized', label: 'Keep Organized' },
                  { id: 'newest', label: 'Keep Newest' },
                  { id: 'oldest', label: 'Keep Oldest' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleStrategyChange(opt.id)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    strategy === opt.id
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {error && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {scanning ? (
            <div className="flex flex-col items-center justify-center py-14 text-slate-500 dark:text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin text-blue-600 dark:text-blue-400" />
              <p className="mt-2.5 text-xs font-medium">
                Scanning Google Drive checksums and filenames…
              </p>
            </div>
          ) : !report || report.groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-14 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
              <p className="mt-2.5 text-sm font-semibold text-slate-900 dark:text-slate-100">
                No duplicate files found
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                Your scanned Google Drive files and Media Bank have no duplicate checksums or matching copy names.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {report.groups.length > 3 && (
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder="Filter duplicate groups by filename…"
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              )}
              {visibleGroups.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No duplicate groups match &ldquo;{groupSearch}&rdquo;.
                </p>
              ) : visibleGroups.map((group) => (
                <div
                  key={group.key}
                  className="overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {group.displayName}
                      </p>
                      <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                        {group.files.length} copies ·{' '}
                        {group.matchReason === 'hash' ? 'Exact MD5 match' : 'Filename match'} ·{' '}
                        Reclaim {formatBytes(group.reclaimableBytes)}
                      </p>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {group.files.map((file) => {
                      const markedTrash = selectedToTrash.has(file.id);
                      const inBank = mediaBankIds.has(file.id);
                      return (
                        <label
                          key={file.id}
                          className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs cursor-pointer transition-colors ${
                            markedTrash
                              ? 'bg-red-50/50 dark:bg-red-950/20'
                              : 'bg-white dark:bg-slate-900'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={markedTrash}
                              onChange={() => toggleFileTrashSelection(group.files, file.id)}
                              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-red-600 focus:ring-red-600"
                            />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {file.name}
                              </p>
                              <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                {formatBytes(Number(file.size || 0))} · Modified{' '}
                                {file.modifiedTime
                                  ? new Date(file.modifiedTime).toLocaleDateString()
                                  : 'Unknown'}
                                {inBank ? ' · In Media Bank' : ''}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-[11px] font-semibold shrink-0 ${
                              markedTrash
                                ? 'text-red-600 dark:text-red-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {markedTrash ? 'Move to Trash' : 'Keep'}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
          <p className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
            Selected for Trash: <span className="font-semibold">{selectedToTrash.size}</span> (
            {formatBytes(selectedBytes)})
          </p>
          <button
            type="button"
            data-testid="duplicate-cleanup-trash-btn"
            disabled={selectedToTrash.size === 0 || trashing || scanning}
            onClick={() => void handleTrashSelected()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40 whitespace-nowrap shrink-0"
          >
            {trashing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash2 className="h-3.5 w-3.5" />
            )}
            {trashing
              ? trashProgress
                ? `Moving ${trashProgress.done}/${trashProgress.total}…`
                : 'Moving to Trash…'
              : `Move ${selectedToTrash.size} to Trash`}
          </button>
        </div>
      </div>
    </div>
  );
};
