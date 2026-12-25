import { getAuthHeaders } from './auth';

export type ReviewApprovalStatus = 'pending' | 'changes-requested' | 'approved';

export interface ReviewCommentItem {
  id: string;
  authorName: string;
  authorRole: 'client' | 'editor';
  timecodeSec: number;
  text: string;
  resolved: boolean;
  createdAt: number;
}

export interface ReviewSessionItem {
  shareId: string;
  title: string;
  videoName: string;
  driveFileId?: string;
  videoUrl?: string;
  durationSec: number;
  aspectRatio: string;
  ownerName: string;
  status: ReviewApprovalStatus;
  createdAt: number;
  updatedAt: number;
  comments: ReviewCommentItem[];
}

export function buildShareableReviewUrl(shareId: string): string {
  if (typeof window === 'undefined') return `/?review=${encodeURIComponent(shareId)}`;
  return `${window.location.origin}/?review=${encodeURIComponent(shareId)}`;
}

export function formatReviewTimecode(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function formatReviewFeedbackMarkdown(session: ReviewSessionItem): string {
  const lines: string[] = [
    `# Client Review Feedback — ${session.title}`,
    `- **Video**: ${session.videoName}`,
    `- **Aspect Ratio**: ${session.aspectRatio} · **Duration**: ${formatReviewTimecode(session.durationSec)}`,
    `- **Status**: ${session.status}`,
    `- **Owner**: ${session.ownerName}`,
    '',
    `## Timecoded Comments (${session.comments.length})`,
    '',
  ];

  if (session.comments.length === 0) {
    lines.push('_No timecoded comments recorded yet._');
  } else {
    for (const c of session.comments) {
      const box = c.resolved ? '[x]' : '[ ]';
      lines.push(
        `- ${box} **${formatReviewTimecode(c.timecodeSec)}** (${c.authorName}, ${c.authorRole}): ${c.text}`
      );
    }
  }
  return lines.join('\n');
}

function escapeCsvCell(val: string): string {
  const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function formatReviewFeedbackCsv(session: ReviewSessionItem): string {
  const header = ['Timecode', 'Seconds', 'Author', 'Role', 'Resolved', 'Comment'].join(',');
  const rows = session.comments.map((c) =>
    [
      escapeCsvCell(formatReviewTimecode(c.timecodeSec)),
      String(c.timecodeSec),
      escapeCsvCell(c.authorName),
      escapeCsvCell(c.authorRole),
      c.resolved ? 'Yes' : 'No',
      escapeCsvCell(c.text),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export async function listReviewSessions(): Promise<ReviewSessionItem[]> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/reviews', { headers: { ...authHeaders } });
  const data = (await res.json().catch(() => ({}))) as {
    reviews?: ReviewSessionItem[];
    error?: string;
  };
  if (!res.ok) throw new Error(data.error || 'Failed to load review links.');
  return Array.isArray(data.reviews) ? data.reviews : [];
}

export async function createReviewSession(input: {
  title: string;
  videoName: string;
  driveFileId?: string;
  videoUrl?: string;
  durationSec: number;
  aspectRatio: string;
  ownerName?: string;
}): Promise<ReviewSessionItem> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/reviews', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as {
    review?: ReviewSessionItem;
    error?: string;
  };
  if (!res.ok || !data.review) {
    throw new Error(data.error || 'Failed to create client review link.');
  }
  return data.review;
}

export async function fetchReviewSession(shareId: string): Promise<ReviewSessionItem> {
  const res = await fetch(`/api/reviews/${encodeURIComponent(shareId)}`);
  const data = (await res.json().catch(() => ({}))) as {
    review?: ReviewSessionItem;
    error?: string;
  };
  if (!res.ok || !data.review) {
    throw new Error(data.error || 'Review link not found.');
  }
  return data.review;
}

export async function postReviewComment(
  shareId: string,
  input: {
    id?: string;
    authorName: string;
    authorRole: 'client' | 'editor';
    timecodeSec: number;
    text: string;
  }
): Promise<{ comment: ReviewCommentItem; review: ReviewSessionItem }> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`/api/reviews/${encodeURIComponent(shareId)}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(input),
  });
  const data = (await res.json().catch(() => ({}))) as {
    comment?: ReviewCommentItem;
    review?: ReviewSessionItem;
    error?: string;
  };
  if (!res.ok || !data.comment || !data.review) {
    throw new Error(data.error || 'Failed to post review comment.');
  }
  return { comment: data.comment, review: data.review };
}

export async function toggleReviewCommentResolved(
  shareId: string,
  commentId: string,
  resolved: boolean
): Promise<ReviewSessionItem> {
  const res = await fetch(
    `/api/reviews/${encodeURIComponent(shareId)}/comments/${encodeURIComponent(commentId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resolved }),
    }
  );
  const data = (await res.json().catch(() => ({}))) as {
    review?: ReviewSessionItem;
    error?: string;
  };
  if (!res.ok || !data.review) {
    throw new Error(data.error || 'Failed to update comment.');
  }
  return data.review;
}

export async function updateReviewStatus(
  shareId: string,
  status: ReviewApprovalStatus
): Promise<ReviewSessionItem> {
  const res = await fetch(`/api/reviews/${encodeURIComponent(shareId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    review?: ReviewSessionItem;
    error?: string;
  };
  if (!res.ok || !data.review) {
    throw new Error(data.error || 'Failed to update review status.');
  }
  return data.review;
}

export async function deleteReviewSession(shareId: string): Promise<void> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch(`/api/reviews/${encodeURIComponent(shareId)}`, {
    method: 'DELETE',
    headers: { ...authHeaders },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Failed to delete review link.');
  }
}
