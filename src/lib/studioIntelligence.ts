import type { AspectRatioOption, TimelineClip } from '../types/drive';
import { getAuthHeaders } from './auth';

export type RetentionTargetPlatform = 'youtube-16x9' | 'shorts-reels-tiktok' | 'linkedin-square';

export interface RetentionIssue {
  id: string;
  timecodeSec: number;
  severity: 'high' | 'medium' | 'tip';
  title: string;
  detail: string;
}

export interface TimelineChapter {
  startSec: number;
  title: string;
}

export interface RetentionSubscores {
  hook: number;
  pacing: number;
  captions: number;
  audio: number;
  format: number;
}

export interface TimelineRetentionReport {
  overallScore: number;
  grade: 'S' | 'A' | 'B' | 'C';
  avgShotSec: number;
  totalDurationSec: number;
  subscores: RetentionSubscores;
  issues: RetentionIssue[];
  chapters: TimelineChapter[];
  sluggishClipIds: string[];
}

export interface AiViralAuditResult {
  hookDiagnosis: string;
  suggestedHooks: string[];
  recommendations: Array<{
    timecodeSec: number;
    title: string;
    action: string;
  }>;
  chapters: TimelineChapter[];
  model?: string;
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

export function formatYouTubeChapters(chapters: TimelineChapter[]): string {
  if (chapters.length === 0) return '00:00 Intro';
  return chapters
    .map((ch, idx) => `${formatChapterTimestamp(idx === 0 ? 0 : ch.startSec)} ${ch.title.trim()}`)
    .join('\n');
}

function cleanClipChapterLabel(fileName: string, overlayText: string, index: number): string {
  if (overlayText && overlayText.trim().length >= 3) {
    return overlayText.trim().slice(0, 48);
  }
  const stem = fileName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stem) return index === 0 ? 'Intro & Hook' : `Scene ${index + 1}`;
  const titled = stem.charAt(0).toUpperCase() + stem.slice(1);
  return index === 0 ? `Intro — ${titled.slice(0, 36)}` : titled.slice(0, 46);
}

export function analyzeTimelineRetention(params: {
  clips: TimelineClip[];
  aspectRatio: AspectRatioOption;
  targetPlatform: RetentionTargetPlatform;
  karaokeCaptionsEnabled: boolean;
  karaokeWordCount?: number;
  hasBackgroundAudio?: boolean;
  silentPercent?: number;
}): TimelineRetentionReport {
  const {
    clips,
    aspectRatio,
    targetPlatform,
    karaokeCaptionsEnabled,
    karaokeWordCount = 0,
    hasBackgroundAudio = false,
    silentPercent,
  } = params;

  if (clips.length === 0) {
    return {
      overallScore: 0,
      grade: 'C',
      avgShotSec: 0,
      totalDurationSec: 0,
      subscores: { hook: 0, pacing: 0, captions: 0, audio: 0, format: 0 },
      issues: [
        {
          id: 'empty-timeline',
          timecodeSec: 0,
          severity: 'high',
          title: 'Add clips to audit retention',
          detail: 'Drop at least one video or image clip onto the timeline to run diagnostics.',
        },
      ],
      chapters: [{ startSec: 0, title: 'Intro' }],
      sluggishClipIds: [],
    };
  }

  let cursor = 0;
  const segments = clips.map((clip, idx) => {
    const start = cursor;
    const end = cursor + clip.durationSec;
    cursor = end;
    return { clip, idx, start, end };
  });
  const totalDurationSec = Number(cursor.toFixed(2));
  const avgShotSec = Number((totalDurationSec / clips.length).toFixed(2));
  const isShortForm = targetPlatform === 'shorts-reels-tiktok';
  const maxIdealShotSec = isShortForm ? 4.2 : 8.5;

  const issues: RetentionIssue[] = [];
  const sluggishClipIds: string[] = [];

  // 1. Opening 3-second Hook Score
  let hookScore = 52;
  const firstClip = clips[0];
  const hasOpeningText = Boolean(firstClip.overlayText?.trim()) || (karaokeCaptionsEnabled && karaokeWordCount > 0);
  if (hasOpeningText) {
    hookScore += 24;
  } else {
    issues.push({
      id: 'missing-hook-title',
      timecodeSec: 0,
      severity: 'high',
      title: 'Missing visual hook in first 3 seconds',
      detail: 'Add a punchy opening headline or enable animated karaoke captions on Clip #1 to stop scroll-past.',
    });
  }
  if (firstClip.motion && firstClip.motion !== 'static') {
    hookScore += 12;
  } else {
    issues.push({
      id: 'static-hook',
      timecodeSec: 0,
      severity: 'tip',
      title: 'Static opening shot',
      detail: 'Apply a subtle Zoom-In or dynamic motion on Clip #1 for immediate visual momentum.',
    });
  }
  if (firstClip.durationSec <= (isShortForm ? 3.5 : 5.5)) {
    hookScore += 12;
  } else {
    issues.push({
      id: 'long-hook',
      timecodeSec: 0,
      severity: 'medium',
      title: `Opening shot runs ${firstClip.durationSec.toFixed(1)}s`,
      detail: `Trim Clip #1 under ${isShortForm ? '3.5s' : '5.5s'} so the first visual cut happens before viewer drop-off.`,
    });
  }
  hookScore = Math.min(100, hookScore);

  // 2. Pacing Rhythm Score
  let pacingScore = 96;
  for (const seg of segments) {
    if (seg.clip.durationSec > maxIdealShotSec) {
      sluggishClipIds.push(seg.clip.id);
      pacingScore -= isShortForm ? 16 : 12;
      if (issues.length < 8) {
        issues.push({
          id: `slow-clip-${seg.clip.id}`,
          timecodeSec: Number(seg.start.toFixed(1)),
          severity: 'medium',
          title: `Clip #${seg.idx + 1} holds for ${seg.clip.durationSec.toFixed(1)}s`,
          detail: `Use "Boost Pacing" or add a B-roll cutaway so no single shot stalls past ${maxIdealShotSec}s.`,
        });
      }
    }
  }
  if (clips.length === 1 && totalDurationSec > maxIdealShotSec) {
    pacingScore -= 10;
  }
  pacingScore = Math.max(30, Math.min(100, pacingScore));

  // 3. Captions & Accessibility Score
  const clipsWithOverlay = clips.filter((c) => Boolean(c.overlayText?.trim())).length;
  const overlayCoverage = clipsWithOverlay / clips.length;
  let captionsScore = karaokeCaptionsEnabled
    ? 98
    : Math.round(35 + overlayCoverage * 55);
  if (!karaokeCaptionsEnabled && overlayCoverage < 0.5) {
    issues.push({
      id: 'low-captions',
      timecodeSec: 0,
      severity: isShortForm ? 'high' : 'medium',
      title: 'Low on-screen caption coverage',
      detail: 'Over 65% of mobile viewers watch muted first. Enable Karaoke Captions or add lower-third callouts.',
    });
  }
  captionsScore = Math.min(100, captionsScore);

  // 4. Audio Energy & Silence Score
  let audioScore = 76;
  const unmutedVideoClips = clips.filter((c) => !c.muted && c.file.mimeType.startsWith('video/')).length;
  if (hasBackgroundAudio || unmutedVideoClips > 0) {
    audioScore += 14;
  } else {
    audioScore -= 18;
    issues.push({
      id: 'silent-mix',
      timecodeSec: 0,
      severity: 'medium',
      title: 'No active audio bed detected',
      detail: 'Add a background music track or unmute source video clips to prevent silent drop-offs.',
    });
  }
  if (typeof silentPercent === 'number' && Number.isFinite(silentPercent)) {
    if (silentPercent > 35) {
      audioScore -= 22;
      issues.push({
        id: 'high-silence',
        timecodeSec: 0,
        severity: 'high',
        title: `${silentPercent}% of timeline is silent`,
        detail: 'Run Smart Cut Silence or Transcript Filler Removal to tighten dead air.',
      });
    } else if (silentPercent <= 12) {
      audioScore += 10;
    }
  }
  audioScore = Math.max(25, Math.min(100, audioScore));

  // 5. Platform Format Fit Score
  const expectedAspect: AspectRatioOption =
    targetPlatform === 'shorts-reels-tiktok'
      ? '9:16'
      : targetPlatform === 'linkedin-square'
        ? '1:1'
        : '16:9';
  let formatScore = aspectRatio === expectedAspect ? 96 : 54;
  if (aspectRatio !== expectedAspect) {
    issues.push({
      id: 'aspect-mismatch',
      timecodeSec: 0,
      severity: 'high',
      title: `Canvas is ${aspectRatio} (target expects ${expectedAspect})`,
      detail: `Switch aspect ratio to ${expectedAspect} or queue an auto-reframed export in Publish Hub.`,
    });
  }
  if (isShortForm && totalDurationSec > 60) {
    formatScore = Math.max(40, formatScore - 22);
    issues.push({
      id: 'short-over-60s',
      timecodeSec: 60,
      severity: 'high',
      title: `Cut exceeds 60s Shorts cap (${totalDurationSec.toFixed(1)}s)`,
      detail: 'Trim or boost pacing to land under 59s for YouTube Shorts eligibility.',
    });
  }

  const overallScore = Math.round(
    hookScore * 0.28 +
      pacingScore * 0.24 +
      captionsScore * 0.18 +
      audioScore * 0.15 +
      formatScore * 0.15
  );
  const grade: 'S' | 'A' | 'B' | 'C' =
    overallScore >= 90 ? 'S' : overallScore >= 78 ? 'A' : overallScore >= 62 ? 'B' : 'C';

  // Generate clean YouTube chapters from clip transitions (merged so chapters are spaced sensibly)
  const chapters: TimelineChapter[] = [];
  const minGapSec = totalDurationSec >= 30 ? 6 : 2;
  for (const seg of segments) {
    if (
      chapters.length === 0 ||
      seg.start - chapters[chapters.length - 1].startSec >= minGapSec
    ) {
      chapters.push({
        startSec: chapters.length === 0 ? 0 : Number(seg.start.toFixed(1)),
        title: cleanClipChapterLabel(seg.clip.file.name, seg.clip.overlayText, seg.idx),
      });
    }
    if (chapters.length >= 10) break;
  }

  return {
    overallScore,
    grade,
    avgShotSec,
    totalDurationSec,
    subscores: {
      hook: hookScore,
      pacing: pacingScore,
      captions: captionsScore,
      audio: audioScore,
      format: formatScore,
    },
    issues,
    chapters,
    sluggishClipIds,
  };
}

/**
 * Computes undoable clip duration patches to tighten slow shots down to viral pacing.
 */
export function computePacingBoostPatches(
  clips: TimelineClip[],
  maxShotSec = 3.8
): Array<{
  clipId: string;
  previousPatch: Partial<TimelineClip>;
  nextPatch: Partial<TimelineClip>;
}> {
  const safeCap = Math.max(1.2, Math.min(12, maxShotSec));
  const patches: Array<{
    clipId: string;
    previousPatch: Partial<TimelineClip>;
    nextPatch: Partial<TimelineClip>;
  }> = [];

  for (const clip of clips) {
    if (clip.durationSec > safeCap + 0.15) {
      patches.push({
        clipId: clip.id,
        previousPatch: { durationSec: clip.durationSec },
        nextPatch: { durationSec: Number(safeCap.toFixed(1)) },
      });
    }
  }
  return patches;
}

export async function requestAiViralAudit(payload: {
  projectTitle: string;
  aspectRatio: AspectRatioOption;
  targetPlatform: RetentionTargetPlatform;
  totalDurationSec: number;
  clips: Array<{
    name: string;
    startSec: number;
    durationSec: number;
    overlayText?: string;
    motion?: string;
  }>;
}): Promise<AiViralAuditResult> {
  const authHeaders = await getAuthHeaders();
  const res = await fetch('/api/gemini/viral-audit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<AiViralAuditResult> & {
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || `AI retention audit failed (${res.status}).`);
  }
  return {
    hookDiagnosis: data.hookDiagnosis || 'Strong foundation; punch up your opening 3 seconds.',
    suggestedHooks: Array.isArray(data.suggestedHooks) ? data.suggestedHooks : [],
    recommendations: Array.isArray(data.recommendations) ? data.recommendations : [],
    chapters: Array.isArray(data.chapters) ? data.chapters : [],
    model: data.model,
  };
}
