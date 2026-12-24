declare module 'sql.js/dist/sql-wasm-inline.js' {
  export interface Statement {
    bind(values: unknown[]): boolean;
    step(): boolean;
    getAsObject(): Record<string, unknown>;
    run(values: unknown[]): void;
    reset(): void;
  }
  export interface Database {
    exec(sql: string): unknown;
    prepare(sql: string): Statement;
    getRowsModified(): number;
    export(): Uint8Array;
  }
  export interface SqlJs {
    Database: new (file?: Uint8Array) => Database;
  }
  export default function init(): Promise<SqlJs>;
}

declare module 'sql.js/dist/sql-asm.js' {
  export { default } from 'sql.js/dist/sql-wasm-inline.js';
}
