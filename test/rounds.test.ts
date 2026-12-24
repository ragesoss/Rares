import { beforeEach, describe, expect, it } from 'vitest';
import { addCards } from '../src/server/cards.ts';
import type { PlayerRow } from '../src/server/db.ts';
import { cardStory, pull, report } from '../src/server/gallery.ts';
import { joinGroup, leaveGroup, makeGroup } from '../src/server/groups.ts';
import { dealTable, playPack } from '../src/server/packs.ts';
import { binder, feed, forget, me, mergePlayers } from '../src/server/players.ts';
import { guess, hasFinished, keepOne, pastDays, told } from '../src/server/rounds.ts';
import { dayOf } from '../src/shared/rules.ts';
import type { Mind, Round } from '../src/shared/types.ts';
import {
  DAY, type World, card, choicesFor, createWorld, dealExactly, friends, hostedWorld, join, keepCard, look, playFor, reload, stockWorld,
} from './helpers.ts';

let world: World;
const today = () => dayOf(world.now());
const mind = (round: Round, id: string): Mind => round.minds.find((entry) => entry.id === id)!;
const say = (player: PlayerRow, guesses: [string, number | null][], id = 'today') => guess(world, reload(world, player), id, guesses);

describe('a day', () => {
  beforeEach(() => void (world = hostedWorld()));

  it('starts with five pictures and not a word about them', async () => {
    const round = look(world, await join(world));
    expect(round).toMatchObject({ id: today(), number: 1, host: { kind: 'house', hint: '' }, mine: null, minds: [], answers: null });
    expect(round.cards.map((entry) => entry.id)).toEqual([101, 102, 103, 104, 105]);
    expect(Object.keys(round.cards[0]!).sort()).toEqual(['alt', 'height', 'id', 'original', 'thumb', 'width']);
    const sent = JSON.stringify(round);
    for (const secret of ['Story', 'Picture 101"', 'beautiful', 'kept', 'Hint']) expect(sent, secret).not.toContain(secret);
  });

  it('asks who kept what once you’ve kept one, and still tells nothing', async () => {
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    expect(look(world, ann!).ready).toEqual([{ id: bob!.id, name: 'Bob', colour: reload(world, bob!).colour }]);

    const round = keepCard(world, ann!, 103);
    expect(round).toMatchObject({ mine: 103, answers: null, ready: [] });
    expect(round.minds).toMatchObject([
      { id: 'host', kind: 'host', chosen: true, guess: null, kept: null },
      { name: 'Bob', kind: 'friend', chosen: true, guess: null, kept: null },
      { name: 'Cat', kind: 'friend', chosen: false, guess: null, kept: null },
    ]);
    expect(round.minds.map((entry) => entry.id)).toEqual(['host', bob!.id, cat!.id]);
  });

  it('answers each guess once, and only those', async () => {
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    keepCard(world, ann!, 103);
    const round = say(ann!, [['host', 102], [bob!.id, 101], [cat!.id, 105]]);
    expect(mind(round, 'host')).toMatchObject({ guess: 102, kept: 102, news: true });
    expect(mind(round, bob!.id)).toMatchObject({ guess: 101, kept: 104, news: true });
    expect(mind(round, cat!.id)).toMatchObject({ guess: 105, kept: null, chosen: false, news: false });
    expect(round.answers!.cards.map((entry) => entry.story)).toEqual([101, 102, 103, 104, 105].map((id) => `Story ${id}`));
    expect(round.answers!.cards.map((entry) => entry.kind)).toEqual(['beautiful', 'strange', 'funny', 'moving', 'fascinating']);
    expect(round.answers!.cards[0]).toMatchObject({ source: 'https://www.example.org/101' });

    // Knowing the answer doesn't change what you said.
    expect(mind(say(ann!, [[bob!.id, 104], [cat!.id, 101]]), bob!.id)).toMatchObject({ guess: 101 });
    expect(mind(look(world, ann!), cat!.id)).toMatchObject({ guess: 105 });
  });

  it('tells you how a friend who played later turned out, as news until you’ve seen it', async () => {
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 103);
    say(ann!, [['host', 101], [bob!.id, 104]]);
    told(world, ann!, [[today(), 'host']]);
    // Bob sees that somebody has had a guess about them, and what it was once they've made theirs.
    keepCard(world, bob!, 104);
    expect(mind(look(world, ann!), 'host').news).toBe(false);
    expect(mind(look(world, ann!), bob!.id)).toMatchObject({ guess: 104, kept: 104, news: true, right: 0, of: 0 });
    expect(mind(look(world, bob!), ann!.id)).toMatchObject({ ofYou: 104, kept: null });
    told(world, ann!, [[today(), bob!.id]]);
    expect(mind(look(world, ann!), bob!.id).news).toBe(false);
  });

  it('keeps yesterday’s surprises for today', async () => {
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 103);
    const yesterday = today();
    say(ann!, [['host', 102], [bob!.id, 104]]);
    told(world, ann!, [[yesterday, 'host']]);
    keepCard(world, bob!, 105);
    world.advance(DAY);
    const news = look(world, ann!).news;
    expect(news).toMatchObject([{ round: yesterday, number: 1, who: { name: 'Bob' }, guess: { id: 104 }, kept: { id: 105 } }]);
    // The same goes for whoever gets to today by its date, but it has no place in a day that is over.
    expect([look(world, ann!, today()).news, look(world, ann!, yesterday).news]).toEqual([news, []]);
    told(world, ann!, [[yesterday, bob!.id]]);
    expect(look(world, ann!).news).toEqual([]);
  });

  it('shows what there is to go on: earlier picks and your record', async () => {
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, bob!, 104);
    keepCard(world, ann!, 103);
    say(ann!, [['host', 102], [bob!.id, 104]]);
    world.advance(DAY);
    const round = keepCard(world, ann!, 201);
    expect(mind(round, 'host')).toMatchObject({ right: 1, of: 1, lately: [{ card: { id: 102 }, kind: 'strange' }] });
    expect(mind(round, bob!.id)).toMatchObject({ right: 1, of: 1, lately: [{ card: { id: 104 }, kind: 'moving' }] });
  });

  it('takes no idea for an answer, and doesn’t count it', async () => {
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, bob!, 104);
    keepCard(world, ann!, 103);
    expect(mind(say(ann!, [['host', null], [bob!.id, null]]), bob!.id)).toMatchObject({ guess: 'pass', kept: 104, news: true });
    world.advance(DAY);
    expect(mind(keepCard(world, ann!, 201), bob!.id)).toMatchObject({ right: 0, of: 0 });
  });

  it('asks again only about people who weren’t there before', async () => {
    const { code, people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, ann!, 103);
    say(ann!, [['host', 102], [bob!.id, 104]]);
    const cat = await join(world);
    joinGroup(world, cat, code);
    keepCard(world, cat, 105);
    const round = look(world, ann!);
    expect(round.answers).not.toBeNull();
    // Not even with the answers out does it say what Cat kept.
    expect(mind(round, cat.id)).toMatchObject({ guess: null, kept: null, chosen: true });
    expect(mind(say(ann!, [[cat.id, 101]]), cat.id)).toMatchObject({ guess: 101, kept: 105 });
  });

  it('is the host against you, when you play alone', async () => {
    const solo = await join(world);
    expect(keepCard(world, solo, 101).minds.map((entry) => entry.id)).toEqual(['host']);
    expect(say(solo, [['host', 103]]).answers).toMatchObject({ plays: 1, readers: { of: 0, right: 0, said: [] } });
  });

  it('can only be played once, and a lost answer comes again', async () => {
    const player = await join(world);
    const answer = keepCard(world, player, 102);
    expect(keepCard(world, player, 102)).toEqual(answer);
    expect(() => keepCard(world, player, 103)).toThrow(/already kept/);
    expect(me(world, player.id)).toMatchObject({ kept: 1, points: 1, streak: 1, playedToday: true });
    const after = say(player, [['host', 101]]);
    expect(say(player, [['host', 101]])).toEqual(after);
  });

  it('wants your own pick first', async () => {
    const player = await join(world);
    expect(() => say(player, [['host', 101]])).toThrow(/Keep one yourself first/);
    expect(() => keepCard(world, player, 201)).toThrow(/isn’t one of the five/);
    keepCard(world, player, 101);
    expect(() => say(player, [['host', 201]])).toThrow(/isn’t one of the five/);
  });

  it('lets nobody guess, or find out about, somebody they don’t know', async () => {
    const [ann, stranger] = [await join(world), await join(world)];
    keepCard(world, stranger, 104);
    keepCard(world, ann, 101);
    const round = say(ann, [[stranger.id, 104]]);
    expect(round.minds.map((entry) => entry.id)).toEqual(['host']);
    expect(JSON.stringify(round)).not.toContain(stranger.id);
    expect(world.db.all('SELECT 1 FROM guesses')).toEqual([]);
  });

  it('sends anyone halfway through it back when a picture was pulled', async () => {
    const player = await join(world);
    const cards = look(world, player).cards.map((entry) => entry.id);
    pull(world, 104);
    const fresh = look(world, player).cards.map((entry) => entry.id);
    expect(fresh).not.toEqual(cards);
    expect(() => guess(world, player, 'today', [])).toThrow(/Keep one/);
    const keep = (seen: number[]) => import('../src/server/rounds.ts').then(({ keepOne }) => keepOne(world, player, 'today', { card: 101, ms: 9_000, cards: seen }));
    await expect(keep(cards)).rejects.toThrow(/have changed/);
    await expect(keep(fresh)).resolves.toMatchObject({ mine: 101 });
  });

  it('can be played after it’s over, for whoever sent the link, and counts for nothing else', async () => {
    const [ann, late] = [await join(world), await join(world)];
    keepCard(world, ann, 104);
    const link = say(ann, [['host', 104]]).answers!.link;
    const day = today();
    world.advance(DAY);
    const round = keepCard(world, late, 105, link);
    expect(round).toMatchObject({ id: day, closesAt: null, from: { id: ann.id }, mine: 105 });
    expect(round.minds.map((entry) => entry.id)).toEqual([ann.id, 'host']);
    expect(say(late, [[ann.id, 104], ['host', 101]], link).answers).toMatchObject({ closed: true, plays: 1 });
    expect(me(world, late.id)).toMatchObject({ streak: 0, playedToday: false, kept: 1 });
    expect(world.db.get('SELECT plays FROM dailies WHERE day = ?', day)).toEqual({ plays: 1 });
  });

  it('doesn’t ask about people who never played a day that’s over', async () => {
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    const day = today();
    world.advance(DAY);
    keepCard(world, ann!, 101, day);
    expect(look(world, ann!, day).minds.map((entry) => entry.id)).toEqual(['host', bob!.id]);
    expect(cat).toBeDefined();
  });

  it('lets everybody look back', async () => {
    const player = await join(world);
    look(world, player);
    keepCard(world, player, 103);
    const first = today();
    world.advance(DAY);
    look(world, player);
    world.advance(DAY);
    const days = pastDays(world, player, null);
    expect(days).toMatchObject([{ number: 2, mine: null, cards: [{ id: 201 }, {}, {}, {}, {}] }, { day: first, number: 1, mine: 103 }]);
    expect(pastDays(world, player, days[0]!.day)).toHaveLength(1);
    expect(JSON.stringify(days)).not.toContain('Hint');
  });

  it('opens its card pages to those who have seen the answers', async () => {
    const [ann, bob] = [await join(world), await join(world)];
    keepCard(world, ann, 101);
    expect(hasFinished(world, ann, 103)).toBe(false);
    expect(() => cardStory(world, 103, ann)).toThrow(/Play that first/);
    say(ann, [['host', 103]]);
    expect(cardStory(world, 103, ann).card.id).toBe(103);
    expect(() => cardStory(world, 103, bob)).toThrow(/Play that first/);
  });
});

describe('a day nobody hosts', () => {
  beforeEach(() => {
    world = createWorld();
    stockWorld(world);
  });

  it('is about the picture most people keep', async () => {
    const players = [await join(world), await join(world), await join(world)];
    const cards = look(world, players[0]!).cards.map((entry) => entry.id);
    expect(look(world, players[0]!).host).toMatchObject({ kind: 'crowd' });
    keepCard(world, players[0]!, cards[1]!);
    const waiting = say(players[0]!, [['crowd', cards[2]!]]);
    expect(waiting.minds).toMatchObject([{ id: 'crowd', chosen: false, guess: cards[2], kept: null }]);
    for (const player of players.slice(1)) keepCard(world, player, cards[2]!);
    const day = today();
    world.advance(DAY);
    expect(look(world, players[0]!).news).toMatchObject([{ round: day, who: { id: 'crowd' }, guess: { id: cards[2] }, kept: { id: cards[2] } }]);
    expect(look(world, players[0]!, day).minds).toMatchObject([{ id: 'crowd', chosen: true, kept: cards[2] }]);
    const next = look(world, players[0]!).cards[0]!.id;
    expect(mind(keepCard(world, players[0]!, next), 'crowd')).toMatchObject({ right: 1, of: 1, lately: [{ card: { id: cards[2] } }] });
  });

  it('has nothing to guess when it ended without a favourite', async () => {
    look(world, await join(world));
    const day = today();
    world.advance(DAY);
    const late = await join(world);
    const round = keepCard(world, late, look(world, late, day).cards[0]!.id, day);
    expect(round.minds).toEqual([]);
    expect(round.answers).toMatchObject({ closed: true, winner: null });
  });
});

describe('your own link', () => {
  let ann: PlayerRow;
  let link: string;
  beforeEach(async () => {
    world = hostedWorld();
    ann = await join(world);
    keepCard(world, ann, 104);
    link = say(ann, [['host', 101]]).answers!.link;
  });

  it('puts you up for guessing, by anyone who has it', async () => {
    const stranger = await join(world);
    expect(look(world, stranger, link)).toMatchObject({ id: today(), from: { id: ann.id }, minds: [] });
    keepCard(world, stranger, 101, link);
    const round = say(stranger, [[ann.id, 104], ['host', 102]], link);
    expect(round.minds).toMatchObject([{ id: ann.id, guess: 104, kept: 104 }, { id: 'host', kept: 102 }]);
    expect(look(world, ann).answers!.readers).toEqual({ of: 1, right: 1, said: [{ card: 104, times: 1 }] });
    // Only now does it work the other way round too.
    expect(look(world, ann).minds.map((entry) => entry.id)).toEqual(['host']);
  });

  it('tells you how they did, until you’ve kept one again', async () => {
    const [first, second, third] = [await join(world), await join(world), await join(world)];
    for (const [stranger, card] of [[first, 104], [second, 101], [third, null]] as const) {
      keepCard(world, stranger, 101, link);
      say(stranger, [[ann.id, card]], link);
    }
    const played = today();
    expect(look(world, ann).lastTime).toBeNull();
    world.advance(DAY);
    // Somebody who had no idea didn't guess.
    expect(look(world, ann).lastTime).toEqual({ day: played, of: 2, right: 1 });
    expect(look(world, ann, today()).lastTime).toEqual({ day: played, of: 2, right: 1 });
    expect(look(world, ann, played).lastTime).toBeNull();
    expect(look(world, first).lastTime).toBeNull();
    expect(keepCard(world, ann, 203).lastTime).toBeNull();
    // Nobody guessed that one, and older ones aren't news.
    world.advance(DAY);
    expect(look(world, ann).lastTime).toBeNull();
  });

  it('doesn’t tell strangers what else you’ve kept', async () => {
    world.advance(DAY);
    keepCard(world, ann, 203);
    const next = say(ann, []).answers!.link;
    const stranger = await join(world);
    expect(mind(keepCard(world, stranger, 201, next), ann.id).lately).toEqual([]);
  });

  it('still asks somebody who has played already', async () => {
    const stranger = await join(world);
    keepCard(world, stranger, 101);
    say(stranger, [['host', 102]]);
    const round = look(world, stranger, link);
    expect(round.answers).not.toBeNull();
    expect(mind(round, ann.id)).toMatchObject({ guess: null, kept: null, chosen: true });
    expect(mind(say(stranger, [[ann.id, 101]], link), ann.id)).toMatchObject({ guess: 101, kept: 104 });
    // From then on they're part of the round, whichever way it's opened.
    expect(mind(look(world, stranger), ann.id)).toMatchObject({ guess: 101, kept: 104 });
  });

  it('leads you to your own answers', () => {
    expect(look(world, ann, link)).toMatchObject({ from: null, mine: 104, answers: { link } });
  });

  it('forgets who sent it along with them', async () => {
    const stranger = await join(world);
    keepCard(world, stranger, 101, link);
    say(stranger, [[ann.id, 104]], link);
    forget(world, ann);
    expect(look(world, await join(world), link).from).toBeNull();
    expect(look(world, stranger).minds.map((entry) => entry.id)).toEqual(['host']);
  });

  it('leads nowhere without the right ending', async () => {
    const stranger = await join(world);
    for (const wrong of ['nonsense', '2019-01-01', dealTable(world, stranger)[0]?.id ?? 'x']) {
      expect(() => look(world, stranger, wrong)).toThrow(/aren’t here|no five on that day/);
    }
    // Hosts post the link to their day before it comes.
    expect(() => look(world, stranger, '2031-01-01')).toThrow('That day hasn’t come yet.');
  });
});

describe('a pack that was passed on', () => {
  const FIVE = [1, 2, 3, 4, 5];
  let sender: PlayerRow;
  let friend: PlayerRow;
  const pack = () => world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ? AND played_at IS NOT NULL ORDER BY played_at DESC', sender.id)!.id;
  const open = (player: PlayerRow, id: string, chosen: number, hurry = false) => {
    look(world, player, id);
    world.advance(hurry ? 300 : 20_000);
    return keepCard(world, player, chosen, id);
  };
  beforeEach(async () => {
    world = createWorld();
    stockWorld(world, 60, 3);
    sender = await join(world);
    friend = await join(world);
  });

  /** Only people in a group with them see each other's names. */
  const befriend = () => {
    const code = makeGroup(world, sender, 'The two of us');
    joinGroup(world, friend, code);
  };

  it('is a round about whoever sent it', () => {
    befriend();
    playFor(world, sender, FIVE, 2);
    const id = pack();
    expect(look(world, friend, id)).toMatchObject({ id, day: null, number: null, host: null, from: { id: sender.id }, mine: null, news: [] });
    expect(open(friend, id, 4).minds).toMatchObject([{ id: sender.id, chosen: true, guess: null, kept: null }]);
    const round = say(friend, [[sender.id, 2]], id);
    expect(round.minds).toMatchObject([{ guess: 2, kept: 2 }]);
    expect(round.answers).toMatchObject({ plays: 2, winner: null, others: [] });
    // The one who sent it sees who opened it and what they kept.
    expect(look(world, sender, id).answers).toMatchObject({ others: [{ id: friend.id, kept: 4 }], readers: { of: 1, right: 1 } });
  });

  it('gives a card the sender passed over a start, and no push to one you both keep', () => {
    playFor(world, sender, FIVE, 2);
    open(friend, pack(), 4);
    expect(card(world, 4)).toMatchObject({ tier: 1, finder_id: friend.id });
    playFor(world, sender, [6, 7, 8, 9, 10], 7);
    open(friend, pack(), 7);
    expect(card(world, 7)).toMatchObject({ tier: 1, finder_id: sender.id });
    expect(binder(world, friend.id).map((entry) => entry.card.id).sort()).toEqual([4, 7]);
  });

  it('gives a climbing card one more try, and never a tier', () => {
    world.db.run('UPDATE cards SET tier = 3 WHERE id <= 5');
    playFor(world, sender, FIVE, 2);
    open(friend, pack(), 4);
    expect(card(world, 4)).toMatchObject({ tier: 3, state: 'pool', mulligans: 1 });
  });

  it('leaves a hidden Featured Picture where it is', () => {
    const control = world.db.get<{ id: number }>(`SELECT id FROM cards WHERE state = 'control'`)!.id;
    playFor(world, sender, [1, 2, control, 4, 5], 1, { control });
    open(friend, pack(), control);
    expect(card(world, control)).toMatchObject({ state: 'control', tier: 0 });
  });

  it('tells the sender that somebody opened it, without points', () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    const before = me(world, sender.id).points;
    open(friend, id, 4);
    expect(me(world, sender.id)).toMatchObject({ unseen: 1, friends: 1, points: before });
    expect(feed(world, sender)).toMatchObject([{ kind: 'friend', card: { id: 4 }, by: null, pack: id, points: 0 }]);
    // Who it was is for friends to know.
    befriend();
    expect(feed(world, sender)).toMatchObject([{ kind: 'friend', by: { id: friend.id, name: friend.name } }]);
  });

  it('leads a copy back to the first one', async () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    open(friend, id, 4);
    const copy = world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ? AND origin = ?', friend.id, id)!.id;
    expect(look(world, await join(world), copy)).toMatchObject({ id, from: { id: sender.id } });
  });

  it('can be opened once, and a lost answer comes again', () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    const answer = open(friend, id, 4);
    const before = [me(world, friend.id), me(world, sender.id), card(world, 4)];
    expect(keepCard(world, friend, 4, id)).toEqual(answer);
    expect([me(world, friend.id), me(world, sender.id), card(world, 4)]).toEqual(before);
    expect(() => keepCard(world, friend, 2, id)).toThrow(/already kept/);
    expect(() => keepCard(world, sender, 4, id)).toThrow(/already kept/);
  });

  it('counts for nothing when it was rushed, but the guessing goes on', () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    expect(open(friend, id, 4, true).minds).toHaveLength(1);
    expect(card(world, 4).state).toBe('out');
    expect(binder(world, friend.id)).toEqual([]);
    expect(me(world, sender.id).unseen).toBe(0);
  });

  it('doesn’t let anyone judge a picture twice, there and at their own table', () => {
    playFor(world, sender, FIVE, 2);
    const mine = dealExactly(world, friend, [2, 11, 12, 13, 14]);
    world.db.run(`UPDATE cards SET tier = 1, held_by = ? WHERE id IN (2, 11, 12, 13, 14)`, mine.id);
    world.db.run('UPDATE packs SET tier = 1 WHERE id = ?', mine.id);
    open(friend, pack(), 2);
    world.advance(20_000);
    const play = { choices: choicesFor([2, 11, 12, 13, 14], 2), ms: [900, 900, 900, 900], reaction: 'funny' as const };
    expect(() => playPack(world, reload(world, friend), mine.id, play)).toThrow(/judged that picture before/);
  });

  it('is closed when nothing was kept, it was rushed, or a picture was pulled', () => {
    playFor(world, sender, FIVE, 2, { reaction: null });
    const tossed = world.db.get<{ id: string }>('SELECT id FROM packs WHERE player_id = ?', sender.id)!.id;
    expect(() => look(world, friend, tossed)).toThrow(/aren’t here/);
    playFor(world, sender, [6, 7, 8, 9, 10], 6);
    report(world, friend, 9, 'sensitive');
    expect(() => look(world, friend, pack())).toThrow(/pulled/);
  });

  it('survives the two turning out to be one person', () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    open(friend, id, 4);
    say(friend, [[sender.id, 2]], id);
    mergePlayers(world, friend.id, sender.id);
    expect(look(world, sender, id)).toMatchObject({ minds: [], answers: { plays: 1, others: [], readers: { of: 0 } } });
    expect(world.db.all('SELECT 1 FROM guesses')).toEqual([]);
    expect(binder(world, sender.id).map((entry) => entry.card.id).sort()).toEqual([2, 4]);
  });

  it('survives either side deleting their account', () => {
    playFor(world, sender, FIVE, 2);
    const id = pack();
    open(friend, id, 4);
    forget(world, friend);
    expect(feed(world, sender)[0]!.by).toBeNull();
    expect(look(world, sender, id).answers!.others).toEqual([]);
    forget(world, sender);
    expect(look(world, friend, id).from).toBeNull();
  });
});

it('goes on without a friend who left the group, but keeps what was guessed', async () => {
  world = hostedWorld();
  const { code, people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
  keepCard(world, ann!, 101);
  say(ann!, [['host', 102], [bob!.id, 104]]);
  for (const person of [bob!, cat!]) {
    leaveGroup(world, person, code);
    keepCard(world, person, 104);
  }
  // Ann had a guess in about Bob, and gets the answer. About Cat there is nothing to say.
  expect(look(world, ann!).minds.map((entry) => [entry.id, entry.kept])).toEqual([['host', 102], [bob!.id, 104]]);
});

it('fills a round with pictures that come with a description for those who can’t see them', async () => {
  world = hostedWorld(1);
  addCards(world, []);
  expect(look(world, await join(world)).cards.map((entry) => entry.alt)).toEqual([101, 102, 103, 104, 105].map((id) => `Alt ${id}`));
});

describe('a picture that is pulled in the middle of the day', () => {
  const spare = () => {
    world = hostedWorld(2);
    world.db.run(`UPDATE cards SET tier = 2, suit = 'moving' WHERE id = 9001`);
  };

  it('leaves its substitute to be guessed like any other', async () => {
    spare();
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, ann!, 101);
    pull(world, 104);
    keepCard(world, bob!, 9001);
    keepCard(world, cat!, 105);
    const round = say(ann!, [['host', 102], [bob!.id, 9001], [cat!.id, 105]]);
    expect(round.minds.map((entry) => [entry.guess, entry.kept])).toEqual([[102, 102], [9001, 9001], [105, 105]]);
  });

  it('is no longer a question for those who haven’t guessed yet', async () => {
    spare();
    const { people: [ann, bob, cat] } = await friends(world, 'Ann', 'Bob', 'Cat');
    keepCard(world, bob!, 104);
    keepCard(world, cat!, 101);
    say(cat!, [[bob!.id, 104]]);
    pull(world, 104);
    expect(keepCard(world, ann!, 101).minds.map((entry) => entry.name)).toEqual(['', 'Cat']);
    // Somebody who had said so keeps their answer.
    expect(mind(look(world, cat!), bob!.id)).toMatchObject({ guess: 104, kept: 104 });
  });

  it('isn’t held against anybody who plays that day later on', async () => {
    spare();
    const { people: [ann, bob] } = await friends(world, 'Ann', 'Bob');
    keepCard(world, bob!, 104);
    const day = today();
    world.advance(DAY);
    look(world, ann!);
    pull(world, 102);
    pull(world, 104);
    // The host's pick and Bob's are both gone, so there is nobody left to guess.
    expect(keepCard(world, ann!, 101, day)).toMatchObject({ minds: [], cards: [{ id: 101 }, { id: 103 }, { id: 105 }] });
  });
});

it('says why a page left open overnight has other pictures now', async () => {
  world = hostedWorld(2);
  const player = await join(world);
  const cards = look(world, player).cards.map((entry) => entry.id);
  world.advance(DAY);
  expect(() => keepOne(world, reload(world, player), 'today', { card: 101, ms: 9_000, cards })).toThrow(/new day/);
});

it('has room for news behind any number of pulled pictures', async () => {
  world = hostedWorld(2);
  const { people } = await friends(world, 'Ann', ...Array.from({ length: 14 }, (_, index) => `P${index}`));
  const [ann, ...others] = people as [PlayerRow, ...PlayerRow[]];
  keepCard(world, ann, 101);
  say(ann, [...others.map((person): [string, number] => [person.id, 104]), ['host', 105]]);
  others.slice(0, 13).forEach((person) => void keepCard(world, person, 103));
  keepCard(world, others[13]!, 104);
  told(world, ann, [[today(), 'host']]);
  world.advance(DAY);
  look(world, ann);
  pull(world, 103);
  expect(look(world, ann).news).toMatchObject([{ who: { name: 'P13' }, guess: { id: 104 }, kept: { id: 104 } }]);
});

it('never drops somebody who has been guessed, however many friends there are', async () => {
  world = hostedWorld(2);
  const first = await friends(world, 'Ann', ...Array.from({ length: 19 }, (_, index) => `A${index}`));
  const ann = first.people[0]!;
  keepCard(world, ann, 101);
  say(ann, first.people.slice(1).map((person): [string, number] => [person.id, 104]));
  // A second group, and all of them play before anybody in the first one does.
  const second = await friends(world, ...Array.from({ length: 19 }, (_, index) => `B${index}`));
  joinGroup(world, reload(world, ann), second.code);
  second.people.forEach((person) => void keepCard(world, person, 105));
  const names = look(world, ann).minds.map((entry) => entry.name);
  for (const person of first.people.slice(1)) expect(names).toContain(person.nickname);
});

it('gives nothing for days that were over already, neither points nor a place on the week’s board', async () => {
  world = hostedWorld(3);
  const [early, late] = [await join(world), await join(world)];
  keepCard(world, early, 101);
  const day = today();
  world.advance(DAY);
  keepCard(world, late, 101, day);
  expect(me(world, late.id)).toMatchObject({ points: 0, kept: 1 });
  expect(me(world, early.id)).toMatchObject({ points: 1, kept: 1 });
});
