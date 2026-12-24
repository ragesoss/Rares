import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { SqlJs } from 'sql.js/dist/sql-wasm-inline.js';
import { loadSqlite, openInBrowser } from '../src/preview/sqlite.ts';
import { type PreviewCard, clearOut, dump, liveThrough, passTime, restore, tastes, topUp } from '../src/preview/world.ts';
import { createCrowd, gaussian, seeded } from '../src/server/crowd.ts';
import { dailyState } from '../src/server/daily.ts';
import type { PackRow } from '../src/server/db.ts';
import { dealTable, playPack } from '../src/server/packs.ts';
import { binder, me } from '../src/server/players.ts';
import { loadStarterSet } from '../src/server/site.ts';
import { addCards } from '../src/server/stock.ts';
import { dayOf } from '../src/shared/rules.ts';
import { THEMES } from '../src/shared/themes.ts';
import { createWorld, join, makeCard, reload } from './helpers.ts';

const DAY = 86_400_000;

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
    const crowd = await createCrowd(world, 12, tastes(cards));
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
    const crowd = await createCrowd(world, 12, tastes(cards));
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

  it('fills the demo, and keeps it filled', async () => {
    let clock: number | null = Date.now() - 11 * DAY;
    const world = { ...createWorld(7), now: () => clock ?? Date.now() };
    const log = vi.spyOn(console, 'log').mockReturnValue();
    loadStarterSet(world);
    log.mockRestore();
    const crowd = await createCrowd(world, 50, { appeal: (id) => gaussian(seeded(id)) });
    liveThrough(world, crowd, { days: 10, packs: 50 }, (time) => (clock = time));
    const visitor = await join(world);
    expect(dailyState(world, visitor).yesterday, 'a winner yesterday').not.toBeNull();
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
    const crowd = await createCrowd(world, 12, tastes(cards));
    passTime(world, crowd, 30);
    const player = await join(world);
    for (let turn = 0; turn < 6; turn++) {
      const pack = dealTable(world, reload(world, player))[turn % 3]!;
      world.advance(30_000);
      playPack(world, reload(world, player), pack.id, { choices: [1, 0, 1, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
    }
    const shown = () => [
      ...dealTable(world, reload(world, player)).flatMap((pack) => pack.cards.map((entry) => entry.id)),
      ...dailyState(world, reload(world, player)).pack!.cards.map((entry) => entry.id),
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
    const crowd = await createCrowd(made, 10, tastes(cards));
    for (let day = 0; day < 3; day++) {
      crowd.playDaily(1);
      passTime(made, crowd, 10);
      made.advance(DAY);
    }
    crowd.playDaily(1);
    // JSON is how it travels.
    const snapshot = JSON.parse(JSON.stringify(dump(made.db, dayOf(made.now())))) as ReturnType<typeof dump>;

    const later = made.now() + 5 * DAY;
    const tab = { ...createWorld(9), db: openInBrowser(sqlite), now: () => later };
    restore(tab.db, snapshot, dayOf(later));
    const visitor = await join(tab as ReturnType<typeof createWorld>);
    const today = dailyState(tab, visitor);
    expect(today.day).toBe(dayOf(later));
    expect(today.pack?.cards).toHaveLength(5);
    expect(today.yesterday?.day).toBe(dayOf(later - DAY));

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
    topUp(reopened.db, dump(made.db, dayOf(made.now())));
    const after = reopened.db.all<{ id: number }>('SELECT * FROM cards ORDER BY id');
    expect(after.filter((card) => card.id < 9000)).toEqual(before);
    expect(after.filter((card) => card.id > 9000)).toMatchObject([
      { id: 9001, state: 'pool', tier: 0, finder_id: null }, { id: 9002, state: 'control', tier: 0 },
    ]);
  });
});
