/**
 * What the person running the game needs to know: do people come back, do groups last, and does one group
 * lead to another? Worked out from what was played, so nobody is followed around for it. Simulated
 * players don't count, and groups are numbered, because their names are nobody else's business.
 */
import { addDays, dayOf, dayStart } from '../shared/rules.ts';
import type { Numbers } from '../shared/types.ts';
import { type Context, groupBy } from './context.ts';
import { numberOf, rollOver } from './daily.ts';

const DAYS = 14;
const WEEK = 7;
/** A group plays when at least this many of its people do, on the same day. */
const TOGETHER = 2;
/** And it still plays when that happens this often in its second week. */
const OFTEN = 2;

export function numbers(ctx: Context): Numbers {
  const { db } = ctx;
  rollOver(ctx);
  const today = dayOf(ctx.now());
  const weekAgo = dayStart(addDays(today, 1 - WEEK));

  const days = Array.from({ length: DAYS }, (_, index) => {
    const day = addDays(today, index + 1 - DAYS);
    const { plays, back } = db.get<{ plays: number; back: number }>(
      `SELECT COUNT(*) AS plays, COUNT(b.id) AS back FROM packs a JOIN players p ON p.id = a.player_id AND p.simulated = 0
       LEFT JOIN packs b ON b.day = ?2 AND b.player_id = a.player_id AND b.played_at < ?3
       WHERE a.day = ?1 AND a.kept_id IS NOT NULL AND a.played_at < ?4`,
      day, addDays(day, -1), dayStart(day), dayStart(addDays(day, 1)),
    )!;
    const { guesses } = db.get<{ guesses: number }>(
      `SELECT COUNT(*) AS guesses FROM guesses g JOIN players p ON p.id = g.player_id AND p.simulated = 0
       WHERE g.round = ? AND g.card_id IS NOT NULL`, day,
    )!;
    return { day, plays, guesses, back };
  });

  const regulars = db.get<{ of: number; still: number }>(
    `SELECT COUNT(*) AS of, COALESCE(SUM(latest >= ?1), 0) AS still FROM (
       SELECT MIN(k.played_at) AS first, MAX(k.played_at) AS latest FROM packs k JOIN players p ON p.id = k.player_id
       WHERE p.simulated = 0 AND k.played_at IS NOT NULL GROUP BY k.player_id) WHERE first < ?1`, weekAgo,
  )!;

  const list = groups(ctx, today);
  const old = list.filter((group) => group.days.length === DAYS && addDays(group.made, DAYS) <= today);
  return {
    number: numberOf(ctx, today),
    days,
    regulars,
    groups: {
      list,
      secondWeek: { of: old.length, still: old.filter((group) => group.days.slice(WEEK).filter((played) => played >= TOGETHER).length >= OFTEN).length },
      grown: list.filter((group) => group.grewFrom !== null).length,
    },
    house: db.get<{ house: number }>('SELECT COUNT(*) AS house FROM fives WHERE house IS NOT NULL AND opened IS NULL')!.house,
  };
}

/** Every group, and how many of its people played on each of its first fourteen days. */
function groups(ctx: Context, today: string): Numbers['groups']['list'] {
  const { db } = ctx;
  const members = groupBy(
    db.all<{ group_id: number; player_id: string; joined_at: number; left_at: number | null }>('SELECT * FROM members'), (row) => row.group_id,
  );
  const played = new Set(
    db
      .all<{ player_id: string; day: string; played_at: number }>(
        'SELECT player_id, day, played_at FROM packs WHERE day IS NOT NULL AND kept_id IS NOT NULL AND player_id IN (SELECT player_id FROM members)',
      )
      .flatMap((row) => (dayOf(row.played_at) === row.day ? [`${row.player_id} ${row.day}`] : [])),
  );
  return db
    .all<{ id: number; grew_from: number | null; made_at: number }>('SELECT id, grew_from, made_at FROM groups WHERE simulated = 0 ORDER BY id')
    .map((group) => {
      const made = dayOf(group.made_at);
      const people = members.get(group.id) ?? [];
      const days: number[] = [];
      for (let day = made; day <= today && days.length < DAYS; day = addDays(day, 1)) {
        const there = people.filter((row) => dayOf(row.joined_at) <= day && (row.left_at === null || dayOf(row.left_at) > day));
        days.push(there.filter((row) => played.has(`${row.player_id} ${day}`)).length);
      }
      return { id: group.id, made, people: people.filter((row) => row.left_at === null).length, grewFrom: group.grew_from, days };
    });
}
