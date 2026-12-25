export type DriveSection =
  | 'my-drive'
  | 'shared-with-me'
  | 'shared-drives'
  | 'starred'
  | 'trash'
  | 'labeled-folders'
  | 'activity-log'
  | 'media-bank'
  | 'video-studio'
  | 'drive-transfer';

export type FileCategoryFilter =
  | 'all'
  | 'folders'
  | 'video'
  | 'image'
  | 'audio'
  | 'documents';

export type SortField = 'name' | 'modifiedTime' | 'size' | 'owner';
export type SortDirection = 'asc' | 'desc';

export interface DriveUser {
  displayName?: string;
  emailAddress?: string;
  photoLink?: string;
  me?: boolean;
}

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  createdTime?: string;
  parents?: string[];
  shared?: boolean;
  sharedWithMeTime?: string;
  sharingUser?: DriveUser;
  owners?: DriveUser[];
  thumbnailLink?: string;
  iconLink?: string;
  webViewLink?: string;
  starred?: boolean;
  trashed?: boolean;
  driveId?: string;
  md5Checksum?: string;
  sha256Checksum?: string;
  capabilities?: {
    canEdit?: boolean;
    canRename?: boolean;
    canDelete?: boolean;
    canTrash?: boolean;
    canMoveItemWithinDrive?: boolean;
    canAddChildren?: boolean;
    canDownload?: boolean;
    canShare?: boolean;
    canCopy?: boolean;
  };
  shortcutDetails?: {
    targetId: string;
    targetMimeType: string;
  };
  videoMediaMetadata?: {
    width?: number;
    height?: number;
    durationMillis?: string;
  };
  imageMediaMetadata?: {
    width?: number;
    height?: number;
  };
}

export type DrivePermissionRole =
  | 'owner'
  | 'organizer'
  | 'fileOrganizer'
  | 'writer'
  | 'commenter'
  | 'reader';

export type DrivePermissionType = 'user' | 'group' | 'domain' | 'anyone';

export interface DrivePermission {
  id: string;
  type: DrivePermissionType;
  role: DrivePermissionRole;
  emailAddress?: string;
  domain?: string;
  displayName?: string;
  photoLink?: string;
  allowFileDiscovery?: boolean;
  expirationTime?: string;
  deleted?: boolean;
  pendingOwner?: boolean;
}

export interface SharedDrive {
  id: string;
  name: string;
  themeId?: string;
  backgroundImageLink?: string;
}

export interface DriveStorageQuota {
  limit?: string;
  usage: string;
  usageInDrive?: string;
  usageInDriveTrash?: string;
}

export interface BreadcrumbItem {
  id: string;
  name: string;
  driveId?: string;
}

export interface UploadTask {
  id: string;
  file: File;
  fileName: string;
  fileSize: number;
  mimeType: string;
  targetFolderId: string;
  targetFolderName: string;
  relativePath?: string;
  folderBatchId?: string;
  folderRootName?: string;
  createdFoldersCount?: number;
  bytesUploaded: number;
  progress: number; // 0 to 100
  measuredBytesPerSec: number;
  status: 'queued' | 'uploading' | 'paused' | 'completed' | 'error' | 'cancelled';
  errorMessage?: string;
  driveFile?: DriveFile;
  createdAt: number;
}

export interface MediaAsset {
  file: DriveFile;
  mediaKind: 'image' | 'video' | 'audio';
  objectUrl?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  loading?: boolean;
  error?: string;
}

export type MotionPreset = 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
export type TransitionType =
  | 'cut'
  | 'crossfade'
  | 'fade-black'
  | 'fade-white'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'wipe-left'
  | 'wipe-right';
export type AspectRatioOption = '16:9' | '9:16' | '1:1';
export type RenderPresetId = '1080p-high' | '720p-web' | '480p-mobile';
export type VideoFilterPreset = 'none' | 'grayscale' | 'sepia' | 'vintage' | 'invert';

export type WatermarkPosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'center-left'
  | 'center'
  | 'center-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right';

export type WatermarkMode = 'text' | 'logo' | 'both';

export type WatermarkBackdropStyle = 'none' | 'pill-dark' | 'pill-light' | 'blur-bar';

export interface WatermarkConfig {
  enabled: boolean;
  text: string;
  position: WatermarkPosition;
  opacity: number; // 0.1 .. 1.0
  size: 'sm' | 'md' | 'lg';
  mode?: WatermarkMode;
  logoDataUrl?: string; // validated data:image/(png|jpeg|jpg|webp|gif);base64,... URL
  logoFileId?: string; // optional Google Drive image file ID
  logoFileName?: string;
  logoScalePct?: number; // 4 .. 35 (% of canvas height)
  logoLayout?: 'left' | 'top';
  textColor?: string; // #RRGGBB
  fontFamily?: string;
  backdropStyle?: WatermarkBackdropStyle;
  marginPct?: number; // 1 .. 15 (% of canvas dimension)
  offsetXPct?: number; // -20 .. 20
  offsetYPct?: number; // -20 .. 20
  rotationDeg?: number; // -45 .. 45
  tiled?: boolean;
  tileGapPct?: number; // 12 .. 50
  startSec?: number; // >= 0
  endSec?: number; // undefined = full video duration
  fadeSec?: number; // 0 .. 3
}

export type OverlayStylePreset =
  | 'clean'
  | 'headline'
  | 'lower-third-card'
  | 'chapter-badge';

export type OverlayAnimationPreset = 'none' | 'fade' | 'slide-up';

export type KeyframeEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';

export interface ClipKeyframe {
  id: string;
  timeSec: number;
  scale?: number; // 0.5 .. 2.0 (default 1)
  opacity?: number; // 0 .. 1 (default 1)
  volume?: number; // 0 .. 1.5 (default 1)
  easing?: KeyframeEasing;
}

export interface ChromaKeyConfig {
  enabled: boolean;
  keyColor: string; // hex e.g. '#00b140'
  similarity: number; // 0.05 .. 0.65
  smoothness: number; // 0.01 .. 0.35
  spillSuppression: number; // 0 .. 1
}

export interface V2OverlayClip {
  id: string;
  assetId: string;
  file: DriveFile;
  mediaKind: 'image' | 'video';
  startSec: number;
  durationSec: number;
  sourceStartSec: number;
  xPct: number; // 0 .. 100 center X
  yPct: number; // 0 .. 100 center Y
  scale: number; // 0.1 .. 1.5
  opacity: number; // 0 .. 1
  borderRadiusPx: number;
  chromaKey: ChromaKeyConfig;
}

export type AudioLaneId = 'A1' | 'A2' | 'A3';

export interface AudioLaneConfig {
  id: AudioLaneId;
  label: string;
  role: 'voice' | 'music' | 'sfx';
  volume: number; // 0 .. 1.5
  pan: number; // -1 .. 1
  muted: boolean;
  solo: boolean;
  fadeInSec: number;
  fadeOutSec: number;
  assetId?: string;
  fileName?: string;
}

export interface AutoDuckingConfig {
  enabled: boolean;
  thresholdDb: number; // e.g. -28 dBFS
  reductionDb: number; // e.g. -12 dB
  attackMs: number;
  releaseMs: number;
}

export interface MultiTrackAudioMixState {
  lanes: Record<AudioLaneId, AudioLaneConfig>;
  autoDucking: AutoDuckingConfig;
}

export interface TimelineClip {
  id: string;
  assetId: string;
  file: DriveFile;
  mediaKind: 'image' | 'video';
  durationSec: number;
  sourceStartSec: number;
  sourceDurationSec: number;
  playbackRate?: number; // 0.5 .. 2.0 (default 1)
  motion: MotionPreset;
  transition: TransitionType;
  transitionDurationSec?: number; // 0.15 .. 2.0 (default 0.5)
  overlayText: string;
  overlayPosition: 'center' | 'lower-third' | 'top';
  overlayStyle?: OverlayStylePreset;
  overlayAnimation?: OverlayAnimationPreset;
  overlayStartOffsetSec?: number;
  overlayDurationSec?: number;
  keyframes?: ClipKeyframe[];
  muted: boolean;
  filterPreset?: VideoFilterPreset;
  contrast?: number;
  brightness?: number;
}

export interface ConfirmationItemMeta {
  name: string;
  kind: 'folder' | 'file';
  sizeLabel?: string;
}

export interface PendingConfirmation {
  title: string;
  description: string;
  summaryLine?: string;
  warningNote?: string;
  items?: string[];
  itemMeta?: ConfirmationItemMeta[];
  confirmLabel: string;
  destructive?: boolean;
  closeImmediatelyOnConfirm?: boolean;
  onConfirm: () => Promise<void> | void;
}

export interface FolderLabel {
  id: string;
  name: string;
  color: string;
}

export interface TaggedFolderEntry {
  folderId: string;
  folderName: string;
  driveId?: string;
  mimeType?: string;
  parentFolderId?: string;
  section: 'my-drive' | 'shared-with-me' | 'shared-drives';
  labelIds: string[];
  updatedAt: number;
}

export type ActivityActionType =
  | 'upload'
  | 'delete'
  | 'rename'
  | 'move'
  | 'duplicate'
  | 'create-folder'
  | 'shortcut'
  | 'star'
  | 'share'
  | 'transfer'
  | 'offline-sync';

export interface ActivityLogEntry {
  id: string;
  action: ActivityActionType;
  itemName: string;
  details?: string;
  folderName?: string;
  fileSize?: number;
  fileId?: string;
  status: 'success' | 'error';
  timestamp: number;
}

export type LogActivityInput = Omit<ActivityLogEntry, 'id' | 'timestamp'>;

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  title: string;
  description?: string;
  variant: ToastVariant;
  action?: ToastAction;
  secondaryAction?: ToastAction;
  durationMs?: number;
}

export interface ConnectedDriveAccount {
  id: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  accessToken: string;
  isPrimary: boolean;
  connectedAt: number;
}

export type DriveTransferMode = 'copy' | 'move';
export type DriveTransferConflictPolicy = 'keep-both' | 'skip-existing';

export interface DriveTransferDestination {
  account: ConnectedDriveAccount;
  folderId: string;
  folderName: string;
}

export interface DriveTransferItemOutcome {
  sourceFileId: string;
  sourceFileName: string;
  destinationAccountId: string;
  destinationEmail: string;
  destinationFolderId: string;
  destinationFolderName: string;
  createdFileId?: string;
  status: 'transferred' | 'skipped' | 'error';
  transferMethod: 'same-account-copy' | 'same-account-move' | 'cross-account-stream';
  bytesTransferred: number;
  errorMessage?: string;
}

export interface DriveTransferProgress {
  completedOps: number;
  totalOps: number;
  bytesTransferred: number;
  currentItemName: string;
  currentDestinationEmail: string;
  phase: 'scanning' | 'transferring' | 'finalizing' | 'done';
}

export interface DriveTransferSummary {
  outcomes: DriveTransferItemOutcome[];
  transferredCount: number;
  skippedCount: number;
  failedCount: number;
  totalBytesTransferred: number;
  trashedSourceIds: string[];
  cancelled: boolean;
}

