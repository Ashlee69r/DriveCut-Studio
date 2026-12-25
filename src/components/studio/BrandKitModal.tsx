import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  CloudDownload,
  CloudUpload,
  Download,
  Eye,
  Film,
  Palette,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BRAND_FONT_OPTIONS,
  BRAND_KIT_DRIVE_FILENAME,
  BRAND_KIT_PRESETS,
  parseBrandKitFromDriveJson,
  SAFE_ZONE_GUIDE_OPTIONS,
  sanitizeHexColor,
  serializeBrandKitForDrive,
  type BrandFontFamily,
  type SafeZoneGuideMode,
  type StudioBrandKit,
} from '../../lib/brandKit';
import { BUILT_IN_3D_LUTS, parseCubeLut } from '../../lib/lutEngine';
import type { KaraokeCaptionStyle } from '../../lib/transcriptEditor';
import type { DriveFile, OverlayStylePreset } from '../../types/drive';

export interface BrandKitModalProps {
  open: boolean;
  onClose: () => void;
  brandKit: StudioBrandKit;
  visualFiles?: DriveFile[];
  canSyncDrive?: boolean;
  onSyncBrandKitToDrive?: (
    kit: StudioBrandKit
  ) => Promise<{ fileId: string; syncedAt: number }>;
  onPullBrandKitFromDrive?: () => Promise<StudioBrandKit>;
  onSaveBrandKit: (next: StudioBrandKit) => void;
  onApplyBrandKitToTimeline: (next: StudioBrandKit) => void;
}

const OVERLAY_STYLE_OPTIONS: Array<{ id: OverlayStylePreset; label: string }> = [
  { id: 'headline', label: 'Bold Headline' },
  { id: 'lower-third-card', label: 'Lower-Third Card' },
  { id: 'chapter-badge', label: 'Chapter Badge' },
  { id: 'clean', label: 'Minimal Clean' },
];

const KARAOKE_STYLE_OPTIONS: Array<{ id: KaraokeCaptionStyle; label: string }> = [
  { id: 'bold-pop', label: 'Bold Pop' },
  { id: 'neon-pill', label: 'Neon Pill' },
  { id: 'classic-box', label: 'Classic Box' },
];

export const BrandKitModal: React.FC<BrandKitModalProps> = ({
  open,
  onClose,
  brandKit,
  visualFiles = [],
  canSyncDrive = false,
  onSyncBrandKitToDrive,
  onPullBrandKitFromDrive,
  onSaveBrandKit,
  onApplyBrandKitToTimeline,
}) => {
  const [draft, setDraft] = useState<StudioBrandKit>(brandKit);
  const [lutMessage, setLutMessage] = useState<string | null>(null);
  const [lutError, setLutError] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState<'push' | 'pull' | null>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const cubeFileInputRef = useRef<HTMLInputElement | null>(null);
  const jsonImportInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(brandKit);
      setLutError(null);
      setLutMessage(null);
      setSyncStatus(null);
    }
  }, [open, brandKit]);

  if (!open) return null;

  const normalizeDraft = (source: StudioBrandKit): StudioBrandKit => ({
    ...source,
    primaryColor: sanitizeHexColor(source.primaryColor, '#2563EB'),
    accentColor: sanitizeHexColor(source.accentColor, '#FACC15'),
    lutIntensity: Math.max(0, Math.min(1, source.lutIntensity ?? 0.85)),
    updatedAt: Date.now(),
  });

  const handleSave = () => {
    const clean = normalizeDraft(draft);
    onSaveBrandKit(clean);
    onClose();
  };

  const handleApplyAll = () => {
    const clean = normalizeDraft(draft);
    onSaveBrandKit(clean);
    onApplyBrandKitToTimeline(clean);
    onClose();
  };

  const handleCubeFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLutError(null);
    setLutMessage(null);
    try {
      const text = await file.text();
      const parsed = parseCubeLut(text, {
        fallbackName: file.name.replace(/\.cube$/i, ''),
      });
      setDraft((prev) => {
        const existing = (prev.customLuts ?? []).filter((c) => c.id !== parsed.id);
        return {
          ...prev,
          activeLutId: parsed.id,
          customLuts: [
            {
              id: parsed.id,
              name: parsed.name,
              size: parsed.size,
              cubeText: text,
            },
            ...existing,
          ].slice(0, 4),
        };
      });
      setLutMessage(`Loaded 3D LUT "${parsed.name}" (${parsed.size}×${parsed.size}×${parsed.size}).`);
    } catch (err) {
      setLutError(err instanceof Error ? err.message : 'Invalid .cube LUT file.');
    }
  };

  const handleRemoveCustomLut = (lutId: string) => {
    setDraft((prev) => ({
      ...prev,
      activeLutId: prev.activeLutId === lutId ? '' : prev.activeLutId,
      customLuts: (prev.customLuts ?? []).filter((c) => c.id !== lutId),
    }));
  };

  const handlePushDrive = async () => {
    if (!onSyncBrandKitToDrive) return;
    setSyncBusy('push');
    setSyncStatus(null);
    try {
      const clean = normalizeDraft(draft);
      const res = await onSyncBrandKitToDrive(clean);
      const next: StudioBrandKit = {
        ...clean,
        driveSyncFileId: res.fileId,
        lastSyncedAt: res.syncedAt,
      };
      setDraft(next);
      onSaveBrandKit(next);
      setSyncStatus(`Synced ${BRAND_KIT_DRIVE_FILENAME} to Google Drive.`);
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Google Drive sync failed.');
    } finally {
      setSyncBusy(null);
    }
  };

  const handlePullDrive = async () => {
    if (!onPullBrandKitFromDrive) return;
    setSyncBusy('pull');
    setSyncStatus(null);
    try {
      const pulled = await onPullBrandKitFromDrive();
      setDraft(pulled);
      onSaveBrandKit(pulled);
      setSyncStatus(`Pulled Team Brand Kit "${pulled.brandName}" from Google Drive.`);
    } catch (err) {
      setSyncStatus(err instanceof Error ? err.message : 'Could not pull Team Brand Kit.');
    } finally {
      setSyncBusy(null);
    }
  };

  const handleExportJson = () => {
    const json = serializeBrandKitForDrive(normalizeDraft(draft));
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = BRAND_KIT_DRIVE_FILENAME;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const imported = parseBrandKitFromDriveJson(raw);
      setDraft(imported);
      setSyncStatus(`Imported brand kit "${imported.brandName}" from JSON.`);
    } catch {
      setSyncStatus('Could not parse brand kit JSON file.');
    }
  };

  const customLuts = draft.customLuts ?? [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Team Brand Kit, 3D LUT Packs and Safe-Zone Guides"
      data-testid="brand-kit-modal"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-blue-600 text-white flex items-center justify-center">
              <Palette className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Team Brand Kit, 3D LUT Packs &amp; Safe-Zone Guides
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sync brand colors, fonts, intro/outro bumpers, and .cube 3D LUTs across Google Drive workspaces
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close brand kit"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Cloud-Synced Team Brand Kit Bar */}
          <div className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/60 dark:bg-blue-950/30 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Google Drive Shared Team Brand Kit ({BRAND_KIT_DRIVE_FILENAME})
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {draft.lastSyncedAt
                    ? `Last synced ${new Date(draft.lastSyncedAt).toLocaleString()}`
                    : 'Push or pull your team kit JSON so every editor shares identical fonts, colors, bumpers & LUTs.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="brand-kit-drive-push-btn"
                  disabled={!canSyncDrive || !onSyncBrandKitToDrive || syncBusy !== null}
                  onClick={() => void handlePushDrive()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-semibold hover:bg-blue-700 disabled:opacity-45"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {syncBusy === 'push' ? 'Syncing...' : 'Push to Drive'}
                </button>
                <button
                  type="button"
                  data-testid="brand-kit-drive-pull-btn"
                  disabled={!canSyncDrive || !onPullBrandKitFromDrive || syncBusy !== null}
                  onClick={() => void handlePullDrive()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-300 dark:border-blue-800 bg-white dark:bg-slate-900 text-[11px] font-semibold text-blue-700 dark:text-blue-300 disabled:opacity-45"
                >
                  <CloudDownload className="h-3.5 w-3.5" />
                  {syncBusy === 'pull' ? 'Pulling...' : 'Pull from Drive'}
                </button>
                <button
                  type="button"
                  data-testid="brand-kit-export-json-btn"
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </button>
                <button
                  type="button"
                  onClick={() => jsonImportInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import
                </button>
                <input
                  ref={jsonImportInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="hidden"
                  onChange={(e) => void handleImportJson(e)}
                />
              </div>
            </div>
            {syncStatus && (
              <p className="text-[11px] font-medium text-blue-800 dark:text-blue-200" data-testid="brand-kit-sync-status">
                {syncStatus}
              </p>
            )}
          </div>

          {/* 1-Click Brand Presets */}
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-2">
              Quick Brand Identity Presets
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {BRAND_KIT_PRESETS.map((preset) => {
                const isSelected =
                  draft.primaryColor.toUpperCase() === preset.primaryColor.toUpperCase() &&
                  draft.accentColor.toUpperCase() === preset.accentColor.toUpperCase();
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`brand-preset-${preset.id}`}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        primaryColor: preset.primaryColor,
                        accentColor: preset.accentColor,
                        fontFamily: preset.fontFamily ?? prev.fontFamily,
                        activeLutId: preset.activeLutId ?? prev.activeLutId,
                        defaultKaraokeStyle: preset.defaultKaraokeStyle,
                        defaultOverlayStyle: preset.defaultOverlayStyle,
                      }))
                    }
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {preset.label}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {preset.tagline}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className="h-5 w-5 rounded-full border border-white/40 shadow-xs"
                        style={{ backgroundColor: preset.primaryColor }}
                      />
                      <span
                        className="h-5 w-5 rounded-full border border-white/40 shadow-xs"
                        style={{ backgroundColor: preset.accentColor }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Brand Identity, Typography & Bumpers */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Brand / Channel Name
              </span>
              <input
                type="text"
                value={draft.brandName}
                onChange={(e) => setDraft((prev) => ({ ...prev, brandName: e.target.value }))}
                data-testid="brand-kit-name-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Default Watermark Text
              </span>
              <input
                type="text"
                value={draft.defaultWatermarkText}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, defaultWatermarkText: e.target.value }))
                }
                data-testid="brand-kit-watermark-input"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Primary Brand Color
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draft.primaryColor}
                  onChange={(e) => setDraft((prev) => ({ ...prev, primaryColor: e.target.value }))}
                  className="h-9 w-11 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.primaryColor}
                  onChange={(e) => setDraft((prev) => ({ ...prev, primaryColor: e.target.value }))}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Caption Highlight Accent
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={draft.accentColor}
                  onChange={(e) => setDraft((prev) => ({ ...prev, accentColor: e.target.value }))}
                  className="h-9 w-11 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent cursor-pointer"
                />
                <input
                  type="text"
                  value={draft.accentColor}
                  onChange={(e) => setDraft((prev) => ({ ...prev, accentColor: e.target.value }))}
                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Team Brand Font Family
              </span>
              <select
                value={draft.fontFamily ?? 'Plus Jakarta Sans'}
                data-testid="brand-kit-font-select"
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    fontFamily: e.target.value as BrandFontFamily,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {BRAND_FONT_OPTIONS.map((font) => (
                  <option key={font} value={font}>
                    {font}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Default Karaoke Style
              </span>
              <select
                value={draft.defaultKaraokeStyle}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    defaultKaraokeStyle: e.target.value as KaraokeCaptionStyle,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {KARAOKE_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Default Clip Title Theme
              </span>
              <select
                value={draft.defaultOverlayStyle}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    defaultOverlayStyle: e.target.value as OverlayStylePreset,
                  }))
                }
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
              >
                {OVERLAY_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Film className="h-3 w-3 text-blue-500" />
                  Intro Bumper
                </span>
                <select
                  value={draft.introClipFileId ?? ''}
                  data-testid="brand-kit-intro-select"
                  onChange={(e) => {
                    const f = visualFiles.find((v) => v.id === e.target.value);
                    setDraft((prev) => ({
                      ...prev,
                      introClipFileId: f?.id ?? '',
                      introClipName: f?.name ?? '',
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">None</option>
                  {visualFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <Film className="h-3 w-3 text-indigo-500" />
                  Outro Bumper
                </span>
                <select
                  value={draft.outroClipFileId ?? ''}
                  data-testid="brand-kit-outro-select"
                  onChange={(e) => {
                    const f = visualFiles.find((v) => v.id === e.target.value);
                    setDraft((prev) => ({
                      ...prev,
                      outroClipFileId: f?.id ?? '',
                      outroClipName: f?.name ?? '',
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">None</option>
                  {visualFiles.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {/* 3D LUT Color Grading Packs (.cube) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-amber-500" />
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    3D LUT Color Grading Packs (.cube Trilinear Engine)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Applied live in canvas preview and burned into final MP4/WebM exports
                  </p>
                </div>
              </div>
              <button
                type="button"
                data-testid="brand-kit-upload-cube-btn"
                onClick={() => cubeFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload .cube 3D LUT
              </button>
              <input
                ref={cubeFileInputRef}
                type="file"
                accept=".cube,.txt"
                className="hidden"
                onChange={(e) => void handleCubeFileUpload(e)}
              />
            </div>

            {lutMessage && (
              <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                {lutMessage}
              </p>
            )}
            {lutError && (
              <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{lutError}</p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              <button
                type="button"
                data-testid="brand-lut-option-none"
                onClick={() => setDraft((prev) => ({ ...prev, activeLutId: '' }))}
                className={`rounded-lg border p-2.5 text-left transition-colors ${
                  !draft.activeLutId
                    ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                }`}
              >
                <p className="text-xs font-semibold text-slate-900 dark:text-white">No 3D LUT (Neutral)</p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Original camera colors &amp; clip filter only
                </p>
              </button>

              {BUILT_IN_3D_LUTS.map((lut) => {
                const active = draft.activeLutId === lut.id;
                return (
                  <button
                    key={lut.id}
                    type="button"
                    data-testid={`brand-lut-option-${lut.id}`}
                    onClick={() => setDraft((prev) => ({ ...prev, activeLutId: lut.id }))}
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">{lut.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                      {lut.tagline}
                    </p>
                  </button>
                );
              })}

              {customLuts.map((lut) => {
                const active = draft.activeLutId === lut.id;
                return (
                  <div
                    key={lut.id}
                    onClick={() => setDraft((prev) => ({ ...prev, activeLutId: lut.id }))}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setDraft((prev) => ({ ...prev, activeLutId: lut.id }));
                      }
                    }}
                    className={`cursor-pointer rounded-lg border p-2.5 text-left transition-colors flex items-start justify-between gap-2 ${
                      active
                        ? 'border-amber-500 bg-amber-50 dark:bg-amber-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {lut.name}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                        Custom .cube ({lut.size}³)
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveCustomLut(lut.id);
                      }}
                      aria-label={`Delete ${lut.name}`}
                      className="p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>

            {draft.activeLutId && (
              <label className="block space-y-1 pt-1">
                <div className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-semibold">3D LUT Blend Intensity</span>
                  <span className="font-mono font-semibold">
                    {Math.round((draft.lutIntensity ?? 0.85) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={draft.lutIntensity ?? 0.85}
                  data-testid="brand-kit-lut-intensity"
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, lutIntensity: Number(e.target.value) }))
                  }
                  className="w-full accent-amber-500"
                />
              </label>
            )}
          </div>

          {/* Preview-Only Safe-Zone Guide Selector */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <Eye className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Preview Canvas Safe-Zone Mask (Never Burned Into Exports)
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {SAFE_ZONE_GUIDE_OPTIONS.map((opt) => {
                const active = draft.safeZoneGuide === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    data-testid={`safe-zone-option-${opt.id}`}
                    onClick={() =>
                      setDraft((prev) => ({ ...prev, safeZoneGuide: opt.id as SafeZoneGuideMode }))
                    }
                    className={`rounded-lg border p-2.5 text-left transition-colors ${
                      active
                        ? 'border-emerald-500 bg-emerald-50 dark:bg-emerald-950/40'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <p className="text-xs font-semibold text-slate-900 dark:text-white">
                      {opt.label}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {opt.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSave}
              data-testid="brand-kit-save-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100"
            >
              <Check className="h-3.5 w-3.5" />
              Save Defaults
            </button>
            <button
              type="button"
              onClick={handleApplyAll}
              data-testid="brand-kit-apply-timeline-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 shadow-xs"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Save &amp; Apply to Timeline
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
