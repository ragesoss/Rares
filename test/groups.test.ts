import { beforeEach, describe, expect, it } from 'vitest';
import type { PlayerRow } from '../src/server/db.ts';
import { changeCode, groupNames, groupPage, introduce, joinGroup, leaveGroup, makeGroup, myGroups, renameGroup } from '../src/server/groups.ts';
import { binder, forget, leaders, me, mergePlayers, profile, tidy } from '../src/server/players.ts';
import { guess } from '../src/server/rounds.ts';
import { GROUPS_EACH, GROUP_SIZE, addDays, dayOf } from '../src/shared/rules.ts';
import type { Group } from '../src/shared/types.ts';
import { DAY, type World, friends, hostedWorld, join, keepCard, look, reload } from './helpers.ts';

let world: World;
beforeEach(() => void (world = hostedWorld(9)));

const page = (player: PlayerRow, code: string): Group => {
  const found = groupPage(world, reload(world, player), code);
  if (!found.member) throw new Error('not a member');
  return found;
};
const say = (player: PlayerRow, guesses: [string, number | null][]) => guess(world, reload(world, player), 'today', guesses);

describe('getting together', () => {
  it('takes one link', async () => {
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    expect(page(ann!, code)).toMatchObject({ name: 'The Kettles', maker: true, people: [{ name: 'Ann', chosen: false }, { name: 'Bob', chosen: false }] });
    expect(page(bob!, code)).toMatchObject({ maker: false });
    expect(me(world, bob!.id)).toMatchObject({ nickname: 'Bob', groups: 1 });
    // Joining twice is joining once.
    joinGroup(world, bob!, code);
    expect(page(ann!, code).people).toHaveLength(2);
  });

  it('shows whoever has the link who’s in, and that is all', async () => {
    const { code, people: [ann] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 104);
    const invite = groupPage(world, await join(world), code);
    expect(invite).toEqual({
      member: false, code, name: 'The Kettles', full: false,
      people: [expect.objectContaining({ name: 'Ann', chosen: true }), expect.objectContaining({ name: 'Bob', chosen: false })],
    });
    expect(groupPage(world, null, code)).toEqual(invite);
    expect(groupNames(world, code)).toEqual({ name: 'The Kettles', people: ['Ann', 'Bob'] });
    expect(() => groupPage(world, ann!, 'nonsense')).toThrow(/doesn’t lead to a group/);
  });

  it('gives everyone a face of their own', async () => {
    const { people } = await friends(world, ...'ABCDEFGH');
    expect(new Set(people.map((person) => person.colour)).size).toBe(8);
  });

  it('wants a name that friends can read', async () => {
    const player = await join(world);
    for (const nickname of ['', '   ', '\u200b\u200e', 7, null]) expect(() => introduce(world, player, nickname)).toThrow(/Type the name/);
    introduce(world, player, '  Zoë \n the  Great \u202e and then some', 3);
    expect(reload(world, player)).toMatchObject({ nickname: 'Zoë the Great and th', colour: 3 });
    introduce(world, reload(world, player), 'Zoë', 99);
    expect(reload(world, player)).toMatchObject({ nickname: 'Zoë', colour: 3 });
  });

  it('goes by the made-up name until there’s a better one', async () => {
    const player = await join(world);
    const code = makeGroup(world, player, '');
    expect(page(player, code)).toMatchObject({ name: `${player.name}’s group`.slice(0, 32), people: [{ name: player.name }] });
  });

  it('has room for so many people, and people for so many groups', async () => {
    const { code } = await friends(world, ...Array.from({ length: GROUP_SIZE }, (_, index) => `P${index}`));
    const late = await join(world);
    expect(groupPage(world, late, code)).toMatchObject({ full: true });
    expect(() => joinGroup(world, late, code)).toThrow(/full/);
    for (let i = 0; i < GROUPS_EACH; i++) makeGroup(world, late, `G${i}`);
    expect(() => makeGroup(world, late, 'One more')).toThrow(/Leave one/);
    expect(myGroups(world, late)).toHaveLength(GROUPS_EACH);
    expect(world.db.all(`SELECT 1 FROM groups WHERE name = 'One more'`)).toEqual([]);
  });

  it('remembers where a group came from', async () => {
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    makeGroup(world, bob!, 'Bob’s family');
    makeGroup(world, ann!, 'Ann’s other group');
    const rows = world.db.all<{ name: string; grew_from: number | null }>('SELECT name, grew_from FROM groups ORDER BY id');
    const { id } = world.db.get<{ id: number }>('SELECT id FROM groups WHERE code = ?', code)!;
    expect(rows).toEqual([
      { name: 'The Kettles', grew_from: null }, { name: 'Bob’s family', grew_from: id }, { name: 'Ann’s other group', grew_from: null },
    ]);
  });
});

describe('looking after a group', () => {
  it('can be renamed by anyone in it', async () => {
    const { code, people: [, bob] } = await friends(world, 'Ann', 'Bob');
    renameGroup(world, bob!, code, ' Sunday  lunch ');
    expect(page(bob!, code).name).toBe('Sunday lunch');
    expect(() => renameGroup(world, bob!, code, '  ')).toThrow(/needs a name/);
    await expect(join(world).then((stranger) => renameGroup(world, stranger, code, 'Mine now'))).rejects.toThrow(/not in this group/);
  });

  it('is up to its maker who stays, and what the link is', async () => {
    const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    expect(() => leaveGroup(world, bob!, code, cat!.id)).toThrow(/Only whoever made/);
    expect(() => changeCode(world, bob!, code)).toThrow(/Only whoever made/);
    leaveGroup(world, ann!, code, cat!.id);
    expect(page(ann!, code).people.map((person) => person.name)).toEqual(['Ann', 'Bob']);
    const next = changeCode(world, ann!, code);
    // Cat still has the old link, and it's no good any more.
    expect(() => joinGroup(world, cat!, code)).toThrow(/doesn’t lead/);
    expect(page(bob!, next).people).toHaveLength(2);
  });

  it('passes to whoever has been there longest', async () => {
    const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    leaveGroup(world, ann!, code);
    expect([page(bob!, code).maker, page(cat!, code).maker]).toEqual([true, false]);
    leaveGroup(world, bob!, code);
    leaveGroup(world, cat!, code);
    expect(() => groupPage(world, cat!, code)).toThrow(/doesn’t lead/);
    expect(world.db.all('SELECT name, made_by FROM groups')).toEqual([{ name: '', made_by: null }]);
    // The rows are what the operator's numbers are made of.
    expect(world.db.all('SELECT 1 FROM members WHERE left_at IS NOT NULL')).toHaveLength(3);
  });

  it('takes people back', async () => {
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    leaveGroup(world, bob!, code);
    expect(me(world, bob!.id).groups).toBe(0);
    joinGroup(world, bob!, code);
    expect(page(ann!, code).people).toHaveLength(2);
  });
});

describe('people who stay away', () => {
  const standing = (player: PlayerRow, code: string) => page(player, code).people.map(({ name, chosen, away }) => `${name} ${chosen ? 'kept one' : away ? 'away' : 'not yet'}`);
  const asked = (player: PlayerRow) => look(world, player).minds.map((mind) => mind.name);
  const first = () => look(world, ann!).cards[0]!.id;
  let code: string;
  let ann: PlayerRow | undefined, bob: PlayerRow | undefined;

  beforeEach(async () => {
    ({ code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob'));
    for (const player of [ann!, bob!]) keepCard(world, player, first());
  });

  it('stop being waited for after three days, and are back as soon as they play', () => {
    for (let day = 1; day <= 3; day++) {
      world.advance(DAY);
      keepCard(world, ann!, first());
      expect(standing(ann!, code)).toEqual(['Ann kept one', 'Bob not yet']);
      expect(asked(ann!)).toEqual(['', 'Bob']);
    }
    world.advance(DAY);
    keepCard(world, ann!, first());
    expect(standing(ann!, code)).toEqual(['Ann kept one', 'Bob away']);
    expect(asked(ann!)).toEqual(['']);

    keepCard(world, bob!, first());
    expect(standing(ann!, code)).toEqual(['Ann kept one', 'Bob kept one']);
    expect(asked(ann!)).toEqual(['', 'Bob']);
    world.advance(DAY);
    expect(standing(ann!, code)).toEqual(['Ann not yet', 'Bob not yet']);
  });

  it('get the same time to start when they have only just joined', async () => {
    world.advance(5 * DAY);
    const cat = await join(world);
    joinGroup(world, cat, code);
    expect(standing(cat, code)).toEqual(['Ann away', 'Bob away', `${cat.name} not yet`]);
    world.advance(3 * DAY);
    expect(standing(cat, code)[2]).toBe(`${cat.name} not yet`);
    world.advance(DAY);
    expect(standing(cat, code)[2]).toBe(`${cat.name} away`);
  });

  it('count as seen when they catch up on an earlier day', () => {
    for (let day = 1; day <= 4; day++) {
      world.advance(DAY);
      look(world, ann!);
    }
    expect(standing(ann!, code)[1]).toBe('Bob away');
    const yesterday = addDays(dayOf(world.now()), -1);
    keepCard(world, bob!, look(world, bob!, yesterday).cards[0]!.id, yesterday);
    expect(standing(ann!, code)[1]).toBe('Bob not yet');
  });
});

describe('what a group learns about itself', () => {
  /** A few days of play. Each entry is who kept which of the five, by position. */
  const live = (people: PlayerRow[], days: number[][], guesses: (day: number) => [number, number, number][] = () => []) => {
    for (const [index, picks] of days.entries()) {
      if (index > 0) world.advance(DAY);
      const cards = look(world, people[0]!).cards.map((entry) => entry.id);
      picks.forEach((position, who) => void (position && keepCard(world, people[who]!, cards[position - 1]!)));
      const said = guesses(index);
      people.forEach((person, who) => {
        if (picks[who]) say(person, said.filter(([reader]) => reader === who).map(([, about, position]) => [people[about]!.id, cards[position - 1]!]));
      });
    }
  };

  it('who reads whom, this week and ever', async () => {
    const { code, people } = await friends(world, 'Ann', 'Bob', 'Cat');
    const [ann, bob, cat] = people as [PlayerRow, PlayerRow, PlayerRow];
    // 1 June 2026 is a Monday. Ann reads Bob right on the first day; from then on it's Cat who does.
    live(people, [[1, 2, 3], [1, 2, 3], [1, 2, 3]], (day) => (day === 0 ? [[0, 1, 2], [2, 1, 1]] : [[0, 1, 5], [2, 1, 2]]));
    const { week, readBy } = page(ann, code);
    expect(week).toEqual([{ id: cat.id, right: 2, of: 3 }, { id: ann.id, right: 1, of: 3 }, { id: bob.id, right: 0, of: 0 }]);
    expect(readBy[0]).toEqual({ id: bob.id, right: 3, of: 6 });
    world.advance(7 * DAY);
    expect(page(ann, code)).toMatchObject({ week: [{ of: 0 }, { of: 0 }, { of: 0 }], ever: [{ id: cat.id, right: 2 }, { id: ann.id, right: 1 }, { id: bob.id }] });
  });

  it('who agrees, and what everyone goes for', async () => {
    const { code, people } = await friends(world, 'Ann', 'Bob', 'Cat');
    const [ann, bob, cat] = people as [PlayerRow, PlayerRow, PlayerRow];
    // Ann has guessed the others every day, so there's nothing left to keep from Ann.
    live(people, [[1, 1, 2], [1, 1, 3], [1, 2, 4], [1, 1, 5]], () => [[0, 1, 1], [0, 2, 1]]);
    const { pairs, habits, days } = page(ann, code);
    const pair = (a: PlayerRow, b: PlayerRow) => pairs.find((entry) => [entry.a, entry.b].includes(a.id) && [entry.a, entry.b].includes(b.id));
    expect(pair(ann, bob)).toMatchObject({ same: 3, of: 4 });
    expect(pair(bob, cat)).toMatchObject({ same: 0, of: 4 });
    expect(pairs[0]).toEqual(pair(ann, bob));
    // Cat keeps something different every day, which isn't a habit.
    expect(habits).toHaveLength(2);
    expect(habits.find((habit) => habit.id === ann.id)).toEqual({ id: ann.id, kind: 'beautiful', times: 4, of: 4 });
    // Three days are over. The fourth is on the front page.
    expect(days.map((day) => day.number)).toEqual([3, 2, 1]);
    expect(days[2]).toMatchObject({ cards: [{ id: 101 }, {}, {}, {}, {}], picks: expect.arrayContaining([{ id: cat.id, kept: 102 }]) as unknown });
  });

  it('doesn’t let on about today until you’ve had your guesses', async () => {
    const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, ann!, 103);
    keepCard(world, bob!, 103);
    say(bob!, [[ann!.id, 103]]);
    for (const player of [ann!, cat!]) {
      expect(page(player, code)).toMatchObject({ pairs: [], habits: [], days: [], ever: [{ of: 0 }, { of: 0 }, { of: 0 }] });
      expect(JSON.stringify(page(player, code))).not.toContain('103');
    }
    expect(page(bob!, code)).toMatchObject({ pairs: [{ same: 1, of: 1 }], week: [{ id: bob!.id, right: 1, of: 1 }, {}, {}] });
  });
});

describe('who gets to see a name', () => {
  it('is up to the groups you’re in: nobody else does', async () => {
    const { people: [ann] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 104);
    const stranger = await join(world);
    keepCard(world, stranger, 104);
    say(stranger, [['host', 101]]);
    expect(JSON.stringify([leaders(world, 'all'), profile(world, ann!.page), look(world, stranger)])).not.toContain('Ann"');
  });

  it('ends when somebody deletes their account', async () => {
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 104);
    keepCard(world, bob!, 101);
    say(bob!, [[ann!.id, 104]]);
    say(ann!, [[bob!.id, 104]]);
    forget(world, ann!);
    expect(page(bob!, code)).toMatchObject({ maker: true, people: [{ name: 'Bob' }], ever: [{ id: bob!.id, of: 0 }] });
    expect(world.db.all('SELECT 1 FROM guesses WHERE about != ?', 'host')).toEqual([]);
    for (const table of world.db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table'`)) {
      expect(JSON.stringify(world.db.all(`SELECT * FROM ${table.name}`)), table.name).not.toContain('"Ann"');
    }
  });
});

describe('somebody with two devices', () => {
  it('is one person in every group, with one name and one set of guesses', async () => {
    const { code, people: [ann, bob, phone] } = await friends(world, 'Ann', 'Bob', 'Bob again');
    const other = makeGroup(world, phone!, 'Work');
    keepCard(world, ann!, 104);
    keepCard(world, bob!, 101);
    keepCard(world, phone!, 102);
    say(ann!, [[bob!.id, 101], [phone!.id, 103]]);
    say(bob!, [[ann!.id, 104], [phone!.id, 102]]);
    say(phone!, [[ann!.id, 105]]);

    mergePlayers(world, phone!.id, bob!.id);
    expect(page(bob!, code).people.map((person) => person.name)).toEqual(['Ann', 'Bob']);
    expect(page(bob!, other)).toMatchObject({ maker: true, people: [{ name: 'Bob' }] });
    expect(page(bob!, code).ever).toEqual([
      { id: ann!.id, right: 1, of: 1 }, { id: bob!.id, right: 1, of: 1 },
    ].sort((a, b) => Number(b.id === ann!.id) - Number(a.id === ann!.id)));
    expect(binder(world, bob!.id).map((entry) => entry.card.id)).toEqual([101]);
  });

  it('keeps the only name there is', async () => {
    const [old, fresh] = [await join(world), await join(world)];
    introduce(world, fresh, 'Dana');
    mergePlayers(world, fresh.id, old.id);
    expect(reload(world, old).nickname).toBe('Dana');
  });
});

it('keeps somebody who joined a group and hasn’t played yet', async () => {
  const { people: [, bob] } = await friends(world, 'Ann', 'Bob');
  const visitor = await join(world);
  world.advance(40 * DAY);
  tidy(world);
  expect(reload(world, bob!)).toBeDefined();
  expect(world.db.get('SELECT 1 FROM players WHERE id = ?', visitor.id)).toBeUndefined();
});
