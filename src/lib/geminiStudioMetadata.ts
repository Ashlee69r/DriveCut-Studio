import { TimelineClip } from '../types/drive';
import { getAuthHeaders } from './auth';
import { formatSrtSubtitles, formatVttSubtitles, SubtitleCue } from './subtitlesAndChapters';

export interface GeneratedStudioCaption {
  clipIndex: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface GeneratedStudioMetadata {
  youtubeTitles: string[];
  description: string;
  hashtags: string[];
  hookSuggestion: string;
  captions: GeneratedStudioCaption[];
  model?: string;
}

export async function generateStudioCaptionsAndMetadata(params: {
  projectName?: string;
  clips: ReadonlyArray<TimelineClip>;
  tone?: string;
}): Promise<GeneratedStudioMetadata> {
  let cursor = 0;
  const clipPayload = params.clips.map((clip, index) => {
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((cursor + clip.durationSec).toFixed(2));
    cursor += clip.durationSec;
    return {
      index,
      name: clip.file.name,
      mediaKind: clip.mediaKind,
      startSec,
      endSec,
      durationSec: Number(clip.durationSec.toFixed(2)),
      overlayText: clip.overlayText || '',
    };
  });

  const authHeaders = await getAuthHeaders();
  const response = await fetch('/api/gemini/studio-metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify({
      projectName: params.projectName || 'DriveCut Project',
      tone: params.tone || 'Engaging creator',
      clips: clipPayload,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const msg =
      typeof data.error === 'string' && data.error.trim()
        ? data.error
        : `Metadata generation failed (${response.status}).`;
    throw new Error(msg);
  }

  return data as unknown as GeneratedStudioMetadata;
}

export function buildSrtFromAiCaptions(captions: ReadonlyArray<GeneratedStudioCaption>): string {
  const cues: SubtitleCue[] = captions.map((c, idx) => ({
    index: idx + 1,
    startSec: c.startSec,
    endSec: c.endSec,
    text: c.text,
  }));
  return formatSrtSubtitles(cues);
}

export function buildVttFromAiCaptions(captions: ReadonlyArray<GeneratedStudioCaption>): string {
  const cues: SubtitleCue[] = captions.map((c, idx) => ({
    index: idx + 1,
    startSec: c.startSec,
    endSec: c.endSec,
    text: c.text,
  }));
  return formatVttSubtitles(cues);
}
