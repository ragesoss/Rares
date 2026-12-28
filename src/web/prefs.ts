import { useSyncExternalStore } from 'react';

/** Small per-browser settings. Storage can be blocked, so everything falls back to memory. */
interface Prefs {
  sound: boolean;
  /** Packs opened in this browser, for deciding how much explaining to do. */
  opened: number;
}

const KEY = 'rares';
const listeners = new Set<() => void>();
let prefs: Prefs = { sound: true, opened: 0 };
try {
  prefs = { ...prefs, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) };
} catch {
  // Private windows and locked-down browsers start fresh each time.
}

export const getPrefs = (): Prefs => prefs;

export function setPrefs(patch: Partial<Prefs>): void {
  prefs = { ...prefs, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Fine: it still holds for this visit.
  }
  listeners.forEach((listener) => listener());
}

export const usePrefs = (): Prefs =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getPrefs);
