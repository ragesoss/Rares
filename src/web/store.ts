import { useSyncExternalStore } from 'react';
import type { Config, Hello, Me, SealedPack, Table } from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { setPrefs } from './prefs.ts';
import { navigate } from './router.ts';

export interface State {
  me: Me | null;
  config: Config | null;
  /** The packs on the table. Null until somebody comes to look for some. */
  packs: SealedPack[] | null;
  problem: string | null;
  /** A short message that goes away by itself. */
  toast: { id: number; text: string } | null;
}

let state: State = { me: null, config: null, packs: null, problem: null, toast: null };
/** When the server put together what we have. */
let asOf = 0;
let dealtAt = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<State>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export const useStore = (): State =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );

/** Answers can overtake each other, and an old one would bring back what has changed since. */
const isLate = (hello: Hello) => {
  if (state.me?.id === hello.me.id && hello.at < asOf) return true;
  asOf = hello.at;
  return false;
};

export function setHello(hello: Hello): void {
  // Somebody else's packs are no use to whoever this is now.
  const packs = state.me && state.me.id !== hello.me.id ? null : state.packs;
  if (!isLate(hello)) set({ me: hello.me, config: hello.config, packs, problem: null });
}

/** Keep packs where they lie: a new pack takes the place of the one that was opened. */
function settle(before: SealedPack[], after: SealedPack[]): SealedPack[] {
  const incoming = after.filter((pack) => !before.some((other) => other.id === pack.id));
  const kept = before.map((pack) => after.find((other) => other.id === pack.id) ?? incoming.shift() ?? null);
  return [...kept, ...incoming].filter((pack): pack is SealedPack => pack !== null);
}

export function setTable(table: Table): void {
  if (isLate(table)) return;
  dealtAt = Date.now();
  set({ me: table.me, config: table.config, packs: settle(state.packs ?? [], table.packs), problem: null });
}

export function setMe(patch: Partial<Me>): void {
  if (state.me) set({ me: { ...state.me, ...patch } });
}

let loading = Promise.resolve();
/** One after another: two first visits at the same moment would be two players. */
const inTurn = (work: () => Promise<void>): Promise<void> => {
  loading = loading.then(work).catch((error: unknown) => set({ problem: messageOf(error) }));
  return loading;
};
/** Who we are. The first time, that makes us somebody. */
export const loadHello = (): Promise<void> => inTurn(async () => setHello(await api.hello()));
const NO_COOKIES = 'Your browser isn’t keeping our cookie, and without it we can’t tell who you are. Allow cookies for this page, then try again.';
let starting: Promise<void> | null = null;
/**
 * The server doesn't know us any more, so we start afresh. A browser that refuses cookies would do that with
 * every request, and be somebody new each time. So we ask twice, and only go on if we're still who we were.
 */
export const startAgain = (): Promise<void> =>
  (starting ??= inTurn(async () => {
    const [first, second] = [await api.hello(), await api.hello()];
    if (first.me.id === second.me.id) return setHello(second);
    set({ me: null, packs: null });
    throw new ApiError(401, 'cookies', NO_COOKIES);
  }).finally(() => (starting = null)));
/** Who we are, and three packs. */
export const loadTable = (): Promise<void> => inTurn(async () => setTable(await api.table()));

/** After somebody has erased themselves: they are new here, and so is everything they see. */
export async function startOver(): Promise<void> {
  setPrefs({ opened: 0 });
  set({ me: null, packs: null, problem: null });
  navigate('/');
  await loadHello();
}

/** Packs that nobody opens lend their cards out, after five minutes at the earliest. */
const isOld = () => Date.now() - dealtAt > 4 * 60_000;

/** Packs go stale and cards climb while a tab sits in the background. */
export function refreshIfOld(): void {
  if (state.packs && isOld()) void loadTable();
}

/** Make sure of a pack before opening it: finding out at the end that its cards have gone is no fun. */
export async function stillHere(pack: SealedPack): Promise<SealedPack | undefined> {
  if (isOld()) await loadTable();
  return state.packs?.find((other) => other.id === pack.id);
}

const asked = new Set<number>();
/** A collected picture won't load. If Commons has deleted the file, the server retires the card. */
export function askAfter(card: number): void {
  // When everything fails, it's the connection, so a few questions are enough.
  if (asked.has(card) || asked.size >= 5) return;
  asked.add(card);
  void api.broken(card).catch(() => {});
}

let toasts = 0;
export function toast(text: string): void {
  const id = ++toasts;
  set({ toast: { id, text } });
  setTimeout(() => state.toast?.id === id && set({ toast: null }), 4_500);
}

export const messageOf = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong. Try again in a moment.';

/** Show what went wrong. If the session is gone, start again rather than fail forever. */
export function complain(error: unknown): void {
  toast(messageOf(error));
  if (error instanceof ApiError && error.status === 401) void startAgain();
}
