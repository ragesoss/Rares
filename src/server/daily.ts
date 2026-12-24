/**
 * The Daily Five: one pack a day, the same for everyone. It is where Legendary cards go to be
 * judged by the whole crowd at once, and the only way to become Mythic.
 */
import {
  type Choice,
  DAILY_WIN_POINTS,
  MIN_DAILY_PLAYS,
  PACK_SIZE,
  type Reaction,
  TIER,
  addDays,
  dayOf,
  dayStart,
  replay,
} from '../shared/rules.ts';
import type { CrownedDay, DailyResult, DailyState } from '../shared/types.ts';
import { loadCards, parseIds, toBlind, toCard } from './cards.ts';
import { type Context, GameError, randomId } from './context.ts';
import { type CardRow, type CardState, type PackRow, type PlayerRow, transaction } from './db.ts';
import { climb, isRepeat, keep, recordDuels } from './packs.ts';
import { award, liveStreak, tidy } from './players.ts';

interface DailyRow {
  day: string;
  cards: string;
  was: string;
  closed: number;
  winner_id: number | null;
  plays: number;
  share: number | null;
}

/** Close finished days and make sure today has a pack. Safe to call as often as you like. */
export function rollOver(ctx: Context): DailyRow | null {
  const today = dayOf(ctx.now());
  const existing = ctx.db.get<DailyRow>('SELECT * FROM dailies WHERE day = ?', today);
  if (existing) return existing;
  return transaction(ctx.db, () => {
    for (const row of ctx.db.all<DailyRow>('SELECT * FROM dailies WHERE closed = 0 AND day < ? ORDER BY day', today)) {
      close(ctx, row);
    }
    tidy(ctx);
    return open(ctx, today);
  });
}

type Candidate = Pick<CardRow, 'id' | 'theme' | 'author' | 'state'>;

/** Fill a set up to five, keeping the cards as different from each other as possible. */
function fill(ctx: Context, chosen: Candidate[]): Candidate[] {
  const { db } = ctx;
  const add = (rows: Candidate[]) => {
    // First pass keeps the five as different as possible, second fills any gaps.
    for (const strict of [true, false]) {
      for (const row of rows) {
        if (chosen.length === PACK_SIZE) return;
        if (chosen.some((other) => other.id === row.id || other.author === row.author)) continue;
        if (strict && chosen.some((other) => other.theme === row.theme)) continue;
        chosen.push(row);
      }
    }
  };
  const columns = 'id, theme, author, state';
  // Legendaries first, longest-waiting first. A young game hasn't made five yet, so a hand-picked
  // set carries the first days, then the best cards still climbing, then anything unseen.
  add(db.all(`SELECT ${columns} FROM cards WHERE state = 'final' ORDER BY tier_at LIMIT 40`));
  const waiting = `FROM cards WHERE launch > 0 AND state = 'pool' AND tier = 0`;
  for (const { launch } of db.all<{ launch: number }>(`SELECT DISTINCT launch ${waiting} ORDER BY launch LIMIT 3`)) {
    add(db.all(`SELECT ${columns} ${waiting} AND launch = ?`, launch));
  }
  for (const floor of [TIER.rare, TIER.uncommon, TIER.common]) {
    if (chosen.length === PACK_SIZE) break;
    add(db.all(
      `SELECT ${columns} FROM cards WHERE state = 'pool' AND held_by IS NULL AND tier >= ? AND (tier > 0 OR theme != 'wild')
       ORDER BY tier DESC, (id * ?) % 1000003 LIMIT 60`,
      floor, 1 + Math.floor(ctx.random() * 999_983),
    ));
  }
  return chosen;
}

function open(ctx: Context, day: string): DailyRow | null {
  const { db } = ctx;
  const chosen = fill(ctx, []);
  if (chosen.length < PACK_SIZE) return null;
  const was = Object.fromEntries(chosen.map((card) => [card.id, card.state]));
  db.run('INSERT INTO dailies (day, cards, was) VALUES (?, ?, ?)', day, JSON.stringify(chosen.map((card) => card.id)), JSON.stringify(was));
  for (const card of chosen) db.run(`UPDATE cards SET state = 'daily' WHERE id = ?`, card.id);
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
    const others = loadCards(ctx, ids.filter((id) => id !== cardId));
    const substitute = fill(ctx, [...others])[others.length];
    // With nothing left to put in, the day has no pack: dailyState won't show one with a pulled picture.
    if (substitute) {
      db.run(
        'UPDATE dailies SET cards = ?, was = ? WHERE day = ?',
        JSON.stringify(ids.map((id) => (id === cardId ? substitute.id : id))), JSON.stringify({ ...was, [substitute.id]: substitute.state }), row.day,
      );
      db.run(`UPDATE cards SET state = 'daily' WHERE id = ?`, substitute.id);
    }
    return before ?? null;
  });
}

/** Votes for a card by the person who found it are recorded but never decide anything. */
const FAIR = `p.counted = 1 AND p.player_id != COALESCE((SELECT finder_id FROM cards WHERE id = p.kept_id), '')`;

/** Count the votes for these cards. Any for a picture that has since been pulled went nowhere. */
function tally(ctx: Context, day: string, cards: readonly CardRow[]): { plays: number; keeps: Map<number, number> } {
  const rows = ctx.db.all<{ kept_id: number; keeps: number }>(
    `SELECT p.kept_id, COUNT(*) AS keeps FROM packs p
     WHERE p.day = ? AND p.kept_id IN (SELECT value FROM json_each(?)) AND ${FAIR} GROUP BY p.kept_id`,
    day, JSON.stringify(cards.map((card) => card.id)),
  );
  const keeps = new Map(rows.map((entry) => [entry.kept_id, entry.keeps]));
  return { plays: rows.reduce((sum, entry) => sum + entry.keeps, 0), keeps };
}

function close(ctx: Context, row: DailyRow): void {
  const { db } = ctx;
  const was = JSON.parse(row.was) as Record<string, CardState>;
  const standing = loadCards(ctx, parseIds(row.cards)).filter((card) => card.state === 'daily');
  const { plays, keeps } = tally(ctx, row.day, standing);
  const wins = (id: number) =>
    db.get<{ wins: number }>('SELECT COUNT(*) AS wins FROM duels WHERE day = ? AND winner = ? AND counted = 1', row.day, id)!.wins;
  const winner =
    plays >= MIN_DAILY_PLAYS
      ? standing.toSorted((a, b) => (keeps.get(b.id) ?? 0) - (keeps.get(a.id) ?? 0) || wins(b.id) - wins(a.id) || a.id - b.id)[0]
      : undefined;

  for (const card of standing) {
    // With a winner, the other four have had their final. Without one, nobody has.
    const state = winner ? 'out' : (was[card.id] ?? 'pool');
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

export function dailyState(ctx: Context, player: PlayerRow): DailyState {
  const row = rollOver(ctx);
  const day = dayOf(ctx.now());
  const played = row !== null && playOf(ctx, player.id, day) !== undefined;
  const cards = row ? loadCards(ctx, parseIds(row.cards)).filter((card) => card.state !== 'pulled') : [];
  return {
    day,
    closesAt: dayStart(addDays(day, 1)),
    pack:
      cards.length === PACK_SIZE && !played
        ? { id: `daily-${day}`, theme: 'wild', cards: cards.map((card) => toBlind(ctx, card)) }
        : null,
    result: played ? dailyResult(ctx, player, day) : null,
    yesterday: crowned(ctx, 1)[0] ?? null,
  };
}

const playOf = (ctx: Context, playerId: string, day: string) =>
  ctx.db.get<PackRow>('SELECT * FROM packs WHERE day = ? AND player_id = ?', day, playerId);

export interface DailyPlay {
  choices: Choice[];
  ms: number[];
  reaction: Reaction;
  /** The five as the player saw them, in case one was replaced in the meantime. */
  cards?: number[];
}

export function playDaily(ctx: Context, player: PlayerRow, day: string, play: DailyPlay): DailyResult {
  return transaction(ctx.db, () => {
    const row = rollOver(ctx);
    const before = playOf(ctx, player.id, day);
    if (before && isRepeat(ctx, before, play)) return dailyResult(ctx, player, day);
    if (!row || day !== row.day) throw new GameError(409, 'closed', 'That Daily Five has closed. Today has a new one.');
    if (before) throw new GameError(409, 'played', 'You already played today.');
    const ids = parseIds(row.cards);
    if (play.cards && play.cards.join() !== ids.join()) {
      throw new GameError(409, 'changed', 'One of those pictures was just pulled from play, so today’s five has changed. Have another go.');
    }
    const { duels, kept } = replay(ids, play.choices);
    const packId = randomId(16);
    const now = ctx.now();
    ctx.db.run(
      `INSERT INTO packs (id, player_id, day, theme, tier, cards, dealt_at, played_at, kept_id, reaction, ms)
       VALUES (?, ?, ?, 'wild', ?, ?, ?, ?, ?, ?, ?)`,
      packId, player.id, day, TIER.legendary, row.cards, now, now, kept, play.reaction, play.ms.reduce((sum, ms) => sum + ms, 0),
    );
    recordDuels(ctx, player, { id: packId, day }, duels, play.ms, true);
    // A basis of Mythic means the win pays the flat daily bonus, not the climb.
    keep(ctx, player, loadCards(ctx, [kept])[0]!, play.reaction, TIER.mythic, day);
    const streak = player.last_daily === addDays(day, -1) ? player.streak + 1 : 1;
    ctx.db.run('UPDATE players SET last_daily = ?, streak = ? WHERE id = ?', day, streak, player.id);
    return dailyResult(ctx, { ...player, last_daily: day, streak }, day);
  });
}

/** How a day went. Cards stay blind to anyone who hasn't played it yet, unless it is over. */
export function dailyResult(ctx: Context, player: PlayerRow | null, day: string): DailyResult {
  const row = ctx.db.get<DailyRow>('SELECT * FROM dailies WHERE day = ?', day);
  if (!row) throw new GameError(404, 'day', 'There was no Daily Five on that day.');
  const mine = player ? playOf(ctx, player.id, day) : undefined;
  if (!mine && !row.closed) throw new GameError(403, 'unplayed', 'Play today’s Daily Five to see how it is going.');

  const cards = loadCards(ctx, parseIds(row.cards)).filter((card) => card.state !== 'pulled');
  const { plays, keeps } = tally(ctx, day, cards);
  const agreement = (winner: number, loser: number): number | null => {
    const votes = ctx.db.all<{ winner: number; votes: number }>(
      `SELECT winner, COUNT(*) AS votes FROM duels
       WHERE day = ? AND counted = 1 AND player_id != ? AND ((champion = ? AND challenger = ?) OR (champion = ? AND challenger = ?))
       GROUP BY winner`,
      day, player?.id ?? '', winner, loser, loser, winner,
    );
    const total = votes.reduce((sum, vote) => sum + vote.votes, 0);
    return total === 0 ? null : (votes.find((vote) => vote.winner === winner)?.votes ?? 0) / total;
  };
  const duels = mine
    ? ctx.db.all<{ champion: number; challenger: number; winner: number }>(
        'SELECT champion, challenger, winner FROM duels WHERE pack_id = ? ORDER BY round', mine.id,
      )
    : [];
  return {
    day,
    closed: row.closed === 1,
    plays,
    cards: cards.map((card) => ({
      card: toCard(ctx, card),
      keeps: keeps.get(card.id) ?? 0,
      share: plays === 0 ? 0 : (keeps.get(card.id) ?? 0) / plays,
    })),
    winner: row.winner_id,
    mine: mine
      ? {
          kept: mine.kept_id!,
          reaction: mine.reaction as Reaction | null,
          duels: duels.map((duel) => {
            const loser = duel.winner === duel.champion ? duel.challenger : duel.champion;
            return { winner: duel.winner, loser, agree: agreement(duel.winner, loser) };
          }),
        }
      : null,
    streak: player ? liveStreak(ctx, player) : 0,
  };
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
