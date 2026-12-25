import { getAuthHeaders } from './auth';
import { createDefaultV2OverlayClip } from './proVideoEngine';
import {
  isLikelyFillerWord,
  type TranscriptKeepRange,
  type TranscriptWord,
} from './transcriptEditor';
import type { DriveFile, V2OverlayClip } from '../types/drive';

export interface SilenceSegmentHint {
  startSec: number;
  endSec: number;
}

export interface MagicCutOptions {
  removeFillers: boolean;
  removeSilences: boolean;
  minSilenceGapSec: number; // e.g. 0.45s
  speechPadSec: number; // e.g. 0.06s natural breath padding
}

export const DEFAULT_MAGIC_CUT_OPTIONS: MagicCutOptions = {
  removeFillers: true,
  removeSilences: true,
  minSilenceGapSec: 0.45,
  speechPadSec: 0.06,
};

export interface MagicCutPlan {
  keepRanges: TranscriptKeepRange[];
  removedFillersCount: number;
  removedSilenceCount: number;
  silenceGaps: SilenceSegmentHint[];
  originalDurationSec: number;
  keptDurationSec: number;
  savedDurationSec: number;
}

const EXTENDED_FILLER_PHRASES = new Set([
  'um',
  'uh',
  'ah',
  'er',
  'erm',
  'hmm',
  'mhm',
  'uhh',
  'umm',
  'basically',
  'literally',
]);

export function isMagicCutFillerWord(word: TranscriptWord): boolean {
  if (word.isFiller || isLikelyFillerWord(word.text)) return true;
  const normalized = word.text.toLowerCase().replace(/[^a-z]/g, '');
  return EXTENDED_FILLER_PHRASES.has(normalized);
}

/**
 * Computes a non-destructive Magic Cut ripple plan by combining:
 * 1) Struck / filler words ("um", "uh", "er", "hmm", etc.)
 * 2) Dead-air silence gaps between spoken words exceeding `minSilenceGapSec`
 * 3) Optional waveform silence regions (when no transcript words exist yet)
 */
export function computeMagicCutPlan(
  words: ReadonlyArray<TranscriptWord>,
  totalDurationSec: number,
  options: Partial<MagicCutOptions> = {},
  waveformSilenceSegments: ReadonlyArray<SilenceSegmentHint> = []
): MagicCutPlan {
  const safeTotal = Math.max(0.5, Number.isFinite(totalDurationSec) ? totalDurationSec : 1);
  const cfg: MagicCutOptions = {
    removeFillers: options.removeFillers ?? DEFAULT_MAGIC_CUT_OPTIONS.removeFillers,
    removeSilences: options.removeSilences ?? DEFAULT_MAGIC_CUT_OPTIONS.removeSilences,
    minSilenceGapSec: Math.max(
      0.2,
      Math.min(3.0, options.minSilenceGapSec ?? DEFAULT_MAGIC_CUT_OPTIONS.minSilenceGapSec)
    ),
    speechPadSec: Math.max(
      0,
      Math.min(0.25, options.speechPadSec ?? DEFAULT_MAGIC_CUT_OPTIONS.speechPadSec)
    ),
  };

  // Fallback: pure waveform silence removal when no transcript words have been generated yet
  if (words.length === 0) {
    if (!cfg.removeSilences || waveformSilenceSegments.length === 0) {
      return {
        keepRanges: [{ startSec: 0, endSec: Number(safeTotal.toFixed(2)) }],
        removedFillersCount: 0,
        removedSilenceCount: 0,
        silenceGaps: [],
        originalDurationSec: Number(safeTotal.toFixed(2)),
        keptDurationSec: Number(safeTotal.toFixed(2)),
        savedDurationSec: 0,
      };
    }

    const validSilences = waveformSilenceSegments
      .map((s) => ({
        startSec: Math.max(0, Math.min(safeTotal, s.startSec)),
        endSec: Math.max(0, Math.min(safeTotal, s.endSec)),
      }))
      .filter((s) => s.endSec - s.startSec >= cfg.minSilenceGapSec)
      .sort((a, b) => a.startSec - b.startSec);

    const keepRanges: TranscriptKeepRange[] = [];
    let cursor = 0;
    for (const gap of validSilences) {
      const cutStart = Math.min(gap.endSec, gap.startSec + cfg.speechPadSec);
      const cutEnd = Math.max(cutStart, gap.endSec - cfg.speechPadSec);
      if (cutStart > cursor + 0.08) {
        keepRanges.push({
          startSec: Number(cursor.toFixed(2)),
          endSec: Number(cutStart.toFixed(2)),
        });
      }
      cursor = Math.max(cursor, cutEnd);
    }
    if (safeTotal - cursor > 0.08) {
      keepRanges.push({
        startSec: Number(cursor.toFixed(2)),
        endSec: Number(safeTotal.toFixed(2)),
      });
    }

    const finalRanges =
      keepRanges.length > 0 ? keepRanges : [{ startSec: 0, endSec: Number(safeTotal.toFixed(2)) }];
    const keptDur = finalRanges.reduce((sum, r) => sum + (r.endSec - r.startSec), 0);
    return {
      keepRanges: finalRanges,
      removedFillersCount: 0,
      removedSilenceCount: validSilences.length,
      silenceGaps: validSilences,
      originalDurationSec: Number(safeTotal.toFixed(2)),
      keptDurationSec: Number(keptDur.toFixed(2)),
      savedDurationSec: Number(Math.max(0, safeTotal - keptDur).toFixed(2)),
    };
  }

  let removedFillersCount = 0;
  const keptWords = [...words]
    .filter((w) => w.endSec > w.startSec)
    .sort((a, b) => a.startSec - b.startSec)
    .filter((w) => {
      if (w.deleted) return false;
      if (cfg.removeFillers && isMagicCutFillerWord(w)) {
        removedFillersCount += 1;
        return false;
      }
      return true;
    });

  if (keptWords.length === 0) {
    return {
      keepRanges: [],
      removedFillersCount,
      removedSilenceCount: 0,
      silenceGaps: [],
      originalDurationSec: Number(safeTotal.toFixed(2)),
      keptDurationSec: 0,
      savedDurationSec: Number(safeTotal.toFixed(2)),
    };
  }

  const silenceGaps: SilenceSegmentHint[] = [];
  if (cfg.removeSilences && keptWords[0].startSec >= cfg.minSilenceGapSec) {
    silenceGaps.push({
      startSec: 0,
      endSec: Number(keptWords[0].startSec.toFixed(2)),
    });
  }

  const keepRanges: TranscriptKeepRange[] = [];
  for (let i = 0; i < keptWords.length; i += 1) {
    const w = keptWords[i];
    const paddedStart = Math.max(0, w.startSec - cfg.speechPadSec);
    const paddedEnd = Math.min(safeTotal, w.endSec + cfg.speechPadSec);
    const prev = keepRanges[keepRanges.length - 1];

    if (!prev) {
      keepRanges.push({
        startSec: Number(paddedStart.toFixed(2)),
        endSec: Number(paddedEnd.toFixed(2)),
      });
      continue;
    }

    const rawGap = w.startSec - keptWords[i - 1].endSec;
    const shouldSplitSilence = cfg.removeSilences && rawGap >= cfg.minSilenceGapSec;

    if (shouldSplitSilence) {
      silenceGaps.push({
        startSec: Number(keptWords[i - 1].endSec.toFixed(2)),
        endSec: Number(w.startSec.toFixed(2)),
      });
      keepRanges.push({
        startSec: Number(Math.max(prev.endSec, paddedStart).toFixed(2)),
        endSec: Number(paddedEnd.toFixed(2)),
      });
    } else if (!cfg.removeSilences || paddedStart <= prev.endSec + 0.08) {
      prev.endSec = Number(Math.max(prev.endSec, paddedEnd).toFixed(2));
    } else {
      // Gap is below silence threshold — bridge seamlessly
      prev.endSec = Number(Math.max(prev.endSec, paddedEnd).toFixed(2));
    }
  }

  const lastWordEnd = keptWords[keptWords.length - 1].endSec;
  if (cfg.removeSilences && safeTotal - lastWordEnd >= cfg.minSilenceGapSec) {
    silenceGaps.push({
      startSec: Number(lastWordEnd.toFixed(2)),
      endSec: Number(safeTotal.toFixed(2)),
    });
  }

  const keptDur = keepRanges.reduce((sum, r) => sum + Math.max(0, r.endSec - r.startSec), 0);

  return {
    keepRanges,
    removedFillersCount,
    removedSilenceCount: silenceGaps.length,
    silenceGaps,
    originalDurationSec: Number(safeTotal.toFixed(2)),
    keptDurationSec: Number(keptDur.toFixed(2)),
    savedDurationSec: Number(Math.max(0, safeTotal - keptDur).toFixed(2)),
  };
}

// ---------------------------------------------------------------------------
// AI Auto-B-Roll Cutaway Matching
// ---------------------------------------------------------------------------

export type BrollLayoutMode = 'full-cutaway' | 'pip-corner';

export interface AutoBrollCandidate {
  fileId: string;
  fileName: string;
  mediaKind: 'video' | 'image';
  durationSec?: number;
  tags?: string[];
  summary?: string;
}

export interface AutoBrollSuggestion {
  id: string;
  fileId: string;
  fileName: string;
  mediaKind: 'video' | 'image';
  startSec: number;
  durationSec: number;
  layoutMode: BrollLayoutMode;
  reason: string;
  matchedCue: string;
}

export interface AutoBrollResponse {
  suggestions: AutoBrollSuggestion[];
  model: string;
}

export async function requestAutoBrollSuggestions(params: {
  clipName: string;
  clipDurationSec: number;
  transcriptText: string;
  words?: ReadonlyArray<Pick<TranscriptWord, 'text' | 'startSec' | 'endSec'>>;
  candidates: ReadonlyArray<AutoBrollCandidate>;
}): Promise<AutoBrollResponse> {
  const authHeaders = await getAuthHeaders();
  const response = await fetch('/api/gemini/auto-broll', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...authHeaders,
    },
    body: JSON.stringify(params),
  });

  const payload = (await response.json().catch(() => null)) as
    | (AutoBrollResponse & { error?: string })
    | null;

  if (!response.ok || !payload) {
    throw new Error(
      payload?.error || `Auto-B-Roll suggestion request failed (${response.status}).`
    );
  }
  return payload;
}

/**
 * Converts approved AI Auto-B-Roll suggestions into ready-to-composite V2OverlayClip objects.
 */
export function buildV2OverlaysFromBrollSuggestions(
  suggestions: ReadonlyArray<AutoBrollSuggestion>,
  driveFiles: ReadonlyArray<DriveFile>,
  timelineOffsetSec = 0
): V2OverlayClip[] {
  const byId = new Map(driveFiles.map((f) => [f.id, f]));
  const overlays: V2OverlayClip[] = [];

  for (const s of suggestions) {
    const file = byId.get(s.fileId);
    if (!file) continue;
    const base = createDefaultV2OverlayClip({
      file,
      mediaKind: s.mediaKind,
      startSec: Math.max(0, timelineOffsetSec + s.startSec),
      durationSec: Math.max(0.8, s.durationSec),
    });

    if (s.layoutMode === 'full-cutaway') {
      overlays.push({
        ...base,
        xPct: 50,
        yPct: 50,
        scale: 1.0,
        opacity: 1,
        borderRadiusPx: 0,
      });
    } else {
      overlays.push({
        ...base,
        xPct: 78,
        yPct: 24,
        scale: 0.36,
        opacity: 1,
        borderRadiusPx: 14,
      });
    }
  }

  return overlays;
}
