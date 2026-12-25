import { AspectRatioOption, TimelineClip } from '../types/drive';

export interface TimelineHistoryState {
  past: TimelineClip[][];
  present: TimelineClip[];
  future: TimelineClip[][];
}

const MAX_HISTORY_STEPS = 40;

export function createTimelineHistory(
  initial: TimelineClip[] = []
): TimelineHistoryState {
  return {
    past: [],
    present: initial,
    future: [],
  };
}

export function pushTimelineHistory(
  state: TimelineHistoryState,
  nextPresent: TimelineClip[]
): TimelineHistoryState {
  const nextPast = [...state.past, state.present].slice(-MAX_HISTORY_STEPS);
  return {
    past: nextPast,
    present: nextPresent,
    future: [],
  };
}

export function undoTimelineHistory(
  state: TimelineHistoryState
): TimelineHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, MAX_HISTORY_STEPS),
  };
}

export function redoTimelineHistory(
  state: TimelineHistoryState
): TimelineHistoryState {
  if (state.future.length === 0) return state;
  const next = state.future[0];
  return {
    past: [...state.past, state.present].slice(-MAX_HISTORY_STEPS),
    present: next,
    future: state.future.slice(1),
  };
}

export function reorderTimelineClips(
  clips: TimelineClip[],
  fromIndex: number,
  toIndex: number
): TimelineClip[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= clips.length ||
    toIndex >= clips.length ||
    fromIndex === toIndex
  ) {
    return clips;
  }
  const next = [...clips];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function normalizeWaveformPeaks(
  samples: Float32Array | number[],
  bucketCount = 96
): number[] {
  const count = Math.max(8, Math.min(256, Math.round(bucketCount)));
  if (!samples || samples.length === 0) {
    return Array.from({ length: count }, () => 0.12);
  }
  const step = Math.max(1, Math.floor(samples.length / count));
  const rawPeaks: number[] = [];
  let maxPeak = 0;

  for (let i = 0; i < count; i += 1) {
    const start = i * step;
    const end = Math.min(samples.length, start + step);
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const abs = Math.abs(samples[j]);
      if (abs > peak) peak = abs;
    }
    rawPeaks.push(peak);
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak <= 0) {
    return Array.from({ length: count }, () => 0.12);
  }

  return rawPeaks.map((p) => Math.max(0.08, Number((p / maxPeak).toFixed(3))));
}

export interface SilenceSegment {
  startSec: number;
  endSec: number;
}

export interface PeakMarker {
  timeSec: number;
  level: number;
}

export interface TimelineWaveformAnalysis {
  /** Normalized peaks in [0, 1] aligned to timeline duration (0 = true silence, 1 = full-scale peak). */
  peaks: number[];
  /** Raw un-normalized full-scale peaks in [0, 1] per bucket (with volume applied). */
  scaledLevels: number[];
  /** Contiguous silent intervals aligned to timeline seconds. */
  silenceSegments: SilenceSegment[];
  /** Distinct local maxima timestamps reaching or exceeding peakThreshold. */
  peakMarkers: PeakMarker[];
  /** Number of buckets exceeding the peak highlight threshold (>= 0.82). */
  peakBucketCount: number;
  /** Percentage of buckets classified as silence (<= 0.06). */
  silentPercent: number;
}

function extractPeakMarkers(
  peaks: number[],
  bucketDurationSec: number,
  peakThreshold: number,
  minSpacingSec = 0.45
): PeakMarker[] {
  if (peaks.length === 0 || !Number.isFinite(bucketDurationSec) || bucketDurationSec <= 0) {
    return [];
  }

  // Collect candidate local maxima >= peakThreshold
  const candidates: PeakMarker[] = [];
  for (let i = 0; i < peaks.length; i += 1) {
    const val = peaks[i];
    if (val < peakThreshold) continue;
    const prev = i > 0 ? peaks[i - 1] : 0;
    const next = i < peaks.length - 1 ? peaks[i + 1] : 0;
    if (val >= prev && val >= next) {
      candidates.push({
        timeSec: Number(((i + 0.5) * bucketDurationSec).toFixed(2)),
        level: val,
      });
    }
  }

  // Filter candidates by minimum spacing keeping highest peak in each cluster
  const sortedByLevel = [...candidates].sort((a, b) => b.level - a.level);
  const chosen: PeakMarker[] = [];
  for (const cand of sortedByLevel) {
    if (chosen.every((kept) => Math.abs(kept.timeSec - cand.timeSec) >= minSpacingSec)) {
      chosen.push(cand);
    }
  }

  return chosen.sort((a, b) => a.timeSec - b.timeSec);
}

function finalizeWaveformAnalysis(params: {
  rawBucketPeaks: number[];
  maxObserved: number;
  targetDurationSec: number;
  silenceThreshold: number;
  peakThreshold: number;
}): TimelineWaveformAnalysis {
  const { rawBucketPeaks, maxObserved, targetDurationSec, silenceThreshold, peakThreshold } =
    params;
  const bucketCount = rawBucketPeaks.length;
  const bucketDurationSec = bucketCount > 0 ? targetDurationSec / bucketCount : 0;

  // Normalize relative to observed peak if > 0 so subtle tracks remain legible,
  // while keeping true silent sections at 0 cleanly.
  const normBase = maxObserved > 0.02 ? maxObserved : 1;
  const peaks = rawBucketPeaks.map((v) =>
    v <= 0.002 ? 0 : Math.min(1, Number((v / normBase).toFixed(3)))
  );
  const scaledLevels = rawBucketPeaks.map((v) =>
    Math.min(1, Number(v.toFixed(3)))
  );

  // Detect contiguous silence runs aligned to timeline seconds
  const silenceSegments: SilenceSegment[] = [];
  let activeSilenceStart: number | null = null;
  let silentBuckets = 0;
  let peakBucketCount = 0;

  for (let b = 0; b < bucketCount; b += 1) {
    const val = peaks[b];
    if (val >= peakThreshold) {
      peakBucketCount += 1;
    }
    const isSilent = val <= silenceThreshold;
    if (isSilent) {
      silentBuckets += 1;
      if (activeSilenceStart === null) {
        activeSilenceStart = b * bucketDurationSec;
      }
    } else if (activeSilenceStart !== null) {
      const endSec = b * bucketDurationSec;
      if (endSec - activeSilenceStart >= Math.max(0.25, bucketDurationSec)) {
        silenceSegments.push({
          startSec: Number(activeSilenceStart.toFixed(2)),
          endSec: Number(endSec.toFixed(2)),
        });
      }
      activeSilenceStart = null;
    }
  }
  if (activeSilenceStart !== null) {
    const endSec = targetDurationSec;
    if (endSec - activeSilenceStart >= Math.max(0.25, bucketDurationSec)) {
      silenceSegments.push({
        startSec: Number(activeSilenceStart.toFixed(2)),
        endSec: Number(endSec.toFixed(2)),
      });
    }
  }

  return {
    peaks,
    scaledLevels,
    silenceSegments,
    peakMarkers: extractPeakMarkers(peaks, bucketDurationSec, peakThreshold),
    peakBucketCount,
    silentPercent: bucketCount > 0 ? Math.round((silentBuckets / bucketCount) * 100) : 100,
  };
}

export function buildTimelineWaveformAnalysis(params: {
  samples: Float32Array | number[];
  sampleRate: number;
  totalDurationSec: number;
  volume?: number;
  bucketCount?: number;
  loopAudio?: boolean;
  silenceThreshold?: number;
  peakThreshold?: number;
}): TimelineWaveformAnalysis {
  const bucketCount = Math.max(16, Math.min(256, Math.round(params.bucketCount ?? 120)));
  const volume = Math.max(0, Math.min(1, params.volume ?? 1));
  const silenceThreshold = params.silenceThreshold ?? 0.06;
  const peakThreshold = params.peakThreshold ?? 0.82;
  const { samples, sampleRate } = params;

  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      peaks: Array.from({ length: bucketCount }, () => 0),
      scaledLevels: Array.from({ length: bucketCount }, () => 0),
      silenceSegments:
        params.totalDurationSec > 0
          ? [{ startSec: 0, endSec: params.totalDurationSec }]
          : [],
      peakMarkers: [],
      peakBucketCount: 0,
      silentPercent: 100,
    };
  }

  const audioDurationSec = samples.length / sampleRate;
  const targetDurationSec =
    params.totalDurationSec > 0 ? params.totalDurationSec : audioDurationSec;
  const bucketDurationSec = targetDurationSec / bucketCount;

  const rawBucketPeaks: number[] = [];
  let maxObserved = 0;

  for (let b = 0; b < bucketCount; b += 1) {
    const tStart = b * bucketDurationSec;
    const tEnd = (b + 1) * bucketDurationSec;

    let bucketPeak = 0;
    // Sample evenly across the bucket window (up to 64 taps per bucket for O(1) UI speed)
    const tapCount = Math.max(
      4,
      Math.min(64, Math.ceil((tEnd - tStart) * Math.min(sampleRate, 4000)))
    );

    for (let tap = 0; tap < tapCount; tap += 1) {
      const t = tStart + ((tap + 0.5) / tapCount) * (tEnd - tStart);
      let audioT = t;
      if (params.loopAudio && audioDurationSec > 0) {
        audioT = t % audioDurationSec;
      }
      if (audioT < 0 || audioT >= audioDurationSec) {
        continue;
      }
      const sampleIdx = Math.min(samples.length - 1, Math.floor(audioT * sampleRate));
      const amp = Math.abs(samples[sampleIdx]) * volume;
      if (amp > bucketPeak) bucketPeak = amp;
    }

    rawBucketPeaks.push(bucketPeak);
    if (bucketPeak > maxObserved) maxObserved = bucketPeak;
  }

  return finalizeWaveformAnalysis({
    rawBucketPeaks,
    maxObserved,
    targetDurationSec,
    silenceThreshold,
    peakThreshold,
  });
}

export interface ClipAudioSegmentInput {
  startSec: number;
  endSec: number;
  sourceStartSec: number;
  muted: boolean;
  samples?: Float32Array | number[] | null;
  sampleRate?: number;
}

export function buildCompositeClipsWaveformAnalysis(params: {
  clipSegments: ClipAudioSegmentInput[];
  totalDurationSec: number;
  bgAudio?: {
    samples: Float32Array | number[];
    sampleRate: number;
    volume?: number;
    loopAudio?: boolean;
  } | null;
  bucketCount?: number;
  silenceThreshold?: number;
  peakThreshold?: number;
}): TimelineWaveformAnalysis {
  const bucketCount = Math.max(16, Math.min(512, Math.round(params.bucketCount ?? 120)));
  const silenceThreshold = params.silenceThreshold ?? 0.06;
  const peakThreshold = params.peakThreshold ?? 0.82;

  const hasValidBg =
    Boolean(params.bgAudio) &&
    Boolean(params.bgAudio?.samples) &&
    params.bgAudio!.samples.length > 0 &&
    Number.isFinite(params.bgAudio!.sampleRate) &&
    params.bgAudio!.sampleRate > 0;

  const bgDurationSec = hasValidBg
    ? params.bgAudio!.samples.length / params.bgAudio!.sampleRate
    : 0;
  const bgVolume = hasValidBg ? Math.max(0, Math.min(1, params.bgAudio!.volume ?? 1)) : 0;

  const hasValidClipAudio = params.clipSegments.some(
    (seg) =>
      !seg.muted &&
      seg.samples &&
      seg.samples.length > 0 &&
      seg.sampleRate &&
      Number.isFinite(seg.sampleRate) &&
      seg.sampleRate > 0 &&
      seg.endSec > seg.startSec
  );

  const targetDurationSec =
    params.totalDurationSec > 0 ? params.totalDurationSec : bgDurationSec;

  if ((!hasValidBg && !hasValidClipAudio) || targetDurationSec <= 0) {
    return {
      peaks: Array.from({ length: bucketCount }, () => 0),
      scaledLevels: Array.from({ length: bucketCount }, () => 0),
      silenceSegments:
        targetDurationSec > 0 ? [{ startSec: 0, endSec: targetDurationSec }] : [],
      peakMarkers: [],
      peakBucketCount: 0,
      silentPercent: 100,
    };
  }

  const bucketDurationSec = targetDurationSec / bucketCount;
  const rawBucketPeaks: number[] = [];
  let maxObserved = 0;

  // Determine highest effective sample rate across active sources for tap density
  let effectiveSampleRate = hasValidBg ? params.bgAudio!.sampleRate : 1000;
  for (const seg of params.clipSegments) {
    if (!seg.muted && seg.sampleRate && seg.sampleRate > effectiveSampleRate) {
      effectiveSampleRate = seg.sampleRate;
    }
  }

  for (let b = 0; b < bucketCount; b += 1) {
    const tStart = b * bucketDurationSec;
    const tEnd = (b + 1) * bucketDurationSec;

    let bucketPeak = 0;
    const tapCount = Math.max(
      4,
      Math.min(64, Math.ceil((tEnd - tStart) * Math.min(effectiveSampleRate, 4000)))
    );

    for (let tap = 0; tap < tapCount; tap += 1) {
      const t = tStart + ((tap + 0.5) / tapCount) * (tEnd - tStart);
      let combinedAmp = 0;

      // Active imported clip segment audio at timeline time t
      for (const seg of params.clipSegments) {
        if (t < seg.startSec || t >= seg.endSec) continue;
        if (
          !seg.muted &&
          seg.samples &&
          seg.samples.length > 0 &&
          seg.sampleRate &&
          seg.sampleRate > 0
        ) {
          const clipAudioSec = seg.samples.length / seg.sampleRate;
          const localOffsetSec = Math.max(0, seg.sourceStartSec) + (t - seg.startSec);
          if (localOffsetSec >= 0 && localOffsetSec < clipAudioSec) {
            const idx = Math.min(
              seg.samples.length - 1,
              Math.floor(localOffsetSec * seg.sampleRate)
            );
            const amp = Math.abs(seg.samples[idx]);
            if (amp > combinedAmp) combinedAmp = amp;
          }
        }
        break;
      }

      // Optional background music audio contribution at timeline time t
      if (hasValidBg && bgDurationSec > 0) {
        const bgT = params.bgAudio!.loopAudio ? t % bgDurationSec : t;
        if (bgT >= 0 && bgT < bgDurationSec) {
          const bgIdx = Math.min(
            params.bgAudio!.samples.length - 1,
            Math.floor(bgT * params.bgAudio!.sampleRate)
          );
          const bgAmp = Math.abs(params.bgAudio!.samples[bgIdx]) * bgVolume;
          if (bgAmp > combinedAmp) combinedAmp = bgAmp;
        }
      }

      if (combinedAmp > bucketPeak) bucketPeak = combinedAmp;
    }

    rawBucketPeaks.push(bucketPeak);
    if (bucketPeak > maxObserved) maxObserved = bucketPeak;
  }

  return finalizeWaveformAnalysis({
    rawBucketPeaks,
    maxObserved,
    targetDurationSec,
    silenceThreshold,
    peakThreshold,
  });
}

// ============================================================================
// Command Pattern for Video Studio Timeline Actions
// ============================================================================

export interface StudioCompositionState {
  bgAudioFileId: string;
  bgAudioVolume: number;
  aspectRatio: AspectRatioOption;
}

export const DEFAULT_STUDIO_COMPOSITION: StudioCompositionState = {
  bgAudioFileId: '',
  bgAudioVolume: 0.6,
  aspectRatio: '16:9',
};

export type TimelineCommandKind =
  | 'add-clip'
  | 'remove-clip'
  | 'duplicate-clip'
  | 'reorder-clip'
  | 'update-clip'
  | 'update-all-clips'
  | 'update-composition'
  | 'clear-timeline';

export interface TimelineCommand {
  id: string;
  kind: TimelineCommandKind;
  label: string;
  timestamp: number;
  mergeKey?: string;
  execute: (clips: TimelineClip[]) => TimelineClip[];
  undo: (clips: TimelineClip[]) => TimelineClip[];
  executeComposition?: (composition: StudioCompositionState) => StudioCompositionState;
  undoComposition?: (composition: StudioCompositionState) => StudioCompositionState;
}

export interface TimelineCommandHistoryState {
  clips: TimelineClip[];
  composition: StudioCompositionState;
  undoStack: TimelineCommand[];
  redoStack: TimelineCommand[];
}

function nextCommandId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createAddClipCommand(
  clip: TimelineClip,
  insertIndex?: number
): TimelineCommand {
  return {
    id: nextCommandId('cmd-add'),
    kind: 'add-clip',
    label: `Add ${clip.file.name}`,
    timestamp: Date.now(),
    execute: (clips) => {
      if (clips.some((c) => c.id === clip.id)) return clips;
      if (
        typeof insertIndex === 'number' &&
        insertIndex >= 0 &&
        insertIndex <= clips.length
      ) {
        const next = [...clips];
        next.splice(insertIndex, 0, clip);
        return next;
      }
      return [...clips, clip];
    },
    undo: (clips) => clips.filter((c) => c.id !== clip.id),
  };
}

export function createRemoveClipCommand(
  clip: TimelineClip,
  originalIndex: number
): TimelineCommand {
  return {
    id: nextCommandId('cmd-remove'),
    kind: 'remove-clip',
    label: `Remove ${clip.file.name}`,
    timestamp: Date.now(),
    execute: (clips) => clips.filter((c) => c.id !== clip.id),
    undo: (clips) => {
      if (clips.some((c) => c.id === clip.id)) return clips;
      const clampedIdx = Math.max(0, Math.min(clips.length, originalIndex));
      const next = [...clips];
      next.splice(clampedIdx, 0, clip);
      return next;
    },
  };
}

export function createDuplicateClipCommand(
  copy: TimelineClip,
  insertIndex?: number
): TimelineCommand {
  return {
    id: nextCommandId('cmd-dup'),
    kind: 'duplicate-clip',
    label: `Duplicate ${copy.file.name}`,
    timestamp: Date.now(),
    execute: (clips) => {
      if (clips.some((c) => c.id === copy.id)) return clips;
      if (
        typeof insertIndex === 'number' &&
        insertIndex >= 0 &&
        insertIndex <= clips.length
      ) {
        const next = [...clips];
        next.splice(insertIndex, 0, copy);
        return next;
      }
      return [...clips, copy];
    },
    undo: (clips) => clips.filter((c) => c.id !== copy.id),
  };
}

export function createReorderClipCommand(
  fromIndex: number,
  toIndex: number,
  clipName?: string
): TimelineCommand {
  return {
    id: nextCommandId('cmd-reorder'),
    kind: 'reorder-clip',
    label: clipName ? `Reorder ${clipName}` : 'Reorder clip',
    timestamp: Date.now(),
    execute: (clips) => reorderTimelineClips(clips, fromIndex, toIndex),
    undo: (clips) => reorderTimelineClips(clips, toIndex, fromIndex),
  };
}

export function createUpdateClipCommand(
  clipId: string,
  previousPatch: Partial<TimelineClip>,
  nextPatch: Partial<TimelineClip>,
  label?: string
): TimelineCommand {
  const propSignature = Object.keys(nextPatch).sort().join(',');
  return {
    id: nextCommandId('cmd-update'),
    kind: 'update-clip',
    label: label || 'Edit clip properties',
    timestamp: Date.now(),
    mergeKey: propSignature ? `update:${clipId}:${propSignature}` : undefined,
    execute: (clips) =>
      clips.map((c) => (c.id === clipId ? { ...c, ...nextPatch } : c)),
    undo: (clips) =>
      clips.map((c) => (c.id === clipId ? { ...c, ...previousPatch } : c)),
  };
}

export function createBatchUpdateClipsCommand(
  updates: Array<{
    clipId: string;
    previousPatch: Partial<TimelineClip>;
    nextPatch: Partial<TimelineClip>;
  }>,
  label = 'Update all clips'
): TimelineCommand {
  const nextMap = new Map(updates.map((u) => [u.clipId, u.nextPatch]));
  const prevMap = new Map(updates.map((u) => [u.clipId, u.previousPatch]));
  return {
    id: nextCommandId('cmd-batch-update'),
    kind: 'update-all-clips',
    label,
    timestamp: Date.now(),
    execute: (clips) =>
      clips.map((c) => {
        const patch = nextMap.get(c.id);
        return patch ? { ...c, ...patch } : c;
      }),
    undo: (clips) =>
      clips.map((c) => {
        const patch = prevMap.get(c.id);
        return patch ? { ...c, ...patch } : c;
      }),
  };
}

export function createUpdateCompositionCommand(
  previousPatch: Partial<StudioCompositionState>,
  nextPatch: Partial<StudioCompositionState>,
  label?: string
): TimelineCommand {
  const propSignature = Object.keys(nextPatch).sort().join(',');
  return {
    id: nextCommandId('cmd-comp'),
    kind: 'update-composition',
    label: label || 'Update composition settings',
    timestamp: Date.now(),
    mergeKey: propSignature ? `composition:${propSignature}` : undefined,
    execute: (clips) => clips,
    undo: (clips) => clips,
    executeComposition: (composition) => ({ ...composition, ...nextPatch }),
    undoComposition: (composition) => ({ ...composition, ...previousPatch }),
  };
}

export function createClearTimelineCommand(
  previousClips: TimelineClip[],
  label?: string
): TimelineCommand {
  const snapshot = [...previousClips];
  return {
    id: nextCommandId('cmd-clear'),
    kind: 'clear-timeline',
    label:
      label ||
      `Clear timeline (${snapshot.length} clip${snapshot.length === 1 ? '' : 's'})`,
    timestamp: Date.now(),
    execute: () => [],
    undo: (clips) => (clips.length === 0 ? snapshot : clips),
  };
}

export function createCommandHistory(
  initialClips: TimelineClip[] = [],
  initialComposition: Partial<StudioCompositionState> = {}
): TimelineCommandHistoryState {
  return {
    clips: initialClips,
    composition: {
      ...DEFAULT_STUDIO_COMPOSITION,
      ...initialComposition,
    },
    undoStack: [],
    redoStack: [],
  };
}

export function executeTimelineCommand(
  state: TimelineCommandHistoryState,
  command: TimelineCommand,
  options?: { coalesceWindowMs?: number }
): TimelineCommandHistoryState {
  const nextClips = command.execute(state.clips);
  const nextComposition = command.executeComposition
    ? command.executeComposition(state.composition)
    : state.composition;
  const coalesceWindowMs = options?.coalesceWindowMs ?? 0;
  const top = state.undoStack[state.undoStack.length - 1];

  const isCoalesceableKind =
    (top?.kind === 'update-clip' && command.kind === 'update-clip') ||
    (top?.kind === 'update-composition' && command.kind === 'update-composition');

  if (
    coalesceWindowMs > 0 &&
    top &&
    isCoalesceableKind &&
    top.mergeKey &&
    top.mergeKey === command.mergeKey &&
    command.timestamp - top.timestamp <= coalesceWindowMs
  ) {
    const mergedCommand: TimelineCommand = {
      ...command,
      id: top.id,
      undo: top.undo,
      undoComposition: top.undoComposition ?? command.undoComposition,
    };
    return {
      clips: nextClips,
      composition: nextComposition,
      undoStack: [...state.undoStack.slice(0, -1), mergedCommand],
      redoStack: [],
    };
  }

  return {
    clips: nextClips,
    composition: nextComposition,
    undoStack: [...state.undoStack, command].slice(-MAX_HISTORY_STEPS),
    redoStack: [],
  };
}

export function undoTimelineCommand(
  state: TimelineCommandHistoryState
): TimelineCommandHistoryState {
  if (state.undoStack.length === 0) return state;
  const command = state.undoStack[state.undoStack.length - 1];
  const nextClips = command.undo(state.clips);
  const nextComposition = command.undoComposition
    ? command.undoComposition(state.composition)
    : state.composition;
  return {
    clips: nextClips,
    composition: nextComposition,
    undoStack: state.undoStack.slice(0, -1),
    redoStack: [command, ...state.redoStack].slice(0, MAX_HISTORY_STEPS),
  };
}

export function redoTimelineCommand(
  state: TimelineCommandHistoryState
): TimelineCommandHistoryState {
  if (state.redoStack.length === 0) return state;
  const [command, ...remainingRedo] = state.redoStack;
  const nextClips = command.execute(state.clips);
  const nextComposition = command.executeComposition
    ? command.executeComposition(state.composition)
    : state.composition;
  return {
    clips: nextClips,
    composition: nextComposition,
    undoStack: [...state.undoStack, command].slice(-MAX_HISTORY_STEPS),
    redoStack: remainingRedo,
  };
}

export function patchTimelineClipWithoutHistory(
  state: TimelineCommandHistoryState,
  clipId: string,
  patch: Partial<TimelineClip>
): TimelineCommandHistoryState {
  let changed = false;
  const nextClips = state.clips.map((c) => {
    if (c.id !== clipId) return c;
    changed = true;
    return { ...c, ...patch };
  });
  return changed ? { ...state, clips: nextClips } : state;
}

export interface TimelineRulerTick {
  timeSec: number;
  percent: number;
  isMajor: boolean;
}

export function clampTimelineZoom(
  zoomPercent: number,
  minZoom = 50,
  maxZoom = 400
): number {
  if (!Number.isFinite(zoomPercent)) return 100;
  return Math.max(minZoom, Math.min(maxZoom, Math.round(zoomPercent)));
}

export function buildTimelineRulerTicks(
  totalDurationSec: number,
  zoomPercent: number
): { stepSec: number; ticks: TimelineRulerTick[] } {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    return { stepSec: 1, ticks: [] };
  }
  const scale = Math.max(0.5, clampTimelineZoom(zoomPercent) / 100);
  const effectiveDensitySec = totalDurationSec / scale;

  let stepSec = 1;
  if (effectiveDensitySec <= 2.5) stepSec = 0.2;
  else if (effectiveDensitySec <= 6) stepSec = 0.5;
  else if (effectiveDensitySec <= 16) stepSec = 1;
  else if (effectiveDensitySec <= 40) stepSec = 2;
  else if (effectiveDensitySec <= 90) stepSec = 5;
  else stepSec = 10;

  const majorEvery = stepSec < 1 ? Math.round(1 / stepSec) : 2;
  const ticks: TimelineRulerTick[] = [];
  const count = Math.floor(totalDurationSec / stepSec + 1e-6);

  for (let i = 0; i <= count; i += 1) {
    const timeSec = Number((i * stepSec).toFixed(2));
    if (timeSec > totalDurationSec + 1e-6) break;
    ticks.push({
      timeSec,
      percent: Math.min(100, (timeSec / totalDurationSec) * 100),
      isMajor: i % majorEvery === 0,
    });
  }

  return { stepSec, ticks };
}

export type TimelineSnapKind =
  | 'clip-boundary'
  | 'playhead'
  | 'clip-duration'
  | 'audio-marker'
  | 'grid-tick'
  | 'chapter-marker'
  | 'overlay-edge';

export interface TimelineSnapCandidate {
  timeSec: number;
  kind: TimelineSnapKind;
  label: string;
  track?: 'Ruler' | 'T1' | 'V1' | 'A1';
}

export interface TimelineSnapMatch {
  snappedSec: number;
  candidate: TimelineSnapCandidate;
}

export interface TimelineAlignmentGuide {
  timeSec: number;
  label: string;
  kind: TimelineSnapKind;
  edge?: 'start' | 'end' | 'playhead' | 'seam';
}

export interface TimelineCustomMarker {
  id: string;
  timeSec: number;
  label: string;
}

export interface TimelineSnapSettings {
  enabled: boolean;
  snapToPlayhead: boolean;
  snapToClipCuts: boolean;
  snapToAudioPeaks: boolean;
  snapToGrid: boolean;
  snapToMarkers: boolean;
  showAlignmentGuides: boolean;
  sensitivityPx: number;
}

export const DEFAULT_TIMELINE_SNAP_SETTINGS: TimelineSnapSettings = {
  enabled: true,
  snapToPlayhead: true,
  snapToClipCuts: true,
  snapToAudioPeaks: true,
  snapToGrid: true,
  snapToMarkers: true,
  showAlignmentGuides: true,
  sensitivityPx: 14,
};

export function resolveClipOverlayRange(clip: {
  durationSec: number;
  overlayStartOffsetSec?: number;
  overlayDurationSec?: number;
}): { startOffsetSec: number; durationSec: number; endOffsetSec: number } {
  const safeClipDur = Math.max(0.2, Number.isFinite(clip.durationSec) ? clip.durationSec : 1);
  const rawStart =
    typeof clip.overlayStartOffsetSec === 'number' && Number.isFinite(clip.overlayStartOffsetSec)
      ? clip.overlayStartOffsetSec
      : 0;
  const startOffsetSec = Number(
    Math.max(0, Math.min(Math.max(0, safeClipDur - 0.2), rawStart)).toFixed(2)
  );
  const maxDur = Math.max(0.2, safeClipDur - startOffsetSec);
  const rawDur =
    typeof clip.overlayDurationSec === 'number' && Number.isFinite(clip.overlayDurationSec)
      ? clip.overlayDurationSec
      : maxDur;
  const durationSec = Number(Math.max(0.2, Math.min(maxDur, rawDur)).toFixed(2));
  const endOffsetSec = Number(Math.min(safeClipDur, startOffsetSec + durationSec).toFixed(2));
  return { startOffsetSec, durationSec, endOffsetSec };
}

const SNAP_KIND_PRIORITY_PENALTY: Record<TimelineSnapKind, number> = {
  playhead: 0,
  'clip-boundary': 0.004,
  'chapter-marker': 0.01,
  'overlay-edge': 0.014,
  'clip-duration': 0.02,
  'audio-marker': 0.025,
  'grid-tick': 0.04,
};

export function collectMultiTrackSnapTargets(params: {
  settings: TimelineSnapSettings;
  playheadSec?: number;
  clipSegments?: Array<{ startSec: number; endSec: number; clipId?: string }>;
  overlayCues?: Array<{
    clipId: string;
    startSec: number;
    endSec: number;
    label?: string;
  }>;
  audioMarkers?: Array<{ timeSec: number; label: string }>;
  chapterMarkers?: Array<{ timeSec: number; label: string }>;
  gridTicks?: Array<{ timeSec: number; isMajor?: boolean }>;
  excludeClipId?: string;
  excludePlayhead?: boolean;
}): TimelineSnapCandidate[] {
  const {
    settings,
    playheadSec,
    clipSegments = [],
    overlayCues = [],
    audioMarkers = [],
    chapterMarkers = [],
    gridTicks = [],
    excludeClipId,
    excludePlayhead = false,
  } = params;

  const candidates: TimelineSnapCandidate[] = [];

  if (
    settings.snapToPlayhead &&
    !excludePlayhead &&
    typeof playheadSec === 'number' &&
    Number.isFinite(playheadSec) &&
    playheadSec >= 0
  ) {
    candidates.push({
      timeSec: Number(playheadSec.toFixed(2)),
      kind: 'playhead',
      label: 'Playhead',
      track: 'Ruler',
    });
  }

  if (settings.snapToClipCuts && clipSegments.length > 0) {
    candidates.push({
      timeSec: 0,
      kind: 'clip-boundary',
      label: 'Timeline Start',
      track: 'V1',
    });
    for (let i = 0; i < clipSegments.length; i += 1) {
      const seg = clipSegments[i];
      const nextSeg = clipSegments[i + 1];
      candidates.push({
        timeSec: Number(seg.endSec.toFixed(2)),
        kind: 'clip-boundary',
        label: nextSeg ? `Cut #${i + 1} / #${i + 2}` : `Clip #${i + 1} End`,
        track: 'V1',
      });
    }
  }

  if (settings.snapToMarkers) {
    for (const marker of chapterMarkers) {
      if (!Number.isFinite(marker.timeSec) || marker.timeSec < 0) continue;
      candidates.push({
        timeSec: Number(marker.timeSec.toFixed(2)),
        kind: 'chapter-marker',
        label: marker.label,
        track: 'Ruler',
      });
    }

    for (let i = 0; i < overlayCues.length; i += 1) {
      const cue = overlayCues[i];
      if (excludeClipId && cue.clipId === excludeClipId) continue;
      const cueLabel = cue.label || `T1 #${i + 1}`;
      if (Number.isFinite(cue.startSec) && cue.startSec >= 0) {
        candidates.push({
          timeSec: Number(cue.startSec.toFixed(2)),
          kind: 'overlay-edge',
          label: `${cueLabel} In`,
          track: 'T1',
        });
      }
      if (Number.isFinite(cue.endSec) && cue.endSec > cue.startSec) {
        candidates.push({
          timeSec: Number(cue.endSec.toFixed(2)),
          kind: 'overlay-edge',
          label: `${cueLabel} Out`,
          track: 'T1',
        });
      }
    }
  }

  if (settings.snapToAudioPeaks) {
    for (const marker of audioMarkers) {
      if (!Number.isFinite(marker.timeSec) || marker.timeSec < 0) continue;
      candidates.push({
        timeSec: Number(marker.timeSec.toFixed(2)),
        kind: 'audio-marker',
        label: marker.label,
        track: 'A1',
      });
    }
  }

  if (settings.snapToGrid) {
    for (const tick of gridTicks) {
      if (tick.isMajor === false) continue;
      if (!Number.isFinite(tick.timeSec) || tick.timeSec < 0) continue;
      candidates.push({
        timeSec: Number(tick.timeSec.toFixed(2)),
        kind: 'grid-tick',
        label: `Grid ${tick.timeSec.toFixed(tick.timeSec % 1 === 0 ? 0 : 1)}s`,
        track: 'Ruler',
      });
    }
  }

  return candidates;
}

export function findMultiTrackEdgeSnapMatch(params: {
  rawTimeSec: number;
  minTimeSec: number;
  maxTimeSec: number;
  candidates: TimelineSnapCandidate[];
  toleranceSec: number;
}): TimelineSnapMatch | null {
  const { rawTimeSec, minTimeSec, maxTimeSec, candidates, toleranceSec } = params;
  if (!Number.isFinite(rawTimeSec) || toleranceSec <= 0 || candidates.length === 0) {
    return null;
  }

  let best: TimelineSnapCandidate | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const cand of candidates) {
    if (cand.timeSec < minTimeSec - 0.001 || cand.timeSec > maxTimeSec + 0.001) {
      continue;
    }
    const delta = Math.abs(rawTimeSec - cand.timeSec);
    if (delta > toleranceSec) continue;
    const score = delta + (SNAP_KIND_PRIORITY_PENALTY[cand.kind] ?? 0.02);
    if (score < bestScore) {
      best = cand;
      bestScore = score;
    }
  }

  if (!best) return null;
  const clamped = Number(
    Math.max(minTimeSec, Math.min(maxTimeSec, best.timeSec)).toFixed(2)
  );
  return {
    snappedSec: clamped,
    candidate: best,
  };
}

export function findMultiTrackBlockMoveSnapMatch(params: {
  rawStartSec: number;
  blockDurationSec: number;
  minStartSec: number;
  maxStartSec: number;
  candidates: TimelineSnapCandidate[];
  toleranceSec: number;
}): {
  snappedStartSec: number;
  guides: TimelineAlignmentGuide[];
  primaryCandidate: TimelineSnapCandidate;
} | null {
  const {
    rawStartSec,
    blockDurationSec,
    minStartSec,
    maxStartSec,
    candidates,
    toleranceSec,
  } = params;
  if (!Number.isFinite(rawStartSec) || toleranceSec <= 0 || candidates.length === 0) {
    return null;
  }

  const startMatch = findMultiTrackEdgeSnapMatch({
    rawTimeSec: rawStartSec,
    minTimeSec: minStartSec,
    maxTimeSec: maxStartSec,
    candidates,
    toleranceSec,
  });

  const rawEndSec = rawStartSec + blockDurationSec;
  const endMatch = findMultiTrackEdgeSnapMatch({
    rawTimeSec: rawEndSec,
    minTimeSec: minStartSec + blockDurationSec,
    maxTimeSec: maxStartSec + blockDurationSec,
    candidates,
    toleranceSec,
  });

  if (!startMatch && !endMatch) return null;

  let chosenStartSec: number;
  let primaryCandidate: TimelineSnapCandidate;
  let primaryEdge: 'start' | 'end';

  if (startMatch && endMatch) {
    const startScore =
      Math.abs(rawStartSec - startMatch.snappedSec) +
      (SNAP_KIND_PRIORITY_PENALTY[startMatch.candidate.kind] ?? 0.02);
    const endScore =
      Math.abs(rawEndSec - endMatch.snappedSec) +
      (SNAP_KIND_PRIORITY_PENALTY[endMatch.candidate.kind] ?? 0.02);
    if (startScore <= endScore) {
      chosenStartSec = startMatch.snappedSec;
      primaryCandidate = startMatch.candidate;
      primaryEdge = 'start';
    } else {
      chosenStartSec = Number((endMatch.snappedSec - blockDurationSec).toFixed(2));
      primaryCandidate = endMatch.candidate;
      primaryEdge = 'end';
    }
  } else if (startMatch) {
    chosenStartSec = startMatch.snappedSec;
    primaryCandidate = startMatch.candidate;
    primaryEdge = 'start';
  } else {
    chosenStartSec = Number((endMatch!.snappedSec - blockDurationSec).toFixed(2));
    primaryCandidate = endMatch!.candidate;
    primaryEdge = 'end';
  }

  chosenStartSec = Number(
    Math.max(minStartSec, Math.min(maxStartSec, chosenStartSec)).toFixed(2)
  );
  const chosenEndSec = Number((chosenStartSec + blockDurationSec).toFixed(2));

  const guides: TimelineAlignmentGuide[] = [
    {
      timeSec: primaryEdge === 'start' ? chosenStartSec : chosenEndSec,
      label: primaryCandidate.label,
      kind: primaryCandidate.kind,
      edge: primaryEdge,
    },
  ];

  // If the opposite edge also lands directly on a multi-track snap target, emit a secondary alignment guide!
  const oppositeTime = primaryEdge === 'start' ? chosenEndSec : chosenStartSec;
  const secondaryMatch = findMultiTrackEdgeSnapMatch({
    rawTimeSec: oppositeTime,
    minTimeSec: oppositeTime - 0.03,
    maxTimeSec: oppositeTime + 0.03,
    candidates,
    toleranceSec: 0.03,
  });
  if (
    secondaryMatch &&
    Math.abs(secondaryMatch.snappedSec - guides[0].timeSec) >= 0.05
  ) {
    guides.push({
      timeSec: secondaryMatch.snappedSec,
      label: secondaryMatch.candidate.label,
      kind: secondaryMatch.candidate.kind,
      edge: primaryEdge === 'start' ? 'end' : 'start',
    });
  }

  return {
    snappedStartSec: chosenStartSec,
    guides,
    primaryCandidate,
  };
}

export function computeTimelineSnapToleranceSec(
  totalDurationSec: number,
  zoomPercent: number,
  thresholdPx = 14,
  baseTrackWidthPx = 840
): number {
  if (!Number.isFinite(totalDurationSec) || totalDurationSec <= 0) return 0.15;
  const scale = Math.max(0.5, clampTimelineZoom(zoomPercent) / 100);
  const raw = (thresholdPx / (baseTrackWidthPx * scale)) * totalDurationSec;
  return Math.max(0.06, Math.min(0.6, Number(raw.toFixed(3))));
}

export function findPlayheadSnapMatch(params: {
  rawTimeSec: number;
  clipSegments: Array<{ startSec: number; endSec: number; label?: string }>;
  extraMarkers?: Array<{ timeSec: number; label: string }>;
  extraCandidates?: TimelineSnapCandidate[];
  toleranceSec: number;
}): TimelineSnapMatch | null {
  const {
    rawTimeSec,
    clipSegments,
    extraMarkers = [],
    extraCandidates = [],
    toleranceSec,
  } = params;
  if (!Number.isFinite(rawTimeSec) || toleranceSec <= 0 || clipSegments.length === 0) {
    return null;
  }

  const candidates: TimelineSnapCandidate[] = [
    { timeSec: 0, kind: 'clip-boundary', label: 'Timeline Start', track: 'V1' },
  ];
  for (let i = 0; i < clipSegments.length; i += 1) {
    const seg = clipSegments[i];
    const nextSeg = clipSegments[i + 1];
    candidates.push({
      timeSec: Number(seg.endSec.toFixed(2)),
      kind: 'clip-boundary',
      label: nextSeg
        ? `Cut #${i + 1} / #${i + 2}`
        : `Clip #${i + 1} End`,
      track: 'V1',
    });
  }
  for (const marker of extraMarkers) {
    if (!Number.isFinite(marker.timeSec) || marker.timeSec < 0) continue;
    candidates.push({
      timeSec: Number(marker.timeSec.toFixed(2)),
      kind: 'audio-marker',
      label: marker.label,
      track: 'A1',
    });
  }
  for (const extra of extraCandidates) {
    if (!Number.isFinite(extra.timeSec) || extra.timeSec < 0) continue;
    candidates.push(extra);
  }

  let best: TimelineSnapCandidate | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const cand of candidates) {
    const delta = Math.abs(rawTimeSec - cand.timeSec);
    if (delta > toleranceSec) continue;
    const priorityPenalty =
      cand.kind === 'clip-boundary'
        ? 0
        : (SNAP_KIND_PRIORITY_PENALTY[cand.kind] ?? 0.025);
    const score = delta + priorityPenalty;
    if (score < bestScore) {
      best = cand;
      bestScore = score;
    }
  }

  return best
    ? { snappedSec: best.timeSec, candidate: best }
    : null;
}

export function findClipTrimSnapMatch(params: {
  clipStartSec: number;
  rawDurationSec: number;
  minDurationSec: number;
  maxDurationSec: number;
  playheadSec: number;
  otherClips: Array<{ durationSec: number; label: string }>;
  extraMarkers?: Array<{ timeSec: number; label: string }>;
  extraCandidates?: TimelineSnapCandidate[];
  toleranceSec: number;
}): {
  snappedDurationSec: number;
  guideTimeSec: number;
  candidate: TimelineSnapCandidate;
} | null {
  const {
    clipStartSec,
    rawDurationSec,
    minDurationSec,
    maxDurationSec,
    playheadSec,
    otherClips,
    extraMarkers = [],
    extraCandidates = [],
    toleranceSec,
  } = params;

  if (!Number.isFinite(rawDurationSec) || toleranceSec <= 0) return null;

  let bestMatch: {
    snappedDurationSec: number;
    guideTimeSec: number;
    candidate: TimelineSnapCandidate;
    score: number;
  } | null = null;

  const consider = (
    snappedDurationSec: number,
    guideTimeSec: number,
    candidate: TimelineSnapCandidate,
    penalty: number
  ) => {
    if (snappedDurationSec < minDurationSec || snappedDurationSec > maxDurationSec) return;
    const delta = Math.abs(rawDurationSec - snappedDurationSec);
    if (delta > toleranceSec) return;
    const score = delta + penalty;
    if (!bestMatch || score < bestMatch.score) {
      bestMatch = {
        snappedDurationSec,
        guideTimeSec,
        candidate,
        score,
      };
    }
  };

  // Priority 1: Snap clip end boundary directly to the playback playhead
  if (Number.isFinite(playheadSec) && playheadSec > clipStartSec) {
    const playheadDur = Number((playheadSec - clipStartSec).toFixed(2));
    consider(
      playheadDur,
      Number(playheadSec.toFixed(2)),
      {
        timeSec: Number(playheadSec.toFixed(2)),
        kind: 'playhead',
        label: 'Playhead',
        track: 'Ruler',
      },
      0
    );
  }

  // Priority 2: Magnetically match duration with another clip on the timeline
  for (const other of otherClips) {
    const targetDur = Number(other.durationSec.toFixed(2));
    const guide = Number((clipStartSec + targetDur).toFixed(2));
    consider(
      targetDur,
      guide,
      {
        timeSec: guide,
        kind: 'clip-duration',
        label: `Match ${other.label}`,
        track: 'V1',
      },
      0.02
    );
  }

  // Priority 3: Magnetically align cut edge to timeline audio peak markers
  for (const marker of extraMarkers) {
    if (!Number.isFinite(marker.timeSec) || marker.timeSec <= clipStartSec) continue;
    const markerDur = Number((marker.timeSec - clipStartSec).toFixed(2));
    consider(
      markerDur,
      Number(marker.timeSec.toFixed(2)),
      {
        timeSec: Number(marker.timeSec.toFixed(2)),
        kind: 'audio-marker',
        label: marker.label,
        track: 'A1',
      },
      0.035
    );
  }

  // Priority 4: Multi-track chapter markers, T1 overlay edges, and ruler grid ticks
  for (const extra of extraCandidates) {
    if (!Number.isFinite(extra.timeSec) || extra.timeSec <= clipStartSec) continue;
    const dur = Number((extra.timeSec - clipStartSec).toFixed(2));
    consider(
      dur,
      Number(extra.timeSec.toFixed(2)),
      extra,
      SNAP_KIND_PRIORITY_PENALTY[extra.kind] ?? 0.035
    );
  }

  if (!bestMatch) return null;
  const resolved = bestMatch as {
    snappedDurationSec: number;
    guideTimeSec: number;
    candidate: TimelineSnapCandidate;
    score: number;
  };
  return {
    snappedDurationSec: resolved.snappedDurationSec,
    guideTimeSec: resolved.guideTimeSec,
    candidate: resolved.candidate,
  };
}

export interface StereoAudioMeterReading {
  leftPeak: number;
  rightPeak: number;
  leftDb: number;
  rightDb: number;
  isActive: boolean;
  isClipping: boolean;
}

export function amplitudeToDb(amplitude: number, floorDb = -60): number {
  if (!Number.isFinite(amplitude) || amplitude <= 0.0005) return floorDb;
  const db = 20 * Math.log10(Math.min(1, amplitude));
  return Math.max(floorDb, Math.min(0, Number(db.toFixed(1))));
}

function measureWindowPeak(
  samples: Float32Array | number[],
  sampleRate: number,
  centerTimeSec: number,
  windowSec: number,
  loopAudio: boolean
): number {
  if (!samples || samples.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return 0;
  }
  const totalSec = samples.length / sampleRate;
  if (totalSec <= 0) return 0;

  let tCenter = centerTimeSec;
  if (loopAudio) {
    tCenter = ((tCenter % totalSec) + totalSec) % totalSec;
  } else if (tCenter < 0 || tCenter >= totalSec) {
    return 0;
  }

  const halfWinSamples = Math.max(8, Math.floor((windowSec * 0.5) * sampleRate));
  const centerIdx = Math.min(samples.length - 1, Math.max(0, Math.floor(tCenter * sampleRate)));
  const startIdx = Math.max(0, centerIdx - halfWinSamples);
  const endIdx = Math.min(samples.length - 1, centerIdx + halfWinSamples);
  const span = endIdx - startIdx + 1;
  const stride = Math.max(1, Math.floor(span / 256));

  let peak = 0;
  for (let i = startIdx; i <= endIdx; i += stride) {
    const abs = Math.abs(samples[i]);
    if (abs > peak) peak = abs;
  }
  return Math.min(1, Number(peak.toFixed(4)));
}

export function computeClipStereoMeterReading(params: {
  leftSamples: Float32Array | number[];
  rightSamples: Float32Array | number[];
  sampleRate: number;
  sourceStartSec: number;
  clipStartSec: number;
  clipEndSec: number;
  playheadSec: number;
  muted: boolean;
  volume?: number;
  loopAudio?: boolean;
  windowSec?: number;
}): StereoAudioMeterReading {
  const {
    leftSamples,
    rightSamples,
    sampleRate,
    sourceStartSec,
    clipStartSec,
    clipEndSec,
    playheadSec,
    muted,
    volume = 1,
    loopAudio = false,
    windowSec = 0.055,
  } = params;

  const isInsideClip =
    !muted &&
    playheadSec >= clipStartSec &&
    (playheadSec < clipEndSec || (clipEndSec > clipStartSec && playheadSec === clipStartSec));

  if (!isInsideClip || !leftSamples || leftSamples.length === 0 || sampleRate <= 0) {
    return {
      leftPeak: 0,
      rightPeak: 0,
      leftDb: -60,
      rightDb: -60,
      isActive: false,
      isClipping: false,
    };
  }

  const safeGain = Math.max(0, Math.min(1, volume));
  const localTimeSec = Math.max(0, sourceStartSec) + Math.max(0, playheadSec - clipStartSec);

  const leftPeak = Number(
    Math.min(
      1,
      measureWindowPeak(leftSamples, sampleRate, localTimeSec, windowSec, loopAudio) * safeGain
    ).toFixed(3)
  );
  const rightSource = rightSamples && rightSamples.length > 0 ? rightSamples : leftSamples;
  const rightPeak = Number(
    Math.min(
      1,
      measureWindowPeak(rightSource, sampleRate, localTimeSec, windowSec, loopAudio) * safeGain
    ).toFixed(3)
  );

  return {
    leftPeak,
    rightPeak,
    leftDb: amplitudeToDb(leftPeak),
    rightDb: amplitudeToDb(rightPeak),
    isActive: true,
    isClipping: leftPeak >= 0.95 || rightPeak >= 0.95,
  };
}

export function updateStereoMeterPeakHold(
  previousHold: { left: number; right: number } | undefined,
  currentReading: { leftPeak: number; rightPeak: number },
  dtSec: number,
  decayPerSec = 0.75
): { left: number; right: number } {
  const decay = Math.max(0, dtSec * decayPerSec);
  const prevL = previousHold?.left ?? 0;
  const prevR = previousHold?.right ?? 0;
  return {
    left: Number(Math.max(currentReading.leftPeak, Math.max(0, prevL - decay)).toFixed(3)),
    right: Number(Math.max(currentReading.rightPeak, Math.max(0, prevR - decay)).toFixed(3)),
  };
}

export function computeClipReorderTarget(params: {
  fromIndex: number;
  targetIndex: number;
  side: 'left' | 'right';
  clipCount: number;
}): number {
  const { fromIndex, targetIndex, side, clipCount } = params;
  if (
    fromIndex < 0 ||
    targetIndex < 0 ||
    fromIndex >= clipCount ||
    targetIndex >= clipCount ||
    fromIndex === targetIndex
  ) {
    return fromIndex;
  }
  if (fromIndex < targetIndex) {
    return side === 'left' ? targetIndex - 1 : targetIndex;
  }
  return side === 'left' ? targetIndex : targetIndex + 1;
}

const TIMELINE_SNAP_STORAGE_PREFIX = 'drivecut_timeline_snap_v1_';
const TIMELINE_SNAP_SETTINGS_PREFIX = 'drivecut_timeline_snap_settings_v2_';

export function loadTimelineSnapEnabled(userKey = 'default'): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return true;
  try {
    const raw = window.localStorage.getItem(
      `${TIMELINE_SNAP_STORAGE_PREFIX}${userKey || 'default'}`
    );
    if (raw === 'false') return false;
    if (raw === 'true') return true;
    return true;
  } catch {
    return true;
  }
}

export function saveTimelineSnapEnabled(
  userKey = 'default',
  enabled: boolean
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${TIMELINE_SNAP_STORAGE_PREFIX}${userKey || 'default'}`,
      enabled ? 'true' : 'false'
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadTimelineSnapSettings(userKey = 'default'): TimelineSnapSettings {
  const legacyEnabled = loadTimelineSnapEnabled(userKey);
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_TIMELINE_SNAP_SETTINGS, enabled: legacyEnabled };
  }
  try {
    const raw = window.localStorage.getItem(
      `${TIMELINE_SNAP_SETTINGS_PREFIX}${userKey || 'default'}`
    );
    if (!raw) {
      return { ...DEFAULT_TIMELINE_SNAP_SETTINGS, enabled: legacyEnabled };
    }
    const parsed = JSON.parse(raw) as Partial<TimelineSnapSettings>;
    const sens =
      typeof parsed.sensitivityPx === 'number' && Number.isFinite(parsed.sensitivityPx)
        ? Math.max(6, Math.min(28, Math.round(parsed.sensitivityPx)))
        : DEFAULT_TIMELINE_SNAP_SETTINGS.sensitivityPx;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : legacyEnabled,
      snapToPlayhead:
        typeof parsed.snapToPlayhead === 'boolean'
          ? parsed.snapToPlayhead
          : DEFAULT_TIMELINE_SNAP_SETTINGS.snapToPlayhead,
      snapToClipCuts:
        typeof parsed.snapToClipCuts === 'boolean'
          ? parsed.snapToClipCuts
          : DEFAULT_TIMELINE_SNAP_SETTINGS.snapToClipCuts,
      snapToAudioPeaks:
        typeof parsed.snapToAudioPeaks === 'boolean'
          ? parsed.snapToAudioPeaks
          : DEFAULT_TIMELINE_SNAP_SETTINGS.snapToAudioPeaks,
      snapToGrid:
        typeof parsed.snapToGrid === 'boolean'
          ? parsed.snapToGrid
          : DEFAULT_TIMELINE_SNAP_SETTINGS.snapToGrid,
      snapToMarkers:
        typeof parsed.snapToMarkers === 'boolean'
          ? parsed.snapToMarkers
          : DEFAULT_TIMELINE_SNAP_SETTINGS.snapToMarkers,
      showAlignmentGuides:
        typeof parsed.showAlignmentGuides === 'boolean'
          ? parsed.showAlignmentGuides
          : DEFAULT_TIMELINE_SNAP_SETTINGS.showAlignmentGuides,
      sensitivityPx: sens,
    };
  } catch {
    return { ...DEFAULT_TIMELINE_SNAP_SETTINGS, enabled: legacyEnabled };
  }
}

export function saveTimelineSnapSettings(
  userKey = 'default',
  settings: TimelineSnapSettings
): void {
  saveTimelineSnapEnabled(userKey, settings.enabled);
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      `${TIMELINE_SNAP_SETTINGS_PREFIX}${userKey || 'default'}`,
      JSON.stringify(settings)
    );
  } catch {
    // Ignore storage quota errors
  }
}


