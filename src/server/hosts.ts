/**
 * Fives that somebody puts together. A guest gets a day and a private link to a desk of their own. The
 * house keeps some in reserve, for the days that nobody hosts.
 */
import { HOST_LIMITS, PACK_SIZE, REACTIONS, type Reaction, TIER, addDays, addressOf, dayOf, isReaction, tidyLine, tidyText } from '../shared/rules.ts';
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
const isFinished = (five: FiveRow): boolean => {
  const cards = plannedIn(five);
  return five.name !== '' && cards.length === PACK_SIZE && cards.some((card) => card.id === five.kept_id);
};
/** Any other picture can be replaced. Without the one its host kept, there is nobody to guess. */
const isStanding = (ctx: Context, five: FiveRow): boolean =>
  ctx.db.get(`SELECT 1 FROM cards WHERE id = ? AND state != 'pulled'`, five.kept_id) !== undefined;

/** Marks a card as spoken for, which keeps it out of packs: a house day's number, or this for a guest's. */
const GUESTS = -1;

// ── Filling a day ───────────────────────────────────────────────────────────

/** What the house still has in reserve, next one first. */
const inReserve = (ctx: Context): FiveRow[] =>
  ctx.db.all<FiveRow>(
    `SELECT * FROM fives WHERE house IS NOT NULL AND opened IS NULL AND kept_id IN (SELECT id FROM cards WHERE state != 'pulled') ORDER BY house`,
  );
export const houseDays = (ctx: Context): number => inReserve(ctx).length;

/** A five that a day can open with. */
export interface HostedFive {
  id: number;
  cards: Planned[];
  kept: number;
  host: Host;
}

/** What there is for a day that is about to open, in this order: the guest's five, if it's ready, and the ones the house has in reserve. */
export function nextFives(ctx: Context, day: string): HostedFive[] {
  const guest = ctx.db.get<FiveRow>('SELECT * FROM fives WHERE day = ?', day);
  return [...(guest && isFinished(guest) && isStanding(ctx, guest) ? [guest] : []), ...inReserve(ctx)].map((five) => {
    const { name, about, hint, url } = five;
    return { id: five.id, cards: plannedIn(five), kept: five.kept_id!, host: { kind: five.house === null ? 'guest' : 'house', name, about, hint, url } };
  });
}

/** It has been played, so it won't be again. */
export const markOpened = (ctx: Context, id: number, day: string): void => void ctx.db.run('UPDATE fives SET opened = ? WHERE id = ?', day, id);

/**
 * Pictures wait for a day only as long as there's a day to wait for. Once it's over, or its host never got around
 * to finishing, or didn't use them after all, they go into packs like any other.
 */
export const freeUp = (ctx: Context, today: string): void =>
  void ctx.db.run(
    `UPDATE cards SET launch = 0 WHERE launch != 0 AND state != 'daily' AND id NOT IN (
       SELECT json_extract(c.value, '$.id') FROM fives, json_each(fives.cards) c
       WHERE fives.opened IS NULL AND (fives.house IS NOT NULL OR fives.day >= ?))`, today,
  );

/** A five from the house, as it comes in data/house.ndjson. */
export interface HouseFive {
  number: number;
  hint: string;
  kept: number;
  cards: (NewCard & Omit<Planned, 'id'>)[];
}

/** Put the house's fives on the shelf, and bring those that are there already up to date. Once one has been played, it stays as it was. */
export function loadHouse(ctx: Context, fives: readonly HouseFive[]): void {
  const { db } = ctx;
  transaction(db, () => {
    for (const { number, hint, kept, cards } of fives) {
      if (db.get('SELECT 1 FROM fives WHERE house = ? AND opened IS NOT NULL', number)) continue;
      addCards(ctx, cards.map((card) => ({ ...card, launch: number })));
      for (const card of cards) db.run('UPDATE cards SET launch = ? WHERE id = ? AND launch = 0', number, card.id);
      db.run(
        `INSERT INTO fives (house, hint, cards, kept_id, made_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (house) DO UPDATE SET hint = excluded.hint, cards = excluded.cards, kept_id = excluded.kept_id`,
        number, hint, JSON.stringify(cards.map(({ id, kind, story, alt, source }): Planned => ({ id, kind, story, alt, source }))), kept, ctx.now(),
      );
    }
  });
}

// ── The operator's calendar ─────────────────────────────────────────────────

const CALENDAR = 28;

export function bookings(ctx: Context): Booking[] {
  const today = dayOf(ctx.now());
  let house = houseDays(ctx);
  return Array.from({ length: CALENDAR }, (_, index) => {
    const day = addDays(today, index + 1);
    const five = ctx.db.get<FiveRow>('SELECT * FROM fives WHERE day = ?', day);
    const theirs = five !== undefined && isFinished(five) && isStanding(ctx, five);
    const cards = five ? stillIn(ctx, plannedIn(five)) : [];
    return {
      day,
      guest: five ? { name: five.name, token: five.token!, pictures: cards.length, stories: cards.filter((card) => card.story).length, ready: theirs && cards.length === PACK_SIZE } : null,
      plan: theirs ? 'guest' : house-- > 0 ? 'house' : 'crowd',
    };
  });
}

/** Those that haven't been pulled in the meantime. */
function stillIn(ctx: Context, planned: readonly Planned[]): Planned[] {
  const cards = new Set(loadCards(ctx, planned.map((card) => card.id)).filter((card) => card.state !== 'pulled').map((card) => card.id));
  return planned.filter((card) => cards.has(card.id));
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
  const kept = picks.some((pick) => pick.card.id === five.kept_id) ? five.kept_id : null;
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
    kept,
    ready: isFinished(five) && picks.length === PACK_SIZE,
    result,
  };
}

/** Save whatever is on the desk. It doesn't have to be finished. */
export function saveDesk(ctx: Context, token: string, input: Record<string, unknown>): HostDesk {
  const five = changeable(ctx, token);
  const line = (key: keyof typeof HOST_LIMITS, from: Record<string, unknown> = input) => tidyLine(from[key], HOST_LIMITS[key]) ?? '';
  const typed = line('url');
  const url = typed && addressOf(typed);
  if (url === null) throw new GameError(400, 'url', 'That doesn’t look like a web address.');

  const picks = (Array.isArray(input.picks) ? input.picks : []).slice(0, PACK_SIZE).map((entry: unknown): Planned => {
    const pick = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    if (!Number.isInteger(pick.id) || !isReaction(pick.kind)) throw new GameError(400, 'picks', 'One of those pictures has gone missing. Reload the page and try again.');
    return { id: pick.id as number, kind: pick.kind, story: tidyText(pick.story, HOST_LIMITS.story) ?? '', alt: line('alt', pick) };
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

/** A picture can be in one five only, or somebody would know the answer already. These have had their day, or have one coming. */
const TAKEN = `SELECT json_extract(c.value, '$.id') FROM fives, json_each(fives.cards) c WHERE fives.id != ?1
  UNION SELECT c.value FROM dailies, json_each(dailies.cards) c`;

function usable(ctx: Context, five: FiveRow, id: number): CardWithFinder {
  const card = loadCards(ctx, [id])[0];
  if (!card) throw new GameError(404, 'card', 'One of those pictures has gone missing. Try adding it again.');
  if (card.state === 'pulled') throw new GameError(409, 'pulled', `“${card.name}” was taken out of the game. Choose a different picture.`);
  if (ctx.db.get(`SELECT 1 WHERE ?2 IN (${TAKEN})`, five.id, id)) throw new GameError(409, 'taken', `“${card.name}” belongs to another day already. Choose a different picture.`);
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
  const five = changeable(ctx, token);
  return ctx.db
    .all<CardWithFinder>(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM}
       WHERE c.suit = ?2 AND c.tier >= ?3 AND c.launch = 0 AND (c.state = 'final' OR (c.state = 'pool' AND c.held_by IS NULL))
         AND c.id NOT IN (${TAKEN})
       ORDER BY c.tier DESC, c.tier_at DESC LIMIT 12`, five.id, kind, TIER.uncommon,
    )
    .map((row) => toCard(ctx, row));
}
