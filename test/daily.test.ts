import { beforeEach, describe, expect, it } from 'vitest';
import { crowned, dailyResult, dailyState, playDaily, rollOver } from '../src/server/daily.ts';
import { gallery, report, resolveReport } from '../src/server/gallery.ts';
import { feed, forget, leaders, me, profile, setTopFive } from '../src/server/players.ts';
import { addCards } from '../src/server/stock.ts';
import type { PlayerRow } from '../src/server/db.ts';
import { DAILY_WIN_POINTS, dayOf } from '../src/shared/rules.ts';
import { type World, card, choicesFor, createWorld, join, makeCard, reload, stockWorld } from './helpers.ts';

const DAY = 86_400_000;
let world: World;
beforeEach(() => {
  world = createWorld();
  stockWorld(world);
  world.db.run(`UPDATE cards SET state = 'final', tier = 4, tier_at = id WHERE id <= 5`);
});

const today = () => dayOf(world.now());
const vote = (player: PlayerRow, winner: number) => {
  const cards = JSON.parse(rollOver(world)!.cards) as number[];
  return playDaily(world, reload(world, player), today(), { choices: choicesFor(cards, winner), ms: [1, 1, 1, 1], reaction: 'moving' });
};

it('puts waiting Legendaries in front of everyone, the same five for all', async () => {
  const [a, b] = [await join(world), await join(world)];
  const first = dailyState(world, a).pack!;
  expect(first.cards.map((entry) => entry.id).sort()).toEqual([1, 2, 3, 4, 5]);
  expect(dailyState(world, b).pack!.cards).toEqual(first.cards);
  expect(first.cards[0]).not.toHaveProperty('title');
});

it('hides the running score until you have played', async () => {
  const [a, b] = [await join(world), await join(world)];
  vote(a, 2);
  expect(() => dailyResult(world, b, today())).toThrow(/Play today/);
  expect(dailyState(world, b)).toMatchObject({ result: null });
  expect(dailyState(world, a)).toMatchObject({ pack: null, result: { plays: 1, mine: { kept: 2 } } });
});

it('can only be played once a day', async () => {
  const player = await join(world);
  vote(player, 2);
  expect(() => vote(player, 3)).toThrow(/already played/);
});

it('gives a lost answer again, even when the day has ended in the meantime', async () => {
  const player = await join(world);
  const day = today();
  const cards = JSON.parse(rollOver(world)!.cards) as number[];
  const play = { choices: choicesFor(cards, 2), ms: [1, 1, 1, 1], reaction: 'moving' as const, cards };
  const answer = playDaily(world, player, day, play);
  expect(playDaily(world, reload(world, player), day, play)).toEqual(answer);
  expect(me(world, player.id)).toMatchObject({ kept: 1, streak: 1 });
  world.advance(DAY);
  expect(playDaily(world, reload(world, player), day, play)).toMatchObject({ day, closed: true, plays: 1, mine: { kept: 2 } });
  expect(() => playDaily(world, reload(world, player), day, { ...play, choices: choicesFor(cards, 3) })).toThrow(/has closed/);
});

it('says how many others agreed with each choice', async () => {
  const players = [await join(world), await join(world), await join(world)];
  vote(players[0]!, 1);
  expect(dailyResult(world, players[0]!, today()).mine!.duels.map((duel) => duel.agree)).toEqual([null, null, null, null]);
  vote(players[1]!, 1);
  vote(players[2]!, 5);
  const { mine } = dailyResult(world, players[0]!, today());
  const cards = JSON.parse(rollOver(world)!.cards) as number[];
  const last = mine!.duels.find((duel) => duel.loser === cards.at(-1) || duel.winner === cards.at(-1))!;
  expect(last.agree).not.toBeNull();
  expect(mine!.duels.every((duel) => duel.agree === null || (duel.agree >= 0 && duel.agree <= 1))).toBe(true);
});

describe('a picture pulled during the day', () => {
  const cardsToday = () => JSON.parse(rollOver(world)!.cards) as number[];
  const pull = async (id: number) => report(world, await join(world), id, 'sensitive');

  it('is replaced, and the other votes stand', async () => {
    const [early, late] = [await join(world), await join(world)];
    vote(early, 3);
    const before = cardsToday();
    await pull(1);
    const after = cardsToday();
    expect(after).toHaveLength(5);
    expect(after).not.toContain(1);
    expect(before.map((id, index) => (id === 1 ? after[index] : id))).toEqual(after);
    expect(new Set(after).size).toBe(5);
    vote(late, 3);
    expect(dailyResult(world, late, today())).toMatchObject({ plays: 2, mine: { kept: 3 } });
    expect(dailyResult(world, late, today()).cards.map((entry) => entry.card.id)).not.toContain(1);
  });

  it('never wins, and gives its substitute back when nobody does', async () => {
    const voters = [await join(world), await join(world), await join(world)];
    voters.forEach((voter) => vote(voter, 1));
    await pull(1);
    const substitute = cardsToday().find((id) => id > 5)!;
    expect(card(world, substitute).state).toBe('daily');
    // All three picks were for a card that is out of the running, so nobody has voted for anything yet.
    expect(dailyResult(world, voters[0]!, today())).toMatchObject({ plays: 0, mine: { kept: 1 } });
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

  it('sends anyone halfway through it back to the new five', async () => {
    const player = await join(world);
    const cards = dailyState(world, player).pack!.cards.map((entry) => entry.id);
    await pull(2);
    const play = { choices: choicesFor(cards, 2), ms: [1, 1, 1, 1], reaction: 'moving' as const, cards };
    expect(() => playDaily(world, reload(world, player), today(), play)).toThrow(/has changed/);
    const fresh = dailyState(world, player).pack!.cards.map((entry) => entry.id);
    expect(playDaily(world, reload(world, player), today(), { ...play, choices: choicesFor(fresh, 4), cards: fresh }).mine!.kept).toBe(4);
  });

  it('closes the pack for the day when there is nothing to put in', async () => {
    const player = await join(world);
    rollOver(world);
    world.db.run(`UPDATE cards SET state = 'out' WHERE state = 'pool'`);
    await pull(2);
    expect(dailyState(world, player)).toMatchObject({ pack: null, result: null });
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
    const { top, best } = profile(world, player.id);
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
    voters.slice(0, 3).forEach((voter) => vote(voter, 3));
    vote(voters[3]!, 1);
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
    voters.forEach((voter) => vote(voter, 3));
    forget(world, voters[0]!);
    world.advance(DAY);
    rollOver(world);
    expect(card(world, 3).tier).toBe(5);
    expect(me(world, voters[1]!.id).points).toBe(1 + DAILY_WIN_POINTS);
    expect(reload(world, voters[0]!)).toMatchObject({ points: 0, gone: 1 });
    expect(world.db.all('SELECT 1 FROM events WHERE player_id = ?', voters[0]!.id)).toEqual([]);
  });

  it('ignores people voting for their own find', async () => {
    const finder = await join(world);
    world.db.run('UPDATE cards SET finder_id = ? WHERE id = 3', finder.id);
    const voters = [await join(world), await join(world), await join(world)];
    vote(finder, 3);
    vote(voters[0]!, 3);
    vote(voters[1]!, 2);
    vote(voters[2]!, 2);
    expect(dailyResult(world, voters[0]!, today()).plays).toBe(3);
    world.advance(DAY);
    rollOver(world);
    expect(crowned(world, 1)[0]).toMatchObject({ card: { id: 2 }, plays: 3 });
  });

  it('crowns nobody when hardly anyone played, and gives the five another go', async () => {
    vote(await join(world), 3);
    world.advance(DAY);
    rollOver(world);
    expect(crowned(world, 5)).toEqual([]);
    const cards = JSON.parse(rollOver(world)!.cards) as number[];
    expect(cards.sort()).toEqual([1, 2, 3, 4, 5]);
    expect(card(world, 3).tier).toBe(4);
  });

  it('catches up after days with nobody around', async () => {
    rollOver(world);
    world.advance(9 * DAY);
    expect(rollOver(world)!.day).toBe(today());
    expect(world.db.all('SELECT 1 FROM dailies WHERE closed = 0')).toHaveLength(1);
  });
});

it('opens with the hand-picked sets while there are no Legendaries yet', async () => {
  const young = createWorld();
  stockWorld(young);
  addCards(young, [8001, 8002, 8003, 8004, 8005].map((id) => makeCard(id, { launch: 1, theme: 'sky' })));
  addCards(young, [8011, 8012, 8013, 8014, 8015].map((id) => makeCard(id, { launch: 2, theme: 'sky' })));
  const ids = (row: { cards: string } | null) => (JSON.parse(row!.cards) as number[]).sort();
  expect(ids(rollOver(young))).toEqual([8001, 8002, 8003, 8004, 8005]);
  const voters = [await join(young), await join(young), await join(young)];
  for (const voter of voters) {
    const cards = JSON.parse(rollOver(young)!.cards) as number[];
    playDaily(young, voter, dayOf(young.now()), { choices: choicesFor(cards, 8002), ms: [1, 1, 1, 1], reaction: 'funny' });
  }
  // One of tomorrow's five turns out to be unsuitable. The set after it lends a card.
  addCards(young, [8021, 8022, 8023, 8024, 8025].map((id) => makeCard(id, { launch: 3, theme: 'paper' })));
  report(young, voters[0]!, 8015, 'scan');
  young.advance(DAY);
  expect(ids(rollOver(young)).slice(0, 4)).toEqual([8011, 8012, 8013, 8014]);
  expect(ids(rollOver(young))[4]).toBeGreaterThan(8020);
  expect(card(young, 8002).tier).toBe(5);
});

describe('streaks', () => {
  it('grow daily, survive until tomorrow ends, then reset', async () => {
    const player = await join(world);
    vote(player, 1);
    world.advance(DAY);
    expect(me(world, player.id)).toMatchObject({ streak: 1, dailyPlayed: false });
    const cards = JSON.parse(rollOver(world)!.cards) as number[];
    vote(player, cards[0]!);
    expect(me(world, player.id)).toMatchObject({ streak: 2, dailyPlayed: true });
    world.advance(2 * DAY);
    expect(me(world, player.id).streak).toBe(0);
  });
});
