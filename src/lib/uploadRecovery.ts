export interface PendingUploadSession {
  id: string;
  fingerprint: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  targetFolderId: string;
  targetFolderName: string;
  sessionUri: string;
  bytesUploaded: number;
  updatedAt: number;
}

const MAX_UPLOAD_SESSIONS = 15;

function getStorageKey(userKey: string): string {
  return `drivecut_resumable_sessions_v1_${userKey || 'default'}`;
}

function getStorage(): Storage | undefined {
  return typeof globalThis !== 'undefined' && 'localStorage' in globalThis
    ? globalThis.localStorage
    : undefined;
}

export function buildUploadFingerprint(file: {
  name: string;
  size: number;
  lastModified?: number;
}): string {
  return `${file.name}::${file.size}::${file.lastModified ?? 0}`;
}

export function loadPendingUploadSessions(
  userKey: string
): PendingUploadSession[] {
  try {
    const raw = getStorage()?.getItem(getStorageKey(userKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (s): s is PendingUploadSession =>
          Boolean(s) &&
          typeof s === 'object' &&
          typeof s.id === 'string' &&
          typeof s.fingerprint === 'string' &&
          typeof s.fileName === 'string' &&
          typeof s.fileSize === 'number' &&
          typeof s.sessionUri === 'string' &&
          s.sessionUri.length > 0
      )
      .slice(0, MAX_UPLOAD_SESSIONS);
  } catch {
    return [];
  }
}

export function savePendingUploadSessions(
  userKey: string,
  sessions: PendingUploadSession[]
): void {
  try {
    getStorage()?.setItem(
      getStorageKey(userKey),
      JSON.stringify(sessions.slice(0, MAX_UPLOAD_SESSIONS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function upsertPendingUploadSession(
  userKey: string,
  session: Omit<PendingUploadSession, 'updatedAt'>
): PendingUploadSession[] {
  const existing = loadPendingUploadSessions(userKey);
  const nextItem: PendingUploadSession = {
    ...session,
    updatedAt: Date.now(),
  };
  const filtered = existing.filter(
    (s) => s.fingerprint !== session.fingerprint && s.id !== session.id
  );
  const next = [nextItem, ...filtered].slice(0, MAX_UPLOAD_SESSIONS);
  savePendingUploadSessions(userKey, next);
  return next;
}

export function removePendingUploadSession(
  userKey: string,
  fingerprintOrId: string
): PendingUploadSession[] {
  const existing = loadPendingUploadSessions(userKey);
  const next = existing.filter(
    (s) => s.fingerprint !== fingerprintOrId && s.id !== fingerprintOrId
  );
  savePendingUploadSessions(userKey, next);
  return next;
}

export function findMatchingUploadSession(
  userKey: string,
  file: { name: string; size: number; lastModified?: number }
): PendingUploadSession | null {
  const fingerprint = buildUploadFingerprint(file);
  const sessions = loadPendingUploadSessions(userKey);
  return (
    sessions.find(
      (s) =>
        s.fingerprint === fingerprint ||
        (s.fileName === file.name && s.fileSize === file.size)
    ) || null
  );
}
