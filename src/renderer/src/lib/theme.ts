import { useSyncExternalStore } from 'react';
import { bridge } from './api';

export type Theme = 'light' | 'dark' | 'system';
export const THEMES: [Theme, string][] = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Like Windows']];

const KEY = 'theme';
const listeners = new Set<() => void>();
const windowsIsDark = () => matchMedia('(prefers-color-scheme: dark)');

/** Light, unless the user chose something else. */
export function theme(): Theme {
  const chosen = localStorage.getItem(KEY);
  return chosen === 'dark' || chosen === 'system' ? chosen : 'light';
}

function show() {
  const now = theme();
  const dark = now === 'dark' || (now === 'system' && windowsIsDark().matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  void bridge.setDark(dark);
}

export function setTheme(next: Theme) {
  localStorage.setItem(KEY, next);
  show();
  for (const tell of listeners) tell();
}

/** Follows Windows while the app is open. public/theme.js has chosen the theme for the first paint already. */
export function watchTheme() {
  show();
  windowsIsDark().addEventListener('change', show);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const useTheme = () => useSyncExternalStore(subscribe, theme);
