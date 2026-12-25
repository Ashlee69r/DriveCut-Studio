import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  ExternalLink,
  Film,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { fetchMediaBlobUrl } from '../lib/driveApi';
import {
  formatBytes,
  formatRelativeDate,
  getEffectiveMimeType,
  getMediaKind,
  getSafeExternalUrl,
} from '../lib/format';

interface MediaPreviewModalProps {
  file: DriveFile | null;
  comparableFiles?: DriveFile[];
  onClose: () => void;
  onAddToMediaBank?: (file: DriveFile) => void;
}

export const MediaPreviewModal: React.FC<MediaPreviewModalProps> = ({
  file,
  comparableFiles = [],
  onClose,
  onAddToMediaBank,
}) => {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [compareEnabled, setCompareEnabled] = useState(false);
  const [compareFileId, setCompareFileId] = useState<string>('');
  const [compareBlobUrl, setCompareBlobUrl] = useState<string | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [imageCompareLayout, setImageCompareLayout] = useState<'wipe' | 'side-by-side'>('wipe');
  const [wipePercent, setWipePercent] = useState(50);
  const [syncedPlaying, setSyncedPlaying] = useState(false);

  const videoARef = useRef<HTMLVideoElement | null>(null);
  const videoBRef = useRef<HTMLVideoElement | null>(null);

  const effectiveMime = file ? getEffectiveMimeType(file) : '';
  const mediaKind = getMediaKind(effectiveMime);
  const safeWebViewUrl = getSafeExternalUrl(file?.webViewLink);

  const sameKindCandidates = useMemo(() => {
    if (!file || (mediaKind !== 'image' && mediaKind !== 'video')) return [];
    return comparableFiles.filter(
      (candidate) =>
        candidate.id !== file.id &&
        getMediaKind(getEffectiveMimeType(candidate)) === mediaKind
    );
  }, [file, mediaKind, comparableFiles]);

  const compareFile = useMemo(
    () =>
      sameKindCandidates.find((c) => c.id === compareFileId) ??
      sameKindCandidates[0] ??
      null,
    [sameKindCandidates, compareFileId]
  );

  // Reset compare state when primary file changes
  useEffect(() => {
    setCompareEnabled(false);
    setCompareFileId('');
    setCompareBlobUrl(null);
    setCompareError(null);
    setWipePercent(50);
    setSyncedPlaying(false);
  }, [file?.id]);

  // Load primary media blob
  useEffect(() => {
    if (!file || !mediaKind) {
      setBlobUrl(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchMediaBlobUrl(file)
      .then((url) => {
        if (!cancelled) setBlobUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to stream media from Drive.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [file, mediaKind]);

  // Load comparison media blob when compare mode is active
  useEffect(() => {
    if (!compareEnabled || !compareFile) {
      setCompareBlobUrl(null);
      setCompareError(null);
      return;
    }

    let cancelled = false;
    setCompareLoading(true);
    setCompareError(null);
    fetchMediaBlobUrl(compareFile)
      .then((url) => {
        if (!cancelled) setCompareBlobUrl(url);
      })
      .catch((err) => {
        if (!cancelled) {
          setCompareError(
            err instanceof Error ? err.message : 'Unable to load comparison media.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) setCompareLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [compareEnabled, compareFile]);

  useEffect(() => {
    if (!file) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [file, onClose]);

  const handleToggleSyncedPlayback = () => {
    const a = videoARef.current;
    const b = videoBRef.current;
    if (!a || !b) return;
    if (syncedPlaying) {
      a.pause();
      b.pause();
      setSyncedPlaying(false);
    } else {
      const targetTime = Math.min(a.currentTime, b.duration || a.currentTime);
      b.currentTime = Number.isFinite(targetTime) ? targetTime : 0;
      Promise.all([a.play().catch(() => {}), b.play().catch(() => {})]).then(() => {
        setSyncedPlaying(true);
      });
    }
  };

  const handleRestartSyncedPlayback = () => {
    const a = videoARef.current;
    const b = videoBRef.current;
    if (a) a.currentTime = 0;
    if (b) b.currentTime = 0;
    if (syncedPlaying && a && b) {
      a.play().catch(() => {});
      b.play().catch(() => {});
    }
  };

  if (!file) return null;

  const canCompare = sameKindCandidates.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`flex w-full flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900 ${
          compareEnabled ? 'max-w-5xl' : 'max-w-3xl'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-base font-semibold text-slate-900 dark:text-slate-100">
              {file.name}
            </h2>
            <p className="mt-0.5 flex items-center gap-2 font-mono text-xs text-slate-500 dark:text-slate-400">
              <span>{formatBytes(file.size)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-sans">{formatRelativeDate(file.modifiedTime)}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canCompare && (
              <button
                type="button"
                data-testid="media-preview-compare-toggle"
                onClick={() => setCompareEnabled((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  compareEnabled
                    ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/50 dark:text-blue-300'
                    : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" />
                {compareEnabled ? 'Exit Compare' : 'Compare A/B'}
              </button>
            )}
            {mediaKind && onAddToMediaBank && (
              <button
                type="button"
                onClick={() => {
                  onAddToMediaBank(file);
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add to Media Bank
              </button>
            )}
            {safeWebViewUrl && (
              <a
                href={safeWebViewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open in Drive
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Close preview"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Compare toolbar when Compare Mode is enabled */}
        {compareEnabled && compareFile && (
          <div
            data-testid="media-preview-compare-bar"
            className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-950/70"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap">
                Compare against (B):
              </span>
              <select
                data-testid="media-preview-compare-select"
                value={compareFile.id}
                onChange={(e) => {
                  setCompareFileId(e.target.value);
                  setSyncedPlaying(false);
                }}
                className="max-w-xs truncate rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {sameKindCandidates.map((cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.name} ({formatBytes(cand.size)})
                  </option>
                ))}
              </select>
            </div>

            {mediaKind === 'image' ? (
              <div className="flex items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
                  <button
                    type="button"
                    onClick={() => setImageCompareLayout('wipe')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                      imageCompareLayout === 'wipe'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <SlidersHorizontal className="h-3 w-3" />
                    Split Wipe
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageCompareLayout('side-by-side')}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium ${
                      imageCompareLayout === 'side-by-side'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Columns2 className="h-3 w-3" />
                    Side by Side
                  </button>
                </div>
                {imageCompareLayout === 'wipe' && (
                  <label className="inline-flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    <span>Split {wipePercent}%</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={wipePercent}
                      onChange={(e) => setWipePercent(Number(e.target.value))}
                      aria-label="Image comparison wipe position"
                      className="w-24 accent-blue-600"
                    />
                  </label>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleSyncedPlayback}
                  disabled={!blobUrl || !compareBlobUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  {syncedPlaying ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      Pause Both
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      Play Synced
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleRestartSyncedPlayback}
                  disabled={!blobUrl || !compareBlobUrl}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restart
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex min-h-[340px] max-h-[70vh] items-center justify-center bg-slate-950 p-6 overflow-auto">
          {loading ? (
            <div className="flex flex-col items-center gap-2 text-sm text-slate-300">
              <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
              <span>Loading media from Google Drive...</span>
            </div>
          ) : error ? (
            <div className="max-w-md rounded-lg border border-red-900/50 bg-red-950/60 p-4 text-center text-xs text-red-200">
              {error}
            </div>
          ) : compareEnabled && compareFile && mediaKind === 'image' && blobUrl ? (
            compareLoading ? (
              <div className="flex flex-col items-center gap-2 text-sm text-slate-300">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span>Loading comparison image...</span>
              </div>
            ) : compareError || !compareBlobUrl ? (
              <div className="max-w-md rounded-lg border border-red-900/50 bg-red-950/60 p-4 text-center text-xs text-red-200">
                {compareError ?? 'Comparison image unavailable.'}
              </div>
            ) : imageCompareLayout === 'wipe' ? (
              <div className="relative flex max-h-[58vh] max-w-full select-none items-center justify-center overflow-hidden rounded-lg border border-slate-800 bg-black">
                <img
                  src={compareBlobUrl}
                  alt={`B: ${compareFile.name}`}
                  referrerPolicy="no-referrer"
                  className="max-h-[58vh] max-w-full object-contain"
                />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{ clipPath: `inset(0 ${100 - wipePercent}% 0 0)` }}
                >
                  <img
                    src={blobUrl}
                    alt={`A: ${file.name}`}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-blue-500 shadow"
                  style={{ left: `${wipePercent}%` }}
                />
                <span className="pointer-events-none absolute left-2.5 top-2.5 rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                  A · {file.name} ({formatBytes(file.size)})
                </span>
                <span className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-slate-900/80 px-2 py-0.5 text-[10px] font-semibold text-white">
                  B · {compareFile.name} ({formatBytes(compareFile.size)})
                </span>
              </div>
            ) : (
              <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col items-center gap-2">
                  <span className="truncate max-w-full font-mono text-[11px] text-slate-300">
                    A · {file.name} ({formatBytes(file.size)})
                  </span>
                  <img
                    src={blobUrl}
                    alt={file.name}
                    referrerPolicy="no-referrer"
                    className="max-h-[52vh] max-w-full rounded border border-slate-800 object-contain"
                  />
                </div>
                <div className="flex flex-col items-center gap-2">
                  <span className="truncate max-w-full font-mono text-[11px] text-slate-300">
                    B · {compareFile.name} ({formatBytes(compareFile.size)})
                  </span>
                  <img
                    src={compareBlobUrl}
                    alt={compareFile.name}
                    referrerPolicy="no-referrer"
                    className="max-h-[52vh] max-w-full rounded border border-slate-800 object-contain"
                  />
                </div>
              </div>
            )
          ) : compareEnabled && compareFile && mediaKind === 'video' && blobUrl ? (
            compareLoading ? (
              <div className="flex flex-col items-center gap-2 text-sm text-slate-300">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span>Loading comparison video...</span>
              </div>
            ) : compareError || !compareBlobUrl ? (
              <div className="max-w-md rounded-lg border border-red-900/50 bg-red-950/60 p-4 text-center text-xs text-red-200">
                {compareError ?? 'Comparison video unavailable.'}
              </div>
            ) : (
              <div className="grid w-full grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col items-center gap-2">
                  <span className="truncate max-w-full font-mono text-[11px] text-slate-300">
                    A · {file.name} ({formatBytes(file.size)})
                  </span>
                  <video
                    ref={videoARef}
                    src={blobUrl}
                    controls
                    onPause={() => setSyncedPlaying(false)}
                    className="max-h-[52vh] w-full rounded border border-slate-800 bg-black"
                  />
                </div>
                <div className="flex flex-col items-center gap-2">
                  <span className="truncate max-w-full font-mono text-[11px] text-slate-300">
                    B · {compareFile.name} ({formatBytes(compareFile.size)})
                  </span>
                  <video
                    ref={videoBRef}
                    src={compareBlobUrl}
                    controls
                    muted
                    className="max-h-[52vh] w-full rounded border border-slate-800 bg-black"
                  />
                </div>
              </div>
            )
          ) : mediaKind === 'image' && blobUrl ? (
            <img
              src={blobUrl}
              alt={file.name}
              referrerPolicy="no-referrer"
              className="max-h-[60vh] max-w-full rounded object-contain"
            />
          ) : mediaKind === 'video' && blobUrl ? (
            <video
              src={blobUrl}
              controls
              autoPlay
              className="max-h-[60vh] max-w-full rounded bg-black"
            />
          ) : mediaKind === 'audio' && blobUrl ? (
            <div className="flex w-full max-w-md flex-col items-center gap-4 rounded-xl border border-slate-800 bg-slate-900 p-6 text-slate-100">
              <Music className="h-10 w-10 text-blue-400" />
              <p className="truncate text-sm font-medium">{file.name}</p>
              <audio src={blobUrl} controls autoPlay className="w-full" />
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 text-center text-sm text-slate-300">
              <Film className="h-8 w-8 text-slate-500" />
              <p>Preview not available for this file format.</p>
              {safeWebViewUrl && (
                <a
                  href={safeWebViewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 text-xs font-medium text-blue-400 underline"
                >
                  Open in Google Drive
                </a>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
