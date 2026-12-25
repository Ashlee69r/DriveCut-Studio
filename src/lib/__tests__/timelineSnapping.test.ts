import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectMultiTrackSnapTargets,
  DEFAULT_TIMELINE_SNAP_SETTINGS,
  findClipTrimSnapMatch,
  findMultiTrackBlockMoveSnapMatch,
  findMultiTrackEdgeSnapMatch,
  findPlayheadSnapMatch,
  loadTimelineSnapEnabled,
  loadTimelineSnapSettings,
  resolveClipOverlayRange,
  saveTimelineSnapSettings,
  TimelineSnapSettings,
} from '../timelineHistory';

describe('Multi-Track Magnetic Snapping & Visual Alignment Guides', () => {
  describe('resolveClipOverlayRange', () => {
    it('defaults to the full clip duration when timing offsets are omitted', () => {
      const range = resolveClipOverlayRange({ durationSec: 6 });
      assert.deepEqual(range, {
        startOffsetSec: 0,
        durationSec: 6,
        endOffsetSec: 6,
      });
    });

    it('clamps out-of-bounds start offsets and durations within clip length', () => {
      const range = resolveClipOverlayRange({
        durationSec: 5,
        overlayStartOffsetSec: 4.5,
        overlayDurationSec: 3,
      });
      assert.equal(range.startOffsetSec, 4.5);
      assert.equal(range.durationSec, 0.5);
      assert.equal(range.endOffsetSec, 5);
    });

    it('normalizes negative start offsets and tiny durations safely', () => {
      const range = resolveClipOverlayRange({
        durationSec: 4,
        overlayStartOffsetSec: -2,
        overlayDurationSec: 0.05,
      });
      assert.equal(range.startOffsetSec, 0);
      assert.equal(range.durationSec, 0.2);
      assert.equal(range.endOffsetSec, 0.2);
    });
  });

  describe('collectMultiTrackSnapTargets', () => {
    const sampleParams = {
      playheadSec: 3.5,
      clipSegments: [
        { startSec: 0, endSec: 4, clipId: 'c1' },
        { startSec: 4, endSec: 9, clipId: 'c2' },
      ],
      overlayCues: [
        { clipId: 'c1', startSec: 1.0, endSec: 2.5, label: 'T1 #1' },
        { clipId: 'c2', startSec: 5.0, endSec: 7.5, label: 'T1 #2' },
      ],
      audioMarkers: [{ timeSec: 6.2, label: 'Peak 00:06' }],
      chapterMarkers: [{ timeSec: 2.0, label: 'M1' }],
      gridTicks: [
        { timeSec: 0, isMajor: true },
        { timeSec: 1, isMajor: false },
        { timeSec: 2, isMajor: true },
      ],
    };

    it('collects targets across Ruler, T1, V1, and A1 when all toggles are enabled', () => {
      const targets = collectMultiTrackSnapTargets({
        ...sampleParams,
        settings: DEFAULT_TIMELINE_SNAP_SETTINGS,
      });
      const kinds = new Set(targets.map((t) => t.kind));
      assert.ok(kinds.has('playhead'));
      assert.ok(kinds.has('clip-boundary'));
      assert.ok(kinds.has('overlay-edge'));
      assert.ok(kinds.has('audio-marker'));
      assert.ok(kinds.has('chapter-marker'));
      assert.ok(kinds.has('grid-tick'));
      // Minor grid ticks should be excluded to avoid noisy snapping
      assert.ok(!targets.some((t) => t.kind === 'grid-tick' && t.timeSec === 1));
    });

    it('respects individual target toggle switches and excludeClipId / excludePlayhead', () => {
      const settings: TimelineSnapSettings = {
        ...DEFAULT_TIMELINE_SNAP_SETTINGS,
        snapToAudioPeaks: false,
        snapToGrid: false,
      };
      const targets = collectMultiTrackSnapTargets({
        ...sampleParams,
        settings,
        excludeClipId: 'c1',
        excludePlayhead: true,
      });

      assert.ok(!targets.some((t) => t.kind === 'playhead'));
      assert.ok(!targets.some((t) => t.kind === 'audio-marker'));
      assert.ok(!targets.some((t) => t.kind === 'grid-tick'));
      // Excluded clip c1 overlay edges should not appear, while c2 edges should
      assert.ok(!targets.some((t) => t.label.startsWith('T1 #1')));
      assert.ok(targets.some((t) => t.label === 'T1 #2 In' && t.timeSec === 5));
      assert.ok(targets.some((t) => t.label === 'T1 #2 Out' && t.timeSec === 7.5));
    });
  });

  describe('findMultiTrackEdgeSnapMatch', () => {
    it('prioritizes playhead over clip boundary and grid ticks at the same timestamp', () => {
      const candidates = [
        { timeSec: 4.0, kind: 'grid-tick' as const, label: 'Grid 4s', track: 'Ruler' as const },
        { timeSec: 4.0, kind: 'clip-boundary' as const, label: 'Cut #1 / #2', track: 'V1' as const },
        { timeSec: 4.0, kind: 'playhead' as const, label: 'Playhead', track: 'Ruler' as const },
      ];
      const match = findMultiTrackEdgeSnapMatch({
        rawTimeSec: 4.08,
        minTimeSec: 0,
        maxTimeSec: 10,
        candidates,
        toleranceSec: 0.25,
      });
      assert.ok(match);
      assert.equal(match.snappedSec, 4);
      assert.equal(match.candidate.kind, 'playhead');
    });

    it('returns null when no candidate is inside tolerance or min/max bounds', () => {
      const match = findMultiTrackEdgeSnapMatch({
        rawTimeSec: 3.0,
        minTimeSec: 2.5,
        maxTimeSec: 3.5,
        candidates: [
          { timeSec: 2.0, kind: 'clip-boundary', label: 'Cut #1 / #2', track: 'V1' },
          { timeSec: 4.0, kind: 'audio-marker', label: 'Peak 00:04', track: 'A1' },
        ],
        toleranceSec: 0.2,
      });
      assert.equal(match, null);
    });
  });

  describe('findMultiTrackBlockMoveSnapMatch', () => {
    it('snaps leading edge and emits a single start alignment guide', () => {
      const result = findMultiTrackBlockMoveSnapMatch({
        rawStartSec: 2.08,
        blockDurationSec: 1.5,
        minStartSec: 0,
        maxStartSec: 8,
        candidates: [
          { timeSec: 2.0, kind: 'chapter-marker', label: 'M1', track: 'Ruler' },
        ],
        toleranceSec: 0.2,
      });
      assert.ok(result);
      assert.equal(result.snappedStartSec, 2);
      assert.equal(result.guides.length, 1);
      assert.equal(result.guides[0].edge, 'start');
      assert.equal(result.guides[0].kind, 'chapter-marker');
    });

    it('snaps trailing edge when only the block end is near a target', () => {
      const result = findMultiTrackBlockMoveSnapMatch({
        rawStartSec: 2.42,
        blockDurationSec: 1.5,
        minStartSec: 0,
        maxStartSec: 8,
        candidates: [
          { timeSec: 4.0, kind: 'clip-boundary', label: 'Cut #1 / #2', track: 'V1' },
        ],
        toleranceSec: 0.2,
      });
      assert.ok(result);
      assert.equal(result.snappedStartSec, 2.5);
      assert.equal(result.guides.length, 1);
      assert.equal(result.guides[0].edge, 'end');
      assert.equal(result.guides[0].timeSec, 4);
    });

    it('emits dual simultaneous alignment guides when both start and end align with targets', () => {
      const result = findMultiTrackBlockMoveSnapMatch({
        rawStartSec: 2.05,
        blockDurationSec: 2.0,
        minStartSec: 0,
        maxStartSec: 8,
        candidates: [
          { timeSec: 2.0, kind: 'chapter-marker', label: 'M1', track: 'Ruler' },
          { timeSec: 4.0, kind: 'clip-boundary', label: 'Cut #1 / #2', track: 'V1' },
        ],
        toleranceSec: 0.2,
      });
      assert.ok(result);
      assert.equal(result.snappedStartSec, 2);
      assert.equal(result.guides.length, 2);
      assert.deepEqual(
        result.guides.map((g) => g.timeSec).sort((a, b) => a - b),
        [2, 4]
      );
      assert.deepEqual(
        result.guides.map((g) => g.edge).sort(),
        ['end', 'start']
      );
    });
  });

  describe('backwards compatibility with extraCandidates', () => {
    it('supports extraCandidates in findPlayheadSnapMatch and findClipTrimSnapMatch', () => {
      const playheadMatch = findPlayheadSnapMatch({
        rawTimeSec: 2.94,
        clipSegments: [{ startSec: 0, endSec: 6 }],
        extraCandidates: [
          { timeSec: 3.0, kind: 'chapter-marker', label: 'M1', track: 'Ruler' },
        ],
        toleranceSec: 0.15,
      });
      assert.ok(playheadMatch);
      assert.equal(playheadMatch.snappedSec, 3);
      assert.equal(playheadMatch.candidate.kind, 'chapter-marker');

      const trimMatch = findClipTrimSnapMatch({
        clipStartSec: 0,
        rawDurationSec: 4.92,
        minDurationSec: 0.5,
        maxDurationSec: 10,
        playheadSec: 9.5,
        otherClips: [],
        extraCandidates: [
          { timeSec: 5.0, kind: 'overlay-edge', label: 'T1 #1 Out', track: 'T1' },
        ],
        toleranceSec: 0.15,
      });
      assert.ok(trimMatch);
      assert.equal(trimMatch.snappedDurationSec, 5);
      assert.equal(trimMatch.candidate.kind, 'overlay-edge');
    });
  });

  describe('TimelineSnapSettings persistence', () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;

    beforeEach(() => {
      const store = new Map<string, string>();
      (globalThis as Record<string, unknown>).window = {
        localStorage: {
          getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
          setItem: (k: string, v: string) => {
            store.set(k, v);
          },
          removeItem: (k: string) => {
            store.delete(k);
          },
        },
      };
    });

    afterEach(() => {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    });

    it('persists snap settings and keeps legacy enabled flag synchronized', () => {
      const custom: TimelineSnapSettings = {
        enabled: false,
        snapToPlayhead: true,
        snapToClipCuts: false,
        snapToAudioPeaks: true,
        snapToGrid: false,
        snapToMarkers: true,
        showAlignmentGuides: false,
        sensitivityPx: 24,
      };
      saveTimelineSnapSettings('user-42', custom);

      const loaded = loadTimelineSnapSettings('user-42');
      assert.deepEqual(loaded, custom);
      assert.equal(loadTimelineSnapEnabled('user-42'), false);
    });
  });
});
