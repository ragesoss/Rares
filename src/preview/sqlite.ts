/** The same storage as db-node.ts, on SQLite compiled for the browser. */
import type { SqlJs, Statement } from 'sql.js/dist/sql-wasm-inline.js';
import { type Db, type SqlValue, migrate } from '../server/db.ts';

export async function loadSqlite(): Promise<SqlJs> {
  try {
    return await (await import('sql.js/dist/sql-wasm-inline.js')).default();
  } catch {
    // Some pages forbid WebAssembly. The plain JavaScript build is slower but does the same.
    return (await import('sql.js/dist/sql-asm.js')).default();
  }
}

export function openInBrowser(sqlite: SqlJs, file?: Uint8Array): Db & { save(): Uint8Array } {
  const database = new sqlite.Database(file);
  const statements = new Map<string, Statement>();
  const prepare = (sql: string) => {
    let statement = statements.get(sql);
    if (!statement) statements.set(sql, (statement = database.prepare(sql)));
    return statement;
  };
  const read = <T>(sql: string, params: SqlValue[], limit: number): T[] => {
    const statement = prepare(sql);
    const rows: T[] = [];
    try {
      statement.bind(params);
      while (rows.length < limit && statement.step()) rows.push(statement.getAsObject() as T);
    } finally {
      statement.reset();
    }
    return rows;
  };
  const db = {
    all: <T>(sql: string, ...params: SqlValue[]) => read<T>(sql, params, Infinity),
    get: <T>(sql: string, ...params: SqlValue[]) => read<T>(sql, params, 1)[0],
    run: (sql: string, ...params: SqlValue[]) => {
      prepare(sql).run(params);
      return { changes: database.getRowsModified() };
    },
    exec: (sql: string) => void database.exec(sql),
    save: () => {
      // Exporting closes every prepared statement behind our back.
      statements.clear();
      return database.export();
    },
  };
  migrate(db);
  return db;
}
