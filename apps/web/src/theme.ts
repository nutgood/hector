import { useSyncExternalStore } from 'react';

export type ThemePreference = 'system' | 'light' | 'dark';

const STORAGE_KEY = 'hector:theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';
const CHROME_BACKGROUND = { light: '#fcfcfc', dark: '#000000' } as const;

export function parseThemePreference(value: string | null): ThemePreference {
  return value === 'light' || value === 'dark' ? value : 'system';
}

export function resolveDark(preference: ThemePreference, systemDark: boolean): boolean {
  return preference === 'dark' || (preference === 'system' && systemDark);
}

function readPreference(): ThemePreference {
  try {
    return parseThemePreference(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'system';
  }
}

const listeners = new Set<() => void>();
let preference: ThemePreference = typeof window === 'undefined' ? 'system' : readPreference();

function apply(): void {
  const dark = resolveDark(preference, window.matchMedia(DARK_QUERY).matches);
  const root = document.documentElement;
  root.classList.add('no-transitions');
  root.classList.toggle('dark', dark);
  root.style.backgroundColor = dark ? CHROME_BACKGROUND.dark : CHROME_BACKGROUND.light;
  requestAnimationFrame(() => root.classList.remove('no-transitions'));
}

export function startThemeSync(): () => void {
  apply();
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener('change', apply);
  return () => media.removeEventListener('change', apply);
}

export function setThemePreference(next: ThemePreference): void {
  preference = next;
  try {
    if (next === 'system') {
      window.localStorage.removeItem(STORAGE_KEY);
    } else {
      window.localStorage.setItem(STORAGE_KEY, next);
    }
  } catch {}
  apply();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, () => preference);
}
