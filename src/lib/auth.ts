import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  inMemoryPersistence,
  setPersistence,
  signInWithPopup,
  GoogleAuthProvider,
  onAuthStateChanged,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  DRIVE_FULL_WORKSPACE_SCOPES,
  DriveAccessMode,
  getScopesForDriveAccessMode,
  loadDriveAccessMode,
  saveDriveAccessMode,
} from './driveAccessMode';

export const DRIVE_SCOPES = [...DRIVE_FULL_WORKSPACE_SCOPES];
export const OAUTH_TOKEN_TTL_MS = 60 * 60 * 1000; // Standard Google OAuth 2.0 access token lifetime (~60 min)

export interface ConnectedDriveAccount {
  id: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  isPrimary: boolean;
  connectedAt: number;
  tokenRefreshedAt: number;
}

export function getAccountTokenRemainingMs(
  account: Pick<ConnectedDriveAccount, 'connectedAt' | 'tokenRefreshedAt'>,
  now = Date.now()
): number {
  const issuedAt = account.tokenRefreshedAt || account.connectedAt || now;
  return Math.max(0, issuedAt + OAUTH_TOKEN_TTL_MS - now);
}

interface StoredAccountSession {
  account: ConnectedDriveAccount;
  accessToken: string;
}

const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const SECONDARY_APP_NAME = 'drivecut-secondary-account-auth';

function getSecondaryAuth() {
  const existing = getApps().find((a: FirebaseApp) => a.name === SECONDARY_APP_NAME);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, SECONDARY_APP_NAME);
  return getAuth(secondaryApp);
}

function createDriveGoogleProvider(
  loginHint?: string,
  mode: DriveAccessMode = loadDriveAccessMode()
): GoogleAuthProvider {
  const p = new GoogleAuthProvider();
  for (const scope of getScopesForDriveAccessMode(mode)) {
    p.addScope(scope);
  }
  const params: Record<string, string> = {
    prompt: 'select_account',
    include_granted_scopes: 'false',
  };
  if (loginHint && loginHint.trim()) {
    params.login_hint = loginHint.trim();
  }
  p.setCustomParameters(params);
  return p;
}

function revokeGoogleAccessToken(token: string | null | undefined): void {
  if (!token || !token.trim() || import.meta.env.VITE_E2E_TEST === 'true') {
    return;
  }
  if (typeof fetch !== 'function') {
    return;
  }
  const body = new URLSearchParams({ token: token.trim() });
  void fetch('https://oauth2.googleapis.com/revoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    keepalive: true,
  }).catch(() => {
    // Best-effort revocation; local memory state is already cleared.
  });
}

let isSigningIn = false;
let isE2ESignedIn = false;
let activeDriveAccessMode: DriveAccessMode = loadDriveAccessMode();
// In-memory token caches only (never localStorage or sessionStorage)
let cachedAccessToken: string | null = null;
const connectedAccountsMap = new Map<string, StoredAccountSession>();

export const getActiveDriveAccessMode = (): DriveAccessMode => activeDriveAccessMode;

function normalizeAccountId(uid?: string | null, email?: string | null): string {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail) return cleanEmail;
  const cleanUid = (uid || '').trim();
  return cleanUid || 'primary-account';
}

function registerConnectedAccount(
  user: {
    uid?: string;
    email?: string | null;
    displayName?: string | null;
    photoURL?: string | null;
  },
  accessToken: string,
  isPrimary: boolean
): ConnectedDriveAccount {
  const id = normalizeAccountId(user.uid, user.email);
  const existing = connectedAccountsMap.get(id);
  const now = Date.now();
  const tokenChanged = !existing || existing.accessToken !== accessToken;
  const account: ConnectedDriveAccount = {
    id,
    email: user.email || id,
    displayName: user.displayName || user.email || 'Google Drive Account',
    photoURL: user.photoURL ?? null,
    isPrimary: isPrimary || Boolean(existing?.account.isPrimary),
    connectedAt: existing?.account.connectedAt ?? now,
    tokenRefreshedAt: tokenChanged ? now : existing.account.tokenRefreshedAt,
  };
  connectedAccountsMap.set(id, { account, accessToken });
  return account;
}

export const getConnectedAccounts = (): ConnectedDriveAccount[] => {
  return Array.from(connectedAccountsMap.values())
    .map((entry) => entry.account)
    .sort((a, b) => {
      if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
      return a.connectedAt - b.connectedAt;
    });
};

export const getAccountAccessToken = (accountId: string): string | null => {
  const direct = connectedAccountsMap.get(accountId);
  if (direct) return direct.accessToken;
  const normalized = accountId.trim().toLowerCase();
  return connectedAccountsMap.get(normalized)?.accessToken ?? null;
};

export const disconnectAdditionalAccount = (accountId: string): boolean => {
  const entry = connectedAccountsMap.get(accountId);
  if (!entry || entry.account.isPrimary) return false;
  const tokenToRevoke = entry.accessToken;
  connectedAccountsMap.delete(accountId);
  revokeGoogleAccessToken(tokenToRevoke);
  return true;
};

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (isE2ESignedIn && import.meta.env.VITE_E2E_TEST === 'true') {
      return;
    }
    if (user) {
      if (cachedAccessToken) {
        registerConnectedAccount(user, cachedAccessToken, true);
        if (onAuthSuccess) onAuthSuccess(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        connectedAccountsMap.clear();
        if (onAuthFailure) onAuthFailure();
      }
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      connectedAccountsMap.clear();
      if (onAuthFailure) onAuthFailure();
    }
  });
};

interface E2EAuthSession {
  user: {
    uid: string;
    email: string;
    displayName: string;
    photoURL?: string | null;
  };
  accessToken: string;
}

declare global {
  interface Window {
    __DRIVECUT_E2E_AUTH__?: E2EAuthSession;
    __DRIVECUT_E2E_EXTRA_ACCOUNTS__?: E2EAuthSession[];
  }
}

export const googleSignIn = async (
  mode?: DriveAccessMode
): Promise<{ user: User; accessToken: string } | null> => {
  const selectedMode = mode ?? loadDriveAccessMode();
  saveDriveAccessMode(selectedMode);
  activeDriveAccessMode = selectedMode;

  if (
    import.meta.env.VITE_E2E_TEST === 'true' &&
    typeof window !== 'undefined' &&
    window.__DRIVECUT_E2E_AUTH__
  ) {
    const mockSession = window.__DRIVECUT_E2E_AUTH__;
    isE2ESignedIn = true;
    cachedAccessToken = mockSession.accessToken;
    registerConnectedAccount(mockSession.user, mockSession.accessToken, true);
    return {
      user: mockSession.user as unknown as User,
      accessToken: mockSession.accessToken,
    };
  }

  try {
    isSigningIn = true;
    const signInProvider = createDriveGoogleProvider(undefined, selectedMode);
    const result = await signInWithPopup(auth, signInProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to retrieve Google Drive access token from sign-in.');
    }
    cachedAccessToken = credential.accessToken;
    registerConnectedAccount(result.user, cachedAccessToken, true);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

/**
 * Connects an additional Google Drive account for cross-account / multi-account
 * Drive-to-Drive transfers without replacing the primary signed-in workspace user.
 * Access tokens are held strictly in memory and cleared on disconnect or logout.
 */
export const connectAdditionalGoogleAccount = async (): Promise<ConnectedDriveAccount> => {
  if (
    import.meta.env.VITE_E2E_TEST === 'true' &&
    typeof window !== 'undefined' &&
    Array.isArray(window.__DRIVECUT_E2E_EXTRA_ACCOUNTS__) &&
    window.__DRIVECUT_E2E_EXTRA_ACCOUNTS__.length > 0
  ) {
    const nextSession = window.__DRIVECUT_E2E_EXTRA_ACCOUNTS__.shift()!;
    return registerConnectedAccount(
      nextSession.user,
      nextSession.accessToken,
      false
    );
  }

  const secondaryAuth = getSecondaryAuth();
  await setPersistence(secondaryAuth, inMemoryPersistence).catch(() => {});
  const secondaryProvider = createDriveGoogleProvider();
  const result = await signInWithPopup(secondaryAuth, secondaryProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Failed to retrieve Google Drive access token for the additional account.');
  }

  const account = registerConnectedAccount(
    result.user,
    credential.accessToken,
    false
  );
  // Immediately clear Firebase secondary auth state; only our in-memory token map retains the session.
  await secondaryAuth.signOut().catch(() => {});
  return account;
};

/**
 * Refreshes the in-memory OAuth access token for a specific connected Google Drive account
 * (primary or linked) using `login_hint` so long transfer sessions can renew seamlessly.
 */
export const refreshGoogleAccountSession = async (
  accountId: string
): Promise<ConnectedDriveAccount> => {
  const existing = connectedAccountsMap.get(accountId);
  if (!existing) {
    throw new Error('Connected account not found. Please connect it again.');
  }

  if (import.meta.env.VITE_E2E_TEST === 'true') {
    const now = Date.now();
    const refreshed: ConnectedDriveAccount = {
      ...existing.account,
      tokenRefreshedAt: now,
    };
    const nextToken = `${existing.accessToken.split('#refreshed=')[0]}#refreshed=${now}`;
    connectedAccountsMap.set(accountId, {
      account: refreshed,
      accessToken: nextToken,
    });
    if (refreshed.isPrimary) {
      cachedAccessToken = nextToken;
    }
    return refreshed;
  }

  const refreshProvider = createDriveGoogleProvider(existing.account.email);

  if (existing.account.isPrimary) {
    try {
      isSigningIn = true;
      const result = await signInWithPopup(auth, refreshProvider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Failed to refresh primary Google Drive access token.');
      }
      cachedAccessToken = credential.accessToken;
      return registerConnectedAccount(result.user, credential.accessToken, true);
    } finally {
      isSigningIn = false;
    }
  }

  const secondaryAuth = getSecondaryAuth();
  await setPersistence(secondaryAuth, inMemoryPersistence).catch(() => {});
  const result = await signInWithPopup(secondaryAuth, refreshProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Failed to refresh Google Drive access token for this account.');
  }
  const refreshed = registerConnectedAccount(result.user, credential.accessToken, false);
  await secondaryAuth.signOut().catch(() => {});
  return refreshed;
};

export const YOUTUBE_UPLOAD_SCOPE = 'https://www.googleapis.com/auth/youtube.upload';
let cachedYouTubeUploadToken: string | null = null;

export const getCachedYouTubeUploadToken = (): string | null => cachedYouTubeUploadToken;

/**
 * Requests an on-demand Google OAuth 2.0 access token scoped specifically to
 * YouTube Studio video & caption uploads (`youtube.upload`). Held strictly in memory
 * and revoked on logout.
 */
export const requestYouTubeUploadAccessToken = async (
  loginHint?: string
): Promise<{ accessToken: string; email: string }> => {
  if (import.meta.env.VITE_E2E_TEST === 'true') {
    cachedYouTubeUploadToken = 'e2e-youtube-upload-token';
    return {
      accessToken: cachedYouTubeUploadToken,
      email: loginHint || 'creator@example.com',
    };
  }

  const secondaryAuth = getSecondaryAuth();
  await setPersistence(secondaryAuth, inMemoryPersistence).catch(() => {});
  const provider = new GoogleAuthProvider();
  provider.addScope(YOUTUBE_UPLOAD_SCOPE);
  const params: Record<string, string> = {
    prompt: 'select_account',
    include_granted_scopes: 'false',
  };
  if (loginHint && loginHint.trim()) {
    params.login_hint = loginHint.trim();
  }
  provider.setCustomParameters(params);

  const result = await signInWithPopup(secondaryAuth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Failed to retrieve YouTube upload OAuth access token.');
  }
  cachedYouTubeUploadToken = credential.accessToken;
  const email = result.user.email || loginHint || 'YouTube Creator';
  await secondaryAuth.signOut().catch(() => {});
  return { accessToken: cachedYouTubeUploadToken, email };
};

export const getAccessToken = async (): Promise<string | null> => {
  return cachedAccessToken;
};

export const getFirebaseIdToken = async (): Promise<string | null> => {
  if (isE2ESignedIn && import.meta.env.VITE_E2E_TEST === 'true') {
    return null;
  }
  const currentUser = auth.currentUser;
  if (!currentUser) return null;
  try {
    return await currentUser.getIdToken();
  } catch {
    return null;
  }
};

export const getAuthHeaders = async (): Promise<Record<string, string>> => {
  const idToken = await getFirebaseIdToken();
  return idToken ? { Authorization: `Bearer ${idToken}` } : {};
};

export const clearAccessToken = () => {
  cachedAccessToken = null;
  cachedYouTubeUploadToken = null;
  connectedAccountsMap.clear();
};

export const logout = async () => {
  isE2ESignedIn = false;
  const tokensToRevoke = new Set<string>();
  if (cachedAccessToken) {
    tokensToRevoke.add(cachedAccessToken);
  }
  if (cachedYouTubeUploadToken) {
    tokensToRevoke.add(cachedYouTubeUploadToken);
  }
  for (const entry of connectedAccountsMap.values()) {
    if (entry.accessToken) {
      tokensToRevoke.add(entry.accessToken);
    }
  }
  connectedAccountsMap.clear();
  cachedAccessToken = null;
  cachedYouTubeUploadToken = null;
  if (
    import.meta.env.VITE_E2E_TEST === 'true' &&
    typeof window !== 'undefined' &&
    window.__DRIVECUT_E2E_AUTH__
  ) {
    return;
  }
  for (const token of tokensToRevoke) {
    revokeGoogleAccessToken(token);
  }
  await auth.signOut();
};
