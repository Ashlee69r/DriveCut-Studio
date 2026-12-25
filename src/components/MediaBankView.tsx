import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckSquare,
  Clapperboard,
  CopyPlus,
  Download,
  Edit3,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  Loader2,
  MoreVertical,
  Music,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DriveFile, FolderLabel, ToastItem } from '../types/drive';
import { duplicateFile, fetchMediaBlobUrl, listDriveFiles } from '../lib/driveApi';
import {
  formatBytes,
  formatDuration,
  formatRelativeDate,
  getEffectiveFileId,
  getEffectiveMimeType,
  getMediaKind,
} from '../lib/format';
import {
  buildDuplicateFileName,
  copyTextToClipboard,
  resolveDriveFileUrl,
  triggerBrowserFileDownload,
} from '../lib/mediaQuickActions';
import { MediaPreviewModal } from './MediaPreviewModal';
import { BatchRenameModal, RenameRecord } from './BatchRenameModal';
import { DriveThumbnail } from './DriveThumbnail';

import { isNetworkOfflineError } from '../lib/driveCache';
import { MediaBankShortcutAction } from '../lib/keyboardShortcuts';
import {
  collectMediaAiTagCounts,
  getPendingSuggestedLabels,
  matchesMediaBankFilters,
  MediaAiBatchProgress,
  MediaAiStoreState,
  selectAllVisibleFileIds,
  selectUnanalyzedVisibleFileIds,
} from '../lib/mediaAiTags';
import {
  generateMediaThumbnailDataUrl,
  getCachedMediaThumbnail,
  getThumbnailCacheKey,
  isThumbnailEligible,
  loadThumbnailPreviewPreference,
  saveThumbnailPreviewPreference,
} from '../lib/mediaThumbnails';
import { RoughCutPlan } from '../lib/geminiRoughCut';
import { RoughCutModal } from './RoughCutModal';

interface MediaBankViewProps {
  bankFiles: DriveFile[];
  isOnline?: boolean;
  shortcutCommand?: { action: MediaBankShortcutAction; nonce: number } | null;
  folderLabels?: FolderLabel[];
  getFileLabelIds?: (fileId: string) => string[];
  mediaAiStore?: MediaAiStoreState;
  analyzingMediaIds?: Set<string>;
  aiBatchProgress?: MediaAiBatchProgress | null;
  mediaAiErrors?: Record<string, string>;
  autoAnalyzeEnabled?: boolean;
  onToggleAutoAnalyze?: (enabled: boolean) => void;
  onAnalyzeMediaFiles?: (files: DriveFile[], force?: boolean) => void;
  onApplySuggestedLabel?: (file: DriveFile, labelName: string) => void;
  onDismissSuggestedLabel?: (fileId: string, labelName: string) => void;
  onRemoveAiTag?: (fileId: string, tag: string) => void;
  onRemoveWorkspaceLabel?: (fileId: string, labelId: string) => void;
  onAddFilesToBank: (files: DriveFile[]) => void;
  onRemoveFromBank: (fileId: string) => void;
  onFilesRenamed: (updatedFiles: DriveFile[], renameRecords: RenameRecord[]) => void;
  onFileDuplicated?: (duplicatedFile: DriveFile, sourceFile: DriveFile) => void;
  onSendToVideoStudio: (files: DriveFile[]) => void;
  onApplyRoughCut?: (plan: RoughCutPlan, files: DriveFile[]) => void;
  onOpenUpload: () => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
  onSessionExpired: (message: string) => void;
}

const EMPTY_AI_STORE: MediaAiStoreState = { analyses: {} };
const EMPTY_ANALYZING_SET = new Set<string>();
const EMPTY_AI_ERRORS: Record<string, string> = {};
const EMPTY_FOLDER_LABELS: FolderLabel[] = [];

export const MediaBankView: React.FC<MediaBankViewProps> = ({
  bankFiles,
  isOnline = true,
  shortcutCommand = null,
  folderLabels = EMPTY_FOLDER_LABELS,
  getFileLabelIds,
  mediaAiStore = EMPTY_AI_STORE,
  analyzingMediaIds = EMPTY_ANALYZING_SET,
  aiBatchProgress = null,
  mediaAiErrors = EMPTY_AI_ERRORS,
  autoAnalyzeEnabled = true,
  onToggleAutoAnalyze,
  onAnalyzeMediaFiles,
  onApplySuggestedLabel,
  onDismissSuggestedLabel,
  onRemoveAiTag,
  onRemoveWorkspaceLabel,
  onAddFilesToBank,
  onRemoveFromBank,
  onFilesRenamed,
  onFileDuplicated,
  onSendToVideoStudio,
  onApplyRoughCut,
  onOpenUpload,
  onNotify,
  onSessionExpired,
}) => {
  const [tab, setTab] = useState<'bank' | 'discover'>('bank');
  const [discoverFiles, setDiscoverFiles] = useState<DriveFile[]>([]);
  const [loadingDiscover, setLoadingDiscover] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<'all' | 'video' | 'image' | 'audio'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [activeLabelFilterId, setActiveLabelFilterId] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'modifiedTime' | 'name' | 'size'>('modifiedTime');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchSelectMode, setBatchSelectMode] = useState(false);
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [showBatchRename, setShowBatchRename] = useState(false);
  const [showRoughCutModal, setShowRoughCutModal] = useState(false);
  const [openQuickMenuId, setOpenQuickMenuId] = useState<string | null>(null);
  const [busyActionByFileId, setBusyActionByFileId] = useState<
    Record<string, 'duplicate' | 'download' | undefined>
  >({});
  const [copiedUrlFileId, setCopiedUrlFileId] = useState<string | null>(null);
  const [showThumbnails, setShowThumbnails] = useState<boolean>(() =>
    loadThumbnailPreviewPreference()
  );
  const [generatedThumbnails, setGeneratedThumbnails] = useState<Record<string, string>>({});
  const generatedThumbnailsRef = useRef<Record<string, string>>({});
  generatedThumbnailsRef.current = generatedThumbnails;
  const [generatingThumbKeys, setGeneratingThumbKeys] = useState<Set<string>>(() => new Set());
  const [failedThumbnailLinkKeys, setFailedThumbnailLinkKeys] = useState<Set<string>>(
    () => new Set()
  );
  const failedGeneratedThumbKeysRef = useRef<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement>(null);
  const quickMenuContainerRef = useRef<HTMLDivElement | null>(null);

  const handleToggleThumbnails = useCallback(() => {
    setShowThumbnails((prev) => {
      const next = !prev;
      saveThumbnailPreviewPreference(next);
      if (next) {
        failedGeneratedThumbKeysRef.current.clear();
      }
      return next;
    });
  }, []);

  const handleThumbnailLinkError = useCallback((cacheKey: string) => {
    setFailedThumbnailLinkKeys((prev) => {
      if (prev.has(cacheKey)) return prev;
      const next = new Set(prev);
      next.add(cacheKey);
      return next;
    });
  }, []);

  const bankIdSet = useMemo(
    () => new Set(bankFiles.map((f) => getEffectiveFileId(f))),
    [bankFiles]
  );

  const loadDriveMedia = useCallback(async () => {
    if (!isOnline) {
      setDiscoverError('Offline — reconnect to scan all Google Drive media.');
      return;
    }
    setLoadingDiscover(true);
    setDiscoverError(null);
    try {
      const res = await listDriveFiles({
        query:
          "trashed = false and (mimeType contains 'video/' or mimeType contains 'image/' or mimeType contains 'audio/')",
        orderBy: 'modifiedTime desc',
        pageSize: 150,
      });
      setDiscoverFiles(res.files);
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        setDiscoverError('Offline — reconnect to scan Google Drive media.');
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to scan Drive media.';
        if (err instanceof Error && err.name === 'DriveAuthError') {
          onSessionExpired(msg);
        }
        setDiscoverError(msg);
      }
    } finally {
      setLoadingDiscover(false);
    }
  }, [isOnline, onSessionExpired]);

  useEffect(() => {
    if (tab === 'discover' && discoverFiles.length === 0 && isOnline) {
      loadDriveMedia();
    }
  }, [tab, discoverFiles.length, isOnline, loadDriveMedia]);

  // If bank is empty on initial mount, pre-load discover tab so user has immediate access
  useEffect(() => {
    if (bankFiles.length === 0 && discoverFiles.length === 0 && isOnline) {
      loadDriveMedia();
    }
  }, [bankFiles.length, discoverFiles.length, isOnline, loadDriveMedia]);

  const activeSource = tab === 'bank' ? bankFiles : discoverFiles;

  const folderLabelById = useMemo(
    () => new Map(folderLabels.map((label) => [label.id, label])),
    [folderLabels]
  );

  const getAppliedLabelsForFile = useCallback(
    (file: DriveFile): FolderLabel[] => {
      if (!getFileLabelIds) return [];
      const ids = getFileLabelIds(getEffectiveFileId(file));
      return ids
        .map((id) => folderLabelById.get(id))
        .filter((l): l is FolderLabel => Boolean(l));
    },
    [folderLabelById, getFileLabelIds]
  );

  const aiTagCounts = useMemo(
    () => collectMediaAiTagCounts(activeSource, mediaAiStore),
    [activeSource, mediaAiStore]
  );

  const appliedLabelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const file of activeSource) {
      const applied = getAppliedLabelsForFile(file);
      for (const lbl of applied) {
        counts.set(lbl.id, (counts.get(lbl.id) || 0) + 1);
      }
    }
    return folderLabels
      .map((label) => ({ label, count: counts.get(label.id) || 0 }))
      .filter((entry) => entry.count > 0);
  }, [activeSource, folderLabels, getAppliedLabelsForFile]);

  const visibleFiles = useMemo(() => {
    const filtered = activeSource.filter((file) => {
      const kind = getMediaKind(getEffectiveMimeType(file));
      if (!kind) return false;
      if (kindFilter !== 'all' && kind !== kindFilter) return false;
      const effectiveId = getEffectiveFileId(file);
      const analysis = mediaAiStore.analyses[effectiveId];
      const appliedLabels = getAppliedLabelsForFile(file);
      return matchesMediaBankFilters({
        file,
        analysis,
        appliedLabels,
        searchQuery,
        activeTagFilter,
        activeLabelFilterId,
      });
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      if (sortBy === 'size') return Number(b.size || 0) - Number(a.size || 0);
      return (
        new Date(b.modifiedTime || 0).getTime() -
        new Date(a.modifiedTime || 0).getTime()
      );
    });
  }, [
    activeSource,
    kindFilter,
    mediaAiStore.analyses,
    getAppliedLabelsForFile,
    searchQuery,
    activeTagFilter,
    activeLabelFilterId,
    sortBy,
  ]);

  // Generate small client-side canvas previews for visible images & videos when Thumbnail Previews are ON
  useEffect(() => {
    if (!showThumbnails || !isOnline) {
      setGeneratingThumbKeys((prev) => (prev.size > 0 ? new Set() : prev));
      return;
    }

    const cachedMatches: Record<string, string> = {};
    const pendingFiles: DriveFile[] = [];

    for (const file of visibleFiles) {
      if (!isThumbnailEligible(file)) continue;
      const cacheKey = getThumbnailCacheKey(file);
      const needsClientPreview =
        !file.thumbnailLink || failedThumbnailLinkKeys.has(cacheKey);
      if (!needsClientPreview) continue;
      if (generatedThumbnailsRef.current[cacheKey]) continue;

      const cached = getCachedMediaThumbnail(file);
      if (cached) {
        cachedMatches[cacheKey] = cached;
        continue;
      }

      if (failedGeneratedThumbKeysRef.current.has(cacheKey)) continue;
      pendingFiles.push(file);
    }

    if (Object.keys(cachedMatches).length > 0) {
      setGeneratedThumbnails((prev) => ({ ...prev, ...cachedMatches }));
    }

    if (pendingFiles.length === 0) return;

    let cancelled = false;
    const activeRunKeys = new Set<string>();
    const MAX_CONCURRENCY = 3;
    let cursor = 0;

    const runWorker = async () => {
      while (!cancelled && cursor < pendingFiles.length) {
        const file = pendingFiles[cursor++];
        const cacheKey = getThumbnailCacheKey(file);
        activeRunKeys.add(cacheKey);
        setGeneratingThumbKeys((prev) => {
          const next = new Set(prev);
          next.add(cacheKey);
          return next;
        });

        try {
          const dataUrl = await generateMediaThumbnailDataUrl(file, fetchMediaBlobUrl);
          if (!cancelled) {
            if (dataUrl) {
              setGeneratedThumbnails((prev) =>
                prev[cacheKey] === dataUrl ? prev : { ...prev, [cacheKey]: dataUrl }
              );
            } else {
              failedGeneratedThumbKeysRef.current.add(cacheKey);
            }
          }
        } finally {
          activeRunKeys.delete(cacheKey);
          setGeneratingThumbKeys((prev) => {
            if (!prev.has(cacheKey)) return prev;
            const next = new Set(prev);
            next.delete(cacheKey);
            return next;
          });
        }
      }
    };

    const workers = Array.from(
      { length: Math.min(MAX_CONCURRENCY, pendingFiles.length) },
      () => runWorker()
    );
    void Promise.all(workers);

    return () => {
      cancelled = true;
      if (activeRunKeys.size > 0) {
        setGeneratingThumbKeys((prev) => {
          const next = new Set(prev);
          for (const key of activeRunKeys) next.delete(key);
          return next;
        });
      }
    };
  }, [showThumbnails, isOnline, visibleFiles, failedThumbnailLinkKeys]);

  const unanalyzedVisibleFiles = useMemo(
    () =>
      visibleFiles.filter(
        (file) => !mediaAiStore.analyses[getEffectiveFileId(file)]
      ),
    [visibleFiles, mediaAiStore.analyses]
  );

  const activeAnalyzingCount = useMemo(
    () =>
      activeSource.filter((file) =>
        analyzingMediaIds.has(getEffectiveFileId(file))
      ).length,
    [activeSource, analyzingMediaIds]
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedFiles = visibleFiles.filter((f) => selectedIds.has(f.id));

  const allVisibleSelected =
    visibleFiles.length > 0 && visibleFiles.every((f) => selectedIds.has(f.id));

  const selectedAnalyzingCount = useMemo(
    () =>
      selectedFiles.filter((f) => analyzingMediaIds.has(getEffectiveFileId(f))).length,
    [selectedFiles, analyzingMediaIds]
  );

  // Escape exits Batch Select mode & clears selection when no modal/popover is open
  useEffect(() => {
    if (!batchSelectMode && selectedIds.size === 0) return;
    if (previewFile || showBatchRename || openQuickMenuId) return;

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setBatchSelectMode(false);
        setSelectedIds(new Set());
      }
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [batchSelectMode, selectedIds.size, previewFile, showBatchRename, openQuickMenuId]);

  // Close Quick Action popover on outside pointer interaction or Escape key
  useEffect(() => {
    if (!openQuickMenuId) return;

    const handleOutsidePointerDown = (e: MouseEvent) => {
      if (
        quickMenuContainerRef.current &&
        quickMenuContainerRef.current.contains(e.target as Node)
      ) {
        return;
      }
      setOpenQuickMenuId(null);
    };

    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenQuickMenuId(null);
      }
    };

    document.addEventListener('mousedown', handleOutsidePointerDown);
    window.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsidePointerDown);
      window.removeEventListener('keydown', handleEscape);
    };
  }, [openQuickMenuId]);

  const handleDuplicateMedia = useCallback(
    async (file: DriveFile) => {
      if (!isOnline) {
        onNotify?.({
          variant: 'warning',
          title: 'Offline mode',
          description: 'Reconnect to duplicate files in Google Drive.',
        });
        return;
      }

      const copyName = buildDuplicateFileName(file.name);
      setBusyActionByFileId((prev) => ({ ...prev, [file.id]: 'duplicate' }));
      try {
        const duplicated = await duplicateFile(file, copyName);
        setDiscoverFiles((prev) => {
          const exists = prev.some((item) => item.id === duplicated.id);
          return exists ? prev : [duplicated, ...prev];
        });
        if (onFileDuplicated) {
          onFileDuplicated(duplicated, file);
        } else {
          onAddFilesToBank([duplicated]);
        }
        setOpenQuickMenuId(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to duplicate file in Google Drive.';
        if (err instanceof Error && err.name === 'DriveAuthError') {
          onSessionExpired(msg);
        }
        onNotify?.({
          variant: 'error',
          title: 'Duplicate failed',
          description: isNetworkOfflineError(err)
            ? 'Network offline — reconnect to duplicate this file.'
            : msg,
        });
      } finally {
        setBusyActionByFileId((prev) => {
          const next = { ...prev };
          delete next[file.id];
          return next;
        });
      }
    },
    [isOnline, onAddFilesToBank, onFileDuplicated, onNotify, onSessionExpired]
  );

  const handleCopyDriveUrl = useCallback(
    async (file: DriveFile) => {
      const url = resolveDriveFileUrl(file);
      const copied = await copyTextToClipboard(url);
      if (copied) {
        setCopiedUrlFileId(file.id);
        window.setTimeout(() => {
          setCopiedUrlFileId((prev) => (prev === file.id ? null : prev));
        }, 1800);
        onNotify?.({
          variant: 'success',
          title: 'Drive URL copied',
          description: `Copied link for "${file.name}" to clipboard.`,
        });
      } else {
        onNotify?.({
          variant: 'error',
          title: 'Clipboard unavailable',
          description: 'Unable to copy the Google Drive URL automatically.',
        });
      }
      setOpenQuickMenuId(null);
    },
    [onNotify]
  );

  const handleDownloadMedia = useCallback(
    async (file: DriveFile) => {
      if (!isOnline) {
        onNotify?.({
          variant: 'warning',
          title: 'Offline mode',
          description: 'Reconnect to download media files from Google Drive.',
        });
        return;
      }
      if (file.capabilities?.canDownload === false) {
        onNotify?.({
          variant: 'warning',
          title: 'Download restricted',
          description: `"${file.name}" does not allow downloading.`,
        });
        return;
      }

      setBusyActionByFileId((prev) => ({ ...prev, [file.id]: 'download' }));
      try {
        const blobUrl = await fetchMediaBlobUrl(file);
        triggerBrowserFileDownload(blobUrl, file.name);
        onNotify?.({
          variant: 'success',
          title: 'Download started',
          description: `Downloading "${file.name}" from Google Drive.`,
        });
        setOpenQuickMenuId(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to download media from Google Drive.';
        if (err instanceof Error && err.name === 'DriveAuthError') {
          onSessionExpired(msg);
        }
        onNotify?.({
          variant: 'error',
          title: 'Download failed',
          description: isNetworkOfflineError(err)
            ? 'Network offline — reconnect to download this file.'
            : msg,
        });
      } finally {
        setBusyActionByFileId((prev) => {
          const next = { ...prev };
          delete next[file.id];
          return next;
        });
      }
    },
    [isOnline, onNotify, onSessionExpired]
  );

  const lastHandledShortcutNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!shortcutCommand) return;
    if (lastHandledShortcutNonceRef.current === shortcutCommand.nonce) return;
    lastHandledShortcutNonceRef.current = shortcutCommand.nonce;

    const { action } = shortcutCommand;
    switch (action.type) {
      case 'media-bank-tab':
        setTab(action.tab);
        setSelectedIds(new Set());
        break;
      case 'media-bank-focus-search':
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        break;
      case 'media-bank-filter-kind':
        setKindFilter(action.kind);
        break;
      case 'media-bank-toggle-select-all':
        if (visibleFiles.length > 0) {
          setSelectedIds((prev) =>
            prev.size === visibleFiles.length
              ? new Set()
              : new Set(visibleFiles.map((f) => f.id))
          );
        }
        break;
      case 'media-bank-refresh':
        setTab('discover');
        void loadDriveMedia();
        break;
      case 'media-bank-send-to-studio':
        if (selectedFiles.length > 0) {
          onAddFilesToBank(selectedFiles);
          onSendToVideoStudio(selectedFiles);
        } else if (bankFiles.length > 0) {
          onSendToVideoStudio(bankFiles);
        }
        break;
      case 'media-bank-remove-selected':
        if (tab === 'bank' && selectedIds.size > 0) {
          for (const id of selectedIds) {
            onRemoveFromBank(id);
          }
          setSelectedIds(new Set());
        }
        break;
      default:
        break;
    }
  }, [
    shortcutCommand,
    visibleFiles,
    selectedFiles,
    bankFiles,
    tab,
    selectedIds,
    loadDriveMedia,
    onAddFilesToBank,
    onSendToVideoStudio,
    onRemoveFromBank,
  ]);

  return (
    <div className="flex h-full flex-col">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Media Bank</h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Collect videos, images, and audio from My Drive or Shared folders to build video timelines.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {onAnalyzeMediaFiles && (
            <button
              type="button"
              onClick={() => {
                if (selectedFiles.length > 0) {
                  onAnalyzeMediaFiles(selectedFiles, true);
                } else if (unanalyzedVisibleFiles.length > 0) {
                  onAnalyzeMediaFiles(unanalyzedVisibleFiles, false);
                } else if (visibleFiles.length > 0) {
                  onAnalyzeMediaFiles(visibleFiles, true);
                }
              }}
              disabled={!isOnline || visibleFiles.length === 0 || activeAnalyzingCount > 0}
              data-testid="media-bank-analyze-ai-btn"
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3.5 py-2 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/80 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {activeAnalyzingCount > 0 ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
              )}
              {activeAnalyzingCount > 0
                ? `Analyzing (${activeAnalyzingCount})...`
                : selectedFiles.length > 0
                  ? `Analyze Selected (${selectedFiles.length})`
                  : unanalyzedVisibleFiles.length > 0
                    ? `Analyze with AI (${unanalyzedVisibleFiles.length})`
                    : 'Re-analyze All'}
            </button>
          )}
          {onApplySuggestedLabel && (() => {
            const target = selectedFiles.length > 0 ? selectedFiles : visibleFiles;
            const totalSuggestions = target.reduce(
              (sum, f) => sum + (mediaAiStore.analyses[f.id]?.suggestedLabels?.length || 0),
              0
            );
            if (totalSuggestions === 0) return null;
            return (
              <button
                type="button"
                data-testid="media-bank-bulk-apply-labels-btn"
                onClick={() => {
                  let applied = 0;
                  let fileCount = 0;
                  for (const file of target) {
                    const suggested = mediaAiStore.analyses[file.id]?.suggestedLabels || [];
                    if (suggested.length === 0) continue;
                    fileCount += 1;
                    for (const labelName of suggested) {
                      onApplySuggestedLabel(file, labelName);
                      applied += 1;
                    }
                  }
                  if (applied > 0) {
                    onNotify?.({
                      variant: 'success',
                      title: 'Applied AI suggested labels',
                      description: `Applied ${applied} label${applied === 1 ? '' : 's'} across ${fileCount} media asset${fileCount === 1 ? '' : 's'}.`,
                    });
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 whitespace-nowrap shrink-0"
              >
                <Tag className="h-3.5 w-3.5" />
                Apply AI Labels ({totalSuggestions})
              </button>
            );
          })()}
          <button
            type="button"
            onClick={() => setShowBatchRename(true)}
            disabled={visibleFiles.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Edit3 className="h-3.5 w-3.5" />
            {selectedFiles.length > 0
              ? `Batch Rename (${selectedFiles.length})`
              : 'Batch Rename'}
          </button>
          <button
            type="button"
            onClick={onOpenUpload}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Media
          </button>
          {onApplyRoughCut && (
            <button
              type="button"
              data-testid="media-bank-rough-cut-btn"
              onClick={() => setShowRoughCutModal(true)}
              disabled={selectedFiles.length === 0 && bankFiles.length === 0}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" />
              AI Rough Cut
            </button>
          )}
          <button
            type="button"
            onClick={() =>
              onSendToVideoStudio(
                selectedFiles.length > 0 ? selectedFiles : bankFiles
              )
            }
            disabled={selectedFiles.length === 0 && bankFiles.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Clapperboard className="h-3.5 w-3.5" />
            {selectedFiles.length > 0
              ? `Create Video (${selectedFiles.length} Clips)`
              : `Open in Video Studio (${bankFiles.length})`}
          </button>
        </div>
      </div>

      {/* Sub-navigation & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            <button
              type="button"
              onClick={() => {
                setTab('bank');
                setSelectedIds(new Set());
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'bank'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              Active Bin ({bankFiles.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('discover');
                setSelectedIds(new Set());
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'discover'
                  ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All Drive Media ({discoverFiles.length})
            </button>
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
            {[
              { id: 'all', label: 'All' },
              { id: 'video', label: 'Videos' },
              { id: 'image', label: 'Images' },
              { id: 'audio', label: 'Audio' },
            ].map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKindFilter(k.id as 'all' | 'video' | 'image' | 'audio')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  kindFilter === k.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={showThumbnails}
            data-testid="media-bank-thumbnails-toggle"
            onClick={handleToggleThumbnails}
            title="Show or hide generated thumbnail previews for images and videos"
            className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showThumbnails
                ? 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
            }`}
          >
            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Thumbnails</span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                showThumbnails
                  ? 'bg-blue-600'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                  showThumbnails ? 'translate-x-3.5' : 'translate-x-0.5'
                }`}
              />
            </span>
          </button>

          {onToggleAutoAnalyze && (
            <button
              type="button"
              role="switch"
              aria-checked={autoAnalyzeEnabled}
              data-testid="media-ai-auto-toggle"
              onClick={() => onToggleAutoAnalyze(!autoAnalyzeEnabled)}
              title="Automatically analyze uploaded or newly added media with Gemini AI"
              className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                autoAnalyzeEnabled
                  ? 'border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 shrink-0" />
              <span>Auto-tag AI</span>
              <span
                aria-hidden="true"
                className={`relative inline-flex h-4 w-7 items-center rounded-full transition-colors ${
                  autoAnalyzeEnabled
                    ? 'bg-blue-600'
                    : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                    autoAnalyzeEnabled ? 'translate-x-3.5' : 'translate-x-0.5'
                  }`}
                />
              </span>
            </button>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search media, AI tags, and labels"
              placeholder="Search name, AI tags, labels..."
              className="w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />
          </div>

          <select
            value={sortBy}
            onChange={(e) =>
              setSortBy(e.target.value as 'modifiedTime' | 'name' | 'size')
            }
            aria-label="Sort media"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200"
          >
            <option value="modifiedTime">Newest First</option>
            <option value="name">Name (A–Z)</option>
            <option value="size">Largest First</option>
          </select>

          {visibleFiles.length > 0 && (
            <>
              <button
                type="button"
                data-testid="media-bank-batch-select-btn"
                aria-pressed={batchSelectMode}
                onClick={() => {
                  setBatchSelectMode((prev) => {
                    const next = !prev;
                    if (!next) setSelectedIds(new Set());
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  batchSelectMode
                    ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                {batchSelectMode ? 'Exit Batch Select' : 'Batch Select'}
              </button>

              <button
                type="button"
                data-testid="media-bank-select-all-btn"
                onClick={() => {
                  if (allVisibleSelected) {
                    setSelectedIds(new Set());
                  } else {
                    setSelectedIds(selectAllVisibleFileIds(visibleFiles));
                  }
                }}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                {allVisibleSelected ? 'Clear All' : 'Select All'}
              </button>
            </>
          )}

          {tab === 'discover' && (
            <button
              type="button"
              onClick={loadDriveMedia}
              title="Rescan Google Drive media"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loadingDiscover ? 'animate-spin' : ''}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Interactive Workspace Label & Gemini AI Tag Filter Bar */}
      {(appliedLabelCounts.length > 0 || aiTagCounts.length > 0) && (
        <div
          data-testid="media-ai-filter-bar"
          className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-6 py-2.5"
        >
          {appliedLabelCounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                <Tag className="h-3 w-3" />
                Labels
              </span>
              {appliedLabelCounts.map(({ label, count }) => {
                const isActive = activeLabelFilterId === label.id;
                return (
                  <button
                    key={label.id}
                    type="button"
                    onClick={() =>
                      setActiveLabelFilterId((prev) =>
                        prev === label.id ? null : label.id
                      )
                    }
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: label.color }}
                    />
                    <span>{label.name}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {aiTagCounts.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                <Sparkles className="h-3 w-3" />
                AI Tags
              </span>
              {aiTagCounts.slice(0, 12).map(({ tag, count }) => {
                const isActive = activeTagFilter === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() =>
                      setActiveTagFilter((prev) => (prev === tag ? null : tag))
                    }
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <span>#{tag}</span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400 dark:text-slate-500">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {(activeTagFilter || activeLabelFilterId) && (
            <button
              type="button"
              onClick={() => {
                setActiveTagFilter(null);
                setActiveLabelFilterId(null);
              }}
              className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              <X className="h-3 w-3" />
              Clear tag filter
            </button>
          )}
        </div>
      )}

      {/* Batch Select & Selection Bar */}
      {(batchSelectMode || selectedIds.size > 0) && (
        <div
          data-testid="media-bank-batch-bar"
          className="flex flex-wrap items-center justify-between gap-2.5 border-b border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-6 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold text-blue-900 dark:text-blue-200 tabular-nums">
              {selectedFiles.length > 0
                ? `${selectedFiles.length} of ${visibleFiles.length} media asset${
                    selectedFiles.length === 1 ? '' : 's'
                  } selected`
                : 'Batch Select Mode — click media cards to select'}
            </span>

            {visibleFiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    if (allVisibleSelected) {
                      setSelectedIds(new Set());
                    } else {
                      setSelectedIds(selectAllVisibleFileIds(visibleFiles));
                    }
                  }}
                  className="rounded-md border border-blue-200 dark:border-blue-800 bg-white/80 dark:bg-slate-900/70 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  {allVisibleSelected
                    ? 'Deselect All'
                    : `Select All (${visibleFiles.length})`}
                </button>

                {unanalyzedVisibleFiles.length > 0 && (
                  <button
                    type="button"
                    data-testid="media-bank-select-unanalyzed-btn"
                    onClick={() =>
                      setSelectedIds(
                        selectUnanalyzedVisibleFileIds(visibleFiles, mediaAiStore)
                      )
                    }
                    className="rounded-md border border-blue-200 dark:border-blue-800 bg-white/80 dark:bg-slate-900/70 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-white dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Select Unanalyzed ({unanalyzedVisibleFiles.length})
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    setBatchSelectMode(false);
                  }}
                  className="rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/50 whitespace-nowrap shrink-0"
                >
                  Done
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onAnalyzeMediaFiles && (
              <button
                type="button"
                data-testid="media-bank-batch-analyze-btn"
                disabled={
                  !isOnline ||
                  selectedFiles.length === 0 ||
                  selectedAnalyzingCount > 0
                }
                onClick={() => onAnalyzeMediaFiles(selectedFiles, true)}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {selectedAnalyzingCount > 0 ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 shrink-0" />
                )}
                {selectedAnalyzingCount > 0
                  ? `Analyzing (${selectedAnalyzingCount})...`
                  : selectedFiles.length > 0
                    ? `Analyze Selected with AI (${selectedFiles.length})`
                    : 'Analyze with AI'}
              </button>
            )}
            <button
              type="button"
              disabled={selectedFiles.length === 0}
              onClick={() => setShowBatchRename(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Batch Rename
            </button>
            {tab === 'discover' && (
              <button
                type="button"
                disabled={selectedFiles.length === 0}
                onClick={() => {
                  onAddFilesToBank(selectedFiles);
                  setSelectedIds(new Set());
                }}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Add to Active Bin
              </button>
            )}
            <button
              type="button"
              disabled={selectedFiles.length === 0}
              onClick={() => {
                onAddFilesToBank(selectedFiles);
                onSendToVideoStudio(selectedFiles);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Clapperboard className="h-3.5 w-3.5" />
              Use in Video Studio
            </button>
          </div>
        </div>
      )}

      {/* Simultaneous Gemini AI Batch Analysis Progress Banner */}
      {aiBatchProgress && aiBatchProgress.total > 1 && (
        <div
          data-testid="media-bank-ai-batch-progress"
          className="border-b border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 px-6 py-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-2 font-medium text-blue-700 dark:text-blue-300">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>
                Analyzing {aiBatchProgress.total} assets simultaneously with Gemini AI
              </span>
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
              {aiBatchProgress.completed} / {aiBatchProgress.total} completed
              {aiBatchProgress.activeCount > 0
                ? ` · ${aiBatchProgress.activeCount} active`
                : ''}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full bg-blue-600 transition-all duration-200"
              style={{
                width: `${Math.min(
                  100,
                  Math.max(
                    6,
                    Math.round((aiBatchProgress.completed / aiBatchProgress.total) * 100)
                  )
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {discoverError && tab === 'discover' && (
        <div className="mx-6 mt-4 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          {discoverError}
        </div>
      )}

      {/* Media Grid */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        {tab === 'discover' && loadingDiscover ? (
          <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            Scanning Google Drive & Shared folders for media...
          </div>
        ) : visibleFiles.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            <Layers className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {searchQuery.trim() || activeTagFilter || activeLabelFilterId
                ? 'No media matches your active search or tag filter'
                : tab === 'bank'
                  ? 'Your Media Bank bin is empty'
                  : 'No matching media found in Drive'}
            </p>
            <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
              {searchQuery.trim() || activeTagFilter || activeLabelFilterId
                ? 'Try clearing the search query or tag filter to view all media assets.'
                : tab === 'bank'
                  ? 'Browse "All Drive Media" or collect files from any Shared or My Drive folder to start building videos.'
                  : 'Upload videos, images, or audio files to Google Drive to use them here.'}
            </p>
            <div className="mt-4 flex items-center gap-2.5">
              {(searchQuery.trim() || activeTagFilter || activeLabelFilterId) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveTagFilter(null);
                    setActiveLabelFilterId(null);
                  }}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                >
                  Clear Filters
                </button>
              )}
              {tab === 'bank' &&
                !searchQuery.trim() &&
                !activeTagFilter &&
                !activeLabelFilterId && (
                  <button
                    type="button"
                    onClick={() => setTab('discover')}
                    className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    Browse All Drive Media
                  </button>
                )}
              <button
                type="button"
                onClick={onOpenUpload}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Upload Media
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleFiles.map((file) => {
              const kind = getMediaKind(getEffectiveMimeType(file));
              const effectiveId = getEffectiveFileId(file);
              const isInBank = bankIdSet.has(effectiveId);
              const analysis = mediaAiStore.analyses[effectiveId];
              const isAnalyzing = analyzingMediaIds.has(effectiveId);
              const aiError = mediaAiErrors[effectiveId];
              const appliedLabels = getAppliedLabelsForFile(file);
              const pendingSuggestedLabels = getPendingSuggestedLabels(
                analysis,
                appliedLabels
              );
              const durationSec = file.videoMediaMetadata?.durationMillis
                ? Number(file.videoMediaMetadata.durationMillis) / 1000
                : undefined;
              const dims =
                file.videoMediaMetadata?.width && file.videoMediaMetadata?.height
                  ? `${file.videoMediaMetadata.width}×${file.videoMediaMetadata.height}`
                  : file.imageMediaMetadata?.width && file.imageMediaMetadata?.height
                    ? `${file.imageMediaMetadata.width}×${file.imageMediaMetadata.height}`
                    : null;

              const isQuickMenuOpen = openQuickMenuId === file.id;
              const busyAction = busyActionByFileId[file.id];
              const canDownload = file.capabilities?.canDownload !== false;
              const urlCopied = copiedUrlFileId === file.id;
              const thumbCacheKey = getThumbnailCacheKey(file);
              const generatedPreviewUrl = generatedThumbnails[thumbCacheKey] ?? null;
              const isGeneratingPreview = generatingThumbKeys.has(thumbCacheKey);

              return (
                <div
                  key={file.id}
                  data-testid={`media-bank-card-${file.id}`}
                  onClick={(e) => {
                    if (!batchSelectMode) return;
                    const target = e.target as HTMLElement | null;
                    if (target?.closest('button, input, a, [role="menu"]')) return;
                    toggleSelect(file.id);
                  }}
                  className={`relative flex flex-col rounded-xl border bg-white dark:bg-slate-900 transition-colors ${
                    isQuickMenuOpen ? 'z-20' : ''
                  } ${batchSelectMode ? 'cursor-pointer select-none' : ''} ${
                    selectedIds.has(file.id)
                      ? 'border-blue-500 ring-2 ring-blue-500/80'
                      : batchSelectMode
                        ? 'border-slate-300 dark:border-slate-700 hover:border-blue-400 dark:hover:border-blue-500'
                        : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  {showThumbnails ? (
                    <div
                      data-testid="media-card-thumbnail-preview"
                      className="relative h-40 w-full rounded-t-xl bg-slate-900 overflow-hidden"
                    >
                      <DriveThumbnail
                        file={file}
                        previewUrl={generatedPreviewUrl}
                        generating={isGeneratingPreview}
                        onThumbnailError={() => handleThumbnailLinkError(thumbCacheKey)}
                        iconSizeClass="h-9 w-9"
                      />

                      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 via-black/40 to-transparent px-3 py-2 text-xs text-white">
                        <span className="font-medium capitalize">{kind}</span>
                        <span className="font-mono tabular-nums">
                          {durationSec ? formatDuration(durationSec) : dims || formatBytes(file.size)}
                        </span>
                      </div>

                      <div className="absolute top-2.5 left-2.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(file.id)}
                          onChange={() => toggleSelect(file.id)}
                          aria-label={`Select ${file.name}`}
                          className="h-4 w-4 rounded border-white/70 bg-white/90 text-blue-600"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        title="Preview asset"
                        className="absolute top-2.5 right-2.5 flex h-7 w-7 items-center justify-center rounded-md bg-black/60 text-white hover:bg-black/80"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div
                      data-testid="media-card-compact-header"
                      className="flex items-center justify-between gap-2 rounded-t-xl border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(file.id)}
                          onChange={() => toggleSelect(file.id)}
                          aria-label={`Select ${file.name}`}
                          className="h-4 w-4 shrink-0 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                        />
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700">
                          {kind === 'video' ? (
                            <Film className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
                          ) : kind === 'image' ? (
                            <ImageIcon className="h-3.5 w-3.5 text-emerald-500 dark:text-emerald-400" />
                          ) : (
                            <Music className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                          )}
                        </div>
                        <div className="flex min-w-0 items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                          <span className="font-medium capitalize">{kind}</span>
                          <span className="text-slate-300 dark:text-slate-600">·</span>
                          <span className="truncate font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            {durationSec ? formatDuration(durationSec) : dims || formatBytes(file.size)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => setPreviewFile(file)}
                        title="Preview asset"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400"
                      >
                        <Play className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}

                  <div className="flex flex-1 flex-col justify-between p-3.5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100 pt-0.5">
                          {file.name}
                        </p>

                        <div
                          ref={isQuickMenuOpen ? quickMenuContainerRef : undefined}
                          className="relative shrink-0"
                        >
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenQuickMenuId((prev) =>
                                prev === file.id ? null : file.id
                              );
                            }}
                            aria-label={`Quick actions for ${file.name}`}
                            aria-haspopup="menu"
                            aria-expanded={isQuickMenuOpen}
                            title="Quick Actions"
                            data-testid={`media-quick-actions-trigger-${file.id}`}
                            className={`inline-flex h-7 w-7 items-center justify-center rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                              isQuickMenuOpen
                                ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400'
                                : 'text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            {busyAction ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                            ) : (
                              <MoreVertical className="h-3.5 w-3.5" />
                            )}
                          </button>

                          {isQuickMenuOpen && (
                            <div
                              role="menu"
                              aria-label={`Quick actions for ${file.name}`}
                              data-testid={`media-quick-actions-menu-${file.id}`}
                              onClick={(e) => e.stopPropagation()}
                              className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 shadow-xl ring-1 ring-slate-900/5 dark:ring-black/30"
                            >
                              <div className="border-b border-slate-100 dark:border-slate-800 px-3 py-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                Quick Actions
                              </div>

                              <button
                                type="button"
                                role="menuitem"
                                disabled={!isOnline || busyAction === 'duplicate'}
                                onClick={() => void handleDuplicateMedia(file)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white focus:bg-slate-50 dark:focus:bg-slate-800 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                              >
                                {busyAction === 'duplicate' ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                                ) : (
                                  <CopyPlus className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                                )}
                                <span>
                                  {busyAction === 'duplicate'
                                    ? 'Duplicating...'
                                    : 'Duplicate'}
                                </span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => void handleCopyDriveUrl(file)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white focus:bg-slate-50 dark:focus:bg-slate-800 focus:outline-none whitespace-nowrap"
                              >
                                {urlCopied ? (
                                  <Check className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                ) : (
                                  <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                                )}
                                <span>
                                  {urlCopied ? 'Copied Drive URL' : 'Copy Drive URL'}
                                </span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                disabled={
                                  !isOnline || !canDownload || busyAction === 'download'
                                }
                                onClick={() => void handleDownloadMedia(file)}
                                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white focus:bg-slate-50 dark:focus:bg-slate-800 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                              >
                                {busyAction === 'download' ? (
                                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                                ) : (
                                  <Download className="h-3.5 w-3.5 shrink-0 text-slate-500 dark:text-slate-400" />
                                )}
                                <span>
                                  {busyAction === 'download'
                                    ? 'Downloading...'
                                    : 'Download'}
                                </span>
                              </button>
                              {onAnalyzeMediaFiles && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  disabled={!isOnline || isAnalyzing}
                                  onClick={() => {
                                    setOpenQuickMenuId(null);
                                    onAnalyzeMediaFiles([file], true);
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white focus:bg-slate-50 dark:focus:bg-slate-800 focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap"
                                >
                                  {isAnalyzing ? (
                                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600 dark:text-blue-400" />
                                  ) : (
                                    <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
                                  )}
                                  <span>
                                    {isAnalyzing
                                      ? 'Analyzing...'
                                      : analysis
                                        ? 'Re-analyze with AI'
                                        : 'Analyze with AI'}
                                  </span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums">
                          {formatBytes(file.size)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatRelativeDate(file.modifiedTime)}</span>
                      </p>

                      {/* Applied Workspace Labels */}
                      {appliedLabels.length > 0 && (
                        <div
                          data-testid={`media-applied-labels-${file.id}`}
                          className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]"
                        >
                          {appliedLabels.map((lbl) => (
                            <span
                              key={lbl.id}
                              className="inline-flex items-center gap-1 font-medium text-slate-700 dark:text-slate-200"
                            >
                              <span
                                className="h-2 w-2 rounded-full shrink-0"
                                style={{ backgroundColor: lbl.color }}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setActiveLabelFilterId((prev) =>
                                    prev === lbl.id ? null : lbl.id
                                  )
                                }
                                className="hover:text-blue-600 dark:hover:text-blue-400"
                              >
                                {lbl.name}
                              </button>
                              {onRemoveWorkspaceLabel && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRemoveWorkspaceLabel(effectiveId, lbl.id)
                                  }
                                  aria-label={`Remove label ${lbl.name} from ${file.name}`}
                                  className="text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Gemini AI Analysis & Suggestions */}
                      <div
                        data-testid={`media-ai-panel-${file.id}`}
                        className="mt-2.5 border-t border-slate-100 dark:border-slate-800 pt-2.5"
                      >
                        {isAnalyzing ? (
                          <div className="flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400">
                            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
                            <span>Analyzing with Gemini...</span>
                          </div>
                        ) : aiError ? (
                          <div className="flex items-start justify-between gap-2 text-[11px] text-red-600 dark:text-red-400">
                            <span className="inline-flex items-start gap-1 leading-snug">
                              <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
                              <span>{aiError}</span>
                            </span>
                            {onAnalyzeMediaFiles && (
                              <button
                                type="button"
                                onClick={() => onAnalyzeMediaFiles([file], true)}
                                className="shrink-0 font-medium text-blue-600 dark:text-blue-400 hover:underline"
                              >
                                Retry
                              </button>
                            )}
                          </div>
                        ) : analysis ? (
                          <div className="space-y-2">
                            {analysis.summary && (
                              <p className="line-clamp-2 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                                {analysis.summary}
                              </p>
                            )}

                            {(analysis.category || analysis.mood) && (
                              <p className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                {analysis.category && <span>{analysis.category}</span>}
                                {analysis.category && analysis.mood && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {analysis.mood && <span>{analysis.mood}</span>}
                              </p>
                            )}

                            {analysis.tags.length > 0 && (
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                {analysis.tags.map((tag) => {
                                  const isSelectedTag = activeTagFilter === tag;
                                  return (
                                    <span
                                      key={tag}
                                      className="inline-flex items-center gap-0.5 text-[11px]"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setActiveTagFilter((prev) =>
                                            prev === tag ? null : tag
                                          )
                                        }
                                        className={`font-medium transition-colors ${
                                          isSelectedTag
                                            ? 'text-blue-700 dark:text-blue-300 underline'
                                            : 'text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400'
                                        }`}
                                      >
                                        #{tag}
                                      </button>
                                      {onRemoveAiTag && (
                                        <button
                                          type="button"
                                          onClick={() => onRemoveAiTag(effectiveId, tag)}
                                          aria-label={`Remove AI tag ${tag} from ${file.name}`}
                                          className="text-slate-300 dark:text-slate-600 hover:text-red-500 dark:hover:text-red-400"
                                        >
                                          <X className="h-2.5 w-2.5" />
                                        </button>
                                      )}
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            {pendingSuggestedLabels.length > 0 && onApplySuggestedLabel && (
                              <div className="space-y-1 pt-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                                    <Sparkles className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                                    Suggested labels
                                  </span>
                                  {pendingSuggestedLabels.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        for (const labelName of pendingSuggestedLabels) {
                                          onApplySuggestedLabel(file, labelName);
                                        }
                                      }}
                                      className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                                    >
                                      Apply all
                                    </button>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {pendingSuggestedLabels.map((labelName) => (
                                    <span
                                      key={labelName}
                                      className="inline-flex items-center rounded-md border border-blue-200 dark:border-blue-800/80 bg-blue-50/70 dark:bg-blue-950/40"
                                    >
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onApplySuggestedLabel(file, labelName)
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/80 rounded-l-md whitespace-nowrap"
                                      >
                                        <Plus className="h-2.5 w-2.5 shrink-0" />
                                        {labelName}
                                      </button>
                                      {onDismissSuggestedLabel && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onDismissSuggestedLabel(effectiveId, labelName)
                                          }
                                          aria-label={`Dismiss suggested label ${labelName} for ${file.name}`}
                                          className="border-l border-blue-200 dark:border-blue-800/80 px-1 py-0.5 text-blue-500 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-950/80 hover:text-slate-700 dark:hover:text-slate-200 rounded-r-md"
                                        >
                                          <X className="h-2.5 w-2.5" />
                                        </button>
                                      )}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        ) : (
                          onAnalyzeMediaFiles && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => onAnalyzeMediaFiles([file], true)}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 disabled:opacity-45 whitespace-nowrap"
                            >
                              <Sparkles className="h-3 w-3 shrink-0" />
                              Analyze with Gemini AI
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800 pt-2.5">
                      {tab === 'discover' ? (
                        <button
                          type="button"
                          onClick={() => onAddFilesToBank([file])}
                          disabled={isInBank}
                          className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:text-emerald-700 dark:disabled:text-emerald-400 whitespace-nowrap"
                        >
                          {isInBank ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              In Bin
                            </>
                          ) : (
                            <>
                              <Plus className="h-3.5 w-3.5" />
                              Add to Bin
                            </>
                          )}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRemoveFromBank(file.id)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Remove
                        </button>
                      )}

                      {kind !== 'audio' && (
                        <button
                          type="button"
                          onClick={() => {
                            onAddFilesToBank([file]);
                            onSendToVideoStudio([file]);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap"
                        >
                          <Clapperboard className="h-3.5 w-3.5" />
                          Add to Video
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <MediaPreviewModal
        file={previewFile}
        onClose={() => setPreviewFile(null)}
        onAddToMediaBank={(f) => onAddFilesToBank([f])}
      />

      <BatchRenameModal
        isOpen={showBatchRename}
        files={selectedFiles.length > 0 ? selectedFiles : visibleFiles}
        onClose={() => setShowBatchRename(false)}
        onRenamed={(updatedFiles, renameRecords) => {
          const map = new Map(updatedFiles.map((f) => [f.id, f]));
          setDiscoverFiles((prev) => prev.map((f) => map.get(f.id) || f));
          onFilesRenamed(updatedFiles, renameRecords);
          setSelectedIds(new Set());
        }}
      />

      {onApplyRoughCut && (
        <RoughCutModal
          isOpen={showRoughCutModal}
          assets={selectedFiles.length > 0 ? selectedFiles : bankFiles}
          mediaAiById={mediaAiStore.analyses}
          onApplyPlan={(plan, assetMap) => {
            const chosenFiles = Array.from(assetMap.values());
            onAddFilesToBank(chosenFiles);
            onApplyRoughCut(plan, chosenFiles);
          }}
          onClose={() => setShowRoughCutModal(false)}
        />
      )}
    </div>
  );
};
