import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildV2OverlaysFromBrollSuggestions,
  computeMagicCutPlan,
  type AutoBrollSuggestion,
} from '../magicCutEngine';
import type { TranscriptWord } from '../transcriptEditor';
import type { DriveFile } from '../../types/drive';

const SAMPLE_WORDS: TranscriptWord[] = [
  { id: 'w1', text: 'Welcome', startSec: 0.2, endSec: 0.7, isFiller: false, deleted: false },
  { id: 'w2', text: 'um', startSec: 0.8, endSec: 1.1, isFiller: true, deleted: false },
  { id: 'w3', text: 'to', startSec: 1.2, endSec: 1.4, isFiller: false, deleted: false },
  { id: 'w4', text: 'DriveCut', startSec: 3.1, endSec: 3.8, isFiller: false, deleted: false }, // 1.7s dead-air silence gap before this word
  { id: 'w5', text: 'uh', startSec: 3.9, endSec: 4.1, isFiller: true, deleted: false },
  { id: 'w6', text: 'Studio', startSec: 4.2, endSec: 4.8, isFiller: false, deleted: false },
];

test('computeMagicCutPlan removes filler words and dead-air silence gaps', () => {
  const plan = computeMagicCutPlan(SAMPLE_WORDS, 6.0, {
    removeFillers: true,
    removeSilences: true,
    minSilenceGapSec: 0.7,
    speechPadSec: 0.08,
  });

  assert.equal(plan.removedFillersCount, 2);
  assert.ok(plan.removedSilenceCount >= 1, 'Expected at least 1 dead-air silence gap removed');
  assert.ok(plan.savedDurationSec > 1.5, `Expected >1.5s saved, got ${plan.savedDurationSec}`);
  assert.ok(plan.keepRanges.length >= 2);
});

test('computeMagicCutPlan handles pure waveform silence removal when transcript is empty', () => {
  const plan = computeMagicCutPlan(
    [],
    6.0,
    {
      removeFillers: false,
      removeSilences: true,
      minSilenceGapSec: 0.6,
      speechPadSec: 0.05,
    },
    [{ startSec: 1.6, endSec: 3.9 }]
  );

  assert.equal(plan.removedSilenceCount, 1);
  assert.ok(plan.savedDurationSec >= 1.5);
  assert.ok(plan.keepRanges.every((r) => r.endSec > r.startSec));
});

test('buildV2OverlaysFromBrollSuggestions builds full-cutaway and pip-corner V2 overlays', () => {
  const candidates: DriveFile[] = [
    {
      id: 'broll-vid-1',
      name: 'office-broll.mp4',
      mimeType: 'video/mp4',
    },
    {
      id: 'broll-img-2',
      name: 'product-chart.png',
      mimeType: 'image/png',
    },
  ];
  const suggestions: AutoBrollSuggestion[] = [
    {
      id: 'sug-1',
      fileId: 'broll-vid-1',
      fileName: 'office-broll.mp4',
      mediaKind: 'video',
      startSec: 2.0,
      durationSec: 3.5,
      reason: 'Matches discussion of team workflow',
      matchedCue: 'team workflow',
      layoutMode: 'full-cutaway',
    },
    {
      id: 'sug-2',
      fileId: 'broll-img-2',
      fileName: 'product-chart.png',
      mediaKind: 'image',
      startSec: 6.0,
      durationSec: 2.5,
      reason: 'Illustrates performance metric',
      matchedCue: 'performance metric',
      layoutMode: 'pip-corner',
    },
  ];

  const overlays = buildV2OverlaysFromBrollSuggestions(suggestions, candidates);
  assert.equal(overlays.length, 2);

  assert.equal(overlays[0].mediaKind, 'video');
  assert.equal(overlays[0].scale, 1);
  assert.equal(overlays[0].xPct, 50);
  assert.equal(overlays[0].yPct, 50);

  assert.equal(overlays[1].mediaKind, 'image');
  assert.ok(overlays[1].scale < 0.5);
  assert.equal(overlays[1].xPct, 78);
});
