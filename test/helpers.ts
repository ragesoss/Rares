import type { NewCard } from '../src/server/commons.ts';
import type { Context } from '../src/server/context.ts';
import { seeded } from '../src/server/crowd.ts';
import { openDatabase } from '../src/server/db-node.ts';
import type { CardRow, PackRow, PlayerRow } from '../src/server/db.ts';
import { type HouseFive, loadHouse } from '../src/server/hosts.ts';
import { introduce, joinGroup, makeGroup } from '../src/server/groups.ts';
import { playPack } from '../src/server/packs.ts';
import { playerById, register } from '../src/server/players.ts';
import { keepOne, round } from '../src/server/rounds.ts';
import { addCards } from '../src/server/cards.ts';
import type { Choice, Reaction } from '../src/shared/rules.ts';
import type { Round } from '../src/shared/types.ts';
import { THEMES, type ThemeId } from '../src/shared/themes.ts';

export interface World extends Context {
  clock: number;
  advance(ms: number): void;
}

export function createWorld(seed = 1): World {
  const world: World = {
    db: openDatabase(':memory:'),
    clock: Date.parse('2026-06-01T12:00:00Z'),
    now: () => world.clock,
    advance: (ms) => void (world.clock += ms),
    random: seeded(seed),
    demo: false,
  };
  return world;
}

export function makeCard(id: number, extra: Partial<NewCard> = {}): NewCard {
  return {
    id, title: `File:Picture ${id}.jpg`, name: `Picture ${id}`, description: `About picture ${id}`, author: `Person ${id}`,
    license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0', made: '1 May 1911',
    original: `https://upload.wikimedia.org/wikipedia/commons/a/ab/Picture_${id}.jpg`,
    thumb: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Picture_${id}.jpg/{w}px-Picture_${id}.jpg`,
    width: 3000, height: 2000, theme: 'wild', vein: `Vein ${id % 7}`, categories: ['Things'], used: 0, usedOn: [], badge: null,
    uploadedAt: '2015-01-01T00:00:00Z', ...extra,
  };
}

/** Fill every theme with `each` ordinary cards. */
export function stockWorld(world: World, each = 60, controls = 0): void {
  let id = 1;
  addCards(world, THEMES.flatMap((theme) => Array.from({ length: each }, () => makeCard(id++, { theme: theme.id }))));
  addCards(world, Array.from({ length: controls }, () => makeCard(id++, { badge: 'featured' })));
}

export const join = async (world: World): Promise<PlayerRow> => (await register(world)).player;
export const card = (world: World, id: number): CardRow => world.db.get<CardRow>('SELECT * FROM cards WHERE id = ?', id)!;
export const reload = (world: World, player: PlayerRow): PlayerRow => playerById(world, player.id)!;

/** Put specific cards in front of a player, the way the dealer would. */
export function dealExactly(
  world: World, player: PlayerRow, cards: number[], options: { control?: number; theme?: ThemeId } = {},
): PackRow {
  const id = `test-${world.random().toString(36).slice(2)}`;
  const tier = card(world, cards.find((entry) => entry !== options.control)!).tier;
  world.db.run(
    'INSERT INTO packs (id, player_id, theme, tier, cards, control_id, dealt_at, held_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, player.id, options.theme ?? 'wild', tier, JSON.stringify(cards), options.control ?? null, world.now(), world.now(),
  );
  world.db.run(`UPDATE cards SET held_by = ? WHERE state = 'pool' AND id IN (SELECT value FROM json_each(?))`, id, JSON.stringify(cards));
  return world.db.get<PackRow>('SELECT * FROM packs WHERE id = ?', id)!;
}

/** Choices that end with the given card on top. */
export function choicesFor(cards: number[], winner: number): Choice[] {
  const target = cards.indexOf(winner);
  return cards.slice(1).map((_, index): Choice => (index + 1 <= target ? 1 : 0));
}

export function playFor(
  world: World, player: PlayerRow, cards: number[], winner: number,
  options: { reaction?: Reaction | null; control?: number; hurry?: boolean } = {},
) {
  const pack = dealExactly(world, player, cards, options);
  world.advance(options.hurry ? 500 : 20_000);
  return playPack(world, reload(world, player), pack.id, {
    choices: choicesFor(cards, winner),
    ms: [900, 900, 900, 900],
    reaction: options.reaction === undefined ? 'strange' : options.reaction,
  });
}

export const DAY = 86_400_000;
const KINDS: Reaction[] = ['beautiful', 'strange', 'funny', 'moving', 'fascinating'];

/** A day from the house: cards 100 × number + 1 to 5, one of each kind. It keeps the second, unless told otherwise. */
export function houseDay(number: number, kept = number * 100 + 2): HouseFive {
  return {
    number,
    hint: `Hint ${number}`,
    kept,
    cards: KINDS.map((kind, index) => ({
      ...makeCard(number * 100 + index + 1, { theme: 'paper' }), kind, story: `Story ${number * 100 + index + 1}`, alt: `Alt ${number * 100 + index + 1}`,
      source: `https://www.example.org/${number * 100 + index + 1}`,
    })),
  };
}

/** A world where the house has this many days ready. */
export function hostedWorld(days = 3): World {
  const world = createWorld();
  // Out of the way of the ids that house days use.
  addCards(world, Array.from({ length: 40 }, (_, index) => makeCard(9001 + index, { theme: 'sky' })));
  loadHouse(world, Array.from({ length: days }, (_, index) => houseDay(index + 1)));
  return world;
}

/** Keep one of Today's five, or of the round behind a link. */
export const keepCard = (world: World, player: PlayerRow, card: number, id = 'today', ms = 9_000): Round =>
  keepOne(world, reload(world, player), id, { card, ms });

export const look = (world: World, player: PlayerRow, id = 'today'): Round => round(world, reload(world, player), id);

/** People in a group together, by nickname. The first one made it. */
export async function friends(world: World, ...names: string[]): Promise<{ code: string; people: PlayerRow[] }> {
  const people: PlayerRow[] = [];
  let code = '';
  for (const name of names) {
    const player = await join(world);
    introduce(world, player, name);
    if (code) joinGroup(world, reload(world, player), code);
    else code = makeGroup(world, reload(world, player), 'The Kettles');
    world.advance(1_000);
    people.push(reload(world, player));
  }
  return { code, people };
}
