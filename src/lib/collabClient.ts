export interface LiveCollabMember {
  clientId: string;
  displayName: string;
  color: string;
  playheadSec: number;
  cursorXPct?: number;
  selectedClipId?: string;
  activeSection: string;
  joinedAt: number;
}

export interface LiveCollabNote {
  id: string;
  authorName: string;
  authorColor: string;
  timecodeSec: number;
  text: string;
  resolved: boolean;
  createdAt: number;
}

export interface LiveTimelineSnapshot {
  revision: number;
  opId?: string;
  summary?: string;
  updatedBy: string;
  updatedAt: number;
  clipCount: number;
  totalDurationSec: number;
  aspectRatio: string;
  clipOrder?: string[];
}

export interface LivePlaybackState {
  isPlaying: boolean;
  playheadSec: number;
  playbackRate: number;
  leaderClientId: string;
  leaderName: string;
  updatedAt: number;
}

export type LiveApprovalStatus = 'approved' | 'changes-requested';

export interface LiveTimecodedApproval {
  id: string;
  timecodeSec: number;
  status: LiveApprovalStatus;
  authorClientId: string;
  authorName: string;
  authorColor: string;
  summary: string;
  updatedAt: number;
}

export type CollabIncomingEvent =
  | {
      type: 'room:init';
      roomId: string;
      selfClientId: string;
      members: LiveCollabMember[];
      notes: LiveCollabNote[];
      approvals?: LiveTimecodedApproval[];
      timeline: LiveTimelineSnapshot | null;
      playback?: LivePlaybackState | null;
    }
  | { type: 'presence:update'; members: LiveCollabMember[] }
  | {
      type: 'cursor:moved';
      clientId: string;
      displayName: string;
      color: string;
      playheadSec: number;
      cursorXPct?: number;
      selectedClipId?: string;
      activeSection: string;
    }
  | { type: 'playback:synced'; playback: LivePlaybackState }
  | { type: 'approval:updated'; approval: LiveTimecodedApproval }
  | { type: 'note:created'; note: LiveCollabNote }
  | { type: 'note:updated'; note: LiveCollabNote }
  | { type: 'note:deleted'; id: string }
  | { type: 'timeline:synced'; timeline: LiveTimelineSnapshot }
  | { type: 'timeline:patched'; timeline: LiveTimelineSnapshot }
  | { type: 'review:comment'; comment: Record<string, unknown> }
  | { type: 'review:comment-updated'; comment: Record<string, unknown> }
  | { type: 'review:status'; status: string };

export function buildCollabWebSocketUrl(roomId: string, displayName: string): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const params = new URLSearchParams({
    room: roomId,
    name: displayName.trim() || 'Studio Editor',
  });
  return `${protocol}//${window.location.host}/ws/collab?${params.toString()}`;
}

export function mergeIdempotentCollabNote(
  existing: ReadonlyArray<LiveCollabNote>,
  incoming: LiveCollabNote
): LiveCollabNote[] {
  const idx = existing.findIndex((n) => n.id === incoming.id);
  if (idx >= 0) {
    const next = [...existing];
    next[idx] = incoming;
    return next;
  }
  return [...existing, incoming].sort(
    (a, b) => a.timecodeSec - b.timecodeSec || a.createdAt - b.createdAt
  );
}

export function mergeIdempotentCollabApproval(
  existing: ReadonlyArray<LiveTimecodedApproval>,
  incoming: LiveTimecodedApproval
): LiveTimecodedApproval[] {
  const idx = existing.findIndex((a) => a.id === incoming.id);
  if (idx >= 0) {
    const next = [...existing];
    next[idx] = incoming;
    return next;
  }
  return [...existing, incoming].sort(
    (a, b) => a.timecodeSec - b.timecodeSec || b.updatedAt - a.updatedAt
  );
}

export class CollabRoomClient {
  private readonly roomId: string;
  private readonly displayName: string;
  private readonly onEvent: (event: CollabIncomingEvent) => void;
  private readonly onConnectionChange: (
    status: 'connecting' | 'connected' | 'reconnecting' | 'closed'
  ) => void;

  private ws: WebSocket | null = null;
  private closedManually = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingQueue: Array<Record<string, unknown>> = [];

  constructor(options: {
    roomId: string;
    displayName: string;
    onEvent: (event: CollabIncomingEvent) => void;
    onConnectionChange: (
      status: 'connecting' | 'connected' | 'reconnecting' | 'closed'
    ) => void;
  }) {
    this.roomId = options.roomId;
    this.displayName = options.displayName;
    this.onEvent = options.onEvent;
    this.onConnectionChange = options.onConnectionChange;
  }

  public connect(): void {
    this.closedManually = false;
    this.openSocket();
  }

  private openSocket(): void {
    if (this.closedManually || typeof WebSocket === 'undefined') return;
    this.onConnectionChange(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const url = buildCollabWebSocketUrl(this.roomId, this.displayName);
    const socket = new WebSocket(url);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.onConnectionChange('connected');
      while (this.pendingQueue.length > 0 && socket.readyState === WebSocket.OPEN) {
        const queued = this.pendingQueue.shift();
        if (queued) socket.send(JSON.stringify(queued));
      }
    };

    socket.onmessage = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.data)) as CollabIncomingEvent;
        if (parsed && typeof parsed.type === 'string') {
          this.onEvent(parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    socket.onclose = () => {
      this.ws = null;
      if (this.closedManually) {
        this.onConnectionChange('closed');
        return;
      }
      this.reconnectAttempts += 1;
      const delayMs = Math.min(8000, 1000 * Math.pow(2, this.reconnectAttempts - 1));
      this.onConnectionChange('reconnecting');
      this.reconnectTimer = setTimeout(() => {
        this.openSocket();
      }, delayMs);
    };

    socket.onerror = () => {
      // onclose handles reconnect cleanly
    };
  }

  public send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    } else if (!this.closedManually) {
      this.pendingQueue.push(payload);
      if (this.pendingQueue.length > 40) {
        this.pendingQueue.shift();
      }
    }
  }

  public disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.onConnectionChange('closed');
  }
}
