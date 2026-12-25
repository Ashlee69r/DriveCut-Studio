export const HARDWARE_ACCEL_STORAGE_PREFIX = 'drivecut_hardware_accel_v1_';

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export type VideoFilterEngineMode = 'webgpu' | 'webgl' | '2d-fallback';

export interface GraphicsCapabilities {
  webgl: boolean;
  webgpuApiPresent: boolean;
  webcodecsVideo: boolean;
  webcodecsAudio: boolean;
}

export function getHardwareAccelerationStorageKey(userKey: string): string {
  const safeKey = (userKey || 'default').trim() || 'default';
  return `${HARDWARE_ACCEL_STORAGE_PREFIX}${safeKey}`;
}

export function parseHardwareAccelerationSetting(
  raw: string | null | undefined
): boolean {
  if (raw === 'false' || raw === '0') {
    return false;
  }
  return true;
}

export function loadHardwareAccelerationEnabled(
  userKey = 'default',
  storage?: StorageLike | null
): boolean {
  try {
    const targetStorage =
      storage ??
      (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!targetStorage) return true;
    const raw = targetStorage.getItem(
      getHardwareAccelerationStorageKey(userKey)
    );
    return parseHardwareAccelerationSetting(raw);
  } catch {
    return true;
  }
}

export function saveHardwareAccelerationEnabled(
  userKey: string,
  enabled: boolean,
  storage?: StorageLike | null
): void {
  try {
    const targetStorage =
      storage ??
      (typeof window !== 'undefined' ? window.localStorage : undefined);
    if (!targetStorage) return;
    targetStorage.setItem(
      getHardwareAccelerationStorageKey(userKey),
      enabled ? 'true' : 'false'
    );
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

/**
 * Returns WebCodecs VideoEncoder HardwareAcceleration probe order.
 * When enabled, prefer hardware encoding first, then browser default, then software.
 * When disabled, force software encoding before browser default so GPU encoder paths are avoided.
 */
export function getWebCodecsAccelerationOrder(
  hardwareAccelerationEnabled: boolean
): HardwareAcceleration[] {
  return hardwareAccelerationEnabled
    ? ['prefer-hardware', 'no-preference', 'prefer-software']
    : ['prefer-software', 'no-preference'];
}

export function detectGraphicsCapabilities(): GraphicsCapabilities {
  let webgl = false;
  if (typeof document !== 'undefined') {
    try {
      const probeCanvas = document.createElement('canvas');
      const gl =
        probeCanvas.getContext('webgl2') ||
        probeCanvas.getContext('webgl') ||
        probeCanvas.getContext('experimental-webgl');
      webgl = Boolean(gl);
    } catch {
      webgl = false;
    }
  }

  const webgpuApiPresent =
    typeof navigator !== 'undefined' &&
    typeof (navigator as Navigator & { gpu?: { requestAdapter?: unknown } }).gpu
      ?.requestAdapter === 'function';

  const webcodecsVideo =
    typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const webcodecsAudio =
    typeof AudioEncoder !== 'undefined' && typeof AudioData !== 'undefined';

  return {
    webgl,
    webgpuApiPresent,
    webcodecsVideo,
    webcodecsAudio,
  };
}

export async function probeWebGpuAdapterAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const gpu = (
    navigator as Navigator & {
      gpu?: {
        requestAdapter?: (options?: {
          powerPreference?: 'low-power' | 'high-performance';
        }) => Promise<unknown | null>;
      };
    }
  ).gpu;
  if (!gpu || typeof gpu.requestAdapter !== 'function') {
    return false;
  }
  try {
    const adapter = await gpu.requestAdapter({
      powerPreference: 'high-performance',
    });
    return Boolean(adapter);
  } catch {
    return false;
  }
}
