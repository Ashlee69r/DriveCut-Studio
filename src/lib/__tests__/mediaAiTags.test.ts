import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeMediaWithGemini,
  buildAnalyzeMediaRequest,
  collectMediaAiTagCounts,
  DEFAULT_AI_BATCH_CONCURRENCY,
  dismissSuggestedLabelFromAnalysis,
  getPendingSuggestedLabels,
  loadAutoAnalyzeMedia,
  loadMediaAiStore,
  matchesMediaBankFilters,
  MediaAiError,
  removeAiTagFromAnalysis,
  runConcurrentBatch,
  saveAutoAnalyzeMedia,
  saveMediaAiStore,
  selectAllVisibleFileIds,
  selectUnanalyzedVisibleFileIds,
  upsertMediaAiAnalysis,
} from '../mediaAiTags';
import { DriveFile, FolderLabel } from '../../types/drive';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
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
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return store;
}

const sampleVideoFile: DriveFile = {
  id: 'vid-1',
  name: 'coastline-drone-4k.mp4',
  mimeType: 'video/mp4',
  size: '18500000',
  modifiedTime: '2026-11-20T12:00:00.000Z',
  videoMediaMetadata: { width: 3840, height: 2160, durationMillis: '12400' },
};

const sampleAudioFile: DriveFile = {
  id: 'aud-1',
  name: 'upbeat-synth-bed.mp3',
  mimeType: 'audio/mpeg',
  size: '3100000',
  modifiedTime: '2026-11-21T12:00:00.000Z',
};

const sampleLabels: FolderLabel[] = [
  { id: 'lbl-client', name: 'Client Assets', color: '#059669' },
  { id: 'lbl-broll', name: 'B-Roll', color: '#2563EB' },
];

test('loadMediaAiStore and saveMediaAiStore isolate analyses per user key', () => {
  installMockLocalStorage();

  const initial = loadMediaAiStore('user-a');
  assert.deepEqual(initial, { analyses: {} });

  const updated = upsertMediaAiAnalysis(initial, {
    fileId: 'vid-1',
    summary: 'Aerial drone shot of ocean waves at golden hour.',
    tags: ['#Drone', 'ocean waves', 'drone', 'golden hour'],
    suggestedLabels: ['B-Roll', 'Client Assets', 'b-roll'],
    category: 'B-Roll',
    mood: 'Cinematic',
    analyzedAt: 1700000000000,
    model: 'gemini-4-hydrogen',
  });

  saveMediaAiStore('user-a', updated);

  const loadedA = loadMediaAiStore('user-a');
  const loadedB = loadMediaAiStore('user-b');

  assert.deepEqual(loadedA.analyses['vid-1'].tags, [
    'drone',
    'ocean waves',
    'golden hour',
  ]);
  assert.deepEqual(loadedA.analyses['vid-1'].suggestedLabels, [
    'B-Roll',
    'Client Assets',
  ]);
  assert.deepEqual(loadedB, { analyses: {} });
});

test('auto-analyze preference defaults to true and persists per user', () => {
  installMockLocalStorage();

  assert.equal(loadAutoAnalyzeMedia('alice'), true);
  saveAutoAnalyzeMedia('alice', false);
  assert.equal(loadAutoAnalyzeMedia('alice'), false);
  assert.equal(loadAutoAnalyzeMedia('bob'), true);
});

test('dismissSuggestedLabelFromAnalysis remembers dismissed suggestions across re-analysis', () => {
  let state = upsertMediaAiAnalysis(
    { analyses: {} },
    {
      fileId: 'vid-1',
      summary: 'Coastline aerial footage.',
      tags: ['drone', 'coast'],
      suggestedLabels: ['B-Roll', 'Archive'],
      analyzedAt: 1700000000000,
      model: 'gemini-4-hydrogen',
    }
  );

  state = dismissSuggestedLabelFromAnalysis(state, 'vid-1', 'Archive', true);
  assert.deepEqual(state.analyses['vid-1'].suggestedLabels, ['B-Roll']);
  assert.deepEqual(state.analyses['vid-1'].dismissedLabels, ['Archive']);

  // Re-analyzing should not resurface explicitly dismissed label
  state = upsertMediaAiAnalysis(state, {
    fileId: 'vid-1',
    summary: 'Updated coastline aerial footage.',
    tags: ['drone', 'sunset'],
    suggestedLabels: ['Archive', 'Hero Shots'],
    analyzedAt: 1700000005000,
    model: 'gemini-4-hydrogen',
  });

  assert.deepEqual(state.analyses['vid-1'].suggestedLabels, ['Hero Shots']);
});

test('removeAiTagFromAnalysis and getPendingSuggestedLabels filter cleanly', () => {
  let state = upsertMediaAiAnalysis(
    { analyses: {} },
    {
      fileId: 'vid-1',
      summary: 'Aerial drone clip.',
      tags: ['drone', 'coastal', '4k'],
      suggestedLabels: ['Client Assets', 'Hero Shots'],
      analyzedAt: 1700000000000,
      model: 'gemini-4-hydrogen',
    }
  );

  state = removeAiTagFromAnalysis(state, 'vid-1', '4K');
  assert.deepEqual(state.analyses['vid-1'].tags, ['drone', 'coastal']);

  const pending = getPendingSuggestedLabels(state.analyses['vid-1'], [
    sampleLabels[0], // Client Assets already applied
  ]);
  assert.deepEqual(pending, ['Hero Shots']);
});

test('collectMediaAiTagCounts and matchesMediaBankFilters support tags, labels, and search queries', () => {
  let store = upsertMediaAiAnalysis(
    { analyses: {} },
    {
      fileId: 'vid-1',
      summary: 'Aerial ocean cliff footage at dusk.',
      tags: ['ocean', 'cinematic', 'drone'],
      suggestedLabels: ['B-Roll'],
      category: 'B-Roll',
      mood: 'Cinematic',
      analyzedAt: 1700000000000,
      model: 'gemini-4-hydrogen',
    }
  );
  store = upsertMediaAiAnalysis(store, {
    fileId: 'aud-1',
    summary: 'Warm ambient synth track for cinematic intros.',
    tags: ['cinematic', 'synth'],
    suggestedLabels: ['Soundtrack'],
    category: 'Soundtrack',
    mood: 'Energetic',
    analyzedAt: 1700000000000,
    model: 'gemini-4-hydrogen',
  });

  const tagCounts = collectMediaAiTagCounts([sampleVideoFile, sampleAudioFile], store);
  assert.equal(tagCounts[0].tag, 'cinematic');
  assert.equal(tagCounts[0].count, 2);

  // Search by AI tag with leading #
  assert.equal(
    matchesMediaBankFilters({
      file: sampleVideoFile,
      analysis: store.analyses['vid-1'],
      appliedLabels: [sampleLabels[0]],
      searchQuery: '#drone',
    }),
    true
  );

  // Search by applied workspace label
  assert.equal(
    matchesMediaBankFilters({
      file: sampleVideoFile,
      analysis: store.analyses['vid-1'],
      appliedLabels: [sampleLabels[0]],
      searchQuery: 'client assets',
    }),
    true
  );

  // Active tag filter excludes non-matching file
  assert.equal(
    matchesMediaBankFilters({
      file: sampleAudioFile,
      analysis: store.analyses['aud-1'],
      appliedLabels: [],
      searchQuery: '',
      activeTagFilter: 'drone',
    }),
    false
  );
});

test('buildAnalyzeMediaRequest extracts media metadata and rejects folders', () => {
  const req = buildAnalyzeMediaRequest(sampleVideoFile, sampleLabels);
  assert.ok(req);
  assert.equal(req.fileId, 'vid-1');
  assert.equal(req.mediaKind, 'video');
  assert.equal(req.width, 3840);
  assert.equal(req.height, 2160);
  assert.equal(req.durationSec, 12.4);
  assert.deepEqual(req.existingLabels, ['Client Assets', 'B-Roll']);

  const folderReq = buildAnalyzeMediaRequest(
    {
      id: 'fld-1',
      name: 'Client Projects',
      mimeType: 'application/vnd.google-apps.folder',
    },
    sampleLabels
  );
  assert.equal(folderReq, null);
});

test('analyzeMediaWithGemini parses valid responses and surfaces API errors without faking results', async () => {
  const originalFetch = globalThis.fetch;

  try {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          fileId: 'vid-1',
          summary: 'Ocean sunset clip.',
          tags: ['ocean', 'sunset'],
          suggestedLabels: ['B-Roll'],
          category: 'B-Roll',
          mood: 'Calm',
          analyzedAt: 1700000000000,
          model: 'gemini-4-hydrogen',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const okRes = await analyzeMediaWithGemini({
      fileId: 'vid-1',
      fileName: 'coastline-drone-4k.mp4',
      mimeType: 'video/mp4',
      mediaKind: 'video',
    });
    assert.equal(okRes.summary, 'Ocean sunset clip.');
    assert.deepEqual(okRes.tags, ['ocean', 'sunset']);

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: 'GEMINI_API_KEY is not configured on the server.',
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    await assert.rejects(
      () =>
        analyzeMediaWithGemini({
          fileId: 'vid-1',
          fileName: 'coastline-drone-4k.mp4',
          mimeType: 'video/mp4',
          mediaKind: 'video',
        }),
      (err: unknown) => {
        assert.ok(err instanceof MediaAiError);
        assert.equal(err.status, 503);
        assert.match(err.message, /GEMINI_API_KEY/);
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('selectAllVisibleFileIds and selectUnanalyzedVisibleFileIds compute exact Media Bank selections', () => {
  const store = upsertMediaAiAnalysis(
    { analyses: {} },
    {
      fileId: 'vid-1',
      summary: 'Already analyzed clip.',
      tags: ['drone'],
      suggestedLabels: ['B-Roll'],
      analyzedAt: 1700000000000,
      model: 'gemini-4-hydrogen',
    }
  );

  const allIds = selectAllVisibleFileIds([sampleVideoFile, sampleAudioFile]);
  assert.deepEqual(Array.from(allIds), ['vid-1', 'aud-1']);

  const unanalyzedIds = selectUnanalyzedVisibleFileIds(
    [sampleVideoFile, sampleAudioFile],
    store
  );
  assert.deepEqual(Array.from(unanalyzedIds), ['aud-1']);
});

test('runConcurrentBatch processes multiple assets simultaneously up to configured concurrency cap', async () => {
  assert.equal(DEFAULT_AI_BATCH_CONCURRENCY, 4);

  const items = ['a', 'b', 'c', 'd', 'e', 'f'];
  let active = 0;
  let peakActive = 0;
  const finished: string[] = [];

  await runConcurrentBatch(items, 3, async (item) => {
    active += 1;
    if (active > peakActive) peakActive = active;
    await new Promise((resolve) => setTimeout(resolve, 25));
    finished.push(item);
    active -= 1;
  });

  assert.equal(active, 0);
  assert.equal(peakActive, 3);
  assert.deepEqual([...finished].sort(), items);
});

