import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCmx3600Edl,
  buildFcpxmlDocument,
  buildPremiereXmlDocument,
  escapeXml,
  formatSmpteTimecode,
  getNleDimensions,
} from '../nleInterchange';
import type { TimelineClip } from '../../types/drive';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-1',
    assetId: 'asset-1',
    file: {
      id: 'drive-file-123',
      name: 'Intro_Shot_A.mp4',
      mimeType: 'video/mp4',
      size: '1048576',
    },
    mediaKind: 'video',
    durationSec: 4,
    sourceStartSec: 1.5,
    sourceDurationSec: 12,
    transition: 'cut',
    motion: 'static',
    overlayText: 'Welcome to DriveCut',
    overlayPosition: 'lower-third',
    muted: false,
    ...overrides,
  };
}

describe('NLE Interchange Export (CMX 3600 EDL, FCPXML, Premiere XML)', () => {
  it('formats SMPTE non-drop-frame timecodes across frame rates', () => {
    assert.equal(formatSmpteTimecode(0, 30), '00:00:00:00');
    assert.equal(formatSmpteTimecode(1.5, 30), '00:00:01:15');
    assert.equal(formatSmpteTimecode(3600, 24), '01:00:00:00');
    assert.equal(formatSmpteTimecode(65.25, 24), '00:01:05:06');
    assert.equal(formatSmpteTimecode(-5, 60), '00:00:00:00');
  });

  it('resolves output dimensions for 16:9, 9:16, and 1:1 canvases', () => {
    assert.deepEqual(getNleDimensions('16:9'), { width: 1920, height: 1080 });
    assert.deepEqual(getNleDimensions('9:16'), { width: 1080, height: 1920 });
    assert.deepEqual(getNleDimensions('1:1'), { width: 1080, height: 1080 });
  });

  it('escapes XML special characters safely', () => {
    assert.equal(
      escapeXml(`Intro <script>& "Quotes" 'Single'`),
      'Intro &lt;script&gt;&amp; &quot;Quotes&quot; &apos;Single&apos;'
    );
  });

  it('generates valid CMX 3600 EDL with record timecodes, dissolves, and clip comments', () => {
    const clips = [
      makeClip({ id: 'c1', durationSec: 4, sourceStartSec: 1, transition: 'cut' }),
      makeClip({
        id: 'c2',
        file: { id: 'drive-file-456', name: 'B-Roll_City.mp4', mimeType: 'video/mp4' },
        durationSec: 3.5,
        sourceStartSec: 0,
        transition: 'crossfade',
        muted: true,
        overlayText: 'Fast Cuts',
      }),
    ];

    const edl = buildCmx3600Edl(clips, {
      projectName: 'Launch Reel',
      aspectRatio: '16:9',
      fps: 30,
    });

    assert.ok(edl.includes('TITLE: LAUNCH REEL'));
    assert.ok(edl.includes('FCM: NON-DROP FRAME'));
    assert.ok(edl.includes('001  DC001    AA/V  C         00:00:01:00 00:00:05:00 01:00:00:00 01:00:04:00'));
    assert.ok(edl.includes('002  DC002    V     D    015 00:00:00:00 00:00:03:15 01:00:04:00 01:00:07:15'));
    assert.ok(edl.includes('* FROM CLIP NAME: B-Roll_City.mp4'));
    assert.ok(edl.includes('* COMMENT: CAPTION "Fast Cuts"'));
  });

  it('generates valid FCPXML v1.9 with escaped attributes and markers', () => {
    const clips = [
      makeClip({
        file: { id: 'f1', name: 'Hero & Title <1>.mp4', mimeType: 'video/mp4' },
        durationSec: 5,
        sourceStartSec: 2,
        overlayText: 'Hook "A" & B',
      }),
    ];

    const xml = buildFcpxmlDocument(clips, {
      projectName: 'Q4 <Promo> & Launch',
      aspectRatio: '9:16',
      fps: 24,
    });

    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('<fcpxml version="1.9">'));
    assert.ok(xml.includes('width="1080" height="1920"'));
    assert.ok(xml.includes('name="Q4 &lt;Promo&gt; &amp; Launch"'));
    assert.ok(xml.includes('start="48/24s" duration="120/24s"'));
    assert.ok(xml.includes('value="Hook &quot;A&quot; &amp; B"'));
    assert.ok(!xml.includes('<Promo>'));
  });

  it('generates valid Adobe Premiere Pro XMEML v5 with sequence tracks and markers', () => {
    const clips = [
      makeClip({ durationSec: 2, sourceStartSec: 1 }),
      makeClip({
        id: 'c2',
        file: { id: 'f2', name: 'Outro.mp4', mimeType: 'video/mp4' },
        durationSec: 3,
        sourceStartSec: 0,
        overlayText: '',
      }),
    ];

    const xml = buildPremiereXmlDocument(clips, {
      projectName: 'Premiere Sequence',
      aspectRatio: '16:9',
      fps: 30,
    });

    assert.ok(xml.includes('<xmeml version="5">'));
    assert.ok(xml.includes('<duration>150</duration>'));
    assert.ok(xml.includes('<start>0</start>'));
    assert.ok(xml.includes('<end>60</end>'));
    assert.ok(xml.includes('<start>60</start>'));
    assert.ok(xml.includes('<end>150</end>'));
    assert.ok(xml.includes('<name>Welcome to DriveCut</name>'));
  });

  it('exports slide, wipe, and fade transitions with custom durations across EDL, FCPXML, and Premiere XML', () => {
    const clips = [
      makeClip({ id: 'c1', durationSec: 4, sourceStartSec: 0, transition: 'fade-black', transitionDurationSec: 0.75 }),
      makeClip({
        id: 'c2',
        file: { id: 'f2', name: 'Slide_B.mp4', mimeType: 'video/mp4' },
        durationSec: 4,
        sourceStartSec: 0,
        transition: 'slide-left',
        transitionDurationSec: 1.0,
      }),
      makeClip({
        id: 'c3',
        file: { id: 'f3', name: 'Wipe_C.mp4', mimeType: 'video/mp4' },
        durationSec: 4,
        sourceStartSec: 0,
        transition: 'wipe-right',
        transitionDurationSec: 0.6,
      }),
    ];

    const edl = buildCmx3600Edl(clips, { projectName: 'Transitions Test', aspectRatio: '16:9', fps: 30 });
    assert.ok(edl.includes('W001 030'));
    assert.ok(edl.includes('W001 018'));
    assert.ok(edl.includes('* DRIVECUT TRANSITION: Slide Left (slide-left, 1.00s)'));
    assert.ok(edl.includes('* DRIVECUT TRANSITION: Wipe Right (wipe-right, 0.60s)'));

    const fcpxml = buildFcpxmlDocument(clips, { projectName: 'Transitions Test', aspectRatio: '16:9', fps: 30 });
    assert.ok(fcpxml.includes('<transition name="Slide Left" offset="120/30s" duration="30/30s"/>'));
    assert.ok(fcpxml.includes('<transition name="Wipe Right" offset="240/30s" duration="18/30s"/>'));

    const premiere = buildPremiereXmlDocument(clips, { projectName: 'Transitions Test', aspectRatio: '16:9', fps: 30 });
    assert.ok(premiere.includes('<transitionitem>'));
    assert.ok(premiere.includes('<effectid>slide-left</effectid>'));
    assert.ok(premiere.includes('<effectid>wipe-right</effectid>'));
  });
});
