import { beforeEach, describe, expect, it } from 'vitest';
import { addCards } from '../src/server/cards.ts';
import { crowned, notesOf, numberOf, rollOver } from '../src/server/daily.ts';
import type { PlayerRow } from '../src/server/db.ts';
import { gallery, report, resolveReport } from '../src/server/gallery.ts';
import { book, loadHouse, saveDesk } from '../src/server/hosts.ts';
import { feed, forget, leaders, me, profile, setTopFive } from '../src/server/players.ts';
import { guess } from '../src/server/rounds.ts';
import { DAILY_WIN_POINTS, REACTIONS, addDays, dayOf } from '../src/shared/rules.ts';
import { DAY, type World, card, createWorld, houseDay, join, keepCard, look, makeCard, reload, stockWorld } from './helpers.ts';

let world: World;
const KINDS = REACTIONS.map((kind) => kind.id);
beforeEach(() => {
  world = createWorld();
  stockWorld(world);
  // Five Legendaries, one of each kind.
  KINDS.forEach((kind, index) => world.db.run(`UPDATE cards SET state = 'final', tier = 4, tier_at = id, suit = ? WHERE id = ?`, kind, index + 1));
});

const today = () => dayOf(world.now());
const cardsToday = () => JSON.parse(rollOver(world)!.cards) as number[];
/** What a player gets to see once they've kept one and had their guess. */
const results = (player: PlayerRow, day = 'today') => guess(world, reload(world, player), day, []).answers!;

it('puts waiting Legendaries in front of everyone, one of each kind and the same five for all', async () => {
  const [a, b] = [await join(world), await join(world)];
  expect(cardsToday().toSorted()).toEqual([1, 2, 3, 4, 5]);
  expect(look(world, a).cards).toEqual(look(world, b).cards);
  const notes = notesOf(rollOver(world)!);
  expect(KINDS.map((_, index) => notes[index + 1]!.kind)).toEqual(KINDS);
});

it('looks for the best of each kind when there are no Legendaries', () => {
  world.db.run(`UPDATE cards SET state = 'out' WHERE id <= 5`);
  world.db.run(`UPDATE cards SET tier = 2, suit = 'funny' WHERE id BETWEEN 11 AND 15`);
  world.db.run(`UPDATE cards SET tier = 1, suit = 'moving' WHERE id = 20`);
  const cards = cardsToday();
  // One funny one is enough, however many there are. A kind nobody has found anything for leaves room for another.
  expect(cards).toContain(20);
  expect(cards.filter((id) => id >= 11 && id <= 15).length).toBeGreaterThanOrEqual(1);
  expect(new Set(cards).size).toBe(5);
});

it('leaves alone what a guest has chosen for another day', () => {
  const token = book(world, addDays(today(), 2), 'Robin');
  saveDesk(world, token, { name: 'Robin', picks: KINDS.map((kind, index) => ({ id: index + 1, kind })), kept: 1 });
  for (let day = 0; day < 2; day++) {
    expect(cardsToday().filter((id) => id <= 5)).toEqual([]);
    world.advance(DAY);
  }
  expect(cardsToday()).toEqual([1, 2, 3, 4, 5]);
});

it('never shows two pictures by the same person', () => {
  world.db.run(`UPDATE cards SET author = 'Somebody' WHERE id IN (1, 2)`);
  const authors = cardsToday().map((id) => card(world, id).author);
  expect(new Set(authors).size).toBe(5);
});

it('numbers the days people could play, not the ones nobody was there for', () => {
  rollOver(world);
  expect(numberOf(world, today())).toBe(1);
  world.advance(9 * DAY);
  rollOver(world);
  expect(numberOf(world, today())).toBe(2);
});

describe('a picture pulled during the day', () => {
  const pull = async (id: number) => {
    for (let i = 0; i < 3; i++) report(world, await join(world), id, 'sensitive');
  };

  it('takes several people, so nobody spoils the day for the rest', async () => {
    rollOver(world);
    const complain = async () => report(world, await join(world), 1, 'sensitive').pulled;
    expect([await complain(), await complain(), await complain()]).toEqual([false, false, true]);
  });

  it('takes more of them once many have played', async () => {
    for (let i = 0; i < 401; i++) keepCard(world, await join(world), 3);
    const complain = async () => report(world, await join(world), 1, 'sensitive').pulled;
    for (let i = 0; i < 4; i++) expect(await complain()).toBe(false);
    expect(await complain()).toBe(true);
  });

  it('is replaced, and the other votes stand', async () => {
    const [early, late] = [await join(world), await join(world)];
    keepCard(world, early, 3);
    const before = cardsToday();
    await pull(1);
    const after = cardsToday();
    expect(after).toHaveLength(5);
    expect(after).not.toContain(1);
    expect(before.map((id, index) => (id === 1 ? after[index] : id))).toEqual(after);
    expect(new Set(after).size).toBe(5);
    keepCard(world, late, 3);
    expect(results(late)).toMatchObject({ plays: 2 });
    expect(results(late).cards.map((entry) => entry.card.id)).not.toContain(1);
  });

  it('never wins, and gives its substitute back when nobody does', async () => {
    const voters = [await join(world), await join(world), await join(world)];
    voters.forEach((voter) => void keepCard(world, voter, 1));
    await pull(1);
    const substitute = cardsToday().find((id) => id > 5)!;
    expect(card(world, substitute).state).toBe('daily');
    // All three picks were for a card that is out of the running, so nobody has voted for anything yet.
    expect(results(voters[0]!)).toMatchObject({ plays: 0 });
    expect(look(world, voters[0]!).mine).toBe(1);
    world.advance(DAY);
    rollOver(world);
    expect(card(world, 1).state).toBe('pulled');
    expect(crowned(world, 5)).toEqual([]);
    expect(card(world, substitute).tier).toBeLessThan(5);
  });

  it('goes back to waiting for its day if a reviewer says it was fine', async () => {
    rollOver(world);
    await pull(1);
    resolveReport(world, 1, 'restore');
    expect(card(world, 1)).toMatchObject({ state: 'final', tier: 4 });
    // It isn't in two places at once.
    expect(cardsToday()).not.toContain(1);
  });

  it('leaves four when there is nothing to put in', async () => {
    const player = await join(world);
    rollOver(world);
    world.db.run(`UPDATE cards SET state = 'out' WHERE state = 'pool'`);
    await pull(2);
    expect(look(world, player).cards).toHaveLength(4);
    expect(keepCard(world, player, 3).mine).toBe(3);
  });
});

it('keeps today’s five off everybody’s pages until it closes', async () => {
  const player = await join(world);
  for (const id of [1, 6]) {
    world.db.run(`UPDATE cards SET tier = ?, finder_id = ? WHERE id = ?`, id === 1 ? 4 : 2, player.id, id);
    world.db.run(`INSERT INTO keeps (player_id, card_id, reaction, basis, at) VALUES (?, ?, 'funny', 1, 0)`, player.id, id);
  }
  world.db.run('UPDATE players SET points = 5 WHERE id = ?', player.id);
  setTopFive(world, player, [1, 6]);
  const shown = () => {
    const { top, best } = profile(world, player.page);
    return [top, best, leaders(world, 'all').map((leader) => leader.best!), gallery(world, {}).cards].map((cards) => cards.map((entry) => entry.id));
  };
  expect(shown()).toMatchObject([[1, 6], [1, 6], [1], expect.arrayContaining([1])]);
  rollOver(world);
  expect(card(world, 1).state).toBe('daily');
  expect(shown()).toMatchObject([[6], [6], [6], expect.not.arrayContaining([1])]);
});

describe('closing', () => {
  it('crowns the most-kept card and pays everyone who backed it', async () => {
    const finder = await join(world);
    world.db.run('UPDATE cards SET finder_id = ? WHERE id = 3', finder.id);
    world.db.run(`INSERT INTO keeps (player_id, card_id, reaction, basis, at) VALUES (?, 3, 'funny', 1, 0)`, finder.id);
    const voters = [await join(world), await join(world), await join(world), await join(world)];
    voters.slice(0, 3).forEach((voter) => void keepCard(world, voter, 3));
    keepCard(world, voters[3]!, 1);
    world.advance(DAY);
    rollOver(world);

    expect(card(world, 3)).toMatchObject({ tier: 5, state: 'crowned' });
    expect(card(world, 1)).toMatchObject({ tier: 4, state: 'out' });
    expect(crowned(world, 5)).toMatchObject([{ card: { id: 3 }, plays: 4, share: 0.75 }]);
    expect(feed(world, voters[0]!)).toMatchObject([{ kind: 'daily', points: DAILY_WIN_POINTS }]);
    expect(feed(world, voters[3]!)).toEqual([]);
    expect(feed(world, finder)).toMatchObject([{ kind: 'crown', points: 500 }]);
  });

  it('pays nothing to somebody who has asked to be forgotten', async () => {
    const voters = [await join(world), await join(world), await join(world)];
    voters.forEach((voter) => void keepCard(world, voter, 3));
    forget(world, voters[0]!);
    world.advance(DAY);
    rollOver(world);
    expect(card(world, 3).tier).toBe(5);
    expect(me(world, voters[1]!.id).points).toBe(1 + DAILY_WIN_POINTS);
    expect(reload(world, voters[0]!)).toMatchObject({ points: 0, gone: 1 });
    expect(world.db.all('SELECT 1 FROM events WHERE player_id = ?', voters[0]!.id)).toEqual([]);
  });

  it('ignores people voting for their own find, and picks nobody took time over', async () => {
    const finder = await join(world);
    world.db.run('UPDATE cards SET finder_id = ? WHERE id = 3', finder.id);
    const voters = [await join(world), await join(world), await join(world), await join(world)];
    keepCard(world, finder, 3);
    keepCard(world, voters[0]!, 3);
    keepCard(world, voters[1]!, 2);
    keepCard(world, voters[2]!, 2);
    keepCard(world, voters[3]!, 3, 'today', 200);
    expect(results(voters[0]!).plays).toBe(3);
    world.advance(DAY);
    rollOver(world);
    expect(crowned(world, 1)[0]).toMatchObject({ card: { id: 2 }, plays: 3 });
  });

  it('gives a tie to the one the host kept', async () => {
    world = createWorld();
    loadHouse(world, [houseDay(1, 104)]);
    for (const id of [101, 101, 104, 104]) keepCard(world, await join(world), id);
    world.advance(DAY);
    rollOver(world);
    expect(crowned(world, 1)[0]).toMatchObject({ card: { id: 104 }, share: 0.5 });
  });

  it('crowns nobody when hardly anyone played, and gives the five another go once people have forgotten them', async () => {
    keepCard(world, await join(world), 3);
    world.advance(DAY);
    rollOver(world);
    expect(crowned(world, 5)).toEqual([]);
    expect(card(world, 3)).toMatchObject({ tier: 4, state: 'final' });
    expect(cardsToday().filter((id) => id <= 5)).toEqual([]);
    world.advance(59 * DAY);
    expect(cardsToday().toSorted()).toEqual([1, 2, 3, 4, 5]);
  });

  it('never has the same picture twice in a row, however few people play', () => {
    const recent: number[][] = [];
    // Everything has been found by somebody, and nothing ever gets enough votes.
    world.db.run(`UPDATE cards SET tier = 1 + id % 3, suit = (SELECT value FROM json_each(?) WHERE key = id % 5) WHERE id > 5`, JSON.stringify(KINDS));
    for (let day = 0; day < 6; day++, world.advance(DAY)) recent.push(cardsToday());
    expect(recent.map((cards) => cards.length)).toEqual([5, 5, 5, 5, 5, 5]);
    expect(new Set(recent.flat()).size).toBe(30);
  });

  it('would rather show a picture again than none at all', () => {
    const first = cardsToday();
    world.db.run(`UPDATE cards SET state = 'out' WHERE state != 'daily'`);
    world.advance(DAY);
    expect(cardsToday().toSorted()).toEqual(first.toSorted());
  });

  it('catches up after days with nobody around', async () => {
    rollOver(world);
    world.advance(9 * DAY);
    expect(rollOver(world)!.day).toBe(today());
    expect(world.db.all('SELECT 1 FROM dailies WHERE closed = 0')).toHaveLength(1);
  });

  it('waits for eight in the morning', () => {
    world.clock = Date.parse('2026-06-02T07:59:00Z');
    expect(rollOver(world)!.day).toBe('2026-06-01');
    world.advance(60_000);
    expect(rollOver(world)!.day).toBe('2026-06-02');
  });
});

it('has nothing to show when the box is empty', async () => {
  const empty = createWorld();
  addCards(empty, [makeCard(1, { theme: 'sky' })]);
  expect(rollOver(empty)).toBeNull();
  const player = await join(empty);
  expect(() => look(empty, player)).toThrow(/no five today/);
});

describe('streaks', () => {
  it('grow daily, survive until tomorrow ends, then reset', async () => {
    const player = await join(world);
    keepCard(world, player, 1);
    world.advance(DAY);
    expect(me(world, player.id)).toMatchObject({ streak: 1, playedToday: false });
    keepCard(world, player, cardsToday()[0]!);
    expect(me(world, player.id)).toMatchObject({ streak: 2, playedToday: true });
    world.advance(2 * DAY);
    expect(me(world, player.id).streak).toBe(0);
  });

  it('aren’t made up for by playing yesterday’s', async () => {
    const player = await join(world);
    const missed = today();
    rollOver(world);
    world.advance(DAY);
    keepCard(world, player, cardsToday()[0]!);
    keepCard(world, player, look(world, player, missed).cards[1]!.id, missed);
    expect(me(world, player.id)).toMatchObject({ streak: 1, kept: 2 });
  });
});
