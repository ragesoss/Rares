/**
 * Does the ladder find good pictures? Gives every card a hidden "true" appeal, lets a crowd of
 * simulated players with their own noisy tastes loose on the real engine, and checks who rose.
 *
 *   npm run simulate -- --players 60 --days 30 --packs 12 --noise 1 --careless 0.1
 */
import { parseArgs } from 'node:util';
import { TIERS, addDays, dayStart } from '../src/shared/rules.ts';
import { THEMES } from '../src/shared/themes.ts';
import type { NewCard } from '../src/server/commons.ts';
import type { Context } from '../src/server/context.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { crowned } from '../src/server/daily.ts';
import { addCards } from '../src/server/stock.ts';

const { values } = parseArgs({
  options: {
    players: { type: 'string', default: '60' },
    days: { type: 'string', default: '30' },
    packs: { type: 'string', default: '12' },
    noise: { type: 'string', default: '1' },
    careless: { type: 'string', default: '0.1' },
    seed: { type: 'string', default: '1' },
  },
});
const [players, days, packsEach, noise, careless, seed] = [
  values.players, values.days, values.packs, values.noise, values.careless, values.seed,
].map(Number) as [number, number, number, number, number, number];

const random = seeded(seed);
let day = '2026-01-01';
let clock = dayStart(day) + 6 * 3_600_000;
const ctx: Context = { db: openDatabase(':memory:'), now: () => clock, random, demo: true };

const appeal = new Map<number, number>();
let nextId = 1;
function stock(theme: string, count: number, featured = false) {
  addCards(ctx, Array.from({ length: count }, (): NewCard => {
    const id = nextId++;
    // Featured Pictures are the best of Commons; put them around the top few percent.
    appeal.set(id, featured ? 1.8 + 0.6 * gaussian(random) : gaussian(random));
    return {
      id, title: `File:${id}.jpg`, name: String(id), description: '', author: `Author ${id}`, license: 'CC0', licenseUrl: null, made: '',
      original: 'x', thumb: null, width: 3000, height: 2000, theme: theme as NewCard['theme'], vein: `v${id % 40}`, categories: [],
      used: 0, usedOn: [], badge: featured ? 'featured' : null, uploadedAt: '2020-01-01T00:00:00Z',
    };
  }));
}
const restock = () => {
  for (const theme of THEMES) {
    const { fresh } = ctx.db.get<{ fresh: number }>(`SELECT COUNT(*) AS fresh FROM cards WHERE theme = ? AND state = 'pool' AND tier = 0 AND held_by IS NULL`, theme.id)!;
    if (fresh < 400) stock(theme.id, 400 - fresh);
  }
};
stock('wild', 300, true);
restock();

const crowd = await createCrowd(ctx, players, { appeal: (id) => appeal.get(id)!, noise, careless });
const started = performance.now();
let climbingPacks = 0;
let total = 0;
for (let d = 0; d < days; d++) {
  crowd.playDaily(0.6);
  for (let i = 0; i < players * packsEach; i++) {
    crowd.playOne();
    clock += Math.floor((14 * 3_600_000) / (players * packsEach));
    if (i % 100 === 0) restock();
  }
  day = addDays(day, 1);
  clock = dayStart(day) + 6 * 3_600_000;
}
const played = ctx.db.all<{ tier: number; packs: number }>('SELECT tier, COUNT(*) AS packs FROM packs WHERE played_at IS NOT NULL AND day IS NULL GROUP BY tier');
for (const row of played) {
  total += row.packs;
  if (row.tier > 0) climbingPacks += row.packs;
}
crowd.playDaily(0);

const looked = ctx.db.all<{ id: number; tier: number }>(`SELECT id, tier FROM cards WHERE (tier > 0 OR state = 'out') AND badge IS NULL`);
const ranked = looked.map((card) => appeal.get(card.id)!).sort((a, b) => a - b);
const percentile = (value: number) => (100 * ranked.findIndex((entry) => entry >= value)) / ranked.length;
const median = (list: number[]) => list.toSorted((a, b) => a - b)[Math.floor(list.length / 2)] ?? NaN;

console.log(`${players} players × ${packsEach} packs × ${days} days = ${total} packs over ${looked.length} pictures (${Math.round(performance.now() - started)} ms)`);
console.log(`${Math.round((100 * climbingPacks) / total)}% of packs held climbing cards\n`);
console.table(TIERS.map((tier) => {
  const cards = looked.filter((card) => card.tier === tier.id);
  const places = cards.map((card) => percentile(appeal.get(card.id)!));
  return {
    tier: tier.name,
    cards: cards.length,
    'one in': cards.length ? Math.round(looked.length / cards.length) : '—',
    'median percentile': cards.length ? Number(median(places).toFixed(1)) : '—',
    'in true top 5%': cards.length ? `${Math.round((100 * places.filter((place) => place >= 95).length) / cards.length)}%` : '—',
  };
}));
const controls = ctx.db.get<{ met: number; kept: number }>(
  `SELECT COUNT(*) AS met, SUM(kept_id = control_id) AS kept FROM packs WHERE control_id IS NOT NULL AND played_at IS NOT NULL`,
)!;
console.log(`Featured Pictures were kept in ${Math.round((100 * controls.kept) / controls.met)}% of the ${controls.met} packs that hid one (chance is 20%)`);
console.log(`${crowned(ctx, 1_000).length} Daily Five winners in ${days} days`);
const waiting = ctx.db.get<{ waiting: number }>(`SELECT COUNT(*) AS waiting FROM cards WHERE state = 'pool' AND tier > 0`)!.waiting;
console.log(`${waiting} climbing cards still waiting for judges`);
