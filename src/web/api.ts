import type { Choice, Reaction } from '../shared/rules.ts';
import type {
  BinderCard, Booking, Card, CardStory, FeedEvent, GalleryPage, Group, GroupInvite, GroupSummary, Hello, HostDesk, Leader, Me, Numbers, PastDay, Profile,
  Reveal, Round, Stats, Table,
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

type Transport = (path: string, init: { method: string; body?: string; headers: Record<string, string>; keepalive?: boolean }) => Promise<Response>;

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
      // What somebody has typed gets here even if they're gone.
      keepalive: method === 'PUT',
    });
    if (response.ok) return (await response.json()) as T;
    const { error = 'server', message = 'Something broke on our side. Try again in a moment.' } = await response.json().catch(() => ({}));
    refusal = new ApiError(response.status, error, message);
  } catch {
    // No answer, or one that broke off halfway.
    throw new ApiError(0, 'offline', 'Can’t reach Rare Commons. Check your connection and try again.');
  }
  throw refusal;
}

const get = <T>(path: string) => call<T>('GET', path);
const post = <T>(path: string, body: unknown = {}) => call<T>('POST', path, body);
const put = <T>(path: string, body: unknown) => call<T>('PUT', path, body);
/** The operator's desk opens with a token instead of a cookie. */
const asOperator = <T>(token: string, method: string, path: string, body?: unknown) => call<T>(method, path, body, { Authorization: `Bearer ${token}` });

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
  card: Card;
  reasons: string[];
  at: number;
}
interface Reported {
  pulled: boolean;
  /** Fresh packs, if it was in one of them. */
  table: Table | null;
}

/** What a host's desk sends: only the numbers of the pictures, because the server knows the rest. */
export interface DeskDraft {
  name: string;
  about: string;
  hint: string;
  url: string;
  picks: { id: number; kind: Reaction; story: string; alt: string }[];
  kept: number | null;
}

export const api = {
  hello: () => get<Hello>('/api/hello'),

  /** "today", a day, or the end of a link that somebody passed on. */
  round: (id: string) => get<Round>(`/api/rounds/${encodeURIComponent(id)}`),
  keep: (id: string, body: { card: number; ms: number; cards: number[] }) => post<Round>(`/api/rounds/${encodeURIComponent(id)}/keep`, body),
  guess: (id: string, guesses: [about: string, card: number | null][]) => post<Round>(`/api/rounds/${encodeURIComponent(id)}/guess`, { guesses }),
  /** We've shown them how these turned out. */
  told: (seen: [round: string, about: string][]) => post<unknown>('/api/told', { seen }),
  pastDays: (before?: string) => get<PastDay[]>(`/api/rounds${before ? `?before=${before}` : ''}`),

  introduce: (nickname: string, colour: number) => put<Me>('/api/me/nickname', { nickname, colour }),
  groups: () => get<GroupSummary[]>('/api/groups'),
  group: (code: string) => get<Group | GroupInvite>(`/api/groups/${encodeURIComponent(code)}`),
  makeGroup: (name: string) => post<Group>('/api/groups', { name }),
  joinGroup: (code: string) => post<Group>(`/api/groups/${encodeURIComponent(code)}/join`),
  renameGroup: (code: string, name: string) => put<Group>(`/api/groups/${encodeURIComponent(code)}`, { name }),
  leaveGroup: (code: string, who?: string) => post<unknown>(`/api/groups/${encodeURIComponent(code)}/leave`, { who }),
  changeLink: (code: string) => post<Group>(`/api/groups/${encodeURIComponent(code)}/link`),

  table: () => get<Table>('/api/table'),
  play: (pack: string, body: PlayBody) => post<Reveal>(`/api/packs/${pack}/play`, body),
  redeal: () => post<Table>('/api/table'),
  report: (card: number, reason: ReportReason, pack?: string) => post<Reported>('/api/reports', { card, reason, pack }),
  /** It wouldn't load here. The server finds out whether it still exists. */
  broken: (card: number, pack?: string) => post<Reported>('/api/reports', { card, reason: 'broken', pack }),
  feed: () => get<FeedEvent[]>('/api/feed'),
  readFeed: (upTo: number) => post('/api/feed', { read: upTo }),
  binder: () => get<BinderCard[]>('/api/binder'),
  setTopFive: (cards: number[]) => put<unknown>('/api/binder/top', { cards }),
  rename: () => post<Me>('/api/me/name'),
  /** Go by the name on their Wikimedia account. */
  goByOwnName: () => post<Me>('/api/me/name/wikimedia'),
  link: () => post<{ url: string; token: string }>('/api/me/link'),
  /** Refuses with "confirm" and a question if this browser has a binder of its own, until `sure`. */
  redeem: (token: string, sure = false) => post<Hello>('/api/link', { token, sure }),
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

  hostDesk: (token: string) => get<HostDesk>(`/api/host/${encodeURIComponent(token)}`),
  saveDesk: (token: string, draft: DeskDraft) => put<HostDesk>(`/api/host/${encodeURIComponent(token)}`, draft),
  shelf: (token: string, kind: Reaction) => get<Card[]>(`/api/host/${encodeURIComponent(token)}/shelf/${kind}`),
  bringIn: (token: string, file: string) => post<Card>(`/api/host/${encodeURIComponent(token)}/pictures`, { file }),

  numbers: (admin: string) => asOperator<Numbers>(admin, 'GET', '/api/admin/numbers'),
  bookings: (admin: string) => asOperator<Booking[]>(admin, 'GET', '/api/admin/hosts'),
  book: (admin: string, day: string, name: string) => asOperator<Booking[]>(admin, 'POST', '/api/admin/hosts', { day, name }),
  unbook: (admin: string, day: string) => asOperator<Booking[]>(admin, 'DELETE', `/api/admin/hosts/${day}`),
  reviewQueue: (admin: string) => asOperator<ReviewItem[]>(admin, 'GET', '/api/admin/reports'),
  review: (admin: string, card: number, verdict: 'restore' | 'remove') => asOperator<ReviewItem[]>(admin, 'POST', `/api/admin/cards/${card}`, { verdict }),
};
