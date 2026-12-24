/** Puts the game on a port: the built front end, the API, and headers that let browsers cache what they can. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { createApp } from './app.ts';
import { type NewCard, isGone } from './commons.ts';
import type { Context } from './context.ts';
import { networkOf } from './limits.ts';
import { addCards } from './stock.ts';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** Commons asks automated clients to say who they are and how to reach them. Only the operator knows that. */
export const USER_AGENT = process.env.WIKIMEDIA_USER_AGENT ?? 'Rares/1.0';
export function checkUserAgent(): void {
  if (process.env.WIKIMEDIA_USER_AGENT) return;
  console.warn('Set WIKIMEDIA_USER_AGENT to a name with contact details, such as "Rares/1.0 (https://your.site; you@your.site)". Wikimedia asks for it and may block clients without one.');
}

/** A fresh checkout has something to play before Commons has been asked for anything. */
export function loadStarterSet(ctx: Context): void {
  const path = `${ROOT}data/starter.ndjson`;
  if (!existsSync(path) || ctx.db.get('SELECT 1 FROM cards LIMIT 1')) return;
  const cards = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as NewCard);
  console.log(`Loaded ${addCards(ctx, cards)} cards from the starter set`);
}

export function openSite(ctx: Context, onClose: () => void): void {
  const { env } = process;
  const shellPath = `${ROOT}dist/index.html`;
  const shell = existsSync(shellPath) ? readFileSync(shellPath, 'utf8') : undefined;
  if (!shell) console.warn('No build found, so only the API is up. Run `npm run build` first, or use `npm run dev`.');

  const app = createApp({
    ctx,
    publicUrl: env.PUBLIC_URL,
    adminToken: env.ADMIN_TOKEN,
    wikimedia:
      env.WIKIMEDIA_CLIENT_ID && env.WIKIMEDIA_CLIENT_SECRET
        ? { clientId: env.WIKIMEDIA_CLIENT_ID, clientSecret: env.WIKIMEDIA_CLIENT_SECRET, userAgent: USER_AGENT }
        : undefined,
    isGone: env.RESTOCK === 'off' ? undefined : (card) => isGone(card, { userAgent: USER_AGENT }),
    clientAddress: (c) => {
      const address = env.TRUST_PROXY ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() : getConnInfo(c).remote.address;
      return address && networkOf(address);
    },
    shell,
  });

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
  const server = serve({ fetch: site.fetch, port, hostname: env.HOST ?? '0.0.0.0' }, () => console.log(`Rares is open at http://localhost:${port}`));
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
