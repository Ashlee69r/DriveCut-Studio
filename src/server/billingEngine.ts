import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CloudPersistenceAdapter } from './cloudPersistenceAdapter';

export type SubscriptionPlanId = 'free' | 'pro' | 'agency';
export type BillingCycle = 'monthly' | 'annual';

export interface UserEntitlement {
  userKey: string;
  email: string;
  plan: SubscriptionPlanId;
  billingCycle: BillingCycle;
  seats: number;
  status: 'active' | 'trialing' | 'past_due' | 'canceled';
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  updatedAt: number;
  expiresAt: number;
  licenseKey?: string;
}

export interface DesktopLicensePayload {
  v: 1;
  plan: 'pro' | 'agency';
  email: string;
  seats: number;
  issuedAt: number;
  expiresAt: number;
  keyId: string;
  preview?: boolean;
}

export interface LicenseVerificationResult {
  valid: boolean;
  reason?: string;
  payload?: DesktopLicensePayload;
}

export interface StripeCheckoutConfig {
  secretKey: string | null;
  webhookSecret: string | null;
  priceIds: Record<'pro' | 'agency', Record<BillingCycle, string | null>>;
}

export function getStripeCheckoutConfig(): StripeCheckoutConfig {
  const clean = (val: string | undefined): string | null => {
    const trimmed = val?.trim();
    if (!trimmed || trimmed.startsWith('MY_STRIPE_')) return null;
    return trimmed;
  };
  return {
    secretKey: clean(process.env.STRIPE_SECRET_KEY),
    webhookSecret: clean(process.env.STRIPE_WEBHOOK_SECRET),
    priceIds: {
      pro: {
        monthly: clean(process.env.STRIPE_PRICE_PRO_MONTHLY),
        annual: clean(process.env.STRIPE_PRICE_PRO_ANNUAL),
      },
      agency: {
        monthly: clean(process.env.STRIPE_PRICE_AGENCY_MONTHLY),
        annual: clean(process.env.STRIPE_PRICE_AGENCY_ANNUAL),
      },
    },
  };
}

/**
 * Verifies a Stripe Webhook `Stripe-Signature` header (`t=<ts>,v1=<hex>`) using
 * constant-time HMAC-SHA256 comparison and replay-window validation.
 */
export function verifyStripeWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | undefined,
  webhookSecret: string,
  toleranceSec = 300,
  nowSec = Math.floor(Date.now() / 1000)
): { valid: boolean; reason?: string } {
  if (!signatureHeader || !webhookSecret) {
    return { valid: false, reason: 'Missing Stripe signature header or webhook secret.' };
  }

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of signatureHeader.split(',')) {
    const [k, v] = part.trim().split('=');
    if (k === 't' && v) {
      const parsed = Number(v);
      if (Number.isFinite(parsed)) timestamp = parsed;
    } else if (k === 'v1' && v && /^[0-9a-fA-F]{64}$/.test(v)) {
      signatures.push(v.toLowerCase());
    }
  }

  if (timestamp === null || signatures.length === 0) {
    return { valid: false, reason: 'Malformed Stripe-Signature header.' };
  }
  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window.' };
  }

  const bodyStr = typeof rawBody === 'string' ? rawBody : rawBody.toString('utf8');
  const expectedHex = crypto
    .createHmac('sha256', webhookSecret)
    .update(`${timestamp}.${bodyStr}`, 'utf8')
    .digest('hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');

  for (const sig of signatures) {
    const sigBuf = Buffer.from(sig, 'hex');
    if (sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'Stripe webhook signature mismatch.' };
}

/**
 * Creates a real Stripe Checkout Session via the Stripe REST API (strictly server-side).
 */
export async function createStripeCheckoutSession(params: {
  secretKey: string;
  priceId: string;
  plan: 'pro' | 'agency';
  billingCycle: BillingCycle;
  seats: number;
  customerEmail?: string;
  userUid: string;
  successUrl: string;
  cancelUrl: string;
  fetchImpl?: typeof fetch;
}): Promise<{ id: string; url: string }> {
  const form = new URLSearchParams();
  form.set('mode', 'subscription');
  form.set('line_items[0][price]', params.priceId);
  form.set('line_items[0][quantity]', String(Math.max(1, Math.min(250, Math.round(params.seats)))));
  form.set('success_url', params.successUrl);
  form.set('cancel_url', params.cancelUrl);
  form.set('client_reference_id', params.userUid);
  form.set('metadata[plan]', params.plan);
  form.set('metadata[billingCycle]', params.billingCycle);
  form.set('metadata[seats]', String(params.seats));
  if (params.customerEmail) {
    form.set('customer_email', params.customerEmail);
  }

  const doFetch = params.fetchImpl ?? globalThis.fetch;
  const res = await doFetch('https://api.stripe.com/v1/checkout/sessions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });

  const data = (await res.json()) as {
    id?: string;
    url?: string;
    error?: { message?: string };
  };

  if (!res.ok || !data.id || !data.url) {
    throw new Error(data.error?.message || `Stripe checkout failed (HTTP ${res.status}).`);
  }

  return { id: data.id, url: data.url };
}

// ---------------------------------------------------------------------------
// Offline-Verifiable Ed25519 Desktop License Keys
// ---------------------------------------------------------------------------

export interface LicenseKeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
  fingerprint: string;
}

let cachedServerKeyPair: LicenseKeyPair | null = null;

export function getOrCreateLicenseKeyPair(): LicenseKeyPair {
  if (cachedServerKeyPair) return cachedServerKeyPair;

  const envPrivate = process.env.LICENSE_SIGNING_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  if (envPrivate && envPrivate.includes('BEGIN PRIVATE KEY')) {
    const privObj = crypto.createPrivateKey(envPrivate);
    const pubPem = crypto
      .createPublicKey(privObj)
      .export({ type: 'spki', format: 'pem' })
      .toString();
    const fingerprint = crypto
      .createHash('sha256')
      .update(pubPem)
      .digest('hex')
      .slice(0, 16);
    cachedServerKeyPair = {
      privateKeyPem: envPrivate,
      publicKeyPem: pubPem,
      fingerprint,
    };
    return cachedServerKeyPair;
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  const fingerprint = crypto
    .createHash('sha256')
    .update(publicKey)
    .digest('hex')
    .slice(0, 16);
  cachedServerKeyPair = {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    fingerprint,
  };
  return cachedServerKeyPair;
}

export function signDesktopLicenseKey(
  payload: DesktopLicensePayload,
  privateKeyPem: string
): string {
  const payloadStr = JSON.stringify(payload);
  const payloadB64 = Buffer.from(payloadStr, 'utf8').toString('base64url');
  const sigBuf = crypto.sign(null, Buffer.from(`DCUT-V1.${payloadB64}`, 'utf8'), privateKeyPem);
  const sigB64 = sigBuf.toString('base64url');
  return `DCUT-V1.${payloadB64}.${sigB64}`;
}

export function verifyDesktopLicenseKey(
  licenseKey: string,
  publicKeyPem: string,
  nowMs = Date.now()
): LicenseVerificationResult {
  if (typeof licenseKey !== 'string') {
    return { valid: false, reason: 'License key must be a string.' };
  }
  const trimmed = licenseKey.trim();
  if (trimmed.length < 32 || trimmed.length > 2048) {
    return { valid: false, reason: 'Invalid license key length.' };
  }

  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== 'DCUT-V1') {
    return { valid: false, reason: 'Unrecognized license key format (expected DCUT-V1).' };
  }

  const [, payloadB64, sigB64] = parts;
  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    return { valid: false, reason: 'Malformed license key encoding.' };
  }

  let signatureValid = false;
  try {
    signatureValid = crypto.verify(
      null,
      Buffer.from(`DCUT-V1.${payloadB64}`, 'utf8'),
      publicKeyPem,
      Buffer.from(sigB64, 'base64url')
    );
  } catch {
    return { valid: false, reason: 'Cryptographic signature verification failed.' };
  }

  if (!signatureValid) {
    return { valid: false, reason: 'License key signature is invalid.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'Corrupted license payload.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, reason: 'Invalid license payload object.' };
  }

  const record = parsed as Partial<DesktopLicensePayload>;
  if (
    record.v !== 1 ||
    (record.plan !== 'pro' && record.plan !== 'agency') ||
    typeof record.email !== 'string' ||
    typeof record.seats !== 'number' ||
    typeof record.issuedAt !== 'number' ||
    typeof record.expiresAt !== 'number' ||
    typeof record.keyId !== 'string'
  ) {
    return { valid: false, reason: 'License payload missing required claims.' };
  }

  if (record.expiresAt <= nowMs) {
    return { valid: false, reason: 'License key has expired.', payload: record as DesktopLicensePayload };
  }

  return {
    valid: true,
    payload: record as DesktopLicensePayload,
  };
}

// ---------------------------------------------------------------------------
// Durable Billing Entitlement Store (Local Atomic JSON + Cloud Persistence Sync)
// ---------------------------------------------------------------------------

export class BillingEntitlementStore {
  private readonly storePath: string;
  private readonly entitlements = new Map<string, UserEntitlement>();
  private readonly cloudAdapter?: CloudPersistenceAdapter;

  constructor(dataDir: string, cloudAdapter?: CloudPersistenceAdapter) {
    const resolvedBase = path.resolve(dataDir);
    const candidate = path.resolve(resolvedBase, 'entitlements.json');
    if (!candidate.startsWith(resolvedBase + path.sep)) {
      throw new Error('Entitlement store path escapes data directory.');
    }
    this.storePath = candidate;
    this.cloudAdapter = cloudAdapter;
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.storePath)) return;
      const list = JSON.parse(fs.readFileSync(this.storePath, 'utf8')) as UserEntitlement[];
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (item && typeof item.userKey === 'string') {
          this.entitlements.set(item.userKey, item);
        }
      }
    } catch {
      // Clean boot if missing or corrupt
    }
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(
        tmp,
        JSON.stringify(Array.from(this.entitlements.values()), null, 2),
        'utf8'
      );
      fs.renameSync(tmp, this.storePath);
    } catch {
      // Best-effort atomic persistence
    }
  }

  public get(userKey: string): UserEntitlement | null {
    return this.entitlements.get(userKey) ?? null;
  }

  public upsert(entitlement: UserEntitlement): UserEntitlement {
    this.entitlements.set(entitlement.userKey, entitlement);
    this.save();
    if (this.cloudAdapter?.getStatus().configured) {
      const safeId = entitlement.userKey.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96);
      void this.cloudAdapter.upsertDocument(
        'entitlements',
        safeId,
        entitlement as unknown as Record<string, unknown>
      );
    }
    return entitlement;
  }
}
