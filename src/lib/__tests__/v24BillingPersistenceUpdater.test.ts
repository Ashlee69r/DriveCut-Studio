import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CloudPersistenceAdapter,
  fromFirestoreDocument,
  toFirestoreDocument,
} from '../../server/cloudPersistenceAdapter.ts';
import {
  BillingEntitlementStore,
  signDesktopLicenseKey,
  verifyDesktopLicenseKey,
  verifyStripeWebhookSignature,
} from '../../server/billingEngine.ts';
import {
  checkForDesktopUpdates,
  compareSemver,
  getPortableCrashSummary,
  isTrustedUpdateFeedUrl,
  matchPlatformReleaseAsset,
  verifyFileSha256,
} from '../../../electron/autoUpdater.ts';

describe('v2.4 CloudPersistenceAdapter (Firestore REST)', () => {
  it('round-trips nested JSON values through Firestore REST Value schema', () => {
    const input = {
      shareId: 'abc_12345',
      durationSec: 42.5,
      count: 3,
      approved: true,
      tags: ['review', 'client'],
      nested: { author: 'Alex', resolved: false },
    };
    const doc = toFirestoreDocument(input);
    const restored = fromFirestoreDocument(doc);
    assert.deepEqual(restored, input);
  });

  it('rejects path-traversal segments and builds strictly allowlisted Firestore URLs', () => {
    const adapter = new CloudPersistenceAdapter({
      projectId: 'my-proj-123',
      databaseId: '(default)',
      accessToken: 'tok-test',
    });
    assert.equal(adapter.getStatus().backend, 'firestore-rest');
    assert.equal(
      adapter.buildDocumentUrl('review_sessions', 'share_abc123'),
      'https://firestore.googleapis.com/v1/projects/my-proj-123/databases/(default)/documents/review_sessions/share_abc123'
    );
    assert.equal(adapter.buildDocumentUrl('../secrets', 'doc1'), null);
    assert.equal(adapter.buildDocumentUrl('review_sessions', 'bad/id'), null);
  });
});

describe('v2.4 Stripe Billing & Offline Ed25519 Desktop License Keys', () => {
  it('verifies valid Stripe webhook signatures and rejects tampered or stale payloads', () => {
    const secret = 'whsec_test_unit_secret_12345';
    const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
    const ts = 1_766_000_000;
    const sigHex = crypto
      .createHmac('sha256', secret)
      .update(`${ts}.${body}`, 'utf8')
      .digest('hex');

    const ok = verifyStripeWebhookSignature(body, `t=${ts},v1=${sigHex}`, secret, 300, ts + 20);
    assert.equal(ok.valid, true);

    const tampered = verifyStripeWebhookSignature(`${body} `, `t=${ts},v1=${sigHex}`, secret, 300, ts + 20);
    assert.equal(tampered.valid, false);

    const stale = verifyStripeWebhookSignature(body, `t=${ts},v1=${sigHex}`, secret, 300, ts + 900);
    assert.equal(stale.valid, false);
  });

  it('signs and verifies Ed25519 desktop license keys offline and blocks tampering or expiry', () => {
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519', {
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });

    const now = 1_766_000_000_000;
    const key = signDesktopLicenseKey(
      {
        v: 1,
        plan: 'agency',
        email: 'team@agency.io',
        seats: 8,
        issuedAt: now,
        expiresAt: now + 86_400_000 * 30,
        keyId: 'fp-test',
      },
      privateKey
    );

    assert.ok(key.startsWith('DCUT-V1.'));
    const valid = verifyDesktopLicenseKey(key, publicKey, now + 1000);
    assert.equal(valid.valid, true);
    assert.equal(valid.payload?.plan, 'agency');
    assert.equal(valid.payload?.seats, 8);

    const expired = verifyDesktopLicenseKey(key, publicKey, now + 86_400_000 * 31);
    assert.equal(expired.valid, false);

    // Tamper 1 character in payload segment
    const parts = key.split('.');
    const flipped = `${parts[0]}.${parts[1].slice(0, -1)}${parts[1].endsWith('A') ? 'B' : 'A'}.${parts[2]}`;
    const tampered = verifyDesktopLicenseKey(flipped, publicKey, now + 1000);
    assert.equal(tampered.valid, false);
  });

  it('persists billing entitlements atomically across reloads', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-billing-'));
    try {
      const store1 = new BillingEntitlementStore(tmpDir);
      store1.upsert({
        userKey: 'uid:user-1',
        email: 'pro@example.com',
        plan: 'pro',
        billingCycle: 'annual',
        seats: 1,
        status: 'active',
        updatedAt: Date.now(),
        expiresAt: Date.now() + 86400_000,
      });

      const store2 = new BillingEntitlementStore(tmpDir);
      const loaded = store2.get('uid:user-1');
      assert.equal(loaded?.plan, 'pro');
      assert.equal(loaded?.billingCycle, 'annual');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('v2.4 Electron Auto-Updater & Crash Diagnostics', () => {
  it('compares semantic versions accurately and enforces HTTPS allowlisted update hosts', () => {
    assert.ok(compareSemver('2.4.0', '2.3.9') > 0);
    assert.equal(compareSemver('v2.4.0', '2.4.0'), 0);
    assert.ok(compareSemver('2.3.1', '2.4.0') < 0);

    assert.equal(isTrustedUpdateFeedUrl('https://api.github.com/repos/org/drivecut/releases/latest'), true);
    assert.equal(isTrustedUpdateFeedUrl('http://api.github.com/repos/org/drivecut/releases/latest'), false);
    assert.equal(isTrustedUpdateFeedUrl('https://127.0.0.1/release.json'), false);
    assert.equal(isTrustedUpdateFeedUrl('https://evil.example.com/release.json'), false);
  });

  it('matches platform assets, verifies SHA-256, and checks mocked release feed', async () => {
    const assets = [
      { name: 'DriveCut-Studio-Portable.exe', browser_download_url: 'https://github.com/org/repo/releases/download/v2.5.0/DriveCut-Studio-Portable.exe' },
      { name: 'DriveCut-Studio.dmg', browser_download_url: 'https://github.com/org/repo/releases/download/v2.5.0/DriveCut-Studio.dmg' },
      { name: 'DriveCut-Studio.AppImage', browser_download_url: 'https://github.com/org/repo/releases/download/v2.5.0/DriveCut-Studio.AppImage' },
    ];
    assert.equal(matchPlatformReleaseAsset(assets, 'win32')?.name, 'DriveCut-Studio-Portable.exe');
    assert.equal(matchPlatformReleaseAsset(assets, 'darwin')?.name, 'DriveCut-Studio.dmg');
    assert.equal(matchPlatformReleaseAsset(assets, 'linux')?.name, 'DriveCut-Studio.AppImage');

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          tag_name: 'v2.5.0',
          html_url: 'https://github.com/org/repo/releases/tag/v2.5.0',
          body: 'Performance improvements',
          assets,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;

    const result = await checkForDesktopUpdates({
      currentVersion: '2.4.0',
      platform: 'win32',
      feedUrl: 'https://api.github.com/repos/org/repo/releases/latest',
      fetchImpl: mockFetch,
    });
    assert.equal(result.updateAvailable, true);
    assert.equal(result.latestVersion, '2.5.0');
    assert.equal(result.assetName, 'DriveCut-Studio-Portable.exe');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'drivecut-upd-'));
    try {
      const sampleFile = path.join(tmpDir, 'artifact.bin');
      fs.writeFileSync(sampleFile, 'drivecut-release-bytes');
      const expected = crypto.createHash('sha256').update('drivecut-release-bytes').digest('hex');
      assert.equal(verifyFileSha256(sampleFile, expected), true);
      assert.equal(verifyFileSha256(sampleFile, '0'.repeat(64)), false);

      const crashDir = path.join(tmpDir, 'crash-reports');
      fs.mkdirSync(crashDir, { recursive: true });
      fs.writeFileSync(path.join(crashDir, 'crash-1.log'), 'sample crash');
      const summary = getPortableCrashSummary(tmpDir);
      assert.equal(summary.count, 1);
      assert.equal(summary.latestFiles[0].name, 'crash-1.log');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
