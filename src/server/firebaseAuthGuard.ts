import crypto from 'node:crypto';
import type { Request } from 'express';

const GOOGLE_X509_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface VerifiedFirebaseUser {
  uid: string;
  email: string | null;
  name: string | null;
  authMode: 'verified-uid';
}

export interface RequestIdentity {
  key: string;
  uid: string | null;
  email: string | null;
  authMode: 'verified-uid' | 'same-origin';
}

interface CertCache {
  certs: Record<string, string>;
  expiresAt: number;
}

let certCache: CertCache | null = null;

export interface ParsedJwt {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signature: Buffer;
}

function decodeBase64Url(segment: string): Buffer {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

export function parseJwtParts(token: string): ParsedJwt | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3) return null;
  const [rawHeader, rawPayload, rawSig] = parts;
  if (!rawHeader || !rawPayload || !rawSig) return null;
  try {
    const header = JSON.parse(decodeBase64Url(rawHeader).toString('utf8')) as Record<
      string,
      unknown
    >;
    const payload = JSON.parse(decodeBase64Url(rawPayload).toString('utf8')) as Record<
      string,
      unknown
    >;
    const signature = decodeBase64Url(rawSig);
    return {
      header,
      payload,
      signingInput: `${rawHeader}.${rawPayload}`,
      signature,
    };
  } catch {
    return null;
  }
}

export function validateFirebaseClaims(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  projectId: string,
  nowSec = Math.floor(Date.now() / 1000)
): { valid: true; uid: string; email: string | null; name: string | null } | { valid: false; reason: string } {
  if (header.alg !== 'RS256') {
    return { valid: false, reason: 'Unsupported JWT algorithm.' };
  }
  if (typeof header.kid !== 'string' || !header.kid.trim()) {
    return { valid: false, reason: 'Missing JWT key ID.' };
  }
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId) {
    return { valid: false, reason: 'JWT audience does not match project.' };
  }
  if (payload.iss !== expectedIssuer) {
    return { valid: false, reason: 'JWT issuer does not match project.' };
  }
  if (typeof payload.sub !== 'string' || !payload.sub.trim() || payload.sub.length > 128) {
    return { valid: false, reason: 'JWT subject (uid) is missing or invalid.' };
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    return { valid: false, reason: 'Firebase ID token has expired.' };
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    return { valid: false, reason: 'Firebase ID token issue time is invalid.' };
  }
  return {
    valid: true,
    uid: payload.sub.trim(),
    email: typeof payload.email === 'string' ? payload.email : null,
    name: typeof payload.name === 'string' ? payload.name : null,
  };
}

async function fetchGooglePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && certCache && now < certCache.expiresAt) {
    return certCache.certs;
  }

  const res = await fetch(GOOGLE_X509_CERTS_URL);
  if (!res.ok) {
    if (certCache) return certCache.certs;
    throw new Error(`Failed to fetch Firebase public keys (${res.status})`);
  }

  const certs = (await res.json()) as Record<string, string>;
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  certCache = {
    certs,
    expiresAt: now + maxAgeSec * 1000,
  };
  return certs;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<VerifiedFirebaseUser | null> {
  const parsed = parseJwtParts(token);
  if (!parsed) return null;

  const claimsCheck = validateFirebaseClaims(parsed.header, parsed.payload, projectId);
  if (!claimsCheck.valid) return null;

  const kid = String(parsed.header.kid);
  let certs = await fetchGooglePublicCerts(false);
  let pem = certs[kid];
  if (!pem) {
    certs = await fetchGooglePublicCerts(true);
    pem = certs[kid];
  }
  if (!pem) return null;

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(parsed.signingInput);
    verifier.end();
    const isValidSig = verifier.verify(pem, parsed.signature);
    if (!isValidSig) return null;

    return {
      uid: claimsCheck.uid,
      email: claimsCheck.email,
      name: claimsCheck.name,
      authMode: 'verified-uid',
    };
  } catch {
    return null;
  }
}

export async function resolveRequestIdentity(
  req: Request,
  projectId: string | null
): Promise<
  | { ok: true; identity: RequestIdentity }
  | { ok: false; status: number; error: string }
> {
  const authHeader = req.headers.authorization;
  const requireStrictAuth = process.env.REQUIRE_FIREBASE_AUTH === 'true';

  if (typeof authHeader === 'string' && authHeader.trim()) {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1]) {
      return {
        ok: false,
        status: 401,
        error: 'Malformed Authorization header. Expected Bearer <token>.',
      };
    }
    if (!projectId) {
      return {
        ok: false,
        status: 503,
        error: 'Firebase project configuration is unavailable on the server.',
      };
    }
    try {
      const verified = await verifyFirebaseIdToken(match[1].trim(), projectId);
      if (!verified) {
        return {
          ok: false,
          status: 401,
          error: 'Invalid or expired Firebase authentication token. Please sign in again.',
        };
      }
      return {
        ok: true,
        identity: {
          key: `user:${verified.uid}`,
          uid: verified.uid,
          email: verified.email,
          authMode: 'verified-uid',
        },
      };
    } catch {
      return {
        ok: false,
        status: 503,
        error: 'Unable to verify authentication token at this time. Please retry.',
      };
    }
  }

  if (requireStrictAuth) {
    return {
      ok: false,
      status: 401,
      error: 'Authentication required. Sign in with Google to use AI studio services.',
    };
  }

  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  return {
    ok: true,
    identity: {
      key: `ip:${clientIp}`,
      uid: null,
      email: null,
      authMode: 'same-origin',
    },
  };
}
