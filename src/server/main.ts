import type { Context } from './context.ts';
import { rollOver } from './daily.ts';
import { openDatabase } from './db-node.ts';
import { ROOT, USER_AGENT, checkUserAgent, loadStarterSet, openSite } from './site.ts';
import { DEFAULT_LEVELS, startRestocking } from './stock.ts';

const { env } = process;
const db = openDatabase(env.DATABASE_PATH ?? `${ROOT}data/rares.db`);
const ctx: Context = { db, now: Date.now, random: Math.random, demo: false };

loadStarterSet(ctx);
rollOver(ctx);
openSite(ctx, () => db.close());
if (env.RESTOCK !== 'off') {
  checkUserAgent();
  startRestocking(ctx, {
    userAgent: USER_AGENT,
    levels: { ...DEFAULT_LEVELS, fresh: Number(env.STOCK_LEVEL) || DEFAULT_LEVELS.fresh },
    log: (line) => console.log(line),
  });
}
