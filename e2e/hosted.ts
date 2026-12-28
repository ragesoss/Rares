/** A fixed answer for browser tests of hosted rounds. Never used by the game itself. */
import { rollOver } from '../src/server/daily.ts';
import { loadHouse } from '../src/server/hosts.ts';
import { loadPictures, openSite } from '../src/server/site.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { houseDay } from '../test/helpers.ts';

const world = { db: openDatabase(':memory:'), now: Date.now, random: Math.random, demo: false };
loadPictures(world);
loadHouse(world, [houseDay(1)]);
rollOver(world);
openSite(world, () => world.db.close());
