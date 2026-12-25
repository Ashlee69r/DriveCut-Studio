import test from 'node:test';
import assert from 'node:assert/strict';
import {
  areClipFiltersEqual,
  buildClipFilterPatch,
  buildCssFilterFallback,
  clampFilterBrightness,
  clampFilterContrast,
  DEFAULT_CLIP_FILTER,
  formatClipFilterSummary,
  FRAGMENT_SHADER_SOURCE,
  getFilterModeIndex,
  hasActiveClipFilter,
  normalizeClipFilter,
  VERTEX_SHADER_SOURCE,
  VIDEO_FILTER_PRESETS,
  WebGLFilterProcessor,
} from '../webglFilters.ts';
import {
  createBatchUpdateClipsCommand,
  createCommandHistory,
  executeTimelineCommand,
  redoTimelineCommand,
  undoTimelineCommand,
} from '../timelineHistory.ts';
import { TimelineClip } from '../../types/drive.ts';

test('clampFilterContrast and clampFilterBrightness enforce bounds with 0.05 precision', () => {
  assert.equal(clampFilterContrast(1), 1);
  assert.equal(clampFilterContrast(0.1), 0.5);
  assert.equal(clampFilterContrast(3.5), 2);
  assert.equal(clampFilterContrast(1.23), 1.25);
  assert.equal(clampFilterContrast(Number.NaN), 1);

  assert.equal(clampFilterBrightness(0), 0);
  assert.equal(clampFilterBrightness(-1), -0.3);
  assert.equal(clampFilterBrightness(0.8), 0.3);
  assert.equal(clampFilterBrightness(0.14), 0.15);
  assert.equal(clampFilterBrightness(Number.NaN), 0);
});

test('normalizeClipFilter defaults missing or invalid values to Original 1.0x contrast and 0 brightness', () => {
  assert.deepEqual(normalizeClipFilter(undefined), DEFAULT_CLIP_FILTER);
  assert.deepEqual(normalizeClipFilter(null), DEFAULT_CLIP_FILTER);
  assert.deepEqual(
    normalizeClipFilter({ filterPreset: 'sepia', contrast: 1.4, brightness: 0.15 }),
    { preset: 'sepia', contrast: 1.4, brightness: 0.15 }
  );
  assert.deepEqual(
    normalizeClipFilter({
      filterPreset: 'unknown' as never,
      contrast: 99,
      brightness: -5,
    }),
    { preset: 'none', contrast: 2, brightness: -0.3 }
  );
});

test('hasActiveClipFilter and formatClipFilterSummary reflect active shader states', () => {
  assert.equal(
    hasActiveClipFilter({ preset: 'none', contrast: 1, brightness: 0 }),
    false
  );
  assert.equal(
    formatClipFilterSummary({ preset: 'none', contrast: 1, brightness: 0 }),
    null
  );

  assert.equal(
    hasActiveClipFilter({ preset: 'grayscale', contrast: 1, brightness: 0 }),
    true
  );
  assert.equal(
    formatClipFilterSummary({ preset: 'grayscale', contrast: 1, brightness: 0 }),
    'Grayscale'
  );

  assert.equal(
    hasActiveClipFilter({ preset: 'none', contrast: 1.4, brightness: 0 }),
    true
  );
  assert.equal(
    formatClipFilterSummary({ preset: 'none', contrast: 1.4, brightness: 0 }),
    'Contrast 140%'
  );

  assert.equal(
    formatClipFilterSummary({ preset: 'sepia', contrast: 1.25, brightness: 0 }),
    'Sepia · 125%'
  );

  assert.equal(
    formatClipFilterSummary({ preset: 'none', contrast: 1, brightness: 0.15 }),
    'Bright +15%'
  );
});

test('areClipFiltersEqual and buildClipFilterPatch normalize and compare filter configs', () => {
  assert.equal(
    areClipFiltersEqual(
      { preset: 'sepia', contrast: 1.25, brightness: 0.1 },
      { preset: 'sepia', contrast: 1.252, brightness: 0.102 }
    ),
    true
  );
  assert.equal(
    areClipFiltersEqual(
      { preset: 'grayscale', contrast: 1, brightness: 0 },
      { preset: 'sepia', contrast: 1, brightness: 0 }
    ),
    false
  );
  assert.deepEqual(
    buildClipFilterPatch({ preset: 'grayscale', contrast: 2.8, brightness: -0.9 }),
    { filterPreset: 'grayscale', contrast: 2, brightness: -0.3 }
  );
});

test('createBatchUpdateClipsCommand applies filters across clips and supports undo/redo', () => {
  const makeClip = (id: string, filterPreset: TimelineClip['filterPreset'] = 'none'): TimelineClip => ({
    id,
    assetId: id,
    file: { id, name: `${id}.png`, mimeType: 'image/png' },
    mediaKind: 'image',
    durationSec: 4,
    sourceStartSec: 0,
    sourceDurationSec: 4,
    motion: 'zoom-in',
    transition: 'crossfade',
    overlayText: '',
    overlayPosition: 'lower-third',
    muted: false,
    filterPreset,
    contrast: 1,
    brightness: 0,
  });

  const initial = createCommandHistory([makeClip('c1', 'sepia'), makeClip('c2', 'none')]);
  const applied = executeTimelineCommand(
    initial,
    createBatchUpdateClipsCommand(
      [
        {
          clipId: 'c2',
          previousPatch: { filterPreset: 'none', contrast: 1, brightness: 0 },
          nextPatch: { filterPreset: 'sepia', contrast: 1.35, brightness: 0.1 },
        },
        {
          clipId: 'c1',
          previousPatch: { filterPreset: 'sepia', contrast: 1, brightness: 0 },
          nextPatch: { filterPreset: 'sepia', contrast: 1.35, brightness: 0.1 },
        },
      ],
      'Apply filter (Sepia · 135%) to all clips'
    )
  );

  assert.equal(applied.clips[0].contrast, 1.35);
  assert.equal(applied.clips[1].filterPreset, 'sepia');
  assert.equal(applied.clips[1].contrast, 1.35);

  const undone = undoTimelineCommand(applied);
  assert.equal(undone.clips[0].contrast, 1);
  assert.equal(undone.clips[1].filterPreset, 'none');

  const redone = redoTimelineCommand(undone);
  assert.equal(redone.clips[1].filterPreset, 'sepia');
  assert.equal(redone.clips[1].brightness, 0.1);
});

test('VIDEO_FILTER_PRESETS map uniquely to fragment shader uniform mode indices', () => {
  const modeSet = new Set(VIDEO_FILTER_PRESETS.map((p) => p.modeIndex));
  assert.equal(modeSet.size, VIDEO_FILTER_PRESETS.length);
  assert.equal(getFilterModeIndex('none'), 0);
  assert.equal(getFilterModeIndex('grayscale'), 1);
  assert.equal(getFilterModeIndex('sepia'), 2);
  assert.equal(getFilterModeIndex('vintage'), 3);
  assert.equal(getFilterModeIndex('invert'), 4);
});

test('buildCssFilterFallback constructs matching CSS filter strings when WebGL is absent', () => {
  assert.equal(
    buildCssFilterFallback({ preset: 'none', contrast: 1, brightness: 0 }),
    'none'
  );
  assert.equal(
    buildCssFilterFallback({ preset: 'grayscale', contrast: 1, brightness: 0 }),
    'grayscale(1)'
  );
  assert.equal(
    buildCssFilterFallback({ preset: 'sepia', contrast: 1.3, brightness: 0.1 }),
    'sepia(1) brightness(110%) contrast(130%)'
  );
  assert.equal(
    buildCssFilterFallback({ preset: 'invert', contrast: 0.8, brightness: 0 }),
    'invert(1) contrast(80%)'
  );
});

test('GLSL shaders declare required uniforms and WebGLFilterProcessor degrades cleanly without DOM', () => {
  assert.match(VERTEX_SHADER_SOURCE, /attribute vec2 a_position/);
  assert.match(VERTEX_SHADER_SOURCE, /attribute vec2 a_texCoord/);
  assert.match(FRAGMENT_SHADER_SOURCE, /uniform sampler2D u_image/);
  assert.match(FRAGMENT_SHADER_SOURCE, /uniform int u_filterMode/);
  assert.match(FRAGMENT_SHADER_SOURCE, /uniform float u_contrast/);
  assert.match(FRAGMENT_SHADER_SOURCE, /uniform float u_brightness/);
  assert.match(FRAGMENT_SHADER_SOURCE, /0\.2126,\s*0\.7152,\s*0\.0722/);

  const processor = new WebGLFilterProcessor();
  assert.equal(processor.isWebGLAvailable(), false);
  processor.dispose();
});
