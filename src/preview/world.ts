/**
 * A small world that never runs out, for the demo and for the copy of the game that runs in a browser
 * tab: a fixed box of pictures and simulated players. The rules are the real ones; only the supply of
 * pictures is faked.
 */
import type { NewCard } from '../server/commons.ts';
import { type Context, shuffled } from '../server/context.ts';
import type { CrowdOptions, createCrowd } from '../server/crowd.ts';
import { type Db, type SqlValue, transaction } from '../server/db.ts';
import { pull } from '../server/gallery.ts';
import { PACK_SIZE, REACTIONS, type Reaction, TIER, addDays, dayOf, dayStart, isDay } from '../shared/rules.ts';
import type { createFriends } from './friends.ts';
import { THEMES } from '../shared/themes.ts';

/** A card with a guess at how much people will like it, for the simulated ones to go by. */
export interface PreviewCard extends NewCard {
  appeal: number;
  suit: Reaction | null;
}

export const CROWD_SIZE = 36;
const DAY = 86_400_000;
type Crowd = ReturnType<typeof createCrowd>;
type Friends = ReturnType<typeof createFriends>;

export function tastes(cards: readonly Pick<PreviewCard, 'id' | 'appeal' | 'suit'>[]): CrowdOptions {
  const known = new Map(cards.map((card) => [card.id, card]));
  return {
    noise: 0.7,
    appeal: (id) => known.get(id)?.appeal ?? 0,
    reaction: (id, random) => {
      const suit = known.get(id)?.suit;
      return suit && random() < 0.7 ? suit : REACTIONS[Math.floor(random() * REACTIONS.length)]!.id;
    },
  };
}

/** Cards kept ready for the visitor in every theme: a pack's worth and a spare. */
const READY = PACK_SIZE + 1;
/** In this many themes, a pack's worth of cards others have already kept. A small box would hardly ever have five by itself. */
const CLIMBING = 6;
/** Pictures from this many of the last packs visitors opened don't come back yet. */
const RECENT = 4;

/** Pictures that have had their run return as if nobody had ever seen them. What a visitor keeps is theirs for good. */
export function goRound(ctx: Context, crowd: Crowd): void {
  const { db, random } = ctx;
  // Whoever is playing right now. A demo can have more than one visitor.
  const visitor = db.get<{ id: string }>('SELECT id FROM players WHERE simulated = 0 AND gone = 0 ORDER BY last_played DESC, created_at DESC LIMIT 1')?.id ?? '';
  const ready = (theme: string, tier: number) =>
    db.get<{ cards: number }>(
      `SELECT COUNT(*) AS cards FROM cards c WHERE c.state = 'pool' AND c.held_by IS NULL AND c.launch = 0 AND c.theme = ? AND c.tier = ?
       AND NOT EXISTS (SELECT 1 FROM seen s WHERE s.player_id = ? AND s.card_id = c.id)`, theme, tier, visitor,
    )!.cards;
  /** Take cards back out of circulation: first those no visitor has met, then the ones they met longest ago. */
  const renew = (theme: string, count: number): number[] => {
    const cards = db.all<{ id: number }>(
      `WITH visitors AS (SELECT id FROM players WHERE simulated = 0),
       met AS (
         SELECT card.value AS id, MIN(p.ago) AS ago FROM (
           SELECT cards, ROW_NUMBER() OVER (ORDER BY played_at DESC) AS ago FROM packs WHERE player_id IN visitors AND played_at IS NOT NULL
         ) p, json_each(p.cards) card GROUP BY card.value)
       SELECT c.id FROM cards c LEFT JOIN met ON met.id = c.id
       WHERE c.theme = ?1 AND c.held_by IS NULL AND (c.state = 'out' OR (c.state = 'pool' AND (c.tier > 0 OR met.id IS NOT NULL)))
         AND COALESCE(met.ago, 1000) > ?2 AND c.id NOT IN (SELECT card_id FROM keeps WHERE player_id IN visitors)
       ORDER BY c.state = 'pool' AND met.id IS NULL, met.ago IS NOT NULL, met.ago DESC, c.tier, (c.id * ?3) % 1009 LIMIT ?4`,
      theme, RECENT, 1 + Math.floor(random() * 1_000), count,
    ).map((row) => row.id);
    for (const card of cards) forget(db, card);
    return cards;
  };

  transaction(db, () => {
    const themes = shuffled(THEMES.map((theme) => theme.id), random);
    const climbing = themes.filter((theme) => [TIER.uncommon, TIER.rare, TIER.epic].some((tier) => ready(theme, tier) >= PACK_SIZE));
    for (const theme of themes.filter((id) => !climbing.includes(id)).slice(0, Math.max(0, CLIMBING - climbing.length))) {
      const tier = random() < 0.65 ? TIER.uncommon : random() < 0.95 ? TIER.rare : TIER.epic;
      for (const card of renew(theme, READY - ready(theme, tier))) crowd.raise(card, tier);
    }
    for (const theme of themes) {
      const missing = READY - ready(theme, TIER.common);
      if (missing > 0) renew(theme, missing);
    }
  });
}

/** Make a card what it was before anybody saw it. */
function forget(db: Db, card: number): void {
  for (const table of ['keeps', 'climbs', 'seen']) db.run(`DELETE FROM ${table} WHERE card_id = ?`, card);
  db.run(
    `UPDATE cards SET state = CASE badge WHEN 'featured' THEN 'control' ELSE 'pool' END, tier = 0, tier_at = NULL, finder_id = NULL,
     suit = NULL, upsets = 0, mulligans = 0, launch = 0, held_by = NULL WHERE id = ?`, card,
  );
}

/** Other people open packs. */
export function passTime(ctx: Context, crowd: Crowd, packs: number): void {
  for (let i = 0; i < packs; i++) {
    crowd.playOne();
    goRound(ctx, crowd);
  }
}

/** Some days of play leading up to now, so there are winners, finders and rarities to look at. */
export function liveThrough(ctx: Context, crowd: Crowd, { days, packs }: { days: number; packs: number }, setClock: (time: number | null) => void): void {
  const today = dayStart(dayOf(Date.now()));
  for (let day = days; day > 0; day--) {
    const start = today - day * DAY;
    setClock(start);
    crowd.playToday(0.7);
    for (let pack = 0; pack < packs; pack++) {
      setClock(start + (pack * DAY) / 2 / packs);
      passTime(ctx, crowd, 1);
    }
  }
  setClock(null);
  crowd.playToday(0.4);
}

/** Live through the days this copy was closed, the last few of them at least. */
export function catchUp(ctx: Context, crowd: Crowd, friends: Friends, since: number, setClock: (time: number | null) => void): void {
  const now = Date.now();
  const today = dayOf(now);
  const earliest = addDays(today, -3);
  for (let day = dayOf(since) > earliest ? dayOf(since) : earliest; day < today; day = addDays(day, 1)) {
    setClock(Math.max(since, dayStart(day) + 20 * 3_600_000));
    crowd.playToday(0.5);
    friends.visit();
    passTime(ctx, crowd, 12);
  }
  setClock(null);
  crowd.playToday(0.5);
  friends.visit();
  passTime(ctx, crowd, Math.min(12, Math.floor((now - since) / 600_000)));
}

/** A whole database as plain JSON: table → columns and rows. */
export interface Snapshot {
  day: string;
  tables: Record<string, { columns: string[]; rows: SqlValue[][] }>;
}

export function dump(db: Db, day: string): Snapshot {
  const names = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid`);
  const tables: Snapshot['tables'] = {};
  for (const { name } of names) {
    const rows = db.all<Record<string, SqlValue>>(`SELECT * FROM ${name}`);
    if (rows[0]) tables[name] = { columns: Object.keys(rows[0]), rows: rows.map((row) => Object.values(row)) };
  }
  return { day, tables };
}

/** Load a snapshot as if it had been taken today. */
export function restore(db: Db, { day, tables }: Snapshot, today: string): void {
  const days = Math.round((dayStart(today) - dayStart(day)) / DAY);
  const moved = (column: string, value: SqlValue): SqlValue => {
    if (typeof value === 'string' && ['day', 'last_daily', 'opened', 'round'].includes(column) && isDay(value)) return addDays(value, days);
    if (typeof value === 'number' && value > 0 && (column === 'at' || column === 'last_played' || column.endsWith('_at'))) return value + days * DAY;
    return value;
  };
  transaction(db, () => {
    for (const [table, { columns, rows }] of Object.entries(tables)) {
      for (const row of rows) db.run(insertInto(table, columns), ...row.map((value, index) => moved(columns[index]!, value)));
    }
  });
}

const insertInto = (table: string, columns: string[]) => `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;

/** A newer copy of the preview may hold more pictures and more days. Add them to a box that is already in use. */
export function topUp(db: Db, { tables }: Snapshot): void {
  const { columns, rows } = tables.cards!;
  const idOf = (row: SqlValue[]) => row[columns.indexOf('id')] as number;
  const launchOf = (row: SqlValue[]) => row[columns.indexOf('launch')] as number;
  const known = new Set(db.all<{ id: number }>('SELECT id FROM cards').map((card) => card.id));
  transaction(db, () => {
    for (const row of rows.filter((entry) => !known.has(idOf(entry)))) {
      db.run(insertInto('cards', columns), ...row.map((value, index) => (columns[index] === 'finder_id' ? null : value)));
      forget(db, idOf(row));
      db.run('UPDATE cards SET launch = ? WHERE id = ?', launchOf(row), idOf(row));
    }
    const fives = tables.fives;
    const isNew = (row: SqlValue[]) => !db.get('SELECT 1 FROM fives WHERE house = ?', row[fives!.columns.indexOf('house')]!);
    for (const row of fives?.rows.filter(isNew) ?? []) {
      const known = fives!.columns.flatMap((column, index): [string, SqlValue][] => (['id', 'opened'].includes(column) ? [] : [[column, row[index]!]]));
      db.run(insertInto('fives', known.map(([column]) => column)), ...known.map(([, value]) => value));
    }
  });
}

/** It may also have dropped some, and a card without its picture is no use to anybody. */
export function clearOut(ctx: Context, { tables }: Snapshot): void {
  const { columns, rows } = tables.cards!;
  const pictures = new Set(rows.map((row) => row[columns.indexOf('id')]));
  const cards = ctx.db.all<{ id: number }>(`SELECT id FROM cards WHERE state != 'pulled'`);
  for (const { id } of cards.filter((card) => !pictures.has(card.id))) pull(ctx, id);
}
