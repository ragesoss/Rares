import type { Choice, Reaction } from '../shared/rules.ts';
import type {
  BinderCard, CardStory, CrownedDay, DailyResult, DailyState, FeedEvent, FriendPack, GalleryPage, Leader, Me, Profile, Reveal, Stats, Table,
} from '../shared/types.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

type Transport = (path: string, init: { method: string; body?: string; headers: Record<string, string> }) => Promise<Response>;

/** An answer that takes longer than this isn't coming. The server doesn't mind being asked again. */
const PATIENCE = 20_000;

/** The preview runs the whole server inside the page and swaps this out. */
let transport: Transport = (path, init) => fetch(path, { ...init, signal: AbortSignal.timeout(PATIENCE) });
export const setTransport = (next: Transport): void => void (transport = next);

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  let refusal: ApiError;
  try {
    const response = await transport(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
    });
    if (response.ok) return (await response.json()) as T;
    const { error = 'server', message = 'Something broke on our side. Try again in a moment.' } = await response.json().catch(() => ({}));
    refusal = new ApiError(response.status, error, message);
  } catch {
    // No answer, or one that broke off halfway.
    throw new ApiError(0, 'offline', 'Can’t reach Rares. Check your connection and try again.');
  }
  throw refusal;
}

const get = <T>(path: string) => call<T>('GET', path);
const post = <T>(path: string, body: unknown = {}) => call<T>('POST', path, body);

export interface PlayBody {
  choices: Choice[];
  ms: number[];
  reaction: Reaction | null;
}

export interface GalleryFilter {
  gems: boolean;
  suit?: Reaction;
  theme?: string;
  tier?: number;
  sort?: 'new';
}

export type ReportReason = 'sensitive' | 'person' | 'scan';
export interface ReviewItem {
  card: CardStory['card'];
  reasons: string[];
  at: number;
}

export const api = {
  table: () => get<Table>('/api/table'),
  play: (pack: string, body: PlayBody) => post<Reveal>(`/api/packs/${pack}/play`, body),
  redeal: () => post<Table>('/api/table'),
  shared: (pack: string) => get<FriendPack>(`/api/shared/${encodeURIComponent(pack)}`),
  playShared: (pack: string, body: PlayBody) => post<Reveal>(`/api/shared/${encodeURIComponent(pack)}`, body),
  report: (card: number, reason: ReportReason, pack?: string) => post<{ pulled: boolean; table: Table }>('/api/reports', { card, reason, pack }),
  /** It wouldn't load here. The server finds out whether it still exists. */
  broken: (card: number, pack?: string) => post<{ pulled: boolean; table: Table }>('/api/reports', { card, reason: 'broken', pack }),
  daily: () => get<DailyState>('/api/daily'),
  dailyOn: (day: string) => get<DailyResult>(`/api/daily/${day}`),
  dailies: () => get<CrownedDay[]>('/api/dailies'),
  playDaily: (day: string, body: PlayBody & { cards: number[] }) => post<DailyResult>(`/api/daily/${day}`, body),
  me: () => get<Me>('/api/me'),
  feed: () => get<FeedEvent[]>('/api/feed'),
  readFeed: (upTo: number) => post('/api/feed', { read: upTo }),
  binder: () => get<BinderCard[]>('/api/binder'),
  setTopFive: (cards: number[]) => call<unknown>('PUT', '/api/binder/top', { cards }),
  rename: () => post<Me>('/api/me/name'),
  /** Go by the name on their Wikimedia account. */
  goByOwnName: () => post<Me>('/api/me/name/wikimedia'),
  link: () => post<{ url: string; token: string }>('/api/me/link'),
  /** Refuses with "confirm" and a question if this browser has a binder of its own, until `sure`. */
  redeem: (token: string, sure = false) => post<Table>('/api/link', { token, sure }),
  signOut: () => post<unknown>('/api/me/signout'),
  forget: () => post<unknown>('/api/me/forget'),
  profile: (id: string) => get<Profile>(`/api/players/${encodeURIComponent(id)}`),
  leaders: (span: 'week' | 'all') => get<Leader[]>(`/api/leaders?span=${span}`),
  card: (id: number) => get<CardStory>(`/api/cards/${id}`),
  stats: () => get<Stats>('/api/stats'),
  gallery: (filter: GalleryFilter, offset = 0) => {
    const query = new URLSearchParams({ offset: String(offset) });
    if (filter.gems) query.set('gems', '1');
    if (filter.suit) query.set('suit', filter.suit);
    if (filter.theme) query.set('theme', filter.theme);
    if (filter.tier) query.set('tier', String(filter.tier));
    if (filter.sort) query.set('sort', filter.sort);
    return get<GalleryPage>(`/api/gallery?${query}`);
  },
  reviewQueue: (token: string) => call<ReviewItem[]>('GET', '/api/admin/reports', undefined, { Authorization: `Bearer ${token}` }),
  review: (token: string, card: number, verdict: 'restore' | 'remove') =>
    call<ReviewItem[]>('POST', `/api/admin/cards/${card}`, { verdict }, { Authorization: `Bearer ${token}` }),
};
