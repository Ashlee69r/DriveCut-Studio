import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseJwtParts,
  validateFirebaseClaims,
} from '../../server/firebaseAuthGuard.ts';
import { DurableRateLimiter } from '../../server/durableRateLimiter.ts';
import { isSafeReviewUrl, ReviewStore } from '../../server/reviewStore.ts';
import {
  buildKaraokeGroups,
  computeKeepRangesFromTranscript,
  exportWordsToSrt,
  isLikelyFillerWord,
  type TranscriptWord,
} from '../transcriptEditor.ts';
import { mergeIdempotentCollabNote } from '../collabClient.ts';
import {
  calculateAgencyRoiSavings,
  evaluatePlatformReadiness,
} from '../publishHub.ts';
import { supportsOffMainThreadMp4Worker } from '../mp4WorkerBridge.ts';
import {
  BRAND_KIT_PRESETS,
  SAFE_ZONE_GUIDE_OPTIONS,
  sanitizeHexColor,
} from '../brandKit.ts';
import {
  analyzeTimelineRetention,
  computePacingBoostPatches,
  formatYouTubeChapters,
} from '../studioIntelligence.ts';
import {
  formatReviewFeedbackCsv,
  formatReviewFeedbackMarkdown,
  type ReviewSessionItem,
} from '../reviewClient.ts';
import type { TimelineClip } from '../../types/drive.ts';

function encodeSegment(obj: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

test('firebaseAuthGuard validates RS256 Firebase JWT claims and rejects forged/expired tokens', () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const projectId = 'gen-lang-client-0625046034';
  const validToken = [
    encodeSegment({ alg: 'RS256', kid: 'key-1', typ: 'JWT' }),
    encodeSegment({
      aud: projectId,
      iss: `https://securetoken.google.com/${projectId}`,
      sub: 'uid-editor-42',
      email: 'editor@drivecut.studio',
      iat: nowSec - 60,
      exp: nowSec + 3600,
    }),
    'c2lnbmF0dXJl',
  ].join('.');

  const parsed = parseJwtParts(validToken);
  assert.ok(parsed);
  const okRes = validateFirebaseClaims(parsed.header, parsed.payload, projectId, nowSec);
  assert.equal(okRes.valid, true);
  if (okRes.valid) {
    assert.equal(okRes.uid, 'uid-editor-42');
    assert.equal(okRes.email, 'editor@drivecut.studio');
  }

  // Rejects expired tokens
  const expired = validateFirebaseClaims(
    parsed.header,
    { ...parsed.payload, exp: nowSec - 120 },
    projectId,
    nowSec
  );
  assert.equal(expired.valid, false);

  // Rejects wrong audience
  const wrongAud = validateFirebaseClaims(
    parsed.header,
    { ...parsed.payload, aud: 'other-project' },
    projectId,
    nowSec
  );
  assert.equal(wrongAud.valid, false);

  // Rejects HS256 downgrade
  const wrongAlg = validateFirebaseClaims(
    { ...parsed.header, alg: 'HS256' },
    parsed.payload,
    projectId,
    nowSec
  );
  assert.equal(wrongAlg.valid, false);

  assert.equal(parseJwtParts('not-a-jwt'), null);
});

test('DurableRateLimiter enforces per-user vs IP limits and persists buckets to disk', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-rl-'));
  try {
    const limiter = new DurableRateLimiter({
      dataDir: tmpDir,
      windowMs: 60_000,
      authenticatedMax: 3,
      anonymousMax: 2,
    });
    const now = Date.now();
    assert.equal(limiter.consume('ip:1.2.3.4', false, now).allowed, true);
    assert.equal(limiter.consume('ip:1.2.3.4', false, now).allowed, true);
    assert.equal(limiter.consume('ip:1.2.3.4', false, now).allowed, false);

    assert.equal(limiter.consume('user:uid-1', true, now).remaining, 2);
    limiter.flushSync();

    // Reload from disk and verify counter persisted
    const reloaded = new DurableRateLimiter({
      dataDir: tmpDir,
      windowMs: 60_000,
      authenticatedMax: 3,
      anonymousMax: 2,
    });
    const afterReload = reloaded.consume('user:uid-1', true, now + 100);
    assert.equal(afterReload.allowed, true);
    assert.equal(afterReload.remaining, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ReviewStore validates URLs, persists comments idempotently, and enforces owner checks', () => {
  assert.equal(isSafeReviewUrl('https://drive.google.com/file/d/abc/view'), true);
  assert.equal(isSafeReviewUrl('/api/media/123'), true);
  assert.equal(isSafeReviewUrl('javascript:alert(1)'), false);
  assert.equal(isSafeReviewUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeReviewUrl('//evil.example.com/x.mp4'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-rev-'));
  try {
    const store = new ReviewStore(tmpDir);
    const created = store.create({
      title: 'Launch Trailer v3',
      videoName: 'trailer.mp4',
      videoUrl: 'javascript:alert(1)', // stripped safely
      durationSec: 45,
      aspectRatio: '16:9',
      ownerName: 'Alex',
      ownerUid: 'uid-owner-1',
    });
    assert.ok(created.shareId.length >= 16);
    assert.equal(created.videoUrl, undefined);

    const first = store.addComment(created.shareId, {
      id: 'cmt-fixed-1',
      authorName: 'Sam Client',
      authorRole: 'client',
      timecodeSec: 12.4,
      text: 'Tighten the intro cut here',
    });
    assert.ok(first);
    assert.equal(first.duplicate, false);

    // Duplicate ID is idempotent
    const dup = store.addComment(created.shareId, {
      id: 'cmt-fixed-1',
      authorName: 'Sam Client',
      authorRole: 'client',
      timecodeSec: 12.4,
      text: 'Tighten the intro cut here',
    });
    assert.ok(dup);
    assert.equal(dup.duplicate, true);
    assert.equal(store.get(created.shareId)?.comments.length, 1);

    // Non-owner cannot delete
    assert.equal(store.remove(created.shareId, 'uid-attacker'), false);
    assert.equal(store.remove(created.shareId, 'uid-owner-1'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('transcriptEditor computes ripple keep-ranges, filler detection, karaoke groups, and SRT', () => {
  const words: TranscriptWord[] = [
    { id: 'w0', text: 'Welcome', startSec: 0, endSec: 0.8, isFiller: false, deleted: false },
    { id: 'w1', text: 'um', startSec: 0.9, endSec: 1.4, isFiller: true, deleted: true },
    { id: 'w2', text: 'to', startSec: 1.5, endSec: 1.9, isFiller: false, deleted: false },
    { id: 'w3', text: 'DriveCut', startSec: 1.95, endSec: 2.8, isFiller: false, deleted: false },
    { id: 'w4', text: 'Studio', startSec: 2.85, endSec: 3.5, isFiller: false, deleted: false },
  ];

  assert.equal(isLikelyFillerWord('um'), true);
  assert.equal(isLikelyFillerWord('uh...'), true);
  assert.equal(isLikelyFillerWord('DriveCut'), false);

  const ranges = computeKeepRangesFromTranscript(words, 4);
  assert.equal(ranges.length, 2);
  assert.deepEqual(ranges[0], { startSec: 0, endSec: 0.8 });
  assert.deepEqual(ranges[1], { startSec: 1.5, endSec: 3.5 });

  const groups = buildKaraokeGroups(words, 2);
  assert.equal(groups.length, 2);
  assert.equal(groups[0].words.map((w) => w.text).join(' '), 'Welcome to');

  const srt = exportWordsToSrt(words);
  assert.ok(srt.includes('00:00:00,000 --> 00:00:03,500'));
  assert.ok(srt.includes('Welcome to DriveCut Studio'));
  assert.equal(srt.includes('um'), false);
});

test('collabClient merges notes idempotently without duplicates on reconnect', () => {
  const noteA = {
    id: 'n1',
    authorName: 'Alex',
    authorColor: '#2563EB',
    timecodeSec: 5.5,
    text: 'Check audio mix',
    resolved: false,
    createdAt: 1000,
  };
  const once = mergeIdempotentCollabNote([], noteA);
  const twice = mergeIdempotentCollabNote(once, noteA);
  assert.equal(twice.length, 1);

  const resolved = mergeIdempotentCollabNote(twice, { ...noteA, resolved: true });
  assert.equal(resolved.length, 1);
  assert.equal(resolved[0].resolved, true);
});

test('publishHub evaluates platform readiness and computes agency ROI savings accurately', () => {
  const shortsCheck = evaluatePlatformReadiness('youtube-shorts', {
    aspectRatio: '16:9',
    durationSec: 210,
    containerFormat: 'webm',
    title: 'Quick Clip',
  });
  assert.equal(shortsCheck.ready, false);
  assert.equal(shortsCheck.warnings.length, 3);

  const ytReady = evaluatePlatformReadiness('youtube', {
    aspectRatio: '16:9',
    durationSec: 120,
    containerFormat: 'mp4',
    title: 'Zero-Upload DriveCut Demo',
  });
  assert.equal(ytReady.ready, true);

  const roi = calculateAgencyRoiSavings({
    teamSeats: 10,
    competitorPricePerSeatMonthly: 24,
    redundantCloudStorageMonthly: 60,
  });
  assert.equal(roi.competitorAnnualCost, 3600);
  assert.equal(roi.drivecutAnnualCost, 1920);
  assert.equal(roi.annualSavings, 1680);
  assert.ok(roi.savingsPercent > 40);

  assert.equal(supportsOffMainThreadMp4Worker(), false);
});

test('ReviewStore strictly isolates owner lists, blocks unauthenticated delete of owned links, and strips ownerUid from public payloads', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-rev-sec-'));
  try {
    const store = new ReviewStore(tmpDir);
    const aliceReview = store.create({
      title: 'Alice Confidential Cut',
      videoName: 'secret.mp4',
      driveFileId: '1AbCdEfGhIjKlMnOpQrStUvWxYz',
      durationSec: 40,
      aspectRatio: '16:9',
      ownerName: 'Alice',
      ownerUid: 'uid-alice',
    });
    const anonReview = store.create({
      title: 'Local Preview Cut',
      videoName: 'local.mp4',
      durationSec: 20,
      aspectRatio: '16:9',
      ownerName: 'Guest',
      ownerUid: null,
    });

    // Public response strips ownerUid
    const pub = store.getPublic(aliceReview.shareId) as Record<string, unknown> | null;
    assert.ok(pub);
    assert.equal('ownerUid' in pub, false);

    // Unauthenticated list NEVER sees Alice's owned review
    const anonList = store.listByOwner(null);
    assert.equal(anonList.some((r) => r.shareId === aliceReview.shareId), false);
    assert.equal(anonList.some((r) => r.shareId === anonReview.shareId), true);

    // Authenticated list sees only Alice's reviews
    const aliceList = store.listByOwner('uid-alice');
    assert.deepEqual(
      aliceList.map((r) => r.shareId),
      [aliceReview.shareId]
    );

    // Unauthenticated (null) caller CANNOT delete Alice's owned review!
    assert.equal(store.remove(aliceReview.shareId, null), false);
    assert.equal(store.remove(aliceReview.shareId, 'uid-bob'), false);
    assert.ok(store.get(aliceReview.shareId));

    // Only Alice can delete Alice's review
    assert.equal(store.remove(aliceReview.shareId, 'uid-alice'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('brandKit sanitizes hex colors and exposes valid presets and safe-zone modes', () => {
  assert.equal(sanitizeHexColor('#2563eb', '#000000'), '#2563EB');
  assert.equal(sanitizeHexColor('javascript:alert(1)', '#2563EB'), '#2563EB');
  assert.equal(sanitizeHexColor('#FFF', '#2563EB'), '#2563EB');
  assert.ok(BRAND_KIT_PRESETS.length >= 4);
  assert.ok(SAFE_ZONE_GUIDE_OPTIONS.some((o) => o.id === 'tiktok-reels'));
});

test('studioIntelligence scores retention, computes pacing boost patches, and formats YouTube chapters', () => {
  const sampleClips: TimelineClip[] = [
    {
      id: 'c1',
      assetId: 'a1',
      file: { id: 'f1', name: 'intro_hook_raw.mp4', mimeType: 'video/mp4' },
      mediaKind: 'video',
      durationSec: 9.5,
      sourceStartSec: 0,
      sourceDurationSec: 12,
      motion: 'static',
      transition: 'cut',
      overlayText: '',
      overlayPosition: 'lower-third',
      muted: false,
    },
    {
      id: 'c2',
      assetId: 'a2',
      file: { id: 'f2', name: 'demo_walkthrough.mp4', mimeType: 'video/mp4' },
      mediaKind: 'video',
      durationSec: 12.0,
      sourceStartSec: 0,
      sourceDurationSec: 15,
      motion: 'zoom-in',
      transition: 'crossfade',
      overlayText: 'Live Demo',
      overlayPosition: 'lower-third',
      muted: false,
    },
  ];

  const shortsReport = analyzeTimelineRetention({
    clips: sampleClips,
    aspectRatio: '16:9',
    targetPlatform: 'shorts-reels-tiktok',
    karaokeCaptionsEnabled: false,
    hasBackgroundAudio: false,
    silentPercent: 42,
  });

  assert.equal(shortsReport.sluggishClipIds.length, 2);
  assert.ok(shortsReport.issues.some((i) => i.id === 'missing-hook-title'));
  assert.ok(shortsReport.issues.some((i) => i.id === 'aspect-mismatch'));
  assert.ok(shortsReport.issues.some((i) => i.id === 'high-silence'));

  const patches = computePacingBoostPatches(sampleClips, 3.5);
  assert.equal(patches.length, 2);
  assert.equal(patches[0].nextPatch.durationSec, 3.5);

  const ytChapters = formatYouTubeChapters(shortsReport.chapters);
  assert.ok(ytChapters.startsWith('00:00 '));
  assert.ok(ytChapters.includes('00:09 Live Demo'));
});

test('reviewClient formats Markdown feedback and neutralizes CSV spreadsheet formula cells', () => {
  const sampleSession: ReviewSessionItem = {
    shareId: 'share12345678',
    title: 'Client Launch Cut',
    videoName: 'launch.mp4',
    durationSec: 60,
    aspectRatio: '16:9',
    ownerName: 'Alex',
    status: 'changes-requested',
    createdAt: 1000,
    updatedAt: 2000,
    comments: [
      {
        id: 'cmt-1',
        authorName: '=SUM(A1:A5)',
        authorRole: 'client',
        timecodeSec: 14.2,
        text: 'Trim intro pause',
        resolved: false,
        createdAt: 1500,
      },
    ],
  };

  const md = formatReviewFeedbackMarkdown(sampleSession);
  assert.ok(md.includes('# Client Review Feedback — Client Launch Cut'));
  assert.ok(md.includes('- [ ] **00:14.2**'));

  const csv = formatReviewFeedbackCsv(sampleSession);
  assert.ok(csv.includes('"\'=SUM(A1:A5)"'));
});
