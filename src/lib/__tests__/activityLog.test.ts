import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildActivityLogCsv,
  createActivityEntry,
  escapeCsvCell,
  formatActivityCsvFilename,
  loadActivityLog,
  saveActivityLog,
} from '../activityLog.ts';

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

test('createActivityEntry stamps unique id and timestamp', () => {
  const entry = createActivityEntry({
    action: 'upload',
    itemName: 'promo.webm',
    folderName: 'Exports',
    fileSize: 4096,
    status: 'success',
  });

  assert.match(entry.id, /^act-/);
  assert.equal(typeof entry.timestamp, 'number');
  assert.equal(entry.itemName, 'promo.webm');
  assert.equal(entry.status, 'success');
});

test('saveActivityLog and loadActivityLog persist per-user entries and enforce 250-entry cap', () => {
  const storage = createMemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    configurable: true,
    writable: true,
  });

  const manyEntries = Array.from({ length: 280 }, (_, idx) =>
    createActivityEntry({
      action: idx % 3 === 0 ? 'upload' : idx % 3 === 1 ? 'rename' : 'delete',
      itemName: `item-${idx}.mp4`,
      status: 'success',
    })
  );

  saveActivityLog('user-1', manyEntries);
  const loaded = loadActivityLog('user-1');

  assert.equal(loaded.length, 250);
  assert.equal(loaded[0].itemName, 'item-0.mp4');
  assert.equal(loaded[249].itemName, 'item-249.mp4');

  // Different user starts empty
  assert.deepEqual(loadActivityLog('user-2'), []);
});

test('escapeCsvCell handles commas, quotes, newlines, empty values, and formula prefixes', () => {
  assert.equal(escapeCsvCell(undefined), '');
  assert.equal(escapeCsvCell(null), '');
  assert.equal(escapeCsvCell('simple-file.mp4'), 'simple-file.mp4');
  assert.equal(escapeCsvCell('cut, "final".mp4'), '"cut, ""final"".mp4"');
  assert.equal(escapeCsvCell('line1\r\nline2'), '"line1\r\nline2"');
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCsvCell('+cmd'), "'+cmd");
});

test('buildActivityLogCsv formats headers, fields, BOM, and invalid timestamps safely', () => {
  const ts = Date.UTC(2026, 10, 19, 14, 30, 0);
  const csv = buildActivityLogCsv(
    [
      {
        id: 'act-1',
        timestamp: ts,
        action: 'rename',
        itemName: 'clip, "hero".mp4',
        folderName: 'Client Assets',
        fileSize: 2048,
        details: 'Renamed via Batch Rename',
        status: 'success',
      },
      {
        id: 'act-2',
        timestamp: Number.NaN,
        action: 'delete',
        itemName: 'old-draft.mov',
        status: 'error',
        details: 'Permission denied',
      },
    ],
    { includeBom: true }
  );

  assert.ok(csv.startsWith('\uFEFF'));
  const lines = csv.slice(1).split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(
    lines[0],
    'Timestamp,Action,Item Name,Location / Folder,Size (Bytes),Details,Status'
  );
  assert.equal(
    lines[1],
    '2026-11-19T14:30:00.000Z,Renamed,"clip, ""hero"".mp4",Client Assets,2048,Renamed via Batch Rename,Completed'
  );
  assert.equal(
    lines[2],
    ',Moved to Trash,old-draft.mov,,,Permission denied,Failed'
  );
});

test('formatActivityCsvFilename produces deterministic dated filenames', () => {
  const sampleDate = new Date('2026-11-19T10:00:00.000Z');
  assert.equal(
    formatActivityCsvFilename(sampleDate),
    'drivecut-activity-log-2026-11-19.csv'
  );
  assert.equal(
    formatActivityCsvFilename(sampleDate, 'filtered'),
    'drivecut-activity-log-filtered-2026-11-19.csv'
  );
});
