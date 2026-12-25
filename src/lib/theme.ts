export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'drivecut_theme_v1';
export const LIGHT_THEME_COLOR = '#2563EB';
export const DARK_THEME_COLOR = '#0F172A';

export interface ThemeStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MediaQueryListLike {
  matches: boolean;
}

export function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function loadThemePreference(
  storage: Pick<ThemeStorageLike, 'getItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined
): ThemePreference {
  if (!storage) return 'light';
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    if (isValidThemePreference(raw)) {
      return raw;
    }
  } catch {
    // Ignore storage read errors in restricted frames
  }
  return 'light';
}

export function saveThemePreference(
  preference: ThemePreference,
  storage: Pick<ThemeStorageLike, 'setItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined
): void {
  if (!storage || !isValidThemePreference(preference)) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage write errors
  }
}

export function getSystemPrefersDark(
  matchMediaFn: ((query: string) => MediaQueryListLike) | undefined =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? (q) => window.matchMedia(q)
      : undefined
): boolean {
  if (!matchMediaFn) return false;
  try {
    return Boolean(matchMediaFn('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export interface ThemeDocumentLike {
  documentElement: {
    classList: {
      toggle(token: string, force?: boolean): boolean | void;
    };
    style: {
      colorScheme: string;
    };
  };
  querySelector?(selectors: string): {
    setAttribute(name: string, value: string): void;
  } | null;
}

export function applyResolvedTheme(
  resolved: ResolvedTheme,
  doc: ThemeDocumentLike | null | undefined =
    typeof document !== 'undefined' ? document : undefined
): void {
  if (!doc) return;
  const isDark = resolved === 'dark';
  doc.documentElement.classList.toggle('dark', isDark);
  doc.documentElement.style.colorScheme = isDark ? 'dark' : 'light';

  const themeColorMeta = doc.querySelector?.('meta[name="theme-color"]');
  if (themeColorMeta) {
    themeColorMeta.setAttribute(
      'content',
      isDark ? DARK_THEME_COLOR : LIGHT_THEME_COLOR
    );
  }
}

export function initializeTheme(): ResolvedTheme {
  const preference = loadThemePreference();
  const resolved = resolveTheme(preference, getSystemPrefersDark());
  applyResolvedTheme(resolved);
  return resolved;
}
