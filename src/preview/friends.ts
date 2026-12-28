/**
 * Four pretend friends for everybody who tries the preview or the demo, because guessing is no fun with
 * nobody to guess. Each has a taste you can learn. They guess you too, one of them always turns up late,
 * and their group is called what it is.
 */
import { groupBy, shuffled, type Context } from '../server/context.ts';
import { notesOf, rollOver } from '../server/daily.ts';
import { parseIds } from '../server/cards.ts';
import type { DailyRow, PlayerRow } from '../server/db.ts';
import { introduce, joinGroup, makeGroup } from '../server/groups.ts';
import { createPlayer, playerById } from '../server/players.ts';
import { guess, keepOne } from '../server/rounds.ts';
import { type Reaction, dayStart } from '../shared/rules.ts';

const CAST: { name: string; colour: number; loves: Reaction }[] = [
  { name: 'Pip', colour: 1, loves: 'funny' },
  { name: 'Juno', colour: 4, loves: 'beautiful' },
  { name: 'Moss', colour: 3, loves: 'fascinating' },
  { name: 'Wren', colour: 6, loves: 'moving' },
];
export const GROUP_NAME = 'Pretend friends';
/** How often they keep the kind they love. Always would be too easy. */
const FAITHFUL = 0.62;
/** How many earlier days they have a history for. */
const HISTORY = 7;
/** How long after the visitor is done the last one shows up. */
const LATE = 45_000;

export function createFriends(ctx: Context, appeal: (cardId: number) => number) {
  const { db, random } = ctx;
  const kindsOf = (row: DailyRow) => new Map(Object.entries(notesOf(row)).map(([id, note]) => [note.kind, Number(id)]));
  const lovedBy = (id: string) => {
    const name = db.get<{ nickname: string | null }>('SELECT nickname FROM players WHERE id = ?', id)?.nickname;
    return CAST.find((friend) => friend.name === name)?.loves;
  };

  const keep = (friend: PlayerRow, row: DailyRow) => {
    const cards = parseIds(row.cards);
    const loved = kindsOf(row).get(lovedBy(friend.id) ?? null);
    const rest = cards.filter((id) => id !== loved).sort((a, b) => appeal(b) - appeal(a) + (random() - 0.5));
    const card = loved !== undefined && cards.includes(loved) && random() < FAITHFUL ? loved : rest[random() < 0.6 ? 0 : 1]!;
    keepOne(ctx, friend, row.day, { card, ms: 5_000 + Math.floor(random() * 15_000) });
  };

  /** Somebody's favourite kind, going by what they have kept so far. */
  const habit = (id: string): Reaction | null => {
    const rows = db.all<DailyRow & { mine: number }>('SELECT d.*, k.kept_id AS mine FROM packs k JOIN dailies d ON d.day = k.day WHERE k.player_id = ? AND k.kept_id IS NOT NULL', id);
    const kinds = groupBy(rows.flatMap((row) => notesOf(row)[row.mine]?.kind ?? []), (kind) => kind);
    return [...kinds].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? null;
  };
  const sayWho = (friend: PlayerRow, row: DailyRow, people: readonly PlayerRow[]) => {
    const cards = parseIds(row.cards);
    const kinds = kindsOf(row);
    const anything = () => cards[Math.floor(random() * cards.length)]!;
    const said = people.filter((person) => person.id !== friend.id).map((person): [string, number] => {
      const kind = person.simulated ? lovedBy(person.id) : habit(person.id);
      return [person.id, (kind && random() < 0.7 ? kinds.get(kind) : undefined) ?? anything()];
    });
    guess(ctx, playerById(ctx, friend.id)!, row.day, [...said, ['host', anything()]]);
  };

  const circles = () => {
    const rows = db.all<PlayerRow & { group_id: number }>(
      'SELECT p.*, m.group_id FROM members m JOIN groups g ON g.id = m.group_id AND g.simulated = 1 JOIN players p ON p.id = m.player_id WHERE m.left_at IS NULL ORDER BY m.group_id, p.rowid',
    );
    return [...groupBy(rows, (row) => row.group_id).values()];
  };
  const playedOn = (day: string, id: string) =>
    db.get<{ guessed_at: number | null }>('SELECT guessed_at FROM packs WHERE day = ? AND player_id = ? AND kept_id IS NOT NULL', day, id);

  /** Everybody who is due keeps one of Today's five, and has their say about the others. */
  const play = (row: DailyRow, people: readonly PlayerRow[]) => {
    const friends = people.filter((person) => person.simulated);
    // A different one is late every day.
    const late = friends[Math.floor(Date.parse(row.day) / 86_400_000) % friends.length];
    const visitor = people.find((person) => !person.simulated);
    const done = visitor && playedOn(row.day, visitor.id)?.guessed_at;
    for (const friend of friends) {
      if (playedOn(row.day, friend.id)) continue;
      if (friend === late && !(done && done < ctx.now() - LATE)) continue;
      keep(friend, row);
      sayWho(friend, row, people);
    }
  };

  return {
    /** Four friends move in with somebody new. */
    welcome(visitor: PlayerRow): void {
      const today = rollOver(ctx);
      const friends = CAST.map(({ name, colour }) => {
        const friend = createPlayer(ctx, { simulated: true });
        introduce(ctx, friend, name, colour);
        return playerById(ctx, friend.id)!;
      });
      const code = makeGroup(ctx, friends[0]!, GROUP_NAME, { simulated: true });
      for (const person of [...friends.slice(1), visitor]) joinGroup(ctx, person, code);
      for (const row of db.all<DailyRow>('SELECT * FROM dailies WHERE closed = 1 ORDER BY day DESC LIMIT ?', HISTORY).reverse()) {
        for (const friend of shuffled(friends, random)) keep(friend, row);
        for (const friend of friends) sayWho(friend, row, friends);
        // Guesses only count while a day lasts, and this is supposed to be what they did back then.
        db.run(
          'UPDATE guesses SET at = ? WHERE round = ? AND player_id IN (SELECT value FROM json_each(?))',
          dayStart(row.day) + 3_600_000, row.day, JSON.stringify(friends.map((friend) => friend.id)),
        );
      }
      if (today) play(today, [...friends, visitor]);
    },
    /** Look in on every group. Call it now and then. */
    visit(): void {
      const today = rollOver(ctx);
      if (today) for (const people of circles()) play(today, people);
    },
  };
}
