import { chmodSync, mkdirSync, statfsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isLocalHost } from '@cut/core';
import { UserError } from './errors.ts';

const SCHEMA = [
  `CREATE TABLE jobs (id TEXT PRIMARY KEY, project_id TEXT, task TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, job TEXT NOT NULL, memo TEXT NOT NULL DEFAULT '{}');
   CREATE INDEX jobs_by_state ON jobs(state);
   CREATE TABLE summaries (id TEXT PRIMARY KEY, mtime_ms REAL NOT NULL, summary TEXT NOT NULL);
   CREATE TABLE prefs (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  `CREATE TABLE demo_sites (project_id TEXT NOT NULL, origin TEXT NOT NULL, since TEXT NOT NULL, PRIMARY KEY (project_id, origin));`,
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

/** An origin such as "http://localhost:3000" for an address on this computer or the private network, and null for every other one. */
export function demoOrigin(address: string): string | null {
  try { const u = new URL(address); return /^https?:$/.test(u.protocol) && isLocalHost(u.hostname) ? u.origin : null; } catch { return null; }
}
/**
 * Sites a person marked as demos that CUT may change, for one project each. This is a permission and no part of the work, so it lives here
 * and not in the project: undo, an older version, a copy of the project or a folder from another computer can never bring it back.
 */
export class DemoSites {
  readonly #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }
  list(projectId: string): string[] { return (this.#db.prepare('SELECT origin FROM demo_sites WHERE project_id=? ORDER BY since, origin').all(projectId) as { origin: string }[]).map((r) => r.origin); }
  has(projectId: string, origin: string): boolean { return this.#db.prepare('SELECT 1 FROM demo_sites WHERE project_id=? AND origin=?').get(projectId, origin) !== undefined; }
  allow(projectId: string, origin: string): void { this.#db.prepare('INSERT INTO demo_sites VALUES (?,?,?) ON CONFLICT DO NOTHING').run(projectId, origin, new Date().toISOString()); }
  /** Without an origin, every one of the project. */
  forget(projectId: string, origin?: string): void { this.#db.prepare('DELETE FROM demo_sites WHERE project_id=?1 AND (?2 IS NULL OR origin=?2)').run(projectId, origin ?? null); }
  /**
   * For one piece of work: what is marked now, asked again each time. A site marked while the work is under way does not count, since the
   * work was started by somebody who expected CUT to read. One whose mark is taken away stops counting at once.
   */
  grant(projectId: string): (origin: string) => boolean {
    const start = new Set(this.list(projectId));
    // A database that cannot answer, for example while CUT is closing, has not said yes.
    return (origin) => { try { return start.has(origin) && this.has(projectId, origin); } catch { return false; } };
  }
}
