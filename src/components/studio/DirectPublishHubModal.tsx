import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Send,
  Share2,
  ShieldCheck,
  UploadCloud,
  X,
} from 'lucide-react';
import {
  buildPublishDeliveryManifest,
  evaluatePlatformReadiness,
  PUBLISH_PLATFORM_SPECS,
  publishToPlatformDraft,
  type DirectPlatformPublishResult,
  type PublishPlatformId,
} from '../../lib/publishHub';

export interface DirectPublishHubModalProps {
  open: boolean;
  onClose: () => void;
  projectTitle: string;
  aspectRatio: string;
  durationSec: number;
  containerFormat: 'mp4' | 'webm';
  exportedVideo?: { blob: Blob; filename: string; mimeType: string } | null;
  onQueueAspectExport?: (aspect: '16:9' | '9:16' | '1:1', platformName: string) => void;
}

export const DirectPublishHubModal: React.FC<DirectPublishHubModalProps> = ({
  open,
  onClose,
  projectTitle,
  aspectRatio,
  durationSec,
  containerFormat,
  exportedVideo = null,
  onQueueAspectExport,
}) => {
  const [selectedPlatform, setSelectedPlatform] = useState<PublishPlatformId>('youtube');
  const [title, setTitle] = useState(projectTitle || 'DriveCut Studio Video');
  const [description, setDescription] = useState(
    'Edited and rendered locally from Google Drive using DriveCut Studio — zero third-party uploads.'
  );
  const [hashtags, setHashtags] = useState('#DriveCutStudio #VideoEditing #GoogleDrive');
  const [copiedField, setCopiedField] = useState<string | null>(null);

  // Direct draft publishing state (tokens live strictly in React memory — never persisted)
  const [accessToken, setAccessToken] = useState('');
  const [targetId, setTargetId] = useState('');
  const [publicVideoUrl, setPublicVideoUrl] = useState('');
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishProgressPct, setPublishProgressPct] = useState(0);
  const [publishStepLabel, setPublishStepLabel] = useState('');
  const [publishResult, setPublishResult] = useState<DirectPlatformPublishResult | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  const readiness = useMemo(
    () =>
      evaluatePlatformReadiness(selectedPlatform, {
        aspectRatio,
        durationSec,
        containerFormat,
        title,
      }),
    [selectedPlatform, aspectRatio, durationSec, containerFormat, title]
  );

  if (!open) return null;

  const copyText = async (label: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(label);
      setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore
    }
  };

  const fullCaptionBlock = `${title.trim()}\n\n${description.trim()}\n\n${hashtags.trim()}`.trim();

  const handleDownloadManifest = () => {
    const manifest = buildPublishDeliveryManifest({
      platformId: selectedPlatform,
      title,
      description,
      hashtags,
      aspectRatio,
      durationSec,
      containerFormat,
      filename: exportedVideo?.filename,
    });
    const blob = new Blob([JSON.stringify(manifest, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${manifest.platform}-delivery-manifest.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDirectDraftUpload = async () => {
    setIsPublishing(true);
    setPublishError(null);
    setPublishResult(null);
    setPublishProgressPct(5);
    setPublishStepLabel('Connecting...');
    try {
      const result = await publishToPlatformDraft({
        platformId: selectedPlatform,
        accessToken,
        title,
        caption: fullCaptionBlock,
        filename:
          exportedVideo?.filename ||
          `${(title.trim() || 'drivecut-export').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.mp4`,
        videoBlob: exportedVideo?.blob ?? null,
        targetId,
        publicVideoUrl,
        onProgress: (pct, label) => {
          setPublishProgressPct(pct);
          setPublishStepLabel(label);
        },
      });
      setPublishResult(result);
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : 'Direct draft upload failed.');
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Direct Multi-Platform Publish Hub"
      data-testid="direct-publish-hub-modal"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
              <Share2 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Direct Multi-Platform Publish Hub
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Pre-flight specs, direct draft uploads (TikTok, Reels, LinkedIn &amp; Frame.io), and delivery manifests.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close publish hub"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto grid grid-cols-1 md:grid-cols-12 gap-5">
          {/* Left: Platform Selector */}
          <div className="md:col-span-5 space-y-2">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Target Destination ({PUBLISH_PLATFORM_SPECS.length})
            </p>
            {PUBLISH_PLATFORM_SPECS.map((spec) => {
              const check = evaluatePlatformReadiness(spec.id, {
                aspectRatio,
                durationSec,
                containerFormat,
                title,
              });
              const active = selectedPlatform === spec.id;
              return (
                <button
                  key={spec.id}
                  type="button"
                  data-testid={`publish-platform-${spec.id}`}
                  aria-pressed={active}
                  onClick={() => {
                    setSelectedPlatform(spec.id);
                    setPublishError(null);
                    setPublishResult(null);
                  }}
                  className={`w-full rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? 'border-blue-600 bg-blue-50/70 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {spec.name}
                    </span>
                    <div className="flex items-center gap-1.5">
                      {spec.supportsDirectDraftApi && (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                          Direct API
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                          check.ready
                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        }`}
                      >
                        {check.ready ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertTriangle className="w-3 h-3" />
                        )}
                        {check.ready ? 'Ready' : `${check.warnings.length} Check`}
                      </span>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    {spec.recommendedAspect} · {spec.notes}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Right: Readiness + Metadata + Direct Draft Upload */}
          <div className="md:col-span-7 space-y-4">
            <div
              className={`rounded-xl border p-3.5 text-xs ${
                readiness.ready
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200'
                  : 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200'
              }`}
              data-testid="publish-readiness-card"
            >
              <p className="font-semibold">
                {readiness.ready
                  ? `${readiness.platform.name} specs verified — ready to publish!`
                  : `${readiness.platform.name} pre-flight adjustments recommended:`}
              </p>
              {readiness.warnings.length > 0 && (
                <ul className="mt-1.5 list-disc list-inside space-y-1 text-[11px]">
                  {readiness.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
              {onQueueAspectExport && !readiness.ready && aspectRatio !== readiness.platform.recommendedAspect && (
                <button
                  type="button"
                  data-testid="publish-queue-auto-reframe-btn"
                  onClick={() =>
                    onQueueAspectExport(
                      readiness.platform.recommendedAspect,
                      readiness.platform.name
                    )
                  }
                  className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-semibold"
                >
                  <Layers className="w-3.5 h-3.5" />
                  Queue {readiness.platform.recommendedAspect} MP4 Render for {readiness.platform.name}
                </button>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Publish Title
                  </label>
                  <span className="text-[11px] font-mono text-slate-500">
                    {title.length}/{readiness.platform.maxTitleChars}
                  </span>
                </div>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Description / Caption
                </label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tags / Hashtags
                </label>
                <input
                  type="text"
                  value={hashtags}
                  onChange={(e) => setHashtags(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {/* Direct API Draft Upload Panel for TikTok / Instagram Reels / LinkedIn / Frame.io */}
            {readiness.platform.supportsDirectDraftApi && (
              <div
                className="rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 p-3.5 space-y-2.5"
                data-testid="publish-direct-api-panel"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 dark:text-slate-100">
                    <UploadCloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                    Direct Draft Upload to {readiness.platform.name}
                  </p>
                  <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="w-3 h-3" />
                    Token kept in memory only
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {readiness.platform.apiAuthHint}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      OAuth Bearer Token
                    </span>
                    <input
                      type="password"
                      autoComplete="off"
                      value={accessToken}
                      onChange={(e) => setAccessToken(e.target.value)}
                      data-testid="publish-direct-token-input"
                      placeholder="Paste session OAuth Bearer token..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                  </label>

                  {readiness.platform.targetFieldLabel && (
                    <label className="block space-y-1">
                      <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                        {readiness.platform.targetFieldLabel}
                      </span>
                      <input
                        type="text"
                        value={targetId}
                        onChange={(e) => setTargetId(e.target.value)}
                        data-testid="publish-direct-target-input"
                        placeholder={readiness.platform.targetFieldPlaceholder}
                        className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                      />
                    </label>
                  )}
                </div>

                {readiness.platform.requiresPublicVideoUrl && (
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Public HTTPS MP4 URL (Meta Graph API Requirement)
                    </span>
                    <input
                      type="url"
                      value={publicVideoUrl}
                      onChange={(e) => setPublicVideoUrl(e.target.value)}
                      data-testid="publish-direct-video-url-input"
                      placeholder="https://..."
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400">
                    {readiness.platform.requiresPublicVideoUrl
                      ? 'Uses your HTTPS video link directly.'
                      : exportedVideo
                        ? `Ready binary: ${exportedVideo.filename} (${(exportedVideo.blob.size / (1024 * 1024)).toFixed(1)} MB)`
                        : 'Export an MP4 render first to enable binary draft upload.'}
                  </span>
                  <button
                    type="button"
                    disabled={isPublishing}
                    data-testid="publish-direct-upload-btn"
                    onClick={() => void handleDirectDraftUpload()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    {isPublishing ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="w-3.5 h-3.5" />
                    )}
                    {isPublishing
                      ? `${publishStepLabel} (${publishProgressPct}%)`
                      : `Upload Draft to ${readiness.platform.name}`}
                  </button>
                </div>

                {publishError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400" data-testid="publish-direct-error">
                    {publishError}
                  </p>
                )}
                {publishResult && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3 py-2 text-[11px] text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-2">
                    <span>{publishResult.message}</span>
                    {publishResult.reviewUrl && (
                      <a
                        href={publishResult.reviewUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-semibold underline shrink-0"
                      >
                        Open
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="publish-copy-package-btn"
                  onClick={() => void copyText('package', fullCaptionBlock)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {copiedField === 'package' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedField === 'package' ? 'Metadata Copied' : 'Copy Publish Package'}
                </button>
                <button
                  type="button"
                  data-testid="publish-download-manifest-btn"
                  onClick={handleDownloadManifest}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  <Download className="w-3.5 h-3.5" />
                  Manifest JSON
                </button>
              </div>

              <a
                href={readiness.platform.uploadStudioUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="publish-open-studio-link"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
              >
                <Send className="w-3.5 h-3.5" />
                Open {readiness.platform.name}
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DirectPublishHubModal;
