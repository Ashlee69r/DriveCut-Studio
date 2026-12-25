import { DriveSection } from '../types/drive';

export type MainTabSection = Extract<
  DriveSection,
  'my-drive' | 'shared-with-me' | 'media-bank' | 'video-studio' | 'activity-log'
>;

export interface MainTabShortcutItem {
  digit: 1 | 2 | 3 | 4 | 5;
  section: MainTabSection;
  label: string;
  shortcutLabel: string;
}

export interface ExtendedNavigationShortcutItem {
  digit: 6 | 7 | 8 | 9;
  section: Extract<
    DriveSection,
    'starred' | 'shared-drives' | 'trash' | 'labeled-folders'
  >;
  label: string;
  shortcutLabel: string;
}

export const MAIN_TAB_SHORTCUTS: readonly MainTabShortcutItem[] = [
  { digit: 1, section: 'my-drive', label: 'My Drive', shortcutLabel: 'Alt+1' },
  {
    digit: 2,
    section: 'shared-with-me',
    label: 'Shared Folders',
    shortcutLabel: 'Alt+2',
  },
  { digit: 3, section: 'media-bank', label: 'Media Bank', shortcutLabel: 'Alt+3' },
  {
    digit: 4,
    section: 'video-studio',
    label: 'Video Studio',
    shortcutLabel: 'Alt+4',
  },
  {
    digit: 5,
    section: 'activity-log',
    label: 'Activity Log',
    shortcutLabel: 'Alt+5',
  },
] as const;

export const EXTENDED_NAVIGATION_SHORTCUTS: readonly ExtendedNavigationShortcutItem[] = [
  { digit: 6, section: 'starred', label: 'Starred', shortcutLabel: 'Alt+6' },
  {
    digit: 7,
    section: 'shared-drives',
    label: 'Shared Drives',
    shortcutLabel: 'Alt+7',
  },
  {
    digit: 8,
    section: 'trash',
    label: 'Trash & Duplicates',
    shortcutLabel: 'Alt+8',
  },
  {
    digit: 9,
    section: 'labeled-folders',
    label: 'Labeled Folders',
    shortcutLabel: 'Alt+9',
  },
] as const;

export type ShortcutGroupId = 'navigation' | 'media-bank' | 'video-studio';

export interface ShortcutHelpItem {
  keys: string[];
  description: string;
  category?: string;
  tooltip?: string;
}

export interface ShortcutSectionTooltip {
  title: string;
  summary: string;
  whenActive: string;
  workflowTips: readonly string[];
}

export interface ShortcutHelpGroup {
  id: ShortcutGroupId;
  title: string;
  shortLabel: string;
  subtitle: string;
  sectionTooltip?: ShortcutSectionTooltip;
  items: ShortcutHelpItem[];
}

export const WORKSPACE_SHORTCUT_GROUPS: readonly ShortcutHelpGroup[] = [
  {
    id: 'navigation',
    title: 'Navigation & Workspace',
    shortLabel: 'Navigation',
    subtitle: 'Jump between Drive sections, search, uploads, and panels.',
    items: [
      ...MAIN_TAB_SHORTCUTS.map((tab) => ({
        keys: ['Alt', String(tab.digit)],
        description: `Switch to ${tab.label}`,
        category: 'Primary Tabs',
        tooltip: `Switches immediately to ${tab.label} from anywhere in the workspace.`,
      })),
      ...EXTENDED_NAVIGATION_SHORTCUTS.map((nav) => ({
        keys: ['Alt', String(nav.digit)],
        description: `Open ${nav.label}`,
        category: 'Drive Views',
        tooltip: `Opens the ${nav.label} view directly without using the sidebar.`,
      })),
      {
        keys: ['U'],
        description: 'Toggle Upload Manager panel visibility',
        category: 'Panels & Tools',
        tooltip: 'Expands or collapses the floating Drive upload queue panel.',
      },
      {
        keys: ['Alt', ','],
        description: 'Open Workspace Settings & Backup',
        category: 'Panels & Tools',
        tooltip: 'Opens configuration export/import, sync status, and studio defaults.',
      },
      {
        keys: ['⌘ / Ctrl', 'K'],
        description: 'Focus Global Google Drive Search',
        category: 'Panels & Tools',
        tooltip: 'Jumps straight to the header Drive search bar from any view.',
      },
      {
        keys: ['?'],
        description: 'Open or close Keyboard Shortcuts',
        category: 'Panels & Tools',
        tooltip: 'Toggles this reference modal and cheat sheet view.',
      },
      {
        keys: ['Esc'],
        description: 'Close open drawer, search results, or dialog',
        category: 'Panels & Tools',
        tooltip: 'Dismisses active dialogs, previews, or search popovers.',
      },
    ],
  },
  {
    id: 'media-bank',
    title: 'Media Bank Interactions',
    shortLabel: 'Media Bank',
    subtitle: 'Browse, filter, select, and send media assets to Video Studio.',
    sectionTooltip: {
      title: 'Media Bank Shortcut Scope',
      summary:
        'Accelerate asset curation between your Active Bin and Google Drive discovery without touching the mouse.',
      whenActive: 'Active whenever Media Bank (Alt+3) is open and focus is outside text inputs.',
      workflowTips: [
        'Press D to scan All Drive Media, filter by type with 1–4, then press B to inspect your Active Bin.',
        'Use A to batch-select visible items, then press Enter to launch them directly in Video Studio.',
        'Press / at any time to focus the Media Bank search filter without leaving the keyboard.',
      ],
    },
    items: [
      {
        keys: ['B'],
        description: 'View Active Bin clips',
        category: 'Library Tabs',
        tooltip: 'Switches to your curated Active Bin ready for Video Studio import.',
      },
      {
        keys: ['D'],
        description: 'Browse All Drive Media',
        category: 'Library Tabs',
        tooltip: 'Opens the full Google Drive media discovery grid across folders.',
      },
      {
        keys: ['/'],
        description: 'Focus Media Bank search input',
        category: 'Search & Filter',
        tooltip: 'Moves keyboard focus directly into the Media Bank filename filter.',
      },
      {
        keys: ['1 – 4'],
        description: 'Filter media kind (All, Videos, Images, Audio)',
        category: 'Search & Filter',
        tooltip: '1 = All media, 2 = Videos only, 3 = Images only, 4 = Audio tracks.',
      },
      {
        keys: ['A'],
        description: 'Select all or clear visible media assets',
        category: 'Selection & Actions',
        tooltip: 'Toggles batch selection across all assets matching the current filter.',
      },
      {
        keys: ['R'],
        description: 'Rescan Google Drive media library',
        category: 'Library Tabs',
        tooltip: 'Refreshes Drive media metadata to pick up newly uploaded assets.',
      },
      {
        keys: ['Enter'],
        description: 'Open selected or Active Bin clips in Video Studio',
        category: 'Selection & Actions',
        tooltip: 'Sends selected clips (or the full Active Bin) straight onto the timeline.',
      },
      {
        keys: ['Delete'],
        description: 'Remove selected clips from Active Bin',
        category: 'Selection & Actions',
        tooltip: 'Removes highlighted items from the local Active Bin without trashing Drive files.',
      },
    ],
  },
  {
    id: 'video-studio',
    title: 'Video Studio Timeline Controls',
    shortLabel: 'Video Studio',
    subtitle: 'Control playback transport, playhead scrubbing, and storyboard commands.',
    sectionTooltip: {
      title: 'Video Studio Timeline Scope',
      summary:
        'NLE-style transport, precision scrubbing, magnetic snapping, and undoable storyboard commands.',
      whenActive: 'Active inside Video Studio (Alt+4) while not editing captions or numeric fields.',
      workflowTips: [
        'Use J / K / L (or Arrow keys + Space) for single-hand transport and hold Shift to step 2s at a time.',
        'Toggle magnetic snapping with S, align a clip cut to the playhead with C, and zoom with + / - / F.',
        'Every clip reorder, duplicate, mute, or trim is tracked in the Undo/Redo history stack (Ctrl/Cmd+Z).',
      ],
    },
    items: [
      {
        keys: ['Space'],
        description: 'Play or pause timeline preview (also K)',
        category: 'Transport',
        tooltip: 'Starts or pauses live WebGL-filtered canvas preview playback.',
      },
      {
        keys: ['J / ←'],
        description: 'Step playhead backward 0.5s (Shift for 2s)',
        category: 'Transport',
        tooltip: 'Hold the key to scrub smoothly backward; combine with Shift for 2-second jumps.',
      },
      {
        keys: ['L / →'],
        description: 'Step playhead forward 0.5s (Shift for 2s)',
        category: 'Transport',
        tooltip: 'Hold the key to scrub smoothly forward; combine with Shift for 2-second jumps.',
      },
      {
        keys: ['Home / 0'],
        description: 'Reset playhead to timeline start',
        category: 'Transport',
        tooltip: 'Jumps playhead immediately back to 00:00.0.',
      },
      {
        keys: ['End'],
        description: 'Jump playhead to timeline end',
        category: 'Transport',
        tooltip: 'Moves playhead to the final frame of the composition.',
      },
      {
        keys: ['⌘ / Ctrl', 'Z'],
        description: 'Undo last timeline edit',
        category: 'History & Clips',
        tooltip: 'Reverts the latest clip edit, filter adjustment, reorder, or deletion.',
      },
      {
        keys: ['⌘ / Ctrl', 'Shift', 'Z'],
        description: 'Redo undone timeline edit (also Ctrl+Y)',
        category: 'History & Clips',
        tooltip: 'Re-applies the most recently undone timeline command.',
      },
      {
        keys: ['[ / ]'],
        description: 'Select previous or next timeline clip',
        category: 'History & Clips',
        tooltip: 'Cycles Clip Inspector focus across storyboard clips without clicking.',
      },
      {
        keys: [', / .'],
        description: 'Reorder selected clip left or right on timeline',
        category: 'History & Clips',
        tooltip: 'Shifts the active clip earlier or later in the sequence with Undo support.',
      },
      {
        keys: ['⌘ / Ctrl', 'D'],
        description: 'Duplicate selected timeline clip',
        category: 'History & Clips',
        tooltip: 'Inserts a copy of the selected clip (including WebGL filter and caption settings) right beside it.',
      },
      {
        keys: ['+ / -'],
        description: 'Zoom timeline horizontally in or out (F to reset 100%)',
        category: 'Timeline Precision',
        tooltip: 'Adjusts horizontal timeline scale in 25% steps; press F to reset to 100%.',
      },
      {
        keys: ['S'],
        description: 'Toggle magnetic timeline snapping',
        category: 'Timeline Precision',
        tooltip: 'Snaps playhead and clip trim edges magnetically to cuts and audio peaks.',
      },
      {
        keys: ['M'],
        description: 'Mute or unmute selected video clip audio',
        category: 'Timeline Precision',
        tooltip: 'Silences or restores the selected video clip audio track in the live mix and meters.',
      },
      {
        keys: ['C'],
        description: 'Align clip cut boundary to playback playhead',
        category: 'Timeline Precision',
        tooltip: 'Trims the active clip end to match the current playhead timestamp.',
      },
      {
        keys: ['Delete'],
        description: 'Remove selected clip from timeline',
        category: 'History & Clips',
        tooltip: 'Deletes the active storyboard clip (can be restored with Ctrl/Cmd+Z).',
      },
    ],
  },
] as const;

export interface FlattenedShortcutBinding {
  id: string;
  groupId: ShortcutGroupId;
  groupTitle: string;
  groupShortLabel: string;
  category: string;
  keys: string[];
  formattedKeys: string;
  description: string;
  tooltip?: string;
}

export function formatShortcutKeysText(keys: readonly string[]): string {
  return keys.join(' + ');
}

export function flattenShortcutBindings(
  groups: readonly ShortcutHelpGroup[] = WORKSPACE_SHORTCUT_GROUPS,
  options?: {
    groupFilter?: 'all' | ShortcutGroupId;
    query?: string;
  }
): FlattenedShortcutBinding[] {
  const groupFilter = options?.groupFilter ?? 'all';
  const normalizedQuery = (options?.query ?? '').trim().toLowerCase();

  const results: FlattenedShortcutBinding[] = [];
  for (const group of groups) {
    if (groupFilter !== 'all' && group.id !== groupFilter) {
      continue;
    }
    for (let idx = 0; idx < group.items.length; idx += 1) {
      const item = group.items[idx];
      const formattedKeys = formatShortcutKeysText(item.keys);
      const category = item.category ?? group.shortLabel;
      if (normalizedQuery) {
        const haystack = [
          group.title,
          group.shortLabel,
          category,
          formattedKeys,
          item.description,
          item.tooltip ?? '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedQuery)) {
          continue;
        }
      }
      results.push({
        id: `${group.id}-${idx}-${item.keys.join('-')}`,
        groupId: group.id,
        groupTitle: group.title,
        groupShortLabel: group.shortLabel,
        category,
        keys: item.keys,
        formattedKeys,
        description: item.description,
        tooltip: item.tooltip,
      });
    }
  }
  return results;
}

export function buildShortcutCheatSheetText(
  groups: readonly ShortcutHelpGroup[] = WORKSPACE_SHORTCUT_GROUPS
): string {
  const lines: string[] = ['DriveCut Studio — Keyboard Shortcuts Cheat Sheet', ''];
  for (const group of groups) {
    lines.push(`${group.title} (${group.items.length})`);
    for (const item of group.items) {
      lines.push(`  ${formatShortcutKeysText(item.keys).padEnd(22)} ${item.description}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

export interface ShortcutKeyboardEventLike {
  key: string;
  code?: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
}

export type GlobalShortcutAction =
  | { type: 'toggle-upload' }
  | { type: 'switch-tab'; section: MainTabSection; tabNumber: 1 | 2 | 3 | 4 | 5 }
  | { type: 'navigate-section'; section: DriveSection; digit: 6 | 7 | 8 | 9 }
  | { type: 'open-settings' }
  | { type: 'toggle-shortcuts-help' };

export type MediaBankShortcutAction =
  | { type: 'media-bank-tab'; tab: 'bank' | 'discover' }
  | { type: 'media-bank-focus-search' }
  | { type: 'media-bank-filter-kind'; kind: 'all' | 'video' | 'image' | 'audio' }
  | { type: 'media-bank-toggle-select-all' }
  | { type: 'media-bank-refresh' }
  | { type: 'media-bank-send-to-studio' }
  | { type: 'media-bank-remove-selected' };

export type VideoStudioShortcutAction =
  | { type: 'studio-toggle-play' }
  | { type: 'studio-step-backward'; large: boolean }
  | { type: 'studio-step-forward'; large: boolean }
  | { type: 'studio-jump-start' }
  | { type: 'studio-jump-end' }
  | { type: 'studio-undo' }
  | { type: 'studio-redo' }
  | { type: 'studio-duplicate-clip' }
  | { type: 'studio-remove-clip' }
  | { type: 'studio-select-prev-clip' }
  | { type: 'studio-select-next-clip' }
  | { type: 'studio-move-clip-left' }
  | { type: 'studio-move-clip-right' }
  | { type: 'studio-zoom-in' }
  | { type: 'studio-zoom-out' }
  | { type: 'studio-reset-zoom' }
  | { type: 'studio-toggle-snap' }
  | { type: 'studio-toggle-mute' }
  | { type: 'studio-align-cut' };

export type WorkspaceShortcutAction =
  | GlobalShortcutAction
  | MediaBankShortcutAction
  | VideoStudioShortcutAction;

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };

  if (el.isContentEditable) return true;

  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }

  if (typeof el.getAttribute === 'function') {
    const contentEditable = el.getAttribute('contenteditable');
    if (contentEditable === '' || contentEditable === 'true') {
      return true;
    }
    if (el.getAttribute('role') === 'textbox') {
      return true;
    }
  }

  if (typeof el.closest === 'function') {
    return Boolean(
      el.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]')
    );
  }

  return false;
}

export function isInteractiveActivationTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    getAttribute?: (name: string) => string | null;
    closest?: (selector: string) => unknown;
  };
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY') return true;
  if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'button') {
    return true;
  }
  if (typeof el.closest === 'function') {
    return Boolean(el.closest('button, a, [role="button"], summary'));
  }
  return false;
}

export function getMainTabSectionForDigit(digit: number): MainTabSection | null {
  const match = MAIN_TAB_SHORTCUTS.find((tab) => tab.digit === digit);
  return match ? match.section : null;
}

export function getExtendedSectionForDigit(
  digit: number
): ExtendedNavigationShortcutItem['section'] | null {
  const match = EXTENDED_NAVIGATION_SHORTCUTS.find((item) => item.digit === digit);
  return match ? match.section : null;
}

export function extractAltDigit(
  event: ShortcutKeyboardEventLike
): 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | null {
  if (!event.altKey || event.ctrlKey || event.metaKey) {
    return null;
  }

  if (/^[1-9]$/.test(event.key)) {
    return Number(event.key) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  }

  // On macOS, Option+1..9 produces characters like ¡, ™, £, ¢, ∞ in event.key,
  // while event.code remains Digit1..Digit9.
  if (event.code) {
    const codeMatch = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    if (codeMatch) {
      return Number(codeMatch[1]) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
    }
  }

  return null;
}

export function isToggleUploadPanelShortcut(
  event: ShortcutKeyboardEventLike
): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) {
    return false;
  }
  const keyLower = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  return keyLower === 'u' || event.code === 'KeyU';
}

export function isHelpModalShortcut(event: ShortcutKeyboardEventLike): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) {
    return false;
  }
  return event.key === '?';
}

export function resolveGlobalShortcutAction(
  event: ShortcutKeyboardEventLike,
  options: {
    authenticated: boolean;
    hasBlockingModal: boolean;
    target: EventTarget | null;
  }
): GlobalShortcutAction | null {
  if (!options.authenticated || options.hasBlockingModal) {
    return null;
  }

  if (isEditableEventTarget(options.target)) {
    return null;
  }

  const altDigit = extractAltDigit(event);
  if (altDigit !== null) {
    if (altDigit <= 5) {
      const section = getMainTabSectionForDigit(altDigit);
      if (section) {
        return {
          type: 'switch-tab',
          section,
          tabNumber: altDigit as 1 | 2 | 3 | 4 | 5,
        };
      }
    } else {
      const extSection = getExtendedSectionForDigit(altDigit);
      if (extSection) {
        return {
          type: 'navigate-section',
          section: extSection,
          digit: altDigit as 6 | 7 | 8 | 9,
        };
      }
    }
  }

  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.repeat &&
    (event.key === ',' || event.code === 'Comma')
  ) {
    return { type: 'open-settings' };
  }

  if (isToggleUploadPanelShortcut(event)) {
    return { type: 'toggle-upload' };
  }

  if (isHelpModalShortcut(event)) {
    return { type: 'toggle-shortcuts-help' };
  }

  return null;
}

export function resolveMediaBankShortcutAction(
  event: ShortcutKeyboardEventLike,
  target: EventTarget | null
): MediaBankShortcutAction | null {
  if (isEditableEventTarget(target)) {
    return null;
  }
  if (event.altKey || event.ctrlKey || event.metaKey) {
    return null;
  }

  const keyLower = typeof event.key === 'string' ? event.key.toLowerCase() : '';

  if (!event.repeat) {
    if (keyLower === 'b' || event.code === 'KeyB') {
      return { type: 'media-bank-tab', tab: 'bank' };
    }
    if (keyLower === 'd' || event.code === 'KeyD') {
      return { type: 'media-bank-tab', tab: 'discover' };
    }
    if (event.key === '/' || event.code === 'Slash') {
      return { type: 'media-bank-focus-search' };
    }
    if (event.key === '1') {
      return { type: 'media-bank-filter-kind', kind: 'all' };
    }
    if (event.key === '2') {
      return { type: 'media-bank-filter-kind', kind: 'video' };
    }
    if (event.key === '3') {
      return { type: 'media-bank-filter-kind', kind: 'image' };
    }
    if (event.key === '4') {
      return { type: 'media-bank-filter-kind', kind: 'audio' };
    }
    if (keyLower === 'a' || event.code === 'KeyA') {
      return { type: 'media-bank-toggle-select-all' };
    }
    if (keyLower === 'r' || event.code === 'KeyR') {
      return { type: 'media-bank-refresh' };
    }
    if (
      (event.key === 'Enter' || event.code === 'Enter') &&
      !isInteractiveActivationTarget(target)
    ) {
      return { type: 'media-bank-send-to-studio' };
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      return { type: 'media-bank-remove-selected' };
    }
  }

  return null;
}

export function resolveVideoStudioShortcutAction(
  event: ShortcutKeyboardEventLike,
  target: EventTarget | null
): VideoStudioShortcutAction | null {
  if (isEditableEventTarget(target)) {
    return null;
  }

  const keyLower = typeof event.key === 'string' ? event.key.toLowerCase() : '';
  const hasPrimaryModifier = Boolean(event.ctrlKey || event.metaKey);

  // Modifier-based composition commands (Undo / Redo / Duplicate)
  if (hasPrimaryModifier && !event.altKey) {
    if (keyLower === 'z' && !event.shiftKey) {
      return { type: 'studio-undo' };
    }
    if ((keyLower === 'z' && event.shiftKey) || (keyLower === 'y' && !event.shiftKey)) {
      return { type: 'studio-redo' };
    }
    if ((keyLower === 'd' || event.code === 'KeyD') && !event.repeat) {
      return { type: 'studio-duplicate-clip' };
    }
    return null;
  }

  if (event.altKey) {
    return null;
  }

  // Playhead stepping allows key repeat for smooth scrubbing
  if (keyLower === 'j' || event.key === 'ArrowLeft') {
    return { type: 'studio-step-backward', large: Boolean(event.shiftKey) };
  }
  if (keyLower === 'l' || event.key === 'ArrowRight') {
    return { type: 'studio-step-forward', large: Boolean(event.shiftKey) };
  }

  if (event.repeat) {
    return null;
  }

  if (
    ((event.key === ' ' || event.code === 'Space') &&
      !isInteractiveActivationTarget(target)) ||
    keyLower === 'k' ||
    event.code === 'KeyK'
  ) {
    return { type: 'studio-toggle-play' };
  }

  if (event.key === 'Home' || event.key === '0') {
    return { type: 'studio-jump-start' };
  }
  if (event.key === 'End') {
    return { type: 'studio-jump-end' };
  }
  if (event.key === '[') {
    return { type: 'studio-select-prev-clip' };
  }
  if (event.key === ']') {
    return { type: 'studio-select-next-clip' };
  }
  if (event.key === ',') {
    return { type: 'studio-move-clip-left' };
  }
  if (event.key === '.') {
    return { type: 'studio-move-clip-right' };
  }
  if (event.key === '+' || event.key === '=') {
    return { type: 'studio-zoom-in' };
  }
  if (event.key === '-' || event.key === '_') {
    return { type: 'studio-zoom-out' };
  }
  if (keyLower === 'f' || event.code === 'KeyF') {
    return { type: 'studio-reset-zoom' };
  }
  if (keyLower === 's' || event.code === 'KeyS') {
    return { type: 'studio-toggle-snap' };
  }
  if (keyLower === 'm' || event.code === 'KeyM') {
    return { type: 'studio-toggle-mute' };
  }
  if (keyLower === 'c' || event.code === 'KeyC') {
    return { type: 'studio-align-cut' };
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    return { type: 'studio-remove-clip' };
  }

  return null;
}

export function resolveWorkspaceShortcut(
  event: ShortcutKeyboardEventLike,
  context: {
    authenticated: boolean;
    hasBlockingModal: boolean;
    isShortcutsModalOpen?: boolean;
    activeSection: DriveSection;
    target: EventTarget | null;
  }
): WorkspaceShortcutAction | null {
  if (!context.authenticated) {
    return null;
  }

  // Allow pressing '?' again to toggle off the Keyboard Shortcuts modal when focus is not inside a text input
  if (
    context.isShortcutsModalOpen &&
    !isEditableEventTarget(context.target) &&
    isHelpModalShortcut(event)
  ) {
    return { type: 'toggle-shortcuts-help' };
  }

  const globalAction = resolveGlobalShortcutAction(event, {
    authenticated: context.authenticated,
    hasBlockingModal: context.hasBlockingModal,
    target: context.target,
  });
  if (globalAction) {
    return globalAction;
  }

  if (context.hasBlockingModal) {
    return null;
  }

  if (context.activeSection === 'media-bank') {
    return resolveMediaBankShortcutAction(event, context.target);
  }

  if (context.activeSection === 'video-studio') {
    return resolveVideoStudioShortcutAction(event, context.target);
  }

  return null;
}
