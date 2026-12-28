/**
 * Today's five: one picture of each kind, the same five for everyone. Usually somebody hosts, which
 * means they picked the pictures, kept one of them, and have something to say about each. This file
 * opens days, closes them and crowns their favourites. Playing them happens in rounds.ts.
 */
import { DAILY_WIN_POINTS, MIN_DAILY_PLAYS, PACK_SIZE, REACTIONS, type Reaction, TIER, addDays, dayOf, dayStart } from '../shared/rules.ts';
import type { CrownedDay, Host } from '../shared/types.ts';
import { loadCards, parseIds, toCard } from './cards.ts';
import { type Context, shuffled } from './context.ts';
import { type CardRow, type CardState, type DailyRow, transaction } from './db.ts';
import { type HostedFive, freeUp, markOpened, nextFives } from './hosts.ts';
import { climb } from './packs.ts';
import { award, tidy } from './players.ts';

/** What there is to say about one of a day's pictures. */
export interface Note {
  kind: Reaction | null;
  story: string;
  alt: string;
  /** Where to read more, and to check the story. */
  source?: string;
}

/** Nobody hosts: it's everyone's favourite you're after. */
export const CROWD: Host = { kind: 'crowd', name: '', about: '', hint: '', url: null };

/** In SQL: did this happen before that day was over? A day ends 32 hours after the midnight it is named for. */
export const ON_THE_DAY = (at: string, day: string): string => `${at} < (unixepoch(${day}) + 115200) * 1000`;

export const hostOf = (row: DailyRow): Host => (row.host ? (JSON.parse(row.host) as Host) : CROWD);
export const notesOf = (row: DailyRow): Record<string, Note> => JSON.parse(row.notes) as Record<string, Note>;

/** Close finished days and make sure today has its five. Safe to call as often as you like. */
export function rollOver(ctx: Context): DailyRow | null {
  const today = dayOf(ctx.now());
  const existing = ctx.db.get<DailyRow>('SELECT * FROM dailies WHERE day = ?', today);
  if (existing) return existing;
  return transaction(ctx.db, () => {
    for (const row of ctx.db.all<DailyRow>('SELECT * FROM dailies WHERE closed = 0 AND day < ? ORDER BY day', today)) {
      close(ctx, row);
    }
    tidy(ctx);
    freeUp(ctx, today);
    return open(ctx, today);
  });
}

/** Days count from the first one ever, so people in different time zones can talk about the same one. */
export const numberOf = (ctx: Context, day: string): number =>
  ctx.db.get<{ number: number }>('SELECT COUNT(*) AS number FROM dailies WHERE day <= ?', day)!.number;

// ── Opening ─────────────────────────────────────────────────────────────────

type Candidate = Pick<CardRow, 'id' | 'author' | 'state' | 'suit'>;

/**
 * When hardly anybody played, a day's pictures get another go. But not before people have forgotten them,
 * or a site with few players would show the same five day after day.
 */
const REST_DAYS = 60;

/**
 * The best picture for an empty place, by somebody who isn't in the five already. It's a new one, unless
 * any kind will do and there is nothing else.
 */
function bestFor(ctx: Context, kind: Reaction | null, chosen: readonly Candidate[]): Candidate | undefined {
  // Legendaries first, longest-waiting first, then the best cards still climbing, then anything unseen.
  return ctx.db.get<Candidate>(
    `WITH lately AS (SELECT c.value AS id FROM dailies d, json_each(d.cards) c WHERE d.day > ?5)
     SELECT id, author, state, suit FROM cards
     WHERE launch = 0 AND (state = 'final' OR (state = 'pool' AND held_by IS NULL AND (tier > 0 OR theme != 'wild')))
       AND (?1 IS NULL OR (suit = ?1 AND id NOT IN (SELECT id FROM lately)))
       AND id NOT IN (SELECT value FROM json_each(?2)) AND author NOT IN (SELECT value FROM json_each(?3))
     ORDER BY id IN (SELECT id FROM lately), state = 'final' DESC, tier DESC, CASE state WHEN 'final' THEN tier_at ELSE (id * ?4) % 1000003 END LIMIT 1`,
    kind, JSON.stringify(chosen.map((card) => card.id)), JSON.stringify(chosen.map((card) => card.author)),
    1 + Math.floor(ctx.random() * 999_983), addDays(dayOf(ctx.now()), -REST_DAYS),
  );
}

type Place = Note & { id: number | null };

/** What goes where: the picture that was meant for a place, or else the best there is. Null when that doesn't make five. */
function fill(ctx: Context, places: readonly Place[]): Candidate[] | null {
  const known = new Map(loadCards(ctx, places.flatMap((place) => place.id ?? [])).filter((card) => card.state !== 'pulled').map((card) => [card.id, card]));
  const chosen = places.map((place): Candidate | undefined => (place.id === null ? undefined : known.get(place.id)));
  const missing = places.map((_, index) => index).filter((index) => !chosen[index]);
  // Each kind gets its pick first. Only then does anything go wherever there's still a gap.
  for (const strict of [true, false]) {
    for (const index of missing) chosen[index] ??= bestFor(ctx, strict ? places[index]!.kind : null, chosen.filter((card) => card !== undefined));
  }
  const cards = chosen.filter((card) => card !== undefined);
  return cards.length === PACK_SIZE ? cards : null;
}

/** The day's guest first, then the house, and then whatever players have dug up: a place for each kind. */
function open(ctx: Context, day: string): DailyRow | null {
  for (const five of [...nextFives(ctx, day), null]) {
    const places = five?.cards ?? shuffled(REACTIONS, ctx.random).map(({ id }) => ({ id: null, kind: id, story: '', alt: '' }));
    const cards = fill(ctx, places);
    if (cards) return begin(ctx, day, five, places, cards);
  }
  return null;
}

function begin(ctx: Context, day: string, five: HostedFive | null, places: readonly Place[], cards: readonly Candidate[]): DailyRow {
  const { db } = ctx;
  if (five) markOpened(ctx, five.id, day);
  const notes = cards.map((card, index): [number, Note] => {
    const { id, ...note } = places[index]!;
    if (card.id === id) return [id, note];
    return [card.id, { kind: (card.suit as Reaction | null) ?? null, story: '', alt: '' }];
  });
  db.run(
    'INSERT INTO dailies (day, cards, was, host, kept_id, notes) VALUES (?, ?, ?, ?, ?, ?)',
    day, JSON.stringify(cards.map((card) => card.id)), JSON.stringify(Object.fromEntries(cards.map((card) => [card.id, card.state]))),
    JSON.stringify(five?.host ?? CROWD), five?.kept ?? null, JSON.stringify(Object.fromEntries(notes)),
  );
  for (const card of cards) db.run(`UPDATE cards SET state = 'daily', held_by = NULL WHERE id = ?`, card.id);
  return db.get<DailyRow>('SELECT * FROM dailies WHERE day = ?', day)!;
}

/**
 * A picture is being pulled from play. If it is in today's five, another takes its place, and votes for
 * the other four stand. Returns what the card was before today picked it, or null if today didn't.
 */
export function leaveDaily(ctx: Context, cardId: number): CardState | null {
  const { db } = ctx;
  const row = rollOver(ctx);
  const ids = row ? parseIds(row.cards) : [];
  if (!row || !ids.includes(cardId)) return null;
  return transaction(db, () => {
    const { [cardId]: before, ...was } = JSON.parse(row.was) as Record<string, CardState>;
    const { [cardId]: note, ...notes } = notesOf(row);
    const others = loadCards(ctx, ids.filter((id) => id !== cardId));
    const substitute = bestFor(ctx, note?.kind ?? null, others) ?? bestFor(ctx, null, others);
    if (substitute) {
      db.run(
        'UPDATE dailies SET cards = ?, was = ?, notes = ? WHERE day = ?',
        JSON.stringify(ids.map((id) => (id === cardId ? substitute.id : id))),
        JSON.stringify({ ...was, [substitute.id]: substitute.state }),
        JSON.stringify({ ...notes, [substitute.id]: { kind: substitute.suit, story: '', alt: '' } }), row.day,
      );
      db.run(`UPDATE cards SET state = 'daily' WHERE id = ?`, substitute.id);
    }
    // If it was the one the host kept, there is no guessing them any more.
    if (row.kept_id === cardId) db.run('UPDATE dailies SET host = ?, kept_id = NULL WHERE day = ?', JSON.stringify(CROWD), row.day);
    return before ?? null;
  });
}

// ── Closing ─────────────────────────────────────────────────────────────────

/**
 * Count the votes for these cards. Any for a picture that has since been pulled went nowhere, those of
 * people who only got to it after the day had ended come too late, and a vote for a card by the person
 * who found it is recorded but never decides anything. Some people can be left out, for somebody who
 * isn't supposed to know yet what they kept.
 */
export function tally(ctx: Context, day: string, cards: readonly CardRow[], without: readonly string[] = []): { plays: number; keeps: Map<number, number> } {
  const rows = ctx.db.all<{ kept_id: number; keeps: number }>(
    `SELECT p.kept_id, COUNT(*) AS keeps FROM packs p
     WHERE p.day = ? AND p.kept_id IN (SELECT value FROM json_each(?)) AND p.counted = 1 AND p.played_at < ?
       AND p.player_id != COALESCE((SELECT finder_id FROM cards WHERE id = p.kept_id), '')
       AND p.player_id NOT IN (SELECT value FROM json_each(?))
     GROUP BY p.kept_id`,
    day, JSON.stringify(cards.map((card) => card.id)), dayStart(addDays(day, 1)), JSON.stringify(without),
  );
  const keeps = new Map(rows.map((entry) => [entry.kept_id, entry.keeps]));
  return { plays: rows.reduce((sum, entry) => sum + entry.keeps, 0), keeps };
}

function close(ctx: Context, row: DailyRow): void {
  const { db } = ctx;
  const was = JSON.parse(row.was) as Record<string, CardState>;
  const standing = loadCards(ctx, parseIds(row.cards)).filter((card) => card.state === 'daily');
  const { plays, keeps } = tally(ctx, row.day, standing);
  // A tie goes to the one the host kept.
  const isHosts = (card: CardRow) => Number(card.id === row.kept_id);
  const winner =
    plays >= MIN_DAILY_PLAYS
      ? standing.toSorted((a, b) => (keeps.get(b.id) ?? 0) - (keeps.get(a.id) ?? 0) || isHosts(b) - isHosts(a) || a.id - b.id)[0]
      : undefined;

  for (const card of standing) {
    const before = was[card.id] ?? 'pool';
    // With a winner, the other four have had their final. Without one, nobody has. A Featured Picture or an
    // earlier winner that a host brought along goes back to being what it was.
    const state = winner && before !== 'control' && before !== 'crowned' ? 'out' : before;
    db.run('UPDATE cards SET state = ? WHERE id = ?', state, card.id);
  }
  if (winner) {
    climb(ctx, winner, TIER.mythic, null, row.day);
    const backers = db.all<{ player_id: string }>(
      'SELECT player_id FROM packs WHERE day = ? AND kept_id = ? AND counted = 1', row.day, winner.id,
    );
    for (const backer of backers) award(ctx, backer.player_id, 'daily', winner.id, TIER.mythic, DAILY_WIN_POINTS, false);
  }
  db.run(
    'UPDATE dailies SET closed = 1, winner_id = ?, plays = ?, share = ? WHERE day = ?',
    winner?.id ?? null, plays, winner ? (keeps.get(winner.id) ?? 0) / plays : null, row.day,
  );
}

/** Past winners, most recent first. */
export function crowned(ctx: Context, limit: number): CrownedDay[] {
  const rows = ctx.db.all<DailyRow>(
    'SELECT * FROM dailies WHERE winner_id IS NOT NULL ORDER BY day DESC LIMIT ?', limit,
  );
  const cards = new Map(loadCards(ctx, rows.map((row) => row.winner_id!)).map((card) => [card.id, card]));
  return rows.flatMap((row) => {
    const card = cards.get(row.winner_id!);
    return card && card.state !== 'pulled' ? [{ day: row.day, card: toCard(ctx, card), share: row.share ?? 0, plays: row.plays }] : [];
  });
}
