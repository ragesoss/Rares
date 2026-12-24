/**
 * Storage. The game is written against this small synchronous interface so the same code
 * runs on Node's built-in SQLite in production and on SQLite-in-WebAssembly in the preview.
 */
import type { Outcome } from '../shared/types.ts';

export type SqlValue = string | number | bigint | null;

export interface Db {
  all<T>(sql: string, ...params: SqlValue[]): T[];
  get<T>(sql: string, ...params: SqlValue[]): T | undefined;
  run(sql: string, ...params: SqlValue[]): { changes: number };
  exec(sql: string): void;
}

/** Run `work` atomically. Nested calls join the outer transaction. */
const open = new WeakSet<Db>();
export function transaction<T>(db: Db, work: () => T): T {
  if (open.has(db)) return work();
  open.add(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    open.delete(db);
  }
}

/** Each entry runs once, in order. Never edit one that has shipped; add another. */
export const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE players (
    id           TEXT PRIMARY KEY,
    name         TEXT NOT NULL UNIQUE,
    wm_id        TEXT UNIQUE,
    wm_name      TEXT,
    points       INTEGER NOT NULL DEFAULT 0,
    packs        INTEGER NOT NULL DEFAULT 0,
    streak       INTEGER NOT NULL DEFAULT 0,
    last_daily   TEXT,
    last_played  INTEGER NOT NULL DEFAULT 0,
    simulated    INTEGER NOT NULL DEFAULT 0,
    gone         INTEGER NOT NULL DEFAULT 0,
    created_at   INTEGER NOT NULL
  );
  CREATE INDEX players_points ON players(points DESC);

  -- One row per signed-in device. Only a hash of the token is stored.
  CREATE TABLE sessions (
    hash         TEXT PRIMARY KEY,
    player_id    TEXT NOT NULL REFERENCES players(id),
    created_at   INTEGER NOT NULL
  );

  -- One row per Commons file. The id is the Commons page id.
  -- state: pool (can be dealt), out (lost a pack), final (Legendary, waiting for a Daily Five),
  --        control (Featured Picture hidden in packs as a benchmark), daily (in a live Daily Five),
  --        crowned (won one), pulled (reported or removed)
  CREATE TABLE cards (
    id           INTEGER PRIMARY KEY,
    title        TEXT NOT NULL,
    name         TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    author       TEXT NOT NULL,
    license      TEXT NOT NULL,
    license_url  TEXT,
    made         TEXT NOT NULL DEFAULT '',
    original     TEXT NOT NULL,
    thumb        TEXT,
    width        INTEGER NOT NULL,
    height       INTEGER NOT NULL,
    theme        TEXT NOT NULL,
    vein         TEXT NOT NULL DEFAULT '',
    categories   TEXT NOT NULL DEFAULT '[]',
    used         INTEGER NOT NULL DEFAULT 0,
    used_on      TEXT NOT NULL DEFAULT '[]',
    badge        TEXT,
    uploaded_at  TEXT NOT NULL,
    launch       INTEGER NOT NULL DEFAULT 0,
    tier         INTEGER NOT NULL DEFAULT 0,
    state        TEXT NOT NULL DEFAULT 'pool',
    held_by      TEXT,
    mulligans    INTEGER NOT NULL DEFAULT 0,
    upsets       INTEGER NOT NULL DEFAULT 0,
    suit         TEXT,
    finder_id    TEXT REFERENCES players(id),
    tier_at      INTEGER,
    cleared      INTEGER NOT NULL DEFAULT 0,
    added_at     INTEGER NOT NULL
  );
  CREATE INDEX cards_deal ON cards(state, tier, theme);
  CREATE INDEX cards_held ON cards(held_by) WHERE held_by IS NOT NULL;
  CREATE INDEX cards_finder ON cards(finder_id) WHERE finder_id IS NOT NULL;
  CREATE INDEX cards_gallery ON cards(tier DESC, tier_at DESC) WHERE tier > 0;

  CREATE TABLE packs (
    id           TEXT PRIMARY KEY,
    player_id    TEXT NOT NULL REFERENCES players(id),
    day          TEXT,
    -- Set on a friend's copy of a pack somebody passed on. Copies never hold cards.
    origin       TEXT REFERENCES packs(id),
    theme        TEXT NOT NULL,
    tier         INTEGER NOT NULL,
    cards        TEXT NOT NULL,
    control_id   INTEGER,
    dealt_at     INTEGER NOT NULL,
    -- Last time its player was seen at the table. Its cards are lent out if that was long ago.
    held_at      INTEGER NOT NULL DEFAULT 0,
    played_at    INTEGER,
    kept_id      INTEGER,
    reaction     TEXT,
    ms           INTEGER,
    counted      INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX packs_table ON packs(player_id, played_at);
  CREATE INDEX packs_waiting ON packs(held_at) WHERE played_at IS NULL;
  CREATE UNIQUE INDEX packs_daily ON packs(day, player_id) WHERE day IS NOT NULL;
  CREATE UNIQUE INDEX packs_copies ON packs(origin, player_id) WHERE origin IS NOT NULL;

  -- The raw curation data: every head-to-head, exactly as it happened.
  CREATE TABLE duels (
    id           INTEGER PRIMARY KEY,
    pack_id      TEXT NOT NULL REFERENCES packs(id),
    player_id    TEXT NOT NULL REFERENCES players(id),
    day          TEXT,
    round        INTEGER NOT NULL,
    champion     INTEGER NOT NULL,
    challenger   INTEGER NOT NULL,
    winner       INTEGER NOT NULL,
    ms           INTEGER NOT NULL,
    counted      INTEGER NOT NULL DEFAULT 1,
    at           INTEGER NOT NULL
  );
  CREATE INDEX duels_champion ON duels(champion);
  CREATE INDEX duels_challenger ON duels(challenger);
  CREATE INDEX duels_day ON duels(day) WHERE day IS NOT NULL;

  -- Who has already judged what, so every step up needs a new pair of eyes.
  CREATE TABLE seen (
    player_id    TEXT NOT NULL,
    card_id      INTEGER NOT NULL,
    PRIMARY KEY (player_id, card_id)
  ) WITHOUT ROWID;

  -- The binder. basis is the tier the card had right after this player kept it.
  CREATE TABLE keeps (
    player_id    TEXT NOT NULL REFERENCES players(id),
    card_id      INTEGER NOT NULL REFERENCES cards(id),
    reaction     TEXT,
    basis        INTEGER NOT NULL,
    slot         INTEGER,
    day          TEXT,
    at           INTEGER NOT NULL,
    PRIMARY KEY (player_id, card_id)
  ) WITHOUT ROWID;
  CREATE INDEX keeps_card ON keeps(card_id);

  CREATE TABLE climbs (
    id           INTEGER PRIMARY KEY,
    card_id      INTEGER NOT NULL REFERENCES cards(id),
    player_id    TEXT REFERENCES players(id),
    day          TEXT,
    tier         INTEGER NOT NULL,
    at           INTEGER NOT NULL
  );
  CREATE INDEX climbs_card ON climbs(card_id);

  -- Points as they were earned. Doubles as the "while you were away" feed.
  CREATE TABLE events (
    id           INTEGER PRIMARY KEY,
    player_id    TEXT NOT NULL REFERENCES players(id),
    kind         TEXT NOT NULL,
    card_id      INTEGER,
    tier         INTEGER NOT NULL DEFAULT 0,
    points       INTEGER NOT NULL,
    -- For news about friends: who, and which pack.
    by_id        TEXT REFERENCES players(id),
    pack_id      TEXT,
    seen         INTEGER NOT NULL DEFAULT 0,
    at           INTEGER NOT NULL
  );
  CREATE INDEX events_player ON events(player_id, seen, id);
  CREATE INDEX events_week ON events(at, player_id);

  CREATE TABLE dailies (
    day          TEXT PRIMARY KEY,
    cards        TEXT NOT NULL,
    was          TEXT NOT NULL,
    closed       INTEGER NOT NULL DEFAULT 0,
    winner_id    INTEGER,
    plays        INTEGER NOT NULL DEFAULT 0,
    share        REAL
  );

  CREATE TABLE reports (
    id           INTEGER PRIMARY KEY,
    card_id      INTEGER NOT NULL REFERENCES cards(id),
    player_id    TEXT NOT NULL REFERENCES players(id),
    reason       TEXT NOT NULL,
    resolved     INTEGER NOT NULL DEFAULT 0,
    at           INTEGER NOT NULL,
    UNIQUE (card_id, player_id)
  );

  CREATE TABLE links (
    token        TEXT PRIMARY KEY,
    player_id    TEXT NOT NULL REFERENCES players(id),
    expires_at   INTEGER NOT NULL
  );
  `,
  `
  -- Deleting a row makes SQLite look for others that still point at it. These make that quick.
  CREATE INDEX IF NOT EXISTS sessions_player ON sessions(player_id);
  CREATE INDEX IF NOT EXISTS links_player ON links(player_id);
  CREATE INDEX IF NOT EXISTS climbs_player ON climbs(player_id);
  CREATE INDEX IF NOT EXISTS duels_player ON duels(player_id);
  CREATE INDEX IF NOT EXISTS duels_pack ON duels(pack_id);
  CREATE INDEX IF NOT EXISTS events_by ON events(by_id) WHERE by_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS reports_player ON reports(player_id, at);

  -- For the open data. Pack ids are random, so within a day the order gives nothing away.
  CREATE INDEX packs_day ON packs(played_at / 86400000, id);

  -- What a card was before it was pulled, so a reviewer can put it back where it came from.
  ALTER TABLE cards ADD COLUMN pulled_from TEXT;

  -- 1 for players who would rather go by their Wikimedia username than a made-up name.
  ALTER TABLE players ADD COLUMN own_name INTEGER NOT NULL DEFAULT 0;
  `,
  `
  -- How a pack turned out, so a player whose answer got lost on the way can be told again.
  ALTER TABLE packs ADD COLUMN outcome TEXT;
  `,
];

export function migrate(db: Db): void {
  const current = db.get<{ user_version: number }>('PRAGMA user_version')!.user_version;
  for (let version = current; version < MIGRATIONS.length; version++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[version]!);
      db.exec(`PRAGMA user_version = ${version + 1}`);
    });
  }
}

/** Shapes of the rows the game reads back. */
export interface CardRow {
  id: number;
  title: string;
  name: string;
  description: string;
  author: string;
  license: string;
  license_url: string | null;
  made: string;
  original: string;
  thumb: string | null;
  width: number;
  height: number;
  theme: string;
  vein: string;
  categories: string;
  used: number;
  used_on: string;
  badge: string | null;
  uploaded_at: string;
  launch: number;
  tier: number;
  state: CardState;
  pulled_from: CardState | null;
  held_by: string | null;
  mulligans: number;
  upsets: number;
  suit: string | null;
  finder_id: string | null;
  tier_at: number | null;
  cleared: number;
  added_at: number;
}

export type CardState = 'pool' | 'out' | 'final' | 'control' | 'daily' | 'crowned' | 'pulled';

export interface PlayerRow {
  id: string;
  name: string;
  wm_id: string | null;
  wm_name: string | null;
  own_name: number;
  points: number;
  packs: number;
  streak: number;
  last_daily: string | null;
  last_played: number;
  simulated: number;
  /** Asked to be forgotten. The row stays, empty, because old choices still point at it. */
  gone: number;
  created_at: number;
}

export interface PackRow {
  id: string;
  player_id: string;
  day: string | null;
  origin: string | null;
  theme: string;
  tier: number;
  cards: string;
  control_id: number | null;
  dealt_at: number;
  held_at: number;
  played_at: number | null;
  kept_id: number | null;
  reaction: string | null;
  ms: number | null;
  counted: number;
  outcome: Outcome | null;
}
