/**
 * Five pictures. Keep one, then guess what others kept. A round is a day's five, or a pack that somebody
 * passed on. The order is what makes it work, as a game and as data: your own pick comes first, without
 * a word about the pictures or what anybody else did. Then you guess. Only after that does the server
 * give away what others kept, and only those you've had your guess at.
 */
import { KEEP_POINTS, MIN_LOOK_MS, type Reaction, TIER, addDays, dayOf, dayStart, isDay } from '../shared/rules.ts';
import type { Answers, BlindCard, Face, Mind, News, PastDay, Round, RoundCard } from '../shared/types.ts';
import { type CardWithFinder, loadCards, parseIds, toBlind, toCard } from './cards.ts';
import { type Context, GameError, randomId } from './context.ts';
import { ON_THE_DAY, hostOf, notesOf, numberOf, rollOver, tally } from './daily.ts';
import { type DailyRow, type GuessRow, type PackRow, type PlayerRow, transaction } from './db.ts';
import { awayAmong, matesOf } from './groups.ts';
import { climb, isRushed, keep } from './packs.ts';
import { award, faceOf, playerById } from './players.ts';

/** Nobody wants to be asked about more people than this. Those who have already chosen come first. */
const MOST_MINDS = 20;
/** How many earlier picks there are to go on. */
const LATELY = 5;

/** Where a link leads: which five, and who sent it. */
interface Place {
  /** What guesses are filed under: the day, or the pack's id. */
  id: string;
  day: DailyRow | null;
  /** The pack that was passed on, for a round that isn't a day's. */
  pack: PackRow | null;
  from: PlayerRow | null;
}

function find(ctx: Context, id: string): Place {
  const today = rollOver(ctx);
  if (id === 'today') {
    if (!today) throw new GameError(404, 'empty', 'There’s no five today: the box is empty. Come back a little later.');
    return { id: today.day, day: today, pack: null, from: null };
  }
  const dayRow = (day: string) => {
    const row = ctx.db.get<DailyRow>('SELECT * FROM dailies WHERE day = ?', day);
    if (!row) throw new GameError(404, 'day', day > dayOf(ctx.now()) ? 'That day hasn’t come yet. Its five are still a secret.' : 'There was no five on that day.');
    return row;
  };
  if (isDay(id)) return { id, day: dayRow(id), pack: null, from: null };

  const pack = ctx.db.get<PackRow>('SELECT * FROM packs WHERE id = ? AND kept_id IS NOT NULL AND (counted = 1 OR day IS NOT NULL)', id);
  if (!pack) throw new GameError(404, 'pack', 'Those five pictures aren’t here. Part of the link may be missing.');
  const sender = playerById(ctx, pack.player_id)!;
  const from = sender.gone ? null : sender;
  if (pack.day) return { id: pack.day, day: dayRow(pack.day), pack: null, from };
  // A friend's copy leads back to the pack it was copied from.
  if (pack.origin) return find(ctx, pack.origin);
  if (loadCards(ctx, parseIds(pack.cards)).some((card) => card.state === 'pulled')) {
    throw new GameError(409, 'pulled', 'One of the pictures in that pack was pulled from play, so it’s closed.');
  }
  return { id: pack.id, day: null, pack, from };
}

/** A player's own go at a round, if they've had one. */
const playOf = (ctx: Context, place: Place, playerId: string): PackRow | undefined =>
  place.day
    ? ctx.db.get<PackRow>('SELECT * FROM packs WHERE day = ? AND player_id = ?', place.day.day, playerId)
    : ctx.db.get<PackRow>('SELECT * FROM packs WHERE player_id = ?1 AND (id = ?2 OR origin = ?2)', playerId, place.id);

const cardsOf = (ctx: Context, place: Place): CardWithFinder[] =>
  loadCards(ctx, parseIds((place.day ?? place.pack!).cards)).filter((card) => card.state !== 'pulled');

// ── Looking ─────────────────────────────────────────────────────────────────

export function round(ctx: Context, player: PlayerRow, id: string): Round {
  const place = find(ctx, id);
  const { day, pack, from } = place;
  const own = from?.id === player.id;
  let mine = playOf(ctx, place, player.id);
  if (pack && !mine) mine = copy(ctx, player, pack);
  const kept = mine?.kept_id ?? null;
  const cards = cardsOf(ctx, place);
  const notes = day ? notesOf(day) : {};
  const minds = kept === null ? [] : readings(ctx, player, place, cards);
  /** Whichever way somebody got here: by the front page, or by its date. */
  const isToday = day !== null && !day.closed && !from;
  // A round of your own with nobody to guess has nothing to wait for.
  const done = kept !== null && (mine!.guessed_at !== null || minds.length === 0);
  return {
    id: place.id,
    day: day?.day ?? null,
    number: day && numberOf(ctx, day.day),
    closesAt: day && !day.closed ? dayStart(addDays(day.day, 1)) : null,
    // The hint comes with the question. Any earlier, and it might tell people what to like.
    host: day && { ...hostOf(day), ...(kept === null && { hint: '' }) },
    from: from && !own ? faceOf(from) : null,
    cards: cards.map((card): RoundCard => ({ ...toBlind(ctx, card), alt: notes[card.id]?.alt ?? '' })),
    ready: kept === null && day ? ready(ctx, day.day, matesOf(ctx, player.id).map((mate) => mate.id)) : [],
    mine: kept,
    minds,
    answers: done ? answers(ctx, player, place, mine!, cards) : null,
    news: isToday ? news(ctx, player, place.id) : [],
    lastTime: isToday && kept === null ? lastTime(ctx, player, place.id) : null,
  };
}

/** Which of these people have kept one of a day's five already. */
const ready = (ctx: Context, day: string, ids: readonly string[]): Face[] =>
  ctx.db
    .all<PlayerRow>(
      `SELECT p.* FROM packs k JOIN players p ON p.id = k.player_id
       WHERE k.day = ? AND k.kept_id IS NOT NULL AND p.id IN (SELECT value FROM json_each(?)) ORDER BY k.played_at`, day, JSON.stringify(ids),
    )
    .map(faceOf);

/** What a player has said in a round, by who it was about. */
const guessesIn = (ctx: Context, place: Place, playerId: string): Map<string, GuessRow> =>
  new Map(ctx.db.all<GuessRow>('SELECT * FROM guesses WHERE round = ? AND player_id = ?', place.id, playerId).map((row) => [row.about, row]));

/** Everybody there is to guess in a round, with what the player said and, where that's allowed, what they kept. */
function readings(ctx: Context, player: PlayerRow, place: Place, cards: readonly CardWithFinder[]): Mind[] {
  const { db } = ctx;
  const said = guessesIn(ctx, place, player.id);
  const mates = matesOf(ctx, player.id);
  const friends = new Map<string, PlayerRow>();
  const add = (person: PlayerRow | null | undefined) => {
    if (person && !person.gone && person.id !== player.id) friends.set(person.id, person);
  };
  add(place.from);
  if (place.day) for (const mate of mates) add(mate);
  for (const about of said.keys()) if (about !== 'host' && about !== 'crowd') add(playerById(ctx, about));

  const ids = JSON.stringify([...friends.keys()]);
  const picks = new Map(
    db
      .all<{ player_id: string; kept_id: number; played_at: number }>(
        `SELECT player_id, kept_id, played_at FROM packs
         WHERE ${place.day ? 'day' : 'id'} = ? AND kept_id IS NOT NULL AND player_id IN (SELECT value FROM json_each(?))`, place.id, ids,
      )
      .map((row) => [row.player_id, row]),
  );
  // Nobody can get it right when what somebody kept is no longer on the table.
  const onTable = (kept: number | null | undefined) => cards.some((card) => card.id === kept);
  const thoughts = new Map(
    db
      .all<{ player_id: string; card_id: number }>(
        `SELECT player_id, card_id FROM guesses
         WHERE round = ? AND about = ? AND card_id IS NOT NULL AND player_id IN (SELECT value FROM json_each(?))`, place.id, player.id, ids,
      )
      .map((row) => [row.player_id, row.card_id]),
  );
  const records = recordsOf(ctx, player.id, place.id);
  const before = place.day?.day ?? dayOf(ctx.now());
  // What somebody kept on other days is for their own groups. A link they posted is about one round only.
  const lately = picksBefore(ctx, before, JSON.stringify(mates.map((mate) => mate.id)));

  const answer = (about: string, kept: number | null): Pick<Mind, 'guess' | 'kept' | 'news' | 'right' | 'of'> => {
    const guess = said.get(about);
    return {
      guess: guess ? (guess.card_id ?? 'pass') : null,
      kept: guess ? kept : null,
      news: guess !== undefined && kept !== null && !guess.told,
      ...(records.get(about) ?? { right: 0, of: 0 }),
    };
  };
  // Whoever hasn't played a day that is over may never do so, and neither may somebody who has stayed away for days.
  const away = awayAmong(ctx, mates);
  const expected = (friend: PlayerRow) => place.day && !place.day.closed && !away.has(friend.id);
  const everybody = [...friends.values()]
    .filter((friend) => said.has(friend.id) || (picks.has(friend.id) ? onTable(picks.get(friend.id)!.kept_id) : expected(friend)))
    .map((friend): Mind => ({
      ...faceOf(friend),
      kind: 'friend',
      chosen: picks.has(friend.id),
      ...answer(friend.id, picks.get(friend.id)?.kept_id ?? null),
      lately: lately.get(friend.id) ?? [],
      ofYou: thoughts.get(friend.id) ?? null,
    }))
    .sort((a, b) =>
      Number(b.id === place.from?.id) - Number(a.id === place.from?.id) || Number(b.chosen) - Number(a.chosen) ||
      (picks.get(a.id)?.played_at ?? 0) - (picks.get(b.id)?.played_at ?? 0) || a.name.localeCompare(b.name));
  // Those who have been guessed stay, whoever else turns up.
  let room = MOST_MINDS - everybody.filter((mind) => mind.guess !== null).length;
  const people = everybody.filter((mind) => mind.guess !== null || room-- > 0);
  if (!place.day) return people;

  // Whoever sent the link comes first, then the host, then everybody else.
  const sender = people[0]?.id === place.from?.id ? people.splice(0, 1) : [];
  const host = hostOf(place.day);
  // A completed guess still belongs to the question that player answered.
  const previous = said.get('host')?.previous_pick;
  const about = host.kind === 'crowd' && !previous ? 'crowd' : 'host';
  const truth = about === 'host' ? previous ?? place.day.kept_id : place.day.winner_id;
  // A day that ended without a favourite has none to guess.
  if (!said.has(about) && (place.day.closed || about === 'host') && !onTable(truth)) return [...sender, ...people];
  const leading: Mind = {
    id: about,
    name: host.name,
    colour: 0,
    kind: about,
    chosen: truth !== null,
    ...answer(about, truth),
    lately: earlierDays(ctx, before, host.kind),
    ofYou: null,
  };
  return [...sender, leading, ...people];
}

/**
 * How often a player has been right about each person, in all their other rounds. What people kept gets
 * around once a day is over, so a guess made after that is for fun.
 */
function recordsOf(ctx: Context, playerId: string, except: string): Map<string, { right: number; of: number }> {
  const rows = ctx.db.all<{ about: string; right: number; of: number }>(
    `SELECT g.about, SUM(g.card_id = k.kept_id) AS right, COUNT(*) AS of
     FROM guesses g JOIN packs k ON k.player_id = g.about AND (k.day = g.round OR k.id = g.round)
     WHERE g.player_id = ?1 AND g.card_id IS NOT NULL AND g.round != ?2 AND k.kept_id IS NOT NULL AND (k.day IS NULL OR ${ON_THE_DAY('g.at', 'g.round')}) GROUP BY g.about
     UNION ALL
     SELECT g.about, SUM(g.card_id = CASE g.about WHEN 'host' THEN coalesce(g.previous_pick, d.kept_id) ELSE d.winner_id END), COUNT(*)
     FROM guesses g JOIN dailies d ON d.day = g.round AND CASE g.about WHEN 'host' THEN coalesce(g.previous_pick, d.kept_id) ELSE d.winner_id END IS NOT NULL
     WHERE g.player_id = ?1 AND g.about IN ('host', 'crowd') AND g.card_id IS NOT NULL AND g.round != ?2 AND ${ON_THE_DAY('g.at', 'g.round')} GROUP BY g.about`,
    playerId, except,
  );
  return new Map(rows.map(({ about, right, of }) => [about, { right, of }]));
}

type Lately = Mind['lately'];

/** The last few things each of these people kept on days before this one. */
function picksBefore(ctx: Context, day: string, ids: string): Map<string, Lately> {
  const rows = ctx.db.all<{ player_id: string; day: string; kept_id: number }>(
    `SELECT player_id, day, kept_id FROM (
       SELECT player_id, day, kept_id, ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY day DESC) AS place FROM packs
       WHERE player_id IN (SELECT value FROM json_each(?)) AND day < ? AND kept_id IS NOT NULL)
     WHERE place <= ${LATELY} ORDER BY day DESC`, ids, day,
  );
  const shown = withKinds(ctx, rows.map((row) => ({ day: row.day, card: row.kept_id })));
  const lately = new Map<string, Lately>();
  rows.forEach((row, index) => {
    const pick = shown[index];
    if (pick) lately.set(row.player_id, [...(lately.get(row.player_id) ?? []), pick]);
  });
  return lately;
}

/** What the house kept on other days of its own, or which pictures were everyone's favourites. A guest is new here. */
function earlierDays(ctx: Context, day: string, kind: 'guest' | 'house' | 'crowd'): Lately {
  if (kind === 'guest') return [];
  const rows = kind === 'house'
    ? ctx.db.all<{ day: string; card: number }>(
        `SELECT day, kept_id AS card FROM dailies WHERE day < ? AND json_extract(host, '$.kind') = 'house' ORDER BY day DESC LIMIT ${LATELY}`, day,
      )
    : ctx.db.all<{ day: string; card: number }>(
        `SELECT day, winner_id AS card FROM dailies WHERE day < ? AND winner_id IS NOT NULL ORDER BY day DESC LIMIT ${LATELY}`, day,
      );
  return withKinds(ctx, rows).filter((pick) => pick !== null);
}

/** Cards that were in some day's five, with the kind each was picked for. Null for one that isn't fit to be seen any more. */
function withKinds(ctx: Context, picks: readonly { day: string; card: number }[]): (Lately[number] | null)[] {
  const cards = new Map(loadCards(ctx, picks.map((pick) => pick.card)).map((card) => [card.id, card]));
  const notes = new Map(
    ctx.db
      .all<DailyRow>('SELECT * FROM dailies WHERE day IN (SELECT value FROM json_each(?))', JSON.stringify(picks.map((pick) => pick.day)))
      .map((row) => [row.day, notesOf(row)]),
  );
  return picks.map(({ day, card: id }) => {
    const card = cards.get(id);
    return card && card.state !== 'pulled' ? { card: toBlind(ctx, card), kind: notes.get(day)?.[id]?.kind ?? null } : null;
  });
}

function answers(ctx: Context, player: PlayerRow, place: Place, mine: PackRow, cards: readonly CardWithFinder[]): Answers {
  const { db } = ctx;
  const notes = place.day ? notesOf(place.day) : {};
  const mates = matesOf(ctx, player.id).map((mate) => mate.id);
  const said = guessesIn(ctx, place, player.id);
  // Somebody turns up, and one of the totals goes up by one: that would be as good as telling. So whoever there is to guess only joins in once they've been guessed.
  const askable = [...(place.day ? mates : []), ...(place.from && place.from.id !== player.id ? [place.from.id] : [])];
  const untold = place.day?.closed ? [] : askable.filter((id) => !said.has(id));
  const { plays, keeps } = place.day ? tally(ctx, place.day.day, cards, untold) : votes(ctx, place.pack!, untold);
  const thought = db.all<{ card: number; times: number }>(
    `SELECT card_id AS card, COUNT(*) AS times FROM guesses WHERE round = ? AND about = ? AND card_id IS NOT NULL
     GROUP BY card_id ORDER BY times DESC`, place.id, player.id,
  );
  const previous = said.get('host')?.previous_pick;
  const truth = place.day && (previous ?? place.day.kept_id ?? place.day.winner_id);
  return {
    closed: place.day?.closed === 1,
    plays,
    leader: truth && cards.some((card) => card.id === truth)
      ? db.get<{ of: number; right: number }>(
          `SELECT COUNT(*) AS of, COALESCE(SUM(card_id = ?), 0) AS right FROM guesses WHERE round = ? AND about = ? AND card_id IS NOT NULL`,
          truth, place.id, !previous && hostOf(place.day!).kind === 'crowd' ? 'crowd' : 'host',
        )!
      : null,
    winner: place.day?.winner_id ?? null,
    cards: cards.map((card) => ({
      card: toCard(ctx, card),
      kind: notes[card.id]?.kind ?? (card.suit as Reaction | null),
      story: notes[card.id]?.story ?? '',
      source: notes[card.id]?.source ?? null,
      keeps: keeps.get(card.id) ?? 0,
      share: plays === 0 ? 0 : (keeps.get(card.id) ?? 0) / plays,
    })),
    readers: {
      of: thought.reduce((sum, row) => sum + row.times, 0),
      right: thought.find((row) => row.card === mine.kept_id)?.times ?? 0,
      said: thought,
    },
    others: place.pack ? openers(ctx, place.pack, mates.filter((id) => id !== place.from?.id)) : [],
    link: mine.id,
  };
}

/** Which of these people opened a pack that was passed on, and what they kept. */
const openers = (ctx: Context, pack: PackRow, ids: readonly string[]): (Face & { kept: number })[] =>
  ctx.db
    .all<PlayerRow & { kept_id: number }>(
      `SELECT p.*, k.kept_id FROM packs k JOIN players p ON p.id = k.player_id
       WHERE k.origin = ? AND k.kept_id IS NOT NULL AND p.id IN (SELECT value FROM json_each(?)) ORDER BY k.played_at`, pack.id, JSON.stringify(ids),
    )
    .map((row) => ({ ...faceOf(row), kept: row.kept_id }));

function votes(ctx: Context, pack: PackRow, without: readonly string[]): { plays: number; keeps: Map<number, number> } {
  const rows = ctx.db.all<{ kept_id: number; keeps: number }>(
    `SELECT kept_id, COUNT(*) AS keeps FROM packs
     WHERE (id = ?1 OR origin = ?1) AND kept_id IS NOT NULL AND player_id NOT IN (SELECT value FROM json_each(?2)) GROUP BY kept_id`, pack.id, JSON.stringify(without),
  );
  return { plays: rows.reduce((sum, row) => sum + row.keeps, 0), keeps: new Map(rows.map((row) => [row.kept_id, row.keeps])) };
}

// ── Keeping one ─────────────────────────────────────────────────────────────

export interface Keep {
  card: number;
  /** How long the player looked, as their browser tells it. */
  ms: number;
  /** The five as they saw them, in case one was replaced in the meantime. */
  cards?: readonly number[];
}

export function keepOne(ctx: Context, player: PlayerRow, id: string, { card: chosen, ms, cards }: Keep): Round {
  return transaction(ctx.db, () => {
    const place = find(ctx, id);
    const mine = playOf(ctx, place, player.id);
    if (mine?.kept_id) {
      // The same again means that the answer to the first one got lost on its way.
      if (mine.kept_id === chosen) return round(ctx, player, id);
      throw new GameError(409, 'played', 'You’ve already kept one of these.');
    }
    const five = cardsOf(ctx, place);
    if (cards && cards.join() !== five.map((card) => card.id).join()) {
      throw five.some((card) => cards.includes(card.id))
        ? new GameError(409, 'changed', 'One of those pictures was just pulled from play, so the five have changed. Have another look.')
        : new GameError(409, 'changed', 'A new day began while you were looking. Here are its five.');
    }
    const card = five.find((entry) => entry.id === chosen);
    if (!card) throw new GameError(400, 'card', 'That isn’t one of the five.');
    if (place.day) keepFromDay(ctx, player, place.day, card, ms);
    else keepFromPack(ctx, player, place.pack!, mine, card, ms);
    return round(ctx, playerById(ctx, player.id)!, id);
  });
}

function keepFromDay(ctx: Context, player: PlayerRow, row: DailyRow, card: CardWithFinder, ms: number): void {
  const { db } = ctx;
  const now = ctx.now();
  db.run(
    `INSERT INTO packs (id, player_id, day, theme, tier, cards, dealt_at, played_at, kept_id, ms, counted) VALUES (?, ?, ?, 'wild', ?, ?, ?, ?, ?, ?, ?)`,
    randomId(16), player.id, row.day, TIER.legendary, row.cards, now, now, card.id, ms, ms < MIN_LOOK_MS ? 0 : 1,
  );
  for (const id of parseIds(row.cards)) db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, id);
  // A basis of Mythic means that winning the day pays its flat bonus, and not the climb as well.
  // A day that is over can still be played, for the fun of it and for whoever sent the link. It counts for nothing else.
  keep(ctx, player, card, null, TIER.mythic, row.day, row.closed ? 0 : KEEP_POINTS);
  if (row.closed) return;
  const streak = player.last_daily === addDays(row.day, -1) ? player.streak + 1 : 1;
  db.run('UPDATE players SET last_daily = ?, streak = ? WHERE id = ?', row.day, streak, player.id);
}

/** A friend's copy of a pack, made when they first look at it, so that we know how long they looked. */
function copy(ctx: Context, player: PlayerRow, pack: PackRow): PackRow {
  const id = randomId(16);
  ctx.db.run(
    `INSERT INTO packs (id, player_id, origin, theme, tier, cards, control_id, dealt_at, held_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id, player.id, pack.id, pack.theme, pack.tier, pack.cards, pack.control_id, ctx.now(), ctx.now(),
  );
  return ctx.db.get<PackRow>('SELECT * FROM packs WHERE id = ?', id)!;
}

/**
 * Friends aren't strangers, so a card you both keep doesn't climb for it. A card they passed over and
 * you kept is another matter: that is as good a start as any fresh card gets.
 */
function keepFromPack(ctx: Context, player: PlayerRow, pack: PackRow, mine: PackRow | undefined, card: CardWithFinder, ms: number): void {
  const { db } = ctx;
  if (!mine) throw new GameError(409, 'gone', 'Open the pack first.');
  const now = ctx.now();
  const rushed = isRushed(ctx, player, mine);
  // Not in somebody else's hands at this very moment.
  const free = card.state === 'out' || (card.state === 'pool' && card.held_by === null);
  const found = !rushed && card.id !== pack.control_id && card.id !== pack.kept_id && card.tier === TIER.common && free;
  if (found) climb(ctx, card, TIER.uncommon, player.id, null);
  // Further up the ladder a friend can only buy a card one more try.
  else if (!rushed) db.run(`UPDATE cards SET state = 'pool', mulligans = 1 WHERE id = ? AND state = 'out' AND mulligans = 0`, card.id);
  for (const id of parseIds(pack.cards)) db.run('INSERT OR IGNORE INTO seen (player_id, card_id) VALUES (?, ?)', player.id, id);
  db.run(
    'UPDATE packs SET played_at = ?, kept_id = ?, ms = ?, counted = ?, outcome = ? WHERE id = ?',
    now, card.id, ms, rushed ? 0 : 1, rushed ? 'rushed' : found ? 'found' : 'kept', mine.id,
  );
  db.run('UPDATE players SET packs = packs + ?, last_played = ? WHERE id = ?', rushed ? 0 : 1, now, player.id);
  if (rushed) return;
  keep(ctx, player, card, null, found ? TIER.uncommon : card.tier, null);
  award(ctx, pack.player_id, 'friend', card.id, 0, 0, false, { by: player.id, pack: pack.id });
}

// ── Guessing ────────────────────────────────────────────────────────────────

/** Say what others kept. A guess can't be taken back, because the answer comes with it. */
export function guess(ctx: Context, player: PlayerRow, id: string, guesses: readonly (readonly [about: string, card: number | null])[]): Round {
  return transaction(ctx.db, () => {
    const place = find(ctx, id);
    const mine = playOf(ctx, place, player.id);
    if (!mine?.kept_id) throw new GameError(409, 'first', 'Keep one yourself first. Then you get to guess.');
    const cards = cardsOf(ctx, place);
    // One may have been replaced since. The page they're guessing on shows the five from before or after that.
    const known = new Set([...parseIds(mine.cards), ...cards.map((card) => card.id)]);
    const asked = new Set(readings(ctx, player, place, cards).filter((mind) => mind.guess === null).map((mind) => mind.id));
    for (const [about, card] of guesses) {
      if (card !== null && !known.has(card)) throw new GameError(400, 'card', 'That isn’t one of the five.');
      if (!asked.has(about)) continue;
      ctx.db.run('INSERT OR IGNORE INTO guesses (round, player_id, about, card_id, at) VALUES (?, ?, ?, ?, ?)', place.id, player.id, about, card, ctx.now());
    }
    ctx.db.run('UPDATE packs SET guessed_at = COALESCE(guessed_at, ?) WHERE id = ?', ctx.now(), mine.id);
    return round(ctx, player, id);
  });
}

/** What came of guesses in other rounds since the player last looked: people who played later, days that ended. */
function news(ctx: Context, player: PlayerRow, except: string): News[] {
  const rows = ctx.db.all<GuessRow & { kept: number }>(
    `SELECT n.* FROM (
       SELECT g.*, CASE g.about WHEN 'host' THEN coalesce(g.previous_pick, d.kept_id) WHEN 'crowd' THEN d.winner_id ELSE k.kept_id END AS kept
       FROM guesses g LEFT JOIN dailies d ON d.day = g.round LEFT JOIN packs k ON k.player_id = g.about AND (k.day = g.round OR k.id = g.round)
       WHERE g.player_id = ? AND g.round != ? AND g.told = 0 AND g.card_id IS NOT NULL) n
     JOIN cards a ON a.id = n.card_id AND a.state != 'pulled' JOIN cards b ON b.id = n.kept AND b.state != 'pulled'
     ORDER BY n.round DESC, n.id LIMIT 12`, player.id, except,
  );
  const cards = new Map(
    loadCards(ctx, rows.flatMap((row) => [row.card_id!, row.kept])).map((card): [number, BlindCard] => [card.id, toBlind(ctx, card)]),
  );
  return rows.flatMap((row): News[] => {
    const [said, kept] = [cards.get(row.card_id!), cards.get(row.kept)];
    const friend = playerById(ctx, row.about);
    if (!said || !kept || friend?.gone) return [];
    return [{
      round: row.round,
      number: isDay(row.round) ? numberOf(ctx, row.round) : null,
      who: friend ? faceOf(friend) : { id: row.about, name: '', colour: 0 },
      guess: said,
      kept,
    }];
  });
}

/** How many people had a guess at a player on the last day they played, friends and strangers alike. */
function lastTime(ctx: Context, player: PlayerRow, today: string): Round['lastTime'] {
  return ctx.db.get<{ day: string; of: number; right: number }>(
    `SELECT k.day, COUNT(*) AS of, SUM(g.card_id = k.kept_id) AS right
     FROM packs k JOIN guesses g ON g.round = k.day AND g.about = k.player_id AND g.card_id IS NOT NULL
     WHERE k.player_id = ?1 AND k.day = (SELECT MAX(day) FROM packs WHERE player_id = ?1 AND day < ?2 AND kept_id IS NOT NULL)
     GROUP BY k.day`, player.id, today,
  ) ?? null;
}

/** They've seen how these guesses turned out: which round, and who it was about. */
export function told(ctx: Context, player: PlayerRow, seen: readonly (readonly [round: string, about: string])[]): void {
  transaction(ctx.db, () => {
    for (const [id, about] of seen) ctx.db.run('UPDATE guesses SET told = 1 WHERE round = ? AND player_id = ? AND about = ?', id, player.id, about);
  });
}

// ── Looking back ────────────────────────────────────────────────────────────

/** Days that are over, for playing after all or for another look. */
export function pastDays(ctx: Context, player: PlayerRow, before: string | null, limit = 14): PastDay[] {
  rollOver(ctx);
  const rows = ctx.db.all<DailyRow & { mine: number | null }>(
    `SELECT d.*, k.kept_id AS mine FROM dailies d LEFT JOIN packs k ON k.day = d.day AND k.player_id = ?
     WHERE d.closed = 1 AND d.day < ? ORDER BY d.day DESC LIMIT ?`, player.id, before ?? '9999', limit,
  );
  return rows.map((row) => ({
    day: row.day,
    number: numberOf(ctx, row.day),
    host: { ...hostOf(row), hint: '' },
    cards: cardsOf(ctx, { id: row.day, day: row, pack: null, from: null }).map((card) => toBlind(ctx, card)),
    mine: row.mine,
  }));
}

/** The pictures behind a link, for its preview, and who sent it. Null when it leads nowhere. */
export function peek(ctx: Context, id: string): { cards: CardWithFinder[]; day: DailyRow | null; from: PlayerRow | null } | null {
  try {
    const place = find(ctx, id);
    return { cards: cardsOf(ctx, place), day: place.day, from: place.from };
  } catch (error) {
    if (error instanceof GameError) return null;
    throw error;
  }
}

/** Is this card in a round the player has already seen the end of? */
export const hasFinished = (ctx: Context, player: PlayerRow, cardId: number): boolean =>
  ctx.db.get(
    `SELECT 1 FROM packs, json_each(packs.cards) c WHERE player_id = ? AND guessed_at IS NOT NULL AND c.value = ? LIMIT 1`, player.id, cardId,
  ) !== undefined;
