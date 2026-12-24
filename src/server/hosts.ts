/**
 * Fives that somebody puts together. A guest gets a day and a private link to a desk of their own. The
 * house keeps some in reserve, for the days that nobody hosts.
 */
import { HOST_LIMITS, PACK_SIZE, REACTIONS, type Reaction, TIER, addDays, dayOf, isReaction, tidyLine } from '../shared/rules.ts';
import type { Booking, Card, Host, HostDesk } from '../shared/types.ts';
import { CARD_COLUMNS, CARD_FROM, type CardWithFinder, addCards, loadCards, toCard } from './cards.ts';
import type { NewCard } from './commons.ts';
import { type Context, GameError, randomId } from './context.ts';
import { type FiveRow, transaction } from './db.ts';

/** A picture and what there is to say about it. */
interface Planned {
  id: number;
  kind: Reaction;
  story: string;
  alt: string;
  /** The house says where it got its stories. Guests are free to tell their own. */
  source?: string;
}

const plannedIn = (five: FiveRow): Planned[] => JSON.parse(five.cards) as Planned[];
const isReady = (five: FiveRow): boolean => {
  const cards = plannedIn(five);
  return five.name !== '' && cards.length === PACK_SIZE && cards.some((card) => card.id === five.kept_id);
};

/** Marks a card as spoken for, which keeps it out of packs: a house day's number, or this for a guest's. */
const GUESTS = -1;

// ── Filling a day ───────────────────────────────────────────────────────────

/** The five for a day that is about to open, if somebody has one ready. */
export function nextFive(ctx: Context, day: string): { cards: Planned[]; kept: number; host: Host } | null {
  const { db } = ctx;
  const guest = db.get<FiveRow>('SELECT * FROM fives WHERE day = ?', day);
  const five = guest && isReady(guest)
    ? guest
    : db.get<FiveRow>('SELECT * FROM fives WHERE house IS NOT NULL AND opened IS NULL ORDER BY house LIMIT 1');
  if (!five) return null;
  db.run('UPDATE fives SET opened = ? WHERE id = ?', day, five.id);
  const { name, about, hint, url } = five;
  return {
    cards: plannedIn(five),
    kept: five.kept_id!,
    host: five.house === null ? { kind: 'guest', name, about, hint, url } : { kind: 'house', name: '', about: '', hint, url: null },
  };
}

/** A five from the house, as it comes in data/house.ndjson. */
export interface HouseFive {
  number: number;
  hint: string;
  kept: number;
  cards: (NewCard & Omit<Planned, 'id'>)[];
}

/** Put the house's fives on the shelf. Ones that haven't been played yet are brought up to date. */
export function loadHouse(ctx: Context, fives: readonly HouseFive[]): void {
  const { db } = ctx;
  transaction(db, () => {
    for (const { number, hint, kept, cards } of fives) {
      addCards(ctx, cards.map((card) => ({ ...card, launch: number })));
      for (const card of cards) db.run('UPDATE cards SET launch = ? WHERE id = ? AND launch = 0', number, card.id);
      db.run(
        `INSERT INTO fives (house, hint, cards, kept_id, made_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (house) DO UPDATE SET hint = excluded.hint, cards = excluded.cards, kept_id = excluded.kept_id WHERE opened IS NULL`,
        number, hint, JSON.stringify(cards.map(({ id, kind, story, alt, source }): Planned => ({ id, kind, story, alt, source }))), kept, ctx.now(),
      );
    }
  });
}

// ── The operator's calendar ─────────────────────────────────────────────────

const CALENDAR = 28;

export function bookings(ctx: Context): Booking[] {
  const today = dayOf(ctx.now());
  let { house } = ctx.db.get<{ house: number }>('SELECT COUNT(*) AS house FROM fives WHERE house IS NOT NULL AND opened IS NULL')!;
  return Array.from({ length: CALENDAR }, (_, index) => {
    const day = addDays(today, index + 1);
    const five = ctx.db.get<FiveRow>('SELECT * FROM fives WHERE day = ?', day);
    const ready = five !== undefined && isReady(five);
    const plan = ready ? 'guest' : house-- > 0 ? 'house' : 'crowd';
    const cards = five ? plannedIn(five) : [];
    return {
      day,
      guest: five ? { name: five.name, token: five.token!, pictures: cards.length, stories: cards.filter((card) => card.story).length, ready } : null,
      plan,
    };
  });
}

/** Give a day to somebody. What comes back is their link's secret. */
export function book(ctx: Context, day: string, name: string): string {
  const today = dayOf(ctx.now());
  if (day <= today || day > addDays(today, CALENDAR)) throw new GameError(400, 'day', 'Pick a day in the next four weeks, from tomorrow on.');
  if (ctx.db.get('SELECT 1 FROM fives WHERE day = ?', day)) throw new GameError(409, 'taken', 'Somebody has that day already.');
  const token = randomId(24);
  ctx.db.run('INSERT INTO fives (day, token, name, made_at) VALUES (?, ?, ?, ?)', day, token, name, ctx.now());
  return token;
}

/** Take a day back. Its pictures are free again. */
export function unbook(ctx: Context, day: string): void {
  transaction(ctx.db, () => {
    const five = ctx.db.get<FiveRow>('SELECT * FROM fives WHERE day = ? AND opened IS NULL', day);
    if (!five) return;
    setAside(ctx, plannedIn(five).map((card) => card.id), false);
    ctx.db.run('DELETE FROM fives WHERE id = ?', five.id);
  });
}

function setAside(ctx: Context, ids: readonly number[], aside: boolean): void {
  const [from, to] = aside ? [0, GUESTS] : [GUESTS, 0];
  ctx.db.run('UPDATE cards SET launch = ? WHERE launch = ? AND id IN (SELECT value FROM json_each(?))', to, from, JSON.stringify(ids));
}

// ── The host's desk ─────────────────────────────────────────────────────────

function fiveBehind(ctx: Context, token: string): FiveRow & { day: string } {
  const five = ctx.db.get<FiveRow>('SELECT * FROM fives WHERE token = ?', token);
  if (!five?.day) throw new GameError(404, 'host', 'This link doesn’t lead to a day. Part of it may be missing, or the day went to somebody else.');
  return { ...five, day: five.day };
}

export function hostDesk(ctx: Context, token: string): HostDesk {
  const five = fiveBehind(ctx, token);
  const today = dayOf(ctx.now());
  const planned = plannedIn(five);
  const cards = new Map(loadCards(ctx, planned.map((card) => card.id)).map((card) => [card.id, card]));
  const picks = planned.flatMap(({ id, ...note }) => {
    const card = cards.get(id);
    return card && card.state !== 'pulled' ? [{ card: toCard(ctx, card), ...note }] : [];
  });
  const played = five.opened !== null;
  const result = played
    ? ctx.db.get<{ plays: number; guessed: number; right: number }>(
        `SELECT (SELECT COUNT(*) FROM packs WHERE day = ?1 AND kept_id IS NOT NULL) AS plays,
                COUNT(*) AS guessed, COALESCE(SUM(card_id = ?2), 0) AS right
         FROM guesses WHERE round = ?1 AND about = 'host' AND card_id IS NOT NULL`, five.day, five.kept_id,
      )!
    : null;
  return {
    day: five.day,
    state: played ? (five.day === today ? 'today' : 'over') : five.day > today ? 'open' : 'missed',
    name: five.name,
    about: five.about,
    hint: five.hint,
    url: five.url ?? '',
    picks,
    kept: five.kept_id,
    ready: isReady(five) && picks.length === PACK_SIZE,
    result,
  };
}

/** Save whatever is on the desk. It doesn't have to be finished. */
export function saveDesk(ctx: Context, token: string, input: Record<string, unknown>): HostDesk {
  const five = changeable(ctx, token);
  const line = (key: keyof typeof HOST_LIMITS, from: Record<string, unknown> = input) => tidyLine(from[key], HOST_LIMITS[key]) ?? '';
  const url = line('url');
  if (url && !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) throw new GameError(400, 'url', 'That doesn’t look like a web address. It should start with https://');

  const picks = (Array.isArray(input.picks) ? input.picks : []).slice(0, PACK_SIZE).map((entry: unknown): Planned => {
    const pick = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    if (!Number.isInteger(pick.id) || !isReaction(pick.kind)) throw new GameError(400, 'picks', 'One of those pictures has gone missing. Reload the page and try again.');
    return { id: pick.id as number, kind: pick.kind, story: line('story', pick), alt: line('alt', pick) };
  });
  if (new Set(picks.map((pick) => pick.kind)).size < picks.length || new Set(picks.map((pick) => pick.id)).size < picks.length) {
    throw new GameError(400, 'picks', `One picture of each kind: ${REACTIONS.map((kind) => kind.name.toLowerCase()).join(', ')}.`);
  }
  for (const { id } of picks) usable(ctx, five, id);
  const before = plannedIn(five).map((card) => card.id);
  const kept = picks.some((pick) => pick.id === input.kept) ? (input.kept as number) : null;

  transaction(ctx.db, () => {
    setAside(ctx, before.filter((id) => !picks.some((pick) => pick.id === id)), false);
    setAside(ctx, picks.map((pick) => pick.id), true);
    ctx.db.run(
      'UPDATE fives SET name = ?, about = ?, hint = ?, url = ?, cards = ?, kept_id = ? WHERE id = ?',
      line('name'), line('about'), line('hint'), url || null, JSON.stringify(picks), kept, five.id,
    );
  });
  return hostDesk(ctx, token);
}

function changeable(ctx: Context, token: string): FiveRow & { day: string } {
  const five = fiveBehind(ctx, token);
  if (five.opened !== null || five.day <= dayOf(ctx.now())) throw new GameError(409, 'closed', 'Your day has begun, so nothing can change any more.');
  return five;
}

/** A picture can be in one five only, or somebody would know the answer already. */
function usable(ctx: Context, five: FiveRow, id: number): CardWithFinder {
  const card = loadCards(ctx, [id])[0];
  if (!card) throw new GameError(404, 'card', 'One of those pictures has gone missing. Try adding it again.');
  if (card.state === 'pulled') throw new GameError(409, 'pulled', 'That picture was taken out of the game, so it can’t be used.');
  const taken = ctx.db.get(
    `SELECT 1 FROM fives, json_each(fives.cards) c WHERE fives.id != ?1 AND json_extract(c.value, '$.id') = ?2
     UNION SELECT 1 FROM dailies, json_each(dailies.cards) c WHERE c.value = ?2`, five.id, id,
  );
  if (taken) throw new GameError(409, 'taken', 'That picture belongs to another day already. Try a different one.');
  return card;
}

/** Put a picture from Commons within a host's reach. It joins the game, but no pack gets it. */
export function bringIn(ctx: Context, token: string, card: NewCard): Card {
  const five = changeable(ctx, token);
  addCards(ctx, [{ ...card, launch: GUESTS }]);
  return toCard(ctx, usable(ctx, five, card.id));
}

/** Pictures of one kind that players have dug up, for a host who is a few short. One person's word will do, because the host has a look too. */
export function shelf(ctx: Context, token: string, kind: Reaction): Card[] {
  changeable(ctx, token);
  return ctx.db
    .all<CardWithFinder>(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
       WHERE c.suit = ? AND c.tier >= ? AND c.launch = 0 AND (c.state = 'final' OR (c.state = 'pool' AND c.held_by IS NULL))
       ORDER BY c.tier DESC, c.tier_at DESC LIMIT 12`, kind, TIER.uncommon,
    )
    .map((row) => toCard(ctx, row));
}
