/**
 * Lightweight, zero-dependency ZIP (STORE / method 0) archive builder for
 * already-compressed binary media assets such as .mp4 and .webm videos.
 *
 * Conforms to PKWARE APPNOTE 6.3.x with IEEE 802.3 CRC-32 checksums and
 * UTF-8 filename encoding (general purpose bit flag 0x0800).
 */

export interface ZipInputEntry {
  name: string;
  data: Blob | Uint8Array;
  lastModified?: Date | number;
}

export interface CreateZipProgress {
  completed: number;
  total: number;
  currentFileName: string;
}

export interface CreateZipOptions {
  onProgress?: (progress: CreateZipProgress) => void;
  shouldAbort?: () => boolean;
}

export class ZipArchiveCancelledError extends Error {
  constructor(message = 'ZIP archive creation was cancelled.') {
    super(message);
    this.name = 'ZipArchiveCancelledError';
  }
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Computes standard IEEE 802.3 CRC-32 checksum over a byte buffer.
 */
export function crc32(bytes: Uint8Array, previousCrc = 0): number {
  let crc = (previousCrc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Encodes a Date into MS-DOS time and date 16-bit fields used by ZIP headers.
 */
function toDosDateTime(input?: Date | number): { dosTime: number; dosDate: number } {
  const date =
    input instanceof Date
      ? input
      : typeof input === 'number' && Number.isFinite(input)
        ? new Date(input)
        : new Date();

  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = date.getSeconds();

  const dosTime =
    ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | ((seconds >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);

  return { dosTime, dosDate };
}

/**
 * Sanitizes an archive entry filename to prevent directory traversal or invalid separators.
 */
export function sanitizeZipEntryName(name: string, fallback = 'video.webm'): string {
  const cleaned = name
    .replace(/\\/g, '/')
    .split('/')
    .filter((segment) => segment && segment !== '.' && segment !== '..')
    .join('_')
    .replace(/[\u0000-\u001f]/g, '')
    .trim();

  return cleaned || fallback;
}

/**
 * Builds a timestamped local filename for bulk rendered video ZIP archives.
 */
export function buildRenderZipFileName(now: Date = new Date()): string {
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, '-');
  return `drivecut-renders-${stamp}.zip`;
}

async function readEntryBytes(data: Blob | Uint8Array): Promise<Uint8Array> {
  if (data instanceof Uint8Array) {
    return data;
  }
  const buffer = await data.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Packages the provided entries into a valid ZIP archive Blob using STORE (method 0).
 */
export async function createStoreZipBlob(
  entries: ReadonlyArray<ZipInputEntry>,
  options: CreateZipOptions = {}
): Promise<Blob> {
  const encoder = new TextEncoder();
  const localParts: BlobPart[] = [];
  const centralDirParts: Uint8Array<ArrayBuffer>[] = [];

  let localOffset = 0;
  let centralDirSize = 0;

  for (let i = 0; i < entries.length; i += 1) {
    if (options.shouldAbort?.()) {
      throw new ZipArchiveCancelledError();
    }

    const entry = entries[i];
    const safeName = sanitizeZipEntryName(entry.name, `render-${i + 1}.webm`);
    const nameBytes = encoder.encode(safeName);
    const bytes = await readEntryBytes(entry.data);

    if (options.shouldAbort?.()) {
      throw new ZipArchiveCancelledError();
    }

    const checksum = crc32(bytes);
    const size = bytes.byteLength;
    const { dosTime, dosDate } = toDosDateTime(entry.lastModified);

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lfh = new DataView(localHeader.buffer);
    lfh.setUint32(0, 0x04034b50, true); // Local file header signature
    lfh.setUint16(4, 20, true); // Version needed to extract (2.0)
    lfh.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lfh.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lfh.setUint16(10, dosTime, true);
    lfh.setUint16(12, dosDate, true);
    lfh.setUint32(14, checksum, true);
    lfh.setUint32(18, size, true); // Compressed size
    lfh.setUint32(22, size, true); // Uncompressed size
    lfh.setUint16(26, nameBytes.length, true);
    lfh.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    // Preserve the original Blob when available to avoid holding duplicate copies in memory
    localParts.push(localHeader);
    localParts.push(entry.data instanceof Blob ? entry.data : bytes.slice());

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cdh = new DataView(centralHeader.buffer);
    cdh.setUint32(0, 0x02014b50, true); // Central directory signature
    cdh.setUint16(4, 20, true); // Version made by
    cdh.setUint16(6, 20, true); // Version needed to extract
    cdh.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cdh.setUint16(10, 0, true); // Compression method: 0 (STORE)
    cdh.setUint16(12, dosTime, true);
    cdh.setUint16(14, dosDate, true);
    cdh.setUint32(16, checksum, true);
    cdh.setUint32(20, size, true);
    cdh.setUint32(24, size, true);
    cdh.setUint16(28, nameBytes.length, true);
    cdh.setUint16(30, 0, true); // Extra field length
    cdh.setUint16(32, 0, true); // File comment length
    cdh.setUint16(34, 0, true); // Disk number start
    cdh.setUint16(36, 0, true); // Internal file attributes
    cdh.setUint32(38, 0, true); // External file attributes
    cdh.setUint32(42, localOffset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    centralDirParts.push(centralHeader);
    localOffset += localHeader.byteLength + size;
    centralDirSize += centralHeader.byteLength;

    options.onProgress?.({
      completed: i + 1,
      total: entries.length,
      currentFileName: safeName,
    });
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06054b50, true); // EOCD signature
  eocdView.setUint16(4, 0, true); // Disk number
  eocdView.setUint16(6, 0, true); // Central directory start disk
  eocdView.setUint16(8, entries.length, true); // Entries on this disk
  eocdView.setUint16(10, entries.length, true); // Total entries
  eocdView.setUint32(12, centralDirSize, true); // Central directory size
  eocdView.setUint32(16, localOffset, true); // Central directory offset
  eocdView.setUint16(20, 0, true); // Comment length

  return new Blob([...localParts, ...centralDirParts, eocd], {
    type: 'application/zip',
  });
}

/**
 * Triggers a local browser download for a generated ZIP Blob.
 */
export function triggerZipBlobDownload(blob: Blob, fileName: string): void {
  if (typeof document === 'undefined') {
    throw new Error('Browser document is unavailable for ZIP download.');
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
