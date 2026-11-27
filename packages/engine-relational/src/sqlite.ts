// The databases of the server (service flow.relational.databases, docs/shop-service.md §2): SQLite
// through the module node:sqlite of Node (no npm dependency; Node 22.5 and later, without a flag from
// 22.13; it prints an ExperimentalWarning once). A database has a logical name; its file is
// <dir>/<name>.sqlite, or the file of FLOW_RELATIONAL_DB (one file for all names, or
// "name=file;name2=file2"). At the first open the schema of the mapping is created (DDL of the
// mapping, CREATE TABLE IF NOT EXISTS, no migration); a new file also gets <seedDir>/<name>.seed.sql
// when there is one. Foreign keys are on, the journal is WAL.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { EObject } from '@emfts/core';
import { PersistenceError, type Databases, type SqlConnection, type SqlValue } from './database.js';
import { toDdl } from './ddl.js';
import { MappingIndex } from './model.js';

/** The env var with the database files. */
export const DB_ENV = 'FLOW_RELATIONAL_DB';

interface NativeStatement {
  run(...params: SqlValue[]): { lastInsertRowid: number | bigint; changes: number | bigint };
  all(...params: SqlValue[]): Record<string, unknown>[];
}
interface NativeDatabase {
  exec(sql: string): void;
  prepare(sql: string): NativeStatement;
  close(): void;
}

let sqlite: Promise<{ DatabaseSync: new (path: string) => NativeDatabase }> | undefined;
/** node:sqlite, loaded at the first open (the warning comes only when a database is used). */
const loadSqlite = () => (sqlite ??= import('node:sqlite' as string) as Promise<{ DatabaseSync: new (path: string) => NativeDatabase }>);

/** A native error as a PersistenceError: a constraint (SQLITE_CONSTRAINT, primary code 19) or not usable. */
function mapped(err: unknown, what: string): PersistenceError {
  if (err instanceof PersistenceError) return err;
  const e = err as { errcode?: number; errstr?: string; message?: string };
  if (typeof e.errcode === 'number' && (e.errcode & 0xff) === 19) {
    // the text names the kind of the constraint and the column, never values
    return new PersistenceError('Constraint', `${what}: ${e.message ?? e.errstr ?? 'a constraint failed'}`);
  }
  if (typeof e.errcode === 'number' && (e.errcode & 0xff) === 1) return new PersistenceError('InvalidQuery', `${what}: ${e.message ?? 'SQL error'}`);
  return new PersistenceError('Unavailable', `${what}: ${e.message ?? String(err)}`);
}

class SqliteConnection implements SqlConnection {
  private readonly statements = new Map<string, NativeStatement>();
  constructor(readonly name: string, private readonly db: NativeDatabase) {}

  private statement(sql: string): NativeStatement {
    let s = this.statements.get(sql);
    if (!s) this.statements.set(sql, (s = this.db.prepare(sql)));
    return s;
  }

  exec(sql: string): void {
    try { this.db.exec(sql); } catch (err) { throw mapped(err, this.name); }
  }

  run(sql: string, params: SqlValue[]) {
    try { return this.statement(sql).run(...params); } catch (err) { throw mapped(err, this.name); }
  }

  all(sql: string, params: SqlValue[]) {
    try { return this.statement(sql).all(...params).map((r) => ({ ...r })); } catch (err) { throw mapped(err, this.name); }
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }
}

export interface SqliteOptions {
  /** The folder of the database files (<dir>/<name>.sqlite). */
  dir: string;
  /** Files by name, or one file for all names (default: env FLOW_RELATIONAL_DB). */
  files?: string | Record<string, string>;
  /** The folder of the seed scripts (<seedDir>/<name>.seed.sql), run once for a new file. */
  seedDir?: string;
}

/** FLOW_RELATIONAL_DB: "file" (all names) or "name=file;name2=file2". */
export function parseDbEnv(text: string | undefined): string | Record<string, string> | undefined {
  const t = text?.trim();
  if (!t) return undefined;
  if (!t.includes('=')) return t;
  return Object.fromEntries(t.split(/[;,]/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const i = p.indexOf('=');
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  }));
}

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The SQLite databases of a host: one connection per logical name, the schema of the mapping created at the first open. */
export class SqliteDatabases implements Databases {
  private readonly open_ = new Map<string, Promise<SqliteConnection>>();

  constructor(readonly options: SqliteOptions) {}

  /** The file of a database. */
  fileOf(name: string): string {
    if (!NAME.test(name)) throw new PersistenceError('Unavailable', `${name} is not a valid database name`);
    const files = this.options.files ?? parseDbEnv(process.env[DB_ENV]);
    const file = typeof files === 'string' ? files : files?.[name];
    if (file) return isAbsolute(file) ? file : resolve(file);
    return join(this.options.dir, `${name}.sqlite`);
  }

  open(name: string, mapping: EObject): Promise<SqlConnection> {
    let c = this.open_.get(name);
    if (!c) {
      c = this.connect(name, mapping);
      this.open_.set(name, c);
      c.catch(() => this.open_.delete(name));
    }
    return c;
  }

  private async connect(name: string, mapping: EObject): Promise<SqliteConnection> {
    const file = this.fileOf(name);
    const fresh = !existsSync(file);
    let db: NativeDatabase;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const { DatabaseSync } = await loadSqlite();
      db = new DatabaseSync(file);
    } catch (err) {
      throw mapped(err, name);
    }
    const conn = new SqliteConnection(name, db);
    conn.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const index = new MappingIndex(mapping);
    const schema = index.entities.map((e) => index.tableOf(e)?.eContainer() as EObject | undefined).find(Boolean);
    if (schema) conn.exec(toDdl(schema, { dialect: 'sqlite', mapping, ifNotExists: true }));
    const seed = this.options.seedDir ? join(this.options.seedDir, `${name}.seed.sql`) : undefined;
    if (fresh && seed && existsSync(seed)) conn.exec(readFileSync(seed, 'utf8'));
    return conn;
  }

  /** Closes all connections. */
  async close(): Promise<void> {
    const all = [...this.open_.values()];
    this.open_.clear();
    for (const c of all) {
      try { (await c).close(); } catch { /* not open */ }
    }
  }
}
