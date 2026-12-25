/**
 * Direct YouTube Studio Draft Publishing Engine
 * Uses YouTube Data API v3 resumable video upload + optional SRT caption track upload.
 * Always defaults to `private` or `unlisted` draft visibility so creators can review in YouTube Studio.
 */

export type YouTubeDraftPrivacy = 'private' | 'unlisted';

export interface YouTubeChapterEntry {
  timeSec: number;
  title: string;
}

export interface YouTubeDraftPublishInput {
  accessToken: string;
  videoBlob: Blob;
  fileName: string;
  title: string;
  description: string;
  tags: string[];
  chapters?: YouTubeChapterEntry[];
  srtCaptions?: string;
  captionLanguage?: string;
  privacyStatus: YouTubeDraftPrivacy;
  madeForKids?: boolean;
  categoryId?: string;
}

export interface YouTubeDraftPublishResult {
  videoId: string;
  studioUrl: string;
  watchUrl: string;
  captionUploaded: boolean;
  captionError?: string;
}

export function formatYouTubeTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatYouTubeChaptersBlock(chapters: YouTubeChapterEntry[]): string {
  if (!chapters || chapters.length === 0) return '';
  const sorted = [...chapters]
    .filter((c) => c.title.trim().length > 0)
    .sort((a, b) => a.timeSec - b.timeSec);
  if (sorted.length === 0) return '';
  // YouTube requires the first chapter to start at 00:00
  if (sorted[0].timeSec > 0) {
    sorted[0] = { ...sorted[0], timeSec: 0 };
  }
  return sorted
    .map((c) => `${formatYouTubeTimestamp(c.timeSec)} ${c.title.trim()}`)
    .join('\n');
}

export function buildYouTubeDescriptionWithChapters(
  baseDescription: string,
  chapters?: YouTubeChapterEntry[]
): string {
  const cleanBase = (baseDescription || '').trim();
  const chaptersBlock = formatYouTubeChaptersBlock(chapters ?? []);
  if (!chaptersBlock) return cleanBase.slice(0, 5000);
  const combined = cleanBase ? `${cleanBase}\n\nChapters:\n${chaptersBlock}` : `Chapters:\n${chaptersBlock}`;
  return combined.slice(0, 5000);
}

export function validateYouTubeDraftInput(input: {
  title: string;
  description: string;
  tags: string[];
  privacyStatus: string;
  videoSizeBytes: number;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const trimmedTitle = (input.title || '').trim();
  if (!trimmedTitle) {
    errors.push('Video title is required.');
  } else if (trimmedTitle.length > 100) {
    errors.push('YouTube video titles must be 100 characters or fewer.');
  }
  if ((input.description || '').length > 5000) {
    errors.push('YouTube descriptions must be 5,000 characters or fewer.');
  }
  if (input.privacyStatus !== 'private' && input.privacyStatus !== 'unlisted') {
    errors.push('Draft privacy status must be "private" or "unlisted".');
  }
  if (!Number.isFinite(input.videoSizeBytes) || input.videoSizeBytes <= 0) {
    errors.push('A rendered video file is required before uploading.');
  }
  return { valid: errors.length === 0, errors };
}

export async function publishYouTubeStudioDraft(
  input: YouTubeDraftPublishInput,
  callbacks?: {
    onProgress?: (pct: number, stage: 'initiating' | 'uploading' | 'captions' | 'done') => void;
    fetchImpl?: typeof fetch;
  }
): Promise<YouTubeDraftPublishResult> {
  const fetcher = callbacks?.fetchImpl ?? fetch;
  const validation = validateYouTubeDraftInput({
    title: input.title,
    description: input.description,
    tags: input.tags,
    privacyStatus: input.privacyStatus,
    videoSizeBytes: input.videoBlob.size,
  });
  if (!validation.valid) {
    throw new Error(validation.errors.join(' '));
  }
  if (!input.accessToken || !input.accessToken.trim()) {
    throw new Error('YouTube upload OAuth token is required.');
  }

  callbacks?.onProgress?.(5, 'initiating');

  const fullDescription = buildYouTubeDescriptionWithChapters(input.description, input.chapters);
  const cleanTags = input.tags
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean)
    .slice(0, 30);

  const metadata = {
    snippet: {
      title: input.title.trim().slice(0, 100),
      description: fullDescription,
      tags: cleanTags,
      categoryId: input.categoryId || '22',
    },
    status: {
      privacyStatus: input.privacyStatus,
      selfDeclaredMadeForKids: Boolean(input.madeForKids),
    },
  };

  const mimeType = input.videoBlob.type || 'video/mp4';

  // Step 1: Initiate YouTube Data API v3 Resumable Upload Session
  const initRes = await fetcher(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(input.videoBlob.size),
        'X-Upload-Content-Type': mimeType,
      },
      body: JSON.stringify(metadata),
    }
  );

  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(
      `YouTube upload initiation failed (${initRes.status}): ${errText.slice(0, 200) || initRes.statusText}`
    );
  }

  const uploadLocation = initRes.headers.get('location') || initRes.headers.get('Location');
  if (!uploadLocation) {
    throw new Error('YouTube API did not return a resumable upload session URL.');
  }

  // Step 2: Upload video bytes (chunked in 8 MB blocks for resilience and progress feedback)
  const CHUNK_SIZE = 8 * 1024 * 1024;
  const totalBytes = input.videoBlob.size;
  let offset = 0;
  let uploadedVideoId = '';

  while (offset < totalBytes) {
    const end = Math.min(totalBytes, offset + CHUNK_SIZE);
    const chunk = input.videoBlob.slice(offset, end);
    const putRes = await fetcher(uploadLocation, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
        'Content-Range': `bytes ${offset}-${end - 1}/${totalBytes}`,
      },
      body: chunk,
    });

    if (putRes.status === 308) {
      offset = end;
      const pct = Math.min(88, Math.round(10 + (offset / totalBytes) * 78));
      callbacks?.onProgress?.(pct, 'uploading');
      continue;
    }

    if (!putRes.ok) {
      const errText = await putRes.text().catch(() => '');
      throw new Error(
        `YouTube video chunk upload failed (${putRes.status}): ${errText.slice(0, 200) || putRes.statusText}`
      );
    }

    const bodyJson = (await putRes.json().catch(() => ({}))) as { id?: string };
    uploadedVideoId = bodyJson.id || '';
    offset = end;
    callbacks?.onProgress?.(90, 'uploading');
  }

  if (!uploadedVideoId) {
    throw new Error('YouTube upload completed but no video ID was returned.');
  }

  // Step 3: Optional SRT Caption Track Upload
  let captionUploaded = false;
  let captionError: string | undefined;

  if (input.srtCaptions && input.srtCaptions.trim().length > 0) {
    callbacks?.onProgress?.(93, 'captions');
    try {
      const boundary = `drivecut_srt_${Date.now().toString(36)}`;
      const captionMeta = JSON.stringify({
        snippet: {
          videoId: uploadedVideoId,
          language: input.captionLanguage || 'en',
          name: 'DriveCut Captions',
          isDraft: false,
        },
      });
      const multipartBody =
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${captionMeta}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: application/x-subrip\r\n\r\n` +
        `${input.srtCaptions.trim()}\r\n` +
        `--${boundary}--`;

      const capRes = await fetcher(
        'https://www.googleapis.com/upload/youtube/v3/captions?uploadType=multipart&part=snippet',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${input.accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: multipartBody,
        }
      );

      if (capRes.ok) {
        captionUploaded = true;
      } else {
        const capErr = await capRes.text().catch(() => '');
        captionError = `Captions skipped (${capRes.status}): ${capErr.slice(0, 120) || capRes.statusText}`;
      }
    } catch (err) {
      captionError = err instanceof Error ? err.message : 'Caption upload failed.';
    }
  }

  callbacks?.onProgress?.(100, 'done');
  return {
    videoId: uploadedVideoId,
    studioUrl: `https://studio.youtube.com/video/${encodeURIComponent(uploadedVideoId)}/edit`,
    watchUrl: `https://youtu.be/${encodeURIComponent(uploadedVideoId)}`,
    captionUploaded,
    captionError,
  };
}
