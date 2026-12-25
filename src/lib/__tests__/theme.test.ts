import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyResolvedTheme,
  DARK_THEME_COLOR,
  getSystemPrefersDark,
  isValidThemePreference,
  LIGHT_THEME_COLOR,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  THEME_STORAGE_KEY,
  ThemeDocumentLike,
} from '../theme.ts';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function createFakeDocument(): {
  doc: ThemeDocumentLike;
  classes: Set<string>;
  attributes: Record<string, string>;
} {
  const classes = new Set<string>();
  const attributes: Record<string, string> = { content: LIGHT_THEME_COLOR };
  const doc: ThemeDocumentLike = {
    documentElement: {
      classList: {
        toggle(token: string, force?: boolean) {
          if (force === undefined) {
            if (classes.has(token)) {
              classes.delete(token);
              return false;
            }
            classes.add(token);
            return true;
          }
          if (force) {
            classes.add(token);
            return true;
          }
          classes.delete(token);
          return false;
        },
      },
      style: {
        colorScheme: 'light',
      },
    },
    querySelector(selector: string) {
      if (selector === 'meta[name="theme-color"]') {
        return {
          setAttribute(name: string, value: string) {
            attributes[name] = value;
          },
        };
      }
      return null;
    },
  };
  return { doc, classes, attributes };
}

test('isValidThemePreference accepts light, dark, and system only', () => {
  assert.equal(isValidThemePreference('light'), true);
  assert.equal(isValidThemePreference('dark'), true);
  assert.equal(isValidThemePreference('system'), true);
  assert.equal(isValidThemePreference('sepia'), false);
  assert.equal(isValidThemePreference(null), false);
  assert.equal(isValidThemePreference(undefined), false);
});

test('loadThemePreference defaults to light when empty or invalid', () => {
  assert.equal(loadThemePreference(undefined), 'light');
  assert.equal(loadThemePreference(createMemoryStorage()), 'light');
  assert.equal(
    loadThemePreference(createMemoryStorage({ [THEME_STORAGE_KEY]: 'invalid' })),
    'light'
  );
});

test('saveThemePreference and loadThemePreference round-trip valid values', () => {
  const storage = createMemoryStorage();
  saveThemePreference('dark', storage);
  assert.equal(loadThemePreference(storage), 'dark');

  saveThemePreference('system', storage);
  assert.equal(loadThemePreference(storage), 'system');

  saveThemePreference('light', storage);
  assert.equal(loadThemePreference(storage), 'light');
});

test('resolveTheme resolves explicit and system preferences correctly', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('dark', true), 'dark');
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});

test('getSystemPrefersDark inspects matchMedia safely', () => {
  assert.equal(getSystemPrefersDark(undefined), false);
  assert.equal(getSystemPrefersDark(() => ({ matches: true })), true);
  assert.equal(getSystemPrefersDark(() => ({ matches: false })), false);
});

test('applyResolvedTheme toggles .dark class, colorScheme, and theme-color meta', () => {
  const { doc, classes, attributes } = createFakeDocument();

  applyResolvedTheme('dark', doc);
  assert.equal(classes.has('dark'), true);
  assert.equal(doc.documentElement.style.colorScheme, 'dark');
  assert.equal(attributes.content, DARK_THEME_COLOR);

  applyResolvedTheme('light', doc);
  assert.equal(classes.has('dark'), false);
  assert.equal(doc.documentElement.style.colorScheme, 'light');
  assert.equal(attributes.content, LIGHT_THEME_COLOR);
});
