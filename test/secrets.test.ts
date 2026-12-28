/** What the game must never give away: what somebody kept, before you've had your guess, and who is behind a made-up name. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayerRow } from '../src/server/db.ts';
import { groupPage, introduce, joinGroup } from '../src/server/groups.ts';
import { feed, leaders, me, profile } from '../src/server/players.ts';
import { guess } from '../src/server/rounds.ts';
import { TIER, addDays, dayOf } from '../src/shared/rules.ts';
import type { Group } from '../src/shared/types.ts';
import { DAY, type World, createWorld, friends, hostedWorld, join, keepCard, look, playFor, reload, stockWorld } from './helpers.ts';

let world: World;
const today = () => dayOf(world.now());
const say = (player: PlayerRow, guesses: [string, number | null][], id = 'today') => guess(world, reload(world, player), id, guesses);
const page = (player: PlayerRow, code: string) => groupPage(world, reload(world, player), code) as Group;
const publicPage = (player: PlayerRow) => profile(world, me(world, player.id).page);

describe('what somebody kept today', () => {
  beforeEach(() => void (world = hostedWorld(9)));

  it('is on nobody’s public page, not even when the day is over', async () => {
    const ann = await join(world);
    const before = publicPage(ann);
    keepCard(world, ann, 103);
    for (let day = 0; day < 3; day++) {
      expect(publicPage(ann)).toMatchObject({ kept: 0, tiers: before.tiers, best: [], top: [] });
      world.advance(DAY);
      look(world, ann);
    }
  });

  it('doesn’t show in the totals when somebody turns up after you’ve finished', async () => {
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    keepCard(world, ann!, 103);
    say(ann!, [['host', 102], [bob!.id, 104]]);
    const totals = () => {
      const { plays, cards } = look(world, ann!).answers!;
      return [plays, ...cards.map((entry) => entry.keeps)];
    };
    expect(totals()).toEqual([2, 0, 0, 1, 1, 0]);
    keepCard(world, cat!, 105);
    // A stranger's pick is nobody's business either, but among strangers it says nothing about anyone.
    keepCard(world, await join(world), 101);
    expect(totals()).toEqual([3, 1, 0, 1, 1, 0]);
    say(ann!, [[cat!.id, 101]]);
    expect(totals()).toEqual([4, 1, 0, 1, 1, 1]);
  });

  it('isn’t taken off the totals twice when somebody voted for a picture they had found', async () => {
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    world.db.run('UPDATE cards SET finder_id = ? WHERE id = 103', bob!.id);
    keepCard(world, ann!, 103);
    say(ann!, [['host', 102]]);
    keepCard(world, bob!, 103);
    expect(look(world, ann!).answers).toMatchObject({ plays: 1, cards: [{}, {}, { keeps: 1 }, {}, {}] });
  });

  it('doesn’t show on the group’s page before you’ve guessed them', async () => {
    const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    keepCard(world, ann!, 103);
    say(ann!, [['host', 102], [bob!.id, 104]]);
    keepCard(world, cat!, 104);
    say(cat!, [[bob!.id, 104], [ann!.id, 103]]);
    // Ann knows about Bob, not about Cat. That Cat was right about Bob is fine to say.
    const { pairs, ever } = page(ann!, code);
    expect(pairs).toEqual([expect.objectContaining({ same: 0, of: 1 })]);
    expect(ever.find((reader) => reader.id === cat!.id)).toMatchObject({ right: 2, of: 2 });
    expect(ever.find((reader) => reader.id === ann!.id)).toMatchObject({ right: 1, of: 1 });
    say(ann!, [[cat!.id, 101]]);
    expect(page(ann!, code).pairs).toHaveLength(3);
  });

  it('doesn’t come out by handing in no guesses at all', async () => {
    const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    keepCard(world, cat!, 104);
    keepCard(world, ann!, 103);
    const round = say(ann!, []);
    expect(round.answers).toMatchObject({ plays: 1 });
    expect(page(ann!, code)).toMatchObject({ pairs: [], habits: [] });
  });
});

describe('strangers with the same link', () => {
  beforeEach(() => {
    world = createWorld();
    stockWorld(world);
  });

  it('stay strangers', async () => {
    const [sender, kim, lee] = [await join(world), await join(world), await join(world)];
    introduce(world, kim, 'Kim');
    introduce(world, lee, 'Lee');
    playFor(world, sender, [1, 2, 3, 4, 5], 2);
    const { id } = world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ?', sender.id)!;
    for (const [player, card] of [[kim, 4], [lee, 5]] as const) {
      look(world, player, id);
      world.advance(20_000);
      keepCard(world, player, card, id);
      say(player, [[sender.id, 2]], id);
    }
    expect(look(world, kim, id).answers).toMatchObject({ others: [], plays: 3 });
    expect(JSON.stringify(look(world, kim, id))).not.toMatch(new RegExp(`Lee|${lee.id}`));
    // The sender knows how many came and what they kept, but only people in their groups by name.
    const seen = JSON.stringify([look(world, sender, id), feed(world, sender)]);
    expect(look(world, sender, id).answers).toMatchObject({ plays: 3, others: [] });
    expect(seen).not.toMatch(new RegExp(`Kim|Lee|${kim.id}|${lee.id}`));

    const { code } = await friends(world, 'Ann');
    for (const player of [sender, kim]) joinGroup(world, reload(world, player), code);
    expect(look(world, sender, id).answers!.others).toMatchObject([{ name: 'Kim', kept: 4 }]);
    expect(feed(world, sender).map((event) => event.by?.name ?? null).sort()).toEqual(['Kim', null]);
    expect(look(world, lee, id).answers!.others).toEqual([]);
  });
});

describe('whoever sent a link', () => {
  it('isn’t in the totals before you’ve guessed them, friend or not', async () => {
    world = hostedWorld(1);
    stockWorld(world);
    const [sender, visitor] = [await join(world), await join(world)];
    keepCard(world, sender, 104);
    const ofTheDay = say(sender, [['host', 102]]).answers!.link;
    keepCard(world, visitor, 101, ofTheDay);
    expect(say(visitor, [], ofTheDay).answers).toMatchObject({ plays: 1 });
    expect(say(visitor, [[sender.id, 104]], ofTheDay).answers).toMatchObject({ plays: 2 });

    playFor(world, sender, [1, 2, 3, 4, 5], 2);
    const { id } = world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ? AND day IS NULL', sender.id)!;
    look(world, visitor, id);
    world.advance(20_000);
    keepCard(world, visitor, 4, id);
    expect(say(visitor, [], id).answers).toMatchObject({ plays: 1 });
    expect(say(visitor, [[sender.id, 2]], id).answers).toMatchObject({ plays: 2 });
  });
});

describe('a nickname and a made-up name', () => {
  it('have nothing in common', async () => {
    world = hostedWorld(9);
    stockWorld(world);
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    playFor(world, ann!, [1, 2, 3, 4, 5], 1);
    keepCard(world, ann!, 103);
    keepCard(world, bob!, 104);
    const link = say(ann!, [['host', 102], [bob!.id, 104]]).answers!.link;
    const stranger = await join(world);
    keepCard(world, stranger, 101, link);

    const amongFriends = JSON.stringify([page(bob!, code), look(world, bob!), say(stranger, [[ann!.id, 103]], link)]);
    const inPublic = JSON.stringify([publicPage(ann!), leaders(world, 'all'), leaders(world, 'week')]);
    const { id, page: publicId, name } = me(world, ann!.id);
    expect(amongFriends).toContain(id);
    expect(inPublic).toContain(publicId);
    for (const secret of [publicId, `"${name}"`]) expect(amongFriends).not.toContain(secret);
    for (const secret of [id, '"Ann"']) expect(inPublic).not.toContain(secret);
    expect(() => profile(world, id)).toThrow(/nobody here/);
  });

  it('stay apart on the cards somebody found', async () => {
    world = createWorld();
    stockWorld(world);
    const ann = await join(world);
    introduce(world, ann, 'Ann');
    const { kept } = playFor(world, ann, [1, 2, 3, 4, 5], 1);
    expect(kept).toMatchObject({ tier: TIER.uncommon, finder: { id: me(world, ann.id).page, name: ann.name } });
  });
});

describe('who reads whom', () => {
  it('leaves out guesses made after the answers were known', async () => {
    world = hostedWorld(9);
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    const missed = today();
    keepCard(world, bob!, 104);
    world.advance(DAY);
    keepCard(world, ann!, 201);
    keepCard(world, bob!, 204);
    say(ann!, [['host', 202], [bob!.id, 201]]);
    // Bob has told everybody by now. The page, at least, leaves the day before for Ann to play.
    expect(page(ann!, code).days).toMatchObject([{ day: missed, played: false, picks: [] }]);
    keepCard(world, ann!, 101, missed);
    expect(page(ann!, code).days).toMatchObject([{ played: false, picks: [] }]);
    expect(say(ann!, [['host', 102], [bob!.id, 104]], missed).minds).toMatchObject([{ id: 'host', kept: 102 }, { id: bob!.id, kept: 104 }]);
    const [day] = page(ann!, code).days;
    expect(day).toMatchObject({ day: missed, played: true });
    expect(new Map(day!.picks.map((pick) => [pick.id, pick.kept]))).toEqual(new Map([[ann!.id, 101], [bob!.id, 104]]));

    const { ever } = page(ann!, code);
    expect([ann!, bob!].map(({ id }) => ever.find((reader) => reader.id === id))).toMatchObject([{ right: 0, of: 1 }, { of: 0 }]);
    world.advance(DAY);
    const next = keepCard(world, ann!, 301);
    expect(next.minds.map(({ id, right, of }) => [id, right, of])).toEqual([['host', 1, 1], [bob!.id, 0, 1]]);
    expect(addDays(missed, 2)).toBe(today());
  });
});
