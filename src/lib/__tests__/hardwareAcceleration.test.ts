import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectGraphicsCapabilities,
  getHardwareAccelerationStorageKey,
  getWebCodecsAccelerationOrder,
  HARDWARE_ACCEL_STORAGE_PREFIX,
  loadHardwareAccelerationEnabled,
  parseHardwareAccelerationSetting,
  probeWebGpuAdapterAvailable,
  saveHardwareAccelerationEnabled,
} from '../hardwareAcceleration.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('getHardwareAccelerationStorageKey scopes per user and defaults cleanly', () => {
  assert.equal(
    getHardwareAccelerationStorageKey('alice@example.com'),
    `${HARDWARE_ACCEL_STORAGE_PREFIX}alice@example.com`
  );
  assert.equal(
    getHardwareAccelerationStorageKey(''),
    `${HARDWARE_ACCEL_STORAGE_PREFIX}default`
  );
  assert.equal(
    getHardwareAccelerationStorageKey('   '),
    `${HARDWARE_ACCEL_STORAGE_PREFIX}default`
  );
});

test('parseHardwareAccelerationSetting defaults to true and recognizes false strings', () => {
  assert.equal(parseHardwareAccelerationSetting(null), true);
  assert.equal(parseHardwareAccelerationSetting(undefined), true);
  assert.equal(parseHardwareAccelerationSetting('true'), true);
  assert.equal(parseHardwareAccelerationSetting('1'), true);
  assert.equal(parseHardwareAccelerationSetting('unexpected'), true);
  assert.equal(parseHardwareAccelerationSetting('false'), false);
  assert.equal(parseHardwareAccelerationSetting('0'), false);
});

test('saveHardwareAccelerationEnabled and loadHardwareAccelerationEnabled persist per user', () => {
  const storage = createMemoryStorage();

  assert.equal(loadHardwareAccelerationEnabled('user-a', storage), true);
  saveHardwareAccelerationEnabled('user-a', false, storage);
  assert.equal(loadHardwareAccelerationEnabled('user-a', storage), false);
  assert.equal(loadHardwareAccelerationEnabled('user-b', storage), true);

  saveHardwareAccelerationEnabled('user-a', true, storage);
  assert.equal(loadHardwareAccelerationEnabled('user-a', storage), true);
});

test('loadHardwareAccelerationEnabled and saveHardwareAccelerationEnabled tolerate failing storage', () => {
  const brokenStorage = {
    getItem() {
      throw new Error('blocked');
    },
    setItem() {
      throw new Error('quota exceeded');
    },
  };

  assert.equal(loadHardwareAccelerationEnabled('user-a', brokenStorage), true);
  assert.doesNotThrow(() =>
    saveHardwareAccelerationEnabled('user-a', false, brokenStorage)
  );
});

test('getWebCodecsAccelerationOrder switches between hardware-first and software-first modes', () => {
  assert.deepEqual(getWebCodecsAccelerationOrder(true), [
    'prefer-hardware',
    'no-preference',
    'prefer-software',
  ]);
  assert.deepEqual(getWebCodecsAccelerationOrder(false), [
    'prefer-software',
    'no-preference',
  ]);
});

test('detectGraphicsCapabilities and probeWebGpuAdapterAvailable safely handle headless runtimes', async () => {
  const caps = detectGraphicsCapabilities();
  assert.equal(typeof caps.webgl, 'boolean');
  assert.equal(typeof caps.webgpuApiPresent, 'boolean');
  assert.equal(typeof caps.webcodecsVideo, 'boolean');
  assert.equal(typeof caps.webcodecsAudio, 'boolean');

  const gpuAvailable = await probeWebGpuAdapterAvailable();
  assert.equal(typeof gpuAvailable, 'boolean');
});
