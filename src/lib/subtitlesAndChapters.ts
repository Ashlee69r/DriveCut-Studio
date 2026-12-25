import { TimelineClip } from '../types/drive';

export interface TimelineChapter {
  index: number;
  startSec: number;
  endSec: number;
  timestamp: string;
  title: string;
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

function stripFileExtension(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

export function formatChapterTimestamp(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatSrtTimestamp(seconds: number): string {
  const safeMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const hrs = Math.floor(safeMs / 3_600_000);
  const mins = Math.floor((safeMs % 3_600_000) / 60_000);
  const secs = Math.floor((safeMs % 60_000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export function formatVttTimestamp(seconds: number): string {
  return formatSrtTimestamp(seconds).replace(',', '.');
}

/**
 * Generates timestamped chapter markers from timeline clip boundaries.
 */
export function buildTimelineChapters(
  clips: ReadonlyArray<TimelineClip>
): TimelineChapter[] {
  const chapters: TimelineChapter[] = [];
  let cursor = 0;

  clips.forEach((clip, idx) => {
    const dur = Math.max(0.1, Number.isFinite(clip.durationSec) ? clip.durationSec : 0);
    const startSec = Number(cursor.toFixed(2));
    const endSec = Number((cursor + dur).toFixed(2));
    const overlayTitle = clip.overlayText.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    const fallbackTitle = stripFileExtension(clip.file.name) || `Clip ${idx + 1}`;

    chapters.push({
      index: idx + 1,
      startSec,
      endSec,
      timestamp: formatChapterTimestamp(startSec),
      title: overlayTitle || fallbackTitle,
    });
    cursor += dur;
  });

  return chapters;
}

export function formatYouTubeChapters(chapters: ReadonlyArray<TimelineChapter>): string {
  return chapters.map((ch) => `${ch.timestamp} ${ch.title}`).join('\n');
}

/**
 * Extracts caption cues from timeline clips (using overlayText, or optionally falling back
 * to clip titles when `includeUntextedClips` is true).
 */
export function buildSubtitleCuesFromClips(
  clips: ReadonlyArray<TimelineClip>,
  options: { includeUntextedClips?: boolean } = {}
): SubtitleCue[] {
  const { includeUntextedClips = false } = options;
  const cues: SubtitleCue[] = [];
  let cursor = 0;

  for (const clip of clips) {
    const dur = Math.max(0.1, Number.isFinite(clip.durationSec) ? clip.durationSec : 0);
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + dur).toFixed(3));
    const text =
      clip.overlayText.trim() ||
      (includeUntextedClips ? stripFileExtension(clip.file.name) : '');

    if (text) {
      cues.push({
        index: cues.length + 1,
        startSec,
        endSec,
        text,
      });
    }
    cursor += dur;
  }

  return cues;
}

export function formatSrtSubtitles(cues: ReadonlyArray<SubtitleCue>): string {
  return cues
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
}

export function formatVttSubtitles(cues: ReadonlyArray<SubtitleCue>): string {
  const body = cues
    .map(
      (cue) =>
        `${formatVttTimestamp(cue.startSec)} --> ${formatVttTimestamp(cue.endSec)}\n${cue.text}`
    )
    .join('\n\n');
  return body ? `WEBVTT\n\n${body}\n` : 'WEBVTT\n';
}
