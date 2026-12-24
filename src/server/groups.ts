/**
 * Groups: people who play together. Whoever has a group's link can join it, and inside it everybody goes
 * by the name their friends know. What a group learns about itself is worked out from what was kept and
 * guessed, so there are no scores to keep up to date.
 */
import { COLOURS, GROUPS_EACH, GROUP_NAME_LENGTH, GROUP_SIZE, NICKNAME_LENGTH, type Reaction, addDays, dayOf, dayStart, tidyLine, weekStart } from '../shared/rules.ts';
import type { Group, GroupInvite, GroupSummary, Reader } from '../shared/types.ts';
import { loadCards, parseIds, toBlind } from './cards.ts';
import { type Context, GameError, groupBy, randomId } from './context.ts';
import { ON_THE_DAY, notesOf, numberOf, rollOver } from './daily.ts';
import { type DailyRow, type PlayerRow, transaction } from './db.ts';
import { faceOf } from './players.ts';

interface GroupRow {
  id: number;
  code: string;
  name: string;
  made_by: string | null;
  grew_from: number | null;
  simulated: number;
  made_at: number;
}

const behind = (ctx: Context, code: string): GroupRow => {
  const group = ctx.db.get<GroupRow>('SELECT * FROM groups WHERE code = ?', code);
  if (!group || peopleIn(ctx, group.id).length === 0) {
    throw new GameError(404, 'group', 'This link doesn’t lead to a group. Part of it may be missing, or the group has a new one.');
  }
  return group;
};

/** Everybody in a group, longest-standing first. */
const peopleIn = (ctx: Context, group: number): PlayerRow[] =>
  ctx.db.all<PlayerRow>(
    'SELECT p.* FROM members m JOIN players p ON p.id = m.player_id WHERE m.group_id = ? AND m.left_at IS NULL ORDER BY m.joined_at, p.created_at, p.id', group,
  );

/** Everybody a player shares a group with. */
export const matesOf = (ctx: Context, playerId: string): PlayerRow[] =>
  ctx.db.all<PlayerRow>(
    `SELECT * FROM players WHERE id != ?1 AND id IN (
       SELECT m.player_id FROM members m JOIN members mine ON mine.group_id = m.group_id
       WHERE mine.player_id = ?1 AND mine.left_at IS NULL AND m.left_at IS NULL)`, playerId,
  );

const groupsWith = (ctx: Context, playerId: string): GroupRow[] =>
  ctx.db.all<GroupRow>(
    'SELECT g.* FROM groups g JOIN members m ON m.group_id = g.id WHERE m.player_id = ? AND m.left_at IS NULL ORDER BY m.joined_at', playerId,
  );

/** Miss this many days, and nobody waits for you any more. */
const PATIENCE = 3;

/**
 * Who hasn't kept anything for days. Being asked about them, and seeing them named in the chat every
 * evening, would make a lively group feel deserted. They're back as soon as they play. Somebody who has
 * only just joined gets the same time to start.
 */
export function awayAmong(ctx: Context, people: readonly PlayerRow[]): Set<string> {
  const rows = ctx.db.all<{ id: string }>(
    `SELECT value AS id FROM json_each(?1)
     WHERE NOT EXISTS (SELECT 1 FROM packs WHERE player_id = value AND played_at >= ?2 AND day IS NOT NULL AND kept_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM members WHERE player_id = value AND joined_at >= ?2)`,
    JSON.stringify(people.map((person) => person.id)), dayStart(addDays(dayOf(ctx.now()), -PATIENCE)),
  );
  return new Set(rows.map((row) => row.id));
}

/** How everybody in a group stands today. */
const standings = (ctx: Context, people: readonly PlayerRow[]): GroupSummary['people'] => {
  const played = new Set(
    ctx.db
      .all<{ player_id: string }>(
        'SELECT player_id FROM packs WHERE day = ? AND kept_id IS NOT NULL AND player_id IN (SELECT value FROM json_each(?))',
        dayOf(ctx.now()), JSON.stringify(people.map((person) => person.id)),
      )
      .map((row) => row.player_id),
  );
  const away = awayAmong(ctx, people);
  return people.map((person) => ({ ...faceOf(person), chosen: played.has(person.id), away: away.has(person.id) }));
};

// ── Coming and going ────────────────────────────────────────────────────────

/** What friends call somebody. Everything a player has written about themselves is in this one line. */
export function introduce(ctx: Context, player: PlayerRow, nickname: unknown, colour?: unknown): void {
  const name = tidyLine(nickname, NICKNAME_LENGTH);
  if (!name) throw new GameError(400, 'nickname', 'Type the name your friends know you by.');
  const chosen = Number.isInteger(colour) && (colour as number) >= 0 && (colour as number) < COLOURS ? (colour as number) : player.colour;
  ctx.db.run('UPDATE players SET nickname = ?, colour = ? WHERE id = ?', name, chosen, player.id);
}

export function makeGroup(ctx: Context, player: PlayerRow, name: unknown, options: { simulated?: boolean } = {}): string {
  return transaction(ctx.db, () => {
    const before = groupsWith(ctx, player.id);
    const title = tidyLine(name, GROUP_NAME_LENGTH) ?? tidyLine(`${faceOf(player).name}’s group`, GROUP_NAME_LENGTH)!;
    const code = randomId(12);
    const { id } = ctx.db.get<{ id: number }>(
      'INSERT INTO groups (code, name, made_by, grew_from, simulated, made_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
      code, title, player.id, before.find((group) => group.made_by !== player.id && !group.simulated)?.id ?? null, options.simulated ? 1 : 0, ctx.now(),
    )!;
    enter(ctx, id, player);
    return code;
  });
}

export function joinGroup(ctx: Context, player: PlayerRow, code: string): void {
  transaction(ctx.db, () => enter(ctx, behind(ctx, code).id, player));
}

function enter(ctx: Context, group: number, player: PlayerRow): void {
  const people = peopleIn(ctx, group);
  if (people.some((person) => person.id === player.id)) return;
  if (people.length >= GROUP_SIZE) {
    throw new GameError(409, 'full', `This group is full. ${GROUP_SIZE} people is the most that can still know each other.`);
  }
  const mine = groupsWith(ctx, player.id);
  if (mine.length >= GROUPS_EACH) throw new GameError(409, 'groups', `You’re in ${GROUPS_EACH} groups already. Leave one to make room.`);
  // Somebody who comes back has been here since the first time, or the days they played with the others would be gone.
  ctx.db.run(
    'INSERT INTO members (group_id, player_id, joined_at) VALUES (?, ?, ?) ON CONFLICT (group_id, player_id) DO UPDATE SET left_at = NULL', group, player.id, ctx.now(),
  );
  // Two people of one colour are hard to tell apart. Somebody new to all this can still change theirs.
  const taken = new Set(people.map((person) => person.colour));
  const free = Array.from({ length: COLOURS }, (_, colour) => (player.colour + colour) % COLOURS).find((colour) => !taken.has(colour));
  if (mine.length === 0 && taken.has(player.colour) && free !== undefined) ctx.db.run('UPDATE players SET colour = ? WHERE id = ?', free, player.id);
}

/** Leave, or be taken out by whoever made the group. */
export function leaveGroup(ctx: Context, player: PlayerRow, code: string, who = player.id): void {
  transaction(ctx.db, () => {
    const group = insideOf(ctx, player, code);
    if (who !== player.id) onlyMaker(player, group);
    leave(ctx, group.id, who);
  });
}

function leave(ctx: Context, group: number, who: string): void {
  ctx.db.run('UPDATE members SET left_at = ? WHERE group_id = ? AND player_id = ? AND left_at IS NULL', ctx.now(), group, who);
  settle(ctx, group);
}

/** After somebody went: a group needs a maker, and one without people has no use for a name. */
export function settle(ctx: Context, group: number): void {
  const [eldest, ...others] = peopleIn(ctx, group);
  if (!eldest) return void ctx.db.run(`UPDATE groups SET name = '', made_by = NULL WHERE id = ?`, group);
  ctx.db.run(
    'UPDATE groups SET made_by = ?1 WHERE id = ?2 AND (made_by IS NULL OR made_by NOT IN (SELECT value FROM json_each(?3)))',
    eldest.id, group, JSON.stringify([eldest, ...others].map((person) => person.id)),
  );
}

function insideOf(ctx: Context, player: PlayerRow, code: string): GroupRow {
  const group = behind(ctx, code);
  if (!peopleIn(ctx, group.id).some((person) => person.id === player.id)) throw new GameError(403, 'outside', 'You’re not in this group.');
  return group;
}

function onlyMaker(player: PlayerRow, group: GroupRow): void {
  if (group.made_by !== player.id) throw new GameError(403, 'maker', 'Only whoever made the group can do that.');
}

export function renameGroup(ctx: Context, player: PlayerRow, code: string, name: unknown): void {
  const group = insideOf(ctx, player, code);
  const title = tidyLine(name, GROUP_NAME_LENGTH);
  if (!title) throw new GameError(400, 'name', 'A group needs a name.');
  ctx.db.run('UPDATE groups SET name = ? WHERE id = ?', title, group.id);
}

/** For a link that got around: the old one stops working. */
export function changeCode(ctx: Context, player: PlayerRow, code: string): string {
  const group = insideOf(ctx, player, code);
  onlyMaker(player, group);
  const next = randomId(12);
  ctx.db.run('UPDATE groups SET code = ? WHERE id = ?', next, group.id);
  return next;
}

// ── Looking ─────────────────────────────────────────────────────────────────

const summary = (ctx: Context, group: GroupRow, people = peopleIn(ctx, group.id)): GroupSummary => ({
  code: group.code, name: group.name, people: standings(ctx, people),
});

export const myGroups = (ctx: Context, player: PlayerRow): GroupSummary[] => groupsWith(ctx, player.id).map((group) => summary(ctx, group));

/** The link's own preview. */
export const groupNames = (ctx: Context, code: string): { name: string; people: string[] } | null => {
  const group = ctx.db.get<GroupRow>('SELECT * FROM groups WHERE code = ?', code);
  const people = group ? peopleIn(ctx, group.id) : [];
  return group && people.length > 0 ? { name: group.name, people: people.map((person) => faceOf(person).name) } : null;
};

/** How many days a group's page looks back on. */
const DAYS = 7;
/** Below this many days, a habit is a coincidence. */
const HABIT = 4;

export function groupPage(ctx: Context, player: PlayerRow | null, code: string): Group | GroupInvite {
  const { db } = ctx;
  const five = rollOver(ctx);
  const group = behind(ctx, code);
  const people = peopleIn(ctx, group.id);
  if (!player || !people.some((person) => person.id === player.id)) {
    return { member: false, ...summary(ctx, group, people), full: people.length >= GROUP_SIZE };
  }

  const today = dayOf(ctx.now());
  const ids = JSON.stringify(people.map((person) => person.id));
  /** The days on which this player has had their guesses. On the others, what people kept is still a question. */
  const finished = new Set(
    db.all<{ day: string }>('SELECT day FROM packs WHERE player_id = ? AND day IS NOT NULL AND guessed_at IS NOT NULL', player.id).map((row) => row.day),
  );
  // Today's picks would show in the sums below. So of today there's only what the player knows: what they kept, and what those they've guessed did.
  const known = JSON.stringify(
    finished.has(today) ? [player.id, ...db.all<{ about: string }>('SELECT about FROM guesses WHERE round = ? AND player_id = ?', today, player.id).map((row) => row.about)] : [],
  );

  const guesses = (since: string) =>
    db.all<{ player_id: string; about: string; right: number; of: number }>(
      `SELECT g.player_id, g.about, SUM(g.card_id = k.kept_id) AS right, COUNT(*) AS of
       FROM guesses g JOIN packs k ON k.day = g.round AND k.player_id = g.about
       WHERE g.player_id IN (SELECT value FROM json_each(?1)) AND g.about IN (SELECT value FROM json_each(?1))
         AND g.card_id IS NOT NULL AND k.kept_id IS NOT NULL AND k.day >= ?2 AND ${ON_THE_DAY('g.at', 'g.round')}
         AND (k.day < ?3 OR g.about IN (SELECT value FROM json_each(?4)))
       GROUP BY g.player_id, g.about`, ids, since, today, known,
    );
  const sums = (rows: ReturnType<typeof guesses>, by: 'player_id' | 'about'): Reader[] => {
    const readers = new Map(people.map((person): [string, Reader] => [person.id, { id: person.id, right: 0, of: 0 }]));
    for (const row of rows) {
      const reader = readers.get(row[by])!;
      reader.right += row.right;
      reader.of += row.of;
    }
    return [...readers.values()].sort((a, b) => b.right - a.right || a.of - b.of);
  };
  const ever = guesses('');

  const picks = db.all<{ player_id: string; day: string; kept_id: number }>(
    `SELECT player_id, day, kept_id FROM packs
     WHERE player_id IN (SELECT value FROM json_each(?)) AND kept_id IS NOT NULL AND (day < ? OR (day = ? AND player_id IN (SELECT value FROM json_each(?))))
     ORDER BY day DESC`, ids, today, today, known,
  );
  const days = new Map(
    db
      .all<DailyRow>('SELECT * FROM dailies WHERE day IN (SELECT value FROM json_each(?))', JSON.stringify([...new Set(picks.map((pick) => pick.day))]))
      .map((row) => [row.day, row]),
  );
  return {
    member: true,
    ...summary(ctx, group, people),
    maker: group.made_by === player.id,
    number: five && numberOf(ctx, five.day),
    week: sums(guesses(dayOf(weekStart(ctx.now()))), 'player_id'),
    ever: sums(ever, 'player_id'),
    readBy: sums(ever, 'about'),
    pairs: pairsIn(picks),
    habits: habitsIn(picks, days),
    days: [...days.values()]
      .filter((row) => row.day < today)
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, DAYS)
      .map((row) => ({
        day: row.day,
        number: numberOf(ctx, row.day),
        cards: loadCards(ctx, parseIds(row.cards)).filter((card) => card.state !== 'pulled').map((card) => toBlind(ctx, card)),
        played: finished.has(row.day),
        picks: finished.has(row.day) ? picks.filter((pick) => pick.day === row.day).map((pick) => ({ id: pick.player_id, kept: pick.kept_id })) : [],
      })),
  };
}

type Picked = { player_id: string; day: string; kept_id: number };

/** For every two people: on how many of the days they both played did they keep the same picture? */
function pairsIn(picks: readonly Picked[]): Group['pairs'] {
  const pairs = new Map<string, Group['pairs'][number]>();
  const days = groupBy(picks, (pick) => pick.day);
  for (const day of days.values()) {
    for (const [index, one] of day.entries()) {
      for (const other of day.slice(index + 1)) {
        const [a, b] = [one.player_id, other.player_id].sort() as [string, string];
        const pair = pairs.get(`${a} ${b}`) ?? { a, b, same: 0, of: 0 };
        pair.of++;
        if (one.kept_id === other.kept_id) pair.same++;
        pairs.set(`${a} ${b}`, pair);
      }
    }
  }
  return [...pairs.values()].sort((one, other) => other.same / other.of - one.same / one.of || other.of - one.of);
}

/** What each person goes for, if they go for anything. */
function habitsIn(picks: readonly Picked[], days: ReadonlyMap<string, DailyRow>): Group['habits'] {
  const notes = new Map([...days].map(([day, row]) => [day, notesOf(row)]));
  return [...groupBy(picks, (pick) => pick.player_id)].flatMap(([id, kept]) => {
    const kinds = kept.flatMap((pick): Reaction[] => {
      const kind = notes.get(pick.day)?.[pick.kept_id]?.kind;
      return kind ? [kind] : [];
    });
    const [favourite, runnerUp] = [...groupBy(kinds, (kind) => kind)].map(([kind, all]) => ({ kind, times: all.length })).sort((a, b) => b.times - a.times);
    if (!favourite || kinds.length < HABIT || favourite.times < 2 || favourite.times === runnerUp?.times) return [];
    return [{ id, ...favourite, of: kinds.length }];
  });
}

/** A player is being erased, or folded into another: take them out of every group they were in. */
export function leaveAll(ctx: Context, playerId: string): void {
  const groups = ctx.db.all<{ group_id: number }>('SELECT group_id FROM members WHERE player_id = ?', playerId);
  ctx.db.run('DELETE FROM members WHERE player_id = ?', playerId);
  for (const { group_id: group } of groups) settle(ctx, group);
}

/** Two players turn out to be one person. They're in every group that either of them was in. */
export function mergeMembers(ctx: Context, from: string, into: string): void {
  const { db } = ctx;
  db.run(
    `INSERT INTO members (group_id, player_id, joined_at, left_at) SELECT group_id, ?2, joined_at, left_at FROM members WHERE player_id = ?1
     ON CONFLICT (group_id, player_id) DO UPDATE SET
       joined_at = MIN(joined_at, excluded.joined_at),
       left_at = CASE WHEN left_at IS NULL OR excluded.left_at IS NULL THEN NULL ELSE MAX(left_at, excluded.left_at) END`, from, into,
  );
  db.run('UPDATE groups SET made_by = ? WHERE made_by = ?', into, from);
  db.run('DELETE FROM members WHERE player_id = ?', from);
  // What one of them guessed about the other says nothing, and one person has one guess about each friend.
  db.run('DELETE FROM guesses WHERE player_id IN (?1, ?2) AND about IN (?1, ?2)', from, into);
  db.run('UPDATE OR IGNORE guesses SET player_id = ? WHERE player_id = ?', into, from);
  db.run('UPDATE OR IGNORE guesses SET about = ? WHERE about = ?', into, from);
  db.run('DELETE FROM guesses WHERE player_id = ?1 OR about = ?1', from);
}

