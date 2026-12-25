import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CloudPersistenceAdapter } from './cloudPersistenceAdapter';

export type ReviewApprovalStatus = 'pending' | 'changes-requested' | 'approved';

export interface ReviewComment {
  id: string;
  authorName: string;
  authorRole: 'client' | 'editor';
  timecodeSec: number;
  text: string;
  resolved: boolean;
  createdAt: number;
}

export interface ReviewSession {
  shareId: string;
  title: string;
  videoName: string;
  driveFileId?: string;
  videoUrl?: string;
  durationSec: number;
  aspectRatio: string;
  ownerName: string;
  ownerUid?: string;
  status: ReviewApprovalStatus;
  createdAt: number;
  updatedAt: number;
  comments: ReviewComment[];
}

export type PublicReviewSession = Omit<ReviewSession, 'ownerUid'>;

const ALLOWED_STATUSES = new Set<ReviewApprovalStatus>([
  'pending',
  'changes-requested',
  'approved',
]);
const MAX_COMMENTS_PER_REVIEW = 250;

export function toPublicReviewSession(session: ReviewSession): PublicReviewSession {
  const { ownerUid: _omitted, ...publicFields } = session;
  return publicFields;
}

const MAX_REVIEW_SESSIONS = 200;

function isPrivateIpv4Octets(a: number, b: number): boolean {
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function isDisallowedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    !lower ||
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === '::1' ||
    lower === '::' ||
    lower === '0.0.0.0' ||
    lower === 'metadata' ||
    lower === 'metadata.google.internal' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }

  // Standard IPv4 literal
  const ipv4Match = lower.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    return isPrivateIpv4Octets(octets[0], octets[1]);
  }

  // IPv4-mapped IPv6 in dotted form (::ffff:127.0.0.1)
  const v6MappedDotted = lower.match(
    /^(?:0*:)*ffff:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
  );
  if (v6MappedDotted) {
    const octets = v6MappedDotted.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    return isPrivateIpv4Octets(octets[0], octets[1]);
  }

  // IPv4-mapped IPv6 normalized by WHATWG URL parser into hex groups (e.g. ::ffff:7f00:1)
  const v6MappedHex = lower.match(/^(?:0*:)*ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v6MappedHex) {
    const high = parseInt(v6MappedHex[1], 16);
    const a = (high >> 8) & 0xff;
    const b = high & 0xff;
    return isPrivateIpv4Octets(a, b);
  }

  // Unique local (fc00::/7), link-local (fe80::/10), loopback, or all-zero IPv6
  if (
    lower.startsWith('fc') ||
    lower.startsWith('fd') ||
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb') ||
    /^[0:]+1?$/.test(lower)
  ) {
    return true;
  }
  return false;
}

export function isSafeReviewUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    if (isDisallowedPrivateHost(parsed.hostname)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export class ReviewStore {
  private readonly storePath: string;
  private readonly sessions = new Map<string, ReviewSession>();
  private readonly cloudAdapter?: CloudPersistenceAdapter;

  constructor(dataDir: string, cloudAdapter?: CloudPersistenceAdapter) {
    const resolvedBase = path.resolve(dataDir);
    const candidate = path.resolve(resolvedBase, 'reviews.json');
    if (!candidate.startsWith(resolvedBase + path.sep)) {
      throw new Error('Review store path escapes data directory.');
    }
    this.storePath = candidate;
    this.cloudAdapter = cloudAdapter;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const raw = fs.readFileSync(this.storePath, 'utf8');
      const list = JSON.parse(raw) as ReviewSession[];
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (item && typeof item.shareId === 'string') {
          this.sessions.set(item.shareId, item);
        }
      }
    } catch {
      // Start clean if file missing or corrupt
    }
  }

  private save(changedSession?: ReviewSession, deletedShareId?: string): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const list = Array.from(this.sessions.values()).slice(-200);
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Best-effort persistence
    }
    if (this.cloudAdapter?.getStatus().configured) {
      if (changedSession) {
        void this.cloudAdapter.upsertDocument(
          'review_sessions',
          changedSession.shareId,
          changedSession as unknown as Record<string, unknown>
        );
      } else if (deletedShareId) {
        void this.cloudAdapter.deleteDocument('review_sessions', deletedShareId);
      }
    }
  }

  public listByOwner(ownerUid: string | null): PublicReviewSession[] {
    const all = Array.from(this.sessions.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    const visible = ownerUid
      ? all.filter((s) => s.ownerUid === ownerUid)
      : all.filter((s) => !s.ownerUid);
    return visible.slice(0, 50).map(toPublicReviewSession);
  }

  public get(shareId: string): ReviewSession | null {
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(shareId)) return null;
    return this.sessions.get(shareId) ?? null;
  }

  public getPublic(shareId: string): PublicReviewSession | null {
    const session = this.get(shareId);
    return session ? toPublicReviewSession(session) : null;
  }

  public create(input: {
    title: unknown;
    videoName: unknown;
    driveFileId?: unknown;
    videoUrl?: unknown;
    durationSec?: unknown;
    aspectRatio?: unknown;
    ownerName?: unknown;
    ownerUid?: string | null;
  }): PublicReviewSession {
    const shareId = crypto.randomBytes(16).toString('base64url');
    const now = Date.now();
    const durationSec =
      typeof input.durationSec === 'number' && Number.isFinite(input.durationSec) && input.durationSec > 0
        ? Math.min(86400, Number(input.durationSec.toFixed(2)))
        : 30;
    const rawDriveId = cleanText(input.driveFileId, 160);
    const driveFileId = /^[A-Za-z0-9_-]{6,160}$/.test(rawDriveId) ? rawDriveId : undefined;
    const videoUrl = isSafeReviewUrl(input.videoUrl) ? input.videoUrl.trim() : undefined;

    const session: ReviewSession = {
      shareId,
      title: cleanText(input.title, 120) || 'Client Review Cut',
      videoName: cleanText(input.videoName, 180) || 'export.mp4',
      driveFileId,
      videoUrl,
      durationSec,
      aspectRatio: cleanText(input.aspectRatio, 16) || '16:9',
      ownerName: cleanText(input.ownerName, 80) || 'DriveCut Editor',
      ownerUid: input.ownerUid || undefined,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
      comments: [],
    };
    this.sessions.set(shareId, session);
    while (this.sessions.size > MAX_REVIEW_SESSIONS) {
      const oldestKey = this.sessions.keys().next().value;
      if (!oldestKey) break;
      this.sessions.delete(oldestKey);
    }
    this.save(session);
    return toPublicReviewSession(session);
  }

  public addComment(
    shareId: string,
    input: {
      id?: unknown;
      authorName: unknown;
      authorRole?: unknown;
      timecodeSec: unknown;
      text: unknown;
      requesterUid?: string | null;
    }
  ): { session: PublicReviewSession; comment: ReviewComment; duplicate: boolean } | null {
    const session = this.get(shareId);
    if (!session) return null;

    const text = cleanText(input.text, 600);
    if (!text) return null;

    const candidateId = cleanText(input.id, 64);
    if (candidateId) {
      const existing = session.comments.find((c) => c.id === candidateId);
      if (existing) {
        return { session: toPublicReviewSession(session), comment: existing, duplicate: true };
      }
    }

    if (session.comments.length >= MAX_COMMENTS_PER_REVIEW) {
      return null;
    }

    const rawTc = typeof input.timecodeSec === 'number' && Number.isFinite(input.timecodeSec)
      ? input.timecodeSec
      : 0;
    const timecodeSec = Number(Math.max(0, Math.min(session.durationSec || 86400, rawTc)).toFixed(2));
    const canClaimEditorRole =
      input.authorRole === 'editor' &&
      (!session.ownerUid || Boolean(input.requesterUid && input.requesterUid === session.ownerUid));
    const authorRole: 'client' | 'editor' = canClaimEditorRole ? 'editor' : 'client';

    const comment: ReviewComment = {
      id: candidateId || `cmt-${crypto.randomBytes(6).toString('hex')}`,
      authorName: cleanText(input.authorName, 60) || 'Client Reviewer',
      authorRole,
      timecodeSec,
      text,
      resolved: false,
      createdAt: Date.now(),
    };

    session.comments.push(comment);
    session.comments.sort((a, b) => a.timecodeSec - b.timecodeSec || a.createdAt - b.createdAt);
    session.updatedAt = Date.now();
    this.save(session);
    return { session: toPublicReviewSession(session), comment, duplicate: false };
  }

  public toggleCommentResolved(
    shareId: string,
    commentId: string,
    resolved: boolean
  ): { session: PublicReviewSession; comment: ReviewComment } | null {
    if (!/^[A-Za-z0-9_-]{3,64}$/.test(commentId)) return null;
    const session = this.get(shareId);
    if (!session) return null;
    const comment = session.comments.find((c) => c.id === commentId);
    if (!comment) return null;
    comment.resolved = Boolean(resolved);
    session.updatedAt = Date.now();
    this.save(session);
    return { session: toPublicReviewSession(session), comment };
  }

  public updateStatus(
    shareId: string,
    status: unknown
  ): PublicReviewSession | null {
    const session = this.get(shareId);
    if (!session) return null;
    if (typeof status !== 'string' || !ALLOWED_STATUSES.has(status as ReviewApprovalStatus)) {
      return null;
    }
    session.status = status as ReviewApprovalStatus;
    session.updatedAt = Date.now();
    this.save(session);
    return toPublicReviewSession(session);
  }

  public remove(shareId: string, requesterUid: string | null): boolean {
    const session = this.get(shareId);
    if (!session) return false;
    if (session.ownerUid && session.ownerUid !== requesterUid) {
      return false;
    }
    const deleted = this.sessions.delete(shareId);
    if (deleted) this.save(undefined, shareId);
    return deleted;
  }
}
