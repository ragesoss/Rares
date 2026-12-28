import { COLOURS, TIERS, addDays, dayOf, eyeScore, weekStart } from '../shared/rules.ts';
import type { BinderCard, Face, FeedEvent, Leader, Me, Profile } from '../shared/types.ts';
import type { Reaction } from '../shared/rules.ts';
import { CARD_COLUMNS, CARD_FROM, type CardWithFinder, loadCards, toCard } from './cards.ts';
import { type Context, GameError, randomId, sha256 } from './context.ts';
import { ON_THE_DAY } from './daily.ts';
import { type PlayerRow, transaction } from './db.ts';
import { leaveAll, matesOf, mergeMembers } from './groups.ts';
import { inventName } from './names.ts';

export function createPlayer(ctx: Context, options: { simulated?: boolean } = {}): PlayerRow {
  return transaction(ctx.db, () => {
    const id = randomId(10);
    const name = inventName(ctx.random, (candidate) => nameTaken(ctx, candidate));
    ctx.db.run(
      'INSERT INTO players (id, page, name, simulated, colour, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, randomId(10), name, options.simulated ? 1 : 0, Math.floor(ctx.random() * COLOURS), ctx.now(),
    );
    return playerById(ctx, id)!;
  });
}

export const register = (ctx: Context): Promise<Session> => startSession(ctx, createPlayer(ctx).id);

export interface Session {
  player: PlayerRow;
  token: string;
}

/** Give a browser its own token for a player. Players can be signed in on any number of devices. */
async function startSession(ctx: Context, playerId: string): Promise<Session> {
  const token = randomId(40);
  ctx.db.run(
    'INSERT INTO sessions (hash, player_id, created_at) VALUES (?, ?, ?)', await sha256(token), playerId, ctx.now(),
  );
  return { player: playerById(ctx, playerId)!, token };
}

export async function authenticate(ctx: Context, token: string | undefined): Promise<PlayerRow | null> {
  if (!token) return null;
  const hash = await sha256(token);
  return (
    ctx.db.get<PlayerRow>(
      'SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.hash = ?', hash,
    ) ?? null
  );
}

export const playerById = (ctx: Context, id: string): PlayerRow | undefined =>
  ctx.db.get<PlayerRow>('SELECT * FROM players WHERE id = ?', id);

/** Whose public page this is, if anybody's. */
export const playerAt = (ctx: Context, page: string): PlayerRow | undefined =>
  ctx.db.get<PlayerRow>('SELECT * FROM players WHERE page = ? AND gone = 0', page);

/** What friends see. Somebody who hasn't said what theirs call them goes by the made-up name. */
export const faceOf = (player: PlayerRow): Face => ({ id: player.id, name: player.nickname ?? player.name, colour: player.colour });

const nameTaken = (ctx: Context, name: string) =>
  ctx.db.get('SELECT 1 FROM players WHERE name = ?', name) !== undefined;

/** Record points as they are earned. Unseen events become the "while you were away" feed. Nothing sticks to a player who has left. */
export function award(
  ctx: Context, playerId: string, kind: 'keep' | FeedEvent['kind'], cardId: number, tier: number, points: number, seen: boolean,
  friend: { by: string; pack: string } | null = null,
): void {
  const { changes } = ctx.db.run('UPDATE players SET points = points + ? WHERE id = ? AND gone = 0', points, playerId);
  if (changes === 0) return;
  ctx.db.run(
    'INSERT INTO events (player_id, kind, card_id, tier, points, seen, by_id, pack_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    playerId, kind, cardId, tier, points, seen ? 1 : 0, friend?.by ?? null, friend?.pack ?? null, ctx.now(),
  );
}

/** A streak survives until a whole day passes without playing Today's five. */
export function liveStreak(ctx: Context, player: PlayerRow): number {
  const today = dayOf(ctx.now());
  return player.last_daily === today || player.last_daily === addDays(today, -1) ? player.streak : 0;
}

export function me(ctx: Context, id: string): Me {
  const player = playerById(ctx, id)!;
  const { kept } = ctx.db.get<{ kept: number }>('SELECT COUNT(*) AS kept FROM keeps WHERE player_id = ?', id)!;
  const { unseen, friends } = ctx.db.get<{ unseen: number; friends: number }>(
    `SELECT COUNT(*) AS unseen, COUNT(CASE WHEN e.kind = 'friend' THEN 1 END) AS friends
     FROM events e JOIN cards c ON c.id = e.card_id WHERE e.player_id = ? AND e.seen = 0 AND c.state != 'pulled'`, id,
  )!;
  return {
    id: player.id,
    page: player.page,
    name: player.name,
    wikimedia: player.wm_name,
    ownName: player.own_name === 1,
    points: player.points,
    packs: player.packs,
    kept,
    streak: liveStreak(ctx, player),
    unseen,
    friends,
    playedToday: player.last_daily === dayOf(ctx.now()),
    nickname: player.nickname,
    colour: player.colour,
    groups: ctx.db.get<{ groups: number }>('SELECT COUNT(*) AS groups FROM members WHERE player_id = ? AND left_at IS NULL', id)!.groups,
  };
}

/** Another made-up name. */
export function rename(ctx: Context, player: PlayerRow): string {
  const name = inventName(ctx.random, (candidate) => nameTaken(ctx, candidate));
  ctx.db.run('UPDATE players SET name = ?, own_name = 0 WHERE id = ?', name, player.id);
  return name;
}

/**
 * Go by a Wikimedia username. Never without being asked: a name on a card also says, to anyone who
 * looks it up in the open data, which pictures that player turned down for it.
 */
export function goByOwnName(ctx: Context, player: PlayerRow): string {
  if (!player.wm_name) throw new GameError(400, 'unlinked', 'Sign in with Wikimedia first.');
  let name = player.wm_name;
  while (ctx.db.get('SELECT 1 FROM players WHERE name = ? AND id != ?', name, player.id)) name += ' (Wikimedia)';
  ctx.db.run('UPDATE players SET name = ?, own_name = 1 WHERE id = ?', name, player.id);
  return name;
}

/** What happened to this player's cards since they last looked. */
export function feed(ctx: Context, player: PlayerRow): FeedEvent[] {
  const events = ctx.db.all<{
    id: number; kind: FeedEvent['kind']; card_id: number; tier: number; points: number; at: number; by_id: string | null; pack_id: string | null;
  }>(
    `SELECT e.* FROM events e JOIN cards c ON c.id = e.card_id
     WHERE e.player_id = ? AND e.seen = 0 AND c.state != 'pulled' ORDER BY e.tier DESC, e.id DESC LIMIT 30`, player.id,
  );
  const cards = new Map(loadCards(ctx, events.map((event) => event.card_id)).map((row) => [row.id, toCard(ctx, row)]));
  // A nickname is for groups. Whoever else opened the pack was told that only their friends would see it.
  const mates = new Map(matesOf(ctx, player.id).map((mate) => [mate.id, faceOf(mate)]));
  return events.map((event) => ({
    id: event.id, kind: event.kind, card: cards.get(event.card_id)!, tier: event.tier, points: event.points, at: event.at,
    by: mates.get(event.by_id ?? '') ?? null, pack: event.pack_id,
  }));
}

/** They have looked, up to and including this event. Until then it stays news, even if they followed a link halfway through. */
export function readFeed(ctx: Context, player: PlayerRow, upTo: number): void {
  ctx.db.run('UPDATE events SET seen = 1 WHERE player_id = ? AND seen = 0 AND id <= ?', player.id, upTo);
}

type KeptRow = CardWithFinder & { reaction: string | null; kept_at: number; slot: number | null };

export function binder(ctx: Context, playerId: string): BinderCard[] {
  return ctx.db
    .all<KeptRow>(
      `SELECT ${CARD_COLUMNS}, k.reaction, k.at AS kept_at, k.slot FROM ${CARD_FROM}
       JOIN keeps k ON k.card_id = c.id WHERE k.player_id = ? AND c.state != 'pulled' ORDER BY k.at DESC LIMIT 2000`,
      playerId,
    )
    .map((row) => ({
      card: toCard(ctx, row),
      reaction: row.reaction as Reaction | null,
      keptAt: row.kept_at,
      slot: row.slot,
      found: row.finder_id === playerId,
    }));
}

export const TOP_SLOTS = 5;

/** Choose the five cards shown on the player's page, in order. */
export function setTopFive(ctx: Context, player: PlayerRow, cardIds: number[]): void {
  if (cardIds.length > TOP_SLOTS || new Set(cardIds).size !== cardIds.length) {
    throw new GameError(400, 'slots', 'A top five is up to five different cards.');
  }
  transaction(ctx.db, () => {
    ctx.db.run('UPDATE keeps SET slot = NULL WHERE player_id = ? AND slot IS NOT NULL', player.id);
    cardIds.forEach((id, index) => {
      const { changes } = ctx.db.run('UPDATE keeps SET slot = ? WHERE player_id = ? AND card_id = ?', index + 1, player.id, id);
      if (changes === 0) throw new GameError(400, 'missing', 'That card is not in your binder.');
    });
  });
}

/**
 * A player's public page, about their packs. What they kept from anybody's five is for their friends, so
 * none of it is here or in the counts, unless they put it in their top five themselves.
 */
export function profile(ctx: Context, page: string): Profile {
  const player = playerAt(ctx, page);
  if (!player) throw new GameError(404, 'player', 'There is nobody here by that name.');
  const { id } = player;
  const counts = ctx.db.all<{ tier: number; cards: number }>(
    `SELECT c.tier, COUNT(*) AS cards FROM keeps k JOIN cards c ON c.id = k.card_id
     WHERE k.player_id = ? AND k.day IS NULL AND c.state != 'pulled' GROUP BY c.tier`, id,
  );
  const finds = ctx.db.get<{ found: number; judged: number; won: number }>(
    `SELECT COUNT(*) AS found,
            COALESCE(SUM(tier >= 2 OR state = 'out'), 0) AS judged,
            COALESCE(SUM(tier >= 2), 0) AS won
     FROM cards WHERE finder_id = ? AND state != 'pulled'`, id,
  )!;
  // Whatever is in Today's five stays a secret until the day is over, here and on the leaderboard.
  const cards = (order: string, limit: number) =>
    ctx.db
      .all<CardWithFinder>(
        `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} JOIN keeps k ON k.card_id = c.id
         WHERE k.player_id = ? AND c.state NOT IN ('pulled', 'daily') ${order} LIMIT ${limit}`, id,
      )
      .map((row) => toCard(ctx, row));
  return {
    player: { id: page, name: player.name },
    joined: player.created_at,
    points: player.points,
    packs: player.packs,
    kept: counts.reduce((sum, row) => sum + row.cards, 0),
    found: finds.found,
    streak: liveStreak(ctx, player),
    eye: eyeScore(finds.judged, finds.won),
    judged: finds.judged,
    tiers: TIERS.map((tier) => counts.find((row) => row.tier === tier.id)?.cards ?? 0),
    top: cards('AND k.slot IS NOT NULL ORDER BY k.slot', TOP_SLOTS),
    best: cards('AND k.day IS NULL ORDER BY c.tier DESC, k.at DESC', 24),
  };
}

export function leaders(ctx: Context, span: 'week' | 'all'): Leader[] {
  const hidden = ctx.demo ? '' : 'AND p.simulated = 0';
  const rows =
    span === 'week'
      ? ctx.db.all<{ id: string; page: string; name: string; points: number }>(
          `SELECT p.id, p.page, p.name, SUM(e.points) AS points FROM events e JOIN players p ON p.id = e.player_id
           WHERE e.at >= ? AND e.points > 0 ${hidden} GROUP BY p.id ORDER BY points DESC, p.created_at LIMIT 50`,
          weekStart(ctx.now()),
        )
      : ctx.db.all<{ id: string; page: string; name: string; points: number }>(
          `SELECT p.id, p.page, p.name, p.points FROM players p WHERE p.points > 0 ${hidden} ORDER BY p.points DESC, p.created_at LIMIT 50`,
        );
  return rows.map((row) => {
    const best = ctx.db.get<CardWithFinder>(
      `SELECT ${CARD_COLUMNS} FROM ${CARD_FROM} WHERE c.finder_id = ? AND c.state NOT IN ('pulled', 'daily') ORDER BY c.tier DESC, c.tier_at DESC LIMIT 1`,
      row.id,
    );
    return { player: { id: row.page, name: row.name }, points: row.points, best: best ? toCard(ctx, best) : null };
  });
}

/** A short-lived, single-use link that makes another browser this player's, too. */
export async function createLink(ctx: Context, player: PlayerRow): Promise<string> {
  const token = randomId(24);
  const hash = await sha256(token);
  ctx.db.run('DELETE FROM links WHERE expires_at < ? OR player_id = ?', ctx.now(), player.id);
  ctx.db.run('INSERT INTO links (token, player_id, expires_at) VALUES (?, ?, ?)', hash, player.id, ctx.now() + 15 * 60_000);
  return token;
}

/**
 * Open a link: whatever this browser had is folded into the linked player. That can't be undone, and
 * anybody can send a link, so a player with something to lose is asked first. Asking doesn't use it up.
 */
export async function redeemLink(ctx: Context, token: string, current: PlayerRow | null, sure = false): Promise<Session> {
  const hash = await sha256(token);
  const link = ctx.db.get<{ player_id: string; name: string; expires_at: number }>(
    'SELECT l.player_id, l.expires_at, COALESCE(p.nickname, p.name) AS name FROM links l JOIN players p ON p.id = l.player_id WHERE l.token = ?', hash,
  );
  if (!link || link.expires_at < ctx.now()) {
    throw new GameError(404, 'link', 'That link has expired. Make a new one where you usually play.');
  }
  if (current?.id === link.player_id) {
    throw new GameError(409, 'same', 'That’s you already. Open the link in the other browser.');
  }
  if (current && !sure) {
    const { kept, groups, wikimedia } = me(ctx, current.id);
    const change = `This link makes you ${link.name} in this browser, too.`;
    if (wikimedia) {
      throw new GameError(409, 'confirm', `${change} What you have here stays where it is, and comes back when you sign in with Wikimedia again.`);
    }
    if (kept > 0 || groups > 0) throw new GameError(409, 'confirm', `${change} Everything you’ve done here comes along, your groups included. That can’t be undone.`);
  }
  ctx.db.run('DELETE FROM links WHERE token = ?', hash);
  if (current && !current.wm_id) mergePlayers(ctx, current.id, link.player_id);
  return startSession(ctx, link.player_id);
}

/** Attach a Wikimedia account, or switch to the player who already has it. */
export async function adoptWikimedia(
  ctx: Context, current: PlayerRow | null, account: { sub: string; username: string },
): Promise<Session> {
  const existing = ctx.db.get<PlayerRow>('SELECT * FROM players WHERE wm_id = ?', account.sub);
  if (existing && current && current.id !== existing.id && !current.wm_id) mergePlayers(ctx, current.id, existing.id);
  const { id } = existing ?? (current && !current.wm_id ? current : (await register(ctx)).player);
  ctx.db.run('UPDATE players SET wm_id = ?, wm_name = ? WHERE id = ?', account.sub, account.username, id);
  // Usernames change. Keep up, for a player who goes by theirs.
  const player = playerById(ctx, id)!;
  if (player.own_name) goByOwnName(ctx, player);
  return startSession(ctx, id);
}

/** Fold one player's history into another's, then remove the first. What both of them did counts once. */
export function mergePlayers(ctx: Context, from: string, into: string): void {
  const { db } = ctx;
  transaction(db, () => {
    for (const { id } of db.all<{ id: string }>('SELECT id FROM packs WHERE player_id = ? AND played_at IS NULL', from)) dropPack(ctx, id);
    // Both may have played the same day. One play per person stands, with what came of it.
    const dailies = db.all<{ id: string; day: string; kept_id: number }>(
      `SELECT id, day, kept_id FROM packs WHERE player_id = ? AND day IN (SELECT day FROM packs WHERE player_id = ? AND day IS NOT NULL)`, from, into,
    );
    for (const { id, day, kept_id: kept } of dailies) {
      dropPack(ctx, id);
      const { changes } = db.run('DELETE FROM keeps WHERE player_id = ? AND card_id = ? AND day = ?', from, kept, day);
      db.run(`DELETE FROM events WHERE player_id = ? AND card_id = ? AND (kind = 'daily' OR ?)`, from, kept, changes);
    }
    // So does one play of a pack passed between friends who turn out to be one person. They get to keep both cards.
    const copies = db.all<{ id: string }>(
      `SELECT id FROM packs WHERE player_id = ?1 AND origin IN
         (SELECT COALESCE(origin, id) FROM packs WHERE player_id = ?2)
       UNION SELECT id FROM packs WHERE player_id = ?2 AND origin IN (SELECT id FROM packs WHERE player_id = ?1)`, from, into,
    );
    for (const { id } of copies) dropPack(ctx, id);

    // A card in both binders goes on scoring from when it was first kept.
    db.run('UPDATE keeps SET slot = NULL WHERE player_id = ?', from);
    const doubles = db.all<{ card_id: number; slot: number | null; later: string }>(
      `SELECT a.card_id, b.slot, CASE WHEN a.at < b.at THEN b.player_id ELSE a.player_id END AS later
       FROM keeps a JOIN keeps b ON b.card_id = a.card_id WHERE a.player_id = ? AND b.player_id = ?`, from, into,
    );
    for (const { card_id: card, slot, later } of doubles) {
      db.run('DELETE FROM keeps WHERE player_id = ? AND card_id = ?', later, card);
      db.run(`DELETE FROM events WHERE player_id = ? AND card_id = ? AND kind != 'friend'`, later, card);
      db.run('UPDATE keeps SET slot = ? WHERE player_id IN (?, ?) AND card_id = ?', slot, from, into, card);
    }

    for (const table of ['seen', 'reports']) {
      db.run(`UPDATE OR IGNORE ${table} SET player_id = ? WHERE player_id = ?`, into, from);
      db.run(`DELETE FROM ${table} WHERE player_id = ?`, from);
    }
    for (const table of ['keeps', 'packs', 'duels', 'events', 'climbs', 'sessions']) {
      db.run(`UPDATE ${table} SET player_id = ? WHERE player_id = ?`, into, from);
    }
    db.run('UPDATE events SET by_id = ? WHERE by_id = ?', into, from);
    db.run('DELETE FROM events WHERE by_id = player_id AND player_id = ?', into);
    db.run('UPDATE cards SET finder_id = ? WHERE finder_id = ?', into, from);
    db.run('DELETE FROM links WHERE player_id = ?', from);
    mergeMembers(ctx, from, into);

    // A day played after it was over does nothing for a streak.
    const days = db
      .all<{ day: string }>(`SELECT day FROM packs WHERE player_id = ? AND day IS NOT NULL AND ${ON_THE_DAY('played_at', 'day')} ORDER BY day DESC`, into)
      .map((row) => row.day);
    const gap = days.findIndex((day, index) => day !== addDays(days[0]!, -index));
    db.run(
      `UPDATE players SET streak = ?, last_daily = ?,
         nickname = COALESCE(nickname, (SELECT nickname FROM players WHERE id = ?)),
         last_played = MAX(last_played, (SELECT last_played FROM players WHERE id = ?)),
         packs = (SELECT COUNT(*) FROM packs WHERE player_id = players.id AND counted = 1 AND played_at IS NOT NULL AND day IS NULL),
         points = (SELECT COALESCE(SUM(points), 0) FROM events WHERE player_id = players.id)
       WHERE id = ?`,
      gap < 0 ? days.length : gap, days[0] ?? null, from, from, into,
    );
    db.run('DELETE FROM players WHERE id = ?', from);
  });
}

/** Remove a pack altogether, played or not. Any cards it still holds go back in the box. */
function dropPack(ctx: Context, id: string): void {
  ctx.db.run('UPDATE cards SET held_by = NULL WHERE held_by = ?', id);
  ctx.db.run('DELETE FROM duels WHERE pack_id = ?', id);
  ctx.db.run('DELETE FROM packs WHERE id = ?', id);
}

export async function signOut(ctx: Context, token: string | undefined): Promise<void> {
  if (token) ctx.db.run('DELETE FROM sessions WHERE hash = ?', await sha256(token));
}

/**
 * Erase a player. Their picks stay in the open data, and their name comes off everything those could be
 * matched to. What they guessed about their friends goes, and so does what their friends guessed about them.
 */
export function forget(ctx: Context, player: PlayerRow): void {
  const { db } = ctx;
  transaction(db, () => {
    for (const { id } of db.all<{ id: string }>('SELECT id FROM packs WHERE player_id = ? AND played_at IS NULL', player.id)) dropPack(ctx, id);
    for (const table of ['sessions', 'links', 'keeps', 'events', 'seen']) db.run(`DELETE FROM ${table} WHERE player_id = ?`, player.id);
    db.run('UPDATE cards SET finder_id = NULL WHERE finder_id = ?', player.id);
    db.run('UPDATE climbs SET player_id = NULL WHERE player_id = ?', player.id);
    db.run('UPDATE events SET by_id = NULL WHERE by_id = ?', player.id);
    db.run('DELETE FROM guesses WHERE player_id = ?1 OR about = ?1', player.id);
    leaveAll(ctx, player.id);
    db.run(
      `UPDATE players SET name = ?, nickname = NULL, wm_id = NULL, wm_name = NULL, own_name = 0, points = 0, streak = 0, last_daily = NULL, gone = 1 WHERE id = ?`,
      `Former player ${randomId(8)}`, player.id,
    );
  });
}

const DAY = 86_400_000;

/** Run daily: drop packs nobody came back for, and visitors who left without playing. */
export function tidy(ctx: Context): void {
  const { db } = ctx;
  const now = ctx.now();
  db.run('UPDATE cards SET held_by = NULL WHERE held_by IN (SELECT id FROM packs WHERE played_at IS NULL AND held_at < ?)', now - 7 * DAY);
  db.run('DELETE FROM packs WHERE played_at IS NULL AND held_at < ?', now - 7 * DAY);
  const ghosts = db.all<{ id: string }>(
    `SELECT id FROM players p WHERE created_at < ? AND last_played = 0 AND wm_id IS NULL AND NOT EXISTS
     (SELECT 1 FROM packs WHERE player_id = p.id UNION SELECT 1 FROM reports WHERE player_id = p.id UNION SELECT 1 FROM members WHERE player_id = p.id)`,
    now - 30 * DAY,
  );
  for (const { id } of ghosts) {
    for (const table of ['sessions', 'links']) db.run(`DELETE FROM ${table} WHERE player_id = ?`, id);
    db.run('DELETE FROM players WHERE id = ?', id);
  }
  db.run('DELETE FROM links WHERE expires_at < ?', now);
}
