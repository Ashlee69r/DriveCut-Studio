import crypto from 'node:crypto';
import type http from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';

export interface CollabMember {
  clientId: string;
  displayName: string;
  color: string;
  playheadSec: number;
  cursorXPct?: number;
  selectedClipId?: string;
  activeSection: string;
  joinedAt: number;
}

export interface CollabNote {
  id: string;
  authorClientId?: string;
  authorName: string;
  authorColor: string;
  timecodeSec: number;
  text: string;
  resolved: boolean;
  createdAt: number;
}

export interface CollabTimelineSummary {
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

export interface CollabPlaybackState {
  isPlaying: boolean;
  playheadSec: number;
  playbackRate: number;
  leaderClientId: string;
  leaderName: string;
  updatedAt: number;
}

export type CollabApprovalStatus = 'approved' | 'changes-requested';

export interface CollabTimecodedApproval {
  id: string;
  timecodeSec: number;
  status: CollabApprovalStatus;
  authorClientId: string;
  authorName: string;
  authorColor: string;
  summary: string;
  updatedAt: number;
}

interface RoomState {
  roomId: string;
  members: Map<string, { socket: WebSocket; member: CollabMember; isAlive: boolean }>;
  notes: CollabNote[];
  approvals: CollabTimecodedApproval[];
  timeline: CollabTimelineSummary | null;
  playback: CollabPlaybackState | null;
  appliedOpIds: Set<string>;
  lastActiveAt: number;
}

const MEMBER_COLORS = [
  '#2563EB',
  '#7C3AED',
  '#059669',
  '#D97706',
  '#DC2626',
  '#0891B2',
  '#DB2777',
];

const ROOM_ID_RE = /^[A-Za-z0-9_-]{3,64}$/;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_ACTIVE_ROOMS = 250;
const MAX_MEMBERS_PER_ROOM = 32;
const EMPTY_ROOM_TTL_MS = 30 * 60_000;
const HEARTBEAT_INTERVAL_MS = 30_000;

function sanitizeWsText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function isSameOriginUpgrade(req: http.IncomingMessage): boolean {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') {
    return false;
  }
  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') return true;
  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const forwardedHostRaw = req.headers['x-forwarded-host'];
    const forwardedHost =
      typeof forwardedHostRaw === 'string'
        ? forwardedHostRaw.split(',')[0].trim().toLowerCase()
        : '';
    const hostHeader =
      typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    return (
      (Boolean(forwardedHost) && originHost === forwardedHost) ||
      (Boolean(hostHeader) && originHost === hostHeader)
    );
  } catch {
    return false;
  }
}

export interface CollabSocketHub {
  broadcastToRoom: (roomId: string, event: Record<string, unknown>) => void;
  getRoomMemberCount: (roomId: string) => number;
  getActiveRoomCount: () => number;
}

export function attachCollabWebSocketServer(httpServer: http.Server): CollabSocketHub {
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const rooms = new Map<string, RoomState>();

  function pruneInactiveRooms(now = Date.now()): void {
    for (const [id, room] of rooms.entries()) {
      if (room.members.size === 0 && now - room.lastActiveAt > EMPTY_ROOM_TTL_MS) {
        rooms.delete(id);
      }
    }
    if (rooms.size >= MAX_ACTIVE_ROOMS) {
      const emptyRooms = Array.from(rooms.values())
        .filter((r) => r.members.size === 0)
        .sort((a, b) => a.lastActiveAt - b.lastActiveAt);
      for (const stale of emptyRooms) {
        rooms.delete(stale.roomId);
        if (rooms.size < MAX_ACTIVE_ROOMS) break;
      }
    }
  }

  function getOrCreateRoom(roomId: string): RoomState | null {
    let room = rooms.get(roomId);
    if (room) {
      room.lastActiveAt = Date.now();
      return room;
    }
    pruneInactiveRooms();
    if (rooms.size >= MAX_ACTIVE_ROOMS) {
      return null;
    }
    room = {
      roomId,
      members: new Map(),
      notes: [],
      approvals: [],
      timeline: null,
      playback: null,
      appliedOpIds: new Set(),
      lastActiveAt: Date.now(),
    };
    rooms.set(roomId, room);
    return room;
  }

  const heartbeatTimer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      for (const [cid, entry] of room.members.entries()) {
        if (!entry.isAlive) {
          room.members.delete(cid);
          try {
            entry.socket.terminate();
          } catch {
            // ignore
          }
          broadcastToRoom(room.roomId, {
            type: 'presence:update',
            members: serializeMembers(room),
          });
          continue;
        }
        entry.isAlive = false;
        if (entry.socket.readyState === WebSocket.OPEN) {
          try {
            entry.socket.ping();
          } catch {
            // ignore
          }
        }
      }
    }
    pruneInactiveRooms(now);
  }, HEARTBEAT_INTERVAL_MS);
  heartbeatTimer.unref?.();

  httpServer.on('close', () => {
    clearInterval(heartbeatTimer);
  });

  function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  function broadcastToRoom(
    roomId: string,
    event: Record<string, unknown>,
    excludeClientId?: string
  ): void {
    const room = rooms.get(roomId);
    if (!room) return;
    room.lastActiveAt = Date.now();
    const encoded = JSON.stringify(event);
    for (const [cid, entry] of room.members.entries()) {
      if (excludeClientId && cid === excludeClientId) continue;
      if (entry.socket.readyState === WebSocket.OPEN) {
        entry.socket.send(encoded);
      }
    }
  }

  function serializeMembers(room: RoomState): CollabMember[] {
    return Array.from(room.members.values()).map((entry) => entry.member);
  }

  httpServer.on('upgrade', (req, socket, head) => {
    let reqUrl: URL;
    try {
      const safeHost =
        typeof req.headers.host === 'string' && /^[A-Za-z0-9.:\[\]-]+$/.test(req.headers.host)
          ? req.headers.host
          : 'localhost';
      reqUrl = new URL(req.url || '/', `http://${safeHost}`);
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    if (reqUrl.pathname !== '/ws/collab') {
      return;
    }

    if (!isSameOriginUpgrade(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const roomId = reqUrl.searchParams.get('room') || '';
    if (!ROOM_ID_RE.test(roomId)) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    const existingRoom = rooms.get(roomId);
    if (existingRoom && existingRoom.members.size >= MAX_MEMBERS_PER_ROOM) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    const displayName =
      sanitizeWsText(reqUrl.searchParams.get('name'), 48) || 'Studio Collaborator';

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, { roomId, displayName });
    });
  });

  wss.on(
    'connection',
    (
      ws: WebSocket,
      _req: http.IncomingMessage,
      meta: { roomId: string; displayName: string }
    ) => {
      const room = getOrCreateRoom(meta.roomId);
      if (!room || room.members.size >= MAX_MEMBERS_PER_ROOM) {
        ws.close(1013, 'Collaboration room capacity reached.');
        return;
      }
      const clientId = `u-${crypto.randomBytes(5).toString('hex')}`;
      const color = MEMBER_COLORS[room.members.size % MEMBER_COLORS.length];
      const member: CollabMember = {
        clientId,
        displayName: meta.displayName,
        color,
        playheadSec: 0,
        cursorXPct: 0,
        activeSection: 'timeline',
        joinedAt: Date.now(),
      };

      const memberEntry = { socket: ws, member, isAlive: true };
      room.members.set(clientId, memberEntry);
      ws.on('pong', () => {
        memberEntry.isAlive = true;
      });

      // Initial server-authoritative state sync
      sendJson(ws, {
        type: 'room:init',
        roomId: room.roomId,
        selfClientId: clientId,
        members: serializeMembers(room),
        notes: room.notes,
        approvals: room.approvals,
        timeline: room.timeline,
        playback: room.playback,
      });

      broadcastToRoom(
        room.roomId,
        {
          type: 'presence:update',
          members: serializeMembers(room),
        },
        clientId
      );

      let msgWindowStart = Date.now();
      let msgCount = 0;

      ws.on('message', (rawData) => {
        const now = Date.now();
        if (now - msgWindowStart > 10_000) {
          msgWindowStart = now;
          msgCount = 0;
        }
        msgCount += 1;
        if (msgCount > 160) return;

        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(rawData)) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = typeof msg.type === 'string' ? msg.type : '';
        const isReviewBroadcastRoom = room.roomId.startsWith('review_');

        if (isReviewBroadcastRoom) {
          return;
        }

        if (type === 'cursor:move') {
          const playheadSec =
            typeof msg.playheadSec === 'number' && Number.isFinite(msg.playheadSec)
              ? Math.max(0, Number(msg.playheadSec.toFixed(2)))
              : member.playheadSec;
          const cursorXPct =
            typeof msg.cursorXPct === 'number' && Number.isFinite(msg.cursorXPct)
              ? Math.max(0, Math.min(100, Number(msg.cursorXPct.toFixed(1))))
              : member.cursorXPct;
          const selectedClipId = sanitizeWsText(msg.selectedClipId, 80) || undefined;
          const activeSection = sanitizeWsText(msg.activeSection, 32) || member.activeSection;
          member.playheadSec = playheadSec;
          member.cursorXPct = cursorXPct;
          member.selectedClipId = selectedClipId;
          member.activeSection = activeSection;
          broadcastToRoom(
            room.roomId,
            {
              type: 'cursor:moved',
              clientId,
              displayName: member.displayName,
              color: member.color,
              playheadSec,
              cursorXPct,
              selectedClipId,
              activeSection,
            },
            clientId
          );
          return;
        }

        if (type === 'playback:sync') {
          const playheadSec =
            typeof msg.playheadSec === 'number' && Number.isFinite(msg.playheadSec)
              ? Math.max(0, Number(msg.playheadSec.toFixed(2)))
              : member.playheadSec;
          const playbackRate =
            typeof msg.playbackRate === 'number' && Number.isFinite(msg.playbackRate)
              ? Math.max(0.25, Math.min(2, Number(msg.playbackRate.toFixed(2))))
              : 1;
          const isPlaying = Boolean(msg.isPlaying);
          member.playheadSec = playheadSec;
          room.playback = {
            isPlaying,
            playheadSec,
            playbackRate,
            leaderClientId: clientId,
            leaderName: member.displayName,
            updatedAt: Date.now(),
          };
          broadcastToRoom(room.roomId, {
            type: 'playback:synced',
            playback: room.playback,
          });
          return;
        }

        if (type === 'approval:set') {
          const statusRaw = msg.status === 'approved' ? 'approved' : msg.status === 'changes-requested' ? 'changes-requested' : null;
          if (!statusRaw) return;
          const approvalId =
            sanitizeWsText(msg.id, 64) || `appr-${crypto.randomBytes(5).toString('hex')}`;
          const timecodeSec =
            typeof msg.timecodeSec === 'number' && Number.isFinite(msg.timecodeSec)
              ? Math.max(0, Number(msg.timecodeSec.toFixed(2)))
              : member.playheadSec;
          const summary =
            sanitizeWsText(msg.summary, 200) ||
            (statusRaw === 'approved' ? 'Approved this cut section.' : 'Changes requested here.');
          const entry: CollabTimecodedApproval = {
            id: approvalId,
            timecodeSec,
            status: statusRaw,
            authorClientId: clientId,
            authorName: member.displayName,
            authorColor: member.color,
            summary,
            updatedAt: Date.now(),
          };
          const existingIdx = room.approvals.findIndex((a) => a.id === approvalId);
          if (existingIdx >= 0) {
            room.approvals[existingIdx] = entry;
          } else {
            room.approvals.push(entry);
            if (room.approvals.length > 100) room.approvals.shift();
          }
          broadcastToRoom(room.roomId, {
            type: 'approval:updated',
            approval: entry,
          });
          return;
        }

        if (type === 'note:create') {
          const text = sanitizeWsText(msg.text, 400);
          if (!text) return;
          const noteId = sanitizeWsText(msg.id, 64) || `note-${crypto.randomBytes(5).toString('hex')}`;
          if (room.notes.some((n) => n.id === noteId)) return;
          const timecodeSec =
            typeof msg.timecodeSec === 'number' && Number.isFinite(msg.timecodeSec)
              ? Math.max(0, Number(msg.timecodeSec.toFixed(2)))
              : 0;
          const note: CollabNote = {
            id: noteId,
            authorClientId: clientId,
            authorName: member.displayName,
            authorColor: member.color,
            timecodeSec,
            text,
            resolved: false,
            createdAt: Date.now(),
          };
          room.notes.push(note);
          if (room.notes.length > 200) {
            room.notes.shift();
          }
          broadcastToRoom(room.roomId, {
            type: 'note:created',
            note,
          });
          return;
        }

        if (type === 'note:resolve') {
          const noteId = sanitizeWsText(msg.id, 64);
          const target = room.notes.find((n) => n.id === noteId);
          if (!target) return;
          target.resolved = Boolean(msg.resolved);
          broadcastToRoom(room.roomId, {
            type: 'note:updated',
            note: target,
          });
          return;
        }

        if (type === 'note:delete') {
          const noteId = sanitizeWsText(msg.id, 64);
          const idx = room.notes.findIndex((n) => n.id === noteId);
          if (idx === -1) return;
          const existingNote = room.notes[idx];
          if (existingNote.authorClientId && existingNote.authorClientId !== clientId) {
            return;
          }
          room.notes.splice(idx, 1);
          broadcastToRoom(room.roomId, {
            type: 'note:deleted',
            id: noteId,
          });
          return;
        }

        if (type === 'timeline:sync' || type === 'timeline:patch') {
          const opId = sanitizeWsText(msg.opId, 64) || undefined;
          if (opId && room.appliedOpIds.has(opId)) {
            return;
          }
          if (opId) {
            room.appliedOpIds.add(opId);
            if (room.appliedOpIds.size > 500) {
              const oldest = room.appliedOpIds.values().next().value;
              if (oldest) room.appliedOpIds.delete(oldest);
            }
          }
          const clipCount =
            typeof msg.clipCount === 'number' && Number.isFinite(msg.clipCount)
              ? Math.max(0, Math.min(500, Math.round(msg.clipCount)))
              : 0;
          const totalDurationSec =
            typeof msg.totalDurationSec === 'number' && Number.isFinite(msg.totalDurationSec)
              ? Math.max(0, Number(msg.totalDurationSec.toFixed(2)))
              : 0;
          const aspectRatio = sanitizeWsText(msg.aspectRatio, 16) || '16:9';
          const summary = sanitizeWsText(msg.summary, 160) || undefined;
          const clipOrder = Array.isArray(msg.clipOrder)
            ? msg.clipOrder
                .slice(0, 120)
                .map((id) => sanitizeWsText(id, 80))
                .filter(Boolean)
            : undefined;
          const nextRevision = (room.timeline?.revision ?? 0) + 1;
          room.timeline = {
            revision: nextRevision,
            opId,
            summary,
            updatedBy: member.displayName,
            updatedAt: Date.now(),
            clipCount,
            totalDurationSec,
            aspectRatio,
            clipOrder,
          };
          broadcastToRoom(room.roomId, {
            type: type === 'timeline:patch' ? 'timeline:patched' : 'timeline:synced',
            timeline: room.timeline,
          });
        }
      });

      ws.on('close', () => {
        room.members.delete(clientId);
        room.lastActiveAt = Date.now();
        broadcastToRoom(room.roomId, {
          type: 'presence:update',
          members: serializeMembers(room),
        });
        if (room.members.size === 0 && room.notes.length === 0 && room.approvals.length === 0) {
          rooms.delete(room.roomId);
        }
      });
    }
  );

  return {
    broadcastToRoom: (roomId, event) => broadcastToRoom(roomId, event),
    getRoomMemberCount: (roomId) => rooms.get(roomId)?.members.size ?? 0,
    getActiveRoomCount: () => rooms.size,
  };
}
