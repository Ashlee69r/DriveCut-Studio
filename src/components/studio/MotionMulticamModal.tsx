import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  FastForward,
  Layers,
  Pause,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { StudioBrandKit } from '../../lib/brandKit';
import {
  ClipSpeedRampConfig,
  FreezeFrameHold,
  MOTION_GRAPHIC_TEMPLATES,
  MotionGraphicAnimation,
  MotionGraphicItem,
  MotionGraphicPosition,
  MotionGraphicTemplateId,
  MultiCamAngle,
  MultiCamGroup,
  SPEED_RAMP_PRESETS,
  SpeedRampPresetId,
  buildSpeedRampFromPreset,
  computeSpeedRampedDurationSec,
  createMotionGraphicItem,
  flattenMultiCamToTimelineClips,
  resolveActiveMultiCamAngle,
} from '../../lib/motionSpeedMulticam';
import { DriveFile, TimelineClip } from '../../types/drive';

export interface MotionMulticamModalProps {
  open: boolean;
  initialTab?: 'motion' | 'speed' | 'multicam';
  onClose: () => void;
  brandKit: StudioBrandKit;
  playheadSec: number;
  totalDurationSec: number;
  motionGraphics: MotionGraphicItem[];
  onChangeMotionGraphics: (next: MotionGraphicItem[]) => void;
  selectedClip: TimelineClip | null;
  speedRamps: Record<string, ClipSpeedRampConfig>;
  onChangeSpeedRamp: (clipId: string, config: ClipSpeedRampConfig) => void;
  visualFiles: DriveFile[];
  onApplyMultiCamClips: (clips: TimelineClip[], groupName: string) => void;
  onNotify?: (notice: {
    variant: 'success' | 'error' | 'info';
    title: string;
    description?: string;
  }) => void;
}

export const MotionMulticamModal: React.FC<MotionMulticamModalProps> = ({
  open,
  initialTab = 'motion',
  onClose,
  brandKit,
  playheadSec,
  totalDurationSec,
  motionGraphics,
  onChangeMotionGraphics,
  selectedClip,
  speedRamps,
  onChangeSpeedRamp,
  visualFiles,
  onApplyMultiCamClips,
  onNotify,
}) => {
  const [tab, setTab] = useState<'motion' | 'speed' | 'multicam'>(initialTab);
  const [selectedGraphicId, setSelectedGraphicId] = useState<string>('');
  const [freezeTimeSec, setFreezeTimeSec] = useState<number>(1.0);
  const [freezeHoldSec, setFreezeHoldSec] = useState<number>(1.5);
  const [freezeLabel, setFreezeLabel] = useState<string>('Key Moment Freeze');

  // Multi-Cam builder state
  const videoFiles = useMemo(
    () => visualFiles.filter((f) => f.mimeType?.startsWith('video/')),
    [visualFiles]
  );
  const [multiCamGroup, setMultiCamGroup] = useState<MultiCamGroup>({
    id: 'mc-group-1',
    name: 'Multi-Cam Interview',
    angles: [],
    cuts: [],
  });
  const [mcPreviewTimeSec, setMcPreviewTimeSec] = useState<number>(0);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (motionGraphics.length > 0 && !motionGraphics.some((g) => g.id === selectedGraphicId)) {
      setSelectedGraphicId(motionGraphics[0].id);
    }
  }, [motionGraphics, selectedGraphicId]);

  const activeGraphic = useMemo(
    () => motionGraphics.find((g) => g.id === selectedGraphicId) ?? motionGraphics[0] ?? null,
    [motionGraphics, selectedGraphicId]
  );

  const activeSpeedConfig: ClipSpeedRampConfig | null = useMemo(() => {
    if (!selectedClip) return null;
    return (
      speedRamps[selectedClip.id] ?? buildSpeedRampFromPreset(selectedClip.id, 'linear-1x')
    );
  }, [selectedClip, speedRamps]);

  const rampedDurationSec = useMemo(() => {
    if (!selectedClip || !activeSpeedConfig) return 0;
    const baseDur =
      selectedClip.mediaKind === 'video'
        ? Math.max(0.2, selectedClip.durationSec || selectedClip.sourceDurationSec || 1)
        : Math.max(0.2, selectedClip.durationSec || 1);
    return computeSpeedRampedDurationSec(
      baseDur,
      activeSpeedConfig.points,
      activeSpeedConfig.freezeHolds
    );
  }, [selectedClip, activeSpeedConfig]);

  const activeMultiCamState = useMemo(
    () => resolveActiveMultiCamAngle(multiCamGroup, mcPreviewTimeSec),
    [multiCamGroup, mcPreviewTimeSec]
  );

  const addMotionGraphic = (templateId: MotionGraphicTemplateId) => {
    const item = createMotionGraphicItem(templateId, playheadSec, brandKit);
    const next = [...motionGraphics, item].sort((a, b) => a.startSec - b.startSec);
    onChangeMotionGraphics(next);
    setSelectedGraphicId(item.id);
  };

  const updateGraphic = (patch: Partial<MotionGraphicItem>) => {
    if (!activeGraphic) return;
    onChangeMotionGraphics(
      motionGraphics.map((g) => (g.id === activeGraphic.id ? { ...g, ...patch } : g))
    );
  };

  const removeGraphic = (id: string) => {
    onChangeMotionGraphics(motionGraphics.filter((g) => g.id !== id));
  };

  const applySpeedPreset = (presetId: SpeedRampPresetId) => {
    if (!selectedClip) return;
    const next = buildSpeedRampFromPreset(selectedClip.id, presetId);
    if (activeSpeedConfig) {
      next.freezeHolds = activeSpeedConfig.freezeHolds;
    }
    onChangeSpeedRamp(selectedClip.id, next);
  };

  const addFreezeHold = () => {
    if (!selectedClip || !activeSpeedConfig) return;
    const hold: FreezeFrameHold = {
      id: `frz-${Date.now()}`,
      atSourceSec: Math.max(0, Number(freezeTimeSec.toFixed(2))),
      holdDurationSec: Math.max(0.25, Math.min(10, Number(freezeHoldSec.toFixed(2)))),
      label: freezeLabel.trim() || 'Freeze Frame',
    };
    onChangeSpeedRamp(selectedClip.id, {
      ...activeSpeedConfig,
      enabled: true,
      freezeHolds: [...activeSpeedConfig.freezeHolds, hold].sort(
        (a, b) => a.atSourceSec - b.atSourceSec
      ),
    });
  };

  const removeFreezeHold = (holdId: string) => {
    if (!selectedClip || !activeSpeedConfig) return;
    onChangeSpeedRamp(selectedClip.id, {
      ...activeSpeedConfig,
      freezeHolds: activeSpeedConfig.freezeHolds.filter((h) => h.id !== holdId),
    });
  };

  const addMultiCamAngle = (file: DriveFile) => {
    if (multiCamGroup.angles.some((a) => a.file.id === file.id)) return;
    const labels = ['Cam A (Wide)', 'Cam B (Close-Up)', 'Cam C (Side)', 'Cam D (Screen)'];
    const label = labels[multiCamGroup.angles.length] ?? `Cam ${multiCamGroup.angles.length + 1}`;
    const durationSec = file.videoMediaMetadata?.durationMillis
      ? Math.max(2, Number(file.videoMediaMetadata.durationMillis) / 1000)
      : 30;
    const angle: MultiCamAngle = {
      id: `angle-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      label,
      file,
      syncOffsetSec: 0,
      durationSec,
    };
    setMultiCamGroup((prev) => ({
      ...prev,
      angles: [...prev.angles, angle],
      cuts:
        prev.cuts.length === 0
          ? [{ id: `cut-0`, timelineStartSec: 0, angleId: angle.id }]
          : prev.cuts,
    }));
  };

  const switchToAngleAtTime = (angleId: string) => {
    const t = Math.max(0, Number(mcPreviewTimeSec.toFixed(2)));
    setMultiCamGroup((prev) => {
      const filtered = prev.cuts.filter((c) => Math.abs(c.timelineStartSec - t) > 0.15);
      return {
        ...prev,
        cuts: [...filtered, { id: `cut-${Date.now()}`, timelineStartSec: t, angleId }].sort(
          (a, b) => a.timelineStartSec - b.timelineStartSec
        ),
      };
    });
  };

  const flattenMultiCam = () => {
    if (multiCamGroup.angles.length < 2) {
      onNotify?.({
        variant: 'info',
        title: 'Select at least 2 camera angles',
        description: 'Add two or more video files from your Media Bank to build a Multi-Cam cut.',
      });
      return;
    }
    const maxDur = Math.max(...multiCamGroup.angles.map((a) => a.durationSec), 15);
    const clips = flattenMultiCamToTimelineClips(multiCamGroup, Math.min(maxDur, 120));
    onApplyMultiCamClips(clips, multiCamGroup.name);
    onNotify?.({
      variant: 'success',
      title: 'Multi-Cam Cut Flattened to Timeline',
      description: `Added ${clips.length} synced camera switch clips to Track V1.`,
    });
    onClose();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Motion Graphics, Speed Ramps and Multi-Cam Studio"
      data-testid="motion-multicam-modal"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setTab('motion')}
              data-testid="motion-tab-graphics"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                tab === 'motion'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Motion Graphics ({motionGraphics.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('speed')}
              data-testid="motion-tab-speed"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                tab === 'speed'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <FastForward className="w-3.5 h-3.5" />
              Speed Ramps &amp; Freeze
            </button>
            <button
              type="button"
              onClick={() => setTab('multicam')}
              data-testid="motion-tab-multicam"
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap ${
                tab === 'multicam'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              Multi-Cam Switcher
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close Motion and Multi-Cam Studio"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-6">
          {/* TAB 1: MOTION GRAPHICS */}
          {tab === 'motion' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Add Brand-Synced Template at {playheadSec.toFixed(1)}s
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Templates inherit your Brand Kit accent ({brandKit.primaryColor}) and font ({brandKit.fontFamily}).
                  </p>
                </div>

                <div className="space-y-2">
                  {MOTION_GRAPHIC_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => addMotionGraphic(tpl.id)}
                      className="w-full flex items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-blue-500 text-left transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {tpl.label}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {tpl.defaultTitle}
                        </div>
                      </div>
                      <Plus className="w-4 h-4 text-blue-600 shrink-0" />
                    </button>
                  ))}
                </div>

                {motionGraphics.length > 0 && (
                  <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                      Active Timeline Graphics
                    </div>
                    {motionGraphics.map((g) => (
                      <div
                        key={g.id}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-lg border cursor-pointer ${
                          g.id === activeGraphic?.id
                            ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/30'
                            : 'border-slate-200 dark:border-slate-800'
                        }`}
                        onClick={() => setSelectedGraphicId(g.id)}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {g.title}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {g.startSec.toFixed(1)}s – {(g.startSec + g.durationSec).toFixed(1)}s · {g.animation}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeGraphic(g.id);
                          }}
                          className="p-1 rounded text-slate-400 hover:text-red-500"
                          aria-label={`Remove ${g.title}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7">
                {activeGraphic ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-5 space-y-4">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Customize Selected Motion Graphic
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Title
                        </label>
                        <input
                          type="text"
                          value={activeGraphic.title}
                          onChange={(e) => updateGraphic({ title: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Subtitle
                        </label>
                        <input
                          type="text"
                          value={activeGraphic.subtitle}
                          onChange={(e) => updateGraphic({ subtitle: e.target.value })}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Start Time (s)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={Math.max(60, totalDurationSec)}
                          step={0.1}
                          value={activeGraphic.startSec}
                          onChange={(e) => updateGraphic({ startSec: Math.max(0, Number(e.target.value) || 0) })}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Duration (s)
                        </label>
                        <input
                          type="number"
                          min={0.5}
                          max={30}
                          step={0.5}
                          value={activeGraphic.durationSec}
                          onChange={(e) => updateGraphic({ durationSec: Math.max(0.5, Number(e.target.value) || 2) })}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Position
                        </label>
                        <select
                          value={activeGraphic.position}
                          onChange={(e) =>
                            updateGraphic({ position: e.target.value as MotionGraphicPosition })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                        >
                          <option value="bottom-left">Bottom Left</option>
                          <option value="bottom-right">Bottom Right</option>
                          <option value="top-left">Top Left</option>
                          <option value="center">Center</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Entrance Animation
                        </label>
                        <select
                          value={activeGraphic.animation}
                          onChange={(e) =>
                            updateGraphic({ animation: e.target.value as MotionGraphicAnimation })
                          }
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                        >
                          <option value="slide-in">Slide In</option>
                          <option value="fade-scale">Fade + Scale</option>
                          <option value="wipe-reveal">Wipe Reveal</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-slate-800">
                      <span className="text-xs text-slate-500">
                        Renders live on Studio canvas preview &amp; exported MP4/WebM.
                      </span>
                      <input
                        type="color"
                        value={activeGraphic.accentColor}
                        onChange={(e) => updateGraphic({ accentColor: e.target.value })}
                        className="h-7 w-12 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                        aria-label="Accent color"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-xs text-slate-500">
                    Click any template on the left to drop an animated lower-third or callout onto your timeline.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: SPEED RAMPS & FREEZE FRAMES */}
          {tab === 'speed' && (
            <div className="space-y-5">
              {!selectedClip || !activeSpeedConfig ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center text-xs text-slate-500">
                  Select a clip on the Video Studio timeline to configure variable speed ramping and freeze-frame holds.
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          Speed Curve — {selectedClip.file.name}
                        </h2>
                        <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
                          Effective Ramped Duration: {rampedDurationSec.toFixed(2)}s
                        </p>
                      </div>
                      <label className="inline-flex items-center gap-2 text-xs font-semibold">
                        <input
                          type="checkbox"
                          checked={activeSpeedConfig.enabled}
                          onChange={(e) =>
                            onChangeSpeedRamp(selectedClip.id, {
                              ...activeSpeedConfig,
                              enabled: e.target.checked,
                            })
                          }
                          className="rounded border-slate-300 text-blue-600"
                        />
                        Curve Enabled
                      </label>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      {(Object.keys(SPEED_RAMP_PRESETS) as SpeedRampPresetId[]).map((presetKey) => {
                        const preset = SPEED_RAMP_PRESETS[presetKey];
                        return (
                          <button
                            key={presetKey}
                            type="button"
                            onClick={() => applySpeedPreset(presetKey)}
                            className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 text-left text-xs font-medium text-slate-800 dark:text-slate-200"
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Control Points (0.25x – 4.0x)
                      </div>
                      {activeSpeedConfig.points.map((pt, idx) => (
                        <div
                          key={pt.id}
                          className="grid grid-cols-12 items-center gap-2 text-xs bg-slate-50 dark:bg-slate-950/60 p-2 rounded-lg border border-slate-200 dark:border-slate-800"
                        >
                          <span className="col-span-3 font-mono tabular-nums text-slate-500">
                            @{Math.round(pt.normalizedTime * 100)}%
                          </span>
                          <input
                            type="range"
                            min={25}
                            max={400}
                            step={5}
                            value={Math.round(pt.speed * 100)}
                            onChange={(e) => {
                              const nextSpeed = Number(e.target.value) / 100;
                              const nextPoints = activeSpeedConfig.points.map((p, i) =>
                                i === idx ? { ...p, speed: nextSpeed } : p
                              );
                              onChangeSpeedRamp(selectedClip.id, {
                                ...activeSpeedConfig,
                                enabled: true,
                                points: nextPoints,
                              });
                            }}
                            className="col-span-7 accent-blue-600"
                          />
                          <span className="col-span-2 text-right font-mono font-semibold tabular-nums">
                            {pt.speed.toFixed(2)}x
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Freeze Frame Holds */}
                  <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                    <div className="flex items-center gap-2">
                      <Pause className="w-4 h-4 text-blue-600" />
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Freeze-Frame Holds
                      </h3>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          At Clip Offset (s)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step={0.1}
                          value={freezeTimeSec}
                          onChange={(e) => setFreezeTimeSec(Number(e.target.value) || 0)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Hold Duration (s)
                        </label>
                        <input
                          type="number"
                          min={0.25}
                          max={10}
                          step={0.25}
                          value={freezeHoldSec}
                          onChange={(e) => setFreezeHoldSec(Number(e.target.value) || 1)}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-500 mb-1">
                        Hold Label
                      </label>
                      <input
                        type="text"
                        value={freezeLabel}
                        onChange={(e) => setFreezeLabel(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={addFreezeHold}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Insert Freeze Hold
                    </button>

                    {activeSpeedConfig.freezeHolds.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                        {activeSpeedConfig.freezeHolds.map((hold) => (
                          <div
                            key={hold.id}
                            className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
                          >
                            <div>
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {hold.label}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                                @{hold.atSourceSec.toFixed(1)}s · Hold {hold.holdDurationSec.toFixed(2)}s
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => removeFreezeHold(hold.id)}
                              className="p-1 text-slate-400 hover:text-red-500"
                              aria-label="Remove freeze hold"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: MULTI-CAM SYNC & SWITCHER */}
          {tab === 'multicam' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-5 space-y-4">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Camera Angles ({multiCamGroup.angles.length})
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Pick 2–4 synced camera feeds from your Drive Media Bank, adjust offsets, and cut between angles.
                  </p>
                </div>

                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                  {videoFiles.length === 0 ? (
                    <div className="text-xs text-slate-500 p-3 rounded-lg border border-dashed border-slate-300 dark:border-slate-700">
                      Add video files to your Media Bank first to build a Multi-Cam group.
                    </div>
                  ) : (
                    videoFiles.map((file) => {
                      const added = multiCamGroup.angles.some((a) => a.file.id === file.id);
                      return (
                        <button
                          key={file.id}
                          type="button"
                          disabled={added}
                          onClick={() => addMultiCamAngle(file)}
                          className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-blue-500 disabled:opacity-50 text-left text-xs"
                        >
                          <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                            {file.name}
                          </span>
                          {added ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          ) : (
                            <Plus className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>

                {multiCamGroup.angles.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {multiCamGroup.angles.map((angle) => (
                      <div
                        key={angle.id}
                        className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {angle.label}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500">
                            Offset {angle.syncOffsetSec >= 0 ? '+' : ''}
                            {angle.syncOffsetSec.toFixed(2)}s
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-500}
                          max={500}
                          step={5}
                          value={Math.round(angle.syncOffsetSec * 100)}
                          onChange={(e) => {
                            const nextOffset = Number(e.target.value) / 100;
                            setMultiCamGroup((prev) => ({
                              ...prev,
                              angles: prev.angles.map((a) =>
                                a.id === angle.id ? { ...a, syncOffsetSec: nextOffset } : a
                              ),
                            }));
                          }}
                          className="w-full accent-blue-600"
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="lg:col-span-7 space-y-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                        Live Angle Switcher
                      </h3>
                      <p className="text-xs text-slate-500 font-mono tabular-nums">
                        Scrub time: {mcPreviewTimeSec.toFixed(1)}s · Active:{' '}
                        {activeMultiCamState?.angle.label ?? 'None'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={flattenMultiCam}
                      disabled={multiCamGroup.angles.length < 2}
                      data-testid="flatten-multicam-btn"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-semibold"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      Flatten Cuts to Timeline
                    </button>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={600}
                    step={5}
                    value={Math.round(mcPreviewTimeSec * 10)}
                    onChange={(e) => setMcPreviewTimeSec(Number(e.target.value) / 10)}
                    className="w-full accent-blue-600"
                  />

                  <div className="grid grid-cols-2 gap-2.5">
                    {multiCamGroup.angles.map((angle, idx) => {
                      const isLive = activeMultiCamState?.angle.id === angle.id;
                      return (
                        <button
                          key={angle.id}
                          type="button"
                          onClick={() => switchToAngleAtTime(angle.id)}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            isLive
                              ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/40'
                              : 'border-slate-200 dark:border-slate-800 hover:border-slate-400'
                          }`}
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-900 dark:text-slate-100">
                              [{idx + 1}] {angle.label}
                            </span>
                            {isLive && (
                              <span className="text-[11px] font-semibold text-blue-600 dark:text-blue-400">
                                ON AIR
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-1">
                            {angle.file.name}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {multiCamGroup.cuts.length > 0 && (
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        Angle Cut List ({multiCamGroup.cuts.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {multiCamGroup.cuts.map((cut) => {
                          const angle = multiCamGroup.angles.find((a) => a.id === cut.angleId);
                          return (
                            <span
                              key={cut.id}
                              className="text-[11px] font-mono tabular-nums px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                            >
                              {cut.timelineStartSec.toFixed(1)}s → {angle?.label ?? 'Cam'}
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>
                    Flattening inserts non-destructive trimmed segments into Track V1 with preserved audio sync offsets.
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default MotionMulticamModal;
