import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DEFAULT_DRIVE_SORT_PREFERENCE,
  getDriveSortDisplay,
  getDriveSortStorageKey,
  loadDriveSortPreference,
  saveDriveSortPreference,
  selectDriveSortField,
} from '../driveSortPreferences';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
  };
}

describe('driveSortPreferences', () => {
  it('returns default preference when storage is empty or malformed', () => {
    const storage = createMemoryStorage();
    assert.deepEqual(
      loadDriveSortPreference('user-1', storage),
      DEFAULT_DRIVE_SORT_PREFERENCE
    );

    storage.setItem(getDriveSortStorageKey('user-1'), '{not-valid-json');
    assert.deepEqual(
      loadDriveSortPreference('user-1', storage),
      DEFAULT_DRIVE_SORT_PREFERENCE
    );

    storage.setItem(
      getDriveSortStorageKey('user-1'),
      JSON.stringify({ field: 'unknown', direction: 'sideways' })
    );
    assert.deepEqual(
      loadDriveSortPreference('user-1', storage),
      DEFAULT_DRIVE_SORT_PREFERENCE
    );
  });

  it('persists and isolates sort preferences per user key', () => {
    const storage = createMemoryStorage();

    saveDriveSortPreference(
      'alice@example.com',
      { field: 'size', direction: 'desc' },
      storage
    );
    saveDriveSortPreference(
      'bob@example.com',
      { field: 'modifiedTime', direction: 'asc' },
      storage
    );

    assert.deepEqual(loadDriveSortPreference('alice@example.com', storage), {
      field: 'size',
      direction: 'desc',
    });
    assert.deepEqual(loadDriveSortPreference('bob@example.com', storage), {
      field: 'modifiedTime',
      direction: 'asc',
    });
    assert.deepEqual(
      loadDriveSortPreference('new-user@example.com', storage),
      DEFAULT_DRIVE_SORT_PREFERENCE
    );
  });

  it('applies natural default directions on field change and toggles on repeat selection', () => {
    const byDate = selectDriveSortField(
      { field: 'name', direction: 'asc' },
      'modifiedTime'
    );
    assert.deepEqual(byDate, { field: 'modifiedTime', direction: 'desc' });

    const byDateToggled = selectDriveSortField(byDate, 'modifiedTime');
    assert.deepEqual(byDateToggled, { field: 'modifiedTime', direction: 'asc' });

    const bySize = selectDriveSortField(byDateToggled, 'size');
    assert.deepEqual(bySize, { field: 'size', direction: 'desc' });

    const backToName = selectDriveSortField(bySize, 'name');
    assert.deepEqual(backToName, { field: 'name', direction: 'asc' });
  });

  it('formats contextual labels for Name, Date Modified, and Size', () => {
    assert.deepEqual(getDriveSortDisplay({ field: 'name', direction: 'asc' }), {
      fieldLabel: 'Name',
      directionLabel: 'A–Z',
      ascLabel: 'A–Z',
      descLabel: 'Z–A',
    });

    assert.deepEqual(
      getDriveSortDisplay({ field: 'modifiedTime', direction: 'desc' }),
      {
        fieldLabel: 'Date Modified',
        directionLabel: 'Newest first',
        ascLabel: 'Oldest first',
        descLabel: 'Newest first',
      }
    );

    assert.deepEqual(getDriveSortDisplay({ field: 'size', direction: 'asc' }), {
      fieldLabel: 'Size',
      directionLabel: 'Smallest first',
      ascLabel: 'Smallest first',
      descLabel: 'Largest first',
    });
  });
});
