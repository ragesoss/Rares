import { expect, it } from 'vitest';
import type { PlayerRow } from '../src/server/db.ts';
import { joinGroup, leaveGroup, makeGroup } from '../src/server/groups.ts';
import { numbers } from '../src/server/numbers.ts';
import { guess } from '../src/server/rounds.ts';
import { addDays, dayOf } from '../src/shared/rules.ts';
import { DAY, type World, friends, hostedWorld, join, keepCard, look, reload } from './helpers.ts';

const play = (world: World, player: PlayerRow) => {
  const { cards } = look(world, player);
  keepCard(world, player, cards[0]!.id);
  guess(world, reload(world, player), 'today', [['host', cards[1]!.id]]);
};

it('counts who plays, who guesses and who was there the day before', async () => {
  const world = hostedWorld(4);
  const [ann, bob, bot] = [await join(world), await join(world), await join(world)];
  world.db.run('UPDATE players SET simulated = 1 WHERE id = ?', bot.id);
  for (const player of [ann, bob, bot]) play(world, player);
  world.advance(DAY);
  play(world, ann);
  play(world, await join(world));
  const { number, days, regulars } = numbers(world);
  expect(number).toBe(2);
  expect(days).toHaveLength(14);
  expect(days.slice(-3)).toMatchObject([{ plays: 0 }, { plays: 2, guesses: 2, back: 0 }, { plays: 2, guesses: 2, back: 1 }]);
  expect(regulars).toEqual({ of: 0, still: 0 });
  world.advance(7 * DAY);
  play(world, bob);
  // Ann, Bob and the one who came later started more than a week ago. Only Bob has been back.
  expect(numbers(world).regulars).toEqual({ of: 3, still: 1 });
});

it('knows which groups still play together in their second week', async () => {
  const world = hostedWorld(20);
  const [lively, tired, alone] = [await friends(world, 'A', 'B'), await friends(world, 'C', 'D'), await friends(world, 'E')];
  const made = dayOf(world.now());
  for (let day = 0; day < 14; day++) {
    if (day > 0) world.advance(DAY);
    if (day < 3 || day === 8 || day === 12) lively.people.forEach((person) => play(world, person));
    if (day < 5 || day === 9) tired.people.forEach((person) => play(world, person));
    play(world, alone.people[0]!);
  }
  // On the last of the fourteen days it's too early to tell.
  expect(numbers(world).groups.secondWeek).toEqual({ of: 0, still: 0 });
  world.advance(DAY);
  const { list, secondWeek } = numbers(world).groups;
  expect(secondWeek).toEqual({ of: 3, still: 1 });
  expect(list).toMatchObject([
    { made, people: 2, days: [2, 2, 2, 0, 0, 0, 0, 0, 2, 0, 0, 0, 2, 0] },
    { days: [2, 2, 2, 2, 2, 0, 0, 0, 0, 2, 0, 0, 0, 0] },
    { people: 1, days: Array.from({ length: 14 }, () => 1) },
  ]);
  expect(JSON.stringify(list)).not.toContain('Kettles');
});

it('counts people from the day they joined to the day they left', async () => {
  const world = hostedWorld(6);
  const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
  const cat = await join(world);
  for (const player of [ann!, bob!, cat]) play(world, player);
  world.advance(DAY);
  joinGroup(world, cat, code);
  for (const player of [ann!, bob!, cat]) play(world, player);
  world.advance(DAY);
  leaveGroup(world, bob!, code);
  for (const player of [ann!, bob!, cat]) play(world, player);
  expect(numbers(world).groups.list).toMatchObject([{ people: 2, days: [2, 3, 2] }]);
});

it('doesn’t forget the first days of somebody who left and came back', async () => {
  const world = hostedWorld(3);
  const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
  for (const player of [ann!, bob!]) play(world, player);
  world.advance(DAY);
  leaveGroup(world, bob!, code);
  joinGroup(world, bob!, code);
  expect(numbers(world).groups.list).toMatchObject([{ people: 2, days: [2, 0] }]);
});

it('sees one group lead to another, and leaves practice groups out', async () => {
  const world = hostedWorld(2);
  const { people: [, bob] } = await friends(world, 'Ann', 'Bob');
  makeGroup(world, await join(world), 'Practice', { simulated: true });
  makeGroup(world, bob!, 'Family');
  const { groups, house } = numbers(world);
  expect(groups.list).toHaveLength(2);
  expect(groups.grown).toBe(1);
  expect(groups.list[1]!.grewFrom).toBe(groups.list[0]!.id);
  expect(house).toBe(1);
});

it('ignores days that were only played after they had ended', async () => {
  const world = hostedWorld(3);
  const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
  play(world, ann!);
  const first = dayOf(world.now());
  world.advance(DAY);
  keepCard(world, bob!, look(world, bob!, first).cards[0]!.id, first);
  guess(world, reload(world, bob!), first, [['host', 102], [ann!.id, 101]]);
  const { days, groups } = numbers(world);
  expect(days.at(-2)).toMatchObject({ day: addDays(dayOf(world.now()), -1), plays: 1, guesses: 1 });
  expect(groups.list[0]!.days).toEqual([1, 0]);
});
