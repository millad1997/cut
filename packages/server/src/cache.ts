/** Composed frames, kept under a hash of everything that affects them. Safe to delete at any time. */
import { mkdir, readdir, readFile, rm, stat, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import { collectDeps, hashJson, type Project } from '@cut/core';
import { notFound, UserError } from './errors.ts';
import { exists } from './files.ts';

/** Raise when the way frames or mixes are produced changes without a new renderer version. */
const CACHE_FORMAT = 1;
const DAY = 86_400_000;

/** Projects are replaced, never modified, so a hash worked out once stays right for that object. */
function perProject(fn: (p: Project, seqId: string) => string): (p: Project, seqId: string) => string {
  const known = new WeakMap<Project, Map<string, string>>();
  return (p, seqId) => {
    let m = known.get(p);
    if (!m) known.set(p, (m = new Map()));
    let h = m.get(seqId);
    if (h === undefined) m.set(seqId, (h = fn(p, seqId)));
    return h;
  };
}
const assetKey = (p: Project, id: string) => { const a = p.assets[id]; return a ? { file: a.file, derived: a.derived, offline: a.offline } : null; };

export const pictureHash = perProject((p, seqId) => {
  const d = collectDeps(p, seqId);
  return hashJson({
    v: CACHE_FORMAT,
    sequences: [...d.sequences].sort().map((id) => p.sequences[id]),
    assets: [...d.assets].sort().map((id) => [id, assetKey(p, id)]),
    captures: [...d.captures].sort().map((id) => p.captures[id] ?? null),
  });
});
/** Runs at most `max` at a time, in order of arrival. */
export function limiter(max: number): <T>(fn: () => Promise<T>) => Promise<T> {
  let active = 0;
  const waiting: (() => void)[] = [];
  return async (fn) => {
    if (active >= max) await new Promise<void>((r) => waiting.push(r)); else active++;
    try { return await fn(); } finally { const next = waiting.shift(); if (next) next(); else active--; }
  };
}

export interface Making { turn: ReturnType<typeof limiter>; /** False once the browser has gone. */ wanted(): boolean; make(): Promise<string> }

export class FileCache {
  readonly #making = new Map<string, { file: Promise<string>; wanted: (() => boolean)[] }>();
  /**
   * Simultaneous requests for the same thing share one run. `turn` limits how many run at once, and work still waiting
   * for its turn is dropped when nobody wants it any more: scrubbing asks for far more frames than it stays to see.
   */
  async once(key: string, o: Making): Promise<string> {
    const running = this.#making.get(key);
    if (running) { running.wanted.push(o.wanted); return running.file; }
    const wanted = [o.wanted];
    const file = o.turn(async () => {
      if (!wanted.some((w) => w())) throw new UserError('This request was abandoned.', { status: 499 });
      return o.make();
    });
    this.#making.set(key, { file, wanted });
    file.finally(() => this.#making.delete(key)).catch(() => undefined);
    return file;
  }
  /** Returns the cached file, making it first if needed. */
  async file(dir: string, folder: string, name: string, o: Omit<Making, 'make'> & { make(to: string): Promise<void> }): Promise<string> {
    const at = join(dir, 'cache', folder), file = join(at, name);
    if (await exists(file)) { const t = new Date(); await utimes(file, t, t).catch(() => undefined); return file; }
    // The project may be on its way to the trash. Its folder must not come back because a picture of it was still waiting.
    const gone = async () => !(await exists(join(dir, 'project.cut')));
    return this.once(file, { ...o, make: async () => {
      if (await gone()) throw notFound('That project');
      await mkdir(at, { recursive: true });
      try { await o.make(file); } catch (e) { throw (await gone()) ? notFound('That project') : e; }
      return file;
    } });
  }
  /** Drops pictures nobody has asked for in two weeks. Render chunks and mixes are managed by the exporter. */
  async tidy(dir: string): Promise<void> {
    for (const folder of ['stills', 'frames']) {
      const at = join(dir, 'cache', folder);
      for (const name of await readdir(at).catch(() => [] as string[])) {
        const s = await stat(join(at, name)).catch(() => null);
        if (s && Date.now() - s.mtimeMs > 14 * DAY) await rm(join(at, name), { force: true });
      }
    }
    // Half-written files from a crash. A day is far longer than any write takes, so nothing in use is touched.
    for (const [folder, half] of [['.', /\.tmp$/], ['exports', /^\.part-/], ['media/uploads', /\.part$/]] as const) {
      for (const name of (await readdir(join(dir, folder)).catch(() => [] as string[])).filter((n) => half.test(n))) {
        const s = await stat(join(dir, folder, name)).catch(() => null);
        if (s && Date.now() - s.mtimeMs > DAY) await rm(join(dir, folder, name), { recursive: true, force: true });
      }
    }
    await tidyShots(dir);
  }
}

/** Removes the pictures of website readings that were interrupted. Whatever the project, an undo step or a version mentions stays. */
async function tidyShots(dir: string): Promise<void> {
  const at = join(dir, 'captures'), left = new Set<string>();
  for (const d of await readdir(at, { withFileTypes: true }).catch(() => [])) {
    if (d.isDirectory() && Date.now() - (await stat(join(at, d.name))).mtimeMs > DAY) left.add(d.name);
  }
  if (!left.size) return;
  const notes = async (folder: string) => (await readdir(join(dir, folder)).catch(() => [] as string[])).filter((n) => /\.(cut|jsonl?)$/.test(n)).map((n) => join(dir, folder, n));
  for (const file of [...await notes('.'), ...await notes('versions')]) {
    const text = await readFile(file, 'utf8');
    for (const id of left) if (text.includes(id)) left.delete(id);
  }
  for (const id of left) await rm(join(at, id), { recursive: true, force: true });
}
