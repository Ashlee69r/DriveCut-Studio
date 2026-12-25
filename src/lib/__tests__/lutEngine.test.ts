import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyLut3dToRgbaBuffer,
  BUILT_IN_3D_LUTS,
  parseCubeLut,
  resolveLutById,
  sampleLut3dTrilinear,
  serializeLutToCube,
} from '../lutEngine';

const IDENTITY_2X2X2_CUBE = `
# Simple 2x2x2 identity 3D LUT
TITLE "Unit Test Identity"
LUT_3D_SIZE 2
DOMAIN_MIN 0 0 0
DOMAIN_MAX 1 1 1
0 0 0
1 0 0
0 1 0
1 1 0
0 0 1
1 0 1
0 1 1
1 1 1
`;

test('parseCubeLut parses valid 3D .cube file and trilinearly interpolates identity accurately', () => {
  const lut = parseCubeLut(IDENTITY_2X2X2_CUBE);
  assert.equal(lut.name, 'Unit Test Identity');
  assert.equal(lut.size, 2);
  assert.equal(lut.data.length, 2 * 2 * 2 * 3);

  const [r, g, b] = sampleLut3dTrilinear(lut, 0.25, 0.5, 0.75);
  assert.ok(Math.abs(r - 0.25) < 1e-5);
  assert.ok(Math.abs(g - 0.5) < 1e-5);
  assert.ok(Math.abs(b - 0.75) < 1e-5);
});

test('parseCubeLut rejects 1D LUTs, out-of-range sizes, and truncated tables', () => {
  assert.throws(() => parseCubeLut('LUT_1D_SIZE 16\n0 0 0'), /1D/);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 128\n0 0 0'), /Supported range/);
  assert.throws(() => parseCubeLut('LUT_3D_SIZE 2\n0 0 0\n1 1 1'), /Expected 8 RGB entries/);
});

test('serializeLutToCube round-trips cleanly through parseCubeLut', () => {
  const lut = BUILT_IN_3D_LUTS[0];
  const cubeText = serializeLutToCube(lut);
  const reparsed = parseCubeLut(cubeText, { id: lut.id });
  assert.equal(reparsed.size, lut.size);
  assert.equal(reparsed.name, lut.name);
  assert.equal(reparsed.data.length, lut.data.length);
});

test('applyLut3dToRgbaBuffer respects blend intensity and preserves alpha', () => {
  const noir = BUILT_IN_3D_LUTS.find((l) => l.id === 'noir-silver-chrome')!;
  const pixels = new Uint8ClampedArray([255, 60, 20, 200, 10, 240, 30, 0]);
  const copyZero = new Uint8ClampedArray(pixels);

  applyLut3dToRgbaBuffer(copyZero, noir, 0);
  assert.deepEqual(Array.from(copyZero), Array.from(pixels));

  applyLut3dToRgbaBuffer(pixels, noir, 1);
  // First pixel (opaque vivid red) should be desaturated towards silver-chrome
  assert.ok(Math.abs(pixels[0] - pixels[1]) < 35, 'Noir LUT should desaturate vivid red');
  assert.equal(pixels[3], 200, 'Alpha channel must be preserved');
  // Second pixel has alpha 0 -> untouched
  assert.equal(pixels[4], 10);
  assert.equal(pixels[7], 0);
});

test('resolveLutById resolves built-in and custom .cube LUT records', () => {
  assert.equal(resolveLutById('kodak-warm-film')?.name, 'Kodak 2383 Warm Film');
  const custom = resolveLutById('custom-id-1', [
    { id: 'custom-id-1', name: 'Agency Custom', size: 2, cubeText: IDENTITY_2X2X2_CUBE },
  ]);
  assert.equal(custom?.id, 'custom-id-1');
  assert.equal(custom?.size, 2);
});
