import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterRecentSearches,
  loadRecentSearches,
  MAX_RECENT_SEARCHES,
  RecentSearchEntry,
  recordRecentSearch,
  removeRecentSearch,
  saveRecentSearches,
} from '../lib/recentSearches.js';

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
      return map.has(key) ? (map.get(key) as string) : null;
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

test('recordRecentSearch deduplicates case-insensitively, promotes newest, and caps at 10 entries', () => {
  assert.equal(MAX_RECENT_SEARCHES, 10);

  let entries: RecentSearchEntry[] = [];

  // Blank queries are ignored
  entries = recordRecentSearch(entries, { query: '   ', scope: 'all', timestamp: 1 });
  assert.equal(entries.length, 0);

  // Add 12 distinct queries
  for (let i = 1; i <= 12; i += 1) {
    entries = recordRecentSearch(entries, {
      query: `query-${i}`,
      scope: i % 2 === 0 ? 'my-drive' : 'all',
      timestamp: i * 100,
    });
  }

  assert.equal(entries.length, 10);
  assert.equal(entries[0].query, 'query-12');
  assert.equal(entries[9].query, 'query-3');

  // Re-recording query-5 with a folder target promotes it to top and preserves 10-item cap
  entries = recordRecentSearch(entries, {
    query: 'QUERY-5',
    scope: 'shared',
    timestamp: 5000,
    targetFolder: {
      id: 'folder-5',
      name: 'Client 5',
      shared: true,
    },
  });

  assert.equal(entries.length, 10);
  assert.equal(entries[0].query, 'QUERY-5');
  assert.equal(entries[0].scope, 'shared');
  assert.deepEqual(entries[0].targetFolder, {
    id: 'folder-5',
    name: 'Client 5',
    shared: true,
  });

  // Subsequent search on same query without targetFolder keeps existing targetFolder
  entries = recordRecentSearch(entries, {
    query: 'query-5',
    scope: 'all',
    timestamp: 6000,
  });
  assert.equal(entries.length, 10);
  assert.equal(entries[0].targetFolder?.id, 'folder-5');
});

test('loadRecentSearches and saveRecentSearches persist per user and recover from invalid JSON', () => {
  const originalStorage = globalThis.localStorage;
  const mockStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });

  try {
    const sample: RecentSearchEntry[] = [
      {
        query: 'Client Projects',
        scope: 'my-drive',
        timestamp: 123456,
        targetFolder: { id: 'folder-projects', name: 'Client Projects' },
      },
      {
        query: 'studio intro',
        scope: 'all',
        timestamp: 123400,
      },
    ];

    saveRecentSearches('user-alpha', sample);
    assert.deepEqual(loadRecentSearches('user-alpha'), sample);
    assert.deepEqual(loadRecentSearches('user-beta'), []);

    // Malformed payload recovery
    mockStorage.setItem('drivecut_recent_searches_v1_corrupt', '{not-valid-json');
    assert.deepEqual(loadRecentSearches('corrupt'), []);

    // Quota error resilience
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        ...mockStorage,
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
    });
    assert.doesNotThrow(() => saveRecentSearches('user-alpha', sample));
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalStorage,
    });
  }
});

test('removeRecentSearch removes matching queries case-insensitively', () => {
  const list: RecentSearchEntry[] = [
    { query: 'Client Projects', scope: 'all', timestamp: 10 },
    { query: 'B-Roll', scope: 'shared', timestamp: 9 },
  ];

  const remaining = removeRecentSearch(list, 'client projects');
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].query, 'B-Roll');
});

test('recordRecentSearch and storage preserve fileType and folder filters while omitting default all', () => {
  const originalStorage = globalThis.localStorage;
  const mockStorage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: mockStorage,
  });

  try {
    let entries: RecentSearchEntry[] = [];
    entries = recordRecentSearch(entries, {
      query: 'Launch Reel',
      scope: 'my-drive',
      fileType: 'video',
      folder: { id: 'folder-campaign', name: 'Q4 Campaign' },
      timestamp: 1000,
    });

    assert.equal(entries[0].fileType, 'video');
    assert.deepEqual(entries[0].folder, {
      id: 'folder-campaign',
      name: 'Q4 Campaign',
    });

    saveRecentSearches('user-filters', entries);
    const loaded = loadRecentSearches('user-filters');
    assert.deepEqual(loaded, entries);

    // Updating same query with default fileType 'all' and null folder clears saved filters
    const cleared = recordRecentSearch(entries, {
      query: 'launch reel',
      scope: 'all',
      fileType: 'all',
      folder: null,
      timestamp: 2000,
    });
    assert.equal('fileType' in cleared[0], false);
    assert.equal('folder' in cleared[0], false);
  } finally {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: originalStorage,
    });
  }
});

test('filterRecentSearches prioritizes prefix matches, excludes exact duplicates, and enforces limit', () => {
  const entries: RecentSearchEntry[] = [
    { query: 'drone', scope: 'all', timestamp: 500 },
    { query: 'wedding drone footage', scope: 'shared', timestamp: 400 },
    { query: 'Drone Shots 4K', scope: 'my-drive', timestamp: 300 },
    { query: 'drone audio stems', scope: 'all', timestamp: 200 },
    { query: 'aerial drone b-roll', scope: 'all', timestamp: 100 },
  ];

  // Exact match ("drone") is excluded; prefix matches precede substring matches
  const matches = filterRecentSearches(entries, 'drone', 3);
  assert.deepEqual(
    matches.map((m) => m.query),
    ['Drone Shots 4K', 'drone audio stems', 'wedding drone footage']
  );

  // Empty query returns no matches
  assert.deepEqual(filterRecentSearches(entries, '   '), []);
});

