export type PublishPlatformId =
  | 'youtube'
  | 'youtube-shorts'
  | 'tiktok'
  | 'instagram-reels'
  | 'linkedin'
  | 'frame-io';

export interface PublishPlatformSpec {
  id: PublishPlatformId;
  name: string;
  recommendedAspect: '16:9' | '9:16' | '1:1';
  maxDurationSec: number;
  preferredContainer: 'mp4';
  uploadStudioUrl: string;
  maxTitleChars: number;
  notes: string;
  supportsDirectDraftApi: boolean;
  apiAuthHint?: string;
  targetFieldLabel?: string;
  targetFieldPlaceholder?: string;
  requiresPublicVideoUrl?: boolean;
}

export const PUBLISH_PLATFORM_SPECS: readonly PublishPlatformSpec[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    recommendedAspect: '16:9',
    maxDurationSec: 43200,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://studio.youtube.com/',
    maxTitleChars: 100,
    notes: 'H.264 MP4 + AAC audio with chapter timestamps in description.',
    supportsDirectDraftApi: false,
    apiAuthHint: 'Use the dedicated YouTube Studio modal in the top toolbar for native Google OAuth draft publishing.',
  },
  {
    id: 'youtube-shorts',
    name: 'YouTube Shorts',
    recommendedAspect: '9:16',
    maxDurationSec: 180,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://studio.youtube.com/',
    maxTitleChars: 100,
    notes: 'Vertical 9:16 up to 3 minutes; include #Shorts for discovery.',
    supportsDirectDraftApi: false,
    apiAuthHint: 'Use the YouTube Studio modal with 9:16 export enabled to publish Shorts drafts directly.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    recommendedAspect: '9:16',
    maxDurationSec: 600,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://www.tiktok.com/tiktokstudio/upload',
    maxTitleChars: 150,
    notes: 'Vertical 1080×1920 MP4 with burned-in karaoke captions recommended.',
    supportsDirectDraftApi: true,
    apiAuthHint: 'TikTok Content Posting API v2 (OAuth Bearer token with video.upload scope — sends MP4 directly to TikTok Creator Inbox Drafts).',
  },
  {
    id: 'instagram-reels',
    name: 'Instagram Reels',
    recommendedAspect: '9:16',
    maxDurationSec: 90,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://www.instagram.com/',
    maxTitleChars: 125,
    notes: 'Vertical 9:16 up to 90s; keep overlays clear of bottom 15% UI.',
    supportsDirectDraftApi: true,
    apiAuthHint: 'Instagram Graph API v20 (Meta User/Page access token with instagram_content_publish + public HTTPS MP4 URL).',
    targetFieldLabel: 'Instagram Business Account ID',
    targetFieldPlaceholder: '17841400000000000',
    requiresPublicVideoUrl: true,
  },
  {
    id: 'linkedin',
    name: 'LinkedIn Video',
    recommendedAspect: '16:9',
    maxDurationSec: 600,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://www.linkedin.com/feed/',
    maxTitleChars: 140,
    notes: '16:9 or 1:1 MP4 with burned-in captions for muted feed autoplay.',
    supportsDirectDraftApi: true,
    apiAuthHint: 'LinkedIn Videos REST API (OAuth Bearer token with w_member_social or w_organization_social scope).',
    targetFieldLabel: 'Author URN (Member or Organization)',
    targetFieldPlaceholder: 'urn:li:person:abc123 or urn:li:organization:456789',
  },
  {
    id: 'frame-io',
    name: 'Frame.io Review',
    recommendedAspect: '16:9',
    maxDurationSec: 43200,
    preferredContainer: 'mp4',
    uploadStudioUrl: 'https://app.frame.io/',
    maxTitleChars: 160,
    notes: 'Client review & agency approval delivery with frame-accurate comments.',
    supportsDirectDraftApi: true,
    apiAuthHint: 'Frame.io v2 Developer / OAuth Bearer token (asset.create scope) + Target Project Root / Folder Asset ID.',
    targetFieldLabel: 'Frame.io Folder / Root Asset ID',
    targetFieldPlaceholder: 'e.g. 9f4e2c1a-7b8d-41c3-a9b0-1234567890ab',
  },
] as const;

export interface PlatformReadinessResult {
  platform: PublishPlatformSpec;
  ready: boolean;
  warnings: string[];
}

export function evaluatePlatformReadiness(
  platformId: PublishPlatformId,
  params: {
    aspectRatio: string;
    durationSec: number;
    containerFormat: 'mp4' | 'webm';
    title: string;
  }
): PlatformReadinessResult {
  const platform =
    PUBLISH_PLATFORM_SPECS.find((p) => p.id === platformId) ?? PUBLISH_PLATFORM_SPECS[0];
  const warnings: string[] = [];

  if (params.aspectRatio !== platform.recommendedAspect) {
    warnings.push(
      `Current timeline is ${params.aspectRatio}; ${platform.name} performs best in ${platform.recommendedAspect}.`
    );
  }
  if (params.durationSec > platform.maxDurationSec) {
    warnings.push(
      `Duration (${Math.round(params.durationSec)}s) exceeds ${platform.name} limit (${platform.maxDurationSec}s).`
    );
  }
  if (params.containerFormat !== 'mp4') {
    warnings.push(`Switch export container to MP4 (H.264/AAC) for native ${platform.name} ingestion.`);
  }
  if (params.title.trim().length > platform.maxTitleChars) {
    warnings.push(
      `Title (${params.title.trim().length} chars) exceeds ${platform.name}'s ${platform.maxTitleChars}-char recommendation.`
    );
  }

  return {
    platform,
    ready: warnings.length === 0,
    warnings,
  };
}

export interface PublishDeliveryManifest {
  schemaVersion: 'drivecut-delivery-v2.3';
  generatedAt: string;
  platform: PublishPlatformId;
  platformName: string;
  title: string;
  description: string;
  hashtags: string[];
  aspectRatio: string;
  durationSec: number;
  containerFormat: 'mp4' | 'webm';
  ready: boolean;
  warnings: string[];
  filename: string;
}

export function buildPublishDeliveryManifest(params: {
  platformId: PublishPlatformId;
  title: string;
  description: string;
  hashtags: string;
  aspectRatio: string;
  durationSec: number;
  containerFormat: 'mp4' | 'webm';
  filename?: string;
}): PublishDeliveryManifest {
  const readiness = evaluatePlatformReadiness(params.platformId, {
    aspectRatio: params.aspectRatio,
    durationSec: params.durationSec,
    containerFormat: params.containerFormat,
    title: params.title,
  });
  const slug =
    params.title
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'drivecut-export';

  return {
    schemaVersion: 'drivecut-delivery-v2.3',
    generatedAt: new Date().toISOString(),
    platform: readiness.platform.id,
    platformName: readiness.platform.name,
    title: params.title.trim(),
    description: params.description.trim(),
    hashtags: params.hashtags
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean),
    aspectRatio: params.aspectRatio,
    durationSec: Number(params.durationSec.toFixed(2)),
    containerFormat: params.containerFormat,
    ready: readiness.ready,
    warnings: readiness.warnings,
    filename: params.filename?.trim() || `${slug}-${readiness.platform.id}.${params.containerFormat}`,
  };
}

export interface DirectPlatformPublishParams {
  platformId: PublishPlatformId;
  /** Held strictly in memory by the caller; never persisted to localStorage. */
  accessToken: string;
  title: string;
  caption: string;
  filename: string;
  videoBlob?: Blob | null;
  targetId?: string;
  publicVideoUrl?: string;
  onProgress?: (pct: number, stepLabel: string) => void;
  fetchImpl?: typeof fetch;
}

export interface DirectPlatformPublishResult {
  ok: boolean;
  platform: PublishPlatformId;
  assetId?: string;
  reviewUrl?: string;
  message: string;
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Executes a real direct-to-platform draft upload using official vendor APIs:
 * - Frame.io v2 Assets API
 * - TikTok Content Posting API v2 (Creator Inbox Draft)
 * - LinkedIn Videos REST API (Initialize -> PUT -> Finalize)
 * - Instagram Graph API v20 Reels Container
 */
export async function publishToPlatformDraft(
  params: DirectPlatformPublishParams
): Promise<DirectPlatformPublishResult> {
  const fetcher = params.fetchImpl ?? fetch;
  const token = params.accessToken.trim();
  if (!token) {
    throw new Error('Paste a valid OAuth Bearer token (kept in memory only) to publish directly.');
  }
  const safeFilename = (params.filename || 'drivecut-export.mp4').replace(/[^\w.\-() ]+/g, '_');

  if (params.platformId === 'frame-io') {
    const folderId = params.targetId?.trim() || '';
    if (!folderId || !/^[A-Za-z0-9_-]{8,128}$/.test(folderId)) {
      throw new Error('Enter a valid Frame.io Folder / Root Asset ID.');
    }
    if (!params.videoBlob || params.videoBlob.size <= 0) {
      throw new Error('Render an MP4 video first before uploading directly to Frame.io.');
    }

    params.onProgress?.(15, 'Creating Frame.io asset slot...');
    const createRes = await fetcher(
      `https://api.frame.io/v2/assets/${encodeURIComponent(folderId)}/children`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          name: safeFilename,
          type: 'file',
          filetype: params.videoBlob.type || 'video/mp4',
          filesize: params.videoBlob.size,
          description: params.caption.slice(0, 1000),
        }),
      }
    );
    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(`Frame.io asset creation failed (HTTP ${createRes.status}): ${errText.slice(0, 180)}`);
    }
    const asset = (await createRes.json()) as {
      id: string;
      upload_urls?: string[];
      project_id?: string;
    };
    const uploadUrls = Array.isArray(asset.upload_urls) ? asset.upload_urls : [];
    if (uploadUrls.length === 0) {
      throw new Error('Frame.io did not return an upload URL for this asset.');
    }

    const chunkSize = Math.ceil(params.videoBlob.size / uploadUrls.length);
    for (let i = 0; i < uploadUrls.length; i += 1) {
      const start = i * chunkSize;
      const end = Math.min(params.videoBlob.size, start + chunkSize);
      const chunk = params.videoBlob.slice(start, end);
      params.onProgress?.(
        Math.min(95, 25 + Math.round(((i + 1) / uploadUrls.length) * 70)),
        `Uploading Frame.io part ${i + 1}/${uploadUrls.length}...`
      );
      const putRes = await fetcher(uploadUrls[i], {
        method: 'PUT',
        headers: {
          'Content-Type': params.videoBlob.type || 'video/mp4',
        },
        body: chunk,
      });
      if (!putRes.ok) {
        throw new Error(`Frame.io binary part upload failed (HTTP ${putRes.status}).`);
      }
    }

    params.onProgress?.(100, 'Uploaded to Frame.io');
    return {
      ok: true,
      platform: 'frame-io',
      assetId: asset.id,
      reviewUrl: `https://app.frame.io/player/${asset.id}`,
      message: `Uploaded "${safeFilename}" directly to Frame.io (Asset ID: ${asset.id}).`,
    };
  }

  if (params.platformId === 'tiktok') {
    if (!params.videoBlob || params.videoBlob.size <= 0) {
      throw new Error('Render an MP4 video first before uploading to TikTok Creator Inbox.');
    }
    params.onProgress?.(20, 'Initializing TikTok Content Posting API v2 draft...');
    const initRes = await fetcher(
      'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json; charset=UTF-8',
        },
        body: JSON.stringify({
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: params.videoBlob.size,
            chunk_size: params.videoBlob.size,
            total_chunk_count: 1,
          },
        }),
      }
    );
    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(`TikTok draft init failed (HTTP ${initRes.status}): ${errText.slice(0, 180)}`);
    }
    const initJson = (await initRes.json()) as {
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    };
    const uploadUrl = initJson.data?.upload_url;
    const publishId = initJson.data?.publish_id;
    if (!uploadUrl) {
      throw new Error(initJson.error?.message || 'TikTok did not return an upload URL.');
    }

    params.onProgress?.(60, 'Uploading MP4 to TikTok draft inbox...');
    const putRes = await fetcher(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Range': `bytes 0-${params.videoBlob.size - 1}/${params.videoBlob.size}`,
      },
      body: params.videoBlob,
    });
    if (!putRes.ok) {
      throw new Error(`TikTok binary upload failed (HTTP ${putRes.status}).`);
    }
    params.onProgress?.(100, 'Delivered to TikTok Creator Inbox');
    return {
      ok: true,
      platform: 'tiktok',
      assetId: publishId,
      reviewUrl: 'https://www.tiktok.com/tiktokstudio',
      message: `Sent "${safeFilename}" to your TikTok Inbox Drafts${publishId ? ` (${publishId})` : ''}.`,
    };
  }

  if (params.platformId === 'linkedin') {
    const ownerUrn = params.targetId?.trim() || '';
    if (!/^urn:li:(person|organization):[A-Za-z0-9_-]+$/.test(ownerUrn)) {
      throw new Error('Enter a valid LinkedIn Author URN (e.g. urn:li:person:... or urn:li:organization:...).');
    }
    if (!params.videoBlob || params.videoBlob.size <= 0) {
      throw new Error('Render an MP4 video first before uploading to LinkedIn.');
    }

    params.onProgress?.(20, 'Initializing LinkedIn video upload...');
    const initRes = await fetcher(
      'https://api.linkedin.com/rest/videos?action=initializeUpload',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': '202405',
          'X-Restli-Protocol-Version': '2.0.0',
        },
        body: JSON.stringify({
          initializeUploadRequest: {
            owner: ownerUrn,
            fileSizeBytes: params.videoBlob.size,
            uploadCaptions: false,
            uploadThumbnail: false,
          },
        }),
      }
    );
    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(`LinkedIn init failed (HTTP ${initRes.status}): ${errText.slice(0, 180)}`);
    }
    const initData = (await initRes.json()) as {
      value?: {
        video?: string;
        uploadToken?: string;
        uploadInstructions?: Array<{ uploadUrl: string; firstByte: number; lastByte: number }>;
      };
    };
    const videoUrn = initData.value?.video;
    const instructions = initData.value?.uploadInstructions ?? [];
    if (!videoUrn || instructions.length === 0) {
      throw new Error('LinkedIn did not return upload instructions.');
    }

    const uploadedPartIds: string[] = [];
    for (let i = 0; i < instructions.length; i += 1) {
      const inst = instructions[i];
      const slice = params.videoBlob.slice(inst.firstByte, inst.lastByte + 1);
      params.onProgress?.(
        Math.min(85, 30 + Math.round(((i + 1) / instructions.length) * 55)),
        `Uploading LinkedIn video part ${i + 1}/${instructions.length}...`
      );
      const putRes = await fetcher(inst.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: slice,
      });
      if (!putRes.ok) {
        throw new Error(`LinkedIn part upload failed (HTTP ${putRes.status}).`);
      }
      const etag = putRes.headers?.get('etag') || `part-${i + 1}`;
      uploadedPartIds.push(etag);
    }

    params.onProgress?.(92, 'Finalizing LinkedIn video asset...');
    const finRes = await fetcher(
      'https://api.linkedin.com/rest/videos?action=finalizeUpload',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'LinkedIn-Version': '202405',
          'X-Restli-Protocol-Version': '2.0.0',
        },
        body: JSON.stringify({
          finalizeUploadRequest: {
            video: videoUrn,
            uploadToken: initData.value?.uploadToken ?? '',
            uploadedPartIds,
          },
        }),
      }
    );
    if (!finRes.ok) {
      const errText = await finRes.text().catch(() => '');
      throw new Error(`LinkedIn finalize failed (HTTP ${finRes.status}): ${errText.slice(0, 180)}`);
    }

    params.onProgress?.(100, 'LinkedIn video asset ready');
    return {
      ok: true,
      platform: 'linkedin',
      assetId: videoUrn,
      reviewUrl: 'https://www.linkedin.com/feed/',
      message: `Uploaded & finalized LinkedIn Video asset (${videoUrn}).`,
    };
  }

  if (params.platformId === 'instagram-reels') {
    const igAccountId = params.targetId?.trim() || '';
    if (!/^[0-9]{6,32}$/.test(igAccountId)) {
      throw new Error('Enter a valid numeric Instagram Business Account ID.');
    }
    const videoUrl = params.publicVideoUrl?.trim() || '';
    if (!isSafeHttpsUrl(videoUrl)) {
      throw new Error(
        'Instagram Graph API requires a public HTTPS MP4 URL (e.g., a Drive share link or CDN URL).'
      );
    }

    params.onProgress?.(40, 'Creating Instagram Reels media container...');
    const form = new URLSearchParams({
      media_type: 'REELS',
      video_url: videoUrl,
      caption: params.caption.slice(0, 2200),
      access_token: token,
    });
    const containerRes = await fetcher(
      `https://graph.facebook.com/v20.0/${encodeURIComponent(igAccountId)}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      }
    );
    if (!containerRes.ok) {
      const errText = await containerRes.text().catch(() => '');
      throw new Error(`Instagram Reels container failed (HTTP ${containerRes.status}): ${errText.slice(0, 180)}`);
    }
    const data = (await containerRes.json()) as { id?: string };
    params.onProgress?.(100, 'Instagram Reels draft container created');
    return {
      ok: true,
      platform: 'instagram-reels',
      assetId: data.id,
      reviewUrl: 'https://business.facebook.com/latest/home',
      message: `Created Instagram Reels container (${data.id || 'ready'}) in Meta Business Suite.`,
    };
  }

  throw new Error(
    `Direct API upload for ${params.platformId} uses the dedicated YouTube Studio modal.`
  );
}

export interface AgencyRoiInput {
  teamSeats: number;
  competitorPricePerSeatMonthly: number;
  redundantCloudStorageMonthly: number;
}

export interface AgencyRoiBreakdown {
  competitorAnnualCost: number;
  drivecutAnnualCost: number;
  annualSavings: number;
  savingsPercent: number;
}

export function calculateAgencyRoiSavings(input: AgencyRoiInput): AgencyRoiBreakdown {
  const seats = Math.max(1, Math.min(500, Math.round(input.teamSeats)));
  const competitorSeat = Math.max(0, input.competitorPricePerSeatMonthly);
  const redundantStorage = Math.max(0, input.redundantCloudStorageMonthly);

  const competitorAnnualCost = Math.round((seats * competitorSeat + redundantStorage) * 12);
  // DriveCut Agency Team: $19/seat/mo (annual ~17% discount = $16/seat/mo), $0 extra storage (uses existing Drive)
  const drivecutAnnualCost = seats === 1 ? 79 : Math.round(seats * 16 * 12);
  const annualSavings = Math.max(0, competitorAnnualCost - drivecutAnnualCost);
  const savingsPercent =
    competitorAnnualCost > 0
      ? Math.round((annualSavings / competitorAnnualCost) * 100)
      : 0;

  return {
    competitorAnnualCost,
    drivecutAnnualCost,
    annualSavings,
    savingsPercent,
  };
}
