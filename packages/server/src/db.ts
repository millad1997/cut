import { chmodSync, mkdirSync, statfsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './errors.ts';

const SCHEMA = [
  `CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT, task TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, job TEXT NOT NULL, memo TEXT NOT NULL DEFAULT '{}');
   CREATE INDEX jobs_by_state ON jobs(state);
   CREATE TABLE summaries (id TEXT PRIMARY KEY, mtime_ms REAL NOT NULL, summary TEXT NOT NULL);
   CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
];

export const defaultHome = (): string => join(homedir(), 'CUT');
/**
 * Recordings and transcripts are private, so other accounts on this computer are kept out of the folder that holds them all.
 * One that already existed somewhere else keeps the permissions its owner gave it: it may be a shared drive.
 */
export function makeHome(home: string): void {
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (home !== defaultHome() || !(statSync(home).mode & 0o077)) return;
  try { chmodSync(home, 0o700); } catch { /* a drive that knows no permissions, reached through a link */ }
}

export function openDatabase(home: string): DatabaseSync {
  const db = new DatabaseSync(join(home, 'cut.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=2000;');
  const { user_version: at } = db.prepare('PRAGMA user_version').get() as { user_version: number };
  if (at > SCHEMA.length) throw new UserError(`${join(home, 'cut.sqlite')} was made by a newer version of CUT.`, { hint: 'Update CUT, or choose another folder with CUT_HOME.' });
  for (let v = at; v < SCHEMA.length; v++) db.exec(`BEGIN; ${SCHEMA[v]} PRAGMA user_version=${v + 1}; COMMIT;`);
  return db;
}

/** Two servers writing the same projects would corrupt them. The operating system drops this lock when the process ends, however it ends. */
export function lockHome(home: string): () => void {
  mkdirSync(join(home, 'projects'), { recursive: true });
  const lock = new DatabaseSync(join(home, 'server.lock'));
  try { lock.exec('PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE'); } catch (e) { lock.close(); throw whyNot(home, e); }
  return () => lock.close();
}

/** Why CUT's databases could not be opened, in words. SQLite puts the kind of problem in the lowest byte of its code. */
export function whyNot(home: string, e: unknown): unknown {
  const kind = ((e as { errcode?: number } | null)?.errcode ?? 0) & 0xff, BUSY = 5, LOCKED = 6, IOERR = 10, FULL = 13;
  if (kind === BUSY || kind === LOCKED) return new UserError(`CUT is already running with the folder ${home}.`, { status: 409, hint: 'Use the window that is already open, or stop the other copy first.', cause: e });
  const disk = kind === IOERR ? statfsSync(home) : null;
  if (kind === FULL || (disk && disk.bavail * disk.bsize < 1e6)) return new UserError(`The disk with the folder ${home} is full.`, { status: 507, hint: `Free some space, then start CUT again. Inside that folder, “trash” holds deleted projects, and the “cache” folder of each project can be deleted without losing work.`, cause: e });
  return e;
}

export class Prefs {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }
  get<T>(key: string, fallback: T): T { const r = this.#db.prepare('SELECT value FROM prefs WHERE key=?').get(key) as { value: string } | undefined; return r ? (JSON.parse(r.value) as T) : fallback; }
  set(key: string, value: unknown): void { this.#db.prepare('INSERT INTO prefs VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value)); }
}
