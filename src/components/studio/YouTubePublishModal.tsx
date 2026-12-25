import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
  Subtitles,
  Upload,
  X,
  Youtube,
} from 'lucide-react';
import { TimelineClip } from '../../types/drive';
import {
  getCachedYouTubeUploadToken,
  requestYouTubeUploadAccessToken,
} from '../../lib/auth';
import {
  formatYouTubeChaptersBlock,
  publishYouTubeStudioDraft,
  YouTubeChapterEntry,
  YouTubeDraftPrivacy,
  YouTubeDraftPublishResult,
} from '../../lib/youtubePublish';
import {
  buildSrtFromAiCaptions,
  generateStudioCaptionsAndMetadata,
} from '../../lib/geminiStudioMetadata';
import { formatBytes } from '../../lib/format';

interface YouTubePublishModalProps {
  open: boolean;
  onClose: () => void;
  projectTitle: string;
  clips: TimelineClip[];
  totalDurationSec: number;
  exportedVideo: {
    file: File;
    url: string;
    presetLabel: string;
    dimensions: string;
    format: 'webm' | 'mp4';
  } | null;
  defaultSrt?: string;
  onTriggerExport: () => void;
  onNotify?: (notice: {
    variant: 'success' | 'error' | 'info';
    title: string;
    description?: string;
  }) => void;
}

function buildChaptersFromClips(clips: TimelineClip[]): YouTubeChapterEntry[] {
  let cursor = 0;
  return clips.map((clip, idx) => {
    const entry: YouTubeChapterEntry = {
      timeSec: cursor,
      title:
        clip.overlayText.trim() ||
        clip.file.name.replace(/\.[^.]+$/, '') ||
        `Chapter ${idx + 1}`,
    };
    cursor += Math.max(0.5, clip.durationSec);
    return entry;
  });
}

function buildSrtFromClips(clips: TimelineClip[]): string {
  const formatSrtTs = (sec: number) => {
    const safe = Math.max(0, sec);
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = Math.floor(safe % 60);
    const ms = Math.round((safe - Math.floor(safe)) * 1000);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(
      secs
    ).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
  };

  let cursor = 0;
  const blocks: string[] = [];
  let index = 1;
  for (const clip of clips) {
    const start = cursor;
    const end = cursor + Math.max(0.5, clip.durationSec);
    cursor = end;
    const text = clip.overlayText.trim();
    if (!text) continue;
    blocks.push(`${index}\n${formatSrtTs(start)} --> ${formatSrtTs(end)}\n${text}`);
    index += 1;
  }
  return blocks.join('\n\n');
}

export const YouTubePublishModal: React.FC<YouTubePublishModalProps> = ({
  open,
  onClose,
  projectTitle,
  clips,
  totalDurationSec,
  exportedVideo,
  defaultSrt,
  onTriggerExport,
  onNotify,
}) => {
  const [title, setTitle] = useState(projectTitle || 'DriveCut Studio Video');
  const [description, setDescription] = useState(
    `Edited in DriveCut Studio (${Math.round(totalDurationSec)}s).`
  );
  const [tagsText, setTagsText] = useState('video, drivecut, creator');
  const [privacyStatus, setPrivacyStatus] = useState<YouTubeDraftPrivacy>('private');
  const [includeChapters, setIncludeChapters] = useState(true);
  const [srtText, setSrtText] = useState('');
  const [includeSrt, setIncludeSrt] = useState(true);
  const [ytToken, setYtToken] = useState<string | null>(() => getCachedYouTubeUploadToken());
  const [ytEmail, setYtEmail] = useState<string>('');
  const [isConnecting, setIsConnecting] = useState(false);
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState(0);
  const [uploadStage, setUploadStage] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [publishResult, setPublishResult] = useState<YouTubeDraftPublishResult | null>(null);

  const chapters = useMemo(() => buildChaptersFromClips(clips), [clips]);
  const chaptersPreview = useMemo(() => formatYouTubeChaptersBlock(chapters), [chapters]);

  useEffect(() => {
    if (!open) return;
    setTitle((prev) => prev || projectTitle || 'DriveCut Studio Video');
    const derivedSrt = defaultSrt?.trim() || buildSrtFromClips(clips);
    setSrtText((prev) => (prev.trim() ? prev : derivedSrt));
    setYtToken(getCachedYouTubeUploadToken());
    setErrorMsg(null);
  }, [open, projectTitle, defaultSrt, clips]);

  if (!open) return null;

  const handleConnectYouTube = async () => {
    setIsConnecting(true);
    setErrorMsg(null);
    try {
      const res = await requestYouTubeUploadAccessToken();
      setYtToken(res.accessToken);
      setYtEmail(res.email);
      onNotify?.({
        variant: 'success',
        title: 'YouTube Upload Authorized',
        description: `Connected ${res.email} (in-memory youtube.upload scope).`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to authorize YouTube upload.');
    } finally {
      setIsConnecting(false);
    }
  };

  const handleGenerateGeminiMetadata = async () => {
    setIsGeneratingAi(true);
    setErrorMsg(null);
    try {
      const meta = await generateStudioCaptionsAndMetadata({
        projectName: title || projectTitle || 'DriveCut Studio Video',
        clips,
        tone: 'Engaging creator',
      });
      if (meta.youtubeTitles?.[0]) setTitle(meta.youtubeTitles[0].slice(0, 100));
      if (meta.description) setDescription(meta.description);
      if (meta.hashtags?.length) {
        setTagsText(meta.hashtags.map((h: string) => h.replace(/^#/, '')).join(', '));
      }
      if (meta.captions?.length) {
        setSrtText(buildSrtFromAiCaptions(meta.captions));
      }
      onNotify?.({
        variant: 'success',
        title: 'Gemini YouTube Metadata Ready',
        description: 'Populated title, description, tags, and SRT captions from your timeline clips.',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gemini metadata generation failed.');
    } finally {
      setIsGeneratingAi(false);
    }
  };

  const handlePublishDraft = async () => {
    if (!exportedVideo) {
      setErrorMsg('Please render your video first so there is an exported MP4/WebM file to upload.');
      return;
    }
    setErrorMsg(null);
    setPublishResult(null);
    setIsUploading(true);
    setUploadPct(2);
    setUploadStage('Authenticating...');

    try {
      let token = ytToken;
      if (!token) {
        const authRes = await requestYouTubeUploadAccessToken();
        token = authRes.accessToken;
        setYtToken(token);
        setYtEmail(authRes.email);
      }

      const tags = tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const res = await publishYouTubeStudioDraft(
        {
          accessToken: token,
          videoBlob: exportedVideo.file,
          fileName: exportedVideo.file.name,
          title,
          description,
          tags,
          chapters: includeChapters ? chapters : [],
          srtCaptions: includeSrt ? srtText : undefined,
          privacyStatus,
        },
        {
          onProgress: (pct, stage) => {
            setUploadPct(pct);
            setUploadStage(
              stage === 'initiating'
                ? 'Creating YouTube resumable session...'
                : stage === 'uploading'
                  ? `Uploading video (${pct}%)...`
                  : stage === 'captions'
                    ? 'Uploading SRT captions...'
                    : 'Complete'
            );
          },
        }
      );

      setPublishResult(res);
      onNotify?.({
        variant: 'success',
        title: 'YouTube Studio Draft Uploaded',
        description: res.captionUploaded
          ? 'Video + SRT captions uploaded safely as a draft.'
          : 'Video uploaded safely as a YouTube Studio draft.',
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'YouTube upload failed.');
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div
      data-testid="youtube-publish-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400">
              <Youtube className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Direct YouTube Studio Draft Publishing
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Upload rendered video + Gemini title, chapters &amp; SRT captions directly as a Private or Unlisted draft.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close YouTube Publish Modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* OAuth + Rendered File Status Row */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                1. YouTube Channel OAuth
              </p>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                  {ytToken ? `Connected${ytEmail ? ` (${ytEmail})` : ''}` : 'Not connected yet'}
                </span>
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void handleConnectYouTube()}
                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-40"
                >
                  <ShieldCheck className="h-3 w-3" />
                  {ytToken ? 'Reconnect' : isConnecting ? 'Connecting...' : 'Authorize'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                2. Rendered Video Payload
              </p>
              {exportedVideo ? (
                <p className="mt-2 truncate text-xs font-medium text-emerald-700 dark:text-emerald-300">
                  Ready: {exportedVideo.file.name} ({formatBytes(exportedVideo.file.size)})
                </p>
              ) : (
                <div className="mt-2 flex items-center justify-between gap-2">
                  <span className="text-xs text-amber-700 dark:text-amber-300">
                    No rendered export yet
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onTriggerExport();
                    }}
                    className="rounded-lg bg-slate-900 dark:bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    Render Now
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Gemini Prefill Button */}
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Video Metadata &amp; Chapters
            </span>
            <button
              type="button"
              disabled={isGeneratingAi || clips.length === 0}
              onClick={() => void handleGenerateGeminiMetadata()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 px-3 py-1 text-xs font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100 disabled:opacity-40"
            >
              {isGeneratingAi ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              Auto-Fill with Gemini AI
            </button>
          </div>

          {/* Metadata Form */}
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Title ({title.length}/100)
              <input
                type="text"
                maxLength={100}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </label>

            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Description
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Tags (comma-separated)
                <input
                  type="text"
                  value={tagsText}
                  onChange={(e) => setTagsText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Draft Privacy Status
                <select
                  value={privacyStatus}
                  onChange={(e) => setPrivacyStatus(e.target.value as YouTubeDraftPrivacy)}
                  className="mt-1 w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="private">Private (Draft — Only You)</option>
                  <option value="unlisted">Unlisted (Shareable Review Link)</option>
                </select>
              </label>
            </div>

            {/* Chapters Preview */}
            {chaptersPreview && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={includeChapters}
                    onChange={(e) => setIncludeChapters(e.target.checked)}
                  />
                  Append Auto-Generated YouTube Chapters to Description
                </label>
                {includeChapters && (
                  <pre className="mt-2 max-h-24 overflow-y-auto whitespace-pre-wrap font-mono text-[11px] text-slate-600 dark:text-slate-400">
                    {chaptersPreview}
                  </pre>
                )}
              </div>
            )}

            {/* SRT Captions */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-3">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={includeSrt}
                  onChange={(e) => setIncludeSrt(e.target.checked)}
                />
                <Subtitles className="h-3.5 w-3.5" />
                Upload .SRT Caption Track Alongside Video
              </label>
              {includeSrt && (
                <textarea
                  rows={3}
                  placeholder="Optional SRT subtitle track..."
                  value={srtText}
                  onChange={(e) => setSrtText(e.target.value)}
                  className="mt-2 w-full rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 font-mono text-[11px] text-slate-800 dark:text-slate-200"
                />
              )}
            </div>
          </div>

          {/* Progress */}
          {isUploading && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 p-3">
              <div className="flex items-center justify-between text-xs font-semibold text-blue-800 dark:text-blue-200">
                <span>{uploadStage}</span>
                <span className="font-mono">{uploadPct}%</span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
                <div
                  style={{ width: `${uploadPct}%` }}
                  className="h-full bg-blue-600 transition-all"
                />
              </div>
            </div>
          )}

          {/* Error */}
          {errorMsg && (
            <div className="rounded-lg border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          {/* Success Result */}
          {publishResult && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 p-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="h-4 w-4" />
                Uploaded to YouTube Studio (ID: {publishResult.videoId})
              </div>
              {publishResult.captionError && (
                <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                  {publishResult.captionError}
                </p>
              )}
              <div className="mt-2 flex flex-wrap gap-2">
                <a
                  href={publishResult.studioUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  Open in YouTube Studio
                  <ExternalLink className="h-3 w-3" />
                </a>
                <a
                  href={publishResult.watchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 dark:border-emerald-800 px-3 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
                >
                  Preview Link
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-slate-800 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Close
          </button>
          <button
            type="button"
            data-testid="youtube-publish-submit-btn"
            disabled={isUploading || !exportedVideo || !title.trim()}
            onClick={() => void handlePublishDraft()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-40"
          >
            {isUploading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Upload className="h-3.5 w-3.5" />
            )}
            Upload YouTube Draft
          </button>
        </div>
      </div>
    </div>
  );
};
