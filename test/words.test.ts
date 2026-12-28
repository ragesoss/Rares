import { describe, expect, it } from 'vitest';
import type { Answers, Group, GroupSummary, Host, Mind, Round } from '../src/shared/types.ts';
import { fromHash, toHash } from '../src/web/router.ts';
import { explanation, findings, headline, invitation, lastTime, list, note, outcome, question, readers, record, standing, verdictOn } from '../src/web/words.ts';

const mind = (over: Partial<Mind>): Mind => ({
  id: 'dana', name: 'Dana', colour: 1, kind: 'friend', chosen: true, guess: null, kept: null, right: 0, of: 0, lately: [], ofYou: null, news: false, ...over,
});
const house = (over: Partial<Mind> = {}) => mind({ id: 'host', name: '', kind: 'host', ...over });
const crowd = (over: Partial<Mind> = {}) => mind({ id: 'crowd', name: '', kind: 'crowd', chosen: false, ...over });
const sam = (over: Partial<Mind> = {}) => mind({ id: 'sam', name: 'Sam', ...over });
const answers = (over: Partial<Answers> = {}): Answers => ({
  closed: false, plays: 0, winner: null, leader: null, cards: [], readers: { of: 0, right: 0, said: [] }, others: [], link: 'x', ...over,
});
const round = (minds: Mind[], over: Partial<Round> = {}): Round => ({
  id: '2026-01-01', day: '2026-01-01', number: 14, closesAt: 1, host: null, from: null, ready: [], mine: 1, minds, news: [], lastTime: null, answers: answers(),
  cards: [1, 2, 3, 4, 5].map((id) => ({ id, thumb: null, original: '', width: 3, height: 2, alt: '' })), ...over,
});
const host = (over: Partial<Host> = {}): Host => ({ kind: 'house', name: '', about: '', hint: '', url: null, ...over });

describe('talking about whoever there is to guess', () => {
  it('invites', () => {
    expect(invitation(host(), null)).toBe('Five pictures. We kept one. Guess which.');
    expect(invitation(host({ kind: 'guest', name: 'Mia Chen' }), null)).toBe('Five pictures. Mia Chen kept one. Guess which.');
    expect(invitation(host({ kind: 'crowd' }), null)).toBe('Five pictures. One wins the day. Guess which.');
    expect(invitation(host(), { id: 'dana', name: 'Dana', colour: 1 })).toBe('Five pictures. Dana kept one. Guess which.');
    // A pack whose sender has left.
    expect(invitation(null, null)).toBe('Five pictures. Which one would you keep?');
  });
  it('asks', () => {
    expect(question(house())).toBe('Which one did we keep?');
    expect(question(mind({}))).toBe('Which one did Dana keep?');
    expect(question(mind({ chosen: false }))).toBe('Which one will Dana keep?');
    expect([question(crowd()), question(crowd(), true)]).toEqual(['Which one will most people keep?', 'Which one did most people keep?']);
  });
  it('remembers', () => {
    expect(record(mind({}))).toBe('');
    expect(record(mind({ of: 1 }))).toBe('You’ve never been right about Dana yet. 1 try so far.');
    expect(record(house({ right: 1, of: 4 }))).toBe('You’ve been right about us once out of 4.');
    expect(record(crowd({ right: 3, of: 1_200 }))).toBe('You’ve been right about most people 3 times out of 1,200.');
  });
  it('lists people without going on for ever', () => {
    expect([[], ['A'], ['A', 'B'], ['A', 'B', 'C'], ['A', 'B', 'C', 'D'], ['A', 'B', 'C', 'D', 'E']].map((names) => list(names))).toEqual([
      '', 'A', 'A and B', 'A, B and C', 'A, B and 2 others', 'A, B and 3 others',
    ]);
  });
});

describe('telling somebody how they did', () => {
  it('goes one by one', () => {
    const [right, wrong, unsaid, waiting] = [mind({ guess: 2, kept: 2 }), house({ guess: 3, kept: 5 }), sam({ guess: 'pass', kept: 1 }), sam({ guess: 4, chosen: false })];
    const five = round([right, wrong, unsaid, waiting]);
    expect([right, wrong, unsaid, waiting].map(verdictOn)).toEqual(['right', 'wrong', 'unsaid', 'waiting']);
    expect([right, wrong, unsaid].map((one) => outcome(five, one))).toEqual(['Dana kept number 2. You knew!', 'We kept number 5. You said 3.', 'Sam kept number 1.']);
  });
  it.each<[string, Mind[]]>([
    ['You read us like a book', [house({ guess: 1, kept: 1 })]],
    ['You didn’t see that coming', [house({ guess: 1, kept: 2 })]],
    ['You read Mia right', [house({ name: 'Mia', guess: 1, kept: 1 })]],
    ['Mia surprised you', [house({ name: 'Mia', guess: 1, kept: 3 })]],
    ['You know what people like', [crowd({ guess: 1, kept: 1 })]],
    ['Not what most people kept', [crowd({ guess: 1, kept: 2 })]],
    ['Now we wait', [crowd({ guess: 1 })]],
    ['Now we wait', [sam({ guess: 1, chosen: false })]],
    ['Here’s who kept what', [house({ guess: 'pass', kept: 1 }), mind({ guess: 'pass', kept: 2 })]],
    ['You read them both', [house({ guess: 1, kept: 1 }), mind({ guess: 2, kept: 2 })]],
    ['You read all 3 of them', [house({ guess: 1, kept: 1 }), mind({ guess: 2, kept: 2 }), mind({ id: 'c', guess: 2, kept: 2 })]],
    ['You read 1 of 2', [house({ guess: 1, kept: 1 }), mind({ guess: 2, kept: 3 }), sam({ guess: 'pass', kept: 3 })]],
    ['Nobody’s an open book today', [house({ guess: 1, kept: 2 }), mind({ guess: 2, kept: 3 })]],
    ['You kept yours', []],
  ])('sums it up: %s', (words, minds) => expect(headline(round(minds))).toBe(words));
  it('counts who opened a pack of your own', () => {
    const pack = (plays: number, over: Partial<Round> = {}) => headline(round([], { id: 'x', day: null, number: null, answers: answers({ plays }), ...over }));
    expect([pack(1), pack(2), pack(4)]).toEqual(['You kept yours', '1 person opened your five', '3 people opened your five']);
    // Somebody else's five, and a day with nobody left to guess.
    expect([pack(4, { id: 'y' }), headline(round([], { answers: answers({ plays: 4 }) }))]).toEqual(['You kept yours', 'You kept yours']);
  });
  it('has words for a picture that is no longer there', () => {
    const [knew, wrong, gone] = [mind({ guess: 9, kept: 9 }), mind({ guess: 5, kept: 9 }), mind({ guess: 9, kept: 5 })];
    expect([knew, wrong, gone].map((one) => outcome(round([one]), one))).toEqual([
      'Dana kept one that has been pulled from play since. You knew!', 'Dana kept one that has been pulled from play since. You said 5.', 'Dana kept number 5.',
    ]);
    expect(explanation(round([house({ guess: 2, kept: 2 })], { mine: 9 }))).toBe('The one you kept has been pulled from play since. We kept number 2.');
    expect(readers(round([], { answers: answers({ readers: { of: 1, right: 0, said: [{ card: 9, times: 1 }] } }) }))).toBe('1 person has guessed yours, and got it wrong.');
  });
  it('explains', () => {
    const minds = [house({ guess: 1, kept: 2 }), sam({ guess: 1, chosen: false })];
    expect(explanation(round(minds))).toBe('We kept number 2. You said 1. Sam hasn’t kept one yet.');
    expect(explanation(round(minds.slice(0, 1), { answers: answers({ leader: { of: 200, right: 31 } }) }))).toBe('We kept number 2. You said 1. 16% of players got that one.');
    expect(explanation(round([house({ guess: 2, kept: 2 })], { answers: answers({ leader: { of: 9, right: 1 } }) }))).toBe('We kept number 2.');
    expect(explanation(round([house({ guess: 1, kept: 2 })], { answers: answers({ leader: { of: 900, right: 1 } }) }))).toContain('Under 1% of players');
    expect(explanation(round([crowd({ guess: 2 })]))).toBe('Everyone’s favorite comes out when the day is over.');
  });
  it('says what others thought of you', () => {
    const said = (of: number, right: number, card = 3) => readers(round([], { answers: answers({ readers: { of, right, said: [{ card, times: of }] } }) }));
    expect(said(0, 0)).toBe('');
    expect([said(1, 1), said(1, 0), said(2, 2), said(4, 4), said(4, 0), said(4, 1), said(1_000, 300)]).toEqual([
      '1 person has guessed yours, and was right.', '1 person has guessed yours, and said 3.', '2 people have guessed yours, and both were right.',
      '4 people have guessed yours, and all were right.', '4 people have guessed yours. Nobody was right.', '4 people have guessed yours, and 1 was right.',
      '1,000 people have guessed yours, and 300 were right.',
    ]);
  });
  it('says it again the next time', () => {
    const said = (of: number, right: number) => lastTime({ of, right });
    expect([said(1, 1), said(1, 0), said(2, 2), said(4, 4), said(4, 0), said(4, 1), said(1_000, 300)]).toEqual([
      'Last time, 1 person guessed yours, and was right.', 'Last time, 1 person guessed yours, and got it wrong.',
      'Last time, 2 people guessed yours. Both were right.', 'Last time, 4 people guessed yours. All of them were right.',
      'Last time, 4 people guessed yours. Nobody was right.', 'Last time, 4 people guessed yours. 1 was right.',
      'Last time, 1,000 people guessed yours. 300 were right.',
    ]);
  });
});

describe('the note for the chat', () => {
  const person = (id: string, name: string, chosen = true, away = false) => ({ id, name, colour: 0, chosen, away });
  const group = { code: 'abc', name: 'Kitchen', people: [person('me', 'Alex'), person('dana', 'Dana'), person('sam', 'Sam', false), person('priya', 'Priya', false)] };
  const minds = [
    house({ guess: 1, kept: 1 }), mind({ guess: 2, kept: 2 }), mind({ id: 'kai', name: 'Kai', guess: 1, kept: 2 }), sam({ guess: 3, chosen: false }), sam({ id: 'priya', name: 'Priya', guess: 'pass', chosen: false }),
  ];
  it('is about the people in that chat, and says who’s missing', () => {
    expect(note(round(minds), group, 'me')).toBe('Rare Commons No. 14: I read Dana right. 🟩\nStill missing: Sam and Priya');
    const all = { ...group, people: [...group.people, person('kai', 'Kai')] };
    expect(note(round(minds), all, 'me')).toBe('Rare Commons No. 14: I read 1 of 2 of you. 🟩🟥\nStill missing: Sam and Priya');
  });
  it('doesn’t name people who haven’t been seen for days', () => {
    const some = { ...group, people: [person('me', 'Alex'), person('dana', 'Dana'), person('sam', 'Sam', false), person('priya', 'Priya', false, true)] };
    expect(note(round(minds), some, 'me')).toBe('Rare Commons No. 14: I read Dana right. 🟩\nStill missing: Sam');
    expect(note(round(minds), { ...some, people: some.people.filter((one) => one.id !== 'sam') }, 'me')).toBe('Rare Commons No. 14: I read Dana right. 🟩');
  });
  it('starts things off when nobody else has played', () => {
    const early = { ...group, people: group.people.map((one) => ({ ...one, chosen: one.id === 'me' })) };
    expect(note(round([house({ guess: 1, kept: 1 }), mind({ guess: 2, chosen: false })]), early, 'me')).toBe('Rare Commons No. 14: five pictures, and I kept one. Guess which.\nStill missing: Dana, Sam and Priya');
  });
  it('works without a group, and for a pack', () => {
    expect(note(round([house({ guess: 1, kept: 2 })]), null, 'me')).toBe('Rare Commons No. 14: The host surprised me. 🟥\nNow guess which one I kept.');
    expect(note(round([house({ guess: 2, kept: 2 }), mind({ guess: 2, kept: 3 })]), null, 'me')).toBe('Rare Commons No. 14: I read 1 of 2. 🟩🟥\nNow guess which one I kept.');
    expect(note(round([mind({ guess: 'pass', kept: 2 }), sam({ guess: 2, kept: 2 })], { number: null, day: null }), null, 'me')).toBe('Rare Commons: I read Sam right. ⬜🟩\nNow guess which one I kept.');
    const told = (one: Mind) => note(round([one]), null, 'me').split('\n')[0];
    expect([told(crowd({ guess: 1, kept: 1 })), told(crowd({ guess: 1, kept: 2 })), told(house({ name: 'Mia', guess: 1, kept: 2 })), told(house({ guess: 1, kept: 1 }))]).toEqual([
      'Rare Commons No. 14: I knew what most people would keep. 🟩', 'Rare Commons No. 14: I got most people wrong. 🟥', 'Rare Commons No. 14: Mia surprised me. 🟥', 'Rare Commons No. 14: I read the host right. 🟩',
    ]);
  });
  it('never gives a pick away', () => {
    for (const about of [group, null]) expect(note(round(minds), about, 'me')).not.toMatch(/kept (number )?\d|said \d/);
  });
});

describe('how a group stands today', () => {
  type Mate = GroupSummary['people'][number];
  const [me, dana, sam] = ['Me', 'Dana', 'Sam'].map((name) => ({ id: name.toLowerCase(), name, colour: 0, chosen: false, away: false })) as [Mate, Mate, Mate];
  const [kept, gone] = [{ chosen: true }, { away: true }];
  it.each<[string, Mate[]]>([
    ['Nobody here but you', [me]],
    ['Not yet today: Dana and Sam', [me, dana, sam]],
    ['Not yet today: Sam', [me, { ...dana, ...kept }, sam]],
    ['Not yet today: Sam', [me, { ...dana, ...gone }, sam]],
    ['Everybody else has kept one', [me, { ...dana, ...kept }, { ...sam, ...kept }]],
    ['Everybody who’s around has kept one', [me, { ...dana, ...kept }, { ...sam, ...gone }]],
    ['Nobody else has played for days', [me, { ...dana, ...gone }, { ...sam, ...gone }]],
    // Coming back after a week away, you're not waiting for yourself.
    ['Everybody else has kept one', [{ ...me, ...gone }, { ...dana, ...kept }]],
  ])('%s', (line, people) => expect(standing({ code: 'abc', name: 'Kitchen', people }, 'me')).toBe(line));
});

describe('what a group learns about itself', () => {
  const people = [['me', 'Alex'], ['dana', 'Dana'], ['sam', 'Sam']].map(([id, name]) => ({ id: id!, name: name!, colour: 0, chosen: true, away: false }));
  const group = (over: Partial<Group>): Group => ({
    member: true, code: 'x', name: 'x', people, maker: false, number: 1, week: [], ever: [], readBy: [], pairs: [], habits: [], days: [], ...over,
  });
  it('says nothing before there is something to say', () => {
    expect(findings(group({}), 'me')).toEqual([]);
    expect(findings(group({ readBy: [{ id: 'dana', right: 0, of: 2 }, { id: 'sam', right: 2, of: 2 }], pairs: [{ a: 'dana', b: 'me', same: 2, of: 2 }] }), 'me')).toEqual([]);
  });
  it('knows who is hard to read, who agrees, and who goes for what', () => {
    const known = findings(group({
      readBy: [{ id: 'dana', right: 6, of: 8 }, { id: 'me', right: 2, of: 8 }, { id: 'sam', right: 0, of: 7 }],
      pairs: [{ a: 'dana', b: 'me', same: 7, of: 9 }, { a: 'dana', b: 'sam', same: 2, of: 9 }, { a: 'me', b: 'sam', same: 0, of: 9 }],
      habits: [{ id: 'sam', kind: 'strange', times: 5, of: 7 }, { id: 'me', kind: 'funny', times: 4, of: 8 }, { id: 'dana', kind: 'moving', times: 3, of: 9 }],
    }), 'me');
    expect(known).toEqual([
      'Nobody has ever guessed Sam right.', 'Dana is an open book. 6 of 8 guesses were right.',
      'You and Dana keep the same one 78% of the time.', 'You and Sam have never kept the same one.',
      'Sam goes for the strange one 5 times out of 7.', 'You go for the funny one 4 times out of 8.',
    ]);
    expect(findings(group({ readBy: [{ id: 'dana', right: 3, of: 4 }, { id: 'me', right: 1, of: 4 }] }), 'me')[0]).toBe('You’re the hardest to read. 1 of 4 guesses was right.');
  });
  it('forgets about people who have left', () => {
    expect(findings(group({ pairs: [{ a: 'gone', b: 'me', same: 4, of: 4 }], habits: [{ id: 'gone', kind: 'funny', times: 4, of: 4 }] }), 'me')).toEqual([]);
  });
});

describe('addresses in the preview, where only a hash is ours', () => {
  it.each([
    ['/', '#today'], ['/packs', '#packs'], ['/day/2026-12-24', '#day-2026-12-24'], ['/g/aB3-x_9', '#g-aB3-x_9'], ['/card/12', '#card-12'],
  ])('%s is %s and back', (path, hash) => {
    expect(toHash(path)).toBe(hash);
    expect(fromHash(hash)).toBe(path);
  });
  it('opens on the front page', () => expect(fromHash('')).toBe('/'));
});
