import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  MessageSquarePlus,
  Pause,
  Pin,
  Play,
  Radio,
  Send,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  buildShareableReviewUrl,
  createReviewSession,
  deleteReviewSession,
  formatReviewFeedbackCsv,
  formatReviewFeedbackMarkdown,
  formatReviewTimecode,
  listReviewSessions,
  postReviewComment,
  type ReviewCommentItem,
  type ReviewSessionItem,
  toggleReviewCommentResolved,
} from '../../lib/reviewClient';
import {
  CollabRoomClient,
  type LiveApprovalStatus,
  type LiveCollabMember,
  type LiveCollabNote,
  type LivePlaybackState,
  type LiveTimecodedApproval,
  type LiveTimelineSnapshot,
  mergeIdempotentCollabApproval,
  mergeIdempotentCollabNote,
} from '../../lib/collabClient';

export interface ClientReviewCollabModalProps {
  open: boolean;
  initialTab?: 'review' | 'collab';
  onClose: () => void;
  projectTitle: string;
  primaryVideoName: string;
  primaryDriveFileId?: string;
  totalDurationSec: number;
  currentPlayheadSec: number;
  isPlaying?: boolean;
  clipCount: number;
  aspectRatio: string;
  editorName: string;
  onSeekTimeline?: (sec: number) => void;
  onSyncPlaybackState?: (state: { isPlaying: boolean; playheadSec: number }) => void;
  onCollabMembersChange?: (members: LiveCollabMember[]) => void;
  onOpenReviewPortal?: (shareId: string) => void;
  onPinCommentsToTimeline?: (reviewTitle: string, comments: ReviewCommentItem[]) => void;
}

export const ClientReviewCollabModal: React.FC<ClientReviewCollabModalProps> = ({
  open,
  initialTab = 'review',
  onClose,
  projectTitle,
  primaryVideoName,
  primaryDriveFileId,
  totalDurationSec,
  currentPlayheadSec,
  isPlaying = false,
  clipCount,
  aspectRatio,
  editorName,
  onSeekTimeline,
  onSyncPlaybackState,
  onCollabMembersChange,
  onOpenReviewPortal,
  onPinCommentsToTimeline,
}) => {
  const [activeTab, setActiveTab] = useState<'review' | 'collab'>(initialTab);
  const [reviews, setReviews] = useState<ReviewSessionItem[]>([]);
  const [selectedShareId, setSelectedShareId] = useState<string | null>(null);
  const [newReviewTitle, setNewReviewTitle] = useState(projectTitle || 'Client Cut v1');
  const [isCreatingReview, setIsCreatingReview] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editorReplyText, setEditorReplyText] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);

  // Live Collaboration Room state
  const [roomCode, setRoomCode] = useState(() => {
    const slug = (projectTitle || 'studio-room')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24);
    return `room_${slug || 'drivecut'}`;
  });
  const [collabStatus, setCollabStatus] = useState<'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed'>('idle');
  const [selfClientId, setSelfClientId] = useState<string | null>(null);
  const [members, setMembers] = useState<LiveCollabMember[]>([]);
  const [notes, setNotes] = useState<LiveCollabNote[]>([]);
  const [approvals, setApprovals] = useState<LiveTimecodedApproval[]>([]);
  const [timelineSync, setTimelineSync] = useState<LiveTimelineSnapshot | null>(null);
  const [syncedPlayback, setSyncedPlayback] = useState<LivePlaybackState | null>(null);
  const [followHostPlayhead, setFollowHostPlayhead] = useState(true);
  const [noteInput, setNoteInput] = useState('');
  const [approvalNoteInput, setApprovalNoteInput] = useState('');
  const [lastPatchBanner, setLastPatchBanner] = useState<string | null>(null);
  const collabClientRef = useRef<CollabRoomClient | null>(null);
  const followHostRef = useRef(followHostPlayhead);
  const selfClientIdRef = useRef<string | null>(selfClientId);
  const onSyncPlaybackRef = useRef(onSyncPlaybackState);
  const lastCursorSentAtRef = useRef(0);

  useEffect(() => {
    followHostRef.current = followHostPlayhead;
  }, [followHostPlayhead]);

  useEffect(() => {
    selfClientIdRef.current = selfClientId;
  }, [selfClientId]);

  useEffect(() => {
    onSyncPlaybackRef.current = onSyncPlaybackState;
  }, [onSyncPlaybackState]);

  useEffect(() => {
    onCollabMembersChange?.(members);
  }, [members, onCollabMembersChange]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  // Throttle cursor presence broadcasts while connected to a live room
  useEffect(() => {
    if (collabStatus !== 'connected' || !collabClientRef.current) return;
    const now = Date.now();
    if (now - lastCursorSentAtRef.current < 160) return;
    lastCursorSentAtRef.current = now;
    const pct =
      totalDurationSec > 0
        ? Math.min(100, Math.max(0, (currentPlayheadSec / totalDurationSec) * 100))
        : 0;
    collabClientRef.current.send({
      type: 'cursor:move',
      playheadSec: currentPlayheadSec,
      cursorXPct: Number(pct.toFixed(2)),
      activeSection: 'timeline',
    });
  }, [collabStatus, currentPlayheadSec, totalDurationSec]);

  const loadReviews = useCallback(async () => {
    try {
      const list = await listReviewSessions();
      setReviews(list);
      if (list.length > 0 && !selectedShareId) {
        setSelectedShareId(list[0].shareId);
      }
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to load review links.');
    }
  }, [selectedShareId]);

  useEffect(() => {
    if (open) {
      void loadReviews();
    }
  }, [open, loadReviews]);

  useEffect(() => {
    return () => {
      collabClientRef.current?.disconnect();
      collabClientRef.current = null;
    };
  }, []);

  if (!open) return null;

  const selectedReview = reviews.find((r) => r.shareId === selectedShareId) ?? reviews[0] ?? null;

  const handleCreateReview = async () => {
    setIsCreatingReview(true);
    setReviewError(null);
    try {
      const created = await createReviewSession({
        title: newReviewTitle.trim() || projectTitle || 'Client Cut',
        videoName: primaryVideoName || 'export.mp4',
        driveFileId: primaryDriveFileId,
        durationSec: Math.max(1, totalDurationSec),
        aspectRatio,
        ownerName: editorName || 'DriveCut Editor',
      });
      setReviews((prev) => [created, ...prev]);
      setSelectedShareId(created.shareId);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Could not create review link.');
    } finally {
      setIsCreatingReview(false);
    }
  };

  const handleCopyLink = async (shareId: string) => {
    const url = buildShareableReviewUrl(shareId);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(shareId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore
    }
  };

  const handleAddEditorComment = async () => {
    if (!selectedReview || !editorReplyText.trim()) return;
    try {
      const { review } = await postReviewComment(selectedReview.shareId, {
        authorName: editorName || 'Editor',
        authorRole: 'editor',
        timecodeSec: currentPlayheadSec,
        text: editorReplyText.trim(),
      });
      setReviews((prev) => prev.map((r) => (r.shareId === review.shareId ? review : r)));
      setEditorReplyText('');
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to post note.');
    }
  };

  const handleToggleResolve = async (commentId: string, resolved: boolean) => {
    if (!selectedReview) return;
    try {
      const updated = await toggleReviewCommentResolved(
        selectedReview.shareId,
        commentId,
        !resolved
      );
      setReviews((prev) => prev.map((r) => (r.shareId === updated.shareId ? updated : r)));
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to update comment.');
    }
  };

  const handleDeleteReview = async (shareId: string) => {
    try {
      await deleteReviewSession(shareId);
      setReviews((prev) => prev.filter((r) => r.shareId !== shareId));
      if (selectedShareId === shareId) setSelectedShareId(null);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Failed to delete review link.');
    }
  };

  const handleJoinCollabRoom = () => {
    const cleanRoom = roomCode.trim().replace(/[^A-Za-z0-9_-]/g, '_');
    if (cleanRoom.length < 3) return;
    setRoomCode(cleanRoom);
    collabClientRef.current?.disconnect();
    const client = new CollabRoomClient({
      roomId: cleanRoom,
      displayName: editorName || 'Studio Editor',
      onConnectionChange: (st) => setCollabStatus(st),
      onEvent: (ev) => {
        if (ev.type === 'room:init') {
          setSelfClientId(ev.selfClientId);
          setMembers(ev.members);
          setNotes(ev.notes);
          setApprovals(ev.approvals ?? []);
          setTimelineSync(ev.timeline);
          setSyncedPlayback(ev.playback ?? null);
        } else if (ev.type === 'presence:update') {
          setMembers(ev.members);
        } else if (ev.type === 'cursor:moved') {
          setMembers((prev) =>
            prev.map((m) =>
              m.clientId === ev.clientId
                ? {
                    ...m,
                    playheadSec: ev.playheadSec,
                    cursorXPct: ev.cursorXPct,
                    selectedClipId: ev.selectedClipId,
                    activeSection: ev.activeSection,
                  }
                : m
            )
          );
        } else if (ev.type === 'note:created' || ev.type === 'note:updated') {
          setNotes((prev) => mergeIdempotentCollabNote(prev, ev.note));
        } else if (ev.type === 'note:deleted') {
          setNotes((prev) => prev.filter((n) => n.id !== ev.id));
        } else if (ev.type === 'timeline:synced') {
          setTimelineSync(ev.timeline);
        } else if (ev.type === 'timeline:patched') {
          setTimelineSync(ev.timeline);
          setLastPatchBanner(
            `${ev.timeline.updatedBy}: ${ev.timeline.summary || 'Synced timeline'} (Rev #${ev.timeline.revision})`
          );
        } else if (ev.type === 'playback:synced') {
          setSyncedPlayback(ev.playback);
          if (
            followHostRef.current &&
            ev.playback.leaderClientId !== selfClientIdRef.current
          ) {
            onSyncPlaybackRef.current?.({
              isPlaying: ev.playback.isPlaying,
              playheadSec: ev.playback.playheadSec,
            });
          }
        } else if (ev.type === 'approval:updated') {
          setApprovals((prev) => mergeIdempotentCollabApproval(prev, ev.approval));
        }
      },
    });
    collabClientRef.current = client;
    client.connect();
  };

  const handleLeaveCollabRoom = () => {
    collabClientRef.current?.disconnect();
    collabClientRef.current = null;
    setCollabStatus('idle');
    setSelfClientId(null);
    setMembers([]);
    setApprovals([]);
    setSyncedPlayback(null);
    setLastPatchBanner(null);
  };

  const handleSendCollabNote = () => {
    if (!collabClientRef.current || !noteInput.trim()) return;
    collabClientRef.current.send({
      type: 'note:create',
      id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timecodeSec: currentPlayheadSec,
      text: noteInput.trim(),
    });
    setNoteInput('');
  };

  const handleBroadcastTimelineSync = () => {
    const pct =
      totalDurationSec > 0
        ? Math.min(100, Math.max(0, (currentPlayheadSec / totalDurationSec) * 100))
        : 0;
    collabClientRef.current?.send({
      type: 'timeline:patch',
      opId: `patch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      summary: `Synced cut (${clipCount} clips · ${aspectRatio})`,
      clipCount,
      totalDurationSec,
      aspectRatio,
    });
    collabClientRef.current?.send({
      type: 'cursor:move',
      playheadSec: currentPlayheadSec,
      cursorXPct: Number(pct.toFixed(2)),
      activeSection: 'timeline',
    });
  };

  const handleToggleSyncedPlayback = () => {
    if (!collabClientRef.current) return;
    const nextPlaying = !isPlaying;
    onSyncPlaybackState?.({ isPlaying: nextPlaying, playheadSec: currentPlayheadSec });
    collabClientRef.current.send({
      type: 'playback:sync',
      isPlaying: nextPlaying,
      playheadSec: currentPlayheadSec,
      playbackRate: 1,
    });
  };

  const handlePostTimecodedApproval = (status: LiveApprovalStatus) => {
    if (!collabClientRef.current) return;
    collabClientRef.current.send({
      type: 'approval:set',
      id: `appr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timecodeSec: currentPlayheadSec,
      status,
      summary:
        approvalNoteInput.trim() ||
        (status === 'approved'
          ? 'Approved cut timing & grade'
          : 'Needs revision at this timecode'),
    });
    setApprovalNoteInput('');
  };

  const handleScrubPresenceBar = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const sec = Number((ratio * Math.max(1, totalDurationSec)).toFixed(2));
    onSeekTimeline?.(sec);
    collabClientRef.current?.send({
      type: 'cursor:move',
      playheadSec: sec,
      cursorXPct: Number((ratio * 100).toFixed(2)),
      activeSection: 'timeline',
    });
    collabClientRef.current?.send({
      type: 'playback:sync',
      isPlaying,
      playheadSec: sec,
      playbackRate: 1,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Client Review Links and Real-Time Collaboration"
      data-testid="client-review-collab-modal"
    >
      <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header + Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="review-collab-tab-review"
              onClick={() => setActiveTab('review')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                activeTab === 'review'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              Client Review Links ({reviews.length})
            </button>
            <button
              type="button"
              data-testid="review-collab-tab-collab"
              onClick={() => setActiveTab('collab')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                activeTab === 'collab'
                  ? 'bg-violet-600 text-white border-violet-600'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Live Collaboration Room
              {collabStatus === 'connected' && (
                <span className="ml-1 w-2 h-2 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close review and collaboration modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {reviewError && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2 text-xs text-rose-700 dark:text-rose-300">
              {reviewError}
            </div>
          )}

          {activeTab === 'review' ? (
            <div className="space-y-4">
              {/* Create Review Link */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={newReviewTitle}
                  onChange={(e) => setNewReviewTitle(e.target.value)}
                  data-testid="review-link-title-input"
                  placeholder="Cut title (e.g. Launch Reel v2 — Final Color)"
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  disabled={isCreatingReview}
                  data-testid="create-review-link-btn"
                  onClick={() => void handleCreateReview()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  {isCreatingReview ? 'Creating...' : 'Create Client Review Link'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                {/* Left: Active review links */}
                <div className="md:col-span-5 space-y-2">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Active Shareable Links
                  </p>
                  {reviews.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-xs text-slate-500">
                      No review links yet. Generate one above so clients can leave frame-accurate comments without an account.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {reviews.map((rev) => {
                        const active = selectedReview?.shareId === rev.shareId;
                        return (
                          <div
                            key={rev.shareId}
                            onClick={() => setSelectedShareId(rev.shareId)}
                            className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                              active
                                ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40'
                                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {rev.title}
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                  {rev.videoName} · {rev.comments.length} comments
                                </p>
                              </div>
                              <span
                                className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                                  rev.status === 'approved'
                                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                    : rev.status === 'changes-requested'
                                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                }`}
                              >
                                {rev.status === 'approved'
                                  ? 'Approved'
                                  : rev.status === 'changes-requested'
                                    ? 'Changes'
                                    : 'Pending'}
                              </span>
                            </div>

                            <div className="mt-2.5 flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleCopyLink(rev.shareId);
                                }}
                                data-testid={`copy-review-link-${rev.shareId}`}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300"
                              >
                                {copiedId === rev.shareId ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                                {copiedId === rev.shareId ? 'Copied' : 'Copy Link'}
                              </button>
                              {onOpenReviewPortal && (
                                <button
                                  type="button"
                                  data-testid={`open-review-portal-${rev.shareId}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenReviewPortal(rev.shareId);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-[11px] font-medium text-blue-700 dark:text-blue-300"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  Open Portal
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleDeleteReview(rev.shareId);
                                }}
                                className="ml-auto p-1 text-slate-400 hover:text-rose-600"
                                aria-label="Delete review link"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Right: Selected review timecoded comments */}
                <div className="md:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col gap-3">
                  {selectedReview ? (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {selectedReview.title}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 truncate max-w-xs">
                            {buildShareableReviewUrl(selectedReview.shareId)}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onPinCommentsToTimeline && (
                            <button
                              type="button"
                              data-testid="pin-review-comments-timeline-btn"
                              onClick={() => {
                                onPinCommentsToTimeline(
                                  selectedReview.title,
                                  selectedReview.comments
                                );
                                onClose();
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-[11px] font-semibold text-blue-700 dark:text-blue-300 hover:bg-blue-100"
                            >
                              <Pin className="w-3 h-3" />
                              Pin to Timeline
                            </button>
                          )}
                          <button
                            type="button"
                            data-testid="export-review-md-btn"
                            onClick={() => {
                              const md = formatReviewFeedbackMarkdown(selectedReview);
                              const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `${selectedReview.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'review'}-feedback.md`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50"
                          >
                            <Download className="w-3 h-3" />
                            .MD
                          </button>
                          <button
                            type="button"
                            data-testid="export-review-csv-btn"
                            onClick={() => {
                              const csv = formatReviewFeedbackCsv(selectedReview);
                              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement('a');
                              a.href = url;
                              a.download = `${selectedReview.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'review'}-feedback.csv`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50"
                          >
                            <Download className="w-3 h-3" />
                            .CSV
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                        {selectedReview.comments.length === 0 ? (
                          <p className="text-xs text-slate-500 py-4 text-center">
                            No pinned timecode comments yet. Share the link or drop an editor note below.
                          </p>
                        ) : (
                          selectedReview.comments.map((cmt) => (
                            <div
                              key={cmt.id}
                              className={`rounded-lg border p-2.5 text-xs ${
                                cmt.resolved
                                  ? 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 opacity-65'
                                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onSeekTimeline?.(cmt.timecodeSec)}
                                    className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                                  >
                                    <Clock className="w-3 h-3" />
                                    {formatReviewTimecode(cmt.timecodeSec)}
                                  </button>
                                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                                    {cmt.authorName}
                                  </span>
                                  <span className="text-[10px] uppercase tracking-wide text-slate-400">
                                    {cmt.authorRole}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleResolve(cmt.id, cmt.resolved)}
                                  className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 hover:underline"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {cmt.resolved ? 'Resolved' : 'Resolve'}
                                </button>
                              </div>
                              <p className="mt-1.5 text-slate-700 dark:text-slate-300">{cmt.text}</p>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
                        <span className="font-mono text-[11px] px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                          @{formatReviewTimecode(currentPlayheadSec)}
                        </span>
                        <input
                          type="text"
                          value={editorReplyText}
                          onChange={(e) => setEditorReplyText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') void handleAddEditorComment();
                          }}
                          data-testid="editor-review-comment-input"
                          placeholder="Add timecoded editor note..."
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          data-testid="editor-review-comment-submit"
                          onClick={() => void handleAddEditorComment()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold"
                        >
                          <Send className="w-3.5 h-3.5" />
                          Pin
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="text-center py-10 text-xs text-slate-500">
                      Select or create a review link on the left to inspect comments.
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Live WebSocket Room Join Bar */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={roomCode}
                    onChange={(e) => setRoomCode(e.target.value)}
                    disabled={collabStatus === 'connected'}
                    data-testid="collab-room-code-input"
                    placeholder="Room ID (e.g. room_launch_cut)"
                    className="w-60 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 disabled:opacity-60"
                  />
                  {collabStatus === 'connected' ? (
                    <>
                      <button
                        type="button"
                        data-testid="collab-sync-timeline-btn"
                        onClick={handleBroadcastTimelineSync}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
                      >
                        <Radio className="w-3.5 h-3.5" />
                        Broadcast Playhead &amp; Cut State
                      </button>
                      <button
                        type="button"
                        onClick={handleLeaveCollabRoom}
                        className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                      >
                        Leave Room
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      data-testid="collab-join-room-btn"
                      onClick={handleJoinCollabRoom}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
                    >
                      <Users className="w-3.5 h-3.5" />
                      {collabStatus === 'connecting' ? 'Connecting...' : 'Join Live Room'}
                    </button>
                  )}
                </div>

                <span
                  data-testid="collab-connection-status"
                  className="text-xs font-medium text-slate-600 dark:text-slate-300"
                >
                  {collabStatus === 'connected'
                    ? `Live · ${members.length} online`
                    : collabStatus === 'reconnecting'
                      ? 'Reconnecting...'
                      : 'Not connected'}
                </span>
              </div>

              {collabStatus === 'connected' && (
                <div className="space-y-4">
                  {/* Synced Playhead Review & Live Presence Scrubber */}
                  <div
                    className="rounded-xl border border-violet-200 dark:border-violet-900/60 bg-violet-50/50 dark:bg-violet-950/20 p-3.5 space-y-2.5"
                    data-testid="collab-synced-playback-bar"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          data-testid="collab-toggle-sync-play-btn"
                          onClick={handleToggleSyncedPlayback}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-semibold"
                        >
                          {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          {isPlaying ? 'Pause Room' : 'Play Room'} @ {formatReviewTimecode(currentPlayheadSec)}
                        </button>
                        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={followHostPlayhead}
                            onChange={(e) => setFollowHostPlayhead(e.target.checked)}
                            data-testid="collab-follow-host-checkbox"
                            className="rounded border-slate-300 text-violet-600"
                          />
                          Follow synced review playhead
                        </label>
                      </div>
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        {syncedPlayback
                          ? `${syncedPlayback.isPlaying ? 'Playing' : 'Paused'} · Lead: ${syncedPlayback.leaderName} @ ${formatReviewTimecode(syncedPlayback.playheadSec)}`
                          : 'Click timeline strip to scrub room'}
                      </span>
                    </div>

                    {/* Interactive Presence & Approval Scrubber */}
                    <div
                      onClick={handleScrubPresenceBar}
                      role="slider"
                      aria-label="Synced multi-editor timeline scrubber"
                      aria-valuemin={0}
                      aria-valuemax={Math.max(1, Math.round(totalDurationSec))}
                      aria-valuenow={Math.round(currentPlayheadSec)}
                      tabIndex={0}
                      data-testid="collab-presence-scrubber"
                      className="relative h-8 rounded-lg bg-slate-900/90 border border-slate-700 cursor-pointer overflow-hidden"
                    >
                      <div
                        className="absolute inset-y-0 left-0 bg-violet-500/25 pointer-events-none"
                        style={{
                          width: `${Math.min(100, Math.max(0, (currentPlayheadSec / Math.max(1, totalDurationSec)) * 100))}%`,
                        }}
                      />
                      {/* Remote & Self Editor Presence Cursors */}
                      {members.map((m) => {
                        const pct =
                          typeof m.cursorXPct === 'number'
                            ? m.cursorXPct
                            : Math.min(100, Math.max(0, (m.playheadSec / Math.max(1, totalDurationSec)) * 100));
                        return (
                          <div
                            key={m.clientId}
                            title={`${m.displayName} @ ${formatReviewTimecode(m.playheadSec)}`}
                            className="absolute top-0 bottom-0 w-0.5 pointer-events-none"
                            style={{ left: `${pct}%`, backgroundColor: m.color }}
                          >
                            <span
                              className="absolute top-0.5 left-1 px-1 py-0.2 rounded text-[9px] font-bold text-white whitespace-nowrap shadow-xs"
                              style={{ backgroundColor: m.color }}
                            >
                              {m.displayName.slice(0, 10)}
                            </span>
                          </div>
                        );
                      })}
                      {/* Timecoded Approval Pins */}
                      {approvals.map((ap) => {
                        const pct = Math.min(
                          100,
                          Math.max(0, (ap.timecodeSec / Math.max(1, totalDurationSec)) * 100)
                        );
                        const pinColor =
                          ap.status === 'approved'
                            ? '#10B981'
                            : ap.status === 'changes-requested'
                              ? '#F59E0B'
                              : '#94A3B8';
                        return (
                          <span
                            key={ap.id}
                            title={`${ap.status}: ${ap.summary}`}
                            className="absolute bottom-1 w-2 h-2 rounded-full border border-white pointer-events-none -translate-x-1/2"
                            style={{ left: `${pct}%`, backgroundColor: pinColor }}
                          />
                        );
                      })}
                    </div>

                    {lastPatchBanner && (
                      <p className="text-[11px] text-violet-800 dark:text-violet-200 font-medium">
                        {lastPatchBanner}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                    {/* Live Presence + Timecoded Approvals */}
                    <div className="md:col-span-5 space-y-3">
                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5">
                        <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          Connected Editors ({members.length})
                        </p>
                        <div className="space-y-2" data-testid="collab-member-list">
                          {members.map((m) => (
                            <div
                              key={m.clientId}
                              className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 dark:bg-slate-950/50 px-2.5 py-2 text-xs"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: m.color }}
                                />
                                <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {m.displayName}
                                  {m.clientId === selfClientId ? ' (You)' : ''}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => onSeekTimeline?.(m.playheadSec)}
                                className="font-mono text-[11px] text-violet-600 dark:text-violet-400 hover:underline"
                              >
                                {formatReviewTimecode(m.playheadSec)}
                              </button>
                            </div>
                          ))}
                        </div>
                        {timelineSync && (
                          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                            Rev #{timelineSync.revision} synced by{' '}
                            <span className="font-medium text-slate-700 dark:text-slate-200">
                              {timelineSync.updatedBy}
                            </span>{' '}
                            ({timelineSync.clipCount} clips · {timelineSync.aspectRatio})
                          </div>
                        )}
                      </div>

                      {/* Timecoded Client Approvals */}
                      <div
                        className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5"
                        data-testid="collab-approvals-panel"
                      >
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Timecoded Client Approvals ({approvals.length})
                          </p>
                          <span className="font-mono text-[10px] text-slate-500">
                            @{formatReviewTimecode(currentPlayheadSec)}
                          </span>
                        </div>
                        <input
                          type="text"
                          value={approvalNoteInput}
                          onChange={(e) => setApprovalNoteInput(e.target.value)}
                          data-testid="collab-approval-note-input"
                          placeholder="Optional sign-off note for this timecode..."
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            data-testid="collab-approve-tc-btn"
                            onClick={() => handlePostTimecodedApproval('approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            Approve Cut
                          </button>
                          <button
                            type="button"
                            data-testid="collab-flag-changes-btn"
                            onClick={() => handlePostTimecodedApproval('changes-requested')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold"
                          >
                            <AlertCircle className="w-3 h-3" />
                            Needs Changes
                          </button>
                        </div>

                        {approvals.length > 0 && (
                          <div className="space-y-1.5 max-h-36 overflow-y-auto pt-1" data-testid="collab-approvals-list">
                            {approvals.map((ap) => (
                              <div
                                key={ap.id}
                                className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 px-2.5 py-1.5 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => onSeekTimeline?.(ap.timecodeSec)}
                                      className="font-mono font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                                    >
                                      @{formatReviewTimecode(ap.timecodeSec)}
                                    </button>
                                    <span
                                      className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                                        ap.status === 'approved'
                                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                          : ap.status === 'changes-requested'
                                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                                      }`}
                                    >
                                      {ap.status === 'approved'
                                        ? 'Approved'
                                        : ap.status === 'changes-requested'
                                          ? 'Changes'
                                          : 'Pending'}
                                    </span>
                                  </div>
                                  <p className="text-slate-600 dark:text-slate-300 truncate mt-0.5">
                                    {ap.authorName}: {ap.summary}
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Live Shared Timeline Notes */}
                    <div className="md:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 flex flex-col gap-3">
                      <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Live Timecoded Room Notes
                      </p>
                      <div
                        className="space-y-2 max-h-64 overflow-y-auto flex-1"
                        data-testid="collab-notes-list"
                      >
                        {notes.length === 0 ? (
                          <p className="text-xs text-slate-500 text-center py-6">
                            Connected via WebSocket. Send a timecoded note below to sync across all open room tabs in real time.
                          </p>
                        ) : (
                          notes.map((n) => (
                            <div
                              key={n.id}
                              className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5 text-xs"
                            >
                              <div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onSeekTimeline?.(n.timecodeSec)}
                                    className="font-mono text-[11px] font-semibold text-violet-600 dark:text-violet-400 hover:underline"
                                  >
                                    @{formatReviewTimecode(n.timecodeSec)}
                                  </button>
                                  <span
                                    className="font-semibold"
                                    style={{ color: n.authorColor }}
                                  >
                                    {n.authorName}
                                  </span>
                                </div>
                                <p className="mt-1 text-slate-700 dark:text-slate-300">{n.text}</p>
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      <div className="flex items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                        <input
                          type="text"
                          value={noteInput}
                          onChange={(e) => setNoteInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') handleSendCollabNote();
                          }}
                          data-testid="collab-note-input"
                          placeholder="Drop a live note for everyone in this room..."
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          data-testid="collab-note-send-btn"
                          onClick={handleSendCollabNote}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-violet-600 text-white text-xs font-semibold"
                        >
                          <MessageSquarePlus className="w-3.5 h-3.5" />
                          Send
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ClientReviewCollabModal;
