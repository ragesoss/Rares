/**
 * What the game says about people and their picks. Kept away from the screens, because it has to come
 * out right for the house, a guest, a crowd and twenty friends, and that is easier to test in one place.
 */
import type { Face, Group, GroupSummary, Host, Mind, Round } from '../shared/types.ts';
import { count, plural } from './format.ts';

type Who = Pick<Mind, 'kind' | 'name'>;

/** "We" are the house, which has no name. */
export const subject = ({ kind, name }: Who): string => (kind === 'crowd' ? 'Most people' : name || 'We');
/** The same in the middle of a sentence. */
export const inside = (who: Who): string => (who.kind === 'crowd' ? 'most people' : who.name || 'we');
export const object = (who: Who): string => (who.kind === 'crowd' ? 'most people' : who.name || 'us');

/** "Dana", "Dana and Sam", "Dana, Sam and Priya", "Dana, Sam and 3 others". */
export function list(names: readonly string[], most = 3): string {
  if (names.length <= 1) return names[0] ?? '';
  const shown = names.length <= most ? names.slice(0, -1) : names.slice(0, most - 1);
  const rest = names.length - shown.length;
  return `${shown.join(', ')} and ${rest === 1 ? names.at(-1) : `${rest} others`}`;
}

/** The one line that explains the game. */
export function invitation(host: Host | null, from: Face | null): string {
  // Whoever passed this on has left, and nobody else is known to have kept one.
  if (!host && !from) return 'Five pictures. Which one would you keep?';
  const who = from?.name || host?.name || (host?.kind === 'house' ? 'We' : '');
  return who ? `Five pictures. ${who} kept one. Guess which.` : 'Five pictures. One wins the day. Guess which.';
}

export function question(mind: Mind, over = false): string {
  if (mind.kind === 'crowd') return over ? 'Which one did most people keep?' : 'Which one will most people keep?';
  return mind.chosen ? `Which one did ${inside(mind)} keep?` : `Which one will ${inside(mind)} keep?`;
}

/** How well you've been reading somebody, before this round. */
export function record({ right, of, ...mind }: Mind): string {
  if (of === 0) return '';
  if (right === 0) return `You’ve never been right about ${object(mind)} yet. ${plural(of, 'try', 'tries')} so far.`;
  return `You’ve been right about ${object(mind)} ${right === 1 ? 'once' : `${count(right)} times`} out of ${count(of)}.`;
}

/** Where a picture lies on the table, which is what everybody calls it by. 0 if it has been pulled from play since. */
export const numberIn = (round: Round, card: number | null): number => round.cards.findIndex((entry) => entry.id === card) + 1;

export type Verdict = 'right' | 'wrong' | 'unsaid' | 'waiting';

export function verdictOn(mind: Mind): Verdict {
  if (mind.kept === null) return 'waiting';
  if (mind.guess === 'pass' || mind.guess === null) return 'unsaid';
  return mind.guess === mind.kept ? 'right' : 'wrong';
}

/** One person's pick comes out. */
export function outcome(round: Round, mind: Mind): string {
  const verdict = verdictOn(mind);
  const [number, said] = [numberIn(round, mind.kept), typeof mind.guess === 'number' ? numberIn(round, mind.guess) : 0];
  const kept = number > 0 ? `${subject(mind)} kept number ${number}.` : `${subject(mind)} kept one that has been pulled from play since.`;
  if (verdict === 'right') return `${kept} You knew!`;
  return verdict === 'wrong' && said > 0 ? `${kept} You said ${said}.` : kept;
}

export interface Score {
  right: number;
  of: number;
  /** You said something, and they haven't played yet. */
  waiting: Mind[];
}

export function scoreOf(minds: readonly Mind[]): Score {
  const known = minds.filter((mind) => ['right', 'wrong'].includes(verdictOn(mind)));
  return {
    right: known.filter((mind) => verdictOn(mind) === 'right').length,
    of: known.length,
    waiting: minds.filter((mind) => mind.kind === 'friend' && !mind.chosen && mind.guess !== null),
  };
}

/** The headline once everything is on the table. */
export function headline(round: Round): string {
  const { minds, answers } = round;
  const { right, of, waiting } = scoreOf(minds);
  const known = minds.filter((mind) => ['right', 'wrong'].includes(verdictOn(mind)));
  if (minds.length === 0) {
    // A pack of one's own, which has the same address as the link to it.
    const others = answers && round.day === null && answers.link === round.id ? answers.plays - 1 : 0;
    return others > 0 ? `${plural(others, 'person', 'people')} opened your five` : 'You kept yours';
  }
  if (of === 0) {
    const crowd = minds.some((mind) => mind.kind === 'crowd' && mind.kept === null && mind.guess !== 'pass');
    return waiting.length > 0 || crowd ? 'Now we wait' : 'Here’s who kept what';
  }
  if (of === 1) {
    const [mind] = known as [Mind];
    if (right === 0) return mind.kind === 'crowd' ? 'Not what most people kept' : mind.name ? `${mind.name} surprised you` : 'You didn’t see that coming';
    return mind.kind === 'crowd' ? 'You know what people like' : `You read ${mind.name ? `${mind.name} right` : 'us like a book'}`;
  }
  if (right === of) return of === 2 ? 'You read them both' : `You read all ${count(of)} of them`;
  return right === 0 ? 'Nobody’s an open book today' : `You read ${count(right)} of ${count(of)}`;
}

/** What goes with the headline: the answers, in a sentence or two. */
export function explanation(round: Round): string {
  const { minds, answers } = round;
  const parts = round.mine !== null && numberIn(round, round.mine) === 0 ? ['The one you kept has been pulled from play since.'] : [];
  const lead = minds.find((mind) => mind.kind !== 'friend');
  if (lead && lead.kept !== null) {
    parts.push(outcome(round, lead).replace(' You knew!', ''));
  } else if (lead) {
    parts.push('Everyone’s favorite comes out when the day is over.');
  }
  // With a handful of players, the share says more about the handful than about the pictures.
  const leader = answers?.leader;
  if (leader && leader.of >= 10) {
    parts.push(leader.right === 0 ? 'Nobody has got that one yet.' : `${Math.round((leader.right / leader.of) * 100) || 'Under 1'}% of players got that one.`);
  }
  const { waiting } = scoreOf(minds);
  if (waiting.length > 0) parts.push(`${list(waiting.map((mind) => mind.name))} ${waiting.length === 1 ? 'hasn’t' : 'haven’t'} kept one yet.`);
  return parts.join(' ');
}

/** What friends thought you'd keep. */
export function readers(round: Round): string {
  const { answers } = round;
  if (!answers || answers.readers.of === 0) return '';
  const { of, right, said } = answers.readers;
  const start = `${plural(of, 'person has', 'people have')} guessed yours`;
  if (right === of) return `${start}, and ${of === 1 ? 'was' : of === 2 ? 'both were' : 'all were'} right.`;
  const number = numberIn(round, said[0]!.card);
  if (right === 0) return of > 1 ? `${start}. Nobody was right.` : number > 0 ? `${start}, and said ${number}.` : `${start}, and got it wrong.`;
  return `${start}, and ${count(right)} ${right === 1 ? 'was' : 'were'} right.`;
}

/** The same for the last day you played, first thing on the next one. */
export function lastTime({ of, right }: { of: number; right: number }): string {
  const start = `Last time, ${plural(of, 'person', 'people')} guessed yours`;
  if (of === 1) return `${start}, and ${right === 1 ? 'was right' : 'got it wrong'}.`;
  if (right === 0) return `${start}. Nobody was right.`;
  return `${start}. ${right === of ? `${of === 2 ? 'Both' : 'All of them'} were` : `${count(right)} ${right === 1 ? 'was' : 'were'}`} right.`;
}

/** How it went with one person, told to the others. */
function alone(mind: Mind): string {
  const right = verdictOn(mind) === 'right';
  if (mind.kind === 'crowd') return right ? 'I knew what most people would keep.' : 'I got most people wrong.';
  const name = mind.name || 'the host';
  return right ? `I read ${name} right.` : `${name === 'the host' ? 'The host' : name} surprised me.`;
}

const SQUARE = { right: '🟩', wrong: '🟥', unsaid: '⬜' } as const;

/**
 * What you send to a chat when you're done: how you did, who's still missing, and never a word about
 * what anybody kept. Without a group it's about whoever hosted.
 */
export function note(round: Round, group: GroupSummary | null, me: string): string {
  const title = round.number === null ? 'Rare Commons' : `Rare Commons No. ${count(round.number)}`;
  const people = new Set(group?.people.map((person) => person.id));
  const about = round.minds.filter((mind) => (group ? people.has(mind.id) : true));
  const known = about.filter((mind) => verdictOn(mind) !== 'waiting' && mind.guess !== null);
  const squares = known.map((mind) => SQUARE[verdictOn(mind) as keyof typeof SQUARE]).join('');
  const { right, of } = scoreOf(about);
  const only = of === 1 ? known.find((mind) => verdictOn(mind) !== 'unsaid') : undefined;
  const score = only ? alone(only) : `I read ${count(right)} of ${count(of)}${group ? ' of you' : ''}.`;
  const missing = group ? missingIn(group, me).map((person) => person.name) : [];
  const lines = [
    of > 0 ? `${title}: ${score} ${squares}` : `${title}: five pictures, and I kept one. Guess which.`,
    ...(group && missing.length > 0 ? [`Still missing: ${list(missing, 6)}`] : []),
    ...(!group && of > 0 ? ['Now guess which one I kept.'] : []),
  ];
  return lines.join('\n');
}

/** Who a group is still waiting for today. Nobody waits for somebody who hasn't been seen for days. */
export const missingIn = (group: GroupSummary, me: string) => group.people.filter((person) => !person.chosen && !person.away && person.id !== me);

/** How a group stands today, in one line. */
export function standing(group: GroupSummary, me: string): string {
  const others = group.people.filter((person) => person.id !== me);
  const missing = missingIn(group, me);
  if (others.length === 0) return 'Nobody here but you';
  if (missing.length > 0) return `Not yet today: ${list(missing.map((person) => person.name))}`;
  if (!others.some((person) => person.chosen)) return 'Nobody else has played for days';
  return others.some((person) => person.away) ? 'Everybody who’s around has kept one' : 'Everybody else has kept one';
}

// ── What a group learns about itself ────────────────────────────────────────

/** Fewer days than this, and it's a coincidence. */
const ENOUGH = 3;

/** The things worth saying about a group, most telling first. Each names people, never numbers alone. */
export function findings(group: Group, me: string): string[] {
  const names = new Map(group.people.map((person) => [person.id, person.id === me ? 'You' : person.name]));
  const name = (id: string) => names.get(id)!;
  const found: string[] = [];

  const read = group.readBy.filter((reader) => reader.of >= ENOUGH).toSorted((a, b) => a.right / a.of - b.right / b.of);
  const [closed, open] = [read[0], read.at(-1)];
  if (closed && open && closed !== open && closed.right / closed.of < open.right / open.of) {
    const hardest = closed.id === me ? 'You’re the hardest to read' : `${name(closed.id)} is the hardest to read`;
    found.push(closed.right === 0 ? `Nobody has ever guessed ${closed.id === me ? 'you' : name(closed.id)} right.` : `${hardest}. ${guesses(closed)}.`);
    found.push(`${open.id === me ? 'You’re an' : `${name(open.id)} is an`} open book. ${guesses(open)}.`);
  }

  const pairs = group.pairs.filter((pair) => pair.of >= ENOUGH && names.has(pair.a) && names.has(pair.b));
  const closest = pairs[0];
  const furthest = pairs.at(-1);
  if (closest && closest.same > 0) found.push(`${both(closest, name, me)} keep the same one ${Math.round((closest.same / closest.of) * 100)}% of the time.`);
  if (furthest && furthest !== closest && furthest.same === 0) found.push(`${both(furthest, name, me)} have never kept the same one.`);

  for (const habit of group.habits) {
    if (habit.times / habit.of < 0.5 || !names.has(habit.id)) continue;
    found.push(`${name(habit.id)} ${habit.id === me ? 'go' : 'goes'} for the ${habit.kind} one ${times(habit.times)} out of ${count(habit.of)}.`);
  }
  return found;
}

const guesses = ({ right, of }: { right: number; of: number }) => `${count(right)} of ${count(of)} guesses ${right === 1 ? 'was' : 'were'} right`;
const times = (value: number) => (value === 1 ? 'once' : value === 2 ? 'twice' : `${count(value)} times`);
const both = ({ a, b }: { a: string; b: string }, name: (id: string) => string, me: string) =>
  b === me ? `You and ${name(a)}` : `${name(a)} and ${name(b)}`;
