import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRenderZipFileName,
  crc32,
  createStoreZipBlob,
  sanitizeZipEntryName,
  ZipArchiveCancelledError,
} from '../zipArchive.ts';

function parseStoreZip(buffer: Uint8Array): Array<{ name: string; content: Uint8Array; crc: number }> {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const decoder = new TextDecoder();

  // Locate EOCD at the end (no comment in our archives => last 22 bytes)
  const eocdOffset = buffer.byteLength - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'EOCD signature must match');

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  assert.equal(cdOffset + cdSize, eocdOffset, 'Central directory must end right before EOCD');

  const results: Array<{ name: string; content: Uint8Array; crc: number }> = [];
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50, 'Central dir header signature must match');
    const flags = view.getUint16(cursor + 8, true);
    assert.equal(flags & 0x0800, 0x0800, 'UTF-8 bit flag must be set');
    const method = view.getUint16(cursor + 10, true);
    assert.equal(method, 0, 'STORE compression method must be 0');

    const crc = view.getUint32(cursor + 16, true);
    const compSize = view.getUint32(cursor + 20, true);
    const uncompSize = view.getUint32(cursor + 24, true);
    assert.equal(compSize, uncompSize);

    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const name = decoder.decode(buffer.subarray(cursor + 46, cursor + 46 + nameLen));

    // Verify matching Local File Header
    assert.equal(view.getUint32(localOffset, true), 0x04034b50, 'Local header signature must match');
    const localCrc = view.getUint32(localOffset + 14, true);
    const localSize = view.getUint32(localOffset + 18, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    assert.equal(localCrc, crc);
    assert.equal(localSize, uncompSize);

    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const content = buffer.subarray(dataStart, dataStart + localSize);
    assert.equal(crc32(content), crc, `CRC-32 mismatch for ${name}`);

    results.push({ name, content, crc });
    cursor += 46 + nameLen + extraLen + commentLen;
  }

  return results;
}

test('crc32 matches standard IEEE 802.3 test vector', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('sanitizeZipEntryName strips directory traversal and control chars', () => {
  assert.equal(sanitizeZipEntryName('../../secret\\render.mp4'), 'secret_render.mp4');
  assert.equal(sanitizeZipEntryName('   '), 'video.webm');
  assert.equal(sanitizeZipEntryName('clip-héllo-1080p.mp4'), 'clip-héllo-1080p.mp4');
});

test('buildRenderZipFileName returns a clean timestamped .zip filename', () => {
  const name = buildRenderZipFileName(new Date('2026-11-29T18:32:12.000Z'));
  assert.equal(name, 'drivecut-renders-2026-11-29-18-32-12.zip');
});

test('createStoreZipBlob packages multiple binary files into a valid ZIP archive', async () => {
  const payloadA = new Uint8Array([0x00, 0x01, 0x02, 0x03, 0xff, 0xee, 0xdd]);
  const payloadB = new TextEncoder().encode('WebM mock stream payload — 1080p 🎬');
  const progressCalls: Array<{ completed: number; total: number; currentFileName: string }> = [];

  const zipBlob = await createStoreZipBlob(
    [
      { name: 'clip-one.mp4', data: new Blob([payloadA], { type: 'video/mp4' }) },
      { name: 'clip-two-🎬.webm', data: payloadB },
    ],
    {
      onProgress: (p) => progressCalls.push(p),
    }
  );

  assert.equal(zipBlob.type, 'application/zip');
  assert.deepEqual(progressCalls, [
    { completed: 1, total: 2, currentFileName: 'clip-one.mp4' },
    { completed: 2, total: 2, currentFileName: 'clip-two-🎬.webm' },
  ]);

  const bytes = new Uint8Array(await zipBlob.arrayBuffer());
  const parsed = parseStoreZip(bytes);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'clip-one.mp4');
  assert.deepEqual(Array.from(parsed[0].content), Array.from(payloadA));
  assert.equal(parsed[1].name, 'clip-two-🎬.webm');
  assert.deepEqual(Array.from(parsed[1].content), Array.from(payloadB));
});

test('createStoreZipBlob throws ZipArchiveCancelledError when aborted', async () => {
  let aborted = false;
  await assert.rejects(
    async () => {
      await createStoreZipBlob(
        [
          { name: 'a.mp4', data: new Uint8Array([1, 2, 3]) },
          { name: 'b.mp4', data: new Uint8Array([4, 5, 6]) },
        ],
        {
          onProgress: () => {
            aborted = true;
          },
          shouldAbort: () => aborted,
        }
      );
    },
    (err: unknown) => err instanceof ZipArchiveCancelledError
  );
});
