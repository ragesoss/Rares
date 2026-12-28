import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Hono } from 'hono';
import { createApp, type AppOptions } from '../src/server/app.ts';
import { addDays, dayOf } from '../src/shared/rules.ts';
import type { Booking, CardStory, Group, Hello, HostDesk, Reveal, Round, Table } from '../src/shared/types.ts';
import { toNewCard } from '../src/server/commons.ts';
import { rollOver } from '../src/server/daily.ts';
import { loadHouse } from '../src/server/hosts.ts';
import { networkOf } from '../src/server/limits.ts';
import { addCards } from '../src/server/cards.ts';
import { DAY, type World, card, createWorld, houseDay, join, keepCard, makeCard, playFor, stockWorld } from './helpers.ts';

let world: World;
const SHELL = '<!doctype html><html><head><title>Rare Commons</title><!--meta--></head><body><div id="root"></div></body></html>';
const start = (options: Partial<AppOptions> = {}) => createApp({ ctx: world, shell: SHELL, publicUrl: 'https://rare-commons.test', ...options });

/** A browser with a cookie jar. */
function browser(app: Hono) {
  const jar = new Map<string, string>();
  return {
    jar,
    async request(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) {
      const response = await app.request(`https://rare-commons.test${path}`, {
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

describe('a day over HTTP', () => {
  beforeEach(() => {
    world = createWorld();
    loadHouse(world, [houseDay(1)]);
  });

  it('is kept, guessed and answered', async () => {
    const visitor = browser(start());
    const { me, config } = await visitor.json<Hello>('/api/hello');
    expect(me).toMatchObject({ playedToday: false, groups: 0, nickname: null });
    expect(config.shareUrl).toBe('https://rare-commons.test');
    // Nobody has asked for packs yet, so none are dealt.
    expect(world.db.all('SELECT 1 FROM packs')).toEqual([]);

    const round = await visitor.json<Round>('/api/rounds/today');
    expect(round.cards).toHaveLength(5);
    const kept = await visitor.json<Round>('/api/rounds/today/keep', { body: { card: 103, ms: 8_000, cards: round.cards.map((entry) => entry.id) } });
    expect(kept).toMatchObject({ mine: 103, answers: null, minds: [{ id: 'host', kept: null }] });
    const after = await visitor.json<Round>('/api/rounds/today/guess', { body: { guesses: [['host', 102]] } });
    expect(after).toMatchObject({ minds: [{ guess: 102, kept: 102, news: true }], answers: { plays: 1 } });
    await visitor.request('/api/told', { body: { seen: [[round.id, 'host']] } });
    expect(await visitor.json<Round>('/api/rounds/today')).toMatchObject({ minds: [{ news: false }] });
    expect((await visitor.json<Hello>('/api/hello')).me).toMatchObject({ id: me.id, playedToday: true, streak: 1 });
    expect(await visitor.json('/api/rounds')).toEqual([]);
  });

  it.each([
    ['keep', { card: 'x' }], ['keep', { card: 999 }], ['keep', { card: 101, cards: [[101], 102, 103, 104, 105] }], ['keep', { card: 101, cards: 'all' }], ['guess', { guesses: 'host' }], ['guess', { guesses: [['host']] }], ['guess', { guesses: [['host', 'x']] }],
  ])('refuses nonsense: %s %j', async (step, body) => {
    const visitor = browser(start());
    await visitor.request('/api/hello');
    if (step === 'guess') await visitor.request('/api/rounds/today/keep', { body: { card: 101, ms: 9_000 } });
    const response = await visitor.request(`/api/rounds/today/${step}`, { body });
    expect(response.status).toBe(400);
    expect(((await response.json()) as { message: string }).message.length).toBeGreaterThan(10);
  });

  it('needs somebody to play it', async () => {
    expect((await start().request('https://rare-commons.test/api/rounds/today')).status).toBe(401);
  });

  it('brings somebody along for a new visitor, where that is set up', async () => {
    const welcomed: string[] = [];
    const visitor = browser(start({ welcome: (player) => void welcomed.push(player.id) }));
    const { me } = await visitor.json<Hello>('/api/hello');
    await visitor.request('/api/hello');
    await visitor.request('/api/table');
    expect(welcomed).toEqual([me.id]);
  });
});

describe('a group over HTTP', () => {
  it('starts with a name and a link, and grows from there', async () => {
    const app = start();
    const [ann, bob] = [browser(app), browser(app)];
    await ann.request('/api/hello');
    await bob.request('/api/hello');
    await ann.request('/api/me/nickname', { method: 'PUT', body: { nickname: 'Ann', colour: 2 } });
    const made = await ann.json<Group>('/api/groups', { body: { name: 'The Kettles' } });
    expect(made).toMatchObject({ member: true, name: 'The Kettles', maker: true, people: [{ name: 'Ann', colour: 2 }] });

    expect(await browser(app).json('/api/groups/' + made.code)).toMatchObject({ member: false, people: [{ name: 'Ann' }] });
    await bob.request('/api/me/nickname', { method: 'PUT', body: { nickname: 'Bob' } });
    world.advance(60_000);
    expect(await bob.json(`/api/groups/${made.code}/join`, { body: {} })).toMatchObject({ member: true, maker: false, people: [{}, { name: 'Bob' }] });
    expect(await ann.json(`/api/groups/${made.code}`, { method: 'PUT', body: { name: 'Sunday lunch' } })).toMatchObject({ name: 'Sunday lunch' });
    expect(await bob.json('/api/groups')).toMatchObject([{ code: made.code, name: 'Sunday lunch' }]);

    const { code } = await ann.json<Group>(`/api/groups/${made.code}/link`, { body: {} });
    expect((await bob.request(`/api/groups/${made.code}`)).status).toBe(404);
    expect((await bob.request(`/api/groups/${code}/leave`, { body: {} })).status).toBe(200);
    expect(await ann.json(`/api/groups/${code}`)).toMatchObject({ people: [{ name: 'Ann' }] });
  });
  it('needs a name for whoever joins, and says so', async () => {
    const visitor = browser(start());
    await visitor.request('/api/hello');
    const response = await visitor.request('/api/me/nickname', { method: 'PUT', body: { nickname: ' ' } });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'nickname' });
  });
  it('can’t be made by the hundred', async () => {
    const visitor = browser(start());
    await visitor.request('/api/hello');
    let last: Response | undefined;
    for (let i = 0; i < 21; i++) {
      last = await visitor.request('/api/groups', { body: { name: 'x' } });
      const group = (await last.json()) as Group;
      if (last.ok) await visitor.request(`/api/groups/${group.code}/leave`, { body: {} });
    }
    expect(last!.status).toBe(429);
  });
});

describe('hosting over HTTP', () => {
  const headers = { authorization: 'Bearer right' };
  const page = (title: string) => ({
    pageid: 777, title,
    imageinfo: [{
      url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Snail.jpg', thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Snail.jpg/960px-Snail.jpg',
      width: 1200, height: 900, mime: 'image/jpeg', timestamp: '2015-01-01T00:00:00Z',
      extmetadata: { LicenseShortName: { value: 'CC0' }, Artist: { value: 'Somebody' }, ObjectName: { value: 'A snail' } },
    }],
  });
  const book = async (app: Hono, name = 'Robin') => {
    const day = addDays(dayOf(world.now()), 1);
    const plan = await browser(app).json<Booking[]>('/api/admin/hosts', { body: { day, name }, headers });
    return { day, token: plan.find((entry) => entry.day === day)!.guest!.token };
  };

  it('starts at the operator’s desk, and goes on behind a private link', async () => {
    const app = start({ adminToken: 'right' });
    expect((await browser(app).request('/api/admin/hosts')).status).toBe(403);
    const { day, token } = await book(app);
    const host = browser(app);
    expect(await host.json(`/api/host/${token}`)).toMatchObject({ day, name: 'Robin', state: 'open', picks: [] });
    const kinds = ['beautiful', 'strange', 'funny', 'moving', 'fascinating'];
    const picks = kinds.map((kind, index) => ({ id: index + 1, kind, story: 'Why not?', alt: '' }));
    const desk = await host.json<HostDesk>(`/api/host/${token}`, { method: 'PUT', body: { name: 'Robin', hint: 'Snails.', picks, kept: 3 } });
    expect(desk).toMatchObject({ ready: true, kept: 3 });
    expect((await host.request('/api/host/nonsense')).status).toBe(404);
    expect(await browser(app).json('/api/admin/numbers', { headers })).toMatchObject({ groups: { list: [] } });
    expect(await browser(app).json<Booking[]>(`/api/admin/hosts/${day}`, { method: 'DELETE', headers })).toMatchObject([{ guest: null }, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}, {}]);
    expect((await host.request(`/api/host/${token}`)).status).toBe(404);
  });

  it('knows that the day has begun, even when the host is the first to look', async () => {
    const app = start({ adminToken: 'right' });
    const { token } = await book(app);
    const picks = ['beautiful', 'strange', 'funny', 'moving', 'fascinating'].map((kind, index) => ({ id: index + 1, kind }));
    const host = browser(app);
    await host.request(`/api/host/${token}`, { method: 'PUT', body: { name: 'Robin', picks, kept: 3 } });
    world.advance(DAY);
    expect(await host.json(`/api/host/${token}`)).toMatchObject({ state: 'today', result: { plays: 0 } });
  });

  it('looks pictures up on Commons, whatever was copied', async () => {
    const asked: [string, boolean][] = [];
    const app = start({
      adminToken: 'right',
      lookUp: async (title, vouched) => {
        asked.push([title, vouched]);
        if (title === 'File:Missing.jpg') return null;
        if (title === 'File:War.jpg') return vouched ? toNewCard(page(title), 'paper', '', { small: true, vouched }) : 'sensitive';
        if (title === 'File:Trouble.jpg') throw new Error('offline');
        return toNewCard(page(title), 'paper', '', { small: true });
      },
    });
    const { token } = await book(app);
    const host = browser(app);
    const find = (file: unknown, as: Record<string, string> = {}) => host.request(`/api/host/${token}/pictures`, { body: { file }, headers: as });
    const found = await find('https://commons.wikimedia.org/wiki/File:A_snail.jpg');
    expect(await found.json()).toMatchObject({ id: 777, name: 'A snail', author: 'Somebody' });
    expect((await find('https://commons.wikimedia.org/wiki/Main_Page')).status).toBe(400);
    expect((await find('')).status).toBe(400);
    expect((await find('Missing.jpg')).status).toBe(404);
    expect((await find('Trouble.jpg')).status).toBe(429);
    // What the filter turns away, the operator can let in.
    expect((await find('War.jpg')).status).toBe(400);
    expect((await find('War.jpg', { authorization: 'Bearer wrong' })).status).toBe(400);
    expect((await find('War.jpg', headers)).status).toBe(200);
    expect(asked.map(([, vouched]) => vouched)).toEqual([false, false, false, false, false, true]);
  });

  it('says so when it can’t reach Commons', async () => {
    const app = start({ adminToken: 'right' });
    const { token } = await book(app);
    expect(await browser(app).json(`/api/host/${token}/pictures`, { body: { file: 'Snail.jpg' } })).toMatchObject({ error: 'offline' });
  });
});

describe('playing packs over HTTP', () => {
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

  it('starts the cookie’s year again on every visit', async () => {
    const visitor = browser(start());
    await visitor.request('/api/hello');
    const before = visitor.jar.get('rares');
    const response = await visitor.request('/api/hello');
    expect(response.headers.get('set-cookie')).toMatch(/^rares=.+; Max-Age=31536000/);
    expect(visitor.jar.get('rares')).toBe(before);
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
    const response = await app.request('https://rare-commons.test/api/link', { method: 'POST', body: '{nope' });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'json', message: 'That request was garbled.' });
  });

  it('turns away anything huge before reading it', async () => {
    const visitor = browser(start());
    await visitor.request('/api/table');
    expect((await visitor.request('/api/link', { body: { token: 'x'.repeat(100_000) } })).status).toBe(413);
  });

  it('needs a session to act', async () => {
    const response = await start().request('https://rare-commons.test/api/packs/x/play', { method: 'POST', body: '{}' });
    expect(response.status).toBe(401);
  });

  it('refuses requests sent from other sites', async () => {
    const visitor = browser(start());
    await visitor.request('/api/table');
    const response = await visitor.request('/api/me/name', { method: 'POST', headers: { origin: 'https://evil.test' } });
    expect(response.status).toBe(403);
    expect((await visitor.request('/api/me/name', { method: 'POST', headers: { origin: 'https://rare-commons.test' } })).status).toBe(200);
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
    const arrive = async (count: number) => {
      const statuses: number[] = [];
      for (let i = 0; i < count; i++) statuses.push((await browser(app).request(i % 2 ? '/api/table' : '/api/hello')).status);
      return statuses.filter((status) => status === 200).length;
    };
    expect(await arrive(110)).toBe(100);
    world.advance(300_000);
    expect(await arrive(110)).toBe(100);
    world.advance(300_000);
    // Past three hundred it takes an hour.
    expect(await arrive(110)).toBe(100);
    world.advance(300_000);
    expect(await arrive(10)).toBe(0);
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
  it('do not spoil Today’s five', async () => {
    const row = rollOver(world)!;
    const [id] = JSON.parse(row.cards) as number[];
    world.db.run('UPDATE cards SET tier = 3 WHERE id = ?', id!);
    expect((await start().request(`https://rare-commons.test/api/cards/${id}`)).status).toBe(403);
    const gallery = (await (await start().request('https://rare-commons.test/api/gallery')).json()) as { total: number };
    expect(gallery.total).toBe(0);
  });
});

describe('the gallery', () => {
  it('can show only cards Wikimedia has overlooked', async () => {
    world.db.run('UPDATE cards SET tier = 2, tier_at = id WHERE id <= 6');
    world.db.run('UPDATE cards SET used = 3 WHERE id = 1');
    world.db.run(`UPDATE cards SET badge = 'quality' WHERE id = 2`);
    const ids = async (query: string) =>
      ((await (await start().request(`https://rare-commons.test/api/gallery?${query}`)).json()) as { cards: { id: number }[] }).cards.map((entry) => entry.id);
    expect(await ids('')).toEqual([6, 5, 4, 3, 2, 1]);
    expect(await ids('gems=1')).toEqual([6, 5, 4, 3]);
    expect(await ids('suit=beautiful')).toEqual([]);
    expect(await ids('tier=3')).toEqual([]);
    for (const offset of ['6', '1e308', '-1e308', 'x']) expect((await ids(`offset=${offset}`)).length, offset).toBe(offset.startsWith('-') || offset === 'x' ? 6 : 0);
  });
});

it.each([
  ['192.0.2.1', '192.0.2.1'],
  ['::ffff:192.0.2.1', '::ffff:192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
  ['2001:db8:1:2:ffff::', '2001:db8:1:2'],
  ['2001:db8::1', '2001:db8:0:0'],
  ['::1', '0:0:0:0'],
])('counts %s as %s, because one visitor can have every address in a network', (address, network) => {
  expect(networkOf(address)).toBe(network);
});

describe('the picture for a link', () => {
  it('shows the five behind it, and something else when there are none', async () => {
    const asked: number[][] = [];
    const app = start({
      poster: async (cards) => {
        asked.push(cards.map((entry) => entry.id));
        return new Uint8Array([1, 2, 3]);
      },
    });
    const response = await app.request('https://rare-commons.test/five/today.jpg');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect(await response.arrayBuffer()).toHaveProperty('byteLength', 3);
    expect(asked).toEqual([JSON.parse(rollOver(world)!.cards)]);
    for (const path of ['nonsense', '2020-01-01']) {
      const missing = await app.request(`https://rare-commons.test/five/${path}.jpg`);
      expect([missing.status, missing.headers.get('location')]).toEqual([302, '/og.jpg']);
    }
  });
  it('is never worth an error', async () => {
    const quiet = vi.spyOn(console, 'error').mockReturnValue();
    const response = await start({ poster: () => Promise.reject(new Error('Commons is down')) }).request('https://rare-commons.test/five/today.jpg');
    expect(response.headers.get('location')).toBe('/og.jpg');
    quiet.mockRestore();
  });
});

describe('open data', () => {
  const download = async (name: string) => {
    const response = await start().request(`https://rare-commons.test/data/${name}.csv`);
    const text = await response.text();
    return { response, text, rows: text.trim().split('\n').slice(1).map((line) => line.split(',')) };
  };
  const endDay = () => world.advance(DAY);
  /** Finished packs by the thousand: each of the first 500 cards, kept once by each of these people. */
  const longDay = (players: { id: string }[]) => {
    for (const { id } of players) {
      world.db.run(
        `INSERT INTO packs (id, player_id, theme, tier, cards, dealt_at, played_at, kept_id, reaction, ms)
         SELECT ? || id, ?, 'wild', 0, '[]', ?, ?, id, 'funny', 9000 FROM cards WHERE id <= 500`, id, id, world.now(), world.now(),
      );
    }
  };

  it('says how each day’s five did, once it’s over, and no more than that', async () => {
    world = createWorld();
    loadHouse(world, [houseDay(1)]);
    const players = await Promise.all(Array.from({ length: 5 }, () => join(world)));
    [103, 103, 102, 105].forEach((id, index) => void keepCard(world, players[index]!, id));
    expect((await download('days')).rows).toEqual([['']].slice(1));
    endDay();
    // Too late to count.
    keepCard(world, players[4]!, 101, '2026-06-01');
    const { text } = await download('days');
    expect(text).toBe(`day,position,mid,kind,host,hosts_pick,plays,keeps
2026-06-01,1,M101,beautiful,house,0,4,0
2026-06-01,2,M102,strange,house,1,4,1
2026-06-01,3,M103,funny,house,0,4,2
2026-06-01,4,M104,moving,house,0,4,0
2026-06-01,5,M105,fascinating,house,0,4,1
`);
    // Whatever single people kept isn't in there, and neither is what they guessed.
    expect((await download('duels')).rows).toEqual([]);
    expect((await download('reactions')).rows).toEqual([]);
  });
  it('doesn’t have what anybody kept from a day’s five back when that was played like a pack', async () => {
    playFor(world, await join(world), [1, 2, 3, 4, 5], 3);
    for (const table of ['packs', 'duels']) world.db.run(`UPDATE ${table} SET day = '2026-06-01'`);
    playFor(world, await join(world), [6, 7, 8, 9, 10], 6);
    endDay();
    expect((await download('duels')).rows.map((row) => row.slice(1, 5).join())).toEqual(['1,1,M6,M7', '1,2,M6,M8', '1,3,M6,M9', '1,4,M6,M10']);
    expect((await download('reactions')).rows.map((row) => row[1])).toEqual(['M6']);
  });
  it('has every duel, and no trace of who chose', async () => {
    const player = await join(world);
    playFor(world, player, [1, 2, 3, 4, 5], 3);
    endDay();
    const { response, text, rows } = await download('duels');
    expect(response.headers.get('content-type')).toMatch(/text\/csv/);
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="rare-commons-duels.csv"');
    expect(text.split('\n')[0]).toBe('day,pack,round,champion,challenger,winner,ms,kept,counted');
    expect(rows.map((row) => row.join())).toEqual([
      '2026-06-01,1,1,M1,M2,M2,900,1,1',
      '2026-06-01,1,2,M2,M3,M3,900,1,1',
      '2026-06-01,1,3,M3,M4,M3,900,1,1',
      '2026-06-01,1,4,M3,M5,M3,900,1,1',
    ]);
  });
  it('waits until a day is over', async () => {
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1);
    const sizes = async () => Promise.all(['duels', 'reactions', 'cards'].map(async (name) => (await download(name)).rows.filter((row) => row[0]).length));
    expect(await sizes()).toEqual([0, 0, 0]);
    endDay();
    expect(await sizes()).toEqual([4, 1, 5]);
  });
  it('gives nothing that ties two packs to the same person', async () => {
    const player = await join(world);
    const winners = Array.from({ length: 9 }, (_, index) => index * 5 + 1);
    for (const first of winners) playFor(world, player, [first, first + 1, first + 2, first + 3, first + 4], first);
    endDay();
    const { rows } = await download('duels');
    expect(new Set(rows.map((row) => row[1])).size).toBe(9);
    // Card pages say when a card was kept. In playing order, one of those would give away its neighbors.
    const order = rows.filter((row) => row[2] === '4').map((row) => Number(row[5]!.slice(1)));
    expect(order.toSorted((a, b) => a - b)).toEqual(winners);
    expect(order).not.toEqual(winners);
    const packs = world.db.all<{ id: string }>('SELECT id FROM packs').map((pack) => pack.id);
    for (const name of ['duels', 'cards', 'reactions', 'days']) {
      const { text } = await download(name);
      for (const secret of [player.id, player.name, ...packs]) expect(text).not.toContain(secret);
    }
  });
  it('says when a whole pack was thrown back', async () => {
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1, { reaction: null });
    endDay();
    expect((await download('duels')).rows.map((row) => row[7])).toEqual(['0', '0', '0', '0']);
    expect((await download('reactions')).text.trim()).toBe('day,mid,reaction');
  });
  it('leaves simulated players out, and a demo has none at all', async () => {
    const bot = await join(world);
    world.db.run('UPDATE players SET simulated = 1 WHERE id = ?', bot.id);
    playFor(world, bot, [1, 2, 3, 4, 5], 1);
    endDay();
    for (const name of ['duels', 'reactions']) expect((await download(name)).text.trim().split('\n')).toHaveLength(1);
    world.demo = true;
    expect((await download('duels')).response.status).toBe(404);
  });
  it('lists every reaction once, however many pages that takes', async () => {
    longDay(await Promise.all([join(world), join(world), join(world)]));
    endDay();
    const { rows } = await download('reactions');
    expect(rows).toHaveLength(1_500);
    const perCard = new Map<string, number>();
    for (const [, card] of rows) perCard.set(card!, (perCard.get(card!) ?? 0) + 1);
    expect(perCard.size).toBe(500);
    expect(new Set(perCard.values())).toEqual(new Set([3]));
  });
  it('lets the game go on during a long download', async () => {
    longDay(await Promise.all([join(world), join(world), join(world)]));
    endDay();
    let turns = 0;
    const others = setInterval(() => turns++, 0);
    await download('reactions');
    clearInterval(others);
    expect(turns).toBeGreaterThanOrEqual(3);
  });
  it('lists cards with their record, quoted properly, but not the ones in today’s five', async () => {
    addCards(world, [makeCard(9001, { badge: 'featured' })]);
    world.db.run(`UPDATE cards SET title = 'File:A "good", one.jpg' WHERE id = 1`);
    playFor(world, await join(world), [1, 2, 9001, 4, 5], 1, { control: 9001 });
    endDay();
    // What happens today isn't in there yet.
    playFor(world, await join(world), [1, 12, 13, 14, 15], 1);
    world.db.run(`UPDATE cards SET state = 'daily' WHERE id = 5`);
    const { text, rows } = await download('cards');
    expect(text).toContain('M1,"File:A ""good"", one.jpg",Uncommon,2026-06-01,strange,4,0,,0,wild,');
    expect(rows.map((row) => row[0])).toEqual(['M1', 'M2', 'M4', 'M9001']);
    expect(rows.at(-1)).toMatchObject({ 2: 'Common', 5: '0', 6: '1', 7: 'featured' });
    expect((await start().request('https://rare-commons.test/data/secrets.csv')).status).toBe(404);
  });
});

describe('reporting one of the five', () => {
  it('takes people in three places, not one person with three browsers', async () => {
    world = createWorld();
    loadHouse(world, [houseDay(1), houseDay(2)]);
    const app = start({ clientAddress: (c) => c.req.header('x-from') });
    const complain = async (card: number, from: string) => {
      const [visitor, headers] = [browser(app), { 'x-from': from }];
      const { me } = await visitor.json<Hello>('/api/hello', { headers });
      const { pulled } = await visitor.json<{ pulled: boolean }>('/api/reports', { body: { card, reason: 'sensitive' }, headers });
      // Whoever it was won't be shown it again, whether it counts or not.
      expect(world.db.get('SELECT 1 FROM seen WHERE player_id = ? AND card_id = ?', me.id, card)).toBeDefined();
      return pulled;
    };
    // Today's pick, and the one for tomorrow.
    for (const card of [102, 202]) {
      const pulled: boolean[] = [];
      for (const from of ['192.0.2.1', '192.0.2.1', '192.0.2.1', '192.0.2.1', '192.0.2.2', '192.0.2.2', '192.0.2.3']) pulled.push(await complain(card, from));
      expect(pulled).toEqual([false, false, false, false, false, false, true]);
    }
  });
});

describe('reviewing reports', () => {
  it('is locked without the right token, and entirely when none is set', async () => {
    const ask = (app: Hono, token: string) =>
      app.request('https://rare-commons.test/api/admin/reports', { headers: { authorization: `Bearer ${token}` } });
    expect((await ask(start(), '')).status).toBe(403);
    expect((await ask(start({ adminToken: 'right' }), 'wrong')).status).toBe(403);
    expect((await ask(start({ adminToken: 'right' }), 'right')).status).toBe(200);
  });
  it('can’t be blocked by somebody guessing from elsewhere', async () => {
    const app = start({ adminToken: 'right', clientAddress: (c) => c.req.header('x-from') });
    const ask = (from: string, token: string) =>
      app.request('https://rare-commons.test/api/admin/reports', { headers: { authorization: `Bearer ${token}`, 'x-from': from } });
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await ask('198.51.100.1', 'wrong')).status;
    expect(last).toBe(429);
    expect((await ask('192.0.2.1', 'right')).status).toBe(200);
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
    const html = await (await start().request('https://rare-commons.test/card/1')).text();
    expect(html).toContain('<meta property="og:site_name" content="Rare Commons">');
    expect(html).toContain('<title>&lt;script&gt;alert(1)&lt;/script&gt; $&amp; fox — Uncommon on Rare Commons</title>');
    expect(html).toContain('/1280px-Picture_1.jpg');
    expect(html).not.toContain('<script>alert');
  });
  it('ask whoever gets the link to guess', async () => {
    world = createWorld();
    loadHouse(world, [houseDay(1)]);
    const app = start();
    const title = async (path: string) => {
      const html = await (await app.request(`https://rare-commons.test${path}`)).text();
      return { title: /<title>(.*?)<\/title>/.exec(html)![1], image: /og:image" content="(.*?)"/.exec(html)![1], hidden: html.includes('noindex'), html };
    };
    expect(await title('/')).toMatchObject({ title: 'Five pictures. We kept one. Guess which.', image: 'https://rare-commons.test/five/2026-06-01.jpg', hidden: false });

    const dana = browser(app);
    await dana.request('/api/hello');
    await dana.request('/api/me/nickname', { method: 'PUT', body: { nickname: 'Dana <3' } });
    const { code } = await dana.json<Group>('/api/groups', { body: { name: 'Lunch & co' } });
    await dana.request('/api/rounds/today/keep', { body: { card: 104, ms: 9_000 } });
    const { answers } = await dana.json<Round>('/api/rounds/today/guess', { body: { guesses: [['host', 101]] } });
    const link = await title(`/guess/${answers!.link}`);
    expect(link).toMatchObject({ title: 'Five pictures. Dana &lt;3 kept one. Guess which.', image: 'https://rare-commons.test/five/2026-06-01.jpg', hidden: true });
    expect(link.html).not.toContain('104');
    expect(await title(`/g/${code}`)).toMatchObject({ title: 'Join Lunch &amp; co on Rare Commons', hidden: true });
    expect((await title(`/g/${code}`)).html).toContain('Dana &lt;3 is in.');
    // A link that leads nowhere is still a page.
    expect(await title('/guess/nonsense')).toMatchObject({ title: 'Rare Commons', image: 'https://rare-commons.test/og.jpg' });
  });
  it('do not give away undiscovered cards', async () => {
    expect(await (await start().request('https://rare-commons.test/card/7')).text()).not.toContain('Picture 7');
  });
  it('come with a content security policy', async () => {
    const policy = (await start().request('https://rare-commons.test/')).headers.get('content-security-policy');
    expect(policy).toContain("default-src 'self'");
    expect(policy).toContain('https://thumb.wikimedia.org');
  });
  it('serve a feed of daily winners', async () => {
    const response = await start().request('https://rare-commons.test/daily.xml');
    expect(response.headers.get('content-type')).toMatch(/atom/);
    const feed = await response.text();
    expect(feed).toContain('<feed xmlns="http://www.w3.org/2005/Atom">');
    expect(feed).toContain('<title>Rare Commons: everyone’s favorite</title>');
  });
});

describe('a link from another device', () => {
  it('opens at once in an empty browser, and asks first in one with cards', async () => {
    const app = start();
    const [phone, laptop, tablet] = [browser(app), browser(app), browser(app)];
    const { me } = await phone.json<Table>('/api/table');
    const makeLink = async () => (await phone.json<{ token: string }>('/api/me/link', { body: {} })).token;

    await laptop.request('/api/table');
    expect((await laptop.json<Table>('/api/link', { body: { token: await makeLink() } })).me.id).toBe(me.id);

    const { me: other, packs } = await tablet.json<Table>('/api/table');
    world.advance(20_000);
    await tablet.request(`/api/packs/${packs[0]!.id}/play`, { body: { choices: [1, 1, 1, 1], ms: [], reaction: 'beautiful' } });
    const token = await makeLink();
    const asked = await tablet.request('/api/link', { body: { token } });
    expect(asked.status).toBe(409);
    expect(await asked.json()).toMatchObject({ error: 'confirm', message: expect.stringContaining(me.name) as string });
    expect((await tablet.json<Table>('/api/table')).me.id).toBe(other.id);
    expect((await tablet.json<Table>('/api/link', { body: { token, sure: true } })).me).toMatchObject({ id: me.id, kept: 1 });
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
    // The account is theirs to use. The name on the cards stays made up until they say otherwise.
    expect(after.me).toMatchObject({ id: me.id, name: me.name, wikimedia: 'Example user', ownName: false });
    expect(JSON.stringify(await visitor.json(`/api/players/${me.page}`))).not.toContain('Example user');
    expect(await visitor.json('/api/me/name/wikimedia', { body: {} })).toMatchObject({ name: 'Example user', ownName: true });
    expect(await visitor.json(`/api/players/${me.page}`)).toMatchObject({ player: { name: 'Example user' } });
  });
  it('refuses a callback that did not start here', async () => {
    const visitor = browser(start({ wikimedia }));
    const response = await visitor.request('/auth/wikimedia/callback?code=abc&state=forged');
    expect(response.headers.get('location')).toBe('/binder#signin-failed');
  });
  it('does not exist unless configured', async () => {
    const html = await start().request('https://rare-commons.test/auth/wikimedia');
    expect(html.headers.get('location')).toBeNull();
  });
});
