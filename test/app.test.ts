import { beforeEach, describe, expect, it } from 'vitest';
import type { Hono } from 'hono';
import { createApp, type AppOptions } from '../src/server/app.ts';
import type { CardStory, Reveal, Table } from '../src/shared/types.ts';
import { rollOver } from '../src/server/daily.ts';
import { type World, card, createWorld, join, playFor, stockWorld } from './helpers.ts';

let world: World;
const SHELL = '<!doctype html><html><head><title>Rares</title><!--meta--></head><body><div id="root"></div></body></html>';
const start = (options: Partial<AppOptions> = {}) => createApp({ ctx: world, shell: SHELL, publicUrl: 'https://rares.test', ...options });

/** A browser with a cookie jar. */
function browser(app: Hono) {
  const jar = new Map<string, string>();
  return {
    jar,
    async request(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
      const response = await app.request(`https://rares.test${path}`, {
        method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        headers: { cookie: [...jar].map(([name, value]) => `${name}=${value}`).join('; '), ...init.headers },
      });
      for (const line of response.headers.getSetCookie()) {
        const [name, value] = line.split(';')[0]!.split('=');
        if (value) jar.set(name!, value);
        else jar.delete(name!);
      }
      return response;
    },
    async json<T>(path: string, init: Parameters<typeof this.request>[1] = {}): Promise<T> {
      return (await (await this.request(path, init)).json()) as T;
    },
  };
}

beforeEach(() => {
  world = createWorld();
  stockWorld(world);
});

describe('playing over HTTP', () => {
  it('starts anyone with a session and three packs, then remembers them', async () => {
    const visitor = browser(start());
    const response = await visitor.request('/api/table');
    expect(response.headers.get('set-cookie')).toMatch(/HttpOnly/);
    expect(response.headers.get('set-cookie')).toMatch(/Secure/);
    expect(response.headers.get('set-cookie')).toMatch(/SameSite=Lax/);
    const first = (await response.json()) as Table;
    const second = await visitor.json<Table>('/api/table');
    expect(second.me.id).toBe(first.me.id);
    expect(second.packs).toEqual(first.packs);
  });

  it('plays a pack and deals the next one', async () => {
    const visitor = browser(start());
    const { packs } = await visitor.json<Table>('/api/table');
    world.advance(20_000);
    const reveal = await visitor.json<Reveal>(`/api/packs/${packs[0]!.id}/play`, {
      body: { choices: [1, 1, 1, 1], ms: [1, 2, 3, 4], reaction: 'beautiful' },
    });
    expect(reveal).toMatchObject({ outcome: 'found', to: 1, kept: { id: packs[0]!.cards[4]!.id } });
    expect(reveal.others).toHaveLength(4);
    expect(reveal.table.packs).toHaveLength(3);
    expect(reveal.table.packs.map((pack) => pack.id)).not.toContain(packs[0]!.id);
    expect(reveal.table.me.points).toBe(1);
  });

  it.each([
    [{ choices: [1, 1, 1], ms: [], reaction: 'beautiful' }],
    [{ choices: [1, 1, 1, 7], ms: [], reaction: 'beautiful' }],
    [{ choices: [1, 1, 1, 1], ms: [], reaction: 'smelly' }],
    [[1, 2, 3]],
  ])('refuses nonsense: %j', async (body) => {
    const visitor = browser(start());
    const { packs } = await visitor.json<Table>('/api/table');
    expect((await visitor.request(`/api/packs/${packs[0]!.id}/play`, { body })).status).toBe(400);
  });

  it('survives garbage and hides what went wrong', async () => {
    const app = start();
    const response = await app.request('https://rares.test/api/link', { method: 'POST', body: '{nope' });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'json', message: 'That request was garbled.' });
  });

  it('needs a session to act', async () => {
    const response = await start().request('https://rares.test/api/packs/x/play', { method: 'POST', body: '{}' });
    expect(response.status).toBe(401);
  });

  it('refuses requests sent from other sites', async () => {
    const visitor = browser(start());
    await visitor.request('/api/table');
    const response = await visitor.request('/api/me/name', { method: 'POST', headers: { origin: 'https://evil.test' } });
    expect(response.status).toBe(403);
    expect((await visitor.request('/api/me/name', { method: 'POST', headers: { origin: 'https://rares.test' } })).status).toBe(200);
  });

  it('slows down anyone going implausibly fast', async () => {
    const visitor = browser(start());
    await visitor.request('/api/table');
    const statuses = [];
    for (let i = 0; i < 125; i++) statuses.push((await visitor.request('/api/me/name', { method: 'POST' })).status);
    expect(statuses[0]).toBe(200);
    expect(statuses.at(-1)).toBe(429);
  });

  it('limits how many players one address can create', async () => {
    const app = start({ clientAddress: () => '192.0.2.1' });
    let last = 200;
    for (let i = 0; i < 301; i++) last = (await browser(app).request('/api/table')).status;
    expect(last).toBe(429);
  });
});

describe('card pages', () => {
  it('stay shut until somebody has found the card', async () => {
    const visitor = browser(start());
    expect((await visitor.request('/api/cards/1')).status).toBe(404);
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1);
    const story = await visitor.json<CardStory>('/api/cards/1');
    expect(story).toMatchObject({ wins: 4, losses: 0, mine: false, reactions: { strange: 1 }, climbs: [{ tier: 1 }] });
  });
  it('do not spoil today’s Daily Five', async () => {
    const row = rollOver(world)!;
    const [id] = JSON.parse(row.cards) as number[];
    world.db.run('UPDATE cards SET tier = 3 WHERE id = ?', id!);
    expect((await start().request(`https://rares.test/api/cards/${id}`)).status).toBe(403);
    const gallery = (await (await start().request('https://rares.test/api/gallery')).json()) as { total: number };
    expect(gallery.total).toBe(0);
  });
});

describe('the gallery', () => {
  it('can show only cards Wikimedia has overlooked', async () => {
    world.db.run('UPDATE cards SET tier = 2, tier_at = id WHERE id <= 6');
    world.db.run('UPDATE cards SET used = 3 WHERE id = 1');
    world.db.run(`UPDATE cards SET badge = 'quality' WHERE id = 2`);
    const ids = async (query: string) =>
      ((await (await start().request(`https://rares.test/api/gallery?${query}`)).json()) as { cards: { id: number }[] }).cards.map((entry) => entry.id);
    expect(await ids('')).toEqual([6, 5, 4, 3, 2, 1]);
    expect(await ids('gems=1')).toEqual([6, 5, 4, 3]);
    expect(await ids('suit=beautiful')).toEqual([]);
    expect(await ids('tier=3')).toEqual([]);
  });
});

describe('open data', () => {
  it('has every duel, and no trace of who chose', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    const response = await start().request('https://rares.test/data/duels.csv');
    expect(response.headers.get('content-type')).toMatch(/text\/csv/);
    const text = await response.text();
    expect(text.trim().split('\n')).toHaveLength(5);
    expect(text).toContain('M1,M2,M1');
  });
  it('gives nothing that ties two packs to the same person', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    playFor(world, player, [6, 7, 8, 9, 10], 6);
    const read = async (name: string) => (await start().request(`https://rares.test/data/${name}.csv`)).text();
    const lines = (await read('duels')).trim().split('\n').slice(1).map((line) => line.split(','));
    expect(lines.map((line) => line[2])).toEqual(['1', '1', '1', '1', '5', '5', '5', '5']);
    const packs = world.db.all<{ id: string }>('SELECT id FROM packs').map((pack) => pack.id);
    for (const text of [await read('duels'), await read('cards'), await read('reactions')]) {
      for (const secret of [player.id, player.name, ...packs]) expect(text).not.toContain(secret);
    }
  });
  it('leaves simulated players out, and a demo has none at all', async () => {
    const bot = await join(world);
    world.db.run('UPDATE players SET simulated = 1 WHERE id = ?', bot.id);
    playFor(world, bot, [1, 2, 3, 4, 5], 1);
    for (const name of ['duels', 'reactions']) {
      expect((await (await start().request(`https://rares.test/data/${name}.csv`)).text()).trim().split('\n')).toHaveLength(1);
    }
    world.demo = true;
    expect((await start().request('https://rares.test/data/duels.csv')).status).toBe(404);
  });
  it('lists every reaction once, however many pages that takes', async () => {
    const fans = await Promise.all(Array.from({ length: 11 }, () => join(world)));
    // More than one page of keeps, with page breaks falling in the middle of a card's.
    for (const fan of fans) {
      world.db.run(`INSERT INTO keeps (player_id, card_id, reaction, basis, at) SELECT ?, id, 'funny', 1, ? FROM cards WHERE id <= 500`, fan.id, world.now());
    }
    const lines = (await (await start().request('https://rares.test/data/reactions.csv')).text()).trim().split('\n').slice(1);
    expect(lines).toHaveLength(5_500);
    const perCard = new Map<string, number>();
    for (const line of lines) perCard.set(line.split(',')[0]!, (perCard.get(line.split(',')[0]!) ?? 0) + 1);
    expect(perCard.size).toBe(500);
    expect(new Set(perCard.values())).toEqual(new Set([11]));
  });
  it('lists cards with their record, quoted properly', async () => {
    world.db.run(`UPDATE cards SET title = 'File:A "good", one.jpg' WHERE id = 1`);
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1);
    const text = await (await start().request('https://rares.test/data/cards.csv')).text();
    expect(text).toContain('M1,"File:A ""good"", one.jpg",Uncommon');
    expect((await start().request('https://rares.test/data/secrets.csv')).status).toBe(404);
  });
});

describe('reviewing reports', () => {
  it('is locked without the right token, and entirely when none is set', async () => {
    const ask = (app: Hono, token: string) =>
      app.request('https://rares.test/api/admin/reports', { headers: { authorization: `Bearer ${token}` } });
    expect((await ask(start(), '')).status).toBe(403);
    expect((await ask(start({ adminToken: 'right' }), 'wrong')).status).toBe(403);
    expect((await ask(start({ adminToken: 'right' }), 'right')).status).toBe(200);
  });
  it('pulls, lists and restores', async () => {
    const app = start({ adminToken: 'right' });
    const visitor = browser(app);
    const { packs } = await visitor.json<Table>('/api/table');
    const id = packs[0]!.cards[0]!.id;
    const after = await visitor.json<{ pulled: boolean; table: Table }>('/api/reports', { body: { card: id, reason: 'scan', pack: packs[0]!.id } });
    expect(after.pulled).toBe(true);
    expect(after.table.packs.map((pack) => pack.id)).not.toContain(packs[0]!.id);
    const headers = { authorization: 'Bearer right' };
    expect(await visitor.json('/api/admin/reports', { headers })).toMatchObject([{ card: { id }, reasons: ['scan'] }]);
    expect(await visitor.json(`/api/admin/cards/${id}`, { body: { verdict: 'restore' }, headers })).toEqual([]);
  });
});

describe('a picture that won’t load', () => {
  const setUp = async (isGone?: AppOptions['isGone']) => {
    const visitor = browser(start({ isGone }));
    const { packs } = await visitor.json<Table>('/api/table');
    const [pack] = packs;
    const id = pack!.cards[0]!.id;
    const after = await visitor.json<{ pulled: boolean; table: Table }>('/api/reports', { body: { card: id, reason: 'broken', pack: pack!.id } });
    expect(after.table.packs.map((entry) => entry.id)).not.toContain(pack!.id);
    expect(after.table.packs.flatMap((entry) => entry.cards).map((entry) => entry.id)).not.toContain(id);
    return { id, after };
  };
  it('leaves the game when Commons no longer has it', async () => {
    const { id, after } = await setUp(async () => true);
    expect(after.pulled).toBe(true);
    expect(card(world, id).state).toBe('pulled');
  });
  it.each([['Commons still has it', async () => false], ['there is nobody to ask', undefined]])('stays for everyone else when %s', async (_, isGone) => {
    const { id, after } = await setUp(isGone);
    expect(after.pulled).toBe(false);
    expect(card(world, id)).toMatchObject({ state: 'pool', held_by: null });
  });
  it('is not something to bother a reviewer with', async () => {
    await setUp(async () => true);
    expect(await browser(start({ adminToken: 'right' })).json('/api/admin/reports', { headers: { authorization: 'Bearer right' } })).toEqual([]);
  });
});

describe('pages', () => {
  it('describe themselves to link previews without trusting Commons text', async () => {
    world.db.run(`UPDATE cards SET name = '<script>alert(1)</script> $& fox' WHERE id = 1`);
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1);
    const html = await (await start().request('https://rares.test/card/1')).text();
    expect(html).toContain('<title>&lt;script&gt;alert(1)&lt;/script&gt; $&amp; fox — Uncommon on Rares</title>');
    expect(html).toContain('/1280px-Picture_1.jpg');
    expect(html).not.toContain('<script>alert');
  });
  it('do not give away undiscovered cards', async () => {
    expect(await (await start().request('https://rares.test/card/7')).text()).not.toContain('Picture 7');
  });
  it('come with a content security policy', async () => {
    const policy = (await start().request('https://rares.test/')).headers.get('content-security-policy');
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain('https://thumb.wikimedia.org');
  });
  it('serve a feed of daily winners', async () => {
    const response = await start().request('https://rares.test/daily.xml');
    expect(response.headers.get('content-type')).toMatch(/atom/);
    expect(await response.text()).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
  });
});

describe('Wikimedia sign-in', () => {
  const requests: { url: string; body: string; auth: string | null }[] = [];
  const wikimedia = {
    clientId: 'client', clientSecret: 'secret', userAgent: 'test',
    fetch: (async (url: string, init: RequestInit = {}) => {
      requests.push({ url, body: String(init.body ?? ''), auth: new Headers(init.headers).get('authorization') });
      return url.endsWith('/access_token') ? Response.json({ access_token: 'token' }) : Response.json({ sub: 42, username: 'Example user' });
    }) as unknown as typeof fetch,
  };
  it('round-trips and links the account', async () => {
    const visitor = browser(start({ wikimedia }));
    const { me } = await visitor.json<Table>('/api/table');
    const go = await visitor.request('/auth/wikimedia');
    const target = new URL(go.headers.get('location')!);
    expect(target.origin).toBe('https://meta.wikimedia.org');
    expect(target.searchParams.get('code_challenge_method')).toBe('S256');
    const back = await visitor.request(`/auth/wikimedia/callback?code=abc&state=${target.searchParams.get('state')}`);
    expect(back.headers.get('location')).toBe('/binder');
    expect(requests.at(-1)!.auth).toBe('Bearer token');
    const after = await visitor.json<Table>('/api/table');
    expect(after.me).toMatchObject({ id: me.id, name: 'Example user', wikimedia: 'Example user' });
  });
  it('refuses a callback that did not start here', async () => {
    const visitor = browser(start({ wikimedia }));
    const response = await visitor.request('/auth/wikimedia/callback?code=abc&state=forged');
    expect(response.headers.get('location')).toBe('/binder#signin-failed');
  });
  it('does not exist unless configured', async () => {
    const html = await start().request('https://rares.test/auth/wikimedia');
    expect(html.headers.get('location')).toBeNull();
  });
});
