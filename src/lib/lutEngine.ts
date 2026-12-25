/**
 * 3D LUT (.cube) Engine for DriveCut Studio
 * Parses standard Adobe/Resolve .cube 3D LUT files, generates built-in cinematic
 * 3D LUT packs, and applies trilinear color grading onto RGBA ImageData / Canvas.
 */

export interface Lut3D {
  id: string;
  name: string;
  size: number;
  domainMin: [number, number, number];
  domainMax: [number, number, number];
  /** Packed RGB float32 values in [0, 1], length = size * size * size * 3, R fastest then G then B. */
  data: Float32Array;
  builtIn?: boolean;
  tagline?: string;
}

export interface CustomBrandLutRecord {
  id: string;
  name: string;
  size: number;
  cubeText: string;
}

const MAX_CUBE_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MIN_LUT_SIZE = 2;
const MAX_LUT_SIZE = 65;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Parses an Adobe/DaVinci Resolve .cube 3D LUT file safely.
 */
export function parseCubeLut(
  rawText: string,
  options?: { id?: string; fallbackName?: string }
): Lut3D {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Empty .cube LUT file.');
  }
  if (rawText.length > MAX_CUBE_TEXT_BYTES) {
    throw new Error('.cube LUT file exceeds the 2 MB safety limit.');
  }

  let title = options?.fallbackName?.trim() || 'Custom 3D LUT';
  let size = 0;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  const lines = rawText.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    if (line.toUpperCase().startsWith('TITLE')) {
      const match = line.match(/^TITLE\s+"?([^"]+)"?$/i);
      if (match?.[1]) {
        title = match[1].trim().slice(0, 64);
      }
      continue;
    }

    if (line.toUpperCase().startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      const parsed = Number.parseInt(parts[1] ?? '', 10);
      if (!Number.isInteger(parsed) || parsed < MIN_LUT_SIZE || parsed > MAX_LUT_SIZE) {
        throw new Error(`Invalid LUT_3D_SIZE "${parts[1] ?? ''}". Supported range is 2–65.`);
      }
      size = parsed;
      continue;
    }

    if (line.toUpperCase().startsWith('LUT_1D_SIZE')) {
      throw new Error('1D .cube LUTs are not supported; please upload a 3D .cube LUT.');
    }

    if (line.toUpperCase().startsWith('DOMAIN_MIN')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }

    if (line.toUpperCase().startsWith('DOMAIN_MAX')) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }

    // Parse RGB triplet row
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(clamp01(r), clamp01(g), clamp01(b));
      }
    }
  }

  if (size < MIN_LUT_SIZE) {
    throw new Error('Missing LUT_3D_SIZE header in .cube file.');
  }

  const expectedFloats = size * size * size * 3;
  if (values.length !== expectedFloats) {
    throw new Error(
      `Expected ${size * size * size} RGB entries for ${size}×${size}×${size} LUT, found ${Math.floor(values.length / 3)}.`
    );
  }

  const cleanId =
    options?.id?.trim() ||
    `custom-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}-${size}`;

  return {
    id: cleanId,
    name: title,
    size,
    domainMin,
    domainMax,
    data: Float32Array.from(values),
  };
}

/**
 * Serializes a Lut3D back into standard .cube text format.
 */
export function serializeLutToCube(lut: Lut3D): string {
  const lines: string[] = [
    `TITLE "${lut.name.replace(/"/g, '')}"`,
    `LUT_3D_SIZE ${lut.size}`,
    `DOMAIN_MIN ${lut.domainMin.join(' ')}`,
    `DOMAIN_MAX ${lut.domainMax.join(' ')}`,
  ];
  const total = lut.size * lut.size * lut.size;
  for (let i = 0; i < total; i += 1) {
    const idx = i * 3;
    lines.push(
      `${lut.data[idx].toFixed(6)} ${lut.data[idx + 1].toFixed(6)} ${lut.data[idx + 2].toFixed(6)}`
    );
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Evaluates a 3D LUT at normalized [r, g, b] in [0, 1] using 8-corner trilinear interpolation.
 */
export function sampleLut3dTrilinear(
  lut: Lut3D,
  rIn: number,
  gIn: number,
  bIn: number
): [number, number, number] {
  const size = lut.size;
  const maxIdx = size - 1;

  const rNorm = clamp01(
    (rIn - lut.domainMin[0]) / Math.max(1e-6, lut.domainMax[0] - lut.domainMin[0])
  );
  const gNorm = clamp01(
    (gIn - lut.domainMin[1]) / Math.max(1e-6, lut.domainMax[1] - lut.domainMin[1])
  );
  const bNorm = clamp01(
    (bIn - lut.domainMin[2]) / Math.max(1e-6, lut.domainMax[2] - lut.domainMin[2])
  );

  const rx = rNorm * maxIdx;
  const gx = gNorm * maxIdx;
  const bx = bNorm * maxIdx;

  const r0 = Math.floor(rx);
  const g0 = Math.floor(gx);
  const b0 = Math.floor(bx);
  const r1 = Math.min(maxIdx, r0 + 1);
  const g1 = Math.min(maxIdx, g0 + 1);
  const b1 = Math.min(maxIdx, b0 + 1);

  const dr = rx - r0;
  const dg = gx - g0;
  const db = bx - b0;

  const data = lut.data;
  const strideG = size;
  const strideB = size * size;

  const offset = (ri: number, gi: number, bi: number) => (bi * strideB + gi * strideG + ri) * 3;

  const o000 = offset(r0, g0, b0);
  const o100 = offset(r1, g0, b0);
  const o010 = offset(r0, g1, b0);
  const o110 = offset(r1, g1, b0);
  const o001 = offset(r0, g0, b1);
  const o101 = offset(r1, g0, b1);
  const o011 = offset(r0, g1, b1);
  const o111 = offset(r1, g1, b1);

  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const c00 = lerp(data[o000 + c], data[o100 + c], dr);
    const c10 = lerp(data[o010 + c], data[o110 + c], dr);
    const c01 = lerp(data[o001 + c], data[o101 + c], dr);
    const c11 = lerp(data[o011 + c], data[o111 + c], dr);
    const c0 = lerp(c00, c10, dg);
    const c1 = lerp(c01, c11, dg);
    out[c] = clamp01(lerp(c0, c1, db));
  }
  return out;
}

/**
 * Applies a 3D LUT in-place onto an RGBA pixel buffer (Uint8ClampedArray) with blend intensity [0..1].
 */
export function applyLut3dToRgbaBuffer(
  rgba: Uint8ClampedArray,
  lut: Lut3D,
  intensity = 1
): void {
  const mix = clamp01(intensity);
  if (mix <= 0.001) return;

  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) continue;
    const r = rgba[i] / 255;
    const g = rgba[i + 1] / 255;
    const b = rgba[i + 2] / 255;
    const [lr, lg, lb] = sampleLut3dTrilinear(lut, r, g, b);
    rgba[i] = Math.round((r + (lr - r) * mix) * 255);
    rgba[i + 1] = Math.round((g + (lg - g) * mix) * 255);
    rgba[i + 2] = Math.round((b + (lb - b) * mix) * 255);
  }
}

/**
 * Applies a 3D LUT directly to a 2D canvas context. Returns false if canvas is tainted or empty.
 */
export function applyLutToCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  lut: Lut3D | null | undefined,
  intensity = 1
): boolean {
  if (!lut || width <= 0 || height <= 0 || intensity <= 0.001) return false;
  try {
    const img = ctx.getImageData(0, 0, width, height);
    applyLut3dToRgbaBuffer(img.data, lut, intensity);
    ctx.putImageData(img, 0, 0);
    return true;
  } catch {
    return false;
  }
}

function generateProceduralLut(
  id: string,
  name: string,
  tagline: string,
  size: number,
  transform: (r: number, g: number, b: number) => [number, number, number]
): Lut3D {
  const data = new Float32Array(size * size * size * 3);
  const maxIdx = size - 1;
  let ptr = 0;
  for (let bi = 0; bi < size; bi += 1) {
    const b = bi / maxIdx;
    for (let gi = 0; gi < size; gi += 1) {
      const g = gi / maxIdx;
      for (let ri = 0; ri < size; ri += 1) {
        const r = ri / maxIdx;
        const [or, og, ob] = transform(r, g, b);
        data[ptr] = clamp01(or);
        data[ptr + 1] = clamp01(og);
        data[ptr + 2] = clamp01(ob);
        ptr += 3;
      }
    }
  }
  return {
    id,
    name,
    tagline,
    size,
    domainMin: [0, 0, 0],
    domainMax: [1, 1, 1],
    data,
    builtIn: true,
  };
}

function sCurve(v: number, strength: number): number {
  const c = v - 0.5;
  return clamp01(0.5 + c * (1 + strength) - Math.pow(c, 3) * (4 * strength * 0.45));
}

export const BUILT_IN_3D_LUTS: readonly Lut3D[] = [
  generateProceduralLut(
    'cinematic-teal-orange',
    'Teal & Orange Blockbuster',
    'Cool shadow depth with warm cinema skin-tone highlights',
    9,
    (r, g, b) => {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const shadowWeight = Math.max(0, 1 - luma * 1.8);
      const highlightWeight = Math.max(0, (luma - 0.35) / 0.65);
      const or = sCurve(r + highlightWeight * 0.09 - shadowWeight * 0.06, 0.18);
      const og = sCurve(g + shadowWeight * 0.03 + highlightWeight * 0.02, 0.14);
      const ob = sCurve(b + shadowWeight * 0.11 - highlightWeight * 0.08, 0.16);
      return [or, og, ob];
    }
  ),
  generateProceduralLut(
    'kodak-warm-film',
    'Kodak 2383 Warm Film',
    'Soft rolled highlights, lifted film blacks, rich golden mids',
    9,
    (r, g, b) => {
      const liftedR = 0.025 + r * 0.95;
      const liftedG = 0.02 + g * 0.95;
      const liftedB = 0.015 + b * 0.91;
      return [
        sCurve(liftedR * 1.05, 0.14),
        sCurve(liftedG * 1.01, 0.12),
        sCurve(liftedB * 0.94, 0.12),
      ];
    }
  ),
  generateProceduralLut(
    'clean-rec709-punch',
    'Rec.709 Crisp Punch',
    'Balanced broadcast contrast & subtle saturation lift for YouTube/SaaS',
    9,
    (r, g, b) => {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const sat = 1.16;
      return [
        sCurve(luma + (r - luma) * sat, 0.16),
        sCurve(luma + (g - luma) * sat, 0.16),
        sCurve(luma + (b - luma) * sat, 0.16),
      ];
    }
  ),
  generateProceduralLut(
    'noir-silver-chrome',
    'Noir Silver Chrome',
    'High-contrast editorial monochrome with cool silver highlights',
    9,
    (r, g, b) => {
      const mono = sCurve(0.299 * r + 0.587 * g + 0.114 * b, 0.28);
      return [mono * 0.97, mono * 0.99, Math.min(1, mono * 1.04)];
    }
  ),
];

const parsedCustomLutCache = new Map<string, Lut3D>();

export function resolveLutById(
  lutId: string | null | undefined,
  customLuts?: CustomBrandLutRecord[]
): Lut3D | null {
  if (!lutId) return null;
  const builtIn = BUILT_IN_3D_LUTS.find((l) => l.id === lutId);
  if (builtIn) return builtIn;

  const custom = customLuts?.find((c) => c.id === lutId);
  if (!custom) return null;

  const cacheKey = `${custom.id}:${custom.cubeText.length}`;
  const cached = parsedCustomLutCache.get(cacheKey);
  if (cached) return cached;

  try {
    const parsed = parseCubeLut(custom.cubeText, {
      id: custom.id,
      fallbackName: custom.name,
    });
    parsedCustomLutCache.set(cacheKey, parsed);
    return parsed;
  } catch {
    return null;
  }
}
