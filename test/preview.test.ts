import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SqlJs } from 'sql.js/dist/sql-wasm-inline.js';
import { loadSqlite, openInBrowser } from '../src/preview/sqlite.ts';
import { GROUP_NAME, createFriends } from '../src/preview/friends.ts';
import { type PreviewCard, catchUp, clearOut, dump, liveThrough, passTime, restore, tastes, topUp } from '../src/preview/world.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { crowned } from '../src/server/daily.ts';
import type { PackRow } from '../src/server/db.ts';
import { groupPage, myGroups } from '../src/server/groups.ts';
import { loadHouse } from '../src/server/hosts.ts';
import { numbers } from '../src/server/numbers.ts';
import { dealTable, playPack } from '../src/server/packs.ts';
import { binder, me } from '../src/server/players.ts';
import { guess, pastDays, round } from '../src/server/rounds.ts';
import { loadPictures } from '../src/server/site.ts';
import { addCards } from '../src/server/cards.ts';
import { dayOf } from '../src/shared/rules.ts';
import { THEMES } from '../src/shared/themes.ts';
import type { Group } from '../src/shared/types.ts';
import { DAY, createWorld, houseDay, join, keepCard, look, makeCard, reload } from './helpers.ts';

function smallBox(each: number): PreviewCard[] {
  let id = 1;
  return THEMES.flatMap((theme) =>
    Array.from({ length: each }, () => ({ ...makeCard(id++, { theme: theme.id }), appeal: ((id * 37) % 40) / 10 - 2, suit: null })),
  );
}

describe('a small box of pictures', () => {
  // Several runs, because one alone says more about its seed than about the box.
  it.each([1, 2, 3, 4])('never runs dry, and never deals back what a player keeps (%i)', async (seed) => {
    const world = createWorld(seed);
    const cards = smallBox(20);
    addCards(world, cards);
    const crowd = createCrowd(world, 12, tastes(cards));
    passTime(world, crowd, 60);
    const player = await join(world);
    const kept = new Set<number>();
    const outcomes = new Map<string, number>();
    let recent: number[][] = [];
    for (let turn = 0; turn < 60; turn++) {
      const table = dealTable(world, reload(world, player));
      expect(table.length, `packs on the table after ${turn}`).toBe(3);
      const pack = table[turn % table.length]!;
      const ids = pack.cards.map((card) => card.id);
      expect(ids.filter((id) => kept.has(id)), 'kept cards coming back').toEqual([]);
      expect(ids.filter((id) => recent.flat().includes(id)), 'cards from the last few packs').toEqual([]);
      recent = [...recent, ids].slice(-4);
      world.advance(30_000);
      const result = playPack(world, reload(world, player), pack.id, { choices: [1, 0, 1, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
      kept.add(result.kept.id);
      outcomes.set(result.outcome, (outcomes.get(result.outcome) ?? 0) + 1);
      passTime(world, crowd, 3);
    }
    expect(binder(world, player.id)).toHaveLength(60);
    // There is a ladder to see, not just fresh packs.
    expect(outcomes.get('raised')).toBeGreaterThan(10);
    // Whatever a real player holds keeps its history.
    for (const { card } of binder(world, player.id)) expect(card.tier).toBeGreaterThan(0);
  });

  it('looks after everybody who is visiting, and not just the last one in', async () => {
    const world = createWorld(6);
    const cards = smallBox(24);
    addCards(world, cards);
    const crowd = createCrowd(world, 12, tastes(cards));
    const visitors = [await join(world), await join(world)];
    const kept = visitors.map(() => new Set<number>());
    for (let turn = 0; turn < 60; turn++) {
      const visitor = visitors[turn % 2]!;
      const table = dealTable(world, reload(world, visitor));
      expect(table, `packs on the table after ${turn}`).toHaveLength(3);
      world.advance(30_000);
      const result = playPack(world, reload(world, visitor), table[turn % 3]!.id, { choices: [1, 0, 1, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
      kept[turn % 2]!.add(result.kept.id);
      passTime(world, crowd, 3);
    }
    for (const [index, visitor] of visitors.entries()) {
      expect(new Set(binder(world, visitor.id).map((entry) => entry.card.id))).toEqual(kept[index]);
    }
  });

  it('fills the demo, and keeps it filled', { timeout: 20_000 }, async () => {
    let clock: number | null = Date.now() - 11 * DAY;
    const world = { ...createWorld(7), now: () => clock ?? Date.now() };
    const log = vi.spyOn(console, 'log').mockReturnValue();
    loadPictures(world);
    log.mockRestore();
    const crowd = createCrowd(world, 50, { appeal: (id) => gaussian(seeded(id)) });
    liveThrough(world, crowd, { days: 10, packs: 50 }, (time) => (clock = time));
    const visitor = await join(world);
    expect(crowned(world, 1)[0]?.day, 'a winner yesterday').toBe(dayOf(Date.now() - DAY));
    const met = new Set<number>();
    for (let turn = 0; turn < 60; turn++) {
      const table = dealTable(world, reload(world, visitor));
      expect(table, `packs on the table after ${turn}`).toHaveLength(3);
      const pack = table[turn % 3]!;
      const again = pack.cards.filter((card) => met.has(card.id));
      expect(again, 'pictures seen before').toEqual([]);
      for (const card of pack.cards) met.add(card.id);
      clock = (clock ?? Date.now()) + 30_000;
      playPack(world, reload(world, visitor), pack.id, { choices: [1, 0, 1, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
      passTime(world, crowd, 8);
    }
  });

  it('lets go of cards whose pictures the next edition leaves out', async () => {
    const world = createWorld(5);
    const cards = smallBox(20);
    addCards(world, cards);
    const crowd = createCrowd(world, 12, tastes(cards));
    passTime(world, crowd, 30);
    const player = await join(world);
    for (let turn = 0; turn < 6; turn++) {
      const pack = dealTable(world, reload(world, player))[turn % 3]!;
      world.advance(30_000);
      playPack(world, reload(world, player), pack.id, { choices: [1, 0, 1, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
    }
    const shown = () => [
      ...dealTable(world, reload(world, player)).flatMap((pack) => pack.cards.map((entry) => entry.id)),
      ...look(world, player).cards.map((entry) => entry.id),
      ...binder(world, player.id).map((entry) => entry.card.id),
    ];
    const before = shown();
    expect(before).toHaveLength(15 + 5 + 6);
    // One in every pack, one in today's five and one from the binder.
    const gone = new Set([0, 5, 10, 15, 20].map((index) => before[index]!));
    const next = dump(world.db, dayOf(world.now()));
    next.tables.cards!.rows = next.tables.cards!.rows.filter((row) => !gone.has(row[next.tables.cards!.columns.indexOf('id')] as number));
    clearOut(world, next);
    expect(shown()).toHaveLength(15 + 5 + 5);
    expect(shown().filter((id) => gone.has(id))).toEqual([]);
  });
});

describe('the game in a browser tab', () => {
  let sqlite: SqlJs;
  beforeAll(async () => void (sqlite = await loadSqlite()));

  it('picks up a prepared world as if it had been made today, and survives being saved', async () => {
    const made = createWorld(8);
    const cards = smallBox(14);
    addCards(made, cards);
    const crowd = createCrowd(made, 10, tastes(cards));
    for (let day = 0; day < 3; day++) {
      crowd.playToday(1);
      passTime(made, crowd, 10);
      made.advance(DAY);
    }
    crowd.playToday(1);
    // JSON is how it travels.
    const snapshot = JSON.parse(JSON.stringify(dump(made.db, dayOf(made.now())))) as ReturnType<typeof dump>;

    const later = made.now() + 5 * DAY;
    const tab = { ...createWorld(9), db: openInBrowser(sqlite), now: () => later };
    restore(tab.db, snapshot, dayOf(later));
    const visitor = await join(tab as ReturnType<typeof createWorld>);
    const today = round(tab, visitor, 'today');
    expect(today).toMatchObject({ day: dayOf(later), number: 4, mine: null });
    expect(today.cards).toHaveLength(5);
    expect(pastDays(tab, visitor, null).map((entry) => entry.day)).toEqual([1, 2, 3].map((ago) => dayOf(later - ago * DAY)));

    const [pack] = dealTable(tab, visitor);
    tab.db.run('UPDATE packs SET dealt_at = 0 WHERE id = ?', pack!.id);
    playPack(tab, visitor, pack!.id, { choices: [0, 0, 1, 1], ms: [900, 900, 900, 900], reaction: 'strange' });
    const file = tab.db.save();
    // The first copy goes on working after an export.
    expect(me(tab, visitor.id).packs).toBe(1);

    const reopened = { ...tab, db: openInBrowser(sqlite, file) };
    expect(me(reopened, visitor.id)).toEqual(me(tab, visitor.id));
    expect(binder(reopened, visitor.id)).toEqual(binder(tab, visitor.id));
    expect(reopened.db.all<PackRow>('SELECT * FROM packs ORDER BY rowid')).toEqual(tab.db.all<PackRow>('SELECT * FROM packs ORDER BY rowid'));

    // The next edition has more pictures, some of which its own crowd has already collected.
    const before = reopened.db.all('SELECT * FROM cards ORDER BY id');
    addCards(made, [makeCard(9001, { theme: 'sky' }), makeCard(9002, { theme: 'sky', badge: 'featured' })]);
    crowd.raise(9001, 3);
    loadHouse(made, [houseDay(91)]);
    topUp(reopened.db, dump(made.db, dayOf(made.now())));
    const after = reopened.db.all<{ id: number }>('SELECT * FROM cards ORDER BY id');
    expect(after.filter((card) => card.id < 9000)).toEqual(before);
    expect(after.filter((card) => card.id === 9001 || card.id === 9002)).toMatchObject([
      { id: 9001, state: 'pool', tier: 0, finder_id: null }, { id: 9002, state: 'control', tier: 0 },
    ]);
    // A day from the house comes along too, once, and its pictures wait for it.
    topUp(reopened.db, dump(made.db, dayOf(made.now())));
    expect(reopened.db.all('SELECT house, kept_id FROM fives')).toEqual([{ house: 91, kept_id: 9102 }]);
    expect(after.filter((card) => card.id > 9100)).toMatchObject(Array.from({ length: 5 }, () => ({ launch: 91, tier: 0 })));
  });
});

describe('pretend friends', () => {
  /** Eight days from the house, seven of them over, and nobody else around. */
  const setUp = async () => {
    const world = createWorld(3);
    loadHouse(world, Array.from({ length: 9 }, (_, index) => houseDay(index + 1)));
    for (let day = 0; day < 7; day++) {
      look(world, await join(world));
      world.advance(DAY);
    }
    const friends = createFriends(world, (id) => (id % 5) / 3);
    const visitor = await join(world);
    friends.welcome(visitor);
    return { world, friends, visitor };
  };

  it('are waiting for everyone who is new, all but one', async () => {
    const { world, visitor } = await setUp();
    expect(myGroups(world, visitor)).toMatchObject([{ name: GROUP_NAME }]);
    expect(myGroups(world, visitor)[0]!.people).toHaveLength(5);
    const { minds } = keepCard(world, visitor, look(world, visitor).cards[0]!.id);
    expect(minds.map((mind) => mind.kind)).toEqual(['host', 'friend', 'friend', 'friend', 'friend']);
    expect(minds.map((mind) => mind.chosen)).toEqual([true, true, true, true, false]);
    // There is something to go on for each of them, and they've had a guess at the visitor.
    for (const mind of minds.slice(1)) expect(mind.lately).toHaveLength(5);
    expect(minds.slice(1).map((mind) => mind.ofYou !== null)).toEqual([true, true, true, false]);
  });

  it('have tastes to learn, and readings of each other to look at', async () => {
    const { world, visitor } = await setUp();
    const { code } = myGroups(world, visitor)[0]!;
    keepCard(world, visitor, look(world, visitor).cards[0]!.id);
    guess(world, reload(world, visitor), 'today', []);
    const { habits, ever, people } = groupPage(world, visitor, code) as Group;
    expect(ever.reduce((sum, reader) => sum + reader.of, 0)).toBeGreaterThan(80);
    const loves = new Map(habits.map((habit) => [people.find((person) => person.id === habit.id)!.name, habit.kind]));
    const right = [['Pip', 'funny'], ['Juno', 'beautiful'], ['Moss', 'fascinating'], ['Wren', 'moving']].filter(([name, kind]) => loves.get(name!) === kind);
    expect(right.length).toBeGreaterThanOrEqual(3);
  });

  it('turn up late, one of them, after the visitor is done', async () => {
    const { world, friends, visitor } = await setUp();
    const missing = () => look(world, visitor).minds.filter((mind) => !mind.chosen).map((mind) => mind.id);
    keepCard(world, visitor, look(world, visitor).cards[0]!.id);
    const [late] = missing();
    guess(world, reload(world, visitor), 'today', [[late!, look(world, visitor).cards[3]!.id]]);
    friends.visit();
    expect(missing()).toEqual([late]);
    world.advance(60_000);
    friends.visit();
    expect(missing()).toEqual([]);
    expect(look(world, visitor).minds.find((mind) => mind.id === late)).toMatchObject({ news: true, ofYou: expect.any(Number) as number });
    // And they are there again the next day.
    world.advance(DAY);
    friends.visit();
    expect(look(world, visitor).ready).toHaveLength(3);
  });

  it('go on while the tab is closed', async () => {
    const { world, friends, visitor } = await setUp();
    const cards = Array.from({ length: 200 }, (_, index) => ({ ...makeCard(20_001 + index, { theme: THEMES[index % THEMES.length]!.id }), appeal: 0, suit: null }));
    addCards(world, cards);
    const crowd = createCrowd(world, 6, tastes(cards));
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(world.now() + 2 * DAY);
    const tab = { ...world, now: () => clock ?? Date.now() };
    let clock: number | null = null;
    catchUp(tab, crowd, createFriends(tab, () => 0), world.now(), (time) => (clock = time));
    vi.restoreAllMocks();
    expect(now).toBeLessThanOrEqual(Date.now());
    world.advance(2 * DAY);
    friends.visit();
    expect(look(world, visitor)).toMatchObject({ number: 10, ready: [{}, {}, {}] });
  });

  it('are nobody the operator should count', async () => {
    const { world } = await setUp();
    expect(numbers(world).groups.list).toEqual([]);
  });
});
