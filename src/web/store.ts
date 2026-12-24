import { useSyncExternalStore } from 'react';
import type { Me, SealedPack, Table } from '../shared/types.ts';
import { ApiError, api } from './api.ts';
import { setPrefs } from './prefs.ts';
import { navigate } from './router.ts';

export interface State {
  table: Table | null;
  problem: string | null;
  /** A short message that goes away by itself. */
  toast: { id: number; text: string } | null;
}

let state: State = { table: null, problem: null, toast: null };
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

/** Keep packs where they lie: a new pack takes the place of the one that was opened. */
function settle(before: SealedPack[], after: SealedPack[]): SealedPack[] {
  const incoming = after.filter((pack) => !before.some((other) => other.id === pack.id));
  const kept = before.map((pack) => after.find((other) => other.id === pack.id) ?? incoming.shift() ?? null);
  return [...kept, ...incoming].filter((pack): pack is SealedPack => pack !== null);
}

export function setTable(table: Table): void {
  // Answers can overtake each other, and an old one would put packs back that have been played since.
  if (state.table && table.at < state.table.at) return;
  dealtAt = Date.now();
  set({ table: { ...table, packs: settle(state.table?.packs ?? [], table.packs) }, problem: null });
}

export function setMe(patch: Partial<Me>): void {
  if (state.table) set({ table: { ...state.table, me: { ...state.table.me, ...patch } } });
}

let loading = Promise.resolve();
/** One after another: two first visits at the same moment would be two players. */
export function loadTable(): Promise<void> {
  loading = loading.then(async () => {
    try {
      setTable(await api.table());
    } catch (error) {
      set({ problem: messageOf(error) });
    }
  });
  return loading;
}

/** After somebody has erased themselves: they are new here, and so is everything they see. */
export async function startOver(): Promise<void> {
  setPrefs({ opened: 0 });
  set({ table: null, problem: null });
  navigate('/');
  await loadTable();
}

/** Packs that nobody opens lend their cards out, after five minutes at the earliest. */
const isOld = () => Date.now() - dealtAt > 4 * 60_000;

/** Packs go stale and cards climb while a tab sits in the background. */
export function refreshIfOld(): void {
  if (state.table && isOld()) void loadTable();
}

/** Make sure of a pack before opening it: finding out at the end that its cards have gone is no fun. */
export async function stillHere(pack: SealedPack): Promise<SealedPack | undefined> {
  if (isOld()) await loadTable();
  return state.table?.packs.find((other) => other.id === pack.id);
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

/** Show what went wrong; if the session is gone, start again rather than fail forever. */
export function complain(error: unknown): void {
  toast(messageOf(error));
  if (error instanceof ApiError && error.status === 401) void loadTable();
}
