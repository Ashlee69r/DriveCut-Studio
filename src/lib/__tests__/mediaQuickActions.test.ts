import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDuplicateFileName,
  resolveDriveFileUrl,
} from '../mediaQuickActions.ts';
import { SHORTCUT_MIME } from '../format.ts';

test('buildDuplicateFileName preserves extensions and increments existing copy suffixes', () => {
  assert.equal(
    buildDuplicateFileName('studio-intro.mp4'),
    'studio-intro (Copy).mp4'
  );
  assert.equal(
    buildDuplicateFileName('studio-intro (Copy).mp4'),
    'studio-intro (Copy 2).mp4'
  );
  assert.equal(
    buildDuplicateFileName('studio-intro (Copy 2).mp4'),
    'studio-intro (Copy 3).mp4'
  );
  assert.equal(
    buildDuplicateFileName('archive.v2.mov'),
    'archive.v2 (Copy).mov'
  );
  assert.equal(buildDuplicateFileName('storyboard'), 'storyboard (Copy)');
  assert.equal(
    buildDuplicateFileName('storyboard (Copy)'),
    'storyboard (Copy 2)'
  );
  assert.equal(buildDuplicateFileName('.hidden'), '.hidden (Copy)');
  assert.equal(buildDuplicateFileName('   '), 'Untitled (Copy)');
});

test('resolveDriveFileUrl prefers webViewLink and falls back to canonical Drive URL with shortcut dereferencing', () => {
  assert.equal(
    resolveDriveFileUrl({
      id: 'file-123',
      mimeType: 'video/mp4',
      webViewLink: 'https://drive.google.com/file/d/file-123/view?usp=drivesdk',
    }),
    'https://drive.google.com/file/d/file-123/view?usp=drivesdk'
  );

  assert.equal(
    resolveDriveFileUrl({
      id: 'file-no-link',
      mimeType: 'image/png',
    }),
    'https://drive.google.com/file/d/file-no-link/view'
  );

  assert.equal(
    resolveDriveFileUrl({
      id: 'shortcut-wrapper-1',
      mimeType: SHORTCUT_MIME,
      shortcutDetails: {
        targetId: 'target-clip-99',
        targetMimeType: 'video/mp4',
      },
    }),
    'https://drive.google.com/file/d/target-clip-99/view'
  );
});
