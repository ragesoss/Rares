import { expect, it } from 'vitest';
import { openDatabase } from '../src/server/db-node.ts';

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
