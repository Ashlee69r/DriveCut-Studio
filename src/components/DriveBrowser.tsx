import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  CopyPlus,
  Database,
  Edit3,
  ExternalLink,
  FileText,
  Film,
  Folder,
  FolderInput,
  FolderPlus,
  FolderTree,
  HardDrive,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List as ListIcon,
  Link2,
  Loader2,
  Maximize2,
  MoreVertical,
  Music,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  Star,
  Tag,
  Trash2,
  Upload,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  BreadcrumbItem,
  DriveFile,
  DriveSection,
  FileCategoryFilter,
  FolderLabel,
  LogActivityInput,
  PendingConfirmation,
  SharedDrive,
  SortDirection,
  SortField,
} from '../types/drive';
import {
  createFolder,
  createShortcut,
  deleteFilePermanently,
  duplicateFile,
  listDriveFiles,
  listSharedDrives,
  moveFile,
  renameFile,
  restoreFromTrash,
  toggleStarFile,
  trashFile,
} from '../lib/driveApi';
import {
  BatchDeleteMode,
  executeBatchDelete,
  executeBatchRestore,
  partitionDeletableFiles,
  summarizeBatchDeleteSelection,
} from '../lib/batchDelete';
import {
  computeMultiSelectChange,
  executeBatchDuplicate,
  executeBatchMove,
  getMovableSelectedFiles,
  partitionDuplicatableFiles,
  resolveBatchStarAction,
} from '../lib/multiSelect';
import { buildDuplicateFileName } from '../lib/mediaQuickActions';
import {
  DRIVE_SORT_OPTIONS,
  DriveSortPreference,
  getDriveSortDisplay,
  loadDriveSortPreference,
  saveDriveSortPreference,
  selectDriveSortField,
} from '../lib/driveSortPreferences';
import {
  FOLDER_MIME,
  formatBytes,
  formatRelativeDate,
  getEffectiveFileId,
  getEffectiveMimeType,
  getFriendlyFileType,
  getMediaKind,
  getSafeExternalUrl,
  isFolder,
  isShortcut,
  openSafeExternalUrl,
} from '../lib/format';
import { escapeDriveQueryLiteral } from '../lib/globalSearchFilters';
import type { RenameRecord } from './BatchRenameModal';
import { DriveThumbnail } from './DriveThumbnail';
import { DriveFileHoverTooltip } from './drive/DriveFileHoverTooltip';
import { DriveDropOverlay } from './drive/DriveDropOverlay';

const FolderPickerModal = lazy(() =>
  import('./FolderPickerModal').then((m) => ({ default: m.FolderPickerModal }))
);
const SmartOrganizeModal = lazy(() =>
  import('./SmartOrganizeModal').then((m) => ({ default: m.SmartOrganizeModal }))
);
const MediaPreviewModal = lazy(() =>
  import('./MediaPreviewModal').then((m) => ({ default: m.MediaPreviewModal }))
);
const BatchRenameModal = lazy(() =>
  import('./BatchRenameModal').then((m) => ({ default: m.BatchRenameModal }))
);
const ShareModal = lazy(() =>
  import('./ShareModal').then((m) => ({ default: m.ShareModal }))
);
import {
  getCachedHierarchyChildren,
  getCachedSubfolders,
  getDriveCacheStats,
  getFolderListingCache,
  getSharedDrivesCache,
  indexFoldersCache,
  isNetworkOfflineError,
  patchCachedItem,
  removeCachedItem,
  saveFolderListingCache,
  saveSharedDrivesCache,
  syncDriveHierarchy,
} from '../lib/driveCache';
import { enqueueOfflineMutation } from '../lib/offlineSync';
import {
  buildFilePreviewTooltipData,
  computeTooltipCoordinates,
} from '../lib/filePreviewTooltip';
import {
  ensureDriveFolderHierarchy,
  extractDroppedUploadItems,
  isFileDragEvent,
  ResolvedBatchUploadItem,
} from '../lib/batchUploadDrop';
import { fileMatchesMinSize, SavedDriveSearch } from '../lib/savedSearches';

interface DriveBrowserProps {
  section: Exclude<
    DriveSection,
    'trash' | 'labeled-folders' | 'activity-log' | 'media-bank' | 'video-studio' | 'drive-transfer'
  >;
  userCacheKey?: string;
  isOnline?: boolean;
  onRequestConfirmation: (confirmation: PendingConfirmation) => void;
  onOpenUploadForFolder: (folder: { id: string; name: string }) => void;
  onOpenDriveTransfer?: (files: DriveFile[]) => void;
  onBatchDropUpload?: (
    items: ResolvedBatchUploadItem[],
    meta: { createdFolders: number; rootTarget: { id: string; name: string } }
  ) => void;
  onAddFilesToMediaBank: (files: DriveFile[]) => void;
  mediaBankIds: Set<string>;
  folderLabels: FolderLabel[];
  getFolderLabelIds: (folderId: string) => string[];
  onOpenTagFolders: (folders: DriveFile[]) => void;
  onFolderRenamed?: (folderId: string, newName: string) => void;
  onFolderTrashed?: (folderId: string) => void;
  onFilesRenamed?: (updatedFiles: DriveFile[]) => void;
  onFilesDeleted?: (deletedFiles: DriveFile[], mode: BatchDeleteMode) => void;
  onFilesDuplicated?: (duplicatedFiles: DriveFile[], sourceFiles: DriveFile[]) => void;
  onFilesMoved?: (movedFiles: DriveFile[], destination: { id: string; name: string }) => void;
  onLogActivity?: (entry: LogActivityInput) => void;
  refreshSignal: number;
  jumpToFolder?: {
    id: string;
    name: string;
    driveId?: string;
    section: Exclude<
      DriveSection,
      'trash' | 'labeled-folders' | 'activity-log' | 'media-bank' | 'video-studio' | 'drive-transfer'
    >;
    nonce: number;
  } | null;
  onConsumeJumpToFolder?: () => void;
  onCurrentFolderChange: (folder: { id: string; name: string }) => void;
  onSessionExpired: (message: string) => void;
  onCacheSynced?: (result: { syncedFolders: number; syncedFiles: number }) => void;
  onOfflineMutationQueued?: (count: number) => void;
  activeSmartSearch?: { search: SavedDriveSearch; nonce: number } | null;
  onSaveCurrentSearch?: (input: {
    name: string;
    query: string;
    category: FileCategoryFilter;
    minSizeBytes?: number;
  }) => void;
}

export const DriveBrowser: React.FC<DriveBrowserProps> = ({
  section,
  userCacheKey = 'default',
  isOnline = true,
  onRequestConfirmation,
  onOpenUploadForFolder,
  onOpenDriveTransfer,
  onBatchDropUpload,
  onAddFilesToMediaBank,
  mediaBankIds,
  folderLabels,
  getFolderLabelIds,
  onOpenTagFolders,
  onFolderRenamed,
  onFolderTrashed,
  onFilesRenamed,
  onFilesDeleted,
  onFilesDuplicated,
  onFilesMoved,
  onLogActivity,
  refreshSignal,
  jumpToFolder,
  onConsumeJumpToFolder,
  onCurrentFolderChange,
  onSessionExpired,
  onCacheSynced,
  onOfflineMutationQueued,
  activeSmartSearch = null,
  onSaveCurrentSearch,
}) => {
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [sharedDrives, setSharedDrives] = useState<SharedDrive[]>([]);
  const [activeSharedDrive, setActiveSharedDrive] = useState<SharedDrive | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<BreadcrumbItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<{
    fromCache: boolean;
    cachedAt?: number;
    missingOffline?: boolean;
  } | null>(null);
  const [syncingCache, setSyncingCache] = useState(false);
  const [syncProgress, setSyncProgress] = useState<{
    pagesLoaded: number;
    filesCollected: number;
    currentScope?: string;
  } | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const autoSyncedUserRef = useRef<string | null>(null);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FileCategoryFilter>('all');
  const [minSizeBytes, setMinSizeBytes] = useState<number | undefined>(undefined);
  const [labelFilter, setLabelFilter] = useState<string>('all');
  const [sharedSubFilter, setSharedSubFilter] = useState<'all' | 'folders' | 'media'>('all');
  const lastSmartSearchNonceRef = useRef<number>(0);

  useEffect(() => {
    if (!activeSmartSearch) return;
    if (lastSmartSearchNonceRef.current === activeSmartSearch.nonce) return;
    lastSmartSearchNonceRef.current = activeSmartSearch.nonce;
    setSearchQuery(activeSmartSearch.search.query);
    setCategoryFilter(activeSmartSearch.search.category);
    setMinSizeBytes(activeSmartSearch.search.minSizeBytes);
  }, [activeSmartSearch]);
  const [sortPreference, setSortPreference] = useState<DriveSortPreference>(() =>
    loadDriveSortPreference(userCacheKey)
  );
  const sortField = sortPreference.field;
  const sortDirection = sortPreference.direction;
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const [foldersFirst, setFoldersFirst] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');

  const updateSortPreference = useCallback(
    (updater: DriveSortPreference | ((prev: DriveSortPreference) => DriveSortPreference)) => {
      setSortPreference((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        saveDriveSortPreference(userCacheKey, next);
        return next;
      });
    },
    [userCacheKey]
  );

  useEffect(() => {
    setSortPreference(loadDriveSortPreference(userCacheKey));
  }, [userCacheKey]);

  useEffect(() => {
    if (!showSortMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setShowSortMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSortMenu(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [showSortMenu]);

  // Selection & inline modals
  const [batchSelectMode, setBatchSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchStarring, setBatchStarring] = useState(false);
  const [batchDeleteProgress, setBatchDeleteProgress] = useState<{
    mode: BatchDeleteMode;
    completed: number;
    total: number;
    currentItemName?: string;
    failedCount: number;
    deletingIds: Set<string>;
  } | null>(null);
  const [batchOperationProgress, setBatchOperationProgress] = useState<{
    kind: 'duplicate' | 'move';
    completed: number;
    total: number;
    targetName?: string;
  } | null>(null);
  const [lastDeletedBatch, setLastDeletedBatch] = useState<{
    items: DriveFile[];
    folderId: string;
  } | null>(null);
  const [restoringBatch, setRestoringBatch] = useState(false);
  const [lastRenamedBatch, setLastRenamedBatch] = useState<{
    records: RenameRecord[];
    folderId: string;
  } | null>(null);
  const [undoingRenameBatch, setUndoingRenameBatch] = useState(false);
  const lastSelectedIdRef = useRef<string | null>(null);
  const selectAllCheckboxRef = useRef<HTMLInputElement | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolderForm, setShowNewFolderForm] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [renamingFile, setRenamingFile] = useState<DriveFile | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  const [folderPickerState, setFolderPickerState] = useState<{
    mode: 'move' | 'shortcut';
    items: DriveFile[];
  } | null>(null);

  const [showOrganizeModal, setShowOrganizeModal] = useState(false);
  const [showBatchRenameModal, setShowBatchRenameModal] = useState(false);
  const [previewFile, setPreviewFile] = useState<DriveFile | null>(null);
  const [collectingFolderId, setCollectingFolderId] = useState<string | null>(null);
  const [shareModalFiles, setShareModalFiles] = useState<DriveFile[] | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    file: DriveFile;
    targets: DriveFile[];
  } | null>(null);
  const [hoverPreview, setHoverPreview] = useState<{
    file: DriveFile;
    top: number;
    left: number;
  } | null>(null);
  const [probeDimsByFileId, setProbeDimsByFileId] = useState<
    Record<string, { width: number; height: number }>
  >({});
  const [tooltipImgErrorId, setTooltipImgErrorId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [dragTargetFolder, setDragTargetFolder] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [preparingBatchDrop, setPreparingBatchDrop] = useState(false);
  const dragDepthRef = useRef(0);

  const prevSectionRef = useRef<DriveSection | null>(null);
  const consumedJumpNonceRef = useRef<number | null>(null);

  // Reset breadcrumbs when switching top-level Drive section, or consume jumpToFolder once
  useEffect(() => {
    const sectionChanged = prevSectionRef.current !== section;
    prevSectionRef.current = section;

    if (
      jumpToFolder &&
      jumpToFolder.section === section &&
      consumedJumpNonceRef.current !== jumpToFolder.nonce
    ) {
      consumedJumpNonceRef.current = jumpToFolder.nonce;
      setShowBatchRenameModal(false);
      setBatchSelectMode(false);
      setSelectedIds(new Set());
      setSearchQuery('');
      setCategoryFilter('all');
      setLabelFilter('all');
      setSharedSubFilter('all');
      setActiveSharedDrive(null);
      const rootCrumb: BreadcrumbItem =
        section === 'shared-with-me'
          ? { id: 'shared-root', name: 'Shared with me' }
          : section === 'shared-drives'
            ? { id: 'shared-drives-root', name: 'Shared Drives' }
            : { id: 'root', name: 'My Drive' };
      setBreadcrumbs(
        jumpToFolder.id === rootCrumb.id
          ? [rootCrumb]
          : [
              rootCrumb,
              {
                id: jumpToFolder.id,
                name: jumpToFolder.name,
                driveId: jumpToFolder.driveId,
              },
            ]
      );
      onConsumeJumpToFolder?.();
      return;
    }

    if (sectionChanged) {
      setShowBatchRenameModal(false);
      setBatchSelectMode(false);
      setSelectedIds(new Set());
      setSearchQuery('');
      setCategoryFilter('all');
      setLabelFilter('all');
      setSharedSubFilter('all');
      setActiveSharedDrive(null);

      if (section === 'my-drive') {
        setBreadcrumbs([{ id: 'root', name: 'My Drive' }]);
      } else if (section === 'shared-with-me') {
        setBreadcrumbs([{ id: 'shared-root', name: 'Shared with me' }]);
      } else if (section === 'shared-drives') {
        setBreadcrumbs([{ id: 'shared-drives-root', name: 'Shared Drives' }]);
      } else if (section === 'starred') {
        setBreadcrumbs([{ id: 'starred-root', name: 'Starred' }]);
      }
    }
  }, [section, jumpToFolder, onConsumeJumpToFolder]);

  const currentCrumb = breadcrumbs[breadcrumbs.length - 1];

  useEffect(() => {
    if (currentCrumb) {
      if (section === 'my-drive' || activeSharedDrive) {
        onCurrentFolderChange({ id: currentCrumb.id, name: currentCrumb.name });
      } else {
        onCurrentFolderChange({ id: 'root', name: 'My Drive' });
      }
    }
  }, [currentCrumb, section, activeSharedDrive, onCurrentFolderChange]);

  const loadCurrentView = useCallback(async () => {
    if (!currentCrumb) return;
    setLoading(true);
    setError(null);
    setCacheNotice(null);

    const driveId: string | undefined = currentCrumb.driveId;

    try {
      if (section === 'shared-drives' && currentCrumb.id === 'shared-drives-root') {
        const cachedDrives = await getSharedDrivesCache(userCacheKey);
        if (cachedDrives) {
          setSharedDrives(cachedDrives.drives);
          setFiles([]);
        }

        if (!isOnline) {
          if (cachedDrives) {
            setCacheNotice({ fromCache: true, cachedAt: cachedDrives.cachedAt });
          } else {
            setSharedDrives([]);
            setCacheNotice({ fromCache: true, missingOffline: true });
          }
          return;
        }

        try {
          const drives = await listSharedDrives();
          setSharedDrives(drives);
          setFiles([]);
          setCacheNotice(null);
          void saveSharedDrivesCache(userCacheKey, drives);
          return;
        } catch (err) {
          if (isNetworkOfflineError(err)) {
            if (cachedDrives) {
              setCacheNotice({ fromCache: true, cachedAt: cachedDrives.cachedAt });
              return;
            }
            setCacheNotice({ fromCache: true, missingOffline: true });
            return;
          }
          throw err;
        }
      }

      const cachedListing = await getFolderListingCache(
        userCacheKey,
        currentCrumb.id,
        driveId
      );
      if (cachedListing) {
        setFiles(cachedListing.files);
      }

      if (!isOnline) {
        setSelectedIds(new Set());
        if (cachedListing) {
          setCacheNotice({ fromCache: true, cachedAt: cachedListing.cachedAt });
        } else {
          const hierarchyChildren = await getCachedHierarchyChildren(
            userCacheKey,
            currentCrumb.id,
            driveId
          );
          if (hierarchyChildren !== null) {
            setFiles(hierarchyChildren);
            setCacheNotice({ fromCache: true, cachedAt: lastSyncedAt ?? undefined });
          } else {
            const fallbackSubfolders = await getCachedSubfolders(
              userCacheKey,
              currentCrumb.id,
              driveId
            );
            if (fallbackSubfolders.length > 0) {
              setFiles(fallbackSubfolders);
              setCacheNotice({ fromCache: true });
            } else {
              setFiles([]);
              setCacheNotice({ fromCache: true, missingOffline: true });
            }
          }
        }
        return;
      }

      let query = 'trashed = false';
      if (currentCrumb.id === 'shared-root') {
        query = 'sharedWithMe = true and trashed = false';
      } else if (currentCrumb.id === 'starred-root') {
        query = 'starred = true and trashed = false';
      } else {
        query = `'${escapeDriveQueryLiteral(currentCrumb.id)}' in parents and trashed = false`;
      }

      const res = await listDriveFiles({
        query,
        orderBy: 'folder,name',
        pageSize: 200,
        driveId,
      });
      setFiles(res.files);
      setSelectedIds(new Set());
      setLastDeletedBatch((prev) =>
        prev && prev.folderId === currentCrumb.id ? prev : null
      );
      setCacheNotice(null);
      void saveFolderListingCache(userCacheKey, currentCrumb.id, res.files, driveId);
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        const cachedListing = await getFolderListingCache(
          userCacheKey,
          currentCrumb.id,
          driveId
        );
        if (cachedListing) {
          setFiles(cachedListing.files);
          setCacheNotice({ fromCache: true, cachedAt: cachedListing.cachedAt });
        } else {
          const hierarchyChildren = await getCachedHierarchyChildren(
            userCacheKey,
            currentCrumb.id,
            driveId
          );
          if (hierarchyChildren !== null) {
            setFiles(hierarchyChildren);
            setCacheNotice({ fromCache: true, cachedAt: lastSyncedAt ?? undefined });
          } else {
            setCacheNotice({ fromCache: true, missingOffline: true });
          }
        }
      } else {
        const msg = err instanceof Error ? err.message : 'Unable to load Google Drive items.';
        if (err instanceof Error && err.name === 'DriveAuthError') {
          onSessionExpired(msg);
        }
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [currentCrumb, section, userCacheKey, isOnline, lastSyncedAt, onSessionExpired]);

  const handleSyncOfflineCache = useCallback(
    async (silent = false) => {
      if (!isOnline || syncingCache) return;
      setSyncingCache(true);
      setSyncProgress({ pagesLoaded: 0, filesCollected: 0, currentScope: 'Starting' });
      try {
        const result = await syncDriveHierarchy({
          userKey: userCacheKey,
          listFilesPage: listDriveFiles,
          listSharedDrives,
          maxPages: 5,
          pageSize: 200,
          onProgress: (progress) => setSyncProgress(progress),
        });
        setLastSyncedAt(result.syncedAt);
        onCacheSynced?.({
          syncedFolders: result.syncedFolders,
          syncedFiles: result.syncedFiles,
        });
      } catch (err) {
        if (!silent && !isNetworkOfflineError(err)) {
          const msg =
            err instanceof Error ? err.message : 'Failed to synchronize offline Drive cache.';
          if (err instanceof Error && err.name === 'DriveAuthError') {
            onSessionExpired(msg);
          } else {
            setError(msg);
          }
        }
      } finally {
        setSyncingCache(false);
        setSyncProgress(null);
      }
    },
    [isOnline, syncingCache, userCacheKey, onCacheSynced, onSessionExpired]
  );

  useEffect(() => {
    let cancelled = false;
    getDriveCacheStats(userCacheKey).then((stats) => {
      if (!cancelled && stats.lastSyncedAt) {
        setLastSyncedAt(stats.lastSyncedAt);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [userCacheKey]);

  useEffect(() => {
    if (isOnline && autoSyncedUserRef.current !== userCacheKey) {
      autoSyncedUserRef.current = userCacheKey;
      void handleSyncOfflineCache(true);
    }
  }, [isOnline, userCacheKey, handleSyncOfflineCache]);

  useEffect(() => {
    loadCurrentView();
  }, [loadCurrentView, refreshSignal]);

  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[role="menu"]')) return;
      setContextMenu(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
      }
    };
    const handleScroll = () => setContextMenu(null);
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [contextMenu]);

  const folderLabelMap = useMemo(
    () => new Map(folderLabels.map((l) => [l.id, l])),
    [folderLabels]
  );

  const filteredAndSortedFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = files.filter((file) => {
      if (q && !file.name.toLowerCase().includes(q)) {
        const ownerStr = (
          file.sharingUser?.displayName ||
          file.owners?.[0]?.displayName ||
          ''
        ).toLowerCase();
        if (!ownerStr.includes(q)) return false;
      }

      const folderFlag = isFolder(file);
      const effectiveMime = getEffectiveMimeType(file);
      const mediaKind = getMediaKind(effectiveMime);

      if (section === 'shared-with-me' && currentCrumb?.id === 'shared-root') {
        if (sharedSubFilter === 'folders' && !folderFlag) return false;
        if (sharedSubFilter === 'media' && !mediaKind) return false;
      }

      if (categoryFilter === 'folders' && !folderFlag) return false;
      if (categoryFilter === 'video' && mediaKind !== 'video') return false;
      if (categoryFilter === 'image' && mediaKind !== 'image') return false;
      if (categoryFilter === 'audio' && mediaKind !== 'audio') return false;
      if (categoryFilter === 'documents' && (folderFlag || mediaKind !== null)) return false;

      if (labelFilter !== 'all') {
        if (!getFolderLabelIds(getEffectiveFileId(file)).includes(labelFilter)) {
          return false;
        }
      }

      if (minSizeBytes && !fileMatchesMinSize(file, minSizeBytes)) {
        return false;
      }

      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      if (foldersFirst) {
        const af = isFolder(a) ? 0 : 1;
        const bf = isFolder(b) ? 0 : 1;
        if (af !== bf) return af - bf;
      }

      let cmp = 0;
      if (sortField === 'name') {
        cmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
      } else if (sortField === 'modifiedTime') {
        const ta = new Date(a.modifiedTime || a.sharedWithMeTime || 0).getTime();
        const tb = new Date(b.modifiedTime || b.sharedWithMeTime || 0).getTime();
        cmp = ta - tb;
      } else if (sortField === 'size') {
        const sa = Number(a.size || 0);
        const sb = Number(b.size || 0);
        cmp = sa - sb;
      } else if (sortField === 'owner') {
        const oa = a.sharingUser?.displayName || a.owners?.[0]?.displayName || '';
        const ob = b.sharingUser?.displayName || b.owners?.[0]?.displayName || '';
        cmp = oa.localeCompare(ob);
      }

      return sortDirection === 'asc' ? cmp : -cmp;
    });

    return sorted;
  }, [
    files,
    searchQuery,
    categoryFilter,
    minSizeBytes,
    labelFilter,
    getFolderLabelIds,
    sharedSubFilter,
    sortField,
    sortDirection,
    foldersFirst,
    section,
    currentCrumb,
  ]);

  const handleOpenItem = (file: DriveFile) => {
    if (isFolder(file)) {
      const targetId = getEffectiveFileId(file);
      const driveId = activeSharedDrive?.id || file.driveId || currentCrumb?.driveId;
      setBatchSelectMode(false);
      setSelectedIds(new Set());
      setBreadcrumbs((prev) => [...prev, { id: targetId, name: file.name, driveId }]);
      return;
    }

    const mediaKind = getMediaKind(getEffectiveMimeType(file));
    if (mediaKind) {
      setPreviewFile(file);
    } else if (file.webViewLink) {
      openSafeExternalUrl(file.webViewLink);
    }
  };

  const handleOpenSharedDrive = (drive: SharedDrive) => {
    setBatchSelectMode(false);
    setSelectedIds(new Set());
    setActiveSharedDrive(drive);
    setBreadcrumbs([
      { id: 'shared-drives-root', name: 'Shared Drives' },
      { id: drive.id, name: drive.name, driveId: drive.id },
    ]);
  };

  const handleBreadcrumbClick = (idx: number) => {
    const target = breadcrumbs[idx];
    if (target.id === 'shared-drives-root') {
      setActiveSharedDrive(null);
    }
    setBatchSelectMode(false);
    setSelectedIds(new Set());
    setBreadcrumbs((prev) => prev.slice(0, idx + 1));
  };

  const handleCreateFolderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || !currentCrumb) return;
    const folderTitle = newFolderName.trim();
    setCreatingFolder(true);
    try {
      const parentId =
        currentCrumb.id === 'shared-root' ||
        currentCrumb.id === 'starred-root' ||
        currentCrumb.id === 'shared-drives-root'
          ? 'root'
          : currentCrumb.id;
      const created = await createFolder(folderTitle, parentId);
      void indexFoldersCache(userCacheKey, [created]);
      onLogActivity?.({
        action: 'create-folder',
        itemName: folderTitle,
        folderName: currentCrumb.name,
        fileId: created.id,
        details: `Created folder inside ${currentCrumb.name}`,
        status: 'success',
      });
      setNewFolderName('');
      setShowNewFolderForm(false);
      await loadCurrentView();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to create folder.';
      onLogActivity?.({
        action: 'create-folder',
        itemName: folderTitle,
        folderName: currentCrumb.name,
        details: msg,
        status: 'error',
      });
      setError(msg);
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleToggleStar = async (file: DriveFile) => {
    const nextStarred = !file.starred;
    const applyOfflineStar = () => {
      const locallyUpdated: DriveFile = { ...file, starred: nextStarred };
      setFiles((prev) => prev.map((f) => (f.id === file.id ? locallyUpdated : f)));
      void patchCachedItem(userCacheKey, locallyUpdated);
      const nextQueue = enqueueOfflineMutation(userCacheKey, {
        type: 'star',
        fileId: file.id,
        fileName: file.name,
        folderName: currentCrumb?.name,
        starred: nextStarred,
      });
      onOfflineMutationQueued?.(nextQueue.length);
    };

    if (!isOnline) {
      applyOfflineStar();
      return;
    }

    try {
      const updated = await toggleStarFile(file.id, nextStarred);
      setFiles((prev) => prev.map((f) => (f.id === file.id ? updated : f)));
      void patchCachedItem(userCacheKey, updated);
      onLogActivity?.({
        action: 'star',
        itemName: file.name,
        folderName: currentCrumb?.name,
        fileId: file.id,
        details: updated.starred ? 'Added star' : 'Removed star',
        status: 'success',
      });
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        applyOfflineStar();
      } else {
        setError(err instanceof Error ? err.message : 'Unable to update star state.');
      }
    }
  };

  const handleBatchToggleStar = async (items: DriveFile[]) => {
    if (items.length === 0 || batchStarring) return;

    const { nextStarred, targets } = resolveBatchStarAction(items);
    if (targets.length === 0) return;

    const applyOfflineBatchStar = (offlineTargets: DriveFile[]) => {
      const updatedById = new Map<string, DriveFile>();
      let latestQueueLength = 0;

      for (const item of offlineTargets) {
        const locallyUpdated: DriveFile = { ...item, starred: nextStarred };
        updatedById.set(item.id, locallyUpdated);
        void patchCachedItem(userCacheKey, locallyUpdated);
        const nextQueue = enqueueOfflineMutation(userCacheKey, {
          type: 'star',
          fileId: item.id,
          fileName: item.name,
          folderName: currentCrumb?.name,
          starred: nextStarred,
        });
        latestQueueLength = nextQueue.length;
      }

      setFiles((prev) => prev.map((f) => updatedById.get(f.id) || f));
      onOfflineMutationQueued?.(latestQueueLength);
    };

    if (!isOnline) {
      applyOfflineBatchStar(targets);
      return;
    }

    setBatchStarring(true);
    try {
      const updatedById = new Map<string, DriveFile>();
      const offlineFallbackItems: DriveFile[] = [];
      let authErrorMessage: string | null = null;
      const failedMessages: string[] = [];

      const results = await Promise.allSettled(
        targets.map(async (item) => {
          const updated = await toggleStarFile(item.id, nextStarred);
          return { item, updated };
        })
      );

      results.forEach((result, index) => {
        const original = targets[index];
        if (result.status === 'fulfilled') {
          const { updated } = result.value;
          updatedById.set(original.id, updated);
          void patchCachedItem(userCacheKey, updated);
          onLogActivity?.({
            action: 'star',
            itemName: original.name,
            folderName: currentCrumb?.name,
            fileId: original.id,
            details: updated.starred ? 'Added star (batch)' : 'Removed star (batch)',
            status: 'success',
          });
        } else {
          const err = result.reason;
          if (isNetworkOfflineError(err)) {
            offlineFallbackItems.push(original);
          } else if (err instanceof Error && err.name === 'DriveAuthError') {
            authErrorMessage = err.message;
          } else {
            const msg =
              err instanceof Error ? err.message : 'Unable to update star state.';
            failedMessages.push(msg);
            onLogActivity?.({
              action: 'star',
              itemName: original.name,
              folderName: currentCrumb?.name,
              fileId: original.id,
              details: msg,
              status: 'error',
            });
          }
        }
      });

      if (updatedById.size > 0) {
        setFiles((prev) => prev.map((f) => updatedById.get(f.id) || f));
      }

      if (offlineFallbackItems.length > 0) {
        applyOfflineBatchStar(offlineFallbackItems);
      }

      if (authErrorMessage) {
        onSessionExpired(authErrorMessage);
      } else if (failedMessages.length > 0) {
        setError(
          updatedById.size > 0
            ? `Updated star on ${updatedById.size} item(s), but ${failedMessages.length} failed: ${failedMessages[0]}`
            : `Failed to update star on ${failedMessages.length} item(s): ${failedMessages[0]}`
        );
      }
    } finally {
      setBatchStarring(false);
    }
  };

  const handleRequestRename = (e: React.FormEvent) => {
    e.preventDefault();
    if (!renamingFile || !renameDraft.trim()) return;
    const target = renamingFile;
    const nextName = renameDraft.trim();
    setRenamingFile(null);

    const applyOfflineRename = () => {
      const locallyUpdated: DriveFile = { ...target, name: nextName };
      setFiles((prev) => prev.map((f) => (f.id === target.id ? locallyUpdated : f)));
      void patchCachedItem(userCacheKey, locallyUpdated);
      if (isFolder(target)) {
        onFolderRenamed?.(getEffectiveFileId(target), nextName);
      }
      const nextQueue = enqueueOfflineMutation(userCacheKey, {
        type: 'rename',
        fileId: target.id,
        fileName: nextName,
        previousName: target.name,
        folderName: currentCrumb?.name,
        isFolder: isFolder(target),
      });
      onOfflineMutationQueued?.(nextQueue.length);
    };

    if (!isOnline) {
      applyOfflineRename();
      return;
    }

    onRequestConfirmation({
      title: 'Rename item in Google Drive?',
      description: `This will rename "${target.name}" to "${nextName}" in Google Drive.`,
      items: [`${target.name} → ${nextName}`],
      confirmLabel: 'Confirm Rename',
      onConfirm: async () => {
        try {
          const updated = await renameFile(target.id, nextName);
          setFiles((prev) => prev.map((f) => (f.id === target.id ? updated : f)));
          void patchCachedItem(userCacheKey, updated);
          if (isFolder(target)) {
            onFolderRenamed?.(getEffectiveFileId(target), nextName);
          }
          onLogActivity?.({
            action: 'rename',
            itemName: nextName,
            folderName: currentCrumb?.name,
            fileId: target.id,
            fileSize: target.size ? Number(target.size) : undefined,
            details: `${target.name} → ${nextName}`,
            status: 'success',
          });
        } catch (err) {
          if (isNetworkOfflineError(err)) {
            applyOfflineRename();
            return;
          }
          onLogActivity?.({
            action: 'rename',
            itemName: target.name,
            folderName: currentCrumb?.name,
            fileId: target.id,
            details: err instanceof Error ? err.message : 'Rename failed',
            status: 'error',
          });
          throw err;
        }
      },
    });
  };

  const handleUndoLastBatchDelete = async () => {
    if (!lastDeletedBatch || restoringBatch || !isOnline) return;
    const itemsToRestore = lastDeletedBatch.items;
    setRestoringBatch(true);
    setError(null);
    try {
      const result = await executeBatchRestore(itemsToRestore, async (item) => {
        await restoreFromTrash(item.id);
      });

      for (const item of result.succeeded) {
        onLogActivity?.({
          action: 'move',
          itemName: item.name,
          folderName: currentCrumb?.name,
          fileId: item.id,
          fileSize: item.size ? Number(item.size) : undefined,
          details: `Restored from Trash back to ${currentCrumb?.name || 'Google Drive'}`,
          status: 'success',
        });
      }

      if (result.succeeded.length > 0) {
        setFiles((prev) => {
          const existingIds = new Set(prev.map((f) => f.id));
          const restoredFresh = result.succeeded
            .filter((item) => !existingIds.has(item.id))
            .map((item) => ({ ...item, trashed: false }));
          const merged = [...restoredFresh, ...prev];
          if (currentCrumb) {
            void saveFolderListingCache(
              userCacheKey,
              currentCrumb.id,
              merged,
              currentCrumb.driveId
            );
          }
          return merged;
        });
      }

      if (result.failed.length > 0) {
        const authFailure = result.failed.find(
          (f) => f.error.name === 'DriveAuthError'
        );
        if (authFailure) {
          onSessionExpired(authFailure.message);
        } else {
          setError(
            `Restored ${result.succeeded.length} item(s), but ${result.failed.length} failed: ${result.failed[0].message}`
          );
        }
        setLastDeletedBatch({
          items: result.failed.map((f) => f.file),
          folderId: lastDeletedBatch.folderId,
        });
      } else {
        setLastDeletedBatch(null);
      }
    } finally {
      setRestoringBatch(false);
    }
  };

  const handleRequestBatchDelete = (
    items: DriveFile[],
    mode: BatchDeleteMode = 'trash'
  ) => {
    if (items.length === 0 || batchDeleteProgress) return;

    const { deletable, skipped } = partitionDeletableFiles(items, mode);
    if (deletable.length === 0) {
      setError(
        mode === 'permanent'
          ? 'None of the selected items allow permanent deletion.'
          : 'None of the selected items can be moved to Trash.'
      );
      return;
    }

    const isPermanent = mode === 'permanent';
    const count = deletable.length;
    const summary = summarizeBatchDeleteSelection(deletable, mode);
    const skippedNote =
      skipped.length > 0
        ? ` ${skipped.length} read-only item${skipped.length > 1 ? 's' : ''} without permission will be skipped.`
        : '';

    onRequestConfirmation({
      title: isPermanent
        ? `Permanently delete ${count} item${count > 1 ? 's' : ''}?`
        : `Move ${count} item${count > 1 ? 's' : ''} to Trash?`,
      description: isPermanent
        ? `This immediately and permanently deletes the selected item${count > 1 ? 's' : ''} from Google Drive. This cannot be undone.${skippedNote}`
        : `Selected file${count > 1 ? 's or folders' : ' or folder'} will be moved simultaneously to your Google Drive Trash. You can restore them later from Google Drive.${skippedNote}`,
      summaryLine: summary.summaryLine,
      warningNote: summary.warningNote,
      items: deletable.map((i) => i.name),
      itemMeta: summary.itemMeta,
      confirmLabel: isPermanent
        ? `Delete Forever (${count})`
        : `Move to Trash (${count})`,
      destructive: true,
      closeImmediatelyOnConfirm: true,
      onConfirm: async () => {
        const deletingIdSet = new Set(deletable.map((item) => item.id));
        setLastDeletedBatch(null);
        setBatchDeleteProgress({
          mode,
          completed: 0,
          total: deletable.length,
          currentItemName: deletable[0]?.name,
          failedCount: 0,
          deletingIds: deletingIdSet,
        });

        try {
          const result = await executeBatchDelete(
            deletable,
            async (item) => {
              if (isPermanent) {
                await deleteFilePermanently(item.id);
              } else {
                await trashFile(item.id);
              }
            },
            {
              onProgress: ({ completed, total, currentItemName, failedCount }) => {
                setBatchDeleteProgress((prev) =>
                  prev
                    ? {
                        ...prev,
                        completed,
                        total,
                        currentItemName,
                        failedCount: failedCount ?? prev.failedCount,
                      }
                    : null
                );
              },
            }
          );

          if (result.succeeded.length > 0) {
            const deletedSet = new Set(result.succeeded.map((i) => i.id));
            setFiles((prev) => prev.filter((f) => !deletedSet.has(f.id)));
            setSelectedIds((prev) => {
              const next = new Set(prev);
              for (const id of deletedSet) {
                next.delete(id);
              }
              return next;
            });
            if (!isPermanent && currentCrumb) {
              setLastDeletedBatch({
                items: result.succeeded,
                folderId: currentCrumb.id,
              });
            }
            onFilesDeleted?.(result.succeeded, mode);
          }

          await Promise.all(
            result.succeeded.map(async (item) => {
              await removeCachedItem(userCacheKey, getEffectiveFileId(item));
              if (isFolder(item)) {
                onFolderTrashed?.(getEffectiveFileId(item));
              }
              onLogActivity?.({
                action: 'delete',
                itemName: item.name,
                folderName: currentCrumb?.name,
                fileId: item.id,
                fileSize: item.size ? Number(item.size) : undefined,
                details: isPermanent
                  ? `Permanently deleted from ${currentCrumb?.name || 'Google Drive'}`
                  : `Moved to Trash from ${currentCrumb?.name || 'Google Drive'}`,
                status: 'success',
              });
            })
          );

          for (const failure of result.failed) {
            onLogActivity?.({
              action: 'delete',
              itemName: failure.file.name,
              folderName: currentCrumb?.name,
              fileId: failure.file.id,
              details: failure.message,
              status: 'error',
            });
          }

          if (result.failed.length > 0) {
            const authFailure = result.failed.find(
              (f) => f.error.name === 'DriveAuthError'
            );
            if (authFailure) {
              onSessionExpired(authFailure.message);
            } else {
              const firstMsg = result.failed[0].message;
              setError(
                result.succeeded.length > 0
                  ? `Deleted ${result.succeeded.length} item(s), but ${result.failed.length} failed: ${firstMsg}`
                  : `Failed to delete ${result.failed.length} item(s): ${firstMsg}`
              );
            }
          } else if (skipped.length === 0) {
            setSelectedIds(new Set());
            setBatchSelectMode(false);
          }
        } finally {
          setBatchDeleteProgress(null);
        }
      },
    });
  };

  const handleRequestBatchDuplicate = (items: DriveFile[]) => {
    if (items.length === 0 || batchOperationProgress || batchDeleteProgress) return;
    if (!isOnline) {
      setError('Reconnect to duplicate selected files in Google Drive.');
      return;
    }

    const { duplicatable, skippedFolders, skippedRestricted } =
      partitionDuplicatableFiles(items);
    if (duplicatable.length === 0) {
      setError(
        skippedFolders.length > 0
          ? 'Folders cannot be duplicated directly in Google Drive. Select one or more files to duplicate.'
          : 'None of the selected files allow duplication.'
      );
      return;
    }

    const count = duplicatable.length;
    const skippedParts: string[] = [];
    if (skippedFolders.length > 0) {
      skippedParts.push(
        `${skippedFolders.length} folder${skippedFolders.length === 1 ? '' : 's'}`
      );
    }
    if (skippedRestricted.length > 0) {
      skippedParts.push(
        `${skippedRestricted.length} restricted item${skippedRestricted.length === 1 ? '' : 's'}`
      );
    }
    const skippedNote =
      skippedParts.length > 0
        ? ` ${skippedParts.join(' and ')} will be skipped because Google Drive only duplicates files.`
        : '';

    onRequestConfirmation({
      title: `Duplicate ${count} file${count > 1 ? 's' : ''}?`,
      description: `Creates a copy of each selected file in its current Google Drive folder using "(Copy)" naming.${skippedNote}`,
      items: duplicatable.map((item) => item.name),
      confirmLabel: `Duplicate (${count})`,
      onConfirm: async () => {
        setBatchOperationProgress({
          kind: 'duplicate',
          completed: 0,
          total: duplicatable.length,
        });

        try {
          const result = await executeBatchDuplicate(
            duplicatable,
            async (item) => {
              const copyName = buildDuplicateFileName(item.name);
              return duplicateFile(item, copyName);
            },
            {
              onProgress: ({ completed, total }) => {
                setBatchOperationProgress((prev) =>
                  prev ? { ...prev, completed, total } : null
                );
              },
            }
          );

          await Promise.all(
            result.succeeded.map(async ({ source, duplicated }) => {
              await patchCachedItem(userCacheKey, duplicated);
              onLogActivity?.({
                action: 'duplicate',
                itemName: duplicated.name,
                folderName: currentCrumb?.name,
                fileId: duplicated.id,
                fileSize: duplicated.size ? Number(duplicated.size) : undefined,
                details: `Duplicated from "${source.name}" in ${currentCrumb?.name || 'Google Drive'}`,
                status: 'success',
              });
            })
          );

          for (const failure of result.failed) {
            onLogActivity?.({
              action: 'duplicate',
              itemName: failure.file.name,
              folderName: currentCrumb?.name,
              fileId: failure.file.id,
              details: failure.message,
              status: 'error',
            });
          }

          if (result.succeeded.length > 0) {
            const duplicatedFiles = result.succeeded.map((entry) => entry.duplicated);
            const sourceFiles = result.succeeded.map((entry) => entry.source);
            setFiles((prev) => {
              const existingIds = new Set(prev.map((f) => f.id));
              const freshCopies = duplicatedFiles.filter((f) => !existingIds.has(f.id));
              return freshCopies.length > 0 ? [...freshCopies, ...prev] : prev;
            });
            onFilesDuplicated?.(duplicatedFiles, sourceFiles);
          }

          if (result.failed.length > 0) {
            const authFailure = result.failed.find(
              (f) => f.error.name === 'DriveAuthError'
            );
            if (authFailure) {
              onSessionExpired(authFailure.message);
            } else {
              const firstMsg = result.failed[0].message;
              setError(
                result.succeeded.length > 0
                  ? `Duplicated ${result.succeeded.length} file(s), but ${result.failed.length} failed: ${firstMsg}`
                  : `Failed to duplicate ${result.failed.length} file(s): ${firstMsg}`
              );
            }
          } else if (skippedFolders.length === 0 && skippedRestricted.length === 0) {
            setSelectedIds(new Set());
            setBatchSelectMode(false);
          }
        } finally {
          setBatchOperationProgress(null);
        }
      },
    });
  };

  const handleFolderPickerSelected = (dest: { id: string; name: string }) => {
    const state = folderPickerState;
    setFolderPickerState(null);
    if (!state || state.items.length === 0) return;

    if (state.mode === 'move') {
      onRequestConfirmation({
        title: `Move ${state.items.length} item${state.items.length > 1 ? 's' : ''} to "${dest.name}"?`,
        description: `The selected item(s) will be moved from their current location into "${dest.name}".`,
        items: state.items.map((i) => i.name),
        confirmLabel: 'Confirm Move',
        onConfirm: async () => {
          setBatchOperationProgress({
            kind: 'move',
            completed: 0,
            total: state.items.length,
            targetName: dest.name,
          });
          try {
            const result = await executeBatchMove(
              state.items,
              async (item) => {
                await moveFile(item.id, dest.id, item.parents || []);
              },
              {
                onProgress: ({ completed, total }) => {
                  setBatchOperationProgress((prev) =>
                    prev ? { ...prev, completed, total } : null
                  );
                },
              }
            );

            for (const item of result.succeeded) {
              onLogActivity?.({
                action: 'move',
                itemName: item.name,
                folderName: dest.name,
                fileId: item.id,
                fileSize: item.size ? Number(item.size) : undefined,
                details: `Moved from ${currentCrumb?.name || 'Drive'} to ${dest.name}`,
                status: 'success',
              });
            }

            for (const failure of result.failed) {
              onLogActivity?.({
                action: 'move',
                itemName: failure.file.name,
                folderName: dest.name,
                fileId: failure.file.id,
                details: failure.message,
                status: 'error',
              });
            }

            if (result.succeeded.length > 0) {
              const movedIds = new Set(result.succeeded.map((item) => item.id));
              if (currentCrumb && dest.id !== currentCrumb.id) {
                setFiles((prev) => prev.filter((f) => !movedIds.has(f.id)));
              }
              setSelectedIds((prev) => {
                const next = new Set(prev);
                for (const id of movedIds) next.delete(id);
                if (next.size === 0) {
                  setBatchSelectMode(false);
                }
                return next;
              });
              onFilesMoved?.(result.succeeded, dest);
              await loadCurrentView();
            }

            if (result.failed.length > 0) {
              const authFailure = result.failed.find(
                (f) => f.error.name === 'DriveAuthError'
              );
              if (authFailure) {
                onSessionExpired(authFailure.message);
              } else {
                const firstMsg = result.failed[0].message;
                setError(
                  result.succeeded.length > 0
                    ? `Moved ${result.succeeded.length} item(s), but ${result.failed.length} failed: ${firstMsg}`
                    : `Failed to move ${result.failed.length} item(s): ${firstMsg}`
                );
              }
            }
          } finally {
            setBatchOperationProgress(null);
          }
        },
      });
    } else {
      onRequestConfirmation({
        title: `Add ${state.items.length} shortcut${state.items.length > 1 ? 's' : ''} to "${dest.name}"?`,
        description: `This organizes shared items into "${dest.name}" using Google Drive shortcuts without duplicating files.`,
        items: state.items.map((i) => i.name),
        confirmLabel: 'Create Shortcuts',
        onConfirm: async () => {
          for (const item of state.items) {
            try {
              await createShortcut(item, dest.id);
              onLogActivity?.({
                action: 'shortcut',
                itemName: item.name,
                folderName: dest.name,
                fileId: item.id,
                details: `Added shortcut inside ${dest.name}`,
                status: 'success',
              });
            } catch (err) {
              onLogActivity?.({
                action: 'shortcut',
                itemName: item.name,
                folderName: dest.name,
                fileId: item.id,
                details: err instanceof Error ? err.message : 'Create shortcut failed',
                status: 'error',
              });
              throw err;
            }
          }
          await loadCurrentView();
        },
      });
    }
  };

  const handleCollectMediaFromFolder = async (folder: DriveFile) => {
    const folderId = getEffectiveFileId(folder);
    const folderDriveId = folder.driveId || currentCrumb?.driveId;
    setCollectingFolderId(folder.id);
    try {
      if (!isOnline) {
        const cached = await getFolderListingCache(userCacheKey, folderId, folderDriveId);
        if (cached) {
          const cachedMedia = cached.files.filter(
            (f) => getMediaKind(getEffectiveMimeType(f)) !== null
          );
          if (cachedMedia.length > 0) {
            onAddFilesToMediaBank(cachedMedia);
          } else {
            setError(`No video, image, or audio files found in cached folder "${folder.name}".`);
          }
        } else {
          setError(`"${folder.name}" is not cached in IndexedDB for offline media collection.`);
        }
        return;
      }

      const res = await listDriveFiles({
        query: `'${escapeDriveQueryLiteral(folderId)}' in parents and trashed = false and (mimeType contains 'video/' or mimeType contains 'image/' or mimeType contains 'audio/')`,
        orderBy: 'name',
        pageSize: 200,
        driveId: folderDriveId,
      });
      if (res.files.length > 0) {
        onAddFilesToMediaBank(res.files);
      } else {
        setError(`No video, image, or audio files found directly inside "${folder.name}".`);
      }
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        const cached = await getFolderListingCache(userCacheKey, folderId, folderDriveId);
        const cachedMedia =
          cached?.files.filter((f) => getMediaKind(getEffectiveMimeType(f)) !== null) || [];
        if (cachedMedia.length > 0) {
          onAddFilesToMediaBank(cachedMedia);
        } else {
          setError('Network offline — unable to scan uncached Drive folders.');
        }
      } else {
        setError(err instanceof Error ? err.message : 'Unable to scan folder for media.');
      }
    } finally {
      setCollectingFolderId(null);
    }
  };

  const toggleSelectAll = () => {
    lastSelectedIdRef.current = null;
    if (selectedIds.size === filteredAndSortedFiles.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredAndSortedFiles.map((f) => f.id)));
    }
  };

  const toggleSelectOne = (id: string, shiftKey = false) => {
    const orderedIds = filteredAndSortedFiles.map((f) => f.id);
    setSelectedIds((prev) => {
      const { nextSelected, nextAnchorId } = computeMultiSelectChange({
        orderedIds,
        currentSelected: prev,
        targetId: id,
        anchorId: lastSelectedIdRef.current,
        shiftKey,
      });
      lastSelectedIdRef.current = nextAnchorId;
      return nextSelected;
    });
  };

  useEffect(() => {
    if (selectedIds.size === 0) {
      lastSelectedIdRef.current = null;
    }
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate =
        selectedIds.size > 0 && selectedIds.size < filteredAndSortedFiles.length;
    }
  }, [selectedIds, filteredAndSortedFiles.length]);

  const selectedFiles = filteredAndSortedFiles.filter((f) => selectedIds.has(f.id));
  const selectedMediaFiles = selectedFiles.filter(
    (f) => getMediaKind(getEffectiveMimeType(f)) !== null
  );
  const selectedTotalBytes = selectedFiles.reduce((sum, f) => {
    const n = f.size ? Number(f.size) : 0;
    return Number.isFinite(n) && n > 0 ? sum + n : sum;
  }, 0);
  const isMultiSelected = selectedFiles.length > 1;
  const movableSelectedFiles = getMovableSelectedFiles(selectedFiles, section);
  const batchStarAction = resolveBatchStarAction(selectedFiles);

  // Keyboard shortcuts for multi-file selection & batch delete
  const keyboardSelectionRef = useRef({
    selectedFiles,
    filteredAndSortedFiles,
    batchSelectMode,
    isOnline,
    batchDeleteProgress,
    handleRequestBatchDelete,
    toggleSelectAll,
  });
  keyboardSelectionRef.current = {
    selectedFiles,
    filteredAndSortedFiles,
    batchSelectMode,
    isOnline,
    batchDeleteProgress,
    handleRequestBatchDelete,
    toggleSelectAll,
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target &&
        ((target.tagName === 'INPUT' &&
          !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(
            (target as HTMLInputElement).type.toLowerCase()
          )) ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isTextInput) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) {
        return;
      }

      const state = keyboardSelectionRef.current;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        if (state.filteredAndSortedFiles.length > 0) {
          e.preventDefault();
          setSelectedIds(new Set(state.filteredAndSortedFiles.map((f) => f.id)));
        }
        return;
      }

      if (e.key === 'Escape' && (state.selectedFiles.length > 0 || state.batchSelectMode)) {
        e.preventDefault();
        setSelectedIds(new Set());
        setBatchSelectMode(false);
        return;
      }

      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        state.selectedFiles.length > 0 &&
        state.isOnline &&
        !state.batchDeleteProgress
      ) {
        const trashable = partitionDeletableFiles(state.selectedFiles, 'trash').deletable;
        if (trashable.length > 0) {
          e.preventDefault();
          state.handleRequestBatchDelete(state.selectedFiles, 'trash');
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const openItemContextMenu = (
    e: React.MouseEvent,
    file: DriveFile,
    anchorElement?: HTMLElement | null
  ) => {
    e.preventDefault();
    e.stopPropagation();

    const targets =
      selectedIds.has(file.id) && selectedFiles.length > 0 ? selectedFiles : [file];
    if (!selectedIds.has(file.id)) {
      setSelectedIds(new Set([file.id]));
    }

    const menuWidth = 224;
    const menuHeight = 320;
    let rawX = e.clientX;
    let rawY = e.clientY;
    if (anchorElement && e.clientX === 0 && e.clientY === 0) {
      const rect = anchorElement.getBoundingClientRect();
      rawX = rect.right - menuWidth;
      rawY = rect.bottom + 4;
    }

    const x = Math.max(
      8,
      Math.min(rawX, (typeof window !== 'undefined' ? window.innerWidth : 1280) - menuWidth - 8)
    );
    const y = Math.max(
      8,
      Math.min(rawY, (typeof window !== 'undefined' ? window.innerHeight : 720) - menuHeight - 8)
    );

    setContextMenu({ x, y, file, targets });
  };
  const renamableSelectedFiles = selectedFiles.filter(
    (f) => f.capabilities?.canRename !== false
  );
  const trashableSelectedFiles = partitionDeletableFiles(
    selectedFiles,
    'trash'
  ).deletable;
  const permanentlyDeletableSelectedFiles = partitionDeletableFiles(
    selectedFiles,
    'permanent'
  ).deletable;
  const duplicatePartition = partitionDuplicatableFiles(selectedFiles);
  const duplicatableSelectedFiles = duplicatePartition.duplicatable;
  const isBatchActionBusy = Boolean(
    batchDeleteProgress || batchOperationProgress || batchStarring
  );

  const handleBatchRenamed = (
    updatedFiles: DriveFile[],
    renameRecords: RenameRecord[]
  ) => {
    if (updatedFiles.length === 0) return;

    const updatedMap = new Map(updatedFiles.map((f) => [f.id, f]));
    setFiles((prev) => prev.map((f) => updatedMap.get(f.id) || f));

    for (const updated of updatedFiles) {
      void patchCachedItem(userCacheKey, updated);
      if (isFolder(updated)) {
        onFolderRenamed?.(getEffectiveFileId(updated), updated.name);
      }
    }

    onFilesRenamed?.(updatedFiles);

    for (const rec of renameRecords) {
      const updatedFile = updatedMap.get(rec.id);
      onLogActivity?.({
        action: 'rename',
        itemName: rec.newName,
        folderName: currentCrumb?.name,
        fileId: rec.id,
        fileSize: updatedFile?.size ? Number(updatedFile.size) : undefined,
        details: `Batch rename: ${rec.oldName} → ${rec.newName}`,
        status: 'success',
      });
    }

    if (renameRecords.length > 0 && currentCrumb) {
      setLastRenamedBatch({
        records: renameRecords,
        folderId: currentCrumb.id,
      });
    }

    setSelectedIds(new Set());
    setBatchSelectMode(false);
  };

  const handleUndoLastBatchRename = async () => {
    if (!lastRenamedBatch || undoingRenameBatch || !isOnline) return;
    setUndoingRenameBatch(true);
    setError(null);
    const revertedFiles: DriveFile[] = [];
    const failedRecords: RenameRecord[] = [];
    let firstError: string | null = null;
    let authErrorMessage: string | null = null;

    try {
      for (const rec of lastRenamedBatch.records) {
        try {
          const restored = await renameFile(rec.id, rec.oldName);
          revertedFiles.push(restored);
          void patchCachedItem(userCacheKey, restored);
          if (isFolder(restored)) {
            onFolderRenamed?.(getEffectiveFileId(restored), restored.name);
          }
          onLogActivity?.({
            action: 'rename',
            itemName: rec.oldName,
            folderName: currentCrumb?.name,
            fileId: rec.id,
            fileSize: restored.size ? Number(restored.size) : undefined,
            details: `Undo batch rename: ${rec.newName} → ${rec.oldName}`,
            status: 'success',
          });
        } catch (err) {
          failedRecords.push(rec);
          const msg = err instanceof Error ? err.message : 'Unable to revert filename.';
          if (!firstError) firstError = msg;
          if (err instanceof Error && err.name === 'DriveAuthError') {
            authErrorMessage = msg;
          }
        }
      }

      if (revertedFiles.length > 0) {
        const revertedMap = new Map(revertedFiles.map((f) => [f.id, f]));
        setFiles((prev) => prev.map((f) => revertedMap.get(f.id) || f));
        onFilesRenamed?.(revertedFiles);
      }

      if (authErrorMessage) {
        onSessionExpired(authErrorMessage);
      } else if (failedRecords.length > 0) {
        setError(
          revertedFiles.length > 0
            ? `Reverted ${revertedFiles.length} filename(s), but ${failedRecords.length} failed: ${firstError}`
            : `Failed to undo batch rename: ${firstError}`
        );
        setLastRenamedBatch({
          records: failedRecords,
          folderId: lastRenamedBatch.folderId,
        });
      } else {
        setLastRenamedBatch(null);
      }
    } finally {
      setUndoingRenameBatch(false);
    }
  };

  const canOrganizeCurrentFolder =
    currentCrumb &&
    currentCrumb.id !== 'shared-root' &&
    currentCrumb.id !== 'starred-root' &&
    currentCrumb.id !== 'shared-drives-root';

  const openIconHoverPreview = useCallback(
    (file: DriveFile, anchorEl: HTMLElement) => {
      if (contextMenu || previewFile) return;
      const rect = anchorEl.getBoundingClientRect();
      const coords = computeTooltipCoordinates(rect, {
        width: typeof window !== 'undefined' ? window.innerWidth : 1280,
        height: typeof window !== 'undefined' ? window.innerHeight : 720,
      });
      setTooltipImgErrorId(null);
      setHoverPreview({ file, top: coords.top, left: coords.left });
    },
    [contextMenu, previewFile]
  );

  const closeIconHoverPreview = useCallback(() => {
    setHoverPreview(null);
  }, []);

  useEffect(() => {
    if (!hoverPreview) return;
    const dismiss = () => setHoverPreview(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHoverPreview(null);
    };
    window.addEventListener('scroll', dismiss, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', dismiss, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [hoverPreview]);

  useEffect(() => {
    if (previewFile || contextMenu) {
      setHoverPreview(null);
    }
  }, [previewFile, contextMenu]);

  const renderFileIcon = (file: DriveFile) => {
    if (isFolder(file)) return <Folder className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />;
    const kind = getMediaKind(getEffectiveMimeType(file));
    if (kind === 'video') return <Film className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />;
    if (kind === 'image') return <ImageIcon className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />;
    if (kind === 'audio') return <Music className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />;
    return <FileText className="h-4 w-4 text-slate-400 dark:text-slate-500 shrink-0" />;
  };

  const toggleSortColumn = (field: SortField) => {
    updateSortPreference((prev) => selectDriveSortField(prev, field));
  };

  const sortDisplay = getDriveSortDisplay(sortPreference);

  const defaultDropDestination = useMemo(() => {
    if (canOrganizeCurrentFolder && currentCrumb) {
      return { id: currentCrumb.id, name: currentCrumb.name };
    }
    return { id: 'root', name: 'My Drive' };
  }, [canOrganizeCurrentFolder, currentCrumb]);

  const activeDropDestination = dragTargetFolder || defaultDropDestination;

  const handleDropFiles = async (
    e: React.DragEvent,
    explicitTarget?: { id: string; name: string }
  ) => {
    if (!isFileDragEvent(e.dataTransfer) && e.dataTransfer.files.length === 0) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    dragDepthRef.current = 0;
    const resolvedRoot = explicitTarget || dragTargetFolder || defaultDropDestination;
    setIsDraggingFiles(false);
    setDragTargetFolder(null);

    if (!isOnline) {
      setError('Reconnect to Google Drive before dropping files to upload.');
      return;
    }

    let extracted;
    try {
      extracted = await extractDroppedUploadItems(e.dataTransfer);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to read dropped files or folders.'
      );
      return;
    }

    if (extracted.length === 0) {
      setError('No uploadable files found in the dropped selection.');
      return;
    }

    if (!onBatchDropUpload) {
      onOpenUploadForFolder(resolvedRoot);
      return;
    }

    const needsFolderCreation = extracted.some(
      (item) => item.relativeFolderParts.length > 0
    );

    if (!needsFolderCreation) {
      onBatchDropUpload(
        extracted.map((item) => ({
          file: item.file,
          targetFolder: resolvedRoot,
          relativePath: item.relativePath,
        })),
        { createdFolders: 0, rootTarget: resolvedRoot }
      );
      return;
    }

    setPreparingBatchDrop(true);
    try {
      const hierarchy = await ensureDriveFolderHierarchy(extracted, resolvedRoot, {
        createFolderFn: createFolder,
        existingRootFolders:
          resolvedRoot.id === defaultDropDestination.id ? files : undefined,
        listChildFoldersFn: async (parentId) => {
          const safeParentId = escapeDriveQueryLiteral(parentId);
          const res = await listDriveFiles({
            query: `'${safeParentId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
            pageSize: 100,
          });
          return res.files;
        },
        onFolderCreated: (created, parent) => {
          void indexFoldersCache(userCacheKey, [created]);
          onLogActivity?.({
            action: 'create-folder',
            itemName: created.name,
            folderName: parent.name,
            fileId: created.id,
            details: `Created folder inside ${parent.name} via batch drop`,
            status: 'success',
          });
        },
      });

      if (hierarchy.createdFolderCount > 0) {
        void loadCurrentView();
      }

      onBatchDropUpload(hierarchy.uploads, {
        createdFolders: hierarchy.createdFolderCount,
        rootTarget: resolvedRoot,
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to prepare Drive folders for dropped upload.'
      );
    } finally {
      setPreparingBatchDrop(false);
    }
  };

  const handleRootDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleRootDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = isOnline ? 'copy' : 'none';
    if (!isDraggingFiles) {
      setIsDraggingFiles(true);
    }
  };

  const handleRootDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(e.dataTransfer)) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
      setDragTargetFolder(null);
    }
  };

  return (
    <div
      data-testid="drive-browser-dropzone"
      onDragEnter={handleRootDragEnter}
      onDragOver={handleRootDragOver}
      onDragLeave={handleRootDragLeave}
      onDrop={(e) => void handleDropFiles(e)}
      className="relative flex h-full flex-col"
    >
      {/* Workspace Header & Breadcrumbs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-4">
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 overflow-x-auto"
        >
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={`${crumb.id}-${idx}`}>
              {idx > 0 && <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />}
              <button
                type="button"
                onClick={() => handleBreadcrumbClick(idx)}
                className={`rounded-md px-2 py-1 text-sm transition-colors whitespace-nowrap ${
                  idx === breadcrumbs.length - 1
                    ? 'font-semibold text-slate-900 dark:text-slate-100'
                    : 'font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {crumb.name}
              </button>
            </React.Fragment>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {canOrganizeCurrentFolder && (
            <>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setShowNewFolderForm((v) => !v)}
                title={isOnline ? 'Create subfolder' : 'Reconnect to create folders'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Folder
              </button>
              <button
                type="button"
                disabled={!isOnline}
                onClick={() => setShowOrganizeModal(true)}
                title={isOnline ? 'Sort & Organize folder' : 'Reconnect to organize folders'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <FolderTree className="h-3.5 w-3.5" />
                Sort & Organize
              </button>
            </>
          )}

          <button
            type="button"
            disabled={!isOnline}
            onClick={() =>
              onOpenUploadForFolder(
                canOrganizeCurrentFolder && currentCrumb
                  ? { id: currentCrumb.id, name: currentCrumb.name }
                  : { id: 'root', name: 'My Drive' }
              )
            }
            title={isOnline ? 'Upload files here' : 'Reconnect to upload'}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload Here
          </button>

          <button
            type="button"
            disabled={!isOnline || syncingCache}
            onClick={() => void handleSyncOfflineCache(false)}
            title={
              !isOnline
                ? 'Offline — browsing IndexedDB cache'
                : lastSyncedAt
                  ? `Sync full hierarchy to IndexedDB (last synced ${formatRelativeDate(
                      new Date(lastSyncedAt).toISOString()
                    )})`
                  : 'Sync Drive file hierarchy to IndexedDB for offline browsing'
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Database className={`h-3.5 w-3.5 text-blue-600 dark:text-blue-400 ${syncingCache ? 'animate-pulse' : ''}`} />
            <span>
              {syncingCache && syncProgress
                ? `Syncing p.${syncProgress.pagesLoaded} (${syncProgress.filesCollected})`
                : syncingCache
                  ? 'Syncing...'
                  : 'Sync Offline'}
            </span>
          </button>

          <button
            type="button"
            onClick={loadCurrentView}
            title="Refresh folder"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Inline New Folder Bar */}
      {showNewFolderForm && (
        <form
          onSubmit={handleCreateFolderSubmit}
          className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-6 py-3"
        >
          <FolderPlus className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={`Create subfolder inside ${currentCrumb?.name}...`}
            autoFocus
            className="flex-1 max-w-sm rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={creatingFolder || !newFolderName.trim()}
            className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {creatingFolder ? 'Creating...' : 'Create Folder'}
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolderForm(false)}
            className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Rename Bar */}
      {renamingFile && (
        <form
          onSubmit={handleRequestRename}
          className="flex items-center gap-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/60 dark:bg-blue-950/40 px-6 py-3"
        >
          <Edit3 className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap">
            Rename "{renamingFile.name}" to:
          </span>
          <input
            type="text"
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            autoFocus
            className="flex-1 max-w-sm rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!renameDraft.trim()}
            className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            Review Rename
          </button>
          <button
            type="button"
            onClick={() => setRenamingFile(null)}
            className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Filter & Sort Toolbar (not shown on Shared Drives top list) */}
      {!(section === 'shared-drives' && currentCrumb?.id === 'shared-drives-root') && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-slate-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name or owner..."
                className="w-56 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 py-1.5 pl-8 pr-3 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
              />
            </div>

            {/* Special Shared With Me quick toggle */}
            {section === 'shared-with-me' && currentCrumb?.id === 'shared-root' && (
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
                {[
                  { id: 'all', label: 'All Shared' },
                  { id: 'folders', label: 'Shared Folders' },
                  { id: 'media', label: 'Shared Media' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSharedSubFilter(tab.id as 'all' | 'folders' | 'media')}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      sharedSubFilter === tab.id
                        ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            {/* File category filter */}
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {[
                { id: 'all', label: 'All' },
                { id: 'folders', label: 'Folders' },
                { id: 'video', label: 'Videos' },
                { id: 'image', label: 'Images' },
                { id: 'audio', label: 'Audio' },
                { id: 'documents', label: 'Docs' },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryFilter(cat.id as FileCategoryFilter)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    categoryFilter === cat.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {folderLabels.length > 0 && (
              <select
                value={labelFilter}
                onChange={(e) => setLabelFilter(e.target.value)}
                aria-label="Filter by folder label"
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
              >
                <option value="all">All Labels</option>
                {folderLabels.map((lbl) => (
                  <option key={lbl.id} value={lbl.id}>
                    Label: {lbl.name}
                  </option>
                ))}
              </select>
            )}

            {minSizeBytes && (
              <button
                type="button"
                onClick={() => setMinSizeBytes(undefined)}
                title="Clear minimum file size filter"
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-2.5 py-1.5 font-mono text-[11px] font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 whitespace-nowrap"
              >
                <span>&ge; {formatBytes(minSizeBytes)}</span>
                <X className="h-3 w-3" />
              </button>
            )}

            {onSaveCurrentSearch &&
              (searchQuery.trim() || categoryFilter !== 'all' || Boolean(minSizeBytes)) && (
                <button
                  type="button"
                  data-testid="drive-save-search-btn"
                  onClick={() => {
                    const labelParts: string[] = [];
                    if (searchQuery.trim()) labelParts.push(`"${searchQuery.trim()}"`);
                    if (categoryFilter !== 'all') labelParts.push(categoryFilter);
                    if (minSizeBytes) labelParts.push(`>=${formatBytes(minSizeBytes)}`);
                    onSaveCurrentSearch({
                      name: labelParts.join(' · ') || 'Saved Search',
                      query: searchQuery.trim(),
                      category: categoryFilter,
                      minSizeBytes,
                    });
                  }}
                  title="Pin this filter to Smart Searches in the sidebar"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                >
                  <BookmarkPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Save Search
                </button>
              )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
              <input
                type="checkbox"
                checked={foldersFirst}
                onChange={(e) => setFoldersFirst(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
              />
              Folders first
            </label>

            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                data-testid="drive-sort-menu-trigger"
                aria-haspopup="menu"
                aria-expanded={showSortMenu}
                aria-label={`Sort files: ${sortDisplay.fieldLabel} (${sortDisplay.directionLabel})`}
                onClick={() => setShowSortMenu((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  showSortMenu
                    ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <ArrowUpDown className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <span>Sort: {sortDisplay.fieldLabel}</span>
                {sortDirection === 'asc' ? (
                  <ArrowUp className="h-3 w-3 text-slate-400 dark:text-slate-400 shrink-0" />
                ) : (
                  <ArrowDown className="h-3 w-3 text-slate-400 dark:text-slate-400 shrink-0" />
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 text-slate-400 transition-transform shrink-0 ${
                    showSortMenu ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {showSortMenu && (
                <div
                  role="menu"
                  aria-label="Sort files by"
                  data-testid="drive-sort-menu"
                  className="absolute right-0 z-40 mt-1.5 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 shadow-lg"
                >
                  <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                    Sort by
                  </div>
                  {DRIVE_SORT_OPTIONS.map((option) => {
                    const isActive = sortField === option.field;
                    const directionHint = isActive
                      ? sortDirection === 'asc'
                        ? option.ascLabel
                        : option.descLabel
                      : option.defaultDirection === 'asc'
                        ? option.ascLabel
                        : option.descLabel;

                    return (
                      <button
                        key={option.field}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isActive}
                        data-testid={`sort-option-${option.field}`}
                        onClick={() => {
                          updateSortPreference((prev) =>
                            selectDriveSortField(prev, option.field)
                          );
                          setShowSortMenu(false);
                        }}
                        className={`flex w-full items-center justify-between px-3 py-2 text-left text-xs transition-colors ${
                          isActive
                            ? 'bg-blue-50/80 dark:bg-blue-950/60 font-semibold text-blue-700 dark:text-blue-300'
                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Check
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isActive
                                ? 'opacity-100 text-blue-600 dark:text-blue-400'
                                : 'opacity-0'
                            }`}
                          />
                          <span>{option.label}</span>
                        </span>
                        <span className="text-[11px] font-normal text-slate-400 dark:text-slate-500">
                          {directionHint}
                        </span>
                      </button>
                    );
                  })}

                  <div className="my-1 border-t border-slate-100 dark:border-slate-800" />
                  <div className="px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-slate-500">
                    Order
                  </div>
                  {(
                    [
                      {
                        dir: 'asc' as SortDirection,
                        label: `Ascending (${sortDisplay.ascLabel})`,
                        icon: ArrowUp,
                      },
                      {
                        dir: 'desc' as SortDirection,
                        label: `Descending (${sortDisplay.descLabel})`,
                        icon: ArrowDown,
                      },
                    ] as const
                  ).map(({ dir, label, icon: DirIcon }) => {
                    const isDirActive = sortDirection === dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isDirActive}
                        data-testid={`sort-direction-${dir}`}
                        onClick={() => {
                          updateSortPreference((prev) => ({ ...prev, direction: dir }));
                          setShowSortMenu(false);
                        }}
                        className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition-colors ${
                          isDirActive
                            ? 'bg-slate-100/90 dark:bg-slate-800 font-semibold text-slate-900 dark:text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2">
                          <Check
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isDirActive
                                ? 'opacity-100 text-blue-600 dark:text-blue-400'
                                : 'opacity-0'
                            }`}
                          />
                          <span>{label}</span>
                        </span>
                        <DirIcon className="h-3 w-3 text-slate-400 shrink-0" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                setBatchSelectMode((prev) => {
                  const next = !prev;
                  if (!next) setSelectedIds(new Set());
                  return next;
                });
              }}
              aria-pressed={batchSelectMode}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                batchSelectMode
                  ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 font-semibold'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              <CheckSquare className="h-3.5 w-3.5 shrink-0" />
              <span>Batch Select</span>
            </button>

            <button
              type="button"
              disabled={selectedFiles.length === 0}
              onClick={() => onOpenTagFolders(selectedFiles)}
              title={
                selectedFiles.length > 0
                  ? `Tag ${selectedFiles.length} selected item${selectedFiles.length === 1 ? '' : 's'}`
                  : 'Select one or more files or folders to batch tag'
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                selectedFiles.length > 0
                  ? 'border-blue-600 bg-blue-600 text-white font-semibold hover:bg-blue-700'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
              }`}
            >
              <Tag className="h-3.5 w-3.5 shrink-0" />
              <span>
                Batch Tag
                {selectedFiles.length > 0 && (
                  <span className="ml-1 font-mono tabular-nums">
                    ({selectedFiles.length})
                  </span>
                )}
              </span>
            </button>

            <button
              type="button"
              data-testid="toolbar-batch-delete-btn"
              disabled={
                !isOnline ||
                trashableSelectedFiles.length === 0 ||
                Boolean(batchDeleteProgress)
              }
              onClick={() => handleRequestBatchDelete(selectedFiles, 'trash')}
              title={
                !isOnline
                  ? 'Reconnect to delete selected items'
                  : selectedFiles.length === 0
                    ? 'Select one or more files or folders to batch delete'
                    : trashableSelectedFiles.length === 0
                      ? 'Selected items do not permit moving to Trash'
                      : `Move ${trashableSelectedFiles.length} selected item${trashableSelectedFiles.length === 1 ? '' : 's'} to Trash (Delete)`
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600 ${
                isOnline && trashableSelectedFiles.length > 0 && !batchDeleteProgress
                  ? 'border-red-600 bg-red-600 text-white font-semibold hover:bg-red-700'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-400 dark:text-slate-500 cursor-not-allowed'
              }`}
            >
              {batchDeleteProgress ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
              ) : (
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
              )}
              <span>
                Batch Delete
                {trashableSelectedFiles.length > 0 && (
                  <span className="ml-1 font-mono tabular-nums">
                    ({trashableSelectedFiles.length})
                  </span>
                )}
              </span>
            </button>

            <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                title="List view"
                className={`rounded-md p-1.5 ${
                  viewMode === 'table'
                    ? 'bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-white'
                    : 'text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <ListIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                title="Grid view"
                className={`rounded-md p-1.5 ${
                  viewMode === 'grid'
                    ? 'bg-slate-100 dark:bg-slate-700 text-slate-900 dark:text-white'
                    : 'text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Selection Action Toolbar (shown when more than one item is selected) */}
      {isMultiSelected ? (
        <div
          role="toolbar"
          aria-label="Multi-selection actions"
          data-testid="multi-select-toolbar"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-200 dark:border-blue-900/70 bg-blue-50/90 dark:bg-blue-950/50 px-6 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold tabular-nums text-blue-950 dark:text-blue-100">
              {selectedFiles.length} items selected
            </span>
            {selectedTotalBytes > 0 && (
              <>
                <span aria-hidden="true" className="text-xs text-blue-400 dark:text-blue-600">
                  ·
                </span>
                <span className="font-mono text-xs tabular-nums text-blue-800 dark:text-blue-300">
                  {formatBytes(selectedTotalBytes)}
                </span>
              </>
            )}
            {filteredAndSortedFiles.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAll}
                className="rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100/60 dark:hover:bg-blue-900/40 whitespace-nowrap shrink-0"
              >
                {selectedIds.size === filteredAndSortedFiles.length
                  ? 'Clear All'
                  : `Select All (${filteredAndSortedFiles.length})`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Core Multi-Selection Actions: Apply Labels, Move, Duplicate, Star, Rename */}
            <button
              type="button"
              data-testid="multi-select-labels-btn"
              disabled={isBatchActionBusy}
              title={`Apply labels to ${selectedFiles.length} selected item${selectedFiles.length === 1 ? '' : 's'}`}
              onClick={() => onOpenTagFolders(selectedFiles)}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Tag className="h-3.5 w-3.5 shrink-0" />
              <span>Apply Labels</span>
            </button>

            <button
              type="button"
              data-testid="multi-select-move-btn"
              disabled={
                !isOnline || movableSelectedFiles.length === 0 || isBatchActionBusy
              }
              title={
                !isOnline
                  ? 'Reconnect to move selected items'
                  : section === 'shared-with-me'
                    ? 'Items in Shared with me cannot be moved directly; use Add Shortcut'
                    : movableSelectedFiles.length === 0
                      ? 'Selected items do not permit moving'
                      : `Move ${movableSelectedFiles.length} selected item${movableSelectedFiles.length === 1 ? '' : 's'} to another folder`
              }
              onClick={() =>
                setFolderPickerState({ mode: 'move', items: movableSelectedFiles })
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {batchOperationProgress?.kind === 'move' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
              ) : (
                <FolderInput className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              )}
              <span>Move</span>
            </button>

            <button
              type="button"
              data-testid="multi-select-duplicate-btn"
              disabled={
                !isOnline ||
                duplicatableSelectedFiles.length === 0 ||
                isBatchActionBusy
              }
              title={
                !isOnline
                  ? 'Reconnect to duplicate selected files'
                  : duplicatableSelectedFiles.length === 0
                    ? duplicatePartition.skippedFolders.length > 0
                      ? 'Folders cannot be duplicated directly in Google Drive'
                      : 'Selected items do not permit duplication'
                    : duplicatePartition.skippedFolders.length > 0
                      ? `Duplicate ${duplicatableSelectedFiles.length} selected file${duplicatableSelectedFiles.length === 1 ? '' : 's'} (${duplicatePartition.skippedFolders.length} folder${duplicatePartition.skippedFolders.length === 1 ? '' : 's'} skipped)`
                      : `Duplicate ${duplicatableSelectedFiles.length} selected file${duplicatableSelectedFiles.length === 1 ? '' : 's'}`
              }
              onClick={() => handleRequestBatchDuplicate(selectedFiles)}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {batchOperationProgress?.kind === 'duplicate' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
              ) : (
                <CopyPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              )}
              <span>
                Duplicate
                {duplicatableSelectedFiles.length > 0 &&
                  duplicatableSelectedFiles.length < selectedFiles.length && (
                    <span className="ml-1 font-mono tabular-nums">
                      ({duplicatableSelectedFiles.length})
                    </span>
                  )}
              </span>
            </button>

            <button
              type="button"
              data-testid="multi-select-star-btn"
              disabled={isBatchActionBusy}
              title={
                !isOnline
                  ? `${batchStarAction.label} ${selectedFiles.length} selected items offline (syncs on reconnect)`
                  : batchStarAction.nextStarred
                    ? `Star ${batchStarAction.targets.length} selected item${batchStarAction.targets.length === 1 ? '' : 's'}`
                    : `Remove star from ${selectedFiles.length} selected items`
              }
              onClick={() => void handleBatchToggleStar(selectedFiles)}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-amber-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {batchStarring ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500 shrink-0" />
              ) : (
                <Star
                  className="h-3.5 w-3.5 text-amber-500 shrink-0"
                  fill={batchStarAction.nextStarred ? 'none' : 'currentColor'}
                />
              )}
              <span>{batchStarAction.label}</span>
            </button>

            <button
              type="button"
              data-testid="multi-select-rename-btn"
              disabled={!isOnline || renamableSelectedFiles.length === 0 || isBatchActionBusy}
              title={
                !isOnline
                  ? 'Reconnect to rename selected items'
                  : renamableSelectedFiles.length === 0
                    ? 'Selected items do not permit renaming'
                    : `Batch rename ${renamableSelectedFiles.length} selected items`
              }
              onClick={() => setShowBatchRenameModal(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100 hover:bg-blue-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Edit3 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Rename</span>
            </button>

            <span
              aria-hidden="true"
              className="mx-0.5 hidden h-4 w-px bg-blue-200 dark:bg-blue-800 sm:inline-block"
            />

            {selectedMediaFiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onAddFilesToMediaBank(selectedMediaFiles);
                  setSelectedIds(new Set());
                  setBatchSelectMode(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                Add {selectedMediaFiles.length} to Media Bank
              </button>
            )}
            <button
              type="button"
              onClick={() => setShareModalFiles(selectedFiles)}
              title="Manage Google Drive sharing & permissions"
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              Share ({selectedFiles.length})
            </button>
            <button
              type="button"
              disabled={!isOnline}
              title={isOnline ? 'Create Drive shortcut' : 'Reconnect to create shortcuts'}
              onClick={() =>
                setFolderPickerState({ mode: 'shortcut', items: selectedFiles })
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              Add Shortcut to Drive
            </button>
            {onOpenDriveTransfer && (
              <button
                type="button"
                disabled={!isOnline}
                title={
                  isOnline
                    ? 'Copy or move selected items to same or other Google Drive accounts'
                    : 'Reconnect to transfer items'
                }
                onClick={() => onOpenDriveTransfer(selectedFiles)}
                className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <ArrowLeftRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                Transfer ({selectedFiles.length})
              </button>
            )}
            <button
              type="button"
              data-testid="multi-select-delete-btn"
              disabled={
                !isOnline ||
                trashableSelectedFiles.length === 0 ||
                isBatchActionBusy
              }
              title={
                !isOnline
                  ? 'Reconnect to delete files'
                  : trashableSelectedFiles.length === 0
                    ? 'Selected items do not permit moving to Trash'
                    : 'Move selected items to Trash in a single batch (Delete)'
              }
              onClick={() => handleRequestBatchDelete(selectedFiles, 'trash')}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              Delete Selected ({trashableSelectedFiles.length})
            </button>
            {permanentlyDeletableSelectedFiles.length > 0 && (
              <button
                type="button"
                data-testid="multi-select-delete-forever-btn"
                disabled={!isOnline || isBatchActionBusy}
                title={
                  isOnline
                    ? 'Permanently delete selected items simultaneously'
                    : 'Reconnect to delete files'
                }
                onClick={() => handleRequestBatchDelete(selectedFiles, 'permanent')}
                className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" />
                Delete Forever ({permanentlyDeletableSelectedFiles.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setBatchSelectMode(false);
                setSelectedIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
              {batchSelectMode ? 'Exit Batch Select' : 'Clear'}
            </button>
          </div>
        </div>
      ) : (batchSelectMode || selectedIds.size > 0) ? (
        <div
          role="region"
          aria-label="Batch selection actions"
          className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80 px-6 py-2.5"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-xs font-semibold tabular-nums text-slate-800 dark:text-slate-200">
              {selectedIds.size > 0
                ? '1 item selected — select another item for bulk Apply Labels, Move, Duplicate, Star, and Rename'
                : 'Batch Select Mode — click rows or cards to select files (Shift+click for range)'}
            </span>
            {filteredAndSortedFiles.length > 0 && (
              <button
                type="button"
                onClick={toggleSelectAll}
                className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                {selectedIds.size === filteredAndSortedFiles.length
                  ? 'Clear All'
                  : `Select All (${filteredAndSortedFiles.length})`}
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {selectedMediaFiles.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  onAddFilesToMediaBank(selectedMediaFiles);
                  setSelectedIds(new Set());
                  setBatchSelectMode(false);
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap shrink-0"
              >
                <Layers className="h-3.5 w-3.5 shrink-0" />
                Add {selectedMediaFiles.length} to Media Bank
              </button>
            )}
            {selectedFiles.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onOpenTagFolders(selectedFiles)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Tag className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  Apply Labels (1)
                </button>
                {movableSelectedFiles.length > 0 && (
                  <button
                    type="button"
                    disabled={!isOnline || isBatchActionBusy}
                    onClick={() =>
                      setFolderPickerState({ mode: 'move', items: movableSelectedFiles })
                    }
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <FolderInput className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    Move
                  </button>
                )}
                {duplicatableSelectedFiles.length > 0 && (
                  <button
                    type="button"
                    disabled={!isOnline || isBatchActionBusy}
                    onClick={() => handleRequestBatchDuplicate(selectedFiles)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <CopyPlus className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    Duplicate
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShareModalFiles(selectedFiles)}
                  title="Manage Google Drive sharing & permissions"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  Share (1)
                </button>
                {onOpenDriveTransfer && (
                  <button
                    type="button"
                    disabled={!isOnline}
                    title={
                      isOnline
                        ? 'Copy or move selected item to same or other Google Drive accounts'
                        : 'Reconnect to transfer items'
                    }
                    onClick={() => onOpenDriveTransfer(selectedFiles)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <ArrowLeftRight className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    Transfer (1)
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              disabled={!isOnline || trashableSelectedFiles.length === 0 || isBatchActionBusy}
              title={
                !isOnline
                  ? 'Reconnect to delete files'
                  : selectedFiles.length === 0
                    ? 'Select one or more items to delete'
                    : trashableSelectedFiles.length === 0
                      ? 'Selected item does not permit moving to Trash'
                      : 'Move selected item to Trash'
              }
              onClick={() => handleRequestBatchDelete(selectedFiles, 'trash')}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0" />
              {selectedFiles.length > 0
                ? `Delete Selected (${trashableSelectedFiles.length})`
                : 'Delete Selected'}
            </button>
            <button
              type="button"
              onClick={() => {
                setBatchSelectMode(false);
                setSelectedIds(new Set());
              }}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0"
            >
              <X className="h-3.5 w-3.5 shrink-0" />
              {batchSelectMode ? 'Exit Batch Select' : 'Clear'}
            </button>
          </div>
        </div>
      ) : null}

      {/* Live Bulk Delete Progress Banner */}
      {batchDeleteProgress && (() => {
        const deletePct =
          batchDeleteProgress.total > 0
            ? Math.round(
                (batchDeleteProgress.completed / batchDeleteProgress.total) * 100
              )
            : 0;
        return (
          <div
            role="status"
            aria-live="polite"
            data-testid="batch-delete-progress"
            className="mx-6 mt-4 rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50/80 dark:bg-red-950/40 px-4 py-3 text-xs text-red-900 dark:text-red-200"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2 font-medium">
                <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-red-600 dark:text-red-400" />
                <span className="truncate">
                  {batchDeleteProgress.mode === 'permanent'
                    ? `Bulk deleting ${batchDeleteProgress.total} item${batchDeleteProgress.total === 1 ? '' : 's'} permanently...`
                    : `Bulk deleting ${batchDeleteProgress.total} item${batchDeleteProgress.total === 1 ? '' : 's'} (moving to Trash)...`}
                </span>
              </div>
              <div className="flex items-center gap-2 font-mono font-semibold tabular-nums text-red-700 dark:text-red-300 shrink-0">
                <span>
                  {batchDeleteProgress.completed}/{batchDeleteProgress.total}
                </span>
                <span className="text-[11px] text-red-600/80 dark:text-red-400/80">
                  ({deletePct}%)
                </span>
                {batchDeleteProgress.failedCount > 0 && (
                  <span className="text-[11px] text-amber-700 dark:text-amber-300">
                    · {batchDeleteProgress.failedCount} failed
                  </span>
                )}
              </div>
            </div>
            <div
              role="progressbar"
              aria-label="Bulk delete progress"
              aria-valuemin={0}
              aria-valuemax={batchDeleteProgress.total}
              aria-valuenow={batchDeleteProgress.completed}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-red-100 dark:bg-red-900/50"
            >
              <div
                className="h-full bg-red-600 transition-all duration-150"
                style={{ width: `${deletePct}%` }}
              />
            </div>
          </div>
        );
      })()}

      {/* Live Batch Duplicate / Move Progress Banner */}
      {batchOperationProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="batch-operation-progress"
          className="mx-6 mt-4 rounded-lg border border-blue-200 dark:border-blue-900/70 bg-blue-50/80 dark:bg-blue-950/40 px-4 py-2.5 text-xs text-blue-900 dark:text-blue-200"
        >
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 font-medium">
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0 text-blue-600 dark:text-blue-400" />
              <span>
                {batchOperationProgress.kind === 'duplicate'
                  ? `Duplicating ${batchOperationProgress.total} file${batchOperationProgress.total === 1 ? '' : 's'}...`
                  : `Moving ${batchOperationProgress.total} item${batchOperationProgress.total === 1 ? '' : 's'}${batchOperationProgress.targetName ? ` to "${batchOperationProgress.targetName}"` : ''}...`}
              </span>
            </span>
            <span className="font-mono font-semibold tabular-nums text-blue-700 dark:text-blue-300">
              {batchOperationProgress.completed}/{batchOperationProgress.total}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-blue-900/50">
            <div
              className="h-full bg-blue-600 transition-all duration-150"
              style={{
                width: `${
                  batchOperationProgress.total > 0
                    ? Math.round(
                        (batchOperationProgress.completed /
                          batchOperationProgress.total) *
                          100
                      )
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Inline Post-Delete Batch Undo Banner */}
      {lastDeletedBatch && !batchDeleteProgress && (
        <div
          role="status"
          aria-live="polite"
          data-testid="batch-delete-undo-banner"
          className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 px-4 py-2.5 text-xs text-slate-800 dark:text-slate-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-medium tabular-nums">
              Deleted {lastDeletedBatch.items.length} item
              {lastDeletedBatch.items.length === 1 ? '' : 's'} (in Trash)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="batch-delete-undo-btn"
              disabled={!isOnline || restoringBatch}
              onClick={() => void handleUndoLastBatchDelete()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {restoringBatch ? (
                <Loader2 className="h-3 w-3 animate-spin shrink-0" />
              ) : (
                <RotateCcw className="h-3 w-3 shrink-0" />
              )}
              <span>{restoringBatch ? 'Restoring...' : 'Undo'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLastDeletedBatch(null)}
              aria-label="Dismiss batch delete notice"
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Inline Post-Rename Batch Undo Banner */}
      {lastRenamedBatch && !showBatchRenameModal && (
        <div
          role="status"
          aria-live="polite"
          data-testid="batch-rename-undo-banner"
          className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/80 px-4 py-2.5 text-xs text-slate-800 dark:text-slate-200"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-medium tabular-nums">
              Renamed {lastRenamedBatch.records.length} item
              {lastRenamedBatch.records.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="batch-rename-undo-btn"
              disabled={!isOnline || undoingRenameBatch}
              onClick={() => void handleUndoLastBatchRename()}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {undoingRenameBatch ? (
                <Loader2 className="h-3 w-3 animate-spin shrink-0" />
              ) : (
                <RotateCcw className="h-3 w-3 shrink-0" />
              )}
              <span>{undoingRenameBatch ? 'Reverting...' : 'Undo Rename'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLastRenamedBatch(null)}
              aria-label="Dismiss batch rename notice"
              className="rounded p-1 text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Offline Cache Snapshot Notice */}
      {cacheNotice?.fromCache && (
        <div className="mx-6 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200">
          <span className="flex items-center gap-2 font-medium">
            <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>
              {cacheNotice.missingOffline
                ? 'Offline — this folder has not been cached in IndexedDB yet.'
                : 'Offline — showing cached Drive folder structure and existing labels.'}
            </span>
          </span>
          {cacheNotice.cachedAt && (
            <span className="font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
              Cached {formatRelativeDate(new Date(cacheNotice.cachedAt).toISOString())}
            </span>
          )}
        </div>
      )}

      {/* Error Notice */}
      {error && (
        <div className="mx-6 mt-4 flex items-center justify-between rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/50 px-4 py-3 text-xs text-red-700 dark:text-red-300">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-semibold underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Batch Folder Preparation Indicator */}
      {preparingBatchDrop && (
        <div
          data-testid="batch-drop-preparing"
          className="mx-6 mt-4 flex items-center gap-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-4 py-2.5 text-xs font-medium text-blue-800 dark:text-blue-200"
        >
          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400 shrink-0" />
          <span>Creating Drive subfolders and queueing individual file uploads…</span>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        {section === 'shared-drives' && currentCrumb?.id === 'shared-drives-root' ? (
          loading && sharedDrives.length === 0 ? (
            <div className="flex h-64 items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading Shared Drives...
            </div>
          ) : sharedDrives.length === 0 ? (
            <div className="flex h-64 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
              <Users className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                {cacheNotice?.missingOffline
                  ? 'No Shared Drives cached offline'
                  : 'No Shared Drives found'}
              </p>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
                {cacheNotice?.missingOffline
                  ? 'Visit Shared Drives while connected so your team drive list is cached in IndexedDB.'
                  : 'Google Workspace Shared Drives you belong to will appear here. Check "Shared with me" in the sidebar for folders shared individually.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {sharedDrives.map((drive) => (
                <button
                  key={drive.id}
                  type="button"
                  onClick={() => handleOpenSharedDrive(drive)}
                  className="flex items-center gap-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 text-left transition-colors hover:border-blue-300 dark:hover:border-blue-500/60 hover:bg-slate-50/70 dark:hover:bg-slate-800/70"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-blue-600 dark:text-blue-400">
                    <HardDrive className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {drive.name}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">Shared Team Drive</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
                </button>
              ))}
            </div>
          )
        ) : loading && files.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="flex h-11 items-center gap-4 px-4 animate-pulse">
                <div className="h-4 w-4 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3.5 w-56 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="ml-auto h-3.5 w-24 rounded bg-slate-100 dark:bg-slate-800" />
              </div>
            ))}
          </div>
        ) : filteredAndSortedFiles.length === 0 ? (
          <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center">
            {cacheNotice?.missingOffline ? (
              <WifiOff className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
            ) : (
              <Folder className="mb-3 h-8 w-8 text-slate-300 dark:text-slate-600" />
            )}
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {cacheNotice?.missingOffline
                ? 'Folder not cached for offline view'
                : 'No items match this view'}
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-slate-400">
              {cacheNotice?.missingOffline
                ? 'Open this folder while online to store its contents in IndexedDB for offline access.'
                : searchQuery || categoryFilter !== 'all' || labelFilter !== 'all'
                  ? 'Try clearing your search, category, or label filter.'
                  : 'Upload files, create a subfolder, or drag & drop files and folders here.'}
            </p>
            {cacheNotice?.missingOffline && breadcrumbs.length > 1 ? (
              <button
                type="button"
                onClick={() => handleBreadcrumbClick(breadcrumbs.length - 2)}
                className="mt-4 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Back to {breadcrumbs[breadcrumbs.length - 2].name}
              </button>
            ) : isOnline ? (
              <button
                type="button"
                onClick={() =>
                  onOpenUploadForFolder(
                    canOrganizeCurrentFolder && currentCrumb
                      ? { id: currentCrumb.id, name: currentCrumb.name }
                      : { id: 'root', name: 'My Drive' }
                  )
                }
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Files
              </button>
            ) : null}
          </div>
        ) : viewMode === 'table' ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/70 text-xs font-semibold text-slate-600 dark:text-slate-300">
                  <th className="w-10 px-4 py-2.5">
                    <input
                      ref={selectAllCheckboxRef}
                      type="checkbox"
                      checked={
                        filteredAndSortedFiles.length > 0 &&
                        selectedIds.size === filteredAndSortedFiles.length
                      }
                      onChange={toggleSelectAll}
                      aria-label="Select all items"
                      className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
                    />
                  </th>
                  <th className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSortColumn('name')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      Name
                      {sortField === 'name' &&
                        (sortDirection === 'asc' ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowDown className="h-3 w-3" />
                        ))}
                    </button>
                  </th>
                  <th className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSortColumn('owner')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      {section === 'shared-with-me' ? 'Shared By' : 'Owner'}
                      {sortField === 'owner' &&
                        (sortDirection === 'asc' ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowDown className="h-3 w-3" />
                        ))}
                    </button>
                  </th>
                  <th className="px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => toggleSortColumn('modifiedTime')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      Modified
                      {sortField === 'modifiedTime' &&
                        (sortDirection === 'asc' ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowDown className="h-3 w-3" />
                        ))}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleSortColumn('size')}
                      className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                    >
                      Size
                      {sortField === 'size' &&
                        (sortDirection === 'asc' ? (
                          <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowDown className="h-3 w-3" />
                        ))}
                    </button>
                  </th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredAndSortedFiles.map((file) => {
                  const folderFlag = isFolder(file);
                  const shortcutFlag = isShortcut(file);
                  const effectiveMime = getEffectiveMimeType(file);
                  const mediaKind = getMediaKind(effectiveMime);
                  const inMediaBank = mediaBankIds.has(getEffectiveFileId(file));
                  const assignedLabels = getFolderLabelIds(getEffectiveFileId(file))
                    .map((id) => folderLabelMap.get(id))
                    .filter((l): l is FolderLabel => Boolean(l));
                  const ownerName =
                    file.sharingUser?.displayName ||
                    file.owners?.[0]?.displayName ||
                    (file.driveId ? 'Shared Drive' : 'You');
                  const canEdit = file.capabilities?.canEdit !== false;

                  const canDropIntoFolder =
                    folderFlag && isOnline && file.capabilities?.canAddChildren !== false;
                  const folderTargetId = getEffectiveFileId(file);
                  const isFolderDropActive =
                    isDraggingFiles &&
                    canDropIntoFolder &&
                    dragTargetFolder?.id === folderTargetId;

                  return (
                    <tr
                      key={file.id}
                      data-folder-drop-id={canDropIntoFolder ? folderTargetId : undefined}
                      onContextMenu={(e) => openItemContextMenu(e, file)}
                      onDragEnter={(e) => {
                        if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                        e.preventDefault();
                        setDragTargetFolder({ id: folderTargetId, name: file.name });
                      }}
                      onDragOver={(e) => {
                        if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        if (dragTargetFolder?.id !== folderTargetId) {
                          setDragTargetFolder({ id: folderTargetId, name: file.name });
                        }
                      }}
                      onDragLeave={(e) => {
                        if (!canDropIntoFolder) return;
                        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                        setDragTargetFolder((prev) =>
                          prev?.id === folderTargetId ? null : prev
                        );
                      }}
                      onDrop={(e) => {
                        if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                        void handleDropFiles(e, {
                          id: folderTargetId,
                          name: file.name,
                        });
                      }}
                      onClick={(e) => {
                        if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                          if (e.shiftKey) e.preventDefault();
                          toggleSelectOne(file.id, e.shiftKey);
                        }
                      }}
                      className={`group h-11 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                        batchSelectMode ? 'cursor-pointer' : ''
                      } ${
                        batchDeleteProgress?.deletingIds.has(file.id)
                          ? 'opacity-50 pointer-events-none'
                          : ''
                      } ${
                        isFolderDropActive
                          ? 'bg-blue-50 dark:bg-blue-950/60 ring-1 ring-inset ring-blue-500'
                          : selectedIds.has(file.id)
                            ? 'bg-blue-50/50 dark:bg-blue-950/40'
                            : ''
                      }`}
                    >
                      <td
                        className="px-4 py-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(file.id)}
                          onClick={(e) => {
                            if (e.shiftKey) {
                              e.preventDefault();
                              toggleSelectOne(file.id, true);
                            }
                          }}
                          onChange={() => toggleSelectOne(file.id, false)}
                          aria-label={`Select ${file.name}`}
                          className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
                        />
                      </td>
                      <td className="max-w-md px-3 py-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            role="img"
                            tabIndex={0}
                            aria-label={`${getFriendlyFileType(effectiveMime)} icon for ${file.name}`}
                            aria-describedby={
                              hoverPreview?.file.id === file.id
                                ? 'drive-file-preview-tooltip'
                                : undefined
                            }
                            data-testid={`file-icon-trigger-${file.id}`}
                            onMouseEnter={(e) =>
                              openIconHoverPreview(file, e.currentTarget)
                            }
                            onMouseLeave={closeIconHoverPreview}
                            onFocus={(e) =>
                              openIconHoverPreview(file, e.currentTarget)
                            }
                            onBlur={closeIconHoverPreview}
                            onClick={(e) => {
                              e.stopPropagation();
                              closeIconHoverPreview();
                              if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                                if (e.shiftKey) e.preventDefault();
                                toggleSelectOne(file.id, e.shiftKey);
                              } else {
                                handleOpenItem(file);
                              }
                            }}
                            className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent hover:border-slate-200 dark:hover:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 transition-colors"
                          >
                            {renderFileIcon(file)}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                                e.stopPropagation();
                                if (e.shiftKey) e.preventDefault();
                                toggleSelectOne(file.id, e.shiftKey);
                                return;
                              }
                              handleOpenItem(file);
                            }}
                            className="truncate text-left font-medium text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            {file.name}
                          </button>
                          {isFolderDropActive && (
                            <span className="shrink-0 text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                              Drop to upload here
                            </span>
                          )}
                          {shortcutFlag && (
                            <span className="shrink-0 text-[11px] text-slate-400 dark:text-slate-500">
                              Shortcut
                            </span>
                          )}
                          {inMediaBank && (
                            <span className="shrink-0 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                              In Media Bank
                            </span>
                          )}
                          {assignedLabels.length > 0 && (
                            <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                              {assignedLabels.map((lbl, idx) => (
                                <React.Fragment key={lbl.id}>
                                  {idx > 0 && (
                                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                      ·
                                    </span>
                                  )}
                                  <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                    <Tag
                                      className="h-2.5 w-2.5 shrink-0"
                                      style={{ color: lbl.color }}
                                      fill={lbl.color}
                                    />
                                    <span>{lbl.name}</span>
                                  </span>
                                </React.Fragment>
                              ))}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        <span>{ownerName}</span>
                        {file.shared && (
                          <span className="text-slate-400 dark:text-slate-500">
                            {' '}
                            · {canEdit ? 'Can edit' : 'View only'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatRelativeDate(file.modifiedTime || file.sharedWithMeTime)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {folderFlag ? '—' : formatBytes(file.size)}
                      </td>
                      <td
                        className="px-4 py-2 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          {folderFlag && (
                            <button
                              type="button"
                              onClick={() => handleCollectMediaFromFolder(file)}
                              disabled={collectingFolderId === file.id}
                              title="Collect media files in this folder into Media Bank"
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                            >
                              {collectingFolderId === file.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Layers className="h-3.5 w-3.5" />
                              )}
                              <span className="hidden xl:inline">Collect Media</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onOpenTagFolders([file])}
                            title={folderFlag ? 'Assign folder labels' : 'Assign file labels'}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400"
                          >
                            <Tag className="h-3.5 w-3.5" />
                          </button>
                          {mediaKind && !inMediaBank && (
                            <button
                              type="button"
                              onClick={() => onAddFilesToMediaBank([file])}
                              aria-label={`Add ${file.name} to Media Bank`}
                              title="Add to Media Bank"
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60"
                            >
                              <Layers className="h-3.5 w-3.5" />
                              <span className="hidden xl:inline">Media Bank</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() =>
                              setFolderPickerState({ mode: 'shortcut', items: [file] })
                            }
                            title={isOnline ? 'Add Shortcut to My Drive' : 'Reconnect to create shortcuts'}
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
                          >
                            <Link2 className="h-3.5 w-3.5" />
                          </button>
                          {file.capabilities?.canMoveItemWithinDrive !== false &&
                            currentCrumb?.id !== 'shared-root' && (
                              <button
                                type="button"
                                disabled={!isOnline}
                                onClick={() =>
                                  setFolderPickerState({ mode: 'move', items: [file] })
                                }
                                aria-label={`Move ${file.name}`}
                                title={isOnline ? 'Move to folder' : 'Reconnect to move items'}
                                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-40"
                              >
                                <FolderInput className="h-3.5 w-3.5" />
                              </button>
                            )}
                          {file.capabilities?.canRename !== false && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenamingFile(file);
                                setRenameDraft(file.name);
                              }}
                              aria-label={`Rename ${file.name}`}
                              title={
                                isOnline
                                  ? 'Rename'
                                  : 'Rename locally (syncs with Drive on reconnect)'
                              }
                              className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleToggleStar(file)}
                            aria-label={
                              !isOnline
                                ? `Toggle star offline for ${file.name} (syncs on reconnect)`
                                : file.starred
                                  ? `Remove star from ${file.name}`
                                  : `Star ${file.name}`
                            }
                            title={
                              !isOnline
                                ? 'Toggle star offline (syncs on reconnect)'
                                : file.starred
                                  ? 'Remove star'
                                  : 'Star item'
                            }
                            className={`rounded p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                              file.starred
                                ? 'text-amber-500'
                                : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                            }`}
                          >
                            <Star
                              className="h-3.5 w-3.5"
                              fill={file.starred ? 'currentColor' : 'none'}
                            />
                          </button>
                          {(() => {
                            const safeLink = getSafeExternalUrl(file.webViewLink);
                            if (!safeLink) return null;
                            return (
                              <a
                                href={safeLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Open in Google Drive"
                                className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            );
                          })()}
                          {file.capabilities?.canTrash !== false && (
                            <button
                              type="button"
                              disabled={!isOnline}
                              onClick={() => handleRequestBatchDelete([file], 'trash')}
                              title={isOnline ? 'Move to Trash' : 'Reconnect to move to Trash'}
                              className="rounded p-1.5 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => openItemContextMenu(e, file, e.currentTarget)}
                            aria-label={`More actions for ${file.name}`}
                            title="More actions (Share, Move, Rename)"
                            className="rounded p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                          >
                            <MoreVertical className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          /* Grid View */
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
              <label className="inline-flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={
                    filteredAndSortedFiles.length > 0 &&
                    selectedIds.size === filteredAndSortedFiles.length
                  }
                  onChange={toggleSelectAll}
                  aria-label="Select all items"
                  className="rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600 focus:ring-blue-600"
                />
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  Select all ({filteredAndSortedFiles.length})
                </span>
              </label>
              <span className="font-mono text-[11px] tabular-nums">
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected`
                  : 'Shift+click for range'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {filteredAndSortedFiles.map((file) => {
                const folderFlag = isFolder(file);
                const effectiveMime = getEffectiveMimeType(file);
                const mediaKind = getMediaKind(effectiveMime);
                const inMediaBank = mediaBankIds.has(getEffectiveFileId(file));
                const assignedLabels = getFolderLabelIds(getEffectiveFileId(file))
                  .map((id) => folderLabelMap.get(id))
                  .filter((l): l is FolderLabel => Boolean(l));
                const isSelected = selectedIds.has(file.id);
                const isDeletingRow = Boolean(batchDeleteProgress?.deletingIds.has(file.id));
                const canDropIntoFolder =
                  folderFlag && isOnline && file.capabilities?.canAddChildren !== false;
                const folderTargetId = getEffectiveFileId(file);
                const isFolderDropActive =
                  isDraggingFiles &&
                  canDropIntoFolder &&
                  dragTargetFolder?.id === folderTargetId;

                return (
                  <div
                    key={file.id}
                    data-folder-drop-id={canDropIntoFolder ? folderTargetId : undefined}
                    onContextMenu={(e) => openItemContextMenu(e, file)}
                    onDragEnter={(e) => {
                      if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                      e.preventDefault();
                      setDragTargetFolder({ id: folderTargetId, name: file.name });
                    }}
                    onDragOver={(e) => {
                      if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'copy';
                      if (dragTargetFolder?.id !== folderTargetId) {
                        setDragTargetFolder({ id: folderTargetId, name: file.name });
                      }
                    }}
                    onDragLeave={(e) => {
                      if (!canDropIntoFolder) return;
                      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                      setDragTargetFolder((prev) =>
                        prev?.id === folderTargetId ? null : prev
                      );
                    }}
                    onDrop={(e) => {
                      if (!canDropIntoFolder || !isFileDragEvent(e.dataTransfer)) return;
                      void handleDropFiles(e, {
                        id: folderTargetId,
                        name: file.name,
                      });
                    }}
                    onClick={(e) => {
                      if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                        if (e.shiftKey) e.preventDefault();
                        toggleSelectOne(file.id, e.shiftKey);
                      }
                    }}
                    className={`flex flex-col overflow-hidden rounded-xl border bg-white dark:bg-slate-900 transition-colors ${
                      batchSelectMode ? 'cursor-pointer' : ''
                    } ${isDeletingRow ? 'opacity-50 pointer-events-none' : ''} ${
                      isFolderDropActive
                        ? 'border-blue-500 ring-2 ring-blue-500/30 bg-blue-50/40 dark:bg-blue-950/50'
                        : isSelected
                          ? 'border-blue-500 ring-1 ring-blue-500 bg-blue-50/30 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                    }`}
                  >
                  <button
                    type="button"
                    data-testid={`file-grid-preview-${file.id}`}
                    aria-describedby={
                      hoverPreview?.file.id === file.id
                        ? 'drive-file-preview-tooltip'
                        : undefined
                    }
                    onMouseEnter={(e) => openIconHoverPreview(file, e.currentTarget)}
                    onMouseLeave={closeIconHoverPreview}
                    onFocus={(e) => openIconHoverPreview(file, e.currentTarget)}
                    onBlur={closeIconHoverPreview}
                    onClick={(e) => {
                      closeIconHoverPreview();
                      if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                        e.stopPropagation();
                        if (e.shiftKey) e.preventDefault();
                        toggleSelectOne(file.id, e.shiftKey);
                        return;
                      }
                      handleOpenItem(file);
                    }}
                    className="relative flex h-36 w-full items-center justify-center bg-slate-100 dark:bg-slate-800 overflow-hidden"
                  >
                    <DriveThumbnail file={file} iconSizeClass="h-9 w-9" />
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-3.5">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={(e) => {
                            if (batchSelectMode || e.shiftKey || e.metaKey || e.ctrlKey) {
                              e.stopPropagation();
                              if (e.shiftKey) e.preventDefault();
                              toggleSelectOne(file.id, e.shiftKey);
                              return;
                            }
                            handleOpenItem(file);
                          }}
                          className="truncate text-left text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          {file.name}
                        </button>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (e.shiftKey) {
                              e.preventDefault();
                              toggleSelectOne(file.id, true);
                            }
                          }}
                          onChange={() => toggleSelectOne(file.id, false)}
                          aria-label={`Select ${file.name}`}
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 dark:bg-slate-800 text-blue-600"
                        />
                      </div>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                        <span>{getFriendlyFileType(effectiveMime)}</span>
                        {!folderFlag && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{formatBytes(file.size)}</span>
                          </>
                        )}
                      </p>
                      {assignedLabels.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                          {assignedLabels.map((lbl, idx) => (
                            <React.Fragment key={lbl.id}>
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                                  ·
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                                <Tag
                                  className="h-2.5 w-2.5 shrink-0"
                                  style={{ color: lbl.color }}
                                  fill={lbl.color}
                                />
                                <span>{lbl.name}</span>
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </div>

                    <div
                      className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-2.5 text-xs"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {folderFlag ? (
                        <button
                          type="button"
                          onClick={() => handleCollectMediaFromFolder(file)}
                          className="font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
                        >
                          {collectingFolderId === file.id ? 'Scanning...' : 'Collect Media'}
                        </button>
                      ) : mediaKind ? (
                        <button
                          type="button"
                          onClick={() => onAddFilesToMediaBank([file])}
                          disabled={inMediaBank}
                          className="font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 disabled:text-slate-400 dark:disabled:text-slate-500"
                        >
                          {inMediaBank ? 'In Media Bank' : 'Add to Media Bank'}
                        </button>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-500">
                          {formatRelativeDate(file.modifiedTime)}
                        </span>
                      )}

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenTagFolders([file])}
                          title={folderFlag ? 'Assign folder labels' : 'Assign file labels'}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400"
                        >
                          <Tag className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleStar(file)}
                          aria-label={
                            !isOnline
                              ? `Toggle star offline for ${file.name} (syncs on reconnect)`
                              : file.starred
                                ? `Remove star from ${file.name}`
                                : `Star ${file.name}`
                          }
                          title={
                            !isOnline
                              ? 'Toggle star offline (syncs on reconnect)'
                              : file.starred
                                ? 'Remove star'
                                : 'Star item'
                          }
                          className={`rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800 ${
                            file.starred
                              ? 'text-amber-500'
                              : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                          }`}
                        >
                          <Star
                            className="h-3.5 w-3.5"
                            fill={file.starred ? 'currentColor' : 'none'}
                          />
                        </button>
                        <button
                          type="button"
                          disabled={!isOnline}
                          onClick={() =>
                            setFolderPickerState({ mode: 'shortcut', items: [file] })
                          }
                          title={isOnline ? 'Add Shortcut to Drive' : 'Reconnect to create shortcuts'}
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200 disabled:opacity-40"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                        </button>
                        {file.capabilities?.canTrash !== false && (
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => handleRequestBatchDelete([file], 'trash')}
                            title={isOnline ? 'Move to Trash' : 'Reconnect to move to Trash'}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => openItemContextMenu(e, file, e.currentTarget)}
                          aria-label={`More actions for ${file.name}`}
                          title="More actions (Share, Move, Rename)"
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                        >
                          <MoreVertical className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            </div>
          </div>
        )}
      </div>

      {/* Floating Right-Click Context Menu */}
      {contextMenu && (
        <div
          role="menu"
          aria-label="File context menu"
          style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
          className="fixed z-50 w-56 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1.5 shadow-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="border-b border-slate-100 dark:border-slate-800 px-3 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 truncate">
            {contextMenu.targets.length > 1
              ? `${contextMenu.targets.length} selected items`
              : contextMenu.file.name}
          </div>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targets = contextMenu.targets;
              setContextMenu(null);
              setShareModalFiles(targets);
            }}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/60 hover:text-blue-700 dark:hover:text-blue-300"
          >
            <span className="inline-flex items-center gap-2.5">
              <Share2 className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Share</span>
            </span>
            {contextMenu.targets.length > 1 && (
              <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                {contextMenu.targets.length} items
              </span>
            )}
          </button>

          {contextMenu.targets.length === 1 && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.file;
                setContextMenu(null);
                handleOpenItem(target);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ExternalLink className="h-3.5 w-3.5 text-slate-400" />
              <span>
                {isFolder(contextMenu.file)
                  ? 'Open Folder'
                  : getMediaKind(getEffectiveMimeType(contextMenu.file))
                    ? 'Preview Media'
                    : 'Open in Drive'}
              </span>
            </button>
          )}

          {contextMenu.targets.some(
            (f) => getMediaKind(getEffectiveMimeType(f)) !== null
          ) && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const mediaItems = contextMenu.targets.filter(
                  (f) => getMediaKind(getEffectiveMimeType(f)) !== null
                );
                setContextMenu(null);
                if (mediaItems.length > 0) {
                  onAddFilesToMediaBank(mediaItems);
                }
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              <span>Add to Media Bank</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const targets = contextMenu.targets;
              setContextMenu(null);
              onOpenTagFolders(targets);
            }}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <span className="inline-flex items-center gap-2.5">
              <Tag className="h-3.5 w-3.5 text-slate-400" />
              <span>Assign Labels</span>
            </span>
            {contextMenu.targets.length > 1 && (
              <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                {contextMenu.targets.length} items
              </span>
            )}
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={!isOnline}
            onClick={() => {
              const targets = contextMenu.targets;
              setContextMenu(null);
              setFolderPickerState({ mode: 'shortcut', items: targets });
            }}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            <Link2 className="h-3.5 w-3.5 text-slate-400" />
            <span>Add Shortcut to Drive</span>
          </button>

          {section !== 'shared-with-me' &&
            contextMenu.targets.every(
              (f) => f.capabilities?.canMoveItemWithinDrive !== false
            ) && (
              <button
                type="button"
                role="menuitem"
                disabled={!isOnline}
                onClick={() => {
                  const targets = contextMenu.targets;
                  setContextMenu(null);
                  setFolderPickerState({ mode: 'move', items: targets });
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <FolderInput className="h-3.5 w-3.5 text-slate-400" />
                <span>Move to Folder</span>
              </button>
            )}

          {(() => {
            const { duplicatable } = partitionDuplicatableFiles(contextMenu.targets);
            if (duplicatable.length === 0) return null;
            return (
              <button
                type="button"
                role="menuitem"
                disabled={!isOnline}
                onClick={() => {
                  const targets = contextMenu.targets;
                  setContextMenu(null);
                  handleRequestBatchDuplicate(targets);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2.5">
                  <CopyPlus className="h-3.5 w-3.5 text-slate-400" />
                  <span>Duplicate</span>
                </span>
                {duplicatable.length > 1 && (
                  <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                    {duplicatable.length} files
                  </span>
                )}
              </button>
            );
          })()}

          {contextMenu.targets.length === 1 &&
            contextMenu.file.capabilities?.canRename !== false && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.file;
                  setContextMenu(null);
                  setRenamingFile(target);
                  setRenameDraft(target.name);
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Edit3 className="h-3.5 w-3.5 text-slate-400" />
                <span>Rename</span>
              </button>
            )}

          {contextMenu.targets.length > 1 &&
            contextMenu.targets.some((f) => f.capabilities?.canRename !== false) && (
              <button
                type="button"
                role="menuitem"
                disabled={!isOnline}
                onClick={() => {
                  setContextMenu(null);
                  setShowBatchRenameModal(true);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Edit3 className="h-3.5 w-3.5 text-slate-400" />
                  <span>Rename</span>
                </span>
                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  {contextMenu.targets.length} items
                </span>
              </button>
            )}

          {contextMenu.targets.length === 1 ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.file;
                setContextMenu(null);
                void handleToggleStar(target);
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Star
                className="h-3.5 w-3.5 text-amber-500"
                fill={contextMenu.file.starred ? 'currentColor' : 'none'}
              />
              <span>{contextMenu.file.starred ? 'Remove Star' : 'Star Item'}</span>
            </button>
          ) : (() => {
            const menuStarAction = resolveBatchStarAction(contextMenu.targets);
            return (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targets = contextMenu.targets;
                  setContextMenu(null);
                  void handleBatchToggleStar(targets);
                }}
                className="flex w-full items-center justify-between px-3 py-2 text-left text-xs text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span className="inline-flex items-center gap-2.5">
                  <Star
                    className="h-3.5 w-3.5 text-amber-500"
                    fill={menuStarAction.nextStarred ? 'none' : 'currentColor'}
                  />
                  <span>{menuStarAction.label}</span>
                </span>
                <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                  {contextMenu.targets.length} items
                </span>
              </button>
            );
          })()}

          {contextMenu.targets.some((f) => f.capabilities?.canTrash !== false) && (
            <div className="mt-1 border-t border-slate-100 dark:border-slate-800 pt-1">
              <button
                type="button"
                role="menuitem"
                disabled={!isOnline}
                onClick={() => {
                  const targets = contextMenu.targets;
                  setContextMenu(null);
                  handleRequestBatchDelete(targets, 'trash');
                }}
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Move to Trash</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Modals (lazy-loaded on demand) */}
      {shareModalFiles && shareModalFiles.length > 0 && (
        <Suspense fallback={null}>
          <ShareModal
            isOpen={true}
            files={shareModalFiles}
            isOnline={isOnline}
            onClose={() => setShareModalFiles(null)}
            onSharedStateChanged={(fileId, isShared) => {
              setFiles((prev) =>
                prev.map((f) => {
                  if (f.id !== fileId) return f;
                  const next = { ...f, shared: isShared };
                  void patchCachedItem(userCacheKey, next);
                  return next;
                })
              );
            }}
            onLogActivity={onLogActivity}
            onSessionExpired={onSessionExpired}
          />
        </Suspense>
      )}

      {Boolean(folderPickerState) && (
        <Suspense fallback={null}>
          <FolderPickerModal
            isOpen={true}
            userCacheKey={userCacheKey}
            isOnline={isOnline}
            title={
              folderPickerState?.mode === 'move'
                ? 'Move Items to Folder'
                : 'Add Shortcut to My Drive'
            }
            confirmLabel={
              folderPickerState?.mode === 'move' ? 'Move Here' : 'Create Shortcut Here'
            }
            onClose={() => setFolderPickerState(null)}
            onSelect={handleFolderPickerSelected}
          />
        </Suspense>
      )}

      {canOrganizeCurrentFolder && currentCrumb && showOrganizeModal && (
        <Suspense fallback={null}>
          <SmartOrganizeModal
            isOpen={showOrganizeModal}
            folderId={currentCrumb.id}
            folderName={currentCrumb.name}
            files={files}
            onClose={() => setShowOrganizeModal(false)}
            onCompleted={loadCurrentView}
            onLogActivity={onLogActivity}
          />
        </Suspense>
      )}

      {showBatchRenameModal && (
        <Suspense fallback={null}>
          <BatchRenameModal
            isOpen={showBatchRenameModal}
            files={selectedFiles}
            existingSiblings={files}
            title="Batch Rename Selected Items"
            onClose={() => setShowBatchRenameModal(false)}
            onRenamed={handleBatchRenamed}
            onLogError={(file, msg) =>
              onLogActivity?.({
                action: 'rename',
                itemName: file.name,
                folderName: currentCrumb?.name,
                fileId: file.id,
                details: msg,
                status: 'error',
              })
            }
            onSessionExpired={onSessionExpired}
          />
        </Suspense>
      )}

      {previewFile && (
        <Suspense fallback={null}>
          <MediaPreviewModal
            file={previewFile}
            onClose={() => setPreviewFile(null)}
            onAddToMediaBank={(f) => onAddFilesToMediaBank([f])}
          />
        </Suspense>
      )}

      {/* Expanded Hover Preview Tooltip */}
      {hoverPreview && (
        <DriveFileHoverTooltip
          file={hoverPreview.file}
          top={hoverPreview.top}
          left={hoverPreview.left}
          probedDims={probeDimsByFileId[getEffectiveFileId(hoverPreview.file)]}
          imgError={tooltipImgErrorId === hoverPreview.file.id}
          onImageError={(fileId) => setTooltipImgErrorId(fileId)}
          onImageDimensionsProbed={(effectiveId, dims) =>
            setProbeDimsByFileId((prev) => ({
              ...prev,
              [effectiveId]: dims,
            }))
          }
        />
      )}

      {/* Batch Drag-and-Drop Visual Overlay */}
      {isDraggingFiles && (
        <DriveDropOverlay
          isOnline={isOnline}
          destinationName={activeDropDestination.name}
        />
      )}
    </div>
  );
};
