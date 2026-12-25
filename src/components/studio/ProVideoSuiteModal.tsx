import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Film,
  Layers,
  Plus,
  RefreshCw,
  Sliders,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  AudioLaneId,
  ClipKeyframe,
  DriveFile,
  KeyframeEasing,
  MultiTrackAudioMixState,
  TimelineClip,
  V2OverlayClip,
} from '../../types/drive';
import {
  createDefaultV2OverlayClip,
  evaluateClipKeyframes,
  removeClipKeyframe,
  shouldGenerateEditingProxy,
  upsertClipKeyframe,
} from '../../lib/proVideoEngine';

export type ProSuiteTabId = 'v2-pip' | 'keyframes' | 'audio-mixer' | 'proxies' | 'ffmpeg';

export interface ProxyClipStatus {
  status: 'idle' | 'generating' | 'ready' | 'error';
  progressPct: number;
  proxyWidth?: number;
  proxyHeight?: number;
  sizeBytes?: number;
  error?: string;
}

interface FfmpegDesktopStatus {
  available: boolean;
  source: 'bundled' | 'path' | 'none';
  version?: string;
  detectedGpuEncoders?: string[];
  supportedPresets: Array<{
    id: string;
    label: string;
    extension: string;
    hardware?: 'cpu' | 'nvidia' | 'intel' | 'apple';
    requiredEncoder?: string;
  }>;
}

interface ProVideoSuiteModalProps {
  open: boolean;
  initialTab?: ProSuiteTabId;
  onClose: () => void;
  visualFiles: DriveFile[];
  audioFiles: DriveFile[];
  clips: TimelineClip[];
  selectedClip: TimelineClip | null;
  playheadSec: number;
  totalDurationSec: number;
  v2Overlays: V2OverlayClip[];
  onChangeV2Overlays: (next: V2OverlayClip[]) => void;
  onUpdateSelectedClipKeyframes: (clipId: string, keyframes: ClipKeyframe[]) => void;
  audioMix: MultiTrackAudioMixState;
  onChangeAudioMix: (next: MultiTrackAudioMixState) => void;
  a3SfxFileId: string;
  onChangeA3SfxFileId: (fileId: string) => void;
  duckingActive: boolean;
  proxyEnabled: boolean;
  onToggleProxyEnabled: (enabled: boolean) => void;
  proxyStatusMap: Record<string, ProxyClipStatus>;
  onGenerateProxyForFile: (file: DriveFile) => Promise<void>;
  onClearProxyCache: () => Promise<void>;
  onEnsureAssetLoaded: (file: DriveFile) => Promise<unknown>;
  onNotify?: (notice: {
    variant: 'success' | 'error' | 'info';
    title: string;
    description?: string;
  }) => void;
}

const KEYFRAME_EASINGS: KeyframeEasing[] = ['linear', 'ease-in', 'ease-out', 'ease-in-out'];

function formatBytesShort(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export const ProVideoSuiteModal: React.FC<ProVideoSuiteModalProps> = ({
  open,
  initialTab = 'v2-pip',
  onClose,
  visualFiles,
  audioFiles,
  clips,
  selectedClip,
  playheadSec,
  totalDurationSec,
  v2Overlays,
  onChangeV2Overlays,
  onUpdateSelectedClipKeyframes,
  audioMix,
  onChangeAudioMix,
  a3SfxFileId,
  onChangeA3SfxFileId,
  duckingActive,
  proxyEnabled,
  onToggleProxyEnabled,
  proxyStatusMap,
  onGenerateProxyForFile,
  onClearProxyCache,
  onEnsureAssetLoaded,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<ProSuiteTabId>(initialTab);
  const [selectedV2Id, setSelectedV2Id] = useState<string>('');
  const [newV2FileId, setNewV2FileId] = useState<string>('');

  // Keyframe form state
  const [kfTimeSec, setKfTimeSec] = useState<number>(0);
  const [kfScale, setKfScale] = useState<number>(1);
  const [kfOpacity, setKfOpacity] = useState<number>(1);
  const [kfVolume, setKfVolume] = useState<number>(1);
  const [kfEasing, setKfEasing] = useState<KeyframeEasing>('ease-in-out');

  // Desktop FFmpeg Sidecar status
  const [ffmpegStatus, setFfmpegStatus] = useState<FfmpegDesktopStatus | null>(null);
  const [ffmpegRunningPreset, setFfmpegRunningPreset] = useState<string | null>(null);
  const [ffmpegLastResult, setFfmpegLastResult] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!newV2FileId && visualFiles.length > 0) {
      setNewV2FileId(visualFiles[0].id);
    }
  }, [visualFiles, newV2FileId]);

  useEffect(() => {
    if (v2Overlays.length > 0 && !v2Overlays.some((o) => o.id === selectedV2Id)) {
      setSelectedV2Id(v2Overlays[0].id);
    }
  }, [v2Overlays, selectedV2Id]);

  useEffect(() => {
    if (!open || activeTab !== 'ffmpeg') return;
    const bridge = (
      window as unknown as {
        drivecutDesktop?: {
          getFfmpegStatus?: () => Promise<FfmpegDesktopStatus>;
          runFfmpegDialogTranscode?: (
            preset: string
          ) => Promise<{ ok: boolean; cancelled?: boolean; outputPath?: string; error?: string }>;
        };
      }
    ).drivecutDesktop;

    if (!bridge?.getFfmpegStatus) {
      setFfmpegStatus({
        available: false,
        source: 'none',
        detectedGpuEncoders: [],
        supportedPresets: [
          { id: 'nvenc-h264', label: 'NVIDIA NVENC H.264 GPU Fast MP4', extension: 'mp4', hardware: 'nvidia', requiredEncoder: 'h264_nvenc' },
          { id: 'nvenc-hevc-4k', label: 'NVIDIA NVENC 4K HEVC (H.265) GPU MP4', extension: 'mp4', hardware: 'nvidia', requiredEncoder: 'hevc_nvenc' },
          { id: 'qsv-h264', label: 'Intel QuickSync H.264 GPU MP4', extension: 'mp4', hardware: 'intel', requiredEncoder: 'h264_qsv' },
          { id: 'videotoolbox-hevc', label: 'Apple VideoToolbox HEVC (macOS GPU MP4)', extension: 'mp4', hardware: 'apple', requiredEncoder: 'hevc_videotoolbox' },
          { id: 'videotoolbox-prores', label: 'Apple VideoToolbox ProRes 422 (macOS GPU .mov)', extension: 'mov', hardware: 'apple', requiredEncoder: 'prores_videotoolbox' },
          { id: 'mp4-h264', label: 'H.264 1080p MP4 (CPU x264 Universal)', extension: 'mp4', hardware: 'cpu' },
          { id: 'remux-mp4', label: 'Lossless Stream Remux (MKV/MOV → MP4)', extension: 'mp4', hardware: 'cpu' },
          { id: 'prores-mov', label: 'Apple ProRes 422 HQ Mezzanine (.mov)', extension: 'mov', hardware: 'cpu' },
        ],
      });
      return;
    }

    let cancelled = false;
    bridge
      .getFfmpegStatus()
      .then((res) => {
        if (!cancelled) setFfmpegStatus(res);
      })
      .catch(() => {
        if (!cancelled) {
          setFfmpegStatus({ available: false, source: 'none', supportedPresets: [] });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, activeTab]);

  const activeClip = selectedClip ?? clips[0] ?? null;
  const activeV2 = useMemo(
    () => v2Overlays.find((o) => o.id === selectedV2Id) ?? v2Overlays[0] ?? null,
    [v2Overlays, selectedV2Id]
  );

  // Sample curve SVG polylines for the active clip
  const curvePaths = useMemo(() => {
    if (!activeClip) return { scale: '', opacity: '', volume: '' };
    const dur = Math.max(0.5, activeClip.durationSec);
    const steps = 40;
    const scalePts: string[] = [];
    const opacityPts: string[] = [];
    const volumePts: string[] = [];

    for (let i = 0; i <= steps; i += 1) {
      const frac = i / steps;
      const t = frac * dur;
      const ev = evaluateClipKeyframes(activeClip.keyframes, t);
      const x = (frac * 320).toFixed(1);
      // Map scale [0.25..2.5] -> [110..10]
      const yScale = (110 - ((ev.scale - 0.25) / 2.25) * 100).toFixed(1);
      // Map opacity [0..1] -> [110..10]
      const yOpacity = (110 - ev.opacity * 100).toFixed(1);
      // Map volume [0..1.5] -> [110..10]
      const yVolume = (110 - (ev.volume / 1.5) * 100).toFixed(1);

      scalePts.push(`${x},${yScale}`);
      opacityPts.push(`${x},${yOpacity}`);
      volumePts.push(`${x},${yVolume}`);
    }

    return {
      scale: scalePts.join(' '),
      opacity: opacityPts.join(' '),
      volume: volumePts.join(' '),
    };
  }, [activeClip]);

  const videoCandidates = useMemo(
    () => visualFiles.filter((f) => (f.mimeType || '').startsWith('video/')),
    [visualFiles]
  );

  if (!open) return null;

  const handleAddV2Overlay = async () => {
    const file = visualFiles.find((f) => f.id === newV2FileId);
    if (!file) return;
    const isVideo = (file.mimeType || '').startsWith('video/');
    const overlay = createDefaultV2OverlayClip({
      file,
      mediaKind: isVideo ? 'video' : 'image',
      startSec: Math.min(playheadSec, Math.max(0, totalDurationSec - 1)),
      durationSec: Math.min(5, Math.max(1.5, totalDurationSec || 4)),
    });
    await onEnsureAssetLoaded(file).catch(() => {});
    const next = [...v2Overlays, overlay];
    onChangeV2Overlays(next);
    setSelectedV2Id(overlay.id);
    onNotify?.({
      variant: 'success',
      title: 'Added to V2 Overlay Track',
      description: `"${file.name}" placed at ${overlay.startSec.toFixed(1)}s on V2 PiP / Chroma track.`,
    });
  };

  const updateActiveV2 = (patch: Partial<V2OverlayClip>) => {
    if (!activeV2) return;
    onChangeV2Overlays(
      v2Overlays.map((o) => (o.id === activeV2.id ? { ...o, ...patch } : o))
    );
  };

  const handleAddOrUpdateKeyframe = () => {
    if (!activeClip) return;
    const next = upsertClipKeyframe(
      activeClip.keyframes,
      {
        id: `kf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timeSec: kfTimeSec,
        scale: kfScale,
        opacity: kfOpacity,
        volume: kfVolume,
        easing: kfEasing,
      },
      activeClip.durationSec
    );
    onUpdateSelectedClipKeyframes(activeClip.id, next);
  };

  const applyKeyframePreset = (preset: 'punch-in' | 'fade-io' | 'audio-dip' | 'clear') => {
    if (!activeClip) return;
    const dur = Math.max(0.5, activeClip.durationSec);
    if (preset === 'clear') {
      onUpdateSelectedClipKeyframes(activeClip.id, []);
      return;
    }
    if (preset === 'punch-in') {
      onUpdateSelectedClipKeyframes(activeClip.id, [
        { id: 'kf-start', timeSec: 0, scale: 1.0, opacity: 1, volume: 1, easing: 'ease-out' },
        {
          id: 'kf-mid',
          timeSec: Number((dur * 0.35).toFixed(2)),
          scale: 1.24,
          opacity: 1,
          volume: 1,
          easing: 'ease-out',
        },
        {
          id: 'kf-end',
          timeSec: Number(dur.toFixed(2)),
          scale: 1.04,
          opacity: 1,
          volume: 1,
          easing: 'ease-in-out',
        },
      ]);
    } else if (preset === 'fade-io') {
      const edge = Math.min(0.8, dur * 0.25);
      onUpdateSelectedClipKeyframes(activeClip.id, [
        { id: 'kf-in0', timeSec: 0, scale: 1, opacity: 0, volume: 0.2, easing: 'ease-out' },
        {
          id: 'kf-in1',
          timeSec: Number(edge.toFixed(2)),
          scale: 1,
          opacity: 1,
          volume: 1,
          easing: 'ease-out',
        },
        {
          id: 'kf-out0',
          timeSec: Number(Math.max(edge, dur - edge).toFixed(2)),
          scale: 1,
          opacity: 1,
          volume: 1,
          easing: 'ease-in',
        },
        {
          id: 'kf-out1',
          timeSec: Number(dur.toFixed(2)),
          scale: 1,
          opacity: 0,
          volume: 0.1,
          easing: 'ease-in',
        },
      ]);
    } else if (preset === 'audio-dip') {
      onUpdateSelectedClipKeyframes(activeClip.id, [
        { id: 'kf-a0', timeSec: 0, scale: 1, opacity: 1, volume: 1, easing: 'ease-in-out' },
        {
          id: 'kf-a1',
          timeSec: Number((dur * 0.25).toFixed(2)),
          scale: 1,
          opacity: 1,
          volume: 0.3,
          easing: 'ease-in-out',
        },
        {
          id: 'kf-a2',
          timeSec: Number((dur * 0.75).toFixed(2)),
          scale: 1,
          opacity: 1,
          volume: 0.3,
          easing: 'ease-in-out',
        },
        {
          id: 'kf-a3',
          timeSec: Number(dur.toFixed(2)),
          scale: 1,
          opacity: 1,
          volume: 1,
          easing: 'ease-in-out',
        },
      ]);
    }
  };

  const updateLane = (id: AudioLaneId, patch: Partial<MultiTrackAudioMixState['lanes'][AudioLaneId]>) => {
    onChangeAudioMix({
      ...audioMix,
      lanes: {
        ...audioMix.lanes,
        [id]: {
          ...audioMix.lanes[id],
          ...patch,
        },
      },
    });
  };

  const handleRunFfmpegPreset = async (presetId: string) => {
    const bridge = (
      window as unknown as {
        drivecutDesktop?: {
          runFfmpegDialogTranscode?: (
            preset: string
          ) => Promise<{ ok: boolean; cancelled?: boolean; outputPath?: string; error?: string }>;
        };
      }
    ).drivecutDesktop;
    if (!bridge?.runFfmpegDialogTranscode) return;
    setFfmpegRunningPreset(presetId);
    setFfmpegLastResult(null);
    try {
      const result = await bridge.runFfmpegDialogTranscode(presetId);
      if (result.cancelled) {
        setFfmpegLastResult('Cancelled by user.');
      } else if (result.ok) {
        setFfmpegLastResult(`Saved transcoded file to: ${result.outputPath}`);
        onNotify?.({
          variant: 'success',
          title: 'Native FFmpeg Transcode Complete',
          description: result.outputPath,
        });
      } else {
        setFfmpegLastResult(`FFmpeg error: ${result.error || 'Unknown failure'}`);
      }
    } catch (err) {
      setFfmpegLastResult(err instanceof Error ? err.message : 'FFmpeg sidecar failed.');
    } finally {
      setFfmpegRunningPreset(null);
    }
  };

  const tabs: Array<{ id: ProSuiteTabId; label: string; icon: React.ReactNode }> = [
    { id: 'v2-pip', label: `V2 PiP & Chroma (${v2Overlays.length})`, icon: <Layers className="h-3.5 w-3.5" /> },
    { id: 'keyframes', label: 'Keyframe Curves', icon: <Activity className="h-3.5 w-3.5" /> },
    { id: 'audio-mixer', label: 'A1 / A2 / A3 Mixer', icon: <Sliders className="h-3.5 w-3.5" /> },
    { id: 'proxies', label: '540p 4K Proxies', icon: <Zap className="h-3.5 w-3.5" /> },
    { id: 'ffmpeg', label: 'FFmpeg Sidecar', icon: <Cpu className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      data-testid="pro-video-suite-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Pro Video Editing Suite
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                V2 PiP &amp; chroma-key, keyframe animation curves, 3-lane audio mixer with auto-ducking, 540p 4K proxies &amp; native FFmpeg sidecar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Pro Video Editing Suite"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 px-4 py-2">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={`pro-suite-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-amber-500 dark:text-slate-950'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                {tab.icon}
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {/* TAB 1: V2 PiP & Chroma-Key */}
          {activeTab === 'v2-pip' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3.5">
                <div className="min-w-[220px] flex-1">
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Add Media Bank Asset to V2 Track
                  </label>
                  <select
                    value={newV2FileId}
                    onChange={(e) => setNewV2FileId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                  >
                    {visualFiles.length === 0 ? (
                      <option value="">No images/videos in Media Bank</option>
                    ) : (
                      visualFiles.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({(f.mimeType || '').startsWith('video/') ? 'Video' : 'Image'})
                        </option>
                      ))
                    )}
                  </select>
                </div>
                <button
                  type="button"
                  data-testid="pro-suite-add-v2-btn"
                  disabled={!newV2FileId}
                  onClick={() => void handleAddV2Overlay()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add to V2 at {playheadSec.toFixed(1)}s
                </button>
              </div>

              {v2Overlays.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center">
                  <Layers className="mx-auto mb-2 h-6 w-6 text-slate-400" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                    No V2 Picture-in-Picture or Chroma-Key clips yet
                  </p>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    Add a webcam talking head, logo card, or green-screen clip above to composite live over V1.
                  </p>
                </div>
              ) : (
                <div className="grid gap-4 md:grid-cols-12">
                  {/* List */}
                  <div className="space-y-2 md:col-span-4">
                    {v2Overlays.map((ov, idx) => (
                      <div
                        key={ov.id}
                        onClick={() => setSelectedV2Id(ov.id)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') setSelectedV2Id(ov.id);
                        }}
                        className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 cursor-pointer transition-colors ${
                          activeV2?.id === ov.id
                            ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/40'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            V2 #{idx + 1}: {ov.file.name}
                          </p>
                          <p className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                            {ov.startSec.toFixed(1)}s → {(ov.startSec + ov.durationSec).toFixed(1)}s
                            {ov.chromaKey.enabled ? ' · Chroma Key' : ' · PiP'}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onChangeV2Overlays(v2Overlays.filter((o) => o.id !== ov.id));
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50"
                          title="Remove V2 clip"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Inspector */}
                  {activeV2 && (
                    <div className="space-y-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4 md:col-span-8">
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Start (s): <strong className="font-mono">{activeV2.startSec.toFixed(1)}s</strong>
                          <input
                            type="range"
                            min={0}
                            max={Math.max(10, totalDurationSec)}
                            step={0.1}
                            value={activeV2.startSec}
                            onChange={(e) => updateActiveV2({ startSec: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Duration (s): <strong className="font-mono">{activeV2.durationSec.toFixed(1)}s</strong>
                          <input
                            type="range"
                            min={0.5}
                            max={Math.max(10, totalDurationSec)}
                            step={0.1}
                            value={activeV2.durationSec}
                            onChange={(e) => updateActiveV2({ durationSec: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Scale: <strong className="font-mono">{Math.round(activeV2.scale * 100)}%</strong>
                          <input
                            type="range"
                            min={0.12}
                            max={1.2}
                            step={0.02}
                            value={activeV2.scale}
                            onChange={(e) => updateActiveV2({ scale: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Position X: <strong className="font-mono">{Math.round(activeV2.xPct)}%</strong>
                          <input
                            type="range"
                            min={5}
                            max={95}
                            step={1}
                            value={activeV2.xPct}
                            onChange={(e) => updateActiveV2({ xPct: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Position Y: <strong className="font-mono">{Math.round(activeV2.yPct)}%</strong>
                          <input
                            type="range"
                            min={5}
                            max={95}
                            step={1}
                            value={activeV2.yPct}
                            onChange={(e) => updateActiveV2({ yPct: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-xs text-slate-600 dark:text-slate-300">
                          Opacity: <strong className="font-mono">{Math.round(activeV2.opacity * 100)}%</strong>
                          <input
                            type="range"
                            min={0.1}
                            max={1}
                            step={0.05}
                            value={activeV2.opacity}
                            onChange={(e) => updateActiveV2({ opacity: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                      </div>

                      {/* Chroma-Key Section */}
                      <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20 p-3.5">
                        <div className="flex items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                            <input
                              type="checkbox"
                              checked={activeV2.chromaKey.enabled}
                              onChange={(e) =>
                                updateActiveV2({
                                  chromaKey: { ...activeV2.chromaKey, enabled: e.target.checked },
                                })
                              }
                            />
                            Enable YCbCr Chroma-Key (Green / Blue Screen)
                          </label>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                updateActiveV2({
                                  chromaKey: {
                                    ...activeV2.chromaKey,
                                    enabled: true,
                                    keyColor: '#00b140',
                                  },
                                })
                              }
                              className="rounded border border-emerald-300 bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Green
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateActiveV2({
                                  chromaKey: {
                                    ...activeV2.chromaKey,
                                    enabled: true,
                                    keyColor: '#0047bb',
                                  },
                                })
                              }
                              className="rounded border border-blue-300 bg-blue-600 px-2 py-0.5 text-[10px] font-semibold text-white"
                            >
                              Blue
                            </button>
                            <input
                              type="color"
                              aria-label="Chroma key color"
                              value={activeV2.chromaKey.keyColor}
                              onChange={(e) =>
                                updateActiveV2({
                                  chromaKey: { ...activeV2.chromaKey, keyColor: e.target.value },
                                })
                              }
                              className="h-6 w-7 cursor-pointer rounded border border-slate-300 bg-transparent"
                            />
                          </div>
                        </div>

                        {activeV2.chromaKey.enabled && (
                          <div className="mt-3 grid grid-cols-3 gap-3">
                            <label className="text-[11px] text-slate-700 dark:text-slate-300">
                              Similarity ({Math.round(activeV2.chromaKey.similarity * 100)}%)
                              <input
                                type="range"
                                min={0.05}
                                max={0.65}
                                step={0.01}
                                value={activeV2.chromaKey.similarity}
                                onChange={(e) =>
                                  updateActiveV2({
                                    chromaKey: {
                                      ...activeV2.chromaKey,
                                      similarity: Number(e.target.value),
                                    },
                                  })
                                }
                                className="mt-1 w-full"
                              />
                            </label>
                            <label className="text-[11px] text-slate-700 dark:text-slate-300">
                              Feather ({Math.round(activeV2.chromaKey.smoothness * 100)}%)
                              <input
                                type="range"
                                min={0.02}
                                max={0.35}
                                step={0.01}
                                value={activeV2.chromaKey.smoothness}
                                onChange={(e) =>
                                  updateActiveV2({
                                    chromaKey: {
                                      ...activeV2.chromaKey,
                                      smoothness: Number(e.target.value),
                                    },
                                  })
                                }
                                className="mt-1 w-full"
                              />
                            </label>
                            <label className="text-[11px] text-slate-700 dark:text-slate-300">
                              Spill Despill ({Math.round(activeV2.chromaKey.spillSuppression * 100)}%)
                              <input
                                type="range"
                                min={0}
                                max={1}
                                step={0.05}
                                value={activeV2.chromaKey.spillSuppression}
                                onChange={(e) =>
                                  updateActiveV2({
                                    chromaKey: {
                                      ...activeV2.chromaKey,
                                      spillSuppression: Number(e.target.value),
                                    },
                                  })
                                }
                                className="mt-1 w-full"
                              />
                            </label>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Keyframe Animation Curves */}
          {activeTab === 'keyframes' && (
            <div className="space-y-4">
              {!activeClip ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
                  Add at least one clip to the V1 timeline to edit keyframe animation curves.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Active Clip: {activeClip.file.name} ({activeClip.durationSec.toFixed(1)}s)
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Keyframes animate live in canvas preview and WebCodecs / offscreen renders.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => applyKeyframePreset('punch-in')}
                        className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-2.5 py-1 text-[11px] font-semibold text-blue-700 dark:text-blue-300"
                      >
                        <Wand2 className="mr-1 inline h-3 w-3" />
                        Punch-In Zoom
                      </button>
                      <button
                        type="button"
                        onClick={() => applyKeyframePreset('fade-io')}
                        className="rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/40 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300"
                      >
                        Fade In / Out
                      </button>
                      <button
                        type="button"
                        onClick={() => applyKeyframePreset('audio-dip')}
                        className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        Audio Dip
                      </button>
                      <button
                        type="button"
                        onClick={() => applyKeyframePreset('clear')}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  {/* SVG Curve Graph */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 p-3">
                    <div className="mb-2 flex items-center justify-between text-[11px]">
                      <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1 text-sky-400">
                          <span className="h-2 w-2 rounded-full bg-sky-400" /> Scale
                        </span>
                        <span className="inline-flex items-center gap-1 text-amber-400">
                          <span className="h-2 w-2 rounded-full bg-amber-400" /> Opacity
                        </span>
                        <span className="inline-flex items-center gap-1 text-emerald-400">
                          <span className="h-2 w-2 rounded-full bg-emerald-400" /> Volume
                        </span>
                      </div>
                      <span className="font-mono text-slate-400">
                        0.0s — {activeClip.durationSec.toFixed(1)}s
                      </span>
                    </div>
                    <svg viewBox="0 0 320 120" className="h-32 w-full">
                      <line x1="0" y1="60" x2="320" y2="60" stroke="#334155" strokeDasharray="3 3" />
                      <polyline
                        fill="none"
                        stroke="#38bdf8"
                        strokeWidth="2"
                        points={curvePaths.scale}
                      />
                      <polyline
                        fill="none"
                        stroke="#fbbf24"
                        strokeWidth="2"
                        points={curvePaths.opacity}
                      />
                      <polyline
                        fill="none"
                        stroke="#34d399"
                        strokeWidth="2"
                        points={curvePaths.volume}
                      />
                    </svg>
                  </div>

                  {/* Add Keyframe Form */}
                  <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 sm:grid-cols-6">
                    <label className="text-[11px] text-slate-600 dark:text-slate-300">
                      Time (s)
                      <input
                        type="number"
                        min={0}
                        max={activeClip.durationSec}
                        step={0.1}
                        value={kfTimeSec}
                        onChange={(e) => setKfTimeSec(Number(e.target.value))}
                        className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600 dark:text-slate-300">
                      Scale ({kfScale.toFixed(2)}x)
                      <input
                        type="range"
                        min={0.5}
                        max={2.0}
                        step={0.05}
                        value={kfScale}
                        onChange={(e) => setKfScale(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600 dark:text-slate-300">
                      Opacity ({Math.round(kfOpacity * 100)}%)
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.05}
                        value={kfOpacity}
                        onChange={(e) => setKfOpacity(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600 dark:text-slate-300">
                      Volume ({Math.round(kfVolume * 100)}%)
                      <input
                        type="range"
                        min={0}
                        max={1.5}
                        step={0.05}
                        value={kfVolume}
                        onChange={(e) => setKfVolume(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="text-[11px] text-slate-600 dark:text-slate-300">
                      Easing
                      <select
                        value={kfEasing}
                        onChange={(e) => setKfEasing(e.target.value as KeyframeEasing)}
                        className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                      >
                        {KEYFRAME_EASINGS.map((ease) => (
                          <option key={ease} value={ease}>
                            {ease}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-end">
                      <button
                        type="button"
                        data-testid="pro-suite-add-keyframe-btn"
                        onClick={handleAddOrUpdateKeyframe}
                        className="w-full rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Set Point
                      </button>
                    </div>
                  </div>

                  {/* Keyframe Table */}
                  {(activeClip.keyframes ?? []).length > 0 && (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                      {(activeClip.keyframes ?? []).map((kf) => (
                        <div
                          key={kf.id}
                          className="flex items-center justify-between px-3 py-2 text-xs"
                        >
                          <span className="font-mono text-slate-700 dark:text-slate-200">
                            t={kf.timeSec.toFixed(2)}s · scale={kf.scale ?? 1}x · opacity=
                            {Math.round((kf.opacity ?? 1) * 100)}% · vol=
                            {Math.round((kf.volume ?? 1) * 100)}% ({kf.easing})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateSelectedClipKeyframes(
                                activeClip.id,
                                removeClipKeyframe(activeClip.keyframes, kf.id)
                              )
                            }
                            className="rounded p-1 text-slate-400 hover:text-red-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: Multi-Track Audio Mixer (A1 Voice + A2 Music + A3 SFX) */}
          {activeTab === 'audio-mixer' && (
            <div className="space-y-4">
              <div className="grid gap-3 md:grid-cols-3">
                {(['A1', 'A2', 'A3'] as AudioLaneId[]).map((laneId) => {
                  const lane = audioMix.lanes[laneId];
                  return (
                    <div
                      key={laneId}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                            {lane.label}
                          </h3>
                          <p className="text-[10px] uppercase tracking-wider text-slate-500">
                            {lane.role}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => updateLane(laneId, { muted: !lane.muted })}
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              lane.muted
                                ? 'bg-red-600 text-white'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {lane.muted ? <VolumeX className="inline h-3 w-3" /> : 'M'}
                          </button>
                          <button
                            type="button"
                            onClick={() => updateLane(laneId, { solo: !lane.solo })}
                            className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              lane.solo
                                ? 'bg-amber-500 text-slate-950'
                                : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            S
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 space-y-2.5">
                        <label className="block text-[11px] text-slate-600 dark:text-slate-300">
                          Gain: <strong className="font-mono">{Math.round(lane.volume * 100)}%</strong>
                          <input
                            type="range"
                            min={0}
                            max={1.5}
                            step={0.05}
                            value={lane.volume}
                            onChange={(e) => updateLane(laneId, { volume: Number(e.target.value) })}
                            className="mt-1 w-full"
                          />
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className="text-[11px] text-slate-600 dark:text-slate-300">
                            Fade In ({lane.fadeInSec.toFixed(1)}s)
                            <input
                              type="range"
                              min={0}
                              max={3}
                              step={0.1}
                              value={lane.fadeInSec}
                              onChange={(e) =>
                                updateLane(laneId, { fadeInSec: Number(e.target.value) })
                              }
                              className="mt-1 w-full"
                            />
                          </label>
                          <label className="text-[11px] text-slate-600 dark:text-slate-300">
                            Fade Out ({lane.fadeOutSec.toFixed(1)}s)
                            <input
                              type="range"
                              min={0}
                              max={3}
                              step={0.1}
                              value={lane.fadeOutSec}
                              onChange={(e) =>
                                updateLane(laneId, { fadeOutSec: Number(e.target.value) })
                              }
                              className="mt-1 w-full"
                            />
                          </label>
                        </div>

                        {laneId === 'A3' && (
                          <label className="block pt-1 text-[11px] text-slate-600 dark:text-slate-300">
                            SFX / Foley Audio Clip
                            <select
                              value={a3SfxFileId}
                              onChange={(e) => onChangeA3SfxFileId(e.target.value)}
                              className="mt-1 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-xs"
                            >
                              <option value="">None</option>
                              {audioFiles.map((f) => (
                                <option key={f.id} value={f.id}>
                                  {f.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Broadcast Auto-Ducking */}
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-indigo-50/40 dark:bg-indigo-950/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                    <input
                      type="checkbox"
                      checked={audioMix.autoDucking.enabled}
                      onChange={(e) =>
                        onChangeAudioMix({
                          ...audioMix,
                          autoDucking: { ...audioMix.autoDucking, enabled: e.target.checked },
                        })
                      }
                    />
                    <Volume2 className="h-3.5 w-3.5" />
                    Auto-Duck A2 Music Under Active A1 Voice
                  </label>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                      duckingActive
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {duckingActive ? 'DUCKING ACTIVE' : 'STANDBY'}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <label className="text-[11px] text-slate-700 dark:text-slate-300">
                    Voice Threshold ({audioMix.autoDucking.thresholdDb} dB)
                    <input
                      type="range"
                      min={-48}
                      max={-6}
                      step={1}
                      value={audioMix.autoDucking.thresholdDb}
                      onChange={(e) =>
                        onChangeAudioMix({
                          ...audioMix,
                          autoDucking: {
                            ...audioMix.autoDucking,
                            thresholdDb: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </label>
                  <label className="text-[11px] text-slate-700 dark:text-slate-300">
                    Music Reduction ({audioMix.autoDucking.reductionDb} dB)
                    <input
                      type="range"
                      min={-24}
                      max={-3}
                      step={1}
                      value={audioMix.autoDucking.reductionDb}
                      onChange={(e) =>
                        onChangeAudioMix({
                          ...audioMix,
                          autoDucking: {
                            ...audioMix.autoDucking,
                            reductionDb: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </label>
                  <label className="text-[11px] text-slate-700 dark:text-slate-300">
                    Attack ({audioMix.autoDucking.attackMs} ms)
                    <input
                      type="range"
                      min={30}
                      max={500}
                      step={10}
                      value={audioMix.autoDucking.attackMs}
                      onChange={(e) =>
                        onChangeAudioMix({
                          ...audioMix,
                          autoDucking: {
                            ...audioMix.autoDucking,
                            attackMs: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </label>
                  <label className="text-[11px] text-slate-700 dark:text-slate-300">
                    Release ({audioMix.autoDucking.releaseMs} ms)
                    <input
                      type="range"
                      min={100}
                      max={1200}
                      step={20}
                      value={audioMix.autoDucking.releaseMs}
                      onChange={(e) =>
                        onChangeAudioMix({
                          ...audioMix,
                          autoDucking: {
                            ...audioMix.autoDucking,
                            releaseMs: Number(e.target.value),
                          },
                        })
                      }
                      className="mt-1 w-full"
                    />
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: Automatic 540p Editing Proxies for 4K Footage */}
          {activeTab === 'proxies' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3.5">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <input
                    type="checkbox"
                    checked={proxyEnabled}
                    onChange={(e) => onToggleProxyEnabled(e.target.checked)}
                  />
                  Use 540p Editing Proxies for Timeline Scrubbing (Always Exports Full 4K Master)
                </label>
                <button
                  type="button"
                  onClick={() => void onClearProxyCache()}
                  className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Clear Proxy Cache
                </button>
              </div>

              {videoCandidates.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
                  No video assets in the Media Bank yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {videoCandidates.map((file) => {
                    const is4kRecommended = shouldGenerateEditingProxy(file);
                    const status = proxyStatusMap[file.id];
                    return (
                      <div
                        key={file.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <Film className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                              {file.name}
                            </p>
                            {is4kRecommended && (
                              <span className="rounded bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 dark:text-amber-300">
                                4K / High-Res
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            Source: {formatBytesShort(Number(file.size || 0))}
                            {status?.status === 'ready'
                              ? ` · Proxy Ready (${status.proxyWidth}×${status.proxyHeight}, ${formatBytesShort(status.sizeBytes)})`
                              : status?.status === 'generating'
                                ? ` · Generating 540p Proxy (${status.progressPct}%)...`
                                : status?.status === 'error'
                                  ? ` · Error: ${status.error}`
                                  : ' · No local proxy yet'}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={status?.status === 'generating'}
                          onClick={() => void onGenerateProxyForFile(file)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
                        >
                          <RefreshCw
                            className={`h-3 w-3 ${
                              status?.status === 'generating' ? 'animate-spin' : ''
                            }`}
                          />
                          {status?.status === 'ready' ? 'Rebuild 540p' : 'Build 540p Proxy'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 5: Optional Bundled Native FFmpeg Sidecar (Desktop) */}
          {activeTab === 'ffmpeg' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900 dark:text-slate-100">
                      Native FFmpeg Sidecar &amp; Hardware GPU Acceleration Status
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {ffmpegStatus?.available
                        ? `Detected (${ffmpegStatus.source}): ${ffmpegStatus.version || 'ffmpeg ready'}`
                        : 'Running in web mode or no local bin/ffmpeg binary bundled alongside DriveCut Desktop.'}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold ${
                      ffmpegStatus?.available
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {ffmpegStatus?.available ? 'SIDECAR READY' : 'DESKTOP OPTIONAL'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="font-semibold text-slate-600 dark:text-slate-300">
                    Detected GPU Encoders:
                  </span>
                  {(ffmpegStatus?.detectedGpuEncoders ?? []).length > 0 ? (
                    (ffmpegStatus?.detectedGpuEncoders ?? []).map((enc) => (
                      <span
                        key={enc}
                        className="rounded bg-emerald-100 dark:bg-emerald-950/60 px-1.5 py-0.5 font-mono font-semibold text-emerald-700 dark:text-emerald-300"
                      >
                        {enc}
                      </span>
                    ))
                  ) : (
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      None detected yet (CPU x264 / ProRes fallback active)
                    </span>
                  )}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {(ffmpegStatus?.supportedPresets ?? []).map((preset) => {
                  const isGpu = preset.hardware && preset.hardware !== 'cpu';
                  const gpuSupported =
                    !preset.requiredEncoder ||
                    (ffmpegStatus?.detectedGpuEncoders ?? []).includes(preset.requiredEncoder);
                  const hwBadge =
                    preset.hardware === 'nvidia'
                      ? 'NVIDIA NVENC'
                      : preset.hardware === 'intel'
                        ? 'INTEL QSV'
                        : preset.hardware === 'apple'
                          ? 'APPLE VIDEOTOOLBOX'
                          : 'CPU';
                  return (
                    <div
                      key={preset.id}
                      data-testid={`ffmpeg-preset-${preset.id}`}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 dark:border-slate-800 p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                              isGpu
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {hwBadge}
                          </span>
                          {ffmpegStatus?.available && isGpu && (
                            <span
                              className={`text-[9px] font-semibold ${
                                gpuSupported
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {gpuSupported ? 'GPU Available' : 'Not Detected'}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {preset.label}
                        </p>
                        <p className="mt-1 font-mono text-[10px] text-slate-500">
                          .{preset.extension} · Safe native IPC (shell: false)
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={
                          !ffmpegStatus?.available ||
                          ffmpegRunningPreset !== null ||
                          (Boolean(preset.requiredEncoder) && !gpuSupported)
                        }
                        onClick={() => void handleRunFfmpegPreset(preset.id)}
                        className="mt-3 w-full rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
                      >
                        {ffmpegRunningPreset === preset.id ? 'Transcoding...' : 'Pick File & Convert'}
                      </button>
                    </div>
                  );
                })}
              </div>

              {ffmpegLastResult && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-700 dark:text-slate-200">
                  {ffmpegLastResult}
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                To enable hardware GPU (NVENC, QuickSync, VideoToolbox) and ProRes/MKV/HEVC sidecar conversions in DriveCut Studio Portable (.exe / .dmg / AppImage), place an official static <code>ffmpeg</code> binary inside a <code>bin/</code> folder next to the executable.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
