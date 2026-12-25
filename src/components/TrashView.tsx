import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckSquare,
  Columns2,
  Copy,
  FileText,
  Film,
  Fingerprint,
  Folder,
  FolderHeart,
  Image as ImageIcon,
  List,
  Music,
  RefreshCw,
  RotateCcw,
  ScanSearch,
  Square,
  Trash2,
} from 'lucide-react';
import { DriveFile, LogActivityInput, PendingConfirmation, ToastItem } from '../types/drive';
import {
  emptyDriveTrash,
  listDriveFiles,
  listSharedDrives,
  listTrashedFiles,
  permanentlyDeleteFile,
  restoreFileFromTrash,
  trashFile,
} from '../lib/driveApi';
import { getAccountAccessToken, getConnectedAccounts } from '../lib/auth';
import { listAccountItems } from '../lib/driveTransfer';
import {
  FOLDER_MIME,
  formatBytes,
  formatDateTime,
  formatDurationMs,
  getEffectiveMimeType,
  getMediaKind,
  isFolder,
  SHORTCUT_MIME,
} from '../lib/format';
import {
  buildDuplicateComparisonPair,
  DuplicateFileGroup,
  DuplicateFileProvenance,
  DuplicateScanReport,
  DuplicateSourceOrigin,
  findDuplicateFiles,
  formatProvenanceSummary,
  formatShortMd5,
} from '../lib/duplicateFinder';
import { DriveThumbnail } from './DriveThumbnail';

interface TrashViewProps {
  isOnline: boolean;
  mediaBankFiles?: DriveFile[];
  onRemoveFromMediaBank?: (fileIds: string[]) => void;
  onRequestConfirmation: (confirmation: PendingConfirmation) => void;
  onLogActivity: (entry: LogActivityInput) => void;
  onNotify: (toast: Omit<ToastItem, 'id'>) => void;
  onSessionExpired: (message: string) => void;
  onDriveMutated: () => void;
}

type TrashSubTab = 'trash' | 'duplicates';
type DuplicateFilterMode = 'all' | 'hash' | 'name';
type DuplicateLayoutMode = 'compare' | 'list';

function renderFileIcon(file: DriveFile) {
  if (isFolder(file)) {
    return <Folder className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />;
  }
  const kind = getMediaKind(getEffectiveMimeType(file));
  if (kind === 'video') {
    return <Film className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
  }
  if (kind === 'audio') {
    return <Music className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />;
  }
  if (kind === 'image') {
    return <ImageIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
  }
  return <FileText className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0" />;
}

function formatMediaSpec(file: DriveFile): string {
  const parts: string[] = [];
  if (file.videoMediaMetadata?.width && file.videoMediaMetadata?.height) {
    parts.push(`${file.videoMediaMetadata.width}×${file.videoMediaMetadata.height}`);
  } else if (file.imageMediaMetadata?.width && file.imageMediaMetadata?.height) {
    parts.push(`${file.imageMediaMetadata.width}×${file.imageMediaMetadata.height}`);
  }
  if (file.videoMediaMetadata?.durationMillis) {
    parts.push(formatDurationMs(file.videoMediaMetadata.durationMillis));
  }
  if (parts.length === 0) {
    return file.mimeType || 'Unknown format';
  }
  return `${file.mimeType} · ${parts.join(' · ')}`;
}

export const TrashView: React.FC<TrashViewProps> = ({
  isOnline,
  mediaBankFiles = [],
  onRemoveFromMediaBank,
  onRequestConfirmation,
  onLogActivity,
  onNotify,
  onSessionExpired,
  onDriveMutated,
}) => {
  const [subTab, setSubTab] = useState<TrashSubTab>('trash');

  // Trash state
  const [trashedFiles, setTrashedFiles] = useState<DriveFile[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [trashError, setTrashError] = useState<string | null>(null);
  const [selectedTrashIds, setSelectedTrashIds] = useState<Set<string>>(new Set());

  // Duplicate Finder state
  const [dupReport, setDupReport] = useState<DuplicateScanReport | null>(null);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupError, setDupError] = useState<string | null>(null);
  const [selectedDupIds, setSelectedDupIds] = useState<Set<string>>(new Set());
  const [includeMediaBankInScan, setIncludeMediaBankInScan] = useState(true);
  const [includeTrashInScan, setIncludeTrashInScan] = useState(true);
  const [dupFilterMode, setDupFilterMode] = useState<DuplicateFilterMode>('all');
  const [groupLayoutOverrides, setGroupLayoutOverrides] = useState<
    Record<string, DuplicateLayoutMode>
  >({});
  const [keepFileByGroup, setKeepFileByGroup] = useState<Record<string, string>>({});
  const [compareFileByGroup, setCompareFileByGroup] = useState<Record<string, string>>({});
  const [provenanceById, setProvenanceById] = useState<
    Record<string, DuplicateFileProvenance>
  >({});
  const [copiedMd5, setCopiedMd5] = useState<string | null>(null);
  const [scanSourceSummary, setScanSourceSummary] = useState<{
    mediaBankCount: number;
    myDriveCount: number;
    folderCount: number;
    linkedAccountCount: number;
    trashCount: number;
  } | null>(null);

  const loadTrash = useCallback(async () => {
    if (!isOnline) {
      setTrashError('Offline mode — connect to the internet to inspect Google Drive Trash.');
      return;
    }
    setTrashLoading(true);
    setTrashError(null);
    try {
      const files = await listTrashedFiles();
      setTrashedFiles(files);
      setSelectedTrashIds(new Set());
    } catch (err) {
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(err.message);
        return;
      }
      setTrashError(err instanceof Error ? err.message : 'Failed to load Trash.');
    } finally {
      setTrashLoading(false);
    }
  }, [isOnline, onSessionExpired]);

  const scanDuplicates = useCallback(async () => {
    if (!isOnline) {
      setDupError('Offline mode — connect to the internet to scan Google Drive & Media Bank for duplicates.');
      return;
    }
    setDupLoading(true);
    setDupError(null);
    try {
      // 1) Resolve connected Drive folders & Shared Drives for human-readable folder locations
      const folderNameById = new Map<string, string>([['root', 'My Drive']]);
      const driveNameById = new Map<string, string>();

      const [foldersRes, sharedDrivesRes] = await Promise.all([
        listDriveFiles({
          query: `trashed = false and mimeType = '${FOLDER_MIME}'`,
          pageSize: 500,
          orderBy: 'name',
        }).catch(() => ({ files: [] as DriveFile[] })),
        listSharedDrives().catch(() => []),
      ]);

      for (const folder of foldersRes.files) {
        folderNameById.set(folder.id, folder.name);
      }
      for (const drive of sharedDrivesRes) {
        driveNameById.set(drive.id, drive.name);
        folderNameById.set(drive.id, drive.name);
      }

      // 2) Scan active files across connected Google Drive folders (up to 2 pages / 1000 files)
      const collectedDriveFiles: DriveFile[] = [];
      let nextPageToken: string | undefined;
      for (let page = 0; page < 2; page += 1) {
        const res = await listDriveFiles({
          query: `trashed = false and mimeType != '${FOLDER_MIME}' and mimeType != '${SHORTCUT_MIME}'`,
          pageSize: 500,
          pageToken: nextPageToken,
          orderBy: 'quotaBytesUsed desc',
        });
        collectedDriveFiles.push(...res.files);
        nextPageToken = res.nextPageToken;
        if (!nextPageToken) break;
      }

      // 3) Scan Drive Trash when enabled
      const collectedTrashFiles: DriveFile[] = [];
      if (includeTrashInScan) {
        const trashFiles = await listTrashedFiles();
        for (const tf of trashFiles) {
          collectedTrashFiles.push({ ...tf, trashed: true });
        }
      }

      // 4) Scan additional linked Google Drive accounts (if connected in-memory)
      const connectedAccounts = getConnectedAccounts();
      const primaryAccount = connectedAccounts.find((a) => a.isPrimary);
      const secondaryAccounts = connectedAccounts.filter((a) => !a.isPrimary);
      const linkedAccountFiles: Array<{ file: DriveFile; accountId: string; accountEmail: string }> =
        [];
      let scannedLinkedAccounts = 0;

      for (const account of secondaryAccounts) {
        const token = getAccountAccessToken(account.id);
        if (!token) continue;
        try {
          const items = await listAccountItems(token, 'root');
          scannedLinkedAccounts += 1;
          for (const item of items) {
            if (!isFolder(item)) {
              linkedAccountFiles.push({
                file: item,
                accountId: account.id,
                accountEmail: account.email,
              });
            }
          }
        } catch {
          // Non-fatal: continue scanning primary Drive & Media Bank
        }
      }

      // 5) Build provenance map across Media Bank + connected Drive folders + Trash
      const nextProvenance: Record<string, DuplicateFileProvenance> = {};
      const mediaBankIdSet = new Set<string>();
      const registerProvenance = (
        file: DriveFile,
        origin: DuplicateSourceOrigin,
        extra?: { accountId?: string; accountEmail?: string; inMediaBank?: boolean }
      ) => {
        const parentId = file.parents?.[0];
        const resolvedFolder = file.trashed
          ? 'Drive Trash'
          : parentId && folderNameById.has(parentId)
            ? folderNameById.get(parentId)!
            : file.driveId && driveNameById.has(file.driveId)
              ? driveNameById.get(file.driveId)!
              : 'My Drive';
        const driveName = file.driveId ? driveNameById.get(file.driveId) : undefined;
        const existing = nextProvenance[file.id];
        if (!existing) {
          nextProvenance[file.id] = {
            fileId: file.id,
            origins: [origin],
            folderName: resolvedFolder,
            inMediaBank: Boolean(extra?.inMediaBank || origin === 'media-bank'),
            accountId: extra?.accountId || primaryAccount?.id,
            accountEmail: extra?.accountEmail || primaryAccount?.email,
            driveName,
          };
        } else {
          if (!existing.origins.includes(origin)) {
            existing.origins.push(origin);
          }
          if (extra?.inMediaBank || origin === 'media-bank') {
            existing.inMediaBank = true;
          }
          if (existing.folderName === 'My Drive' && resolvedFolder !== 'My Drive') {
            existing.folderName = resolvedFolder;
          }
          if (!existing.driveName && driveName) {
            existing.driveName = driveName;
          }
        }
      };

      const scanInputs: DriveFile[] = [];

      if (includeMediaBankInScan) {
        for (const bankFile of mediaBankFiles) {
          mediaBankIdSet.add(bankFile.id);
          registerProvenance(bankFile, 'media-bank', { inMediaBank: true });
          scanInputs.push(bankFile);
        }
      }

      for (const driveFile of collectedDriveFiles) {
        const origin: DuplicateSourceOrigin = driveFile.driveId ? 'shared-drive' : 'my-drive';
        registerProvenance(driveFile, origin);
        scanInputs.push(driveFile);
      }

      for (const linked of linkedAccountFiles) {
        registerProvenance(linked.file, 'linked-account', {
          accountId: linked.accountId,
          accountEmail: linked.accountEmail,
        });
        scanInputs.push(linked.file);
      }

      for (const trashFileItem of collectedTrashFiles) {
        registerProvenance(trashFileItem, 'trash');
        scanInputs.push(trashFileItem);
      }

      const report = findDuplicateFiles(scanInputs, {
        includeTrashed: includeTrashInScan,
        mediaBankFileIds: includeMediaBankInScan ? mediaBankIdSet : undefined,
      });

      setProvenanceById(nextProvenance);
      setDupReport(report);
      setScanSourceSummary({
        mediaBankCount: includeMediaBankInScan ? mediaBankFiles.length : 0,
        myDriveCount: collectedDriveFiles.length,
        folderCount: foldersRes.files.length,
        linkedAccountCount: scannedLinkedAccounts,
        trashCount: collectedTrashFiles.length,
      });
      setSelectedDupIds(new Set());
      setKeepFileByGroup({});
      setCompareFileByGroup({});
    } catch (err) {
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(err.message);
        return;
      }
      setDupError(err instanceof Error ? err.message : 'Duplicate scan failed.');
    } finally {
      setDupLoading(false);
    }
  }, [isOnline, includeMediaBankInScan, includeTrashInScan, mediaBankFiles, onSessionExpired]);

  useEffect(() => {
    loadTrash();
  }, [loadTrash]);

  useEffect(() => {
    if (subTab === 'duplicates' && !dupReport && !dupLoading && isOnline) {
      scanDuplicates();
    }
  }, [subTab, dupReport, dupLoading, isOnline, scanDuplicates]);

  const allDupFilesById = useMemo(() => {
    const map = new Map<string, DriveFile>();
    if (dupReport) {
      for (const group of dupReport.groups) {
        for (const f of group.files) {
          map.set(f.id, f);
        }
      }
    }
    return map;
  }, [dupReport]);

  const visibleDupGroups = useMemo(() => {
    if (!dupReport) return [];
    if (dupFilterMode === 'all') return dupReport.groups;
    return dupReport.groups.filter((g) => g.matchReason === dupFilterMode);
  }, [dupReport, dupFilterMode]);

  const selectedDupBytes = useMemo(() => {
    let total = 0;
    for (const id of selectedDupIds) {
      const f = allDupFilesById.get(id);
      if (f) total += Number(f.size || 0);
    }
    return total;
  }, [selectedDupIds, allDupFilesById]);

  const totalTrashBytes = useMemo(
    () => trashedFiles.reduce((acc, f) => acc + Number(f.size || 0), 0),
    [trashedFiles]
  );

  const getGroupLayout = (group: DuplicateFileGroup): DuplicateLayoutMode => {
    if (groupLayoutOverrides[group.key]) {
      return groupLayoutOverrides[group.key];
    }
    return group.matchReason === 'hash' ? 'compare' : 'list';
  };

  const toggleGroupLayout = (group: DuplicateFileGroup) => {
    const current = getGroupLayout(group);
    setGroupLayoutOverrides((prev) => ({
      ...prev,
      [group.key]: current === 'compare' ? 'list' : 'compare',
    }));
  };

  const handleCopyMd5 = async (hash: string) => {
    try {
      await navigator.clipboard?.writeText(hash);
      setCopiedMd5(hash);
      window.setTimeout(() => {
        setCopiedMd5((prev) => (prev === hash ? null : prev));
      }, 1800);
    } catch {
      onNotify({
        variant: 'info',
        title: 'MD5 hash',
        description: hash,
      });
    }
  };

  const handleSwapKeepInGroup = (group: DuplicateFileGroup, newKeepId: string) => {
    const previousKeepId = keepFileByGroup[group.key] || group.files[0]?.id;
    setKeepFileByGroup((prev) => ({ ...prev, [group.key]: newKeepId }));
    if (previousKeepId && previousKeepId !== newKeepId) {
      setCompareFileByGroup((prev) => ({ ...prev, [group.key]: previousKeepId }));
      // If the newly kept copy was selected for batch delete, unselect it and select the displaced copy instead
      setSelectedDupIds((prev) => {
        if (!prev.has(newKeepId)) return prev;
        const next = new Set(prev);
        next.delete(newKeepId);
        next.add(previousKeepId);
        return next;
      });
    }
  };

  const toggleTrashSelection = (id: string) => {
    setSelectedTrashIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllTrash = () => {
    if (selectedTrashIds.size === trashedFiles.length) {
      setSelectedTrashIds(new Set());
    } else {
      setSelectedTrashIds(new Set(trashedFiles.map((f) => f.id)));
    }
  };

  const handleRestoreFiles = async (files: DriveFile[]) => {
    if (files.length === 0) return;
    try {
      let restoredCount = 0;
      for (const f of files) {
        await restoreFileFromTrash(f.id);
        restoredCount += 1;
        onLogActivity({
          action: 'move',
          itemName: f.name,
          fileId: f.id,
          fileSize: Number(f.size || 0) || undefined,
          details: 'Restored item from Google Drive Trash',
          status: 'success',
        });
      }
      onNotify({
        variant: 'success',
        title: 'Restored from Trash',
        description: `Restored ${restoredCount} item${restoredCount === 1 ? '' : 's'} to Google Drive.`,
      });
      onDriveMutated();
      await loadTrash();
    } catch (err) {
      if (err instanceof Error && err.name === 'DriveAuthError') {
        onSessionExpired(err.message);
        return;
      }
      onNotify({
        variant: 'error',
        title: 'Restore failed',
        description: err instanceof Error ? err.message : 'Unable to restore item from Trash.',
      });
    }
  };

  const handlePermanentDeleteFiles = (files: DriveFile[]) => {
    if (files.length === 0) return;
    const bytes = files.reduce((acc, f) => acc + Number(f.size || 0), 0);
    onRequestConfirmation({
      title: `Permanently delete ${files.length} item${files.length === 1 ? '' : 's'}?`,
      description:
        files.length === 1
          ? `"${files[0].name}" (${formatBytes(bytes)}) will be permanently erased from Google Drive. This cannot be undone.`
          : `${files.length} items (${formatBytes(bytes)}) will be permanently erased from Google Drive. This action cannot be undone.`,
      confirmLabel: files.length === 1 ? 'Delete Forever' : `Delete Forever (${files.length})`,
      destructive: true,
      onConfirm: async () => {
        const deletedIds: string[] = [];
        for (const f of files) {
          await permanentlyDeleteFile(f.id);
          deletedIds.push(f.id);
          onLogActivity({
            action: 'delete',
            itemName: f.name,
            fileId: f.id,
            fileSize: Number(f.size || 0) || undefined,
            details: 'Permanently deleted from Google Drive Trash',
            status: 'success',
          });
        }
        if (deletedIds.length > 0 && onRemoveFromMediaBank) {
          onRemoveFromMediaBank(deletedIds);
        }
        onNotify({
          variant: 'success',
          title: 'Permanently deleted',
          description: `Erased ${files.length} item${files.length === 1 ? '' : 's'} and reclaimed ${formatBytes(bytes)}.`,
        });
        onDriveMutated();
        await loadTrash();
      },
    });
  };

  const handleEmptyTrash = () => {
    if (trashedFiles.length === 0) return;
    onRequestConfirmation({
      title: 'Empty Google Drive Trash?',
      description: `All ${trashedFiles.length} trashed item${trashedFiles.length === 1 ? '' : 's'} (${formatBytes(totalTrashBytes)}) will be permanently erased from your Google Drive account. This cannot be undone.`,
      confirmLabel: 'Empty Trash Forever',
      destructive: true,
      onConfirm: async () => {
        await emptyDriveTrash();
        if (onRemoveFromMediaBank && trashedFiles.length > 0) {
          onRemoveFromMediaBank(trashedFiles.map((f) => f.id));
        }
        onLogActivity({
          action: 'delete',
          itemName: `${trashedFiles.length} trashed items`,
          fileSize: totalTrashBytes || undefined,
          details: `Emptied Google Drive Trash (${formatBytes(totalTrashBytes)})`,
          status: 'success',
        });
        onNotify({
          variant: 'success',
          title: 'Google Drive Trash emptied',
          description: 'All trashed items were permanently deleted.',
        });
        onDriveMutated();
        await loadTrash();
      },
    });
  };

  const toggleDupSelection = (id: string) => {
    setSelectedDupIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectRedundantDuplicates = () => {
    if (!dupReport) return;
    const next = new Set<string>();
    for (const group of visibleDupGroups) {
      const keepId = keepFileByGroup[group.key] || group.files[0]?.id;
      for (const file of group.files) {
        if (file.id !== keepId) {
          next.add(file.id);
        }
      }
    }
    setSelectedDupIds(next);
  };

  const handleMoveDuplicatesToTrash = () => {
    const selectedFiles = Array.from(selectedDupIds)
      .map((id) => allDupFilesById.get(id))
      .filter((f): f is DriveFile => Boolean(f));
    const activeFiles = selectedFiles.filter((f) => !f.trashed);
    if (activeFiles.length === 0) {
      onNotify({
        variant: 'info',
        title: 'Selected copies are already in Trash',
        description: 'Use "Delete Forever" to permanently erase trashed duplicates.',
      });
      return;
    }

    const activeBytes = activeFiles.reduce((acc, f) => acc + Number(f.size || 0), 0);

    onRequestConfirmation({
      title: `Move ${activeFiles.length} duplicate file${activeFiles.length === 1 ? '' : 's'} to Trash?`,
      description: `Selected duplicate copies (${formatBytes(activeBytes)}) will be moved to Google Drive Trash. You can still restore or permanently erase them afterward.`,
      confirmLabel: `Move to Trash (${activeFiles.length})`,
      destructive: true,
      onConfirm: async () => {
        const trashedIds: string[] = [];
        for (const f of activeFiles) {
          await trashFile(f.id);
          trashedIds.push(f.id);
          onLogActivity({
            action: 'delete',
            itemName: f.name,
            fileId: f.id,
            fileSize: Number(f.size || 0) || undefined,
            details: 'Moved redundant MD5/duplicate copy to Trash',
            status: 'success',
          });
        }
        if (trashedIds.length > 0 && onRemoveFromMediaBank) {
          onRemoveFromMediaBank(trashedIds);
        }
        onNotify({
          variant: 'success',
          title: 'Duplicates moved to Trash',
          description: `Moved ${activeFiles.length} duplicate file${activeFiles.length === 1 ? '' : 's'} to Trash.`,
        });
        onDriveMutated();
        await Promise.all([scanDuplicates(), loadTrash()]);
      },
    });
  };

  const handleDeleteDuplicatesForever = () => {
    const files = Array.from(selectedDupIds)
      .map((id) => allDupFilesById.get(id))
      .filter((f): f is DriveFile => Boolean(f));
    if (files.length === 0) return;

    onRequestConfirmation({
      title: `Permanently delete ${files.length} duplicate file${files.length === 1 ? '' : 's'}?`,
      description: `Selected redundant copies (${formatBytes(selectedDupBytes)}) will be permanently erased from Google Drive to reclaim storage immediately. This cannot be undone.`,
      confirmLabel: `Delete Forever (${files.length})`,
      destructive: true,
      onConfirm: async () => {
        const deletedIds: string[] = [];
        for (const f of files) {
          await permanentlyDeleteFile(f.id);
          deletedIds.push(f.id);
          onLogActivity({
            action: 'delete',
            itemName: f.name,
            fileId: f.id,
            fileSize: Number(f.size || 0) || undefined,
            details: 'Permanently deleted duplicate file from Duplicate Finder',
            status: 'success',
          });
        }
        if (deletedIds.length > 0 && onRemoveFromMediaBank) {
          onRemoveFromMediaBank(deletedIds);
        }
        onNotify({
          variant: 'success',
          title: 'Duplicates permanently deleted',
          description: `Erased ${files.length} duplicate file${files.length === 1 ? '' : 's'} and reclaimed ${formatBytes(selectedDupBytes)}.`,
        });
        onDriveMutated();
        await Promise.all([scanDuplicates(), loadTrash()]);
      },
    });
  };

  const selectedTrashFiles = trashedFiles.filter((f) => selectedTrashIds.has(f.id));
  const selectedActiveDupCount = Array.from(selectedDupIds).filter((id) => {
    const f = allDupFilesById.get(id);
    return Boolean(f && !f.trashed);
  }).length;

  return (
    <div className="flex h-full flex-col bg-white dark:bg-slate-900">
      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Trash &amp; Duplicate Finder
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Restore trashed files, scan Media Bank &amp; connected Google Drive folders by MD5 hash, and batch-delete redundant assets.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setSubTab('trash')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === 'trash'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Drive Trash ({trashedFiles.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('duplicates')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                subTab === 'duplicates'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-slate-100'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
              }`}
            >
              <ScanSearch className="h-3.5 w-3.5" />
              Duplicate Finder
              {dupReport ? ` (${dupReport.groupCount})` : ''}
            </button>
          </div>
        </div>
      </div>

      {/* Trash Tab */}
      {subTab === 'trash' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-mono tabular-nums">
                {trashedFiles.length} item{trashedFiles.length === 1 ? '' : 's'} in Trash ·{' '}
                {formatBytes(totalTrashBytes)}
              </span>
              {selectedTrashFiles.length > 0 && (
                <span className="font-semibold text-blue-700 dark:text-blue-400">
                  {selectedTrashFiles.length} selected
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {selectedTrashFiles.length > 0 && (
                <>
                  <button
                    type="button"
                    onClick={() => handleRestoreFiles(selectedTrashFiles)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300 dark:hover:bg-blue-950"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore ({selectedTrashFiles.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePermanentDeleteFiles(selectedTrashFiles)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Forever ({selectedTrashFiles.length})
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleEmptyTrash}
                disabled={trashedFiles.length === 0 || trashLoading || !isOnline}
                className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-red-900/70 dark:bg-slate-900 dark:text-red-400 dark:hover:bg-red-950/40"
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Empty Trash
              </button>
              <button
                type="button"
                onClick={loadTrash}
                disabled={trashLoading || !isOnline}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${trashLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-6 py-4">
            {trashError && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                {trashError}
              </div>
            )}

            {trashLoading && trashedFiles.length === 0 ? (
              <div className="space-y-2 animate-pulse">
                {[1, 2, 3, 4].map((row) => (
                  <div
                    key={row}
                    className="h-11 rounded-md border border-slate-100 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50"
                  />
                ))}
              </div>
            ) : trashedFiles.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-400 dark:bg-slate-800 dark:text-slate-500">
                  <Trash2 className="h-6 w-6" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Google Drive Trash is empty
                </p>
                <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                  Items you move to Trash from Drive or Duplicate Finder appear here until restored or permanently deleted.
                </p>
              </div>
            ) : (
              <div className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-400">
                    <tr>
                      <th className="w-10 px-3 py-2.5">
                        <button
                          type="button"
                          onClick={toggleAllTrash}
                          aria-label="Toggle select all trashed files"
                          className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                        >
                          {selectedTrashIds.size === trashedFiles.length && trashedFiles.length > 0 ? (
                            <CheckSquare className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                          ) : (
                            <Square className="h-4 w-4" />
                          )}
                        </button>
                      </th>
                      <th className="px-3 py-2.5">Name</th>
                      <th className="px-3 py-2.5">Modified</th>
                      <th className="px-3 py-2.5 text-right">Size</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {trashedFiles.map((file) => {
                      const isSelected = selectedTrashIds.has(file.id);
                      return (
                        <tr
                          key={file.id}
                          className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/50 ${
                            isSelected ? 'bg-blue-50/50 dark:bg-blue-950/30' : ''
                          }`}
                        >
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => toggleTrashSelection(file.id)}
                              aria-label={`Select ${file.name}`}
                              className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              {isSelected ? (
                                <CheckSquare className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                              ) : (
                                <Square className="h-4 w-4" />
                              )}
                            </button>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-center gap-2 min-w-0">
                              {renderFileIcon(file)}
                              <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                                {file.name}
                              </span>
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatDateTime(file.modifiedTime)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                            {isFolder(file) ? '—' : formatBytes(file.size)}
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleRestoreFiles([file])}
                                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50 dark:border-slate-700 dark:text-blue-400 dark:hover:bg-blue-950/60"
                              >
                                Restore
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePermanentDeleteFiles([file])}
                                className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-red-600 hover:bg-red-50 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/40"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* Duplicate Finder Tab — MD5 Hash Scanner + Side-by-Side Comparison */
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-6 py-2.5 dark:border-slate-800 dark:bg-slate-800/40">
            <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
              {dupReport ? (
                <>
                  <span className="font-mono tabular-nums">
                    Scanned {dupReport.scannedCount} files
                    {scanSourceSummary
                      ? ` (${
                          scanSourceSummary.mediaBankCount > 0
                            ? `${scanSourceSummary.mediaBankCount} Media Bank · `
                            : ''
                        }${scanSourceSummary.myDriveCount} My Drive${
                          scanSourceSummary.trashCount > 0
                            ? ` + ${scanSourceSummary.trashCount} Trash`
                            : ''
                        }${
                          scanSourceSummary.linkedAccountCount > 0
                            ? ` · ${scanSourceSummary.linkedAccountCount} Linked Account${
                                scanSourceSummary.linkedAccountCount === 1 ? '' : 's'
                              }`
                            : ''
                        })`
                      : ''}
                    {' · '}
                    {dupReport.groupCount} duplicate group{dupReport.groupCount === 1 ? '' : 's'}
                    {dupReport.md5GroupCount > 0
                      ? ` · ${dupReport.md5GroupCount} identical MD5`
                      : ''}
                    {' · '}
                    {formatBytes(dupReport.reclaimableBytes)} reclaimable
                  </span>
                  {selectedDupIds.size > 0 && (
                    <span className="font-semibold text-blue-700 dark:text-blue-400 font-mono tabular-nums">
                      Selected: {selectedDupIds.size} file{selectedDupIds.size === 1 ? '' : 's'} ·{' '}
                      {formatBytes(selectedDupBytes)} to free
                    </span>
                  )}
                </>
              ) : (
                <span>
                  Scans Media Bank and connected Google Drive folders for identical MD5 hashes and duplicate copies.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeMediaBankInScan}
                  onChange={(e) => {
                    setIncludeMediaBankInScan(e.target.checked);
                    setDupReport(null);
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Include Media Bank ({mediaBankFiles.length})</span>
              </label>

              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeTrashInScan}
                  onChange={(e) => {
                    setIncludeTrashInScan(e.target.checked);
                    setDupReport(null);
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Include Drive Trash in scan</span>
              </label>

              {dupReport && visibleDupGroups.length > 0 && (
                <button
                  type="button"
                  onClick={handleSelectRedundantDuplicates}
                  className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Select Duplicates (Keep 1st)
                </button>
              )}
              {selectedDupIds.size > 0 && (
                <>
                  {selectedActiveDupCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMoveDuplicatesToTrash}
                      className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-300 dark:hover:bg-amber-950"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Move to Trash ({selectedActiveDupCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDeleteDuplicatesForever}
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300 dark:hover:bg-red-950"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Forever ({selectedDupIds.size})
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={scanDuplicates}
                disabled={dupLoading || !isOnline}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${dupLoading ? 'animate-spin' : ''}`} />
                {dupLoading ? 'Scanning MD5...' : 'Rescan Drive'}
              </button>
            </div>
          </div>

          {dupReport && dupReport.groupCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-6 py-2 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400 mr-1">
                  Match Filter:
                </span>
                {[
                  { id: 'all' as const, label: `All Matches (${dupReport.groupCount})` },
                  { id: 'hash' as const, label: `Identical Hash (${dupReport.hashGroupCount})` },
                  { id: 'name' as const, label: `Identical Name (${dupReport.nameGroupCount})` },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDupFilterMode(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                      dupFilterMode === opt.id
                        ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                        : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Identical MD5 groups open in side-by-side comparison for safe batch cleanup
              </span>
            </div>
          )}

          <div className="flex-1 overflow-y-auto px-6 py-4">
            {dupError && (
              <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
                {dupError}
              </div>
            )}

            {dupLoading && !dupReport ? (
              <div className="space-y-3 animate-pulse">
                {[1, 2, 3].map((row) => (
                  <div
                    key={row}
                    className="h-32 rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50"
                  />
                ))}
              </div>
            ) : !dupReport || visibleDupGroups.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                  <ScanSearch className="h-6 w-6" />
                </div>
                <p className="mt-3 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  No matching duplicate files detected
                </p>
                <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                  Scanned {dupReport?.scannedCount ?? 0} non-folder assets across Media Bank and connected Google Drive folders
                  {includeTrashInScan ? ' (including Trash)' : ''}. Every checked asset has a unique MD5 fingerprint and signature.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {visibleDupGroups.map((group) => {
                  const layout = getGroupLayout(group);
                  const keepId = keepFileByGroup[group.key] || group.files[0]?.id;
                  const comparison =
                    layout === 'compare'
                      ? buildDuplicateComparisonPair(
                          group,
                          keepId,
                          compareFileByGroup[group.key],
                          provenanceById
                        )
                      : null;

                  const groupSelectedCount = group.files.filter((f) =>
                    selectedDupIds.has(f.id)
                  ).length;

                  return (
                    <div
                      key={group.key}
                      data-testid={`duplicate-group-${group.matchReason}`}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                    >
                      {/* Group Header */}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-800/60">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          {renderFileIcon(group.files[0])}
                          <span className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {group.displayName}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              group.matchReason === 'hash'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {group.matchReason === 'hash' ? 'Hash Match' : 'Name Match'}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            · {group.files.length} copies · {formatBytes(group.sizeBytes)} each
                          </span>
                          {group.md5Checksum && (
                            <button
                              type="button"
                              onClick={() => handleCopyMd5(group.md5Checksum!)}
                              title={`Copy full MD5 hash: ${group.md5Checksum}`}
                              className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
                            >
                              <Fingerprint className="h-3 w-3 text-indigo-600 dark:text-indigo-400" />
                              <span>MD5 {formatShortMd5(group.md5Checksum)}</span>
                              {copiedMd5 === group.md5Checksum ? (
                                <Check className="h-3 w-3 text-emerald-600" />
                              ) : (
                                <Copy className="h-3 w-3 opacity-60" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-[11px] font-medium tabular-nums text-amber-700 dark:text-amber-400">
                            Reclaim up to {formatBytes(group.reclaimableBytes)}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleGroupLayout(group)}
                            data-testid={`toggle-compare-${group.key}`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            {layout === 'compare' ? (
                              <>
                                <List className="h-3 w-3" />
                                List View
                              </>
                            ) : (
                              <>
                                <Columns2 className="h-3 w-3" />
                                Compare Side-by-Side
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Side-by-Side Comparison View */}
                      {layout === 'compare' && comparison ? (
                        <div
                          data-testid="duplicate-side-by-side-comparison"
                          className="p-4 space-y-3"
                        >
                          {/* Verification Summary Strip */}
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              {comparison.md5Match ? (
                                <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                                  <Fingerprint className="h-3.5 w-3.5" />
                                  Identical MD5 Verified
                                </span>
                              ) : (
                                <span className="font-medium text-amber-700 dark:text-amber-400">
                                  Matched by Name &amp; Size
                                </span>
                              )}
                              {comparison.differences.length > 0 && (
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                  · {comparison.differences.join(' · ')}
                                </span>
                              )}
                            </div>

                            {comparison.candidates.length > 1 && (
                              <div className="flex items-center gap-1">
                                <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                                  Comparing copy:
                                </span>
                                {comparison.candidates.map((cand, idx) => {
                                  const active = cand.id === comparison.candidateFile.id;
                                  return (
                                    <button
                                      key={cand.id}
                                      type="button"
                                      onClick={() =>
                                        setCompareFileByGroup((prev) => ({
                                          ...prev,
                                          [group.key]: cand.id,
                                        }))
                                      }
                                      className={`rounded px-2 py-0.5 font-mono text-[11px] tabular-nums transition-colors ${
                                        active
                                          ? 'bg-blue-600 text-white'
                                          : 'border border-slate-200 text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800'
                                      }`}
                                    >
                                      #{idx + 2}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>

                          {/* 2-Column Equal-Height Comparison Grid */}
                          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 items-stretch">
                            {/* Left Pane: Primary Asset (Keep) */}
                            {(() => {
                              const primary = comparison.primaryFile;
                              const primaryProv = comparison.primaryProvenance;
                              const primarySelected = selectedDupIds.has(primary.id);
                              return (
                                <div
                                  data-testid="duplicate-compare-primary"
                                  className={`flex flex-col rounded-lg border p-3.5 ${
                                    primarySelected
                                      ? 'border-blue-400 bg-blue-50/40 dark:border-blue-700 dark:bg-blue-950/20'
                                      : 'border-emerald-200 bg-emerald-50/20 dark:border-emerald-900/60 dark:bg-emerald-950/10'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
                                    <span className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                                      Primary Copy (Keep)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => toggleDupSelection(primary.id)}
                                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100"
                                      aria-label={`Select duplicate ${primary.name}`}
                                    >
                                      {primarySelected ? (
                                        <CheckSquare className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                                      ) : (
                                        <Square className="h-3.5 w-3.5" />
                                      )}
                                      <span>{primarySelected ? 'Marked Delete' : 'Keep'}</span>
                                    </button>
                                  </div>

                                  <div className="mt-3 flex items-start gap-3">
                                    <div className="h-16 w-24 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                                      <DriveThumbnail file={primary} iconSizeClass="h-6 w-6" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                        {primary.name}
                                      </p>
                                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                                        {primaryProv?.inMediaBank && (
                                          <span className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-400">
                                            <FolderHeart className="h-3 w-3" />
                                            Media Bank
                                          </span>
                                        )}
                                        {primaryProv?.inMediaBank && <span aria-hidden="true">·</span>}
                                        <span>
                                          {primary.trashed
                                            ? 'In Trash'
                                            : primaryProv?.folderName || 'My Drive'}
                                        </span>
                                      </p>
                                    </div>
                                  </div>

                                  <dl className="mt-3 flex-1 space-y-1.5 border-t border-slate-200/70 pt-3 text-[11px] dark:border-slate-800">
                                    <div className="flex items-start justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                                        MD5 Hash
                                      </dt>
                                      <dd className="font-mono text-right break-all tabular-nums text-emerald-700 dark:text-emerald-400">
                                        {primary.md5Checksum || 'Unavailable'}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Size</dt>
                                      <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                        {formatBytes(primary.size)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Location</dt>
                                      <dd className="truncate text-right text-slate-800 dark:text-slate-200">
                                        {formatProvenanceSummary(primary, primaryProv)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Modified</dt>
                                      <dd className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                        {formatDateTime(primary.modifiedTime)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Media</dt>
                                      <dd className="truncate text-right font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
                                        {formatMediaSpec(primary)}
                                      </dd>
                                    </div>
                                  </dl>
                                </div>
                              );
                            })()}

                            {/* Right Pane: Redundant Candidate Copy */}
                            {(() => {
                              const candidate = comparison.candidateFile;
                              const candidateProv = comparison.candidateProvenance;
                              const candidateSelected = selectedDupIds.has(candidate.id);
                              return (
                                <div
                                  data-testid="duplicate-compare-candidate"
                                  className={`flex flex-col rounded-lg border p-3.5 ${
                                    candidateSelected
                                      ? 'border-red-300 bg-red-50/40 dark:border-red-900/70 dark:bg-red-950/20'
                                      : 'border-slate-200 bg-slate-50/40 dark:border-slate-800 dark:bg-slate-800/30'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-800">
                                    <span className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                                      Redundant Copy #{comparison.candidateIndex + 2}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => handleSwapKeepInGroup(group, candidate.id)}
                                      data-testid="swap-keep-btn"
                                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                                    >
                                      <ArrowLeftRight className="h-3 w-3" />
                                      Keep This Instead
                                    </button>
                                  </div>

                                  <div className="mt-3 flex items-start gap-3">
                                    <div className="h-16 w-24 shrink-0 overflow-hidden rounded-md border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                                      <DriveThumbnail file={candidate} iconSizeClass="h-6 w-6" />
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                                        {candidate.name}
                                      </p>
                                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
                                        {candidateProv?.inMediaBank && (
                                          <span className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-400">
                                            <FolderHeart className="h-3 w-3" />
                                            Media Bank
                                          </span>
                                        )}
                                        {candidateProv?.inMediaBank && (
                                          <span aria-hidden="true">·</span>
                                        )}
                                        <span
                                          className={
                                            candidate.trashed
                                              ? 'font-medium text-red-700 dark:text-red-400'
                                              : ''
                                          }
                                        >
                                          {candidate.trashed
                                            ? 'In Trash'
                                            : candidateProv?.folderName || 'My Drive'}
                                        </span>
                                      </p>
                                    </div>
                                  </div>

                                  <dl className="mt-3 flex-1 space-y-1.5 border-t border-slate-200/70 pt-3 text-[11px] dark:border-slate-800">
                                    <div className="flex items-start justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400 shrink-0">
                                        MD5 Hash
                                      </dt>
                                      <dd
                                        className={`font-mono text-right break-all tabular-nums ${
                                          comparison.md5Match
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-slate-700 dark:text-slate-300'
                                        }`}
                                      >
                                        {candidate.md5Checksum || 'Unavailable'}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Size</dt>
                                      <dd className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                        {formatBytes(candidate.size)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Location</dt>
                                      <dd
                                        className={`truncate text-right ${
                                          comparison.sameFolder
                                            ? 'text-slate-800 dark:text-slate-200'
                                            : 'font-medium text-amber-700 dark:text-amber-400'
                                        }`}
                                      >
                                        {formatProvenanceSummary(candidate, candidateProv)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Modified</dt>
                                      <dd className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                                        {formatDateTime(candidate.modifiedTime)}
                                      </dd>
                                    </div>
                                    <div className="flex items-center justify-between gap-2">
                                      <dt className="text-slate-500 dark:text-slate-400">Media</dt>
                                      <dd className="truncate text-right font-mono text-[10px] tabular-nums text-slate-600 dark:text-slate-400">
                                        {formatMediaSpec(candidate)}
                                      </dd>
                                    </div>
                                  </dl>

                                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-800">
                                    <button
                                      type="button"
                                      onClick={() => toggleDupSelection(candidate.id)}
                                      data-testid="select-candidate-batch-delete"
                                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                                        candidateSelected
                                          ? 'border-red-300 bg-red-600 text-white hover:bg-red-700 dark:border-red-800'
                                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800'
                                      }`}
                                    >
                                      {candidateSelected ? (
                                        <CheckSquare className="h-3.5 w-3.5" />
                                      ) : (
                                        <Square className="h-3.5 w-3.5" />
                                      )}
                                      <span>
                                        {candidateSelected
                                          ? 'Selected for Batch Delete'
                                          : 'Select for Batch Delete'}
                                      </span>
                                    </button>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>

                          {groupSelectedCount > 0 && (
                            <p className="font-mono text-[11px] tabular-nums text-blue-700 dark:text-blue-400">
                              {groupSelectedCount} copy{groupSelectedCount === 1 ? '' : ' copies'} in
                              this group queued for batch delete.
                            </p>
                          )}
                        </div>
                      ) : (
                        /* Compact List View */
                        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                          {group.files.map((file, idx) => {
                            const selected = selectedDupIds.has(file.id);
                            const isKeep = file.id === keepId;
                            const prov = provenanceById[file.id];
                            return (
                              <li
                                key={file.id}
                                className={`flex items-center justify-between gap-3 px-4 py-2.5 text-xs ${
                                  selected
                                    ? 'bg-blue-50/50 dark:bg-blue-950/30'
                                    : 'hover:bg-slate-50/60 dark:hover:bg-slate-800/40'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => toggleDupSelection(file.id)}
                                    aria-label={`Select duplicate ${file.name}`}
                                    className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 shrink-0"
                                  >
                                    {selected ? (
                                      <CheckSquare className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                                    ) : (
                                      <Square className="h-4 w-4" />
                                    )}
                                  </button>
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="truncate font-medium text-slate-900 dark:text-slate-100">
                                        {file.name}
                                      </span>
                                      {isKeep && !file.trashed && (
                                        <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                          Keep
                                        </span>
                                      )}
                                      {prov?.inMediaBank && (
                                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-400">
                                          <FolderHeart className="h-3 w-3" />
                                          Media Bank
                                        </span>
                                      )}
                                      {file.trashed ? (
                                        <span className="text-[11px] font-medium text-red-700 dark:text-red-400">
                                          In Trash
                                        </span>
                                      ) : (
                                        prov?.folderName && (
                                          <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                            · {prov.folderName}
                                          </span>
                                        )
                                      )}
                                    </div>
                                    <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                                      Modified {formatDateTime(file.modifiedTime)}
                                      {file.md5Checksum ? ` · MD5 ${formatShortMd5(file.md5Checksum)}` : ''}
                                      {idx > 0 && !file.trashed ? ' · Duplicate copy' : ''}
                                    </p>
                                  </div>
                                </div>

                                <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
                                  {formatBytes(file.size)}
                                </span>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
