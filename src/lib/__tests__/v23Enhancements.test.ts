import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BRAND_KIT,
  parseBrandKitFromDriveJson,
  serializeBrandKitForDrive,
} from '../brandKit';
import {
  mergeIdempotentCollabApproval,
  type LiveTimecodedApproval,
} from '../collabClient';
import {
  buildPublishDeliveryManifest,
  evaluatePlatformReadiness,
  PUBLISH_PLATFORM_SPECS,
  publishToPlatformDraft,
} from '../publishHub';

test('Team Brand Kit Drive JSON round-trips fonts, intro/outro bumpers, and LUT selection', () => {
  const json = serializeBrandKitForDrive({
    ...DEFAULT_BRAND_KIT,
    brandName: 'Acme Creative Studio',
    fontFamily: 'Space Grotesk',
    introClipFileId: 'drive-intro-1',
    introClipName: 'intro-logo.mp4',
    outroClipFileId: 'drive-outro-2',
    outroClipName: 'outro-cta.mp4',
    activeLutId: 'cinematic-teal-orange',
    lutIntensity: 0.75,
  });

  const parsed = parseBrandKitFromDriveJson(json);
  assert.equal(parsed.brandName, 'Acme Creative Studio');
  assert.equal(parsed.fontFamily, 'Space Grotesk');
  assert.equal(parsed.introClipFileId, 'drive-intro-1');
  assert.equal(parsed.outroClipFileId, 'drive-outro-2');
  assert.equal(parsed.activeLutId, 'cinematic-teal-orange');
  assert.equal(parsed.lutIntensity, 0.75);
});

test('mergeIdempotentCollabApproval deduplicates by id and sorts by timecode', () => {
  const a1: LiveTimecodedApproval = {
    id: 'ap-1',
    timecodeSec: 12.5,
    status: 'changes-requested',
    authorClientId: 'u-client1',
    summary: 'Tighten cut',
    authorName: 'Client',
    authorColor: '#2563EB',
    updatedAt: 1000,
  };
  const a2: LiveTimecodedApproval = {
    id: 'ap-2',
    timecodeSec: 3.0,
    status: 'approved',
    authorClientId: 'u-client1',
    summary: 'Great opener',
    authorName: 'Client',
    authorColor: '#2563EB',
    updatedAt: 1100,
  };
  let list = mergeIdempotentCollabApproval([], a1);
  list = mergeIdempotentCollabApproval(list, a2);
  assert.deepEqual(
    list.map((a) => a.id),
    ['ap-2', 'ap-1']
  );

  // Update existing approval idempotently
  list = mergeIdempotentCollabApproval(list, {
    ...a1,
    status: 'approved',
    summary: 'Fixed and approved',
    updatedAt: 2000,
  });
  assert.equal(list.length, 2);
  assert.equal(list[1].status, 'approved');
});

test('Publish Hub includes Frame.io and builds structured delivery manifest', () => {
  assert.ok(PUBLISH_PLATFORM_SPECS.some((p) => p.id === 'frame-io'));
  const check = evaluatePlatformReadiness('frame-io', {
    aspectRatio: '16:9',
    durationSec: 120,
    containerFormat: 'mp4',
    title: 'Client Master v3',
  });
  assert.equal(check.ready, true);

  const manifest = buildPublishDeliveryManifest({
    platformId: 'frame-io',
    title: 'Client Master v3',
    description: 'Final graded cut',
    hashtags: '#agency #master',
    aspectRatio: '16:9',
    durationSec: 120,
    containerFormat: 'mp4',
  });
  assert.equal(manifest.schemaVersion, 'drivecut-delivery-v2.3');
  assert.equal(manifest.platform, 'frame-io');
  assert.deepEqual(manifest.hashtags, ['#agency', '#master']);
});

test('publishToPlatformDraft uploads cleanly to Frame.io v2 API and rejects bad inputs', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method || 'GET';
    calls.push({ url, method });
    if (url.includes('/v2/assets/')) {
      return new Response(
        JSON.stringify({
          id: 'fio_asset_999',
          upload_urls: ['https://uploads.frame.io/part1'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('', { status: 200 });
  }) as typeof fetch;

  const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/mp4' });
  const res = await publishToPlatformDraft({
    platformId: 'frame-io',
    accessToken: 'fio_test_token',
    title: 'Client Cut',
    caption: 'Ready for review',
    filename: 'client-cut.mp4',
    videoBlob: blob,
    targetId: 'folder_12345678',
    fetchImpl: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.assetId, 'fio_asset_999');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[1].method, 'PUT');

  // Reject non-HTTPS video URL on Instagram Reels
  await assert.rejects(
    () =>
      publishToPlatformDraft({
        platformId: 'instagram-reels',
        accessToken: 'ig_token',
        title: 'Reel',
        caption: 'Reel caption',
        filename: 'reel.mp4',
        targetId: '178414000012345',
        publicVideoUrl: 'http://insecure.example/video.mp4',
        fetchImpl: mockFetch,
      }),
    /HTTPS/
  );
});
