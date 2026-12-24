import type { Db } from './db.ts';

/** Everything the game needs from the outside world, so tests and the preview can supply their own. */
export interface Context {
  db: Db;
  now(): number;
  random(): number;
  /** Demo instances fill the world with simulated players and say so on every page. */
  demo: boolean;
  /** Rewrites image URLs, for instances that serve their own copies. */
  image?(card: { id: number; thumb: string | null; original: string }): { thumb: string | null; original: string };
}

/** A refusal with a message that is safe and useful to show the player. */
export class GameError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429;
  readonly code: string;
  constructor(status: GameError['status'], code: string, message: string) {
    super(message);
    this.name = 'GameError';
    this.status = status;
    this.code = code;
  }
}

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

/** Unguessable identifier from the platform's cryptographic random source. */
export function randomId(length: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Fisher–Yates with the context's random source. */
export function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

export const sample = <T>(items: readonly T[], random: () => number): T =>
  items[Math.floor(random() * items.length)]!;

/** Things with the same key, together, in the order they came. */
export function groupBy<T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
