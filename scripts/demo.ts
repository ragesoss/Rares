/**
 * The game with a simulated crowd, to see how it feels with other people around. Nothing is saved,
 * every page says the players aren't real, and their picks never reach the open data. Pictures that
 * have had their run go back in the box, so it never runs out.
 *
 *   npm run build && npm run demo -- --players 50 --days 10
 */
import { parseArgs } from 'node:util';
import { liveThrough, passTime } from '../src/preview/world.ts';
import type { Context } from '../src/server/context.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { loadStarterSet, openSite } from '../src/server/site.ts';
import { dayOf, dayStart } from '../src/shared/rules.ts';

const { values } = parseArgs({ options: { players: { type: 'string', default: '50' }, days: { type: 'string', default: '10' } } });
const players = Number(values.players);
const days = Number(values.days);

let clock: number | null = dayStart(dayOf(Date.now())) - days * 86_400_000;
const db = openDatabase(':memory:');
const ctx: Context = { db, now: () => clock ?? Date.now(), random: Math.random, demo: true };
loadStarterSet(ctx);

// Everybody roughly agrees on which cards are good, for reasons known only to a random number generator.
const crowd = await createCrowd(ctx, players, { appeal: (id) => gaussian(seeded(id)), noise: 0.8 });
liveThrough(ctx, crowd, { days, packs: players }, (time) => (clock = time));

openSite(ctx, () => db.close());
setInterval(() => {
  crowd.playDaily(0.01);
  passTime(ctx, crowd, 1);
}, 4_000);
