/**
 * The game with a simulated crowd, to see how it feels with other people around. Nothing is saved,
 * every page says the players aren't real, and their picks never reach the open data.
 *
 *   npm run build && npm run demo -- --players 50 --days 10
 */
import { parseArgs } from 'node:util';
import type { Context } from '../src/server/context.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { loadStarterSet, openSite } from '../src/server/site.ts';
import { dayOf, dayStart } from '../src/shared/rules.ts';

const { values } = parseArgs({ options: { players: { type: 'string', default: '50' }, days: { type: 'string', default: '10' } } });
const DAY = 86_400_000;
const days = Number(values.days);

let clock: number | null = dayStart(dayOf(Date.now())) - days * DAY;
const db = openDatabase(':memory:');
const ctx: Context = { db, now: () => clock ?? Date.now(), random: Math.random, demo: true };
loadStarterSet(ctx);

// Everybody roughly agrees on which cards are good, for reasons known only to a random number generator.
const crowd = await createCrowd(ctx, Number(values.players), { appeal: (id) => gaussian(seeded(id)), noise: 0.8 });
for (let day = 0; day < days; day++) {
  crowd.playDaily(0.7);
  for (let pack = 0; pack < Number(values.players); pack++) {
    crowd.playOne();
    clock += DAY / 2 / Number(values.players);
  }
  clock = dayStart(dayOf(clock)) + DAY;
}
clock = null;
crowd.playDaily(0.4);

openSite(ctx, () => db.close());
setInterval(() => crowd.playOne(), 4_000);
