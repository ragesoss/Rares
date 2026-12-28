import { type Context as Http, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { secureHeaders } from 'hono/secure-headers';
import { HOST_LIMITS, PACK_SIZE, isChoiceList, isDay, isReaction, tidyLine } from '../shared/rules.ts';
import type { Config, Hello, Stats, Table } from '../shared/types.ts';
import { loadCards } from './cards.ts';
import { type NewCard, type Rejection, fileTitle } from './commons.ts';
import { type Context, GameError } from './context.ts';
import { crowned, rollOver } from './daily.ts';
import type { CardRow, PlayerRow } from './db.ts';
import { REPORT_REASONS, type ReportReason, cardStory, exportCsv, gallery, pull, report, resolveReport, reviewQueue, stats } from './gallery.ts';
import { changeCode, groupPage, introduce, joinGroup, leaveGroup, makeGroup, myGroups, renameGroup } from './groups.ts';
import { book, bookings, bringIn, hostDesk, saveDesk, shelf, unbook } from './hosts.ts';
import { createLimiter } from './limits.ts';
import { numbers } from './numbers.ts';
import { type WikimediaLogin, beginLogin, finishLogin } from './oauth.ts';
import { dealTable, playPack, redeal, swapPack } from './packs.ts';
import { dailyFeed, metaFor, renderShell } from './pages.ts';
import {
  adoptWikimedia, authenticate, binder, createLink, feed, forget, goByOwnName, leaders, me, profile, readFeed, redeemLink, register, rename, setTopFive, signOut,
} from './players.ts';
import { guess, keepOne, pastDays, peek, round, told } from './rounds.ts';

/** Where a browser keeps its session. Cookies on the web; the in-browser preview supplies its own. */
export interface Sessions {
  read(c: Http): string | undefined;
  write(c: Http, token: string): void;
  clear(c: Http): void;
}

export interface AppOptions {
  ctx: Context;
  /**
   * The address people use, e.g. https://rare-commons.example. Worked out from each request when absent.
   * Null for a copy that lives inside one browser, which hides everything that needs a link.
   */
  publicUrl?: string | null;
  adminToken?: string;
  /** An address to write to, as a link. */
  contact?: string;
  wikimedia?: WikimediaLogin;
  /** Asks Commons whether a picture still exists. Without it, "won't load" is taken as the player's own trouble. */
  isGone?(card: CardRow): Promise<boolean>;
  /** Fetches one file from Commons for a host. Null when there is no such file. */
  lookUp?(title: string, vouched: boolean): Promise<NewCard | Rejection | null>;
  /** One picture of these five with a number on each, for link previews. */
  poster?(cards: readonly CardRow[]): Promise<Uint8Array>;
  /** Called for everybody who is new here. The preview and the demo use it to bring some simulated friends along. */
  welcome?(player: PlayerRow): void;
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
  const config = (c: Http): Config => ({ demo: ctx.demo, wikimediaLogin: options.wikimedia !== undefined, shareUrl: options.publicUrl === null ? null : origin(c), contact: options.contact ?? null });
  const hello = (c: Http, player: PlayerRow): Hello => ({ at: ctx.now(), me: me(ctx, player.id), config: config(c) });
  const table = (c: Http, player: PlayerRow): Table => {
    rollOver(ctx);
    const packs = dealTable(ctx, player);
    return { ...hello(c, player), packs };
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

  /** Whoever is asking, and if we've never met, somebody new. */
  const arrive = async (c: Http): Promise<PlayerRow> => {
    const player = await current(c);
    if (player) {
      // Browsers throw old cookies away, however often they were used. This starts the year again.
      sessions.write(c, sessions.read(c)!);
      return player;
    }
    // A room full of people is welcome; a script gets a trickle.
    const from = address(c);
    if (from !== 'unknown' && !(allow(`joining:${from}`, 100, 300_000) && allow(`join:${from}`, 300, 3_600_000))) {
      throw new GameError(429, 'crowd', 'A lot of new players just arrived from your network. Try again in a while.');
    }
    const session = await register(ctx);
    sessions.write(c, session.token);
    options.welcome?.(session.player);
    return session.player;
  };

  app.get('/api/hello', async (c) => c.json(hello(c, await arrive(c))));

  // ── Five pictures: Today's, an older day's, or a pack somebody passed on ──

  app.get('/api/rounds', async (c) => {
    const before = c.req.query('before');
    return c.json(pastDays(ctx, await required(c), before && isDay(before) ? before : null));
  });
  app.get('/api/rounds/:id', async (c) => c.json(round(ctx, await required(c), c.req.param('id'))));
  app.post('/api/rounds/:id/keep', async (c) => {
    const player = await required(c);
    const { card, ms, cards } = await readObject(c);
    const isFive = (value: unknown): value is number[] => Array.isArray(value) && value.length <= PACK_SIZE && value.every((id) => typeof id === 'number');
    if (typeof card !== 'number' || !(cards === undefined || isFive(cards))) throw new GameError(400, 'card', 'Say which one you keep.');
    return c.json(keepOne(ctx, player, c.req.param('id'), { card, ms: readTime(ms), cards }));
  });
  app.post('/api/rounds/:id/guess', async (c) => {
    const player = await required(c);
    const { guesses } = await readObject(c);
    const isGuess = (entry: unknown): entry is [string, number | null] =>
      Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === null || typeof entry[1] === 'number');
    if (!Array.isArray(guesses) || guesses.length > 50 || !guesses.every(isGuess)) throw new GameError(400, 'guess', 'That is not how you guess.');
    return c.json(guess(ctx, player, c.req.param('id'), guesses));
  });
  app.post('/api/told', async (c) => {
    const player = await required(c);
    const { seen } = await readObject(c);
    const isPair = (entry: unknown): entry is [string, string] => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string';
    if (!Array.isArray(seen) || seen.length > 100 || !seen.every(isPair)) throw new GameError(400, 'told', 'Told what?');
    told(ctx, player, seen);
    return c.json({ ok: true });
  });

  // ── Friends ───────────────────────────────────────────────────────────────

  app.put('/api/me/nickname', async (c) => {
    const player = await required(c);
    const { nickname, colour } = await readObject(c);
    introduce(ctx, player, nickname, colour);
    return c.json(me(ctx, player.id));
  });
  app.get('/api/groups', async (c) => {
    rollOver(ctx);
    return c.json(myGroups(ctx, await required(c)));
  });
  app.post('/api/groups', async (c) => {
    const player = await required(c);
    const { name } = await readObject(c);
    if (!allow(`groups:${player.id}`, 20, 86_400_000)) throw new GameError(429, 'slow', 'That’s a lot of groups for one day.');
    return c.json(groupPage(ctx, player, makeGroup(ctx, player, name)));
  });
  app.get('/api/groups/:code', async (c) => c.json(groupPage(ctx, await current(c), c.req.param('code'))));
  app.post('/api/groups/:code/join', async (c) => {
    const player = await required(c);
    joinGroup(ctx, player, c.req.param('code'));
    return c.json(groupPage(ctx, player, c.req.param('code')));
  });
  app.put('/api/groups/:code', async (c) => {
    const player = await required(c);
    renameGroup(ctx, player, c.req.param('code'), (await readObject(c)).name);
    return c.json(groupPage(ctx, player, c.req.param('code')));
  });
  app.post('/api/groups/:code/leave', async (c) => {
    const player = await required(c);
    const { who } = await readObject(c);
    leaveGroup(ctx, player, c.req.param('code'), typeof who === 'string' ? who : player.id);
    return c.json({ ok: true });
  });
  app.post('/api/groups/:code/link', async (c) => {
    const player = await required(c);
    return c.json(groupPage(ctx, player, changeCode(ctx, player, c.req.param('code'))));
  });

  // ── Packs ─────────────────────────────────────────────────────────────────

  // Dealing takes fifteen cards out of the box for a while, so it only happens for somebody who came for packs.
  app.get('/api/table', async (c) => c.json(table(c, await arrive(c))));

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
    const from = address(c);
    if (!allow(`reports:${from}`, 100, 3_600_000)) throw new GameError(429, 'reports', 'That’s a lot of reports from one place. Try again in an hour.');
    // Three browsers on one desk are no more than one person, as far as anybody can tell.
    const counts = reason === 'broken' || from === 'unknown' || allow(`report:${from}:${card}`, 1, 86_400_000);
    const result = reason === 'broken' ? await reportBroken(player, card) : report(ctx, player, card, reason as ReportReason, counts);
    if (typeof pack !== 'string') return c.json({ ...result, table: null });
    swapPack(ctx, player, pack);
    return c.json({ ...result, table: table(c, player) });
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
    return c.json({ url: `${origin(c)}/#link=${token}`, token });
  });
  app.post('/api/link', async (c) => {
    const { token, sure } = await readObject(c);
    if (!allow(`link:${address(c)}`, 20, 600_000)) throw new GameError(429, 'slow', 'Too many tries. Wait ten minutes.');
    const session = await redeemLink(ctx, String(token), await current(c), sure === true);
    sessions.write(c, session.token);
    return c.json(hello(c, session.player));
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
  app.get('/api/crowned', (c) => {
    rollOver(ctx);
    return c.json(crowned(ctx, 60));
  });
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
      'Content-Disposition': `attachment; filename="rare-commons-${name}.csv"`,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'public, max-age=600',
    });
  });
  app.get('/daily.xml', (c) => {
    rollOver(ctx);
    return c.body(dailyFeed(ctx, origin(c)), 200, { 'Content-Type': 'application/atom+xml; charset=utf-8', 'Cache-Control': 'max-age=1800' });
  });
  app.get('/five/:file{[\\w-]+\\.jpg}', async (c) => {
    if (!allow(`five:${address(c)}`, 60, 60_000)) throw new GameError(429, 'slow', 'Slow down a little.');
    const cards = peek(ctx, c.req.param('file').slice(0, -4))?.cards ?? [];
    const picture = cards.length === PACK_SIZE && options.poster ? await options.poster(cards).catch((error: unknown) => void console.error(error)) : undefined;
    // Something to look at is better than nothing, and whoever asks again later may be luckier.
    if (!picture) return c.redirect('/og.jpg', 302);
    return c.body(picture as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' });
  });
  app.get('/healthz', (c) => c.json({ ok: true, cards: ctx.db.get<{ cards: number }>(`SELECT COUNT(*) AS cards FROM cards WHERE state = 'pool'`)!.cards }));

  // ── The host's desk ───────────────────────────────────────────────────────

  const isAdmin = async (c: Http) => {
    const given = c.req.header('authorization')?.replace(/^Bearer /, '');
    return given !== undefined && options.adminToken !== undefined && (await sameSecret(given, options.adminToken));
  };
  app.use('/api/host/*', async (c, next) => {
    if (!allow(`host:${address(c)}`, 120, 60_000)) throw new GameError(429, 'slow', 'Slow down a little. It’s all being saved.');
    await next();
  });
  app.get('/api/host/:token', (c) => {
    // On the morning of their day, a host may well be the first to look.
    rollOver(ctx);
    return c.json(hostDesk(ctx, c.req.param('token')));
  });
  app.put('/api/host/:token', async (c) => c.json(saveDesk(ctx, c.req.param('token'), await readObject(c))));
  app.get('/api/host/:token/shelf/:kind', (c) => {
    const kind = c.req.param('kind');
    if (!isReaction(kind)) throw new GameError(400, 'kind', 'There is no shelf for that.');
    return c.json(shelf(ctx, c.req.param('token'), kind));
  });
  app.post('/api/host/:token/pictures', async (c) => {
    const token = c.req.param('token');
    if (hostDesk(ctx, token).state !== 'open') throw new GameError(409, 'closed', 'Your day has begun, so nothing can change any more.');
    const title = fileTitle(String((await readObject(c)).file ?? ''));
    if (!title) throw new GameError(400, 'file', 'That doesn’t look like a picture on Wikimedia Commons. Open its page there and copy the address.');
    if (!options.lookUp) throw new GameError(400, 'offline', 'This copy of the game can’t reach Wikimedia Commons.');
    const card = await options.lookUp(title, await isAdmin(c)).catch(() => {
      throw new GameError(429, 'commons', 'Commons isn’t answering right now. Try again in a minute.');
    });
    if (card === null) throw new GameError(404, 'file', 'Commons has no file by that name.');
    if (typeof card === 'string') throw new GameError(400, card, UNFIT[card]);
    return c.json(bringIn(ctx, token, card));
  });

  // ── The operator's desk ───────────────────────────────────────────────────

  app.use('/api/admin/*', async (c, next) => {
    if (!allow(`admin:${address(c)}`, 60, 60_000)) throw new GameError(429, 'slow', 'Too many tries. Wait a minute.');
    if (!(await isAdmin(c))) throw new GameError(403, 'admin', 'That token doesn’t open this door.');
    await next();
  });
  app.get('/api/admin/numbers', (c) => c.json(numbers(ctx)));
  app.get('/api/admin/hosts', (c) => c.json(bookings(ctx)));
  app.post('/api/admin/hosts', async (c) => {
    const { day, name } = await readObject(c);
    if (typeof day !== 'string' || !isDay(day)) throw new GameError(400, 'day', 'Which day?');
    book(ctx, day, tidyLine(name, HOST_LIMITS.name) ?? '');
    return c.json(bookings(ctx));
  });
  app.delete('/api/admin/hosts/:day', (c) => {
    unbook(ctx, c.req.param('day'));
    return c.json(bookings(ctx));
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

/** Thinking time, as reported by the browser. Useful data, but never trusted. */
const readTime = (value: unknown): number => (Number.isFinite(Number(value)) ? Math.max(0, Math.min(600_000, Math.round(Number(value)))) : 0);
const readTimes = (value: unknown): number[] =>
  Array.from({ length: PACK_SIZE - 1 }, (_, index) => readTime(Array.isArray(value) ? value[index] : 0));

/** Why a host can't have the picture they wanted. */
const OVERRULE = 'Our filter goes by the words around a picture and is often too careful. If you think it’s wrong, ask whoever invited you to add it.';
const UNFIT: Record<Rejection, string> = {
  incomplete: 'Commons doesn’t say enough about that file. Try a different one.',
  format: 'Only JPEG pictures work here. Commons often has a JPEG of the same thing.',
  small: 'That one is too small to look good on a big screen.',
  shape: 'That one is so long and thin that nobody would see much of it.',
  text: `That looks like a page of text. ${OVERRULE}`,
  sensitive: `That looks like something not everybody wants to be shown over breakfast. ${OVERRULE}`,
  person: `That looks like a picture of a private person, and we don’t ask people to rate those. ${OVERRULE}`,
};

async function sameSecret(given: string, expected: string): Promise<boolean> {
  const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  const [a, b] = await Promise.all([digest(given), digest(expected)]);
  return a.reduce((difference, byte, index) => difference | (byte ^ b[index]!), 0) === 0;
}
