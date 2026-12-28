/**
 * Storage. The game is written against this small synchronous interface so the same code
 * runs on Node's built-in SQLite in production and on SQLite-in-WebAssembly in the preview.
 */
import type { Outcome } from '../shared/types.ts';
import commonsUpgrade from './commons-upgrade.json' with { type: 'json' };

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
  `
  -- Keep one, then guess what others kept.

  -- What friends call a player, and the colour of their face. Shown to people in their groups and to
  -- whoever has a link they made, never next to the made-up name on the finders' board.
  ALTER TABLE players ADD COLUMN nickname TEXT;
  ALTER TABLE players ADD COLUMN colour INTEGER NOT NULL DEFAULT 0;

  -- When a player had their say about what everybody else kept, and got to see the answers.
  ALTER TABLE packs ADD COLUMN guessed_at INTEGER;

  -- Who put a day together (JSON, null when nobody did), what they kept, and for each card the kind it
  -- was picked for, the story and a description: { "<id>": { "kind": …, "story": …, "alt": … } }
  ALTER TABLE dailies ADD COLUMN host TEXT;
  ALTER TABLE dailies ADD COLUMN kept_id INTEGER;
  ALTER TABLE dailies ADD COLUMN notes TEXT NOT NULL DEFAULT '{}';

  -- Fives that somebody has put together, waiting for their day. A guest gets a day and a private link.
  -- Those from the house have a number instead, and fill the days that nobody hosts.
  CREATE TABLE fives (
    id           INTEGER PRIMARY KEY,
    day          TEXT UNIQUE,
    token        TEXT UNIQUE,
    house        INTEGER UNIQUE,
    name         TEXT NOT NULL DEFAULT '',
    about        TEXT NOT NULL DEFAULT '',
    hint         TEXT NOT NULL DEFAULT '',
    url          TEXT,
    -- In order: [{ "id": …, "kind": …, "story": …, "alt": … }]
    cards        TEXT NOT NULL DEFAULT '[]',
    kept_id      INTEGER,
    -- The day it was played, once it has been.
    opened       TEXT,
    made_at      INTEGER NOT NULL
  );

  -- What somebody thinks somebody else kept. The round is a day, or the id of a pack that was passed on.
  -- "about" is a player, "host", or "crowd" for the favourite of the day. No card means no idea.
  CREATE TABLE guesses (
    id           INTEGER PRIMARY KEY,
    round        TEXT NOT NULL,
    player_id    TEXT NOT NULL REFERENCES players(id),
    about        TEXT NOT NULL,
    card_id      INTEGER,
    -- 1 once the player has seen whether they were right.
    told         INTEGER NOT NULL DEFAULT 0,
    at           INTEGER NOT NULL,
    UNIQUE (round, player_id, about)
  );
  CREATE INDEX guesses_player ON guesses(player_id, about);
  CREATE INDEX guesses_about ON guesses(about, round);

  -- People who play together. The code is the end of the link that lets others in.
  CREATE TABLE groups (
    id           INTEGER PRIMARY KEY,
    code         TEXT NOT NULL UNIQUE,
    name         TEXT NOT NULL,
    made_by      TEXT REFERENCES players(id),
    -- The group its maker was in before, if any. This is how one group turns into two.
    grew_from    INTEGER REFERENCES groups(id),
    simulated    INTEGER NOT NULL DEFAULT 0,
    made_at      INTEGER NOT NULL
  );
  CREATE INDEX groups_maker ON groups(made_by);
  CREATE INDEX groups_grew ON groups(grew_from) WHERE grew_from IS NOT NULL;

  -- Somebody who left keeps a row, or a group that fell apart would look as if it had never been.
  CREATE TABLE members (
    group_id     INTEGER NOT NULL REFERENCES groups(id),
    player_id    TEXT NOT NULL REFERENCES players(id),
    joined_at    INTEGER NOT NULL,
    left_at      INTEGER,
    PRIMARY KEY (group_id, player_id)
  ) WITHOUT ROWID;
  CREATE INDEX members_player ON members(player_id);

  -- Days start at 08:00 UTC now.
  DROP INDEX packs_day;
  CREATE INDEX packs_date ON packs((played_at - 28800000) / 86400000, id);
  `,
  `
  -- Where a player's public page is, under the made-up name. It isn't the id that friends' browsers are
  -- told, or a nickname would lead to that page and to everything on it.
  ALTER TABLE players ADD COLUMN page TEXT;
  UPDATE players SET page = lower(hex(randomblob(8)));
  CREATE UNIQUE INDEX players_page ON players(page);

  -- A day's votes are counted whenever somebody looks at the answers, so this has all it takes to do that.
  CREATE INDEX packs_votes ON packs(day, kept_id, counted, played_at, player_id) WHERE day IS NOT NULL;

  -- The open data only has a row for each pack, not for each go at a day's five.
  DROP INDEX packs_date;
  CREATE INDEX packs_date ON packs((played_at - 28800000) / 86400000, id) WHERE day IS NULL;
  `,
  `
  -- Retire the original bundled rounds, including copies in saved previews.
  -- Match the five file IDs as well as the number so operator replacements and guests survive.
  -- commons-upgrade.json is the Commons imageinfo snapshot from 2026-12-28,
  -- parsed by toNewCard and grouped by the old round numbers. No API access at startup.
  CREATE TEMP TABLE bundled (number INTEGER PRIMARY KEY, files TEXT);
  INSERT INTO bundled SELECT key + 1, value FROM json_each('${JSON.stringify(commonsUpgrade).replaceAll("'", "''")}');
  DELETE FROM bundled WHERE NOT EXISTS (
    SELECT 1 FROM fives WHERE house = bundled.number
      AND (SELECT json_group_array(json_extract(value, '$.id')) FROM json_each(fives.cards))
        = (SELECT json_group_array(json_extract(value, '$.id')) FROM json_each(bundled.files))
  );

  -- Save the answer only for guesses already made. New players guess the vote,
  -- and the former pick has no influence on ties, votes or future rounds.
  ALTER TABLE guesses ADD COLUMN previous_pick INTEGER;
  UPDATE guesses SET previous_pick = (SELECT kept_id FROM dailies WHERE day = guesses.round)
    WHERE about = 'host' AND round IN (SELECT opened FROM fives JOIN bundled ON house = number);

  UPDATE dailies SET host = NULL, notes = '{}', kept_id = NULL
    WHERE day IN (SELECT opened FROM fives JOIN bundled ON house = number);

  -- Replace edited titles, descriptions, dates and credits wherever the cards appear.
  UPDATE cards SET name = json_extract(file.value, '$.name'), description = json_extract(file.value, '$.description'),
    author = json_extract(file.value, '$.author'), made = json_extract(file.value, '$.made'),
    launch = CASE WHEN launch > 0 THEN 0 ELSE launch END
    FROM bundled, json_each(bundled.files) file WHERE cards.id = json_extract(file.value, '$.id');
  DELETE FROM fives WHERE house IN (SELECT number FROM bundled);
  DROP TABLE bundled;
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
  /** Where their public page is. */
  page: string;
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
  nickname: string | null;
  colour: number;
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
  guessed_at: number | null;
}

export interface DailyRow {
  day: string;
  cards: string;
  was: string;
  closed: number;
  winner_id: number | null;
  plays: number;
  share: number | null;
  host: string | null;
  kept_id: number | null;
  notes: string;
}

export interface FiveRow {
  id: number;
  day: string | null;
  token: string | null;
  house: number | null;
  name: string;
  about: string;
  hint: string;
  url: string | null;
  cards: string;
  kept_id: number | null;
  opened: string | null;
  made_at: number;
}

export interface GuessRow {
  id: number;
  round: string;
  player_id: string;
  about: string;
  card_id: number | null;
  told: number;
  previous_pick: number | null;
  at: number;
}
