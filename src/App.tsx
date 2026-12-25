import React, { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  ArrowLeftRight,
  Bookmark,
  Clapperboard,
  Command,
  Files,
  FolderHeart,
  Gauge,
  HardDrive,
  History,
  Keyboard,
  Layers,
  LogOut,
  Settings,
  Star,
  Tag,
  Trash2,
  Upload,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ActivityLogEntry,
  DriveFile,
  DriveSection,
  DriveStorageQuota,
  FileCategoryFilter,
  FolderLabel,
  LogActivityInput,
  PendingConfirmation,
  TaggedFolderEntry,
  ToastItem,
  UploadTask,
} from './types/drive';
import { getAccessToken, googleSignIn, initAuth, logout } from './lib/auth';
import {
  DriveAccessMode,
  loadDriveAccessMode,
  openGoogleDrivePicker,
  saveDriveAccessMode,
} from './lib/driveAccessMode';
import {
  createFolder,
  fetchCloudSyncSnapshot,
  getStorageBreakdown,
  getStorageQuota,
  listDriveFiles,
  listSharedDrives,
  renameFile,
  resumableUploadWithSpeedControl,
  revokeCachedMediaUrls,
  saveCloudSyncSnapshot,
  toggleStarFile,
} from './lib/driveApi';
import {
  StorageCategoryBreakdown,
  StorageVisualizationSliceId,
} from './lib/storageBreakdown';
import {
  FOLDER_MIME,
  formatBytes,
  formatSpeed,
  getEffectiveFileId,
  getEffectiveMimeType,
  getMediaKind,
} from './lib/format';
import { escapeDriveQueryLiteral } from './lib/globalSearchFilters';
import {
  FolderTagStoreState,
  LABEL_COLOR_PALETTE,
  loadFolderTagStore,
  saveFolderTagStore,
} from './lib/folderTags';
import {
  analyzeMediaWithGemini,
  buildAnalyzeMediaRequest,
  DEFAULT_AI_BATCH_CONCURRENCY,
  dismissSuggestedLabelFromAnalysis,
  extractMediaInlineSample,
  loadAutoAnalyzeMedia,
  loadMediaAiStore,
  MediaAiBatchProgress,
  MediaAiStoreState,
  removeAiTagFromAnalysis,
  runConcurrentBatch,
  saveAutoAnalyzeMedia,
  saveMediaAiStore,
  upsertMediaAiAnalysis,
} from './lib/mediaAiTags';
import {
  createActivityEntry,
  loadActivityLog,
  saveActivityLog,
} from './lib/activityLog';
import {
  DroppedUploadItem,
  ensureDriveFolderHierarchy,
  inferFolderUploadBatchMeta,
  ResolvedBatchUploadItem,
  summarizeBatchUploadDrop,
} from './lib/batchUploadDrop';
import {
  getDriveCacheStats,
  getTagSnapshotCache,
  indexFoldersCache,
  isNetworkOfflineError,
  saveTagSnapshotCache,
  syncDriveHierarchy,
} from './lib/driveCache';
import {
  executeOfflineMetadataSync,
  isOfflineMetadataDirty,
  loadOfflineSyncQueue,
  setOfflineMetadataDirty,
} from './lib/offlineSync';
import {
  buildUploadFingerprint,
  findMatchingUploadSession,
  loadPendingUploadSessions,
  PendingUploadSession,
  removePendingUploadSession,
  upsertPendingUploadSession,
} from './lib/uploadRecovery';
import {
  appendUploadSpeedSample,
  computeAggregateUploadSpeed,
  UploadSpeedSample,
} from './lib/uploadSpeedHistory';
import { buildCloudSyncPayload, mergeCloudSyncPayloads } from './lib/cloudSync';
import {
  MAIN_TAB_SHORTCUTS,
  MediaBankShortcutAction,
  resolveWorkspaceShortcut,
  VideoStudioShortcutAction,
} from './lib/keyboardShortcuts';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { ConfirmationModal } from './components/ConfirmationModal';
import { DriveBrowser } from './components/DriveBrowser';
import { GlobalSearchBar } from './components/GlobalSearchBar';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  cancelRenderJobInQueue,
  clearFinishedRenderJobs,
  createRenderQueueJob,
  enqueueRenderJob,
  executeRenderQueueJob,
  getNextQueuedRenderJob,
  moveQueuedRenderJob,
  removeRenderJob,
  RenderJobSnapshot,
  RenderQueueJob,
  requeueRenderJob,
  retryAllFailedRenderJobs,
  updateRenderJob,
} from './lib/renderQueue';
import { ExportCancelledError } from './lib/mp4Export';
import {
  buildVideoRenderCompleteToast,
  buildVideoRenderFailedToast,
  triggerRenderedVideoDownload,
} from './lib/videoRenderToast';
import {
  appendVideoExportLogEntry,
  clearVideoExportLog,
  createFailedVideoExportInputFromRenderJob,
  createVideoExportInputFromRenderJob,
  loadVideoExportLog,
  mergeVideoExportLogs,
  RecordVideoExportInput,
  removeVideoExportLogEntry,
  saveVideoExportLog,
  updateVideoExportLogEntryNote,
  VideoExportLogEntry,
} from './lib/videoExportLog';
import {
  addSavedDriveSearch,
  BUILT_IN_SMART_SEARCHES,
  loadSavedDriveSearches,
  removeSavedDriveSearch,
  SavedDriveSearch,
  saveSavedDriveSearches,
} from './lib/savedSearches';
import { RoughCutPlan } from './lib/geminiRoughCut';
import { loadStudioProjects, saveStudioProjects } from './lib/studioProjects';
import {
  AutoTagRule,
  evaluateAutoTagRules,
  loadAutoTagRules,
  saveAutoTagRules,
} from './lib/autoTagRules';
import type { CommandPaletteAction } from './components/CommandPaletteModal';

const MediaBankView = lazy(() =>
  import('./components/MediaBankView').then((m) => ({ default: m.MediaBankView }))
);
const VideoStudioView = lazy(() =>
  import('./components/VideoStudioView').then((m) => ({ default: m.VideoStudioView }))
);
const LabeledFoldersView = lazy(() =>
  import('./components/LabeledFoldersView').then((m) => ({ default: m.LabeledFoldersView }))
);
const ActivityLogView = lazy(() =>
  import('./components/ActivityLogView').then((m) => ({ default: m.ActivityLogView }))
);
const TrashView = lazy(() =>
  import('./components/TrashView').then((m) => ({ default: m.TrashView }))
);
const DriveTransferView = lazy(() =>
  import('./components/DriveTransferView').then((m) => ({ default: m.DriveTransferView }))
);
const UploadManagerPanel = lazy(() =>
  import('./components/UploadManagerPanel').then((m) => ({ default: m.UploadManagerPanel }))
);
const StorageQuotaMonitor = lazy(() =>
  import('./components/StorageQuotaMonitor').then((m) => ({ default: m.StorageQuotaMonitor }))
);
const MediaPreviewModal = lazy(() =>
  import('./components/MediaPreviewModal').then((m) => ({ default: m.MediaPreviewModal }))
);
const FolderTagModal = lazy(() =>
  import('./components/FolderTagModal').then((m) => ({ default: m.FolderTagModal }))
);
const RenderQueuePanel = lazy(() =>
  import('./components/RenderQueuePanel').then((m) => ({ default: m.RenderQueuePanel }))
);
const DuplicateCleanupModal = lazy(() =>
  import('./components/DuplicateCleanupModal').then((m) => ({ default: m.DuplicateCleanupModal }))
);
const CommandPaletteModal = lazy(() =>
  import('./components/CommandPaletteModal').then((m) => ({ default: m.CommandPaletteModal }))
);
const FolderPickerModal = lazy(() =>
  import('./components/FolderPickerModal').then((m) => ({ default: m.FolderPickerModal }))
);
const KeyboardShortcutsModal = lazy(() =>
  import('./components/KeyboardShortcutsModal').then((m) => ({ default: m.KeyboardShortcutsModal }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const PublicReviewPortal = lazy(() =>
  import('./components/review/PublicReviewPortal').then((m) => ({
    default: m.PublicReviewPortal,
  }))
);
const LaunchPlansRoiModal = lazy(() =>
  import('./components/launch/LaunchPlansRoiModal').then((m) => ({
    default: m.LaunchPlansRoiModal,
  }))
);
import { RenameRecord } from './components/BatchRenameModal';
import { ToastContainer } from './components/ToastContainer';
import {
  applyConfigBackupRestore,
  ConfigBackupRestoreMode,
  DriveCutConfigBackup,
} from './lib/configBackup';
import {
  deleteRenderProfile,
  formatRenderProfileSummary,
  loadRenderProfiles,
  RenderProfile,
  saveRenderProfiles,
  setDefaultRenderProfile,
  upsertRenderProfile,
  UpsertRenderProfileInput,
} from './lib/renderProfiles';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  applyResolvedTheme,
  getSystemPrefersDark,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  ThemePreference,
} from './lib/theme';
import {
  loadHardwareAccelerationEnabled,
  saveHardwareAccelerationEnabled,
} from './lib/hardwareAcceleration';
import {
  buildRenderCompleteDesktopNotification,
  buildRenderFailedDesktopNotification,
  DesktopNotificationPermission,
  getDesktopNotificationPermission,
  hasStoredDesktopRenderAlertsPreference,
  loadDesktopRenderAlertsEnabled,
  requestDesktopNotificationPermission,
  saveDesktopRenderAlertsEnabled,
  sendDesktopRenderNotification,
} from './lib/desktopNotifications';

export default function App() {
  const [themePreference, setThemePreference] = useState<ThemePreference>(() =>
    loadThemePreference()
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    getSystemPrefersDark()
  );
  const resolvedTheme = useMemo(
    () => resolveTheme(themePreference, systemPrefersDark),
    [themePreference, systemPrefersDark]
  );

  useLayoutEffect(() => {
    applyResolvedTheme(resolvedTheme);
  }, [resolvedTheme]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemPrefersDark(e.matches);
    };
    mq.addEventListener?.('change', handleChange);
    return () => mq.removeEventListener?.('change', handleChange);
  }, []);

  const handleChangeThemePreference = useCallback((next: ThemePreference) => {
    setThemePreference(next);
    saveThemePreference(next);
  }, []);
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [driveAccessMode, setDriveAccessMode] = useState<DriveAccessMode>(() =>
    loadDriveAccessMode()
  );

  const [activeSection, setActiveSection] = useState<DriveSection>('my-drive');
  const [currentFolder, setCurrentFolder] = useState<{ id: string; name: string }>({
    id: 'root',
    name: 'My Drive',
  });
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [jumpToFolder, setJumpToFolder] = useState<{
    id: string;
    name: string;
    driveId?: string;
    section: Exclude<
      DriveSection,
      'labeled-folders' | 'activity-log' | 'media-bank' | 'video-studio' | 'trash' | 'drive-transfer'
    >;
    nonce: number;
  } | null>(null);
  const [transferInitialFiles, setTransferInitialFiles] = useState<DriveFile[]>([]);
  const [globalPreviewFile, setGlobalPreviewFile] = useState<DriveFile | null>(null);

  // Folder Labels / Tagging state (persisted per user)
  const [folderTagStore, setFolderTagStore] = useState<FolderTagStoreState>(() =>
    loadFolderTagStore('default')
  );
  const [selectedSidebarLabelId, setSelectedSidebarLabelId] = useState<string | 'all'>('all');
  const [tagModalFolders, setTagModalFolders] = useState<DriveFile[] | null>(null);

  // Drive Activity Log state (persisted per user)
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>(() =>
    loadActivityLog('default')
  );

  // Media Bank & Video Studio shared state
  const [mediaBankFiles, setMediaBankFiles] = useState<DriveFile[]>([]);
  const [pendingTimelineFiles, setPendingTimelineFiles] = useState<DriveFile[]>([]);

  // Gemini AI Media Bank analysis state (persisted per user)
  const [mediaAiStore, setMediaAiStore] = useState<MediaAiStoreState>(() =>
    loadMediaAiStore('default')
  );
  const [autoAnalyzeMedia, setAutoAnalyzeMedia] = useState<boolean>(() =>
    loadAutoAnalyzeMedia('default')
  );
  const [analyzingMediaIds, setAnalyzingMediaIds] = useState<Set<string>>(() => new Set());
  const [mediaAiErrors, setMediaAiErrors] = useState<Record<string, string>>({});
  const [mediaAiBatchProgress, setMediaAiBatchProgress] =
    useState<MediaAiBatchProgress | null>(null);

  // Confirmation dialog state
  const [pendingConfirmation, setPendingConfirmation] =
    useState<PendingConfirmation | null>(null);

  // Upload Manager state + live refs for real-time speed throttling & telemetry chart
  const [showUploadPanel, setShowUploadPanel] = useState(false);
  const [uploadTasks, setUploadTasks] = useState<UploadTask[]>([]);
  const uploadTasksRef = useRef<UploadTask[]>([]);
  const [speedLimitBps, setSpeedLimitBps] = useState<number>(0); // 0 = Unlimited
  const speedLimitBpsRef = useRef<number>(0);
  const [uploadSpeedHistory, setUploadSpeedHistory] = useState<UploadSpeedSample[]>([]);
  const pausedIdsRef = useRef<Set<string>>(new Set());
  const cancelledIdsRef = useRef<Set<string>>(new Set());

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const [pendingRenderUploadFile, setPendingRenderUploadFile] = useState<File | null>(null);
  const [renderQueue, setRenderQueue] = useState<RenderQueueJob[]>([]);
  const renderQueueRef = useRef<RenderQueueJob[]>([]);
  renderQueueRef.current = renderQueue;
  const activeRenderJobIdRef = useRef<string | null>(null);
  const activeRenderAbortRef = useRef<boolean>(false);
  const renderSwitchToWebmRef = useRef<Map<string, () => void>>(new Map());
  const [floatingRenderQueueCollapsed, setFloatingRenderQueueCollapsed] = useState(false);
  const [floatingRenderQueueDismissed, setFloatingRenderQueueDismissed] = useState(false);
  const [showShortcutsModal, setShowShortcutsModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [configRevision, setConfigRevision] = useState(0);
  const shortcutNonceRef = useRef(0);
  const [mediaBankShortcutCmd, setMediaBankShortcutCmd] = useState<{
    action: MediaBankShortcutAction;
    nonce: number;
  } | null>(null);
  const [videoStudioShortcutCmd, setVideoStudioShortcutCmd] = useState<{
    action: VideoStudioShortcutAction;
    nonce: number;
  } | null>(null);
  const [storageQuota, setStorageQuota] = useState<DriveStorageQuota | null>(null);
  const [quotaLoading, setQuotaLoading] = useState(false);
  const [storageBreakdown, setStorageBreakdown] =
    useState<StorageCategoryBreakdown | null>(null);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [cachedFolderCount, setCachedFolderCount] = useState<number>(0);

  const userCacheKey = user?.uid || user?.email || 'default';
  const userCacheKeyRef = useRef<string>(userCacheKey);
  userCacheKeyRef.current = userCacheKey;
  const [videoExportLog, setVideoExportLog] = useState<VideoExportLogEntry[]>(() =>
    loadVideoExportLog(userCacheKey)
  );
  const [desktopNotificationPermission, setDesktopNotificationPermission] =
    useState<DesktopNotificationPermission>(() => getDesktopNotificationPermission());
  const [desktopRenderAlertsEnabled, setDesktopRenderAlertsEnabled] = useState<boolean>(() => {
    if (hasStoredDesktopRenderAlertsPreference(userCacheKey)) {
      return loadDesktopRenderAlertsEnabled(userCacheKey);
    }
    return getDesktopNotificationPermission() === 'granted';
  });
  const desktopRenderAlertsEnabledRef = useRef<boolean>(desktopRenderAlertsEnabled);
  desktopRenderAlertsEnabledRef.current = desktopRenderAlertsEnabled;
  const desktopNotifAutoPromptedRef = useRef<boolean>(false);

  useEffect(() => {
    setVideoExportLog(loadVideoExportLog(userCacheKey));
  }, [userCacheKey]);

  const handleRecordVideoExport = useCallback((input: RecordVideoExportInput) => {
    const key = userCacheKeyRef.current;
    setVideoExportLog((prev) => {
      const next = appendVideoExportLogEntry(prev, input);
      saveVideoExportLog(key, next);
      return next;
    });
  }, []);

  const handleDeleteVideoExportLogEntry = useCallback((entryId: string) => {
    const key = userCacheKeyRef.current;
    setVideoExportLog((prev) => {
      const next = removeVideoExportLogEntry(prev, entryId);
      saveVideoExportLog(key, next);
      return next;
    });
  }, []);

  const handleUpdateVideoExportLogEntryNote = useCallback(
    (entryId: string, note: string) => {
      const key = userCacheKeyRef.current;
      setVideoExportLog((prev) => {
        const next = updateVideoExportLogEntryNote(prev, entryId, note);
        saveVideoExportLog(key, next);
        return next;
      });
    },
    []
  );

  const [isRenderQueuePaused, setIsRenderQueuePaused] = useState(false);
  const [renderQueueScheduledStartAt, setRenderQueueScheduledStartAt] = useState<number | null>(
    null
  );
  const [savedDriveSearches, setSavedDriveSearches] = useState<SavedDriveSearch[]>(() =>
    loadSavedDriveSearches(userCacheKey)
  );
  const [activeSmartSearch, setActiveSmartSearch] = useState<{
    search: SavedDriveSearch;
    nonce: number;
  } | null>(null);
  const [showDuplicateCleanupModal, setShowDuplicateCleanupModal] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [autoTagRules, setAutoTagRules] = useState<AutoTagRule[]>(() =>
    loadAutoTagRules(userCacheKey)
  );
  const [pendingRoughCutPlan, setPendingRoughCutPlan] = useState<{
    plan: RoughCutPlan;
    files: DriveFile[];
    nonce: number;
  } | null>(null);

  useEffect(() => {
    setSavedDriveSearches(loadSavedDriveSearches(userCacheKey));
    setAutoTagRules(loadAutoTagRules(userCacheKey));
  }, [userCacheKey]);

  useEffect(() => {
    if (renderQueueScheduledStartAt === null) return;
    const remaining = renderQueueScheduledStartAt - Date.now();
    if (remaining <= 0) {
      setRenderQueueScheduledStartAt(null);
      return;
    }
    const timer = window.setTimeout(() => {
      setRenderQueueScheduledStartAt(null);
    }, remaining + 50);
    return () => window.clearTimeout(timer);
  }, [renderQueueScheduledStartAt]);

  const handleClearVideoExportLog = useCallback(() => {
    const key = userCacheKeyRef.current;
    setVideoExportLog([]);
    clearVideoExportLog(key);
  }, []);

  const handleImportVideoExportLogEntries = useCallback(
    (imported: VideoExportLogEntry[]) => {
      const key = userCacheKeyRef.current;
      setVideoExportLog((prev) => {
        const next = mergeVideoExportLogs(prev, imported);
        saveVideoExportLog(key, next);
        return next;
      });
    },
    []
  );

  useEffect(() => {
    const currentPerm = getDesktopNotificationPermission();
    setDesktopNotificationPermission(currentPerm);
    if (hasStoredDesktopRenderAlertsPreference(userCacheKey)) {
      setDesktopRenderAlertsEnabled(loadDesktopRenderAlertsEnabled(userCacheKey));
    } else {
      setDesktopRenderAlertsEnabled(currentPerm === 'granted');
    }
  }, [userCacheKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncPermission = () => {
      setDesktopNotificationPermission(getDesktopNotificationPermission());
    };
    window.addEventListener('focus', syncPermission);
    document.addEventListener('visibilitychange', syncPermission);
    return () => {
      window.removeEventListener('focus', syncPermission);
      document.removeEventListener('visibilitychange', syncPermission);
    };
  }, []);

  const [hardwareAccelerationEnabled, setHardwareAccelerationEnabled] =
    useState<boolean>(() => loadHardwareAccelerationEnabled(userCacheKey));
  useEffect(() => {
    setHardwareAccelerationEnabled(loadHardwareAccelerationEnabled(userCacheKey));
  }, [userCacheKey]);
  const handleChangeHardwareAcceleration = useCallback(
    (enabled: boolean) => {
      setHardwareAccelerationEnabled(enabled);
      saveHardwareAccelerationEnabled(userCacheKey, enabled);
    },
    [userCacheKey]
  );

  const [activeReviewShareId, setActiveReviewShareId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const param = new URLSearchParams(window.location.search).get('review');
    return param && /^[A-Za-z0-9_-]{8,64}$/.test(param) ? param : null;
  });
  const [showLaunchPlansModal, setShowLaunchPlansModal] = useState(false);

  const handleOpenReviewPortal = useCallback((shareId: string) => {
    setActiveReviewShareId(shareId);
    if (typeof window !== 'undefined') {
      const nextUrl = `${window.location.pathname}?review=${encodeURIComponent(shareId)}`;
      window.history.pushState({}, '', nextUrl);
    }
  }, []);

  const handleExitReviewPortal = useCallback(() => {
    setActiveReviewShareId(null);
    if (typeof window !== 'undefined') {
      window.history.pushState({}, '', window.location.pathname);
    }
  }, []);

  const [recoverableSessions, setRecoverableSessions] = useState<PendingUploadSession[]>(
    () => loadPendingUploadSessions(userCacheKey)
  );
  const wasOfflineRef = useRef<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );
  const reconnectionSyncRunningRef = useRef<boolean>(false);
  const cloudPulledUserRef = useRef<string | null>(null);
  const folderTagStoreRef = useRef<FolderTagStoreState>(folderTagStore);
  const mediaBankFilesRef = useRef<DriveFile[]>(mediaBankFiles);
  const mediaAiStoreRef = useRef<MediaAiStoreState>(mediaAiStore);
  const videoExportLogRef = useRef<VideoExportLogEntry[]>(videoExportLog);
  const savedDriveSearchesRef = useRef<SavedDriveSearch[]>(savedDriveSearches);
  const autoTagRulesRef = useRef<AutoTagRule[]>(autoTagRules);
  const activeSectionRef = useRef<DriveSection>(activeSection);
  const autoAnalyzeMediaRef = useRef<boolean>(autoAnalyzeMedia);
  const inFlightAiIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    videoExportLogRef.current = videoExportLog;
  }, [videoExportLog]);
  useEffect(() => {
    savedDriveSearchesRef.current = savedDriveSearches;
  }, [savedDriveSearches]);
  useEffect(() => {
    autoTagRulesRef.current = autoTagRules;
  }, [autoTagRules]);

  const buildFullCloudSyncPayload = useCallback(
    (tags: FolderTagStoreState, bank: DriveFile[]) => {
      const key = userCacheKeyRef.current;
      return buildCloudSyncPayload(tags, bank, Date.now(), {
        renderProfiles: loadRenderProfiles(key),
        videoExportLog: videoExportLogRef.current,
        studioProjects: loadStudioProjects(key),
        savedSearches: savedDriveSearchesRef.current,
        autoTagRules: autoTagRulesRef.current,
      });
    },
    []
  );

  useEffect(() => {
    folderTagStoreRef.current = folderTagStore;
  }, [folderTagStore]);

  useEffect(() => {
    mediaBankFilesRef.current = mediaBankFiles;
  }, [mediaBankFiles]);

  useEffect(() => {
    mediaAiStoreRef.current = mediaAiStore;
  }, [mediaAiStore]);

  useEffect(() => {
    activeSectionRef.current = activeSection;
  }, [activeSection]);

  useEffect(() => {
    autoAnalyzeMediaRef.current = autoAnalyzeMedia;
  }, [autoAnalyzeMedia]);

  useEffect(() => {
    setMediaAiStore(loadMediaAiStore(userCacheKey));
    setAutoAnalyzeMedia(loadAutoAnalyzeMedia(userCacheKey));
    setAnalyzingMediaIds(new Set());
    setMediaAiErrors({});
    setMediaAiBatchProgress(null);
    inFlightAiIdsRef.current.clear();
  }, [userCacheKey]);

  useEffect(() => {
    setRecoverableSessions(loadPendingUploadSessions(userCacheKey));
  }, [userCacheKey]);

  useEffect(() => {
    uploadTasksRef.current = uploadTasks;
  }, [uploadTasks]);

  useEffect(() => {
    speedLimitBpsRef.current = speedLimitBps;
    const { throughputBps, activeUploads } = computeAggregateUploadSpeed(
      uploadTasksRef.current
    );
    setUploadSpeedHistory((prev) =>
      prev.length > 0
        ? appendUploadSpeedSample(prev, {
            throughputBps,
            limitBps: speedLimitBps,
            activeUploads,
          })
        : prev
    );
  }, [speedLimitBps]);

  const hasActiveUploads = useMemo(
    () => uploadTasks.some((t) => t.status === 'uploading'),
    [uploadTasks]
  );

  useEffect(() => {
    if (!hasActiveUploads) return;
    const intervalId = window.setInterval(() => {
      const { throughputBps, activeUploads } = computeAggregateUploadSpeed(
        uploadTasksRef.current
      );
      setUploadSpeedHistory((prev) =>
        appendUploadSpeedSample(prev, {
          throughputBps,
          limitBps: speedLimitBpsRef.current,
          activeUploads,
        })
      );
    }, 500);
    return () => window.clearInterval(intervalId);
  }, [hasActiveUploads]);

  useEffect(() => {
    const timers = toastTimersRef.current;
    const unsubscribe = initAuth(
      (authedUser) => {
        setUser(authedUser);
        setNeedsAuth(false);
        setAuthError(null);
      },
      () => {
        setNeedsAuth(true);
      }
    );
    return () => {
      unsubscribe();
      revokeCachedMediaUrls();
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const dismissToast = useCallback((id: string) => {
    const existingTimer = toastTimersRef.current.get(id);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: Omit<ToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const item: ToastItem = { ...input, id };
      setToasts((prev) => [...prev.slice(-3), item]);
      const duration = input.durationMs ?? 4500;
      if (duration > 0) {
        const timerId = window.setTimeout(() => {
          toastTimersRef.current.delete(id);
          setToasts((prev) => prev.filter((t) => t.id !== id));
        }, duration);
        toastTimersRef.current.set(id, timerId);
      }
    },
    []
  );

  // Note: handleOnline / offline reconnection sync effect is wired below after handleLogActivity & handleSessionExpired are defined.

  useEffect(() => {
    const handleGlobalShortcuts = (e: KeyboardEvent) => {
      if (
        !needsAuth &&
        (e.ctrlKey || e.metaKey) &&
        !e.altKey &&
        e.key.toLowerCase() === 'k'
      ) {
        e.preventDefault();
        setShowCommandPalette((v) => !v);
        return;
      }

      const hasBlockingModal =
        pendingConfirmation !== null ||
        tagModalFolders !== null ||
        pendingRenderUploadFile !== null ||
        globalPreviewFile !== null ||
        showShortcutsModal ||
        showSettingsModal ||
        showCommandPalette ||
        document.querySelector('[role="dialog"][aria-modal="true"]') !== null;

      const action = resolveWorkspaceShortcut(e, {
        authenticated: !needsAuth,
        hasBlockingModal,
        isShortcutsModalOpen: showShortcutsModal,
        activeSection,
        target: e.target,
      });

      if (!action) return;

      e.preventDefault();
      if (action.type === 'toggle-upload') {
        setShowUploadPanel((v) => !v);
      } else if (action.type === 'switch-tab' || action.type === 'navigate-section') {
        setActiveSection(action.section);
      } else if (action.type === 'open-settings') {
        setShowSettingsModal(true);
      } else if (action.type === 'toggle-shortcuts-help') {
        setShowShortcutsModal((v) => !v);
      } else if (action.type.startsWith('media-bank-')) {
        shortcutNonceRef.current += 1;
        setMediaBankShortcutCmd({
          action: action as MediaBankShortcutAction,
          nonce: shortcutNonceRef.current,
        });
      } else if (action.type.startsWith('studio-')) {
        shortcutNonceRef.current += 1;
        setVideoStudioShortcutCmd({
          action: action as VideoStudioShortcutAction,
          nonce: shortcutNonceRef.current,
        });
      }
    };

    window.addEventListener('keydown', handleGlobalShortcuts);
    return () => window.removeEventListener('keydown', handleGlobalShortcuts);
  }, [
    needsAuth,
    pendingConfirmation,
    tagModalFolders,
    pendingRenderUploadFile,
    globalPreviewFile,
    showShortcutsModal,
    showSettingsModal,
    showCommandPalette,
    activeSection,
  ]);

  const showToast = useCallback(
    (title: string) => {
      pushToast({ variant: 'success', title });
    },
    [pushToast]
  );

  const handleChangeDriveAccessMode = useCallback(
    (nextMode: DriveAccessMode) => {
      setDriveAccessMode(nextMode);
      saveDriveAccessMode(nextMode);
      if (!needsAuth) {
        pushToast({
          variant: 'info',
          title:
            nextMode === 'instant-picker'
              ? 'Instant Picker Mode selected'
              : 'Full Drive Workspace selected',
          description:
            nextMode === 'instant-picker'
              ? 'Future sign-ins will request least-privilege Picker access. Use "Pick from Drive" anytime.'
              : 'Future sign-ins will connect full Drive folder browsing and transfers.',
        });
      }
    },
    [needsAuth, pushToast]
  );

  const handleOpenGooglePicker = useCallback(async () => {
    try {
      const token = await getAccessToken();
      if (!token) {
        pushToast({
          variant: 'error',
          title: 'Sign in required',
          description: 'Reconnect your Google Drive account to pick files.',
        });
        return;
      }
      const picked = await openGoogleDrivePicker(token, {
        title: 'Pick Media & Files from Google Drive',
        multiSelect: true,
      });
      if (picked.length === 0) return;

      setMediaBankFiles((prev) => {
        const existingIds = new Set(prev.map((f) => f.id));
        const additions = picked.filter((f) => !existingIds.has(f.id));
        return additions.length > 0 ? [...additions, ...prev] : prev;
      });
      setActiveSection('media-bank');
      pushToast({
        variant: 'success',
        title: `Imported ${picked.length} file${picked.length === 1 ? '' : 's'} via Google Picker`,
        description: 'Added to Media Bank and ready for Video Studio.',
      });
    } catch (err) {
      pushToast({
        variant: 'error',
        title: 'Google Picker unavailable',
        description:
          err instanceof Error
            ? err.message
            : 'Unable to open Google Picker in this browser window.',
      });
    }
  }, [pushToast]);

  const handleLogin = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      const result = await googleSignIn(driveAccessMode);
      if (result) {
        setUser(result.user);
        setNeedsAuth(false);
      }
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    revokeCachedMediaUrls();
    setUser(null);
    setNeedsAuth(true);
    setMediaBankFiles([]);
    setUploadTasks([]);
    setStorageQuota(null);
    setStorageBreakdown(null);
    setQuotaError(null);
    setTagModalFolders(null);
    setSelectedSidebarLabelId('all');
  };

  const handleSessionExpired = useCallback((message: string) => {
    setAuthError(message);
    setNeedsAuth(true);
  }, []);

  const fetchStorageQuota = useCallback(async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return;
    }
    setQuotaLoading(true);
    setBreakdownLoading(true);
    setQuotaError(null);

    const quotaPromise = getStorageQuota()
      .then((quota) => {
        setStorageQuota(quota);
      })
      .catch((err) => {
        if (isNetworkOfflineError(err)) {
          setQuotaError('Offline — quota check paused.');
          return;
        }
        const msg = err instanceof Error ? err.message : 'Failed to fetch storage quota.';
        if (err instanceof Error && err.name === 'DriveAuthError') {
          handleSessionExpired(msg);
        }
        setQuotaError(msg);
      })
      .finally(() => {
        setQuotaLoading(false);
      });

    const breakdownPromise = getStorageBreakdown()
      .then((breakdown) => {
        setStorageBreakdown(breakdown);
      })
      .catch((err) => {
        if (err instanceof Error && err.name === 'DriveAuthError') {
          handleSessionExpired(err.message);
        }
      })
      .finally(() => {
        setBreakdownLoading(false);
      });

    await Promise.all([quotaPromise, breakdownPromise]);
  }, [handleSessionExpired]);

  useEffect(() => {
    if (!needsAuth && isOnline) {
      fetchStorageQuota();
    }
  }, [needsAuth, isOnline, refreshSignal, fetchStorageQuota]);

  useEffect(() => {
    if (!user) return;
    const userKey = user.uid || user.email || 'default';
    const local = loadFolderTagStore(userKey);
    setFolderTagStore(local);
    setActivityLog(loadActivityLog(userKey));

    let cancelled = false;
    getTagSnapshotCache(userKey).then((snapshot) => {
      if (cancelled) return;
      if (snapshot && Object.keys(snapshot.taggedFolders).length > 0 && Object.keys(local.taggedFolders).length === 0) {
        const restored: FolderTagStoreState = {
          labels: snapshot.labels,
          taggedFolders: snapshot.taggedFolders,
        };
        setFolderTagStore(restored);
        saveFolderTagStore(userKey, restored);
      } else {
        void saveTagSnapshotCache(userKey, local.labels, local.taggedFolders);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    if (needsAuth) return;
    let cancelled = false;
    getDriveCacheStats(userCacheKey).then((stats) => {
      if (!cancelled) {
        setCachedFolderCount(stats.cachedFolderCount);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [needsAuth, isOnline, refreshSignal, userCacheKey]);

  const handleLogActivity = useCallback(
    (input: LogActivityInput) => {
      const entry = createActivityEntry(input);
      setActivityLog((prev) => {
        const next = [entry, ...prev].slice(0, 250);
        saveActivityLog(user?.uid || user?.email || 'default', next);
        return next;
      });
    },
    [user]
  );

  const handleRequestClearActivityLog = useCallback(() => {
    setPendingConfirmation({
      title: 'Clear Google Drive Activity Log?',
      description:
        'This clears your recorded local history of uploads, renames, and deletions. Your actual files in Google Drive will not be affected.',
      confirmLabel: 'Clear History',
      destructive: true,
      onConfirm: () => {
        setActivityLog([]);
        saveActivityLog(user?.uid || user?.email || 'default', []);
        pushToast({
          variant: 'info',
          title: 'Activity Log cleared',
          description: 'Local Drive action history has been reset.',
        });
      },
    });
  }, [user, pushToast]);

  const runReconnectionSync = useCallback(async () => {
    if (needsAuth || reconnectionSyncRunningRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    reconnectionSyncRunningRef.current = true;
    const userKey = userCacheKey;
    const queuedBefore = loadOfflineSyncQueue(userKey);
    const hadDirtyLabels = isOfflineMetadataDirty(userKey);

    try {
      // 1. Replay queued Drive metadata changes (stars, renames)
      const batchResult = await executeOfflineMetadataSync({
        userKey,
        applyStar: async (fileId, starred) => {
          await toggleStarFile(fileId, starred);
        },
        applyRename: async (fileId, newName) => {
          await renameFile(fileId, newName);
        },
        isNetworkError: isNetworkOfflineError,
      });

      // Keep local Media Bank names consistent for synced renames
      const renamedItems = batchResult.synced.filter((item) => item.type === 'rename');
      if (renamedItems.length > 0) {
        const renameMap = new Map(renamedItems.map((r) => [r.fileId, r.fileName]));
        setMediaBankFiles((prev) =>
          prev.map((f) =>
            renameMap.has(f.id) ? { ...f, name: renameMap.get(f.id)! } : f
          )
        );
      }

      // 2. Push cloud-synced Folder Labels & Media Bank snapshot if modified offline
      let cloudSynced = false;
      if (hadDirtyLabels || batchResult.synced.length > 0) {
        try {
          const payload = buildFullCloudSyncPayload(
            folderTagStoreRef.current,
            mediaBankFilesRef.current
          );
          await saveCloudSyncSnapshot(payload);
          setOfflineMetadataDirty(userKey, false);
          cloudSynced = true;
        } catch (err) {
          if (err instanceof Error && err.name === 'DriveAuthError') {
            handleSessionExpired(err.message);
            return;
          }
        }
      }

      // 3. Synchronize Drive hierarchy & Shared Drives cache with Google Drive API
      let syncedFolders = 0;
      let syncedFiles = 0;
      try {
        const hierarchyResult = await syncDriveHierarchy({
          userKey,
          listFilesPage: listDriveFiles,
          listSharedDrives,
        });
        syncedFolders = hierarchyResult.syncedFolders;
        syncedFiles = hierarchyResult.syncedFiles;
        setCachedFolderCount((prev) => Math.max(prev, syncedFolders));
      } catch (err) {
        if (err instanceof Error && err.name === 'DriveAuthError') {
          handleSessionExpired(err.message);
          return;
        }
      }

      const syncedCount = batchResult.synced.length;
      const failedCount = batchResult.failed.length;
      const summaryParts: string[] = [];
      if (syncedCount > 0) {
        summaryParts.push(
          `Synced ${syncedCount} offline metadata edit${syncedCount === 1 ? '' : 's'}`
        );
      }
      if (cloudSynced) {
        summaryParts.push('synced Folder Labels & Media Bank snapshot');
      }
      if (syncedFolders > 0 || syncedFiles > 0) {
        summaryParts.push(
          `refreshed ${syncedFolders} folder${syncedFolders === 1 ? '' : 's'} (${syncedFiles} items)`
        );
      }
      if (failedCount > 0) {
        summaryParts.push(`${failedCount} failed`);
      }

      const detailsText =
        summaryParts.length > 0
          ? summaryParts.join(' · ')
          : 'Reconnected and synchronized metadata with Google Drive API';

      if (syncedCount > 0 || hadDirtyLabels || syncedFolders > 0 || queuedBefore.length > 0 || wasOfflineRef.current) {
        handleLogActivity({
          action: 'offline-sync',
          itemName:
            syncedCount > 0
              ? `Offline Queue (${syncedCount} edit${syncedCount === 1 ? '' : 's'})`
              : hadDirtyLabels
                ? 'Offline Folder Labels & Media Bank'
                : 'Drive Metadata Sync',
          details: detailsText,
          status: failedCount > 0 && syncedCount === 0 ? 'error' : 'success',
        });
      }

      wasOfflineRef.current = false;
      setRefreshSignal((s) => s + 1);
      pushToast({
        variant: failedCount > 0 ? 'warning' : 'success',
        title: 'Offline Sync complete',
        description: detailsText,
      });
    } finally {
      reconnectionSyncRunningRef.current = false;
    }
  }, [needsAuth, userCacheKey, handleLogActivity, handleSessionExpired, pushToast]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (!needsAuth) {
        void runReconnectionSync();
      } else {
        setRefreshSignal((s) => s + 1);
        pushToast({
          variant: 'info',
          title: 'Back online',
          description: 'Reconnected to Google Drive.',
        });
      }
    };
    const handleOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
      pushToast({
        variant: 'warning',
        title: 'Connection lost — offline cache active',
        description:
          'Browse cached Drive folders and queue Star/Rename metadata edits while offline.',
      });
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [needsAuth, pushToast, runReconnectionSync]);

  // Initial Cloud Sync (Option 4C) + drain any pending offline edits on login
  useEffect(() => {
    if (!user || needsAuth || !isOnline) return;
    if (cloudPulledUserRef.current === userCacheKey) return;
    cloudPulledUserRef.current = userCacheKey;

    let cancelled = false;
    (async () => {
      if (loadOfflineSyncQueue(userCacheKey).length > 0 || isOfflineMetadataDirty(userCacheKey)) {
        await runReconnectionSync();
        if (cancelled) return;
      }

      try {
        const remote = await fetchCloudSyncSnapshot();
        if (cancelled || !remote) return;
        const localPayload = buildFullCloudSyncPayload(
          folderTagStoreRef.current,
          mediaBankFilesRef.current
        );
        const merged = mergeCloudSyncPayloads(localPayload, remote.payload);
        setFolderTagStore(merged.folderTags);
        saveFolderTagStore(userCacheKey, merged.folderTags);
        void saveTagSnapshotCache(
          userCacheKey,
          merged.folderTags.labels,
          merged.folderTags.taggedFolders
        );
        if (merged.mediaBankFiles.length > 0) {
          setMediaBankFiles(merged.mediaBankFiles);
        }
        if (merged.renderProfiles && merged.renderProfiles.length > 0) {
          saveRenderProfiles(userCacheKey, merged.renderProfiles);
          setConfigRevision((r) => r + 1);
        }
        if (merged.videoExportLog && merged.videoExportLog.length > 0) {
          setVideoExportLog(merged.videoExportLog);
          saveVideoExportLog(userCacheKey, merged.videoExportLog);
        }
        if (merged.studioProjects && merged.studioProjects.length > 0) {
          saveStudioProjects(userCacheKey, merged.studioProjects);
        }
        if (merged.savedSearches && merged.savedSearches.length > 0) {
          setSavedDriveSearches(merged.savedSearches);
          saveSavedDriveSearches(userCacheKey, merged.savedSearches);
        }
        if (merged.autoTagRules && merged.autoTagRules.length > 0) {
          setAutoTagRules(merged.autoTagRules);
          saveAutoTagRules(userCacheKey, merged.autoTagRules);
        }
      } catch {
        // Cloud sync is best-effort; ignore transient errors
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user, needsAuth, isOnline, userCacheKey, runReconnectionSync, buildFullCloudSyncPayload]);

  const updateFolderTagStore = useCallback(
    (updater: (prev: FolderTagStoreState) => FolderTagStoreState) => {
      const userKey = user?.uid || user?.email || 'default';
      setFolderTagStore((prev) => {
        const next = updater(prev);
        saveFolderTagStore(userKey, next);
        void saveTagSnapshotCache(userKey, next.labels, next.taggedFolders);
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          setOfflineMetadataDirty(userKey, true);
        } else if (!needsAuth) {
          void saveCloudSyncSnapshot(
            buildFullCloudSyncPayload(next, mediaBankFilesRef.current)
          ).catch(() => {});
        }
        return next;
      });
    },
    [user, needsAuth, buildFullCloudSyncPayload]
  );

  const handleFolderRenamedSync = useCallback(
    (folderId: string, newName: string) => {
      updateFolderTagStore((prev) => {
        const existing = prev.taggedFolders[folderId];
        if (!existing) return prev;
        return {
          ...prev,
          taggedFolders: {
            ...prev.taggedFolders,
            [folderId]: {
              ...existing,
              folderName: newName,
              updatedAt: Date.now(),
            },
          },
        };
      });
    },
    [updateFolderTagStore]
  );

  const handleFolderTrashedSync = useCallback(
    (folderId: string) => {
      updateFolderTagStore((prev) => {
        if (!prev.taggedFolders[folderId]) return prev;
        const nextTagged = { ...prev.taggedFolders };
        delete nextTagged[folderId];
        return { ...prev, taggedFolders: nextTagged };
      });
    },
    [updateFolderTagStore]
  );

  const getFolderLabelIds = useCallback(
    (folderId: string) => folderTagStore.taggedFolders[folderId]?.labelIds || [],
    [folderTagStore.taggedFolders]
  );

  const handleToggleLabelForFolders = useCallback(
    (folders: DriveFile[], labelId: string, assign: boolean) => {
      updateFolderTagStore((prev) => {
        const nextTagged = { ...prev.taggedFolders };
        for (const f of folders) {
          const effectiveId = getEffectiveFileId(f);
          const existing = nextTagged[effectiveId];
          const currentIds = existing ? existing.labelIds : [];
          const nextIds = assign
            ? Array.from(new Set([...currentIds, labelId]))
            : currentIds.filter((id) => id !== labelId);

          if (nextIds.length === 0) {
            delete nextTagged[effectiveId];
          } else {
            const inferredSection: TaggedFolderEntry['section'] = f.driveId
              ? 'shared-drives'
              : f.shared || activeSection === 'shared-with-me'
                ? 'shared-with-me'
                : activeSection === 'shared-drives'
                  ? 'shared-drives'
                  : 'my-drive';
            nextTagged[effectiveId] = {
              folderId: effectiveId,
              folderName: f.name,
              driveId: f.driveId || existing?.driveId,
              mimeType: getEffectiveMimeType(f) || existing?.mimeType,
              parentFolderId: f.parents?.[0] || existing?.parentFolderId,
              section: existing?.section || inferredSection,
              labelIds: nextIds,
              updatedAt: Date.now(),
            };
          }
        }
        return { ...prev, taggedFolders: nextTagged };
      });
    },
    [activeSection, updateFolderTagStore]
  );

  const handleRemoveLabelFromEntry = useCallback(
    (folderId: string, labelId: string) => {
      updateFolderTagStore((prev) => {
        const existing = prev.taggedFolders[folderId];
        if (!existing) return prev;
        const nextIds = existing.labelIds.filter((id) => id !== labelId);
        const nextTagged = { ...prev.taggedFolders };
        if (nextIds.length === 0) {
          delete nextTagged[folderId];
        } else {
          nextTagged[folderId] = {
            ...existing,
            labelIds: nextIds,
            updatedAt: Date.now(),
          };
        }
        return { ...prev, taggedFolders: nextTagged };
      });
    },
    [updateFolderTagStore]
  );

  const handleCreateLabel = useCallback(
    (name: string, color: string): FolderLabel => {
      const newLabel: FolderLabel = {
        id: `lbl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name,
        color,
      };
      updateFolderTagStore((prev) => ({
        ...prev,
        labels: [...prev.labels, newLabel],
      }));
      return newLabel;
    },
    [updateFolderTagStore]
  );

  const handleUpdateLabel = useCallback(
    (labelId: string, name: string, color: string) => {
      updateFolderTagStore((prev) => ({
        ...prev,
        labels: prev.labels.map((l) =>
          l.id === labelId ? { ...l, name, color } : l
        ),
      }));
    },
    [updateFolderTagStore]
  );

  const handleDeleteLabel = useCallback(
    (labelId: string) => {
      updateFolderTagStore((prev) => {
        const nextLabels = prev.labels.filter((l) => l.id !== labelId);
        const nextTagged: Record<string, TaggedFolderEntry> = {};
        for (const [k, entry] of Object.entries(prev.taggedFolders)) {
          const remaining = entry.labelIds.filter((id) => id !== labelId);
          if (remaining.length > 0) {
            nextTagged[k] = { ...entry, labelIds: remaining };
          }
        }
        return { labels: nextLabels, taggedFolders: nextTagged };
      });
      if (selectedSidebarLabelId === labelId) {
        setSelectedSidebarLabelId('all');
      }
    },
    [selectedSidebarLabelId, updateFolderTagStore]
  );

  const labelFolderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    let totalLabeled = 0;
    for (const entry of Object.values(folderTagStore.taggedFolders)) {
      if (entry.labelIds.length > 0) {
        totalLabeled += 1;
        for (const id of entry.labelIds) {
          counts.set(id, (counts.get(id) || 0) + 1);
        }
      }
    }
    return { counts, totalLabeled };
  }, [folderTagStore.taggedFolders]);

  const mediaBankIds = useMemo(
    () => new Set(mediaBankFiles.map((f) => getEffectiveFileId(f))),
    [mediaBankFiles]
  );

  const updateMediaAiStore = useCallback(
    (updater: (prev: MediaAiStoreState) => MediaAiStoreState) => {
      setMediaAiStore((prev) => {
        const next = updater(prev);
        mediaAiStoreRef.current = next;
        saveMediaAiStore(userCacheKey, next);
        return next;
      });
    },
    [userCacheKey]
  );

  const handleToggleAutoAnalyzeMedia = useCallback(
    (enabled: boolean) => {
      setAutoAnalyzeMedia(enabled);
      autoAnalyzeMediaRef.current = enabled;
      saveAutoAnalyzeMedia(userCacheKey, enabled);
    },
    [userCacheKey]
  );

  const handleAnalyzeMediaFiles = useCallback(
    async (
      files: DriveFile[],
      options?: {
        localFilesById?: Map<string, Blob>;
        manual?: boolean;
        force?: boolean;
      }
    ) => {
      const manual = Boolean(options?.manual);
      const force = Boolean(options?.force);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (manual) {
          pushToast({
            variant: 'warning',
            title: 'Offline mode',
            description: 'Reconnect to analyze media assets with Gemini AI.',
          });
        }
        return;
      }

      const uniqueQueue: DriveFile[] = [];
      const seen = new Set<string>();
      for (const file of files) {
        if (!getMediaKind(getEffectiveMimeType(file))) continue;
        const effectiveId = getEffectiveFileId(file);
        if (seen.has(effectiveId)) continue;
        if (inFlightAiIdsRef.current.has(effectiveId)) continue;
        if (!force && mediaAiStoreRef.current.analyses[effectiveId]) continue;
        seen.add(effectiveId);
        uniqueQueue.push(file);
      }

      if (uniqueQueue.length === 0) {
        if (manual) {
          pushToast({
            variant: 'info',
            title: 'Media already analyzed',
            description: 'Use Re-analyze on any asset card to refresh Gemini suggestions.',
          });
        }
        return;
      }

      const queueIds = uniqueQueue.map((f) => getEffectiveFileId(f));
      for (const id of queueIds) {
        inFlightAiIdsRef.current.add(id);
      }
      setAnalyzingMediaIds((prev) => {
        const next = new Set(prev);
        for (const id of queueIds) next.add(id);
        return next;
      });
      setMediaAiErrors((prev) => {
        const next = { ...prev };
        for (const id of queueIds) delete next[id];
        return next;
      });

      let succeeded = 0;
      let failed = 0;
      let completed = 0;
      let activeCount = 0;
      let firstError = '';
      const totalCount = uniqueQueue.length;

      if (totalCount > 1) {
        setMediaAiBatchProgress({
          total: totalCount,
          completed: 0,
          succeeded: 0,
          failed: 0,
          activeCount: Math.min(DEFAULT_AI_BATCH_CONCURRENCY, totalCount),
        });
      }

      await runConcurrentBatch(
        uniqueQueue,
        DEFAULT_AI_BATCH_CONCURRENCY,
        async (file) => {
          const effectiveId = getEffectiveFileId(file);
          activeCount += 1;
          if (totalCount > 1) {
            setMediaAiBatchProgress({
              total: totalCount,
              completed,
              succeeded,
              failed,
              activeCount,
            });
          }

          try {
            const localBlob = options?.localFilesById?.get(effectiveId);
            const inlineSample = await extractMediaInlineSample(file, localBlob);
            const reqPayload = buildAnalyzeMediaRequest(
              file,
              folderTagStoreRef.current.labels,
              inlineSample
            );
            if (!reqPayload) return;
            const analysis = await analyzeMediaWithGemini(reqPayload);
            updateMediaAiStore((prev) => upsertMediaAiAnalysis(prev, analysis));
            succeeded += 1;
          } catch (err) {
            failed += 1;
            const msg =
              err instanceof Error ? err.message : 'Unable to analyze media with Gemini.';
            if (!firstError) firstError = msg;
            setMediaAiErrors((prev) => ({ ...prev, [effectiveId]: msg }));
          } finally {
            activeCount = Math.max(0, activeCount - 1);
            completed += 1;
            inFlightAiIdsRef.current.delete(effectiveId);
            setAnalyzingMediaIds((prev) => {
              const next = new Set(prev);
              next.delete(effectiveId);
              return next;
            });
            if (totalCount > 1) {
              setMediaAiBatchProgress({
                total: totalCount,
                completed,
                succeeded,
                failed,
                activeCount,
              });
            }
          }
        }
      );

      if (totalCount > 1) {
        setMediaAiBatchProgress(null);
      }

      if (succeeded > 0 && (manual || activeSectionRef.current === 'media-bank')) {
        pushToast({
          variant: 'success',
          title: 'Gemini AI analysis complete',
          description:
            succeeded === 1
              ? `Generated descriptive tags and label suggestions for "${uniqueQueue[0].name}".`
              : `Generated descriptive tags and label suggestions for ${succeeded} media assets.`,
        });
      } else if (failed > 0 && manual) {
        pushToast({
          variant: 'error',
          title: 'Gemini analysis unavailable',
          description: firstError || 'Unable to analyze selected media assets.',
        });
      }
    },
    [pushToast, updateMediaAiStore]
  );

  const handleApplySuggestedLabel = useCallback(
    (file: DriveFile, labelName: string) => {
      const trimmed = labelName.trim();
      if (!trimmed) return;
      const existingLabel = folderTagStoreRef.current.labels.find(
        (l) => l.name.trim().toLowerCase() === trimmed.toLowerCase()
      );
      const targetLabel =
        existingLabel ||
        handleCreateLabel(
          trimmed,
          LABEL_COLOR_PALETTE[
            folderTagStoreRef.current.labels.length % LABEL_COLOR_PALETTE.length
          ].hex
        );

      handleToggleLabelForFolders([file], targetLabel.id, true);
      const effectiveId = getEffectiveFileId(file);
      updateMediaAiStore((prev) =>
        dismissSuggestedLabelFromAnalysis(prev, effectiveId, trimmed, false)
      );
      pushToast({
        variant: 'success',
        title: 'Label applied',
        description: `Labeled "${file.name}" as ${targetLabel.name}.`,
      });
    },
    [handleCreateLabel, handleToggleLabelForFolders, pushToast, updateMediaAiStore]
  );

  const handleSaveAutoTagRule = useCallback(
    (rule: AutoTagRule) => {
      const key = userCacheKeyRef.current;
      setAutoTagRules((prev) => {
        const next = [...prev.filter((r) => r.id !== rule.id), rule];
        saveAutoTagRules(key, next);
        autoTagRulesRef.current = next;
        if (!needsAuth && isOnline) {
          void saveCloudSyncSnapshot(
            buildFullCloudSyncPayload(folderTagStoreRef.current, mediaBankFilesRef.current)
          ).catch(() => {});
        }
        return next;
      });
    },
    [needsAuth, isOnline, buildFullCloudSyncPayload]
  );

  const handleToggleAutoTagRule = useCallback(
    (ruleId: string) => {
      const key = userCacheKeyRef.current;
      setAutoTagRules((prev) => {
        const next = prev.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
        saveAutoTagRules(key, next);
        autoTagRulesRef.current = next;
        return next;
      });
    },
    []
  );

  const handleDeleteAutoTagRule = useCallback((ruleId: string) => {
    const key = userCacheKeyRef.current;
    setAutoTagRules((prev) => {
      const next = prev.filter((r) => r.id !== ruleId);
      saveAutoTagRules(key, next);
      autoTagRulesRef.current = next;
      return next;
    });
  }, []);

  const handleRunAutoTagRulesOnCurrentFolder = useCallback(async () => {
    const activeRules = autoTagRulesRef.current.filter((r) => r.enabled);
    if (activeRules.length === 0) {
      pushToast({
        variant: 'info',
        title: 'No enabled auto-tag rules',
        description: 'Enable or add a rule in Settings first.',
      });
      return;
    }

    let targetFiles: DriveFile[] = mediaBankFilesRef.current;
    if (!needsAuth && isOnline) {
      try {
        const escapedFolderId = escapeDriveQueryLiteral(currentFolder.id);
        const res = await listDriveFiles({
          query: `'${escapedFolderId}' in parents and trashed = false`,
          pageSize: 100,
        });
        if (res.files.length > 0) {
          targetFiles = res.files;
        }
      } catch {
        // Fallback to Media Bank files if Drive fetch fails
      }
    }

    const labelNameById = new Map(
      folderTagStoreRef.current.labels.map((l) => [l.id, l.name])
    );
    const existingLabelsByFileId: Record<string, string[]> = {};
    for (const [fId, entry] of Object.entries(folderTagStoreRef.current.taggedFolders)) {
      existingLabelsByFileId[fId] = entry.labelIds
        .map((id) => labelNameById.get(id))
        .filter((name): name is string => Boolean(name));
    }

    const bankIdSet = new Set(mediaBankFilesRef.current.map((f) => f.id));
    const summary = evaluateAutoTagRules(
      targetFiles,
      activeRules,
      existingLabelsByFileId,
      bankIdSet
    );

    if (summary.totalFilesMatched === 0) {
      pushToast({
        variant: 'info',
        title: 'Auto-Tag Rules finished',
        description: `Scanned ${targetFiles.length} item${targetFiles.length === 1 ? '' : 's'} — no new tags or Media Bank matches.`,
      });
      return;
    }

    const filesForBank: DriveFile[] = [];
    for (const match of summary.matches) {
      for (const labelName of match.labelsToAdd) {
        const existingLabel = folderTagStoreRef.current.labels.find(
          (l) => l.name.trim().toLowerCase() === labelName.trim().toLowerCase()
        );
        const targetLabel =
          existingLabel ||
          handleCreateLabel(
            labelName,
            LABEL_COLOR_PALETTE[
              folderTagStoreRef.current.labels.length % LABEL_COLOR_PALETTE.length
            ].hex
          );
        handleToggleLabelForFolders([match.file], targetLabel.id, true);
      }
      if (match.shouldAddToMediaBank) {
        filesForBank.push(match.file);
      }
    }

    if (filesForBank.length > 0) {
      setMediaBankFiles((prev) => {
        const existingIds = new Set(prev.map((f) => f.id));
        const additions = filesForBank.filter((f) => !existingIds.has(f.id));
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    }

    pushToast({
      variant: 'success',
      title: `Auto-tagged ${summary.totalFilesMatched} file${summary.totalFilesMatched === 1 ? '' : 's'}`,
      description: `Applied ${summary.totalLabelsAdded} label${summary.totalLabelsAdded === 1 ? '' : 's'}${
        summary.totalBankAdditions > 0
          ? ` and added ${summary.totalBankAdditions} to Media Bank`
          : ''
      }.`,
    });
  }, [
    needsAuth,
    isOnline,
    currentFolder.id,
    handleCreateLabel,
    handleToggleLabelForFolders,
    pushToast,
  ]);

  const handleInspectStorageCategory = useCallback(
    (categoryId: StorageVisualizationSliceId) => {
      const categoryMap: Record<StorageVisualizationSliceId, FileCategoryFilter> = {
        video: 'video',
        image: 'image',
        audio: 'audio',
        documents: 'documents',
        other: 'all',
        free: 'all',
      };
      const targetCategory = categoryMap[categoryId] ?? 'all';
      setActiveSection('my-drive');
      setActiveSmartSearch({
        search: {
          id: `storage-slice-${categoryId}`,
          name: `Storage: ${categoryId}`,
          query: '',
          category: targetCategory,
          builtIn: true,
          createdAt: Date.now(),
        },
        nonce: Date.now(),
      });
    },
    []
  );

  const commandPaletteActions = useMemo<CommandPaletteAction[]>(
    () => [
      {
        id: 'nav-my-drive',
        title: 'Go to My Drive',
        subtitle: 'Browse root Google Drive folders and files',
        category: 'Navigation',
        keywords: ['drive', 'files', 'folders'],
        onSelect: () => setActiveSection('my-drive'),
      },
      {
        id: 'nav-media-bank',
        title: 'Open Media Bank',
        subtitle: `Curated media collection (${mediaBankFiles.length} items)`,
        category: 'Navigation',
        keywords: ['bank', 'clips', 'assets', 'ai'],
        onSelect: () => setActiveSection('media-bank'),
      },
      {
        id: 'nav-video-studio',
        title: 'Open Video Studio',
        subtitle: 'Timeline editor, Social Pack exports, and Export Log analytics',
        category: 'Video Studio',
        keywords: ['editor', 'render', 'timeline', 'export', 'video'],
        onSelect: () => setActiveSection('video-studio'),
      },
      {
        id: 'nav-drive-transfer',
        title: 'Open Drive Transfer',
        subtitle: 'Dual-pane folder transfer workspace',
        category: 'Google Drive',
        keywords: ['move', 'copy', 'transfer'],
        onSelect: () => setActiveSection('drive-transfer'),
      },
      {
        id: 'nav-labeled-folders',
        title: 'Open Labeled Folders',
        subtitle: 'Inspect custom workspace labels and smart tags',
        category: 'Google Drive',
        keywords: ['tags', 'labels'],
        onSelect: () => setActiveSection('labeled-folders'),
      },
      {
        id: 'nav-activity-log',
        title: 'Open Activity Log',
        subtitle: 'Audit recent Drive uploads, renames, and syncs',
        category: 'Navigation',
        keywords: ['history', 'audit', 'log'],
        onSelect: () => setActiveSection('activity-log'),
      },
      {
        id: 'nav-trash',
        title: 'Open Trash & Duplicates',
        subtitle: 'Reclaim storage or clean up duplicate files',
        category: 'Google Drive',
        keywords: ['trash', 'delete', 'storage', 'duplicates'],
        onSelect: () => setActiveSection('trash'),
      },
      {
        id: 'action-upload-panel',
        title: 'Toggle Upload Manager',
        subtitle: 'Upload files or folders with speed throttling',
        category: 'Google Drive',
        shortcut: 'U',
        keywords: ['upload', 'queue'],
        onSelect: () => setShowUploadPanel((v) => !v),
      },
      {
        id: 'action-duplicate-scan',
        title: 'Run Duplicate Cleanup Scanner',
        subtitle: 'Find exact MD5 duplicate files across Drive',
        category: 'Google Drive',
        keywords: ['duplicates', 'cleanup', 'storage'],
        onSelect: () => setShowDuplicateCleanupModal(true),
      },
      {
        id: 'action-run-autotag',
        title: 'Run Smart Auto-Tagging Rules',
        subtitle: `Evaluate ${autoTagRules.filter((r) => r.enabled).length} enabled rule(s) on current folder`,
        category: 'Google Drive',
        keywords: ['auto', 'tag', 'rules', 'labels'],
        onSelect: () => void handleRunAutoTagRulesOnCurrentFolder(),
      },
      {
        id: 'action-open-settings',
        title: 'Open Settings & Live Codec Diagnostics',
        subtitle: 'Profiles, GPU/WebCodecs diagnostics, Auto-Tag rules, Backup/Restore',
        category: 'Tools & Theme',
        shortcut: 'Alt+,',
        keywords: ['settings', 'diagnostics', 'codec', 'backup', 'profiles'],
        onSelect: () => setShowSettingsModal(true),
      },
      {
        id: 'action-shortcuts',
        title: 'Show Keyboard Shortcuts',
        subtitle: 'View all Drive, Media Bank, and Video Studio hotkeys',
        category: 'Tools & Theme',
        shortcut: '?',
        keywords: ['hotkeys', 'help'],
        onSelect: () => setShowShortcutsModal(true),
      },
      {
        id: 'theme-light',
        title: 'Switch to Light Theme',
        category: 'Tools & Theme',
        keywords: ['appearance', 'bright'],
        onSelect: () => handleChangeThemePreference('light'),
      },
      {
        id: 'theme-dark',
        title: 'Switch to Dark Theme',
        category: 'Tools & Theme',
        keywords: ['appearance', 'night'],
        onSelect: () => handleChangeThemePreference('dark'),
      },
      {
        id: 'theme-system',
        title: 'Match System Theme',
        category: 'Tools & Theme',
        keywords: ['appearance', 'os', 'auto'],
        onSelect: () => handleChangeThemePreference('system'),
      },
    ],
    [
      mediaBankFiles.length,
      autoTagRules,
      handleRunAutoTagRulesOnCurrentFolder,
      handleChangeThemePreference,
    ]
  );

  const handleDismissSuggestedLabel = useCallback(
    (fileId: string, labelName: string) => {
      updateMediaAiStore((prev) =>
        dismissSuggestedLabelFromAnalysis(prev, fileId, labelName, true)
      );
    },
    [updateMediaAiStore]
  );

  const handleRemoveMediaAiTag = useCallback(
    (fileId: string, tag: string) => {
      updateMediaAiStore((prev) => removeAiTagFromAnalysis(prev, fileId, tag));
    },
    [updateMediaAiStore]
  );

  const handleAddFilesToMediaBank = useCallback(
    (incoming: DriveFile[]) => {
      const valid = incoming.filter(
        (f) => getMediaKind(getEffectiveMimeType(f)) !== null
      );
      if (valid.length === 0) return;

      const existingIds = new Set(
        mediaBankFilesRef.current.map((f) => getEffectiveFileId(f))
      );
      const additions = valid.filter((f) => !existingIds.has(getEffectiveFileId(f)));

      if (additions.length > 0) {
        setMediaBankFiles((prev) => {
          const prevIds = new Set(prev.map((f) => getEffectiveFileId(f)));
          const deduped = additions.filter((f) => !prevIds.has(getEffectiveFileId(f)));
          if (deduped.length === 0) return prev;
          return [...deduped, ...prev];
        });
      }

      showToast(`Added ${valid.length} asset${valid.length > 1 ? 's' : ''} to Media Bank.`);

      if (autoAnalyzeMediaRef.current && additions.length > 0) {
        void handleAnalyzeMediaFiles(additions, { manual: false, force: false });
      }
    },
    [handleAnalyzeMediaFiles, showToast]
  );

  const handleRemoveFromMediaBank = useCallback((fileId: string) => {
    setMediaBankFiles((prev) => prev.filter((f) => f.id !== fileId));
  }, []);

  const handleMediaBankFilesRenamed = useCallback(
    (updatedFiles: DriveFile[], renameRecords: RenameRecord[]) => {
      const updatedMap = new Map(updatedFiles.map((f) => [f.id, f]));
      setMediaBankFiles((prev) => prev.map((f) => updatedMap.get(f.id) || f));
      setRefreshSignal((s) => s + 1);
      for (const rec of renameRecords) {
        handleLogActivity({
          action: 'rename',
          itemName: rec.newName,
          fileId: rec.id,
          details: `Batch rename: ${rec.oldName} → ${rec.newName}`,
          status: 'success',
        });
      }
      showToast(
        `Renamed ${updatedFiles.length} asset${updatedFiles.length === 1 ? '' : 's'} in Google Drive.`
      );
    },
    [handleLogActivity, showToast]
  );

  const handleMediaBankFileDuplicated = useCallback(
    (duplicatedFile: DriveFile, sourceFile: DriveFile) => {
      setMediaBankFiles((prev) => {
        const dupId = getEffectiveFileId(duplicatedFile);
        if (prev.some((f) => getEffectiveFileId(f) === dupId)) return prev;
        return [duplicatedFile, ...prev];
      });
      setRefreshSignal((s) => s + 1);
      pushToast({
        variant: 'success',
        title: 'File duplicated',
        description: `Created "${duplicatedFile.name}" from "${sourceFile.name}" in Google Drive.`,
      });
    },
    [pushToast]
  );

  const handleSendToVideoStudio = useCallback((files: DriveFile[]) => {
    const visualsAndAudio = files.filter(
      (f) => getMediaKind(getEffectiveMimeType(f)) !== null
    );
    if (visualsAndAudio.length > 0) {
      setPendingTimelineFiles(visualsAndAudio);
    }
    setActiveSection('video-studio');
  }, []);

  const currentRenderProfiles = useMemo(() => {
    void configRevision;
    return loadRenderProfiles(userCacheKey);
  }, [userCacheKey, configRevision]);

  const handleSaveRenderProfileFromSettings = useCallback(
    (input: UpsertRenderProfileInput): RenderProfile => {
      const existing = loadRenderProfiles(userCacheKey);
      const { profiles: next, saved } = upsertRenderProfile(existing, input);
      saveRenderProfiles(userCacheKey, next);
      setConfigRevision((r) => r + 1);
      pushToast({
        variant: 'success',
        title: input.id ? 'Export preset updated' : 'Export preset saved',
        description: `${saved.name} (${formatRenderProfileSummary(saved)})`,
      });
      return saved;
    },
    [userCacheKey, pushToast]
  );

  const handleDeleteRenderProfileFromSettings = useCallback(
    (profileId: string) => {
      const existing = loadRenderProfiles(userCacheKey);
      const target = existing.find((p) => p.id === profileId);
      const next = deleteRenderProfile(existing, profileId);
      saveRenderProfiles(userCacheKey, next);
      setConfigRevision((r) => r + 1);
      if (target) {
        pushToast({
          variant: 'info',
          title: 'Export preset deleted',
          description: `Removed "${target.name}" from custom video export presets.`,
        });
      }
    },
    [userCacheKey, pushToast]
  );

  const handleToggleDefaultRenderProfileFromSettings = useCallback(
    (profileId: string) => {
      const existing = loadRenderProfiles(userCacheKey);
      const target = existing.find((p) => p.id === profileId);
      if (!target) return;
      const nextDefaultId = target.isDefault ? null : profileId;
      const next = setDefaultRenderProfile(existing, nextDefaultId);
      saveRenderProfiles(userCacheKey, next);
      setConfigRevision((r) => r + 1);
      pushToast({
        variant: 'info',
        title: nextDefaultId ? 'Default export preset set' : 'Default export preset cleared',
        description: nextDefaultId
          ? `New Video Studio sessions will start with "${target.name}".`
          : `New Video Studio sessions will use the standard built-in preset.`,
      });
    },
    [userCacheKey, pushToast]
  );

  const handleRestoreConfigBackup = useCallback(
    (backup: DriveCutConfigBackup, mode: ConfigBackupRestoreMode) => {
      const restored = applyConfigBackupRestore(
        {
          folderTags: folderTagStoreRef.current,
          mediaBankFiles: mediaBankFilesRef.current,
          renderProfiles: loadRenderProfiles(userCacheKey),
        },
        backup,
        mode
      );

      setFolderTagStore(restored.folderTags);
      saveFolderTagStore(userCacheKey, restored.folderTags);
      void saveTagSnapshotCache(
        userCacheKey,
        restored.folderTags.labels,
        restored.folderTags.taggedFolders
      );

      setMediaBankFiles(restored.mediaBankFiles);
      saveRenderProfiles(userCacheKey, restored.renderProfiles);
      setConfigRevision((r) => r + 1);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setOfflineMetadataDirty(userCacheKey, true);
      } else if (!needsAuth) {
        void saveCloudSyncSnapshot(
          buildCloudSyncPayload(restored.folderTags, restored.mediaBankFiles)
        ).catch(() => {});
      }

      pushToast({
        variant: 'success',
        title: 'Configuration restored',
        description: `${restored.summary.labelsCount} labels · ${restored.summary.mediaBankCount} Media Bank items · ${restored.summary.renderProfilesCount} render profiles`,
      });
    },
    [userCacheKey, needsAuth, pushToast]
  );

  // Start throttled resumable upload with cross-refresh session recovery
  const runUploadTask = useCallback(
    async (task: UploadTask) => {
      const nextTasksStarted = uploadTasksRef.current.map((t) =>
        t.id === task.id ? { ...t, status: 'uploading' as const } : t
      );
      uploadTasksRef.current = nextTasksStarted;
      setUploadTasks(nextTasksStarted);
      const startAgg = computeAggregateUploadSpeed(nextTasksStarted);
      setUploadSpeedHistory((prev) =>
        prev.length === 0
          ? appendUploadSpeedSample(prev, {
              throughputBps: startAgg.throughputBps,
              limitBps: speedLimitBpsRef.current,
              activeUploads: startAgg.activeUploads,
            })
          : prev
      );

      const fingerprint = buildUploadFingerprint(task.file);
      const existingSession = findMatchingUploadSession(userCacheKey, task.file);
      let activeSessionUri = existingSession?.sessionUri || '';
      let lastSavedBytes = existingSession?.bytesUploaded || 0;

      try {
        const uploadedDriveFile = await resumableUploadWithSpeedControl(
          task.file,
          task.targetFolderId,
          {
            getSpeedLimitBps: () => speedLimitBpsRef.current,
            isPaused: () => pausedIdsRef.current.has(task.id),
            isCancelled: () => cancelledIdsRef.current.has(task.id),
            existingSessionUri: existingSession?.sessionUri,
            onSessionCreated: (sessionUri) => {
              activeSessionUri = sessionUri;
              const nextSessions = upsertPendingUploadSession(userCacheKey, {
                id: task.id,
                fingerprint,
                fileName: task.fileName,
                fileSize: task.fileSize,
                mimeType: task.mimeType,
                targetFolderId: task.targetFolderId,
                targetFolderName: task.targetFolderName,
                sessionUri,
                bytesUploaded: 0,
              });
              setRecoverableSessions(nextSessions);
            },
            onProgress: (bytesUploaded, measuredBytesPerSec) => {
              const progress =
                task.fileSize > 0
                  ? Math.min(100, (bytesUploaded / task.fileSize) * 100)
                  : 100;
              if (
                activeSessionUri &&
                bytesUploaded - lastSavedBytes >= 256 * 1024
              ) {
                lastSavedBytes = bytesUploaded;
                const nextSessions = upsertPendingUploadSession(userCacheKey, {
                  id: task.id,
                  fingerprint,
                  fileName: task.fileName,
                  fileSize: task.fileSize,
                  mimeType: task.mimeType,
                  targetFolderId: task.targetFolderId,
                  targetFolderName: task.targetFolderName,
                  sessionUri: activeSessionUri,
                  bytesUploaded,
                });
                setRecoverableSessions(nextSessions);
              }
              const nextTasksProgress = uploadTasksRef.current.map((t) =>
                t.id === task.id
                  ? {
                      ...t,
                      bytesUploaded,
                      progress,
                      measuredBytesPerSec,
                      status: pausedIdsRef.current.has(task.id)
                        ? ('paused' as const)
                        : ('uploading' as const),
                    }
                  : t
              );
              uploadTasksRef.current = nextTasksProgress;
              setUploadTasks(nextTasksProgress);
              const progressAgg = computeAggregateUploadSpeed(nextTasksProgress);
              setUploadSpeedHistory((hist) =>
                appendUploadSpeedSample(hist, {
                  throughputBps: progressAgg.throughputBps,
                  limitBps: speedLimitBpsRef.current,
                  activeUploads: progressAgg.activeUploads,
                })
              );
            },
          }
        );

        setRecoverableSessions(removePendingUploadSession(userCacheKey, fingerprint));
        const nextTasksDone = uploadTasksRef.current.map((t) =>
          t.id === task.id
            ? {
                ...t,
                bytesUploaded: task.fileSize,
                progress: 100,
                status: 'completed' as const,
                driveFile: uploadedDriveFile,
              }
            : t
        );
        uploadTasksRef.current = nextTasksDone;
        setUploadTasks(nextTasksDone);
        const doneAgg = computeAggregateUploadSpeed(nextTasksDone);
        setUploadSpeedHistory((hist) =>
          appendUploadSpeedSample(hist, {
            throughputBps: doneAgg.throughputBps,
            limitBps: speedLimitBpsRef.current,
            activeUploads: doneAgg.activeUploads,
          })
        );
        handleLogActivity({
          action: 'upload',
          itemName: task.fileName,
          folderName: task.targetFolderName,
          fileId: uploadedDriveFile.id,
          fileSize: task.fileSize,
          details: `Uploaded ${formatBytes(task.fileSize)} to ${task.targetFolderName}`,
          status: 'success',
        });
        pushToast({
          variant: 'success',
          title: 'Upload complete',
          description: `${task.fileName} (${formatBytes(task.fileSize)}) saved to ${task.targetFolderName}.`,
          action: {
            label: 'View in Folder',
            onClick: () => {
              setShowUploadPanel(false);
              setActiveSection('my-drive');
              setJumpToFolder({
                id: task.targetFolderId,
                name: task.targetFolderName,
                section: 'my-drive',
                nonce: Date.now(),
              });
            },
          },
        });
        setRefreshSignal((s) => s + 1);

        // When media is uploaded while working in Media Bank, add it to the bin and auto-analyze with Gemini
        if (
          activeSectionRef.current === 'media-bank' &&
          getMediaKind(getEffectiveMimeType(uploadedDriveFile)) !== null
        ) {
          const uploadedEffectiveId = getEffectiveFileId(uploadedDriveFile);
          setMediaBankFiles((prev) => {
            if (prev.some((f) => getEffectiveFileId(f) === uploadedEffectiveId)) {
              return prev;
            }
            return [uploadedDriveFile, ...prev];
          });
          if (autoAnalyzeMediaRef.current) {
            const localFilesById = new Map<string, Blob>([[uploadedEffectiveId, task.file]]);
            void handleAnalyzeMediaFiles([uploadedDriveFile], {
              localFilesById,
              manual: false,
              force: false,
            });
          }
        }
      } catch (err) {
        const isCancelled = cancelledIdsRef.current.has(task.id);
        const message = err instanceof Error ? err.message : 'Upload failed.';
        if (isCancelled) {
          setRecoverableSessions(removePendingUploadSession(userCacheKey, fingerprint));
        }
        if (err instanceof Error && err.name === 'DriveAuthError') {
          handleSessionExpired(message);
        }
        if (!isCancelled) {
          handleLogActivity({
            action: 'upload',
            itemName: task.fileName,
            folderName: task.targetFolderName,
            fileSize: task.fileSize,
            details: message,
            status: 'error',
          });
          pushToast({
            variant: 'error',
            title: 'Upload failed',
            description: `${task.fileName}: ${message}`,
          });
        }
        const nextTasksFailed = uploadTasksRef.current.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: isCancelled ? ('cancelled' as const) : ('error' as const),
                measuredBytesPerSec: 0,
                errorMessage: isCancelled ? undefined : message,
              }
            : t
        );
        uploadTasksRef.current = nextTasksFailed;
        setUploadTasks(nextTasksFailed);
        const failedAgg = computeAggregateUploadSpeed(nextTasksFailed);
        setUploadSpeedHistory((hist) =>
          appendUploadSpeedSample(hist, {
            throughputBps: failedAgg.throughputBps,
            limitBps: speedLimitBpsRef.current,
            activeUploads: failedAgg.activeUploads,
          })
        );
      }
    },
    [userCacheKey, handleSessionExpired, handleLogActivity, pushToast, handleAnalyzeMediaFiles]
  );

  const handleEnqueueBatchFiles = useCallback(
    (
      entries: Array<{
        file: File;
        targetFolder: { id: string; name: string };
        relativePath?: string;
        folderBatchId?: string;
        folderRootName?: string;
        createdFoldersCount?: number;
      }>
    ) => {
      if (entries.length === 0) return;
      const baseTime = Date.now();
      const newTasks: UploadTask[] = entries.map((entry, idx) => ({
        id: `${baseTime}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
        file: entry.file,
        fileName: entry.file.name,
        fileSize: entry.file.size,
        mimeType: entry.file.type || 'application/octet-stream',
        targetFolderId: entry.targetFolder.id,
        targetFolderName: entry.targetFolder.name,
        relativePath: entry.relativePath,
        folderBatchId: entry.folderBatchId,
        folderRootName: entry.folderRootName,
        createdFoldersCount: entry.createdFoldersCount,
        bytesUploaded: 0,
        progress: 0,
        measuredBytesPerSec: 0,
        status: 'queued',
        createdAt: baseTime,
      }));

      const combined = [...newTasks, ...uploadTasksRef.current];
      uploadTasksRef.current = combined;
      setUploadTasks(combined);
      for (const task of newTasks) {
        runUploadTask(task);
      }
    },
    [runUploadTask]
  );

  const handleEnqueueFiles = useCallback(
    (files: File[], targetFolder: { id: string; name: string }) => {
      handleEnqueueBatchFiles(files.map((file) => ({ file, targetFolder })));
    },
    [handleEnqueueBatchFiles]
  );

  const handleEnqueueFolderItems = useCallback(
    async (
      items: DroppedUploadItem[],
      targetFolder: { id: string; name: string },
      options?: { preserveStructure?: boolean }
    ) => {
      if (items.length === 0) return;

      const shouldPreserve =
        options?.preserveStructure !== false &&
        items.some((item) => item.relativeFolderParts.length > 0);

      if (!shouldPreserve) {
        handleEnqueueBatchFiles(
          items.map((item) => ({
            file: item.file,
            targetFolder,
          }))
        );
        return;
      }

      if (!isOnline) {
        pushToast({
          variant: 'error',
          title: 'Offline',
          description: 'Reconnect to Google Drive before uploading folder structures.',
        });
        return;
      }

      const hierarchy = await ensureDriveFolderHierarchy(items, targetFolder, {
        createFolderFn: createFolder,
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
          handleLogActivity({
            action: 'create-folder',
            itemName: created.name,
            folderName: parent.name,
            fileId: created.id,
            details: `Created folder inside ${parent.name} via folder upload`,
            status: 'success',
          });
        },
      });

      if (hierarchy.createdFolderCount > 0) {
        setRefreshSignal((s) => s + 1);
      }

      const batchMeta = inferFolderUploadBatchMeta(items);
      const folderBatchId = batchMeta.isFolderBatch
        ? `folder-batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : undefined;

      handleEnqueueBatchFiles(
        hierarchy.uploads.map((u) => ({
          file: u.file,
          targetFolder: u.targetFolder,
          relativePath: u.relativePath,
          folderBatchId,
          folderRootName: batchMeta.isFolderBatch ? batchMeta.folderRootName : undefined,
          createdFoldersCount: hierarchy.createdFolderCount,
        }))
      );

      pushToast({
        variant: 'info',
        title: 'Folder upload queued',
        description: summarizeBatchUploadDrop(
          hierarchy.uploads,
          hierarchy.createdFolderCount,
          targetFolder.name
        ),
      });
    },
    [handleEnqueueBatchFiles, handleLogActivity, isOnline, pushToast, userCacheKey]
  );

  const handlePauseTask = useCallback((id: string) => {
    pausedIdsRef.current.add(id);
    const nextTasks = uploadTasksRef.current.map((t) =>
      t.id === id ? { ...t, status: 'paused' as const, measuredBytesPerSec: 0 } : t
    );
    uploadTasksRef.current = nextTasks;
    setUploadTasks(nextTasks);
    const pausedAgg = computeAggregateUploadSpeed(nextTasks);
    setUploadSpeedHistory((hist) =>
      appendUploadSpeedSample(hist, {
        throughputBps: pausedAgg.throughputBps,
        limitBps: speedLimitBpsRef.current,
        activeUploads: pausedAgg.activeUploads,
      })
    );
  }, []);

  const handleResumeTask = useCallback((id: string) => {
    pausedIdsRef.current.delete(id);
    const nextTasks = uploadTasksRef.current.map((t) =>
      t.id === id ? { ...t, status: 'uploading' as const } : t
    );
    uploadTasksRef.current = nextTasks;
    setUploadTasks(nextTasks);
  }, []);

  const handleCancelTask = useCallback((id: string) => {
    cancelledIdsRef.current.add(id);
    pausedIdsRef.current.delete(id);
  }, []);

  const handlePauseFolderBatch = useCallback((batchId: string) => {
    const affectedIds = new Set(
      uploadTasksRef.current
        .filter(
          (t) =>
            t.folderBatchId === batchId &&
            (t.status === 'uploading' || t.status === 'queued')
        )
        .map((t) => t.id)
    );
    if (affectedIds.size === 0) return;
    for (const id of affectedIds) {
      pausedIdsRef.current.add(id);
    }
    const nextTasks = uploadTasksRef.current.map((t) =>
      affectedIds.has(t.id)
        ? { ...t, status: 'paused' as const, measuredBytesPerSec: 0 }
        : t
    );
    uploadTasksRef.current = nextTasks;
    setUploadTasks(nextTasks);
    const pausedAgg = computeAggregateUploadSpeed(nextTasks);
    setUploadSpeedHistory((hist) =>
      appendUploadSpeedSample(hist, {
        throughputBps: pausedAgg.throughputBps,
        limitBps: speedLimitBpsRef.current,
        activeUploads: pausedAgg.activeUploads,
      })
    );
  }, []);

  const handleResumeFolderBatch = useCallback((batchId: string) => {
    const affectedIds = new Set(
      uploadTasksRef.current
        .filter((t) => t.folderBatchId === batchId && t.status === 'paused')
        .map((t) => t.id)
    );
    if (affectedIds.size === 0) return;
    for (const id of affectedIds) {
      pausedIdsRef.current.delete(id);
    }
    const nextTasks = uploadTasksRef.current.map((t) =>
      affectedIds.has(t.id) ? { ...t, status: 'uploading' as const } : t
    );
    uploadTasksRef.current = nextTasks;
    setUploadTasks(nextTasks);
  }, []);

  const handleCancelFolderBatch = useCallback((batchId: string) => {
    for (const task of uploadTasksRef.current) {
      if (
        task.folderBatchId === batchId &&
        (task.status === 'uploading' ||
          task.status === 'paused' ||
          task.status === 'queued')
      ) {
        cancelledIdsRef.current.add(task.id);
        pausedIdsRef.current.delete(task.id);
      }
    }
  }, []);

  const handleClearFinishedUploads = useCallback(() => {
    setUploadTasks((prev) => {
      const remaining = prev.filter((t) =>
        ['queued', 'uploading', 'paused'].includes(t.status)
      );
      uploadTasksRef.current = remaining;
      return remaining;
    });
  }, []);

  const handleResetSpeedHistory = useCallback(() => {
    setUploadSpeedHistory([]);
  }, []);

  const handleViewInFolder = useCallback((folder: { id: string; name: string }) => {
    setShowUploadPanel(false);
    setActiveSection('my-drive');
    setJumpToFolder({
      id: folder.id || 'root',
      name: folder.name || 'My Drive',
      section: 'my-drive',
      nonce: Date.now(),
    });
  }, []);

  const handleUploadRenderedVideo = useCallback(
    (file: File, targetFolder: { id: string; name: string }) => {
      setPendingConfirmation({
        title: `Upload exported video to "${targetFolder.name}"?`,
        description:
          'Your rendered video will be uploaded to Google Drive using your active upload speed limit.',
        items: [`${file.name} → ${targetFolder.name}`],
        confirmLabel: 'Start Upload',
        onConfirm: () => {
          setShowUploadPanel(true);
          handleEnqueueFiles([file], targetFolder);
        },
      });
    },
    [handleEnqueueFiles]
  );

  const handleToggleDesktopRenderAlerts = useCallback(async () => {
    const currentPermission = getDesktopNotificationPermission();
    setDesktopNotificationPermission(currentPermission);

    if (currentPermission === 'unsupported') {
      pushToast({
        variant: 'info',
        title: 'Desktop notifications unavailable',
        description: 'This browser does not support the Desktop Notification API.',
      });
      return;
    }

    if (currentPermission === 'denied') {
      saveDesktopRenderAlertsEnabled(userCacheKey, false);
      setDesktopRenderAlertsEnabled(false);
      pushToast({
        variant: 'warning',
        title: 'Notifications blocked by browser',
        description:
          'Allow notifications for this site in your browser settings to receive desktop alerts when renders finish.',
      });
      return;
    }

    if (desktopRenderAlertsEnabledRef.current && currentPermission === 'granted') {
      saveDesktopRenderAlertsEnabled(userCacheKey, false);
      setDesktopRenderAlertsEnabled(false);
      pushToast({
        variant: 'info',
        title: 'Desktop render alerts paused',
        description: 'You will still see in-app toasts when exports finish.',
        durationMs: 3500,
      });
      return;
    }

    const permission =
      currentPermission === 'granted'
        ? 'granted'
        : await requestDesktopNotificationPermission();
    setDesktopNotificationPermission(permission);

    if (permission === 'granted') {
      saveDesktopRenderAlertsEnabled(userCacheKey, true);
      setDesktopRenderAlertsEnabled(true);
      pushToast({
        variant: 'success',
        title: 'Desktop render alerts enabled',
        description:
          'You will receive a desktop notification when a render job completes, even if the app is minimized.',
        durationMs: 4500,
      });
    } else if (permission === 'denied') {
      saveDesktopRenderAlertsEnabled(userCacheKey, false);
      setDesktopRenderAlertsEnabled(false);
      pushToast({
        variant: 'warning',
        title: 'Desktop notifications blocked',
        description:
          'Permission was declined. You can allow notifications anytime in your browser settings.',
      });
    }
  }, [pushToast, userCacheKey]);

  // Background Video Studio Render Queue handlers
  const handleEnqueueRenderJob = useCallback(
    (
      snapshot: RenderJobSnapshot,
      options?: { title?: string; onSwitchToWebm?: () => void }
    ): RenderQueueJob => {
      const job = createRenderQueueJob(snapshot, options?.title);
      if (options?.onSwitchToWebm) {
        renderSwitchToWebmRef.current.set(job.id, options.onSwitchToWebm);
      }
      setFloatingRenderQueueDismissed(false);
      setRenderQueue((prev) => enqueueRenderJob(prev, job));

      // Request Notification API permission on first render export if not yet configured
      if (
        !desktopNotifAutoPromptedRef.current &&
        !hasStoredDesktopRenderAlertsPreference(userCacheKey)
      ) {
        desktopNotifAutoPromptedRef.current = true;
        const perm = getDesktopNotificationPermission();
        if (perm === 'granted') {
          saveDesktopRenderAlertsEnabled(userCacheKey, true);
          setDesktopRenderAlertsEnabled(true);
          setDesktopNotificationPermission('granted');
        } else if (perm === 'default') {
          void requestDesktopNotificationPermission().then((nextPerm) => {
            setDesktopNotificationPermission(nextPerm);
            if (nextPerm === 'granted') {
              saveDesktopRenderAlertsEnabled(userCacheKey, true);
              setDesktopRenderAlertsEnabled(true);
            }
          });
        }
      }

      return job;
    },
    [userCacheKey]
  );

  const handleCancelRenderJob = useCallback((jobId: string) => {
    if (activeRenderJobIdRef.current === jobId) {
      activeRenderAbortRef.current = true;
    }
    setRenderQueue((prev) => cancelRenderJobInQueue(prev, jobId));
  }, []);

  const handleRemoveRenderJob = useCallback((jobId: string) => {
    if (activeRenderJobIdRef.current === jobId) {
      activeRenderAbortRef.current = true;
    }
    renderSwitchToWebmRef.current.delete(jobId);
    setRenderQueue((prev) => {
      const { nextQueue, removedJob } = removeRenderJob(prev, jobId);
      if (removedJob?.output?.url) {
        URL.revokeObjectURL(removedJob.output.url);
      }
      return nextQueue;
    });
  }, []);

  const handleRetryRenderJob = useCallback((jobId: string) => {
    setFloatingRenderQueueDismissed(false);
    setRenderQueue((prev) => requeueRenderJob(prev, jobId));
  }, []);

  const handleMoveQueuedRenderJob = useCallback(
    (jobId: string, direction: 'up' | 'down') => {
      setRenderQueue((prev) => moveQueuedRenderJob(prev, jobId, direction));
    },
    []
  );

  const handleToggleRenderQueuePause = useCallback(() => {
    setIsRenderQueuePaused((prev) => {
      const next = !prev;
      pushToast({
        variant: 'info',
        title: next ? 'Render queue paused' : 'Render queue resumed',
        description: next
          ? 'Active render will finish, then queued jobs will wait until resumed.'
          : 'Queued video renders will now process sequentially.',
        durationMs: 3000,
      });
      return next;
    });
  }, [pushToast]);

  const handleScheduleRenderQueueStart = useCallback(
    (delayMs: number | null) => {
      if (delayMs === null || delayMs <= 0) {
        setRenderQueueScheduledStartAt(null);
        setIsRenderQueuePaused(false);
        return;
      }
      setRenderQueueScheduledStartAt(Date.now() + delayMs);
      setIsRenderQueuePaused(false);
      pushToast({
        variant: 'info',
        title: `Render queue delayed by ${Math.round(delayMs / 60_000)}m`,
        description: 'Queued renders will automatically start when the countdown finishes.',
        durationMs: 3500,
      });
    },
    [pushToast]
  );

  const handleRetryAllFailedRenderJobs = useCallback(
    (fallbackToSafeWebm = false) => {
      setFloatingRenderQueueDismissed(false);
      setIsRenderQueuePaused(false);
      setRenderQueueScheduledStartAt(null);
      setRenderQueue((prev) =>
        retryAllFailedRenderJobs(prev, { fallbackToSafeWebm })
      );
      pushToast({
        variant: 'info',
        title: fallbackToSafeWebm
          ? 'Retrying failed jobs with Safe 1080p WebM'
          : 'Retrying failed render jobs',
        description: fallbackToSafeWebm
          ? 'Re-queued failed renders capped at 1080p VP8 WebM for maximum compatibility.'
          : 'All failed jobs were placed back into the render queue.',
        durationMs: 3500,
      });
    },
    [pushToast]
  );

  const handleSaveSmartSearch = useCallback(
    (input: {
      name: string;
      query: string;
      category: FileCategoryFilter;
      minSizeBytes?: number;
    }) => {
      setSavedDriveSearches((prev) => {
        const next = addSavedDriveSearch(prev, input);
        saveSavedDriveSearches(userCacheKeyRef.current, next);
        return next;
      });
      pushToast({
        variant: 'success',
        title: 'Smart search pinned',
        description: `Pinned "${input.name}" to Smart Searches in the sidebar.`,
        durationMs: 3000,
      });
    },
    [pushToast]
  );

  const handleRemoveSmartSearch = useCallback((searchId: string) => {
    setSavedDriveSearches((prev) => {
      const next = removeSavedDriveSearch(prev, searchId);
      saveSavedDriveSearches(userCacheKeyRef.current, next);
      return next;
    });
  }, []);

  const handleApplySmartSearch = useCallback((search: SavedDriveSearch) => {
    setActiveSection('my-drive');
    setActiveSmartSearch({ search, nonce: Date.now() });
  }, []);

  const handleApplyRoughCutFromMediaBank = useCallback(
    (plan: RoughCutPlan, files: DriveFile[]) => {
      setPendingRoughCutPlan({ plan, files, nonce: Date.now() });
      setActiveSection('video-studio');
    },
    []
  );

  const handleClearFinishedRenderJobs = useCallback(() => {
    setRenderQueue((prev) => {
      const { nextQueue, clearedJobs } = clearFinishedRenderJobs(prev);
      for (const job of clearedJobs) {
        renderSwitchToWebmRef.current.delete(job.id);
        if (job.output?.url) {
          URL.revokeObjectURL(job.output.url);
        }
      }
      return nextQueue;
    });
  }, []);

  // Process queued video renders sequentially in the background regardless of active tab
  useEffect(() => {
    if (isRenderQueuePaused) return;
    if (renderQueueScheduledStartAt !== null && Date.now() < renderQueueScheduledStartAt) {
      return;
    }
    if (activeRenderJobIdRef.current !== null) return;
    const nextJob = getNextQueuedRenderJob(renderQueue);
    if (!nextJob) return;

    activeRenderJobIdRef.current = nextJob.id;
    activeRenderAbortRef.current = false;

    const renderStartedAt = Date.now();
    setRenderQueue((prev) =>
      updateRenderJob(prev, nextJob.id, (job) => ({
        ...job,
        status: 'preparing',
        startedAt: renderStartedAt,
        progress: 0,
        error: undefined,
      }))
    );

    void (async () => {
      try {
        const output = await executeRenderQueueJob(nextJob, {
          onStage: (stage) => {
            if (activeRenderAbortRef.current) return;
            setRenderQueue((prev) =>
              updateRenderJob(prev, nextJob.id, (job) =>
                job.status === 'cancelled' ? job : { ...job, status: stage }
              )
            );
          },
          onPreparedClips: (preparedClips) => {
            if (activeRenderAbortRef.current) return;
            setRenderQueue((prev) =>
              updateRenderJob(prev, nextJob.id, (job) =>
                job.status === 'cancelled' ? job : { ...job, preparedClips }
              )
            );
          },
          onProgress: (metrics) => {
            if (activeRenderAbortRef.current) return;
            setRenderQueue((prev) =>
              updateRenderJob(prev, nextJob.id, (job) =>
                job.status === 'cancelled'
                  ? job
                  : {
                      ...job,
                      progress: metrics.progress,
                      remainingSeconds: metrics.remainingSeconds,
                      renderedSec: metrics.renderedSec,
                      renderedFrames: metrics.renderedFrames,
                      totalFrames: metrics.totalFrames,
                    }
              )
            );
          },
          shouldAbort: () => activeRenderAbortRef.current,
        });

        activeRenderJobIdRef.current = null;
        activeRenderAbortRef.current = false;
        setFloatingRenderQueueDismissed(false);

        const completedAt = Date.now();
        const shouldAutoUpload = Boolean(nextJob.snapshot.autoUploadToDrive);
        const finalDurationSec =
          typeof output.durationSec === 'number' &&
          Number.isFinite(output.durationSec) &&
          output.durationSec > 0
            ? output.durationSec
            : nextJob.snapshot.totalDurationSec;
        setRenderQueue((prev) =>
          updateRenderJob(prev, nextJob.id, (job) => ({
            ...job,
            status: 'completed',
            progress: 100,
            remainingSeconds: 0,
            renderedSec: finalDurationSec,
            renderedFrames: job.totalFrames,
            completedAt,
            output,
            error: undefined,
            autoUploadStatus: shouldAutoUpload ? 'uploading' : undefined,
          }))
        );

        if (shouldAutoUpload) {
          handleEnqueueFiles([output.file], nextJob.snapshot.destinationFolder);
          setRenderQueue((prev) =>
            updateRenderJob(prev, nextJob.id, (job) => ({
              ...job,
              autoUploadStatus: 'uploaded',
            }))
          );
        }

        handleRecordVideoExport(
          createVideoExportInputFromRenderJob(
            nextJob,
            output,
            completedAt,
            renderStartedAt
          )
        );

        pushToast(
          buildVideoRenderCompleteToast({
            fileName: output.file.name,
            fileSizeBytes: output.file.size,
            presetLabel: output.presetLabel,
            dimensions: output.dimensions,
            targetFolder: nextJob.snapshot.destinationFolder,
            onViewInFolder: (folder) => {
              handleViewInFolder(folder);
            },
            onDownload: () => {
              triggerRenderedVideoDownload(output.file);
            },
          })
        );

        sendDesktopRenderNotification(
          buildRenderCompleteDesktopNotification({
            fileName: output.file.name,
            fileSizeBytes: output.file.size,
            presetLabel: output.presetLabel,
            dimensions: output.dimensions,
            targetFolder: nextJob.snapshot.destinationFolder,
            jobId: nextJob.id,
          }),
          {
            enabled: desktopRenderAlertsEnabledRef.current,
            onClick: () => {
              setActiveSection('video-studio');
              setFloatingRenderQueueDismissed(false);
            },
          }
        );
      } catch (err) {
        activeRenderJobIdRef.current = null;
        activeRenderAbortRef.current = false;

        if (err instanceof ExportCancelledError) {
          setRenderQueue((prev) => cancelRenderJobInQueue(prev, nextJob.id));
          return;
        }

        const errMsg =
          err instanceof Error ? err.message : 'Failed to render video export.';
        const failedAt = Date.now();

        setRenderQueue((prev) =>
          updateRenderJob(prev, nextJob.id, (job) => ({
            ...job,
            status: 'failed',
            completedAt: failedAt,
            remainingSeconds: null,
            error: errMsg,
          }))
        );

        handleRecordVideoExport(
          createFailedVideoExportInputFromRenderJob(
            nextJob,
            errMsg,
            failedAt,
            renderStartedAt
          )
        );

        pushToast(
          buildVideoRenderFailedToast({
            reason: errMsg,
            presetLabel: nextJob.snapshot.presetLabel,
            exportFormat: nextJob.snapshot.exportFormat,
            onRetry: () => {
              handleRetryRenderJob(nextJob.id);
            },
            onSwitchToWebm:
              nextJob.snapshot.exportFormat === 'mp4'
                ? () => {
                    renderSwitchToWebmRef.current.get(nextJob.id)?.();
                  }
                : undefined,
          })
        );

        sendDesktopRenderNotification(
          buildRenderFailedDesktopNotification({
            reason: errMsg,
            presetLabel: nextJob.snapshot.presetLabel,
            exportFormat: nextJob.snapshot.exportFormat,
            jobId: nextJob.id,
          }),
          {
            enabled: desktopRenderAlertsEnabledRef.current,
            onlyWhenBackgrounded: true,
            onClick: () => {
              setActiveSection('video-studio');
              setFloatingRenderQueueDismissed(false);
            },
          }
        );
      }
    })();
  }, [
    renderQueue,
    isRenderQueuePaused,
    renderQueueScheduledStartAt,
    pushToast,
    handleViewInFolder,
    handleRetryRenderJob,
    handleRecordVideoExport,
    handleEnqueueFiles,
  ]);

  useEffect(() => {
    return () => {
      activeRenderAbortRef.current = true;
      for (const job of renderQueueRef.current) {
        if (job.output?.url) {
          URL.revokeObjectURL(job.output.url);
        }
      }
    };
  }, []);

  const activeTransfersCount = uploadTasks.filter(
    (t) => t.status === 'uploading' || t.status === 'queued' || t.status === 'paused'
  ).length;

  // Standalone Account-Free Client Review Portal (?review=<shareId>)
  if (activeReviewShareId) {
    return (
      <Suspense
        fallback={
          <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] dark:bg-slate-950 text-sm text-slate-500">
            Loading client review portal...
          </div>
        }
      >
        <PublicReviewPortal
          shareId={activeReviewShareId}
          onExitPortal={handleExitReviewPortal}
        />
      </Suspense>
    );
  }

  // Unauthenticated Welcome / Sign-In Screen
  if (needsAuth) {
    return (
      <div className="flex min-h-screen flex-col overflow-x-clip bg-[#F8FAFC] text-[#0F172A] dark:bg-slate-950 dark:text-slate-100">
        <header className="flex flex-wrap items-center justify-between gap-3 sm:gap-6 border-b border-slate-200 bg-white px-4 sm:px-6 py-3.5 sm:py-4 dark:border-slate-800 dark:bg-slate-900">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0">
            DriveCut Studio
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
            <span className="whitespace-nowrap shrink-0">Drive Organizer</span>
            <span className="whitespace-nowrap shrink-0">Shared Folders</span>
            <span className="whitespace-nowrap shrink-0">Bandwidth Control</span>
            <span className="whitespace-nowrap shrink-0">Media Bank</span>
          </nav>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="landing-plans-roi-btn"
              onClick={() => setShowLaunchPlansModal(true)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
            >
              Plans &amp; ROI
            </button>
            <GoogleSignInButton onClick={handleLogin} loading={authLoading} />
          </div>
        </header>

        {showLaunchPlansModal && (
          <Suspense fallback={null}>
            <LaunchPlansRoiModal
              open={showLaunchPlansModal}
              onClose={() => setShowLaunchPlansModal(false)}
            />
          </Suspense>
        )}

        <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-6 py-16">
          <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <h1
                className="font-display text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-5xl"
                style={{ textWrap: 'balance' }}
              >
                Organize shared Drive folders, throttle uploads, and cut videos from your media bank.
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-600 dark:text-slate-300">
                Connect your Google Drive account to sort My Drive and Shared With Me folders, create structured shortcuts, control upload speeds in real time, and assemble videos directly from Drive media assets.
              </p>

              {authError && (
                <div className="mt-5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300">
                  {authError}
                </div>
              )}

              <div className="mt-6 max-w-lg">
                <div
                  role="group"
                  aria-label="Choose Drive connection mode"
                  className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                >
                  {(
                    [
                      {
                        id: 'full-drive' as const,
                        label: 'Full Drive Workspace',
                        desc: 'Browse all folders, Shared Drives, and transfers',
                      },
                      {
                        id: 'instant-picker' as const,
                        label: 'Instant Picker Mode',
                        desc: 'Least-privilege access to files you explicitly pick',
                      },
                    ] as const
                  ).map((modeOpt) => {
                    const selected = driveAccessMode === modeOpt.id;
                    return (
                      <button
                        key={modeOpt.id}
                        type="button"
                        aria-pressed={selected}
                        data-testid={`signin-mode-${modeOpt.id}`}
                        onClick={() => handleChangeDriveAccessMode(modeOpt.id)}
                        className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? 'border-blue-600 bg-blue-50/80 dark:border-blue-500 dark:bg-blue-950/60 text-slate-900 dark:text-slate-100'
                            : 'border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        <span className="block text-xs font-semibold">
                          {modeOpt.label}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                          {modeOpt.desc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <GoogleSignInButton
                  onClick={handleLogin}
                  loading={authLoading}
                  label={
                    driveAccessMode === 'instant-picker'
                      ? 'Sign in with Google (Instant Picker)'
                      : 'Sign in with Google to Connect Drive'
                  }
                />
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:divide-slate-800">
                <div className="p-5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    01. Custom-Speed Resumable Uploads
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Cap upload bandwidth from 64 KB/s to Unlimited mid-transfer with pause, resume, and live throughput telemetry.
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    02. Shared Folder Sorting & Shortcuts
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Filter Shared With Me folders and Shared Drives by owner or media type, batch-organize files, and file shortcuts into My Drive.
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    03. Drive Media Bank & Video Studio
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    Pull images, video clips, and audio tracks straight from Drive folders into a storyboard timeline and export rendered videos.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#F8FAFC] text-[#0F172A] dark:bg-slate-950 dark:text-slate-100">
      {/* Top Bar with Global Drive Search */}
      <header className="flex h-16 shrink-0 items-center justify-between gap-6 border-b border-slate-200 bg-white px-6 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-6 shrink-0">
          <a
            href="#drive"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('my-drive');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
          >
            DriveCut Studio
          </a>

          <nav className="hidden lg:flex items-center gap-5 text-sm font-medium">
            {MAIN_TAB_SHORTCUTS.map((nav) => (
              <button
                key={nav.section}
                type="button"
                onClick={() => setActiveSection(nav.section)}
                title={`${nav.label} (${nav.shortcutLabel})`}
                aria-keyshortcuts={nav.shortcutLabel}
                className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                  activeSection === nav.section
                    ? 'border-blue-600 text-slate-900 dark:border-blue-400 dark:text-white font-semibold'
                    : 'border-transparent text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                }`}
              >
                {nav.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex flex-1 justify-center min-w-0 max-w-lg">
          <GlobalSearchBar
            onOpenFolder={(folder) => {
              const targetSection: Exclude<
                DriveSection,
                'labeled-folders' | 'activity-log' | 'media-bank' | 'video-studio' | 'trash' | 'drive-transfer'
              > = folder.driveId
                ? 'shared-drives'
                : folder.shared
                  ? 'shared-with-me'
                  : 'my-drive';
              setActiveSection(targetSection);
              setJumpToFolder({
                id: getEffectiveFileId(folder),
                name: folder.name,
                driveId: folder.driveId,
                section: targetSection,
                nonce: Date.now(),
              });
            }}
            onPreviewMedia={(file) => setGlobalPreviewFile(file)}
            onAddToMediaBank={(file) => handleAddFilesToMediaBank([file])}
            mediaBankIds={mediaBankIds}
            currentFolder={currentFolder}
            userCacheKey={userCacheKey}
            isOnline={isOnline}
            onSessionExpired={handleSessionExpired}
          />
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            data-testid="command-palette-trigger"
            onClick={() => setShowCommandPalette(true)}
            title="Command Palette (Ctrl+K / Cmd+K)"
            aria-label="Command Palette"
            aria-keyshortcuts="Control+K Meta+K"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white whitespace-nowrap shrink-0"
          >
            <Command className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <kbd className="hidden lg:inline font-mono text-[10px] text-slate-400 dark:text-slate-400">
              ⌘K
            </kbd>
          </button>
          <button
            type="button"
            data-testid="header-plans-roi-btn"
            onClick={() => setShowLaunchPlansModal(true)}
            title="Plans, ROI Calculator & Launch Checklist"
            className="hidden lg:inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white whitespace-nowrap shrink-0"
          >
            <span>Plans &amp; ROI</span>
          </button>
          <button
            type="button"
            onClick={() => setShowSettingsModal(true)}
            title="Workspace Settings (Alt+,)"
            aria-label="Settings"
            aria-keyshortcuts="Alt+,"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white whitespace-nowrap shrink-0"
          >
            <Settings className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
            <span className="hidden sm:inline">Settings</span>
          </button>
          <button
            type="button"
            onClick={() => setShowUploadPanel((v) => !v)}
            title="Toggle Upload Manager (U)"
            aria-keyshortcuts="u"
            aria-expanded={showUploadPanel}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>
              {activeTransfersCount > 0
                ? `Uploads (${activeTransfersCount})`
                : 'Upload'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Workspace: Sidebar + Viewport */}
      <div className="flex flex-1 min-h-0">
        {/* 248px Sidebar */}
        <aside className="hidden w-60 shrink-0 flex-col justify-between border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 md:flex">
          <div className="p-3 space-y-6 overflow-y-auto">
            <div>
              <p className="px-3 pb-2 text-xs font-semibold text-slate-400 dark:text-slate-500">
                Google Drive
              </p>
              <ul className="space-y-1">
                {[
                  { id: 'my-drive', label: 'My Drive', icon: HardDrive },
                  { id: 'shared-with-me', label: 'Shared with me', icon: Users },
                  { id: 'shared-drives', label: 'Shared Drives', icon: FolderHeart },
                  { id: 'starred', label: 'Starred', icon: Star },
                  { id: 'drive-transfer', label: 'Drive Transfer', icon: ArrowLeftRight },
                  { id: 'trash', label: 'Trash & Duplicates', icon: Trash2 },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = activeSection === item.id;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => setActiveSection(item.id as DriveSection)}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    </li>
                  );
                })}
                <li>
                  <button
                    type="button"
                    data-testid="sidebar-duplicate-cleanup-btn"
                    onClick={() => setShowDuplicateCleanupModal(true)}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100 whitespace-nowrap"
                  >
                    <Files className="h-4 w-4 shrink-0" />
                    <span>Duplicate Wizard</span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setActiveSection('activity-log')}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      activeSection === 'activity-log'
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <History className="h-4 w-4 shrink-0" />
                      <span>Activity Log</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                      {activityLog.length}
                    </span>
                  </button>
                </li>
              </ul>
            </div>

            <div>
              <p className="px-3 pb-2 text-xs font-semibold text-slate-400 dark:text-slate-500">
                Smart Searches
              </p>
              <ul className="space-y-1">
                {[...BUILT_IN_SMART_SEARCHES, ...savedDriveSearches].map((search) => (
                  <li key={search.id} className="group flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleApplySmartSearch(search)}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100 whitespace-nowrap"
                    >
                      <Bookmark className="h-3.5 w-3.5 shrink-0 text-blue-500 dark:text-blue-400" />
                      <span className="truncate">{search.name}</span>
                    </button>
                    {!search.builtIn && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSmartSearch(search.id)}
                        aria-label={`Remove saved search ${search.name}`}
                        className="rounded p-1 text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 dark:hover:bg-red-950/40"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <div className="flex items-center justify-between px-3 pb-2">
                <p className="text-xs font-semibold text-slate-400 dark:text-slate-500">
                  Folder Labels
                </p>
                <button
                  type="button"
                  onClick={() => setTagModalFolders([])}
                  className="text-[11px] font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
                >
                  Manage
                </button>
              </div>
              <ul className="space-y-1">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSidebarLabelId('all');
                      setActiveSection('labeled-folders');
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      activeSection === 'labeled-folders' &&
                      selectedSidebarLabelId === 'all'
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                      <span className="truncate">All Labeled</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                      {labelFolderCounts.totalLabeled}
                    </span>
                  </button>
                </li>
                {folderTagStore.labels.map((lbl) => {
                  const active =
                    activeSection === 'labeled-folders' &&
                    selectedSidebarLabelId === lbl.id;
                  const count = labelFolderCounts.counts.get(lbl.id) || 0;
                  return (
                    <li key={lbl.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedSidebarLabelId(lbl.id);
                          setActiveSection('labeled-folders');
                        }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                            : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Tag
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: lbl.color }}
                            fill={lbl.color}
                          />
                          <span className="truncate">{lbl.name}</span>
                        </span>
                        <span className="font-mono text-xs tabular-nums text-slate-400 dark:text-slate-500">
                          {count}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div>
              <p className="px-3 pb-2 text-xs font-semibold text-slate-400 dark:text-slate-500">
                Production
              </p>
              <ul className="space-y-1">
                <li>
                  <button
                    type="button"
                    onClick={() => setActiveSection('media-bank')}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      activeSection === 'media-bank'
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Layers className="h-4 w-4 shrink-0" />
                      <span>Media Bank</span>
                    </span>
                    <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                      {mediaBankFiles.length}
                    </span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setActiveSection('video-studio')}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                      activeSection === 'video-studio'
                        ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                    }`}
                  >
                    <Clapperboard className="h-4 w-4 shrink-0" />
                    <span>Video Studio</span>
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    data-testid="sidebar-google-picker-btn"
                    onClick={() => void handleOpenGooglePicker()}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/70 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
                  >
                    <Files className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    <span>Pick from Drive</span>
                  </button>
                </li>
              </ul>
            </div>

            {/* Active Upload Speed Summary */}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                  <Gauge className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Upload Cap
                </span>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                  {speedLimitBps === 0
                    ? 'Unlimited'
                    : speedLimitBps === 128 * 1024
                      ? 'Conservative'
                      : speedLimitBps === 2 * 1024 * 1024
                        ? 'Balanced'
                        : speedLimitBps === 10 * 1024 * 1024
                          ? 'High-Speed'
                          : formatSpeed(speedLimitBps)}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-1">
                {[
                  { label: '128K', title: 'Conservative (128 KB/s)', bps: 128 * 1024 },
                  { label: '2M', title: 'Balanced (2 MB/s)', bps: 2 * 1024 * 1024 },
                  { label: '10M', title: 'High-Speed (10 MB/s)', bps: 10 * 1024 * 1024 },
                  { label: 'Max', title: 'Unlimited', bps: 0 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    title={preset.title}
                    onClick={() => setSpeedLimitBps(preset.bps)}
                    className={`rounded py-1 font-mono text-[11px] font-semibold transition-colors ${
                      speedLimitBps === preset.bps
                        ? 'bg-blue-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setShowUploadPanel(true)}
                className="mt-2 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Open Upload Queue
              </button>
            </div>

            {/* Google Drive Storage Quota Monitor */}
            <Suspense
              fallback={
                <div className="h-24 animate-pulse rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/50" />
              }
            >
              <StorageQuotaMonitor
                quota={storageQuota}
                breakdown={storageBreakdown}
                loading={quotaLoading}
                breakdownLoading={breakdownLoading}
                error={quotaError}
                isOnline={isOnline}
                onRefresh={fetchStorageQuota}
                onInspectCategory={handleInspectStorageCategory}
                onOpenTrash={() => setActiveSection('trash')}
              />
            </Suspense>
          </div>

          {/* Account Footer */}
          <div className="border-t border-slate-200 p-3 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account avatar'}
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 rounded-full border border-slate-200 object-cover shrink-0 dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                    {(user?.displayName || user?.email || 'G')[0].toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {user?.displayName || 'Google User'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {user?.email || 'Connected'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowShortcutsModal(true)}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                  aria-keyshortcuts="?"
                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
                >
                  <Keyboard className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 shrink-0"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Mobile Bottom Switcher */}
        <div className="flex flex-1 flex-col min-w-0 min-h-0">
          <div className="flex items-center gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900 md:hidden">
            {[
              { id: 'my-drive', label: 'My Drive' },
              { id: 'shared-with-me', label: 'Shared' },
              { id: 'shared-drives', label: 'Team Drives' },
              { id: 'drive-transfer', label: 'Drive Transfer' },
              { id: 'trash', label: 'Trash' },
              { id: 'labeled-folders', label: 'Labels' },
              { id: 'activity-log', label: `Activity (${activityLog.length})` },
              { id: 'media-bank', label: `Media Bank (${mediaBankFiles.length})` },
              { id: 'video-studio', label: 'Video Studio' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id as DriveSection)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                  activeSection === tab.id
                    ? 'bg-blue-50 text-blue-700 font-semibold dark:bg-blue-950/60 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!isOnline && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-6 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
              <span className="flex items-center gap-2 font-medium">
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
                <span>
                  Offline mode — viewing cached Drive folders &amp; labels from IndexedDB. Live edits resume when reconnected.
                </span>
              </span>
              {cachedFolderCount > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-amber-800 dark:text-amber-300">
                  {cachedFolderCount} cached folder{cachedFolderCount === 1 ? '' : 's'}
                </span>
              )}
            </div>
          )}

          <main className="flex-1 min-h-0 overflow-hidden">
            <Suspense
              fallback={
                <div className="flex h-full items-center justify-center bg-white text-xs text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                  Loading workspace view...
                </div>
              }
            >
            {activeSection === 'media-bank' ? (
              <ErrorBoundary
                sectionName="Media Bank"
                resetKey={`${userCacheKey}-media-bank`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <MediaBankView
                  bankFiles={mediaBankFiles}
                  isOnline={isOnline}
                  shortcutCommand={mediaBankShortcutCmd}
                  folderLabels={folderTagStore.labels}
                  getFileLabelIds={getFolderLabelIds}
                  mediaAiStore={mediaAiStore}
                  analyzingMediaIds={analyzingMediaIds}
                  aiBatchProgress={mediaAiBatchProgress}
                  mediaAiErrors={mediaAiErrors}
                  autoAnalyzeEnabled={autoAnalyzeMedia}
                  onToggleAutoAnalyze={handleToggleAutoAnalyzeMedia}
                  onAnalyzeMediaFiles={(files, force) =>
                    void handleAnalyzeMediaFiles(files, { manual: true, force })
                  }
                  onApplySuggestedLabel={handleApplySuggestedLabel}
                  onDismissSuggestedLabel={handleDismissSuggestedLabel}
                  onRemoveAiTag={handleRemoveMediaAiTag}
                  onRemoveWorkspaceLabel={handleRemoveLabelFromEntry}
                  onAddFilesToBank={handleAddFilesToMediaBank}
                  onRemoveFromBank={handleRemoveFromMediaBank}
                  onFilesRenamed={handleMediaBankFilesRenamed}
                  onFileDuplicated={handleMediaBankFileDuplicated}
                  onSendToVideoStudio={handleSendToVideoStudio}
                  onApplyRoughCut={handleApplyRoughCutFromMediaBank}
                  onOpenUpload={() => setShowUploadPanel(true)}
                  onNotify={pushToast}
                  onSessionExpired={handleSessionExpired}
                />
              </ErrorBoundary>
            ) : activeSection === 'video-studio' ? (
              <ErrorBoundary
                sectionName="Video Studio"
                resetKey={`${userCacheKey}-video-studio`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <VideoStudioView
                  bankFiles={mediaBankFiles}
                  initialTimelineFiles={pendingTimelineFiles}
                  userCacheKey={userCacheKey}
                  configRevision={configRevision}
                  isDarkTheme={resolvedTheme === 'dark'}
                  hardwareAccelerationEnabled={hardwareAccelerationEnabled}
                  destinationFolder={currentFolder}
                  shortcutCommand={videoStudioShortcutCmd}
                  renderQueue={renderQueue}
                  onEnqueueRenderJob={handleEnqueueRenderJob}
                  onCancelRenderJob={handleCancelRenderJob}
                  onRemoveRenderJob={handleRemoveRenderJob}
                  onRetryRenderJob={handleRetryRenderJob}
                  onMoveQueuedRenderJob={handleMoveQueuedRenderJob}
                  onClearFinishedRenderJobs={handleClearFinishedRenderJobs}
                  renderQueuePaused={isRenderQueuePaused}
                  renderQueueScheduledStartAt={renderQueueScheduledStartAt}
                  onToggleRenderQueuePause={handleToggleRenderQueuePause}
                  onScheduleRenderQueueStart={handleScheduleRenderQueueStart}
                  onRetryAllFailedRenderJobs={handleRetryAllFailedRenderJobs}
                  onClearInitialTimelineFiles={() => setPendingTimelineFiles([])}
                  onGoToMediaBank={() => setActiveSection('media-bank')}
                  onUploadRenderedVideo={handleUploadRenderedVideo}
                  onRequestDriveUpload={(file) => setPendingRenderUploadFile(file)}
                  onViewInFolder={handleViewInFolder}
                  onNotify={pushToast}
                  onRenderProfilesChanged={() => setConfigRevision((r) => r + 1)}
                  onOpenSettings={() => setShowSettingsModal(true)}
                  desktopAlertsActive={
                    desktopRenderAlertsEnabled &&
                    desktopNotificationPermission === 'granted'
                  }
                  desktopNotificationPermission={desktopNotificationPermission}
                  onToggleDesktopAlerts={() => void handleToggleDesktopRenderAlerts()}
                  videoExportLog={videoExportLog}
                  onRecordVideoExport={handleRecordVideoExport}
                  onDeleteVideoExportLogEntry={handleDeleteVideoExportLogEntry}
                  onUpdateVideoExportLogEntryNote={handleUpdateVideoExportLogEntryNote}
                  onClearVideoExportLog={handleClearVideoExportLog}
                  onImportVideoExportLogEntries={handleImportVideoExportLogEntries}
                  mediaAiById={mediaAiStore.analyses}
                  pendingRoughCutPlan={pendingRoughCutPlan}
                  onClearPendingRoughCutPlan={() => setPendingRoughCutPlan(null)}
                  editorDisplayName={user?.displayName || user?.email || 'DriveCut Editor'}
                  onOpenReviewPortal={handleOpenReviewPortal}
                  onSaveStudioRecording={async (file, targetFolder, addToTimeline) => {
                    handleUploadRenderedVideo(file, targetFolder);
                    if (addToTimeline) {
                      const localDriveStub: DriveFile = {
                        id: `rec-${Date.now()}`,
                        name: file.name,
                        mimeType: file.type || 'video/webm',
                        size: String(file.size),
                        modifiedTime: new Date().toISOString(),
                      };
                      handleAddFilesToMediaBank([localDriveStub]);
                      setPendingTimelineFiles((prev) => [...prev, localDriveStub]);
                    }
                    pushToast({
                      variant: 'success',
                      title: 'Studio recording queued for Drive',
                      description: addToTimeline
                        ? `Uploading "${file.name}" to ${targetFolder.name} and adding to your timeline.`
                        : `Uploading "${file.name}" to ${targetFolder.name}.`,
                    });
                  }}
                />
              </ErrorBoundary>
            ) : activeSection === 'activity-log' ? (
              <ErrorBoundary
                sectionName="Activity Log"
                resetKey={`${userCacheKey}-activity-log`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <ActivityLogView
                  entries={activityLog}
                  onClearHistory={handleRequestClearActivityLog}
                  onGoToDrive={() => setActiveSection('my-drive')}
                  onOpenUpload={() => setShowUploadPanel(true)}
                  onNotify={pushToast}
                />
              </ErrorBoundary>
            ) : activeSection === 'labeled-folders' ? (
              <ErrorBoundary
                sectionName="Labeled Folders"
                resetKey={`${userCacheKey}-labeled-folders`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <LabeledFoldersView
                  labels={folderTagStore.labels}
                  taggedFolders={folderTagStore.taggedFolders}
                  selectedLabelId={selectedSidebarLabelId}
                  isOnline={isOnline}
                  onSelectLabelId={setSelectedSidebarLabelId}
                  onOpenFolderEntry={(entry) => {
                    setActiveSection(entry.section);
                    const isFileEntry =
                      Boolean(entry.mimeType) &&
                      entry.mimeType !== 'application/vnd.google-apps.folder';
                    if (isFileEntry) {
                      if (entry.parentFolderId && entry.parentFolderId !== 'root') {
                        setJumpToFolder({
                          id: entry.parentFolderId,
                          name: entry.folderName,
                          driveId: entry.driveId,
                          section: entry.section,
                          nonce: Date.now(),
                        });
                      } else {
                        setJumpToFolder(null);
                      }
                      return;
                    }
                    setJumpToFolder({
                      id: entry.folderId,
                      name: entry.folderName,
                      driveId: entry.driveId,
                      section: entry.section,
                      nonce: Date.now(),
                    });
                  }}
                  onRemoveLabelFromEntry={handleRemoveLabelFromEntry}
                  onManageLabels={() => setTagModalFolders([])}
                />
              </ErrorBoundary>
            ) : activeSection === 'trash' ? (
              <ErrorBoundary
                sectionName="Trash & Duplicates"
                resetKey={`${userCacheKey}-trash`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <TrashView
                  isOnline={isOnline}
                  mediaBankFiles={mediaBankFiles}
                  onRemoveFromMediaBank={(fileIds) => {
                    const idSet = new Set(fileIds);
                    setMediaBankFiles((prev) => prev.filter((f) => !idSet.has(f.id)));
                  }}
                  onRequestConfirmation={setPendingConfirmation}
                  onLogActivity={handleLogActivity}
                  onNotify={pushToast}
                  onSessionExpired={handleSessionExpired}
                  onDriveMutated={() => setRefreshSignal((s) => s + 1)}
                />
              </ErrorBoundary>
            ) : activeSection === 'drive-transfer' ? (
              <ErrorBoundary
                sectionName="Drive Transfer"
                resetKey={`${userCacheKey}-drive-transfer`}
                onReturnToSafeView={() => setActiveSection('my-drive')}
              >
                <DriveTransferView
                  isOnline={isOnline}
                  initialSourceFiles={transferInitialFiles}
                  onClearInitialSourceFiles={() => setTransferInitialFiles([])}
                  onRequestConfirmation={setPendingConfirmation}
                  onLogActivity={handleLogActivity}
                  onNotify={pushToast}
                  onDriveMutated={() => setRefreshSignal((s) => s + 1)}
                />
              </ErrorBoundary>
            ) : (
              <ErrorBoundary
                sectionName={
                  activeSection === 'shared-with-me'
                    ? 'Shared with me'
                    : activeSection === 'shared-drives'
                      ? 'Shared Drives'
                      : activeSection === 'starred'
                        ? 'Starred'
                        : 'My Drive'
                }
                resetKey={`${userCacheKey}-${activeSection}`}
                onReturnToSafeView={
                  activeSection === 'my-drive'
                    ? undefined
                    : () => setActiveSection('my-drive')
                }
              >
                <DriveBrowser
                  section={activeSection}
                  userCacheKey={userCacheKey}
                  isOnline={isOnline}
                  onRequestConfirmation={setPendingConfirmation}
                  onOpenUploadForFolder={(folder) => {
                    setCurrentFolder(folder);
                    setShowUploadPanel(true);
                  }}
                  onOpenDriveTransfer={(files) => {
                    setTransferInitialFiles(files);
                    setActiveSection('drive-transfer');
                  }}
                  onBatchDropUpload={(
                    items: ResolvedBatchUploadItem[],
                    meta: { createdFolders: number; rootTarget: { id: string; name: string } }
                  ) => {
                    setCurrentFolder(meta.rootTarget);
                    setShowUploadPanel(true);
                    const batchMeta = inferFolderUploadBatchMeta(items);
                    const folderBatchId = batchMeta.isFolderBatch
                      ? `folder-batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
                      : undefined;
                    handleEnqueueBatchFiles(
                      items.map((item) => ({
                        file: item.file,
                        targetFolder: item.targetFolder,
                        relativePath: item.relativePath,
                        folderBatchId,
                        folderRootName: batchMeta.isFolderBatch
                          ? batchMeta.folderRootName
                          : undefined,
                        createdFoldersCount: meta.createdFolders,
                      }))
                    );
                    pushToast({
                      variant: 'info',
                      title: batchMeta.isFolderBatch
                        ? 'Folder upload queued'
                        : 'Batch upload queued',
                      description: summarizeBatchUploadDrop(
                        items,
                        meta.createdFolders,
                        meta.rootTarget.name
                      ),
                    });
                  }}
                  onAddFilesToMediaBank={handleAddFilesToMediaBank}
                  mediaBankIds={mediaBankIds}
                  folderLabels={folderTagStore.labels}
                  getFolderLabelIds={getFolderLabelIds}
                  onOpenTagFolders={(folders) => setTagModalFolders(folders)}
                  onFolderRenamed={handleFolderRenamedSync}
                  onFolderTrashed={handleFolderTrashedSync}
                  onFilesRenamed={(updatedFiles) => {
                    const updatedMap = new Map(updatedFiles.map((f) => [f.id, f]));
                    setMediaBankFiles((prev) =>
                      prev.map((f) => updatedMap.get(f.id) || f)
                    );
                    for (const updated of updatedFiles) {
                      handleFolderRenamedSync(getEffectiveFileId(updated), updated.name);
                    }
                    pushToast({
                      variant: 'success',
                      title: 'Batch rename complete',
                      description: `Renamed ${updatedFiles.length} item${
                        updatedFiles.length === 1 ? '' : 's'
                      } in Google Drive.`,
                    });
                  }}
                  onFilesDeleted={(deletedFiles, mode) => {
                    const deletedIdSet = new Set(deletedFiles.map((f) => f.id));
                    setMediaBankFiles((prev) =>
                      prev.filter((f) => !deletedIdSet.has(f.id))
                    );
                    const count = deletedFiles.length;
                    pushToast({
                      variant: 'success',
                      title:
                        mode === 'permanent'
                          ? `Permanently deleted ${count} item${count === 1 ? '' : 's'}`
                          : `Moved ${count} item${count === 1 ? '' : 's'} to Trash`,
                      description:
                        mode === 'permanent'
                          ? 'Selected items were permanently removed from Google Drive.'
                          : 'You can review or restore removed items anytime in Trash & Duplicates.',
                      action:
                        mode === 'trash'
                          ? {
                              label: 'Open Trash',
                              onClick: () => setActiveSection('trash'),
                            }
                          : undefined,
                    });
                  }}
                  onFilesDuplicated={(duplicatedFiles) => {
                    const count = duplicatedFiles.length;
                    pushToast({
                      variant: 'success',
                      title:
                        count === 1
                          ? 'File duplicated'
                          : `Duplicated ${count} files`,
                      description:
                        count === 1
                          ? `Created "${duplicatedFiles[0].name}" in Google Drive.`
                          : `Created ${count} file copies in the current Google Drive folder.`,
                    });
                  }}
                  onFilesMoved={(movedFiles, destination) => {
                    const count = movedFiles.length;
                    pushToast({
                      variant: 'success',
                      title:
                        count === 1
                          ? 'Item moved'
                          : `Moved ${count} items`,
                      description: `Moved to "${destination.name}" in Google Drive.`,
                    });
                  }}
                  onLogActivity={handleLogActivity}
                  refreshSignal={refreshSignal}
                  jumpToFolder={jumpToFolder}
                  onConsumeJumpToFolder={() => setJumpToFolder(null)}
                  onCurrentFolderChange={setCurrentFolder}
                  onSessionExpired={handleSessionExpired}
                  onCacheSynced={({ syncedFolders }) => {
                    setCachedFolderCount((prev) => Math.max(prev, syncedFolders));
                  }}
                  onOfflineMutationQueued={(count) => {
                    wasOfflineRef.current = true;
                    pushToast({
                      variant: 'info',
                      title: 'Star queued for Offline Sync',
                      description: `${count} offline edit${count === 1 ? '' : 's'} will automatically sync to Google Drive when you reconnect.`,
                      durationMs: 3500,
                    });
                  }}
                  activeSmartSearch={activeSmartSearch}
                  onSaveCurrentSearch={handleSaveSmartSearch}
                />
              </ErrorBoundary>
            )}
            </Suspense>
          </main>
        </div>
      </div>

      {/* Upload Manager Drawer */}
      {(showUploadPanel || uploadTasks.length > 0 || recoverableSessions.length > 0) && (
        <Suspense fallback={null}>
          <UploadManagerPanel
            key={user?.uid || 'anon'}
            isOpen={showUploadPanel}
            onClose={() => setShowUploadPanel(false)}
            tasks={uploadTasks}
            recoverableSessions={recoverableSessions}
            onDismissRecoverableSession={(id) => {
              setRecoverableSessions(removePendingUploadSession(userCacheKey, id));
            }}
            speedLimitBps={speedLimitBps}
            onChangeSpeedLimitBps={setSpeedLimitBps}
            speedHistory={uploadSpeedHistory}
            onResetSpeedHistory={handleResetSpeedHistory}
            defaultTargetFolder={currentFolder}
            userCacheKey={userCacheKey}
            isOnline={isOnline}
            onEnqueueFiles={handleEnqueueFiles}
            onEnqueueFolderItems={handleEnqueueFolderItems}
            onPauseTask={handlePauseTask}
            onResumeTask={handleResumeTask}
            onCancelTask={handleCancelTask}
            onPauseFolderBatch={handlePauseFolderBatch}
            onResumeFolderBatch={handleResumeFolderBatch}
            onCancelFolderBatch={handleCancelFolderBatch}
            onClearFinished={handleClearFinishedUploads}
          />
        </Suspense>
      )}

      {/* Global Background Render Queue Dock (visible while browsing Media Bank / Drive) */}
      {activeSection !== 'video-studio' &&
        !showUploadPanel &&
        renderQueue.length > 0 &&
        !floatingRenderQueueDismissed && (
          <Suspense fallback={null}>
            <RenderQueuePanel
              mode="floating"
              jobs={renderQueue}
              collapsed={floatingRenderQueueCollapsed}
              onToggleCollapse={() => setFloatingRenderQueueCollapsed((c) => !c)}
              onDismissFloating={() => setFloatingRenderQueueDismissed(true)}
              onOpenVideoStudio={() => setActiveSection('video-studio')}
              onCancelJob={handleCancelRenderJob}
              onRemoveJob={handleRemoveRenderJob}
              onRetryJob={handleRetryRenderJob}
              onMoveQueuedJob={handleMoveQueuedRenderJob}
              onUploadRenderedFile={(file) => setPendingRenderUploadFile(file)}
              onClearFinished={handleClearFinishedRenderJobs}
              onNotify={pushToast}
              desktopAlertsActive={
                desktopRenderAlertsEnabled &&
                desktopNotificationPermission === 'granted'
              }
              desktopNotificationPermission={desktopNotificationPermission}
              onToggleDesktopAlerts={() => void handleToggleDesktopRenderAlerts()}
              isPaused={isRenderQueuePaused}
              scheduledStartAt={renderQueueScheduledStartAt}
              onTogglePause={handleToggleRenderQueuePause}
              onScheduleStart={handleScheduleRenderQueueStart}
              onRetryAllFailed={handleRetryAllFailedRenderJobs}
            />
          </Suspense>
        )}

      {showDuplicateCleanupModal && (
        <Suspense fallback={null}>
          <DuplicateCleanupModal
            isOpen={showDuplicateCleanupModal}
            mediaBankFiles={mediaBankFiles}
            onFilesTrashed={(trashedIds) => {
              const idSet = new Set(trashedIds);
              setMediaBankFiles((prev) => prev.filter((f) => !idSet.has(f.id)));
              setRefreshSignal((s) => s + 1);
            }}
            onNotify={pushToast}
            onClose={() => setShowDuplicateCleanupModal(false)}
          />
        </Suspense>
      )}

      {/* Explicit Confirmation Modal for all Mutating/Destructive Drive API calls */}
      <ConfirmationModal
        confirmation={pendingConfirmation}
        onClose={() => setPendingConfirmation(null)}
      />

      {globalPreviewFile && (
        <Suspense fallback={null}>
          <MediaPreviewModal
            file={globalPreviewFile}
            comparableFiles={mediaBankFiles}
            onClose={() => setGlobalPreviewFile(null)}
            onAddToMediaBank={(f) => handleAddFilesToMediaBank([f])}
          />
        </Suspense>
      )}

      {tagModalFolders !== null && (
        <Suspense fallback={null}>
          <FolderTagModal
            isOpen={tagModalFolders !== null}
            folders={tagModalFolders || []}
            labels={folderTagStore.labels}
            getFolderLabelIds={getFolderLabelIds}
            onToggleLabelForFolders={handleToggleLabelForFolders}
            onCreateLabel={handleCreateLabel}
            onUpdateLabel={handleUpdateLabel}
            onDeleteLabel={handleDeleteLabel}
            onClose={() => setTagModalFolders(null)}
          />
        </Suspense>
      )}

      {pendingRenderUploadFile !== null && (
        <Suspense fallback={null}>
          <FolderPickerModal
            isOpen={pendingRenderUploadFile !== null}
            userCacheKey={userCacheKey}
            isOnline={isOnline}
            title="Upload Rendered Video to Google Drive"
            confirmLabel="Upload Video Here"
            onClose={() => setPendingRenderUploadFile(null)}
            onSelect={(folder) => {
              const file = pendingRenderUploadFile;
              setPendingRenderUploadFile(null);
              if (file) {
                handleUploadRenderedVideo(file, {
                  id: folder.id,
                  name: folder.name,
                });
              }
            }}
          />
        </Suspense>
      )}

      {showShortcutsModal && (
        <Suspense fallback={null}>
          <KeyboardShortcutsModal
            isOpen={showShortcutsModal}
            onClose={() => setShowShortcutsModal(false)}
            activeSection={activeSection}
          />
        </Suspense>
      )}

      {showSettingsModal && (
        <Suspense fallback={null}>
          <SettingsModal
            isOpen={showSettingsModal}
            onClose={() => setShowSettingsModal(false)}
            userEmail={user?.email}
            userDisplayName={user?.displayName}
            folderTags={folderTagStore}
            mediaBankFiles={mediaBankFiles}
            renderProfiles={currentRenderProfiles}
            themePreference={themePreference}
            resolvedTheme={resolvedTheme}
            onChangeThemePreference={handleChangeThemePreference}
            hardwareAccelerationEnabled={hardwareAccelerationEnabled}
            onChangeHardwareAcceleration={handleChangeHardwareAcceleration}
            desktopRenderAlertsEnabled={desktopRenderAlertsEnabled}
            desktopNotificationPermission={desktopNotificationPermission}
            onToggleDesktopRenderAlerts={() => void handleToggleDesktopRenderAlerts()}
            onSaveRenderProfile={handleSaveRenderProfileFromSettings}
            onDeleteRenderProfile={handleDeleteRenderProfileFromSettings}
            onToggleDefaultRenderProfile={handleToggleDefaultRenderProfileFromSettings}
            onRestoreBackup={handleRestoreConfigBackup}
            onExported={(filename, countsLabel) => {
              pushToast({
                variant: 'success',
                title: 'Configuration exported',
                description: `Saved ${filename} (${countsLabel}).`,
              });
            }}
            autoTagRules={autoTagRules}
            onSaveAutoTagRule={handleSaveAutoTagRule}
            onToggleAutoTagRule={handleToggleAutoTagRule}
            onDeleteAutoTagRule={handleDeleteAutoTagRule}
            onRunAutoTagRulesNow={() => void handleRunAutoTagRulesOnCurrentFolder()}
            driveAccessMode={driveAccessMode}
            onChangeDriveAccessMode={handleChangeDriveAccessMode}
            onOpenGooglePicker={() => void handleOpenGooglePicker()}
          />
        </Suspense>
      )}

      {showCommandPalette && (
        <Suspense fallback={null}>
          <CommandPaletteModal
            isOpen={showCommandPalette}
            actions={commandPaletteActions}
            onClose={() => setShowCommandPalette(false)}
          />
        </Suspense>
      )}

      {showLaunchPlansModal && (
        <Suspense fallback={null}>
          <LaunchPlansRoiModal
            open={showLaunchPlansModal}
            onClose={() => setShowLaunchPlansModal(false)}
          />
        </Suspense>
      )}

      {/* Stacked Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
