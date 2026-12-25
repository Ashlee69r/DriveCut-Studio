import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { resolveRequestIdentity, type RequestIdentity } from './src/server/firebaseAuthGuard';
import { DurableRateLimiter } from './src/server/durableRateLimiter';
import { ReviewStore } from './src/server/reviewStore';
import { attachCollabWebSocketServer, type CollabSocketHub } from './src/server/collabSocketServer';
import { CloudPersistenceAdapter } from './src/server/cloudPersistenceAdapter';
import {
  BillingEntitlementStore,
  createStripeCheckoutSession,
  getOrCreateLicenseKeyPair,
  getStripeCheckoutConfig,
  signDesktopLicenseKey,
  verifyDesktopLicenseKey,
  verifyStripeWebhookSignature,
} from './src/server/billingEngine';

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const GEMINI_MODEL = 'gemini-4-hydrogen';
const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';

function loadFirebaseProjectId(): string | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: unknown };
    return typeof parsed.projectId === 'string' && parsed.projectId.trim()
      ? parsed.projectId.trim()
      : null;
  } catch {
    return null;
  }
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();
const DATA_DIR = path.resolve(process.cwd(), '.drivecut-data');
const cloudPersistence = new CloudPersistenceAdapter({
  projectId: process.env.FIRESTORE_PROJECT_ID || FIREBASE_PROJECT_ID,
});
const geminiRateLimiter = new DurableRateLimiter({
  dataDir: DATA_DIR,
  fileName: 'gemini-rate-limits.json',
  windowMs: 60_000,
  authenticatedMax: 60,
  anonymousMax: 35,
  cloudAdapter: cloudPersistence,
});
const reviewRateLimiter = new DurableRateLimiter({
  dataDir: DATA_DIR,
  fileName: 'review-rate-limits.json',
  windowMs: 60_000,
  authenticatedMax: 60,
  anonymousMax: 30,
  cloudAdapter: cloudPersistence,
});
const reviewStore = new ReviewStore(DATA_DIR, cloudPersistence);
const billingStore = new BillingEntitlementStore(DATA_DIR, cloudPersistence);
const licenseKeyPair = getOrCreateLicenseKeyPair();
let collabHub: CollabSocketHub | null = null;

const ALLOWED_MEDIA_KINDS = new Set(['video', 'image', 'audio']);
const ALLOWED_INLINE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/ogg',
  'audio/webm',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'video/mp4',
  'video/webm',
]);

const MAX_INLINE_BASE64_CHARS = 6 * 1024 * 1024; // ~4.5 MB decoded media sample
const MAX_EXISTING_LABELS = 40;

type AuthedRequest = Request & { requestIdentity?: RequestIdentity };

function applyLimiter(
  limiter: DurableRateLimiter,
  req: AuthedRequest,
  res: Response,
  errorMessage: string
): boolean {
  const identity = req.requestIdentity;
  const key = identity?.key ?? `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
  const isAuthenticated = Boolean(identity?.uid);
  const decision = limiter.consume(key, isAuthenticated);
  res.setHeader('X-RateLimit-Limit', String(decision.limit));
  res.setHeader('X-RateLimit-Remaining', String(decision.remaining));
  res.setHeader('X-RateLimit-Reset', String(Math.ceil(decision.resetAt / 1000)));
  res.setHeader('X-RateLimit-Scope', decision.scope);
  if (!decision.allowed) {
    res.status(429).json({ error: errorMessage });
    return true;
  }
  return false;
}

function applyRateLimit(
  req: AuthedRequest,
  res: Response,
  errorMessage: string
): boolean {
  return applyLimiter(geminiRateLimiter, req, res, errorMessage);
}

function applyReviewRateLimit(req: AuthedRequest, res: Response): boolean {
  return applyLimiter(
    reviewRateLimiter,
    req,
    res,
    'Too many review link updates. Please wait a moment and try again.'
  );
}

function getConfiguredApiKey(): string | null {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') return null;
  return raw;
}

function sanitizeText(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function sanitizeStringList(
  value: unknown,
  maxItems: number,
  maxItemLength: number,
  lowercase = false
): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    const cleaned = sanitizeText(entry, maxItemLength).replace(/^#+/, '').trim();
    if (!cleaned) continue;
    const normalized = lowercase ? cleaned.toLowerCase() : cleaned;
    const dedupeKey = normalized.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(normalized);
    if (result.length >= maxItems) break;
  }
  return result;
}

function isValidBase64(value: string): boolean {
  if (!value || value.length > MAX_INLINE_BASE64_CHARS) return false;
  return /^[A-Za-z0-9+/=\s]+$/.test(value);
}

function extractErrorStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const record = err as Record<string, unknown>;
  if (typeof record.status === 'number') return record.status;
  if (typeof record.code === 'number') return record.code;
  const msg = typeof record.message === 'string' ? record.message : '';
  const match = msg.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : null;
}

function isRetryableStatus(status: number | null): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

let cachedGeminiClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(apiKey: string): GoogleGenAI {
  if (cachedGeminiClient && cachedGeminiClient.apiKey === apiKey) {
    return cachedGeminiClient.client;
  }
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  cachedGeminiClient = { apiKey, client };
  return client;
}

async function withGeminiRetry<T>(operation: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      lastError = err;
      const status = extractErrorStatus(err);
      if (attempt < maxAttempts && isRetryableStatus(status)) {
        await sleep(350 * Math.pow(2, attempt - 1));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function generateMediaAnalysisWithRetry(
  ai: GoogleGenAI,
  parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>
) {
  const maxAttempts = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction:
            'You are a media asset librarian for a cloud video studio. Analyze the provided media content and metadata to produce concise, accurate, searchable tags, organizational labels, a one-sentence description, category, and tone/mood. Never invent unseen details; if only metadata is provided, base suggestions strictly on the filename, format, dimensions, and duration. Prefer matching existing workspace labels when clearly relevant, otherwise suggest short 1-3 word organizational labels.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: {
                type: Type.STRING,
                description:
                  'Concise one-sentence description of the media asset for quick browsing (max 140 characters).',
              },
              tags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  '4 to 7 short lowercase descriptive search tags (1 to 3 words each, no hash symbol).',
              },
              suggestedLabels: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description:
                  '1 to 3 concise Title Case workspace organization labels (prefer exact matches from existing workspace labels when applicable).',
              },
              category: {
                type: Type.STRING,
                description:
                  'Short asset category such as B-Roll, Interview, Product Shot, Brand Graphic, Screen Capture, Soundtrack, Voiceover, or Sound Effect.',
              },
              mood: {
                type: Type.STRING,
                description:
                  'Optional 1-2 word visual or audio mood/style such as Cinematic, Bright, Minimal, Energetic, Calm, or Editorial.',
              },
            },
            required: ['summary', 'tags', 'suggestedLabels', 'category'],
          },
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
        },
      });
    } catch (err) {
      lastError = err;
      const status = extractErrorStatus(err);
      if (attempt < maxAttempts && isRetryableStatus(status)) {
        await sleep(350 * Math.pow(2, attempt - 1));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((_req: Request, res: Response, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  res.setHeader(
    'Permissions-Policy',
    'camera=(self), microphone=(self), display-capture=(self), geolocation=()'
  );
  next();
});

const defaultJsonParser = express.json({ limit: '512kb' });
const mediaJsonParser = express.json({ limit: '8mb' });
const rawWebhookParser = express.raw({ type: 'application/json', limit: '512kb' });
const MEDIA_JSON_ROUTES = new Set([
  '/api/gemini/analyze-media',
  '/api/gemini/transcribe-words',
]);

app.use((req: Request, res: Response, next) => {
  if (req.path === '/api/billing/webhook') {
    rawWebhookParser(req, res, next);
    return;
  }
  if (MEDIA_JSON_ROUTES.has(req.path)) {
    mediaJsonParser(req, res, next);
    return;
  }
  defaultJsonParser(req, res, next);
});
app.use(
  (
    err: unknown,
    req: Request,
    res: Response,
    next: (e?: unknown) => void
  ) => {
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.parse.failed'
    ) {
      res.status(400).json({ error: 'Malformed JSON in request body.' });
      return;
    }
    if (
      err &&
      typeof err === 'object' &&
      'type' in err &&
      (err as { type?: string }).type === 'entity.too.large'
    ) {
      const limitLabel = MEDIA_JSON_ROUTES.has(req.path) ? '8 MB' : '512 KB';
      res.status(413).json({ error: `Request payload exceeds the ${limitLabel} limit.` });
      return;
    }
    next(err);
  }
);

app.use('/api', (_req: Request, res: Response, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

function isSameOriginApiRequest(req: Request): boolean {
  const secFetchSite = req.headers['sec-fetch-site'];
  if (typeof secFetchSite === 'string' && secFetchSite.toLowerCase() === 'cross-site') {
    return false;
  }

  const originHeader = req.headers.origin;
  if (!originHeader || typeof originHeader !== 'string') {
    return true;
  }

  try {
    const originHost = new URL(originHeader).host.toLowerCase();
    const forwardedHostRaw = req.headers['x-forwarded-host'];
    const forwardedHost =
      typeof forwardedHostRaw === 'string'
        ? forwardedHostRaw.split(',')[0].trim().toLowerCase()
        : '';
    const hostHeader =
      typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';

    if (forwardedHost && originHost === forwardedHost) {
      return true;
    }
    if (hostHeader && originHost === hostHeader) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

app.use('/api/gemini', async (req: AuthedRequest, res: Response, next) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({
      error: 'Cross-origin requests to AI endpoints are not permitted.',
    });
    return;
  }
  if (req.method === 'POST' && !req.is('application/json')) {
    res.status(415).json({
      error: 'Requests to AI endpoints must use Content-Type: application/json.',
    });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  next();
});

app.get('/api/health', (_req: Request, res: Response) => {
  const stripeCfg = getStripeCheckoutConfig();
  res.json({
    ok: true,
    version: '2.4.0',
    geminiConfigured: Boolean(getConfiguredApiKey()),
    firebaseAuthVerificationReady: Boolean(FIREBASE_PROJECT_ID),
    realtimeCollabEnabled: true,
    persistenceBackend: cloudPersistence.getStatus().backend,
    stripeBillingConfigured: Boolean(stripeCfg.secretKey),
  });
});

app.post('/api/gemini/thumbnail-hooks', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many thumbnail generation requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const projectTitle = sanitizeText(body.projectTitle, 120) || 'DriveCut Studio Video';
  const clipNames = sanitizeStringList(body.clipNames, 12, 80);
  const transcriptSnippet = sanitizeText(body.transcriptSnippet, 1800);

  try {
    const ai = getGeminiClient(apiKey);
    const interaction = await withGeminiRetry(() =>
      ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a YouTube & social video packaging strategist. Generate 3 crisp, high-CTR thumbnail text overlay options. Keep headlines 3-6 punchy words, kickers 1-3 words, subtitles under 45 chars, and choose the best layout from bold-left, bottom-banner, split-accent, or minimal-editorial.',
        input: [
          `Project Title: ${projectTitle}`,
          clipNames.length > 0 ? `Timeline Clips: ${clipNames.join(', ')}` : '',
          transcriptSnippet ? `Transcript Context: ${transcriptSnippet}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              hooks: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    headline: { type: 'string' },
                    subtitle: { type: 'string' },
                    kicker: { type: 'string' },
                    recommendedLayout: { type: 'string' },
                    rationale: { type: 'string' },
                  },
                  required: ['headline', 'subtitle', 'kicker', 'recommendedLayout', 'rationale'],
                },
              },
            },
            required: ['hooks'],
          },
        },
      })
    );

    const rawText = interaction.output_text?.trim() || '{"hooks":[]}';
    const parsed = JSON.parse(rawText) as { hooks?: unknown[] };
    const allowedLayouts = new Set([
      'bold-left',
      'bottom-banner',
      'split-accent',
      'minimal-editorial',
    ]);
    const hooks = (Array.isArray(parsed.hooks) ? parsed.hooks : [])
      .slice(0, 3)
      .map((item) => {
        const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const rawLayout = sanitizeText(obj.recommendedLayout, 24);
        return {
          headline: sanitizeText(obj.headline, 70) || projectTitle,
          subtitle: sanitizeText(obj.subtitle, 80) || 'Watch the full breakdown',
          kicker: sanitizeText(obj.kicker, 32) || 'FEATURED',
          recommendedLayout: allowedLayouts.has(rawLayout) ? rawLayout : 'bold-left',
          rationale: sanitizeText(obj.rationale, 160),
        };
      });

    res.json({ hooks });
  } catch (err) {
    const status = extractErrorStatus(err) ?? 502;
    res.status(status >= 400 && status < 600 ? status : 502).json({
      error: err instanceof Error ? err.message : 'Thumbnail hook generation failed.',
    });
  }
});

app.post('/api/gemini/analyze-media', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many AI analysis requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable Gemini media analysis.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const fileId = sanitizeText(body.fileId, 160);
  const fileName = sanitizeText(body.fileName, 255);
  const mimeType = sanitizeText(body.mimeType, 128).toLowerCase();
  const mediaKind = sanitizeText(body.mediaKind, 16).toLowerCase();

  if (!fileId || !fileName) {
    res.status(400).json({ error: 'fileId and fileName are required.' });
    return;
  }

  if (!ALLOWED_MEDIA_KINDS.has(mediaKind)) {
    res.status(400).json({ error: 'mediaKind must be one of video, image, or audio.' });
    return;
  }

  if (mimeType && !/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType)) {
    res.status(400).json({ error: 'Invalid mimeType format.' });
    return;
  }

  const sizeBytes =
    typeof body.sizeBytes === 'number' && Number.isFinite(body.sizeBytes) && body.sizeBytes >= 0
      ? Math.round(body.sizeBytes)
      : undefined;
  const width =
    typeof body.width === 'number' && Number.isFinite(body.width) && body.width > 0
      ? Math.round(body.width)
      : undefined;
  const height =
    typeof body.height === 'number' && Number.isFinite(body.height) && body.height > 0
      ? Math.round(body.height)
      : undefined;
  const durationSec =
    typeof body.durationSec === 'number' &&
    Number.isFinite(body.durationSec) &&
    body.durationSec >= 0
      ? Number(body.durationSec.toFixed(1))
      : undefined;

  const existingLabels = sanitizeStringList(body.existingLabels, MAX_EXISTING_LABELS, 48, false);

  let validatedInlineData: { mimeType: string; data: string } | null = null;
  if (body.inlineData !== undefined && body.inlineData !== null) {
    if (typeof body.inlineData !== 'object') {
      res.status(400).json({ error: 'inlineData must be an object with mimeType and data.' });
      return;
    }
    const inlineObj = body.inlineData as Record<string, unknown>;
    const inlineMime = sanitizeText(inlineObj.mimeType, 64).toLowerCase();
    const inlineBase64 = typeof inlineObj.data === 'string' ? inlineObj.data.trim() : '';

    if (!ALLOWED_INLINE_MIME_TYPES.has(inlineMime)) {
      res.status(400).json({ error: `Unsupported inline media MIME type: ${inlineMime || 'empty'}` });
      return;
    }
    if (!isValidBase64(inlineBase64)) {
      res.status(400).json({
        error: 'inlineData.data must be valid base64 within the maximum allowed size.',
      });
      return;
    }
    const compactBase64 = inlineBase64.replace(/\s+/g, '');
    if (!compactBase64) {
      res.status(400).json({
        error: 'inlineData.data must not be empty.',
      });
      return;
    }
    validatedInlineData = { mimeType: inlineMime, data: compactBase64 };
  }

  const metadataLines: string[] = [
    `File name: ${fileName}`,
    `Media kind: ${mediaKind}`,
    mimeType ? `MIME type: ${mimeType}` : null,
    sizeBytes !== undefined ? `File size: ${sizeBytes} bytes` : null,
    width && height ? `Dimensions: ${width}x${height}` : null,
    durationSec !== undefined ? `Duration: ${durationSec} seconds` : null,
    existingLabels.length > 0
      ? `Existing workspace labels: ${existingLabels.join(', ')}`
      : 'Existing workspace labels: none yet',
    validatedInlineData
      ? mediaKind === 'video'
        ? 'Attached visual input: representative frame captured from the video.'
        : mediaKind === 'image'
          ? 'Attached visual input: resized image preview.'
          : 'Attached audio input: audio clip sample.'
      : 'No media bytes attached; analyze based on the filename and technical metadata only.',
  ].filter((line): line is string => Boolean(line));

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  if (validatedInlineData) {
    parts.push({ inlineData: validatedInlineData });
  }
  parts.push({
    text: `Analyze this Media Bank asset and return descriptive tags and organizational labels.\n\n${metadataLines.join('\n')}`,
  });

  try {
    const ai = getGeminiClient(apiKey);

    const response = await generateMediaAnalysisWithRetry(ai, parts);
    const rawText = response.text?.trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Gemini returned an empty analysis response. Please try again.',
      });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({
        error: 'Gemini returned malformed structured output. Please try again.',
      });
      return;
    }

    const summary = sanitizeText(parsed.summary, 180) || `${mediaKind} asset "${fileName}"`;
    const tags = sanitizeStringList(parsed.tags, 8, 32, true);
    const suggestedLabels = sanitizeStringList(parsed.suggestedLabels, 4, 36, false);
    const category = sanitizeText(parsed.category, 40) || undefined;
    const mood = sanitizeText(parsed.mood, 32) || undefined;

    res.json({
      fileId,
      summary,
      tags,
      suggestedLabels,
      category,
      mood,
      analyzedAt: Date.now(),
      model: GEMINI_MODEL,
      usedMediaSample: Boolean(validatedInlineData),
    });
  } catch (err) {
    const status = extractErrorStatus(err);
    const rawMessage = err instanceof Error ? err.message : 'Gemini analysis request failed.';
    if (status === 400 || status === 401 || status === 403) {
      res.status(status).json({
        error:
          'Gemini API rejected the request or API key. Check GEMINI_API_KEY in Settings > Secrets and retry.',
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Wait a few seconds and retry analysis.',
      });
      return;
    }
    console.error('[api/gemini/analyze-media] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'Gemini media analysis temporarily failed. Please try again in a moment.',
    });
  }
});

const ALLOWED_ROUGH_CUT_TRANSITIONS = new Set(['cut', 'crossfade', 'fade-black']);
const ALLOWED_ROUGH_CUT_MOTIONS = new Set([
  'static',
  'zoom-in',
  'zoom-out',
  'pan-left',
  'pan-right',
]);

app.post('/api/gemini/rough-cut', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many AI rough-cut requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Rough-Cut Assembly.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const prompt =
    sanitizeText(body.prompt, 400) ||
    'Create a well-paced highlight reel with smooth transitions and concise titles.';
  const rawTargetDuration =
    typeof body.targetDurationSec === 'number' && Number.isFinite(body.targetDurationSec)
      ? body.targetDurationSec
      : 30;
  const targetDurationSec = Math.min(600, Math.max(5, Math.round(rawTargetDuration)));

  if (!Array.isArray(body.assets) || body.assets.length === 0) {
    res.status(400).json({ error: 'At least one video or image asset is required.' });
    return;
  }

  interface ValidatedRoughCutAsset {
    fileId: string;
    fileName: string;
    mediaKind: 'video' | 'image';
    durationSec?: number;
    summary?: string;
    tags: string[];
    category?: string;
    mood?: string;
  }

  const validatedAssets: ValidatedRoughCutAsset[] = [];
  const assetById = new Map<string, ValidatedRoughCutAsset>();

  for (const rawAsset of body.assets.slice(0, 40)) {
    if (!rawAsset || typeof rawAsset !== 'object') continue;
    const item = rawAsset as Record<string, unknown>;
    const fileId = sanitizeText(item.fileId, 160);
    const fileName = sanitizeText(item.fileName, 200);
    const mediaKind =
      item.mediaKind === 'video' || item.mediaKind === 'image' ? item.mediaKind : null;
    if (!fileId || !fileName || !mediaKind || assetById.has(fileId)) continue;

    const durationSec =
      typeof item.durationSec === 'number' &&
      Number.isFinite(item.durationSec) &&
      item.durationSec > 0
        ? Math.min(3600, Number(item.durationSec.toFixed(1)))
        : undefined;

    const cleanAsset: ValidatedRoughCutAsset = {
      fileId,
      fileName,
      mediaKind,
      durationSec,
      summary: sanitizeText(item.summary, 180) || undefined,
      tags: sanitizeStringList(item.tags, 8, 32, true),
      category: sanitizeText(item.category, 40) || undefined,
      mood: sanitizeText(item.mood, 32) || undefined,
    };
    validatedAssets.push(cleanAsset);
    assetById.set(fileId, cleanAsset);
  }

  if (validatedAssets.length === 0) {
    res.status(400).json({ error: 'No valid video or image assets were provided.' });
    return;
  }

  const assetCatalogText = validatedAssets
    .map((asset, idx) => {
      const details = [
        `${idx + 1}. fileId="${asset.fileId}"`,
        `name="${asset.fileName}"`,
        `kind=${asset.mediaKind}`,
        asset.durationSec ? `sourceDurationSec=${asset.durationSec}` : null,
        asset.category ? `category="${asset.category}"` : null,
        asset.mood ? `mood="${asset.mood}"` : null,
        asset.tags.length > 0 ? `tags=[${asset.tags.join(', ')}]` : null,
        asset.summary ? `summary="${asset.summary}"` : null,
      ]
        .filter(Boolean)
        .join(' | ');
      return details;
    })
    .join('\n');

  try {
    const ai = getGeminiClient(apiKey);

    const maxAttempts = 3;
    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Assemble a rough-cut video edit plan targeting approximately ${targetDurationSec} seconds total.\n\nCreative direction: ${prompt}\n\nAvailable assets (ONLY use fileId values from this list):\n${assetCatalogText}`,
                },
              ],
            },
          ],
          config: {
            systemInstruction:
              'You are a senior video editor assembling a rough-cut timeline from a media library. Select and sequence the best assets to match the user brief and target total duration. Use ONLY exact fileId values from the provided asset list. Choose realistic clip durations (typically 2 to 8 seconds per clip), sensible sourceStartSec offsets for videos, appropriate transitions (cut, crossfade, fade-black), subtle Ken Burns motion presets for images (static, zoom-in, zoom-out, pan-left, pan-right), and short optional overlay captions where helpful.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'Short working title for this rough cut (max 60 chars).',
                },
                pacingNotes: {
                  type: Type.STRING,
                  description: 'One-sentence summary of the editing flow and pacing strategy.',
                },
                clips: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      fileId: {
                        type: Type.STRING,
                        description: 'Exact fileId from the provided asset catalog.',
                      },
                      sourceStartSec: {
                        type: Type.NUMBER,
                        description: 'Start trim offset in seconds (0 for images).',
                      },
                      durationSec: {
                        type: Type.NUMBER,
                        description: 'Clip duration in the final edit in seconds (1.5 to 15).',
                      },
                      transition: {
                        type: Type.STRING,
                        description: 'One of: cut, crossfade, fade-black.',
                      },
                      motion: {
                        type: Type.STRING,
                        description: 'One of: static, zoom-in, zoom-out, pan-left, pan-right.',
                      },
                      overlayText: {
                        type: Type.STRING,
                        description:
                          'Optional concise caption or title text (empty string if none).',
                      },
                      reason: {
                        type: Type.STRING,
                        description: 'Brief editorial rationale for this placement (max 100 chars).',
                      },
                    },
                    required: [
                      'fileId',
                      'sourceStartSec',
                      'durationSec',
                      'transition',
                      'motion',
                      'overlayText',
                      'reason',
                    ],
                  },
                },
              },
              required: ['title', 'pacingNotes', 'clips'],
            },
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        });
        break;
      } catch (retryErr) {
        lastError = retryErr;
        const retryStatus = extractErrorStatus(retryErr);
        if (attempt < maxAttempts && isRetryableStatus(retryStatus)) {
          await sleep(350 * Math.pow(2, attempt - 1));
          continue;
        }
        throw retryErr;
      }
    }

    if (!response) {
      throw lastError ?? new Error('Gemini rough-cut request failed.');
    }

    const rawText = response.text?.trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Gemini returned an empty rough-cut plan. Please try again.',
      });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({
        error: 'Gemini returned malformed rough-cut JSON. Please try again.',
      });
      return;
    }

    const rawClips = Array.isArray(parsed.clips) ? parsed.clips : [];
    const safeClips = rawClips
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry) => {
        const fileId = sanitizeText(entry.fileId, 160);
        const asset = assetById.get(fileId);
        if (!asset) return null;

        const hasVideoDuration =
          asset.mediaKind === 'video' &&
          typeof asset.durationSec === 'number' &&
          asset.durationSec > 0;
        const upperDur = hasVideoDuration ? Math.min(20, asset.durationSec!) : 15;
        const lowerDur = Math.min(1.5, Math.max(0.5, upperDur));
        const rawDur =
          typeof entry.durationSec === 'number' && Number.isFinite(entry.durationSec)
            ? entry.durationSec
            : Math.min(4, upperDur);
        const durationSec = Number(
          Math.min(Math.max(lowerDur, rawDur), upperDur).toFixed(1)
        );

        const rawStart =
          asset.mediaKind === 'video' &&
          typeof entry.sourceStartSec === 'number' &&
          Number.isFinite(entry.sourceStartSec)
            ? entry.sourceStartSec
            : 0;
        const maxStart = hasVideoDuration
          ? Math.max(0, asset.durationSec! - durationSec)
          : asset.mediaKind === 'video'
            ? 300
            : 0;
        const sourceStartSec = Number(Math.min(Math.max(0, rawStart), maxStart).toFixed(1));

        const rawTransition = sanitizeText(entry.transition, 24).toLowerCase();
        const transition = ALLOWED_ROUGH_CUT_TRANSITIONS.has(rawTransition)
          ? (rawTransition as 'cut' | 'crossfade' | 'fade-black')
          : 'crossfade';

        const rawMotion = sanitizeText(entry.motion, 24).toLowerCase();
        const motion = ALLOWED_ROUGH_CUT_MOTIONS.has(rawMotion)
          ? (rawMotion as 'static' | 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right')
          : asset.mediaKind === 'image'
            ? 'zoom-in'
            : 'static';

        return {
          fileId,
          sourceStartSec,
          durationSec,
          transition,
          motion,
          overlayText: sanitizeText(entry.overlayText, 80),
          reason: sanitizeText(entry.reason, 120) || 'Selected for narrative flow.',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .slice(0, 30);

    if (safeClips.length === 0) {
      res.status(502).json({
        error: 'Gemini did not match any valid clips from your library. Please try again.',
      });
      return;
    }

    res.json({
      title: sanitizeText(parsed.title, 70) || 'AI Rough Cut',
      pacingNotes:
        sanitizeText(parsed.pacingNotes, 220) ||
        'Sequenced to match your creative direction and target duration.',
      clips: safeClips,
      model: GEMINI_MODEL,
    });
  } catch (err) {
    const status = extractErrorStatus(err);
    const rawMessage = err instanceof Error ? err.message : 'Gemini rough-cut request failed.';
    if (status === 400 || status === 401 || status === 403) {
      res.status(status).json({
        error:
          'Gemini API rejected the request or API key. Check GEMINI_API_KEY in Settings > Secrets and retry.',
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Wait a few seconds and retry.',
      });
      return;
    }
    console.error('[api/gemini/rough-cut] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'Gemini rough-cut assembly temporarily failed. Please try again in a moment.',
    });
  }
});

app.post('/api/gemini/studio-metadata', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many AI metadata requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Captions & Metadata.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const projectName = sanitizeText(body.projectName, 120) || 'DriveCut Video';
  const tone = sanitizeText(body.tone, 60) || 'Engaging creator';

  if (!Array.isArray(body.clips) || body.clips.length === 0) {
    res.status(400).json({ error: 'At least one timeline clip is required.' });
    return;
  }

  interface ValidatedTimelineClipMeta {
    index: number;
    name: string;
    mediaKind: string;
    startSec: number;
    endSec: number;
    durationSec: number;
    overlayText: string;
  }

  const validatedClips: ValidatedTimelineClipMeta[] = [];
  for (const rawClip of body.clips.slice(0, 40)) {
    if (!rawClip || typeof rawClip !== 'object') continue;
    const item = rawClip as Record<string, unknown>;
    const name = sanitizeText(item.name, 160);
    if (!name) continue;
    const startSec =
      typeof item.startSec === 'number' && Number.isFinite(item.startSec) && item.startSec >= 0
        ? Number(item.startSec.toFixed(2))
        : 0;
    const durationSec =
      typeof item.durationSec === 'number' && Number.isFinite(item.durationSec) && item.durationSec > 0
        ? Math.min(3600, Number(item.durationSec.toFixed(2)))
        : 4;
    const endSec =
      typeof item.endSec === 'number' && Number.isFinite(item.endSec) && item.endSec > startSec
        ? Number(item.endSec.toFixed(2))
        : Number((startSec + durationSec).toFixed(2));
    validatedClips.push({
      index: validatedClips.length,
      name,
      mediaKind: item.mediaKind === 'image' ? 'image' : 'video',
      startSec,
      endSec,
      durationSec,
      overlayText: sanitizeText(item.overlayText, 120),
    });
  }

  if (validatedClips.length === 0) {
    res.status(400).json({ error: 'No valid timeline clips were provided.' });
    return;
  }

  const timelineSummary = validatedClips
    .map(
      (c) =>
        `Clip ${c.index + 1} [${c.startSec}s - ${c.endSec}s] (${c.mediaKind}): "${c.name}"${
          c.overlayText ? ` | existing caption: "${c.overlayText}"` : ''
        }`
    )
    .join('\n');

  try {
    const ai = getGeminiClient(apiKey);

    const maxAttempts = 3;
    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `Generate publish-ready YouTube metadata and timed captions for this video timeline.\n\nProject Name: ${projectName}\nTone: ${tone}\n\nTimeline:\n${timelineSummary}`,
                },
              ],
            },
          ],
          config: {
            systemInstruction:
              'You are a YouTube strategist and caption writer for a video editing studio. Generate 3 high-CTR YouTube titles, a concise SEO description with timestamps, 6 to 8 relevant hashtags, an opening 5-second hook idea, and one concise timed subtitle/caption line for each clip in the timeline.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                youtubeTitles: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '3 compelling video titles (each under 70 characters).',
                },
                description: {
                  type: Type.STRING,
                  description: 'Publish-ready video description with chapter timestamps.',
                },
                hashtags: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '6 to 8 short relevant hashtags (without leading #).',
                },
                hookSuggestion: {
                  type: Type.STRING,
                  description: 'Opening 5-second spoken or on-screen hook suggestion.',
                },
                captions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      clipIndex: {
                        type: Type.INTEGER,
                        description: '0-based index matching the timeline clip.',
                      },
                      text: {
                        type: Type.STRING,
                        description: 'Concise readable subtitle line (max 70 characters).',
                      },
                    },
                    required: ['clipIndex', 'text'],
                  },
                },
              },
              required: ['youtubeTitles', 'description', 'hashtags', 'hookSuggestion', 'captions'],
            },
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        });
        break;
      } catch (retryErr) {
        lastError = retryErr;
        const retryStatus = extractErrorStatus(retryErr);
        if (attempt < maxAttempts && isRetryableStatus(retryStatus)) {
          await sleep(350 * Math.pow(2, attempt - 1));
          continue;
        }
        throw retryErr;
      }
    }

    if (!response) {
      throw lastError ?? new Error('Gemini metadata request failed.');
    }

    const rawText = response.text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty response. Please try again.' });
      return;
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      res.status(502).json({ error: 'Gemini returned malformed JSON. Please try again.' });
      return;
    }

    const youtubeTitles = sanitizeStringList(parsed.youtubeTitles, 5, 90, false);
    const hashtags = sanitizeStringList(parsed.hashtags, 10, 32, true);
    const description =
      typeof parsed.description === 'string'
        ? parsed.description.trim().slice(0, 1800)
        : '';
    const hookSuggestion = sanitizeText(parsed.hookSuggestion, 240);

    const rawCaptions = Array.isArray(parsed.captions) ? parsed.captions : [];
    const captions = validatedClips.map((clip) => {
      const matched = rawCaptions.find(
        (c) =>
          c &&
          typeof c === 'object' &&
          Number((c as Record<string, unknown>).clipIndex) === clip.index
      ) as Record<string, unknown> | undefined;
      const captionText =
        sanitizeText(matched?.text, 90) ||
        clip.overlayText ||
        clip.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');
      return {
        clipIndex: clip.index,
        startSec: clip.startSec,
        endSec: clip.endSec,
        text: captionText,
      };
    });

    res.json({
      youtubeTitles: youtubeTitles.length > 0 ? youtubeTitles : [projectName],
      description,
      hashtags,
      hookSuggestion,
      captions,
      model: GEMINI_MODEL,
    });
  } catch (err) {
    const status = extractErrorStatus(err);
    const rawMessage = err instanceof Error ? err.message : 'Gemini metadata request failed.';
    if (status === 400 || status === 401 || status === 403) {
      res.status(status).json({
        error:
          'Gemini API rejected the request or API key. Check GEMINI_API_KEY in Settings > Secrets and retry.',
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Wait a few seconds and retry.',
      });
      return;
    }
    console.error('[api/gemini/studio-metadata] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'Gemini metadata generation temporarily failed. Please try again in a moment.',
    });
  }
});

app.post('/api/gemini/transcribe-words', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many transcription requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Transcription.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const durationSec =
    typeof body.durationSec === 'number' && Number.isFinite(body.durationSec) && body.durationSec > 0
      ? Math.min(3600, Number(body.durationSec.toFixed(2)))
      : 30;
  const clipName = sanitizeText(body.clipName, 160) || 'clip.mp4';
  const providedTranscript =
    typeof body.transcriptText === 'string' ? body.transcriptText.trim().slice(0, 12000) : '';

  let validatedAudio: { mimeType: string; data: string } | null = null;
  if (body.audioInlineData && typeof body.audioInlineData === 'object') {
    const audioObj = body.audioInlineData as Record<string, unknown>;
    const mime = sanitizeText(audioObj.mimeType, 64).toLowerCase();
    const rawB64 = typeof audioObj.data === 'string' ? audioObj.data.trim() : '';
    if (!ALLOWED_INLINE_MIME_TYPES.has(mime) || !mime.startsWith('audio/')) {
      res.status(400).json({ error: `Unsupported audio MIME type: ${mime || 'empty'}` });
      return;
    }
    if (!isValidBase64(rawB64)) {
      res.status(400).json({ error: 'Audio data must be valid base64 within the size limit.' });
      return;
    }
    validatedAudio = { mimeType: mime, data: rawB64.replace(/\s+/g, '') };
  }

  if (!validatedAudio && !providedTranscript) {
    res.status(400).json({
      error: 'Provide either an audio sample (audioInlineData) or transcriptText to align.',
    });
    return;
  }

  try {
    const ai = getGeminiClient(apiKey);

    let transcriptText = providedTranscript;
    let modelUsed = GEMINI_MODEL;

    if (validatedAudio) {
      const transcribeResp = await withGeminiRetry(() =>
        ai.models.generateContent({
          model: GEMINI_TRANSCRIBE_MODEL,
          contents: {
            parts: [
              { inlineData: validatedAudio },
              {
                text: 'Transcribe every spoken word verbatim including natural fillers like "um" and "uh". Output plain text only.',
              },
            ],
          },
        })
      );
      transcriptText = (transcribeResp.text ?? '').trim();
      modelUsed = GEMINI_TRANSCRIBE_MODEL;
      if (!transcriptText) {
        res.status(502).json({
          error: 'No speech was detected in the supplied audio track.',
        });
        return;
      }
    }

    const alignResp = await withGeminiRetry(() =>
      ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Clip: ${clipName}\nTotal duration: ${durationSec} seconds.\n\nTranscript:\n${transcriptText}\n\nSplit this transcript into ordered word tokens with realistic monotonic startSec and endSec timestamps spanning 0 to ${durationSec} seconds, and flag spoken filler words (um, uh, ah, er, hmm, like when filler).`,
              },
            ],
          },
        ],
        config: {
          systemInstruction:
            'You are a precision subtitle aligner. Return every word in order with monotonic startSec < endSec within [0, durationSec] and mark filler words with isFiller=true.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              words: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    text: { type: Type.STRING },
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                    isFiller: { type: Type.BOOLEAN },
                  },
                  required: ['text', 'startSec', 'endSec', 'isFiller'],
                },
              },
            },
            required: ['words'],
          },
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const rawAligned = (alignResp.text ?? '').trim();
    if (!rawAligned) {
      res.status(502).json({
        error: 'Gemini returned an empty word-alignment response. Please try again.',
      });
      return;
    }
    let parsed: { words?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(rawAligned) as { words?: Array<Record<string, unknown>> };
    } catch {
      res.status(502).json({
        error: 'Gemini returned malformed alignment JSON. Please try again.',
      });
      return;
    }
    const rawWords = Array.isArray(parsed.words) ? parsed.words : [];

    let cursor = 0;
    const words = rawWords
      .slice(0, 600)
      .map((entry, idx) => {
        const text = sanitizeText(entry.text, 48);
        if (!text) return null;
        const startRaw =
          typeof entry.startSec === 'number' && Number.isFinite(entry.startSec)
            ? entry.startSec
            : cursor;
        const startSec = Number(Math.max(cursor, Math.min(durationSec - 0.05, startRaw)).toFixed(2));
        const endRaw =
          typeof entry.endSec === 'number' && Number.isFinite(entry.endSec)
            ? entry.endSec
            : startSec + 0.35;
        const endSec = Number(
          Math.max(startSec + 0.05, Math.min(durationSec, endRaw)).toFixed(2)
        );
        cursor = endSec;
        return {
          id: `w-${idx}`,
          text,
          startSec,
          endSec,
          isFiller: Boolean(entry.isFiller),
          deleted: false,
        };
      })
      .filter((w): w is NonNullable<typeof w> => w !== null);

    res.json({
      fullText: transcriptText,
      words,
      durationSec,
      model: modelUsed,
    });
  } catch (err) {
    const status = extractErrorStatus(err);
    const rawMessage = err instanceof Error ? err.message : 'Gemini transcription failed.';
    if (status === 400 || status === 401 || status === 403) {
      res.status(status).json({
        error:
          'Gemini API rejected the transcription request. Check GEMINI_API_KEY in Settings > Secrets and retry.',
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Wait a few seconds and retry.',
      });
      return;
    }
    console.error('[api/gemini/transcribe-words] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'AI transcription temporarily failed. Please try again in a moment.',
    });
  }
});

app.post('/api/gemini/auto-broll', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many Auto-B-Roll requests. Please wait a moment and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error:
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to enable AI Auto-B-Roll matching.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const clipName = sanitizeText(body.clipName, 160) || 'speech-clip.mp4';
  const clipDurationSec =
    typeof body.clipDurationSec === 'number' &&
    Number.isFinite(body.clipDurationSec) &&
    body.clipDurationSec > 0
      ? Math.min(3600, Number(body.clipDurationSec.toFixed(2)))
      : 30;
  const transcriptText =
    typeof body.transcriptText === 'string' ? body.transcriptText.trim().slice(0, 8000) : '';

  if (!transcriptText) {
    res.status(400).json({
      error: 'Provide a transcript or spoken script so Gemini can match B-roll cutaways.',
    });
    return;
  }

  if (!Array.isArray(body.candidates) || body.candidates.length === 0) {
    res.status(400).json({
      error: 'At least one video or image asset in your Drive Media Bank is required for B-roll matching.',
    });
    return;
  }

  interface SafeBrollCandidate {
    fileId: string;
    fileName: string;
    mediaKind: 'video' | 'image';
    durationSec?: number;
    tags: string[];
    summary?: string;
  }

  const safeCandidates: SafeBrollCandidate[] = [];
  const candidateById = new Map<string, SafeBrollCandidate>();

  for (const raw of body.candidates.slice(0, 40)) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const fileId = sanitizeText(item.fileId, 160);
    const fileName = sanitizeText(item.fileName, 200);
    const mediaKind =
      item.mediaKind === 'video' || item.mediaKind === 'image' ? item.mediaKind : null;
    if (!fileId || !fileName || !mediaKind || candidateById.has(fileId)) continue;
    const durationSec =
      typeof item.durationSec === 'number' &&
      Number.isFinite(item.durationSec) &&
      item.durationSec > 0
        ? Math.min(3600, Number(item.durationSec.toFixed(1)))
        : undefined;
    const candidate: SafeBrollCandidate = {
      fileId,
      fileName,
      mediaKind,
      durationSec,
      tags: sanitizeStringList(item.tags, 8, 32, true),
      summary: sanitizeText(item.summary, 180) || undefined,
    };
    safeCandidates.push(candidate);
    candidateById.set(fileId, candidate);
  }

  if (safeCandidates.length === 0) {
    res.status(400).json({ error: 'No valid video or image B-roll candidates were provided.' });
    return;
  }

  const wordCuesText = Array.isArray(body.words)
    ? body.words
        .slice(0, 220)
        .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
        .map((w) => {
          const text = sanitizeText(w.text, 40);
          const start =
            typeof w.startSec === 'number' && Number.isFinite(w.startSec)
              ? Number(w.startSec.toFixed(1))
              : 0;
          return text ? `[${start}s] ${text}` : '';
        })
        .filter(Boolean)
        .join(' ')
    : '';

  const catalogLines = safeCandidates
    .map(
      (c, i) =>
        `${i + 1}. fileId="${c.fileId}" | name="${c.fileName}" | kind=${c.mediaKind}${
          c.durationSec ? ` | dur=${c.durationSec}s` : ''
        }${c.tags.length > 0 ? ` | tags=[${c.tags.join(', ')}]` : ''}${
          c.summary ? ` | summary="${c.summary}"` : ''
        }`
    )
    .join('\n');

  try {
    const ai = getGeminiClient(apiKey);
    const interaction = await withGeminiRetry(() =>
      ai.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You are a senior video editor selecting B-roll cutaways from a Google Drive media library to overlay on top of a spoken A-roll clip. Select 2 to 6 well-paced non-overlapping cutaway moments that visually illustrate spoken concepts. Use ONLY exact fileId values from the provided candidate list. Prefer full-cutaway for establishing shots/action and pip-corner for supporting graphics/screenshots.',
        input: `Primary A-roll clip: "${clipName}" (${clipDurationSec}s)\n\nSpoken transcript:\n${transcriptText}${
          wordCuesText ? `\n\nTimed word cues:\n${wordCuesText}` : ''
        }\n\nAvailable Drive Media Bank B-roll candidates (use ONLY these fileId values):\n${catalogLines}`,
        generation_config: {
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              suggestions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    fileId: { type: 'string' },
                    startSec: { type: 'number' },
                    durationSec: { type: 'number' },
                    layoutMode: { type: 'string' },
                    matchedCue: { type: 'string' },
                    reason: { type: 'string' },
                  },
                  required: ['fileId', 'startSec', 'durationSec', 'layoutMode', 'matchedCue', 'reason'],
                },
              },
            },
            required: ['suggestions'],
          },
        },
      })
    );

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      res.status(502).json({ error: 'Gemini returned an empty B-roll suggestion response.' });
      return;
    }

    let parsed: { suggestions?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(rawText) as { suggestions?: Array<Record<string, unknown>> };
    } catch {
      res.status(502).json({ error: 'Gemini returned malformed B-roll JSON. Please retry.' });
      return;
    }

    const rawSuggestions = Array.isArray(parsed.suggestions) ? parsed.suggestions : [];
    const safeSuggestions = rawSuggestions
      .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s, idx) => {
        const fileId = sanitizeText(s.fileId, 160);
        const cand = candidateById.get(fileId);
        if (!cand) return null;
        const maxDur = Math.min(12, Math.max(1.5, clipDurationSec * 0.5));
        const rawDur =
          typeof s.durationSec === 'number' && Number.isFinite(s.durationSec)
            ? s.durationSec
            : 3.5;
        const durationSec = Number(Math.max(1.2, Math.min(maxDur, rawDur)).toFixed(1));
        const rawStart =
          typeof s.startSec === 'number' && Number.isFinite(s.startSec) ? s.startSec : 0;
        const startSec = Number(
          Math.max(0, Math.min(Math.max(0, clipDurationSec - durationSec), rawStart)).toFixed(1)
        );
        const layoutRaw = sanitizeText(s.layoutMode, 24).toLowerCase();
        const layoutMode = layoutRaw === 'pip-corner' ? 'pip-corner' : 'full-cutaway';
        return {
          id: `broll-${idx}-${fileId.slice(0, 8)}`,
          fileId: cand.fileId,
          fileName: cand.fileName,
          mediaKind: cand.mediaKind,
          startSec,
          durationSec,
          layoutMode,
          matchedCue: sanitizeText(s.matchedCue, 80) || 'Spoken highlight',
          reason: sanitizeText(s.reason, 140) || 'Visual cutaway matched to spoken narrative.',
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => a.startSec - b.startSec)
      .slice(0, 8);

    if (safeSuggestions.length === 0) {
      res.status(502).json({
        error: 'Gemini did not match any B-roll assets from your Drive library. Try adding more descriptive filenames or AI tags.',
      });
      return;
    }

    res.json({
      suggestions: safeSuggestions,
      model: 'gemini-helium',
    });
  } catch (err) {
    const status = extractErrorStatus(err);
    const rawMessage = err instanceof Error ? err.message : 'Auto-B-Roll matching failed.';
    if (status === 400 || status === 401 || status === 403) {
      res.status(status).json({
        error: 'Gemini API rejected the B-roll request. Check GEMINI_API_KEY in Settings > Secrets.',
      });
      return;
    }
    if (status === 429) {
      res.status(429).json({
        error: 'Gemini API rate limit reached. Wait a few seconds and retry.',
      });
      return;
    }
    console.error('[api/gemini/auto-broll] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'AI Auto-B-Roll matching temporarily failed. Please try again in a moment.',
    });
  }
});

app.post('/api/gemini/viral-audit', async (req: AuthedRequest, res: Response) => {
  if (
    applyRateLimit(
      req,
      res,
      'Too many AI retention audits. Please wait a minute and try again.'
    )
  ) {
    return;
  }

  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'Gemini API is not configured on this server. Offline heuristic audit remains active.',
    });
    return;
  }

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }

  const projectTitle = sanitizeText(body.projectTitle, 120) || 'DriveCut Timeline';
  const aspectRatio = sanitizeText(body.aspectRatio, 16) || '16:9';
  const targetPlatform = sanitizeText(body.targetPlatform, 40) || 'youtube';
  const totalDurationSec =
    typeof body.totalDurationSec === 'number' && Number.isFinite(body.totalDurationSec)
      ? Math.max(0.5, Math.min(14400, Number(body.totalDurationSec.toFixed(1))))
      : 15;
  const rawClips = Array.isArray(body.clips) ? body.clips.slice(0, 40) : [];
  if (rawClips.length === 0) {
    res.status(400).json({ error: 'Add at least one clip before running an AI retention audit.' });
    return;
  }

  const clipLines = rawClips
    .map((c, idx) => {
      const obj = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
      const name = sanitizeText(obj.name, 100) || `Clip ${idx + 1}`;
      const startSec =
        typeof obj.startSec === 'number' && Number.isFinite(obj.startSec)
          ? Number(obj.startSec.toFixed(1))
          : 0;
      const durationSec =
        typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec)
          ? Number(obj.durationSec.toFixed(1))
          : 3;
      const overlay = sanitizeText(obj.overlayText, 80);
      const motion = sanitizeText(obj.motion, 24) || 'none';
      return `${idx + 1}. [${startSec}s, ${durationSec}s] "${name}" motion=${motion}${overlay ? ` text="${overlay}"` : ''}`;
    })
    .join('\n');

  try {
    const ai = getGeminiClient(apiKey);

    const maxAttempts = 3;
    let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: [
                    `Project: "${projectTitle}"`,
                    `Target Platform: ${targetPlatform} (${aspectRatio}), Total Duration: ${totalDurationSec}s`,
                    'Timeline Clips:',
                    clipLines,
                    'Provide a crisp viral retention audit: a 1-sentence hook diagnosis, 3 punchy opening hook title options (<= 48 chars each), 3 specific editing recommendations with timecodes, and clean YouTube chapters starting at 0.',
                  ].join('\n'),
                },
              ],
            },
          ],
          config: {
            systemInstruction:
              'You are a top YouTube & short-form retention strategist. Give concrete, punchy, realistic editing feedback grounded strictly in the provided clip list and durations.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                hookDiagnosis: { type: Type.STRING },
                suggestedHooks: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                recommendations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      timecodeSec: { type: Type.NUMBER },
                      title: { type: Type.STRING },
                      action: { type: Type.STRING },
                    },
                    required: ['timecodeSec', 'title', 'action'],
                  },
                },
                chapters: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      startSec: { type: Type.NUMBER },
                      title: { type: Type.STRING },
                    },
                    required: ['startSec', 'title'],
                  },
                },
              },
              required: ['hookDiagnosis', 'suggestedHooks', 'recommendations', 'chapters'],
            },
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        break;
      } catch (retryErr) {
        lastError = retryErr;
        const retryStatus = extractErrorStatus(retryErr);
        if (attempt < maxAttempts && isRetryableStatus(retryStatus)) {
          await sleep(350 * Math.pow(2, attempt - 1));
          continue;
        }
        throw retryErr;
      }
    }

    if (!response) {
      throw lastError ?? new Error('Gemini retention audit failed.');
    }

    const rawText = (response.text || '').trim();
    if (!rawText) {
      res.status(502).json({
        error: 'Gemini returned an empty retention audit response. Please try again.',
      });
      return;
    }

    let parsed: {
      hookDiagnosis?: unknown;
      suggestedHooks?: unknown;
      recommendations?: unknown;
      chapters?: unknown;
    };
    try {
      parsed = JSON.parse(rawText) as {
        hookDiagnosis?: unknown;
        suggestedHooks?: unknown;
        recommendations?: unknown;
        chapters?: unknown;
      };
    } catch {
      res.status(502).json({
        error: 'Gemini returned malformed retention audit JSON. Please try again.',
      });
      return;
    }

    const suggestedHooks = sanitizeStringList(parsed.suggestedHooks, 4, 60, false);
    const recommendations = (Array.isArray(parsed.recommendations) ? parsed.recommendations : [])
      .slice(0, 6)
      .map((r) => {
        const item = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
        return {
          timecodeSec:
            typeof item.timecodeSec === 'number' && Number.isFinite(item.timecodeSec)
              ? Math.max(0, Math.min(totalDurationSec, Number(item.timecodeSec.toFixed(1))))
              : 0,
          title: sanitizeText(item.title, 70) || 'Tighten pacing',
          action: sanitizeText(item.action, 180) || 'Trim slow lead-in frames.',
        };
      });
    const chapters = (Array.isArray(parsed.chapters) ? parsed.chapters : [])
      .slice(0, 12)
      .map((ch, idx) => {
        const item = (ch && typeof ch === 'object' ? ch : {}) as Record<string, unknown>;
        return {
          startSec:
            idx === 0
              ? 0
              : typeof item.startSec === 'number' && Number.isFinite(item.startSec)
                ? Math.max(0, Math.min(totalDurationSec, Number(item.startSec.toFixed(1))))
                : 0,
          title: sanitizeText(item.title, 64) || `Chapter ${idx + 1}`,
        };
      });

    res.json({
      hookDiagnosis: sanitizeText(parsed.hookDiagnosis, 220) || 'Solid structure; tighten opening hook.',
      suggestedHooks,
      recommendations,
      chapters,
      model: GEMINI_MODEL,
    });
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : String(err);
    console.error('[api/gemini/viral-audit] upstream error:', rawMessage.slice(0, 200));
    res.status(502).json({
      error: 'AI retention audit temporarily failed. Offline retention diagnostics remain available.',
    });
  }
});

// ---------------------------------------------------------------------------
// Timecoded Client Review Links API (REST + live WebSocket broadcast)
// ---------------------------------------------------------------------------
app.get('/api/reviews', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  if (applyReviewRateLimit(req, res)) return;
  const sessions = reviewStore.listByOwner(identityResult.identity.uid);
  res.json({ reviews: sessions });
});

app.post('/api/reviews', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'Requests must use Content-Type: application/json.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  if (applyReviewRateLimit(req, res)) return;

  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON request payload.' });
    return;
  }
  const session = reviewStore.create({
    title: body.title,
    videoName: body.videoName,
    driveFileId: body.driveFileId,
    videoUrl: body.videoUrl,
    durationSec: body.durationSec,
    aspectRatio: body.aspectRatio,
    ownerName: body.ownerName,
    ownerUid: identityResult.identity.uid,
  });
  res.status(201).json({ review: session });
});

app.get('/api/reviews/:shareId', (req: AuthedRequest, res: Response) => {
  if (applyReviewRateLimit(req, res)) return;
  const session = reviewStore.getPublic(req.params.shareId);
  if (!session) {
    res.status(404).json({ error: 'Review link not found or expired.' });
    return;
  }
  res.json({ review: session });
});

app.post('/api/reviews/:shareId/comments', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'Requests must use Content-Type: application/json.' });
    return;
  }
  let requesterUid: string | null = null;
  if (req.headers.authorization) {
    const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
    if (!identityResult.ok) {
      res.status(identityResult.status).json({ error: identityResult.error });
      return;
    }
    req.requestIdentity = identityResult.identity;
    requesterUid = identityResult.identity.uid;
  }
  if (applyReviewRateLimit(req, res)) return;
  const body = req.body as Record<string, unknown> | undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.status(400).json({ error: 'Invalid JSON payload.' });
    return;
  }
  const result = reviewStore.addComment(req.params.shareId, {
    id: body.id,
    authorName: body.authorName,
    authorRole: body.authorRole,
    timecodeSec: body.timecodeSec,
    text: body.text,
    requesterUid,
  });
  if (!result) {
    res.status(400).json({ error: 'Review session not found, full, or comment text is empty.' });
    return;
  }
  if (!result.duplicate) {
    collabHub?.broadcastToRoom(`review_${result.session.shareId}`, {
      type: 'review:comment',
      comment: result.comment,
    });
  }
  res.status(result.duplicate ? 200 : 201).json({
    comment: result.comment,
    review: result.session,
  });
});

app.patch('/api/reviews/:shareId/comments/:commentId', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'Requests must use Content-Type: application/json.' });
    return;
  }
  if (req.headers.authorization) {
    const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
    if (!identityResult.ok) {
      res.status(identityResult.status).json({ error: identityResult.error });
      return;
    }
    req.requestIdentity = identityResult.identity;
  }
  if (applyReviewRateLimit(req, res)) return;
  const body = req.body as Record<string, unknown> | undefined;
  const resolved = Boolean(body?.resolved);
  const result = reviewStore.toggleCommentResolved(
    req.params.shareId,
    req.params.commentId,
    resolved
  );
  if (!result) {
    res.status(404).json({ error: 'Review comment not found.' });
    return;
  }
  collabHub?.broadcastToRoom(`review_${result.session.shareId}`, {
    type: 'review:comment-updated',
    comment: result.comment,
  });
  res.json({ comment: result.comment, review: result.session });
});

app.patch('/api/reviews/:shareId/status', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (!req.is('application/json')) {
    res.status(415).json({ error: 'Requests must use Content-Type: application/json.' });
    return;
  }
  if (req.headers.authorization) {
    const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
    if (!identityResult.ok) {
      res.status(identityResult.status).json({ error: identityResult.error });
      return;
    }
    req.requestIdentity = identityResult.identity;
  }
  if (applyReviewRateLimit(req, res)) return;
  const body = req.body as Record<string, unknown> | undefined;
  const updated = reviewStore.updateStatus(req.params.shareId, body?.status);
  if (!updated) {
    res.status(400).json({ error: 'Invalid review link or approval status.' });
    return;
  }
  collabHub?.broadcastToRoom(`review_${updated.shareId}`, {
    type: 'review:status',
    status: updated.status,
  });
  res.json({ review: updated });
});

app.delete('/api/reviews/:shareId', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  if (applyReviewRateLimit(req, res)) return;

  const removed = reviewStore.remove(req.params.shareId, identityResult.identity.uid);
  if (!removed) {
    res.status(404).json({ error: 'Review link not found or unauthorized.' });
    return;
  }
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Windows Portable Desktop Build & Release ZIP Download API
// ---------------------------------------------------------------------------
const WINDOWS_PORTABLE_DIR = path.resolve(process.cwd(), 'release-electron');
const WINDOWS_PORTABLE_FILENAME = 'DriveCut-Studio-Portable.exe';
const COMPLETE_BUNDLE_FILENAME = 'DriveCut-Studio-Windows-Portable-Bundle.zip';
const DOCS_SOURCE_FILENAME = 'DriveCut-Studio-Docs-and-Source.zip';

interface ReleaseArtifactMeta {
  available: boolean;
  fileName: string;
  sizeBytes: number;
  updatedAt: string | null;
}

function getConfinedReleaseArtifactMetadata(fileName: string): {
  meta: ReleaseArtifactMeta;
  resolvedPath: string | null;
} {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(WINDOWS_PORTABLE_DIR, safeBase);
  if (!resolved.startsWith(WINDOWS_PORTABLE_DIR + path.sep)) {
    return {
      meta: { available: false, fileName: safeBase, sizeBytes: 0, updatedAt: null },
      resolvedPath: null,
    };
  }
  try {
    const stat = fs.lstatSync(resolved);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0) {
      return {
        meta: { available: false, fileName: safeBase, sizeBytes: 0, updatedAt: null },
        resolvedPath: null,
      };
    }
    return {
      meta: {
        available: true,
        fileName: safeBase,
        sizeBytes: stat.size,
        updatedAt: stat.mtime.toISOString(),
      },
      resolvedPath: resolved,
    };
  } catch {
    return {
      meta: { available: false, fileName: safeBase, sizeBytes: 0, updatedAt: null },
      resolvedPath: null,
    };
  }
}

function serveConfinedReleaseArtifact(
  req: AuthedRequest,
  res: Response,
  fileName: string,
  contentType: string,
  missingHint: string
): void {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin download requests are not permitted.' });
    return;
  }
  if (applyReviewRateLimit(req, res)) return;
  const { meta, resolvedPath } = getConfinedReleaseArtifactMetadata(fileName);
  if (!meta.available || !resolvedPath) {
    res.status(404).json({ error: missingHint });
    return;
  }
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${meta.fileName}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(resolvedPath);
}

app.get('/api/downloads/windows-portable/status', (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (applyReviewRateLimit(req, res)) return;
  const exe = getConfinedReleaseArtifactMetadata(WINDOWS_PORTABLE_FILENAME).meta;
  const completeBundle = getConfinedReleaseArtifactMetadata(COMPLETE_BUNDLE_FILENAME).meta;
  const docsSourceZip = getConfinedReleaseArtifactMetadata(DOCS_SOURCE_FILENAME).meta;
  res.json({
    ...exe,
    completeBundle,
    docsSourceZip,
  });
});

app.get('/api/downloads/windows-portable', (req: AuthedRequest, res: Response) => {
  serveConfinedReleaseArtifact(
    req,
    res,
    WINDOWS_PORTABLE_FILENAME,
    'application/vnd.microsoft.portable-executable',
    'Windows Portable executable has not been built yet. Run "npm run electron:build:win" to generate it.'
  );
});

app.get('/api/downloads/complete-bundle', (req: AuthedRequest, res: Response) => {
  serveConfinedReleaseArtifact(
    req,
    res,
    COMPLETE_BUNDLE_FILENAME,
    'application/zip',
    'Windows Portable Bundle ZIP has not been packaged yet. Run "npm run package:zips" to generate it.'
  );
});

app.get('/api/downloads/docs-source-zip', (req: AuthedRequest, res: Response) => {
  serveConfinedReleaseArtifact(
    req,
    res,
    DOCS_SOURCE_FILENAME,
    'application/zip',
    'Docs & Source ZIP has not been packaged yet. Run "npm run package:zips" to generate it.'
  );
});

const ALLOWLISTED_DOC_FILES: Array<{
  id: string;
  fileName: string;
  relPath: string;
  title: string;
  category: 'Product & Business' | 'Technical & Guides' | 'Prompts';
}> = [
  { id: 'readme', fileName: 'README.md', relPath: 'README.md', title: 'Project Overview & Quick Start (README)', category: 'Technical & Guides' },
  { id: 'prd', fileName: 'PRD.md', relPath: 'docs/PRD.md', title: 'Product Requirements Document (PRD)', category: 'Product & Business' },
  { id: 'valuation-aud', fileName: 'VALUATION_AUD.md', relPath: 'docs/VALUATION_AUD.md', title: 'Valuation & Financial Summary (AUD)', category: 'Product & Business' },
  { id: 'valuation-audit', fileName: 'VALUATION_AND_AUDIT.md', relPath: 'docs/VALUATION_AND_AUDIT.md', title: 'Full Technical Audit & Valuation', category: 'Product & Business' },
  { id: 'roadmap', fileName: 'ROADMAP_AND_ENHANCEMENTS.md', relPath: 'docs/ROADMAP_AND_ENHANCEMENTS.md', title: 'Launch Readiness & Roadmap', category: 'Product & Business' },
  { id: 'dev-guide', fileName: 'DEVELOPER_GUIDE.md', relPath: 'docs/DEVELOPER_GUIDE.md', title: 'Developer Architecture Guide', category: 'Technical & Guides' },
  { id: 'user-guide', fileName: 'USER_GUIDE.md', relPath: 'docs/USER_GUIDE.md', title: 'End-User Studio & Drive Guide', category: 'Technical & Guides' },
  { id: 'build-pipeline', fileName: 'BUILD_PIPELINE.md', relPath: 'docs/BUILD_PIPELINE.md', title: 'Cross-Platform Build & CI Pipeline', category: 'Technical & Guides' },
  { id: 'recreate-prompt', fileName: 'RECREATING_PROMPT.md', relPath: 'docs/RECREATING_PROMPT.md', title: 'Full-Stack Recreation Prompt', category: 'Prompts' },
  { id: 'recreate-win', fileName: 'RECREATING_PROMPT_WINDOWS_EXE.md', relPath: 'docs/RECREATING_PROMPT_WINDOWS_EXE.md', title: 'Windows Portable .exe Build Prompt', category: 'Prompts' },
];

app.get('/api/downloads/docs-index', (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const rootDir = path.resolve(process.cwd());
  const docs = ALLOWLISTED_DOC_FILES.map((entry) => {
    const full = path.resolve(rootDir, entry.relPath);
    const confined = full.startsWith(rootDir + path.sep) && fs.existsSync(full);
    const sizeBytes = confined ? fs.statSync(full).size : 0;
    return {
      id: entry.id,
      fileName: entry.fileName,
      title: entry.title,
      category: entry.category,
      available: confined,
      sizeBytes,
    };
  });
  res.json({ version: '2.4.0', docs });
});

app.get('/api/downloads/doc/:docId', (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (applyReviewRateLimit(req, res)) return;
  const docId = typeof req.params.docId === 'string' ? req.params.docId.trim() : '';
  const entry = ALLOWLISTED_DOC_FILES.find((item) => item.id === docId);
  if (!entry) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const rootDir = path.resolve(process.cwd());
  const fullPath = path.resolve(rootDir, entry.relPath);
  if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'Document file is unavailable.' });
    return;
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  if (req.query.download === '1') {
    res.setHeader('Content-Disposition', `attachment; filename="${entry.fileName}"`);
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(fullPath);
});

// ---------------------------------------------------------------------------
// Stripe Billing, Entitlements & Offline-Verifiable Ed25519 Desktop Licenses
// ---------------------------------------------------------------------------

app.get('/api/billing/status', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  const userKey = identityResult.ok ? identityResult.identity.key : null;
  const entitlement = userKey ? billingStore.get(userKey) : null;
  const stripeCfg = getStripeCheckoutConfig();

  res.json({
    stripeConfigured: Boolean(stripeCfg.secretKey),
    pricesConfigured: {
      proMonthly: Boolean(stripeCfg.priceIds.pro.monthly),
      proAnnual: Boolean(stripeCfg.priceIds.pro.annual),
      agencyMonthly: Boolean(stripeCfg.priceIds.agency.monthly),
      agencyAnnual: Boolean(stripeCfg.priceIds.agency.annual),
    },
    persistence: cloudPersistence.getStatus(),
    licensePublicKeyFingerprint: licenseKeyPair.fingerprint,
    licensePublicKeyPem: licenseKeyPair.publicKeyPem,
    entitlement: entitlement
      ? {
          plan: entitlement.plan,
          billingCycle: entitlement.billingCycle,
          seats: entitlement.seats,
          status: entitlement.status,
          expiresAt: entitlement.expiresAt,
          hasLicenseKey: Boolean(entitlement.licenseKey),
        }
      : {
          plan: 'free',
          billingCycle: 'monthly',
          seats: 1,
          status: 'active',
          expiresAt: 0,
          hasLicenseKey: false,
        },
  });
});

app.post('/api/billing/checkout', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  if (applyReviewRateLimit(req, res)) return;

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const plan = body.plan === 'agency' ? 'agency' : body.plan === 'pro' ? 'pro' : null;
  const billingCycle = body.billingCycle === 'annual' ? 'annual' : 'monthly';
  const seats =
    plan === 'agency' && typeof body.seats === 'number' && Number.isFinite(body.seats)
      ? Math.max(1, Math.min(250, Math.round(body.seats)))
      : 1;

  if (!plan) {
    res.status(400).json({ error: 'Select either the Pro or Agency plan to begin checkout.' });
    return;
  }

  const stripeCfg = getStripeCheckoutConfig();
  const priceId = stripeCfg.priceIds[plan][billingCycle];
  if (!stripeCfg.secretKey || !priceId) {
    res.status(503).json({
      error:
        'Stripe checkout is ready once STRIPE_SECRET_KEY and the corresponding STRIPE_PRICE_* IDs are set in Settings > Secrets.',
      missingEnvVars: [
        ...(!stripeCfg.secretKey ? ['STRIPE_SECRET_KEY'] : []),
        ...(!priceId ? [`STRIPE_PRICE_${plan.toUpperCase()}_${billingCycle.toUpperCase()}`] : []),
      ],
    });
    return;
  }

  const appOrigin =
    (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)
      ? process.env.APP_URL.replace(/\/+$/, '')
      : `${req.protocol}://${req.get('host') || 'localhost:3000'}`);

  try {
    const session = await createStripeCheckoutSession({
      secretKey: stripeCfg.secretKey,
      priceId,
      plan,
      billingCycle,
      seats,
      customerEmail: identityResult.identity.email || undefined,
      userUid: identityResult.identity.uid || identityResult.identity.key,
      successUrl: `${appOrigin}/?billing=success&plan=${plan}`,
      cancelUrl: `${appOrigin}/?billing=cancelled`,
    });
    res.json({ checkoutUrl: session.url, sessionId: session.id });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to initialize Stripe Checkout session.',
    });
  }
});

app.post('/api/billing/webhook', (req: Request, res: Response) => {
  const stripeCfg = getStripeCheckoutConfig();
  if (!stripeCfg.webhookSecret) {
    res.status(503).json({ error: 'STRIPE_WEBHOOK_SECRET is not configured on the server.' });
    return;
  }
  const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  const sigHeader =
    typeof req.headers['stripe-signature'] === 'string'
      ? req.headers['stripe-signature']
      : undefined;
  const check = verifyStripeWebhookSignature(rawBody, sigHeader, stripeCfg.webhookSecret);
  if (!check.valid) {
    res.status(400).json({ error: check.reason || 'Invalid webhook signature.' });
    return;
  }

  try {
    const event = JSON.parse(rawBody.toString('utf8')) as {
      type?: string;
      data?: { object?: Record<string, unknown> };
    };
    const obj = event.data?.object ?? {};

    if (event.type === 'checkout.session.completed' || event.type === 'customer.subscription.updated') {
      const metadata = (obj.metadata && typeof obj.metadata === 'object'
        ? obj.metadata
        : {}) as Record<string, unknown>;
      const plan = metadata.plan === 'agency' ? 'agency' : 'pro';
      const billingCycle = metadata.billingCycle === 'annual' ? 'annual' : 'monthly';
      const seats = Math.max(1, Math.min(250, Number(metadata.seats) || 1));
      const userUid = sanitizeText(obj.client_reference_id, 128);
      const email =
        sanitizeText(obj.customer_email, 160) ||
        sanitizeText(
          (obj.customer_details as Record<string, unknown> | undefined)?.email,
          160
        ) ||
        'subscriber@drivecut.studio';
      const userKey = userUid ? `uid:${userUid}` : `email:${email.toLowerCase()}`;
      const now = Date.now();
      const durationMs = billingCycle === 'annual' ? 365 * 86400_000 : 35 * 86400_000;
      const licenseKey = signDesktopLicenseKey(
        {
          v: 1,
          plan,
          email,
          seats,
          issuedAt: now,
          expiresAt: now + durationMs,
          keyId: licenseKeyPair.fingerprint,
        },
        licenseKeyPair.privateKeyPem
      );

      billingStore.upsert({
        userKey,
        email,
        plan,
        billingCycle,
        seats,
        status: 'active',
        stripeCustomerId: sanitizeText(obj.customer, 80) || undefined,
        stripeSubscriptionId: sanitizeText(obj.subscription, 80) || undefined,
        updatedAt: now,
        expiresAt: now + durationMs,
        licenseKey,
      });
    }
    res.json({ received: true });
  } catch {
    res.status(400).json({ error: 'Malformed Stripe webhook event JSON.' });
  }
});

app.post('/api/billing/license/issue-preview', async (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  const identityResult = await resolveRequestIdentity(req, FIREBASE_PROJECT_ID);
  if (!identityResult.ok) {
    res.status(identityResult.status).json({ error: identityResult.error });
    return;
  }
  req.requestIdentity = identityResult.identity;
  if (applyReviewRateLimit(req, res)) return;

  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const plan = body.plan === 'agency' ? 'agency' : 'pro';
  const seats =
    plan === 'agency' && typeof body.seats === 'number' && Number.isFinite(body.seats)
      ? Math.max(1, Math.min(25, Math.round(body.seats)))
      : 1;
  const email =
    identityResult.identity.email ||
    sanitizeText(body.email, 160) ||
    'preview@drivecut.studio';

  const now = Date.now();
  const expiresAt = now + 14 * 86400_000; // 14-day offline evaluation key
  const licenseKey = signDesktopLicenseKey(
    {
      v: 1,
      plan,
      email,
      seats,
      issuedAt: now,
      expiresAt,
      keyId: licenseKeyPair.fingerprint,
      preview: true,
    },
    licenseKeyPair.privateKeyPem
  );

  res.json({
    licenseKey,
    plan,
    seats,
    expiresAt,
    fingerprint: licenseKeyPair.fingerprint,
  });
});

app.post('/api/billing/license/verify', (req: AuthedRequest, res: Response) => {
  if (!isSameOriginApiRequest(req)) {
    res.status(403).json({ error: 'Cross-origin requests are not permitted.' });
    return;
  }
  if (applyReviewRateLimit(req, res)) return;
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const licenseKey = typeof body.licenseKey === 'string' ? body.licenseKey : '';
  const verification = verifyDesktopLicenseKey(licenseKey, licenseKeyPair.publicKeyPem);
  res.status(verification.valid ? 200 : 400).json(verification);
});

app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

app.use(
  '/api',
  (
    _err: unknown,
    _req: Request,
    res: Response,
    _next: (e?: unknown) => void
  ) => {
    res.status(500).json({ error: 'Unexpected internal server error.' });
  }
);

async function startServer() {
  const httpServer = http.createServer(app);
  collabHub = attachCollabWebSocketServer(httpServer);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, HOST, () => {
    console.log(`Server listening on http://${HOST}:${PORT}`);
  });
}

void startServer();
