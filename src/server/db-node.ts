import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { type Db, migrate } from './db.ts';

/** Open (and if necessary create) a database file. Pass ':memory:' for a throwaway one. */
export function openDatabase(path: string): Db & { close(): void } {
  const sqlite = new DatabaseSync(path);
  sqlite.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `);
  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = sqlite.prepare(sql)));
    return statement;
  };
  const db = {
    all: <T>(sql: string, ...params: (string | number | bigint | null)[]) => prepare(sql).all(...params) as T[],
    get: <T>(sql: string, ...params: (string | number | bigint | null)[]) => prepare(sql).get(...params) as T | undefined,
    run: (sql: string, ...params: (string | number | bigint | null)[]) => ({
      changes: Number(prepare(sql).run(...params).changes),
    }),
    exec: (sql: string) => void sqlite.exec(sql),
    close: () => sqlite.close(),
  };
  migrate(db);
  return db;
}
