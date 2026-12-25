import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BUILT_IN_STUDIO_TEMPLATES,
  computeContrastRatio,
  computeWatermarkAnchor,
  computeWatermarkEffectiveOpacity,
  drawWatermarkOnCanvas,
  isValidSafeLogoDataUrl,
  isWatermarkConfigActive,
  MAX_LOGO_FILE_BYTES,
  normalizeWatermarkConfig,
  resolveWatermarkTextContrastHint,
  snapWatermarkOffsetPct,
  validateLogoImageFile,
  WATERMARK_POSITIONS,
} from '../studioTemplates';
import { evaluateStreamCopyEligibility } from '../streamCopyExport';
import {
  buildStudioAutosaveFingerprint,
  sanitizeAutosavedDraft,
  type VideoStudioAutosaveDraft,
} from '../studioAutosave';
import type { TimelineClip, WatermarkConfig } from '../../types/drive';

const SAMPLE_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function createMockCanvasContext() {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const ctx = {
    globalAlpha: 1,
    font: '',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    shadowColor: '',
    shadowBlur: 0,
    save: () => calls.push({ method: 'save', args: [] }),
    restore: () => calls.push({ method: 'restore', args: [] }),
    translate: (x: number, y: number) => calls.push({ method: 'translate', args: [x, y] }),
    rotate: (rad: number) => calls.push({ method: 'rotate', args: [rad] }),
    beginPath: () => calls.push({ method: 'beginPath', args: [] }),
    moveTo: (x: number, y: number) => calls.push({ method: 'moveTo', args: [x, y] }),
    arcTo: (...args: unknown[]) => calls.push({ method: 'arcTo', args }),
    closePath: () => calls.push({ method: 'closePath', args: [] }),
    fill: () => calls.push({ method: 'fill', args: [] }),
    stroke: () => calls.push({ method: 'stroke', args: [] }),
    measureText: (txt: string) => ({ width: txt.length * 10 }),
    fillText: (txt: string, x: number, y: number, maxW?: number) =>
      calls.push({ method: 'fillText', args: [txt, x, y, maxW] }),
    drawImage: (...args: unknown[]) => calls.push({ method: 'drawImage', args }),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('Customizable Video Watermark & Logo Overlay', () => {
  it('validates and clamps extended WatermarkConfig fields safely', () => {
    const normalized = normalizeWatermarkConfig({
      enabled: true,
      text: 'Brand Studio',
      position: 'center-left',
      opacity: 1.5,
      size: 'lg',
      mode: 'both',
      logoDataUrl: SAMPLE_PNG_DATA_URL,
      logoFileId: 'drive-img-123',
      logoFileName: 'logo.png',
      logoScalePct: 99,
      logoLayout: 'top',
      textColor: '#2563eb',
      fontFamily: 'Space Grotesk',
      backdropStyle: 'pill-dark',
      marginPct: 25,
      offsetXPct: -45,
      offsetYPct: 50,
      rotationDeg: -120,
      tiled: true,
      tileGapPct: 90,
      startSec: 2.5,
      endSec: 12.25,
      fadeSec: 8,
    });

    assert.equal(normalized.enabled, true);
    assert.equal(normalized.position, 'center-left');
    assert.equal(normalized.opacity, 1);
    assert.equal(normalized.mode, 'both');
    assert.equal(normalized.logoDataUrl, SAMPLE_PNG_DATA_URL);
    assert.equal(normalized.logoFileId, 'drive-img-123');
    assert.equal(normalized.logoScalePct, 35);
    assert.equal(normalized.logoLayout, 'top');
    assert.equal(normalized.textColor, '#2563EB');
    assert.equal(normalized.fontFamily, 'Space Grotesk');
    assert.equal(normalized.backdropStyle, 'pill-dark');
    assert.equal(normalized.marginPct, 15);
    assert.equal(normalized.offsetXPct, -20);
    assert.equal(normalized.offsetYPct, 20);
    assert.equal(normalized.rotationDeg, -45);
    assert.equal(normalized.tiled, true);
    assert.equal(normalized.tileGapPct, 50);
    assert.equal(normalized.startSec, 2.5);
    assert.equal(normalized.endSec, 12.25);
    assert.equal(normalized.fadeSec, 3);
  });

  it('rejects unsafe logo data URLs and invalid font/color inputs', () => {
    assert.equal(isValidSafeLogoDataUrl(SAMPLE_PNG_DATA_URL), true);
    assert.equal(isValidSafeLogoDataUrl('javascript:alert(1)'), false);
    assert.equal(isValidSafeLogoDataUrl('data:image/svg+xml;base64,PHN2Zz4='), false);
    assert.equal(isValidSafeLogoDataUrl('https://evil.example/logo.png'), false);

    const sanitized = normalizeWatermarkConfig({
      enabled: true,
      text: 'Safe',
      logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
      textColor: 'red;background:url(x)',
      fontFamily: 'Comic Sans Evil',
      startSec: 10,
      endSec: 5, // earlier than startSec -> dropped
    });

    assert.equal(sanitized.logoDataUrl, undefined);
    assert.equal(sanitized.textColor, undefined);
    assert.equal(sanitized.fontFamily, undefined);
    assert.equal(sanitized.startSec, 10);
    assert.equal(sanitized.endSec, undefined);
  });

  it('validates uploaded logo image files by MIME type and 2 MB limit', () => {
    assert.equal(validateLogoImageFile({ type: 'image/png', size: 120_000 }).ok, true);
    assert.equal(validateLogoImageFile({ type: 'image/svg+xml', size: 4_000 }).ok, true);
    assert.equal(validateLogoImageFile({ type: 'image/webp', size: MAX_LOGO_FILE_BYTES }).ok, true);
    assert.equal(validateLogoImageFile({ type: 'image/png', size: MAX_LOGO_FILE_BYTES + 1 }).ok, false);
    assert.equal(validateLogoImageFile({ type: 'application/pdf', size: 5_000 }).ok, false);
    assert.equal(validateLogoImageFile({ type: 'image/png', size: 0 }).ok, false);
  });

  it('computes visibility windows and smooth linear fade-in / fade-out opacity', () => {
    const wm: WatermarkConfig = {
      enabled: true,
      text: 'Intro Stamp',
      position: 'bottom-right',
      opacity: 0.8,
      size: 'md',
      startSec: 2,
      endSec: 10,
      fadeSec: 2,
    };

    assert.equal(computeWatermarkEffectiveOpacity({ ...wm, enabled: false }, 5, 20), 0);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 1.5, 20), 0);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 2.0, 20), 0);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 3.0, 20), 0.4);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 6.0, 20), 0.8);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 9.0, 20), 0.4);
    assert.equal(computeWatermarkEffectiveOpacity(wm, 10.5, 20), 0);

    // Full-video mode uses totalDurationSec for fade-out
    const fullWm: WatermarkConfig = {
      enabled: true,
      text: 'Always On',
      position: 'top-left',
      opacity: 1,
      size: 'sm',
      fadeSec: 1,
    };
    assert.equal(computeWatermarkEffectiveOpacity(fullWm, 0.5, 10), 0.5);
    assert.equal(computeWatermarkEffectiveOpacity(fullWm, 5, 10), 1);
    assert.equal(computeWatermarkEffectiveOpacity(fullWm, 9.5, 10), 0.5);
  });

  it('computes 3x3 anchor coordinates with margin and percentage offsets', () => {
    const wmBase: WatermarkConfig = {
      enabled: true,
      text: 'Mark',
      position: 'center',
      opacity: 0.8,
      size: 'md',
      marginPct: 5,
    };

    assert.equal(WATERMARK_POSITIONS.length, 9);
    const center = computeWatermarkAnchor(1000, 500, 200, 50, wmBase);
    assert.equal(center.boxX, 400);
    assert.equal(center.boxY, 225);

    const tl = computeWatermarkAnchor(1000, 500, 200, 50, {
      ...wmBase,
      position: 'top-left',
      offsetXPct: 2,
      offsetYPct: 4,
    });
    assert.equal(tl.boxX, 70); // 50px margin + 20px offset
    assert.equal(tl.boxY, 45); // 25px margin + 20px offset

    const br = computeWatermarkAnchor(1000, 500, 200, 50, {
      ...wmBase,
      position: 'bottom-right',
    });
    assert.equal(br.boxX, 750); // 1000 - 50 - 200
    assert.equal(br.boxY, 425); // 500 - 25 - 50
  });

  it('renders logo + text badge, backdrop pill, rotation, and tiled proof stamps on canvas', () => {
    const fakeLogo = { naturalWidth: 200, naturalHeight: 100 } as unknown as CanvasImageSource;

    // Logo + Text with backdrop and rotation
    const { ctx, calls } = createMockCanvasContext();
    drawWatermarkOnCanvas(
      ctx,
      1280,
      720,
      {
        enabled: true,
        text: 'Acme Studio',
        position: 'bottom-right',
        opacity: 0.9,
        size: 'md',
        mode: 'both',
        logoScalePct: 10,
        logoLayout: 'top',
        backdropStyle: 'pill-dark',
        rotationDeg: -10,
      },
      { timelineTimeSec: 3, totalDurationSec: 10, logoImage: fakeLogo }
    );
    assert.ok(calls.some((c) => c.method === 'rotate'));
    assert.ok(calls.some((c) => c.method === 'fill'));
    assert.ok(calls.some((c) => c.method === 'drawImage'));
    assert.ok(calls.some((c) => c.method === 'fillText' && c.args[0] === 'Acme Studio'));

    // Outside active timing window draws nothing
    const outMock = createMockCanvasContext();
    drawWatermarkOnCanvas(
      outMock.ctx,
      1280,
      720,
      {
        enabled: true,
        text: 'Only Early',
        position: 'top-left',
        opacity: 1,
        size: 'md',
        startSec: 0,
        endSec: 2,
      },
      { timelineTimeSec: 5, totalDurationSec: 10 }
    );
    assert.equal(outMock.calls.length, 0);

    // Tiled proof mode draws multiple repeated text stamps
    const tileMock = createMockCanvasContext();
    drawWatermarkOnCanvas(
      tileMock.ctx,
      1280,
      720,
      {
        enabled: true,
        text: 'DRAFT',
        position: 'center',
        opacity: 0.3,
        size: 'md',
        tiled: true,
        tileGapPct: 30,
        rotationDeg: -26,
      },
      { timelineTimeSec: 1, totalDurationSec: 10 }
    );
    const fillTextCount = tileMock.calls.filter((c) => c.method === 'fillText').length;
    assert.ok(fillTextCount >= 6, `Expected tiled watermark to stamp >=6 times, got ${fillTextCount}`);
  });

  it('includes built-in tiled proof and pill badge presets', () => {
    const ids = BUILT_IN_STUDIO_TEMPLATES.map((t) => t.id);
    assert.ok(ids.includes('tpl-watermark-tiled-proof'));
    assert.ok(ids.includes('tpl-watermark-pill-badge'));
  });

  it('forces full frame compositing instead of lossless stream copy when watermark/logo is enabled', () => {
    const clip: TimelineClip = {
      id: 'c1',
      assetId: 'a1',
      file: { id: 'a1', name: 'demo.mp4', mimeType: 'video/mp4' },
      mediaKind: 'video',
      durationSec: 5,
      sourceStartSec: 0,
      sourceDurationSec: 5,
      motion: 'static',
      transition: 'cut',
      overlayText: '',
      overlayPosition: 'lower-third',
      muted: false,
    };
    const res = evaluateStreamCopyEligibility([clip], {
      containerFormat: 'mp4',
      watermarkEnabled: true,
    });
    assert.equal(res.eligible, false);
    assert.match(res.reason, /Watermark/i);
  });

  it('persists new watermark/logo fields through studioAutosave sanitization and fingerprinting', () => {
    const baseDraft: VideoStudioAutosaveDraft = {
      clips: [
        {
          id: 'c1',
          assetId: 'a1',
          file: { id: 'a1', name: 'clip.mp4', mimeType: 'video/mp4' },
          mediaKind: 'video',
          durationSec: 5,
          sourceStartSec: 0,
          sourceDurationSec: 5,
          motion: 'static',
          transition: 'cut',
          overlayText: '',
          overlayPosition: 'lower-third',
          muted: false,
        },
      ],
      composition: { aspectRatio: '16:9', bgAudioFileId: '', bgAudioVolume: 0.7 },
      bgAudioFile: null,
      selectedClipId: 'c1',
      playheadSec: 0,
      timelineZoom: 100,
      renderSettings: {
        renderPreset: '1080p-high',
        customWidth: 1920,
        customHeight: 1080,
        bitrateMbps: 8,
        fps: 30,
        codec: 'auto',
        exportFormat: 'mp4',
        activeProfileId: '',
      },
      watermark: {
        enabled: true,
        text: 'Brand',
        position: 'center-right',
        opacity: 0.85,
        size: 'md',
        mode: 'both',
        logoDataUrl: SAMPLE_PNG_DATA_URL,
        logoFileName: 'brand.png',
        logoScalePct: 14,
        backdropStyle: 'pill-dark',
        fadeSec: 0.8,
      },
    };

    const sanitized = sanitizeAutosavedDraft(baseDraft);
    assert.ok(sanitized?.watermark);
    assert.equal(sanitized.watermark.mode, 'both');
    assert.equal(sanitized.watermark.logoDataUrl, SAMPLE_PNG_DATA_URL);
    assert.equal(sanitized.watermark.position, 'center-right');
    assert.equal(sanitized.watermark.fadeSec, 0.8);

    const fp1 = buildStudioAutosaveFingerprint(baseDraft);
    const fp2 = buildStudioAutosaveFingerprint({
      ...baseDraft,
      watermark: { ...baseDraft.watermark!, tiled: true },
    });
    assert.notEqual(fp1, fp2);
  });

  it('detects active watermark configurations, snaps drag offsets to center, and warns on low backdrop contrast', () => {
    assert.equal(
      isWatermarkConfigActive({ enabled: false, text: 'Hi', position: 'center', opacity: 1, size: 'md' }),
      false
    );
    assert.equal(
      isWatermarkConfigActive({ enabled: true, text: '   ', position: 'center', opacity: 1, size: 'md', mode: 'text' }),
      false
    );
    assert.equal(
      isWatermarkConfigActive({ enabled: true, text: 'Hi', position: 'center', opacity: 1, size: 'md', mode: 'logo' }),
      false
    );
    assert.equal(
      isWatermarkConfigActive({
        enabled: true,
        text: '',
        position: 'center',
        opacity: 1,
        size: 'md',
        mode: 'logo',
        logoDataUrl: SAMPLE_PNG_DATA_URL,
      }),
      true
    );

    assert.equal(snapWatermarkOffsetPct(0.8), 0);
    assert.equal(snapWatermarkOffsetPct(-1.1), 0);
    assert.equal(snapWatermarkOffsetPct(5.32), 5.5);
    assert.equal(snapWatermarkOffsetPct(35), 20);
    assert.equal(snapWatermarkOffsetPct(-35), -20);

    assert.ok(computeContrastRatio('#FFFFFF', '#0F172A') > 15);
    assert.ok(computeContrastRatio('#1E293B', '#0F172A') < 2);

    const lowHint = resolveWatermarkTextContrastHint({
      enabled: true,
      text: 'Hard to read',
      position: 'bottom-left',
      opacity: 1,
      size: 'md',
      backdropStyle: 'pill-dark',
      textColor: '#1E293B',
    });
    assert.ok(lowHint);
    assert.equal(lowHint.isLowContrast, true);
    assert.equal(lowHint.suggestedColor, '#FFFFFF');

    const autoInvertedLight = resolveWatermarkTextContrastHint({
      enabled: true,
      text: 'Auto dark text',
      position: 'bottom-left',
      opacity: 1,
      size: 'md',
      backdropStyle: 'pill-light',
      textColor: '#FFFFFF',
    });
    assert.ok(autoInvertedLight);
    assert.equal(autoInvertedLight.isLowContrast, false);
  });
});
