import { StudioBrandKit } from './brandKit';

export type ThumbnailLayoutId =
  | 'bold-left'
  | 'bottom-banner'
  | 'split-accent'
  | 'minimal-editorial';

export interface ThumbnailFrameMetrics {
  sharpness: number; // 0..100
  exposure: number; // 0..100
  colorfulness: number; // 0..100
  overallScore: number; // 0..100
}

export interface ThumbnailCandidate {
  id: string;
  timeSec: number;
  clipName: string;
  dataUrl: string;
  metrics: ThumbnailFrameMetrics;
}

export interface ThumbnailOverlayConfig {
  headline: string;
  subtitle: string;
  kicker: string;
  layout: ThumbnailLayoutId;
  accentColor: string;
  fontFamily: string;
  darkScrimOpacity: number; // 0.25 .. 0.85
  showBrandWatermark: boolean;
  watermarkText: string;
}

export interface AiThumbnailHookSuggestion {
  headline: string;
  subtitle: string;
  kicker: string;
  recommendedLayout: ThumbnailLayoutId;
  rationale: string;
}

export function createDefaultThumbnailOverlay(brandKit?: StudioBrandKit): ThumbnailOverlayConfig {
  return {
    headline: 'How We Cut Editing Time in Half',
    subtitle: 'Zero-upload Google Drive workflow',
    kicker: 'NEW WORKFLOW',
    layout: 'bold-left',
    accentColor: brandKit?.primaryColor || '#2563EB',
    fontFamily: brandKit?.fontFamily || 'Plus Jakarta Sans',
    darkScrimOpacity: 0.65,
    showBrandWatermark: Boolean(brandKit?.defaultWatermarkText),
    watermarkText: brandKit?.defaultWatermarkText || brandKit?.brandName || 'DriveCut Studio',
  };
}

/**
 * Scores a sampled video frame on exposure balance, Laplacian edge sharpness, and color richness
 * so dark fade-ins and motion-blurred frames rank below crisp hero frames.
 */
export function scoreThumbnailFrameImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number
): ThumbnailFrameMetrics {
  if (width < 4 || height < 4 || data.length < width * height * 4) {
    return { sharpness: 0, exposure: 0, colorfulness: 0, overallScore: 0 };
  }

  const pixelCount = width * height;
  const luma = new Float32Array(pixelCount);
  let sumLuma = 0;
  let sumSat = 0;
  let clippedDark = 0;
  let clippedBright = 0;

  for (let i = 0; i < pixelCount; i += 1) {
    const idx = i * 4;
    const r = data[idx] / 255;
    const g = data[idx + 1] / 255;
    const b = data[idx + 2] / 255;
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    luma[i] = y;
    sumLuma += y;
    if (y < 0.05) clippedDark += 1;
    if (y > 0.96) clippedBright += 1;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    sumSat += maxC > 0.01 ? (maxC - minC) / maxC : 0;
  }

  const meanLuma = sumLuma / pixelCount;
  const clipPenalty = (clippedDark + clippedBright) / pixelCount;
  const exposureCenterScore = Math.max(0, 1 - Math.abs(meanLuma - 0.5) * 2.1);
  const exposure = Math.round(
    Math.max(0, Math.min(100, (exposureCenterScore * 0.75 + (1 - clipPenalty) * 0.25) * 100))
  );

  // Discrete 4-neighbor Laplacian variance for edge sharpness
  let lapSum = 0;
  let lapSqSum = 0;
  let interiorCount = 0;
  const stepY = height > 120 ? 2 : 1;
  const stepX = width > 160 ? 2 : 1;

  for (let y = 1; y < height - 1; y += stepY) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += stepX) {
      const idx = row + x;
      const lap =
        luma[idx - width] +
        luma[idx + width] +
        luma[idx - 1] +
        luma[idx + 1] -
        4 * luma[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      interiorCount += 1;
    }
  }

  const lapMean = interiorCount > 0 ? lapSum / interiorCount : 0;
  const lapVariance = interiorCount > 0 ? Math.max(0, lapSqSum / interiorCount - lapMean * lapMean) : 0;
  // Normalize Laplacian variance into 0..100
  const sharpness = Math.round(Math.max(0, Math.min(100, Math.sqrt(lapVariance) * 320)));

  const meanSat = sumSat / pixelCount;
  const colorfulness = Math.round(Math.max(0, Math.min(100, meanSat * 160)));

  const overallScore = Math.round(sharpness * 0.48 + exposure * 0.34 + colorfulness * 0.18);
  return { sharpness, exposure, colorfulness, overallScore };
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const words = cleaned.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !current) {
      current = test;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Renders a 16:9 broadcast thumbnail (e.g. 1280x720) with measured scrim contrast and Brand Kit styling.
 */
export function renderThumbnailComposite(
  ctx: CanvasRenderingContext2D,
  sourceImage: CanvasImageSource | null,
  width: number,
  height: number,
  overlay: ThumbnailOverlayConfig
): void {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (sourceImage) {
    ctx.drawImage(sourceImage, 0, 0, width, height);
  } else {
    const bg = ctx.createLinearGradient(0, 0, width, height);
    bg.addColorStop(0, '#0f172a');
    bg.addColorStop(1, '#1e293b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }

  const scrimAlpha = Math.max(0.25, Math.min(0.85, overlay.darkScrimOpacity));
  const fontStack = `"${overlay.fontFamily || 'Plus Jakarta Sans'}", system-ui, sans-serif`;
  const accent = /^#[0-9a-fA-F]{6}$/.test(overlay.accentColor) ? overlay.accentColor : '#2563EB';
  const padX = Math.round(width * 0.06);
  const padY = Math.round(height * 0.08);

  if (overlay.layout === 'bold-left') {
    const grad = ctx.createLinearGradient(0, 0, width * 0.78, 0);
    grad.addColorStop(0, `rgba(2, 6, 23, ${Math.min(0.92, scrimAlpha + 0.12)})`);
    grad.addColorStop(0.62, `rgba(2, 6, 23, ${scrimAlpha * 0.75})`);
    grad.addColorStop(1, 'rgba(2, 6, 23, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    ctx.fillStyle = accent;
    ctx.fillRect(padX, Math.round(height * 0.24), Math.round(width * 0.055), Math.round(height * 0.012));

    let cursorY = Math.round(height * 0.31);
    if (overlay.kicker.trim()) {
      ctx.font = `700 ${Math.round(height * 0.036)}px ${fontStack}`;
      ctx.fillStyle = accent;
      ctx.fillText(overlay.kicker.trim().slice(0, 32), padX, cursorY);
      cursorY += Math.round(height * 0.085);
    }

    const headSize = Math.round(height * 0.095);
    ctx.font = `800 ${headSize}px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    const lines = wrapTextLines(ctx, overlay.headline, width * 0.56, 3);
    for (const line of lines) {
      ctx.fillText(line, padX, cursorY);
      cursorY += Math.round(headSize * 1.12);
    }

    if (overlay.subtitle.trim()) {
      ctx.font = `500 ${Math.round(height * 0.042)}px ${fontStack}`;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
      const subLines = wrapTextLines(ctx, overlay.subtitle, width * 0.54, 2);
      cursorY += Math.round(height * 0.02);
      for (const line of subLines) {
        ctx.fillText(line, padX, cursorY);
        cursorY += Math.round(height * 0.056);
      }
    }
  } else if (overlay.layout === 'bottom-banner') {
    const grad = ctx.createLinearGradient(0, height * 0.35, 0, height);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0)');
    grad.addColorStop(0.55, `rgba(2, 6, 23, ${scrimAlpha * 0.85})`);
    grad.addColorStop(1, `rgba(2, 6, 23, ${Math.min(0.95, scrimAlpha + 0.18)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const headSize = Math.round(height * 0.09);
    ctx.font = `800 ${headSize}px ${fontStack}`;
    const lines = wrapTextLines(ctx, overlay.headline, width * 0.86, 2);
    let y = height - padY - (overlay.subtitle.trim() ? Math.round(height * 0.065) : 0) - (lines.length - 1) * Math.round(headSize * 1.1);

    if (overlay.kicker.trim()) {
      ctx.font = `700 ${Math.round(height * 0.034)}px ${fontStack}`;
      ctx.fillStyle = accent;
      ctx.fillText(overlay.kicker.trim().slice(0, 36), padX, y - Math.round(headSize * 0.95));
    }

    ctx.font = `800 ${headSize}px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    for (const line of lines) {
      ctx.fillText(line, padX, y);
      y += Math.round(headSize * 1.1);
    }

    if (overlay.subtitle.trim()) {
      ctx.font = `500 ${Math.round(height * 0.04)}px ${fontStack}`;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.92)';
      ctx.fillText(overlay.subtitle.trim().slice(0, 80), padX, height - padY + Math.round(height * 0.01));
    }
  } else if (overlay.layout === 'split-accent') {
    ctx.fillStyle = `rgba(15, 23, 42, ${Math.min(0.94, scrimAlpha + 0.2)})`;
    ctx.fillRect(0, 0, Math.round(width * 0.44), height);
    ctx.fillStyle = accent;
    ctx.fillRect(Math.round(width * 0.44), 0, Math.max(6, Math.round(width * 0.008)), height);

    let y = Math.round(height * 0.28);
    if (overlay.kicker.trim()) {
      ctx.font = `700 ${Math.round(height * 0.034)}px ${fontStack}`;
      ctx.fillStyle = accent;
      ctx.fillText(overlay.kicker.trim().slice(0, 28), padX, y);
      y += Math.round(height * 0.085);
    }
    const headSize = Math.round(height * 0.084);
    ctx.font = `800 ${headSize}px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    for (const line of wrapTextLines(ctx, overlay.headline, width * 0.34, 4)) {
      ctx.fillText(line, padX, y);
      y += Math.round(headSize * 1.12);
    }
    if (overlay.subtitle.trim()) {
      ctx.font = `500 ${Math.round(height * 0.038)}px ${fontStack}`;
      ctx.fillStyle = 'rgba(203, 213, 225, 0.95)';
      for (const line of wrapTextLines(ctx, overlay.subtitle, width * 0.34, 2)) {
        ctx.fillText(line, padX, y + Math.round(height * 0.02));
        y += Math.round(height * 0.052);
      }
    }
  } else {
    // minimal-editorial
    const grad = ctx.createLinearGradient(0, height * 0.45, 0, height);
    grad.addColorStop(0, 'rgba(2, 6, 23, 0)');
    grad.addColorStop(1, `rgba(2, 6, 23, ${Math.min(0.88, scrimAlpha + 0.1)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const headSize = Math.round(height * 0.078);
    ctx.font = `700 ${headSize}px ${fontStack}`;
    ctx.fillStyle = '#FFFFFF';
    const lines = wrapTextLines(ctx, overlay.headline, width * 0.78, 2);
    let y = height - padY - (lines.length - 1) * Math.round(headSize * 1.12);
    for (const line of lines) {
      ctx.fillText(line, padX, y);
      y += Math.round(headSize * 1.12);
    }
  }

  if (overlay.showBrandWatermark && overlay.watermarkText.trim()) {
    ctx.font = `600 ${Math.round(height * 0.03)}px ${fontStack}`;
    ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
    const text = overlay.watermarkText.trim().slice(0, 32);
    const metrics = ctx.measureText(text);
    ctx.fillText(text, width - padX - metrics.width, padY + Math.round(height * 0.01));
  }

  ctx.restore();
}
