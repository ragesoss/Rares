import { beforeEach, describe, expect, it } from 'vitest';
import { dealTable, playPack, redeal } from '../src/server/packs.ts';
import { feed, forget, me, readFeed, tidy } from '../src/server/players.ts';
import { pull, report, resolveReport } from '../src/server/gallery.ts';
import { TABLE_SIZE } from '../src/shared/rules.ts';
import { type World, card, choicesFor, createWorld, dealExactly, join, makeCard, playFor, reload, stockWorld } from './helpers.ts';
import { addCards } from '../src/server/cards.ts';

let world: World;
beforeEach(() => {
  world = createWorld();
  stockWorld(world);
});

describe('dealing', () => {
  it('puts three packs with different themes on the table, one of them Wild', async () => {
    const packs = dealTable(world, await join(world));
    expect(packs).toHaveLength(TABLE_SIZE);
    expect(new Set(packs.map((pack) => pack.theme)).size).toBe(TABLE_SIZE);
    expect(packs.some((pack) => pack.theme === 'wild')).toBe(true);
    expect(packs.every((pack) => new Set(pack.cards.map((entry) => entry.id)).size === 5)).toBe(true);
  });

  it('gives newcomers cards that somebody has already kept', async () => {
    const world = createWorld();
    stockWorld(world, 60, 40);
    world.db.run("UPDATE cards SET tier = 1 WHERE state = 'pool' AND id % 5 > 0");
    for (let i = 0; i < 5; i++) dealTable(world, await join(world));
    expect(world.db.all('SELECT tier, control_id FROM packs')).toEqual(Array(15).fill({ tier: 1, control_id: null }));
  });

  it('saves the step to Legendary for people who have played before', async () => {
    const world = createWorld();
    stockWorld(world, 60);
    world.db.run('UPDATE cards SET tier = 3 WHERE id % 2 = 0');
    world.db.run('UPDATE cards SET tier = 2 WHERE id % 2 = 1');
    const tiers = () => new Set(world.db.all<{ tier: number }>('SELECT tier FROM packs WHERE played_at IS NULL').map((pack) => pack.tier));
    for (let i = 0; i < 5; i++) dealTable(world, await join(world));
    expect(tiers()).toEqual(new Set([2]));
    const regular = await join(world);
    world.db.run('UPDATE players SET packs = 1 WHERE id = ?', regular.id);
    for (let i = 0; i < 10; i++) redeal(world, reload(world, regular));
    expect(tiers()).toContain(3);
  });

  it('leaves unopened packs where they were', async () => {
    const player = await join(world);
    expect(dealTable(world, player)).toEqual(dealTable(world, player));
  });

  it('tells the player nothing but the picture', async () => {
    const [pack] = dealTable(world, await join(world));
    expect(Object.keys(pack!.cards[0]!).sort()).toEqual(['height', 'id', 'original', 'thumb', 'width']);
  });

  it('never deals one card to two people at once', async () => {
    const dealt: number[] = [];
    for (let i = 0; i < 8; i++) dealt.push(...dealTable(world, await join(world)).flatMap((pack) => pack.cards.map((entry) => entry.id)));
    expect(new Set(dealt).size).toBe(dealt.length);
  });

  it('never shows anyone a card they have already judged', async () => {
    const player = await join(world);
    const seen = new Set<number>();
    for (let round = 0; round < 30; round++) {
      const pack = dealTable(world, reload(world, player))[0]!;
      const ids = pack.cards.map((entry) => entry.id);
      expect(ids.filter((id) => seen.has(id))).toEqual([]);
      ids.forEach((id) => seen.add(id));
      world.advance(20_000);
      playPack(world, reload(world, player), pack.id, { choices: [0, 0, 0, 0], ms: [1, 1, 1, 1], reaction: 'funny' });
    }
  });

  describe('a pack left lying around', () => {
    const heldBy = (id: string) => world.db.get<{ held: number }>('SELECT COUNT(*) AS held FROM cards WHERE held_by = ?', id)!.held;

    const someoneElse = async () => void dealTable(world, await join(world));
    const regular = async () => {
      const player = await join(world);
      playFor(world, player, [1, 2, 3, 4, 5], 1);
      return player;
    };

    it.each([
      ['half an hour', regular, 30],
      ['five minutes, if they have never played', () => join(world), 5],
    ])('lends its cards to other people after %s', async (_, arrive, minutes) => {
      const [pack] = dealTable(world, reload(world, await arrive()));
      world.advance((minutes - 1) * 60_000);
      await someoneElse();
      expect(heldBy(pack!.id)).toBe(5);
      world.advance(2 * 60_000);
      await someoneElse();
      expect(heldBy(pack!.id)).toBe(0);
    });

    it.each([['a regular', regular, 20], ['a newcomer', () => join(world), 4]])('stays put while %s keeps coming back to it', async (_, arrive, minutes) => {
      const player = reload(world, await arrive());
      const [pack] = dealTable(world, player);
      for (let i = 0; i < 5; i++) {
        world.advance(minutes * 60_000);
        dealTable(world, player);
        await someoneElse();
      }
      expect(heldBy(pack!.id)).toBe(5);
    });

    it('is replaced if its player has met one of its cards somewhere else', async () => {
      const player = await join(world);
      const [pack] = dealTable(world, player);
      world.db.run('INSERT INTO seen (player_id, card_id) VALUES (?, ?)', player.id, pack!.cards[2]!.id);
      const after = dealTable(world, player);
      expect(after).toHaveLength(TABLE_SIZE);
      expect(after.map((entry) => entry.id)).not.toContain(pack!.id);
      expect(heldBy(pack!.id)).toBe(0);
    });

    it('can still be played if nobody else took the card', async () => {
      const player = await join(world);
      const pack = dealExactly(world, player, [1, 2, 3, 4, 5]);
      world.advance(5 * 3_600_000);
      world.db.run('UPDATE cards SET held_by = NULL');
      dealExactly(world, await join(world), [5, 6, 7, 8, 9]);
      const reveal = playPack(world, player, pack.id, { choices: [0, 0, 0, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
      expect(reveal).toMatchObject({ outcome: 'found', kept: { id: 1, tier: 1 } });
      // Card 5 is in somebody else's hands now, so losing here doesn't touch it.
      expect(card(world, 2).state).toBe('out');
      expect(card(world, 5).state).toBe('pool');
    });

    it('is gone if somebody else did', async () => {
      const player = await join(world);
      const pack = dealExactly(world, player, [1, 2, 3, 4, 5]);
      world.db.run('UPDATE cards SET held_by = NULL');
      playFor(world, await join(world), [1, 6, 7, 8, 9], 1);
      const late = () => playPack(world, player, pack.id, { choices: [0, 0, 0, 0], ms: [900, 900, 900, 900], reaction: 'funny' });
      expect(late).toThrow(/somebody else/);
      expect(card(world, 1).tier).toBe(1);
      expect(dealTable(world, player)).toHaveLength(TABLE_SIZE);
    });

    it('is cleared away after a week, along with a visitor who never played', async () => {
      const visitor = await join(world);
      const regular = await join(world);
      dealTable(world, visitor);
      playFor(world, regular, [1, 2, 3, 4, 5], 1);
      world.advance(31 * 86_400_000);
      tidy(world);
      expect(world.db.get('SELECT 1 FROM packs WHERE played_at IS NULL')).toBeUndefined();
      expect(world.db.all<{ id: string }>('SELECT id FROM players').map((row) => row.id)).toEqual([regular.id]);
      expect(world.db.get('SELECT 1 FROM cards WHERE held_by IS NOT NULL')).toBeUndefined();
    });
  });

  it('copes with an almost empty box', async () => {
    const empty = createWorld();
    addCards(empty, [1, 2, 3].map((id) => makeCard(id)));
    expect(dealTable(empty, await join(empty))).toEqual([]);
  });
});

describe('keeping a card', () => {
  it('makes it Uncommon, credits the finder, and retires the rest', async () => {
    const player = await join(world);
    const reveal = playFor(world, player, [1, 2, 3, 4, 5], 3);
    expect(reveal).toMatchObject({ outcome: 'found', from: 0, to: 1, points: 1, control: null });
    expect(reveal.kept).toMatchObject({ id: 3, name: 'Picture 3', tier: 1, suit: 'strange', finder: { id: player.page } });
    expect(card(world, 3)).toMatchObject({ state: 'pool', tier: 1, finder_id: player.id, held_by: null });
    for (const id of [1, 2, 4, 5]) expect(card(world, id).state).toBe('out');
    expect(me(world, player.id)).toMatchObject({ points: 1, kept: 1, packs: 1 });
  });

  it('records all four head-to-heads', async () => {
    playFor(world, await join(world), [1, 2, 3, 4, 5], 3);
    const duels = world.db.all<Record<string, number>>('SELECT champion, challenger, winner, counted FROM duels ORDER BY round');
    expect(duels.map((duel) => ({ ...duel }))).toEqual([
      { champion: 1, challenger: 2, winner: 2, counted: 1 },
      { champion: 2, challenger: 3, winner: 3, counted: 1 },
      { champion: 3, challenger: 4, winner: 3, counted: 1 },
      { champion: 3, challenger: 5, winner: 3, counted: 1 },
    ]);
  });

  it('cannot be done twice, or with somebody else’s pack', async () => {
    const [player, stranger] = [await join(world), await join(world)];
    const pack = dealTable(world, player)[0]!;
    world.advance(20_000);
    const play = { choices: choicesFor([0, 1, 2, 3, 4], 0), ms: [1, 1, 1, 1], reaction: 'funny' as const };
    expect(() => playPack(world, stranger, pack.id, play)).toThrow(/went back/);
    playPack(world, player, pack.id, play);
    expect(() => playPack(world, reload(world, player), pack.id, { ...play, choices: [1, 0, 0, 0] })).toThrow(/already played/);
    expect(() => playPack(world, reload(world, player), pack.id, { ...play, reaction: 'moving' })).toThrow(/already played/);
  });
});

describe('a play that is sent again because the answer got lost', () => {
  const PACKS = {
    found: {},
    raised: { tier: 2 },
    spotted: { control: true },
    tossed: { reaction: null },
    rushed: { wait: 500 },
  } satisfies Record<string, { tier?: number; control?: boolean; reaction?: null; wait?: number }>;

  it.each(Object.entries(PACKS))('gets the same answer, and changes nothing: %s', async (outcome, options: { tier?: number; control?: boolean; reaction?: null; wait?: number }) => {
    world = createWorld();
    stockWorld(world, 60, 1);
    const control = world.db.get<{ id: number }>(`SELECT id FROM cards WHERE state = 'control'`)!.id;
    const five = [1, 2, options.control ? control : 3, 4, 5];
    world.db.run(`UPDATE cards SET tier = ? WHERE id <= 5`, options.tier ?? 0);
    const player = await join(world);
    const pack = dealExactly(world, player, five, { control: options.control ? control : undefined });
    const play = { choices: choicesFor(five, five[2]!), ms: [900, 900, 900, 900], reaction: options.reaction === undefined ? 'moving' as const : null };
    const everything = () => ['players', 'cards', 'packs', 'duels', 'keeps', 'climbs', 'events', 'seen'].map((table) => world.db.all(`SELECT * FROM ${table}`));

    world.advance(options.wait ?? 20_000);
    const answer = playPack(world, reload(world, player), pack.id, play);
    expect(answer.outcome).toBe(outcome);
    const after = everything();
    world.advance(20_000);
    expect(playPack(world, reload(world, player), pack.id, play)).toEqual(answer);
    expect(everything()).toEqual(after);
  });

  it('still says what the pick did after the card has gone further', async () => {
    const [player, next] = [await join(world), await join(world)];
    const pack = dealExactly(world, player, [1, 2, 3, 4, 5]);
    const play = { choices: choicesFor([1, 2, 3, 4, 5], 3), ms: [900, 900, 900, 900], reaction: 'moving' as const };
    world.advance(20_000);
    playPack(world, reload(world, player), pack.id, play);
    world.db.run('UPDATE cards SET tier = 1 WHERE id IN (6, 7, 8, 9)');
    playFor(world, next, [3, 6, 7, 8, 9], 3);
    expect(playPack(world, reload(world, player), pack.id, play)).toMatchObject({ outcome: 'found', from: 0, to: 1, kept: { tier: 2 } });
  });
});

describe('climbing', () => {
  /** Take card 1 up the ladder, one new player per step. */
  async function climbTo(tier: number) {
    const players = [];
    for (let step = 0; step < tier; step++) {
      const player = await join(world);
      const rivals = [2, 3, 4, 5].map((offset) => offset + step * 10);
      for (const id of rivals) world.db.run('UPDATE cards SET tier = ? WHERE id = ?', step, id);
      playFor(world, player, [1, ...rivals], 1);
      players.push(player);
    }
    return players;
  }

  it('takes four different people to make a Legendary', async () => {
    const players = await climbTo(4);
    expect(card(world, 1)).toMatchObject({ tier: 4, state: 'final', finder_id: players[0]!.id });
    const climbs = world.db.all<{ tier: number }>('SELECT tier FROM climbs WHERE card_id = 1 ORDER BY id');
    expect(climbs.map((climb) => climb.tier)).toEqual([1, 2, 3, 4]);
  });

  it('pays everyone who kept it earlier, and early birds most', async () => {
    const players = await climbTo(4);
    const points = players.map((player) => me(world, player.id).points);
    // Kept at worth 1, 5, 25 and 125: each gains the difference as it rises, plus one for keeping.
    expect(points).toEqual([1 + 124, 1 + 120, 1 + 100, 1]);
  });

  it('tells them about it until they have read it', async () => {
    const [finder] = await climbTo(3);
    expect(me(world, finder!.id).unseen).toBe(2);
    const events = feed(world, finder!);
    expect(events.map((event) => [event.kind, event.tier, event.points])).toEqual([['climb', 3, 20], ['climb', 2, 4]]);
    expect(feed(world, finder!)).toEqual(events);

    readFeed(world, finder!, events[1]!.id);
    expect(feed(world, finder!)).toEqual([events[0]]);
    readFeed(world, finder!, events[0]!.id);
    expect(feed(world, finder!)).toEqual([]);
    expect(me(world, finder!.id).unseen).toBe(0);
  });

  it('leaves out news of a card that has been taken out of play', async () => {
    const [finder] = await climbTo(3);
    world.db.run(`UPDATE cards SET state = 'pulled' WHERE id = 1`);
    expect(me(world, finder!.id).unseen).toBe(0);
    expect(feed(world, finder!)).toEqual([]);
  });

  it('gives the credit to nobody else when the finder leaves', async () => {
    const [finder] = await climbTo(1);
    forget(world, finder!);
    for (const id of [12, 13, 14, 15]) world.db.run('UPDATE cards SET tier = 1 WHERE id = ?', id);
    playFor(world, await join(world), [1, 12, 13, 14, 15], 1);
    expect(card(world, 1)).toMatchObject({ tier: 2, finder_id: null });
  });

  it('lets losers keep the tier they earned', async () => {
    const player = await join(world);
    for (const id of [1, 2, 3, 4, 5]) world.db.run('UPDATE cards SET tier = 2 WHERE id = ?', id);
    playFor(world, player, [1, 2, 3, 4, 5], 1);
    expect(card(world, 2)).toMatchObject({ tier: 2, state: 'out' });
  });
});

describe('hidden Featured Pictures', () => {
  beforeEach(() => addCards(world, [makeCard(9001, { badge: 'featured' })]));

  it('are spotted without climbing, and give the rest a second chance', async () => {
    const player = await join(world);
    const reveal = playFor(world, player, [1, 9001, 2, 3, 4], 9001, { control: 9001 });
    expect(reveal).toMatchObject({ outcome: 'spotted', from: 0, to: 0, control: { id: 9001, kept: true } });
    expect(card(world, 9001)).toMatchObject({ state: 'control', tier: 0 });
    expect(card(world, 1)).toMatchObject({ state: 'pool', mulligans: 1, held_by: null });
    playFor(world, await join(world), [1, 9001, 2, 3, 4], 9001, { control: 9001 });
    expect(card(world, 1).state).toBe('out');
  });

  it('make beating one worth remembering', async () => {
    const reveal = playFor(world, await join(world), [1, 9001, 2, 3, 4], 1, { control: 9001 });
    expect(reveal).toMatchObject({ outcome: 'found', control: { id: 9001, kept: false } });
    expect(reveal.kept.upsets).toBe(1);
    expect(card(world, 9001).state).toBe('control');
  });
});

describe('tossing a pack', () => {
  it('ends the run for cards nobody has vouched for', async () => {
    const player = await join(world);
    expect(playFor(world, player, [1, 2, 3, 4, 5], 1, { reaction: null })).toMatchObject({ outcome: 'tossed', points: 0 });
    expect([1, 2, 3, 4, 5].map((id) => card(world, id).state)).toEqual(Array(5).fill('out'));
    expect(me(world, player.id)).toMatchObject({ kept: 0, points: 0 });
  });

  it('gives climbing cards one more chance', async () => {
    for (const id of [1, 2, 3, 4, 5]) world.db.run('UPDATE cards SET tier = 1 WHERE id = ?', id);
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1, { reaction: null });
    expect(card(world, 1)).toMatchObject({ state: 'pool', mulligans: 1 });
    playFor(world, await join(world), [1, 2, 3, 4, 5], 1, { reaction: null });
    expect(card(world, 1).state).toBe('out');
  });
});

it('does not let anyone promote cards without looking', async () => {
  const player = await join(world);
  const reveal = playFor(world, player, [1, 2, 3, 4, 5], 1, { hurry: true });
  expect(reveal).toMatchObject({ outcome: 'rushed', from: 0, to: 0, points: 0 });
  expect(card(world, 1)).toMatchObject({ tier: 0, state: 'pool', held_by: null });
  expect(world.db.all('SELECT 1 FROM duels WHERE counted = 1')).toEqual([]);
  expect(me(world, player.id)).toMatchObject({ kept: 0, packs: 0 });
});

it('sees through two packs sent in together', async () => {
  const player = await join(world);
  const packs = [dealExactly(world, player, [1, 2, 3, 4, 5]), dealExactly(world, player, [6, 7, 8, 9, 10])];
  world.advance(20_000);
  // Both requests looked the player up before either was dealt with.
  const outcomes = packs.map((pack) => playPack(world, player, pack.id, { choices: [0, 0, 0, 0], ms: [900, 900, 900, 900], reaction: 'funny' }).outcome);
  expect(outcomes).toEqual(['found', 'rushed']);
});

describe('reports', () => {
  it('pull a card at once, even from a pack that is already on a table', async () => {
    const [player, reporter] = [await join(world), await join(world)];
    const pack = dealTable(world, player)[0]!;
    const target = pack.cards[0]!.id;
    expect(report(world, reporter, target, 'sensitive')).toEqual({ pulled: true });
    world.advance(20_000);
    expect(() =>
      playPack(world, player, pack.id, { choices: [0, 0, 0, 0], ms: [1, 1, 1, 1], reaction: 'funny' }),
    ).toThrow(/pulled from play/);
    expect(dealTable(world, reload(world, player)).flatMap((entry) => entry.cards).map((entry) => entry.id)).not.toContain(target);
  });

  it('need three people once a reviewer has cleared the card', async () => {
    report(world, await join(world), 1, 'sensitive');
    resolveReport(world, 1, 'restore');
    expect(card(world, 1)).toMatchObject({ state: 'pool', cleared: 1 });
    expect(report(world, await join(world), 1, 'sensitive').pulled).toBe(false);
    expect(report(world, await join(world), 1, 'sensitive').pulled).toBe(false);
    expect(report(world, await join(world), 1, 'sensitive').pulled).toBe(true);
  });

  it.each(['pool', 'out', 'final', 'crowned', 'control'])('put a card back where it was: %s', async (state) => {
    world.db.run('UPDATE cards SET state = ?, tier = 2 WHERE id = 1', state);
    report(world, await join(world), 1, 'scan');
    expect(card(world, 1).state).toBe('pulled');
    // Being told twice changes nothing.
    pull(world, 1);
    resolveReport(world, 1, 'restore');
    expect(card(world, 1)).toMatchObject({ state, tier: 2 });
  });

  it('leave a card alone that was never pulled', async () => {
    world.db.run(`UPDATE cards SET state = 'out', cleared = 1 WHERE id = 1`);
    report(world, await join(world), 1, 'scan');
    resolveReport(world, 1, 'restore');
    expect(card(world, 1).state).toBe('out');
  });

  it('cannot be stuffed by one person', async () => {
    const player = await join(world);
    report(world, player, 1, 'scan');
    resolveReport(world, 1, 'restore');
    for (let i = 0; i < 5; i++) report(world, player, 1, 'scan');
    expect(card(world, 1).state).toBe('pool');
  });
});

it('keeps pictures set aside for a day out of packs, however far they have climbed', async () => {
  world.db.run('UPDATE cards SET launch = 1 WHERE id % 60 > 14');
  world.db.run('UPDATE cards SET launch = -1, tier = 2, tier_at = 1 WHERE id % 60 = 14');
  for (let i = 0; i < 6; i++) {
    const ids = dealTable(world, await join(world)).flatMap((pack) => pack.cards).map((entry) => entry.id);
    expect(ids.filter((id) => card(world, id).launch !== 0)).toEqual([]);
  }
});

it('doesn’t hide a Featured Picture in a pack that is about to have a day', async () => {
  addCards(world, Array.from({ length: 30 }, (_, index) => makeCard(9001 + index, { badge: 'featured' })));
  const hidden = async () => {
    let count = 0;
    for (let i = 0; i < 12; i++) {
      const player = await join(world);
      world.db.run('UPDATE players SET packs = 9 WHERE id = ?', player.id);
      count += dealTable(world, reload(world, player)).flatMap((pack) => pack.cards).filter((entry) => entry.id > 9000).length;
    }
    return count;
  };
  world.db.run('UPDATE cards SET launch = 3 WHERE id > 9000');
  expect(await hidden()).toBe(0);
  world.db.run('UPDATE cards SET launch = 0 WHERE id > 9000');
  expect(await hidden()).toBeGreaterThan(0);
});

it('deals different themes to anyone who wants something else', async () => {
  const player = await join(world);
  const before = dealTable(world, player);
  const after = redeal(world, player);
  expect(card(world, before[0]!.cards[0]!.id).held_by).toBeNull();
  const themes = (packs: typeof before) => packs.map((pack) => pack.theme).filter((theme) => theme !== 'wild');
  expect(themes(after).filter((theme) => themes(before).includes(theme))).toEqual([]);
  expect(after).toHaveLength(TABLE_SIZE);
});
