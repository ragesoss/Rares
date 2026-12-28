/** Puts the game on a port: the built front end, the API, and headers that let browsers cache what they can. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { type AppOptions, createApp } from './app.ts';
import { type NewCard, fetchFile, isGone, toNewCard } from './commons.ts';
import type { Context } from './context.ts';
import { PACK_SIZE } from '../shared/rules.ts';
import { type HouseFive, loadHouse } from './hosts.ts';
import { networkOf } from './limits.ts';
import { addCards } from './cards.ts';
import { createPoster } from './poster.ts';
import { peek } from './rounds.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Wikimedia wants to know who is asking and how to reach them. Only the operator can tell. */
export const USER_AGENT = process.env.WIKIMEDIA_USER_AGENT ?? 'RareCommons/1.0';
export function checkUserAgent(): void {
  if (process.env.WIKIMEDIA_USER_AGENT) return;
  console.warn('Set WIKIMEDIA_USER_AGENT to a name with contact details, such as "RareCommons/1.0 (https://your.site; you@your.site)". Without one Wikimedia hands out no pictures, so links to the game can’t show the day’s five, and searches may be cut off.');
}

/** An email address or a page, as something to put behind a link. */
export function contactLink(contact: string | undefined): string | undefined {
  if (!contact) return undefined;
  if (/^(https?:\/\/|mailto:)\S+$/i.test(contact)) return contact;
  if (/^[^\s@:]+@[^\s@]+$/.test(contact)) return `mailto:${contact}`;
  console.warn('CONTACT should be an email address or a web address, so it was left out.');
  return undefined;
}

export const readLines = <T>(file: string): T[] =>
  existsSync(`${ROOT}data/${file}`) ? readFileSync(`${ROOT}data/${file}`, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T) : [];

/** A fresh checkout has something to play before Commons has been asked for anything, and some days of its own to begin with. */
export function loadPictures(ctx: Context): void {
  const empty = !ctx.db.get('SELECT 1 FROM cards LIMIT 1');
  loadHouse(ctx, readLines<HouseFive>('house.ndjson'));
  if (empty) console.log(`Loaded ${addCards(ctx, readLines<NewCard>('starter.ndjson'))} cards from the starter set`);
}

export function openSite(ctx: Context, onClose: () => void, extras: Pick<AppOptions, 'welcome'> = {}): void {
  const { env } = process;
  const shellPath = `${ROOT}dist/index.html`;
  const shell = existsSync(shellPath) ? readFileSync(shellPath, 'utf8') : undefined;
  if (!shell) console.warn('No build found, so only the API is up. Run `npm run build` first, or use `npm run dev`.');

  const poster = createPoster({ art: `${ROOT}data/poster.jpg`, userAgent: USER_AGENT });
  const app = createApp({
    ctx,
    publicUrl: env.PUBLIC_URL,
    adminToken: env.ADMIN_TOKEN,
    contact: contactLink(env.CONTACT),
    wikimedia:
      env.WIKIMEDIA_CLIENT_ID && env.WIKIMEDIA_CLIENT_SECRET
        ? { clientId: env.WIKIMEDIA_CLIENT_ID, clientSecret: env.WIKIMEDIA_CLIENT_SECRET, userAgent: USER_AGENT }
        : undefined,
    ...(env.RESTOCK === 'off' ? {} : {
      isGone: (card) => isGone(card, { userAgent: USER_AGENT }),
      lookUp: async (title, vouched) => {
        const page = await fetchFile(title, { userAgent: USER_AGENT });
        return page && toNewCard(page, 'wild', '', { small: true, vouched });
      },
      poster,
    }),
    clientAddress: (c) => {
      const address = env.TRUST_PROXY ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() : getConnInfo(c).remote.address;
      return address && networkOf(address);
    },
    shell,
    ...extras,
  });

  if (env.RESTOCK !== 'off') {
    // Chats give up on a link's picture after a few seconds, so have today's ready before anybody asks.
    const warmUp = async () => {
      try {
        const cards = peek(ctx, 'today')?.cards ?? [];
        if (cards.length === PACK_SIZE) await poster(cards);
      } catch (error) {
        console.warn(`No picture for today’s link yet (${(error as Error).message})`);
      }
    };
    void warmUp();
    setInterval(() => void warmUp(), 600_000).unref();
  }

  const site = new Hono();
  site.use(compress());
  site.use('/assets/*', async (c, next) => {
    await next();
    if (c.res.ok) c.header('Cache-Control', 'public, max-age=31536000, immutable');
  });
  const files = serveStatic({ root: `${ROOT}dist` });
  site.use('*', (c, next) => (/\.\w+$/.test(c.req.path) && c.req.path !== '/index.html' ? files(c, next) : next()));
  site.route('/', app);

  const port = Number(env.PORT) || 8787;
  const server = serve({ fetch: site.fetch, port, hostname: env.HOST ?? '0.0.0.0' }, () => console.log(`Rare Commons is open at http://localhost:${port}`));
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      server.close(() => {
        onClose();
        process.exit(0);
      });
      setTimeout(() => process.exit(0), 5_000).unref();
    });
  }
}
