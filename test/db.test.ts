import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { openDatabase } from '../src/server/db-node.ts';
import { type Db, MIGRATIONS } from '../src/server/db.ts';

it('never changes a step that databases out there have already taken', () => {
  // When one of these fails, put the step back as it was and add another. A new step's print goes on the end once it ships.
  const prints = ['499370436016913c', 'a208d831fc33ce4e', '1c4599cd97fbbbef'];
  expect(MIGRATIONS.slice(0, prints.length).map((step) => createHash('sha256').update(step).digest('hex').slice(0, 16))).toEqual(prints);
});

it('brings an old database up to date with everything still in it', () => {
  const folder = mkdtempSync(join(tmpdir(), 'rare-commons-'));
  try {
    const path = join(folder, 'old.db');
    const old = new DatabaseSync(path);
    old.exec(`${MIGRATIONS[0]}; PRAGMA user_version = 1;
      INSERT INTO players (id, name, created_at) VALUES ('p', 'Pewter Abacus', 1), ('q', 'Winter Wombat', 1);
      INSERT INTO cards (id, title, name, author, license, original, width, height, theme, uploaded_at, added_at)
        VALUES (7, 'File:Fox.jpg', 'Fox', 'Somebody', 'CC0', 'https://upload.wikimedia.org/fox.jpg', 3, 2, 'wild', '', 1);`);
    old.close();
    const db = openDatabase(path);
    expect(db.get('SELECT name, own_name FROM players')).toEqual({ name: 'Pewter Abacus', own_name: 0 });
    // Everybody's public page has an address of its own now, and nobody can work out one from the other.
    const pages = db.all<{ page: string }>('SELECT page FROM players').map((row) => row.page);
    expect(new Set(pages).size).toBe(2);
    for (const page of pages) expect(page).toMatch(/^[0-9a-f]{16}$/);
    expect(db.get('SELECT name, pulled_from FROM cards')).toEqual({ name: 'Fox', pulled_from: null });
    const schema = (of: Db) => of.all('SELECT name, sql FROM sqlite_master ORDER BY name');
    expect(schema(db)).toEqual(schema(openDatabase(':memory:')));
    db.close();
  } finally {
    rmSync(folder, { recursive: true });
  }
});

it('has an index for every reference between tables', () => {
  // Deleting a pack or a player makes SQLite look for rows that still point at it. Without an
  // index that means reading the whole table, which a small test never notices.
  const db = openDatabase(':memory:');
  const tables = db.all<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`);
  const missing = tables.flatMap(({ name }) => {
    const leading = db
      .all<{ name: string }>(`SELECT name FROM pragma_index_list('${name}')`)
      .map((index) => db.get<{ name: string }>(`SELECT name FROM pragma_index_info('${index.name}') WHERE seqno = 0`)!.name);
    return db
      .all<{ from: string }>(`SELECT "from" FROM pragma_foreign_key_list('${name}')`)
      .map((key) => key.from)
      .filter((column) => !leading.includes(column))
      .map((column) => `${name}.${column}`);
  });
  expect(missing).toEqual([]);
});
