import type { StreamTargetChunk } from 'mediabunny';

export interface OpfsStreamSession {
  writable: WritableStream<StreamTargetChunk>;
  finalizeToBlob: (mimeType: string) => Promise<Blob>;
  cleanup: () => Promise<void>;
}

interface OpfsFileSystemDirectoryHandle {
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<OpfsFileSystemDirectoryHandle>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean }
  ) => Promise<OpfsFileSystemFileHandle>;
  removeEntry: (name: string) => Promise<void>;
}

interface OpfsFileSystemFileHandle {
  createWritable: () => Promise<{
    write: (data: {
      type: 'write';
      data: Uint8Array<ArrayBuffer>;
      position: number;
    }) => Promise<void>;
    close: () => Promise<void>;
    abort: () => Promise<void>;
  }>;
  getFile: () => Promise<File>;
}

/**
 * Returns true when the browser supports Origin Private File System (OPFS)
 * writable streams for low-RAM streaming MP4 exports.
 */
export function supportsOpfsStreaming(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.storage !== 'undefined' &&
    typeof navigator.storage.getDirectory === 'function' &&
    typeof WritableStream !== 'undefined'
  );
}

/**
 * Estimates whether an export is large enough to benefit from OPFS streaming
 * rather than keeping the full MP4 container in JavaScript heap memory.
 */
export function shouldPreferOpfsStreaming(
  totalDurationSec: number,
  bitrateBps: number,
  thresholdBytes = 96 * 1024 * 1024
): boolean {
  if (!supportsOpfsStreaming()) return false;
  if (!Number.isFinite(totalDurationSec) || !Number.isFinite(bitrateBps)) {
    return false;
  }
  const estimatedBytes = Math.max(0, totalDurationSec) * (Math.max(0, bitrateBps) / 8);
  return estimatedBytes >= thresholdBytes;
}

/**
 * Creates a temporary OPFS-backed WritableStream compatible with Mediabunny's StreamTarget.
 * Allows multi-gigabyte MP4 renders without accumulating the entire file in RAM.
 */
export async function createOpfsStreamSession(
  filePrefix = 'drivecut-export'
): Promise<OpfsStreamSession | null> {
  if (!supportsOpfsStreaming()) return null;

  try {
    const root = (await navigator.storage.getDirectory()) as unknown as OpfsFileSystemDirectoryHandle;
    const exportsDir = await root.getDirectoryHandle('drivecut-exports', {
      create: true,
    });
    const safePrefix = filePrefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'export';
    const tempName = `${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp4`;
    const fileHandle = await exportsDir.getFileHandle(tempName, { create: true });

    if (typeof fileHandle.createWritable !== 'function') {
      await exportsDir.removeEntry(tempName).catch(() => {});
      return null;
    }

    const opfsWriter = await fileHandle.createWritable();
    let writerClosed = false;

    const writable = new WritableStream<StreamTargetChunk>({
      async write(chunk) {
        await opfsWriter.write({
          type: 'write',
          data: chunk.data,
          position: chunk.position,
        });
      },
      async close() {
        if (!writerClosed) {
          writerClosed = true;
          await opfsWriter.close();
        }
      },
      async abort() {
        if (!writerClosed) {
          writerClosed = true;
          await opfsWriter.abort().catch(() => {});
        }
      },
    });

    const cleanup = async () => {
      if (!writerClosed) {
        writerClosed = true;
        await opfsWriter.abort().catch(() => {});
      }
      await exportsDir.removeEntry(tempName).catch(() => {});
    };

    const finalizeToBlob = async (mimeType: string): Promise<Blob> => {
      if (!writerClosed) {
        writerClosed = true;
        await opfsWriter.close();
      }
      const file = await fileHandle.getFile();
      // Copy into a typed Blob view backed by the OPFS File handle
      return file.type === mimeType ? file : new Blob([file], { type: mimeType });
    };

    return { writable, finalizeToBlob, cleanup };
  } catch {
    return null;
  }
}
