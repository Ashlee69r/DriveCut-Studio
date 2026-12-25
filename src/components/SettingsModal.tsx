import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Cpu,
  Download,
  FileJson,
  Film,
  FolderKanban,
  Layers,
  Monitor,
  Moon,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sliders,
  Sparkles,
  Star,
  Sun,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { FolderTagStoreState } from '../lib/folderTags';
import {
  clampBitrateMbps,
  clampDimension,
  clampFps,
  ExportContainerFormat,
  formatRenderProfileSummary,
  inferAspectRatioFromDimensions,
  QUICK_RESOLUTION_PRESETS,
  RENDER_CODECS,
  RenderCodecId,
  RenderProfile,
  UpsertRenderProfileInput,
  validateRenderProfileDraft,
} from '../lib/renderProfiles';
import { ResolvedTheme, ThemePreference } from '../lib/theme';
import {
  detectGraphicsCapabilities,
  GraphicsCapabilities,
  probeWebGpuAdapterAvailable,
} from '../lib/hardwareAcceleration';
import { DesktopNotificationPermission } from '../lib/desktopNotifications';
import {
  buildConfigBackup,
  ConfigBackupRestoreMode,
  DriveCutConfigBackup,
  formatConfigBackupFilename,
  getConfigBackupSummary,
  parseConfigBackup,
  serializeConfigBackup,
} from '../lib/configBackup';
import {
  BrowserCodecDiagnosticsReport,
  probeBrowserCodecDiagnostics,
} from '../lib/codecDiagnostics';
import {
  AutoTagFileKind,
  AutoTagRule,
  createAutoTagRule,
  DEFAULT_STARTER_AUTO_TAG_RULES,
} from '../lib/autoTagRules';
import { formatBytes } from '../lib/format';
import { DriveAccessMode } from '../lib/driveAccessMode';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  userEmail?: string | null;
  userDisplayName?: string | null;
  folderTags: FolderTagStoreState;
  mediaBankFiles: DriveFile[];
  renderProfiles: RenderProfile[];
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  onChangeThemePreference: (preference: ThemePreference) => void;
  hardwareAccelerationEnabled: boolean;
  onChangeHardwareAcceleration: (enabled: boolean) => void;
  desktopRenderAlertsEnabled?: boolean;
  desktopNotificationPermission?: DesktopNotificationPermission;
  onToggleDesktopRenderAlerts?: () => void;
  onSaveRenderProfile: (input: UpsertRenderProfileInput) => RenderProfile;
  onDeleteRenderProfile: (profileId: string) => void;
  onToggleDefaultRenderProfile?: (profileId: string) => void;
  onRestoreBackup: (
    backup: DriveCutConfigBackup,
    mode: ConfigBackupRestoreMode
  ) => void;
  onExported?: (filename: string, countsLabel: string) => void;
  autoTagRules?: AutoTagRule[];
  onSaveAutoTagRule?: (rule: AutoTagRule) => void;
  onToggleAutoTagRule?: (ruleId: string) => void;
  onDeleteAutoTagRule?: (ruleId: string) => void;
  onRunAutoTagRulesNow?: () => void;
  driveAccessMode?: DriveAccessMode;
  onChangeDriveAccessMode?: (mode: DriveAccessMode) => void;
  onOpenGooglePicker?: () => void;
}

const THEME_OPTIONS: Array<{
  id: ThemePreference;
  label: string;
  description: string;
  Icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'light',
    label: 'Light',
    description: 'Clean bright workspace',
    Icon: Sun,
  },
  {
    id: 'dark',
    label: 'Dark',
    description: 'Low-glare studio slate',
    Icon: Moon,
  },
  {
    id: 'system',
    label: 'System',
    description: 'Match OS appearance',
    Icon: Monitor,
  },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  userEmail,
  userDisplayName,
  folderTags,
  mediaBankFiles,
  renderProfiles,
  themePreference,
  resolvedTheme,
  onChangeThemePreference,
  hardwareAccelerationEnabled,
  onChangeHardwareAcceleration,
  desktopRenderAlertsEnabled = false,
  desktopNotificationPermission = 'default',
  onToggleDesktopRenderAlerts,
  onSaveRenderProfile,
  onDeleteRenderProfile,
  onToggleDefaultRenderProfile,
  onRestoreBackup,
  onExported,
  autoTagRules = [],
  onSaveAutoTagRule,
  onToggleAutoTagRule,
  onDeleteAutoTagRule,
  onRunAutoTagRulesNow,
  driveAccessMode = 'full-drive',
  onChangeDriveAccessMode,
  onOpenGooglePicker,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [restoreMode, setRestoreMode] = useState<ConfigBackupRestoreMode>('merge');
  const [pendingBackup, setPendingBackup] = useState<{
    fileName: string;
    backup: DriveCutConfigBackup;
  } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [capabilities, setCapabilities] = useState<GraphicsCapabilities>(() =>
    detectGraphicsCapabilities()
  );
  const [webgpuAdapterReady, setWebgpuAdapterReady] = useState<boolean | null>(
    null
  );
  const [codecReport, setCodecReport] = useState<BrowserCodecDiagnosticsReport | null>(null);
  const [probingCodecs, setProbingCodecs] = useState(false);

  // Smart Auto-Tag Rule form state
  const [ruleName, setRuleName] = useState('');
  const [rulePattern, setRulePattern] = useState('');
  const [ruleKind, setRuleKind] = useState<AutoTagFileKind>('video');
  const [ruleMinSizeMb, setRuleMinSizeMb] = useState('');
  const [ruleLabel, setRuleLabel] = useState('');
  const [ruleAddToBank, setRuleAddToBank] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);

  // Custom Video Export Preset form state
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [presetName, setPresetName] = useState('');
  const [presetWidth, setPresetWidth] = useState('1920');
  const [presetHeight, setPresetHeight] = useState('1080');
  const [presetBitrateMbps, setPresetBitrateMbps] = useState('12');
  const [presetFps, setPresetFps] = useState('30');
  const [presetFormat, setPresetFormat] = useState<ExportContainerFormat>('mp4');
  const [presetCodec, setPresetCodec] = useState<RenderCodecId>('auto');
  const [presetError, setPresetError] = useState<string | null>(null);

  const resetPresetForm = () => {
    setEditingPresetId(null);
    setPresetName('');
    setPresetWidth('1920');
    setPresetHeight('1080');
    setPresetBitrateMbps('12');
    setPresetFps('30');
    setPresetFormat('mp4');
    setPresetCodec('auto');
    setPresetError(null);
  };

  const refreshCodecDiagnostics = () => {
    setProbingCodecs(true);
    probeBrowserCodecDiagnostics()
      .then((report) => setCodecReport(report))
      .catch(() => {})
      .finally(() => setProbingCodecs(false));
  };

  useEffect(() => {
    if (!isOpen) return;
    setImportError(null);
    setStatusMessage(null);
    setPendingBackup(null);
    setRestoreMode('merge');
    setCapabilities(detectGraphicsCapabilities());
    resetPresetForm();
    setRuleError(null);

    let cancelled = false;
    setProbingCodecs(true);
    probeWebGpuAdapterAvailable()
      .then((ready) => {
        if (!cancelled) {
          setWebgpuAdapterReady(ready);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setWebgpuAdapterReady(false);
        }
      });

    probeBrowserCodecDiagnostics()
      .then((report) => {
        if (!cancelled) setCodecReport(report);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setProbingCodecs(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const currentSummary = useMemo(
    () =>
      getConfigBackupSummary({
        folderTags,
        mediaBankFiles,
        renderProfiles,
      }),
    [folderTags, mediaBankFiles, renderProfiles]
  );

  const pendingSummary = useMemo(
    () => (pendingBackup ? getConfigBackupSummary(pendingBackup.backup) : null),
    [pendingBackup]
  );

  if (!isOpen) return null;

  const handleExportJson = () => {
    setImportError(null);
    const payload = buildConfigBackup({
      folderTags,
      mediaBankFiles,
      renderProfiles,
      exportedBy: userEmail || userDisplayName || undefined,
    });
    const jsonText = serializeConfigBackup(payload);
    const filename = formatConfigBackupFilename(new Date());
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);

    const countsLabel = `${currentSummary.labelsCount} labels, ${currentSummary.taggedFoldersCount} tagged folders, ${currentSummary.mediaBankCount} Media Bank items, ${currentSummary.renderProfilesCount} render profiles`;
    setStatusMessage(`Exported ${filename} (${countsLabel}).`);
    onExported?.(filename, countsLabel);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    setStatusMessage(null);

    try {
      const text = await file.text();
      const parsed = parseConfigBackup(text);
      setPendingBackup({
        fileName: file.name,
        backup: parsed,
      });
    } catch (err) {
      setPendingBackup(null);
      setImportError(
        err instanceof Error
          ? err.message
          : 'Unable to parse the selected JSON configuration file.'
      );
    }
  };

  const handleConfirmRestore = () => {
    if (!pendingBackup) return;
    const summary = getConfigBackupSummary(pendingBackup.backup);
    onRestoreBackup(pendingBackup.backup, restoreMode);
    setStatusMessage(
      `${restoreMode === 'merge' ? 'Merged' : 'Replaced with'} "${pendingBackup.fileName}" (${summary.labelsCount} labels, ${summary.taggedFoldersCount} tagged folders, ${summary.mediaBankCount} Media Bank items, ${summary.renderProfilesCount} render profiles).`
    );
    setPendingBackup(null);
    setImportError(null);
  };

  const handleSubmitPreset = (e: React.FormEvent) => {
    e.preventDefault();
    const widthNum = Number(presetWidth);
    const heightNum = Number(presetHeight);
    const bitrateNum = Number(presetBitrateMbps);
    const fpsNum = Number(presetFps);

    const validationError = validateRenderProfileDraft({
      name: presetName,
      width: widthNum,
      height: heightNum,
      bitrateMbps: bitrateNum,
      fps: fpsNum,
    });
    if (validationError) {
      setPresetError(validationError);
      return;
    }

    const cleanWidth = clampDimension(widthNum, 1920);
    const cleanHeight = clampDimension(heightNum, 1080);
    const cleanBitrate = clampBitrateMbps(bitrateNum, 8);
    const cleanFps = clampFps(fpsNum, 30);

    const saved = onSaveRenderProfile({
      id: editingPresetId || undefined,
      name: presetName.trim(),
      aspectRatio: inferAspectRatioFromDimensions(cleanWidth, cleanHeight),
      width: cleanWidth,
      height: cleanHeight,
      bitrateMbps: cleanBitrate,
      fps: cleanFps,
      codec: presetCodec,
      exportFormat: presetFormat,
    });

    setStatusMessage(
      `${editingPresetId ? 'Updated' : 'Saved'} export preset "${saved.name}" (${formatRenderProfileSummary(saved)}).`
    );
    resetPresetForm();
  };

  const handleEditPreset = (profile: RenderProfile) => {
    setEditingPresetId(profile.id);
    setPresetName(profile.name);
    setPresetWidth(String(profile.width));
    setPresetHeight(String(profile.height));
    setPresetBitrateMbps(String(profile.bitrateMbps));
    setPresetFps(String(profile.fps));
    setPresetFormat(profile.exportFormat || 'webm');
    setPresetCodec(profile.codec);
    setPresetError(null);
  };

  const handleDeletePreset = (profile: RenderProfile) => {
    onDeleteRenderProfile(profile.id);
    if (editingPresetId === profile.id) {
      resetPresetForm();
    }
    setStatusMessage(`Deleted export preset "${profile.name}".`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-slate-950/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400">
              <Settings className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="settings-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Workspace Settings
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Customize appearance and export or import your DriveCut configuration.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="rounded-md p-1.5 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto space-y-4 px-5 py-4">
          {/* Appearance / Theme Switcher */}
          <section
            aria-label="Appearance settings"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Appearance
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Choose Light, Dark, or follow your OS color preference.
                </p>
              </div>
              <span
                data-testid="active-theme-label"
                className="font-mono text-[11px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0"
              >
                Active: {resolvedTheme === 'dark' ? 'Dark' : 'Light'}
              </span>
            </div>

            <div
              role="group"
              aria-label="Theme preference"
              className="grid grid-cols-3 gap-2"
            >
              {THEME_OPTIONS.map(({ id, label, description, Icon }) => {
                const selected = themePreference === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    data-testid={`theme-option-${id}`}
                    onClick={() => onChangeThemePreference(id)}
                    className={`flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      selected
                        ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/60 text-slate-900 dark:text-slate-100'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 text-xs font-semibold">
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      />
                      <span>{label}</span>
                    </span>
                    <span className="text-[11px] leading-tight text-slate-500 dark:text-slate-400">
                      {description}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Google Drive Access Mode & Google Picker */}
          {onChangeDriveAccessMode && (
            <section
              aria-label="Google Drive Access Mode settings"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Google Drive Access & Picker
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Switch between Full Drive workspace browsing or least-privilege Instant Picker mode.
                  </p>
                </div>
                {onOpenGooglePicker && (
                  <button
                    type="button"
                    data-testid="settings-open-google-picker-btn"
                    onClick={() => {
                      onClose();
                      onOpenGooglePicker();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-1.5 text-xs font-medium text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/70 whitespace-nowrap shrink-0"
                  >
                    <FolderKanban className="h-3.5 w-3.5" />
                    Pick Files from Drive
                  </button>
                )}
              </div>

              <div
                role="group"
                aria-label="Drive access mode"
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
              >
                {(
                  [
                    {
                      id: 'full-drive' as const,
                      label: 'Full Drive Workspace',
                      desc: 'Browse My Drive, Shared Drives, global search, and multi-account transfers.',
                    },
                    {
                      id: 'instant-picker' as const,
                      label: 'Instant Picker Mode',
                      desc: 'Least-privilege access to files you explicitly select via Google Picker.',
                    },
                  ] as const
                ).map((opt) => {
                  const active = driveAccessMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      data-testid={`drive-access-mode-${opt.id}`}
                      onClick={() => onChangeDriveAccessMode(opt.id)}
                      className={`flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? 'border-blue-600 bg-blue-50/70 dark:border-blue-500 dark:bg-blue-950/60 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="text-xs font-semibold">{opt.label}</span>
                      <span className="text-[11px] leading-tight text-slate-500 dark:text-slate-400">
                        {opt.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Performance & Hardware Acceleration */}
          <section
            aria-label="Hardware Acceleration settings"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Cpu className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Hardware Acceleration
                </h3>
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Use WebGPU/WebGL shader previews in Video Studio and prefer hardware-accelerated H.264 WebCodecs encoding for high-resolution exports.
                </p>
              </div>

              <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                <span
                  data-testid="hardware-acceleration-status"
                  className="font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
                >
                  {hardwareAccelerationEnabled ? 'Enabled' : 'Disabled'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={hardwareAccelerationEnabled}
                  aria-label="Hardware Acceleration"
                  data-testid="hardware-acceleration-toggle"
                  onClick={() =>
                    onChangeHardwareAcceleration(!hardwareAccelerationEnabled)
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 ${
                    hardwareAccelerationEnabled
                      ? 'border-blue-600 bg-blue-600 dark:border-blue-500 dark:bg-blue-500'
                      : 'border-slate-300 bg-slate-200 dark:border-slate-600 dark:bg-slate-700'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                      hardwareAccelerationEnabled
                        ? 'translate-x-4'
                        : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-200/80 dark:border-slate-800 pt-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span className="text-slate-700 dark:text-slate-300">
                {hardwareAccelerationEnabled
                  ? 'Pipeline: GPU Shaders + HW VideoEncoder'
                  : 'Pipeline: 2D Software + SW VideoEncoder'}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                WebGPU:{' '}
                {webgpuAdapterReady === null
                  ? capabilities.webgpuApiPresent
                    ? 'Checking'
                    : 'Unavailable'
                  : webgpuAdapterReady
                    ? 'Ready'
                    : 'Unavailable'}
              </span>
              <span aria-hidden="true">·</span>
              <span>WebGL: {capabilities.webgl ? 'Ready' : 'Unavailable'}</span>
              <span aria-hidden="true">·</span>
              <span>
                WebCodecs: {capabilities.webcodecsVideo ? 'Ready' : 'Unavailable'}
              </span>
            </div>
          </section>

          {/* Desktop Push Notifications for Video Studio Exports */}
          {onToggleDesktopRenderAlerts && (
            <section
              aria-label="Desktop export notifications settings"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                    <Bell className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Desktop Export Alerts
                  </h3>
                  <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                    Send browser push notifications when Video Studio exports finish or fail so you stay alerted even if the tab is minimized or unfocused.
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
                  <span
                    data-testid="settings-desktop-alerts-status"
                    className="font-mono text-[11px] font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    {desktopNotificationPermission === 'unsupported'
                      ? 'Unsupported'
                      : desktopNotificationPermission === 'denied'
                        ? 'Blocked'
                        : desktopRenderAlertsEnabled &&
                            desktopNotificationPermission === 'granted'
                          ? 'Enabled'
                          : 'Off'}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={
                      desktopRenderAlertsEnabled &&
                      desktopNotificationPermission === 'granted'
                    }
                    aria-label="Desktop Export Alerts"
                    data-testid="settings-desktop-alerts-toggle"
                    disabled={
                      desktopNotificationPermission === 'unsupported' ||
                      desktopNotificationPermission === 'denied'
                    }
                    onClick={onToggleDesktopRenderAlerts}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-50 ${
                      desktopRenderAlertsEnabled &&
                      desktopNotificationPermission === 'granted'
                        ? 'border-blue-600 bg-blue-600 dark:border-blue-500 dark:bg-blue-500'
                        : 'border-slate-300 bg-slate-200 dark:border-slate-600 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
                        desktopRenderAlertsEnabled &&
                        desktopNotificationPermission === 'granted'
                          ? 'translate-x-4'
                          : 'translate-x-0.5'
                      }`}
                    />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-200/80 dark:border-slate-800 pt-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span>
                  Browser permission:{' '}
                  <span className="text-slate-700 dark:text-slate-300">
                    {desktopNotificationPermission}
                  </span>
                </span>
                {desktopNotificationPermission === 'denied' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans text-amber-700 dark:text-amber-400">
                      Allow notifications for this site in browser settings to re-enable.
                    </span>
                  </>
                )}
              </div>
            </section>
          )}

          {/* Custom Video Export Presets */}
          <section
            aria-label="Custom Video Export Presets"
            data-testid="custom-export-presets-section"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="space-y-0.5">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Film className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Custom Video Export Presets
                </h3>
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Define custom resolution and bitrate presets available directly in Video Studio export options.
                </p>
              </div>
              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                {renderProfiles.length} saved
              </span>
            </div>

            {/* Preset Create / Edit Form */}
            <form
              onSubmit={handleSubmitPreset}
              data-testid="custom-export-preset-form"
              className="space-y-3 rounded-lg border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                  {editingPresetId ? 'Edit Export Preset' : 'New Export Preset'}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {QUICK_RESOLUTION_PRESETS.map((quick) => (
                    <button
                      key={quick.id}
                      type="button"
                      onClick={() => {
                        setPresetWidth(String(quick.width));
                        setPresetHeight(String(quick.height));
                        setPresetError(null);
                      }}
                      className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:border-blue-500 dark:hover:text-blue-300"
                    >
                      {quick.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-preset-name"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Preset Name
                </label>
                <input
                  id="settings-preset-name"
                  data-testid="settings-preset-name-input"
                  type="text"
                  maxLength={48}
                  value={presetName}
                  onChange={(e) => {
                    setPresetName(e.target.value);
                    setPresetError(null);
                  }}
                  placeholder="e.g. YouTube 1440p Master"
                  className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div>
                  <label
                    htmlFor="settings-preset-width"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Width (px)
                  </label>
                  <input
                    id="settings-preset-width"
                    data-testid="settings-preset-width-input"
                    type="number"
                    min={160}
                    max={3840}
                    step={2}
                    value={presetWidth}
                    onChange={(e) => {
                      setPresetWidth(e.target.value);
                      setPresetError(null);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-preset-height"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Height (px)
                  </label>
                  <input
                    id="settings-preset-height"
                    data-testid="settings-preset-height-input"
                    type="number"
                    min={160}
                    max={3840}
                    step={2}
                    value={presetHeight}
                    onChange={(e) => {
                      setPresetHeight(e.target.value);
                      setPresetError(null);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-preset-bitrate"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Bitrate (Mbps)
                  </label>
                  <input
                    id="settings-preset-bitrate"
                    data-testid="settings-preset-bitrate-input"
                    type="number"
                    min={0.25}
                    max={50}
                    step={0.25}
                    value={presetBitrateMbps}
                    onChange={(e) => {
                      setPresetBitrateMbps(e.target.value);
                      setPresetError(null);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="settings-preset-fps"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    FPS
                  </label>
                  <input
                    id="settings-preset-fps"
                    data-testid="settings-preset-fps-input"
                    type="number"
                    min={12}
                    max={60}
                    step={1}
                    value={presetFps}
                    onChange={(e) => {
                      setPresetFps(e.target.value);
                      setPresetError(null);
                    }}
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="settings-preset-format"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Container Format
                  </label>
                  <select
                    id="settings-preset-format"
                    data-testid="settings-preset-format-select"
                    value={presetFormat}
                    onChange={(e) =>
                      setPresetFormat(e.target.value as ExportContainerFormat)
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="mp4">MP4 (H.264 / AAC)</option>
                    <option value="webm">WebM (VP9 / VP8)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="settings-preset-codec"
                    className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    WebM Codec
                  </label>
                  <select
                    id="settings-preset-codec"
                    data-testid="settings-preset-codec-select"
                    value={presetCodec}
                    onChange={(e) =>
                      setPresetCodec(e.target.value as RenderCodecId)
                    }
                    className="mt-1 w-full rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-200 focus:border-blue-600 focus:outline-none"
                  >
                    {Object.values(RENDER_CODECS).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {presetError && (
                <p
                  role="alert"
                  className="text-[11px] font-medium text-red-600 dark:text-red-400"
                >
                  {presetError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="font-mono text-[10px] tabular-nums text-slate-500 dark:text-slate-400">
                  Aspect:{' '}
                  {inferAspectRatioFromDimensions(
                    Number(presetWidth),
                    Number(presetHeight)
                  )}
                </span>
                <div className="flex items-center gap-1.5">
                  {editingPresetId && (
                    <button
                      type="button"
                      onClick={resetPresetForm}
                      className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                  )}
                  <button
                    type="submit"
                    data-testid="settings-preset-save-btn"
                    className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {editingPresetId ? 'Update Preset' : 'Add Preset'}
                  </button>
                </div>
              </div>
            </form>

            {/* Saved Presets List */}
            {renderProfiles.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                No custom export presets saved yet. Add one above to make it selectable in Video Studio.
              </p>
            ) : (
              <ul
                data-testid="settings-custom-presets-list"
                className="divide-y divide-slate-200/80 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
              >
                {renderProfiles.map((profile) => {
                  const isEditingThis = editingPresetId === profile.id;
                  return (
                    <li
                      key={profile.id}
                      data-testid={`settings-preset-item-${profile.id}`}
                      className={`flex items-center justify-between gap-3 px-3 py-2 text-xs ${
                        isEditingThis
                          ? 'bg-blue-50/50 dark:bg-blue-950/30'
                          : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-2 truncate font-semibold text-slate-900 dark:text-slate-100">
                          <span className="truncate">{profile.name}</span>
                          {profile.isDefault && (
                            <span
                              data-testid={`settings-preset-default-label-${profile.id}`}
                              className="font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400 shrink-0"
                            >
                              Default
                            </span>
                          )}
                        </p>
                        <p className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {formatRenderProfileSummary(profile)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {onToggleDefaultRenderProfile && (
                          <button
                            type="button"
                            onClick={() => {
                              onToggleDefaultRenderProfile(profile.id);
                              setStatusMessage(
                                profile.isDefault
                                  ? `Cleared "${profile.name}" as default Video Studio export preset.`
                                  : `Set "${profile.name}" as default Video Studio export preset.`
                              );
                            }}
                            aria-pressed={Boolean(profile.isDefault)}
                            aria-label={
                              profile.isDefault
                                ? `Clear default preset ${profile.name}`
                                : `Set preset ${profile.name} as default`
                            }
                            title={
                              profile.isDefault
                                ? 'Clear default export preset'
                                : 'Set as default Video Studio export preset'
                            }
                            className={`rounded p-1.5 transition-colors ${
                              profile.isDefault
                                ? 'text-amber-500 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950/40'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-amber-600 dark:hover:bg-slate-800 dark:hover:text-amber-400'
                            }`}
                          >
                            <Star
                              className="h-3.5 w-3.5"
                              fill={profile.isDefault ? 'currentColor' : 'none'}
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEditPreset(profile)}
                          aria-label={`Edit preset ${profile.name}`}
                          title="Edit preset"
                          className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-blue-600 dark:hover:bg-slate-800 dark:hover:text-blue-400"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeletePreset(profile)}
                          aria-label={`Delete preset ${profile.name}`}
                          title="Delete preset"
                          className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Active Workspace Summary */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 p-3.5">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-200/80 dark:border-slate-700/80">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Current Workspace Configuration
              </span>
              {userEmail && (
                <span className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {userEmail}
                </span>
              )}
            </div>
            <div className="mt-2.5 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2">
                <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <FolderKanban className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                  <span>Folder Labels</span>
                </div>
                <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {currentSummary.labelsCount} · {currentSummary.taggedFoldersCount} folders
                </p>
              </div>
              <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2">
                <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Layers className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                  <span>Media Bank</span>
                </div>
                <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {currentSummary.mediaBankCount}{' '}
                  {currentSummary.mediaBankCount === 1 ? 'item' : 'items'}
                </p>
              </div>
              <div className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2">
                <div className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <Sliders className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                  <span>Render Profiles</span>
                </div>
                <p className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {currentSummary.renderProfilesCount}{' '}
                  {currentSummary.renderProfilesCount === 1 ? 'profile' : 'profiles'}
                </p>
              </div>
            </div>
          </div>

          {statusMessage && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-900 dark:text-emerald-200">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span>{statusMessage}</span>
            </div>
          )}

          {importError && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" />
              <span>{importError}</span>
            </div>
          )}

          {/* Export Configuration */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1 max-w-sm">
                <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <Download className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Export Configuration (JSON)
                </h3>
                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  Download a portable backup containing your folder labels, tagged folders, Media Bank contents, and saved Video Studio render profiles.
                </p>
              </div>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export JSON
              </button>
            </div>
          </section>

          {/* Import Configuration */}
          <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 p-4 space-y-3">
            <div className="space-y-1">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                <Upload className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                Import Configuration (JSON)
              </h3>
              <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                Restore a previously exported DriveCut JSON backup into this session or browser profile.
              </p>
            </div>

            {/* Restore Mode Selector */}
            <div
              role="radiogroup"
              aria-label="Configuration restore mode"
              className="grid grid-cols-1 gap-2 sm:grid-cols-2"
            >
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-xs transition-colors ${
                  restoreMode === 'merge'
                    ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  value="merge"
                  checked={restoreMode === 'merge'}
                  onChange={() => setRestoreMode('merge')}
                  className="mt-0.5 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  <span className="block font-semibold">Merge with existing</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Keep current items and add/update entries from backup.
                  </span>
                </span>
              </label>

              <label
                className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-xs transition-colors ${
                  restoreMode === 'replace'
                    ? 'border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <input
                  type="radio"
                  name="restore-mode"
                  value="replace"
                  checked={restoreMode === 'replace'}
                  onChange={() => setRestoreMode('replace')}
                  className="mt-0.5 text-blue-600 focus:ring-blue-600"
                />
                <span>
                  <span className="block font-semibold">Replace existing</span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    Overwrite labels, Media Bank, and profiles cleanly.
                  </span>
                </span>
              </label>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              aria-label="Import configuration JSON file"
              className="sr-only"
            />

            {!pendingBackup ? (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors hover:border-blue-400 dark:hover:border-blue-500 hover:bg-blue-50/40 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300"
              >
                <FileJson className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <span>Choose JSON Backup File</span>
              </button>
            ) : (
              <div className="space-y-3 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/40 p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileJson className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {pendingBackup.fileName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Exported{' '}
                        {new Date(pendingBackup.backup.exportedAt).toLocaleString()}
                        {pendingBackup.backup.exportedBy
                          ? ` · ${pendingBackup.backup.exportedBy}`
                          : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingBackup(null)}
                    className="rounded px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                  >
                    Clear
                  </button>
                </div>

                {pendingSummary && (
                  <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 sm:grid-cols-4">
                    <div className="rounded border border-blue-100 dark:border-blue-900 bg-white dark:bg-slate-900 px-2 py-1">
                      <span className="text-slate-500 dark:text-slate-400">Labels:</span>{' '}
                      <strong className="font-mono">{pendingSummary.labelsCount}</strong>
                    </div>
                    <div className="rounded border border-blue-100 dark:border-blue-900 bg-white dark:bg-slate-900 px-2 py-1">
                      <span className="text-slate-500 dark:text-slate-400">Tagged:</span>{' '}
                      <strong className="font-mono">{pendingSummary.taggedFoldersCount}</strong>
                    </div>
                    <div className="rounded border border-blue-100 dark:border-blue-900 bg-white dark:bg-slate-900 px-2 py-1">
                      <span className="text-slate-500 dark:text-slate-400">Media:</span>{' '}
                      <strong className="font-mono">{pendingSummary.mediaBankCount}</strong>
                    </div>
                    <div className="rounded border border-blue-100 dark:border-blue-900 bg-white dark:bg-slate-900 px-2 py-1">
                      <span className="text-slate-500 dark:text-slate-400">Profiles:</span>{' '}
                      <strong className="font-mono">{pendingSummary.renderProfilesCount}</strong>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    Choose Another
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmRestore}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore Configuration
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Live Codec & Hardware Diagnostics Matrix */}
          <section
            data-testid="settings-codec-diagnostics"
            className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  <Cpu className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                  Live Codec &amp; Hardware Diagnostics
                </h3>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Real-time probe of your browser&apos;s WebCodecs encoders, MediaRecorder fallbacks, and GPU pipeline.
                </p>
              </div>
              <button
                type="button"
                onClick={refreshCodecDiagnostics}
                disabled={probingCodecs}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 whitespace-nowrap"
              >
                <RefreshCw className={`h-3 w-3 ${probingCodecs ? 'animate-spin' : ''}`} />
                Re-probe
              </button>
            </div>

            {codecReport && (
              <>
                <div className="rounded-md border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/70 dark:bg-blue-950/40 px-3 py-2 text-xs text-blue-900 dark:text-blue-200">
                  <span className="font-semibold">Recommended Pipeline:</span>{' '}
                  <span className="font-mono">{codecReport.recommendedPipeline}</span>
                  {codecReport.storageUsageBytes !== null &&
                    codecReport.storageQuotaBytes !== null && (
                      <span className="ml-2 font-mono text-[11px] text-blue-700 dark:text-blue-300">
                        · Browser Cache {formatBytes(codecReport.storageUsageBytes)} /{' '}
                        {formatBytes(codecReport.storageQuotaBytes)}
                      </span>
                    )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {codecReport.items.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {item.label}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {item.detail}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                          item.status === 'supported'
                            ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                            : item.status === 'fallback'
                              ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                              : 'bg-red-100 text-red-800 dark:bg-red-950/70 dark:text-red-300'
                        }`}
                      >
                        {item.status === 'supported'
                          ? 'Ready'
                          : item.status === 'fallback'
                            ? 'Fallback'
                            : 'N/A'}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* Smart Auto-Tagging Rules */}
          {onSaveAutoTagRule && (
            <section
              data-testid="settings-auto-tag-rules"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                    <Tag className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
                    Smart Auto-Tagging Rules
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Automatically apply labels or add matching Drive files to your Media Bank based on filename, type, and size.
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {autoTagRules.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        for (const starter of DEFAULT_STARTER_AUTO_TAG_RULES) {
                          onSaveAutoTagRule(createAutoTagRule(starter));
                        }
                        setStatusMessage('Loaded 3 starter auto-tagging rules.');
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Sparkles className="h-3 w-3 text-blue-600 dark:text-blue-400" />
                      Load Starter Rules
                    </button>
                  )}
                  {onRunAutoTagRulesNow && autoTagRules.some((r) => r.enabled) && (
                    <button
                      type="button"
                      data-testid="settings-run-auto-tag-btn"
                      onClick={onRunAutoTagRulesNow}
                      className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                    >
                      <Play className="h-3 w-3" />
                      Run on Current Folder
                    </button>
                  )}
                </div>
              </div>

              {autoTagRules.length > 0 && (
                <div className="space-y-1.5">
                  {autoTagRules.map((rule) => (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 px-3 py-2 text-xs"
                    >
                      <label className="flex min-w-0 items-center gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() => onToggleAutoTagRule?.(rule.id)}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                        />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-900 dark:text-slate-100">
                            {rule.name}
                          </p>
                          <p className="truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            type:{rule.fileKind}
                            {rule.namePattern ? ` · name~"${rule.namePattern}"` : ''}
                            {rule.minSizeMb ? ` · ≥${rule.minSizeMb}MB` : ''}
                            {rule.applyLabel ? ` → #${rule.applyLabel}` : ''}
                            {rule.addToMediaBank ? ' + Media Bank' : ''}
                          </p>
                        </div>
                      </label>
                      {onDeleteAutoTagRule && (
                        <button
                          type="button"
                          onClick={() => onDeleteAutoTagRule(rule.id)}
                          aria-label={`Delete rule ${rule.name}`}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-800/30 p-3 sm:grid-cols-2">
                <input
                  type="text"
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  placeholder="Rule name (e.g. Tag Interview A-Cam)"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
                <input
                  type="text"
                  value={rulePattern}
                  onChange={(e) => setRulePattern(e.target.value)}
                  placeholder="Filename match (e.g. camA|interview)"
                  className="rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                />
                <div className="flex items-center gap-2">
                  <select
                    value={ruleKind}
                    onChange={(e) => setRuleKind(e.target.value as AutoTagFileKind)}
                    aria-label="Auto-tag file kind"
                    className="flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs text-slate-800 dark:text-slate-100"
                  >
                    <option value="any">Any File</option>
                    <option value="video">Video</option>
                    <option value="image">Image</option>
                    <option value="audio">Audio</option>
                    <option value="document">Document</option>
                  </select>
                  <input
                    type="number"
                    min={0}
                    step={5}
                    value={ruleMinSizeMb}
                    onChange={(e) => setRuleMinSizeMb(e.target.value)}
                    placeholder="Min MB"
                    className="w-24 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={ruleLabel}
                    onChange={(e) => setRuleLabel(e.target.value)}
                    placeholder="Apply label (e.g. A-Roll)"
                    className="flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ruleAddToBank}
                      onChange={(e) => setRuleAddToBank(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                    />
                    + Bank
                  </label>
                </div>
                {ruleError && (
                  <p className="sm:col-span-2 text-[11px] text-red-600 dark:text-red-400">
                    {ruleError}
                  </p>
                )}
                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setRuleError(null);
                      try {
                        const parsedMin = ruleMinSizeMb.trim()
                          ? Number(ruleMinSizeMb)
                          : undefined;
                        const created = createAutoTagRule({
                          name: ruleName,
                          enabled: true,
                          namePattern: rulePattern,
                          fileKind: ruleKind,
                          minSizeMb:
                            parsedMin !== undefined && Number.isFinite(parsedMin) && parsedMin > 0
                              ? parsedMin
                              : undefined,
                          applyLabel: ruleLabel,
                          addToMediaBank: ruleAddToBank,
                        });
                        onSaveAutoTagRule(created);
                        setRuleName('');
                        setRulePattern('');
                        setRuleMinSizeMb('');
                        setRuleLabel('');
                        setRuleAddToBank(false);
                        setStatusMessage(`Added auto-tag rule "${created.name}".`);
                      } catch (err) {
                        setRuleError(
                          err instanceof Error ? err.message : 'Please enter a valid rule.'
                        );
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/80"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Auto-Tag Rule
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-5 py-3 text-xs text-slate-500 dark:text-slate-400 shrink-0">
          <span>Backups exclude OAuth credentials and Drive file binaries.</span>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
