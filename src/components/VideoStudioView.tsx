import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  checkWebCodecsMp4Support,
  encodeTimelineToMp4WebCodecs,
  ExportCancelledError,
  toEvenDimensions,
} from '../lib/mp4Export';
import {
  evaluateStreamCopyEligibility,
  executeStreamCopyMp4Export,
} from '../lib/streamCopyExport';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Bookmark,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Film,
  Flag,
  FolderOpen,
  GripVertical,
  History,
  Image as ImageIcon,
  Layers,
  Loader2,
  Magnet,
  Music,
  Package,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Subtitles,
  Trash2,
  Type,
  Undo2,
  Upload,
  Flame,
  Palette,
  Pin,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AspectRatioOption,
  ClipKeyframe,
  DriveFile,
  MotionPreset,
  MultiTrackAudioMixState,
  OverlayAnimationPreset,
  OverlayStylePreset,
  RenderPresetId,
  TimelineClip,
  ToastItem,
  TransitionType,
  V2OverlayClip,
  VideoFilterPreset,
  WatermarkConfig,
} from '../types/drive';
import { fetchMediaBlobUrl } from '../lib/driveApi';
import {
  formatBytes,
  formatDuration,
  getEffectiveFileId,
  getEffectiveMimeType,
  getMediaKind,
} from '../lib/format';
import {
  ASPECT_LABELS,
  computeRenderProgress,
  getOutputDimensions,
  RENDER_PRESETS,
  RenderPresetConfig,
} from '../lib/videoPresets';
import {
  clampBitrateMbps,
  clampDimension,
  clampFps,
  deleteRenderProfile,
  estimateExportBytesForBitrate,
  formatRenderProfileSummary,
  getDefaultRenderProfile,
  loadRenderProfiles,
  RENDER_CODECS,
  RenderCodecId,
  RenderProfile,
  resolveRecorderMimeType,
  saveRenderProfiles,
  upsertRenderProfile,
} from '../lib/renderProfiles';
import {
  buildCompositeClipsWaveformAnalysis,
  buildTimelineRulerTicks,
  clampTimelineZoom,
  collectMultiTrackSnapTargets,
  computeClipReorderTarget,
  computeClipStereoMeterReading,
  computeTimelineSnapToleranceSec,
  createAddClipCommand,
  createBatchUpdateClipsCommand,
  createClearTimelineCommand,
  createCommandHistory,
  createDuplicateClipCommand,
  createRemoveClipCommand,
  createReorderClipCommand,
  createUpdateClipCommand,
  createUpdateCompositionCommand,
  executeTimelineCommand,
  findClipTrimSnapMatch,
  findMultiTrackBlockMoveSnapMatch,
  findMultiTrackEdgeSnapMatch,
  loadTimelineSnapSettings,
  patchTimelineClipWithoutHistory,
  redoTimelineCommand,
  resolveClipOverlayRange,
  saveTimelineSnapSettings,
  StereoAudioMeterReading,
  TimelineAlignmentGuide,
  TimelineCommand,
  TimelineCommandHistoryState,
  TimelineCustomMarker,
  TimelineSnapKind,
  TimelineSnapSettings,
  undoTimelineCommand,
  updateStereoMeterPeakHold,
} from '../lib/timelineHistory';
import { TimelineSnapControls } from './studio/TimelineSnapControls';
import { TimelineAlignmentGuides } from './studio/TimelineAlignmentGuides';
import { VideoStudioShortcutAction } from '../lib/keyboardShortcuts';
import {
  areClipFiltersEqual,
  buildClipFilterPatch,
  buildCssFilterFallback,
  clampFilterBrightness,
  clampFilterContrast,
  DEFAULT_CLIP_FILTER,
  formatClipFilterSummary,
  hasActiveClipFilter,
  normalizeClipFilter,
  VIDEO_FILTER_PRESETS,
  WebGLFilterProcessor,
  WebGPUFilterProcessor,
} from '../lib/webglFilters';
import { VideoFilterEngineMode } from '../lib/hardwareAcceleration';
import {
  buildStudioAutosaveFingerprint,
  deleteStudioAutosave,
  formatAutosaveTimestamp,
  hasAutosavableStudioContent,
  loadStudioAutosave,
  saveStudioAutosave,
  STUDIO_AUTOSAVE_DEBOUNCE_MS,
  STUDIO_AUTOSAVE_INTERVAL_MS,
  StudioAutosaveStatus,
  VideoStudioAutosaveDraft,
} from '../lib/studioAutosave';
import { FolderPickerModal } from './FolderPickerModal';
import { DriveThumbnail } from './DriveThumbnail';
import {
  VideoRenderProgressBar,
  VideoRenderStage,
} from './VideoRenderProgressBar';
import { RenderQueuePanel } from './RenderQueuePanel';
import {
  PreviewExportModal,
  PreviewExportState,
} from './PreviewExportModal';
import { TimelineZoomSlider } from './TimelineZoomSlider';
import {
  buildVideoRenderCompleteToast,
  buildVideoRenderFailedToast,
  resolveRenderDestinationFolder,
  triggerRenderedVideoDownload,
} from '../lib/videoRenderToast';
import {
  createRenderQueueJob,
  executeRenderQueueJob,
  RenderJobSnapshot,
  RenderQueueJob,
  summarizeRenderQueue,
} from '../lib/renderQueue';
import {
  buildPreviewProxyConfig,
  buildPreviewProxyJobSnapshot,
  computeTimelineEditSignature,
  PreviewProxyQualityId,
} from '../lib/previewExport';
import { DesktopNotificationPermission } from '../lib/desktopNotifications';
import {
  appendVideoExportLogEntry,
  clearVideoExportLog,
  computeRenderTimePerVideoSecond,
  getCurrentVideoExportSessionId,
  loadVideoExportLog,
  mergeVideoExportLogs,
  RecordVideoExportInput,
  removeVideoExportLogEntry,
  saveVideoExportLog,
  updateVideoExportLogEntryNote,
  VideoExportLogEntry,
} from '../lib/videoExportLog';
import type { ReapplyExportPresetPayload } from './VideoExportLogView';
import {
  DEFAULT_WATERMARK_CONFIG,
  drawWatermarkOnCanvas,
  loadWatermarkLogoImage,
} from '../lib/studioTemplates';
import {
  computeAutoTrimSilenceEdits,
  drawStyledOverlayText,
  SOCIAL_PACK_TARGETS,
} from '../lib/studioAdvancedTools';
import {
  clampTransitionDurationSec,
  computeTransitionAudioFades,
  computeTransitionFramePlan,
  DEFAULT_TRANSITION_DURATION_SEC,
  getNextQuickTransition,
  getTransitionMeta,
  MAX_TRANSITION_DURATION_SEC,
  MIN_TRANSITION_DURATION_SEC,
  shouldSeekPrevClipForTransition,
  TRANSITION_OPTIONS,
  type LayerDrawTransform,
} from '../lib/studioTransitions';
import { GeneratedStudioCaption } from '../lib/geminiStudioMetadata';
import { StudioProjectDraft } from '../lib/studioProjects';
import { RoughCutPlan } from '../lib/geminiRoughCut';
import { MediaAiAnalysis } from '../lib/mediaAiTags';
import type { StudioToolsModalTab } from './StudioProductionToolsModal';
import {
  drawKaraokeCaptionOverlay,
  type TranscriptKeepRange,
} from '../lib/transcriptEditor';
import {
  drawSafeZoneGuideOverlay,
  pullTeamBrandKitFromDrive,
  syncTeamBrandKitToDrive,
  type StudioBrandKit,
} from '../lib/brandKit';
import { applyLutToCanvas, resolveLutById } from '../lib/lutEngine';
import { getAccessToken } from '../lib/auth';
import type { LiveCollabMember } from '../lib/collabClient';
import { computePacingBoostPatches } from '../lib/studioIntelligence';
import { formatReviewTimecode } from '../lib/reviewClient';
import { useStudioPhase2Tools } from '../hooks/useStudioPhase2Tools';
import { BatchTranscodeConfig, buildBatchTranscodeJobs } from '../lib/batchTranscoder';

const VideoExportLogView = lazy(() =>
  import('./VideoExportLogView').then((m) => ({ default: m.VideoExportLogView }))
);
const WeeklyRenderSummaryChart = lazy(() =>
  import('./WeeklyRenderSummaryChart').then((m) => ({
    default: m.WeeklyRenderSummaryChart,
  }))
);
const StudioProductionToolsModal = lazy(() =>
  import('./StudioProductionToolsModal').then((m) => ({
    default: m.StudioProductionToolsModal,
  }))
);
const RoughCutModal = lazy(() =>
  import('./RoughCutModal').then((m) => ({ default: m.RoughCutModal }))
);
const StudioRecorderModal = lazy(() =>
  import('./studio/StudioRecorderModal').then((m) => ({ default: m.StudioRecorderModal }))
);
const TranscriptKaraokeModal = lazy(() =>
  import('./studio/TranscriptKaraokeModal').then((m) => ({
    default: m.TranscriptKaraokeModal,
  }))
);
const ClientReviewCollabModal = lazy(() =>
  import('./studio/ClientReviewCollabModal').then((m) => ({
    default: m.ClientReviewCollabModal,
  }))
);
const DirectPublishHubModal = lazy(() =>
  import('./studio/DirectPublishHubModal').then((m) => ({
    default: m.DirectPublishHubModal,
  }))
);
const BrandKitModal = lazy(() =>
  import('./studio/BrandKitModal').then((m) => ({
    default: m.BrandKitModal,
  }))
);
const RetentionChaptersModal = lazy(() =>
  import('./studio/RetentionChaptersModal').then((m) => ({
    default: m.RetentionChaptersModal,
  }))
);

import {
  clearEditingProxyCache,
  compositeV2OverlaysOnCanvas,
  computeMultiTrackAudioGains,
  createDefaultMultiTrackAudioMix,
  evaluateClipKeyframes,
  generate540pEditingProxy,
  loadEditingProxyRecord,
} from '../lib/proVideoEngine';
import type { ProSuiteTabId, ProxyClipStatus } from './studio/ProVideoSuiteModal';

const BatchTranscoderModal = lazy(() =>
  import('./studio/BatchTranscoderModal').then((m) => ({
    default: m.BatchTranscoderModal,
  }))
);
const ProVideoSuiteModal = lazy(() =>
  import('./studio/ProVideoSuiteModal').then((m) => ({
    default: m.ProVideoSuiteModal,
  }))
);
const YouTubePublishModal = lazy(() =>
  import('./studio/YouTubePublishModal').then((m) => ({
    default: m.YouTubePublishModal,
  }))
);
const AudioMasteringThumbnailModal = lazy(() =>
  import('./studio/AudioMasteringThumbnailModal').then((m) => ({
    default: m.AudioMasteringThumbnailModal,
  }))
);
const MotionMulticamModal = lazy(() =>
  import('./studio/MotionMulticamModal').then((m) => ({
    default: m.MotionMulticamModal,
  }))
);

import {
  createDefaultAudioMasteringConfig,
  type AudioMasteringConfig,
} from '../lib/audioMastering';
import {
  renderMotionGraphicsOnCanvas,
  type ClipSpeedRampConfig,
  type MotionGraphicItem,
} from '../lib/motionSpeedMulticam';

const EMPTY_RENDER_QUEUE: RenderQueueJob[] = [];

interface VideoStudioViewProps {
  bankFiles: DriveFile[];
  initialTimelineFiles: DriveFile[];
  userCacheKey?: string;
  configRevision?: number;
  isDarkTheme?: boolean;
  hardwareAccelerationEnabled?: boolean;
  destinationFolder?: { id: string; name: string };
  shortcutCommand?: { action: VideoStudioShortcutAction; nonce: number } | null;
  renderQueue?: RenderQueueJob[];
  onEnqueueRenderJob?: (
    snapshot: RenderJobSnapshot,
    options?: { title?: string; onSwitchToWebm?: () => void }
  ) => RenderQueueJob;
  onCancelRenderJob?: (jobId: string) => void;
  onRemoveRenderJob?: (jobId: string) => void;
  onRetryRenderJob?: (jobId: string) => void;
  onMoveQueuedRenderJob?: (jobId: string, direction: 'up' | 'down') => void;
  onClearFinishedRenderJobs?: () => void;
  renderQueuePaused?: boolean;
  renderQueueScheduledStartAt?: number | null;
  onToggleRenderQueuePause?: () => void;
  onScheduleRenderQueueStart?: (delayMs: number | null) => void;
  onRetryAllFailedRenderJobs?: (fallbackToSafeWebm?: boolean) => void;
  onClearInitialTimelineFiles: () => void;
  onGoToMediaBank: () => void;
  onUploadRenderedVideo: (file: File, targetFolder: { id: string; name: string }) => void;
  onRequestDriveUpload?: (file: File) => void;
  onViewInFolder?: (folder: { id: string; name: string }) => void;
  onNotify?: (toast: Omit<ToastItem, 'id'>) => void;
  onRenderProfilesChanged?: () => void;
  onOpenSettings?: () => void;
  desktopAlertsActive?: boolean;
  desktopNotificationPermission?: DesktopNotificationPermission;
  onToggleDesktopAlerts?: () => void;
  videoExportLog?: VideoExportLogEntry[];
  onRecordVideoExport?: (input: RecordVideoExportInput) => void;
  onDeleteVideoExportLogEntry?: (entryId: string) => void;
  onUpdateVideoExportLogEntryNote?: (entryId: string, note: string) => void;
  onClearVideoExportLog?: () => void;
  onImportVideoExportLogEntries?: (entries: VideoExportLogEntry[]) => void;
  mediaAiById?: Record<string, MediaAiAnalysis>;
  pendingRoughCutPlan?: { plan: RoughCutPlan; files: DriveFile[]; nonce: number } | null;
  onClearPendingRoughCutPlan?: () => void;
  editorDisplayName?: string;
  onOpenReviewPortal?: (shareId: string) => void;
  onSaveStudioRecording?: (
    file: File,
    targetFolder: { id: string; name: string },
    addToTimeline: boolean
  ) => Promise<void>;
}

interface LoadedMediaCacheEntry {
  url: string;
  kind: 'image' | 'video' | 'audio';
  imageEl?: HTMLImageElement;
  videoEl?: HTMLVideoElement;
  durationSec?: number;
}

export const VideoStudioView: React.FC<VideoStudioViewProps> = ({
  bankFiles,
  initialTimelineFiles,
  userCacheKey = 'default',
  configRevision = 0,
  isDarkTheme = false,
  hardwareAccelerationEnabled = true,
  destinationFolder,
  shortcutCommand = null,
  renderQueue = EMPTY_RENDER_QUEUE,
  onEnqueueRenderJob,
  onCancelRenderJob,
  onRemoveRenderJob,
  onRetryRenderJob,
  onMoveQueuedRenderJob,
  onClearFinishedRenderJobs,
  renderQueuePaused = false,
  renderQueueScheduledStartAt = null,
  onToggleRenderQueuePause,
  onScheduleRenderQueueStart,
  onRetryAllFailedRenderJobs,
  onClearInitialTimelineFiles,
  onGoToMediaBank,
  onUploadRenderedVideo,
  onRequestDriveUpload,
  onViewInFolder,
  onNotify,
  onRenderProfilesChanged,
  onOpenSettings,
  desktopAlertsActive = false,
  desktopNotificationPermission = 'default',
  onToggleDesktopAlerts,
  videoExportLog,
  onRecordVideoExport,
  onDeleteVideoExportLogEntry,
  onUpdateVideoExportLogEntryNote,
  onClearVideoExportLog,
  onImportVideoExportLogEntries,
  mediaAiById,
  pendingRoughCutPlan = null,
  onClearPendingRoughCutPlan,
  editorDisplayName = 'DriveCut Editor',
  onOpenReviewPortal,
  onSaveStudioRecording,
}) => {
  const phase2Tools = useStudioPhase2Tools(userCacheKey);
  const lastUploadFolderRef = useRef<{ id: string; name: string } | null>(null);
  const initialLoadedProfilesRef = useRef<RenderProfile[] | null>(null);
  if (initialLoadedProfilesRef.current === null) {
    initialLoadedProfilesRef.current = loadRenderProfiles(userCacheKey);
  }
  const initialDefaultProfile = getDefaultRenderProfile(
    initialLoadedProfilesRef.current
  );

  const [commandHistory, setCommandHistory] = useState<TimelineCommandHistoryState>(
    () =>
      createCommandHistory(
        [],
        initialDefaultProfile
          ? { aspectRatio: initialDefaultProfile.aspectRatio }
          : {}
      )
  );
  const clips = commandHistory.clips;
  const aspectRatio = commandHistory.composition.aspectRatio;
  const bgAudioFileId = commandHistory.composition.bgAudioFileId;
  const bgAudioVolume = commandHistory.composition.bgAudioVolume;
  const undoCount = commandHistory.undoStack.length;
  const redoCount = commandHistory.redoStack.length;
  const canUndo = undoCount > 0;
  const canRedo = redoCount > 0;
  const lastUndoCommand = canUndo
    ? commandHistory.undoStack[undoCount - 1]
    : null;
  const nextRedoCommand = canRedo ? commandHistory.redoStack[0] : null;

  const runTimelineCommand = useCallback(
    (command: TimelineCommand, coalesceWindowMs = 0) => {
      setCommandHistory((prev) =>
        executeTimelineCommand(prev, command, { coalesceWindowMs })
      );
    },
    []
  );

  const [draggedClipIndex, setDraggedClipIndex] = useState<number | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{
    index: number;
    side: 'left' | 'right';
  } | null>(null);

  const [selectedClipId, setSelectedClipId] = useState<string | null>(null);
  const [renderPreset, setRenderPreset] = useState<RenderPresetId>('720p-web');
  const [customWidth, setCustomWidth] = useState<number>(
    () => initialDefaultProfile?.width ?? 1280
  );
  const [customHeight, setCustomHeight] = useState<number>(
    () => initialDefaultProfile?.height ?? 720
  );
  const prevAspectRef = useRef<AspectRatioOption>(aspectRatio);
  const skipNextAspectDimsSyncRef = useRef(false);
  const [bitrateMbps, setBitrateMbps] = useState<number>(
    () => initialDefaultProfile?.bitrateMbps ?? 4
  );
  const [fps, setFps] = useState<number>(() => initialDefaultProfile?.fps ?? 30);
  const [codec, setCodec] = useState<RenderCodecId>(
    () => initialDefaultProfile?.codec ?? 'auto'
  );
  const [exportFormat, setExportFormat] = useState<'webm' | 'mp4'>(
    () => initialDefaultProfile?.exportFormat ?? 'webm'
  );
  const [mp4SupportInfo, setMp4SupportInfo] = useState<{
    checked: boolean;
    supported: boolean;
    avcCodec: string | null;
    hardwareAcceleration: HardwareAcceleration | null;
    aacSupported: boolean;
  }>({
    checked: false,
    supported: true,
    avcCodec: null,
    hardwareAcceleration: null,
    aacSupported: true,
  });

  const [renderProfiles, setRenderProfiles] = useState<RenderProfile[]>(
    () => initialLoadedProfilesRef.current || []
  );
  const [activeProfileId, setActiveProfileId] = useState<string>(
    () => initialDefaultProfile?.id ?? ''
  );
  const [showSaveProfileForm, setShowSaveProfileForm] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState('');

  // IndexedDB timeline project auto-save state
  const [restoredBgAudioFile, setRestoredBgAudioFile] = useState<DriveFile | null>(
    null
  );
  const [autosaveHydrated, setAutosaveHydrated] = useState(false);
  const [autosaveStatus, setAutosaveStatus] =
    useState<StudioAutosaveStatus>('idle');
  const [lastAutosavedAt, setLastAutosavedAt] = useState<number | null>(null);
  const lastSavedFingerprintRef = useRef<string>('');
  const hasPersistedDraftRef = useRef<boolean>(false);
  const autosaveInFlightRef = useRef<boolean>(false);
  const isMountedRef = useRef<boolean>(true);
  const latestAutosavePayloadRef = useRef<{
    userKey: string;
    draft: VideoStudioAutosaveDraft;
    fingerprint: string;
    hasContent: boolean;
    isExporting: boolean;
  } | null>(null);

  const [decodedAudioMap, setDecodedAudioMap] = useState<
    Record<
      string,
      | {
          samples: Float32Array;
          leftSamples: Float32Array;
          rightSamples: Float32Array;
          sampleRate: number;
        }
      | 'unavailable'
    >
  >({});
  const decodedAudioInFlightRef = useRef<Set<string>>(new Set());
  const [peakHoldMap, setPeakHoldMap] = useState<
    Record<string, { left: number; right: number }>
  >({});
  const lastMeterTickRef = useRef<number>(performance.now());
  const [waveformLoading, setWaveformLoading] = useState(false);
  const isScrubbingWaveformRef = useRef(false);
  const isScrubbingRulerRef = useRef(false);
  const waveformCanvasRef = useRef<HTMLCanvasElement>(null);
  const timelineScrollRef = useRef<HTMLDivElement>(null);
  const timelineZoomTrackRef = useRef<HTMLDivElement>(null);
  const [timelineZoom, setTimelineZoom] = useState<number>(100);
  const [snapSettings, setSnapSettings] = useState<TimelineSnapSettings>(() =>
    loadTimelineSnapSettings(userCacheKey)
  );
  const snapEnabled = snapSettings.enabled;
  const [activeSnapGuides, setActiveSnapGuides] = useState<TimelineAlignmentGuide[]>([]);
  const activeSnapGuide = activeSnapGuides[0] ?? null;
  const [customMarkers, setCustomMarkers] = useState<TimelineCustomMarker[]>([]);
  const snapGuideTimeoutRef = useRef<number | null>(null);
  const [trimPreview, setTrimPreview] = useState<{
    clipId: string;
    durationSec: number;
    sourceStartSec?: number;
    edge?: 'left' | 'right';
  } | null>(null);
  const trimDragRef = useRef<{
    clipId: string;
    clipName: string;
    edge: 'left' | 'right';
    clipStartSec: number;
    clipEndSec: number;
    initialDurationSec: number;
    initialSourceStartSec: number;
    sourceDurationSec: number;
    minDurationSec: number;
    maxDurationSec: number;
    startClientX: number;
    pxPerSec: number;
    currentDurationSec: number;
    currentSourceStartSec: number;
  } | null>(null);
  const [overlayDragPreview, setOverlayDragPreview] = useState<{
    clipId: string;
    startOffsetSec: number;
    durationSec: number;
  } | null>(null);
  const overlayDragRef = useRef<{
    clipId: string;
    clipName: string;
    mode: 'move' | 'resize-left' | 'resize-right';
    clipStartSec: number;
    clipDurationSec: number;
    initialStartOffsetSec: number;
    initialDurationSec: number;
    startClientX: number;
    pxPerSec: number;
    currentStartOffsetSec: number;
    currentDurationSec: number;
  } | null>(null);

  // Loaded media elements cache keyed by effective Drive file ID
  const loadedMediaRef = useRef<Map<string, LoadedMediaCacheEntry>>(new Map());
  const [loadingAssetIds, setLoadingAssetIds] = useState<Set<string>>(new Set());
  const [assetError, setAssetError] = useState<string | null>(null);

  // Playback & Render state
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const webglProcessorRef = useRef<WebGLFilterProcessor | null>(null);
  const webgpuProcessorRef = useRef<WebGPUFilterProcessor | null>(null);
  const [filterEngine, setFilterEngine] = useState<VideoFilterEngineMode>(() =>
    hardwareAccelerationEnabled ? 'webgl' : '2d-fallback'
  );
  const [filtersPanelCollapsed, setFiltersPanelCollapsed] = useState(false);
  const [bypassFiltersPreview, setBypassFiltersPreview] = useState(false);
  const bgAudioElRef = useRef<HTMLAudioElement | null>(null);
  const a3AudioElRef = useRef<HTMLAudioElement | null>(null);
  const exportedUrlRef = useRef<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [showBatchTranscoderModal, setShowBatchTranscoderModal] = useState(false);
  const [showProSuiteModal, setShowProSuiteModal] = useState(false);
  const [proSuiteTab, setProSuiteTab] = useState<ProSuiteTabId>('v2-pip');
  const [showYouTubePublishModal, setShowYouTubePublishModal] = useState(false);
  const [showMasteringThumbModal, setShowMasteringThumbModal] = useState(false);
  const [masteringThumbTab, setMasteringThumbTab] = useState<'audio' | 'thumbnail'>('audio');
  const [audioMastering, setAudioMastering] = useState<AudioMasteringConfig>(() =>
    createDefaultAudioMasteringConfig()
  );
  const [showMotionMulticamModal, setShowMotionMulticamModal] = useState(false);
  const [motionMulticamTab, setMotionMulticamTab] = useState<'motion' | 'speed' | 'multicam'>('motion');
  const [motionGraphics, setMotionGraphics] = useState<MotionGraphicItem[]>([]);
  const [speedRamps, setSpeedRamps] = useState<Record<string, ClipSpeedRampConfig>>({});
  const [v2Overlays, setV2Overlays] = useState<V2OverlayClip[]>([]);
  const [liveCollabMembers, setLiveCollabMembers] = useState<LiveCollabMember[]>([]);
  const [audioMix, setAudioMix] = useState<MultiTrackAudioMixState>(() =>
    createDefaultMultiTrackAudioMix()
  );
  const [a3SfxFileId, setA3SfxFileId] = useState<string>('');
  const [duckingActive, setDuckingActive] = useState<boolean>(false);
  const [proxyEnabled, setProxyEnabled] = useState<boolean>(true);
  const [proxyStatusMap, setProxyStatusMap] = useState<Record<string, ProxyClipStatus>>({});
  const proxyVideoElMapRef = useRef<Map<string, { url: string; videoEl: HTMLVideoElement }>>(
    new Map()
  );
  const playheadRef = useRef(0);

  const getWebGLProcessor = useCallback(() => {
    if (!hardwareAccelerationEnabled) {
      return null;
    }
    if (!webglProcessorRef.current) {
      webglProcessorRef.current = new WebGLFilterProcessor({
        powerPreference: 'high-performance',
      });
    }
    return webglProcessorRef.current;
  }, [hardwareAccelerationEnabled]);

  useEffect(() => {
    let cancelled = false;

    if (!hardwareAccelerationEnabled) {
      webgpuProcessorRef.current?.dispose();
      webgpuProcessorRef.current = null;
      webglProcessorRef.current?.dispose();
      webglProcessorRef.current = null;
      setFilterEngine('2d-fallback');
      return () => {
        cancelled = true;
      };
    }

    const glProcessor = getWebGLProcessor();
    const glReady = Boolean(glProcessor?.isWebGLAvailable());
    setFilterEngine(glReady ? 'webgl' : '2d-fallback');

    const gpuProcessor = new WebGPUFilterProcessor();
    webgpuProcessorRef.current = gpuProcessor;
    gpuProcessor
      .init()
      .then((gpuReady) => {
        if (cancelled) {
          gpuProcessor.dispose();
          return;
        }
        if (gpuReady) {
          setFilterEngine('webgpu');
        } else {
          gpuProcessor.dispose();
          if (webgpuProcessorRef.current === gpuProcessor) {
            webgpuProcessorRef.current = null;
          }
          setFilterEngine(glReady ? 'webgl' : '2d-fallback');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFilterEngine(glReady ? 'webgl' : '2d-fallback');
        }
      });

    return () => {
      cancelled = true;
      webgpuProcessorRef.current?.dispose();
      webgpuProcessorRef.current = null;
      webglProcessorRef.current?.dispose();
      webglProcessorRef.current = null;
    };
  }, [getWebGLProcessor, hardwareAccelerationEnabled]);

  const [isExporting, setIsExporting] = useState(false);
  const isExportingRef = useRef(false);
  isExportingRef.current = isExporting;
  const [videoSeekRevision, setVideoSeekRevision] = useState(0);
  const [renderStage, setRenderStage] = useState<VideoRenderStage>('preparing');
  const [exportProgress, setExportProgress] = useState(0);
  const [exportRemainingSec, setExportRemainingSec] = useState<number | null>(null);
  const [exportRenderedSec, setExportRenderedSec] = useState(0);
  const [exportRenderedFrames, setExportRenderedFrames] = useState(0);
  const [exportTotalFrames, setExportTotalFrames] = useState(0);
  const [exportPreparedClips, setExportPreparedClips] = useState(0);
  const exportCancelRef = useRef(false);
  const [exportedVideo, setExportedVideo] = useState<{
    file: File;
    url: string;
    presetLabel: string;
    dimensions: string;
    format: 'webm' | 'mp4';
  } | null>(null);
  const [showDriveFolderPicker, setShowDriveFolderPicker] = useState(false);
  const [showRenderQueuePanel, setShowRenderQueuePanel] = useState(false);
  const [showWeeklySummary, setShowWeeklySummary] = useState(false);
  const [studioViewMode, setStudioViewMode] = useState<'editor' | 'export-log'>('editor');
  const [localExportLog, setLocalExportLog] = useState<VideoExportLogEntry[]>(() =>
    loadVideoExportLog(userCacheKey)
  );
  const [showPreviewExportModal, setShowPreviewExportModal] = useState(false);
  const [previewProxyQuality, setPreviewProxyQuality] =
    useState<PreviewProxyQualityId>('360p');
  const [previewExportState, setPreviewExportState] = useState<PreviewExportState>({
    status: 'idle',
    stage: 'preparing',
    progress: 0,
    remainingSeconds: null,
    renderedSec: 0,
    totalDurationSec: 0,
    renderedFrames: 0,
    totalFrames: 0,
    preparedClips: 0,
    totalClips: 0,
    quality: '360p',
    config: null,
    outputConfig: null,
    output: null,
    generatedSignature: null,
    error: null,
  });
  const previewExportAbortRef = useRef(false);
  const previewExportRunIdRef = useRef(0);
  const previewOutputUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      previewExportAbortRef.current = true;
      if (previewOutputUrlRef.current) {
        URL.revokeObjectURL(previewOutputUrlRef.current);
        previewOutputUrlRef.current = null;
      }
    };
  }, []);

  const hasBackgroundQueue = Boolean(onEnqueueRenderJob);
  const queueSummary = useMemo(() => summarizeRenderQueue(renderQueue), [renderQueue]);
  const activeBackgroundJob = queueSummary.activeJob;
  const effectiveActiveExport = hasBackgroundQueue
    ? activeBackgroundJob !== null
    : isExporting;
  const effectiveExportedVideo = hasBackgroundQueue
    ? queueSummary.latestCompletedJob?.output ?? null
    : exportedVideo;

  useEffect(() => {
    if (renderQueue.length >= 2) {
      setShowRenderQueuePanel(true);
    }
  }, [renderQueue.length]);

  useEffect(() => {
    if (videoExportLog === undefined) {
      setLocalExportLog(loadVideoExportLog(userCacheKey));
    }
  }, [userCacheKey, videoExportLog]);

  const effectiveExportLog = videoExportLog ?? localExportLog;

  const recordExportLogEntry = useCallback(
    (input: RecordVideoExportInput) => {
      if (onRecordVideoExport) {
        onRecordVideoExport(input);
        return;
      }
      setLocalExportLog((prev) => {
        const next = appendVideoExportLogEntry(prev, input);
        saveVideoExportLog(userCacheKey, next);
        return next;
      });
    },
    [onRecordVideoExport, userCacheKey]
  );

  const handleDeleteExportLogEntry = useCallback(
    (entryId: string) => {
      if (onDeleteVideoExportLogEntry) {
        onDeleteVideoExportLogEntry(entryId);
        return;
      }
      setLocalExportLog((prev) => {
        const next = removeVideoExportLogEntry(prev, entryId);
        saveVideoExportLog(userCacheKey, next);
        return next;
      });
    },
    [onDeleteVideoExportLogEntry, userCacheKey]
  );

  const handleUpdateExportLogNote = useCallback(
    (entryId: string, note: string) => {
      if (onUpdateVideoExportLogEntryNote) {
        onUpdateVideoExportLogEntryNote(entryId, note);
        return;
      }
      setLocalExportLog((prev) => {
        const next = updateVideoExportLogEntryNote(prev, entryId, note);
        saveVideoExportLog(userCacheKey, next);
        return next;
      });
    },
    [onUpdateVideoExportLogEntryNote, userCacheKey]
  );

  const handleApplyExportLogPreset = useCallback(
    (payload: ReapplyExportPresetPayload) => {
      setActiveProfileId('');
      if (payload.useSafeFallback) {
        setRenderPreset('720p-web');
        setExportFormat('webm');
        setFps(30);
        setCodec('auto');
        setBitrateMbps(4);
        setStudioViewMode('editor');
        onNotify?.({
          variant: 'success',
          title: 'Safe Fallback preset applied',
          description:
            'Switched editor to 720p WebM · 30 fps · Auto codec for maximum browser render stability.',
        });
        return;
      }

      const matchedPreset = (Object.keys(RENDER_PRESETS) as RenderPresetId[]).find(
        (key) => RENDER_PRESETS[key].label.toLowerCase() === payload.preset.toLowerCase()
      );
      if (matchedPreset) {
        setRenderPreset(matchedPreset);
        const cfg = RENDER_PRESETS[matchedPreset];
        setBitrateMbps(Number((cfg.bitrateBps / 1_000_000).toFixed(1)));
      }
      if (payload.width && payload.height) {
        setCustomWidth(clampDimension(payload.width, 1280));
        setCustomHeight(clampDimension(payload.height, 720));
      }

      if (payload.fps && Number.isFinite(payload.fps)) {
        setFps(clampFps(payload.fps, 30));
      }
      setExportFormat(payload.format === 'mp4' ? 'mp4' : 'webm');
      setStudioViewMode('editor');
      onNotify?.({
        variant: 'info',
        title: `Loaded "${payload.preset}" settings`,
        description: `${payload.resolution} · .${payload.format.toUpperCase()} ready in the Video Studio editor.`,
      });
    },
    [onNotify]
  );

  const [watermark, setWatermark] = useState<WatermarkConfig>(() => ({
    ...DEFAULT_WATERMARK_CONFIG,
  }));
  const [watermarkLogoEl, setWatermarkLogoEl] = useState<HTMLImageElement | null>(null);
  const watermarkLogoElRef = useRef<HTMLImageElement | null>(null);
  const [audioDuckingEnabled, setAudioDuckingEnabled] = useState(false);
  const [audioDuckingLevel, setAudioDuckingLevel] = useState(0.25);
  const [fastStreamCopyEnabled, setFastStreamCopyEnabled] = useState(true);
  const [autoUploadToDrive, setAutoUploadToDrive] = useState(false);
  const [activeProjectName, setActiveProjectName] = useState('Untitled Project');
  const [showProductionToolsModal, setShowProductionToolsModal] = useState(false);
  const [productionToolsTab, setProductionToolsTab] =
    useState<StudioToolsModalTab>('projects');
  const [showRoughCutModal, setShowRoughCutModal] = useState(false);

  const handleClearExportLog = useCallback(() => {
    if (onClearVideoExportLog) {
      onClearVideoExportLog();
      return;
    }
    setLocalExportLog([]);
    clearVideoExportLog(userCacheKey);
  }, [onClearVideoExportLog, userCacheKey]);

  const handleImportExportLogEntries = useCallback(
    (imported: VideoExportLogEntry[]) => {
      if (onImportVideoExportLogEntries) {
        onImportVideoExportLogEntries(imported);
        return;
      }
      setLocalExportLog((prev) => {
        const next = mergeVideoExportLogs(prev, imported);
        saveVideoExportLog(userCacheKey, next);
        return next;
      });
    },
    [onImportVideoExportLogEntries, userCacheKey]
  );

  const prevProfileUserKeyRef = useRef<string>(userCacheKey);
  const activeProfileIdRef = useRef<string>(activeProfileId);
  activeProfileIdRef.current = activeProfileId;

  useEffect(() => {
    const refreshed = loadRenderProfiles(userCacheKey);
    setRenderProfiles(refreshed);

    if (prevProfileUserKeyRef.current !== userCacheKey) {
      prevProfileUserKeyRef.current = userCacheKey;
      setActiveProfileId('');
      return;
    }

    const currentId = activeProfileIdRef.current;
    if (!currentId) return;
    const updatedActive = refreshed.find((p) => p.id === currentId);
    if (!updatedActive) {
      setActiveProfileId('');
      return;
    }
    setCustomWidth(updatedActive.width);
    setCustomHeight(updatedActive.height);
    setBitrateMbps(updatedActive.bitrateMbps);
    setFps(updatedActive.fps);
    setCodec(updatedActive.codec);
    if (updatedActive.exportFormat) {
      setExportFormat(updatedActive.exportFormat);
    }
  }, [userCacheKey, configRevision]);

  const activePreset = RENDER_PRESETS[renderPreset];
  const activeSavedProfile = useMemo(
    () => renderProfiles.find((p) => p.id === activeProfileId) || null,
    [renderProfiles, activeProfileId]
  );
  const outputDimensions = useMemo(
    () => ({
      width: clampDimension(customWidth, 1280),
      height: clampDimension(customHeight, 720),
    }),
    [customWidth, customHeight]
  );
  const safeBitrateMbps = clampBitrateMbps(bitrateMbps, 4);
  const bitrateBps = Math.round(safeBitrateMbps * 1_000_000);
  const safeFps = clampFps(fps, 30);
  const activeCodecInfo = RENDER_CODECS[codec] || RENDER_CODECS.auto;
  const activeExportLabel = activeSavedProfile
    ? activeSavedProfile.name
    : activePreset.label;

  useEffect(() => {
    let cancelled = false;
    const dims = toEvenDimensions(outputDimensions.width, outputDimensions.height);
    checkWebCodecsMp4Support(
      dims.width,
      dims.height,
      bitrateBps,
      safeFps,
      hardwareAccelerationEnabled
    )
      .then((res) => {
        if (!cancelled) {
          setMp4SupportInfo({
            checked: true,
            supported: res.supported,
            avcCodec: res.avcCodec,
            hardwareAcceleration: res.hardwareAcceleration,
            aacSupported: res.aacSupported,
          });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMp4SupportInfo({
            checked: true,
            supported: false,
            avcCodec: null,
            hardwareAcceleration: null,
            aacSupported: false,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [
    outputDimensions.width,
    outputDimensions.height,
    bitrateBps,
    safeFps,
    hardwareAccelerationEnabled,
  ]);

  useEffect(() => {
    return () => {
      if (exportedUrlRef.current) {
        URL.revokeObjectURL(exportedUrlRef.current);
        exportedUrlRef.current = null;
      }
      bgAudioElRef.current?.pause();
    };
  }, []);

  const audioFilesInBank = useMemo(() => {
    const fromBank = bankFiles.filter(
      (f) => getMediaKind(getEffectiveMimeType(f)) === 'audio'
    );
    if (
      restoredBgAudioFile &&
      bgAudioFileId === restoredBgAudioFile.id &&
      !fromBank.some((f) => f.id === restoredBgAudioFile.id)
    ) {
      return [restoredBgAudioFile, ...fromBank];
    }
    return fromBank;
  }, [bankFiles, restoredBgAudioFile, bgAudioFileId]);

  const visualFilesInBank = useMemo(
    () =>
      bankFiles.filter((f) => {
        const k = getMediaKind(getEffectiveMimeType(f));
        return k === 'image' || k === 'video';
      }),
    [bankFiles]
  );

  const imageFilesInBank = useMemo(
    () => bankFiles.filter((f) => getMediaKind(getEffectiveMimeType(f)) === 'image'),
    [bankFiles]
  );

  const loadAssetElement = useCallback(async (file: DriveFile) => {
    const effectiveId = getEffectiveFileId(file);
    if (loadedMediaRef.current.has(effectiveId)) {
      return loadedMediaRef.current.get(effectiveId)!;
    }

    const kind = getMediaKind(getEffectiveMimeType(file));
    if (!kind) throw new Error(`Unsupported media type for ${file.name}`);

    setLoadingAssetIds((prev) => new Set(prev).add(effectiveId));
    try {
      const url = await fetchMediaBlobUrl(file);
      if (kind === 'image') {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => reject(new Error(`Could not decode image "${file.name}".`));
          el.src = url;
        });
        const entry: LoadedMediaCacheEntry = { url, kind: 'image', imageEl: img };
        loadedMediaRef.current.set(effectiveId, entry);
        return entry;
      }

      if (kind === 'video') {
        const video = await new Promise<HTMLVideoElement>((resolve, reject) => {
          const el = document.createElement('video');
          el.muted = true;
          el.playsInline = true;
          el.preload = 'auto';
          el.onloadeddata = () => {
            if (!isExportingRef.current) {
              setVideoSeekRevision((r) => r + 1);
            }
          };
          el.onseeked = () => {
            if (!isExportingRef.current) {
              setVideoSeekRevision((r) => r + 1);
            }
          };
          el.onloadedmetadata = () => resolve(el);
          el.onerror = () => reject(new Error(`Could not decode video "${file.name}".`));
          el.src = url;
        });
        const dur =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : file.videoMediaMetadata?.durationMillis
              ? Number(file.videoMediaMetadata.durationMillis) / 1000
              : 5;
        const entry: LoadedMediaCacheEntry = {
          url,
          kind: 'video',
          videoEl: video,
          durationSec: dur,
        };
        loadedMediaRef.current.set(effectiveId, entry);
        return entry;
      }

      // audio
      const entry: LoadedMediaCacheEntry = { url, kind: 'audio' };
      loadedMediaRef.current.set(effectiveId, entry);
      return entry;
    } finally {
      setLoadingAssetIds((prev) => {
        const next = new Set(prev);
        next.delete(effectiveId);
        return next;
      });
    }
  }, []);

  const addFileToTimeline = useCallback(
    async (file: DriveFile) => {
      const kind = getMediaKind(getEffectiveMimeType(file));
      if (kind === 'audio') {
        if (file.id !== bgAudioFileId) {
          runTimelineCommand(
            createUpdateCompositionCommand(
              { bgAudioFileId },
              { bgAudioFileId: file.id },
              `Set background audio (${file.name})`
            )
          );
        }
        loadAssetElement(file).catch((e) =>
          setAssetError(e instanceof Error ? e.message : 'Failed to load audio')
        );
        return;
      }
      if (kind !== 'image' && kind !== 'video') return;

      setAssetError(null);
      const id = `${file.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const fallbackDur =
        kind === 'video' && file.videoMediaMetadata?.durationMillis
          ? Math.min(15, Math.max(1, Number(file.videoMediaMetadata.durationMillis) / 1000))
          : 4;

      const newClip: TimelineClip = {
        id,
        assetId: getEffectiveFileId(file),
        file,
        mediaKind: kind,
        durationSec: Number(fallbackDur.toFixed(1)),
        sourceStartSec: 0,
        sourceDurationSec: fallbackDur,
        motion: kind === 'image' ? 'zoom-in' : 'static',
        transition: 'crossfade',
        overlayText: '',
        overlayPosition: 'lower-third',
        muted: false,
        filterPreset: 'none',
        contrast: 1,
        brightness: 0,
      };

      runTimelineCommand(createAddClipCommand(newClip));
      setSelectedClipId(id);

      try {
        const entry = await loadAssetElement(file);
        if (kind === 'video' && entry.durationSec) {
          setCommandHistory((prev) =>
            patchTimelineClipWithoutHistory(prev, id, {
              sourceDurationSec: entry.durationSec!,
              durationSec: Number(Math.min(15, entry.durationSec!).toFixed(1)),
            })
          );
        }
      } catch (err) {
        setAssetError(err instanceof Error ? err.message : 'Failed to load media clip.');
      }
    },
    [bgAudioFileId, runTimelineCommand, loadAssetElement]
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Hydrate previously auto-saved Video Studio timeline project from IndexedDB
  useEffect(() => {
    let cancelled = false;
    setAutosaveHydrated(false);
    setAutosaveStatus('idle');
    setLastAutosavedAt(null);
    lastSavedFingerprintRef.current = '';
    hasPersistedDraftRef.current = false;

    loadStudioAutosave(userCacheKey)
      .then((saved) => {
        if (cancelled) return;
        if (saved && hasAutosavableStudioContent(saved)) {
          if (saved.composition.aspectRatio !== prevAspectRef.current) {
            skipNextAspectDimsSyncRef.current = true;
          }
          setCommandHistory(createCommandHistory(saved.clips, saved.composition));
          setRestoredBgAudioFile(saved.bgAudioFile);
          setSelectedClipId(saved.selectedClipId);
          playheadRef.current = saved.playheadSec;
          setPlayheadSec(saved.playheadSec);
          setTimelineZoom(saved.timelineZoom);
          setRenderPreset(saved.renderSettings.renderPreset);
          setCustomWidth(saved.renderSettings.customWidth);
          setCustomHeight(saved.renderSettings.customHeight);
          setBitrateMbps(saved.renderSettings.bitrateMbps);
          setFps(saved.renderSettings.fps);
          setCodec(saved.renderSettings.codec);
          setExportFormat(saved.renderSettings.exportFormat);
          const profiles = loadRenderProfiles(userCacheKey);
          const restoredProfileId = profiles.some(
            (p) => p.id === saved.renderSettings.activeProfileId
          )
            ? saved.renderSettings.activeProfileId
            : '';
          setActiveProfileId(restoredProfileId);
          if (typeof saved.audioDuckingEnabled === 'boolean') {
            setAudioDuckingEnabled(saved.audioDuckingEnabled);
          }
          if (typeof saved.audioDuckingLevel === 'number') {
            setAudioDuckingLevel(saved.audioDuckingLevel);
          }
          if (saved.watermark) {
            setWatermark(saved.watermark);
          }
          if (saved.activeProjectName) {
            setActiveProjectName(saved.activeProjectName);
          }

          const restoredDraft: VideoStudioAutosaveDraft = {
            clips: saved.clips,
            composition: saved.composition,
            bgAudioFile: saved.bgAudioFile,
            selectedClipId: saved.selectedClipId,
            playheadSec: saved.playheadSec,
            timelineZoom: saved.timelineZoom,
            renderSettings: {
              ...saved.renderSettings,
              activeProfileId: restoredProfileId,
            },
            audioDuckingEnabled: saved.audioDuckingEnabled ?? false,
            audioDuckingLevel: saved.audioDuckingLevel ?? 0.25,
            watermark: saved.watermark,
            activeProjectName: saved.activeProjectName,
          };
          lastSavedFingerprintRef.current =
            buildStudioAutosaveFingerprint(restoredDraft);
          hasPersistedDraftRef.current = true;
          setLastAutosavedAt(saved.savedAt);
          setAutosaveStatus('restored');

          const preloadSeen = new Set<string>();
          for (const clip of saved.clips) {
            const effId = getEffectiveFileId(clip.file);
            if (preloadSeen.has(effId)) continue;
            preloadSeen.add(effId);
            loadAssetElement(clip.file).catch(() => {});
          }
          if (saved.bgAudioFile) {
            loadAssetElement(saved.bgAudioFile).catch(() => {});
          }
        }
        setAutosaveHydrated(true);
      })
      .catch(() => {
        if (!cancelled) {
          setAutosaveHydrated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userCacheKey, loadAssetElement]);

  const currentAutosaveDraftBase = useMemo<
    Omit<VideoStudioAutosaveDraft, 'playheadSec'>
  >(
    () => ({
      clips,
      composition: commandHistory.composition,
      bgAudioFile: bgAudioFileId
        ? audioFilesInBank.find((f) => f.id === bgAudioFileId) || null
        : null,
      selectedClipId,
      timelineZoom,
      renderSettings: {
        renderPreset,
        customWidth,
        customHeight,
        bitrateMbps,
        fps,
        codec,
        exportFormat,
        activeProfileId,
      },
      audioDuckingEnabled,
      audioDuckingLevel,
      watermark,
      activeProjectName,
    }),
    [
      clips,
      commandHistory.composition,
      bgAudioFileId,
      audioFilesInBank,
      selectedClipId,
      timelineZoom,
      renderPreset,
      customWidth,
      customHeight,
      bitrateMbps,
      fps,
      codec,
      exportFormat,
      activeProfileId,
      audioDuckingEnabled,
      audioDuckingLevel,
      watermark,
      activeProjectName,
    ]
  );

  const currentAutosaveFingerprint = useMemo(
    () =>
      buildStudioAutosaveFingerprint({
        ...currentAutosaveDraftBase,
        playheadSec: 0,
      }),
    [currentAutosaveDraftBase]
  );

  latestAutosavePayloadRef.current = {
    userKey: userCacheKey,
    draft: {
      ...currentAutosaveDraftBase,
      playheadSec: playheadRef.current,
    },
    fingerprint: currentAutosaveFingerprint,
    hasContent: hasAutosavableStudioContent(currentAutosaveDraftBase),
    isExporting,
  };

  const flushAutosave = useCallback(async (options?: { force?: boolean }) => {
    const payload = latestAutosavePayloadRef.current;
    if (!payload || payload.isExporting) return;
    if (autosaveInFlightRef.current && !options?.force) return;

    if (!payload.hasContent) {
      if (!hasPersistedDraftRef.current) {
        lastSavedFingerprintRef.current = payload.fingerprint;
        if (isMountedRef.current) {
          setAutosaveStatus('idle');
          setLastAutosavedAt(null);
        }
        return;
      }

      autosaveInFlightRef.current = true;
      try {
        await deleteStudioAutosave(payload.userKey);
        hasPersistedDraftRef.current = false;
        lastSavedFingerprintRef.current = payload.fingerprint;
        if (isMountedRef.current) {
          setAutosaveStatus('idle');
          setLastAutosavedAt(null);
        }
      } catch {
        if (isMountedRef.current) {
          setAutosaveStatus('error');
        }
      } finally {
        autosaveInFlightRef.current = false;
      }
      return;
    }

    if (!options?.force && payload.fingerprint === lastSavedFingerprintRef.current) {
      return;
    }

    autosaveInFlightRef.current = true;
    if (isMountedRef.current) {
      setAutosaveStatus('saving');
    }
    try {
      const saved = await saveStudioAutosave(payload.userKey, {
        ...payload.draft,
        playheadSec: playheadRef.current,
      });
      hasPersistedDraftRef.current = true;
      lastSavedFingerprintRef.current = payload.fingerprint;
      if (isMountedRef.current) {
        setLastAutosavedAt(saved.savedAt);
        setAutosaveStatus('saved');
      }
    } catch {
      if (isMountedRef.current) {
        setAutosaveStatus('error');
      }
    } finally {
      autosaveInFlightRef.current = false;
    }
  }, []);

  // Debounced auto-save after timeline, filter, composition, or output edits
  useEffect(() => {
    if (!autosaveHydrated || isExporting) return;
    const payload = latestAutosavePayloadRef.current;
    if (!payload) return;

    if (!payload.hasContent) {
      if (hasPersistedDraftRef.current) {
        void flushAutosave();
      }
      return;
    }

    if (payload.fingerprint === lastSavedFingerprintRef.current) {
      return;
    }

    setAutosaveStatus((prev) => (prev === 'saving' ? prev : 'dirty'));
    const timerId = window.setTimeout(() => {
      void flushAutosave();
    }, STUDIO_AUTOSAVE_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [autosaveHydrated, isExporting, currentAutosaveFingerprint, flushAutosave]);

  // Periodic interval auto-save safety net for active editing sessions
  useEffect(() => {
    if (!autosaveHydrated) return;
    const intervalId = window.setInterval(() => {
      void flushAutosave();
    }, STUDIO_AUTOSAVE_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [autosaveHydrated, flushAutosave]);

  // Flush dirty draft immediately on tab hide, refresh/navigation, or unmount
  useEffect(() => {
    if (!autosaveHydrated) return;
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushAutosave();
      }
    };
    const handlePageHide = () => {
      void flushAutosave();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (latestAutosavePayloadRef.current?.userKey === userCacheKey) {
        void flushAutosave();
      }
    };
  }, [autosaveHydrated, userCacheKey, flushAutosave]);

  // Consume clips sent from Media Bank after IndexedDB draft hydration completes
  useEffect(() => {
    if (!autosaveHydrated || initialTimelineFiles.length === 0) return;
    const toAdd = [...initialTimelineFiles];
    onClearInitialTimelineFiles();
    (async () => {
      for (const file of toAdd) {
        await addFileToTimeline(file);
      }
    })();
  }, [
    autosaveHydrated,
    initialTimelineFiles,
    onClearInitialTimelineFiles,
    addFileToTimeline,
  ]);

  const totalDurationSec = useMemo(
    () => clips.reduce((acc, c) => acc + c.durationSec, 0),
    [clips]
  );

  const effectiveProgress = hasBackgroundQueue
    ? activeBackgroundJob?.progress ?? 0
    : exportProgress;
  const effectiveRemainingSec = hasBackgroundQueue
    ? activeBackgroundJob?.remainingSeconds ?? null
    : exportRemainingSec;
  const effectiveStage: VideoRenderStage = hasBackgroundQueue
    ? activeBackgroundJob?.status === 'finalizing'
      ? 'finalizing'
      : activeBackgroundJob?.status === 'rendering'
        ? 'rendering'
        : 'preparing'
    : renderStage;
  const effectivePresetLabel =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.presetLabel
      : activeExportLabel;
  const effectiveDimensions =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.dimensionsLabel
      : `${outputDimensions.width}×${outputDimensions.height}`;
  const effectiveExportFormat =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.exportFormat
      : exportFormat;
  const effectiveRenderedSec = hasBackgroundQueue
    ? activeBackgroundJob?.renderedSec ?? 0
    : exportRenderedSec;
  const effectiveTotalDurationSec =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.totalDurationSec
      : totalDurationSec;
  const effectiveRenderedFrames = hasBackgroundQueue
    ? activeBackgroundJob?.renderedFrames ?? 0
    : exportRenderedFrames;
  const effectiveTotalFrames = hasBackgroundQueue
    ? activeBackgroundJob?.totalFrames ?? 0
    : exportTotalFrames;
  const effectiveFps =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.fps
      : safeFps;
  const effectivePreparedClips = hasBackgroundQueue
    ? activeBackgroundJob?.preparedClips ?? 0
    : exportPreparedClips;
  const effectiveTotalClips =
    hasBackgroundQueue && activeBackgroundJob
      ? activeBackgroundJob.snapshot.clips.length
      : clips.length;

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedClipId) || null,
    [clips, selectedClipId]
  );

  const clipSegments = useMemo(() => {
    let cursor = 0;
    return clips.map((clip) => {
      const start = cursor;
      const end = cursor + clip.durationSec;
      cursor = end;
      return { clip, start, end };
    });
  }, [clips]);

  // Draw a single frame at time `t` onto target canvas
  const drawFrameAtTime = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      t: number,
      renderMode: 'preview' | 'realtime-export' | 'frame-export' = 'preview'
    ) => {
      ctx.fillStyle = '#090D16';
      ctx.fillRect(0, 0, width, height);

      if (clipSegments.length === 0) {
        const promptFontSize = Math.max(15, Math.round(width * 0.02));
        ctx.fillStyle = '#94A3B8';
        ctx.font = `500 ${promptFontSize}px "Plus Jakarta Sans", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Add clips from your Media Bank below to preview', width / 2, height / 2);
        return;
      }

      const activeSegIndex = clipSegments.findIndex(
        (seg, idx) =>
          t >= seg.start && (t < seg.end || idx === clipSegments.length - 1)
      );
      if (activeSegIndex === -1) return;

      const seg = clipSegments[activeSegIndex];
      const clip = seg.clip;
      const localT = Math.max(0, t - seg.start);
      const progress = Math.min(1, localT / Math.max(0.01, clip.durationSec));
      const isExportPass = renderMode !== 'preview' || isExportingRef.current;

      const drawVisual = (
        targetClip: TimelineClip,
        clipLocalT: number,
        clipProgress: number,
        alpha: number,
        transform?: Partial<LayerDrawTransform>
      ) => {
        const entry = loadedMediaRef.current.get(targetClip.assetId);
        if (!entry) return;

        const proxyEntry =
          proxyEnabled && renderMode === 'preview' && entry.kind === 'video'
            ? proxyVideoElMapRef.current.get(targetClip.assetId)
            : undefined;
        const sourceEl =
          entry.kind === 'image'
            ? entry.imageEl
            : proxyEntry?.videoEl ?? entry.videoEl;
        if (!sourceEl) return;

        const srcW =
          entry.kind === 'image'
            ? (sourceEl as HTMLImageElement).naturalWidth
            : (sourceEl as HTMLVideoElement).videoWidth;
        const srcH =
          entry.kind === 'image'
            ? (sourceEl as HTMLImageElement).naturalHeight
            : (sourceEl as HTMLVideoElement).videoHeight;

        if (!srcW || !srcH) return;

        const kfEval = evaluateClipKeyframes(targetClip.keyframes, clipLocalT);

        if (entry.kind === 'video') {
          const vEl = sourceEl as HTMLVideoElement;
          const a1LaneMuted = audioMix.lanes.A1.muted;
          vEl.muted = targetClip.muted || a1LaneMuted || isExportPass;
          if (!vEl.muted) {
            vEl.volume = Math.max(0, Math.min(1, audioMix.lanes.A1.volume * kfEval.volume));
          }
          const clipRate = Math.min(2, Math.max(0.5, targetClip.playbackRate ?? 1));
          const desiredVideoTime = Math.min(
            Math.max(0, targetClip.sourceStartSec + clipLocalT * clipRate),
            Math.max(0.1, (entry.durationSec || 5) - 0.05)
          );
          if (renderMode === 'frame-export') {
            // Frame-accurate WebCodecs export already paused and sought the video element
            if (!vEl.paused) vEl.pause();
          } else if (isPlaying || renderMode === 'realtime-export') {
            if (Math.abs(vEl.playbackRate - clipRate) > 0.01) {
              vEl.playbackRate = clipRate;
            }
            if (vEl.paused) {
              vEl.currentTime = desiredVideoTime;
              vEl.play().catch(() => {});
            } else if (Math.abs(vEl.currentTime - desiredVideoTime) > 0.35) {
              vEl.currentTime = desiredVideoTime;
            }
          } else {
            if (!vEl.paused) vEl.pause();
            if (Math.abs(vEl.currentTime - desiredVideoTime) > 0.08) {
              vEl.currentTime = desiredVideoTime;
            }
          }
          if (vEl.readyState < 2) {
            return;
          }
        }

        // Compute cover scaling + Ken Burns motion + keyframe scale curve
        const baseScale = Math.max(width / srcW, height / srcH);
        let zoom = 1;
        let offsetX = 0;
        let offsetY = 0;

        if (targetClip.motion === 'zoom-in') {
          zoom = 1 + 0.12 * clipProgress;
        } else if (targetClip.motion === 'zoom-out') {
          zoom = 1.12 - 0.12 * clipProgress;
        } else if (targetClip.motion === 'pan-left') {
          zoom = 1.1;
          offsetX = (0.5 - clipProgress) * width * 0.08;
        } else if (targetClip.motion === 'pan-right') {
          zoom = 1.1;
          offsetX = (clipProgress - 0.5) * width * 0.08;
        }

        const drawW = srcW * baseScale * zoom * kfEval.scale;
        const drawH = srcH * baseScale * zoom * kfEval.scale;
        const dx = (width - drawW) / 2 + offsetX;
        const dy = (height - drawH) / 2 + offsetY;

        const bypassForPreview = renderMode === 'preview' && bypassFiltersPreview;
        const clipFilter = bypassForPreview
          ? DEFAULT_CLIP_FILTER
          : normalizeClipFilter(targetClip);
        const needsFilter = hasActiveClipFilter(clipFilter);
        let drawSource: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement =
          sourceEl;
        let usedCssFallback = false;

        if (needsFilter) {
          if (hardwareAccelerationEnabled) {
            const gpuOutput = webgpuProcessorRef.current?.isWebGPUAvailable()
              ? webgpuProcessorRef.current.applyFilter(
                  sourceEl,
                  srcW,
                  srcH,
                  clipFilter
                )
              : null;
            if (gpuOutput) {
              drawSource = gpuOutput;
            } else {
              const glOutput = getWebGLProcessor()?.applyFilter(
                sourceEl,
                srcW,
                srcH,
                clipFilter
              );
              if (glOutput) {
                drawSource = glOutput;
              } else {
                usedCssFallback = true;
              }
            }
          } else {
            usedCssFallback = true;
          }
        }

        ctx.save();
        if (transform?.clipRect) {
          ctx.beginPath();
          ctx.rect(
            transform.clipRect.x,
            transform.clipRect.y,
            transform.clipRect.w,
            transform.clipRect.h
          );
          ctx.clip();
        }
        if (transform?.translateX || transform?.translateY) {
          ctx.translate(transform.translateX ?? 0, transform.translateY ?? 0);
        }
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha * kfEval.opacity));
        if (usedCssFallback) {
          ctx.filter = buildCssFilterFallback(clipFilter);
        }
        ctx.drawImage(drawSource, dx, dy, drawW, drawH);
        if (usedCssFallback) {
          ctx.filter = 'none';
        }

        // Styled & animated text overlay (respecting T1 timed overlay range)
        if (targetClip.overlayText.trim()) {
          const overlayRange = resolveClipOverlayRange(targetClip);
          const overlayElapsed = clipLocalT - overlayRange.startOffsetSec;
          if (overlayElapsed >= 0 && overlayElapsed <= overlayRange.durationSec) {
            drawStyledOverlayText(ctx, width, height, {
              text: targetClip.overlayText,
              position: targetClip.overlayPosition,
              stylePreset: targetClip.overlayStyle,
              animation: targetClip.overlayAnimation,
              elapsedInClipSec: overlayElapsed,
              clipDurationSec: overlayRange.durationSec,
            });
          }
        }
        ctx.restore();
      };

      const prevSeg = activeSegIndex > 0 ? clipSegments[activeSegIndex - 1] : null;
      const txPlan = computeTransitionFramePlan({
        clip,
        prevClip: prevSeg?.clip ?? null,
        localT,
        width,
        height,
      });

      if (txPlan.needsPrevClip && prevSeg && txPlan.outgoing) {
        const prevLocal = Math.max(
          0,
          prevSeg.clip.durationSec - (txPlan.effectiveDurationSec - localT)
        );
        drawVisual(prevSeg.clip, prevLocal, 1, txPlan.outgoing.alpha, txPlan.outgoing);
      }
      if (txPlan.incoming.alpha > 0.001) {
        drawVisual(clip, localT, progress, txPlan.incoming.alpha, txPlan.incoming);
      }
      if (txPlan.dipOverlay && txPlan.dipOverlay.alpha > 0.001) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, txPlan.dipOverlay.alpha));
        ctx.fillStyle = txPlan.dipOverlay.color;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }

      if (v2Overlays.length > 0) {
        compositeV2OverlaysOnCanvas({
          ctx,
          width,
          height,
          timelineTimeSec: t,
          overlays: v2Overlays,
          resolveSource: (ov, localOvTime) => {
            const entry =
              loadedMediaRef.current.get(getEffectiveFileId(ov.file)) ??
              loadedMediaRef.current.get(ov.assetId);
            if (!entry) return null;
            if (entry.kind === 'image' && entry.imageEl) {
              return {
                element: entry.imageEl,
                srcW: entry.imageEl.naturalWidth,
                srcH: entry.imageEl.naturalHeight,
              };
            }
            if (entry.kind === 'video' && entry.videoEl) {
              const vEl = entry.videoEl;
              vEl.muted = true;
              const desired = Math.min(
                Math.max(0, ov.sourceStartSec + localOvTime),
                Math.max(0.1, (entry.durationSec || 5) - 0.05)
              );
              if (Math.abs(vEl.currentTime - desired) > 0.25) {
                vEl.currentTime = desired;
              }
              if (vEl.readyState < 2) return null;
              return {
                element: vEl,
                srcW: vEl.videoWidth,
                srcH: vEl.videoHeight,
              };
            }
            return null;
          },
        });
      }

      if (!bypassFiltersPreview && phase2Tools.brandKit.activeLutId) {
        const activeLut = resolveLutById(
          phase2Tools.brandKit.activeLutId,
          phase2Tools.brandKit.customLuts
        );
        if (activeLut) {
          applyLutToCanvas(
            ctx,
            width,
            height,
            activeLut,
            phase2Tools.brandKit.lutIntensity ?? 0.85
          );
        }
      }

      if (motionGraphics.length > 0) {
        renderMotionGraphicsOnCanvas(ctx, motionGraphics, t, width, height);
      }

      if (watermark.enabled) {
        drawWatermarkOnCanvas(ctx, width, height, watermark, {
          timelineTimeSec: t,
          totalDurationSec,
          logoImage: watermarkLogoElRef.current ?? watermarkLogoEl,
        });
      }

      if (phase2Tools.karaokeConfig.enabled && phase2Tools.karaokeConfig.words.length > 0) {
        drawKaraokeCaptionOverlay(ctx, width, height, t, phase2Tools.karaokeConfig);
      }

      if (renderMode === 'preview' && phase2Tools.brandKit.safeZoneGuide !== 'off') {
        drawSafeZoneGuideOverlay(ctx, width, height, phase2Tools.brandKit.safeZoneGuide);
      }
    },
    [
      clipSegments,
      getWebGLProcessor,
      hardwareAccelerationEnabled,
      isPlaying,
      bypassFiltersPreview,
      watermark,
      watermarkLogoEl,
      totalDurationSec,
      motionGraphics,
      phase2Tools.karaokeConfig,
      phase2Tools.brandKit.safeZoneGuide,
      phase2Tools.brandKit.activeLutId,
      phase2Tools.brandKit.lutIntensity,
      phase2Tools.brandKit.customLuts,
      v2Overlays,
      proxyEnabled,
      audioMix.lanes.A1.muted,
      audioMix.lanes.A1.volume,
    ]
  );

  // Preload active watermark logo image (inline data URL or Drive Media Bank image)
  useEffect(() => {
    let cancelled = false;
    const needsLogo =
      watermark.enabled && (watermark.mode === 'logo' || watermark.mode === 'both');
    if (!needsLogo || (!watermark.logoDataUrl && !watermark.logoFileId)) {
      watermarkLogoElRef.current = null;
      setWatermarkLogoEl(null);
      return;
    }

    const resolveLogo = async () => {
      if (watermark.logoDataUrl) {
        const img = await loadWatermarkLogoImage(watermark.logoDataUrl);
        if (!cancelled) {
          watermarkLogoElRef.current = img;
          setWatermarkLogoEl(img);
        }
        return;
      }
      if (watermark.logoFileId) {
        const bankMatch = imageFilesInBank.find((f) => f.id === watermark.logoFileId);
        const logoFile: DriveFile = bankMatch ?? {
          id: watermark.logoFileId,
          name: watermark.logoFileName || 'watermark-logo.png',
          mimeType: 'image/png',
        };
        try {
          const entry = await loadAssetElement(logoFile);
          if (!cancelled && entry.imageEl) {
            watermarkLogoElRef.current = entry.imageEl;
            setWatermarkLogoEl(entry.imageEl);
          }
        } catch {
          if (!cancelled) {
            watermarkLogoElRef.current = null;
            setWatermarkLogoEl(null);
          }
        }
      }
    };
    void resolveLogo();
    return () => {
      cancelled = true;
    };
  }, [
    watermark.enabled,
    watermark.mode,
    watermark.logoDataUrl,
    watermark.logoFileId,
    watermark.logoFileName,
    imageFilesInBank,
    loadAssetElement,
  ]);

  // Redraw canvas whenever playhead or clips/aspect ratio/preset changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dims = outputDimensions;
    if (canvas.width !== dims.width || canvas.height !== dims.height) {
      canvas.width = dims.width;
      canvas.height = dims.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawFrameAtTime(ctx, dims.width, dims.height, playheadSec);
  }, [outputDimensions, playheadSec, drawFrameAtTime, clips, loadingAssetIds, videoSeekRevision]);

  // Playback loop
  useEffect(() => {
    if (!isPlaying || totalDurationSec <= 0) return;

    let rafId = 0;
    let lastTimestamp = performance.now();

    const applyBgAudioVolumeAt = (timeSec: number) => {
      const activeSeg = clipSegments.find(
        (seg, idx) =>
          timeSec >= seg.start && (timeSec < seg.end || idx === clipSegments.length - 1)
      );
      const hasVoiceAudio = Boolean(
        activeSeg && activeSeg.clip.mediaKind === 'video' && !activeSeg.clip.muted
      );
      const voiceEnergyDb = hasVoiceAudio ? -14 : -60;
      const mixResult = computeMultiTrackAudioGains({
        mix: {
          ...audioMix,
          autoDucking: {
            ...audioMix.autoDucking,
            enabled: audioDuckingEnabled && audioMix.autoDucking.enabled,
          },
        },
        timeSec,
        totalDurationSec,
        voiceEnergyDb,
      });

      setDuckingActive((prev) =>
        prev === mixResult.duckingActive ? prev : mixResult.duckingActive
      );

      if (bgAudioElRef.current) {
        const duckFallback =
          audioDuckingEnabled && hasVoiceAudio ? Math.min(1, Math.max(0.05, audioDuckingLevel)) : 1;
        const a2Gain = Math.min(1, Math.max(0, bgAudioVolume * mixResult.gains.A2 * duckFallback));
        bgAudioElRef.current.volume = a2Gain;
      }
      if (a3AudioElRef.current) {
        a3AudioElRef.current.volume = Math.min(1, Math.max(0, mixResult.gains.A3));
      }
    };

    // Sync A2 background music if selected
    if (bgAudioFileId) {
      const audioFile = audioFilesInBank.find((f) => f.id === bgAudioFileId);
      if (audioFile) {
        const entry = loadedMediaRef.current.get(getEffectiveFileId(audioFile));
        if (entry?.url) {
          if (!bgAudioElRef.current) {
            bgAudioElRef.current = new Audio(entry.url);
          } else if (bgAudioElRef.current.src !== entry.url) {
            bgAudioElRef.current.src = entry.url;
          }
          applyBgAudioVolumeAt(playheadRef.current);
          bgAudioElRef.current.currentTime = playheadRef.current;
          bgAudioElRef.current.play().catch(() => {});
        }
      }
    }

    // Sync A3 SFX lane audio if selected
    if (a3SfxFileId) {
      const sfxFile = audioFilesInBank.find((f) => f.id === a3SfxFileId);
      if (sfxFile) {
        const entry = loadedMediaRef.current.get(getEffectiveFileId(sfxFile));
        if (entry?.url) {
          if (!a3AudioElRef.current) {
            a3AudioElRef.current = new Audio(entry.url);
          } else if (a3AudioElRef.current.src !== entry.url) {
            a3AudioElRef.current.src = entry.url;
          }
          applyBgAudioVolumeAt(playheadRef.current);
          a3AudioElRef.current.currentTime = playheadRef.current;
          a3AudioElRef.current.play().catch(() => {});
        }
      }
    }

    const tick = (now: number) => {
      const dt = (now - lastTimestamp) / 1000;
      lastTimestamp = now;
      const nextTime = playheadRef.current + dt;

      if (nextTime >= totalDurationSec) {
        playheadRef.current = 0;
        setPlayheadSec(0);
        setIsPlaying(false);
        bgAudioElRef.current?.pause();
        a3AudioElRef.current?.pause();
        return;
      }

      applyBgAudioVolumeAt(nextTime);
      playheadRef.current = nextTime;
      setPlayheadSec(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      bgAudioElRef.current?.pause();
      a3AudioElRef.current?.pause();
      for (const entry of loadedMediaRef.current.values()) {
        if (entry.kind === 'video' && entry.videoEl && !entry.videoEl.paused) {
          entry.videoEl.pause();
        }
      }
    };
  }, [
    isPlaying,
    totalDurationSec,
    bgAudioFileId,
    a3SfxFileId,
    bgAudioVolume,
    audioFilesInBank,
    audioDuckingEnabled,
    audioDuckingLevel,
    audioMix,
    clipSegments,
  ]);

  const handleTogglePlay = () => {
    if (clips.length === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
    } else {
      playheadRef.current = playheadSec >= totalDurationSec ? 0 : playheadSec;
      setIsPlaying(true);
    }
  };

  const handleScrub = (val: number) => {
    setIsPlaying(false);
    playheadRef.current = val;
    setPlayheadSec(val);
  };

  const updateSelectedClip = (patch: Partial<TimelineClip>, actionLabel?: string) => {
    if (!selectedClipId) return;
    const current = clips.find((c) => c.id === selectedClipId);
    if (!current) return;
    const previousPatch: Partial<TimelineClip> = {};
    for (const key of Object.keys(patch) as Array<keyof TimelineClip>) {
      (previousPatch as Record<string, unknown>)[key] = current[key];
    }
    runTimelineCommand(
      createUpdateClipCommand(
        current.id,
        previousPatch,
        patch,
        actionLabel || `Edit ${current.file.name}`
      ),
      450
    );
  };

  const handleApplyFiltersToAllClips = () => {
    if (!selectedClip || clips.length < 2) return;
    const targetFilter = normalizeClipFilter(selectedClip);
    const nextPatch = buildClipFilterPatch(targetFilter);
    const updates = clips
      .filter((clip) => !areClipFiltersEqual(normalizeClipFilter(clip), targetFilter))
      .map((clip) => ({
        clipId: clip.id,
        previousPatch: buildClipFilterPatch(normalizeClipFilter(clip)),
        nextPatch,
      }));

    if (updates.length === 0) return;

    const summary = formatClipFilterSummary(targetFilter) || 'Original';
    runTimelineCommand(
      createBatchUpdateClipsCommand(
        updates,
        `Apply filter (${summary}) to all clips`
      )
    );
    onNotify?.({
      variant: 'success',
      title: 'Filters applied to timeline',
      description: `Applied "${summary}" across ${clips.length} timeline clips.`,
      durationMs: 3500,
    });
  };

  const moveClip = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= clips.length) return;
    runTimelineCommand(
      createReorderClipCommand(index, targetIdx, clips[index]?.file.name)
    );
  };

  const handleReorderDrop = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) return;
    runTimelineCommand(
      createReorderClipCommand(fromIdx, toIdx, clips[fromIdx]?.file.name)
    );
  };

  const handleUndoTimeline = useCallback(() => {
    setCommandHistory((prev) => undoTimelineCommand(prev));
  }, []);

  const handleRedoTimeline = useCallback(() => {
    setCommandHistory((prev) => redoTimelineCommand(prev));
  }, []);

  // Keep selectedClipId valid if Undo/Redo removes the active clip
  useEffect(() => {
    if (selectedClipId && !clips.some((c) => c.id === selectedClipId)) {
      setSelectedClipId(clips[0]?.id ?? null);
    }
  }, [clips, selectedClipId]);

  // Keep output dimensions synchronized when aspect ratio changes via UI or Undo/Redo
  useEffect(() => {
    if (prevAspectRef.current === aspectRatio) return;
    prevAspectRef.current = aspectRatio;
    if (skipNextAspectDimsSyncRef.current) {
      skipNextAspectDimsSyncRef.current = false;
      return;
    }
    const dims = getOutputDimensions(aspectRatio, renderPreset);
    setCustomWidth(dims.width);
    setCustomHeight(dims.height);
    setActiveProfileId('');
  }, [aspectRatio, renderPreset]);

  // Pause background audio when removed via Undo/Redo
  useEffect(() => {
    if (!bgAudioFileId) {
      bgAudioElRef.current?.pause();
    }
  }, [bgAudioFileId]);

  const handleClearTimeline = () => {
    if (clips.length === 0) return;
    setIsPlaying(false);
    playheadRef.current = 0;
    setPlayheadSec(0);
    setSelectedClipId(null);
    runTimelineCommand(createClearTimelineCommand(clips));
  };

  const duplicateClip = (clip: TimelineClip) => {
    const idx = clips.findIndex((c) => c.id === clip.id);
    const copy: TimelineClip = {
      ...clip,
      id: `${clip.file.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    runTimelineCommand(
      createDuplicateClipCommand(copy, idx >= 0 ? idx + 1 : undefined)
    );
    setSelectedClipId(copy.id);
  };

  const removeClip = (id: string) => {
    const idx = clips.findIndex((c) => c.id === id);
    if (idx === -1) return;
    runTimelineCommand(createRemoveClipCommand(clips[idx], idx));
    if (selectedClipId === id) setSelectedClipId(null);
  };

  const toggleClipMute = (clip: TimelineClip) => {
    const nextMuted = !clip.muted;
    runTimelineCommand(
      createUpdateClipCommand(
        clip.id,
        { muted: clip.muted },
        { muted: nextMuted },
        `${nextMuted ? 'Mute' : 'Unmute'} audio (${clip.file.name})`
      )
    );
  };

  const lastShortcutNonceRef = useRef<number>(-1);
  const executeStudioShortcutRef = useRef<(action: VideoStudioShortcutAction) => void>(
    () => {}
  );
  executeStudioShortcutRef.current = (action) => {
    if (isExporting) return;

    switch (action.type) {
      case 'studio-toggle-play':
        handleTogglePlay();
        break;
      case 'studio-step-backward': {
        const step = action.large ? 2 : 0.5;
        handleScrub(Math.max(0, Number((playheadRef.current - step).toFixed(2))));
        break;
      }
      case 'studio-step-forward': {
        const step = action.large ? 2 : 0.5;
        handleScrub(
          Math.min(totalDurationSec, Number((playheadRef.current + step).toFixed(2)))
        );
        break;
      }
      case 'studio-jump-start':
        handleScrub(0);
        break;
      case 'studio-jump-end':
        handleScrub(totalDurationSec);
        break;
      case 'studio-undo':
        if (canUndo) {
          handleUndoTimeline();
        }
        break;
      case 'studio-redo':
        if (canRedo) {
          handleRedoTimeline();
        }
        break;
      case 'studio-duplicate-clip': {
        const target = selectedClip || clips[0];
        if (target) {
          duplicateClip(target);
        }
        break;
      }
      case 'studio-remove-clip': {
        const target = selectedClip || clips[clips.length - 1];
        if (target) {
          removeClip(target.id);
        }
        break;
      }
      case 'studio-select-prev-clip': {
        if (clips.length === 0) break;
        const idx = clips.findIndex((c) => c.id === selectedClipId);
        const prevIdx = idx <= 0 ? clips.length - 1 : idx - 1;
        setSelectedClipId(clips[prevIdx].id);
        break;
      }
      case 'studio-select-next-clip': {
        if (clips.length === 0) break;
        const idx = clips.findIndex((c) => c.id === selectedClipId);
        const nextIdx = idx < 0 || idx >= clips.length - 1 ? 0 : idx + 1;
        setSelectedClipId(clips[nextIdx].id);
        break;
      }
      case 'studio-move-clip-left': {
        const idx = clips.findIndex((c) => c.id === selectedClipId);
        if (idx > 0) {
          moveClip(idx, -1);
        }
        break;
      }
      case 'studio-move-clip-right': {
        const idx = clips.findIndex((c) => c.id === selectedClipId);
        if (idx >= 0 && idx < clips.length - 1) {
          moveClip(idx, 1);
        }
        break;
      }
      case 'studio-zoom-in':
        applyTimelineZoom(timelineZoom + 25);
        break;
      case 'studio-zoom-out':
        applyTimelineZoom(timelineZoom - 25);
        break;
      case 'studio-reset-zoom':
        applyTimelineZoom(100);
        break;
      case 'studio-toggle-snap':
        setSnapSettings((prev) => {
          const next = { ...prev, enabled: !prev.enabled };
          saveTimelineSnapSettings(userCacheKey, next);
          return next;
        });
        showTemporarySnapGuide(null, 0);
        break;
      case 'studio-toggle-mute': {
        const target =
          selectedClip && selectedClip.mediaKind === 'video'
            ? selectedClip
            : clips.find((c) => c.mediaKind === 'video');
        if (target) {
          toggleClipMute(target);
        }
        break;
      }
      case 'studio-align-cut':
        if (alignableCutTarget) {
          handleAlignCutToPlayhead();
        }
        break;
    }
  };

  useEffect(() => {
    if (!shortcutCommand || shortcutCommand.nonce === lastShortcutNonceRef.current) {
      return;
    }
    lastShortcutNonceRef.current = shortcutCommand.nonce;
    executeStudioShortcutRef.current(shortcutCommand.action);
  }, [shortcutCommand]);

  const activeBgAudioFile = useMemo(
    () =>
      bgAudioFileId
        ? audioFilesInBank.find((f) => f.id === bgAudioFileId) || null
        : null,
    [bgAudioFileId, audioFilesInBank]
  );

  const activeAudioSourceFiles = useMemo(() => {
    const map = new Map<string, DriveFile>();
    if (activeBgAudioFile) {
      map.set(getEffectiveFileId(activeBgAudioFile), activeBgAudioFile);
    }
    for (const clip of clips) {
      if (clip.mediaKind === 'video') {
        map.set(getEffectiveFileId(clip.file), clip.file);
      }
    }
    return Array.from(map.entries()).map(([key, file]) => ({ key, file }));
  }, [activeBgAudioFile, clips]);

  // Decode audio PCM samples for all unmuted imported video clips and selected background audio
  useEffect(() => {
    const missing = activeAudioSourceFiles.filter(
      ({ key }) => !decodedAudioMap[key] && !decodedAudioInFlightRef.current.has(key)
    );
    if (missing.length === 0) {
      if (activeAudioSourceFiles.length === 0) {
        setWaveformLoading(false);
      }
      return;
    }

    let cancelled = false;
    setWaveformLoading(true);

    const decodeOne = async (key: string, file: DriveFile) => {
      decodedAudioInFlightRef.current.add(key);
      try {
        const entry = await loadAssetElement(file);
        const res = await fetch(entry.url);
        const buf = await res.arrayBuffer();
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) {
          return 'unavailable' as const;
        }
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(buf);
          const channelCount = decoded.numberOfChannels;
          const leftSamples =
            channelCount >= 1
              ? new Float32Array(decoded.getChannelData(0))
              : new Float32Array(0);
          const rightSamples =
            channelCount >= 2
              ? new Float32Array(decoded.getChannelData(1))
              : leftSamples;
          let monoSamples: Float32Array;
          if (channelCount <= 1) {
            monoSamples = leftSamples;
          } else {
            monoSamples = new Float32Array(decoded.length);
            for (let ch = 0; ch < channelCount; ch += 1) {
              const data = decoded.getChannelData(ch);
              for (let i = 0; i < decoded.length; i += 1) {
                const abs = Math.abs(data[i]);
                if (abs > monoSamples[i]) monoSamples[i] = abs;
              }
            }
          }
          return {
            samples: monoSamples,
            leftSamples,
            rightSamples,
            sampleRate: decoded.sampleRate,
          };
        } finally {
          await ctx.close().catch(() => {});
        }
      } catch {
        return 'unavailable' as const;
      } finally {
        decodedAudioInFlightRef.current.delete(key);
      }
    };

    Promise.all(
      missing.map(async ({ key, file }) => ({
        key,
        result: await decodeOne(key, file),
      }))
    ).then((results) => {
      if (cancelled) return;
      setDecodedAudioMap((prev) => {
        const next = { ...prev };
        for (const { key, result } of results) {
          next[key] = result;
        }
        return next;
      });
      setWaveformLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [activeAudioSourceFiles, decodedAudioMap, loadAssetElement]);

  const bgDecodedEntry = useMemo(() => {
    if (!activeBgAudioFile) return null;
    const entry = decodedAudioMap[getEffectiveFileId(activeBgAudioFile)];
    return entry && entry !== 'unavailable' ? entry : null;
  }, [activeBgAudioFile, decodedAudioMap]);

  const decodedClipSources = useMemo(() => {
    return clips.filter((c) => {
      if (c.mediaKind !== 'video' || c.muted) return false;
      const entry = decodedAudioMap[getEffectiveFileId(c.file)];
      return Boolean(entry && entry !== 'unavailable');
    });
  }, [clips, decodedAudioMap]);

  const waveformUnavailable = useMemo(() => {
    if (!activeBgAudioFile) return false;
    const bgEntry = decodedAudioMap[getEffectiveFileId(activeBgAudioFile)];
    return bgEntry === 'unavailable' && decodedClipSources.length === 0;
  }, [activeBgAudioFile, decodedAudioMap, decodedClipSources.length]);

  const waveformSourceLabel = useMemo(() => {
    if (activeBgAudioFile && bgDecodedEntry) {
      if (decodedClipSources.length > 0) {
        return `Bg Music: ${activeBgAudioFile.name} + ${decodedClipSources.length} clip${
          decodedClipSources.length === 1 ? '' : 's'
        }`;
      }
      return `Bg Music: ${activeBgAudioFile.name}`;
    }
    if (decodedClipSources.length === 1) {
      return `Clip Audio: ${decodedClipSources[0].file.name}`;
    }
    if (decodedClipSources.length > 1) {
      return `${decodedClipSources.length} Imported Clips Audio`;
    }
    return null;
  }, [activeBgAudioFile, bgDecodedEntry, decodedClipSources]);

  const waveformBucketCount = useMemo(
    () => Math.min(512, Math.max(128, Math.round(128 * Math.max(1, timelineZoom / 100)))),
    [timelineZoom]
  );

  const waveformCanvasWidth = useMemo(
    () => Math.min(2880, Math.round(720 * Math.max(1, timelineZoom / 100))),
    [timelineZoom]
  );

  const waveformAnalysis = useMemo(() => {
    if (!bgDecodedEntry && decodedClipSources.length === 0) return null;

    return buildCompositeClipsWaveformAnalysis({
      clipSegments: clipSegments.map(({ clip, start, end }) => {
        const entry =
          clip.mediaKind === 'video' && !clip.muted
            ? decodedAudioMap[getEffectiveFileId(clip.file)]
            : undefined;
        const valid = entry && entry !== 'unavailable' ? entry : null;
        return {
          startSec: start,
          endSec: end,
          sourceStartSec: clip.sourceStartSec,
          muted: clip.muted,
          samples: valid?.samples || null,
          sampleRate: valid?.sampleRate,
        };
      }),
      totalDurationSec,
      bgAudio: bgDecodedEntry
        ? {
            samples: bgDecodedEntry.samples,
            sampleRate: bgDecodedEntry.sampleRate,
            volume: bgAudioVolume,
            loopAudio: true,
          }
        : null,
      bucketCount: waveformBucketCount,
    });
  }, [
    bgDecodedEntry,
    decodedClipSources.length,
    clipSegments,
    decodedAudioMap,
    totalDurationSec,
    bgAudioVolume,
    waveformBucketCount,
  ]);

  const effectiveWaveformDuration = useMemo(() => {
    if (totalDurationSec > 0) return totalDurationSec;
    if (!bgDecodedEntry) return 0;
    return bgDecodedEntry.samples.length / bgDecodedEntry.sampleRate;
  }, [totalDurationSec, bgDecodedEntry]);

  const timelineRuler = useMemo(
    () => buildTimelineRulerTicks(totalDurationSec, timelineZoom),
    [totalDurationSec, timelineZoom]
  );

  // Real-time stereo (L/R) peak meter readings synced to current playhead
  const { clipMeterMap, bgAudioMeter } = useMemo(() => {
    const nextClips: Record<string, StereoAudioMeterReading> = {};
    for (let i = 0; i < clipSegments.length; i += 1) {
      const seg = clipSegments[i];
      const clip = seg.clip;
      if (clip.mediaKind !== 'video') continue;
      const decoded = decodedAudioMap[clip.assetId];
      if (!decoded || decoded === 'unavailable' || decoded.leftSamples.length === 0) {
        continue;
      }
      nextClips[clip.id] = computeClipStereoMeterReading({
        leftSamples: decoded.leftSamples,
        rightSamples: decoded.rightSamples,
        sampleRate: decoded.sampleRate,
        sourceStartSec: clip.sourceStartSec,
        clipStartSec: seg.start,
        clipEndSec: seg.end,
        playheadSec,
        muted: clip.muted,
        volume: 1,
        loopAudio: false,
      });
    }

    let bgMeter: StereoAudioMeterReading | null = null;
    if (bgDecodedEntry && bgDecodedEntry.leftSamples.length > 0) {
      bgMeter = computeClipStereoMeterReading({
        leftSamples: bgDecodedEntry.leftSamples,
        rightSamples: bgDecodedEntry.rightSamples,
        sampleRate: bgDecodedEntry.sampleRate,
        sourceStartSec: 0,
        clipStartSec: 0,
        clipEndSec: Math.max(totalDurationSec, 0.1),
        playheadSec,
        muted: bgAudioVolume <= 0,
        volume: bgAudioVolume,
        loopAudio: true,
      });
    }

    return { clipMeterMap: nextClips, bgAudioMeter: bgMeter };
  }, [clipSegments, decodedAudioMap, playheadSec, bgDecodedEntry, totalDurationSec, bgAudioVolume]);

  useEffect(() => {
    const now = performance.now();
    const dtSec = isPlaying
      ? Math.min(0.15, Math.max(0.016, (now - lastMeterTickRef.current) / 1000))
      : 0;
    lastMeterTickRef.current = now;

    setPeakHoldMap((prev) => {
      const next: Record<string, { left: number; right: number }> = {};
      let changed = false;

      for (const [clipId, reading] of Object.entries(clipMeterMap)) {
        const computed = isPlaying
          ? updateStereoMeterPeakHold(prev[clipId], reading, dtSec)
          : { left: reading.leftPeak, right: reading.rightPeak };
        next[clipId] = computed;
        if (
          !prev[clipId] ||
          prev[clipId].left !== computed.left ||
          prev[clipId].right !== computed.right
        ) {
          changed = true;
        }
      }

      if (bgAudioMeter) {
        const computed = isPlaying
          ? updateStereoMeterPeakHold(prev.__bg_audio__, bgAudioMeter, dtSec)
          : { left: bgAudioMeter.leftPeak, right: bgAudioMeter.rightPeak };
        next.__bg_audio__ = computed;
        if (
          !prev.__bg_audio__ ||
          prev.__bg_audio__.left !== computed.left ||
          prev.__bg_audio__.right !== computed.right
        ) {
          changed = true;
        }
      }

      if (Object.keys(prev).length !== Object.keys(next).length) {
        changed = true;
      }

      return changed ? next : prev;
    });
  }, [clipMeterMap, bgAudioMeter, isPlaying]);

  // Draw waveform peaks, silence regions, clip cut markers, and playhead onto timeline canvas
  useEffect(() => {
    const wfCanvas = waveformCanvasRef.current;
    if (!wfCanvas || !waveformAnalysis || waveformAnalysis.peaks.length === 0) return;
    const ctx = wfCanvas.getContext('2d');
    if (!ctx) return;

    const w = wfCanvas.width;
    const h = wfCanvas.height;
    const centerY = h / 2;
    const halfMaxH = (h - 10) / 2;
    const dur = effectiveWaveformDuration;
    const progressRatio = dur > 0 ? Math.max(0, Math.min(1, playheadSec / dur)) : 0;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = isDarkTheme ? '#0F172A' : '#F8FAFC';
    ctx.fillRect(0, 0, w, h);

    // Highlight detected silence spans
    if (dur > 0 && waveformAnalysis.silenceSegments.length > 0) {
      ctx.fillStyle = isDarkTheme
        ? 'rgba(148, 163, 184, 0.16)'
        : 'rgba(148, 163, 184, 0.14)';
      for (const seg of waveformAnalysis.silenceSegments) {
        const x0 = Math.max(0, (seg.startSec / dur) * w);
        const x1 = Math.min(w, (seg.endSec / dur) * w);
        if (x1 > x0) {
          ctx.fillRect(x0, 0, x1 - x0, h);
        }
      }
    }

    // Center 0-line & ±82% peak threshold guides
    ctx.save();
    ctx.strokeStyle = isDarkTheme
      ? 'rgba(148, 163, 184, 0.28)'
      : 'rgba(148, 163, 184, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(w, centerY);
    ctx.stroke();

    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = isDarkTheme
      ? 'rgba(245, 158, 11, 0.35)'
      : 'rgba(217, 119, 6, 0.26)';
    const peakOffset = 0.82 * halfMaxH;
    ctx.beginPath();
    ctx.moveTo(0, centerY - peakOffset);
    ctx.lineTo(w, centerY - peakOffset);
    ctx.moveTo(0, centerY + peakOffset);
    ctx.lineTo(w, centerY + peakOffset);
    ctx.stroke();
    ctx.restore();

    // Vertical clip transition boundaries aligned to timeline seconds
    if (totalDurationSec > 0 && clipSegments.length > 1) {
      ctx.save();
      ctx.setLineDash([2, 2]);
      ctx.strokeStyle = isDarkTheme
        ? 'rgba(148, 163, 184, 0.4)'
        : 'rgba(100, 116, 139, 0.45)';
      ctx.lineWidth = 1;
      for (let i = 0; i < clipSegments.length - 1; i += 1) {
        const xCut = (clipSegments[i].end / totalDurationSec) * w;
        ctx.beginPath();
        ctx.moveTo(xCut, 2);
        ctx.lineTo(xCut, h - 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Draw mirrored waveform amplitude bars with peak & silence coloring
    const peaks = waveformAnalysis.peaks;
    const barSlot = w / peaks.length;
    const barW = Math.max(1.5, barSlot - 1.5);

    for (let idx = 0; idx < peaks.length; idx += 1) {
      const peak = peaks[idx];
      const x = idx * barSlot;
      const barProgress = idx / peaks.length;
      const isPast = progressRatio > 0 && barProgress <= progressRatio;
      const isSilent = peak <= 0.06;
      const isClipping = peak >= 0.95;
      const isHighPeak = peak >= 0.82;

      if (isSilent) {
        ctx.fillStyle = isPast
          ? isDarkTheme
            ? '#64748B'
            : '#94A3B8'
          : isDarkTheme
            ? '#334155'
            : '#CBD5E1';
        ctx.fillRect(x, centerY - 1, barW, 2);
        continue;
      }

      const barH = Math.max(4, peak * (h - 10));
      const y = (h - barH) / 2;

      if (isClipping) {
        ctx.fillStyle = isPast ? '#DC2626' : '#EF4444';
      } else if (isHighPeak) {
        ctx.fillStyle = isPast
          ? isDarkTheme
            ? '#F59E0B'
            : '#D97706'
          : isDarkTheme
            ? '#FBBF24'
            : '#F59E0B';
      } else {
        ctx.fillStyle = isPast
          ? isDarkTheme
            ? '#60A5FA'
            : '#2563EB'
          : isDarkTheme
            ? '#94A3B8'
            : '#64748B';
      }
      ctx.fillRect(x, y, barW, barH);
    }

    // Draw amber peak marker pins along top edge so users can visually align cuts to transients
    if (dur > 0 && waveformAnalysis.peakMarkers.length > 0) {
      ctx.save();
      for (const marker of waveformAnalysis.peakMarkers) {
        const mx = Math.max(3, Math.min(w - 3, (marker.timeSec / dur) * w));
        ctx.fillStyle =
          marker.level >= 0.95
            ? isDarkTheme
              ? '#EF4444'
              : '#DC2626'
            : isDarkTheme
              ? '#FBBF24'
              : '#D97706';
        ctx.beginPath();
        ctx.moveTo(mx - 3, 0);
        ctx.lineTo(mx + 3, 0);
        ctx.lineTo(mx, 5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Playhead indicator needle
    if (dur > 0) {
      const playheadX = Math.max(1, Math.min(w - 1, progressRatio * w));
      ctx.fillStyle = isDarkTheme ? '#60A5FA' : '#1D4ED8';
      ctx.fillRect(playheadX - 1, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(playheadX - 4, 0);
      ctx.lineTo(playheadX + 4, 0);
      ctx.lineTo(playheadX, 5);
      ctx.closePath();
      ctx.fill();
    }
  }, [
    waveformAnalysis,
    playheadSec,
    effectiveWaveformDuration,
    totalDurationSec,
    clipSegments,
    waveformCanvasWidth,
    isDarkTheme,
  ]);

  useEffect(() => {
    return () => {
      if (snapGuideTimeoutRef.current !== null) {
        window.clearTimeout(snapGuideTimeoutRef.current);
      }
    };
  }, []);

  const showTemporarySnapGuides = useCallback(
    (guides: TimelineAlignmentGuide[], autoHideMs = 1100) => {
      if (snapGuideTimeoutRef.current !== null) {
        window.clearTimeout(snapGuideTimeoutRef.current);
        snapGuideTimeoutRef.current = null;
      }
      setActiveSnapGuides(guides);
      if (guides.length > 0 && autoHideMs > 0) {
        snapGuideTimeoutRef.current = window.setTimeout(() => {
          setActiveSnapGuides([]);
          snapGuideTimeoutRef.current = null;
        }, autoHideMs);
      }
    },
    []
  );

  const showTemporarySnapGuide = useCallback(
    (
      guide: {
        timeSec: number;
        label: string;
        kind?: TimelineSnapKind;
        edge?: 'start' | 'end' | 'playhead' | 'seam';
      } | null,
      autoHideMs = 1100
    ) => {
      if (!guide) {
        showTemporarySnapGuides([], 0);
        return;
      }
      showTemporarySnapGuides(
        [
          {
            timeSec: guide.timeSec,
            label: guide.label,
            kind: guide.kind ?? 'clip-boundary',
            edge: guide.edge,
          },
        ],
        autoHideMs
      );
    },
    [showTemporarySnapGuides]
  );

  useEffect(() => {
    setSnapSettings(loadTimelineSnapSettings(userCacheKey));
  }, [userCacheKey]);

  const updateTimelineSnapSettings = useCallback(
    (patch: Partial<TimelineSnapSettings>) => {
      setSnapSettings((prev) => {
        const next = { ...prev, ...patch };
        saveTimelineSnapSettings(userCacheKey, next);
        return next;
      });
    },
    [userCacheKey]
  );

  const toggleTimelineSnap = useCallback(() => {
    setSnapSettings((prev) => {
      const next = { ...prev, enabled: !prev.enabled };
      saveTimelineSnapSettings(userCacheKey, next);
      return next;
    });
    showTemporarySnapGuides([], 0);
  }, [userCacheKey, showTemporarySnapGuides]);

  const addCustomMarkerAt = useCallback(
    (rawTimeSec: number) => {
      if (totalDurationSec <= 0) return;
      const clamped = Number(
        Math.max(0, Math.min(totalDurationSec, rawTimeSec)).toFixed(2)
      );
      setCustomMarkers((prev) => {
        const existing = prev.find((m) => Math.abs(m.timeSec - clamped) < 0.15);
        if (existing) {
          showTemporarySnapGuide(
            {
              timeSec: existing.timeSec,
              label: existing.label,
              kind: 'chapter-marker',
            },
            1200
          );
          return prev;
        }
        const nextNum = prev.length + 1;
        const marker: TimelineCustomMarker = {
          id: `mk-${Date.now()}-${nextNum}`,
          timeSec: clamped,
          label: `M${nextNum}`,
        };
        showTemporarySnapGuide(
          {
            timeSec: marker.timeSec,
            label: `Pinned ${marker.label}`,
            kind: 'chapter-marker',
          },
          1200
        );
        return [...prev, marker].sort((a, b) => a.timeSec - b.timeSec);
      });
    },
    [totalDurationSec, showTemporarySnapGuide]
  );

  const removeCustomMarker = useCallback((markerId: string) => {
    setCustomMarkers((prev) => prev.filter((m) => m.id !== markerId));
  }, []);

  const multiTrackAudioMarkers = useMemo(() => {
    const markers: Array<{ timeSec: number; label: string }> = [];
    for (const m of waveformAnalysis?.peakMarkers ?? []) {
      markers.push({
        timeSec: m.timeSec,
        label: `Peak ${formatDuration(m.timeSec)}`,
      });
    }
    for (const gap of (waveformAnalysis?.silenceSegments ?? []).slice(0, 8)) {
      markers.push({
        timeSec: gap.startSec,
        label: `Silence In`,
      });
      markers.push({
        timeSec: gap.endSec,
        label: `Silence Out`,
      });
    }
    return markers;
  }, [waveformAnalysis]);

  const multiTrackOverlayCues = useMemo(() => {
    const cues: Array<{
      clipId: string;
      startSec: number;
      endSec: number;
      label: string;
    }> = [];
    clipSegments.forEach((seg, idx) => {
      if (!seg.clip.overlayText.trim()) return;
      const range = resolveClipOverlayRange(seg.clip);
      cues.push({
        clipId: seg.clip.id,
        startSec: Number((seg.start + range.startOffsetSec).toFixed(2)),
        endSec: Number((seg.start + range.endOffsetSec).toFixed(2)),
        label: `T1 #${idx + 1}`,
      });
    });
    return cues;
  }, [clipSegments]);

  const cutBoundaryTimesSec = useMemo(
    () => clipSegments.slice(0, -1).map((seg) => seg.end),
    [clipSegments]
  );

  const customMarkerTimesSec = useMemo(
    () => customMarkers.map((m) => m.timeSec),
    [customMarkers]
  );

  const scrubWithMagneticSnap = useCallback(
    (rawTimeSec: number, bypassSnap = false) => {
      if (totalDurationSec <= 0) return;
      let nextTimeSec = Number(
        Math.max(0, Math.min(totalDurationSec, rawTimeSec)).toFixed(2)
      );

      if (snapEnabled && !bypassSnap && clipSegments.length > 0) {
        const baseViewportPx = timelineScrollRef.current?.clientWidth || 840;
        const toleranceSec = computeTimelineSnapToleranceSec(
          totalDurationSec,
          timelineZoom,
          snapSettings.sensitivityPx,
          baseViewportPx
        );
        const candidates = collectMultiTrackSnapTargets({
          settings: snapSettings,
          excludePlayhead: true,
          clipSegments: clipSegments.map((s) => ({
            startSec: s.start,
            endSec: s.end,
            clipId: s.clip.id,
          })),
          overlayCues: multiTrackOverlayCues,
          audioMarkers: multiTrackAudioMarkers,
          chapterMarkers: customMarkers,
          gridTicks: timelineRuler.ticks,
        });
        const snapMatch = findMultiTrackEdgeSnapMatch({
          rawTimeSec: nextTimeSec,
          minTimeSec: 0,
          maxTimeSec: totalDurationSec,
          candidates,
          toleranceSec,
        });
        if (snapMatch) {
          nextTimeSec = snapMatch.snappedSec;
          showTemporarySnapGuide(
            {
              timeSec: snapMatch.snappedSec,
              label: snapMatch.candidate.label,
              kind: snapMatch.candidate.kind,
              edge: 'playhead',
            },
            1100
          );
        } else {
          showTemporarySnapGuides([], 0);
        }
      } else {
        showTemporarySnapGuides([], 0);
      }

      handleScrub(nextTimeSec);
    },
    [
      totalDurationSec,
      snapEnabled,
      snapSettings,
      clipSegments,
      timelineZoom,
      multiTrackOverlayCues,
      multiTrackAudioMarkers,
      customMarkers,
      timelineRuler.ticks,
      showTemporarySnapGuide,
      showTemporarySnapGuides,
    ]
  );

  const scrubTimelineFromPointer = (e: React.PointerEvent<HTMLElement>) => {
    if (totalDurationSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    scrubWithMagneticSnap(ratio * totalDurationSec, e.shiftKey || e.altKey);
  };

  const handleClipTrimPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    clipStartSec: number,
    edge: 'left' | 'right' = 'right'
  ) => {
    if (isExporting) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedClipId(clip.id);

    const trackWidthPx =
      timelineZoomTrackRef.current?.getBoundingClientRect().width || 840;
    const pxPerSec =
      totalDurationSec > 0 ? Math.max(24, trackWidthPx / totalDurationSec) : 64;
    const maxDurationSec =
      clip.mediaKind === 'video'
        ? Math.max(1, clip.sourceDurationSec - clip.sourceStartSec)
        : 30;

    trimDragRef.current = {
      clipId: clip.id,
      clipName: clip.file.name,
      edge,
      clipStartSec,
      clipEndSec: Number((clipStartSec + clip.durationSec).toFixed(2)),
      initialDurationSec: clip.durationSec,
      initialSourceStartSec: clip.sourceStartSec,
      sourceDurationSec: clip.sourceDurationSec,
      minDurationSec: 0.5,
      maxDurationSec,
      startClientX: e.clientX,
      pxPerSec,
      currentDurationSec: clip.durationSec,
      currentSourceStartSec: clip.sourceStartSec,
    };
    setTrimPreview({
      clipId: clip.id,
      durationSec: clip.durationSec,
      sourceStartSec: clip.sourceStartSec,
      edge,
    });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleClipTrimPointerMove = (
    e: React.PointerEvent<HTMLDivElement>,
    clipIndex: number
  ) => {
    const drag = trimDragRef.current;
    if (!drag) return;
    e.stopPropagation();

    const bypassSnap = e.shiftKey || e.altKey;
    const deltaPx = e.clientX - drag.startClientX;
    const deltaSec = deltaPx / drag.pxPerSec;

    if (drag.edge === 'left') {
      // Shift video In-point (sourceStartSec) while adjusting durationSec symmetrically
      const minDelta = -drag.initialSourceStartSec;
      const maxDelta = Math.max(0, drag.initialDurationSec - drag.minDurationSec);
      const rawDelta = Math.max(minDelta, Math.min(maxDelta, deltaSec));
      let nextDelta = Number(rawDelta.toFixed(1));

      if (snapEnabled && !bypassSnap) {
        const baseViewportPx = timelineScrollRef.current?.clientWidth || 840;
        const toleranceSec = computeTimelineSnapToleranceSec(
          Math.max(totalDurationSec, 1),
          timelineZoom,
          snapSettings.sensitivityPx,
          baseViewportPx
        );
        const candidates = collectMultiTrackSnapTargets({
          settings: snapSettings,
          playheadSec,
          clipSegments: clipSegments
            .filter((s) => s.clip.id !== drag.clipId)
            .map((s) => ({ startSec: s.start, endSec: s.end, clipId: s.clip.id })),
          overlayCues: multiTrackOverlayCues,
          audioMarkers: multiTrackAudioMarkers,
          chapterMarkers: customMarkers,
          gridTicks: timelineRuler.ticks,
          excludeClipId: drag.clipId,
        });
        const rawBoundarySec = drag.clipStartSec + rawDelta;
        const minBoundarySec = Math.max(0, drag.clipStartSec + minDelta);
        const maxBoundarySec = drag.clipStartSec + maxDelta;
        const match = findMultiTrackEdgeSnapMatch({
          rawTimeSec: rawBoundarySec,
          minTimeSec: minBoundarySec,
          maxTimeSec: maxBoundarySec,
          candidates,
          toleranceSec,
        });
        if (match) {
          nextDelta = Number((match.snappedSec - drag.clipStartSec).toFixed(2));
          showTemporarySnapGuide(
            {
              timeSec: match.snappedSec,
              label: match.candidate.label,
              kind: match.candidate.kind,
              edge: 'start',
            },
            0
          );
        } else {
          showTemporarySnapGuides([], 0);
        }
      } else {
        showTemporarySnapGuides([], 0);
      }

      const nextSourceStart = Number(
        Math.max(0, drag.initialSourceStartSec + nextDelta).toFixed(2)
      );
      const appliedDelta = nextSourceStart - drag.initialSourceStartSec;
      const nextDuration = Number(
        Math.max(drag.minDurationSec, drag.initialDurationSec - appliedDelta).toFixed(2)
      );
      drag.currentSourceStartSec = nextSourceStart;
      drag.currentDurationSec = nextDuration;
      setTrimPreview({
        clipId: drag.clipId,
        durationSec: nextDuration,
        sourceStartSec: nextSourceStart,
        edge: 'left',
      });
      return;
    }

    const unclamped = drag.initialDurationSec + deltaSec;
    const rawDuration = Number(
      Math.max(
        drag.minDurationSec,
        Math.min(drag.maxDurationSec, unclamped)
      ).toFixed(1)
    );
    let nextDuration = rawDuration;

    if (snapEnabled && !bypassSnap) {
      const baseViewportPx = timelineScrollRef.current?.clientWidth || 840;
      const toleranceSec = computeTimelineSnapToleranceSec(
        Math.max(totalDurationSec, 1),
        timelineZoom,
        Math.max(10, snapSettings.sensitivityPx + 2),
        baseViewportPx
      );
      const otherClips = snapSettings.snapToClipCuts
        ? clips
            .map((c, idx) => ({
              id: c.id,
              durationSec: c.durationSec,
              label: `#${idx + 1}`,
            }))
            .filter((c, idx) => idx !== clipIndex && c.id !== drag.clipId)
        : [];

      const extraCandidates = collectMultiTrackSnapTargets({
        settings: {
          ...snapSettings,
          snapToPlayhead: false,
          snapToClipCuts: false,
          snapToAudioPeaks: false,
        },
        overlayCues: multiTrackOverlayCues,
        chapterMarkers: customMarkers,
        gridTicks: timelineRuler.ticks,
        excludeClipId: drag.clipId,
      });

      const match = findClipTrimSnapMatch({
        clipStartSec: drag.clipStartSec,
        rawDurationSec: unclamped,
        minDurationSec: drag.minDurationSec,
        maxDurationSec: drag.maxDurationSec,
        playheadSec: snapSettings.snapToPlayhead ? playheadSec : Number.NaN,
        otherClips,
        extraMarkers: snapSettings.snapToAudioPeaks ? multiTrackAudioMarkers : [],
        extraCandidates,
        toleranceSec,
      });

      if (match) {
        nextDuration = Number(match.snappedDurationSec.toFixed(2));
        showTemporarySnapGuide(
          {
            timeSec: match.guideTimeSec,
            label: match.candidate.label,
            kind: match.candidate.kind,
            edge: 'end',
          },
          0
        );
      } else {
        showTemporarySnapGuides([], 0);
      }
    } else {
      showTemporarySnapGuides([], 0);
    }

    drag.currentDurationSec = nextDuration;
    setTrimPreview({
      clipId: drag.clipId,
      durationSec: nextDuration,
      sourceStartSec: drag.currentSourceStartSec,
      edge: 'right',
    });
  };

  const handleClipTrimPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = trimDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    trimDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const finalDuration = Number(drag.currentDurationSec.toFixed(2));
    const finalSourceStart = Number(drag.currentSourceStartSec.toFixed(2));
    setTrimPreview(null);
    showTemporarySnapGuides([], 0);

    if (drag.edge === 'left') {
      if (
        Math.abs(finalDuration - drag.initialDurationSec) >= 0.05 ||
        Math.abs(finalSourceStart - drag.initialSourceStartSec) >= 0.05
      ) {
        runTimelineCommand(
          createUpdateClipCommand(
            drag.clipId,
            {
              sourceStartSec: drag.initialSourceStartSec,
              durationSec: drag.initialDurationSec,
            },
            {
              sourceStartSec: finalSourceStart,
              durationSec: finalDuration,
            },
            `Trim clip in-point (${drag.clipName})`
          )
        );
      }
      return;
    }

    if (Math.abs(finalDuration - drag.initialDurationSec) >= 0.05) {
      runTimelineCommand(
        createUpdateClipCommand(
          drag.clipId,
          { durationSec: drag.initialDurationSec },
          { durationSec: finalDuration },
          `Trim clip (${drag.clipName})`
        )
      );
    }
  };

  const handleOverlayPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    clip: TimelineClip,
    clipStartSec: number,
    mode: 'move' | 'resize-left' | 'resize-right'
  ) => {
    if (isExporting) return;
    e.stopPropagation();
    e.preventDefault();
    setSelectedClipId(clip.id);

    const range = resolveClipOverlayRange(clip);
    const trackWidthPx =
      timelineZoomTrackRef.current?.getBoundingClientRect().width || 840;
    const pxPerSec =
      totalDurationSec > 0 ? Math.max(24, trackWidthPx / totalDurationSec) : 64;

    overlayDragRef.current = {
      clipId: clip.id,
      clipName: clip.file.name,
      mode,
      clipStartSec,
      clipDurationSec: clip.durationSec,
      initialStartOffsetSec: range.startOffsetSec,
      initialDurationSec: range.durationSec,
      startClientX: e.clientX,
      pxPerSec,
      currentStartOffsetSec: range.startOffsetSec,
      currentDurationSec: range.durationSec,
    };
    setOverlayDragPreview({
      clipId: clip.id,
      startOffsetSec: range.startOffsetSec,
      durationSec: range.durationSec,
    });
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = overlayDragRef.current;
    if (!drag) return;
    e.stopPropagation();

    const bypassSnap = e.shiftKey || e.altKey;
    const deltaSec = (e.clientX - drag.startClientX) / drag.pxPerSec;
    const baseViewportPx = timelineScrollRef.current?.clientWidth || 840;
    const toleranceSec = computeTimelineSnapToleranceSec(
      Math.max(totalDurationSec, 1),
      timelineZoom,
      snapSettings.sensitivityPx,
      baseViewportPx
    );
    const candidates =
      snapEnabled && !bypassSnap
        ? collectMultiTrackSnapTargets({
            settings: snapSettings,
            playheadSec,
            clipSegments: clipSegments.map((s) => ({
              startSec: s.start,
              endSec: s.end,
              clipId: s.clip.id,
            })),
            overlayCues: multiTrackOverlayCues,
            audioMarkers: multiTrackAudioMarkers,
            chapterMarkers: customMarkers,
            gridTicks: timelineRuler.ticks,
            excludeClipId: drag.clipId,
          })
        : [];

    let nextStartOffset = drag.initialStartOffsetSec;
    let nextDuration = drag.initialDurationSec;

    if (drag.mode === 'move') {
      const maxStartOffset = Math.max(0, drag.clipDurationSec - drag.initialDurationSec);
      const rawStartOffset = Math.max(
        0,
        Math.min(maxStartOffset, drag.initialStartOffsetSec + deltaSec)
      );
      nextStartOffset = Number(rawStartOffset.toFixed(2));

      if (candidates.length > 0) {
        const match = findMultiTrackBlockMoveSnapMatch({
          rawStartSec: drag.clipStartSec + rawStartOffset,
          blockDurationSec: drag.initialDurationSec,
          minStartSec: drag.clipStartSec,
          maxStartSec: drag.clipStartSec + maxStartOffset,
          candidates,
          toleranceSec,
        });
        if (match) {
          nextStartOffset = Number(
            Math.max(
              0,
              Math.min(maxStartOffset, match.snappedStartSec - drag.clipStartSec)
            ).toFixed(2)
          );
          showTemporarySnapGuides(match.guides, 0);
        } else {
          showTemporarySnapGuides([], 0);
        }
      } else {
        showTemporarySnapGuides([], 0);
      }
    } else if (drag.mode === 'resize-left') {
      const fixedEndOffset = drag.initialStartOffsetSec + drag.initialDurationSec;
      const maxStartOffset = Math.max(0, fixedEndOffset - 0.3);
      const rawStartOffset = Math.max(
        0,
        Math.min(maxStartOffset, drag.initialStartOffsetSec + deltaSec)
      );
      nextStartOffset = Number(rawStartOffset.toFixed(2));

      if (candidates.length > 0) {
        const match = findMultiTrackEdgeSnapMatch({
          rawTimeSec: drag.clipStartSec + rawStartOffset,
          minTimeSec: drag.clipStartSec,
          maxTimeSec: drag.clipStartSec + maxStartOffset,
          candidates,
          toleranceSec,
        });
        if (match) {
          nextStartOffset = Number(
            Math.max(
              0,
              Math.min(maxStartOffset, match.snappedSec - drag.clipStartSec)
            ).toFixed(2)
          );
          showTemporarySnapGuide(
            {
              timeSec: match.snappedSec,
              label: match.candidate.label,
              kind: match.candidate.kind,
              edge: 'start',
            },
            0
          );
        } else {
          showTemporarySnapGuides([], 0);
        }
      } else {
        showTemporarySnapGuides([], 0);
      }
      nextDuration = Number(Math.max(0.3, fixedEndOffset - nextStartOffset).toFixed(2));
    } else {
      const maxDur = Math.max(0.3, drag.clipDurationSec - drag.initialStartOffsetSec);
      const rawDur = Math.max(
        0.3,
        Math.min(maxDur, drag.initialDurationSec + deltaSec)
      );
      nextDuration = Number(rawDur.toFixed(2));

      if (candidates.length > 0) {
        const absStart = drag.clipStartSec + drag.initialStartOffsetSec;
        const match = findMultiTrackEdgeSnapMatch({
          rawTimeSec: absStart + rawDur,
          minTimeSec: absStart + 0.3,
          maxTimeSec: drag.clipStartSec + drag.clipDurationSec,
          candidates,
          toleranceSec,
        });
        if (match) {
          nextDuration = Number(
            Math.max(0.3, Math.min(maxDur, match.snappedSec - absStart)).toFixed(2)
          );
          showTemporarySnapGuide(
            {
              timeSec: match.snappedSec,
              label: match.candidate.label,
              kind: match.candidate.kind,
              edge: 'end',
            },
            0
          );
        } else {
          showTemporarySnapGuides([], 0);
        }
      } else {
        showTemporarySnapGuides([], 0);
      }
    }

    drag.currentStartOffsetSec = nextStartOffset;
    drag.currentDurationSec = nextDuration;
    setOverlayDragPreview({
      clipId: drag.clipId,
      startOffsetSec: nextStartOffset,
      durationSec: nextDuration,
    });
  };

  const handleOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = overlayDragRef.current;
    if (!drag) return;
    e.stopPropagation();
    overlayDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    const finalStartOffset = Number(drag.currentStartOffsetSec.toFixed(2));
    const finalDuration = Number(drag.currentDurationSec.toFixed(2));
    setOverlayDragPreview(null);
    showTemporarySnapGuides([], 0);

    if (
      Math.abs(finalStartOffset - drag.initialStartOffsetSec) >= 0.03 ||
      Math.abs(finalDuration - drag.initialDurationSec) >= 0.03
    ) {
      runTimelineCommand(
        createUpdateClipCommand(
          drag.clipId,
          {
            overlayStartOffsetSec: drag.initialStartOffsetSec,
            overlayDurationSec: drag.initialDurationSec,
          },
          {
            overlayStartOffsetSec: finalStartOffset,
            overlayDurationSec: finalDuration,
          },
          `Align title cue (${drag.clipName})`
        )
      );
    }
  };

  const applyTimelineZoom = useCallback(
    (rawZoom: number) => {
      const nextZoom = clampTimelineZoom(rawZoom);
      setTimelineZoom(nextZoom);
      requestAnimationFrame(() => {
        const container = timelineScrollRef.current;
        if (!container || totalDurationSec <= 0) return;
        const maxScroll = container.scrollWidth - container.clientWidth;
        if (maxScroll <= 0) {
          container.scrollLeft = 0;
          return;
        }
        const ratio = Math.max(0, Math.min(1, playheadRef.current / totalDurationSec));
        const targetCenter = ratio * container.scrollWidth;
        container.scrollLeft = Math.max(
          0,
          Math.min(maxScroll, targetCenter - container.clientWidth / 2)
        );
      });
    },
    [totalDurationSec]
  );

  const alignableCutTarget = useMemo(() => {
    if (clipSegments.length === 0 || playheadSec <= 0) return null;
    const selectedSeg = selectedClipId
      ? clipSegments.find((s) => s.clip.id === selectedClipId)
      : undefined;
    const containingSeg = clipSegments.find(
      (s) => playheadSec >= s.start + 0.5 && playheadSec <= s.end
    );
    const candidate =
      selectedSeg && playheadSec >= selectedSeg.start + 0.5 && playheadSec <= selectedSeg.end + 10
        ? selectedSeg
        : containingSeg;
    if (!candidate) return null;

    const maxClipDur =
      candidate.clip.mediaKind === 'video'
        ? Math.max(1, candidate.clip.sourceDurationSec - candidate.clip.sourceStartSec)
        : 30;
    const nextDuration = Number(
      Math.max(0.5, Math.min(maxClipDur, playheadSec - candidate.start)).toFixed(1)
    );
    if (Math.abs(nextDuration - candidate.clip.durationSec) < 0.05) {
      return null;
    }
    return {
      clip: candidate.clip,
      nextDuration,
    };
  }, [clipSegments, playheadSec, selectedClipId]);

  const handleAlignCutToPlayhead = () => {
    if (!alignableCutTarget) return;
    const { clip, nextDuration } = alignableCutTarget;
    setSelectedClipId(clip.id);
    runTimelineCommand(
      createUpdateClipCommand(
        clip.id,
        { durationSec: clip.durationSec },
        { durationSec: nextDuration },
        `Align cut (${clip.file.name})`
      )
    );
  };

  const handleAspectRatioChange = (nextAspect: AspectRatioOption) => {
    if (nextAspect === aspectRatio) return;
    runTimelineCommand(
      createUpdateCompositionCommand(
        { aspectRatio },
        { aspectRatio: nextAspect },
        `Set aspect ratio (${ASPECT_LABELS[nextAspect]})`
      )
    );
    const dims = getOutputDimensions(nextAspect, renderPreset);
    setCustomWidth(dims.width);
    setCustomHeight(dims.height);
    setActiveProfileId('');
  };

  const handleRenderPresetChange = (nextPresetId: RenderPresetId) => {
    setRenderPreset(nextPresetId);
    const nextPreset = RENDER_PRESETS[nextPresetId];
    const dims = getOutputDimensions(aspectRatio, nextPresetId);
    setCustomWidth(dims.width);
    setCustomHeight(dims.height);
    setBitrateMbps(Number((nextPreset.bitrateBps / 1_000_000).toFixed(2)));
    setFps(nextPreset.fps);
    setActiveProfileId('');
  };

  const handleSelectRenderProfile = (profileId: string) => {
    if (!profileId) {
      setActiveProfileId('');
      return;
    }
    const found = renderProfiles.find((p) => p.id === profileId);
    if (!found) return;
    setActiveProfileId(found.id);
    if (found.aspectRatio !== aspectRatio) {
      skipNextAspectDimsSyncRef.current = true;
      runTimelineCommand(
        createUpdateCompositionCommand(
          { aspectRatio },
          { aspectRatio: found.aspectRatio },
          `Apply profile (${found.name})`
        )
      );
    }
    setCustomWidth(found.width);
    setCustomHeight(found.height);
    setBitrateMbps(found.bitrateMbps);
    setFps(found.fps);
    setCodec(found.codec);
    if (found.exportFormat) {
      setExportFormat(found.exportFormat);
    }
  };

  const handleSaveRenderProfile = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = profileNameDraft.trim();
    if (!trimmed) return;
    const { profiles: next, saved } = upsertRenderProfile(renderProfiles, {
      id:
        activeSavedProfile &&
        activeSavedProfile.name.toLowerCase() === trimmed.toLowerCase()
          ? activeSavedProfile.id
          : undefined,
      name: trimmed,
      aspectRatio,
      width: outputDimensions.width,
      height: outputDimensions.height,
      bitrateMbps: safeBitrateMbps,
      fps: safeFps,
      codec,
      exportFormat,
    });
    setRenderProfiles(next);
    saveRenderProfiles(userCacheKey, next);
    onRenderProfilesChanged?.();
    setActiveProfileId(saved.id);
    setCustomWidth(saved.width);
    setCustomHeight(saved.height);
    setBitrateMbps(saved.bitrateMbps);
    setFps(saved.fps);
    setShowSaveProfileForm(false);
    setProfileNameDraft('');
    onNotify?.({
      variant: 'success',
      title: 'Render profile saved',
      description: `${saved.name} (${saved.width}×${saved.height} · ${saved.bitrateMbps} Mbps · ${saved.fps} fps · ${RENDER_CODECS[saved.codec].shortLabel})`,
      durationMs: 4500,
    });
  };

  const handleDeleteActiveProfile = () => {
    if (!activeSavedProfile) return;
    const deletedName = activeSavedProfile.name;
    const next = deleteRenderProfile(renderProfiles, activeSavedProfile.id);
    setRenderProfiles(next);
    saveRenderProfiles(userCacheKey, next);
    onRenderProfilesChanged?.();
    setActiveProfileId('');
    onNotify?.({
      variant: 'info',
      title: 'Render profile deleted',
      description: `Removed "${deletedName}" from your saved render profiles.`,
      durationMs: 3500,
    });
  };

  const currentTimelineEditSignature = useMemo(
    () =>
      computeTimelineEditSignature({
        clips,
        aspectRatio,
        bgAudioFileId,
        bgAudioVolume,
      }),
    [clips, aspectRatio, bgAudioFileId, bgAudioVolume]
  );

  const previewProxyConfig = useMemo(
    () =>
      buildPreviewProxyConfig(
        {
          width: outputDimensions.width,
          height: outputDimensions.height,
          fps: safeFps,
          bitrateBps,
          totalDurationSec,
        },
        previewProxyQuality
      ),
    [
      outputDimensions.width,
      outputDimensions.height,
      safeFps,
      bitrateBps,
      totalDurationSec,
      previewProxyQuality,
    ]
  );

  const isPreviewProxyStale = Boolean(
    previewExportState.output &&
      previewExportState.generatedSignature !== currentTimelineEditSignature
  );

  const preRenderEstimate = useMemo(() => {
    if (clips.length === 0 || totalDurationSec <= 0) return null;
    const estBytes = estimateExportBytesForBitrate(totalDurationSec, bitrateBps);
    const eff = computeRenderTimePerVideoSecond(effectiveExportLog);
    const secPerVideoSec =
      eff.sampleCount > 0 && eff.avgSecPerVideoSec > 0
        ? eff.avgSecPerVideoSec
        : exportFormat === 'mp4'
          ? 0.85
          : 1.05;
    const estRenderSec = Math.max(1, Math.round(totalDurationSec * secPerVideoSec));
    return {
      estBytes,
      estRenderSec,
      basedOnHistory: eff.sampleCount > 0,
    };
  }, [clips.length, totalDurationSec, bitrateBps, effectiveExportLog, exportFormat]);

  const handleLoadProjectDraft = useCallback(
    (project: StudioProjectDraft) => {
      setIsPlaying(false);
      playheadRef.current = 0;
      setPlayheadSec(0);
      setCommandHistory(
        createCommandHistory(project.clips, {
          aspectRatio: project.aspectRatio,
          bgAudioFileId: project.bgAudioFile?.id ?? '',
          bgAudioVolume: project.bgAudioVolume,
        })
      );
      setRenderPreset(project.presetId);
      setExportFormat(project.exportFormat);
      setAudioDuckingEnabled(project.audioDuckingEnabled);
      setAudioDuckingLevel(project.audioDuckingLevel);
      setWatermark(project.watermark);
      setActiveProjectName(project.name);
      setSelectedClipId(project.clips[0]?.id ?? null);
      for (const c of project.clips) {
        loadAssetElement(c.file).catch(() => {});
      }
      if (project.bgAudioFile) {
        loadAssetElement(project.bgAudioFile).catch(() => {});
      }
      onNotify?.({
        variant: 'success',
        title: 'Project draft loaded',
        description: `Loaded "${project.name}" (${project.clips.length} clips).`,
      });
    },
    [loadAssetElement, onNotify]
  );

  const handleApplyRoughCutPlan = useCallback(
    (
      plan: RoughCutPlan,
      assetMap: Map<string, DriveFile>,
      mode: 'replace' | 'append' = 'replace'
    ) => {
      const nextClips: TimelineClip[] = [];
      plan.clips.forEach((item, idx) => {
        const file = assetMap.get(item.fileId);
        if (!file) return;
        const kind = getMediaKind(getEffectiveMimeType(file)) === 'video' ? 'video' : 'image';
        const durationMillis = Number(file.videoMediaMetadata?.durationMillis || 0);
        const sourceDur =
          durationMillis > 0
            ? Math.max(item.durationSec, durationMillis / 1000)
            : Math.max(item.durationSec, 10);
        nextClips.push({
          id: `clip-ai-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          assetId: getEffectiveFileId(file),
          file,
          mediaKind: kind,
          sourceStartSec: item.sourceStartSec,
          durationSec: item.durationSec,
          sourceDurationSec: sourceDur,
          playbackRate: 1,
          motion: item.motion,
          transition: item.transition,
          overlayText: item.overlayText,
          overlayPosition: idx === 0 && mode === 'replace' ? 'center' : 'lower-third',
          muted: false,
          filterPreset: 'none',
          contrast: 1,
          brightness: 1,
        });
      });

      if (nextClips.length === 0) return;

      setIsPlaying(false);
      if (mode === 'append' && clips.length > 0) {
        for (const clip of nextClips) {
          runTimelineCommand(createAddClipCommand(clip));
        }
        setSelectedClipId(nextClips[0].id);
      } else {
        playheadRef.current = 0;
        setPlayheadSec(0);
        setCommandHistory(
          createCommandHistory(nextClips, {
            aspectRatio,
            bgAudioFileId,
            bgAudioVolume,
          })
        );
        setActiveProjectName(plan.title || 'AI Rough Cut');
        setSelectedClipId(nextClips[0].id);
      }
      setStudioViewMode('editor');
      for (const c of nextClips) {
        loadAssetElement(c.file).catch(() => {});
      }
      onNotify?.({
        variant: 'success',
        title: mode === 'append' ? 'AI Rough Cut appended' : 'AI Rough Cut applied',
        description:
          mode === 'append'
            ? `Appended ${nextClips.length} clips from "${plan.title}" to the end of your timeline.`
            : `Assembled "${plan.title}" with ${nextClips.length} clips.`,
      });
    },
    [
      aspectRatio,
      bgAudioFileId,
      bgAudioVolume,
      clips.length,
      loadAssetElement,
      onNotify,
      runTimelineCommand,
    ]
  );

  const lastAppliedRoughCutNonceRef = useRef<number>(0);
  useEffect(() => {
    if (!pendingRoughCutPlan) return;
    if (lastAppliedRoughCutNonceRef.current === pendingRoughCutPlan.nonce) return;
    lastAppliedRoughCutNonceRef.current = pendingRoughCutPlan.nonce;
    const map = new Map<string, DriveFile>();
    for (const f of pendingRoughCutPlan.files) {
      map.set(f.id, f);
    }
    handleApplyRoughCutPlan(pendingRoughCutPlan.plan, map, 'replace');
    onClearPendingRoughCutPlan?.();
  }, [pendingRoughCutPlan, handleApplyRoughCutPlan, onClearPendingRoughCutPlan]);

  const handleApplyTextOverlayTemplate = useCallback(
    (
      text: string,
      position: 'center' | 'lower-third' | 'top',
      scope: 'selected' | 'all'
    ) => {
      if (scope === 'selected') {
        if (!selectedClip) return;
        updateSelectedClip(
          { overlayText: text, overlayPosition: position },
          `Apply overlay template (${selectedClip.file.name})`
        );
      } else {
        if (clips.length === 0) return;
        const updates = clips.map((c) => ({
          clipId: c.id,
          previousPatch: {
            overlayText: c.overlayText,
            overlayPosition: c.overlayPosition,
          },
          nextPatch: {
            overlayText: text,
            overlayPosition: position,
          },
        }));
        runTimelineCommand(
          createBatchUpdateClipsCommand(
            updates,
            `Apply overlay template to ${clips.length} clips`
          )
        );
      }
      onNotify?.({
        variant: 'success',
        title: 'Overlay template applied',
        description:
          scope === 'all'
            ? `Updated overlay styling across all ${clips.length} timeline clips. Press Ctrl+Z to undo.`
            : 'Updated selected clip overlay text and placement.',
      });
    },
    [selectedClip, updateSelectedClip, clips, runTimelineCommand, onNotify]
  );

  const handleApplyAiCaptionsToClips = useCallback(
    (captions: GeneratedStudioCaption[]) => {
      if (clips.length === 0 || captions.length === 0) return;
      const updates: Array<{
        clipId: string;
        previousPatch: Partial<TimelineClip>;
        nextPatch: Partial<TimelineClip>;
      }> = [];

      clipSegments.forEach((seg, idx) => {
        const segMid = (seg.start + seg.end) / 2;
        const matched =
          captions.find((c) => segMid >= c.startSec && segMid <= c.endSec) ??
          captions[Math.min(idx, captions.length - 1)];
        if (!matched || !matched.text.trim()) return;
        updates.push({
          clipId: seg.clip.id,
          previousPatch: {
            overlayText: seg.clip.overlayText,
            overlayPosition: seg.clip.overlayPosition,
            overlayStyle: seg.clip.overlayStyle,
            overlayAnimation: seg.clip.overlayAnimation,
          },
          nextPatch: {
            overlayText: matched.text.trim().slice(0, 140),
            overlayPosition: 'lower-third',
            overlayStyle: seg.clip.overlayStyle ?? 'lower-third-card',
            overlayAnimation: seg.clip.overlayAnimation ?? 'fade',
          },
        });
      });

      if (updates.length === 0) return;
      runTimelineCommand(
        createBatchUpdateClipsCommand(
          updates,
          `Apply AI captions to ${updates.length} timeline clips`
        )
      );
      onNotify?.({
        variant: 'success',
        title: `Applied captions to ${updates.length} clips`,
        description:
          'Styled lower-third overlays added to your timeline. Press Ctrl+Z to undo.',
      });
    },
    [clips.length, clipSegments, runTimelineCommand, onNotify]
  );

  const handleAutoTrimSilence = useCallback(() => {
    if (!waveformAnalysis || waveformAnalysis.silenceSegments.length === 0 || clips.length === 0) {
      onNotify?.({
        variant: 'info',
        title: 'No silent gaps detected',
        description: 'Analyze an audio track or video with audio before running Smart Cut.',
      });
      return;
    }

    const updates: Array<{
      clipId: string;
      previousPatch: Partial<TimelineClip>;
      nextPatch: Partial<TimelineClip>;
    }> = [];
    let totalRemovedSec = 0;

    const targetSegments = selectedClip
      ? clipSegments.filter((seg) => seg.clip.id === selectedClip.id)
      : clipSegments;

    for (const seg of targetSegments) {
      const localSilences = waveformAnalysis.silenceSegments
        .filter((s) => s.endSec > seg.start && s.startSec < seg.end)
        .map((s) => ({
          startSec: seg.clip.sourceStartSec + Math.max(0, s.startSec - seg.start),
          endSec:
            seg.clip.sourceStartSec +
            Math.min(seg.clip.durationSec, s.endSec - seg.start),
        }));

      if (localSilences.length === 0) continue;
      const result = computeAutoTrimSilenceEdits(seg.clip, localSilences);
      if (result.changed) {
        totalRemovedSec += result.removedSec;
        updates.push({
          clipId: seg.clip.id,
          previousPatch: {
            sourceStartSec: seg.clip.sourceStartSec,
            durationSec: seg.clip.durationSec,
          },
          nextPatch: {
            sourceStartSec: result.updatedClip.sourceStartSec,
            durationSec: result.updatedClip.durationSec,
          },
        });
      }
    }

    if (updates.length === 0) {
      onNotify?.({
        variant: 'info',
        title: 'Already tightly trimmed',
        description:
          'No leading or trailing silent gaps exceeded the safe trim threshold on the selected clip.',
      });
      return;
    }

    runTimelineCommand(
      createBatchUpdateClipsCommand(
        updates,
        `Smart Cut silence (${totalRemovedSec.toFixed(1)}s removed)`
      )
    );
    onNotify?.({
      variant: 'success',
      title: `Trimmed ${totalRemovedSec.toFixed(1)}s of silence`,
      description: `Tightened ${updates.length} clip${updates.length === 1 ? '' : 's'} with a natural 0.15s audio pad. Press Ctrl+Z to undo.`,
    });
  }, [waveformAnalysis, clips.length, selectedClip, clipSegments, runTimelineCommand, onNotify]);

  const handleEnqueueSocialPack = useCallback(() => {
    if (clips.length === 0 || totalDurationSec <= 0) return;
    if (!onEnqueueRenderJob) {
      onNotify?.({
        variant: 'info',
        title: 'Background Render Queue unavailable',
        description: 'Social Pack batch rendering requires the background render queue.',
      });
      return;
    }
    setAssetError(null);
    const baseSnapshot = buildCurrentRenderSnapshot();
    const safeProjectTitle = activeProjectName.trim() || 'DriveCut';

    for (const target of SOCIAL_PACK_TARGETS) {
      const targetSnapshot: RenderJobSnapshot = {
        ...baseSnapshot,
        width: target.width,
        height: target.height,
        fps: target.fps,
        bitrateBps: target.bitrateBps,
        exportFormat: target.exportFormat,
        presetLabel: target.label,
        dimensionsLabel: `${target.width}×${target.height}`,
      };
      onEnqueueRenderJob(targetSnapshot, {
        title: `${safeProjectTitle} · ${target.label}`,
        onSwitchToWebm: () => {
          setExportFormat('webm');
          setAssetError(null);
        },
      });
    }

    setShowRenderQueuePanel(true);
    onNotify?.({
      variant: 'success',
      title: 'Social Pack queued (3 formats)',
      description:
        'Queued YouTube 16:9, Reels/Shorts 9:16, and Square 1:1 renders in the background queue.',
    });
  }, [clips.length, totalDurationSec, onEnqueueRenderJob, activeProjectName, onNotify]);

  const handleQueuePlatformAspectRender = useCallback(
    (targetAspect: '16:9' | '9:16' | '1:1', platformName: string) => {
      if (!onEnqueueRenderJob || clips.length === 0) {
        onNotify?.({
          variant: 'info',
          title: 'Add a clip first',
          description: 'Add at least one clip to the timeline before queueing a platform render.',
        });
        return;
      }
      const matchedTarget =
        SOCIAL_PACK_TARGETS.find((t) => t.aspectRatio === targetAspect) ??
        SOCIAL_PACK_TARGETS[0];
      const baseSnapshot = buildCurrentRenderSnapshot();
      const safeProjectTitle = activeProjectName.trim() || 'DriveCut';
      onEnqueueRenderJob(
        {
          ...baseSnapshot,
          width: matchedTarget.width,
          height: matchedTarget.height,
          fps: matchedTarget.fps,
          bitrateBps: matchedTarget.bitrateBps,
          exportFormat: 'mp4',
          presetLabel: `${platformName} (${targetAspect})`,
          dimensionsLabel: `${matchedTarget.width}×${matchedTarget.height}`,
        },
        {
          title: `${safeProjectTitle} · ${platformName} ${targetAspect}`,
          onSwitchToWebm: () => {
            setExportFormat('webm');
            setAssetError(null);
          },
        }
      );
      setShowRenderQueuePanel(true);
      onNotify?.({
        variant: 'success',
        title: `Queued ${targetAspect} MP4 for ${platformName}`,
        description: `Added ${matchedTarget.width}×${matchedTarget.height} MP4 render to the background queue.`,
      });
    },
    [clips.length, onEnqueueRenderJob, activeProjectName, onNotify]
  );

  const activeBatchTranscodeCount = useMemo(
    () =>
      renderQueue.filter(
        (job) =>
          job.snapshot.jobKind === 'batch-transcode' &&
          (job.status === 'queued' ||
            job.status === 'preparing' ||
            job.status === 'rendering' ||
            job.status === 'finalizing')
      ).length,
    [renderQueue]
  );

  const knownTranscodeDurations = useMemo(() => {
    const map = new Map<string, number>();
    if (!showBatchTranscoderModal) return map;
    for (const [assetId, entry] of loadedMediaRef.current.entries()) {
      if (
        entry.kind === 'video' &&
        typeof entry.durationSec === 'number' &&
        Number.isFinite(entry.durationSec) &&
        entry.durationSec > 0
      ) {
        map.set(assetId, entry.durationSec);
      }
    }
    return map;
  }, [showBatchTranscoderModal]);

  const handleStartBatchTranscode = useCallback(
    (
      files: DriveFile[],
      config: BatchTranscodeConfig,
      targetFolderOverride?: { id: string; name: string }
    ) => {
      if (!onEnqueueRenderJob) {
        onNotify?.({
          variant: 'warning',
          title: 'Background queue unavailable',
          description: 'Please reload Video Studio to enable background batch transcoding.',
        });
        return;
      }

      const targetFolder = targetFolderOverride || destinationFolder || { id: 'root', name: 'My Drive' };
      const builtJobs = buildBatchTranscodeJobs(files, config, {
        hardwareAccelerationEnabled,
        destinationFolder: targetFolder,
        knownDurationsByFileId: knownTranscodeDurations,
      });

      if (builtJobs.length === 0) {
        onNotify?.({
          variant: 'info',
          title: 'No compatible files selected',
          description: 'Select at least one Google Drive video or image file to transcode.',
        });
        return;
      }

      for (const built of builtJobs) {
        onEnqueueRenderJob(built.snapshot, {
          title: built.title,
          onSwitchToWebm: () => {
            setExportFormat('webm');
            setAssetError(null);
          },
        });
      }

      setShowBatchTranscoderModal(false);
      setShowRenderQueuePanel(true);

      const formatLabel = config.format === 'mp4' ? '1080p MP4' : '1080p WebM';
      onNotify?.({
        variant: 'success',
        title: `Queued ${builtJobs.length} background transcode${builtJobs.length === 1 ? '' : 's'}`,
        description: config.autoUploadToDrive
          ? `Converting to standardized ${formatLabel} and auto-uploading to "${targetFolder.name}".`
          : `Converting ${builtJobs.length} file${builtJobs.length === 1 ? '' : 's'} to standardized ${formatLabel} in the background queue.`,
      });
    },
    [
      onEnqueueRenderJob,
      destinationFolder,
      hardwareAccelerationEnabled,
      knownTranscodeDurations,
      onNotify,
    ]
  );

  const handleApplyTranscriptRippleCuts = useCallback(
    (keepRanges: TranscriptKeepRange[], wordsRemoved: number) => {
      const targetClip = selectedClip ?? clips[0];
      if (!targetClip || keepRanges.length === 0) return;

      const clipIdx = clips.findIndex((c) => c.id === targetClip.id);
      if (clipIdx < 0) return;

      const slicedClips: TimelineClip[] = keepRanges.map((range, idx) => ({
        ...targetClip,
        id: `${targetClip.id}-tcut-${idx}-${Date.now()}`,
        sourceStartSec: Number(((targetClip.sourceStartSec || 0) + range.startSec).toFixed(2)),
        durationSec: Math.max(0.4, Number((range.endSec - range.startSec).toFixed(2))),
      }));

      const nextClips = [
        ...clips.slice(0, clipIdx),
        ...slicedClips,
        ...clips.slice(clipIdx + 1),
      ];
      const prevClipsSnapshot = [...clips];
      runTimelineCommand({
        id: `cmd-tcut-${Date.now()}`,
        kind: 'update-all-clips',
        label: `Transcript ripple-cut (${wordsRemoved} words removed)`,
        timestamp: Date.now(),
        execute: () => nextClips,
        undo: () => prevClipsSnapshot,
      });
      onNotify?.({
        variant: 'success',
        title: 'Transcript ripple cuts applied',
        description: `Removed ${wordsRemoved} struck words and split "${targetClip.file.name}" into ${slicedClips.length} clean segments.`,
      });
    },
    [selectedClip, clips, runTimelineCommand, onNotify]
  );

  const handleBoostRetentionPacing = useCallback(
    (maxShotSec: number) => {
      const updates = computePacingBoostPatches(clips, maxShotSec);
      if (updates.length === 0) {
        onNotify?.({
          variant: 'info',
          title: 'Pacing already tight',
          description: `All clips are already at or under ${maxShotSec.toFixed(1)}s.`,
        });
        return;
      }
      runTimelineCommand(
        createBatchUpdateClipsCommand(
          updates,
          `Boost viral pacing (${updates.length} clips capped at ${maxShotSec.toFixed(1)}s)`
        )
      );
      onNotify?.({
        variant: 'success',
        title: `Tightened ${updates.length} sluggish clip${updates.length === 1 ? '' : 's'}`,
        description: `Capped slow shots to ${maxShotSec.toFixed(1)}s for higher viewer retention. Press Ctrl+Z to undo.`,
      });
    },
    [clips, runTimelineCommand, onNotify]
  );

  const handleApplyViralHookHeadline = useCallback(
    (hookText: string) => {
      const firstClip = clips[0];
      if (!firstClip || !hookText.trim()) return;
      runTimelineCommand(
        createUpdateClipCommand(
          firstClip.id,
          {
            overlayText: firstClip.overlayText,
            overlayStyle: firstClip.overlayStyle,
            overlayPosition: firstClip.overlayPosition,
          },
          {
            overlayText: hookText.trim().slice(0, 120),
            overlayStyle: phase2Tools.brandKit.defaultOverlayStyle,
            overlayPosition: 'center',
          },
          'Apply viral opening hook headline'
        )
      );
      setPlayheadSec(0);
      onNotify?.({
        variant: 'success',
        title: 'Opening hook applied to Clip #1',
        description: `"${hookText.trim()}" styled with your Brand Kit theme.`,
      });
    },
    [clips, runTimelineCommand, phase2Tools.brandKit.defaultOverlayStyle, onNotify]
  );

  const handleApplyBrandKitToTimeline = useCallback(
    (kit: StudioBrandKit) => {
      setWatermark((prev) => ({
        ...prev,
        enabled: Boolean(kit.defaultWatermarkText.trim()),
        text: kit.defaultWatermarkText.trim() || prev.text,
      }));
      phase2Tools.setKaraokeConfig({
        ...phase2Tools.karaokeConfig,
        style: kit.defaultKaraokeStyle,
        accentColor: kit.accentColor,
      });
      if (clips.length > 0) {
        const updates = clips.map((c) => ({
          clipId: c.id,
          previousPatch: { overlayStyle: c.overlayStyle },
          nextPatch: { overlayStyle: kit.defaultOverlayStyle },
        }));
        runTimelineCommand(
          createBatchUpdateClipsCommand(updates, `Apply Brand Kit (${kit.brandName})`)
        );
      }
      onNotify?.({
        variant: 'success',
        title: `Brand Kit "${kit.brandName}" applied`,
        description:
          kit.safeZoneGuide !== 'off'
            ? `Updated title themes, karaoke accent, watermark, and enabled ${kit.safeZoneGuide} preview guide.`
            : 'Updated title themes, karaoke accent color, and watermark defaults.',
      });
    },
    [clips, phase2Tools, runTimelineCommand, onNotify]
  );

  const handleGrabCoverThumbnail = useCallback(
    (destination: 'download' | 'drive') => {
      const canvas = canvasRef.current;
      if (!canvas || clips.length === 0) return;
      const slug = (activeProjectName.trim() || 'drivecut-cover')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const filename = `${slug || 'drivecut'}-cover-${Math.round(playheadSec * 10)}ds.png`;

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            onNotify?.({
              variant: 'error',
              title: 'Cover capture failed',
              description: 'Could not encode the current video frame as a PNG image.',
            });
            return;
          }
          const coverFile = new File([blob], filename, { type: 'image/png' });
          if (destination === 'drive') {
            if (onRequestDriveUpload) {
              onRequestDriveUpload(coverFile);
            } else {
              const targetFolder = resolveRenderDestinationFolder(
                lastUploadFolderRef.current,
                destinationFolder
              );
              onUploadRenderedVideo(coverFile, targetFolder);
            }
            onNotify?.({
              variant: 'success',
              title: 'Cover thumbnail ready for Drive',
              description: `${filename} (${formatBytes(coverFile.size)}) queued for upload.`,
            });
            return;
          }
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = filename;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          setTimeout(() => URL.revokeObjectURL(url), 1000);
          onNotify?.({
            variant: 'success',
            title: 'Cover thumbnail downloaded',
            description: `Saved ${filename} (${formatBytes(coverFile.size)}) from playhead ${formatDuration(playheadSec)}.`,
          });
        },
        'image/png',
        0.95
      );
    },
    [
      clips.length,
      activeProjectName,
      playheadSec,
      onNotify,
      onRequestDriveUpload,
      destinationFolder,
      onUploadRenderedVideo,
    ]
  );

  const buildCurrentRenderSnapshot = (): RenderJobSnapshot => {
    const exportLabel = activeSavedProfile ? activeSavedProfile.name : activePreset.label;
    const bgAudioFile = bgAudioFileId
      ? audioFilesInBank.find((f) => f.id === bgAudioFileId) ?? null
      : null;
    const resolvedTargetFolder = resolveRenderDestinationFolder(
      lastUploadFolderRef.current,
      destinationFolder
    );
    return {
      clips: clips.map((c) => ({ ...c })),
      totalDurationSec,
      width: outputDimensions.width,
      height: outputDimensions.height,
      fps: safeFps,
      bitrateBps,
      exportFormat,
      codec,
      presetLabel: exportLabel,
      codecShortLabel: activeCodecInfo.shortLabel,
      dimensionsLabel: `${outputDimensions.width}×${outputDimensions.height}`,
      hardwareAccelerationEnabled,
      bgAudioFile,
      bgAudioVolume,
      audioDuckingEnabled,
      audioDuckingLevel,
      watermark: watermark.enabled ? { ...watermark } : undefined,
      autoUploadToDrive,
      destinationFolder: resolvedTargetFolder,
      v2Overlays: v2Overlays.length > 0 ? v2Overlays.map((o) => ({ ...o })) : undefined,
    };
  };

  const handleUpdateClipKeyframes = useCallback(
    (clipId: string, keyframes: ClipKeyframe[]) => {
      const target = clips.find((c) => c.id === clipId);
      if (!target) return;
      runTimelineCommand(
        createUpdateClipCommand(
          clipId,
          { keyframes: target.keyframes },
          { keyframes },
          'Update clip keyframe curves'
        )
      );
    },
    [clips, runTimelineCommand]
  );

  const handleGenerateProxyForFile = useCallback(
    async (file: DriveFile) => {
      const effectiveId = getEffectiveFileId(file);
      setProxyStatusMap((prev) => ({
        ...prev,
        [file.id]: { status: 'generating', progressPct: 5 },
      }));
      try {
        const cached = await loadEditingProxyRecord(effectiveId);
        let record = cached;
        if (!record) {
          const loaded = await loadAssetElement(file);
          if (!loaded || loaded.kind !== 'video' || !loaded.videoEl) {
            throw new Error('Could not decode source video for 540p proxy.');
          }
          record = await generate540pEditingProxy({
            fileId: effectiveId,
            fileName: file.name,
            videoEl: loaded.videoEl,
            onProgress: (pct) => {
              setProxyStatusMap((prev) => ({
                ...prev,
                [file.id]: { status: 'generating', progressPct: pct },
              }));
            },
          });
        }
        const proxyUrl = URL.createObjectURL(record.blob);
        const proxyVideo = document.createElement('video');
        proxyVideo.src = proxyUrl;
        proxyVideo.muted = true;
        proxyVideo.playsInline = true;
        proxyVideo.preload = 'auto';
        const prevProxy = proxyVideoElMapRef.current.get(effectiveId);
        if (prevProxy) URL.revokeObjectURL(prevProxy.url);
        proxyVideoElMapRef.current.set(effectiveId, { url: proxyUrl, videoEl: proxyVideo });

        setProxyStatusMap((prev) => ({
          ...prev,
          [file.id]: {
            status: 'ready',
            progressPct: 100,
            proxyWidth: record.proxyWidth,
            proxyHeight: record.proxyHeight,
            sizeBytes: record.sizeBytes,
          },
        }));
        onNotify?.({
          variant: 'success',
          title: '540p Editing Proxy Ready',
          description: `"${file.name}" cached at ${record.proxyWidth}×${record.proxyHeight} for fast scrubbing.`,
        });
      } catch (err) {
        setProxyStatusMap((prev) => ({
          ...prev,
          [file.id]: {
            status: 'error',
            progressPct: 0,
            error: err instanceof Error ? err.message : 'Proxy generation failed',
          },
        }));
      }
    },
    [loadAssetElement, onNotify]
  );

  const handleClearProxyCache = useCallback(async () => {
    for (const item of proxyVideoElMapRef.current.values()) {
      URL.revokeObjectURL(item.url);
    }
    proxyVideoElMapRef.current.clear();
    await clearEditingProxyCache();
    setProxyStatusMap({});
    onNotify?.({
      variant: 'info',
      title: '540p Proxy Cache Cleared',
      description: 'Removed all locally cached editing proxies from IndexedDB.',
    });
  }, [onNotify]);

  const handleCancelPreviewExport = useCallback(() => {
    previewExportAbortRef.current = true;
    previewExportRunIdRef.current += 1;
    setPreviewExportState((prev) => {
      if (prev.output && prev.outputConfig) {
        setPreviewProxyQuality(prev.outputConfig.quality);
      }
      return {
        ...prev,
        status: prev.output ? 'ready' : 'idle',
        progress: prev.output ? 100 : 0,
        remainingSeconds: null,
        quality: prev.outputConfig?.quality ?? prev.quality,
        config: prev.outputConfig ?? prev.config,
        error: null,
      };
    });
  }, []);

  const handleRunPreviewExport = async (qualityOverride?: PreviewProxyQualityId) => {
    if (clips.length === 0 || totalDurationSec <= 0) return;

    const qualityToUse = qualityOverride ?? previewProxyQuality;
    if (qualityOverride && qualityOverride !== previewProxyQuality) {
      setPreviewProxyQuality(qualityOverride);
    }

    setIsPlaying(false);
    setShowPreviewExportModal(true);

    const runId = previewExportRunIdRef.current + 1;
    previewExportRunIdRef.current = runId;
    previewExportAbortRef.current = false;

    const signatureAtStart = currentTimelineEditSignature;
    const fullSnapshot = buildCurrentRenderSnapshot();
    const { snapshot: proxySnapshot, config: proxyConfig } =
      buildPreviewProxyJobSnapshot(fullSnapshot, qualityToUse);
    const proxyJob = createRenderQueueJob(proxySnapshot);

    setPreviewExportState((prev) => ({
      ...prev,
      status: 'generating',
      stage: 'preparing',
      progress: 0,
      remainingSeconds: proxySnapshot.totalDurationSec,
      renderedSec: 0,
      totalDurationSec: proxySnapshot.totalDurationSec,
      renderedFrames: 0,
      totalFrames: proxyJob.totalFrames,
      preparedClips: 0,
      totalClips: proxySnapshot.clips.length,
      quality: qualityToUse,
      config: proxyConfig,
      error: null,
    }));

    try {
      const output = await executeRenderQueueJob(proxyJob, {
        onStage: (stage) => {
          if (previewExportRunIdRef.current !== runId) return;
          setPreviewExportState((prev) => ({ ...prev, stage }));
        },
        onPreparedClips: (count) => {
          if (previewExportRunIdRef.current !== runId) return;
          setPreviewExportState((prev) => ({ ...prev, preparedClips: count }));
        },
        onProgress: (metrics) => {
          if (previewExportRunIdRef.current !== runId) return;
          setPreviewExportState((prev) => ({
            ...prev,
            progress: metrics.progress,
            remainingSeconds: metrics.remainingSeconds,
            renderedSec: metrics.renderedSec,
            renderedFrames: metrics.renderedFrames,
            totalFrames: metrics.totalFrames,
          }));
        },
        shouldAbort: () =>
          previewExportAbortRef.current || previewExportRunIdRef.current !== runId,
      });

      if (previewExportRunIdRef.current !== runId) {
        URL.revokeObjectURL(output.url);
        return;
      }

      if (previewOutputUrlRef.current) {
        URL.revokeObjectURL(previewOutputUrlRef.current);
      }
      previewOutputUrlRef.current = output.url;

      setPreviewExportState((prev) => ({
        ...prev,
        status: 'ready',
        stage: 'finalizing',
        progress: 100,
        remainingSeconds: 0,
        renderedSec: proxySnapshot.totalDurationSec,
        renderedFrames: prev.totalFrames,
        quality: qualityToUse,
        config: proxyConfig,
        outputConfig: proxyConfig,
        output,
        generatedSignature: signatureAtStart,
        error: null,
      }));
    } catch (err) {
      if (previewExportRunIdRef.current !== runId) return;
      if (err instanceof ExportCancelledError) {
        setPreviewExportState((prev) => {
          if (prev.output && prev.outputConfig) {
            setPreviewProxyQuality(prev.outputConfig.quality);
          }
          return {
            ...prev,
            status: prev.output ? 'ready' : 'idle',
            progress: prev.output ? 100 : 0,
            remainingSeconds: null,
            quality: prev.outputConfig?.quality ?? prev.quality,
            config: prev.outputConfig ?? prev.config,
            error: null,
          };
        });
        return;
      }
      const errMsg =
        err instanceof Error ? err.message : 'Failed to generate preview proxy clip.';
      setPreviewExportState((prev) => ({
        ...prev,
        status: 'error',
        remainingSeconds: null,
        error: errMsg,
      }));
    }
  };

  const handleOpenPreviewExport = () => {
    if (clips.length === 0 || totalDurationSec <= 0) return;
    const hasFreshMatchingProxy =
      previewExportState.status === 'ready' &&
      previewExportState.output !== null &&
      previewExportState.quality === previewProxyQuality &&
      previewExportState.generatedSignature === currentTimelineEditSignature;

    if (hasFreshMatchingProxy) {
      setIsPlaying(false);
      setShowPreviewExportModal(true);
      return;
    }

    void handleRunPreviewExport(previewProxyQuality);
  };

  const handleExportVideo = async () => {
    if (clips.length === 0 || totalDurationSec <= 0) return;

    if (onEnqueueRenderJob) {
      setAssetError(null);
      const snapshot = buildCurrentRenderSnapshot();
      onEnqueueRenderJob(snapshot, {
        onSwitchToWebm: () => {
          setExportFormat('webm');
          setAssetError(null);
        },
      });
      if (renderQueue.length >= 1) {
        setShowRenderQueuePanel(true);
      }
      return;
    }

    if (isExporting) return;
    const canvas = canvasRef.current;
    if (!canvas) {
      const errMsg = 'Preview canvas is unavailable for video rendering.';
      setAssetError(errMsg);
      onNotify?.(
        buildVideoRenderFailedToast({
          reason: errMsg,
          presetLabel: activeSavedProfile ? activeSavedProfile.name : activePreset.label,
          exportFormat,
          onRetry: () => {
            void handleExportVideo();
          },
        })
      );
      return;
    }

    const totalFramesEstimate = Math.max(1, Math.ceil(totalDurationSec * safeFps));
    exportCancelRef.current = false;
    setIsPlaying(false);
    isExportingRef.current = true;
    setIsExporting(true);
    setRenderStage('preparing');
    setExportProgress(0);
    setExportRemainingSec(totalDurationSec);
    setExportRenderedSec(0);
    setExportRenderedFrames(0);
    setExportTotalFrames(totalFramesEstimate);
    setExportPreparedClips(0);
    setAssetError(null);
    const directRenderStartedAt = Date.now();

    try {
      // Ensure all assets are loaded first
      for (let i = 0; i < clips.length; i++) {
        if (exportCancelRef.current) {
          throw new ExportCancelledError();
        }
        await loadAssetElement(clips[i].file);
        setExportPreparedClips(i + 1);
      }
      if (watermark.enabled && (watermark.mode === 'logo' || watermark.mode === 'both')) {
        if (watermark.logoDataUrl) {
          const img = await loadWatermarkLogoImage(watermark.logoDataUrl);
          watermarkLogoElRef.current = img;
          setWatermarkLogoEl(img);
        } else if (watermark.logoFileId) {
          const bankMatch = imageFilesInBank.find((f) => f.id === watermark.logoFileId);
          const logoFile: DriveFile = bankMatch ?? {
            id: watermark.logoFileId,
            name: watermark.logoFileName || 'watermark-logo.png',
            mimeType: 'image/png',
          };
          const entry = await loadAssetElement(logoFile).catch(() => null);
          watermarkLogoElRef.current = entry?.imageEl ?? null;
          setWatermarkLogoEl(entry?.imageEl ?? null);
        }
      }
      if (exportCancelRef.current) {
        throw new ExportCancelledError();
      }

      const rawDims = outputDimensions;
      const dims =
        exportFormat === 'mp4'
          ? toEvenDimensions(rawDims.width, rawDims.height)
          : rawDims;
      canvas.width = dims.width;
      canvas.height = dims.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context unavailable.');

      let blob: Blob;
      let outputMime = 'video/webm';
      let mp4HasAudio = false;

      if (exportFormat === 'mp4') {
        let bgAudioUrl: string | undefined;
        if (bgAudioFileId) {
          const audioFile = audioFilesInBank.find((f) => f.id === bgAudioFileId);
          if (audioFile) {
            const audioEntry = await loadAssetElement(audioFile);
            bgAudioUrl = audioEntry.url;
          }
        }

        const seekVideosForFrame = async (t: number) => {
          const segIdx = clipSegments.findIndex(
            (seg, idx) =>
              t >= seg.start && (t < seg.end || idx === clipSegments.length - 1)
          );
          if (segIdx === -1) return;

          const seg = clipSegments[segIdx];
          const targets: Array<{ clip: TimelineClip; localT: number }> = [
            { clip: seg.clip, localT: Math.max(0, t - seg.start) },
          ];
          const prevSeg = segIdx > 0 ? clipSegments[segIdx - 1] : null;
          const seekCheck = shouldSeekPrevClipForTransition(
            seg.clip,
            Math.max(0, t - seg.start),
            prevSeg?.clip ?? null
          );
          if (seekCheck.needed && prevSeg) {
            targets.push({
              clip: prevSeg.clip,
              localT: seekCheck.prevLocalT,
            });
          }

          await Promise.all(
            targets.map(({ clip, localT }) => {
              const entry = loadedMediaRef.current.get(clip.assetId);
              if (!entry || entry.kind !== 'video' || !entry.videoEl) return Promise.resolve();
              const vEl = entry.videoEl;
              if (!vEl.paused) vEl.pause();
              const desired = Math.min(
                Math.max(0, clip.sourceStartSec + localT),
                Math.max(0.1, (entry.durationSec || 5) - 0.05)
              );
              if (Math.abs(vEl.currentTime - desired) <= 0.03) {
                return Promise.resolve();
              }
              return new Promise<void>((resolve) => {
                let done = false;
                const finish = () => {
                  if (done) return;
                  done = true;
                  vEl.removeEventListener('seeked', finish);
                  resolve();
                };
                const timer = window.setTimeout(finish, 200);
                vEl.addEventListener(
                  'seeked',
                  () => {
                    window.clearTimeout(timer);
                    finish();
                  },
                  { once: true }
                );
                vEl.currentTime = desired;
              });
            })
          );
        };

        const streamCopyCheck = evaluateStreamCopyEligibility(clips, {
          containerFormat: exportFormat,
          bgAudioFileId,
          watermarkEnabled: watermark.enabled,
        });

        let streamCopyResult: Awaited<ReturnType<typeof executeStreamCopyMp4Export>> = null;
        if (fastStreamCopyEnabled && streamCopyCheck.eligible && clips[0]) {
          const singleEntry = loadedMediaRef.current.get(clips[0].assetId);
          if (singleEntry?.url) {
            setRenderStage('rendering');
            streamCopyResult = await executeStreamCopyMp4Export({
              sourceUrl: singleEntry.url,
              trimStartSec: streamCopyCheck.trimStartSec ?? 0,
              trimEndSec: streamCopyCheck.trimEndSec ?? totalDurationSec,
              muted: streamCopyCheck.muted,
              onProgress: (pct) => {
                setExportProgress(pct);
                setExportRemainingSec(0);
              },
              shouldAbort: () => exportCancelRef.current,
            });
          }
        }

        const orderedTimelineClips = clipSegments.map((s) => s.clip);
        const clipAudioSegments = clipSegments
          .map((seg, idx) => {
            if (seg.clip.mediaKind !== 'video' || seg.clip.muted) return null;
            const entry = loadedMediaRef.current.get(seg.clip.assetId);
            if (!entry || !entry.url) return null;
            const audioFade = computeTransitionAudioFades(orderedTimelineClips, idx);
            return {
              id: seg.clip.id,
              url: entry.url,
              timelineStartSec: seg.start,
              durationSec: seg.clip.durationSec,
              sourceStartSec: seg.clip.sourceStartSec,
              playbackRate: seg.clip.playbackRate ?? 1,
              muted: seg.clip.muted,
              fadeInSec: audioFade.fadeInSec,
              fadeOutSec: audioFade.fadeOutSec,
              fadeCurve: audioFade.fadeCurve,
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);

        const webCodecsResult = streamCopyResult
          ? null
          : await encodeTimelineToMp4WebCodecs({
              canvas,
              width: dims.width,
              height: dims.height,
              fps: safeFps,
              bitrateBps,
              totalDurationSec,
              hardwareAccelerationEnabled,
              bgAudioUrl,
              bgAudioVolume,
              bgAudioDucking: audioDuckingEnabled,
              bgAudioDuckRatio: audioDuckingLevel,
              clipAudioSegments,
              prepareFrame: seekVideosForFrame,
              drawFrame: (t) => drawFrameAtTime(ctx, dims.width, dims.height, t, 'frame-export'),
              onProgress: (pct, remainingSec) => {
                setExportProgress(pct);
                setExportRemainingSec(remainingSec);
              },
              onFrameProgress: (renderedFrames, totalFrames) => {
                setExportRenderedFrames(renderedFrames);
                setExportTotalFrames(totalFrames);
                setExportRenderedSec(Math.min(totalDurationSec, renderedFrames / safeFps));
              },
              onStage: (stage) => setRenderStage(stage),
              shouldAbort: () => exportCancelRef.current,
            });

        if (streamCopyResult) {
          blob = streamCopyResult.blob;
          outputMime = 'video/mp4';
          mp4HasAudio = streamCopyResult.hasAudio;
        } else if (webCodecsResult) {
          blob = webCodecsResult.blob;
          outputMime = 'video/mp4';
          mp4HasAudio = webCodecsResult.hasAudio;
        } else if (
          typeof MediaRecorder !== 'undefined' &&
          MediaRecorder.isTypeSupported('video/mp4')
        ) {
          const stream = canvas.captureStream(safeFps);
          let fallbackAudioCtx: AudioContext | null = null;
          let fallbackAudioEl: HTMLAudioElement | null = null;
          if (bgAudioUrl) {
            fallbackAudioCtx = new AudioContext();
            const dest = fallbackAudioCtx.createMediaStreamDestination();
            fallbackAudioEl = new Audio(bgAudioUrl);
            fallbackAudioEl.crossOrigin = 'anonymous';
            const srcNode = fallbackAudioCtx.createMediaElementSource(fallbackAudioEl);
            const gainNode = fallbackAudioCtx.createGain();
            gainNode.gain.value = bgAudioVolume;
            srcNode.connect(gainNode);
            gainNode.connect(dest);
            dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
          }
          const recorder = new MediaRecorder(stream, {
            mimeType: 'video/mp4',
            videoBitsPerSecond: bitrateBps,
          });
          const chunks: Blob[] = [];
          let recorderError: Error | null = null;
          recorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          const done = new Promise<Blob>((resolve, reject) => {
            recorder.onerror = (e: Event) => {
              const mediaErr = (e as Event & { error?: DOMException }).error;
              const errObj = new Error(
                mediaErr?.message || 'MP4 MediaRecorder encoding failed.'
              );
              recorderError = errObj;
              reject(errObj);
            };
            recorder.onstop = () => {
              if (recorderError) {
                reject(recorderError);
              } else {
                resolve(new Blob(chunks, { type: 'video/mp4' }));
              }
            };
          });
          recorder.start(200);
          if (fallbackAudioEl) {
            await fallbackAudioEl.play().catch(() => {});
          }
          setRenderStage('rendering');
          const startPerf = performance.now();
          let mp4Cancelled = false;
          await new Promise<void>((resolve) => {
            const step = (now: number) => {
              if (recorderError) {
                resolve();
                return;
              }
              if (exportCancelRef.current) {
                mp4Cancelled = true;
                resolve();
                return;
              }
              const elapsedSec = (now - startPerf) / 1000;
              const { progressPct, remainingSeconds } = computeRenderProgress(
                elapsedSec,
                totalDurationSec
              );
              if (elapsedSec >= totalDurationSec) {
                drawFrameAtTime(ctx, dims.width, dims.height, totalDurationSec, 'realtime-export');
                setExportProgress(100);
                setExportRemainingSec(0);
                setExportRenderedSec(totalDurationSec);
                setExportRenderedFrames(totalFramesEstimate);
                resolve();
                return;
              }
              drawFrameAtTime(ctx, dims.width, dims.height, elapsedSec, 'realtime-export');
              setExportProgress(progressPct);
              setExportRemainingSec(remainingSeconds);
              setExportRenderedSec(Math.min(totalDurationSec, elapsedSec));
              setExportRenderedFrames(
                Math.min(totalFramesEstimate, Math.round(elapsedSec * safeFps))
              );
              requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          });
          if (mp4Cancelled) {
            fallbackAudioEl?.pause();
            if (recorder.state !== 'inactive') {
              try {
                recorder.stop();
              } catch {
                // ignore stop error on cancel
              }
            }
            if (fallbackAudioCtx) {
              await fallbackAudioCtx.close().catch(() => {});
            }
            throw new ExportCancelledError();
          }
          setRenderStage('finalizing');
          fallbackAudioEl?.pause();
          if (recorder.state !== 'inactive') {
            recorder.stop();
          }
          try {
            blob = await done;
          } finally {
            if (fallbackAudioCtx) {
              await fallbackAudioCtx.close().catch(() => {});
            }
          }
          outputMime = 'video/mp4';
        } else {
          throw new Error(
            'H.264 MP4 encoding requires WebCodecs H.264 support (Chrome/Edge desktop). Switch Export Format to .webm on this browser.'
          );
        }
      } else {
        if (typeof MediaRecorder === 'undefined') {
          throw new Error(
            'Video recording is not supported in this browser (MediaRecorder unavailable).'
          );
        }

        const stream = canvas.captureStream(safeFps);
        let audioCtx: AudioContext | null = null;
        let exportAudioEl: HTMLAudioElement | null = null;

        if (bgAudioFileId) {
          const audioFile = audioFilesInBank.find((f) => f.id === bgAudioFileId);
          if (audioFile) {
            const audioEntry = await loadAssetElement(audioFile);
            audioCtx = new AudioContext();
            const dest = audioCtx.createMediaStreamDestination();
            exportAudioEl = new Audio(audioEntry.url);
            exportAudioEl.crossOrigin = 'anonymous';
            const source = audioCtx.createMediaElementSource(exportAudioEl);
            const gain = audioCtx.createGain();
            gain.gain.value = bgAudioVolume;
            source.connect(gain);
            gain.connect(dest);
            dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
          }
        }

        const mimeType = resolveRecorderMimeType(codec);

        const recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: bitrateBps,
        });
        const chunks: Blob[] = [];
        let recorderError: Error | null = null;
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };

        const recordingDone = new Promise<Blob>((resolve, reject) => {
          recorder.onerror = (e: Event) => {
            const mediaErr = (e as Event & { error?: DOMException }).error;
            const errObj = new Error(
              mediaErr?.message || 'WebM MediaRecorder encoding failed.'
            );
            recorderError = errObj;
            reject(errObj);
          };
          recorder.onstop = () => {
            if (recorderError) {
              reject(recorderError);
            } else {
              resolve(new Blob(chunks, { type: 'video/webm' }));
            }
          };
        });

        drawFrameAtTime(ctx, dims.width, dims.height, 0, 'realtime-export');
        recorder.start(200);
        if (exportAudioEl) {
          await exportAudioEl.play().catch(() => {});
        }

        setRenderStage('rendering');
        const startPerf = performance.now();
        let lastReportedPct = -1;
        let lastReportedRemCeil = -1;
        let lastReportedTenth = -1;
        let webmCancelled = false;

        await new Promise<void>((resolve) => {
          const renderStep = (now: number) => {
            if (recorderError) {
              resolve();
              return;
            }
            if (exportCancelRef.current) {
              webmCancelled = true;
              resolve();
              return;
            }
            const elapsedSec = (now - startPerf) / 1000;
            const { progressPct, remainingSeconds } = computeRenderProgress(
              elapsedSec,
              totalDurationSec
            );
            const remCeil = Math.ceil(remainingSeconds);
            const tenthTick = Math.floor(elapsedSec * 10);

            if (elapsedSec >= totalDurationSec) {
              drawFrameAtTime(ctx, dims.width, dims.height, totalDurationSec, 'realtime-export');
              setExportProgress(100);
              setExportRemainingSec(0);
              setExportRenderedSec(totalDurationSec);
              setExportRenderedFrames(totalFramesEstimate);
              resolve();
              return;
            }

            drawFrameAtTime(ctx, dims.width, dims.height, elapsedSec, 'realtime-export');

            if (
              progressPct !== lastReportedPct ||
              remCeil !== lastReportedRemCeil ||
              tenthTick !== lastReportedTenth
            ) {
              lastReportedPct = progressPct;
              lastReportedRemCeil = remCeil;
              lastReportedTenth = tenthTick;
              setExportProgress(progressPct);
              setExportRemainingSec(remainingSeconds);
              setExportRenderedSec(Math.min(totalDurationSec, elapsedSec));
              setExportRenderedFrames(
                Math.min(totalFramesEstimate, Math.round(elapsedSec * safeFps))
              );
            }

            requestAnimationFrame(renderStep);
          };
          requestAnimationFrame(renderStep);
        });

        if (webmCancelled) {
          exportAudioEl?.pause();
          if (recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              // ignore stop error on cancel
            }
          }
          if (audioCtx) {
            await audioCtx.close().catch(() => {});
          }
          throw new ExportCancelledError();
        }

        setRenderStage('finalizing');
        exportAudioEl?.pause();
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        try {
          blob = await recordingDone;
        } finally {
          if (audioCtx) {
            await audioCtx.close().catch(() => {});
          }
        }
      }

      const ext = exportFormat;
      const exportLabel = activeSavedProfile ? activeSavedProfile.name : activePreset.label;
      const codecDisplay =
        exportFormat === 'mp4'
          ? mp4HasAudio
            ? 'H.264 + AAC'
            : 'H.264'
          : activeCodecInfo.shortLabel;
      const exportPresetDisplay = `${exportLabel} · ${codecDisplay}`;
      const presetSlug =
        exportLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || 'custom';
      const fileName = `drivecut-${presetSlug}-${new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, '-')}.${ext}`;
      const renderedFile = new File([blob], fileName, { type: outputMime });
      const url = URL.createObjectURL(blob);
      exportedUrlRef.current = url;
      const dimsLabel = `${dims.width}×${dims.height}`;

      setExportedVideo((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return {
          file: renderedFile,
          url,
          presetLabel: exportPresetDisplay,
          dimensions: dimsLabel,
          format: exportFormat,
        };
      });

      const completedAt = Date.now();
      recordExportLogEntry({
        sessionId: getCurrentVideoExportSessionId(),
        filename: fileName,
        preset: exportPresetDisplay,
        resolution: dimsLabel,
        width: dims.width,
        height: dims.height,
        fps: safeFps,
        format: exportFormat,
        durationSec: totalDurationSec,
        totalClipsDurationSec: Number(totalDurationSec.toFixed(2)),
        fileSizeBytes: renderedFile.size,
        exportTimeMs: Math.max(0, completedAt - directRenderStartedAt),
        exportedAt: completedAt,
        clipCount: clips.length,
      });

      const resolvedTargetFolder = resolveRenderDestinationFolder(
        lastUploadFolderRef.current,
        destinationFolder
      );

      onNotify?.(
        buildVideoRenderCompleteToast({
          fileName,
          fileSizeBytes: renderedFile.size,
          presetLabel: exportPresetDisplay,
          dimensions: dimsLabel,
          targetFolder: resolvedTargetFolder,
          onViewInFolder: (folder) => {
            if (onViewInFolder) {
              onViewInFolder(folder);
            } else if (onRequestDriveUpload) {
              onRequestDriveUpload(renderedFile);
            } else {
              setShowDriveFolderPicker(true);
            }
          },
          onDownload: () => {
            triggerRenderedVideoDownload(renderedFile);
          },
        })
      );
    } catch (err) {
      if (err instanceof ExportCancelledError) {
        return;
      }
      const errMsg =
        err instanceof Error ? err.message : 'Failed to render video export.';
      const failedAt = Date.now();
      const exportLabel = activeSavedProfile ? activeSavedProfile.name : activePreset.label;
      const presetSlug =
        exportLabel
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'render';
      recordExportLogEntry({
        sessionId: getCurrentVideoExportSessionId(),
        status: 'failed',
        errorMessage: errMsg,
        filename: `drivecut-${presetSlug}.${exportFormat}`,
        preset: exportLabel,
        resolution: `${outputDimensions.width}×${outputDimensions.height}`,
        width: outputDimensions.width,
        height: outputDimensions.height,
        fps: safeFps,
        format: exportFormat,
        durationSec: totalDurationSec,
        totalClipsDurationSec: Number(totalDurationSec.toFixed(2)),
        fileSizeBytes: 0,
        exportTimeMs: Math.max(0, failedAt - directRenderStartedAt),
        exportedAt: failedAt,
        clipCount: clips.length,
      });
      setAssetError(errMsg);
      onNotify?.(
        buildVideoRenderFailedToast({
          reason: errMsg,
          presetLabel: exportLabel,
          exportFormat,
          onRetry: () => {
            void handleExportVideo();
          },
          onSwitchToWebm:
            exportFormat === 'mp4'
              ? () => {
                  setExportFormat('webm');
                  setAssetError(null);
                }
              : undefined,
        })
      );
    } finally {
      for (const entry of loadedMediaRef.current.values()) {
        if (entry.kind === 'video' && entry.videoEl && !entry.videoEl.paused) {
          entry.videoEl.pause();
        }
      }
      isExportingRef.current = false;
      setIsExporting(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {/* Studio Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-3.5">
        <div className="flex flex-wrap items-center gap-4">
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Video Studio</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {studioViewMode === 'export-log'
                ? 'Track completed video renders, output sizes, and export performance.'
                : 'Compose and export videos from your Google Drive Media Bank.'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Video Studio views"
            className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={studioViewMode === 'editor'}
              data-testid="video-studio-tab-editor"
              onClick={() => setStudioViewMode('editor')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                studioViewMode === 'editor'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Film className="h-3.5 w-3.5" />
              Editor
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={studioViewMode === 'export-log'}
              data-testid="video-studio-tab-export-log"
              onClick={() => setStudioViewMode('export-log')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                studioViewMode === 'export-log'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              <span>Export Log</span>
              {effectiveExportLog.length > 0 && (
                <span className="font-mono text-[11px] tabular-nums text-slate-400 dark:text-slate-500">
                  ({effectiveExportLog.length})
                </span>
              )}
            </button>
          </div>

          {studioViewMode === 'editor' && (
            <select
              value={aspectRatio}
              onChange={(e) => handleAspectRatioChange(e.target.value as AspectRatioOption)}
              disabled={isExporting}
              aria-label="Canvas aspect ratio"
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 disabled:opacity-50"
            >
              {(Object.keys(ASPECT_LABELS) as AspectRatioOption[]).map((key) => {
                const dims = getOutputDimensions(key, renderPreset);
                return (
                  <option key={key} value={key}>
                    {ASPECT_LABELS[key]} ({dims.width}×{dims.height})
                  </option>
                );
              })}
            </select>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {studioViewMode === 'editor' && (
            <div
              role="group"
              aria-label="Timeline undo and redo"
              className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-0.5"
            >
              <button
                type="button"
                onClick={handleUndoTimeline}
                disabled={!canUndo || isExporting}
                title={
                  lastUndoCommand
                    ? `Undo: ${lastUndoCommand.label} (Ctrl+Z · ${undoCount} step${undoCount === 1 ? '' : 's'})`
                    : 'Nothing to undo (Ctrl+Z)'
                }
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 disabled:hover:bg-transparent whitespace-nowrap"
              >
                <Undo2 className="h-3.5 w-3.5" />
                Undo
              </button>
              <div className="h-4 w-px bg-slate-200 dark:bg-slate-700" aria-hidden="true" />
              <button
                type="button"
                onClick={handleRedoTimeline}
                disabled={!canRedo || isExporting}
                title={
                  nextRedoCommand
                    ? `Redo: ${nextRedoCommand.label} (Ctrl+Shift+Z · ${redoCount} step${redoCount === 1 ? '' : 's'})`
                    : 'Nothing to redo (Ctrl+Shift+Z)'
                }
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-white disabled:opacity-40 disabled:hover:bg-transparent whitespace-nowrap"
              >
                <Redo2 className="h-3.5 w-3.5" />
                Redo
              </button>
            </div>
          )}

          {hasBackgroundQueue && renderQueue.length > 0 && (
            <button
              type="button"
              data-testid="video-studio-render-queue-toggle"
              aria-expanded={showRenderQueuePanel}
              onClick={() => setShowRenderQueuePanel((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showRenderQueuePanel
                  ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
              }`}
            >
              {activeBackgroundJob ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
              ) : (
                <Film className="h-3.5 w-3.5" />
              )}
              <span>
                Render Queue ({renderQueue.length})
              </span>
            </button>
          )}

          {studioViewMode === 'editor' && (
            <>
              <button
                type="button"
                data-testid="video-studio-projects-btn"
                onClick={() => {
                  setProductionToolsTab('projects');
                  setShowProductionToolsModal(true);
                }}
                title={`Active draft: ${activeProjectName}`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <FolderOpen className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                Projects
              </button>

              <button
                type="button"
                data-testid="video-studio-templates-btn"
                onClick={() => {
                  setProductionToolsTab('templates');
                  setShowProductionToolsModal(true);
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  watermark.enabled
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <Stamp className="h-3.5 w-3.5" />
                Templates
              </button>

              <button
                type="button"
                data-testid="video-studio-chapters-btn"
                onClick={() => {
                  setProductionToolsTab('chapters');
                  setShowProductionToolsModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Subtitles className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                Chapters / SRT
              </button>

              <button
                type="button"
                data-testid="video-studio-rough-cut-btn"
                onClick={() => setShowRoughCutModal(true)}
                disabled={visualFilesInBank.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI Rough Cut
              </button>

              <button
                type="button"
                data-testid="video-studio-batch-transcode-btn"
                onClick={() => setShowBatchTranscoderModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-200 dark:border-cyan-800 bg-cyan-50/70 dark:bg-cyan-950/40 px-3 py-2 text-xs font-semibold text-cyan-700 dark:text-cyan-300 hover:bg-cyan-100 dark:hover:bg-cyan-950/60 whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${activeBatchTranscodeCount > 0 ? 'animate-spin' : ''}`}
                />
                Batch Transcode
                {activeBatchTranscodeCount > 0 && (
                  <span className="rounded-full bg-cyan-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    {activeBatchTranscodeCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="studio-open-recorder-btn"
                onClick={phase2Tools.openRecorderModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/60 whitespace-nowrap shrink-0"
              >
                <Video className="h-3.5 w-3.5" />
                Record
              </button>

              <button
                type="button"
                data-testid="studio-open-transcript-btn"
                onClick={phase2Tools.openTranscriptModal}
                disabled={clips.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/40 px-3 py-2 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Subtitles className="h-3.5 w-3.5" />
                Transcript &amp; Karaoke
              </button>

              <button
                type="button"
                data-testid="studio-open-review-collab-btn"
                onClick={() => phase2Tools.openReviewCollabModal('review')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/40 px-3 py-2 text-xs font-semibold text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-950/60 whitespace-nowrap shrink-0"
              >
                <Users className="h-3.5 w-3.5" />
                Review &amp; Collab
              </button>

              <button
                type="button"
                data-testid="video-studio-pro-suite-btn"
                onClick={() => {
                  setProSuiteTab('v2-pip');
                  setShowProSuiteModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 whitespace-nowrap shrink-0"
              >
                <Layers className="h-3.5 w-3.5" />
                Pro Suite
                {v2Overlays.length > 0 && (
                  <span className="rounded-full bg-amber-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                    V2:{v2Overlays.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                data-testid="studio-open-mastering-thumb-btn"
                onClick={() => {
                  setMasteringThumbTab('audio');
                  setShowMasteringThumbModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-2 text-xs font-semibold text-sky-800 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-950/60 whitespace-nowrap shrink-0"
              >
                <Volume2 className="h-3.5 w-3.5" />
                Mastering &amp; Thumb
              </button>

              <button
                type="button"
                data-testid="studio-open-motion-multicam-btn"
                onClick={() => {
                  setMotionMulticamTab('motion');
                  setShowMotionMulticamModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 px-3 py-2 text-xs font-semibold text-teal-800 dark:text-teal-300 hover:bg-teal-100 dark:hover:bg-teal-950/60 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Motion &amp; Multi-Cam
              </button>

              <button
                type="button"
                data-testid="studio-open-publish-hub-btn"
                onClick={phase2Tools.openPublishHubModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/60 whitespace-nowrap shrink-0"
              >
                <Share2 className="h-3.5 w-3.5" />
                Publish Hub
              </button>

              <button
                type="button"
                data-testid="studio-open-youtube-draft-btn"
                onClick={() => setShowYouTubePublishModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800 bg-red-50/70 dark:bg-red-950/40 px-3 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 whitespace-nowrap shrink-0"
              >
                <Upload className="h-3.5 w-3.5" />
                YouTube Draft
              </button>

              <button
                type="button"
                data-testid="studio-open-brand-kit-btn"
                onClick={phase2Tools.openBrandKitModal}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-2 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-950/60 whitespace-nowrap shrink-0"
              >
                <Palette className="h-3.5 w-3.5" />
                Brand Kit
                {phase2Tools.brandKit.safeZoneGuide !== 'off' && (
                  <span
                    className="h-2 w-2 rounded-full bg-emerald-500"
                    title={`Safe-Zone Guide Active: ${phase2Tools.brandKit.safeZoneGuide}`}
                  />
                )}
              </button>

              <button
                type="button"
                data-testid="studio-open-retention-btn"
                onClick={phase2Tools.openRetentionModal}
                disabled={clips.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/40 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950/60 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Flame className="h-3.5 w-3.5" />
                Retention &amp; Chapters
              </button>

              <button
                type="button"
                data-testid="video-studio-weekly-summary-toggle"
                aria-expanded={showWeeklySummary}
                onClick={() => setShowWeeklySummary((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  showWeeklySummary
                    ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                <BarChart3 className="h-3.5 w-3.5" />
                Weekly Chart
              </button>

              <button
                type="button"
                onClick={onGoToMediaBank}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
              >
                <Layers className="h-3.5 w-3.5" />
                Browse Media Bank
              </button>

              <button
                type="button"
                data-testid="video-studio-preview-export-btn"
                onClick={handleOpenPreviewExport}
                disabled={clips.length === 0 || (!hasBackgroundQueue && isExporting)}
                title={`Generate a fast low-resolution proxy (${previewProxyConfig.dimensionsLabel} · ${previewProxyConfig.fps} fps) to verify timeline edits before full render`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {previewExportState.status === 'generating' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                )}
                Preview Export
              </button>

              <button
                type="button"
                data-testid="video-studio-grab-cover-btn"
                onClick={() => handleGrabCoverThumbnail('download')}
                onContextMenu={(e) => {
                  e.preventDefault();
                  handleGrabCoverThumbnail('drive');
                }}
                disabled={clips.length === 0}
                title="Capture the current preview frame as a crisp PNG cover thumbnail (right-click to upload to Drive)"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Camera className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400" />
                Cover PNG
              </button>

              {hasBackgroundQueue && (
                <button
                  type="button"
                  data-testid="video-studio-social-pack-btn"
                  onClick={handleEnqueueSocialPack}
                  disabled={clips.length === 0}
                  title="One-click batch render: queues YouTube 16:9, Reels/Shorts 9:16, and Square 1:1 exports together"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Package className="h-3.5 w-3.5" />
                  Social Pack (3×)
                </button>
              )}

              {exportFormat === 'mp4' &&
                evaluateStreamCopyEligibility(clips, {
                  containerFormat: exportFormat,
                  bgAudioFileId,
                  watermarkEnabled: watermark.enabled,
                }).eligible && (
                  <label
                    title="Export single trimmed MP4 without re-encoding video frames (up to 20x faster, zero quality loss)"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 px-2.5 py-2 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <input
                      type="checkbox"
                      data-testid="fast-stream-copy-toggle"
                      checked={fastStreamCopyEnabled}
                      onChange={(e) => setFastStreamCopyEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-emerald-300 dark:border-emerald-700 text-emerald-600 focus:ring-emerald-600"
                    />
                    Lossless Fast Trim
                  </label>
                )}

              {hasBackgroundQueue && (
                <label
                  title="Automatically upload finished renders to your current Google Drive folder"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-2 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <input
                    type="checkbox"
                    data-testid="auto-upload-drive-toggle"
                    checked={autoUploadToDrive}
                    onChange={(e) => setAutoUploadToDrive(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-600"
                  />
                  Auto-upload Drive
                </label>
              )}

              {preRenderEstimate && (
                <span
                  data-testid="pre-render-estimate"
                  title={
                    preRenderEstimate.basedOnHistory
                      ? 'Estimated render duration from your historical Export Log efficiency and bitrate'
                      : 'Baseline estimate based on timeline duration and target bitrate'
                  }
                  className="hidden lg:inline-flex items-center font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
                >
                  Est. ~{preRenderEstimate.estRenderSec}s · ~{formatBytes(preRenderEstimate.estBytes)}
                </span>
              )}

              <button
                type="button"
                data-testid="video-studio-export-btn"
                onClick={handleExportVideo}
                disabled={clips.length === 0 || (!hasBackgroundQueue && isExporting)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {effectiveActiveExport ? (
                  hasBackgroundQueue ? (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      Queue {activeExportLabel} (.{exportFormat})
                    </>
                  ) : (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Rendering {exportProgress}%
                    </>
                  )
                ) : (
                  <>
                    <Film className="h-3.5 w-3.5" />
                    Export {activeExportLabel} (.{exportFormat})
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {assetError && (
        <div className="mx-6 mt-3 flex items-center justify-between rounded-lg border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/50 px-4 py-2 text-xs text-red-700 dark:text-red-300">
          <span>{assetError}</span>
          <button type="button" onClick={() => setAssetError(null)} className="font-semibold underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Active Video Render Progress Bar */}
      {effectiveActiveExport && (
        <VideoRenderProgressBar
          progress={effectiveProgress}
          remainingSeconds={effectiveRemainingSec}
          stage={effectiveStage}
          presetLabel={effectivePresetLabel}
          dimensions={effectiveDimensions}
          exportFormat={effectiveExportFormat}
          renderedSec={effectiveRenderedSec}
          totalDurationSec={effectiveTotalDurationSec}
          renderedFrames={effectiveRenderedFrames}
          totalFrames={effectiveTotalFrames}
          fps={effectiveFps}
          preparedClips={effectivePreparedClips}
          totalClips={effectiveTotalClips}
          desktopAlertsActive={desktopAlertsActive}
          desktopNotificationPermission={desktopNotificationPermission}
          onToggleDesktopAlerts={onToggleDesktopAlerts}
          onCancel={() => {
            if (hasBackgroundQueue && activeBackgroundJob) {
              onCancelRenderJob?.(activeBackgroundJob.id);
            } else {
              exportCancelRef.current = true;
            }
          }}
        />
      )}

      {/* Background Render Queue Panel (inline in Studio) */}
      {hasBackgroundQueue && renderQueue.length > 0 && showRenderQueuePanel && (
        <RenderQueuePanel
          mode="studio"
          jobs={renderQueue}
          collapsed={false}
          onToggleCollapse={() => setShowRenderQueuePanel(false)}
          onCancelJob={(jobId) => onCancelRenderJob?.(jobId)}
          onRemoveJob={(jobId) => onRemoveRenderJob?.(jobId)}
          onRetryJob={(jobId) => onRetryRenderJob?.(jobId)}
          onMoveQueuedJob={onMoveQueuedRenderJob}
          onUploadRenderedFile={(file) => {
            if (onRequestDriveUpload) {
              onRequestDriveUpload(file);
            } else {
              setShowDriveFolderPicker(true);
            }
          }}
          onClearFinished={() => onClearFinishedRenderJobs?.()}
          onNotify={onNotify}
          desktopAlertsActive={desktopAlertsActive}
          desktopNotificationPermission={desktopNotificationPermission}
          onToggleDesktopAlerts={onToggleDesktopAlerts}
          isPaused={renderQueuePaused}
          scheduledStartAt={renderQueueScheduledStartAt}
          onTogglePause={onToggleRenderQueuePause}
          onScheduleStart={onScheduleRenderQueueStart}
          onRetryAllFailed={onRetryAllFailedRenderJobs}
        />
      )}

      {/* Exported Video Result Banner */}
      {!effectiveActiveExport && effectiveExportedVideo && (
        <div className="mx-6 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3">
          <div className="flex items-center gap-2.5 text-xs text-emerald-900 dark:text-emerald-200">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="font-semibold">{effectiveExportedVideo.file.name}</span>
            <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
              {effectiveExportedVideo.presetLabel} · {effectiveExportedVideo.dimensions} · {formatBytes(effectiveExportedVideo.file.size)}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {hasBackgroundQueue && queueSummary.completedCount >= 2 && !showRenderQueuePanel && (
              <button
                type="button"
                data-testid="video-studio-open-batch-download-btn"
                onClick={() => setShowRenderQueuePanel(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Batch Download ({queueSummary.completedCount} ready)
              </button>
            )}
            <a
              href={effectiveExportedVideo.url}
              download={effectiveExportedVideo.file.name}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50"
            >
              <Download className="h-3.5 w-3.5" />
              Download .{effectiveExportedVideo.format}
            </a>
            <button
              type="button"
              onClick={() => setShowDriveFolderPicker(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 dark:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 dark:hover:bg-emerald-500"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload to Google Drive
            </button>
          </div>
        </div>
      )}

      {studioViewMode === 'editor' && showWeeklySummary && (
        <div className="mx-6 mt-3">
          <Suspense
            fallback={
              <div className="h-44 animate-pulse rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900" />
            }
          >
            <WeeklyRenderSummaryChart
              entries={effectiveExportLog}
              isDarkTheme={isDarkTheme}
              compact
              onClose={() => setShowWeeklySummary(false)}
              onOpenExportLog={() => {
                setShowWeeklySummary(false);
                setStudioViewMode('export-log');
              }}
            />
          </Suspense>
        </div>
      )}

      {studioViewMode === 'export-log' ? (
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center p-12 text-xs text-slate-500 dark:text-slate-400">
              Loading Export Log analytics…
            </div>
          }
        >
          <VideoExportLogView
            entries={effectiveExportLog}
            isDarkTheme={isDarkTheme}
            onDeleteEntry={handleDeleteExportLogEntry}
            onUpdateEntryNote={handleUpdateExportLogNote}
            onApplyPresetToEditor={handleApplyExportLogPreset}
            onClearAll={handleClearExportLog}
            onImportEntries={handleImportExportLogEntries}
            onBackToEditor={() => setStudioViewMode('editor')}
            onNotify={onNotify}
          />
        </Suspense>
      ) : (
        <>
          {/* Main Studio Grid: Left Bin | Center Preview | Right Inspector */}
          <div className="flex flex-1 min-h-[320px] flex-col lg:flex-row">
        {/* Left: Media Bank Bin */}
        <div className="flex w-full flex-col border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:w-72 lg:border-r lg:border-b-0">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 py-3">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Media Bank Bin ({visualFilesInBank.length})
            </span>
            <button
              type="button"
              onClick={onGoToMediaBank}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
            >
              + Add Assets
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {visualFilesInBank.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                <p>No visual clips in your Media Bank yet.</p>
                <button
                  type="button"
                  onClick={onGoToMediaBank}
                  className="mt-2 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Open Media Bank
                </button>
              </div>
            ) : (
              visualFilesInBank.map((file) => {
                const kind = getMediaKind(getEffectiveMimeType(file));
                const isBusy = loadingAssetIds.has(getEffectiveFileId(file));
                return (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-10 w-12 shrink-0 items-center justify-center overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                        <DriveThumbnail file={file} iconSizeClass="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                          {file.name}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                          {kind} · {formatBytes(file.size)}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => addFileToTimeline(file)}
                      disabled={isBusy}
                      title="Add clip to timeline"
                      className="rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-1.5 text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 shrink-0"
                    >
                      {isBusy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Plus className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                );
              })
            )}

            {/* Background Audio Track Selector */}
            <div className="mt-4 border-t border-slate-200 dark:border-slate-800 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                <Music className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Background Audio Track
              </div>
              <select
                value={bgAudioFileId}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === bgAudioFileId) return;
                  bgAudioElRef.current?.pause();
                  const found = audioFilesInBank.find((f) => f.id === id);
                  runTimelineCommand(
                    createUpdateCompositionCommand(
                      { bgAudioFileId },
                      { bgAudioFileId: id },
                      found
                        ? `Set background audio (${found.name})`
                        : 'Remove background audio'
                    )
                  );
                  if (found) loadAssetElement(found).catch(() => {});
                }}
                aria-label="Background audio track"
                className="mt-2 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="">No background audio</option>
                {audioFilesInBank.map((audio) => (
                  <option key={audio.id} value={audio.id}>
                    {audio.name}
                  </option>
                ))}
              </select>
              {bgAudioFileId && (
                <div className="mt-2 space-y-2">
                  <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span>Volume</span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={bgAudioVolume}
                      aria-label="Background audio volume"
                      onChange={(e) => {
                        const nextVol = Number(e.target.value);
                        runTimelineCommand(
                          createUpdateCompositionCommand(
                            { bgAudioVolume },
                            { bgAudioVolume: nextVol },
                            `Set background volume (${Math.round(nextVol * 100)}%)`
                          ),
                          450
                        );
                      }}
                      className="flex-1 accent-blue-600"
                    />
                    <span className="font-mono text-[11px] tabular-nums">
                      {Math.round(bgAudioVolume * 100)}%
                    </span>
                  </div>

                  <label className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 px-2.5 py-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                    <span>Auto-duck under video audio</span>
                    <input
                      type="checkbox"
                      data-testid="audio-ducking-toggle"
                      checked={audioDuckingEnabled}
                      onChange={(e) => setAudioDuckingEnabled(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600"
                    />
                  </label>

                  {audioDuckingEnabled && (
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span>Duck to</span>
                      <input
                        type="range"
                        min={10}
                        max={70}
                        step={5}
                        value={Math.round(audioDuckingLevel * 100)}
                        aria-label="Audio ducking level"
                        onChange={(e) =>
                          setAudioDuckingLevel(Number(e.target.value) / 100)
                        }
                        className="flex-1 accent-blue-600"
                      />
                      <span className="font-mono tabular-nums">
                        {Math.round(audioDuckingLevel * 100)}%
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Center: Canvas Monitor & Transport */}
        <div className="flex flex-1 flex-col bg-slate-950 p-4 min-w-0 min-h-0 overflow-hidden">
          <div className="flex flex-1 items-center justify-center min-h-[160px] min-w-0">
            <canvas
              ref={canvasRef}
              data-filter-engine={filterEngine}
              data-hardware-acceleration={
                hardwareAccelerationEnabled ? 'enabled' : 'disabled'
              }
              data-webcodecs-accel={mp4SupportInfo.hardwareAcceleration ?? 'none'}
              className="max-h-full max-w-full rounded-lg border border-slate-800 bg-black shadow-2xl"
              style={{
                aspectRatio: `${outputDimensions.width} / ${outputDimensions.height}`,
              }}
            />
          </div>

          {/* Transport Controls */}
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-900 px-4 py-2.5 text-slate-200">
            <button
              type="button"
              onClick={handleTogglePlay}
              disabled={clips.length === 0 || isExporting}
              className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 shrink-0"
              aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleScrub(0)}
              disabled={clips.length === 0 || isExporting}
              className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-40 shrink-0"
              title="Reset playhead"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0.1, totalDurationSec)}
              step={0.05}
              value={playheadSec}
              onChange={(e) => scrubWithMagneticSnap(Number(e.target.value))}
              disabled={clips.length === 0 || isExporting}
              aria-label="Timeline playhead"
              className="flex-1 accent-blue-500"
            />

            <span className="font-mono text-xs text-slate-300 shrink-0">
              {formatDuration(playheadSec)} / {formatDuration(totalDurationSec)}
            </span>
          </div>
        </div>

        {/* Right: Clip Inspector, Video Filters & Output Settings */}
        <div className="flex w-full flex-col justify-between border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 lg:w-80 lg:border-t-0 lg:border-l overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800">
          <div className="p-4">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">Clip Inspector</h2>
            {!selectedClip ? (
              <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                Select a clip on the storyboard timeline below to adjust duration, motion, transition, or text overlay.
              </p>
            ) : (
              <div className="mt-3 space-y-4">
                <div>
                  <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {selectedClip.file.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 capitalize">
                    {selectedClip.mediaKind} clip
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                    <span>Clip Duration</span>
                    <div className="flex items-center gap-2">
                      {alignableCutTarget?.clip.id === selectedClip.id && (
                        <button
                          type="button"
                          onClick={handleAlignCutToPlayhead}
                          className="rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 whitespace-nowrap"
                        >
                          Snap to Playhead
                        </button>
                      )}
                      <span className="font-mono tabular-nums">
                        {selectedClip.durationSec.toFixed(1)}s
                      </span>
                    </div>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={
                      selectedClip.mediaKind === 'video'
                        ? Math.max(2, Math.min(30, selectedClip.sourceDurationSec))
                        : 15
                    }
                    step={0.1}
                    value={selectedClip.durationSec}
                    onChange={(e) => {
                      const rawDur = Number(e.target.value);
                      let nextDur = rawDur;
                      if (snapEnabled) {
                        const selectedIdx = clips.findIndex((c) => c.id === selectedClip.id);
                        const segStart =
                          selectedIdx >= 0 ? (clipSegments[selectedIdx]?.start ?? 0) : 0;
                        const maxDur =
                          selectedClip.mediaKind === 'video'
                            ? Math.max(2, Math.min(30, selectedClip.sourceDurationSec))
                            : 15;
                        const otherClips = clips
                          .map((c, idx) => ({
                            id: c.id,
                            durationSec: c.durationSec,
                            label: `#${idx + 1}`,
                          }))
                          .filter((c) => c.id !== selectedClip.id);
                        const match = findClipTrimSnapMatch({
                          clipStartSec: segStart,
                          rawDurationSec: rawDur,
                          minDurationSec: 1,
                          maxDurationSec: maxDur,
                          playheadSec,
                          otherClips,
                          extraMarkers: (waveformAnalysis?.peakMarkers ?? []).map((m) => ({
                            timeSec: m.timeSec,
                            label: `Peak ${formatDuration(m.timeSec)}`,
                          })),
                          toleranceSec: 0.2,
                        });
                        if (match) {
                          nextDur = Number(match.snappedDurationSec.toFixed(1));
                          showTemporarySnapGuide(
                            { timeSec: match.guideTimeSec, label: match.candidate.label },
                            1100
                          );
                        }
                      }
                      updateSelectedClip(
                        { durationSec: nextDur },
                        `Adjust duration (${selectedClip.file.name})`
                      );
                    }}
                    className="mt-1.5 w-full accent-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Motion Preset
                  </label>
                  <select
                    value={selectedClip.motion}
                    onChange={(e) =>
                      updateSelectedClip(
                        { motion: e.target.value as MotionPreset },
                        `Set motion preset (${selectedClip.file.name})`
                      )
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <option value="static">Static</option>
                    <option value="zoom-in">Slow Zoom In</option>
                    <option value="zoom-out">Slow Zoom Out</option>
                    <option value="pan-left">Pan Left</option>
                    <option value="pan-right">Pan Right</option>
                  </select>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Entry Transition
                    </label>
                    {clips.length > 1 && (
                      <button
                        type="button"
                        data-testid="apply-transition-all-btn"
                        onClick={() => {
                          const targetTx = selectedClip.transition;
                          const targetDur = clampTransitionDurationSec(
                            selectedClip.transitionDurationSec
                          );
                          const updates = clips.map((c) => ({
                            clipId: c.id,
                            previousPatch: {
                              transition: c.transition,
                              transitionDurationSec: c.transitionDurationSec,
                            },
                            nextPatch: {
                              transition: targetTx,
                              transitionDurationSec: targetDur,
                            },
                          }));
                          runTimelineCommand(
                            createBatchUpdateClipsCommand(
                              updates,
                              `Apply ${getTransitionMeta(targetTx).label} to all clips`
                            )
                          );
                          onNotify?.({
                            variant: 'success',
                            title: 'Transition applied to all clips',
                            description: `${getTransitionMeta(targetTx).label}${
                              targetTx !== 'cut' ? ` (${targetDur.toFixed(2)}s)` : ''
                            } across ${clips.length} clips.`,
                          });
                        }}
                        className="text-[10px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                      >
                        Apply to all
                      </button>
                    )}
                  </div>
                  <select
                    data-testid="clip-transition-select"
                    value={selectedClip.transition}
                    onChange={(e) =>
                      updateSelectedClip(
                        { transition: e.target.value as TransitionType },
                        `Set entry transition (${selectedClip.file.name})`
                      )
                    }
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <option value="cut">Hard Cut</option>
                    <optgroup label="Fades &amp; Dissolves">
                      {TRANSITION_OPTIONS.filter((o) => o.category === 'fade').map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Smooth Slides">
                      {TRANSITION_OPTIONS.filter((o) => o.category === 'slide').map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Curtain Wipes">
                      {TRANSITION_OPTIONS.filter((o) => o.category === 'wipe').map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                  {selectedClip.transition !== 'cut' && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-600 dark:text-slate-400">Duration</span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                          {clampTransitionDurationSec(
                            selectedClip.transitionDurationSec
                          ).toFixed(2)}s
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="clip-transition-duration-slider"
                        min={MIN_TRANSITION_DURATION_SEC}
                        max={MAX_TRANSITION_DURATION_SEC}
                        step={0.05}
                        value={
                          selectedClip.transitionDurationSec ??
                          DEFAULT_TRANSITION_DURATION_SEC
                        }
                        onChange={(e) =>
                          updateSelectedClip(
                            {
                              transitionDurationSec: clampTransitionDurationSec(
                                Number(e.target.value)
                              ),
                            },
                            `Set transition duration (${selectedClip.file.name})`
                          )
                        }
                        className="w-full accent-blue-600"
                      />
                    </div>
                  )}
                </div>

                {selectedClip.mediaKind === 'video' && (
                  <>
                    <div>
                      <div className="flex items-center justify-between text-xs">
                        <label className="font-medium text-slate-700 dark:text-slate-300">
                          Playback Speed
                        </label>
                        <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {(selectedClip.playbackRate ?? 1).toFixed(2).replace(/\.00$/, '')}×
                        </span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-6 gap-1">
                        {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => {
                          const active = Math.abs((selectedClip.playbackRate ?? 1) - rate) < 0.01;
                          return (
                            <button
                              key={rate}
                              type="button"
                              data-testid={`clip-speed-btn-${rate}`}
                              onClick={() =>
                                updateSelectedClip(
                                  { playbackRate: rate },
                                  `Set playback speed ${rate}× (${selectedClip.file.name})`
                                )
                              }
                              className={`rounded-md border py-1 font-mono text-[11px] font-medium tabular-nums transition-colors ${
                                active
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                              }`}
                            >
                              {rate}×
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
                      <div>
                        <p className="text-xs font-medium text-slate-700 dark:text-slate-200">Clip Audio</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedClip.muted ? 'Muted on timeline' : 'Active in timeline mix'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => toggleClipMute(selectedClip)}
                        className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          selectedClip.muted
                            ? 'border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50'
                            : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {selectedClip.muted ? (
                          <>
                            <VolumeX className="h-3.5 w-3.5" />
                            Muted
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5" />
                            Unmuted
                          </>
                        )}
                      </button>
                    </div>
                  </>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Title / Text Overlay
                  </label>
                  <input
                    type="text"
                    value={selectedClip.overlayText}
                    onChange={(e) =>
                      updateSelectedClip(
                        { overlayText: e.target.value },
                        `Edit overlay caption (${selectedClip.file.name})`
                      )
                    }
                    placeholder="Optional title caption..."
                    className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {selectedClip.overlayText.trim() && (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Overlay Placement
                      </label>
                      <select
                        value={selectedClip.overlayPosition}
                        onChange={(e) =>
                          updateSelectedClip(
                            {
                              overlayPosition: e.target.value as
                                | 'center'
                                | 'lower-third'
                                | 'top',
                            },
                            `Set overlay placement (${selectedClip.file.name})`
                          )
                        }
                        className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                      >
                        <option value="lower-third">Lower Third</option>
                        <option value="center">Center</option>
                        <option value="top">Top</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Overlay Style
                        </label>
                        <select
                          data-testid="clip-overlay-style-select"
                          value={selectedClip.overlayStyle ?? 'clean'}
                          onChange={(e) =>
                            updateSelectedClip(
                              {
                                overlayStyle: e.target.value as OverlayStylePreset,
                              },
                              `Set overlay style (${selectedClip.file.name})`
                            )
                          }
                          className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                        >
                          <option value="clean">Clean Scrim</option>
                          <option value="lower-third-card">Lower-Third Card</option>
                          <option value="headline">Bold Headline</option>
                          <option value="chapter-badge">Chapter Badge</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Animation
                        </label>
                        <select
                          data-testid="clip-overlay-animation-select"
                          value={selectedClip.overlayAnimation ?? 'none'}
                          onChange={(e) =>
                            updateSelectedClip(
                              {
                                overlayAnimation: e.target.value as OverlayAnimationPreset,
                              },
                              `Set overlay animation (${selectedClip.file.name})`
                            )
                          }
                          className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-200"
                        >
                          <option value="none">None</option>
                          <option value="fade">Fade In/Out</option>
                          <option value="slide-up">Slide Up</option>
                        </select>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Dedicated Video Filters Panel (Real-Time WebGL Shaders) */}
          <section
            aria-label="Video Filters"
            data-testid="video-filters-panel"
            className="p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                aria-expanded={!filtersPanelCollapsed}
                aria-label="Toggle Video Filters panel"
                onClick={() => setFiltersPanelCollapsed((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-left text-xs font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 whitespace-nowrap"
              >
                {filtersPanelCollapsed ? (
                  <ChevronRight className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5 text-slate-400 dark:text-slate-500" />
                )}
                <SlidersHorizontal className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                <span>Video Filters</span>
              </button>

              <span
                data-testid="video-filter-engine-label"
                className="font-mono text-[10px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
              >
                {filterEngine === 'webgpu'
                  ? 'WebGPU WGSL'
                  : filterEngine === 'webgl'
                    ? 'WebGL GLSL'
                    : '2D Fallback'}
              </span>
            </div>

            {!filtersPanelCollapsed && (
              <div className="mt-3">
                {!selectedClip ? (
                  <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-3 text-xs text-slate-500 dark:text-slate-400">
                    <p>
                      Select a clip on the timeline to apply real-time WebGL effects like Grayscale, Sepia, and Contrast.
                    </p>
                    {clips.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedClipId(clips[0].id)}
                        className="mt-2 inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                      >
                        Select Clip #1
                      </button>
                    )}
                  </div>
                ) : (
                  (() => {
                    const activeFilter = normalizeClipFilter(selectedClip);
                    const filterChanged = hasActiveClipFilter(activeFilter);
                    const filterSummary = formatClipFilterSummary(activeFilter);
                    const contrastPct = Math.round(activeFilter.contrast * 100);
                    const brightnessPct = Math.round(activeFilter.brightness * 100);
                    const brightnessLabel =
                      brightnessPct > 0 ? `+${brightnessPct}%` : `${brightnessPct}%`;
                    const selectedIdx = clips.findIndex((c) => c.id === selectedClip.id);
                    const selectedSeg =
                      selectedIdx >= 0 ? clipSegments[selectedIdx] : undefined;
                    const playheadOutsideClip =
                      Boolean(selectedSeg) &&
                      (playheadSec < selectedSeg!.start - 0.01 ||
                        playheadSec >= selectedSeg!.end - 0.01);
                    const allClipsMatchFilter = clips.every((c) =>
                      areClipFiltersEqual(normalizeClipFilter(c), activeFilter)
                    );

                    const presetSwatches: Record<VideoFilterPreset, string> = {
                      none: 'bg-gradient-to-br from-blue-500 via-emerald-400 to-amber-400',
                      grayscale: 'bg-gradient-to-br from-slate-900 via-slate-500 to-slate-200',
                      sepia: 'bg-gradient-to-br from-amber-900 via-amber-600 to-amber-200',
                      vintage: 'bg-gradient-to-br from-orange-700 via-amber-400 to-rose-200',
                      invert: 'bg-gradient-to-br from-cyan-400 via-fuchsia-500 to-slate-950',
                    };

                    return (
                      <div className="space-y-3">
                        {/* Target Clip & Utility Actions */}
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <div className="min-w-0 truncate text-slate-600 dark:text-slate-400">
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              #{selectedIdx + 1} {selectedClip.file.name}
                            </span>
                            <span> · {filterSummary || 'Original'}</span>
                          </div>
                          {playheadOutsideClip && selectedSeg && (
                            <button
                              type="button"
                              onClick={() => handleScrub(selectedSeg.start)}
                              disabled={isExporting}
                              className="shrink-0 font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                            >
                              Jump to clip
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            aria-pressed={bypassFiltersPreview}
                            disabled={!filterChanged || isExporting}
                            onClick={() => setBypassFiltersPreview((prev) => !prev)}
                            title="Temporarily bypass WebGL filters on the preview canvas to compare with the raw source frame"
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${
                              bypassFiltersPreview
                                ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700'
                            }`}
                          >
                            {bypassFiltersPreview ? (
                              <>
                                <EyeOff className="h-3 w-3" />
                                Bypassing FX
                              </>
                            ) : (
                              <>
                                <Eye className="h-3 w-3" />
                                Compare Raw
                              </>
                            )}
                          </button>

                          {filterChanged && (
                            <button
                              type="button"
                              disabled={isExporting}
                              onClick={() => {
                                setBypassFiltersPreview(false);
                                updateSelectedClip(
                                  { filterPreset: 'none', contrast: 1, brightness: 0 },
                                  `Reset filters (${selectedClip.file.name})`
                                );
                              }}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset
                            </button>
                          )}
                        </div>

                        {/* Color Presets */}
                        <div>
                          <span className="mb-1.5 block text-[11px] font-medium text-slate-600 dark:text-slate-400">
                            Color Shader Presets
                          </span>
                          <div
                            role="group"
                            aria-label="WebGL color filter preset"
                            className="grid grid-cols-3 gap-1.5"
                          >
                            {VIDEO_FILTER_PRESETS.map((preset) => {
                              const isCurrent = activeFilter.preset === preset.id;
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  aria-pressed={isCurrent}
                                  disabled={isExporting}
                                  onClick={() => {
                                    setBypassFiltersPreview(false);
                                    updateSelectedClip(
                                      { filterPreset: preset.id as VideoFilterPreset },
                                      `Set ${preset.label} filter (${selectedClip.file.name})`
                                    );
                                  }}
                                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 whitespace-nowrap ${
                                    isCurrent
                                      ? 'border-blue-600 dark:border-blue-500 bg-blue-50 dark:bg-blue-950/60 font-semibold text-blue-700 dark:text-blue-300'
                                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  <span
                                    aria-hidden="true"
                                    className={`h-2.5 w-2.5 shrink-0 rounded-xs border border-black/15 dark:border-white/20 ${presetSwatches[preset.id]}`}
                                  />
                                  <span className="truncate">{preset.label}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Contrast Slider */}
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300">
                            <label htmlFor="clip-contrast-slider">Contrast</label>
                            <span
                              data-testid="clip-contrast-value"
                              className="font-mono tabular-nums text-slate-600 dark:text-slate-400"
                            >
                              {contrastPct}%
                            </span>
                          </div>
                          <input
                            id="clip-contrast-slider"
                            type="range"
                            min={0.5}
                            max={2.0}
                            step={0.05}
                            disabled={isExporting}
                            value={activeFilter.contrast}
                            aria-label="Clip contrast"
                            onChange={(e) => {
                              setBypassFiltersPreview(false);
                              const nextContrast = clampFilterContrast(
                                Number(e.target.value)
                              );
                              updateSelectedClip(
                                { contrast: nextContrast },
                                `Adjust contrast (${selectedClip.file.name})`
                              );
                            }}
                            className="mt-1 w-full accent-blue-600"
                          />
                        </div>

                        {/* Brightness Slider */}
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300">
                            <label htmlFor="clip-brightness-slider">Brightness</label>
                            <span
                              data-testid="clip-brightness-value"
                              className="font-mono tabular-nums text-slate-600 dark:text-slate-400"
                            >
                              {brightnessLabel}
                            </span>
                          </div>
                          <input
                            id="clip-brightness-slider"
                            type="range"
                            min={-0.3}
                            max={0.3}
                            step={0.05}
                            disabled={isExporting}
                            value={activeFilter.brightness}
                            aria-label="Clip brightness"
                            onChange={(e) => {
                              setBypassFiltersPreview(false);
                              const nextBrightness = clampFilterBrightness(
                                Number(e.target.value)
                              );
                              updateSelectedClip(
                                { brightness: nextBrightness },
                                `Adjust brightness (${selectedClip.file.name})`
                              );
                            }}
                            className="mt-1 w-full accent-blue-600"
                          />
                        </div>

                        {clips.length > 1 && (
                          <button
                            type="button"
                            disabled={isExporting || allClipsMatchFilter}
                            onClick={handleApplyFiltersToAllClips}
                            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
                          >
                            Apply to All Clips ({clips.length})
                          </button>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
            )}
          </section>

          {/* Output Settings, Render Profiles & Presets Panel */}
          <div className="bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3">
            <div>
              <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">Output Panel</h2>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Save custom Render Profiles or choose a preset before exporting.
              </p>
            </div>

            {/* Saved Render Profiles */}
            <div className="space-y-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="render-profile-select"
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-200"
                >
                  <Bookmark className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                  Render Profiles
                </label>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => {
                    setProfileNameDraft(activeSavedProfile?.name || '');
                    setShowSaveProfileForm((prev) => !prev);
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 disabled:opacity-50"
                >
                  <Save className="h-3 w-3" />
                  Save Profile
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  id="render-profile-select"
                  aria-label="Render Profiles"
                  value={activeProfileId}
                  disabled={isExporting}
                  onChange={(e) => handleSelectRenderProfile(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:bg-white dark:focus:bg-slate-900 focus:outline-none disabled:opacity-50"
                >
                  <option value="">
                    {renderProfiles.length === 0
                      ? 'No saved profiles yet'
                      : 'Custom / Preset'}
                  </option>
                  {renderProfiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name} ({profile.width}×{profile.height} ·{' '}
                      {profile.bitrateMbps}M · {RENDER_CODECS[profile.codec].shortLabel})
                    </option>
                  ))}
                </select>
                {activeSavedProfile && (
                  <button
                    type="button"
                    onClick={handleDeleteActiveProfile}
                    disabled={isExporting}
                    aria-label="Delete render profile"
                    title="Delete selected render profile"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:border-red-200 dark:hover:border-red-800 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>

              {showSaveProfileForm && (
                <form
                  onSubmit={handleSaveRenderProfile}
                  className="mt-2 space-y-2 border-t border-slate-100 dark:border-slate-700 pt-2"
                >
                  <input
                    type="text"
                    value={profileNameDraft}
                    onChange={(e) => setProfileNameDraft(e.target.value)}
                    placeholder="e.g. YouTube 1080p60"
                    aria-label="Render profile name"
                    maxLength={48}
                    autoFocus
                    className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:outline-none"
                  />
                  <div className="flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSaveProfileForm(false);
                        setProfileNameDraft('');
                      }}
                      className="rounded-md px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={!profileNameDraft.trim()}
                      className="rounded-md bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      Confirm Save
                    </button>
                  </div>
                </form>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="render-preset-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Render Presets
                </label>
                {onOpenSettings && (
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={onOpenSettings}
                    data-testid="manage-presets-settings-btn"
                    className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-50 whitespace-nowrap"
                  >
                    Manage in Settings
                  </button>
                )}
              </div>
              <select
                id="render-preset-select"
                value={activeSavedProfile ? `custom:${activeSavedProfile.id}` : renderPreset}
                disabled={isExporting}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith('custom:')) {
                    handleSelectRenderProfile(val.slice('custom:'.length));
                  } else {
                    handleRenderPresetChange(val as RenderPresetId);
                  }
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:outline-none disabled:opacity-50"
              >
                <optgroup label="Built-in Presets">
                  {(Object.values(RENDER_PRESETS) as RenderPresetConfig[]).map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label} ({preset.bitrateLabel} · {preset.fps} fps)
                    </option>
                  ))}
                </optgroup>
                {renderProfiles.length > 0 && (
                  <optgroup label="Custom Presets">
                    {renderProfiles.map((profile) => (
                      <option key={profile.id} value={`custom:${profile.id}`}>
                        {profile.name}
                        {profile.isDefault ? ' [Default]' : ''} ({profile.width}×
                        {profile.height} · {profile.bitrateMbps} Mbps · {profile.fps} fps)
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {activeSavedProfile
                  ? `Custom preset · ${formatRenderProfileSummary(activeSavedProfile)}`
                  : activePreset.description}
              </p>
            </div>

            {/* Custom Resolution, Bitrate, FPS, Codec Controls */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="export-width-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Width (px)
                </label>
                <input
                  id="export-width-input"
                  aria-label="Export width"
                  type="number"
                  min={160}
                  max={3840}
                  step={2}
                  disabled={isExporting}
                  value={customWidth}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setCustomWidth(val);
                      setActiveProfileId('');
                    }
                  }}
                  onBlur={() => setCustomWidth(clampDimension(customWidth, 1280))}
                  className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                />
              </div>
              <div>
                <label
                  htmlFor="export-height-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Height (px)
                </label>
                <input
                  id="export-height-input"
                  aria-label="Export height"
                  type="number"
                  min={160}
                  max={3840}
                  step={2}
                  disabled={isExporting}
                  value={customHeight}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setCustomHeight(val);
                      setActiveProfileId('');
                    }
                  }}
                  onBlur={() => setCustomHeight(clampDimension(customHeight, 720))}
                  className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                />
              </div>
              <div>
                <label
                  htmlFor="export-bitrate-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Bitrate (Mbps)
                </label>
                <input
                  id="export-bitrate-input"
                  aria-label="Target bitrate Mbps"
                  type="number"
                  min={0.25}
                  max={50}
                  step={0.25}
                  disabled={isExporting}
                  value={bitrateMbps}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setBitrateMbps(val);
                      setActiveProfileId('');
                    }
                  }}
                  onBlur={() => setBitrateMbps(clampBitrateMbps(bitrateMbps, 4))}
                  className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                />
              </div>
              <div>
                <label
                  htmlFor="export-fps-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Frame Rate (fps)
                </label>
                <input
                  id="export-fps-input"
                  aria-label="Frame rate fps"
                  type="number"
                  min={12}
                  max={60}
                  step={1}
                  disabled={isExporting}
                  value={fps}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      setFps(val);
                      setActiveProfileId('');
                    }
                  }}
                  onBlur={() => setFps(clampFps(fps, 30))}
                  className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="export-format-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Export Format
                </label>
                <select
                  id="export-format-select"
                  aria-label="Export format"
                  value={exportFormat}
                  disabled={isExporting}
                  onChange={(e) => {
                    setExportFormat(e.target.value as 'webm' | 'mp4');
                    setActiveProfileId('');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                >
                  <option value="webm">.webm (VP9/VP8)</option>
                  <option value="mp4">.mp4 (H.264)</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="export-codec-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Video Codec
                </label>
                <select
                  id="export-codec-select"
                  aria-label="Video codec"
                  value={codec}
                  disabled={isExporting || exportFormat === 'mp4'}
                  title={
                    exportFormat === 'mp4'
                      ? 'Native WebCodecs H.264 (AVC) is automatically selected for .mp4 exports'
                      : undefined
                  }
                  onChange={(e) => {
                    setCodec(e.target.value as RenderCodecId);
                    setActiveProfileId('');
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:outline-none disabled:opacity-50"
                >
                  {(Object.values(RENDER_CODECS) as Array<(typeof RENDER_CODECS)[RenderCodecId]>).map(
                    (c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    )
                  )}
                </select>
              </div>
            </div>

            {exportFormat === 'mp4' && (
              <p
                data-testid="mp4-acceleration-note"
                className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 px-2.5 py-1.5 text-[11px] leading-snug text-slate-600 dark:text-slate-300"
              >
                {mp4SupportInfo.checked && !mp4SupportInfo.supported
                  ? 'H.264 WebCodecs unavailable in this browser — switch to .webm to export.'
                  : `WebCodecs H.264${mp4SupportInfo.aacSupported ? ' + AAC' : ''} (.mp4) · ${hardwareAccelerationEnabled ? 'HW Accel' : 'Software'} · Premiere Pro, iOS & social ready`}
              </p>
            )}

            <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-800 pt-2.5 text-xs">
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Resolution</span>
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {outputDimensions.width}×{outputDimensions.height}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Target Bitrate</span>
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {safeBitrateMbps} Mbps · {safeFps} fps · {exportFormat === 'mp4' ? 'H.264' : activeCodecInfo.shortLabel}
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-600 dark:text-slate-400">
                <span>Est. File Size</span>
                <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                  {totalDurationSec > 0
                    ? `~${formatBytes(
                        estimateExportBytesForBitrate(totalDurationSec, bitrateBps)
                      )}`
                    : '—'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                data-testid="video-studio-sidebar-preview-export-btn"
                onClick={handleOpenPreviewExport}
                disabled={clips.length === 0 || (!hasBackgroundQueue && isExporting)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                {previewExportState.status === 'generating' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                ) : (
                  <Eye className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                )}
                Preview Export ({previewProxyConfig.dimensionsLabel})
              </button>

              <p className="text-center font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                Proxy {previewProxyConfig.dimensionsLabel} · {previewProxyConfig.fps} fps
                {totalDurationSec > 0
                  ? ` · ~${formatBytes(previewProxyConfig.estimatedBytes)}`
                  : ''}
              </p>

              <button
                type="button"
                data-testid="video-studio-sidebar-export-btn"
                onClick={handleExportVideo}
                disabled={clips.length === 0 || (!hasBackgroundQueue && isExporting)}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
              >
              {effectiveActiveExport ? (
                hasBackgroundQueue ? (
                  <>
                    <Plus className="h-3.5 w-3.5" />
                    Queue {activeExportLabel} (.{exportFormat})
                  </>
                ) : (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Rendering {exportProgress}%
                  </>
                )
              ) : (
                <>
                  <Film className="h-3.5 w-3.5" />
                  Export {activeExportLabel} (.{exportFormat})
                </>
              )}
              </button>
            </div>

            {effectiveActiveExport && (
              <VideoRenderProgressBar
                compact
                progress={effectiveProgress}
                remainingSeconds={effectiveRemainingSec}
                stage={effectiveStage}
                presetLabel={effectivePresetLabel}
                dimensions={effectiveDimensions}
                exportFormat={effectiveExportFormat}
                renderedSec={effectiveRenderedSec}
                totalDurationSec={effectiveTotalDurationSec}
                renderedFrames={effectiveRenderedFrames}
                totalFrames={effectiveTotalFrames}
                fps={effectiveFps}
                preparedClips={effectivePreparedClips}
                totalClips={effectiveTotalClips}
              />
            )}
          </div>
        </div>
      </div>

      {/* Bottom Storyboard Timeline */}
      <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-6 py-3">
        {phase2Tools.pinnedReview && (
          <div
            data-testid="timeline-pinned-review-strip"
            className="mb-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50/80 dark:bg-violet-950/40 px-3 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="inline-flex items-center gap-1 font-bold text-violet-800 dark:text-violet-300 shrink-0">
                <Pin className="h-3.5 w-3.5" />
                Client Review Pins ({phase2Tools.pinnedReview.reviewTitle}):
              </span>
              {phase2Tools.pinnedReview.comments.length === 0 ? (
                <span className="text-violet-700/80 dark:text-violet-300/80 text-[11px]">
                  No comments yet — share your review link to collect timecoded feedback.
                </span>
              ) : (
                phase2Tools.pinnedReview.comments.slice(0, 8).map((cmt) => (
                  <button
                    key={cmt.id}
                    type="button"
                    onClick={() =>
                      setPlayheadSec(
                        Math.min(Math.max(0, cmt.timecodeSec), Math.max(0, totalDurationSec))
                      )
                    }
                    title={`${cmt.authorName}: ${cmt.text}`}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                      cmt.resolved
                        ? 'border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/60 text-slate-500 line-through'
                        : 'border-violet-300 dark:border-violet-700 bg-white dark:bg-slate-900 text-violet-800 dark:text-violet-200 hover:bg-violet-100'
                    }`}
                  >
                    <span className="font-mono font-bold">
                      {formatReviewTimecode(cmt.timecodeSec)}
                    </span>
                    <span className="max-w-[140px] truncate">{cmt.text}</span>
                  </button>
                ))
              )}
            </div>
            <button
              type="button"
              onClick={phase2Tools.clearPinnedReview}
              className="text-[11px] font-semibold text-violet-700 dark:text-violet-300 hover:underline shrink-0"
            >
              Unpin
            </button>
          </div>
        )}
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
              Storyboard Timeline ({clips.length} clip{clips.length === 1 ? '' : 's'})
            </span>
            {clips.length > 0 && (
              <button
                type="button"
                onClick={handleClearTimeline}
                disabled={isExporting}
                title="Clear all clips from timeline (undoable)"
                className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-40 whitespace-nowrap"
              >
                Clear
              </button>
            )}
            {(autosaveStatus !== 'idle' || clips.length > 0 || Boolean(bgAudioFileId)) && (
              <div className="inline-flex items-center gap-2 border-l border-slate-200 dark:border-slate-800 pl-3">
                <span
                  data-testid="studio-autosave-status"
                  data-autosave-state={autosaveStatus}
                  role="status"
                  aria-live="polite"
                  className={`font-mono text-[11px] tabular-nums whitespace-nowrap ${
                    autosaveStatus === 'error'
                      ? 'text-red-600 dark:text-red-400'
                      : autosaveStatus === 'restored'
                        ? 'text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {autosaveStatus === 'saving'
                    ? 'Saving draft…'
                    : autosaveStatus === 'dirty'
                      ? 'Unsaved edits'
                      : autosaveStatus === 'error'
                        ? 'Auto-save unavailable'
                        : autosaveStatus === 'restored' && lastAutosavedAt
                          ? `Draft restored · ${formatAutosaveTimestamp(lastAutosavedAt)}`
                          : lastAutosavedAt
                            ? `Auto-saved ${formatAutosaveTimestamp(lastAutosavedAt)}`
                            : 'Auto-save ready'}
                </span>
                {(clips.length > 0 || Boolean(bgAudioFileId)) && (
                  <button
                    type="button"
                    onClick={() => void flushAutosave({ force: true })}
                    disabled={isExporting || autosaveStatus === 'saving'}
                    aria-label="Save timeline draft now"
                    title="Save current timeline project to IndexedDB now"
                    className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <Save className="h-3 w-3" />
                    Save
                  </button>
                )}
              </div>
            )}
            {lastUndoCommand && (
              <span className="rounded bg-slate-200/70 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                Last action: {lastUndoCommand.label}
              </span>
            )}
            {activeSnapGuide && (
              <span
                data-testid="timeline-snap-badge"
                className="inline-flex items-center gap-1 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-300 whitespace-nowrap"
              >
                <Magnet className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                Snapped: {activeSnapGuide.label} ({formatDuration(activeSnapGuide.timeSec)})
                {activeSnapGuides.length > 1 && (
                  <span className="ml-0.5 rounded bg-amber-200/80 dark:bg-amber-800/80 px-1 text-[9px] font-bold">
                    +{activeSnapGuides.length - 1}
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <TimelineSnapControls
              settings={snapSettings}
              onToggleEnabled={toggleTimelineSnap}
              onUpdateSettings={updateTimelineSnapSettings}
              onAddMarkerAtPlayhead={() => addCustomMarkerAt(playheadSec)}
              markerCount={customMarkers.length}
              canAddMarker={totalDurationSec > 0 && !isExporting}
            />

            <TimelineZoomSlider
              zoomPercent={timelineZoom}
              disabled={isExporting}
              onChange={applyTimelineZoom}
            />

            <span className="font-mono text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
              Total Duration: {formatDuration(totalDurationSec)} · Drag cards to reorder
            </span>
          </div>
        </div>

        {(waveformLoading || waveformAnalysis || (bgAudioFileId && waveformUnavailable)) && (
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                <Music className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                Audio Waveform
              </span>
              {waveformSourceLabel && (
                <span className="max-w-[240px] truncate rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-medium text-slate-600 dark:text-slate-300">
                  {waveformSourceLabel}
                </span>
              )}
              {waveformAnalysis && (
                <>
                  <span
                    className={`rounded px-1.5 py-0.5 font-mono font-medium tabular-nums ${
                      waveformAnalysis.peakBucketCount > 0
                        ? 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {waveformAnalysis.peakBucketCount} peak
                    {waveformAnalysis.peakBucketCount === 1 ? '' : 's'}
                  </span>
                  <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {waveformAnalysis.silentPercent}% silence
                  </span>
                </>
              )}
              {bgAudioMeter && (
                <div
                  data-testid="bg-audio-meter"
                  className="inline-flex items-center gap-2 rounded bg-slate-900 px-2 py-0.5 text-[10px] text-slate-200"
                >
                  <span className="font-mono font-semibold text-slate-400">BG L/R</span>
                  <div className="flex flex-col gap-0.5 w-14">
                    {(['L', 'R'] as const).map((ch) => {
                      const val =
                        ch === 'L' ? bgAudioMeter.leftPeak : bgAudioMeter.rightPeak;
                      const hold =
                        ch === 'L'
                          ? (peakHoldMap.__bg_audio__?.left ?? val)
                          : (peakHoldMap.__bg_audio__?.right ?? val);
                      const pct = Math.round(val * 100);
                      const holdPct = Math.min(99, Math.round(hold * 100));
                      const barColor =
                        val >= 0.95
                          ? 'bg-red-500'
                          : val >= 0.8
                            ? 'bg-amber-400'
                            : 'bg-emerald-500';
                      return (
                        <div key={ch} className="flex items-center gap-1">
                          <span className="font-mono text-[8px] font-bold text-slate-400">
                            {ch}
                          </span>
                          <div
                            role="meter"
                            aria-label={`Background audio ${ch === 'L' ? 'left' : 'right'} channel peak`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={pct}
                            aria-valuetext={`${ch === 'L' ? bgAudioMeter.leftDb : bgAudioMeter.rightDb} dBFS`}
                            className="relative h-1.5 flex-1 overflow-hidden rounded-xs bg-slate-800"
                          >
                            <div
                              style={{ width: `${pct}%` }}
                              className={`h-full transition-[width] duration-75 ${barColor}`}
                            />
                            {hold > 0.02 && (
                              <span
                                style={{ left: `calc(${holdPct}% - 1px)` }}
                                className="absolute top-0 bottom-0 w-0.5 bg-white/90"
                              />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      bgAudioMeter.isClipping ? 'text-red-400' : 'text-slate-300'
                    }`}
                  >
                    {bgAudioMeter.isClipping
                      ? 'CLIP'
                      : Math.max(bgAudioMeter.leftDb, bgAudioMeter.rightDb) <= -60
                        ? '-∞ dB'
                        : `${Math.max(bgAudioMeter.leftDb, bgAudioMeter.rightDb).toFixed(1)} dB`}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
              {waveformAnalysis &&
                totalDurationSec > 0 &&
                waveformAnalysis.peakMarkers.slice(0, 3).map((marker, i) => (
                  <button
                    key={`peak-${marker.timeSec}-${i}`}
                    type="button"
                    onClick={() => handleScrub(marker.timeSec)}
                    title={`Jump playhead to volume peak (${formatDuration(marker.timeSec)})`}
                    className="rounded border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-1.5 py-0.5 font-mono tabular-nums text-amber-800 dark:text-amber-300 hover:border-amber-400 dark:hover:border-amber-600 hover:bg-amber-100 dark:hover:bg-amber-900/50 whitespace-nowrap"
                  >
                    Peak {formatDuration(marker.timeSec)}
                  </button>
                ))}
              {waveformAnalysis &&
                totalDurationSec > 0 &&
                waveformAnalysis.silenceSegments.slice(0, 3).map((seg, i) => (
                  <button
                    key={`${seg.startSec}-${seg.endSec}-${i}`}
                    type="button"
                    onClick={() => handleScrub(seg.startSec)}
                    title={`Jump playhead to silent gap (${formatDuration(seg.startSec)}–${formatDuration(seg.endSec)})`}
                    className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-1.5 py-0.5 font-mono tabular-nums text-slate-600 dark:text-slate-300 hover:border-blue-300 dark:hover:border-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/50 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
                  >
                    Gap {formatDuration(seg.startSec)}–{formatDuration(seg.endSec)}
                  </button>
                ))}
              {totalDurationSec > 0 && (
                <button
                  type="button"
                  disabled={!alignableCutTarget || isExporting}
                  onClick={handleAlignCutToPlayhead}
                  title={
                    alignableCutTarget
                      ? `Snap "${alignableCutTarget.clip.file.name}" cut boundary to playhead (${alignableCutTarget.nextDuration}s)`
                      : 'Scrub inside a clip (at least 0.5s from its start) to align its cut boundary'
                  }
                  className="inline-flex items-center gap-1 rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-1.5 py-0.5 font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-40 whitespace-nowrap"
                >
                  <Scissors className="h-2.5 w-2.5" />
                  Align Cut
                </button>
              )}
              {waveformAnalysis &&
                waveformAnalysis.silenceSegments.length > 0 &&
                totalDurationSec > 0 && (
                  <button
                    type="button"
                    data-testid="video-studio-auto-trim-silence-btn"
                    disabled={isExporting}
                    onClick={handleAutoTrimSilence}
                    title="Smart Cut: automatically trim leading and trailing silence from the selected clip (or all clips)"
                    className="inline-flex items-center gap-1 rounded border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-1.5 py-0.5 font-medium text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 disabled:opacity-40 whitespace-nowrap"
                  >
                    <Sparkles className="h-2.5 w-2.5" />
                    Smart Cut Silence
                  </button>
                )}
              <span className="inline-flex items-center gap-1 pl-1 whitespace-nowrap">
                <span className="inline-block h-2 w-2 rounded-xs bg-amber-600 dark:bg-amber-400" />
                Peak ≥82%
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block h-2 w-2 rounded-xs bg-blue-600 dark:bg-blue-400" />
                Signal
              </span>
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <span className="inline-block h-2 w-2 rounded-xs bg-slate-300 dark:bg-slate-600" />
                Silence
              </span>
            </div>
          </div>
        )}

        <div
          ref={timelineScrollRef}
          onWheel={(e) => {
            if ((e.ctrlKey || e.metaKey) && !isExporting && Math.abs(e.deltaY) > 0) {
              e.preventDefault();
              applyTimelineZoom(timelineZoom + (e.deltaY < 0 ? 25 : -25));
            }
          }}
          className="overflow-x-auto pb-1"
        >
          {clips.length === 0 && !waveformLoading && !waveformAnalysis && !(bgAudioFileId && waveformUnavailable) ? (
            <div className="flex h-20 w-full items-center justify-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
              Click + on any image or video in the Media Bank Bin to build your storyboard.
            </div>
          ) : (
            <div
              ref={timelineZoomTrackRef}
              data-testid="timeline-zoom-track"
              style={{ width: `${timelineZoom}%` }}
              className="relative flex flex-col gap-2"
            >
              {/* Full-Height Multi-Track Magnetic Alignment Guides & Persistent Cut Hairlines */}
              <TimelineAlignmentGuides
                totalDurationSec={totalDurationSec}
                activeGuides={activeSnapGuides}
                cutTimesSec={cutBoundaryTimesSec}
                markerTimesSec={customMarkerTimesSec}
                showPersistentGuides={snapSettings.showAlignmentGuides}
              />

              {/* Synchronized Time Ruler (double-click to drop a magnetic alignment marker) */}
              {totalDurationSec > 0 && (
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Timeline ruler"
                  aria-valuemin={0}
                  aria-valuemax={Number(totalDurationSec.toFixed(1))}
                  aria-valuenow={Number(playheadSec.toFixed(1))}
                  onDoubleClick={(e) => {
                    if (isExporting || totalDurationSec <= 0) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    if (rect.width <= 0) return;
                    const ratio = Math.max(
                      0,
                      Math.min(1, (e.clientX - rect.left) / rect.width)
                    );
                    addCustomMarkerAt(ratio * totalDurationSec);
                  }}
                  onPointerDown={(e) => {
                    isScrubbingRulerRef.current = true;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    scrubTimelineFromPointer(e);
                  }}
                  onPointerMove={(e) => {
                    if (isScrubbingRulerRef.current) {
                      scrubTimelineFromPointer(e);
                    }
                  }}
                  onPointerUp={(e) => {
                    isScrubbingRulerRef.current = false;
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                  }}
                  onPointerCancel={() => {
                    isScrubbingRulerRef.current = false;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      handleScrub(Math.max(0, playheadSec - 0.2));
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      handleScrub(Math.min(totalDurationSec, playheadSec + 0.2));
                    }
                  }}
                  title="Drag to scrub with magnetic snapping · Double-click to pin an alignment marker"
                  className="relative h-6 w-full cursor-ew-resize select-none rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 touch-none"
                >
                  {timelineRuler.ticks.map((tick) => (
                    <div
                      key={`tick-${tick.timeSec}`}
                      style={{ left: `${tick.percent}%` }}
                      className="pointer-events-none absolute top-0 bottom-0 flex flex-col items-start"
                    >
                      <span
                        className={`block w-px ${
                          tick.isMajor ? 'h-2.5 bg-slate-400 dark:bg-slate-500' : 'h-1.5 bg-slate-300 dark:bg-slate-700'
                        }`}
                      />
                      {tick.isMajor && tick.percent <= 96 && (
                        <span className="ml-1 font-mono text-[10px] leading-none tabular-nums text-slate-500 dark:text-slate-400">
                          {tick.timeSec.toFixed(timelineRuler.stepSec < 1 ? 1 : 0)}s
                        </span>
                      )}
                    </div>
                  ))}
                  {snapEnabled &&
                    clipSegments.length > 1 &&
                    clipSegments.slice(0, -1).map((seg, cutIdx) => (
                      <div
                        key={`snap-cut-${seg.clip.id}-${cutIdx}`}
                        data-testid="timeline-ruler-snap-marker"
                        aria-hidden="true"
                        style={{
                          left: `${Math.max(
                            0,
                            Math.min(100, (seg.end / totalDurationSec) * 100)
                          )}%`,
                        }}
                        className="pointer-events-none absolute bottom-0 h-1.5 w-1 -translate-x-1/2 rounded-t-xs bg-amber-500/75"
                      />
                    ))}
                  {/* User-pinned custom magnetic alignment markers */}
                  {customMarkers.map((marker) => {
                    const pct = Math.max(
                      0,
                      Math.min(100, (marker.timeSec / totalDurationSec) * 100)
                    );
                    return (
                      <div
                        key={marker.id}
                        data-testid="timeline-custom-marker"
                        style={{ left: `${pct}%` }}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleScrub(marker.timeSec);
                          showTemporarySnapGuide(
                            {
                              timeSec: marker.timeSec,
                              label: marker.label,
                              kind: 'chapter-marker',
                            },
                            900
                          );
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          removeCustomMarker(marker.id);
                        }}
                        title={`${marker.label} (${formatDuration(marker.timeSec)}) · Click to jump · Right-click to remove`}
                        className="group absolute top-0 bottom-0 z-10 -translate-x-1/2 flex flex-col items-center cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-0.5 rounded-b bg-rose-500 px-1 py-0.2 text-[8px] font-bold text-white shadow-xs group-hover:bg-rose-600">
                          <Flag className="h-2 w-2" />
                          {marker.label}
                          <button
                            type="button"
                            aria-label={`Remove marker ${marker.label}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCustomMarker(marker.id);
                            }}
                            className="hidden group-hover:inline-flex items-center justify-center rounded hover:bg-rose-700"
                          >
                            <X className="h-2 w-2" />
                          </button>
                        </span>
                      </div>
                    );
                  })}
                  <div
                    style={{
                      left: `${Math.max(
                        0,
                        Math.min(100, (playheadSec / totalDurationSec) * 100)
                      )}%`,
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 -translate-x-1/2"
                  >
                    <div className="h-2 w-2 rotate-45 bg-blue-700 dark:bg-blue-400" />
                  </div>
                </div>
              )}

              {/* Live Multi-User Collaborator Presence Cursors Strip */}
              {clips.length > 0 && totalDurationSec > 0 && liveCollabMembers.length > 0 && (
                <div
                  data-testid="timeline-collab-presence-strip"
                  className="relative h-6 w-full rounded border border-violet-200 dark:border-violet-800/70 bg-violet-50/70 dark:bg-violet-950/30 overflow-hidden"
                >
                  <span className="pointer-events-none absolute left-1.5 top-1 z-10 inline-flex items-center gap-1 font-mono text-[9px] font-bold uppercase tracking-wider text-violet-700 dark:text-violet-300">
                    <Users className="h-2.5 w-2.5" />
                    Live ({liveCollabMembers.length})
                  </span>
                  {liveCollabMembers.map((member) => {
                    const pct =
                      typeof member.cursorXPct === 'number'
                        ? member.cursorXPct
                        : Math.max(0, Math.min(100, (member.playheadSec / totalDurationSec) * 100));
                    return (
                      <button
                        key={member.clientId}
                        type="button"
                        onClick={() => setPlayheadSec(member.playheadSec)}
                        style={{ left: `${pct}%`, backgroundColor: member.color }}
                        title={`${member.displayName} @ ${formatReviewTimecode(member.playheadSec)}`}
                        className="absolute top-0.5 bottom-0.5 -translate-x-1/2 rounded px-1.5 text-[9px] font-bold text-white shadow-xs whitespace-nowrap"
                      >
                        {member.displayName.slice(0, 12)}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* V2 PiP / Chroma-Key Overlay Track Lane */}
              {clips.length > 0 && totalDurationSec > 0 && v2Overlays.length > 0 && (
                <div
                  data-testid="timeline-track-v2"
                  className="relative h-8 w-full rounded border border-amber-200/90 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/30"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1.5 -top-2 z-20 inline-flex items-center gap-0.5 rounded bg-amber-100 dark:bg-amber-950 px-1 py-0 font-mono text-[8px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700 shadow-2xs"
                  >
                    <Layers className="h-2 w-2" />
                    V2 PiP
                  </span>
                  {v2Overlays.map((ov) => {
                    const leftPct = Math.max(0, Math.min(100, (ov.startSec / totalDurationSec) * 100));
                    const widthPct = Math.max(
                      2,
                      Math.min(100 - leftPct, (ov.durationSec / totalDurationSec) * 100)
                    );
                    return (
                      <button
                        key={ov.id}
                        type="button"
                        onClick={() => {
                          setProSuiteTab('v2-pip');
                          setShowProSuiteModal(true);
                        }}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        className="absolute top-1 bottom-1 truncate rounded bg-amber-500/85 px-1.5 text-left text-[10px] font-semibold text-slate-950 hover:bg-amber-400"
                        title={`Edit V2 Overlay: ${ov.file.name}`}
                      >
                        {ov.chromaKey.enabled ? 'Chroma · ' : 'PiP · '}
                        {ov.file.name}
                      </button>
                    );
                  })}
                </div>
              )}

              {/* T1 Multi-Track Timed Titles & Overlays Lane (Magnetically Aligned with V1 & A1) */}
              {clips.length > 0 && totalDurationSec > 0 && (
                <div
                  data-testid="timeline-track-t1"
                  className="relative h-8 w-full rounded border border-slate-200/90 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/80"
                >
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1.5 -top-2 z-20 inline-flex items-center gap-0.5 rounded bg-fuchsia-100 dark:bg-fuchsia-950 px-1 py-0 font-mono text-[8px] font-bold uppercase tracking-wider text-fuchsia-700 dark:text-fuchsia-300 border border-fuchsia-200 dark:border-fuchsia-800 shadow-2xs"
                  >
                    <Type className="h-2 w-2" />
                    T1
                  </span>

                  {/* Continuous Playhead Line across T1 */}
                  <div
                    aria-hidden="true"
                    style={{
                      left: `${Math.max(
                        0,
                        Math.min(100, (playheadSec / totalDurationSec) * 100)
                      )}%`,
                    }}
                    className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 -translate-x-1/2 bg-blue-600/75 dark:bg-blue-400/80"
                  />

                  {clipSegments.map((seg, idx) => {
                    const clip = seg.clip;
                    const hasText = Boolean(clip.overlayText.trim());
                    const isSelected = clip.id === selectedClipId;
                    const isDraggingThis = overlayDragPreview?.clipId === clip.id;

                    if (!hasText) {
                      const sliceLeftPct = (seg.start / totalDurationSec) * 100;
                      const sliceWidthPct = (clip.durationSec / totalDurationSec) * 100;
                      return (
                        <div
                          key={`t1-empty-${clip.id}`}
                          style={{
                            left: `${sliceLeftPct}%`,
                            width: `${sliceWidthPct}%`,
                          }}
                          className="group absolute top-0 bottom-0 flex items-center justify-center border-r border-dashed border-slate-200/70 dark:border-slate-800/70"
                        >
                          <button
                            type="button"
                            disabled={isExporting}
                            onClick={(e) => {
                              e.stopPropagation();
                              const defaultDur = Number(
                                Math.min(2.5, Math.max(0.5, clip.durationSec)).toFixed(2)
                              );
                              setSelectedClipId(clip.id);
                              runTimelineCommand(
                                createUpdateClipCommand(
                                  clip.id,
                                  {
                                    overlayText: clip.overlayText,
                                    overlayStartOffsetSec: clip.overlayStartOffsetSec,
                                    overlayDurationSec: clip.overlayDurationSec,
                                  },
                                  {
                                    overlayText: `Title #${idx + 1}`,
                                    overlayStartOffsetSec: 0,
                                    overlayDurationSec: defaultDur,
                                  },
                                  `Add timed title cue (#${idx + 1})`
                                )
                              );
                            }}
                            title={`Add a draggable magnetic T1 title cue on clip #${idx + 1}`}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9px] font-medium text-fuchsia-700 dark:text-fuchsia-300 bg-fuchsia-50/90 dark:bg-fuchsia-950/70 border border-fuchsia-200 dark:border-fuchsia-800 hover:bg-fuchsia-100 dark:hover:bg-fuchsia-900/70 transition-opacity whitespace-nowrap"
                          >
                            <Plus className="h-2.5 w-2.5" />
                            Title Cue
                          </button>
                        </div>
                      );
                    }

                    const baseRange = resolveClipOverlayRange(clip);
                    const activeStartOffset = isDraggingThis
                      ? overlayDragPreview.startOffsetSec
                      : baseRange.startOffsetSec;
                    const activeDuration = isDraggingThis
                      ? overlayDragPreview.durationSec
                      : baseRange.durationSec;

                    const leftPct = Math.max(
                      0,
                      Math.min(
                        100,
                        ((seg.start + activeStartOffset) / totalDurationSec) * 100
                      )
                    );
                    const widthPct = Math.max(
                      1.5,
                      Math.min(100 - leftPct, (activeDuration / totalDurationSec) * 100)
                    );

                    return (
                      <div
                        key={`t1-cue-${clip.id}`}
                        data-testid={`timeline-t1-cue-${idx + 1}`}
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                        onPointerDown={(e) =>
                          handleOverlayPointerDown(e, clip, seg.start, 'move')
                        }
                        onPointerMove={handleOverlayPointerMove}
                        onPointerUp={handleOverlayPointerUp}
                        onPointerCancel={handleOverlayPointerUp}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedClipId(clip.id);
                        }}
                        title={`"${clip.overlayText}" (${formatDuration(
                          seg.start + activeStartOffset
                        )}–${formatDuration(
                          seg.start + activeStartOffset + activeDuration
                        )}) · Drag bar or edges to snap magnetically across tracks`}
                        className={`group absolute top-1 bottom-1 flex items-center overflow-hidden rounded border px-2 text-[10px] font-medium cursor-grab active:cursor-grabbing select-none touch-none transition-colors ${
                          isDraggingThis
                            ? 'z-20 border-fuchsia-500 bg-fuchsia-500/25 dark:bg-fuchsia-500/35 text-fuchsia-950 dark:text-fuchsia-100 shadow-sm ring-1 ring-fuchsia-400'
                            : isSelected
                              ? 'z-10 border-fuchsia-500 bg-fuchsia-100/90 dark:bg-fuchsia-950/80 text-fuchsia-900 dark:text-fuchsia-200'
                              : 'border-fuchsia-300 dark:border-fuchsia-700/80 bg-fuchsia-50/90 dark:bg-fuchsia-950/60 text-fuchsia-800 dark:text-fuchsia-300 hover:border-fuchsia-400 dark:hover:border-fuchsia-500'
                        }`}
                      >
                        {/* Left Magnetic Resize Handle */}
                        <div
                          role="separator"
                          aria-label={`Trim start of T1 cue #${idx + 1}`}
                          onPointerDown={(e) =>
                            handleOverlayPointerDown(e, clip, seg.start, 'resize-left')
                          }
                          onPointerMove={handleOverlayPointerMove}
                          onPointerUp={handleOverlayPointerUp}
                          onPointerCancel={handleOverlayPointerUp}
                          className="absolute left-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center hover:bg-fuchsia-500/25"
                        >
                          <span className="h-3 w-0.5 rounded-full bg-fuchsia-400/80 group-hover:bg-fuchsia-600 dark:group-hover:bg-fuchsia-300" />
                        </div>

                        <span className="truncate font-semibold pl-1">
                          {clip.overlayText}
                        </span>
                        <span className="ml-auto pl-1.5 font-mono text-[9px] opacity-75 shrink-0 tabular-nums">
                          {activeDuration.toFixed(1)}s
                        </span>

                        {/* Right Magnetic Resize Handle */}
                        <div
                          role="separator"
                          aria-label={`Trim end of T1 cue #${idx + 1}`}
                          onPointerDown={(e) =>
                            handleOverlayPointerDown(e, clip, seg.start, 'resize-right')
                          }
                          onPointerMove={handleOverlayPointerMove}
                          onPointerUp={handleOverlayPointerUp}
                          onPointerCancel={handleOverlayPointerUp}
                          className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center hover:bg-fuchsia-500/25"
                        >
                          <span className="h-3 w-0.5 rounded-full bg-fuchsia-400/80 group-hover:bg-fuchsia-600 dark:group-hover:bg-fuchsia-300" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Zoom-Synchronized Waveform Canvas (A1 Audio Track) */}
              {(waveformLoading || waveformAnalysis || (bgAudioFileId && waveformUnavailable)) && (
                <div className="relative rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1.5 -top-2 z-20 inline-flex items-center gap-0.5 rounded bg-emerald-100 dark:bg-emerald-950 px-1 py-0 font-mono text-[8px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 shadow-2xs"
                  >
                    A1
                  </span>
                  {waveformLoading ? (
                    <div className="flex h-[52px] items-center justify-center gap-2 rounded bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-500 dark:text-slate-400">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600 dark:text-blue-400" />
                      Decoding audio PCM waveform...
                    </div>
                  ) : waveformUnavailable ? (
                    <div className="flex h-[52px] items-center justify-center rounded bg-slate-50 dark:bg-slate-950 text-[11px] text-slate-500 dark:text-slate-400">
                      Waveform unavailable for this audio track container.
                    </div>
                  ) : (
                    <canvas
                      ref={waveformCanvasRef}
                      width={waveformCanvasWidth}
                      height={52}
                      aria-label="Timeline audio waveform"
                      onPointerDown={(e) => {
                        isScrubbingWaveformRef.current = true;
                        e.currentTarget.setPointerCapture(e.pointerId);
                        scrubTimelineFromPointer(e);
                      }}
                      onPointerMove={(e) => {
                        if (isScrubbingWaveformRef.current) {
                          scrubTimelineFromPointer(e);
                        }
                      }}
                      onPointerUp={(e) => {
                        isScrubbingWaveformRef.current = false;
                        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                          e.currentTarget.releasePointerCapture(e.pointerId);
                        }
                      }}
                      onPointerCancel={() => {
                        isScrubbingWaveformRef.current = false;
                      }}
                      className="block h-[52px] w-full cursor-ew-resize rounded touch-none"
                    />
                  )}
                </div>
              )}

              {/* Synchronized Duration-Proportional Storyboard Clip Track (V1) */}
              {clips.length > 0 && (
                <div className="relative flex w-full items-stretch gap-1.5">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-1.5 -top-2 z-20 inline-flex items-center rounded bg-blue-100 dark:bg-blue-950 px-1 py-0 font-mono text-[8px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 shadow-2xs"
                  >
                    V1
                  </span>
                  {totalDurationSec > 0 && (
                    <div
                      aria-hidden="true"
                      style={{
                        left: `${Math.max(
                          0,
                          Math.min(100, (playheadSec / totalDurationSec) * 100)
                        )}%`,
                      }}
                      className="pointer-events-none absolute top-0 bottom-0 z-10 w-0.5 -translate-x-1/2 bg-blue-600/75 dark:bg-blue-400/80"
                    />
                  )}
                  {clips.map((clip, idx) => {
                    const isSelected = clip.id === selectedClipId;
                    const isDragTarget =
                      dragOverTarget?.index === idx && draggedClipIndex !== idx;
                    const segStart = clipSegments[idx]?.start ?? 0;
                    const segEnd = clipSegments[idx]?.end ?? segStart + clip.durationSec;
                    const isTrimmingThis = trimPreview?.clipId === clip.id;
                    const displayedDuration = isTrimmingThis
                      ? trimPreview.durationSec
                      : clip.durationSec;
                    const snapSeamSide =
                      snapEnabled && isDragTarget && dragOverTarget
                        ? dragOverTarget.side
                        : null;

                    return (
                      <div
                        key={clip.id}
                        draggable={!isExporting && !isTrimmingThis}
                        onDragStart={() => setDraggedClipIndex(idx)}
                        onDragOver={(e) => {
                          e.preventDefault();
                          if (draggedClipIndex === null || draggedClipIndex === idx) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const side: 'left' | 'right' =
                            snapEnabled && rect.width > 0
                              ? e.clientX < rect.left + rect.width / 2
                                ? 'left'
                                : 'right'
                              : draggedClipIndex < idx
                                ? 'right'
                                : 'left';
                          const targetDropIdx = computeClipReorderTarget({
                            fromIndex: draggedClipIndex,
                            targetIndex: idx,
                            side,
                            clipCount: clips.length,
                          });
                          if (targetDropIdx === draggedClipIndex) {
                            if (dragOverTarget !== null) setDragOverTarget(null);
                            showTemporarySnapGuide(null, 0);
                            return;
                          }
                          if (
                            dragOverTarget?.index !== idx ||
                            dragOverTarget?.side !== side
                          ) {
                            setDragOverTarget({ index: idx, side });
                            if (snapEnabled) {
                              const seamTime = side === 'right' ? segEnd : segStart;
                              const seamLabel =
                                side === 'right'
                                  ? `Dock after #${idx + 1}`
                                  : `Dock before #${idx + 1}`;
                              showTemporarySnapGuide(
                                {
                                  timeSec: seamTime,
                                  label: seamLabel,
                                  kind: 'clip-boundary',
                                  edge: 'seam',
                                },
                                0
                              );
                            }
                          }
                        }}
                        onDragLeave={() => {
                          if (dragOverTarget?.index === idx) setDragOverTarget(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          if (draggedClipIndex !== null) {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const side: 'left' | 'right' =
                              snapEnabled && rect.width > 0
                                ? e.clientX < rect.left + rect.width / 2
                                  ? 'left'
                                  : 'right'
                                : draggedClipIndex < idx
                                  ? 'right'
                                  : 'left';
                            const toIndex = computeClipReorderTarget({
                              fromIndex: draggedClipIndex,
                              targetIndex: idx,
                              side,
                              clipCount: clips.length,
                            });
                            handleReorderDrop(draggedClipIndex, toIndex);
                          }
                          setDraggedClipIndex(null);
                          setDragOverTarget(null);
                          showTemporarySnapGuide(null, 0);
                        }}
                        onDragEnd={() => {
                          setDraggedClipIndex(null);
                          setDragOverTarget(null);
                          showTemporarySnapGuide(null, 0);
                        }}
                        onClick={() => setSelectedClipId(clip.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelectedClipId(clip.id);
                        }}
                        style={{
                          flex: `${Math.max(0.5, clip.durationSec)} 1 0%`,
                          minWidth: timelineZoom < 100 ? '88px' : '128px',
                        }}
                        className={`relative flex cursor-grab active:cursor-grabbing flex-col justify-between overflow-hidden rounded-lg border bg-white dark:bg-slate-900 p-2.5 pr-3.5 transition-colors ${
                          isDragTarget
                            ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-950/50 ring-2 ring-blue-300 dark:ring-blue-500/50'
                            : isSelected
                              ? 'border-blue-600 dark:border-blue-500 ring-1 ring-blue-600 dark:ring-blue-500'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        {snapSeamSide && (
                          <div
                            aria-hidden="true"
                            className={`pointer-events-none absolute top-0 bottom-0 z-20 w-1 bg-amber-500 ${
                              snapSeamSide === 'left' ? 'left-0' : 'right-0'
                            }`}
                          />
                        )}

                        <div className="flex items-center justify-between gap-1">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            <GripVertical className="h-3 w-3 shrink-0 text-slate-400 dark:text-slate-500" />
                            #{idx + 1} · {displayedDuration.toFixed(1)}s
                          </span>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {idx > 0 && (() => {
                              const txMeta = getTransitionMeta(clip.transition);
                              const txActive = clip.transition !== 'cut';
                              return (
                                <button
                                  type="button"
                                  data-testid={`timeline-transition-badge-${idx + 1}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const nextTx = getNextQuickTransition(clip.transition);
                                    setSelectedClipId(clip.id);
                                    runTimelineCommand(
                                      createUpdateClipCommand(
                                        clip.id,
                                        { transition: clip.transition },
                                        { transition: nextTx },
                                        `Switch entry transition to ${getTransitionMeta(nextTx).label} (${clip.file.name})`
                                      )
                                    );
                                  }}
                                  title={`Entry transition: ${txMeta.label} (${clampTransitionDurationSec(clip.transitionDurationSec).toFixed(2)}s). Click to cycle.`}
                                  className={`mr-0.5 rounded px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-tight transition-colors whitespace-nowrap ${
                                    txActive
                                      ? 'bg-blue-600/15 text-blue-700 hover:bg-blue-600/25 dark:bg-blue-500/25 dark:text-blue-300 dark:hover:bg-blue-500/35'
                                      : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-slate-700'
                                  }`}
                                >
                                  {txMeta.shortLabel}
                                </button>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveClip(idx, -1);
                              }}
                              disabled={idx === 0}
                              title="Move left"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                            >
                              <ArrowLeft className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveClip(idx, 1);
                              }}
                              disabled={idx === clips.length - 1}
                              title="Move right"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30"
                            >
                              <ArrowRight className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                duplicateClip(clip);
                              }}
                              title="Duplicate clip"
                              className="rounded p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeClip(clip.id);
                              }}
                              title="Remove clip"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-600 dark:hover:text-red-400"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        </div>

                        <p className="mt-1.5 truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {clip.file.name}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {clip.transition} · {clip.motion}
                          {(() => {
                            const summary = formatClipFilterSummary(
                              normalizeClipFilter(clip)
                            );
                            return summary ? ` · FX: ${summary}` : '';
                          })()}
                        </p>

                        {/* Real-Time Dual-Channel (L/R) Peak Audio Meter for Audio-Containing Clips */}
                        {clipMeterMap[clip.id] && (() => {
                          const meter = clipMeterMap[clip.id];
                          const hold = peakHoldMap[clip.id];
                          const maxDb = Math.max(meter.leftDb, meter.rightDb);
                          const dbText = clip.muted
                            ? 'MUTED'
                            : meter.isClipping
                              ? 'CLIP'
                              : !meter.isActive || maxDb <= -60
                                ? '-∞ dB'
                                : `${maxDb.toFixed(1)} dB`;

                          return (
                            <div
                              data-testid={`clip-audio-meter-${idx + 1}`}
                              onClick={(e) => e.stopPropagation()}
                              className="mt-2 rounded-md border border-slate-800 bg-slate-900 px-2 py-1.5 text-slate-200"
                            >
                              <div className="mb-1 flex items-center justify-between gap-1.5">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleClipMute(clip);
                                    }}
                                    aria-label={
                                      clip.muted
                                        ? `Unmute clip #${idx + 1}`
                                        : `Mute clip #${idx + 1}`
                                    }
                                    title={
                                      clip.muted
                                        ? 'Unmute clip audio'
                                        : 'Mute clip audio'
                                    }
                                    className={`rounded p-0.5 transition-colors ${
                                      clip.muted
                                        ? 'bg-red-500/20 text-red-300 hover:bg-red-500/30'
                                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                                    }`}
                                  >
                                    {clip.muted ? (
                                      <VolumeX className="h-3 w-3" />
                                    ) : (
                                      <Volume2 className="h-3 w-3" />
                                    )}
                                  </button>
                                  <span
                                    className={`font-mono text-[9px] font-bold uppercase tracking-wide ${
                                      clip.muted
                                        ? 'text-red-400'
                                        : meter.isActive
                                          ? 'text-emerald-400'
                                          : 'text-slate-500'
                                    }`}
                                  >
                                    {clip.muted
                                      ? 'Muted'
                                      : meter.isActive
                                        ? 'L/R Live'
                                        : 'L/R Idle'}
                                  </span>
                                </div>
                                <span
                                  data-testid={`clip-audio-meter-db-${idx + 1}`}
                                  className={`font-mono text-[10px] font-semibold tabular-nums whitespace-nowrap ${
                                    clip.muted
                                      ? 'text-red-400'
                                      : meter.isClipping
                                        ? 'text-red-400'
                                        : meter.isActive
                                          ? 'text-slate-100'
                                          : 'text-slate-500'
                                  }`}
                                >
                                  {dbText}
                                </span>
                              </div>

                              <div className="space-y-1">
                                {(['L', 'R'] as const).map((channel) => {
                                  const peak =
                                    channel === 'L' ? meter.leftPeak : meter.rightPeak;
                                  const peakDb =
                                    channel === 'L' ? meter.leftDb : meter.rightDb;
                                  const holdVal =
                                    channel === 'L'
                                      ? (hold?.left ?? peak)
                                      : (hold?.right ?? peak);
                                  const pct = Math.round(peak * 100);
                                  const holdPct = Math.min(99, Math.round(holdVal * 100));
                                  const fillClass =
                                    peak >= 0.95
                                      ? 'bg-red-500'
                                      : peak >= 0.8
                                        ? 'bg-amber-400'
                                        : 'bg-emerald-500';

                                  return (
                                    <div key={channel} className="flex items-center gap-1.5">
                                      <span className="w-2.5 font-mono text-[9px] font-bold text-slate-400">
                                        {channel}
                                      </span>
                                      <div
                                        role="meter"
                                        aria-label={`Clip #${idx + 1} ${
                                          channel === 'L' ? 'left' : 'right'
                                        } channel peak`}
                                        aria-valuemin={0}
                                        aria-valuemax={100}
                                        aria-valuenow={pct}
                                        aria-valuetext={`${peakDb} dBFS`}
                                        className="relative h-1.5 flex-1 overflow-hidden rounded-xs bg-slate-800"
                                      >
                                        <div
                                          style={{ width: `${pct}%` }}
                                          className={`h-full transition-[width] duration-75 ${fillClass}`}
                                        />
                                        {holdVal > 0.02 && !clip.muted && (
                                          <span
                                            style={{ left: `calc(${holdPct}% - 1px)` }}
                                            className="absolute top-0 bottom-0 w-0.5 bg-white/90"
                                          />
                                        )}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}

                        {/* Magnetic Left-Edge In-Point Trim Handle (for video clips) */}
                        {clip.mediaKind === 'video' && (
                          <div
                            role="separator"
                            draggable={false}
                            onDragStart={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            aria-orientation="vertical"
                            aria-label={`Trim start of clip #${idx + 1}`}
                            title={
                              snapEnabled
                                ? 'Drag to trim video in-point (magnetically snaps across Playhead, T1, A1, and markers · hold Alt/Shift to bypass)'
                                : 'Drag to trim video in-point'
                            }
                            onPointerDown={(e) =>
                              handleClipTrimPointerDown(e, clip, segStart, 'left')
                            }
                            onPointerMove={(e) => handleClipTrimPointerMove(e, idx)}
                            onPointerUp={handleClipTrimPointerUp}
                            onPointerCancel={handleClipTrimPointerUp}
                            onClick={(e) => e.stopPropagation()}
                            className="group absolute top-0 left-0 bottom-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center touch-none hover:bg-amber-100/70 dark:hover:bg-amber-950/60"
                          >
                            <span className="h-5 w-0.5 rounded-full bg-slate-300 dark:bg-slate-700 group-hover:bg-amber-600 dark:group-hover:bg-amber-400" />
                          </div>
                        )}

                        {/* Magnetic Right-Edge Trim Handle */}
                        <div
                          role="separator"
                          draggable={false}
                          onDragStart={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                          }}
                          aria-orientation="vertical"
                          aria-label={`Trim end of clip #${idx + 1}`}
                          title={
                            snapEnabled
                              ? 'Drag to trim duration (snaps magnetically to playhead, clip lengths, T1 cues, A1 peaks, markers & grid · hold Alt/Shift to bypass)'
                              : 'Drag to trim duration'
                          }
                          onPointerDown={(e) =>
                            handleClipTrimPointerDown(e, clip, segStart, 'right')
                          }
                          onPointerMove={(e) => handleClipTrimPointerMove(e, idx)}
                          onPointerUp={handleClipTrimPointerUp}
                          onPointerCancel={handleClipTrimPointerUp}
                          onClick={(e) => e.stopPropagation()}
                          className="group absolute top-0 right-0 bottom-0 z-10 flex w-2.5 cursor-col-resize items-center justify-center touch-none hover:bg-blue-100/70 dark:hover:bg-blue-950/60"
                        >
                          <span className="h-5 w-0.5 rounded-full bg-slate-300 dark:bg-slate-700 group-hover:bg-blue-600 dark:group-hover:bg-blue-400" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
        </>
      )}

      <FolderPickerModal
        isOpen={showDriveFolderPicker}
        userCacheKey={userCacheKey}
        title="Upload Rendered Video to Google Drive"
        confirmLabel="Upload Video Here"
        onClose={() => setShowDriveFolderPicker(false)}
        onSelect={(folder) => {
          setShowDriveFolderPicker(false);
          const chosen = {
            id: folder.id,
            name: folder.name,
          };
          lastUploadFolderRef.current = chosen;
          if (effectiveExportedVideo) {
            onUploadRenderedVideo(effectiveExportedVideo.file, chosen);
          }
        }}
      />

      <PreviewExportModal
        isOpen={showPreviewExportModal}
        state={previewExportState}
        isStale={isPreviewProxyStale}
        fullRenderSummary={{
          presetLabel: activeExportLabel,
          dimensionsLabel: `${outputDimensions.width}×${outputDimensions.height}`,
          fps: safeFps,
          bitrateMbps: safeBitrateMbps,
          exportFormat,
          codecLabel: exportFormat === 'mp4' ? 'H.264' : activeCodecInfo.shortLabel,
          estimatedBytes: estimateExportBytesForBitrate(totalDurationSec, bitrateBps),
          clipCount: clips.length,
          totalDurationSec,
        }}
        canStartFullRender={clips.length > 0 && (!hasBackgroundQueue ? !isExporting : true)}
        isQueueBusy={Boolean(hasBackgroundQueue && effectiveActiveExport)}
        onSelectQuality={(q) => setPreviewProxyQuality(q)}
        onRegenerate={(q) => {
          void handleRunPreviewExport(q);
        }}
        onCancelGeneration={handleCancelPreviewExport}
        onStartFullRender={() => {
          void handleExportVideo();
        }}
        onClose={() => setShowPreviewExportModal(false)}
      />

      {showProductionToolsModal && (
        <Suspense fallback={null}>
          <StudioProductionToolsModal
            isOpen={showProductionToolsModal}
            initialTab={productionToolsTab}
            userCacheKey={userCacheKey}
            activeProjectName={activeProjectName}
            clips={clips}
            selectedClip={selectedClip}
            aspectRatio={aspectRatio}
            presetId={renderPreset}
            exportFormat={exportFormat}
            bgAudioFile={
              bgAudioFileId
                ? audioFilesInBank.find((f) => f.id === bgAudioFileId) ?? null
                : null
            }
            bgAudioVolume={bgAudioVolume}
            audioDuckingEnabled={audioDuckingEnabled}
            audioDuckingLevel={audioDuckingLevel}
            watermark={watermark}
            onChangeWatermark={setWatermark}
            imageFilesInBank={imageFilesInBank}
            totalDurationSec={totalDurationSec}
            brandKit={phase2Tools.brandKit}
            onApplyTextOverlayTemplate={handleApplyTextOverlayTemplate}
            onApplyAiCaptionsToClips={handleApplyAiCaptionsToClips}
            onLoadProject={handleLoadProjectDraft}
            onActiveProjectNameChange={setActiveProjectName}
            onNotify={onNotify}
            onClose={() => setShowProductionToolsModal(false)}
          />
        </Suspense>
      )}

      {showRoughCutModal && (
        <Suspense fallback={null}>
          <RoughCutModal
            isOpen={showRoughCutModal}
            assets={visualFilesInBank}
            mediaAiById={mediaAiById}
            existingClipCount={clips.length}
            onApplyPlan={handleApplyRoughCutPlan}
            onClose={() => setShowRoughCutModal(false)}
          />
        </Suspense>
      )}

      {phase2Tools.showRecorderModal && (
        <Suspense fallback={null}>
          <StudioRecorderModal
            open={phase2Tools.showRecorderModal}
            onClose={phase2Tools.closeRecorderModal}
            targetFolderName={destinationFolder?.name || 'My Drive'}
            onSaveRecordingToDrive={async (file, addToTimeline) => {
              const targetFolder = destinationFolder || { id: 'root', name: 'My Drive' };
              if (onSaveStudioRecording) {
                await onSaveStudioRecording(file, targetFolder, addToTimeline);
              } else {
                onUploadRenderedVideo(file, targetFolder);
              }
            }}
          />
        </Suspense>
      )}

      {phase2Tools.showTranscriptModal && (
        <Suspense fallback={null}>
          <TranscriptKaraokeModal
            open={phase2Tools.showTranscriptModal}
            onClose={phase2Tools.closeTranscriptModal}
            clipName={(selectedClip ?? clips[0])?.file.name || 'Timeline Clip'}
            clipDurationSec={(selectedClip ?? clips[0])?.durationSec || Math.max(1, totalDurationSec)}
            clipMediaUrl={
              (selectedClip ?? clips[0])
                ? loadedMediaRef.current.get((selectedClip ?? clips[0])!.assetId)?.url
                : undefined
            }
            initialConfig={phase2Tools.karaokeConfig}
            brollCandidates={visualFilesInBank}
            waveformSilenceSegments={waveformAnalysis?.silenceSegments}
            onApplyKaraokeConfig={(cfg) => {
              phase2Tools.setKaraokeConfig(cfg);
              onNotify?.({
                variant: 'success',
                title: cfg.enabled ? 'Karaoke captions enabled' : 'Karaoke captions updated',
                description: cfg.enabled
                  ? `${cfg.words.filter((w) => !w.deleted).length} timed words active (${cfg.style}).`
                  : 'Karaoke caption burn-in is currently paused.',
              });
            }}
            onApplyRippleCuts={handleApplyTranscriptRippleCuts}
            onInsertBrollOverlays={(overlays) => {
              overlays.forEach((ov) => {
                void loadAssetElement(ov.file).catch(() => {});
              });
              setV2Overlays((prev) => [...prev, ...overlays]);
              onNotify?.({
                variant: 'success',
                title: `Inserted ${overlays.length} AI B-roll overlay${overlays.length === 1 ? '' : 's'} onto V2`,
                description: 'Open Pro Video Suite (V2 PiP) anytime to adjust timing, scale, or chroma-key.',
              });
            }}
          />
        </Suspense>
      )}

      {phase2Tools.showReviewCollabModal && (
        <Suspense fallback={null}>
          <ClientReviewCollabModal
            open={phase2Tools.showReviewCollabModal}
            initialTab={phase2Tools.reviewCollabInitialTab}
            onClose={phase2Tools.closeReviewCollabModal}
            projectTitle={activeProjectName || 'DriveCut Project'}
            primaryVideoName={(selectedClip ?? clips[0])?.file.name || 'export.mp4'}
            primaryDriveFileId={(selectedClip ?? clips[0])?.file.id}
            totalDurationSec={Math.max(1, totalDurationSec)}
            currentPlayheadSec={playheadSec}
            isPlaying={isPlaying}
            clipCount={clips.length}
            aspectRatio={aspectRatio}
            editorName={editorDisplayName}
            onSeekTimeline={(sec) => {
              setPlayheadSec(Math.min(Math.max(0, sec), Math.max(0, totalDurationSec)));
            }}
            onSyncPlaybackState={({ isPlaying: nextPlaying, playheadSec: nextSec }) => {
              setPlayheadSec(Math.min(Math.max(0, nextSec), Math.max(0, totalDurationSec)));
              setIsPlaying(nextPlaying);
            }}
            onCollabMembersChange={setLiveCollabMembers}
            onOpenReviewPortal={(shareId) => {
              phase2Tools.closeReviewCollabModal();
              onOpenReviewPortal?.(shareId);
            }}
            onPinCommentsToTimeline={(reviewTitle, comments) => {
              phase2Tools.pinReviewComments(reviewTitle, comments);
              onNotify?.({
                variant: 'success',
                title: 'Client review pins added to timeline',
                description: `Pinned ${comments.length} timecoded note${comments.length === 1 ? '' : 's'} from "${reviewTitle}".`,
              });
            }}
          />
        </Suspense>
      )}

      {phase2Tools.showPublishHubModal && (
        <Suspense fallback={null}>
          <DirectPublishHubModal
            open={phase2Tools.showPublishHubModal}
            onClose={phase2Tools.closePublishHubModal}
            projectTitle={activeProjectName || 'DriveCut Studio Video'}
            aspectRatio={aspectRatio}
            durationSec={Math.max(1, totalDurationSec)}
            containerFormat={exportFormat}
            exportedVideo={
              effectiveExportedVideo
                ? {
                    blob: effectiveExportedVideo.file,
                    filename: effectiveExportedVideo.file.name,
                    mimeType: effectiveExportedVideo.file.type || 'video/mp4',
                  }
                : null
            }
            onQueueAspectExport={handleQueuePlatformAspectRender}
          />
        </Suspense>
      )}

      {phase2Tools.showBrandKitModal && (
        <Suspense fallback={null}>
          <BrandKitModal
            open={phase2Tools.showBrandKitModal}
            onClose={phase2Tools.closeBrandKitModal}
            brandKit={phase2Tools.brandKit}
            visualFiles={visualFilesInBank}
            canSyncDrive={true}
            onSyncBrandKitToDrive={async (kit) => {
              const token = await getAccessToken();
              if (!token) {
                throw new Error('Sign in with Google Drive to sync your Team Brand Kit.');
              }
              return syncTeamBrandKitToDrive({
                accessToken: token,
                kit,
                folderId: destinationFolder?.id,
              });
            }}
            onPullBrandKitFromDrive={async () => {
              const token = await getAccessToken();
              if (!token) {
                throw new Error('Sign in with Google Drive to pull a Team Brand Kit.');
              }
              const res = await pullTeamBrandKitFromDrive({
                accessToken: token,
                folderId: destinationFolder?.id,
                fileId: phase2Tools.brandKit.driveSyncFileId,
              });
              return res.kit;
            }}
            onSaveBrandKit={(next) => {
              phase2Tools.updateBrandKit(next);
              onNotify?.({
                variant: 'success',
                title: 'Team Brand Kit saved',
                description: next.activeLutId
                  ? `Saved "${next.brandName}" with active 3D LUT & ${next.fontFamily || 'Plus Jakarta Sans'}.`
                  : next.safeZoneGuide !== 'off'
                    ? `Saved "${next.brandName}" defaults with ${next.safeZoneGuide} safe-zone guide.`
                    : `Saved "${next.brandName}" Brand Kit defaults.`,
              });
            }}
            onApplyBrandKitToTimeline={handleApplyBrandKitToTimeline}
          />
        </Suspense>
      )}

      {phase2Tools.showRetentionModal && (
        <Suspense fallback={null}>
          <RetentionChaptersModal
            open={phase2Tools.showRetentionModal}
            onClose={phase2Tools.closeRetentionModal}
            projectTitle={activeProjectName || 'DriveCut Studio Video'}
            clips={clips}
            aspectRatio={aspectRatio}
            karaokeCaptionsEnabled={phase2Tools.karaokeConfig.enabled}
            karaokeWordCount={
              phase2Tools.karaokeConfig.words.filter((w) => !w.deleted).length
            }
            hasBackgroundAudio={Boolean(bgAudioFileId)}
            silentPercent={waveformAnalysis?.silentPercent}
            onSeekTimeline={(sec) => {
              setPlayheadSec(Math.min(Math.max(0, sec), Math.max(0, totalDurationSec)));
            }}
            onBoostPacing={handleBoostRetentionPacing}
            onApplyHookHeadline={handleApplyViralHookHeadline}
          />
        </Suspense>
      )}

      {showBatchTranscoderModal && (
        <Suspense fallback={null}>
          <BatchTranscoderModal
            open={showBatchTranscoderModal}
            onClose={() => setShowBatchTranscoderModal(false)}
            bankFiles={bankFiles}
            knownDurationsByFileId={knownTranscodeDurations}
            destinationFolder={destinationFolder || { id: 'root', name: 'My Drive' }}
            userCacheKey={userCacheKey}
            hardwareAccelerationEnabled={hardwareAccelerationEnabled}
            renderQueue={renderQueue}
            onStartBatchTranscode={handleStartBatchTranscode}
            onOpenRenderQueue={() => setShowRenderQueuePanel(true)}
            onGoToMediaBank={onGoToMediaBank}
          />
        </Suspense>
      )}

      {showProSuiteModal && (
        <Suspense fallback={null}>
          <ProVideoSuiteModal
            open={showProSuiteModal}
            initialTab={proSuiteTab}
            onClose={() => setShowProSuiteModal(false)}
            visualFiles={visualFilesInBank}
            audioFiles={audioFilesInBank}
            clips={clips}
            selectedClip={selectedClip}
            playheadSec={playheadSec}
            totalDurationSec={Math.max(1, totalDurationSec)}
            v2Overlays={v2Overlays}
            onChangeV2Overlays={setV2Overlays}
            onUpdateSelectedClipKeyframes={handleUpdateClipKeyframes}
            audioMix={audioMix}
            onChangeAudioMix={setAudioMix}
            a3SfxFileId={a3SfxFileId}
            onChangeA3SfxFileId={(fid) => {
              setA3SfxFileId(fid);
              const found = audioFilesInBank.find((f) => f.id === fid);
              if (found) loadAssetElement(found).catch(() => {});
            }}
            duckingActive={duckingActive}
            proxyEnabled={proxyEnabled}
            onToggleProxyEnabled={setProxyEnabled}
            proxyStatusMap={proxyStatusMap}
            onGenerateProxyForFile={handleGenerateProxyForFile}
            onClearProxyCache={handleClearProxyCache}
            onEnsureAssetLoaded={loadAssetElement}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {showYouTubePublishModal && (
        <Suspense fallback={null}>
          <YouTubePublishModal
            open={showYouTubePublishModal}
            onClose={() => setShowYouTubePublishModal(false)}
            projectTitle={activeProjectName || 'DriveCut Studio Video'}
            clips={clips}
            totalDurationSec={Math.max(1, totalDurationSec)}
            exportedVideo={effectiveExportedVideo}
            onTriggerExport={() => {
              void handleExportVideo();
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {showMasteringThumbModal && (
        <Suspense fallback={null}>
          <AudioMasteringThumbnailModal
            open={showMasteringThumbModal}
            initialTab={masteringThumbTab}
            onClose={() => setShowMasteringThumbModal(false)}
            audioMastering={audioMastering}
            onChangeAudioMastering={setAudioMastering}
            clips={clips}
            getAssetObjectUrl={(assetId) => loadedMediaRef.current.get(assetId)?.url}
            brandKit={phase2Tools.brandKit}
            projectTitle={activeProjectName || 'DriveCut Studio Video'}
            transcriptSnippet={phase2Tools.karaokeConfig.words.map((w) => w.text).join(' ')}
            onNotify={onNotify}
          />
        </Suspense>
      )}

      {showMotionMulticamModal && (
        <Suspense fallback={null}>
          <MotionMulticamModal
            open={showMotionMulticamModal}
            initialTab={motionMulticamTab}
            onClose={() => setShowMotionMulticamModal(false)}
            brandKit={phase2Tools.brandKit}
            playheadSec={playheadSec}
            totalDurationSec={Math.max(1, totalDurationSec)}
            motionGraphics={motionGraphics}
            onChangeMotionGraphics={setMotionGraphics}
            selectedClip={selectedClip}
            speedRamps={speedRamps}
            onChangeSpeedRamp={(clipId, cfg) =>
              setSpeedRamps((prev) => ({ ...prev, [clipId]: cfg }))
            }
            visualFiles={visualFilesInBank}
            onApplyMultiCamClips={(newClips) => {
              for (const clip of newClips) {
                runTimelineCommand(createAddClipCommand(clip));
                loadAssetElement(clip.file).catch(() => {});
              }
            }}
            onNotify={onNotify}
          />
        </Suspense>
      )}
    </div>
  );
};
