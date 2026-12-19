import { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'codespacce-theme';
const THEME_EVENT_NAME = 'codespacce-theme-change';

function readThemeFromDomOrStorage(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  if (document.documentElement.classList.contains('dark')) return 'dark';
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light') return stored;
  } catch {
    // Ignore storage access errors in restricted browsing contexts
  }
  return 'light';
}

export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(readThemeFromDomOrStorage);

  // Keep all useTheme() instances synchronized when any component toggles theme
  useEffect(() => {
    const sync = () => {
      setThemeState(document.documentElement.classList.contains('dark') ? 'dark' : 'light');
    };

    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });

    window.addEventListener(THEME_EVENT_NAME, sync);
    window.addEventListener('storage', sync);

    return () => {
      observer.disconnect();
      window.removeEventListener(THEME_EVENT_NAME, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const setTheme = useCallback((next: ThemeMode | ((prev: ThemeMode) => ThemeMode)) => {
    const current = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    const resolved = typeof next === 'function' ? next(current) : next;
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Ignore storage access errors
    }
    setThemeState(resolved);
    window.dispatchEvent(new CustomEvent(THEME_EVENT_NAME, { detail: resolved }));
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, [setTheme]);

  return {
    theme,
    isDark: theme === 'dark',
    setTheme,
    toggleTheme,
  };
}
