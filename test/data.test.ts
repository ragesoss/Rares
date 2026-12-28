import { expect, it } from 'vitest';
import commonsUpgrade from '../src/server/commons-upgrade.json' with { type: 'json' };
import type { NewCard } from '../src/server/commons.ts';
import { rollOver } from '../src/server/daily.ts';
import { migrate } from '../src/server/db.ts';
import { book, hostDesk, loadHouse } from '../src/server/hosts.ts';
import { guess } from '../src/server/rounds.ts';
import { loadPictures, readLines } from '../src/server/site.ts';
import { DAY, card, createWorld, houseDay, join, keepCard, look } from './helpers.ts';

const starter = readLines<NewCard>('starter.ndjson');

it.each(['starter.ndjson', 'preview.ndjson'])('%s contains Commons cards without editorial notes', (file) => {
  const cards = readLines<NewCard>(file);
  expect(cards.length).toBeGreaterThan(5);
  expect(new Set(cards.map((entry) => entry.id)).size).toBe(cards.length);
  for (const entry of cards) {
    expect(entry.title).toMatch(/^File:/);
    expect(entry.author && entry.license).toBeTruthy();
    expect(entry.launch).toBeFalsy();
    for (const key of ['hint', 'story', 'alt', 'source', 'suit', 'appeal']) expect(entry).not.toHaveProperty(key);
  }
});

it('opens on a community vote and reveals only the original Commons fields', async () => {
  const world = createWorld();
  loadPictures(world);
  const player = await join(world);
  const today = look(world, player);
  expect(today.host).toMatchObject({ kind: 'crowd', hint: '' });
  expect(today.cards).toHaveLength(5);
  expect(today.cards.every((entry) => !entry.alt)).toBe(true);
  const chosen = today.cards[0]!.id;
  keepCard(world, player, chosen);
  const result = guess(world, player, 'today', [['crowd', chosen]]);
  expect(result.answers!.cards).toHaveLength(5);
  for (const { card, story, source } of result.answers!.cards) {
    const file = starter.find((entry) => entry.id === card.id)!;
    expect(card).toMatchObject({ name: file.name, description: file.description, title: file.title });
    expect(story).toBe('');
    expect(source).toBeNull();
  }
  world.advance(DAY);
  loadPictures(world);
  expect(look(world, player).host?.kind).toBe('crowd');
  expect(world.db.all('SELECT * FROM fives')).toEqual([]);
});

it('retires bundled writing on upgrade while preserving past guesses, guests and operator replacements', async () => {
  const world = createWorld();
  const { db } = world;
  const ids = commonsUpgrade[0]!.map(({ id }) => id);
  const bundled = houseDay(1, ids[1]);
  bundled.cards.forEach((entry, index) => { entry.id = ids[index]!; });
  const other = commonsUpgrade[1]!.map(({ id }) => id);
  const waiting = houseDay(2, other[0]);
  waiting.cards.forEach((entry, index) => { entry.id = other[index]!; });
  loadHouse(world, [bundled, waiting, houseDay(3)]);
  const day = rollOver(world)!.day;
  const token = book(world, '2026-06-03', 'Sam');
  const first = await join(world);
  keepCard(world, first, ids[0]!);
  guess(world, first, 'today', [['host', ids[1]!]]);

  // Reopen the game at the last schema version that shipped with the bundled days.
  db.exec('ALTER TABLE guesses DROP COLUMN previous_pick; PRAGMA user_version = 5');
  migrate(db);
  loadPictures(world);
  expect(db.get('SELECT host, kept_id, notes FROM dailies WHERE day = ?', day)).toEqual({ host: null, kept_id: null, notes: '{}' });
  expect(db.all('SELECT house FROM fives WHERE house IS NOT NULL')).toEqual([{ house: 3 }]);
  expect(hostDesk(world, token).name).toBe('Sam');
  expect(card(world, 301).name).toBe('Picture 301');
  for (const file of commonsUpgrade.slice(0, 2).flat()) {
    expect(card(world, file.id)).toMatchObject({ ...file, launch: 0 });
  }
  const result = look(world, first);
  expect(result.mine).toBe(ids[0]);
  expect(result.minds).toMatchObject([{ id: 'host', kept: ids[1], guess: ids[1] }]);
  expect(result.answers!.cards.every(({ story, source }) => !story && !source)).toBe(true);
  const next = await join(world);
  expect(look(world, next).cards.every(({ alt }) => !alt)).toBe(true);
  expect(keepCard(world, next, ids[0]!).minds).toMatchObject([{ id: 'crowd', kept: null }]);
  world.advance(DAY);
  expect(look(world, first, day).minds[0]!.kept).toBe(ids[1]);
});
