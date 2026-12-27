/**
 * The private playbook file: posts, readings, graphs, outcomes and notes, on this computer only.
 * Table names carry a prefix and the version lives in its own table, so the file can also be one that another part of CUT uses.
 */
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { hashJson, newId, type Cut, type Project } from '@cut/core';
import { postKeys, type DraftPost, type ImportPreview, type ImportRow } from './import.ts';
import { Consent, Note, Outcome, type Place } from './playbook.ts';
import { ageOf, Post, RetentionCurve, Snapshot, type CreativeVersion, type Metric, type PostRecord } from './types.ts';
import { creativeVersion } from './version.ts';

/** Entry n upgrades a version-n file to version n+1. Never edit an entry that has shipped. */
const MIGRATIONS = [
  `CREATE TABLE insights_posts (id TEXT PRIMARY KEY, platform TEXT NOT NULL, project_id TEXT, brand TEXT, uploaded_at TEXT, json TEXT NOT NULL);
   CREATE INDEX insights_posts_project ON insights_posts(project_id);
   CREATE TABLE insights_post_keys (key TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES insights_posts(id) ON DELETE CASCADE);
   CREATE TABLE insights_snapshots (id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES insights_posts(id) ON DELETE CASCADE, reading TEXT NOT NULL, json TEXT NOT NULL, UNIQUE(post_id, reading));
   CREATE TABLE insights_curves (id TEXT PRIMARY KEY, post_id TEXT REFERENCES insights_posts(id) ON DELETE CASCADE, content TEXT NOT NULL, json TEXT NOT NULL, UNIQUE(post_id, content));
   CREATE TABLE insights_imports (id TEXT PRIMARY KEY, hash TEXT NOT NULL, name TEXT NOT NULL, at TEXT NOT NULL, result TEXT NOT NULL);
   CREATE TABLE insights_outcomes (id TEXT PRIMARY KEY, project_id TEXT, json TEXT NOT NULL);
   CREATE TABLE insights_notes (id TEXT PRIMARY KEY, project_id TEXT, json TEXT NOT NULL);
   CREATE TABLE insights_consents (note_id TEXT NOT NULL REFERENCES insights_notes(id) ON DELETE CASCADE, place TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY(note_id, place));`,
];
const TABLES = ['consents', 'notes', 'outcomes', 'imports', 'curves', 'snapshots', 'post_keys', 'posts'];

export function migrate(db: DatabaseSync, steps: string[] = MIGRATIONS, file = 'This file'): void {
  db.exec('CREATE TABLE IF NOT EXISTS insights_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  const at = Number((db.prepare("SELECT value FROM insights_meta WHERE key='version'").get() as { value: string } | undefined)?.value ?? 0);
  if (at > steps.length) throw new Error(`${file} was made by a newer version of CUT. Update CUT to open it.`);
  for (let v = at; v < steps.length; v++) {
    db.exec('BEGIN IMMEDIATE');
    try { db.exec(steps[v]); db.prepare("INSERT INTO insights_meta VALUES ('version', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(v + 1)); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
  }
}

const Backup = z.object({
  format: z.literal('cut-insights'), version: z.literal(1), exportedAt: z.string(),
  posts: z.array(Post), snapshots: z.array(Snapshot), curves: z.array(RetentionCurve), outcomes: z.array(Outcome), notes: z.array(Note), consents: z.array(Consent),
  imports: z.array(z.object({ id: z.string(), hash: z.string(), name: z.string(), at: z.string(), result: z.string() })),
});
export type Backup = z.infer<typeof Backup>;
export interface CommitResult { importId: string; postsAdded: number; postsUpdated: number; readingsAdded: number; readingsUpdated: number; unchanged: number; postIds: string[]; alreadyImported: boolean }

const blank = (v: unknown) => v === null || v === undefined || v === '' || v === 'unknown';
const readingKey = (s: Omit<Snapshot, 'id' | 'postId'>) => s.takenAt ?? (s.hoursSincePosting !== null ? `h:${s.hoursSincePosting}` : `x:${hashJson(s.metrics.map((m) => [m.name, m.value]))}`);

export class InsightsStore {
  readonly #db: DatabaseSync;
  /** `file` may be ":memory:" for a throwaway playbook. */
  constructor(file: string) {
    const isNew = file !== ':memory:' && !existsSync(file);
    if (isNew) mkdirSync(dirname(file), { recursive: true });
    this.#db = new DatabaseSync(file);
    try { this.#db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;'); migrate(this.#db, MIGRATIONS, file); } catch (e) { this.#db.close(); throw e; }
    if (isNew) chmodSync(file, 0o600);
  }
  close(): void { this.#db.close(); }

  #tx<T>(run: () => T): T {
    this.#db.exec('BEGIN IMMEDIATE');
    try { const r = run(); this.#db.exec('COMMIT'); return r; } catch (e) { this.#db.exec('ROLLBACK'); throw e; }
  }
  #all<T>(sql: string, ...args: (string | null)[]): T[] { return (this.#db.prepare(sql).all(...args) as { json: string }[]).map((r) => JSON.parse(r.json) as T); }

  // ── posts ──

  #writePost(p: Post): void {
    this.#db.prepare('INSERT INTO insights_posts VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET platform=excluded.platform, project_id=excluded.project_id, brand=excluded.brand, uploaded_at=excluded.uploaded_at, json=excluded.json')
      .run(p.id, p.platform, p.projectId, p.brand, p.uploadedAt, JSON.stringify(p));
    // A key that already belongs to another post stays with it.
    for (const k of postKeys(p)) this.#db.prepare('INSERT INTO insights_post_keys VALUES (?,?) ON CONFLICT(key) DO NOTHING').run(k, p.id);
  }
  #findPost(d: DraftPost): Post | null {
    for (const k of postKeys(d)) { const hit = this.#all<Post>('SELECT p.json FROM insights_posts p JOIN insights_post_keys k ON k.post_id=p.id WHERE k.key=?', k)[0]; if (hit) return hit; }
    return null;
  }
  post(id: string): Post | null { return this.#all<Post>('SELECT json FROM insights_posts WHERE id=?', id)[0] ?? null; }

  /** Adds a post, or fills in what was missing on one that is already known. Known facts are replaced only by other facts, never by "unknown". */
  #upsert(d: DraftPost, into: Post | null): { post: Post; change: 'added' | 'updated' | 'same' } {
    const old = into ?? this.#findPost(d);
    if (!old) { const post = Post.parse({ ...d, creative: null, id: newId('post'), createdAt: new Date().toISOString() }); this.#writePost(post); return { post, change: 'added' }; }
    const next = { ...old } as Post & Record<string, unknown>;
    for (const [k, v] of Object.entries(d)) {
      if (blank(v) || k === 'platform' || k === 'uploadedPrecision') continue;
      if (k === 'uploadedAt') { if (old.uploadedAt && old.uploadedPrecision === 'time' && d.uploadedPrecision === 'day') continue; next.uploadedPrecision = d.uploadedPrecision; }
      next[k] = v;
    }
    if (hashJson(next) === hashJson(old)) return { post: old, change: 'same' };
    const post = Post.parse(next);
    this.#writePost(post);
    if (post.uploadedAt !== old.uploadedAt) this.#reage(post);
    return { post, change: 'updated' };
  }
  #reage(p: Post): void {
    for (const s of this.#all<Snapshot>('SELECT json FROM insights_snapshots WHERE post_id=?', p.id)) {
      if (!s.takenAt) continue;
      const a = ageOf(p.uploadedAt, p.uploadedPrecision, s.takenAt, s.takenPrecision);
      this.#db.prepare('UPDATE insights_snapshots SET json=? WHERE id=?').run(JSON.stringify({ ...s, hoursSincePosting: a.hours, bucket: a.bucket }), s.id);
    }
  }
  savePost(d: DraftPost & { id?: string }): Post {
    const { id, ...draft } = d;
    return this.#tx(() => { const into = id ? this.post(id) : null; if (id && !into) throw new Error('That post is no longer in the playbook.'); return this.#upsert(draft, into).post; });
  }
  /** Sets fields exactly as given, including back to unknown. Use this for corrections made by hand. */
  editPost(id: string, patch: Partial<DraftPost>): Post {
    return this.#tx(() => {
      const old = this.post(id);
      if (!old) throw new Error('That post is no longer in the playbook.');
      const post = Post.parse({ ...old, ...patch });
      this.#db.prepare('DELETE FROM insights_post_keys WHERE post_id=?').run(id);
      this.#writePost(post); this.#reage(post);
      return post;
    });
  }
  /** Ties a post to the exact edit it used. `project` is the project as it was when the video was made. */
  linkCut(postId: string, project: Project, cut: Cut, kept?: CreativeVersion['kept']): Post {
    const s = project.sequences[cut.sequenceId], post = this.post(postId);
    if (!post) throw new Error('That post is no longer in the playbook.');
    if (!s) throw new Error('That cut’s timeline is missing from the project.');
    const next = Post.parse({ ...post, cutId: cut.id, projectId: project.id, brand: project.brand.name || post.brand, creative: { ...creativeVersion(project, cut.sequenceId), ...(kept && { kept }) }, durationSec: post.durationSec ?? (s.duration * s.fps.den) / s.fps.num });
    this.#tx(() => this.#writePost(next));
    return next;
  }
  unlinkCut(postId: string): Post {
    const post = this.post(postId);
    if (!post) throw new Error('That post is no longer in the playbook.');
    const next = Post.parse({ ...post, cutId: null, projectId: null, creative: null });
    this.#tx(() => { this.#db.prepare('DELETE FROM insights_post_keys WHERE post_id=?').run(postId); this.#writePost(next); });
    return next;
  }
  deletePost(id: string): void { this.#db.prepare('DELETE FROM insights_posts WHERE id=?').run(id); }

  records(o: { projectId?: string; brand?: string; platform?: string } = {}): PostRecord[] {
    const posts = this.#all<Post>('SELECT json FROM insights_posts ORDER BY uploaded_at DESC, id').filter((p) => (!o.projectId || p.projectId === o.projectId) && (!o.brand || p.brand?.toLowerCase() === o.brand.toLowerCase()) && (!o.platform || p.platform === o.platform));
    const group = <T extends { postId: string | null }>(list: T[]) => { const m = new Map<string, T[]>(); for (const x of list) if (x.postId) m.set(x.postId, [...(m.get(x.postId) ?? []), x]); return m; };
    const snaps = group(this.#all<Snapshot>('SELECT json FROM insights_snapshots')), curves = group(this.#all<RetentionCurve>('SELECT json FROM insights_curves'));
    return posts.map((post) => ({ post, snapshots: snaps.get(post.id) ?? [], curves: curves.get(post.id) ?? [] }));
  }
  record(postId: string): PostRecord | null {
    const post = this.post(postId);
    return post && { post, snapshots: this.#all('SELECT json FROM insights_snapshots WHERE post_id=?', postId), curves: this.#all('SELECT json FROM insights_curves WHERE post_id=?', postId) };
  }

  // ── readings and graphs ──

  #addReading(post: Post, s: ImportRow['snapshot'], metrics: Metric[]): 'added' | 'updated' | 'same' {
    const known = ageOf(post.uploadedAt, post.uploadedPrecision, s.takenAt, s.takenPrecision), age = s.hoursSincePosting !== null ? { hours: s.hoursSincePosting, bucket: s.bucket } : known;
    const body = { takenAt: s.takenAt, takenPrecision: s.takenPrecision, hoursSincePosting: age.hours, bucket: age.bucket, metrics }, key = readingKey(body);
    const old = this.#all<Snapshot>('SELECT json FROM insights_snapshots WHERE post_id=? AND reading=?', post.id, key)[0];
    if (!old) { const next = Snapshot.parse({ ...body, id: newId('snap'), postId: post.id }); this.#db.prepare('INSERT INTO insights_snapshots VALUES (?,?,?,?)').run(next.id, post.id, key, JSON.stringify(next)); return 'added'; }
    const merged = [...old.metrics];
    let changed = false;
    for (const m of metrics) {
      const i = merged.findIndex((x) => x.name === m.name);
      if (i < 0) { merged.push(m); changed = true; } else if (m.value !== null && m.value !== merged[i].value) { merged[i] = m; changed = true; }
    }
    if (!changed) return 'same';
    this.#db.prepare('UPDATE insights_snapshots SET json=? WHERE id=?').run(JSON.stringify(Snapshot.parse({ ...old, metrics: merged })), old.id);
    return 'updated';
  }

  /** For a reading entered by mistake. The post and its other readings stay. */
  deleteReading(id: string): void { this.#db.prepare('DELETE FROM insights_snapshots WHERE id=?').run(id); }

  /** Stores an accepted preview. Importing the same thing again changes nothing. */
  commit(p: ImportPreview): CommitResult {
    if (!p.canCommit) throw new Error(p.problems.find((x) => x.level === 'error')?.message ?? 'There is nothing to import.');
    return this.#tx(() => {
      const into = p.postId ? this.post(p.postId) : null;
      if (p.postId && !into) throw new Error('That post is no longer in the playbook.');
      const r: CommitResult = { importId: newId('imp'), postsAdded: 0, postsUpdated: 0, readingsAdded: 0, readingsUpdated: 0, unchanged: 0, postIds: [], alreadyImported: Boolean(this.#db.prepare('SELECT 1 FROM insights_imports WHERE hash=?').get(p.hash)) };
      for (const row of p.rows) {
        if (into && into.platform !== row.post.platform) throw new Error(`That post is on ${into.platform}, and line ${row.row} is about ${row.post.platform}.`);
        const { post, change } = this.#upsert(row.post, into), reading = this.#addReading(post, row.snapshot, row.metrics);
        if (change === 'added') r.postsAdded++; else if (change === 'updated') r.postsUpdated++;
        if (reading === 'added') r.readingsAdded++; else if (reading === 'updated') r.readingsUpdated++; else if (change === 'same') r.unchanged++;
        if (!r.postIds.includes(post.id)) r.postIds.push(post.id);
      }
      const { postIds: _ids, alreadyImported: _again, importId, ...counts } = r;
      this.#db.prepare('INSERT INTO insights_imports VALUES (?,?,?,?,?)').run(importId, p.hash, p.name, new Date().toISOString(), JSON.stringify(counts));
      return r;
    });
  }
  imports(): Backup['imports'] { return this.#db.prepare('SELECT id, hash, name, at, result FROM insights_imports ORDER BY at DESC').all() as Backup['imports']; }

  /** Attaches a measured graph to a post. The same graph twice is kept once. */
  saveCurve(postId: string, c: RetentionCurve): RetentionCurve {
    if (!this.post(postId)) throw new Error('That post is no longer in the playbook.');
    const curve = RetentionCurve.parse({ ...c, postId }), content = hashJson([curve.points, curve.durationSec, curve.takenAt]);
    const old = this.#all<RetentionCurve>('SELECT json FROM insights_curves WHERE post_id=? AND content=?', postId, content)[0];
    if (old) return old;
    this.#db.prepare('INSERT INTO insights_curves VALUES (?,?,?,?)').run(curve.id, postId, content, JSON.stringify(curve));
    return curve;
  }
  deleteCurve(id: string): void { this.#db.prepare('DELETE FROM insights_curves WHERE id=?').run(id); }

  // ── playbook ──

  saveOutcome(o: Omit<Outcome, 'id'> & { id?: string }): Outcome { const x = Outcome.parse({ ...o, id: o.id ?? newId('out') }); this.#db.prepare('INSERT OR REPLACE INTO insights_outcomes VALUES (?,?,?)').run(x.id, x.projectId, JSON.stringify(x)); return x; }
  outcomes(projectId?: string): Outcome[] { return projectId ? this.#all('SELECT json FROM insights_outcomes WHERE project_id=?', projectId) : this.#all('SELECT json FROM insights_outcomes'); }
  saveNote(n: Omit<Note, 'id'> & { id?: string }): Note { const x = Note.parse({ ...n, id: n.id ?? newId('note') }); this.#db.prepare('INSERT INTO insights_notes VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET project_id=excluded.project_id, json=excluded.json').run(x.id, x.projectId, JSON.stringify(x)); return x; }
  deleteNote(id: string): void { this.#db.prepare('DELETE FROM insights_notes WHERE id=?').run(id); }
  notes(): Note[] { return this.#all('SELECT json FROM insights_notes'); }
  /** Call only after the user has answered the question themselves. */
  grantConsent(noteId: string, at: Place): Consent {
    if (!at.projectId && !at.brand) throw new Error('Say which project or brand this is for.');
    const c = Consent.parse({ noteId, ...at, at: new Date().toISOString() });
    this.#db.prepare('INSERT OR REPLACE INTO insights_consents VALUES (?,?,?)').run(noteId, `${at.projectId ?? ''}|${at.brand?.toLowerCase() ?? ''}`, JSON.stringify(c));
    return c;
  }
  revokeConsent(noteId: string): void { this.#db.prepare('DELETE FROM insights_consents WHERE note_id=?').run(noteId); }
  consents(): Consent[] { return this.#all('SELECT json FROM insights_consents'); }

  // ── the user's own copy ──

  export(): Backup {
    return {
      format: 'cut-insights', version: 1, exportedAt: new Date().toISOString(),
      posts: this.#all('SELECT json FROM insights_posts ORDER BY id'), snapshots: this.#all('SELECT json FROM insights_snapshots ORDER BY id'), curves: this.#all('SELECT json FROM insights_curves ORDER BY id'),
      outcomes: this.outcomes(), notes: this.notes(), consents: this.consents(), imports: this.imports(),
    };
  }
  /** Adds everything from an exported file. Entries with the same id are replaced. Nothing changes if any part is damaged. */
  restore(raw: unknown): { posts: number; readings: number; graphs: number } {
    const r = Backup.safeParse(raw);
    if (!r.success) { const i = r.error.issues[0]; throw new Error(`This is not a playbook CUT exported, or it is damaged (${i.path.join('.') || 'format'}: ${i.message}).`); }
    const b = r.data;
    return this.#tx(() => {
      for (const p of b.posts) this.#writePost(p);
      for (const s of b.snapshots) this.#db.prepare('INSERT OR REPLACE INTO insights_snapshots VALUES (?,?,?,?)').run(s.id, s.postId, readingKey(s), JSON.stringify(s));
      for (const c of b.curves) this.#db.prepare('INSERT OR REPLACE INTO insights_curves VALUES (?,?,?,?)').run(c.id, c.postId, hashJson([c.points, c.durationSec, c.takenAt]), JSON.stringify(c));
      for (const o of b.outcomes) this.saveOutcome(o);
      for (const n of b.notes) this.saveNote(n);
      for (const c of b.consents) this.#db.prepare('INSERT OR REPLACE INTO insights_consents VALUES (?,?,?)').run(c.noteId, `${c.projectId ?? ''}|${c.brand?.toLowerCase() ?? ''}`, JSON.stringify(c));
      for (const i of b.imports) this.#db.prepare('INSERT OR REPLACE INTO insights_imports VALUES (?,?,?,?,?)').run(i.id, i.hash, i.name, i.at, i.result);
      return { posts: b.posts.length, readings: b.snapshots.length, graphs: b.curves.length };
    });
  }
  /** Erases everything here for good. Offer an export first. */
  reset(): void {
    this.#tx(() => { for (const t of TABLES) this.#db.exec(`DELETE FROM insights_${t}`); });
    this.#db.exec('VACUUM');
  }
}
