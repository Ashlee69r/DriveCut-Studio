import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Clapperboard,
  Film,
  Loader2,
  Plus,
  Sparkles,
  X,
} from 'lucide-react';
import { DriveFile } from '../types/drive';
import { getEffectiveMimeType, getMediaKind } from '../lib/format';
import { MediaAiAnalysis } from '../lib/mediaAiTags';
import {
  requestGeminiRoughCut,
  RoughCutAssetInput,
  RoughCutPlan,
} from '../lib/geminiRoughCut';
import { formatRenderTimecode } from '../lib/videoPresets';

interface RoughCutModalProps {
  isOpen: boolean;
  assets: DriveFile[];
  mediaAiById?: Record<string, MediaAiAnalysis>;
  existingClipCount?: number;
  onApplyPlan: (
    plan: RoughCutPlan,
    assetMap: Map<string, DriveFile>,
    mode?: 'replace' | 'append'
  ) => void;
  onClose: () => void;
}

const STARTER_PROMPTS: ReadonlyArray<{ label: string; prompt: string }> = [
  {
    label: 'Highlight Reel',
    prompt:
      'High-energy highlight reel with crisp transitions and punchy lower-third captions',
  },
  {
    label: 'Cinematic Montage',
    prompt: 'Calm cinematic montage with smooth crossfades and gentle Ken Burns motion',
  },
  {
    label: 'Product Launch Story',
    prompt:
      'Product launch story: opening hook, feature showcase, and clear closing callout',
  },
];

export const RoughCutModal: React.FC<RoughCutModalProps> = ({
  isOpen,
  assets,
  mediaAiById,
  existingClipCount = 0,
  onApplyPlan,
  onClose,
}) => {
  const [prompt, setPrompt] = useState(STARTER_PROMPTS[0].prompt);
  const [targetDurationSec, setTargetDurationSec] = useState<number>(30);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<RoughCutPlan | null>(null);

  const visualAssets = useMemo(
    () =>
      assets
        .filter((f) => {
          const kind = getMediaKind(getEffectiveMimeType(f));
          return kind === 'video' || kind === 'image';
        })
        .slice(0, 40),
    [assets]
  );

  const assetMap = useMemo(() => {
    const map = new Map<string, DriveFile>();
    for (const f of visualAssets) {
      map.set(f.id, f);
    }
    return map;
  }, [visualAssets]);

  useEffect(() => {
    if (!isOpen) {
      setPlan(null);
      setError(null);
      return;
    }
    setError(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !loading) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, loading, onClose]);

  // Clear stale plan if underlying available assets change while open
  useEffect(() => {
    if (!plan) return;
    const stillValid = plan.clips.every((clip) => assetMap.has(clip.fileId));
    if (!stillValid) {
      setPlan(null);
    }
  }, [assetMap, plan]);

  if (!isOpen) return null;

  const handleGenerate = async () => {
    if (visualAssets.length === 0) {
      setError('Add at least one video or image to your Media Bank or timeline first.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const payloadAssets: RoughCutAssetInput[] = visualAssets.map((file) => {
        const kind = getMediaKind(getEffectiveMimeType(file)) === 'video' ? 'video' : 'image';
        const ai = mediaAiById?.[file.id];
        const durationMillis = Number(file.videoMediaMetadata?.durationMillis || 0);
        return {
          fileId: file.id,
          fileName: file.name,
          mediaKind: kind,
          durationSec:
            durationMillis > 0 ? Math.round((durationMillis / 1000) * 10) / 10 : undefined,
          summary: ai?.summary,
          tags: ai?.tags?.slice(0, 8),
          category: ai?.category,
          mood: ai?.mood,
        };
      });

      const result = await requestGeminiRoughCut({
        prompt: prompt.trim() || STARTER_PROMPTS[0].prompt,
        targetDurationSec,
        assets: payloadAssets,
      });
      setPlan(result);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to generate AI rough cut right now.'
      );
    } finally {
      setLoading(false);
    }
  };

  const totalPlannedSec = plan
    ? plan.clips.reduce((sum, c) => sum + c.durationSec, 0)
    : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="AI Rough-Cut Assembly"
      data-testid="rough-cut-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                AI Rough-Cut Assembly
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Sequence {visualAssets.length} eligible media asset
                {visualAssets.length === 1 ? '' : 's'} into a paced timeline with trims, transitions, and captions.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onClose}
            aria-label="Close AI Rough-Cut Assembly"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200 disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5">
              Creative Direction
            </label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              maxLength={400}
              placeholder="Describe the mood, narrative flow, pacing, and captions you want…"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:border-blue-500 focus:outline-none"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => setPrompt(starter.prompt)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    prompt === starter.prompt
                      ? 'border-blue-300 dark:border-blue-700 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                      : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {starter.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Target Runtime
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Choose the approximate final cut duration.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {[15, 30, 60, 90, 120].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  onClick={() => setTargetDurationSec(sec)}
                  className={`rounded-md border px-2.5 py-1 font-mono text-xs font-medium tabular-nums transition-colors ${
                    targetDurationSec === sec
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {sec}s
                </button>
              ))}
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {plan && (
            <div
              data-testid="rough-cut-plan-preview"
              className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {plan.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {plan.pacingNotes}
                  </p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-blue-700 dark:text-blue-400 shrink-0">
                  {plan.clips.length} clips · {formatRenderTimecode(totalPlannedSec)}
                </span>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto">
                {plan.clips.map((item, idx) => {
                  const file = assetMap.get(item.fileId);
                  return (
                    <div
                      key={`${item.fileId}-${idx}`}
                      className="flex items-start justify-between gap-3 px-4 py-2.5 bg-white dark:bg-slate-900"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <span className="font-mono text-[11px] font-semibold tabular-nums text-slate-400 w-5 shrink-0 pt-0.5">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                            {file?.name || item.fileId}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                            {item.reason}
                          </p>
                          {item.overlayText && (
                            <p className="mt-0.5 text-[11px] font-medium text-blue-700 dark:text-blue-400">
                              Caption: &ldquo;{item.overlayText}&rdquo;
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="text-right font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {item.durationSec.toFixed(1)}s
                        </p>
                        <p>{item.transition}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 px-5 py-3">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
            <Film className="h-3.5 w-3.5" />
            <span>Uses clip metadata &amp; AI tags to sequence your edit</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="generate-rough-cut-btn"
              disabled={loading || visualAssets.length === 0}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 whitespace-nowrap"
            >
              {loading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-blue-600 dark:text-blue-400" />
              )}
              {loading ? 'Sequencing…' : plan ? 'Regenerate Plan' : 'Generate Rough Cut'}
            </button>

            {plan && plan.clips.length > 0 && (
              <>
                {existingClipCount > 0 && (
                  <button
                    type="button"
                    data-testid="append-rough-cut-btn"
                    onClick={() => {
                      onApplyPlan(plan, assetMap, 'append');
                      onClose();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-2 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/60 whitespace-nowrap"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Append
                  </button>
                )}
                <button
                  type="button"
                  data-testid="apply-rough-cut-btn"
                  onClick={() => {
                    onApplyPlan(plan, assetMap, 'replace');
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Clapperboard className="h-3.5 w-3.5" />
                  {existingClipCount > 0 ? 'Replace Timeline' : 'Apply to Timeline'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
