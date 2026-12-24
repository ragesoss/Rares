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
export const toHash = (path: string): string => `#${path.replace(/#.*/, '').replace(/^\//, '').replace('/', '-') || 'today'}`;

export const currentPath = (): string => (mode === 'path' ? location.pathname : fromHash(location.hash));

export const hrefFor = (path: string): string => (mode === 'path' ? path : toHash(path));

/** An open pack, or a picture held close, has a history entry of its own. So the back button puts it down. */
type Held = 'pack' | 'picture';
export function pickUp(held: Held): void {
  try {
    history.pushState({ held }, '', location.href);
  } catch {
    // Some embedded pages may not touch their history. There's always a button, too.
  }
}
export const isHolding = (held: Held): boolean => (history.state as { held?: Held } | null)?.held === held;

const regulars = new Set<() => void>();
/** Hear about links that lead to where we are. There may be something new here. Returns the way to stop. */
export function onSamePage(listener: () => void): () => void {
  regulars.add(listener);
  return () => void regulars.delete(listener);
}

/** Go to a page, or to one spot on it, like "/about#rare". */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  const [path, spot] = to.split('#') as [string, string?];
  if (to === currentPath()) {
    if (isHolding('pack')) return history.back();
    scrollTo({ top: 0, behavior: 'smooth' });
    return regulars.forEach((listener) => listener());
  }
  // Leaving from inside a pack takes over its entry, so going back lands on the page before it.
  const replace = options.replace || isHolding('pack');
  const href = hrefFor(to);
  if (mode === 'path') history[replace ? 'replaceState' : 'pushState'](null, '', href);
  else if (replace) location.replace(href);
  else if (path !== currentPath()) location.hash = href;
  notify();
  scrollTo(0, 0);
  // The page has to be there before anybody can find a spot on it.
  if (spot) requestAnimationFrame(() => document.getElementById(spot)?.scrollIntoView());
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
