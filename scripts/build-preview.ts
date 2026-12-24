/**
 * Builds a copy of the game that needs no server: the same engine in a browser tab, with a small set
 * of pictures and simulated players. Good for showing people what it's like. It collects no data.
 *
 *   npm run preview:build -- --pictures some/folder --out dist-preview
 *
 * Pictures are read from the folder as <M-number>.jpg. Missing ones are fetched from Commons first.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { CROWD_SIZE, type PreviewCard, dump, goRound, tastes } from '../src/preview/world.ts';
import type { Context } from '../src/server/context.ts';
import { createCrowd, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { ROOT, USER_AGENT } from '../src/server/site.ts';
import { addCards } from '../src/server/stock.ts';
import { dayOf, dayStart } from '../src/shared/rules.ts';

const { values } = parseArgs({ options: { pictures: { type: 'string', default: `${ROOT}data/pictures` }, out: { type: 'string', default: `${ROOT}dist-preview` } } });
const cards = readFileSync(`${ROOT}data/preview.ndjson`, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as PreviewCard);
const pictureOf = (card: PreviewCard) => `${values.pictures}/${card.id}.jpg`;

mkdirSync(values.pictures, { recursive: true });
for (const card of cards.filter((entry) => !existsSync(pictureOf(entry)))) {
  for (;;) {
    const response = await fetch(card.thumb ?? card.original, { headers: { 'User-Agent': USER_AGENT } });
    if (response.ok) {
      writeFileSync(pictureOf(card), Buffer.from(await response.arrayBuffer()));
      break;
    }
    if (response.status !== 429) throw new Error(`${card.title}: ${response.status}`);
    await new Promise((done) => setTimeout(done, (Number(response.headers.get('retry-after')) || 30) * 1_000));
  }
}

// Eight days of simulated play, so there are winners, finders and rarities to look at.
const DAY = 86_400_000;
const today = dayOf(Date.now());
let clock = dayStart(today) - 8 * DAY + 10 * 3_600_000;
const ctx: Context = { db: openDatabase(':memory:'), now: () => clock, random: seeded(11), demo: true };
addCards(ctx, cards);
const crowd = await createCrowd(ctx, CROWD_SIZE, tastes(cards));
while (dayOf(clock) < today) {
  crowd.playDaily(0.8);
  for (let pack = 0; pack < 24; pack++) {
    crowd.playOne();
    // With so few pictures, a card that lost still deserves another go. Otherwise nothing gets far.
    ctx.db.run(`UPDATE cards SET state = 'pool' WHERE state = 'out' AND tier BETWEEN 1 AND 3`);
    goRound(ctx);
    clock += 1_500_000;
  }
  clock = dayStart(dayOf(clock)) + DAY + 10 * 3_600_000;
}
clock = dayStart(today) + 1_000;
crowd.playDaily(0.6);

await build({
  configFile: false,
  root: `${ROOT}src/preview`,
  base: './',
  publicDir: false,
  plugins: [react()],
  define: { __PICTURES__: String(cards.length) },
  logLevel: 'error',
  build: { outDir: values.out, emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2_000 },
});
mkdirSync(`${values.out}/img`, { recursive: true });
for (const card of cards) copyFileSync(pictureOf(card), `${values.out}/img/${card.id}.jpg`);
writeFileSync(
  `${values.out}/world.json`,
  JSON.stringify({ snapshot: dump(ctx.db, today), tastes: cards.map(({ id, appeal, suit }) => ({ id, appeal, suit })) }),
);
const tiers = ctx.db.all<{ state: string; tier: number; cards: number }>('SELECT state, tier, COUNT(*) AS cards FROM cards GROUP BY state, tier ORDER BY tier, state');
console.log(`${cards.length} pictures: ${tiers.map((row) => `${row.cards} ${row.state} at ${row.tier}`).join(', ')}`);
