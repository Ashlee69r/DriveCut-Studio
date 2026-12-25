import test from 'node:test';
import assert from 'node:assert/strict';
import { computeBackgroundDuckingEnvelope } from '../mp4Export.ts';
import { evaluateStreamCopyEligibility } from '../streamCopyExport.ts';
import { shouldPreferOpfsStreaming } from '../opfsExport.ts';
import {
  DRIVE_FULL_WORKSPACE_SCOPES,
  DRIVE_INSTANT_PICKER_SCOPES,
  getScopesForDriveAccessMode,
  mapPickerDocToDriveFile,
  resolveGooglePickerOrigin,
} from '../driveAccessMode.ts';
import type { TimelineClip } from '../../types/drive.ts';

function makeVideoClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    id: 'clip-1',
    assetId: 'file-1',
    file: {
      id: 'file-1',
      name: 'interview.mp4',
      mimeType: 'video/mp4',
    },
    mediaKind: 'video',
    durationSec: 12,
    sourceStartSec: 2,
    sourceDurationSec: 30,
    playbackRate: 1,
    motion: 'static',
    transition: 'cut',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
    filterPreset: 'none',
    contrast: 1,
    brightness: 1,
    ...overrides,
  };
}

test('computeBackgroundDuckingEnvelope ducks background volume smoothly during active clip spans', () => {
  const silent = computeBackgroundDuckingEnvelope([], 10, 0.8);
  assert.deepEqual(silent, [{ timeSec: 0, gain: 0.8 }]);

  const ducked = computeBackgroundDuckingEnvelope(
    [{ startSec: 2, endSec: 6 }],
    10,
    0.8,
    0.25,
    0.25
  );
  assert.equal(ducked[0].timeSec, 0);
  assert.equal(ducked[0].gain, 0.8);
  assert.ok(ducked.some((p) => p.timeSec === 2 && p.gain === 0.2));
  assert.ok(ducked.some((p) => p.timeSec === 6 && p.gain === 0.2));
  assert.ok(ducked.some((p) => p.timeSec === 6.25 && p.gain === 0.8));

  // Nearby overlapping spans merge cleanly without pumping up and down in between
  const merged = computeBackgroundDuckingEnvelope(
    [
      { startSec: 1, endSec: 3 },
      { startSec: 3.1, endSec: 5 },
    ],
    8,
    1.0,
    0.3,
    0.25
  );
  const fullVolMidpoints = merged.filter(
    (p) => p.timeSec > 1 && p.timeSec < 5 && p.gain > 0.5
  );
  assert.equal(fullVolMidpoints.length, 0);
});

test('evaluateStreamCopyEligibility approves clean single trimmed MP4 and rejects composited timelines', () => {
  const cleanClip = makeVideoClip();
  const eligible = evaluateStreamCopyEligibility([cleanClip], {
    containerFormat: 'mp4',
    bgAudioFileId: null,
    watermarkEnabled: false,
  });
  assert.equal(eligible.eligible, true);
  assert.equal(eligible.trimStartSec, 2);
  assert.equal(eligible.trimEndSec, 14);
  assert.equal(eligible.muted, false);

  // Rejects WebM container
  assert.equal(
    evaluateStreamCopyEligibility([cleanClip], { containerFormat: 'webm' }).eligible,
    false
  );

  // Rejects text overlays, filters, speed changes, watermarks, bg audio, or multi-clip
  assert.equal(
    evaluateStreamCopyEligibility([makeVideoClip({ overlayText: 'Hello' })], {
      containerFormat: 'mp4',
    }).eligible,
    false
  );
  assert.equal(
    evaluateStreamCopyEligibility([makeVideoClip({ filterPreset: 'vintage' })], {
      containerFormat: 'mp4',
    }).eligible,
    false
  );
  assert.equal(
    evaluateStreamCopyEligibility([makeVideoClip({ playbackRate: 1.5 })], {
      containerFormat: 'mp4',
    }).eligible,
    false
  );
  assert.equal(
    evaluateStreamCopyEligibility([cleanClip], {
      containerFormat: 'mp4',
      watermarkEnabled: true,
    }).eligible,
    false
  );
  assert.equal(
    evaluateStreamCopyEligibility([cleanClip], {
      containerFormat: 'mp4',
      bgAudioFileId: 'audio-1',
    }).eligible,
    false
  );
  assert.equal(
    evaluateStreamCopyEligibility([cleanClip, makeVideoClip({ id: 'clip-2' })], {
      containerFormat: 'mp4',
    }).eligible,
    false
  );
});

test('driveAccessMode maps scopes cleanly and resolves Google Picker ancestor origin', () => {
  assert.deepEqual(getScopesForDriveAccessMode('instant-picker'), [
    ...DRIVE_INSTANT_PICKER_SCOPES,
  ]);
  assert.deepEqual(getScopesForDriveAccessMode('full-drive'), [
    ...DRIVE_FULL_WORKSPACE_SCOPES,
  ]);
  assert.equal(
    getScopesForDriveAccessMode('instant-picker').includes(
      'https://www.googleapis.com/auth/drive'
    ),
    false
  );

  const iframeOrigin = resolveGooglePickerOrigin({
    origin: 'https://preview.example.app',
    ancestorOrigins: [
      'https://intermediate.example.app',
      'https://aistudio.google.com',
    ] as unknown as DOMStringList,
  });
  assert.equal(iframeOrigin, 'https://aistudio.google.com');

  const topLevelOrigin = resolveGooglePickerOrigin({
    origin: 'https://drivecut.studio',
    ancestorOrigins: [] as unknown as DOMStringList,
  });
  assert.equal(topLevelOrigin, 'https://drivecut.studio');

  const mapped = mapPickerDocToDriveFile({
    id: 'picker-123',
    name: 'broll_4k.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 42_000_000,
    url: 'https://drive.google.com/file/d/picker-123/view',
    lastEditedUtc: 1_760_000_000_000,
  });
  assert.equal(mapped.id, 'picker-123');
  assert.equal(mapped.size, '42000000');
  assert.equal(mapped.mimeType, 'video/mp4');
  assert.ok(mapped.modifiedTime?.startsWith('2025-'));
});

test('shouldPreferOpfsStreaming returns false cleanly when OPFS is unavailable in Node', () => {
  assert.equal(shouldPreferOpfsStreaming(600, 12_000_000), false);
});
