import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Flame,
  Gauge,
  ListVideo,
  Sparkles,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  analyzeTimelineRetention,
  formatChapterTimestamp,
  formatYouTubeChapters,
  requestAiViralAudit,
  type AiViralAuditResult,
  type RetentionTargetPlatform,
} from '../../lib/studioIntelligence';
import type { AspectRatioOption, TimelineClip } from '../../types/drive';

export interface RetentionChaptersModalProps {
  open: boolean;
  onClose: () => void;
  projectTitle: string;
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  karaokeCaptionsEnabled: boolean;
  karaokeWordCount: number;
  hasBackgroundAudio: boolean;
  silentPercent?: number;
  onSeekTimeline: (sec: number) => void;
  onBoostPacing: (maxShotSec: number) => void;
  onApplyHookHeadline: (hookText: string) => void;
}

const PLATFORM_OPTIONS: Array<{ id: RetentionTargetPlatform; label: string; capSec: number }> = [
  { id: 'shorts-reels-tiktok', label: 'Shorts / Reels / TikTok (9:16)', capSec: 3.5 },
  { id: 'youtube-16x9', label: 'YouTube Long-Form (16:9)', capSec: 7.5 },
  { id: 'linkedin-square', label: 'LinkedIn / Social Feed (1:1)', capSec: 5.5 },
];

export const RetentionChaptersModal: React.FC<RetentionChaptersModalProps> = ({
  open,
  onClose,
  projectTitle,
  clips,
  aspectRatio,
  karaokeCaptionsEnabled,
  karaokeWordCount,
  hasBackgroundAudio,
  silentPercent,
  onSeekTimeline,
  onBoostPacing,
  onApplyHookHeadline,
}) => {
  const [targetPlatform, setTargetPlatform] = useState<RetentionTargetPlatform>(
    aspectRatio === '9:16'
      ? 'shorts-reels-tiktok'
      : aspectRatio === '1:1'
        ? 'linkedin-square'
        : 'youtube-16x9'
  );
  const [copiedChapters, setCopiedChapters] = useState(false);
  const [aiResult, setAiResult] = useState<AiViralAuditResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const report = useMemo(
    () =>
      analyzeTimelineRetention({
        clips,
        aspectRatio,
        targetPlatform,
        karaokeCaptionsEnabled,
        karaokeWordCount,
        hasBackgroundAudio,
        silentPercent,
      }),
    [
      clips,
      aspectRatio,
      targetPlatform,
      karaokeCaptionsEnabled,
      karaokeWordCount,
      hasBackgroundAudio,
      silentPercent,
    ]
  );

  if (!open) return null;

  const activePlatformCfg =
    PLATFORM_OPTIONS.find((p) => p.id === targetPlatform) ?? PLATFORM_OPTIONS[0];
  const displayChapters =
    aiResult && aiResult.chapters.length > 0 ? aiResult.chapters : report.chapters;
  const chaptersText = formatYouTubeChapters(displayChapters);

  const handleCopyChapters = async () => {
    try {
      await navigator.clipboard.writeText(chaptersText);
      setCopiedChapters(true);
      setTimeout(() => setCopiedChapters(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRunAiAudit = async () => {
    if (clips.length === 0) return;
    setAiLoading(true);
    setAiError(null);
    try {
      let cursor = 0;
      const clipPayload = clips.map((c) => {
        const startSec = cursor;
        cursor += c.durationSec;
        return {
          name: c.file.name,
          startSec,
          durationSec: c.durationSec,
          overlayText: c.overlayText,
          motion: c.motion,
        };
      });
      const result = await requestAiViralAudit({
        projectTitle: projectTitle || 'DriveCut Timeline',
        aspectRatio,
        targetPlatform,
        totalDurationSec: report.totalDurationSec,
        clips: clipPayload,
      });
      setAiResult(result);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach Gemini Hook Coach.');
    } finally {
      setAiLoading(false);
    }
  };

  const scoreTone =
    report.overallScore >= 85
      ? 'text-emerald-600 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30'
      : report.overallScore >= 65
        ? 'text-amber-600 dark:text-amber-400 border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30'
        : 'text-rose-600 dark:text-rose-400 border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/30';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Viral Retention Audit and Chapters"
      data-testid="retention-chapters-modal"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-xl bg-amber-500 text-white flex items-center justify-center">
              <Flame className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Viral Hook &amp; Retention Audit + YouTube Chapters
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Instant pacing diagnostics, 1-click shot tightening, Gemini hook options, and chapter timestamps
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close retention audit"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Target Platform Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
          <div className="flex flex-wrap items-center gap-1.5">
            {PLATFORM_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`retention-platform-${opt.id}`}
                onClick={() => setTargetPlatform(opt.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                  targetPlatform === opt.id
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {report.sluggishClipIds.length > 0 && (
              <button
                type="button"
                data-testid="retention-boost-pacing-btn"
                onClick={() => onBoostPacing(activePlatformCfg.capSec)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
              >
                <Zap className="h-3.5 w-3.5" />
                Boost Pacing ({report.sluggishClipIds.length} slow)
              </button>
            )}
            <button
              type="button"
              data-testid="retention-ai-coach-btn"
              disabled={aiLoading || clips.length === 0}
              onClick={() => void handleRunAiAudit()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-semibold hover:bg-indigo-700 disabled:opacity-50"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {aiLoading ? 'Auditing with Gemini...' : 'Gemini Hook Coach'}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Score + Diagnostics */}
          <div className="lg:col-span-7 space-y-4">
            {/* Overall Score Card */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border border-slate-200 dark:border-slate-800 p-4">
              <div className="flex items-center gap-3.5">
                <div
                  data-testid="retention-overall-score"
                  className={`h-16 w-16 rounded-2xl border-2 flex flex-col items-center justify-center shrink-0 ${scoreTone}`}
                >
                  <span className="text-xl font-black leading-none">{report.overallScore}</span>
                  <span className="text-[10px] font-bold uppercase tracking-wider mt-0.5">
                    Grade {report.grade}
                  </span>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Gauge className="h-4 w-4 text-blue-600" />
                    Retention Readiness
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {clips.length} clips · {report.totalDurationSec.toFixed(1)}s total · Avg shot{' '}
                    <span className="font-semibold text-slate-700 dark:text-slate-200">
                      {report.avgShotSec.toFixed(1)}s
                    </span>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2 w-full sm:w-auto">
                {(
                  [
                    ['Hook', report.subscores.hook],
                    ['Pace', report.subscores.pacing],
                    ['Text', report.subscores.captions],
                    ['Audio', report.subscores.audio],
                    ['Fit', report.subscores.format],
                  ] as const
                ).map(([label, val]) => (
                  <div
                    key={label}
                    className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-2 py-1.5 text-center"
                  >
                    <p className="text-[10px] text-slate-500 uppercase">{label}</p>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">{val}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Gemini Hook Coach Output */}
            {aiError && (
              <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                {aiError}
              </div>
            )}
            {aiResult && (
              <div
                data-testid="retention-ai-result"
                className="rounded-xl border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 p-4 space-y-3"
              >
                <p className="text-xs font-bold text-indigo-800 dark:text-indigo-300 flex items-center gap-1.5">
                  <Wand2 className="h-3.5 w-3.5" />
                  Gemini Hook Diagnosis
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-200">
                  {aiResult.hookDiagnosis}
                </p>
                {aiResult.suggestedHooks.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-500 uppercase">
                      Click a Hook to Apply onto Clip #1
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {aiResult.suggestedHooks.map((hook) => (
                        <button
                          key={hook}
                          type="button"
                          onClick={() => onApplyHookHeadline(hook)}
                          className="rounded-lg border border-indigo-300 dark:border-indigo-800 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70"
                        >
                          + “{hook}”
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Timestamped Fix List */}
            <div className="space-y-2">
              <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Actionable Retention Diagnostics ({report.issues.length})
              </p>
              {report.issues.length === 0 ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-4 text-xs text-emerald-700 dark:text-emerald-300 font-semibold">
                  No major drop-off bottlenecks detected — your timeline pacing, hook, and framing are ship-ready!
                </div>
              ) : (
                <div className="space-y-2" data-testid="retention-issues-list">
                  {report.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/60 p-3"
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <AlertTriangle
                          className={`h-4 w-4 mt-0.5 shrink-0 ${
                            issue.severity === 'high'
                              ? 'text-rose-500'
                              : issue.severity === 'medium'
                                ? 'text-amber-500'
                                : 'text-blue-500'
                          }`}
                        />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-white">
                            {issue.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            {issue.detail}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onSeekTimeline(issue.timecodeSec);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-mono font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 shrink-0"
                      >
                        <Clock className="h-3 w-3" />
                        {formatChapterTimestamp(issue.timecodeSec)}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: YouTube Chapters Generator */}
          <div className="lg:col-span-5 flex flex-col rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ListVideo className="h-4 w-4 text-blue-600" />
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  YouTube Chapters ({displayChapters.length})
                </h3>
              </div>
              <button
                type="button"
                data-testid="copy-youtube-chapters-btn"
                onClick={() => void handleCopyChapters()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
              >
                {copiedChapters ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-600" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy All
                  </>
                )}
              </button>
            </div>

            <div className="space-y-1.5 flex-1 overflow-y-auto" data-testid="youtube-chapters-list">
              {displayChapters.map((ch, idx) => (
                <button
                  key={`${ch.startSec}-${idx}`}
                  type="button"
                  onClick={() => {
                    onSeekTimeline(ch.startSec);
                    onClose();
                  }}
                  className="w-full flex items-center gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2 text-left hover:border-blue-400 transition-colors"
                >
                  <span className="font-mono text-xs font-bold text-blue-600 dark:text-blue-400 shrink-0">
                    {formatChapterTimestamp(idx === 0 ? 0 : ch.startSec)}
                  </span>
                  <span className="text-xs text-slate-800 dark:text-slate-200 truncate">
                    {ch.title}
                  </span>
                </button>
              ))}
            </div>

            <textarea
              readOnly
              value={chaptersText}
              rows={Math.min(7, Math.max(3, displayChapters.length))}
              aria-label="YouTube chapters text"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 resize-none"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
