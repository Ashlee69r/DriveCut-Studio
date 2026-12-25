import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FOLDER_LABELS,
  LABEL_COLOR_PALETTE,
  loadFolderTagStore,
  saveFolderTagStore,
} from '../folderTags.ts';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

test('folderTags palette and defaults are well-formed', () => {
  assert.ok(LABEL_COLOR_PALETTE.length >= 6);
  assert.ok(DEFAULT_FOLDER_LABELS.length >= 3);
  for (const label of DEFAULT_FOLDER_LABELS) {
    assert.ok(label.id.length > 0);
    assert.ok(label.name.length > 0);
    assert.match(label.color, /^#[0-9A-Fa-f]{6}$/);
  }
});

test('loadFolderTagStore and saveFolderTagStore isolate state per user and recover from invalid JSON', () => {
  const storage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });

  const initial = loadFolderTagStore('user-a');
  assert.deepEqual(initial.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(initial.taggedFolders, {});

  saveFolderTagStore('user-a', {
    labels: [...DEFAULT_FOLDER_LABELS, { id: 'lbl-custom', name: 'B-Roll', color: '#4F46E5' }],
    taggedFolders: {
      folder123: {
        folderId: 'folder123',
        folderName: 'Footage',
        section: 'my-drive',
        labelIds: ['lbl-custom'],
        updatedAt: 1700000000000,
      },
    },
  });

  const reloadedA = loadFolderTagStore('user-a');
  assert.equal(reloadedA.labels.length, DEFAULT_FOLDER_LABELS.length + 1);
  assert.equal(reloadedA.taggedFolders.folder123.folderName, 'Footage');

  // Different user does not see user-a's custom labels
  const reloadedB = loadFolderTagStore('user-b');
  assert.deepEqual(reloadedB.labels, DEFAULT_FOLDER_LABELS);
  assert.deepEqual(reloadedB.taggedFolders, {});

  // Corrupted storage falls back cleanly
  storage.setItem('drivecut_folder_tags_v1_corrupt', '{invalid json');
  const recovered = loadFolderTagStore('corrupt');
  assert.deepEqual(recovered.labels, DEFAULT_FOLDER_LABELS);
});
