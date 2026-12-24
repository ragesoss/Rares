/**
 * Fetches cards from Commons ahead of time. The server does this by itself as it runs, so you only
 * need this to fill a new database faster or to make a new starter set.
 *
 *   npm run stock -- --level 1000                      fill the database until each theme has 1,000 unseen cards
 *   npm run stock -- --level 200 --out starter.ndjson  write cards to a file instead
 */
import { appendFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { CommonsBusy } from '../src/server/commons.ts';
import type { Context } from '../src/server/context.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { ROOT, USER_AGENT, checkUserAgent } from '../src/server/site.ts';
import { addCards } from '../src/server/cards.ts';
import { DEFAULT_LEVELS, nextSearch, runSearch } from '../src/server/stock.ts';

const { values } = parseArgs({ options: { level: { type: 'string', default: '400' }, out: { type: 'string' } } });
checkUserAgent();
const levels = { ...DEFAULT_LEVELS, fresh: Number(values.level), controls: Math.min(DEFAULT_LEVELS.controls, Number(values.level)) };
const db = openDatabase(values.out ? ':memory:' : (process.env.DATABASE_PATH ?? `${ROOT}data/rares.db`));
const ctx: Context = { db, now: Date.now, random: Math.random, demo: false };
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

let failures = 0;
for (let search = nextSearch(ctx, levels); search; search = nextSearch(ctx, levels)) {
  try {
    const { fetched, accepted } = await runSearch(search, { userAgent: USER_AGENT });
    const fresh = accepted.filter((card) => !db.get('SELECT 1 FROM cards WHERE id = ?', card.id));
    addCards(ctx, fresh);
    if (values.out && fresh.length > 0) appendFileSync(values.out, fresh.map((card) => `${JSON.stringify(card)}\n`).join(''));
    console.log(`${fresh.length} new of ${fetched} from ${search.vein || (search.theme === 'wild' ? 'anywhere' : search.theme)}`);
    failures = 0;
    await pause(2_000);
  } catch (error) {
    const busy = error instanceof CommonsBusy;
    if (!busy && ++failures === 5) throw error;
    const seconds = busy ? error.retryAfter + 1 : 10 * failures;
    console.log(`${busy ? 'Commons is busy' : `Can’t reach Commons (${(error as Error).message})`}. Trying again in ${seconds} seconds.`);
    await pause(seconds * 1_000);
  }
}
db.close();
