import { beforeEach, describe, expect, it } from 'vitest';
import { addCards } from '../src/server/cards.ts';
import { rollOver } from '../src/server/daily.ts';
import { pull, report, resolveReport } from '../src/server/gallery.ts';
import { book, bookings, bringIn, hostDesk, loadHouse, saveDesk, shelf, unbook } from '../src/server/hosts.ts';
import { dealTable } from '../src/server/packs.ts';
import { guess } from '../src/server/rounds.ts';
import { REACTIONS, addDays, dayOf } from '../src/shared/rules.ts';
import { DAY, type World, card, createWorld, hostedWorld, houseDay, join, keepCard, look, makeCard, reload, stockWorld } from './helpers.ts';

let world: World;
const today = () => dayOf(world.now());
const KINDS = REACTIONS.map((kind) => kind.id);
const picks = (first: number) => KINDS.map((kind, index) => ({ id: first + index, kind, story: `Told by me ${index}`, alt: '' }));

describe('the house', () => {
  it('has a five for every day that nobody else takes, in order', async () => {
    world = hostedWorld(2);
    const player = await join(world);
    expect(look(world, player)).toMatchObject({ host: { kind: 'house', name: '' }, cards: [{ id: 101 }, {}, {}, {}, {}] });
    world.advance(DAY);
    expect(look(world, player)).toMatchObject({ number: 2, host: { kind: 'house' }, cards: [{ id: 201 }, {}, {}, {}, {}] });
  });

  it('leaves it to the crowd when it runs out', async () => {
    world = createWorld();
    stockWorld(world);
    loadHouse(world, [houseDay(1000)]);
    const player = await join(world);
    look(world, player);
    world.advance(DAY);
    expect(look(world, player).host).toMatchObject({ kind: 'crowd', hint: '' });
  });

  it('keeps its pictures out of packs until their day', async () => {
    world = hostedWorld(3);
    for (let i = 0; i < 5; i++) {
      const dealt = dealTable(world, await join(world)).flatMap((pack) => pack.cards.map((entry) => entry.id));
      expect(dealt.filter((id) => id < 1000)).toEqual([]);
    }
  });

  it('takes corrections until a day has begun', () => {
    world = hostedWorld(2);
    rollOver(world);
    const [first, second] = [houseDay(1), houseDay(2)];
    loadHouse(world, [{ ...first, hint: 'Too late' }, { ...second, hint: 'In time', kept: 204 }]);
    expect(world.db.all('SELECT house, hint, kept_id FROM fives ORDER BY house')).toEqual([
      { house: 1, hint: 'Hint 1', kept_id: 102 }, { house: 2, hint: 'In time', kept_id: 204 },
    ]);
    // Loading the same thing again changes nothing.
    loadHouse(world, [first, second]);
    expect(world.db.all('SELECT 1 FROM fives')).toHaveLength(2);
    expect(card(world, 101).state).toBe('daily');
  });

  it('fills in for a picture that was pulled, and lets the crowd decide when it was its own pick', async () => {
    world = hostedWorld(2);
    addCards(world, KINDS.map((_, index) => makeCard(8001 + index, { theme: 'sky' })));
    KINDS.forEach((kind, index) => world.db.run(`UPDATE cards SET tier = 2, suit = ? WHERE id = ?`, kind, 8001 + index));
    const player = await join(world);
    pull(world, 104);
    // The moving one is replaced by one that people found moving.
    const round = look(world, player);
    expect(round.cards.map((entry) => entry.id)).toEqual([101, 102, 103, 8001 + KINDS.indexOf('moving'), 105]);
    expect(round.host!.kind).toBe('house');
    keepCard(world, player, 101);
    guess(world, player, 'today', [['host', 102]]);
    pull(world, 102);
    expect(look(world, player)).toMatchObject({ host: { kind: 'crowd' }, answers: { cards: [{ card: { id: 101 } }, { kind: 'strange' }, {}, {}, {}] } });
  });

  it('doesn’t lose a picture to a single visitor before its day has come', async () => {
    world = hostedWorld(2);
    const report201 = async () => report(world, await join(world), 201, 'sensitive').pulled;
    expect([await report201(), await report201(), await report201()]).toEqual([false, false, true]);
  });

  it('gives its pictures to the packs when their day is over, whether anybody played or not', () => {
    world = hostedWorld(2);
    rollOver(world);
    world.advance(DAY);
    rollOver(world);
    for (const id of [101, 102, 103, 104, 105]) expect(card(world, id)).toMatchObject({ state: 'pool', launch: 0 });
    // Starting the server again doesn't take them back.
    loadHouse(world, [houseDay(1), houseDay(2)]);
    expect([card(world, 101), card(world, 201)]).toMatchObject([{ state: 'pool', launch: 0 }, { state: 'daily' }]);
  });

  it('also gives back one that was pulled on its day and turned out to be fine', () => {
    world = hostedWorld(1);
    rollOver(world);
    pull(world, 104);
    world.advance(DAY);
    rollOver(world);
    resolveReport(world, 104, 'restore');
    expect(card(world, 104)).toMatchObject({ state: 'pool', launch: 0 });
  });

  it('passes over a day whose pick was pulled, because there would be nobody to guess', async () => {
    world = hostedWorld(3);
    rollOver(world);
    pull(world, 202);
    expect(bookings(world).slice(0, 2).map((entry) => entry.plan)).toEqual(['house', 'crowd']);
    world.advance(DAY);
    expect(look(world, await join(world))).toMatchObject({ host: { kind: 'house' }, cards: [{ id: 301 }, {}, {}, {}, {}] });
  });

  it('waits with a day that has a hole in it until there is something to put in', async () => {
    world = createWorld();
    const player = await join(world);
    loadHouse(world, [houseDay(1)]);
    world.db.run(`UPDATE cards SET state = 'pulled' WHERE id = 103`);
    for (let i = 0; i < 3; i++) expect(() => look(world, player)).toThrow(/no five today/);
    // The next one goes ahead of it.
    loadHouse(world, [houseDay(2)]);
    expect(look(world, player)).toMatchObject({ number: 1, cards: [{ id: 201 }, {}, {}, {}, {}] });
    world.advance(DAY);
    const { host, cards } = look(world, player);
    expect(host).toMatchObject({ kind: 'house' });
    expect(cards).toMatchObject([{ id: 101 }, { id: 102 }, {}, { id: 104 }, { id: 105 }]);
    expect(cards[2]!.id).toBeGreaterThan(200);
  });

  it('puts together what is left when a picture went before its day came', async () => {
    world = hostedWorld(1);
    addCards(world, [makeCard(8001, { theme: 'sky' })]);
    world.db.run(`UPDATE cards SET state = 'pulled' WHERE id = 105`);
    world.db.run(`UPDATE cards SET tier = 1, suit = 'fascinating' WHERE id = 8001`);
    expect(look(world, await join(world))).toMatchObject({ host: { kind: 'house' }, cards: [{ id: 101 }, { id: 102 }, { id: 103 }, { id: 104 }, { id: 8001 }] });
  });
});

describe('a guest', () => {
  let token: string;
  let day: string;
  beforeEach(() => {
    world = hostedWorld(3);
    rollOver(world);
    day = addDays(today(), 1);
    token = book(world, day, 'Robin');
    addCards(world, KINDS.map((_, index) => makeCard(8001 + index, { theme: 'sky' })));
  });
  const finish = () =>
    saveDesk(world, token, { name: 'Robin', about: 'keeps bees', hint: 'I like old paper.', url: 'https://robin.example/bees', picks: picks(8001), kept: 8003 });

  it('gets a day, a desk and a private link', () => {
    expect(hostDesk(world, token)).toMatchObject({ day, state: 'open', name: 'Robin', picks: [], kept: null, ready: false, result: null });
    expect(() => hostDesk(world, 'nonsense')).toThrow(/doesn’t lead to a day/);
    expect(token.length).toBeGreaterThanOrEqual(24);
  });

  it('chooses five, keeps one, and has something to say about each', async () => {
    expect(finish()).toMatchObject({ ready: true, picks: [{ card: { id: 8001 }, kind: KINDS[0] }, {}, {}, {}, {}], kept: 8003 });
    const player = await join(world);
    world.advance(DAY);
    const round = look(world, player);
    expect(round).toMatchObject({
      number: 2, host: { kind: 'guest', name: 'Robin', about: 'keeps bees', url: 'https://robin.example/bees' },
      cards: [{ id: 8001 }, { id: 8002 }, { id: 8003 }, { id: 8004 }, { id: 8005 }],
    });
    expect(keepCard(world, player, 8001).host).toMatchObject({ hint: 'I like old paper.' });
    const after = guess(world, reload(world, player), 'today', [['host', 8003]]);
    expect(after.minds[0]).toMatchObject({ id: 'host', name: 'Robin', guess: 8003, kept: 8003, lately: [] });
    expect(after.answers!.cards[1]).toMatchObject({ story: 'Told by me 1' });
    expect(hostDesk(world, token)).toMatchObject({ state: 'today', result: { plays: 1, guessed: 1, right: 1 } });
    // The house's second day is still there for the day after.
    world.advance(DAY);
    expect(look(world, player)).toMatchObject({ number: 3, host: { kind: 'house' }, cards: [{ id: 201 }, {}, {}, {}, {}] });
    expect(hostDesk(world, token).state).toBe('over');
  });

  it('can stop halfway and come back', () => {
    saveDesk(world, token, { name: 'Robin', picks: picks(8001).slice(0, 2), kept: 8002 });
    expect(hostDesk(world, token)).toMatchObject({ ready: false, picks: [{ card: { id: 8001 } }, { card: { id: 8002 } }], kept: 8002 });
    // Dropping the one they kept means choosing again.
    expect(saveDesk(world, token, { name: 'Robin', picks: picks(8001).slice(0, 1), kept: 8002 })).toMatchObject({ kept: null });
    expect([8001, 8002].map((id) => card(world, id).launch)).toEqual([-1, 0]);
  });

  it('doesn’t hold anybody up by not finishing', async () => {
    saveDesk(world, token, { name: 'Robin', picks: picks(8001).slice(0, 4), kept: 8002 });
    world.advance(DAY);
    expect(look(world, await join(world))).toMatchObject({ host: { kind: 'house' }, cards: [{ id: 201 }, {}, {}, {}, {}] });
    expect(hostDesk(world, token)).toMatchObject({ state: 'missed', result: null });
  });

  it('lets go of pictures that aren’t used in the end, but not before the day has come', () => {
    finish();
    bringIn(world, token, makeCard(8100));
    const later = book(world, addDays(day, 1), 'Kim');
    bringIn(world, later, makeCard(8200));
    saveDesk(world, later, { picks: [{ id: 8200, kind: 'funny' }] });
    world.advance(DAY);
    rollOver(world);
    expect([8001, 8100, 8200].map((id) => card(world, id))).toMatchObject([{ state: 'daily' }, { state: 'pool', launch: 0 }, { launch: -1 }]);
    // Kim never finished.
    world.advance(2 * DAY);
    rollOver(world);
    expect([8001, 8200].map((id) => card(world, id))).toMatchObject([{ state: 'pool', launch: 0 }, { state: 'pool', launch: 0 }]);
  });

  it('is told when one of their pictures is pulled, and the house steps in if it was the one they kept', async () => {
    finish();
    pull(world, 8001);
    expect(hostDesk(world, token)).toMatchObject({ ready: false, kept: 8003, picks: [{ card: { id: 8002 } }, {}, {}, {}] });
    expect(bookings(world)[0]).toMatchObject({ guest: { ready: false, pictures: 4 }, plan: 'guest' });
    pull(world, 8003);
    expect(hostDesk(world, token)).toMatchObject({ ready: false, kept: null });
    expect(bookings(world)[0]).toMatchObject({ guest: { ready: false, pictures: 3 }, plan: 'house' });
    world.advance(DAY);
    expect(look(world, await join(world))).toMatchObject({ host: { kind: 'house' }, cards: [{ id: 201 }, {}, {}, {}, {}] });
    expect(hostDesk(world, token).state).toBe('missed');
  });

  it('can’t change anything once their day has begun', async () => {
    finish();
    world.advance(DAY);
    expect(() => finish()).toThrow(/has begun/);
    look(world, await join(world));
    expect(() => saveDesk(world, token, {})).toThrow(/has begun/);
    expect(() => bringIn(world, token, makeCard(8100))).toThrow(/has begun/);
    expect(() => shelf(world, token, 'funny')).toThrow(/has begun/);
  });

  it('brings pictures along, and none of them goes into a pack', () => {
    expect(bringIn(world, token, makeCard(8100, { name: 'My find' }))).toMatchObject({ id: 8100, name: 'My find', tier: 0 });
    expect(card(world, 8100)).toMatchObject({ launch: -1, state: 'pool' });
    // One that is in the game already is fine too, and may be looked up as often as they like.
    for (let i = 0; i < 2; i++) expect(bringIn(world, token, makeCard(9001)).id).toBe(9001);
  });

  it('can’t have a picture that somebody has seen the answer to, or is going to', async () => {
    const other = book(world, addDays(today(), 2), 'Kim');
    saveDesk(world, other, { name: 'Kim', picks: picks(8001), kept: 8001 });
    for (const id of [101, 201, 8004]) expect(() => bringIn(world, token, makeCard(id)), String(id)).toThrow(/another day/);
    expect(() => saveDesk(world, token, { picks: [{ id: 8004, kind: 'funny' }] })).toThrow(/another day/);
    world.db.run(`UPDATE cards SET state = 'pulled' WHERE id = 9003`);
    expect(() => bringIn(world, token, makeCard(9003))).toThrow(/taken out/);
  });

  it.each([
    [{ picks: [{ id: 8001, kind: 'funny' }, { id: 8002, kind: 'funny' }] }, /One picture of each kind/],
    [{ picks: [{ id: 8001, kind: 'funny' }, { id: 8001, kind: 'moving' }] }, /One picture of each kind/],
    [{ picks: [{ id: 8001, kind: 'smelly' }] }, /gone missing/],
    [{ picks: ['x'] }, /gone missing/],
    [{ picks: [{ id: 123456, kind: 'funny' }] }, /gone missing/],
    [{ url: 'javascript:alert(1)' }, /web address/],
    [{ url: 'robin' }, /web address/],
    [{ url: 'https://robin%.example' }, /web address/],
  ])('is told what doesn’t work: %j', (input, message) => {
    expect(() => saveDesk(world, token, input)).toThrow(message);
  });

  it('writes plain text, and not too much of it', () => {
    const told = saveDesk(world, token, { picks: [{ id: 8001, kind: 'funny', story: 'It began  with a boat.\n\nThen it sank.\u202e' }] });
    expect(told.picks[0]!.story).toBe('It began with a boat.\nThen it sank.');
    const desk = saveDesk(world, token, { name: 'R'.repeat(99), hint: 'a\u202e\nb', picks: [{ id: 8001, kind: 'funny', story: 'x'.repeat(2_000) }] });
    expect(desk).toMatchObject({ name: 'R'.repeat(40), hint: 'a b' });
    expect(desk.picks[0]!.story).toHaveLength(600);
  });

  it('finds suggestions on the shelf', () => {
    world.db.run(`UPDATE cards SET tier = 3, suit = 'funny', tier_at = id WHERE id IN (9001, 9002)`);
    world.db.run(`UPDATE cards SET tier = 1, suit = 'funny', tier_at = id WHERE id = 9003`);
    // Nobody has kept this one yet.
    world.db.run(`UPDATE cards SET suit = 'funny', tier_at = id WHERE id = 9004`);
    expect(shelf(world, token, 'funny').map((entry) => entry.id)).toEqual([9002, 9001, 9003]);
    expect(shelf(world, token, 'moving')).toEqual([]);
    saveDesk(world, token, { picks: [{ id: 9002, kind: 'funny' }] });
    expect(shelf(world, token, 'funny').map((entry) => entry.id)).toEqual([9001, 9003]);
  });

  it('doesn’t suggest pictures that have had a day, even if nobody played it', () => {
    const [had] = JSON.parse(rollOver(world)!.cards) as number[];
    world.advance(DAY);
    rollOver(world);
    world.db.run(`UPDATE cards SET tier = 1, suit = 'funny', tier_at = id WHERE id IN (?, 9001)`, had!);
    expect(card(world, had!)).toMatchObject({ launch: 0, state: 'pool' });
    const other = book(world, addDays(today(), 3), 'Sam');
    expect(shelf(world, other, 'funny').map((entry) => entry.id)).toEqual([9001]);
    expect(() => saveDesk(world, other, { picks: [{ id: had!, kind: 'funny' }] })).toThrow(/another day/);
  });

  it('may bring a Featured Picture, which goes back to its old job afterwards', async () => {
    addCards(world, [makeCard(8200, { badge: 'featured' })]);
    saveDesk(world, token, { name: 'Robin', picks: [{ ...picks(8200)[0]!, id: 8200 }, ...picks(8001).slice(1)], kept: 8200 });
    world.advance(DAY);
    for (let i = 0; i < 3; i++) keepCard(world, await join(world), 8200);
    world.advance(DAY);
    rollOver(world);
    expect(card(world, 8200)).toMatchObject({ tier: 5, state: 'crowned' });
    expect(world.db.get('SELECT winner_id, share FROM dailies WHERE day = ?', day)).toEqual({ winner_id: 8200, share: 1 });
  });
});

describe('the calendar', () => {
  it('shows who has which day, and how far along they are', () => {
    world = hostedWorld(3);
    rollOver(world);
    const [first, second] = [addDays(today(), 1), addDays(today(), 2)];
    const token = book(world, second, 'Robin');
    addCards(world, KINDS.map((_, index) => makeCard(8001 + index)));
    saveDesk(world, token, { name: 'Robin', picks: picks(8001).slice(0, 3).map((pick, index) => (index ? pick : { ...pick, story: '' })) });
    const plan = bookings(world);
    expect(plan).toHaveLength(28);
    expect(plan[0]).toEqual({ day: first, guest: null, plan: 'house' });
    expect(plan[1]).toEqual({ day: second, guest: { name: 'Robin', token, pictures: 3, stories: 2, ready: false }, plan: 'house' });
    expect(plan[2]).toMatchObject({ plan: 'crowd' });
    saveDesk(world, token, { name: 'Robin', picks: picks(8001), kept: 8001 });
    expect(bookings(world).slice(0, 4).map((entry) => entry.plan)).toEqual(['house', 'guest', 'house', 'crowd']);
  });

  it('only has days to give that nobody has, in the next four weeks', () => {
    world = hostedWorld(1);
    const day = addDays(today(), 28);
    book(world, day, 'Robin');
    expect(() => book(world, day, 'Kim')).toThrow(/has that day/);
    for (const wrong of [today(), addDays(today(), 29), '2020-01-01']) expect(() => book(world, wrong, 'Kim')).toThrow(/next four weeks/);
  });

  it('takes a day back with everything on its desk', () => {
    world = hostedWorld(1);
    const day = addDays(today(), 3);
    const token = book(world, day, 'Robin');
    saveDesk(world, token, { picks: [{ id: 9001, kind: 'funny' }] });
    expect(card(world, 9001).launch).toBe(-1);
    unbook(world, day);
    expect(card(world, 9001).launch).toBe(0);
    expect(() => hostDesk(world, token)).toThrow(/doesn’t lead/);
    expect(book(world, day, 'Kim')).not.toBe(token);
  });
});
