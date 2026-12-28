/**
 * Draws what a program without fonts can't: the words and numbers for link previews, and the picture for
 * links that have no five of their own. Only needed again when the design changes. Uses the browser that
 * Playwright brings.
 *
 *   npm run art
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import type { NewCard } from '../src/server/commons.ts';
import { DISC, POSTER, drawPoster } from '../src/server/poster.ts';
import { ROOT, USER_AGENT, readLines } from '../src/server/site.ts';
import { imageUrl } from '../src/shared/rules.ts';

const font = readFileSync(`${ROOT}node_modules/@fontsource/shrikhand/files/shrikhand-latin-400-normal.woff2`).toString('base64');
const html = `<!doctype html><meta charset="utf-8"><style>
  @font-face { font-family: Shrikhand; src: url(data:font/woff2;base64,${font}); }
  * { box-sizing: border-box; margin: 0; }
  body { width: ${POSTER.width}px; height: ${POSTER.height + DISC.size}px; background: #fff; color: #1d1a5e; font: 400 74px/1.04 Shrikhand; position: relative; }
  main { height: ${POSTER.height}px; background: #ff9ec4; }
  h1 { position: absolute; left: 46px; top: 42px; font: inherit; letter-spacing: -0.5px; }
  h1 em { display: block; margin-top: 26px; font-style: normal; color: #1d1a5e; }
  p { position: absolute; left: 48px; top: ${POSTER.height - 96}px; font-size: 38px; color: #f0452c; }
  b { position: absolute; top: ${POSTER.height}px; width: ${DISC.size}px; height: ${DISC.size}px; background: #fff; display: grid; place-items: center; font: inherit; }
  i { width: ${2 * DISC.radius - 11}px; height: ${2 * DISC.radius - 11}px; border-radius: 50%; background: #f0452c; color: #fff; display: grid; place-items: center; font: 400 37px/1 Shrikhand; padding: 0 3px 2px 0; }
</style><main></main><h1>Five<br>pictures.<em>Guess<br>which.</em></h1><p>Rare Commons</p>
${[1, 2, 3, 4, 5].map((number, index) => `<b style="left:${index * DISC.size}px"><i>${number}</i></b>`).join('')}`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: POSTER.width, height: POSTER.height + DISC.size } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const art = await page.screenshot({ type: 'jpeg', quality: 96 });
await browser.close();
writeFileSync(`${ROOT}data/poster.jpg`, art);

// Use five evenly spaced files from the Commons starter set for the fallback poster.
const starter = readLines<NewCard>('starter.ndjson');
const files: Uint8Array[] = [];
for (let index = 0; index < 5; index++) {
  const card = starter[Math.floor(index * starter.length / 5)]!;
  const near = `${ROOT}data/pictures/${card.id}.jpg`;
  if (existsSync(near)) {
    files.push(readFileSync(near));
    continue;
  }
  const response = await fetch(imageUrl(card, 500), { headers: { 'User-Agent': USER_AGENT } });
  if (!response.ok) throw new Error(`${card.title}: ${response.status}`);
  files.push(new Uint8Array(await response.arrayBuffer()));
}
writeFileSync(`${ROOT}public/og.jpg`, drawPoster(art, files));
