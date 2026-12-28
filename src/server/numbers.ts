/**
 * What the person running the game needs to know: do people come back, do groups last, and does one group
 * lead to another? Worked out from what was played, so nobody is followed around for it. Simulated
 * players don't count, and groups are numbered, because their names are nobody else's business.
 */
import { addDays, dayOf, dayStart } from '../shared/rules.ts';
import type { Numbers } from '../shared/types.ts';
import type { Context } from './context.ts';
import { numberOf, rollOver } from './daily.ts';
import { houseDays } from './hosts.ts';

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

  // What somebody does about a day that is already over is nice, but it doesn't mean they came back for it.
  const days = Array.from({ length: DAYS }, (_, index) => {
    const day = addDays(today, index + 1 - DAYS);
    const end = dayStart(addDays(day, 1));
    const { plays, back } = db.get<{ plays: number; back: number }>(
      `SELECT COUNT(*) AS plays, COUNT(b.id) AS back FROM packs a LEFT JOIN packs b ON b.day = ?2 AND b.player_id = a.player_id AND b.played_at < ?3
       WHERE a.day = ?1 AND a.kept_id IS NOT NULL AND a.played_at < ?4 AND a.player_id NOT IN (SELECT id FROM players WHERE simulated = 1)`,
      day, addDays(day, -1), dayStart(day), end,
    )!;
    const { guesses } = db.get<{ guesses: number }>(
      `SELECT COUNT(*) AS guesses FROM guesses
       WHERE round = ? AND card_id IS NOT NULL AND at < ? AND player_id NOT IN (SELECT id FROM players WHERE simulated = 1)`, day, end,
    )!;
    return { day, plays, guesses, back };
  });

  const regulars = db.get<{ of: number; still: number }>(
    `SELECT COUNT(*) AS of, COALESCE(SUM(EXISTS (SELECT 1 FROM packs WHERE player_id = p.id AND played_at >= ?1)), 0) AS still
     FROM players p WHERE p.simulated = 0 AND EXISTS (SELECT 1 FROM packs WHERE player_id = p.id AND played_at < ?1)`, weekAgo,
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
    house: houseDays(ctx),
  };
}

/** In SQL: when the day began that this moment falls in. */
const dayAround = (at: string) => `((${at} - 28800000) / 86400000 * 86400000 + 28800000)`;

/** Every group, and how many of its people played on each of its first fourteen days. */
function groups(ctx: Context, today: string): Numbers['groups']['list'] {
  const { db } = ctx;
  const all = db.all<{ id: number; grew_from: number | null; made_at: number; people: number }>(
    `SELECT id, grew_from, made_at, (SELECT COUNT(*) FROM members WHERE group_id = g.id AND left_at IS NULL) AS people
     FROM groups g WHERE simulated = 0 ORDER BY id`,
  );
  const played = new Map(
    db
      .all<{ id: number; nth: number; people: number }>(
        `SELECT g.id, (${dayAround('k.played_at')} - g.began) / 86400000 AS nth, COUNT(*) AS people
         FROM (SELECT id, ${dayAround('made_at')} AS began FROM groups WHERE simulated = 0) g
         CROSS JOIN members m ON m.group_id = g.id
         CROSS JOIN packs k ON k.player_id = m.player_id AND k.played_at >= g.began AND k.played_at < g.began + ${DAYS} * 86400000
         WHERE k.day = date((k.played_at - 28800000) / 1000, 'unixepoch') AND k.kept_id IS NOT NULL
           AND m.joined_at < ${dayAround('k.played_at')} + 86400000 AND (m.left_at IS NULL OR m.left_at >= ${dayAround('k.played_at')} + 86400000)
         GROUP BY g.id, nth`,
      )
      .map((row) => [`${row.id} ${row.nth}`, row.people]),
  );
  return all.map((group) => {
    const made = dayOf(group.made_at);
    const days: number[] = [];
    for (let day = made; day <= today && days.length < DAYS; day = addDays(day, 1)) days.push(played.get(`${group.id} ${days.length}`) ?? 0);
    return { id: group.id, made, people: group.people, grewFrom: group.grew_from, days };
  });
}
