import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FOLDER_LABELS,
  loadFolderTagStore,
  saveFolderTagStore,
  type FolderTagStoreState,
} from '../lib/folderTags.ts';

function createMemoryStorage(): Storage {
  const backing = new Map<string, string>();
  return {
    get length() {
      return backing.size;
    },
    clear() {
      backing.clear();
    },
    getItem(key: string) {
      return backing.has(key) ? backing.get(key)! : null;
    },
    key(index: number) {
      return Array.from(backing.keys())[index] ?? null;
    },
    removeItem(key: string) {
      backing.delete(key);
    },
    setItem(key: string, value: string) {
      backing.set(key, value);
    },
  };
}

function installMockLocalStorage(storage: Storage): void {
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });
}

test('loadFolderTagStore returns defaults on cold boot with empty storage', () => {
  const storage = createMemoryStorage();
  installMockLocalStorage(storage);

  const initial = loadFolderTagStore('user-cold-boot');
  assert.deepEqual(initial.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(initial.taggedFolders, {});
  assert.equal(storage.length, 0);
});

test('saveFolderTagStore serializes labels and taggedFolders so reloads restore identical state', () => {
  const storage = createMemoryStorage();
  installMockLocalStorage(storage);

  const stateToSave: FolderTagStoreState = {
    labels: [
      ...DEFAULT_FOLDER_LABELS,
      { id: 'lbl-drone', name: 'Drone Footage', color: '#4F46E5' },
      { id: 'lbl-final', name: 'Final Cuts', color: '#0D9488' },
    ],
    taggedFolders: {
      'folder-my-drive': {
        folderId: 'folder-my-drive',
        folderName: '2026 Raw Captures',
        section: 'my-drive',
        labelIds: ['lbl-priority', 'lbl-drone'],
        updatedAt: 1731900000000,
      },
      'folder-shared-drive': {
        folderId: 'folder-shared-drive',
        folderName: 'Agency Deliverables',
        driveId: 'drive-agency-99',
        section: 'shared-drives',
        labelIds: ['lbl-client', 'lbl-final'],
        updatedAt: 1731900005500,
      },
    },
  };

  saveFolderTagStore('karmanarchy1978@gmail.com', stateToSave);

  // Verify raw JSON serialization shape under expected storage key
  const rawPayload = storage.getItem('drivecut_folder_tags_v1_karmanarchy1978@gmail.com');
  assert.ok(rawPayload !== null);
  const parsedRaw = JSON.parse(rawPayload) as FolderTagStoreState;
  assert.equal(parsedRaw.labels.length, DEFAULT_FOLDER_LABELS.length + 2);
  assert.equal(parsedRaw.taggedFolders['folder-shared-drive'].driveId, 'drive-agency-99');

  // Re-create a fresh Storage facade backed by the same serialized JSON to simulate page reload
  const rawSnapshot = new Map<string, string>([
    ['drivecut_folder_tags_v1_karmanarchy1978@gmail.com', rawPayload],
  ]);
  const reloadedStorage: Storage = {
    get length() {
      return rawSnapshot.size;
    },
    clear: () => rawSnapshot.clear(),
    getItem: (k: string) => (rawSnapshot.has(k) ? rawSnapshot.get(k)! : null),
    key: (i: number) => Array.from(rawSnapshot.keys())[i] ?? null,
    removeItem: (k: string) => {
      rawSnapshot.delete(k);
    },
    setItem: (k: string, v: string) => {
      rawSnapshot.set(k, v);
    },
  };
  installMockLocalStorage(reloadedStorage);

  const restored = loadFolderTagStore('karmanarchy1978@gmail.com');
  assert.deepEqual(restored, stateToSave);
});

test('saveFolderTagStore and loadFolderTagStore isolate state per user and default empty userKey', () => {
  const storage = createMemoryStorage();
  installMockLocalStorage(storage);

  saveFolderTagStore('alice', {
    labels: [{ id: 'lbl-a', name: 'Alice Label', color: '#2563EB' }],
    taggedFolders: {
      'f-alice': {
        folderId: 'f-alice',
        folderName: 'Alice Folder',
        section: 'my-drive',
        labelIds: ['lbl-a'],
        updatedAt: 100,
      },
    },
  });

  saveFolderTagStore('', {
    labels: [{ id: 'lbl-def', name: 'Default Label', color: '#059669' }],
    taggedFolders: {},
  });

  const aliceLoaded = loadFolderTagStore('alice');
  const bobLoaded = loadFolderTagStore('bob');
  const defaultLoaded = loadFolderTagStore('default');

  assert.equal(aliceLoaded.labels[0].name, 'Alice Label');
  assert.ok(aliceLoaded.taggedFolders['f-alice']);
  assert.deepEqual(bobLoaded.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(bobLoaded.taggedFolders, {});
  assert.equal(defaultLoaded.labels[0].name, 'Default Label');
});

test('loadFolderTagStore and saveFolderTagStore handle malformed payloads and storage quota errors safely', () => {
  const storage = createMemoryStorage();
  installMockLocalStorage(storage);

  // Corrupt JSON string
  storage.setItem('drivecut_folder_tags_v1_broken', '{not valid json');
  const fromCorrupt = loadFolderTagStore('broken');
  assert.deepEqual(fromCorrupt.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(fromCorrupt.taggedFolders, {});

  // Partial / empty array / null taggedFolders payload
  storage.setItem(
    'drivecut_folder_tags_v1_partial',
    JSON.stringify({ labels: [], taggedFolders: null })
  );
  const fromPartial = loadFolderTagStore('partial');
  assert.deepEqual(fromPartial.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(fromPartial.taggedFolders, {});

  // Storage throwing QuotaExceededError should not throw uncaught exceptions
  const throwingStorage: Storage = {
    ...storage,
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  installMockLocalStorage(throwingStorage);

  assert.doesNotThrow(() => {
    saveFolderTagStore('alice', {
      labels: DEFAULT_FOLDER_LABELS,
      taggedFolders: {},
    });
  });
});

test('saveFolderTagStore persists tagged file entries with mimeType and parentFolderId alongside folders', () => {
  const storage = createMemoryStorage();
  installMockLocalStorage(storage);

  const stateToSave: FolderTagStoreState = {
    labels: [
      ...DEFAULT_FOLDER_LABELS,
      { id: 'lbl-selects', name: 'B-Roll Selects', color: '#2563EB' },
    ],
    taggedFolders: {
      'file-intro-clip': {
        folderId: 'file-intro-clip',
        folderName: 'studio-intro.mp4',
        mimeType: 'video/mp4',
        parentFolderId: 'root',
        section: 'my-drive',
        labelIds: ['lbl-priority', 'lbl-selects'],
        updatedAt: 1731900100000,
      },
      'file-broll-clip': {
        folderId: 'file-broll-clip',
        folderName: 'b-roll-shot.mp4',
        mimeType: 'video/mp4',
        parentFolderId: 'folder-projects',
        section: 'my-drive',
        labelIds: ['lbl-selects'],
        updatedAt: 1731900105000,
      },
    },
  };

  saveFolderTagStore('batch-tag-user', stateToSave);
  const restored = loadFolderTagStore('batch-tag-user');
  assert.deepEqual(restored, stateToSave);
  assert.equal(restored.taggedFolders['file-intro-clip'].mimeType, 'video/mp4');
  assert.equal(restored.taggedFolders['file-broll-clip'].parentFolderId, 'folder-projects');
});

