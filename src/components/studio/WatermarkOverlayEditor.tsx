import React, { useEffect, useRef, useState } from 'react';
import {
  Image as ImageIcon,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AspectRatioOption,
  DriveFile,
  WatermarkBackdropStyle,
  WatermarkConfig,
  WatermarkMode,
  WatermarkPosition,
} from '../../types/drive';
import {
  drawWatermarkOnCanvas,
  loadWatermarkLogoImage,
  readAndRasterizeLogoFile,
  resolveWatermarkTextContrastHint,
  snapWatermarkOffsetPct,
  WATERMARK_FONT_OPTIONS,
  WATERMARK_POSITIONS,
} from '../../lib/studioTemplates';
import { fetchMediaBlobUrl } from '../../lib/driveApi';
import type { StudioBrandKit } from '../../lib/brandKit';

interface WatermarkOverlayEditorProps {
  watermark: WatermarkConfig;
  onChangeWatermark: (next: WatermarkConfig) => void;
  aspectRatio?: AspectRatioOption;
  totalDurationSec?: number;
  imageFilesInBank?: DriveFile[];
  brandKit?: StudioBrandKit;
  onNotify?: (toast: {
    variant: 'success' | 'info' | 'warning' | 'error';
    title: string;
    description?: string;
  }) => void;
}

const POSITION_LABELS: Record<WatermarkPosition, string> = {
  'top-left': 'TL',
  'top-center': 'TC',
  'top-right': 'TR',
  'center-left': 'CL',
  center: 'C',
  'center-right': 'CR',
  'bottom-left': 'BL',
  'bottom-center': 'BC',
  'bottom-right': 'BR',
};

const BACKDROP_OPTIONS: ReadonlyArray<{ id: WatermarkBackdropStyle; label: string }> = [
  { id: 'none', label: 'None' },
  { id: 'pill-dark', label: 'Dark Pill' },
  { id: 'pill-light', label: 'Light Pill' },
  { id: 'blur-bar', label: 'Glass Bar' },
];

type PreviewSurfaceMode = 'dark' | 'light' | 'sunset' | 'checker';

const PREVIEW_SURFACE_OPTIONS: ReadonlyArray<{ id: PreviewSurfaceMode; label: string }> = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'sunset', label: 'Warm' },
  { id: 'checker', label: 'Alpha' },
];

export const WatermarkOverlayEditor: React.FC<WatermarkOverlayEditorProps> = ({
  watermark,
  onChangeWatermark,
  aspectRatio = '16:9',
  totalDurationSec = 30,
  imageFilesInBank = [],
  brandKit,
  onNotify,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [previewLogoImg, setPreviewLogoImg] = useState<HTMLImageElement | null>(null);
  const [previewSurface, setPreviewSurface] = useState<PreviewSurfaceMode>('dark');
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    originOffsetX: number;
    originOffsetY: number;
  } | null>(null);
  const [previewTimeSec, setPreviewTimeSec] = useState<number>(
    Math.max(0, Math.min(totalDurationSec || 10, (watermark.startSec ?? 0) + (watermark.fadeSec ?? 0) + 0.5))
  );

  const mode: WatermarkMode = watermark.mode ?? 'text';
  const showLogoControls = mode === 'logo' || mode === 'both';
  const showTextControls = mode === 'text' || mode === 'both';
  const effectiveDuration = Math.max(1, totalDurationSec || 30);
  const contrastHint = resolveWatermarkTextContrastHint(watermark);
  const missingLogoInLogoMode =
    watermark.enabled && mode === 'logo' && !watermark.logoDataUrl && !watermark.logoFileId;

  // Preload active logo image for accurate live canvas preview
  useEffect(() => {
    let cancelled = false;
    if (!watermark.logoDataUrl) {
      setPreviewLogoImg(null);
      return;
    }
    void loadWatermarkLogoImage(watermark.logoDataUrl).then((img) => {
      if (!cancelled) setPreviewLogoImg(img);
    });
    return () => {
      cancelled = true;
    };
  }, [watermark.logoDataUrl]);

  // Draw pixel-accurate preview using the exact same canvas renderer used in video export
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const width = aspectRatio === '9:16' ? 270 : aspectRatio === '1:1' ? 360 : 480;
    const height = aspectRatio === '9:16' ? 480 : aspectRatio === '1:1' ? 360 : 270;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Preview frame surface backdrop for checking readability across scenes
    if (previewSurface === 'light') {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#F8FAFC');
      grad.addColorStop(0.5, '#E2E8F0');
      grad.addColorStop(1, '#CBD5E1');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    } else if (previewSurface === 'sunset') {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#431407');
      grad.addColorStop(0.5, '#9A3412');
      grad.addColorStop(1, '#1E1B4B');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    } else if (previewSurface === 'checker') {
      const tile = 16;
      for (let y = 0; y < height; y += tile) {
        for (let x = 0; x < width; x += tile) {
          ctx.fillStyle = (Math.floor(x / tile) + Math.floor(y / tile)) % 2 === 0 ? '#334155' : '#475569';
          ctx.fillRect(x, y, tile, tile);
        }
      }
    } else {
      const grad = ctx.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, '#0F172A');
      grad.addColorStop(0.5, '#1E293B');
      grad.addColorStop(1, '#090D16');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }

    // Subtle grid lines (highlighted blue when dragging & snapped to 0%)
    const guideColor =
      previewSurface === 'light' ? 'rgba(15,23,42,0.16)' : 'rgba(148,163,184,0.16)';
    const snappedX = Math.abs(watermark.offsetXPct ?? 0) === 0;
    const snappedY = Math.abs(watermark.offsetYPct ?? 0) === 0;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = isDraggingCanvas && snappedX ? 'rgba(59,130,246,0.8)' : guideColor;
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.stroke();
    ctx.strokeStyle = isDraggingCanvas && snappedY ? 'rgba(59,130,246,0.8)' : guideColor;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Title-safe inner guide
    const safePadX = Math.round(width * 0.05);
    const safePadY = Math.round(height * 0.05);
    ctx.strokeStyle = guideColor;
    ctx.strokeRect(safePadX, safePadY, width - safePadX * 2, height - safePadY * 2);

    if (watermark.enabled) {
      drawWatermarkOnCanvas(ctx, width, height, watermark, {
        timelineTimeSec: previewTimeSec,
        totalDurationSec: effectiveDuration,
        logoImage: previewLogoImg,
      });
    } else {
      ctx.fillStyle = previewSurface === 'light' ? 'rgba(15,23,42,0.6)' : 'rgba(148,163,184,0.65)';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Watermark & Logo Disabled', width / 2, height / 2);
    }
  }, [
    watermark,
    aspectRatio,
    previewLogoImg,
    previewTimeSec,
    effectiveDuration,
    previewSurface,
    isDraggingCanvas,
  ]);

  const handlePreviewPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!watermark.enabled || watermark.tiled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDraggingCanvas(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      originOffsetX: watermark.offsetXPct ?? 0,
      originOffsetY: watermark.offsetYPct ?? 0,
    };
  };

  const handlePreviewPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragStartRef.current;
    if (!drag || !watermark.enabled || watermark.tiled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dxPct = ((e.clientX - drag.clientX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.clientY) / rect.height) * 100;
    const nextX = snapWatermarkOffsetPct(drag.originOffsetX + dxPct);
    const nextY = snapWatermarkOffsetPct(drag.originOffsetY + dyPct);
    if (nextX !== (watermark.offsetXPct ?? 0) || nextY !== (watermark.offsetYPct ?? 0)) {
      onChangeWatermark({
        ...watermark,
        offsetXPct: nextX,
        offsetYPct: nextY,
      });
    }
  };

  const handlePreviewPointerEnd = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragStartRef.current) {
      dragStartRef.current = null;
      setIsDraggingCanvas(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
  };

  const handleUploadLocalLogo = async (file: File) => {
    setLogoError(null);
    setLogoUploading(true);
    try {
      const optimized = await readAndRasterizeLogoFile(file);
      const nextMode: WatermarkMode =
        mode === 'text' ? 'both' : mode;
      onChangeWatermark({
        ...watermark,
        enabled: true,
        mode: nextMode,
        logoDataUrl: optimized.dataUrl,
        logoFileId: undefined,
        logoFileName: file.name,
        logoScalePct: watermark.logoScalePct ?? 12,
      });
      onNotify?.({
        variant: 'success',
        title: 'Logo uploaded',
        description: `Embedded "${file.name}" (${optimized.width}×${optimized.height}) for live preview & export.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load logo image.';
      setLogoError(msg);
      onNotify?.({
        variant: 'error',
        title: 'Logo upload failed',
        description: msg,
      });
    } finally {
      setLogoUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSelectDriveLogo = async (fileId: string) => {
    if (!fileId) return;
    const driveFile = imageFilesInBank.find((f) => f.id === fileId);
    if (!driveFile) return;
    setLogoError(null);
    setLogoUploading(true);
    try {
      const url = await fetchMediaBlobUrl(driveFile);
      const resp = await fetch(url);
      if (!resp.ok) throw new Error('Could not fetch image from Google Drive.');
      const blob = await resp.blob();
      const logoFileObj = new File([blob], driveFile.name, {
        type: blob.type || driveFile.mimeType || 'image/png',
      });
      const optimized = await readAndRasterizeLogoFile(logoFileObj);
      const nextMode: WatermarkMode = mode === 'text' ? 'both' : mode;
      onChangeWatermark({
        ...watermark,
        enabled: true,
        mode: nextMode,
        logoDataUrl: optimized.dataUrl,
        logoFileId: driveFile.id,
        logoFileName: driveFile.name,
        logoScalePct: watermark.logoScalePct ?? 12,
      });
      onNotify?.({
        variant: 'success',
        title: 'Drive logo applied',
        description: `Using "${driveFile.name}" as your watermark logo overlay.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed loading Drive image.';
      setLogoError(msg);
      onNotify?.({
        variant: 'error',
        title: 'Could not apply Drive logo',
        description: msg,
      });
    } finally {
      setLogoUploading(false);
    }
  };

  const handleApplyBrandKit = () => {
    if (!brandKit) return;
    onChangeWatermark({
      ...watermark,
      enabled: true,
      text: brandKit.defaultWatermarkText || brandKit.brandName || watermark.text,
      fontFamily: brandKit.fontFamily || watermark.fontFamily || 'Plus Jakarta Sans',
      textColor: '#FFFFFF',
      backdropStyle: watermark.backdropStyle || 'pill-dark',
    });
    onNotify?.({
      variant: 'info',
      title: 'Brand Kit synced to watermark',
      description: `Applied "${brandKit.brandName}" name and typography.`,
    });
  };

  const handleResetTransform = () => {
    onChangeWatermark({
      ...watermark,
      marginPct: 4,
      offsetXPct: 0,
      offsetYPct: 0,
      rotationDeg: 0,
      tiled: false,
      tileGapPct: 28,
      startSec: undefined,
      endSec: undefined,
      fadeSec: 0,
    });
  };

  const swatches = [
    '#FFFFFF',
    '#0F172A',
    brandKit?.primaryColor || '#2563EB',
    brandKit?.accentColor || '#FACC15',
  ];

  const hasTimingRange =
    Boolean(watermark.startSec && watermark.startSec > 0) ||
    Boolean(watermark.endSec && watermark.endSec > 0) ||
    Boolean(watermark.fadeSec && watermark.fadeSec > 0);

  return (
    <div
      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-4"
      data-testid="watermark-overlay-editor"
    >
      {/* Header row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Customizable Watermark &amp; Logo Overlay
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Burned into live preview, WebCodecs MP4, MediaRecorder WebM, and background render queue exports.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {brandKit && (
            <button
              type="button"
              onClick={handleApplyBrandKit}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Sparkles className="h-3 w-3 text-blue-600 dark:text-blue-400" />
              Brand Kit
            </button>
          )}
          <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              data-testid="watermark-enabled-toggle"
              checked={watermark.enabled}
              onChange={(e) =>
                onChangeWatermark({ ...watermark, enabled: e.target.checked })
              }
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-600"
            />
            Enable
          </label>
        </div>
      </div>

      {/* Live Pixel-Accurate Canvas Preview */}
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500 dark:text-slate-400">
          <span>
            EXPORT PREVIEW · {aspectRatio}
            {watermark.enabled && !watermark.tiled ? ' · DRAG TO NUDGE' : ''}
          </span>
          <div className="flex items-center gap-1">
            {PREVIEW_SURFACE_OPTIONS.map((surf) => (
              <button
                key={surf.id}
                type="button"
                data-testid={`watermark-surface-${surf.id}`}
                onClick={() => setPreviewSurface(surf.id)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-sans font-medium transition-colors ${
                  previewSurface === surf.id
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-200/80 text-slate-600 hover:bg-slate-300/80 dark:bg-slate-700/70 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {surf.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex justify-center rounded-lg border border-slate-300/80 dark:border-slate-700 bg-slate-950/95 p-2">
          <canvas
            ref={previewCanvasRef}
            data-testid="watermark-preview-canvas"
            onPointerDown={handlePreviewPointerDown}
            onPointerMove={handlePreviewPointerMove}
            onPointerUp={handlePreviewPointerEnd}
            onPointerCancel={handlePreviewPointerEnd}
            className={`rounded-md shadow-inner select-none touch-none ${
              watermark.enabled && !watermark.tiled
                ? isDraggingCanvas
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
                : 'cursor-default'
            } ${
              aspectRatio === '9:16'
                ? 'h-48 w-auto'
                : aspectRatio === '1:1'
                  ? 'h-44 w-auto'
                  : 'h-40 w-full max-w-[480px] object-contain'
            }`}
          />
        </div>
        {contrastHint?.isLowContrast && (
          <div
            data-testid="watermark-contrast-warning"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/80 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-200"
          >
            <span>
              Low text contrast ({contrastHint.ratio}:1) against selected backdrop pill.
            </span>
            <button
              type="button"
              onClick={() =>
                onChangeWatermark({
                  ...watermark,
                  textColor: contrastHint.suggestedColor,
                })
              }
              className="rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700"
            >
              Fix Contrast
            </button>
          </div>
        )}
        {missingLogoInLogoMode && (
          <p className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 px-2.5 py-1.5 text-[11px] text-blue-700 dark:text-blue-300">
            Upload a logo file or select a Google Drive image below to display your watermark logo.
          </p>
        )}
        {hasTimingRange && (
          <div className="flex items-center gap-2 pt-0.5">
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Preview t={previewTimeSec.toFixed(1)}s
            </span>
            <input
              type="range"
              min={0}
              max={effectiveDuration}
              step={0.1}
              value={Math.min(previewTimeSec, effectiveDuration)}
              onChange={(e) => setPreviewTimeSec(Number(e.target.value))}
              className="flex-1 accent-blue-600"
            />
            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
              {effectiveDuration.toFixed(1)}s
            </span>
          </div>
        )}
      </div>

      {/* Mode Switcher */}
      <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1">
        {(
          [
            { id: 'text', label: 'Text Only' },
            { id: 'logo', label: 'Logo Image' },
            { id: 'both', label: 'Logo + Text' },
          ] as const
        ).map((m) => (
          <button
            key={m.id}
            type="button"
            data-testid={`watermark-mode-${m.id}`}
            onClick={() => onChangeWatermark({ ...watermark, mode: m.id })}
            className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
              mode === m.id
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {/* Logo Image Section */}
      {showLogoControls && (
        <div
          className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-3"
          data-testid="watermark-logo-section"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              {watermark.logoDataUrl ? (
                <img
                  src={watermark.logoDataUrl}
                  alt={watermark.logoFileName || 'Watermark logo'}
                  className="h-10 w-10 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-800 object-contain p-0.5 shrink-0"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-slate-400 shrink-0">
                  <ImageIcon className="h-4 w-4" />
                </div>
              )}
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                  {watermark.logoFileName || (watermark.logoDataUrl ? 'Custom Logo Embedded' : 'No logo selected')}
                </p>
                <p className="text-[10px] text-slate-500 dark:text-slate-400">
                  PNG, JPG, WebP, GIF, or SVG (max 2 MB, auto-optimized to 512px)
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
                className="hidden"
                data-testid="watermark-logo-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUploadLocalLogo(file);
                }}
              />
              <button
                type="button"
                disabled={logoUploading}
                data-testid="watermark-upload-logo-btn"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="h-3 w-3" />
                {logoUploading ? 'Loading…' : 'Upload Logo'}
              </button>
              {watermark.logoDataUrl && (
                <button
                  type="button"
                  aria-label="Remove logo image"
                  onClick={() =>
                    onChangeWatermark({
                      ...watermark,
                      logoDataUrl: undefined,
                      logoFileId: undefined,
                      logoFileName: undefined,
                    })
                  }
                  className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {imageFilesInBank.length > 0 && (
            <div>
              <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                Or pick an image from your Google Drive Media Bank
              </label>
              <select
                value={watermark.logoFileId || ''}
                onChange={(e) => void handleSelectDriveLogo(e.target.value)}
                disabled={logoUploading}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
              >
                <option value="">Choose a Drive image…</option>
                {imageFilesInBank.map((imgFile) => (
                  <option key={imgFile.id} value={imgFile.id}>
                    {imgFile.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {logoError && (
            <p className="text-[11px] text-red-600 dark:text-red-400">{logoError}</p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                Logo Size ({watermark.logoScalePct ?? 12}% height)
              </label>
              <input
                type="range"
                min={4}
                max={35}
                step={1}
                value={watermark.logoScalePct ?? 12}
                onChange={(e) =>
                  onChangeWatermark({
                    ...watermark,
                    logoScalePct: Number(e.target.value),
                  })
                }
                className="w-full accent-blue-600"
              />
            </div>
            {mode === 'both' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Logo &amp; Text Arrangement
                </label>
                <div className="flex items-center gap-1.5">
                  {(['left', 'top'] as const).map((layout) => (
                    <button
                      key={layout}
                      type="button"
                      onClick={() => onChangeWatermark({ ...watermark, logoLayout: layout })}
                      className={`flex-1 rounded-lg border py-1 text-[11px] font-medium ${
                        (watermark.logoLayout ?? 'left') === layout
                          ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {layout === 'left' ? 'Logo Left' : 'Logo Above'}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Text Styling Section */}
      {showTextControls && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Watermark Text
            </label>
            <input
              type="text"
              value={watermark.text}
              maxLength={64}
              onChange={(e) =>
                onChangeWatermark({ ...watermark, text: e.target.value })
              }
              placeholder="© Your Brand"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Font Family
            </label>
            <select
              value={watermark.fontFamily || 'Plus Jakarta Sans'}
              onChange={(e) =>
                onChangeWatermark({ ...watermark, fontFamily: e.target.value })
              }
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
            >
              {WATERMARK_FONT_OPTIONS.map((font) => (
                <option key={font} value={font}>
                  {font}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Text Size
            </label>
            <div className="flex items-center gap-1.5">
              {(['sm', 'md', 'lg'] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => onChangeWatermark({ ...watermark, size: sz })}
                  className={`flex-1 rounded-lg border py-1.5 text-xs font-medium uppercase ${
                    watermark.size === sz
                      ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
              Text Color
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label="Watermark text color"
                value={watermark.textColor || '#FFFFFF'}
                onChange={(e) =>
                  onChangeWatermark({
                    ...watermark,
                    textColor: e.target.value.toUpperCase(),
                  })
                }
                className="h-7 w-9 cursor-pointer rounded border border-slate-300 dark:border-slate-700 bg-transparent p-0.5"
              />
              {swatches.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Set watermark color ${hex}`}
                  onClick={() => onChangeWatermark({ ...watermark, textColor: hex.toUpperCase() })}
                  style={{ backgroundColor: hex }}
                  className={`h-6 w-6 rounded-full border ${
                    (watermark.textColor || '#FFFFFF').toUpperCase() === hex.toUpperCase()
                      ? 'border-blue-500 ring-2 ring-blue-500/40'
                      : 'border-slate-300 dark:border-slate-600'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Backdrop Pill Style */}
      <div>
        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
          Backdrop Style
        </label>
        <div className="grid grid-cols-4 gap-1.5">
          {BACKDROP_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeWatermark({ ...watermark, backdropStyle: opt.id })}
              className={`rounded-lg border py-1.5 text-[11px] font-medium ${
                (watermark.backdropStyle ?? 'none') === opt.id
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Placement Grid & Transform */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[140px_1fr]">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
              Anchor (3×3)
            </label>
          </div>
          <div className="grid grid-cols-3 gap-1">
            {WATERMARK_POSITIONS.map((pos) => {
              const active = !watermark.tiled && watermark.position === pos;
              return (
                <button
                  key={pos}
                  type="button"
                  disabled={Boolean(watermark.tiled)}
                  data-testid={`watermark-pos-${pos}`}
                  onClick={() => onChangeWatermark({ ...watermark, position: pos, tiled: false })}
                  className={`h-8 rounded-md border text-[10px] font-mono font-semibold transition-colors disabled:opacity-35 ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {POSITION_LABELS[pos]}
                </button>
              );
            })}
          </div>
          <label className="mt-2.5 inline-flex items-center gap-1.5 cursor-pointer text-[11px] font-medium text-slate-700 dark:text-slate-200">
            <input
              type="checkbox"
              data-testid="watermark-tiled-toggle"
              checked={Boolean(watermark.tiled)}
              onChange={(e) =>
                onChangeWatermark({
                  ...watermark,
                  tiled: e.target.checked,
                  rotationDeg:
                    e.target.checked && !watermark.rotationDeg ? -26 : watermark.rotationDeg,
                })
              }
              className="h-3.5 w-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-600"
            />
            Tiled Proof Pattern
          </label>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-0.5">
              Opacity ({Math.round(watermark.opacity * 100)}%)
            </label>
            <input
              type="range"
              min={10}
              max={100}
              step={2}
              value={Math.round(watermark.opacity * 100)}
              onChange={(e) =>
                onChangeWatermark({
                  ...watermark,
                  opacity: Number(e.target.value) / 100,
                })
              }
              className="w-full accent-blue-600"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-0.5">
              Rotation ({watermark.rotationDeg ?? 0}°)
            </label>
            <input
              type="range"
              min={-45}
              max={45}
              step={1}
              value={watermark.rotationDeg ?? 0}
              onChange={(e) =>
                onChangeWatermark({
                  ...watermark,
                  rotationDeg: Number(e.target.value),
                })
              }
              className="w-full accent-blue-600"
            />
          </div>
          {watermark.tiled ? (
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                Tile Spacing ({watermark.tileGapPct ?? 28}%)
              </label>
              <input
                type="range"
                min={12}
                max={50}
                step={1}
                value={watermark.tileGapPct ?? 28}
                onChange={(e) =>
                  onChangeWatermark({
                    ...watermark,
                    tileGapPct: Number(e.target.value),
                  })
                }
                className="w-full accent-blue-600"
              />
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-0.5">
                  Margin ({watermark.marginPct ?? 4}%)
                </label>
                <input
                  type="range"
                  min={1}
                  max={15}
                  step={0.5}
                  value={watermark.marginPct ?? 4}
                  onChange={(e) =>
                    onChangeWatermark({
                      ...watermark,
                      marginPct: Number(e.target.value),
                    })
                  }
                  className="w-full accent-blue-600"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Offset X ({watermark.offsetXPct ?? 0}%)
                  </label>
                  <input
                    type="range"
                    min={-20}
                    max={20}
                    step={0.5}
                    value={watermark.offsetXPct ?? 0}
                    onChange={(e) =>
                      onChangeWatermark({
                        ...watermark,
                        offsetXPct: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
                    Offset Y ({watermark.offsetYPct ?? 0}%)
                  </label>
                  <input
                    type="range"
                    min={-20}
                    max={20}
                    step={0.5}
                    value={watermark.offsetYPct ?? 0}
                    onChange={(e) =>
                      onChangeWatermark({
                        ...watermark,
                        offsetYPct: Number(e.target.value),
                      })
                    }
                    className="w-full accent-blue-600"
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Timing & Smooth Fade */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
            Visibility Timing &amp; Fade
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                onChangeWatermark({
                  ...watermark,
                  startSec: undefined,
                  endSec: undefined,
                })
              }
              className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Full Video
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeWatermark({
                  ...watermark,
                  startSec: 0,
                  endSec: Math.min(effectiveDuration, 5),
                  fadeSec: watermark.fadeSec || 0.5,
                });
                setPreviewTimeSec(1.5);
              }}
              className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              First 5s
            </button>
            <button
              type="button"
              onClick={() => {
                const start = Math.max(0, Number((effectiveDuration - 5).toFixed(1)));
                onChangeWatermark({
                  ...watermark,
                  startSec: start,
                  endSec: Number(effectiveDuration.toFixed(1)),
                  fadeSec: watermark.fadeSec || 0.5,
                });
                setPreviewTimeSec(start + 2);
              }}
              className="rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Last 5s
            </button>
            <button
              type="button"
              onClick={handleResetTransform}
              title="Reset position, rotation, tiling, and timing"
              className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700 px-2 py-0.5 text-[10px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
            >
              <RotateCcw className="h-2.5 w-2.5" />
              Reset
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
              Start (s)
            </label>
            <input
              type="number"
              min={0}
              step={0.5}
              value={watermark.startSec ?? ''}
              placeholder="0"
              onChange={(e) => {
                const v = e.target.value === '' ? undefined : Math.max(0, Number(e.target.value));
                onChangeWatermark({ ...watermark, startSec: v });
              }}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
              End (s, blank = all)
            </label>
            <input
              type="number"
              min={0}
              step={0.5}
              value={watermark.endSec ?? ''}
              placeholder="End"
              onChange={(e) => {
                const v = e.target.value === '' ? undefined : Math.max(0, Number(e.target.value));
                onChangeWatermark({ ...watermark, endSec: v });
              }}
              className="w-full rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 dark:text-slate-400 mb-0.5">
              Fade ({(watermark.fadeSec ?? 0).toFixed(1)}s)
            </label>
            <input
              type="range"
              min={0}
              max={3}
              step={0.1}
              value={watermark.fadeSec ?? 0}
              onChange={(e) =>
                onChangeWatermark({ ...watermark, fadeSec: Number(e.target.value) })
              }
              className="w-full mt-1.5 accent-blue-600"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
