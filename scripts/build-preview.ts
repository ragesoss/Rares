/**
 * Builds a copy of the game that needs no server: the same engine in a browser tab, with a small set
 * of pictures and simulated players. Good for showing people what it's like. It collects no data.
 *
 *   npm run preview:build -- --pictures some/folder --out dist-preview
 *
 * Pictures are read from the folder as <M-number>.jpg. Missing ones are fetched from Commons first.
 */
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import react from '@vitejs/plugin-react';
import { build } from 'vite';
import { CROWD_SIZE, type PreviewCard, dump, passTime, tastes } from '../src/preview/world.ts';
import type { Context } from '../src/server/context.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import { type HouseFive, loadHouse } from '../src/server/hosts.ts';
import { ROOT, USER_AGENT, readLines } from '../src/server/site.ts';
import { addCards } from '../src/server/cards.ts';
import { dayOf, dayStart, imageUrl } from '../src/shared/rules.ts';

/** How many days have gone by, and which of the house's were the last of them. */
const DAYS = 8;
const BEHIND = [2, 6, 9, 12];
/** The house's days for today and right after. From then on, the crowd takes over. */
const AHEAD = [1, 3, 4];

const { values } = parseArgs({ options: { pictures: { type: 'string', default: `${ROOT}data/pictures` }, out: { type: 'string', default: `${ROOT}dist-preview` } } });
const house = readLines<HouseFive>('house.ndjson').filter((five) => [...BEHIND, ...AHEAD].includes(five.number));
const cards: PreviewCard[] = [
  ...readLines<PreviewCard>('preview.ndjson'),
  // Nobody knows yet how much people will like these, so it's anybody's guess.
  ...house.flatMap((five) => five.cards).map((card) => ({ ...card, appeal: gaussian(seeded(card.id)) * 0.6, suit: card.kind, launch: 0 })),
];
const pictureOf = (card: PreviewCard) => `${values.pictures}/${card.id}.jpg`;

mkdirSync(values.pictures, { recursive: true });
for (const card of cards.filter((entry) => !existsSync(pictureOf(entry)))) {
  for (;;) {
    const response = await fetch(imageUrl(card, 960), { headers: { 'User-Agent': USER_AGENT } });
    if (response.ok) {
      writeFileSync(pictureOf(card), Buffer.from(await response.arrayBuffer()));
      break;
    }
    if (response.status !== 429) throw new Error(`${card.title}: ${response.status}`);
    await new Promise((done) => setTimeout(done, (Number(response.headers.get('retry-after')) || 30) * 1_000));
  }
}

// Some days of simulated play, so there are winners, finders and rarities to look at.
const DAY = 86_400_000;
const today = dayOf(Date.now());
let clock = dayStart(today) - DAYS * DAY + 10 * 3_600_000;
const ctx: Context = { db: openDatabase(':memory:'), now: () => clock, random: seeded(11), demo: true };
addCards(ctx, cards.filter((card) => !house.some((five) => five.cards.some((other) => other.id === card.id))));
const crowd = createCrowd(ctx, CROWD_SIZE, tastes(cards));
while (dayOf(clock) < today) {
  const left = (dayStart(today) - dayStart(dayOf(clock))) / DAY;
  if (left === BEHIND.length) loadHouse(ctx, house.filter((five) => BEHIND.includes(five.number)));
  crowd.playToday(0.8);
  for (let pack = 0; pack < 24; pack++) {
    passTime(ctx, crowd, 1);
    clock += 1_500_000;
  }
  clock = dayStart(dayOf(clock)) + DAY + 10 * 3_600_000;
}
clock = dayStart(today) + 1_000;
loadHouse(ctx, house.filter((five) => AHEAD.includes(five.number)));
crowd.playToday(0.6);

await build({
  configFile: false,
  root: `${ROOT}src/preview`,
  base: './',
  publicDir: false,
  plugins: [react()],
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
const days = ctx.db.all<{ day: string; host: string }>('SELECT day, host FROM dailies ORDER BY day');
console.log(`${days.length} days: ${days.map((row) => (JSON.parse(row.host) as { kind: string }).kind).join(', ')}`);
console.log(`${cards.length} pictures: ${tiers.map((row) => `${row.cards} ${row.state} at ${row.tier}`).join(', ')}`);
