/**
 * Dealing and playing packs. This is the whole game: cards that get kept climb a tier and
 * go back into packs for people who have never seen them, and cards that don't, leave.
 */
import {
  KEEP_POINTS,
  MIN_PACK_MS,
  PACK_SIZE,
  type Choice,
  type Reaction,
  TABLE_SIZE,
  TIER,
  TOP_PACK_TIER,
  climbPoints,
  replay,
} from '../shared/rules.ts';
import { THEMES, type ThemeId } from '../shared/themes.ts';
import type { Outcome, Reveal, SealedPack } from '../shared/types.ts';
import { loadCards, parseIds, toBlind, toCard } from './cards.ts';
import { type Context, GameError, randomId, shuffled } from './context.ts';
import { type CardRow, type Db, type PackRow, type PlayerRow, transaction } from './db.ts';
import { award, playerById } from './players.ts';

/** How often a pack is drawn from cards that are already climbing, when there are enough of them. */
const CLIMBING_RATE = 0.45;
/** How often a Featured Picture is slipped into a pack as a benchmark. */
const CONTROL_RATE = 0.15;
/** Unopened packs lend their cards out after this long, so nothing gets stuck on an abandoned table. */
const LET_GO_AFTER = 30 * 60_000;
/** Much sooner for somebody who has never played, or a script loading the site in a loop could empty the box. */
const LET_GO_AFTER_NEWCOMER = 5 * 60_000;

type Candidate = Pick<CardRow, 'id' | 'author' | 'vein'>;

/** The packs in front of a player, topped up to three with different themes. */
export function dealTable(ctx: Context, player: PlayerRow, avoid: string[] = []): SealedPack[] {
  return transaction(ctx.db, () => {
    letGo(ctx);
    const packs = unopened(ctx, player).filter((pack) => {
      // Its cards may have been reported, or gone to someone else while it lay here.
      if (hold(ctx, pack).size === PACK_SIZE) return true;
      discard(ctx, pack.id);
      return false;
    });
    for (const pack of packs) ctx.db.run('UPDATE packs SET held_at = ? WHERE id = ?', ctx.now(), pack.id);
    const themes = new Set(packs.map((pack) => pack.theme));
    // A Wild pack is always on offer; the others rotate.
    const queue = shuffled(THEMES.filter((theme) => theme.id !== 'wild').map((theme) => theme.id), ctx.random);
    queue.sort((a, b) => Number(avoid.includes(a)) - Number(avoid.includes(b)));
    const wanted: ThemeId[] = themes.has('wild') ? queue : ['wild', ...queue];
    for (const theme of wanted) {
      if (packs.length >= TABLE_SIZE) break;
      if (themes.has(theme)) continue;
      const pack = deal(ctx, player, theme);
      if (pack) packs.push(pack);
    }
    return packs.map((pack) => sealed(ctx, pack));
  });
}

/** Clear the table and deal other themes. */
export function redeal(ctx: Context, player: PlayerRow): SealedPack[] {
  return transaction(ctx.db, () => {
    const old = unopened(ctx, player);
    for (const pack of old) discard(ctx, pack.id);
    return dealTable(ctx, player, old.map((pack) => pack.theme));
  });
}

const unopened = (ctx: Context, player: PlayerRow): PackRow[] =>
  ctx.db.all<PackRow>(
    'SELECT * FROM packs WHERE player_id = ? AND day IS NULL AND origin IS NULL AND played_at IS NULL ORDER BY rowid', player.id,
  );

export function sealed(ctx: Context, pack: PackRow): SealedPack {
  return {
    id: pack.id,
    theme: pack.theme as ThemeId,
    cards: loadCards(ctx, parseIds(pack.cards)).map((row) => toBlind(ctx, row)),
  };
}

function deal(ctx: Context, player: PlayerRow, theme: ThemeId): PackRow | null {
  // Nobody comes back after a dull first pack, so newcomers get cards other people have already kept.
  // Making a Legendary is something to look forward to, and better left to somebody who has played before.
  const newcomer = player.packs === 0;
  const climbing = newcomer || ctx.random() < CLIMBING_RATE ? findClimbing(ctx, player, theme, newcomer ? TIER.rare : TOP_PACK_TIER) : null;
  const tier = climbing?.tier ?? TIER.common;
  const cards = climbing?.cards ?? findFresh(ctx, player, theme);
  if (cards.length < PACK_SIZE) return null;

  const control = !newcomer && ctx.random() < CONTROL_RATE ? findControl(ctx, player, theme) : null;
  if (control !== null) cards[Math.floor(ctx.random() * PACK_SIZE)] = control;

  const pack: PackRow = {
    id: randomId(16),
    player_id: player.id,
    day: null,
    origin: null,
    theme,
    tier,
    cards: JSON.stringify(cards),
    control_id: control,
    dealt_at: ctx.now(),
    held_at: ctx.now(),
    played_at: null,
    kept_id: null,
    reaction: null,
    ms: null,
    counted: 1,
    outcome: null,
    guessed_at: null,
  };
  ctx.db.run(
    'INSERT INTO packs (id, player_id, theme, tier, cards, control_id, dealt_at, held_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    pack.id, pack.player_id, pack.theme, pack.tier, pack.cards, pack.control_id, pack.dealt_at, pack.held_at,
  );
  hold(ctx, pack);
  return pack;
}

/** Take hold of a pack's cards, again if they were lent out in the meantime. Returns the ones it has. */
function hold(ctx: Context, pack: PackRow): Set<number> {
  ctx.db.run(
    `UPDATE cards SET held_by = ? WHERE state = 'pool' AND tier = ? AND held_by IS NULL
     AND id IN (SELECT value FROM json_each(?))`,
    pack.id, pack.tier, pack.cards,
  );
  // Its player may have judged one of them elsewhere since: in a friend's pack, or on a device they have just linked.
  const judged = seen(ctx, pack);
  const cards = loadCards(ctx, parseIds(pack.cards)).filter((card) => !judged.has(card.id));
  return new Set(cards.filter((card) => card.held_by === pack.id || (card.id === pack.control_id && card.state === 'control')).map((card) => card.id));
}

const seen = (ctx: Context, pack: PackRow): Set<number> =>
  new Set(
    ctx.db
      .all<{ card_id: number }>(
        'SELECT card_id FROM seen WHERE player_id = ? AND card_id IN (SELECT value FROM json_each(?))', pack.player_id, pack.cards,
      )
      .map((row) => row.card_id),
  );

const UNSEEN = 'NOT EXISTS (SELECT 1 FROM seen s WHERE s.player_id = ? AND s.card_id = c.id)';

/** Five cards of the same tier that other people have kept and this player has never judged. */
function findClimbing(ctx: Context, player: PlayerRow, theme: ThemeId, highest: number): { tier: number; cards: number[] } | null {
  const ready: { tier: number; cards: Candidate[] }[] = [];
  for (let tier = highest; tier > TIER.common; tier--) {
    const cards = ctx.db.all<Candidate>(
      `SELECT c.id, c.author, c.vein FROM cards c
       WHERE c.state = 'pool' AND c.tier = ? AND c.held_by IS NULL AND c.launch = 0 AND (? = 'wild' OR c.theme = ?) AND ${UNSEEN}
       ORDER BY c.tier_at LIMIT 15`,
      tier, theme, theme, player.id,
    );
    if (cards.length >= PACK_SIZE) ready.push({ tier, cards });
  }
  if (ready.length === 0) return null;
  // Favour the rarest pack available: it is the most fun to open and the most useful to judge.
  const chosen = ready.find(() => ctx.random() < 0.6) ?? ready[ready.length - 1]!;
  return { tier: chosen.tier, cards: varied(shuffled(chosen.cards, ctx.random)) };
}

/** Five cards nobody has picked yet, from as many different places as possible. Those set aside for a day wait for it. */
function findFresh(ctx: Context, player: PlayerRow, theme: ThemeId): number[] {
  const draw = (from: ThemeId, count: number) =>
    ctx.db.all<Candidate>(
      `SELECT c.id, c.author, c.vein FROM cards c
       WHERE c.state = 'pool' AND c.tier = 0 AND c.held_by IS NULL AND c.launch = 0 AND c.theme = ? AND ${UNSEEN}
       ORDER BY (c.id * ?) % 1000003 LIMIT ?`,
      from, player.id, 1 + Math.floor(ctx.random() * 999_983), count,
    );
  if (theme !== 'wild') return varied(draw(theme, 40));
  // Wild packs are mostly a true random draw from Commons, with a couple of cards from richer veins.
  const others = shuffled(THEMES.filter((entry) => entry.id !== 'wild'), ctx.random).slice(0, 2);
  const guests = others.flatMap((entry) => draw(entry.id, 1));
  return shuffled(varied([...guests, ...draw('wild', 40)]), ctx.random);
}

function findControl(ctx: Context, player: PlayerRow, theme: ThemeId): number | null {
  const row = ctx.db.get<{ id: number }>(
    `SELECT c.id FROM cards c WHERE c.state = 'control' AND c.launch = 0 AND (? = 'wild' OR c.theme = ?) AND ${UNSEEN}
     ORDER BY (c.id * ?) % 1000003 LIMIT 1`,
    theme, theme, player.id, 1 + Math.floor(ctx.random() * 999_983),
  );
  return row?.id ?? null;
}

/** Take five, avoiding two cards by the same person or from the same category where possible. */
function varied(cards: Candidate[]): number[] {
  const chosen: Candidate[] = [];
  // Big institutions sign their work half a dozen ways; the first few words are enough to tell.
  const source = (card: Candidate) => card.author.slice(0, 16);
  const freshSource = (card: Candidate) => chosen.every((other) => source(other) !== source(card));
  const fits = [
    (card: Candidate) => freshSource(card) && chosen.every((other) => !card.vein || other.vein !== card.vein),
    freshSource,
    () => true,
  ];
  for (const fit of fits) {
    for (const card of cards) {
      if (chosen.length === PACK_SIZE) break;
      if (!chosen.includes(card) && fit(card)) chosen.push(card);
    }
  }
  return chosen.map((card) => card.id);
}

const lastLetGo = new WeakMap<Db, number>();

/** Housekeeping, so once a minute is plenty. */
function letGo(ctx: Context): void {
  const now = ctx.now();
  if (now - (lastLetGo.get(ctx.db) ?? 0) < 60_000) return;
  lastLetGo.set(ctx.db, now);
  ctx.db.run(
    `UPDATE cards SET held_by = NULL WHERE held_by IS NOT NULL AND EXISTS (
       SELECT 1 FROM packs k JOIN players p ON p.id = k.player_id
       WHERE k.id = cards.held_by AND k.held_at < CASE p.last_played WHEN 0 THEN ? ELSE ? END)`,
    now - LET_GO_AFTER_NEWCOMER, now - LET_GO_AFTER,
  );
}

/** Put an unplayed pack's cards back. */
export function discard(ctx: Context, packId: string): void {
  ctx.db.run('UPDATE cards SET held_by = NULL WHERE held_by = ?', packId);
  ctx.db.run('DELETE FROM packs WHERE id = ? AND played_at IS NULL', packId);
}

export interface Play {
  choices: Choice[];
  /** Milliseconds spent on each duel. */
  ms: number[];
  /** Null tosses the pack: none of it was worth keeping. */
  reaction: Reaction | null;
}

export function playPack(ctx: Context, player: PlayerRow, packId: string, play: Play): Omit<Reveal, 'table'> {
  const { db } = ctx;
  const pack = db.get<PackRow>(
    'SELECT * FROM packs WHERE id = ? AND player_id = ? AND day IS NULL AND origin IS NULL', packId, player.id,
  );
  if (!pack) throw new GameError(409, 'gone', 'That pack went back in the box. Here are some new ones.');
  const { duels, kept } = replay(parseIds(pack.cards), play.choices);
  const answer = (played: PackRow): Omit<Reveal, 'table'> => {
    const reveal = lookBack(ctx, played, kept);
    return { ...reveal, share: reveal.points > 0 ? pack.id : null };
  };
  if (pack.played_at !== null) {
    if (isRepeat(ctx, pack, play)) return answer(pack);
    throw new GameError(409, 'played', 'You already played that pack.');
  }
  const keptIsControl = kept === pack.control_id;
  if (!hold(ctx, pack).has(kept)) {
    const judged = seen(ctx, pack).has(kept);
    // Outside the transaction on purpose: the pack has to go even though the play fails.
    discard(ctx, pack.id);
    throw loadCards(ctx, [kept])[0]?.state === 'pulled'
      ? new GameError(409, 'pulled', 'That picture was just pulled from play. Here is a fresh pack.')
      : judged
        ? new GameError(409, 'judged', 'You have judged that picture before, and it takes somebody new to raise it. Here is a fresh pack.')
        : new GameError(409, 'gone', 'That pack lay around so long that somebody else kept your card. Here is a fresh one.');
  }

  return transaction(db, () => {
    const before = loadCards(ctx, [kept])[0]!;
    let outcome: Outcome;
    if (isRushed(ctx, player, pack)) {
      outcome = 'rushed';
      db.run('UPDATE cards SET held_by = NULL WHERE held_by = ?', pack.id);
    } else if (play.reaction === null) {
      outcome = 'tossed';
      // One picky player shouldn't end the run of five cards that others have already vouched for.
      if (pack.tier > TIER.common) mulligan(ctx, pack.id);
      else retire(ctx, pack.id);
    } else if (keptIsControl) {
      outcome = 'spotted';
      // Losing to a Featured Picture is no disgrace; the others get another chance.
      mulligan(ctx, pack.id);
      keep(ctx, player, before, play.reaction, before.tier, null);
    } else {
      outcome = before.tier === TIER.common ? 'found' : 'raised';
      const to = before.tier + 1;
      db.run('UPDATE cards SET held_by = NULL WHERE id = ?', kept);
      retire(ctx, pack.id);
      if (pack.control_id !== null) db.run('UPDATE cards SET upsets = upsets + 1 WHERE id = ?', kept);
      climb(ctx, before, to, player.id, null);
      keep(ctx, player, before, play.reaction, to, null);
    }
    return answer(conclude(ctx, player, pack, play, { duels, kept, outcome }));
  });
}

/** The very same play again: the answer to the first one never reached the player. */
function isRepeat(ctx: Context, pack: PackRow, play: Pick<Play, 'choices' | 'reaction'>): boolean {
  const { duels } = replay(parseIds(pack.cards), play.choices);
  const winners = ctx.db.all<{ winner: number }>('SELECT winner FROM duels WHERE pack_id = ? ORDER BY round', pack.id);
  return pack.reaction === play.reaction && duels.every((duel, index) => duel.winner === winners[index]?.winner);
}

/**
 * The clock that matters is ours: time since this pack appeared or the last one was finished. That is
 * looked up afresh, because two packs sent in together both start out with the same idea of "last".
 */
export const isRushed = (ctx: Context, player: PlayerRow, pack: PackRow): boolean =>
  ctx.now() - Math.max(pack.dealt_at, playerById(ctx, player.id)!.last_played) < MIN_PACK_MS;

/** Write down what happened in a pack. */
function conclude(
  ctx: Context,
  player: PlayerRow,
  pack: PackRow,
  play: Play,
  result: { duels: ReturnType<typeof replay>['duels']; kept: number; outcome: Outcome },
): PackRow {
  const { db } = ctx;
  const { kept, outcome } = result;
  const now = ctx.now();
  const counted = outcome !== 'rushed';
  recordDuels(ctx, player, pack, result.duels, play.ms, counted);
  for (const id of parseIds(pack.cards)) db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, id);
  db.run(
    'UPDATE packs SET played_at = ?, kept_id = ?, reaction = ?, ms = ?, counted = ?, outcome = ? WHERE id = ?',
    now, play.reaction === null ? null : kept, play.reaction, play.ms.reduce((sum, ms) => sum + ms, 0), counted ? 1 : 0, outcome, pack.id,
  );
  db.run('UPDATE players SET packs = packs + ?, last_played = ? WHERE id = ?', counted ? 1 : 0, now, player.id);
  return db.get<PackRow>('SELECT * FROM packs WHERE id = ?', pack.id)!;
}

/** Everything a player may know about a pack once they have finished it. */
function lookBack(ctx: Context, pack: PackRow, kept: number): Omit<Reveal, 'table' | 'share'> {
  const ids = parseIds(pack.cards);
  const cards = new Map(loadCards(ctx, ids).map((row) => [row.id, toCard(ctx, row)]));
  const outcome = pack.outcome ?? 'kept';
  const climbed = outcome === 'found' || outcome === 'raised';
  // Worked out from the pack, because the card may have climbed further since.
  const from = outcome === 'found' ? TIER.common : climbed ? pack.tier : cards.get(kept)!.tier;
  return {
    outcome,
    kept: cards.get(kept)!,
    from,
    to: climbed ? from + 1 : from,
    reaction: pack.reaction as Reaction | null,
    others: ids.filter((id) => id !== kept).flatMap((id) => cards.get(id) ?? []),
    control: pack.control_id === null ? null : { id: pack.control_id, kept: kept === pack.control_id },
    points: outcome === 'rushed' || outcome === 'tossed' ? 0 : KEEP_POINTS,
  };
}

/** Lose the pack, leave the game, keep the tier already earned. */
function retire(ctx: Context, packId: string): void {
  ctx.db.run(`UPDATE cards SET state = 'out', held_by = NULL WHERE held_by = ?`, packId);
}

/** Back into the pool, once. */
function mulligan(ctx: Context, packId: string): void {
  ctx.db.run(
    `UPDATE cards SET mulligans = mulligans + 1, held_by = NULL,
     state = CASE WHEN mulligans >= 1 THEN 'out' ELSE state END WHERE held_by = ?`,
    packId,
  );
}

function recordDuels(
  ctx: Context,
  player: PlayerRow,
  pack: { id: string; day: string | null },
  duels: ReturnType<typeof replay>['duels'],
  ms: number[],
  counted: boolean,
): void {
  for (const duel of duels) {
    ctx.db.run(
      `INSERT INTO duels (pack_id, player_id, day, round, champion, challenger, winner, ms, counted, at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      pack.id, player.id, pack.day, duel.round, duel.champion, duel.challenger, duel.winner,
      ms[duel.round - 1] ?? 0, counted ? 1 : 0, ctx.now(),
    );
  }
}

/** Move a card up, credit its finder, and pay everybody who already believed in it. */
export function climb(ctx: Context, card: CardRow, to: number, by: string | null, day: string | null): void {
  const { db } = ctx;
  const now = ctx.now();
  const state = to >= TIER.mythic ? 'crowned' : to > TOP_PACK_TIER ? 'final' : 'pool';
  // Only the first step makes a finder. If they delete their account later, nobody inherits the credit.
  db.run(
    'UPDATE cards SET tier = ?, tier_at = ?, state = ?, finder_id = CASE tier WHEN 0 THEN ? ELSE finder_id END WHERE id = ?',
    to, now, state, by, card.id,
  );
  db.run('INSERT INTO climbs (card_id, player_id, day, tier, at) VALUES (?, ?, ?, ?, ?)', card.id, by, day, to, now);
  const believers = db.all<{ player_id: string; basis: number }>(
    'SELECT player_id, basis FROM keeps WHERE card_id = ? AND basis < ?', card.id, to,
  );
  for (const believer of believers) {
    const points = climbPoints(Math.max(believer.basis, card.tier), to);
    award(ctx, believer.player_id, to === TIER.mythic ? 'crown' : 'climb', card.id, to, points, false);
  }
}

/** Put a card in a player's binder. In a round of five nobody is asked what for, so there the reaction is null. */
export function keep(
  ctx: Context, player: PlayerRow, card: CardRow, reaction: Reaction | null, basis: number, day: string | null, points = KEEP_POINTS,
): void {
  const { db } = ctx;
  const added = db.run(
    `INSERT INTO keeps (player_id, card_id, reaction, basis, day, at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (player_id, card_id) DO NOTHING`,
    player.id, card.id, reaction, basis, day, ctx.now(),
  );
  if (added.changes === 0) return;
  award(ctx, player.id, 'keep', card.id, basis, points, true);
  if (reaction === null) return;
  // The crowd decides what a card is good for; ties go to the latest opinion.
  const suit = db.get<{ reaction: string }>(
    `SELECT reaction FROM keeps WHERE card_id = ? AND reaction IS NOT NULL
     GROUP BY reaction ORDER BY COUNT(*) DESC, MAX(at) DESC LIMIT 1`,
    card.id,
  );
  db.run('UPDATE cards SET suit = ? WHERE id = ?', suit?.reaction ?? reaction, card.id);
}

/** Throw away an unopened pack and get another. */
export function swapPack(ctx: Context, player: PlayerRow, packId: string): void {
  const pack = ctx.db.get<PackRow>(
    'SELECT * FROM packs WHERE id = ? AND player_id = ? AND played_at IS NULL AND day IS NULL', packId, player.id,
  );
  if (pack) transaction(ctx.db, () => discard(ctx, pack.id));
}
