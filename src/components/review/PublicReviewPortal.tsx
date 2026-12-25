import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Film,
  MessageSquare,
  Send,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import {
  fetchReviewSession,
  formatReviewFeedbackCsv,
  formatReviewFeedbackMarkdown,
  formatReviewTimecode,
  postReviewComment,
  type ReviewApprovalStatus,
  type ReviewCommentItem,
  type ReviewSessionItem,
  toggleReviewCommentResolved,
  updateReviewStatus,
} from '../../lib/reviewClient';
import { CollabRoomClient } from '../../lib/collabClient';

export interface PublicReviewPortalProps {
  shareId: string;
  onExitPortal: () => void;
}

export const PublicReviewPortal: React.FC<PublicReviewPortalProps> = ({
  shareId,
  onExitPortal,
}) => {
  const [review, setReview] = useState<ReviewSessionItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authorName, setAuthorName] = useState('Client Reviewer');
  const [commentText, setCommentText] = useState('');
  const [playheadSec, setPlayheadSec] = useState(0);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [commentFilter, setCommentFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setErrorMsg(null);

    void fetchReviewSession(shareId)
      .then((data) => {
        if (active) setReview(data);
      })
      .catch((err) => {
        if (active) {
          setErrorMsg(err instanceof Error ? err.message : 'Unable to load review session.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    // Subscribe to real-time WebSocket review updates
    const client = new CollabRoomClient({
      roomId: `review_${shareId}`,
      displayName: 'Reviewer',
      onConnectionChange: () => {},
      onEvent: (ev) => {
        if (ev.type === 'review:comment') {
          const incoming = ev.comment as unknown as ReviewCommentItem;
          setReview((prev) => {
            if (!prev || prev.comments.some((c) => c.id === incoming.id)) return prev;
            return {
              ...prev,
              comments: [...prev.comments, incoming].sort(
                (a, b) => a.timecodeSec - b.timecodeSec || a.createdAt - b.createdAt
              ),
            };
          });
        } else if (ev.type === 'review:comment-updated') {
          const updated = ev.comment as unknown as ReviewCommentItem;
          setReview((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              comments: prev.comments.map((c) => (c.id === updated.id ? updated : c)),
            };
          });
        } else if (ev.type === 'review:status') {
          setReview((prev) =>
            prev ? { ...prev, status: ev.status as ReviewApprovalStatus } : prev
          );
        }
      },
    });
    client.connect();

    return () => {
      active = false;
      client.disconnect();
    };
  }, [shareId]);

  const handleSeekTo = (sec: number) => {
    const clamped = Math.max(0, Math.min(review?.durationSec || sec, sec));
    setPlayheadSec(clamped);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space' && videoRef.current) {
        e.preventDefault();
        if (videoRef.current.paused) {
          void videoRef.current.play().catch(() => {});
        } else {
          videoRef.current.pause();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlayheadSec((prev) => {
          const next = Math.max(0, Number((prev - 1).toFixed(1)));
          if (videoRef.current) videoRef.current.currentTime = next;
          return next;
        });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlayheadSec((prev) => {
          const maxSec = review?.durationSec ?? 3600;
          const next = Math.min(maxSec, Number((prev + 1).toFixed(1)));
          if (videoRef.current) videoRef.current.currentTime = next;
          return next;
        });
      } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        commentInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [review?.durationSec]);

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review || !commentText.trim()) return;
    setIsSubmitting(true);
    try {
      const { review: updated } = await postReviewComment(review.shareId, {
        authorName: authorName.trim() || 'Client Reviewer',
        authorRole: 'client',
        timecodeSec: playheadSec,
        text: commentText.trim(),
      });
      setReview(updated);
      setCommentText('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not post comment.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStatusChange = async (status: ReviewApprovalStatus) => {
    if (!review) return;
    try {
      const updated = await updateReviewStatus(review.shareId, status);
      setReview(updated);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update approval status.');
    }
  };

  const handleToggleResolve = async (commentId: string, resolved: boolean) => {
    if (!review) return;
    try {
      const updated = await toggleReviewCommentResolved(review.shareId, commentId, !resolved);
      setReview(updated);
    } catch {
      // ignore
    }
  };

  const safeDriveFileId =
    review?.driveFileId && /^[A-Za-z0-9_-]{6,160}$/.test(review.driveFileId)
      ? review.driveFileId
      : null;
  const drivePreviewUrl = safeDriveFileId
    ? `https://drive.google.com/file/d/${encodeURIComponent(safeDriveFileId)}/preview`
    : null;

  const handleExportMarkdown = () => {
    if (!review) return;
    const md = formatReviewFeedbackMarkdown(review);
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'review'}-feedback.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    if (!review) return;
    const csv = formatReviewFeedbackCsv(review);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${review.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'review'}-feedback.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const openCommentCount = review ? review.comments.filter((c) => !c.resolved).length : 0;
  const resolvedCommentCount = review ? review.comments.filter((c) => c.resolved).length : 0;
  const filteredComments = review
    ? review.comments.filter((c) =>
        commentFilter === 'open' ? !c.resolved : commentFilter === 'resolved' ? c.resolved : true
      )
    : [];

  return (
    <div
      className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
      data-testid="public-review-portal"
    >
      {/* Top Bar */}
      <header className="h-14 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onExitPortal}
            data-testid="review-portal-exit-btn"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            DriveCut Studio
          </button>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold truncate">
              {review?.title || 'Client Video Review'}
            </h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {review ? `Shared by ${review.ownerName} · ${review.videoName}` : 'Loading cut...'}
            </p>
          </div>
        </div>

        {review && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="review-portal-export-md-btn"
              onClick={handleExportMarkdown}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              .MD
            </button>
            <button
              type="button"
              data-testid="review-portal-export-csv-btn"
              onClick={handleExportCsv}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5" />
              .CSV
            </button>
            <button
              type="button"
              data-testid="review-portal-changes-btn"
              onClick={() => void handleStatusChange('changes-requested')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                review.status === 'changes-requested'
                  ? 'bg-amber-500 text-white border-amber-500'
                  : 'bg-white dark:bg-slate-900 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-800'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
              Request Changes
            </button>
            <button
              type="button"
              data-testid="review-portal-approve-btn"
              onClick={() => void handleStatusChange('approved')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                review.status === 'approved'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white dark:bg-slate-900 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              {review.status === 'approved' ? 'Approved' : 'Approve Cut'}
            </button>
          </div>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-6xl w-full mx-auto p-4 sm:p-6">
        {loading ? (
          <div className="py-20 text-center text-sm text-slate-500">
            Loading client review link...
          </div>
        ) : errorMsg || !review ? (
          <div className="max-w-md mx-auto mt-16 rounded-2xl border border-rose-200 dark:border-rose-900 bg-white dark:bg-slate-900 p-6 text-center space-y-3">
            <AlertCircle className="w-8 h-8 text-rose-500 mx-auto" />
            <p className="text-sm font-semibold">Review link unavailable</p>
            <p className="text-xs text-slate-500">{errorMsg || 'This review link may have been revoked.'}</p>
            <button
              type="button"
              onClick={onExitPortal}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-xs font-semibold"
            >
              Return to DriveCut Studio
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Video + Interactive Timecode Scrubber */}
            <div className="lg:col-span-8 space-y-4">
              <div className="aspect-video rounded-2xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center relative">
                {review.videoUrl ? (
                  <video
                    ref={videoRef}
                    src={review.videoUrl}
                    controls
                    onTimeUpdate={(e) => setPlayheadSec(e.currentTarget.currentTime)}
                    className="w-full h-full object-contain"
                  />
                ) : drivePreviewUrl ? (
                  <iframe
                    src={drivePreviewUrl}
                    title={review.title}
                    className="w-full h-full border-0"
                    sandbox="allow-scripts allow-same-origin allow-presentation"
                    allow="autoplay"
                  />
                ) : (
                  <div className="text-center p-8 text-slate-300 space-y-2">
                    <Film className="w-10 h-10 mx-auto text-blue-400" />
                    <p className="text-sm font-semibold text-white">{review.videoName}</p>
                    <p className="text-xs text-slate-400">
                      Aspect Ratio {review.aspectRatio} · Duration {formatReviewTimecode(review.durationSec)}
                    </p>
                  </div>
                )}
              </div>

              {/* Frame-accurate Scrubber with Comment Pins */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700 dark:text-slate-200">
                    Timecode Pin Scrubber
                  </span>
                  <span className="font-mono font-semibold text-blue-600 dark:text-blue-400">
                    {formatReviewTimecode(playheadSec)} / {formatReviewTimecode(review.durationSec)}
                  </span>
                </div>
                <div className="relative pt-3 pb-1">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, review.durationSec)}
                    step={0.1}
                    value={playheadSec}
                    onChange={(e) => handleSeekTo(Number(e.target.value))}
                    aria-label="Review timecode scrubber"
                    className="w-full accent-blue-600"
                  />
                  {/* Comment Markers */}
                  <div className="relative h-4 mt-1">
                    {review.comments.map((cmt) => {
                      const pct = Math.min(
                        100,
                        Math.max(0, (cmt.timecodeSec / Math.max(1, review.durationSec)) * 100)
                      );
                      return (
                        <button
                          key={cmt.id}
                          type="button"
                          onClick={() => handleSeekTo(cmt.timecodeSec)}
                          title={`${formatReviewTimecode(cmt.timecodeSec)} — ${cmt.authorName}: ${cmt.text}`}
                          style={{ left: `${pct}%` }}
                          className={`absolute -translate-x-1/2 w-3 h-3 rounded-full border-2 border-white dark:border-slate-900 ${
                            cmt.resolved ? 'bg-emerald-500' : 'bg-blue-600'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Comments Sidebar */}
            <div className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-col gap-3 max-h-[75vh]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                  <MessageSquare className="w-4 h-4 text-blue-600" />
                  Pinned Feedback ({review.comments.length})
                </span>
                <span
                  data-testid="review-portal-status-badge"
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                    review.status === 'approved'
                      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                      : review.status === 'changes-requested'
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                        : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {review.status === 'approved'
                    ? 'Approved'
                    : review.status === 'changes-requested'
                      ? 'Changes Requested'
                      : 'Awaiting Review'}
                </span>
              </div>

              <div className="flex items-center gap-1 text-[11px]">
                {(
                  [
                    { id: 'all', label: `All (${review.comments.length})` },
                    { id: 'open', label: `Open (${openCommentCount})` },
                    { id: 'resolved', label: `Resolved (${resolvedCommentCount})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`review-filter-${item.id}`}
                    onClick={() => setCommentFilter(item.id)}
                    className={`px-2 py-1 rounded-md font-semibold transition-colors ${
                      commentFilter === item.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pr-1" data-testid="review-portal-comments">
                {filteredComments.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-8">
                    {review.comments.length === 0
                      ? 'Scrub to any moment (Space play/pause, ←/→ nudge, C comment) and leave feedback below.'
                      : `No ${commentFilter} comments yet.`}
                  </p>
                ) : (
                  filteredComments.map((cmt) => (
                    <div
                      key={cmt.id}
                      className={`rounded-xl border p-3 text-xs ${
                        cmt.resolved
                          ? 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 opacity-65'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => handleSeekTo(cmt.timecodeSec)}
                          className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                        >
                          <Clock className="w-3 h-3" />
                          {formatReviewTimecode(cmt.timecodeSec)}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleResolve(cmt.id, cmt.resolved)}
                          className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          {cmt.resolved ? 'Resolved' : 'Resolve'}
                        </button>
                      </div>
                      <p className="mt-1 font-semibold text-slate-800 dark:text-slate-200">
                        {cmt.authorName}
                      </p>
                      <p className="mt-0.5 text-slate-600 dark:text-slate-300">{cmt.text}</p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={(e) => void handlePostComment(e)}
                className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800"
              >
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    placeholder="Your name"
                    aria-label="Reviewer name"
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
                  />
                  <span className="font-mono text-[11px] px-2 py-1 rounded bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold">
                    @{formatReviewTimecode(playheadSec)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    ref={commentInputRef}
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    data-testid="review-portal-comment-input"
                    placeholder="Pin feedback at current timecode (press C to focus)..."
                    className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={isSubmitting || !commentText.trim()}
                    data-testid="review-portal-comment-submit"
                    className="inline-flex items-center gap-1 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Post
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>

      <footer className="py-3 text-center text-[11px] text-slate-500 border-t border-slate-200 dark:border-slate-800">
        Reviewed in <span className="font-semibold text-slate-700 dark:text-slate-300">DriveCut Studio</span> — Zero-Upload Video Studio for Google Drive
      </footer>
    </div>
  );
};

export default PublicReviewPortal;
