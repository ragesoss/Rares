import { type Context as Http, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { PACK_SIZE, isChoiceList, isReaction } from '../shared/rules.ts';
import type { Config, Stats, Table } from '../shared/types.ts';
import { loadCards } from './cards.ts';
import { type Context, GameError } from './context.ts';
import { crowned, dailyResult, dailyState, playDaily, rollOver } from './daily.ts';
import type { CardRow, PlayerRow } from './db.ts';
import { REPORT_REASONS, type ReportReason, cardStory, exportCsv, gallery, pull, report, resolveReport, reviewQueue, stats } from './gallery.ts';
import { createLimiter } from './limits.ts';
import { type WikimediaLogin, beginLogin, finishLogin } from './oauth.ts';
import { friendPack, playFriendPack } from './friends.ts';
import { dealTable, playPack, redeal, swapPack } from './packs.ts';
import { dailyFeed, metaFor, renderShell } from './pages.ts';
import {
  adoptWikimedia, authenticate, binder, createLink, feed, forget, goByOwnName, leaders, me, profile, readFeed, redeemLink, register, rename, setTopFive, signOut,
} from './players.ts';

/** Where a browser keeps its session. Cookies on the web; the in-browser preview supplies its own. */
export interface Sessions {
  read(c: Http): string | undefined;
  write(c: Http, token: string): void;
  clear(c: Http): void;
}

export interface AppOptions {
  ctx: Context;
  /**
   * The address people use, e.g. https://rares.example. Worked out from each request when absent.
   * Null for a copy that lives inside one browser, which hides everything that needs a link.
   */
  publicUrl?: string | null;
  adminToken?: string;
  wikimedia?: WikimediaLogin;
  /** Asks Commons whether a picture still exists. Without it, "won't load" is taken as the player's own trouble. */
  isGone?(card: CardRow): Promise<boolean>;
  sessions?: Sessions;
  /** The caller's address, for limiting sign-ups. Kept in memory for an hour at most, never stored. */
  clientAddress?(c: Http): string | undefined;
  /** Built index.html. Without it the app serves only the API. */
  shell?: string;
  imageHosts?: string[];
}

const COOKIE = 'rares';
const YEAR = 365 * 86_400;

export function createApp(options: AppOptions): Hono {
  const { ctx } = options;
  const allow = createLimiter(ctx.now);
  const origin = (c: Http) => options.publicUrl?.replace(/\/$/, '') ?? new URL(c.req.url).origin;
  const isHttps = (c: Http) => origin(c).startsWith('https:');
  const address = (c: Http) => options.clientAddress?.(c) ?? 'unknown';
  const cookie = (c: Http) => ({ httpOnly: true, sameSite: 'Lax', secure: isHttps(c), path: '/' }) as const;
  const sessions: Sessions = options.sessions ?? {
    read: (c) => getCookie(c, COOKIE),
    write: (c, token) => setCookie(c, COOKIE, token, { ...cookie(c), maxAge: YEAR }),
    clear: (c) => void deleteCookie(c, COOKIE, cookie(c)),
  };

  const current = (c: Http) => authenticate(ctx, sessions.read(c));
  const required = async (c: Http): Promise<PlayerRow> => {
    const player = await current(c);
    if (!player) throw new GameError(401, 'session', 'We’ve lost track of who you are, so here’s a new binder. If that keeps happening, your browser may be blocking cookies.');
    if (c.req.method !== 'GET' && !allow(`act:${player.id}`, 120, 60_000)) {
      throw new GameError(429, 'slow', 'Slow down a little. The pictures aren’t going anywhere.');
    }
    return player;
  };
  const config = (c: Http): Config => ({ demo: ctx.demo, wikimediaLogin: options.wikimedia !== undefined, shareUrl: options.publicUrl === null ? null : origin(c) });
  const table = (c: Http, player: PlayerRow): Table => {
    rollOver(ctx);
    const packs = dealTable(ctx, player);
    return { at: ctx.now(), me: me(ctx, player.id), packs, config: config(c) };
  };

  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof GameError) return c.json({ error: error.code, message: error.message }, error.status);
    if (error instanceof SyntaxError) return c.json({ error: 'json', message: 'That request was garbled.' }, 400);
    console.error(error);
    return c.json({ error: 'server', message: 'Something broke on our side. Try again in a moment.' }, 500);
  });

  app.use(
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:', ...(options.imageHosts ?? ['https://upload.wikimedia.org', 'https://thumb.wikimedia.org'])],
        styleSrc: ["'self'", "'unsafe-inline'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
      referrerPolicy: 'strict-origin-when-cross-origin',
      // Commons serves images without the headers this would demand of them.
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use('/api/*', bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json({ error: 'size', message: 'That request was far too big.' }, 413) }));

  // Browsers say where a request came from; anything that changes state must come from us.
  app.use('/api/*', async (c, next) => {
    const from = c.req.header('origin');
    if (c.req.method !== 'GET' && from && from !== origin(c) && from !== new URL(c.req.url).origin) {
      throw new GameError(403, 'origin', 'That request came from another site.');
    }
    await next();
    c.header('Cache-Control', 'no-store');
  });

  // ── Playing ───────────────────────────────────────────────────────────────

  app.get('/api/table', async (c) => {
    let player = await current(c);
    if (player) {
      // Browsers throw old cookies away, however often they were used. This starts the year again.
      sessions.write(c, sessions.read(c)!);
    } else {
      // Every new player is dealt fifteen cards. A room full of people is welcome; a script gets a trickle.
      const from = address(c);
      if (from !== 'unknown' && !(allow(`joining:${from}`, 100, 300_000) && allow(`join:${from}`, 300, 3_600_000))) {
        throw new GameError(429, 'crowd', 'A lot of new players just arrived from your network. Try again in a while.');
      }
      const session = await register(ctx);
      sessions.write(c, session.token);
      player = session.player;
    }
    return c.json(table(c, player));
  });

  app.post('/api/packs/:id/play', async (c) => {
    const player = await required(c);
    const body = await readObject(c);
    const { choices, reaction } = body;
    if (!isChoiceList(choices) || !(reaction === null || isReaction(reaction))) {
      throw new GameError(400, 'play', 'That is not how you play a pack.');
    }
    const reveal = playPack(ctx, player, c.req.param('id'), { choices, reaction, ms: readTimes(body.ms) });
    return c.json({ ...reveal, table: table(c, player) });
  });

  app.post('/api/table', async (c) => {
    const player = await required(c);
    if (!allow(`deal:${player.id}`, 40, 60_000)) throw new GameError(429, 'slow', 'The dealer needs a moment.');
    redeal(ctx, player);
    return c.json(table(c, player));
  });

  app.get('/api/shared/:id', async (c) => c.json(friendPack(ctx, await required(c), c.req.param('id'))));
  app.post('/api/shared/:id', async (c) => {
    const player = await required(c);
    const { choices, reaction, ms } = await readObject(c);
    if (!isChoiceList(choices) || !isReaction(reaction)) throw new GameError(400, 'play', 'That is not how you play a pack.');
    const reveal = playFriendPack(ctx, player, c.req.param('id'), { choices, reaction, ms: readTimes(ms) });
    return c.json({ ...reveal, table: table(c, player) });
  });

  /** A picture that wouldn't load. Whoever it was won't be dealt it again; everyone else only if Commons still has it. */
  const reportBroken = async (player: PlayerRow, id: number): Promise<{ pulled: boolean }> => {
    const card = loadCards(ctx, [id])[0];
    if (!card) throw new GameError(404, 'card', 'There is no card here.');
    ctx.db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, id);
    const gone = allow(`broken:${player.id}`, 20, 3_600_000) && ((await options.isGone?.(card)) ?? false);
    if (gone) pull(ctx, id);
    return { pulled: gone };
  };

  app.post('/api/reports', async (c) => {
    const player = await required(c);
    const { card, reason, pack } = await readObject(c);
    if (typeof card !== 'number' || (reason !== 'broken' && !REPORT_REASONS.includes(reason as ReportReason))) {
      throw new GameError(400, 'report', 'Say which card and why.');
    }
    const result = reason === 'broken' ? await reportBroken(player, card) : report(ctx, player, card, reason as ReportReason);
    if (typeof pack === 'string') swapPack(ctx, player, pack);
    return c.json({ ...result, table: table(c, player) });
  });

  // ── The Daily Five ────────────────────────────────────────────────────────

  app.get('/api/daily', async (c) => c.json(dailyState(ctx, await required(c))));
  app.get('/api/dailies', (c) => {
    rollOver(ctx);
    return c.json(crowned(ctx, 60));
  });
  app.get('/api/daily/:day', async (c) => c.json(dailyResult(ctx, await current(c), c.req.param('day'))));
  app.post('/api/daily/:day', async (c) => {
    const player = await required(c);
    const { choices, reaction, ms, cards } = await readObject(c);
    if (!isChoiceList(choices) || !isReaction(reaction)) throw new GameError(400, 'play', 'That is not how you play a pack.');
    return c.json(playDaily(ctx, player, c.req.param('day'), { choices, reaction, ms: readTimes(ms), cards: Array.isArray(cards) ? cards : undefined }));
  });

  // ── Players ───────────────────────────────────────────────────────────────

  app.get('/api/me', async (c) => c.json(me(ctx, (await required(c)).id)));
  app.get('/api/feed', async (c) => c.json(feed(ctx, await required(c))));
  app.post('/api/feed', async (c) => {
    const player = await required(c);
    const { read } = await readObject(c);
    if (typeof read !== 'number' || !Number.isInteger(read)) throw new GameError(400, 'feed', 'Read up to where?');
    readFeed(ctx, player, read);
    return c.json({ ok: true });
  });
  app.get('/api/binder', async (c) => c.json(binder(ctx, (await required(c)).id)));
  app.put('/api/binder/top', async (c) => {
    const player = await required(c);
    const { cards } = await readObject(c);
    if (!Array.isArray(cards) || !cards.every((id): id is number => Number.isInteger(id))) {
      throw new GameError(400, 'slots', 'A top five is a list of cards.');
    }
    setTopFive(ctx, player, cards);
    return c.json({ ok: true });
  });
  app.post('/api/me/name', async (c) => {
    const player = await required(c);
    rename(ctx, player);
    return c.json(me(ctx, player.id));
  });
  app.post('/api/me/name/wikimedia', async (c) => {
    const player = await required(c);
    goByOwnName(ctx, player);
    return c.json(me(ctx, player.id));
  });
  app.post('/api/me/link', async (c) => {
    const token = await createLink(ctx, await required(c));
    return c.json({ url: `${origin(c)}/binder#link=${token}`, token });
  });
  app.post('/api/link', async (c) => {
    const { token, sure } = await readObject(c);
    if (!allow(`link:${address(c)}`, 20, 600_000)) throw new GameError(429, 'slow', 'Too many tries. Wait ten minutes.');
    const session = await redeemLink(ctx, String(token), await current(c), sure === true);
    sessions.write(c, session.token);
    return c.json(table(c, session.player));
  });
  app.post('/api/me/signout', async (c) => {
    await signOut(ctx, sessions.read(c));
    sessions.clear(c);
    return c.json({ ok: true });
  });
  app.post('/api/me/forget', async (c) => {
    forget(ctx, await required(c));
    sessions.clear(c);
    return c.json({ ok: true });
  });
  app.get('/api/players/:id', (c) => c.json(profile(ctx, c.req.param('id'))));
  app.get('/api/leaders', (c) => c.json(leaders(ctx, c.req.query('span') === 'all' ? 'all' : 'week')));

  // ── Looking around ────────────────────────────────────────────────────────

  app.get('/api/gallery', (c) => {
    const query = c.req.query();
    return c.json(
      gallery(ctx, {
        gems: query.gems === '1',
        suit: query.suit,
        theme: query.theme,
        tier: Number(query.tier) || undefined,
        sort: query.sort,
        offset: Number(query.offset) || 0,
      }),
    );
  });
  app.get('/api/cards/:id', async (c) => c.json(cardStory(ctx, Number(c.req.param('id')), await current(c))));
  // Counting everything takes a moment once there is a lot of it.
  let totals: { at: number; stats: Stats } | undefined;
  app.get('/api/stats', (c) => {
    if (!totals || ctx.now() - totals.at > 60_000) totals = { at: ctx.now(), stats: stats(ctx) };
    return c.json(totals.stats);
  });

  app.get('/data/:name{[a-z]+\\.csv}', (c) => {
    const name = c.req.param('name').replace(/\.csv$/, '');
    // Each one reads a whole table, so nobody needs it every second.
    if (!allow(`data:${address(c)}`, 30, 600_000)) throw new GameError(429, 'slow', 'That’s a lot of downloads. Wait ten minutes.');
    const body = exportCsv(ctx, name);
    if (!body) return c.notFound();
    return c.body(body, 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="rares-${name}.csv"`,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=600',
    });
  });
  app.get('/daily.xml', (c) => {
    rollOver(ctx);
    return c.body(dailyFeed(ctx, origin(c)), 200, { 'Content-Type': 'application/atom+xml; charset=utf-8', 'Cache-Control': 'max-age=1800' });
  });
  app.get('/healthz', (c) => c.json({ ok: true, cards: ctx.db.get<{ cards: number }>(`SELECT COUNT(*) AS cards FROM cards WHERE state = 'pool'`)!.cards }));

  // ── Reviewing reports ─────────────────────────────────────────────────────

  app.use('/api/admin/*', async (c, next) => {
    const given = c.req.header('authorization')?.replace(/^Bearer /, '') ?? '';
    if (!allow(`admin:${address(c)}`, 60, 60_000)) throw new GameError(429, 'slow', 'Too many tries. Wait a minute.');
    if (!options.adminToken || !(await sameSecret(given, options.adminToken))) {
      throw new GameError(403, 'admin', 'That token doesn’t open this door.');
    }
    await next();
  });
  app.get('/api/admin/reports', (c) => c.json(reviewQueue(ctx)));
  app.post('/api/admin/cards/:id', async (c) => {
    const { verdict } = await readObject(c);
    if (verdict !== 'restore' && verdict !== 'remove') throw new GameError(400, 'verdict', 'Restore it or remove it.');
    resolveReport(ctx, Number(c.req.param('id')), verdict);
    return c.json(reviewQueue(ctx));
  });

  // ── Signing in with Wikimedia ─────────────────────────────────────────────

  const { wikimedia } = options;
  if (wikimedia) {
    const callback = (c: Http) => `${origin(c)}/auth/wikimedia/callback`;
    app.get('/auth/wikimedia', async (c) => {
      const { url, state, verifier } = await beginLogin(wikimedia, callback(c));
      setCookie(c, 'rares_login', `${state}.${verifier}`, { ...cookie(c), path: '/auth', maxAge: 600 });
      return c.redirect(url);
    });
    app.get('/auth/wikimedia/callback', async (c) => {
      const [state, verifier] = (getCookie(c, 'rares_login') ?? '').split('.');
      deleteCookie(c, 'rares_login', { ...cookie(c), path: '/auth' });
      const code = c.req.query('code');
      if (!code || !state || !verifier || c.req.query('state') !== state) return c.redirect('/binder#signin-failed');
      try {
        const account = await finishLogin(wikimedia, callback(c), code, verifier);
        const session = await adoptWikimedia(ctx, await current(c), account);
        sessions.write(c, session.token);
        return c.redirect('/binder');
      } catch (error) {
        console.error(error);
        return c.redirect('/binder#signin-failed');
      }
    });
  }

  // ── Pages ─────────────────────────────────────────────────────────────────

  app.all('/api/*', (c) => c.json({ error: 'route', message: 'There is nothing here.' }, 404));
  const { shell } = options;
  if (shell) {
    app.get('*', (c) => {
      const path = new URL(c.req.url).pathname;
      if (/\.\w+$/.test(path)) return c.notFound();
      return c.html(renderShell(shell, metaFor(ctx, path), origin(c)), 200, { 'Cache-Control': 'no-cache' });
    });
  }
  return app;
}

async function readObject(c: Http): Promise<Record<string, unknown>> {
  const body = await c.req.json();
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new GameError(400, 'json', 'That request was garbled.');
  return body as Record<string, unknown>;
}

/** Thinking time per duel, as reported by the browser. Useful data, but never trusted. */
function readTimes(value: unknown): number[] {
  const list = Array.isArray(value) ? value : [];
  return Array.from({ length: PACK_SIZE - 1 }, (_, index) => {
    const ms = Number(list[index]);
    return Number.isFinite(ms) ? Math.max(0, Math.min(600_000, Math.round(ms))) : 0;
  });
}

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]!), 0) === 0;
}
