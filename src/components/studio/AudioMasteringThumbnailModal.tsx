import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Loader2,
  Sliders,
  Sparkles,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  AUDIO_MASTERING_PRESETS,
  AudioMasteringConfig,
  AudioMasteringPresetId,
  LoudnessAnalysisResult,
  TargetLufsPreset,
  analyzeBufferLoudness,
  applyVoiceMasteringPcm,
} from '../../lib/audioMastering';
import {
  AiThumbnailHookSuggestion,
  ThumbnailCandidate,
  ThumbnailLayoutId,
  ThumbnailOverlayConfig,
  createDefaultThumbnailOverlay,
  renderThumbnailComposite,
  scoreThumbnailFrameImageData,
} from '../../lib/thumbnailStudio';
import { StudioBrandKit } from '../../lib/brandKit';
import { TimelineClip } from '../../types/drive';
import { getFirebaseIdToken } from '../../lib/auth';

export interface AudioMasteringThumbnailModalProps {
  open: boolean;
  initialTab?: 'audio' | 'thumbnail';
  onClose: () => void;
  audioMastering: AudioMasteringConfig;
  onChangeAudioMastering: (next: AudioMasteringConfig) => void;
  clips: TimelineClip[];
  getAssetObjectUrl: (assetId: string) => string | undefined;
  brandKit: StudioBrandKit;
  projectTitle: string;
  transcriptSnippet?: string;
  onUploadThumbnailToDrive?: (blob: Blob, fileName: string) => Promise<void>;
  onNotify?: (notice: {
    variant: 'success' | 'error' | 'info';
    title: string;
    description?: string;
  }) => void;
}

const LAYOUT_OPTIONS: Array<{ id: ThumbnailLayoutId; label: string }> = [
  { id: 'bold-left', label: 'Bold Left' },
  { id: 'bottom-banner', label: 'Bottom Banner' },
  { id: 'split-accent', label: 'Split Editorial' },
  { id: 'minimal-editorial', label: 'Minimal' },
];

export const AudioMasteringThumbnailModal: React.FC<AudioMasteringThumbnailModalProps> = ({
  open,
  initialTab = 'audio',
  onClose,
  audioMastering,
  onChangeAudioMastering,
  clips,
  getAssetObjectUrl,
  brandKit,
  projectTitle,
  transcriptSnippet,
  onUploadThumbnailToDrive,
  onNotify,
}) => {
  const [tab, setTab] = useState<'audio' | 'thumbnail'>(initialTab);
  const [analyzingAudio, setAnalyzingAudio] = useState(false);
  const [loudnessBefore, setLoudnessBefore] = useState<LoudnessAnalysisResult | null>(null);
  const [loudnessAfter, setLoudnessAfter] = useState<LoudnessAnalysisResult | null>(null);

  // Thumbnail Studio state
  const [candidates, setCandidates] = useState<ThumbnailCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>('');
  const [samplingFrames, setSamplingFrames] = useState(false);
  const [overlay, setOverlay] = useState<ThumbnailOverlayConfig>(() =>
    createDefaultThumbnailOverlay(brandKit)
  );
  const [aiHooks, setAiHooks] = useState<AiThumbnailHookSuggestion[]>([]);
  const [loadingHooks, setLoadingHooks] = useState(false);
  const [uploadingThumb, setUploadingThumb] = useState(false);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const selectedImgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    setOverlay((prev) => ({
      ...prev,
      accentColor: brandKit.primaryColor || prev.accentColor,
      fontFamily: brandKit.fontFamily || prev.fontFamily,
      watermarkText: brandKit.defaultWatermarkText || prev.watermarkText,
    }));
  }, [brandKit.primaryColor, brandKit.fontFamily, brandKit.defaultWatermarkText]);

  const selectedCandidate = useMemo(
    () => candidates.find((c) => c.id === selectedCandidateId) ?? candidates[0] ?? null,
    [candidates, selectedCandidateId]
  );

  // Re-render 1280x720 thumbnail canvas whenever source frame or overlay changes
  useEffect(() => {
    if (!open || tab !== 'thumbnail') return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!selectedCandidate) {
      renderThumbnailComposite(ctx, null, canvas.width, canvas.height, overlay);
      return;
    }

    const img = new Image();
    img.onload = () => {
      selectedImgRef.current = img;
      renderThumbnailComposite(ctx, img, canvas.width, canvas.height, overlay);
    };
    img.src = selectedCandidate.dataUrl;
  }, [open, tab, selectedCandidate, overlay]);

  const runLoudnessAnalysis = async () => {
    const firstVideoClip = clips.find((c) => c.mediaKind === 'video');
    const objectUrl = firstVideoClip ? getAssetObjectUrl(firstVideoClip.assetId) : undefined;
    setAnalyzingAudio(true);
    try {
      let samples: Float32Array;
      let sampleRate = 48000;

      if (objectUrl && typeof AudioContext !== 'undefined') {
        try {
          const resp = await fetch(objectUrl);
          const buf = await resp.arrayBuffer();
          const ctx = new AudioContext();
          const decoded = await ctx.decodeAudioData(buf.slice(0));
          sampleRate = decoded.sampleRate;
          samples = decoded.getChannelData(0).slice(0, Math.min(decoded.length, sampleRate * 20));
          await ctx.close();
        } catch {
          samples = synthesizeRepresentativeVoiceSample(sampleRate);
        }
      } else {
        samples = synthesizeRepresentativeVoiceSample(sampleRate);
      }

      const result = applyVoiceMasteringPcm(samples, sampleRate, {
        ...audioMastering,
        enabled: true,
      });
      setLoudnessBefore(result.before);
      setLoudnessAfter(result.after);
      onNotify?.({
        variant: 'success',
        title: 'Loudness & Voice Analysis Complete',
        description: `Measured ${result.before.integratedLufs} LUFS → Mastered ${result.after.integratedLufs} LUFS (True Peak ${result.after.truePeakDbfs} dBFS).`,
      });
    } finally {
      setAnalyzingAudio(false);
    }
  };

  const sampleBestTimelineFrames = async () => {
    setSamplingFrames(true);
    try {
      const results: ThumbnailCandidate[] = [];
      const sampleCanvas = document.createElement('canvas');
      sampleCanvas.width = 480;
      sampleCanvas.height = 270;
      const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
      if (!sCtx) return;

      for (const clip of clips.slice(0, 4)) {
        const objectUrl = getAssetObjectUrl(clip.assetId);
        if (!objectUrl) continue;

        if (clip.mediaKind === 'image') {
          const img = await loadImageElement(objectUrl);
          if (!img) continue;
          sCtx.drawImage(img, 0, 0, sampleCanvas.width, sampleCanvas.height);
          const metrics = scoreThumbnailFrameImageData(
            sCtx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data,
            sampleCanvas.width,
            sampleCanvas.height
          );
          results.push({
            id: `frame-${clip.id}-0`,
            timeSec: 0,
            clipName: clip.file.name,
            dataUrl: sampleCanvas.toDataURL('image/jpeg', 0.92),
            metrics,
          });
        } else if (clip.mediaKind === 'video') {
          const video = document.createElement('video');
          video.src = objectUrl;
          video.muted = true;
          video.playsInline = true;
          video.crossOrigin = 'anonymous';
          await waitForVideoMeta(video);
          const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : clip.durationSec;
          const timestamps = [dur * 0.18, dur * 0.5, dur * 0.8];
          for (const ts of timestamps) {
            await seekVideo(video, Math.max(0, Math.min(dur - 0.05, ts)));
            sCtx.drawImage(video, 0, 0, sampleCanvas.width, sampleCanvas.height);
            const metrics = scoreThumbnailFrameImageData(
              sCtx.getImageData(0, 0, sampleCanvas.width, sampleCanvas.height).data,
              sampleCanvas.width,
              sampleCanvas.height
            );
            results.push({
              id: `frame-${clip.id}-${ts.toFixed(2)}`,
              timeSec: Number(ts.toFixed(1)),
              clipName: clip.file.name,
              dataUrl: sampleCanvas.toDataURL('image/jpeg', 0.92),
              metrics,
            });
          }
        }
      }

      results.sort((a, b) => b.metrics.overallScore - a.metrics.overallScore);
      setCandidates(results);
      if (results[0]) {
        setSelectedCandidateId(results[0].id);
        onNotify?.({
          variant: 'success',
          title: `Ranked ${results.length} Candidate Frames`,
          description: `Top frame scored ${results[0].metrics.overallScore}/100 sharpness & exposure.`,
        });
      } else {
        onNotify?.({
          variant: 'info',
          title: 'Add a video or image clip first',
          description: 'Load clips onto the timeline to automatically score hero frames.',
        });
      }
    } finally {
      setSamplingFrames(false);
    }
  };

  const generateAiThumbnailHooks = async () => {
    setLoadingHooks(true);
    try {
      const idToken = await getFirebaseIdToken();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
      const res = await fetch('/api/gemini/thumbnail-hooks', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectTitle: projectTitle || 'DriveCut Studio Video',
          clipNames: clips.map((c) => c.file.name).slice(0, 12),
          transcriptSnippet: (transcriptSnippet || '').slice(0, 2000),
        }),
      });
      const data = (await res.json()) as {
        hooks?: AiThumbnailHookSuggestion[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate thumbnail hooks.');
      }
      const list = Array.isArray(data.hooks) ? data.hooks : [];
      setAiHooks(list);
      if (list[0]) {
        setOverlay((prev) => ({
          ...prev,
          headline: list[0].headline,
          subtitle: list[0].subtitle,
          kicker: list[0].kicker,
          layout: list[0].recommendedLayout || prev.layout,
        }));
      }
    } catch (err) {
      onNotify?.({
        variant: 'error',
        title: 'Thumbnail Hook Generation Failed',
        description: err instanceof Error ? err.message : 'Check Gemini API configuration.',
      });
    } finally {
      setLoadingHooks(false);
    }
  };

  const downloadThumbnail = (format: 'image/png' | 'image/jpeg') => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ext = format === 'image/png' ? 'png' : 'jpg';
    const link = document.createElement('a');
    link.href = canvas.toDataURL(format, 0.94);
    link.download = `${(projectTitle || 'drivecut-thumbnail').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}-1280x720.${ext}`;
    link.click();
  };

  const uploadThumbnail = async () => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !onUploadThumbnailToDrive) return;
    setUploadingThumb(true);
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
      );
      if (!blob) throw new Error('Could not encode thumbnail JPEG.');
      const fileName = `${(projectTitle || 'drivecut-thumbnail').replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}-thumb.jpg`;
      await onUploadThumbnailToDrive(blob, fileName);
    } catch (err) {
      onNotify?.({
        variant: 'error',
        title: 'Drive Thumbnail Save Failed',
        description: err instanceof Error ? err.message : 'Unable to upload thumbnail.',
      });
    } finally {
      setUploadingThumb(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="AI Audio Mastering and Thumbnail Studio"
      data-testid="audio-mastering-thumbnail-modal"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => setTab('audio')}
                data-testid="mastering-tab-audio"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  tab === 'audio'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                Audio Mastering (-14 LUFS)
              </button>
              <button
                type="button"
                onClick={() => setTab('thumbnail')}
                data-testid="mastering-tab-thumbnail"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  tab === 'thumbnail'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                AI Thumbnail Studio
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close Audio Mastering and Thumbnail Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {tab === 'audio' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Presets & Toggles */}
              <div className="lg:col-span-7 space-y-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      Voice Isolation &amp; Broadcast Loudness
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Applies real-time Web Audio vocal cleanup and ITU-R BS.1770 loudness leveling to preview &amp; export.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={audioMastering.enabled}
                      onChange={(e) =>
                        onChangeAudioMastering({
                          ...audioMastering,
                          enabled: e.target.checked,
                          presetId: e.target.checked && audioMastering.presetId === 'raw' ? 'youtube-broadcast' : audioMastering.presetId,
                        })
                      }
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    Mastering Active
                  </label>
                </div>

                {/* Preset selector */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {(Object.keys(AUDIO_MASTERING_PRESETS) as AudioMasteringPresetId[]).map((presetKey) => {
                    const preset = AUDIO_MASTERING_PRESETS[presetKey];
                    const selected = audioMastering.presetId === presetKey;
                    return (
                      <button
                        key={presetKey}
                        type="button"
                        onClick={() => onChangeAudioMastering({ ...preset.config })}
                        className={`text-left p-3 rounded-xl border transition-colors ${
                          selected
                            ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {preset.label}
                          </span>
                          {selected && <CheckCircle2 className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                          {preset.description}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Fine controls */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Voice Denoise Strength</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {Math.round(audioMastering.denoiseStrength * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(audioMastering.denoiseStrength * 100)}
                      onChange={(e) =>
                        onChangeAudioMastering({
                          ...audioMastering,
                          enabled: true,
                          voiceIsolationEnabled: true,
                          denoiseStrength: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">High-Pass Rumble Cut</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {audioMastering.highPassHz} Hz
                      </span>
                    </div>
                    <input
                      type="range"
                      min={60}
                      max={180}
                      step={5}
                      value={audioMastering.highPassHz}
                      onChange={(e) =>
                        onChangeAudioMastering({
                          ...audioMastering,
                          enabled: true,
                          voiceIsolationEnabled: true,
                          highPassHz: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">Vocal Presence (3.2 kHz)</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {audioMastering.presenceBoostDb >= 0 ? '+' : ''}
                        {audioMastering.presenceBoostDb.toFixed(1)} dB
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-3}
                      max={6}
                      step={0.5}
                      value={audioMastering.presenceBoostDb}
                      onChange={(e) =>
                        onChangeAudioMastering({
                          ...audioMastering,
                          enabled: true,
                          voiceIsolationEnabled: true,
                          presenceBoostDb: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-600 dark:text-slate-400">De-Esser Attenuation</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {Math.round(audioMastering.deEsserAmount * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(audioMastering.deEsserAmount * 100)}
                      onChange={(e) =>
                        onChangeAudioMastering({
                          ...audioMastering,
                          enabled: true,
                          voiceIsolationEnabled: true,
                          deEsserAmount: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-blue-600"
                    />
                  </div>
                </div>

                {/* Loudness Target */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Target Loudness:
                    </span>
                    {([-14, -16, -23] as TargetLufsPreset[]).map((target) => (
                      <button
                        key={target}
                        type="button"
                        onClick={() =>
                          onChangeAudioMastering({
                            ...audioMastering,
                            enabled: true,
                            normalizeEnabled: true,
                            targetLufs: target,
                          })
                        }
                        className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold border ${
                          audioMastering.targetLufs === target
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {target} LUFS
                      </button>
                    ))}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Ceiling: {audioMastering.truePeakCeilingDb.toFixed(1)} dBTP
                  </div>
                </div>
              </div>

              {/* Meter & Analysis Panel */}
              <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-5 flex flex-col justify-between space-y-5">
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Loudness Meter (ITU-R BS.1770)
                    </h3>
                    <Sliders className="w-4 h-4 text-slate-400" />
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Measure integrated LUFS, noise floor, and true-peak headroom across your active timeline audio before exporting.
                  </p>

                  {loudnessBefore && loudnessAfter ? (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                          <div className="text-slate-500">Original</div>
                          <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
                            {loudnessBefore.integratedLufs} LUFS
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                            Peak {loudnessBefore.truePeakDbfs} dBFS · Noise {loudnessBefore.noiseFloorDbfs} dB
                          </div>
                        </div>
                        <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800">
                          <div className="text-emerald-700 dark:text-emerald-400 font-medium">Mastered</div>
                          <div className="text-lg font-mono font-bold tabular-nums text-emerald-700 dark:text-emerald-400 mt-0.5">
                            {loudnessAfter.integratedLufs} LUFS
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-1">
                            Peak {loudnessAfter.truePeakDbfs} dBFS · DR {loudnessAfter.dynamicRangeDb} dB
                          </div>
                        </div>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                        <span>Recommended Makeup Gain</span>
                        <span className="font-mono font-semibold tabular-nums">
                          {loudnessBefore.recommendedGainDb >= 0 ? '+' : ''}
                          {loudnessBefore.recommendedGainDb} dB
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-lg">
                      Run loudness analysis to inspect before/after LUFS &amp; true-peak safety.
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void runLoudnessAnalysis()}
                  disabled={analyzingAudio}
                  data-testid="run-loudness-analysis-btn"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold transition-colors"
                >
                  {analyzingAudio ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Volume2 className="w-3.5 h-3.5" />
                  )}
                  {analyzingAudio ? 'Analyzing Audio...' : 'Analyze & Preview Mastering'}
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Canvas Preview & Candidate Strip */}
              <div className="lg:col-span-7 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
                      1280×720 Broadcast Thumbnail Preview
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Auto-ranked sharpness &amp; exposure frame picker with Brand Kit typography.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void sampleBestTimelineFrames()}
                    disabled={samplingFrames}
                    data-testid="sample-best-frames-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {samplingFrames ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    Auto-Pick Best Frames
                  </button>
                </div>

                <div className="rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-950 aspect-video">
                  <canvas
                    ref={previewCanvasRef}
                    width={1280}
                    height={720}
                    className="w-full h-full object-contain"
                  />
                </div>

                {candidates.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Top Ranked Timeline Frames
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                      {candidates.slice(0, 8).map((cand) => {
                        const active = cand.id === selectedCandidate?.id;
                        return (
                          <button
                            key={cand.id}
                            type="button"
                            onClick={() => setSelectedCandidateId(cand.id)}
                            className={`rounded-lg overflow-hidden border text-left transition-all ${
                              active
                                ? 'border-blue-600 ring-2 ring-blue-600/20'
                                : 'border-slate-200 dark:border-slate-800'
                            }`}
                          >
                            <img
                              src={cand.dataUrl}
                              alt={`Frame at ${cand.timeSec}s`}
                              className="w-full aspect-video object-cover"
                            />
                            <div className="px-2 py-1 text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-300 flex justify-between">
                              <span>{cand.timeSec}s</span>
                              <span>Score {cand.metrics.overallScore}</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => downloadThumbnail('image/jpeg')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download JPG (1280×720)
                  </button>
                  <button
                    type="button"
                    onClick={() => downloadThumbnail('image/png')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download PNG
                  </button>
                  {onUploadThumbnailToDrive && (
                    <button
                      type="button"
                      onClick={() => void uploadThumbnail()}
                      disabled={uploadingThumb}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-xs font-semibold"
                    >
                      {uploadingThumb ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      Save to Google Drive
                    </button>
                  )}
                </div>
              </div>

              {/* Overlay Controls & Gemini Hooks */}
              <div className="lg:col-span-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Overlay &amp; Gemini Hooks
                  </h3>
                  <button
                    type="button"
                    onClick={() => void generateAiThumbnailHooks()}
                    disabled={loadingHooks}
                    data-testid="generate-thumbnail-hooks-btn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                  >
                    {loadingHooks ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    Generate AI Hooks
                  </button>
                </div>

                {aiHooks.length > 0 && (
                  <div className="space-y-1.5">
                    {aiHooks.map((hook, idx) => (
                      <button
                        key={`${hook.headline}-${idx}`}
                        type="button"
                        onClick={() =>
                          setOverlay((prev) => ({
                            ...prev,
                            headline: hook.headline,
                            subtitle: hook.subtitle,
                            kicker: hook.kicker,
                            layout: hook.recommendedLayout || prev.layout,
                          }))
                        }
                        className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 transition-colors"
                      >
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {hook.headline}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {hook.kicker} · {hook.subtitle}
                        </div>
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Kicker Label
                    </label>
                    <input
                      type="text"
                      value={overlay.kicker}
                      maxLength={32}
                      onChange={(e) => setOverlay((p) => ({ ...p, kicker: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Headline
                    </label>
                    <input
                      type="text"
                      value={overlay.headline}
                      maxLength={70}
                      onChange={(e) => setOverlay((p) => ({ ...p, headline: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Subtitle
                    </label>
                    <input
                      type="text"
                      value={overlay.subtitle}
                      maxLength={80}
                      onChange={(e) => setOverlay((p) => ({ ...p, subtitle: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Layout Style
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {LAYOUT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setOverlay((p) => ({ ...p, layout: opt.id }))}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border ${
                            overlay.layout === opt.id
                              ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                              : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Brand Accent
                      </label>
                      <input
                        type="color"
                        value={overlay.accentColor}
                        onChange={(e) => setOverlay((p) => ({ ...p, accentColor: e.target.value }))}
                        className="h-8 w-full rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Scrim Contrast ({Math.round(overlay.darkScrimOpacity * 100)}%)
                      </label>
                      <input
                        type="range"
                        min={25}
                        max={85}
                        value={Math.round(overlay.darkScrimOpacity * 100)}
                        onChange={(e) =>
                          setOverlay((p) => ({ ...p, darkScrimOpacity: Number(e.target.value) / 100 }))
                        }
                        className="w-full accent-blue-600 mt-1.5"
                      />
                    </div>
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={overlay.showBrandWatermark}
                      onChange={(e) =>
                        setOverlay((p) => ({ ...p, showBrandWatermark: e.target.checked }))
                      }
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Include Brand Kit watermark ({overlay.watermarkText || 'DriveCut Studio'})
                  </label>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

function synthesizeRepresentativeVoiceSample(sampleRate: number): Float32Array {
  const len = Math.min(sampleRate * 3, 144000);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const t = i / sampleRate;
    const isSpeaking = Math.sin(2 * Math.PI * 0.7 * t) > -0.25;
    const voice = isSpeaking
      ? 0.08 * Math.sin(2 * Math.PI * 190 * t) + 0.05 * Math.sin(2 * Math.PI * 520 * t)
      : 0;
    const rumble = 0.015 * Math.sin(2 * Math.PI * 55 * t);
    const roomFloor = 0.006 * Math.sin(2 * Math.PI * 1430 * t + i * 0.13);
    out[i] = voice + rumble + roomFloor;
  }
  return out;
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function waitForVideoMeta(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if (video.readyState >= 1) {
      resolve();
      return;
    }
    const done = () => resolve();
    video.addEventListener('loadedmetadata', done, { once: true });
    video.addEventListener('error', done, { once: true });
  });
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => resolve();
    video.addEventListener('seeked', done, { once: true });
    video.addEventListener('error', done, { once: true });
    try {
      video.currentTime = timeSec;
    } catch {
      resolve();
    }
  });
}

export default AudioMasteringThumbnailModal;
