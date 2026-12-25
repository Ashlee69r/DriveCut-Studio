import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildRenderCompleteDesktopNotification,
  buildRenderFailedDesktopNotification,
  getDesktopNotificationPermission,
  hasStoredDesktopRenderAlertsPreference,
  isAppTabUnfocused,
  loadDesktopRenderAlertsEnabled,
  NotificationConstructorLike,
  requestDesktopNotificationPermission,
  saveDesktopRenderAlertsEnabled,
  sendDesktopRenderNotification,
} from '../desktopNotifications.ts';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createFakeNotificationApi(initialPermission: NotificationPermission = 'default') {
  const instances: Array<{
    title: string;
    options?: NotificationOptions;
    onclick: ((this: Notification, ev: Event) => unknown) | null;
    closed: boolean;
  }> = [];

  let currentPermission: NotificationPermission = initialPermission;
  let nextPermission: NotificationPermission = 'granted';

  class FakeNotification {
    static get permission(): NotificationPermission {
      return currentPermission;
    }

    static async requestPermission(): Promise<NotificationPermission> {
      currentPermission = nextPermission;
      return currentPermission;
    }

    onclick: ((this: Notification, ev: Event) => unknown) | null = null;
    closed = false;

    constructor(title: string, options?: NotificationOptions) {
      const record = {
        title,
        options,
        onclick: null as ((this: Notification, ev: Event) => unknown) | null,
        closed: false,
      };
      instances.push(record);

      Object.defineProperty(this, 'onclick', {
        get: () => record.onclick,
        set: (fn) => {
          record.onclick = fn;
        },
      });
      this.close = () => {
        this.closed = true;
        record.closed = true;
      };
    }

    close: () => void;
  }

  return {
    api: FakeNotification as unknown as NotificationConstructorLike,
    instances,
    setNextPermission(perm: NotificationPermission) {
      nextPermission = perm;
    },
    setPermission(perm: NotificationPermission) {
      currentPermission = perm;
    },
  };
}

test('loadDesktopRenderAlertsEnabled and saveDesktopRenderAlertsEnabled isolate settings per user', () => {
  const storage = createMemoryStorage();
  assert.equal(hasStoredDesktopRenderAlertsPreference('user-a', storage), false);
  assert.equal(loadDesktopRenderAlertsEnabled('user-a', storage), false);

  saveDesktopRenderAlertsEnabled('user-a', true, storage);
  assert.equal(hasStoredDesktopRenderAlertsPreference('user-a', storage), true);
  assert.equal(loadDesktopRenderAlertsEnabled('user-a', storage), true);
  assert.equal(hasStoredDesktopRenderAlertsPreference('user-b', storage), false);
  assert.equal(loadDesktopRenderAlertsEnabled('user-b', storage), false);

  saveDesktopRenderAlertsEnabled('user-a', false, storage);
  assert.equal(hasStoredDesktopRenderAlertsPreference('user-a', storage), true);
  assert.equal(loadDesktopRenderAlertsEnabled('user-a', storage), false);
});

test('requestDesktopNotificationPermission handles default, granted, denied, and unsupported states', async () => {
  assert.equal(getDesktopNotificationPermission(null), 'unsupported');
  assert.equal(await requestDesktopNotificationPermission(null), 'unsupported');

  const fake = createFakeNotificationApi('default');
  assert.equal(getDesktopNotificationPermission(fake.api), 'default');

  fake.setNextPermission('granted');
  assert.equal(await requestDesktopNotificationPermission(fake.api), 'granted');
  assert.equal(getDesktopNotificationPermission(fake.api), 'granted');

  const deniedFake = createFakeNotificationApi('default');
  deniedFake.setNextPermission('denied');
  assert.equal(await requestDesktopNotificationPermission(deniedFake.api), 'denied');
});

test('isAppTabUnfocused detects hidden visibility or lost window focus', () => {
  assert.equal(
    isAppTabUnfocused({ visibilityState: 'hidden', hidden: true, hasFocus: () => true }),
    true
  );
  assert.equal(
    isAppTabUnfocused({ visibilityState: 'visible', hidden: false, hasFocus: () => false }),
    true
  );
  assert.equal(
    isAppTabUnfocused({ visibilityState: 'visible', hidden: false, hasFocus: () => true }),
    false
  );
});

test('sendDesktopRenderNotification dispatches Notification with click-to-focus handler on render complete and failure', () => {
  const fake = createFakeNotificationApi('granted');
  let focused = false;
  let clicked = false;

  const completePayload = buildRenderCompleteDesktopNotification({
    fileName: 'drivecut-1080p-high.webm',
    fileSizeBytes: 2_500_000,
    presetLabel: '1080p High · VP9',
    dimensions: '1920×1080',
    targetFolder: { id: 'folder-1', name: 'Client Renders' },
    jobId: 'job-42',
  });

  // Disabled -> does not send
  const disabledRes = sendDesktopRenderNotification(completePayload, {
    enabled: false,
    notificationApi: fake.api,
  });
  assert.equal(disabledRes.sent, false);
  assert.equal(disabledRes.reason, 'disabled');
  assert.equal(fake.instances.length, 0);

  // Enabled + granted -> dispatches notification and focuses window on click
  const sentRes = sendDesktopRenderNotification(completePayload, {
    enabled: true,
    notificationApi: fake.api,
    win: {
      focus: () => {
        focused = true;
      },
    },
    onClick: () => {
      clicked = true;
    },
  });
  assert.equal(sentRes.sent, true);
  assert.equal(fake.instances.length, 1);
  assert.equal(fake.instances[0].title, 'Video render complete');
  assert.match(fake.instances[0].options?.body ?? '', /drivecut-1080p-high\.webm/);
  assert.match(fake.instances[0].options?.body ?? '', /Client Renders/);
  assert.equal(fake.instances[0].options?.tag, 'drivecut-render-complete-job-42');
  assert.equal(fake.instances[0].options?.icon, '/pwa-192x192.png');

  fake.instances[0].onclick?.call({} as Notification, {} as Event);
  assert.equal(focused, true);
  assert.equal(clicked, true);
  assert.equal(fake.instances[0].closed, true);

  // Failure notification payload
  const failedPayload = buildRenderFailedDesktopNotification({
    reason: 'H.264 WebCodecs unavailable',
    presetLabel: '1080p High',
    exportFormat: 'mp4',
    jobId: 'job-99',
  });
  const failRes = sendDesktopRenderNotification(failedPayload, {
    enabled: true,
    onlyWhenBackgrounded: true,
    notificationApi: fake.api,
    doc: { visibilityState: 'hidden', hidden: true, hasFocus: () => false },
  });
  assert.equal(failRes.sent, true);
  assert.equal(fake.instances.length, 2);
  assert.equal(fake.instances[1].title, 'Video render failed');
  assert.match(fake.instances[1].options?.body ?? '', /1080p High · \.mp4/);
  assert.match(fake.instances[1].options?.body ?? '', /H\.264 WebCodecs unavailable/);

  // onlyWhenBackgrounded skips when tab is visible & focused
  const skippedFocusRes = sendDesktopRenderNotification(failedPayload, {
    enabled: true,
    onlyWhenBackgrounded: true,
    notificationApi: fake.api,
    doc: { visibilityState: 'visible', hidden: false, hasFocus: () => true },
  });
  assert.equal(skippedFocusRes.sent, false);
  assert.equal(skippedFocusRes.reason, 'tab-focused');
});
