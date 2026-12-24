/**
 * The game with a simulated crowd, and four pretend friends for everyone who visits, to see how it
 * feels with other people around. Nothing is saved, every page says the players aren't real, and
 * their picks never reach the open data. Pictures that
 * have had their run go back in the box, so it never runs out.
 *
 *   npm run build && npm run demo -- --players 50 --days 10
 */
import { parseArgs } from 'node:util';
import { createFriends } from '../src/preview/friends.ts';
import { liveThrough, passTime } from '../src/preview/world.ts';
import type { Context } from '../src/server/context.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { loadPictures, openSite } from '../src/server/site.ts';
import { dayOf, dayStart } from '../src/shared/rules.ts';

const { values } = parseArgs({ options: { players: { type: 'string', default: '50' }, days: { type: 'string', default: '10' } } });
const players = Number(values.players);
const days = Number(values.days);

let clock: number | null = dayStart(dayOf(Date.now())) - days * 86_400_000;
const db = openDatabase(':memory:');
const ctx: Context = { db, now: () => clock ?? Date.now(), random: Math.random, demo: true };
loadPictures(ctx);

// Everybody roughly agrees on which cards are good, for reasons known only to a random number generator.
const appeal = (id: number) => gaussian(seeded(id));
const crowd = createCrowd(ctx, players, { appeal, noise: 0.8 });
liveThrough(ctx, crowd, { days, packs: players }, (time) => (clock = time));

const friends = createFriends(ctx, appeal);
openSite(ctx, () => db.close(), { welcome: friends.welcome });
setInterval(() => {
  crowd.playToday(0.01);
  friends.visit();
  passTime(ctx, crowd, 1);
}, 4_000);
