import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Film,
  Layers,
  Loader2,
  RotateCcw,
  Scissors,
  Sparkles,
  Subtitles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  computeKeepRangesFromTranscript,
  exportWordsToSrt,
  extractAudioWavBase64FromMediaUrl,
  isLikelyFillerWord,
  type KaraokeCaptionConfig,
  type KaraokeCaptionStyle,
  requestWordLevelTranscript,
  type TranscriptKeepRange,
  type TranscriptWord,
} from '../../lib/transcriptEditor';
import {
  type AutoBrollSuggestion,
  type BrollLayoutMode,
  buildV2OverlaysFromBrollSuggestions,
  computeMagicCutPlan,
  requestAutoBrollSuggestions,
  type SilenceSegmentHint,
} from '../../lib/magicCutEngine';
import type { DriveFile, V2OverlayClip } from '../../types/drive';

export interface TranscriptKaraokeModalProps {
  open: boolean;
  onClose: () => void;
  clipName: string;
  clipDurationSec: number;
  clipTimelineStartSec?: number;
  clipMediaUrl?: string;
  initialConfig: KaraokeCaptionConfig;
  brollCandidates?: DriveFile[];
  waveformSilenceSegments?: SilenceSegmentHint[];
  onApplyKaraokeConfig: (config: KaraokeCaptionConfig) => void;
  onApplyRippleCuts: (keepRanges: TranscriptKeepRange[], wordsRemoved: number) => void;
  onInsertBrollOverlays?: (overlays: V2OverlayClip[]) => void;
}

export const TranscriptKaraokeModal: React.FC<TranscriptKaraokeModalProps> = ({
  open,
  onClose,
  clipName,
  clipDurationSec,
  clipTimelineStartSec = 0,
  clipMediaUrl,
  initialConfig,
  brollCandidates = [],
  waveformSilenceSegments = [],
  onApplyKaraokeConfig,
  onApplyRippleCuts,
  onInsertBrollOverlays,
}) => {
  const [activeTab, setActiveTab] = useState<'transcript' | 'auto-broll'>('transcript');
  const [words, setWords] = useState<TranscriptWord[]>(initialConfig.words);
  const [karaokeEnabled, setKaraokeEnabled] = useState<boolean>(initialConfig.enabled);
  const [karaokeStyle, setKaraokeStyle] = useState<KaraokeCaptionStyle>(initialConfig.style);
  const [manualScript, setManualScript] = useState('');
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Magic Cut state (auto-silence + filler removal)
  const [magicRemoveFillers, setMagicRemoveFillers] = useState(true);
  const [magicRemoveSilences, setMagicRemoveSilences] = useState(true);
  const [minSilenceGapSec, setMinSilenceGapSec] = useState(0.45);

  // AI Auto-B-Roll state
  const [isMatchingBroll, setIsMatchingBroll] = useState(false);
  const [brollSuggestions, setBrollSuggestions] = useState<AutoBrollSuggestion[]>([]);
  const [selectedBrollIds, setSelectedBrollIds] = useState<Set<string>>(new Set());

  const fillerCount = useMemo(
    () => words.filter((w) => !w.deleted && (w.isFiller || isLikelyFillerWord(w.text))).length,
    [words]
  );
  const deletedCount = useMemo(() => words.filter((w) => w.deleted).length, [words]);

  const keepRanges = useMemo(
    () => computeKeepRangesFromTranscript(words, Math.max(1, clipDurationSec)),
    [words, clipDurationSec]
  );

  const magicCutPlan = useMemo(
    () =>
      computeMagicCutPlan(
        words,
        Math.max(1, clipDurationSec),
        {
          removeFillers: magicRemoveFillers,
          removeSilences: magicRemoveSilences,
          minSilenceGapSec,
          speechPadSec: 0.06,
        },
        waveformSilenceSegments
      ),
    [words, clipDurationSec, magicRemoveFillers, magicRemoveSilences, minSilenceGapSec, waveformSilenceSegments]
  );

  const savedSeconds = useMemo(() => {
    if (words.length === 0 || deletedCount === 0) return 0;
    const keptDur = keepRanges.reduce((sum, r) => sum + (r.endSec - r.startSec), 0);
    return Math.max(0, Number((clipDurationSec - keptDur).toFixed(1)));
  }, [words.length, deletedCount, keepRanges, clipDurationSec]);

  if (!open) return null;

  const handleTranscribeFromAudio = async () => {
    setErrorMsg(null);
    setStatusMessage('Extracting 16 kHz audio sample for Gemini transcription...');
    setIsTranscribing(true);
    try {
      let audioInlineData: { mimeType: string; data: string } | undefined;
      if (clipMediaUrl) {
        const extracted = await extractAudioWavBase64FromMediaUrl(clipMediaUrl, 75);
        if (extracted) {
          audioInlineData = { mimeType: extracted.mimeType, data: extracted.data };
        }
      }

      if (!audioInlineData && !manualScript.trim()) {
        throw new Error(
          'No audible audio track could be extracted from this clip. Paste a script below to align word timestamps instead.'
        );
      }

      setStatusMessage('Running Gemini word-level speech alignment...');
      const result = await requestWordLevelTranscript({
        clipName,
        durationSec: Math.max(1, clipDurationSec),
        audioInlineData,
        transcriptText: !audioInlineData ? manualScript.trim() : undefined,
      });
      setWords(result.words);
      setKaraokeEnabled(true);
      setStatusMessage(
        `Aligned ${result.words.length} words using ${result.model}. Click any word to delete it or run Magic Cut.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Transcription failed.');
      setStatusMessage(null);
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleQuickAlignManualScript = () => {
    const tokens = manualScript
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (tokens.length === 0) {
      setErrorMsg('Enter or paste a script first to align words across the clip.');
      return;
    }
    setErrorMsg(null);
    const dur = Math.max(1, clipDurationSec);
    const step = dur / tokens.length;
    const generated: TranscriptWord[] = tokens.map((text, idx) => ({
      id: `local-w-${idx}`,
      text,
      startSec: Number((idx * step).toFixed(2)),
      endSec: Number(((idx + 1) * step).toFixed(2)),
      isFiller: isLikelyFillerWord(text),
      deleted: false,
    }));
    setWords(generated);
    setKaraokeEnabled(true);
    setStatusMessage(`Aligned ${generated.length} words locally across ${dur.toFixed(1)}s.`);
  };

  const handleToggleWord = (id: string) => {
    setWords((prev) =>
      prev.map((w) => (w.id === id ? { ...w, deleted: !w.deleted } : w))
    );
  };

  const handleStripFillers = () => {
    setWords((prev) =>
      prev.map((w) =>
        w.isFiller || isLikelyFillerWord(w.text) ? { ...w, deleted: true } : w
      )
    );
  };

  const handleRestoreAll = () => {
    setWords((prev) => prev.map((w) => ({ ...w, deleted: false })));
  };

  const handleApplyMagicCut = () => {
    if (magicCutPlan.keepRanges.length === 0) {
      setErrorMsg('Magic Cut left no audible speech segments. Adjust threshold or restore words.');
      return;
    }
    const updatedWords = magicRemoveFillers
      ? words.map((w) => (w.isFiller || isLikelyFillerWord(w.text) ? { ...w, deleted: true } : w))
      : words;
    onApplyKaraokeConfig({
      enabled: karaokeEnabled,
      style: karaokeStyle,
      words: updatedWords,
    });
    const removedTotal = magicCutPlan.removedFillersCount + magicCutPlan.removedSilenceCount;
    onApplyRippleCuts(magicCutPlan.keepRanges, Math.max(1, removedTotal));
    onClose();
  };

  const handleSuggestAutoBroll = async () => {
    const activeTranscript =
      words
        .filter((w) => !w.deleted)
        .map((w) => w.text)
        .join(' ')
        .trim() || manualScript.trim();

    if (!activeTranscript) {
      setErrorMsg('Transcribe the clip or paste a spoken script first so Gemini can match B-roll.');
      return;
    }
    if (brollCandidates.length === 0) {
      setErrorMsg('Load at least one video or image in your Drive Media Bank to suggest B-roll.');
      return;
    }

    setErrorMsg(null);
    setIsMatchingBroll(true);
    setStatusMessage('Matching spoken phrases against Drive Media Bank B-roll via Gemini...');
    try {
      const response = await requestAutoBrollSuggestions({
        clipName,
        clipDurationSec: Math.max(1, clipDurationSec),
        transcriptText: activeTranscript,
        words: words.filter((w) => !w.deleted),
        candidates: brollCandidates.slice(0, 35).map((f) => ({
          fileId: f.id,
          fileName: f.name,
          mediaKind: (f.mimeType || '').startsWith('video/') ? 'video' : 'image',
          durationSec: f.videoMediaMetadata?.durationMillis
            ? Number(f.videoMediaMetadata.durationMillis) / 1000
            : undefined,
        })),
      });
      setBrollSuggestions(response.suggestions);
      setSelectedBrollIds(new Set(response.suggestions.map((s) => s.id)));
      setStatusMessage(
        `Gemini matched ${response.suggestions.length} B-roll cutaway${response.suggestions.length === 1 ? '' : 's'} from your Drive Media Bank.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Auto-B-Roll matching failed.');
      setStatusMessage(null);
    } finally {
      setIsMatchingBroll(false);
    }
  };

  const handleToggleBrollLayout = (id: string, layoutMode: BrollLayoutMode) => {
    setBrollSuggestions((prev) =>
      prev.map((item) => (item.id === id ? { ...item, layoutMode } : item))
    );
  };

  const handleInsertSelectedBroll = () => {
    if (!onInsertBrollOverlays) return;
    const chosen = brollSuggestions.filter((s) => selectedBrollIds.has(s.id));
    if (chosen.length === 0) {
      setErrorMsg('Select at least one B-roll cutaway to insert onto Track V2.');
      return;
    }
    const overlays = buildV2OverlaysFromBrollSuggestions(
      chosen,
      brollCandidates,
      clipTimelineStartSec
    );
    if (overlays.length === 0) {
      setErrorMsg('Matched B-roll files are no longer available in the Media Bank.');
      return;
    }
    onInsertBrollOverlays(overlays);
    onClose();
  };

  const handleDownloadSrt = () => {
    const srt = exportWordsToSrt(words);
    if (!srt) return;
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${clipName.replace(/\.[^/.]+$/, '')}-karaoke.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSaveCaptions = () => {
    onApplyKaraokeConfig({
      enabled: karaokeEnabled,
      style: karaokeStyle,
      words,
    });
    onClose();
  };

  const handleRippleEdit = () => {
    if (keepRanges.length === 0) {
      setErrorMsg('Cannot ripple-cut: at least one word must remain kept.');
      return;
    }
    onApplyKaraokeConfig({
      enabled: karaokeEnabled,
      style: karaokeStyle,
      words,
    });
    onApplyRippleCuts(keepRanges, deletedCount);
    onClose();
  };

  const canApplyMagicCut =
    magicCutPlan.savedDurationSec > 0.1 ||
    magicCutPlan.removedFillersCount > 0 ||
    magicCutPlan.removedSilenceCount > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Word-Level Transcript Editor, Magic Cut, and Auto-B-Roll"
      data-testid="transcript-karaoke-modal"
    >
      <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <Subtitles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Transcript, Magic Cut &amp; AI Auto-B-Roll
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active clip: <span className="font-medium text-slate-700 dark:text-slate-200">{clipName}</span> ({clipDurationSec.toFixed(1)}s)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
              <button
                type="button"
                data-testid="transcript-tab-magic-cut"
                onClick={() => setActiveTab('transcript')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'transcript'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Transcript &amp; Magic Cut
              </button>
              <button
                type="button"
                data-testid="transcript-tab-auto-broll"
                onClick={() => setActiveTab('auto-broll')}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                  activeTab === 'auto-broll'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                AI Auto-B-Roll ({brollCandidates.length})
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Close transcript editor"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {statusMessage && (
            <div className="rounded-lg border border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/40 px-3.5 py-2 text-xs text-blue-700 dark:text-blue-300">
              {statusMessage}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {activeTab === 'transcript' ? (
            <>
              {/* Action bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isTranscribing}
                    data-testid="transcript-ai-transcribe-btn"
                    onClick={() => void handleTranscribeFromAudio()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {isTranscribing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {isTranscribing ? 'Transcribing...' : 'AI Transcribe Audio (Gemini)'}
                  </button>

                  {words.length > 0 && (
                    <>
                      <button
                        type="button"
                        data-testid="transcript-strip-fillers-btn"
                        onClick={handleStripFillers}
                        disabled={fillerCount === 0}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-medium disabled:opacity-40"
                      >
                        <Wand2 className="w-3.5 h-3.5" />
                        Remove Fillers ({fillerCount})
                      </button>
                      <button
                        type="button"
                        onClick={handleRestoreAll}
                        disabled={deletedCount === 0}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300 disabled:opacity-40"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Restore All
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadSrt}
                        className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs text-slate-600 dark:text-slate-300"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export SRT
                      </button>
                    </>
                  )}
                </div>

                {deletedCount > 0 && (
                  <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400 tabular-nums">
                    {deletedCount} words struck · ~{savedSeconds}s trimmed
                  </span>
                )}
              </div>

              {/* Magic Cut Panel: Automatic Silence + Filler Removal */}
              <div
                className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 p-4 space-y-3"
                data-testid="magic-cut-panel"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Magic Cut — Auto-Silence &amp; Filler Removal
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Strips dead-air pauses and spoken filler words in a single ripple pass.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="magic-cut-apply-btn"
                    disabled={!canApplyMagicCut}
                    onClick={handleApplyMagicCut}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    Apply Magic Cut (-{magicCutPlan.savedDurationSec.toFixed(1)}s)
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={magicRemoveFillers}
                      onChange={(e) => setMagicRemoveFillers(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Remove fillers ({magicCutPlan.removedFillersCount} found)
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={magicRemoveSilences}
                      onChange={(e) => setMagicRemoveSilences(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    Cut dead air ({magicCutPlan.removedSilenceCount} gaps)
                  </label>
                  <label className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                    <span className="whitespace-nowrap">Silence &gt;</span>
                    <input
                      type="range"
                      min={0.25}
                      max={1.5}
                      step={0.05}
                      value={minSilenceGapSec}
                      onChange={(e) => setMinSilenceGapSec(Number(e.target.value))}
                      className="flex-1 accent-emerald-600"
                    />
                    <span className="font-mono tabular-nums w-10 text-right">
                      {minSilenceGapSec.toFixed(2)}s
                    </span>
                  </label>
                </div>
              </div>

              {/* Script paste / manual alignment fallback */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="manual-transcript-input"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    Or Paste Script for Instant Word Alignment
                  </label>
                  <button
                    type="button"
                    data-testid="transcript-local-align-btn"
                    onClick={handleQuickAlignManualScript}
                    className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Align Words Across {clipDurationSec.toFixed(1)}s
                  </button>
                </div>
                <textarea
                  id="manual-transcript-input"
                  rows={2}
                  value={manualScript}
                  onChange={(e) => setManualScript(e.target.value)}
                  data-testid="transcript-manual-input"
                  placeholder="Paste spoken dialogue here (e.g., Welcome to um DriveCut Studio where editing uh Google Drive videos is instant)..."
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-800 dark:text-slate-200"
                />
              </div>

              {/* Interactive Word Canvas */}
              {words.length > 0 && (
                <div
                  className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 max-h-52 overflow-y-auto"
                  data-testid="transcript-word-list"
                >
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2.5">
                    Click any word to strike it from the video cut (amber = detected filler word):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {words.map((w) => {
                      const filler = w.isFiller || isLikelyFillerWord(w.text);
                      return (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => handleToggleWord(w.id)}
                          data-testid={`transcript-word-${w.id}`}
                          title={`${w.startSec.toFixed(2)}s – ${w.endSec.toFixed(2)}s`}
                          className={`px-2 py-1 rounded-md text-xs font-medium transition-colors border ${
                            w.deleted
                              ? 'line-through bg-slate-100 dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-800 opacity-60'
                              : filler
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800 hover:bg-amber-100'
                                : 'bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-blue-400'
                          }`}
                        >
                          {w.text}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Animated Karaoke Caption Settings */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Burn-In Animated Karaoke Captions
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Highlights each spoken word in sync during preview and WebCodecs MP4 / WebM exports.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={karaokeEnabled}
                      onChange={(e) => setKaraokeEnabled(e.target.checked)}
                      data-testid="karaoke-captions-enable-toggle"
                      className="rounded border-slate-300 text-blue-600"
                    />
                    Enable Captions
                  </label>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'bold-pop', label: 'Bold Yellow Pop', desc: 'Viral Shorts/Reels bounce' },
                      { id: 'neon-pill', label: 'Blue Active Highlight', desc: 'Clean highlight behind active word' },
                      { id: 'classic-box', label: 'Cinema Subtitle Bar', desc: 'High-contrast dark backdrop' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`karaoke-style-${opt.id}`}
                      aria-pressed={karaokeStyle === opt.id}
                      onClick={() => setKaraokeStyle(opt.id)}
                      className={`rounded-lg border p-2.5 text-left transition-colors ${
                        karaokeStyle === opt.id
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{opt.label}</span>
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {opt.desc}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            /* AI Auto-B-Roll Cutaway Matching Tab */
            <div className="space-y-4" data-testid="auto-broll-panel">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    AI Auto-B-Roll Cutaway Matcher
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Analyzes your spoken transcript and recommends Drive Media Bank clips to overlay on Track V2.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isMatchingBroll || brollCandidates.length === 0}
                  data-testid="auto-broll-suggest-btn"
                  onClick={() => void handleSuggestAutoBroll()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                >
                  {isMatchingBroll ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  {isMatchingBroll ? 'Matching B-Roll...' : 'Suggest B-Roll Cutaways (Gemini)'}
                </button>
              </div>

              {brollSuggestions.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center space-y-2">
                  <Film className="w-7 h-7 text-slate-400 mx-auto" />
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {brollCandidates.length > 0
                      ? `${brollCandidates.length} Drive visual assets ready for B-roll matching`
                      : 'No visual assets loaded in your Drive Media Bank yet'}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                    Transcribe or align a spoken script in the first tab, then run Gemini Auto-B-Roll to place context-matched cutaways directly onto your V2 Overlay Track.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5" data-testid="auto-broll-suggestions-list">
                  {brollSuggestions.map((item) => {
                    const checked = selectedBrollIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
                          checked
                            ? 'border-indigo-400 bg-indigo-50/40 dark:border-indigo-700 dark:bg-indigo-950/30'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 opacity-65'
                        }`}
                      >
                        <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-[220px]">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => {
                              setSelectedBrollIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.id)) next.delete(item.id);
                                else next.add(item.id);
                                return next;
                              });
                            }}
                            className="mt-0.5 rounded border-slate-300 text-indigo-600"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {item.fileName}
                              </span>
                              <span className="font-mono tabular-nums text-[11px] text-indigo-700 dark:text-indigo-300">
                                {item.startSec.toFixed(1)}s – {(item.startSec + item.durationSec).toFixed(1)}s ({item.durationSec.toFixed(1)}s)
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-1">
                              Cue: &ldquo;{item.matchedCue}&rdquo; · {item.reason}
                            </p>
                          </div>
                        </label>

                        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleToggleBrollLayout(item.id, 'full-cutaway')}
                            className={`px-2 py-1 rounded font-medium ${
                              item.layoutMode === 'full-cutaway'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            Full Cutaway
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleBrollLayout(item.id, 'pip-corner')}
                            className={`px-2 py-1 rounded font-medium ${
                              item.layoutMode === 'pip-corner'
                                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white'
                                : 'text-slate-500'
                            }`}
                          >
                            PiP Corner
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Cancel
          </button>

          {activeTab === 'transcript' ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="karaoke-apply-captions-btn"
                onClick={handleSaveCaptions}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Apply Karaoke Captions
              </button>
              <button
                type="button"
                disabled={deletedCount === 0}
                data-testid="transcript-apply-ripple-btn"
                onClick={handleRippleEdit}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-40"
              >
                <Scissors className="w-3.5 h-3.5" />
                Apply Ripple Cuts ({keepRanges.length} segments)
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={selectedBrollIds.size === 0 || !onInsertBrollOverlays}
              data-testid="auto-broll-insert-v2-btn"
              onClick={handleInsertSelectedBroll}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-40"
            >
              <Layers className="w-3.5 h-3.5" />
              Insert {selectedBrollIds.size} Cutaway{selectedBrollIds.size === 1 ? '' : 's'} onto V2 Track
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export default TranscriptKaraokeModal;
