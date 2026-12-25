import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildShortcutCheatSheetText,
  EXTENDED_NAVIGATION_SHORTCUTS,
  extractAltDigit,
  flattenShortcutBindings,
  formatShortcutKeysText,
  getExtendedSectionForDigit,
  getMainTabSectionForDigit,
  isEditableEventTarget,
  isHelpModalShortcut,
  isInteractiveActivationTarget,
  isToggleUploadPanelShortcut,
  MAIN_TAB_SHORTCUTS,
  resolveGlobalShortcutAction,
  resolveMediaBankShortcutAction,
  resolveVideoStudioShortcutAction,
  resolveWorkspaceShortcut,
  WORKSPACE_SHORTCUT_GROUPS,
} from '../keyboardShortcuts.ts';

test('MAIN_TAB_SHORTCUTS maps Alt+1 through Alt+5 and EXTENDED_NAVIGATION_SHORTCUTS maps Alt+6 through Alt+9', () => {
  assert.equal(MAIN_TAB_SHORTCUTS.length, 5);
  assert.equal(getMainTabSectionForDigit(1), 'my-drive');
  assert.equal(getMainTabSectionForDigit(2), 'shared-with-me');
  assert.equal(getMainTabSectionForDigit(3), 'media-bank');
  assert.equal(getMainTabSectionForDigit(4), 'video-studio');
  assert.equal(getMainTabSectionForDigit(5), 'activity-log');
  assert.equal(getMainTabSectionForDigit(6), null);

  assert.equal(EXTENDED_NAVIGATION_SHORTCUTS.length, 4);
  assert.equal(getExtendedSectionForDigit(6), 'starred');
  assert.equal(getExtendedSectionForDigit(7), 'shared-drives');
  assert.equal(getExtendedSectionForDigit(8), 'trash');
  assert.equal(getExtendedSectionForDigit(9), 'labeled-folders');
  assert.equal(getExtendedSectionForDigit(5), null);
});

test('WORKSPACE_SHORTCUT_GROUPS exposes Navigation, Media Bank, and Video Studio groups for KeyboardShortcutsModal', () => {
  const ids = WORKSPACE_SHORTCUT_GROUPS.map((g) => g.id);
  assert.deepEqual(ids, ['navigation', 'media-bank', 'video-studio']);
  for (const group of WORKSPACE_SHORTCUT_GROUPS) {
    assert.ok(group.items.length >= 8, `Expected >= 8 items in ${group.id}`);
    for (const item of group.items) {
      assert.ok(item.keys.length > 0);
      assert.ok(item.description.length > 0);
    }
  }

  const allDescriptions = WORKSPACE_SHORTCUT_GROUPS.flatMap((g) =>
    g.items.map((item) => item.description)
  );
  assert.ok(allDescriptions.includes('Open Workspace Settings & Backup'));
  assert.ok(allDescriptions.includes('Mute or unmute selected video clip audio'));
  assert.ok(allDescriptions.includes('Align clip cut boundary to playback playhead'));
});

test('extractAltDigit handles standard keys 1..9, macOS Option-digit characters via code, and rejects invalid/modifier combos', () => {
  assert.equal(extractAltDigit({ key: '1', code: 'Digit1', altKey: true }), 1);
  assert.equal(extractAltDigit({ key: '5', code: 'Digit5', altKey: true }), 5);
  assert.equal(extractAltDigit({ key: '9', code: 'Digit9', altKey: true }), 9);

  // macOS Option+2 produces "™" in event.key while event.code is Digit2
  assert.equal(extractAltDigit({ key: '™', code: 'Digit2', altKey: true }), 2);
  assert.equal(extractAltDigit({ key: '¢', code: 'Numpad4', altKey: true }), 4);

  // Digit 0 or missing Alt or Ctrl/Meta held -> null
  assert.equal(extractAltDigit({ key: '0', code: 'Digit0', altKey: true }), null);
  assert.equal(extractAltDigit({ key: '1', code: 'Digit1', altKey: false }), null);
  assert.equal(extractAltDigit({ key: '1', code: 'Digit1', altKey: true, ctrlKey: true }), null);
  assert.equal(extractAltDigit({ key: '1', code: 'Digit1', altKey: true, metaKey: true }), null);
});

test('isToggleUploadPanelShortcut matches unmodified U/u without repeat or modifiers', () => {
  assert.equal(isToggleUploadPanelShortcut({ key: 'u', code: 'KeyU' }), true);
  assert.equal(isToggleUploadPanelShortcut({ key: 'U', code: 'KeyU', shiftKey: true }), true);
  assert.equal(isToggleUploadPanelShortcut({ key: 'u', code: 'KeyU', repeat: true }), false);
  assert.equal(isToggleUploadPanelShortcut({ key: 'u', code: 'KeyU', ctrlKey: true }), false);
  assert.equal(isToggleUploadPanelShortcut({ key: 'u', code: 'KeyU', metaKey: true }), false);
  assert.equal(isToggleUploadPanelShortcut({ key: 'u', code: 'KeyU', altKey: true }), false);
  assert.equal(isToggleUploadPanelShortcut({ key: 'k', code: 'KeyK' }), false);
});

test('isEditableEventTarget prevents shortcuts inside text inputs, textareas, selects, and contentEditable', () => {
  assert.equal(isEditableEventTarget(null), false);
  assert.equal(isEditableEventTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
  assert.equal(isEditableEventTarget({ tagName: 'BUTTON' } as unknown as EventTarget), false);
  assert.equal(isEditableEventTarget({ tagName: 'input' } as unknown as EventTarget), true);
  assert.equal(isEditableEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget), true);
  assert.equal(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget), true);
  assert.equal(
    isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget),
    true
  );
  assert.equal(
    isEditableEventTarget({
      tagName: 'SPAN',
      closest: (sel: string) => (sel.includes('input') ? {} : null),
    } as unknown as EventTarget),
    true
  );
});

test('isInteractiveActivationTarget detects buttons, links, and role=button elements', () => {
  assert.equal(isInteractiveActivationTarget(null), false);
  assert.equal(isInteractiveActivationTarget({ tagName: 'DIV' } as unknown as EventTarget), false);
  assert.equal(isInteractiveActivationTarget({ tagName: 'BUTTON' } as unknown as EventTarget), true);
  assert.equal(isInteractiveActivationTarget({ tagName: 'A' } as unknown as EventTarget), true);
  assert.equal(
    isInteractiveActivationTarget({
      tagName: 'SPAN',
      closest: (sel: string) => (sel.includes('button') ? {} : null),
    } as unknown as EventTarget),
    true
  );
});

test('isHelpModalShortcut matches unmodified question mark without repeat', () => {
  assert.equal(isHelpModalShortcut({ key: '?' }), true);
  assert.equal(isHelpModalShortcut({ key: '?', shiftKey: true }), true);
  assert.equal(isHelpModalShortcut({ key: '?', repeat: true }), false);
  assert.equal(isHelpModalShortcut({ key: '?', ctrlKey: true }), false);
});

test('resolveGlobalShortcutAction enforces auth, modal, editable guards, and extended navigation', () => {
  const divTarget = { tagName: 'DIV' } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;

  assert.equal(
    resolveGlobalShortcutAction(
      { key: 'u', code: 'KeyU' },
      { authenticated: false, hasBlockingModal: false, target: divTarget }
    ),
    null
  );

  assert.equal(
    resolveGlobalShortcutAction(
      { key: '1', code: 'Digit1', altKey: true },
      { authenticated: true, hasBlockingModal: true, target: divTarget }
    ),
    null
  );

  assert.equal(
    resolveGlobalShortcutAction(
      { key: 'u', code: 'KeyU' },
      { authenticated: true, hasBlockingModal: false, target: inputTarget }
    ),
    null
  );

  assert.deepEqual(
    resolveGlobalShortcutAction(
      { key: 'u', code: 'KeyU' },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    { type: 'toggle-upload' }
  );

  assert.deepEqual(
    resolveGlobalShortcutAction(
      { key: '£', code: 'Digit3', altKey: true },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    { type: 'switch-tab', section: 'media-bank', tabNumber: 3 }
  );

  assert.deepEqual(
    resolveGlobalShortcutAction(
      { key: '8', code: 'Digit8', altKey: true },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    { type: 'navigate-section', section: 'trash', digit: 8 }
  );

  assert.deepEqual(
    resolveGlobalShortcutAction(
      { key: ',', code: 'Comma', altKey: true },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    { type: 'open-settings' }
  );
  assert.equal(
    resolveGlobalShortcutAction(
      { key: ',', code: 'Comma', altKey: true, ctrlKey: true },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    null
  );

  assert.deepEqual(
    resolveGlobalShortcutAction(
      { key: '?' },
      { authenticated: true, hasBlockingModal: false, target: divTarget }
    ),
    { type: 'toggle-shortcuts-help' }
  );
});

test('resolveMediaBankShortcutAction maps tabs, search focus, kind filters, selection, refresh, studio send, and delete', () => {
  const divTarget = { tagName: 'DIV' } as unknown as EventTarget;
  const buttonTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;

  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'b', code: 'KeyB' }, divTarget), {
    type: 'media-bank-tab',
    tab: 'bank',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'd', code: 'KeyD' }, divTarget), {
    type: 'media-bank-tab',
    tab: 'discover',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: '/', code: 'Slash' }, divTarget), {
    type: 'media-bank-focus-search',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: '2' }, divTarget), {
    type: 'media-bank-filter-kind',
    kind: 'video',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'a', code: 'KeyA' }, divTarget), {
    type: 'media-bank-toggle-select-all',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'r', code: 'KeyR' }, divTarget), {
    type: 'media-bank-refresh',
  });
  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'Enter', code: 'Enter' }, divTarget), {
    type: 'media-bank-send-to-studio',
  });
  // Do not hijack Enter when user has a button focused
  assert.equal(resolveMediaBankShortcutAction({ key: 'Enter', code: 'Enter' }, buttonTarget), null);
  assert.deepEqual(resolveMediaBankShortcutAction({ key: 'Delete' }, divTarget), {
    type: 'media-bank-remove-selected',
  });
  assert.equal(resolveMediaBankShortcutAction({ key: 'd', code: 'KeyD' }, inputTarget), null);
});

test('resolveVideoStudioShortcutAction maps playback, scrubbing, undo/redo, clip selection, duplicate, reorder, and delete', () => {
  const divTarget = { tagName: 'DIV' } as unknown as EventTarget;
  const buttonTarget = { tagName: 'BUTTON' } as unknown as EventTarget;
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;

  assert.deepEqual(resolveVideoStudioShortcutAction({ key: ' ', code: 'Space' }, divTarget), {
    type: 'studio-toggle-play',
  });
  assert.equal(resolveVideoStudioShortcutAction({ key: ' ', code: 'Space' }, buttonTarget), null);
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'k', code: 'KeyK' }, buttonTarget), {
    type: 'studio-toggle-play',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'j' }, divTarget), {
    type: 'studio-step-backward',
    large: false,
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'ArrowRight', shiftKey: true }, divTarget), {
    type: 'studio-step-forward',
    large: true,
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'Home' }, divTarget), {
    type: 'studio-jump-start',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'End' }, divTarget), {
    type: 'studio-jump-end',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'z', ctrlKey: true }, divTarget), {
    type: 'studio-undo',
  });
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: 'Z', metaKey: true, shiftKey: true }, divTarget),
    { type: 'studio-redo' }
  );
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'y', ctrlKey: true }, divTarget), {
    type: 'studio-redo',
  });
  assert.deepEqual(
    resolveVideoStudioShortcutAction({ key: 'd', code: 'KeyD', ctrlKey: true }, divTarget),
    { type: 'studio-duplicate-clip' }
  );
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: '[' }, divTarget), {
    type: 'studio-select-prev-clip',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: ']' }, divTarget), {
    type: 'studio-select-next-clip',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: ',' }, divTarget), {
    type: 'studio-move-clip-left',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: '.' }, divTarget), {
    type: 'studio-move-clip-right',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: '+' }, divTarget), {
    type: 'studio-zoom-in',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: '=' }, divTarget), {
    type: 'studio-zoom-in',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: '-' }, divTarget), {
    type: 'studio-zoom-out',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'f', code: 'KeyF' }, divTarget), {
    type: 'studio-reset-zoom',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 's', code: 'KeyS' }, divTarget), {
    type: 'studio-toggle-snap',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'm', code: 'KeyM' }, divTarget), {
    type: 'studio-toggle-mute',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'c', code: 'KeyC' }, divTarget), {
    type: 'studio-align-cut',
  });
  assert.deepEqual(resolveVideoStudioShortcutAction({ key: 'Delete' }, divTarget), {
    type: 'studio-remove-clip',
  });
  assert.equal(resolveVideoStudioShortcutAction({ key: 'z', ctrlKey: true }, inputTarget), null);
  assert.equal(resolveVideoStudioShortcutAction({ key: 'm', code: 'KeyM' }, inputTarget), null);
  assert.equal(resolveVideoStudioShortcutAction({ key: 'c', code: 'KeyC' }, inputTarget), null);
  assert.equal(resolveVideoStudioShortcutAction({ key: 'f', code: 'KeyF' }, inputTarget), null);
});

test('resolveWorkspaceShortcut routes context-specific shortcuts and toggles open Shortcuts modal on ?', () => {
  const divTarget = { tagName: 'DIV' } as unknown as EventTarget;

  // Media Bank shortcut only active on media-bank section
  assert.deepEqual(
    resolveWorkspaceShortcut(
      { key: 'd', code: 'KeyD' },
      {
        authenticated: true,
        hasBlockingModal: false,
        activeSection: 'media-bank',
        target: divTarget,
      }
    ),
    { type: 'media-bank-tab', tab: 'discover' }
  );
  assert.equal(
    resolveWorkspaceShortcut(
      { key: 'd', code: 'KeyD' },
      {
        authenticated: true,
        hasBlockingModal: false,
        activeSection: 'my-drive',
        target: divTarget,
      }
    ),
    null
  );

  // Video Studio shortcut only active on video-studio section
  assert.deepEqual(
    resolveWorkspaceShortcut(
      { key: 'l' },
      {
        authenticated: true,
        hasBlockingModal: false,
        activeSection: 'video-studio',
        target: divTarget,
      }
    ),
    { type: 'studio-step-forward', large: false }
  );

  // Pressing '?' closes KeyboardShortcutsModal even when hasBlockingModal is true
  assert.deepEqual(
    resolveWorkspaceShortcut(
      { key: '?' },
      {
        authenticated: true,
        hasBlockingModal: true,
        isShortcutsModalOpen: true,
        activeSection: 'video-studio',
        target: divTarget,
      }
    ),
    { type: 'toggle-shortcuts-help' }
  );

  // Typing '?' inside an input (e.g., Cheat Sheet filter) does not close the modal
  const inputTarget = { tagName: 'INPUT' } as unknown as EventTarget;
  assert.equal(
    resolveWorkspaceShortcut(
      { key: '?' },
      {
        authenticated: true,
        hasBlockingModal: true,
        isShortcutsModalOpen: true,
        activeSection: 'video-studio',
        target: inputTarget,
      }
    ),
    null
  );
});

test('Media Bank and Video Studio groups include interactive section and item tooltips', () => {
  const mediaBank = WORKSPACE_SHORTCUT_GROUPS.find((g) => g.id === 'media-bank');
  const videoStudio = WORKSPACE_SHORTCUT_GROUPS.find((g) => g.id === 'video-studio');

  assert.ok(mediaBank?.sectionTooltip, 'Media Bank must define sectionTooltip');
  assert.ok(mediaBank.sectionTooltip.workflowTips.length >= 2);
  assert.ok(
    mediaBank.items.every((item) => Boolean(item.tooltip && item.category)),
    'Every Media Bank shortcut should include tooltip and category metadata'
  );

  assert.ok(videoStudio?.sectionTooltip, 'Video Studio must define sectionTooltip');
  assert.ok(videoStudio.sectionTooltip.workflowTips.length >= 2);
  assert.ok(
    videoStudio.items.every((item) => Boolean(item.tooltip && item.category)),
    'Every Video Studio shortcut should include tooltip and category metadata'
  );
});

test('flattenShortcutBindings and buildShortcutCheatSheetText dynamically project all current bindings and support filtering', () => {
  const expectedTotal = WORKSPACE_SHORTCUT_GROUPS.reduce(
    (sum, group) => sum + group.items.length,
    0
  );

  const allBindings = flattenShortcutBindings();
  assert.equal(allBindings.length, expectedTotal);
  assert.equal(formatShortcutKeysText(['⌘ / Ctrl', 'Shift', 'Z']), '⌘ / Ctrl + Shift + Z');

  const studioOnly = flattenShortcutBindings(WORKSPACE_SHORTCUT_GROUPS, {
    groupFilter: 'video-studio',
  });
  const videoStudioGroup = WORKSPACE_SHORTCUT_GROUPS.find((g) => g.id === 'video-studio')!;
  assert.equal(studioOnly.length, videoStudioGroup.items.length);
  assert.ok(studioOnly.every((b) => b.groupId === 'video-studio'));

  const snapMatches = flattenShortcutBindings(WORKSPACE_SHORTCUT_GROUPS, {
    query: 'magnetic',
  });
  assert.equal(snapMatches.length, 1);
  assert.equal(snapMatches[0].formattedKeys, 'S');

  const cheatSheetText = buildShortcutCheatSheetText();
  assert.ok(cheatSheetText.includes('Navigation & Workspace'));
  assert.ok(cheatSheetText.includes('Media Bank Interactions'));
  assert.ok(cheatSheetText.includes('Video Studio Timeline Controls'));
  assert.ok(cheatSheetText.includes('Toggle magnetic timeline snapping'));
});
