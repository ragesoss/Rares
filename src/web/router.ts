import { useSyncExternalStore } from 'react';

/**
 * Paths on the web, plain hashes in the preview (where only the part after # belongs to us).
 * Screens only ever see paths.
 */
let mode: 'path' | 'hash' = 'path';
export const useHashes = (): void => void (mode = 'hash');

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/** "/day/2026-12-24" is "#day-2026-12-24" there, and the front page is "#today". */
export const fromHash = (hash: string): string => {
  const path = `/${hash.replace(/^#/, '').replace('-', '/')}`;
  return path === '/today' ? '/' : path;
};
export const toHash = (path: string): string => `#${path.replace(/^\//, '').replace('/', '-') || 'today'}`;

export const currentPath = (): string => (mode === 'path' ? location.pathname : fromHash(location.hash));

export const hrefFor = (path: string): string => (mode === 'path' ? path : toHash(path));

/** An open pack has a history entry of its own, so the back button puts it down. */
export function openPack(): void {
  try {
    history.pushState({ playing: true }, '', location.href);
  } catch {
    // Some embedded pages may not touch their history. A pack still has its own way out.
  }
}
export const isPlaying = (): boolean => (history.state as { playing?: boolean } | null)?.playing === true;

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  if (path === currentPath()) {
    if (isPlaying()) history.back();
    else scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  // Leaving from inside a pack takes over its entry, so going back lands on the page before it.
  const replace = options.replace || isPlaying();
  const href = hrefFor(path);
  if (mode === 'path') history[replace ? 'replaceState' : 'pushState'](null, '', href);
  else if (replace) location.replace(href);
  else location.hash = href;
  notify();
  scrollTo(0, 0);
}

export function usePath(): string {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    addEventListener('popstate', listener);
    addEventListener('hashchange', listener);
    return () => {
      listeners.delete(listener);
      removeEventListener('popstate', listener);
      removeEventListener('hashchange', listener);
    };
  }, currentPath);
}
