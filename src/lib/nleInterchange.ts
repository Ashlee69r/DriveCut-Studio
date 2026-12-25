import type { AspectRatioOption, TimelineClip } from '../types/drive';
import {
  clampTransitionDurationSec,
  getTransitionMeta,
} from './studioTransitions';

export type NleFrameRate = 24 | 25 | 30 | 60;

export interface NleInterchangeOptions {
  projectName: string;
  aspectRatio: AspectRatioOption;
  fps?: NleFrameRate;
}

export function getNleDimensions(aspectRatio: AspectRatioOption): {
  width: number;
  height: number;
} {
  if (aspectRatio === '9:16') return { width: 1080, height: 1920 };
  if (aspectRatio === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

export function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function sanitizeEdlText(raw: string, maxLen = 80): string {
  return raw.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Converts seconds into non-drop-frame SMPTE timecode `HH:MM:SS:FF`.
 */
export function formatSmpteTimecode(seconds: number, fps: NleFrameRate = 30): string {
  const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalFrames = Math.round(safeSec * fps);
  const frames = totalFrames % fps;
  const totalWholeSec = Math.floor(totalFrames / fps);
  const secs = totalWholeSec % 60;
  const mins = Math.floor(totalWholeSec / 60) % 60;
  const hrs = Math.floor(totalWholeSec / 3600);
  return [
    String(hrs).padStart(2, '0'),
    String(mins).padStart(2, '0'),
    String(secs).padStart(2, '0'),
    String(frames).padStart(2, '0'),
  ].join(':');
}

function secondsToFrames(seconds: number, fps: NleFrameRate): number {
  const safeSec = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return Math.max(1, Math.round(safeSec * fps));
}

function buildReelName(index: number): string {
  return `DC${String(index + 1).padStart(3, '0')}`;
}

/**
 * Generates an industry-standard CMX 3600 Edit Decision List (.edl) compatible with
 * DaVinci Resolve, Adobe Premiere Pro, Avid Media Composer, and Final Cut Pro.
 */
export function buildCmx3600Edl(
  clips: ReadonlyArray<TimelineClip>,
  options: NleInterchangeOptions
): string {
  const fps: NleFrameRate = options.fps ?? 30;
  const title = sanitizeEdlText(options.projectName || 'DRIVECUT_SEQUENCE', 64).toUpperCase();
  const lines: string[] = [
    `TITLE: ${title}`,
    'FCM: NON-DROP FRAME',
    '',
  ];

  // Record timeline starts at standard 01:00:00:00 (3600s) for NLE convention
  const RECORD_ORIGIN_SEC = 3600;
  let recordCursorSec = RECORD_ORIGIN_SEC;

  clips.forEach((clip, index) => {
    const eventNum = String(index + 1).padStart(3, '0');
    const reel = buildReelName(index);
    const duration = Math.max(0.1, Number.isFinite(clip.durationSec) ? clip.durationSec : 1);
    const srcInSec = Math.max(0, Number.isFinite(clip.sourceStartSec) ? clip.sourceStartSec : 0);
    const srcOutSec = srcInSec + duration;
    const recInSec = recordCursorSec;
    const recOutSec = recInSec + duration;
    recordCursorSec = recOutSec;

    const hasInterClipTransition = index > 0 && clip.transition !== 'cut';
    const transMeta = getTransitionMeta(clip.transition);
    const transDurSec = clampTransitionDurationSec(clip.transitionDurationSec);
    const transFrames = Math.min(99, Math.max(1, Math.round(fps * transDurSec)));
    const paddedTransFrames = String(transFrames).padStart(3, '0');
    const editCode = !hasInterClipTransition
      ? 'C        '
      : transMeta.category === 'fade'
        ? `D    ${paddedTransFrames}`
        : `W001 ${paddedTransFrames}`;
    const trackCode = clip.muted ? 'V    ' : 'AA/V ';

    lines.push(
      `${eventNum}  ${reel.padEnd(8, ' ')} ${trackCode} ${editCode} ${formatSmpteTimecode(srcInSec, fps)} ${formatSmpteTimecode(srcOutSec, fps)} ${formatSmpteTimecode(recInSec, fps)} ${formatSmpteTimecode(recOutSec, fps)}`
    );
    lines.push(`* FROM CLIP NAME: ${sanitizeEdlText(clip.file.name || `Clip_${index + 1}`, 120)}`);
    if (
      clip.transition !== 'cut' &&
      (index > 0 || clip.transition === 'fade-black' || clip.transition === 'fade-white')
    ) {
      lines.push(
        `* DRIVECUT TRANSITION: ${sanitizeEdlText(transMeta.label, 60)} (${clip.transition}, ${transDurSec.toFixed(2)}s)`
      );
    }
    if (clip.overlayText && clip.overlayText.trim()) {
      lines.push(`* COMMENT: CAPTION "${sanitizeEdlText(clip.overlayText, 100)}"`);
    }
    if (clip.file.id) {
      lines.push(`* DRIVECUT SOURCE ID: ${sanitizeEdlText(clip.file.id, 120)}`);
    }
    lines.push('');
  });

  return lines.join('\n').trimEnd() + '\n';
}

/**
 * Generates an FCPXML v1.9 timeline file for direct import into DaVinci Resolve and Final Cut Pro.
 */
export function buildFcpxmlDocument(
  clips: ReadonlyArray<TimelineClip>,
  options: NleInterchangeOptions
): string {
  const fps: NleFrameRate = options.fps ?? 30;
  const { width, height } = getNleDimensions(options.aspectRatio);
  const projectTitle = escapeXml(sanitizeEdlText(options.projectName || 'DriveCut Studio Sequence', 100));
  const totalFrames = clips.reduce(
    (sum, clip) => sum + secondsToFrames(clip.durationSec, fps),
    0
  );

  const assetXml: string[] = [];
  const spineXml: string[] = [];
  let offsetFrames = 0;

  clips.forEach((clip, idx) => {
    const assetId = `r${idx + 2}`;
    const clipFrames = secondsToFrames(clip.durationSec, fps);
    const startFrames = Math.max(0, Math.round((clip.sourceStartSec || 0) * fps));
    const sourceTotalFrames = Math.max(
      startFrames + clipFrames,
      secondsToFrames(clip.sourceDurationSec || clip.durationSec, fps)
    );
    const safeName = escapeXml(sanitizeEdlText(clip.file.name || `Clip ${idx + 1}`, 120));
    const safeSrc = escapeXml(`file:///DriveCut/${encodeURIComponent(clip.file.name || `clip-${idx + 1}.mp4`)}`);

    assetXml.push(
      `    <asset id="${assetId}" name="${safeName}" uid="${escapeXml(clip.file.id || `asset-${idx + 1}`)}" start="0/${fps}s" duration="${sourceTotalFrames}/${fps}s" hasVideo="1" hasAudio="${clip.muted ? '0' : '1'}" format="r1">`,
      `      <media-rep kind="original-media" src="${safeSrc}"/>`,
      `    </asset>`
    );

    if (idx > 0 && clip.transition !== 'cut') {
      const transMeta = getTransitionMeta(clip.transition);
      const transFrames = secondsToFrames(clampTransitionDurationSec(clip.transitionDurationSec), fps);
      spineXml.push(
        `          <transition name="${escapeXml(transMeta.label)}" offset="${offsetFrames}/${fps}s" duration="${transFrames}/${fps}s"/>`
      );
    }

    const markerXml =
      clip.overlayText && clip.overlayText.trim()
        ? `\n            <marker start="${startFrames}/${fps}s" duration="1/${fps}s" value="${escapeXml(sanitizeEdlText(clip.overlayText, 100))}"/>`
        : '';

    spineXml.push(
      `          <asset-clip name="${safeName}" ref="${assetId}" offset="${offsetFrames}/${fps}s" start="${startFrames}/${fps}s" duration="${clipFrames}/${fps}s" format="r1">${markerXml}${markerXml ? '\n          ' : ''}</asset-clip>`
    );

    offsetFrames += clipFrames;
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE fcpxml>',
    '<fcpxml version="1.9">',
    '  <resources>',
    `    <format id="r1" name="FFVideoFormat${height}p${fps}" frameDuration="1/${fps}s" width="${width}" height="${height}"/>`,
    ...assetXml,
    '  </resources>',
    '  <library>',
    `    <event name="${projectTitle}">`,
    `      <project name="${projectTitle}">`,
    `        <sequence format="r1" duration="${Math.max(1, totalFrames)}/${fps}s" tcStart="0s" tcFormat="NDF">`,
    '          <spine>',
    ...spineXml,
    '          </spine>',
    '        </sequence>',
    '      </project>',
    '    </event>',
    '  </library>',
    '</fcpxml>',
    '',
  ].join('\n');
}

/**
 * Generates an Adobe Premiere Pro XMEML v5 (.xml) sequence file for direct NLE round-tripping.
 */
export function buildPremiereXmlDocument(
  clips: ReadonlyArray<TimelineClip>,
  options: NleInterchangeOptions
): string {
  const fps: NleFrameRate = options.fps ?? 30;
  const { width, height } = getNleDimensions(options.aspectRatio);
  const projectTitle = escapeXml(sanitizeEdlText(options.projectName || 'DriveCut Studio Sequence', 100));
  const totalFrames = clips.reduce(
    (sum, clip) => sum + secondsToFrames(clip.durationSec, fps),
    0
  );

  const clipItemsXml: string[] = [];
  let timelineFrame = 0;

  clips.forEach((clip, idx) => {
    const clipFrames = secondsToFrames(clip.durationSec, fps);
    const inFrame = Math.max(0, Math.round((clip.sourceStartSec || 0) * fps));
    const outFrame = inFrame + clipFrames;
    const startFrame = timelineFrame;
    const endFrame = timelineFrame + clipFrames;
    timelineFrame = endFrame;

    const safeName = escapeXml(sanitizeEdlText(clip.file.name || `Clip ${idx + 1}`, 120));
    const fileId = `file-${idx + 1}`;
    const safeUrl = escapeXml(`file://localhost/DriveCut/${encodeURIComponent(clip.file.name || `clip-${idx + 1}.mp4`)}`);

    const markerBlock =
      clip.overlayText && clip.overlayText.trim()
        ? [
            '          <marker>',
            `            <name>${escapeXml(sanitizeEdlText(clip.overlayText, 80))}</name>`,
            '            <comment>DriveCut Studio Caption</comment>',
            `            <in>${inFrame}</in>`,
            '            <out>-1</out>',
            '          </marker>',
          ].join('\n')
        : '';

    if (idx > 0 && clip.transition !== 'cut') {
      const transMeta = getTransitionMeta(clip.transition);
      const transFrames = secondsToFrames(clampTransitionDurationSec(clip.transitionDurationSec), fps);
      const halfTrans = Math.floor(transFrames / 2);
      const transStart = Math.max(0, startFrame - halfTrans);
      const transEnd = transStart + transFrames;
      clipItemsXml.push(
        [
          `        <transitionitem>`,
          `          <start>${transStart}</start>`,
          `          <end>${transEnd}</end>`,
          `          <alignment>center</alignment>`,
          `          <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`,
          `          <effect>`,
          `            <name>${escapeXml(transMeta.label)}</name>`,
          `            <effectid>${escapeXml(clip.transition)}</effectid>`,
          `            <effectcategory>Video Transitions</effectcategory>`,
          `            <effecttype>transition</effecttype>`,
          `            <mediatype>video</mediatype>`,
          `          </effect>`,
          `        </transitionitem>`,
        ].join('\n')
      );
    }

    clipItemsXml.push(
      [
        `        <clipitem id="clipitem-${idx + 1}">`,
        `          <name>${safeName}</name>`,
        `          <duration>${clipFrames}</duration>`,
        `          <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`,
        `          <start>${startFrame}</start>`,
        `          <end>${endFrame}</end>`,
        `          <in>${inFrame}</in>`,
        `          <out>${outFrame}</out>`,
        `          <file id="${fileId}">`,
        `            <name>${safeName}</name>`,
        `            <pathurl>${safeUrl}</pathurl>`,
        `            <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`,
        `            <duration>${Math.max(outFrame, secondsToFrames(clip.sourceDurationSec || clip.durationSec, fps))}</duration>`,
        '          </file>',
        markerBlock,
        '        </clipitem>',
      ]
        .filter(Boolean)
        .join('\n')
    );
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE xmeml>',
    '<xmeml version="5">',
    '  <sequence id="drivecut-sequence-1">',
    `    <name>${projectTitle}</name>`,
    `    <duration>${Math.max(1, totalFrames)}</duration>`,
    `    <rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`,
    '    <media>',
    '      <video>',
    '        <format>',
    '          <samplecharacteristics>',
    `            <width>${width}</width>`,
    `            <height>${height}</height>`,
    '          </samplecharacteristics>',
    '        </format>',
    '        <track>',
    ...clipItemsXml,
    '        </track>',
    '      </video>',
    '    </media>',
    '  </sequence>',
    '</xmeml>',
    '',
  ].join('\n');
}
