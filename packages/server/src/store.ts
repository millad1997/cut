/**
 * Projects on disk and in memory.
 *
 * A change is safe once its line is in journal.jsonl; that happens before anyone is told it succeeded. Every couple of
 * seconds the project and its undo stacks are written in full and the journal is emptied. Because each file records the
 * revision it was written at, a crash between any two of those steps still replays to exactly the last change.
 */
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, type FileHandle } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { applyChange, assertLocksKept, createProject, edit, newId, openProject, stableStringify, type Brief, type HistoryEntry, type Patch, type PatchRequest, type PatchResult, type Project, type ProjectPayload, type VersionInfo } from '@cut/core';
import type { DemoSites } from './db.ts';
import { messageOf, notFound, UserError } from './errors.ts';
import type { EventHub } from './events.ts';
import { exists, readJson, writeAtomic } from './files.ts';
import { collidesWithHistory, push, redone, undone, type Stacks } from './history-stack.ts';

export type Origin = HistoryEntry['origin'];
type JournalLine =
  | { t: 'do'; rev: number; undoable: boolean; entry: HistoryEntry }
  | { t: 'undo' | 'redo'; rev: number; at: string };

interface OpenProject extends Stacks {
  id: string; dir: string; project: Project; rev: number;
  /** Revision that is safely in project.cut. */
  savedRev: number;
  recovered: boolean; journal: FileHandle; timer?: NodeJS.Timeout;
  /** Ids of edits that are in the project or were undone again, to recognise one that is sent a second time. */
  known: Set<string>;
  /** Everything that writes this project's files waits its turn here. */
  tail: Promise<unknown>;
}
export interface StoreOptions { home: string; events: EventHub; /** Which sites CUT may change, kept outside every project. */ demos: DemoSites; saveDelayMs?: number; log(message: string, error?: unknown): void; onSaved?(id: string, project: Project): void }

const AUTO_VERSIONS_KEPT = 30;
/** Patches bigger than this are not repeated to every open tab; those reload the project instead. */
const EVENT_PATCH_LIMIT = 512 * 1024;
const isId = (id: string) => /^[A-Za-z0-9_-]{1,80}$/.test(id);

/** What must never be true of a timeline. Clips overlap only where one blends into the next; pairs are named so an old fault does not block new edits. */
function faults(seq: Project['sequences'][string] | undefined): Set<string> {
  const out = new Set<string>(), seen = new Set<string>();
  for (const t of seq?.tracks ?? []) {
    let last: { id: string; end: number } | undefined;
    for (const c of [...t.clips].sort((a, b) => a.start - b.start)) {
      if (seen.has(c.id)) out.add(`Two clips have the same id (${c.id}).`);
      seen.add(c.id);
      if (last && last.end - c.start > ('in' in c && c.in ? c.in.frames : 0)) out.add(`Two clips on “${t.name}” would lie on top of each other (${last.id}, ${c.id}).`);
      if (!last || c.start + c.duration > last.end) last = { id: c.id, end: c.start + c.duration };
    }
  }
  return out;
}
function assertSound(before: Project, after: Project, patches: Patch[]): void {
  for (const id of new Set(patches.flatMap(({ path: [area, id] }) => (area !== 'sequences' ? [] : id === undefined ? Object.keys(after.sequences) : [String(id)])))) {
    const known = faults(before.sequences[id]);
    for (const f of faults(after.sequences[id])) if (!known.has(f)) throw new UserError('That edit would damage the project, so it was not applied.', { status: 422, hint: f });
  }
}
function applyEntry(p: Project, patches: Patch[], at: string): Project { return withoutMarks(openProject({ ...applyChange(p, patches), updatedAt: at })); }
/** The mark for a demo used to be a setting of the project, where undo, versions and copies brought it back. Now it is dropped wherever it still turns up. See DemoSites. */
function withoutMarks(p: Project): Project {
  if (!('demoSites' in p.settings)) return p;
  const { demoSites: _, ...settings } = p.settings;
  return { ...p, settings };
}

export class ProjectStore {
  readonly root: string;
  readonly trash: string;
  readonly demos: DemoSites;
  readonly #o: StoreOptions;
  readonly #open = new Map<string, Promise<OpenProject>>();

  constructor(o: StoreOptions) { this.#o = o; this.demos = o.demos; this.root = join(o.home, 'projects'); this.trash = join(o.home, 'trash'); }

  dir(id: string): string { if (!isId(id)) throw notFound('That project'); return join(this.root, id); }
  async ids(): Promise<string[]> {
    const list = await readdir(this.root, { withFileTypes: true });
    const found = await Promise.all(list.filter((d) => d.isDirectory() && isId(d.name)).map(async (d) => ((await exists(join(this.root, d.name, 'project.cut'))) ? d.name : null)));
    return found.filter((x): x is string => x !== null);
  }
  /** What was last saved, without opening the project. Enough to look something up in many of them. */
  peek(id: string): Promise<Project | null> { return readJson<Project>(join(this.dir(id), 'project.cut')).catch(() => null); }
  isOpen(id: string): boolean { return this.#open.has(id); }

  // ── opening ──

  async create(name: string, brief: Partial<Brief> = {}, setup?: (p: Project) => void): Promise<ProjectPayload> {
    const project = createProject(name, brief);
    setup?.(project);
    await this.#writeNew(project);
    return this.payload(project.id);
  }
  /** Takes in a project that comes from a file. `fill` puts its media in a folder of its own first, so a file that turns out to be damaged leaves nothing behind. */
  async adopt(fill: (dir: string) => Promise<Project>): Promise<ProjectPayload> {
    const id = newId('prj'), at = new Date().toISOString(), waiting = join(this.root, `.opening-${id}`);
    await mkdir(waiting, { recursive: true });
    try {
      const project = withoutMarks({ ...await fill(waiting), id, updatedAt: at });
      await writeAtomic(join(waiting, 'project.cut'), JSON.stringify({ ...project, saved: { rev: 0 } }));
      await rename(waiting, this.dir(id));
    } catch (e) { await rm(waiting, { recursive: true, force: true }); throw e; }
    return this.payload(id);
  }
  /** Removes what a crash left behind while a file was being opened. */
  async tidy(): Promise<void> {
    for (const [dir, mark] of [[this.root, /^\.opening-/], [this.#o.home, /^\.received-.*\.cut$/]] as const) for (const n of await readdir(dir).catch(() => [] as string[])) if (mark.test(n)) await rm(join(dir, n), { recursive: true, force: true });
  }
  async #writeNew(project: Project): Promise<string> {
    const dir = this.dir(project.id);
    await mkdir(dir, { recursive: true });
    await writeAtomic(join(dir, 'project.cut'), JSON.stringify({ ...project, saved: { rev: 0 } }));
    return dir;
  }

  #get(id: string): Promise<OpenProject> {
    let p = this.#open.get(id);
    if (!p) {
      p = this.#load(id);
      this.#open.set(id, p);
      p.catch(() => this.#open.delete(id));
    }
    return p;
  }
  async #load(id: string): Promise<OpenProject> {
    const dir = this.dir(id);
    let raw: ({ saved?: { rev?: number } } & object) | null;
    try { raw = await readJson(join(dir, 'project.cut')); } catch (e) {
      throw new UserError('This project file cannot be read.', { status: 422, hint: `Earlier versions are kept in ${join(dir, 'versions')}. (${messageOf(e)})`, cause: e });
    }
    if (!raw) throw notFound('That project');
    let project: Project;
    try { project = withoutMarks(openProject(raw)); } catch (e) { throw new UserError(messageOf(e), { status: 422, hint: `Earlier versions are kept in ${join(dir, 'versions')}.`, cause: e }); }
    const rev = raw.saved?.rev ?? 0;
    if (project.id !== id) project = { ...project, id }; // the folder was copied or renamed by hand

    const history = await readJson<{ rev: number } & Stacks>(join(dir, 'history.json')).catch((e) => { this.#o.log(`Undo history of ${id} could not be read and starts empty.`, e); return null; });
    const s: OpenProject = { id, dir, project, rev, savedRev: rev, undo: history?.undo ?? [], redo: history?.redo ?? [], recovered: false, journal: null as unknown as FileHandle, known: new Set(), tail: Promise.resolve() };
    const damaged = await this.#replay(s, history?.rev ?? 0);
    for (const e of [...s.undo, ...s.redo]) s.known.add(e.id);
    s.journal = await open(join(dir, 'journal.jsonl'), 'a');
    s.recovered = s.rev > rev;
    if (s.recovered || damaged) await this.#save(s);
    return s;
  }

  /** Applies journal lines newer than what the saved files already contain. Returns true when part of it was unreadable. */
  async #replay(s: OpenProject, historyRev: number): Promise<boolean> {
    const file = join(s.dir, 'journal.jsonl');
    const text = await readFile(file, 'utf8').catch((e) => { if (e.code === 'ENOENT') return ''; throw e; });
    if (!text) return false;
    const lines = text.split('\n');
    const torn = lines.pop() !== ''; // the process died while writing its last line, so nobody was told that change succeeded
    for (const [i, raw] of lines.entries()) {
      try {
        const line = JSON.parse(raw) as JournalLine;
        const forProject = line.rev > s.rev, forHistory = line.rev > historyRev;
        if (forProject && line.rev !== s.rev + 1) throw new Error(`expected change ${s.rev + 1}, found ${line.rev}`);
        if (line.t === 'do') {
          if (forProject) s.project = applyEntry(s.project, line.entry.patches, line.entry.at);
          if (forHistory && line.undoable) Object.assign(s, push(s, line.entry));
        } else {
          const from = line.t === 'undo' ? s.undo : s.redo;
          const entry = from[from.length - 1];
          if (forProject) s.project = applyEntry(s.project, line.t === 'undo' ? entry.inverse : entry.patches, line.at);
          if (forHistory) Object.assign(s, line.t === 'undo' ? undone(s) : redone(s));
        }
        if (forProject) s.rev = line.rev;
      } catch (e) {
        const copy = join(s.dir, `journal-damaged-${Date.now()}.jsonl`);
        await writeAtomic(copy, text);
        this.#o.log(`The journal of ${s.id} is damaged at line ${i + 1}; changes up to there were recovered. A copy is in ${copy}.`, e);
        this.#o.events.emit({ type: 'notice', level: 'warn', projectId: s.id, message: `${lines.length - i} recent change${lines.length - i === 1 ? '' : 's'} could not be recovered after CUT stopped unexpectedly.` });
        return true;
      }
    }
    return torn;
  }

  // ── reading ──

  async read(id: string): Promise<{ project: Project; rev: number; dir: string }> { const { project, rev, dir } = await this.#get(id); return { project, rev, dir }; }
  async payload(id: string): Promise<ProjectPayload> {
    const s = await this.#get(id);
    const u = s.undo[s.undo.length - 1], r = s.redo[s.redo.length - 1];
    return { project: s.project, rev: s.rev, canUndo: !!u, canRedo: !!r, ...(u && { undoLabel: u.label }), ...(r && { redoLabel: r.label }), ...(s.recovered && { recovered: true }) };
  }

  // ── changing ──

  #exclusive<T>(s: OpenProject, fn: () => Promise<T>): Promise<T> {
    const run = s.tail.then(fn);
    s.tail = run.catch(() => undefined);
    return run;
  }
  async #record(s: OpenProject, line: JournalLine, next: Project, stacks: Stacks, event: { origin: string; patches: Patch[] }): Promise<void> {
    const text = JSON.stringify(line);
    // A crash of CUT cannot lose this; only a power cut within the next save interval could. Syncing every line would make edits feel slow.
    const { size } = await s.journal.stat();
    try { await s.journal.appendFile(`${text}\n`); } catch (e) { await s.journal.truncate(size).catch(() => undefined); throw e; } // a full disk must not leave half a line
    s.project = next;
    s.rev = line.rev;
    s.undo = stacks.undo;
    s.redo = stacks.redo;
    s.recovered = false;
    this.#o.events.emit({ type: 'project', projectId: s.id, rev: s.rev, origin: event.origin, ...(text.length <= EVENT_PATCH_LIMIT && { patches: event.patches }) });
    s.timer ??= setTimeout(() => {
      s.timer = undefined;
      this.#exclusive(s, () => this.#save(s)).catch((e) => {
        this.#o.log(`Saving ${s.id} failed.`, e);
        this.#o.events.emit({ type: 'notice', level: 'error', projectId: s.id, message: `“${s.project.name}” could not be saved: ${messageOf(e)} Your changes are kept in its journal and saving is tried again with the next change.` });
      });
    }, this.#o.saveDelayMs ?? 2000);
  }

  /**
   * Applies an edit. `undoable: false` is for facts about the source (proxies, transcripts) that a person would not expect
   * to undo; it still becomes undoable if it touches data an undo step refers to.
   */
  async change(id: string, label: string, recipe: (draft: Project) => void, o: { origin: Origin; undoable?: boolean; baseRev?: number; id?: string }): Promise<{ project: Project } & PatchResult> {
    const s = await this.#get(id);
    return this.#exclusive(s, async () => {
      if (o.id && s.known.has(o.id)) return { project: s.project, rev: s.rev, known: true };
      if (o.baseRev !== undefined && o.baseRev !== s.rev) throw new UserError('This project changed in the meantime.', { status: 409, hint: 'Reload the project, then repeat the edit.', extra: { rev: s.rev } });
      const made = edit(s.project, label, recipe).change;
      if (!made.patches.length) return { project: s.project, rev: s.rev };
      // Through JSON first, so memory holds exactly what a replay from disk would produce.
      const { patches, inverse } = JSON.parse(JSON.stringify({ patches: made.patches, inverse: made.inverse })) as { patches: Patch[]; inverse: Patch[] };
      const at = new Date().toISOString();
      const next = applyEntry(s.project, patches, at);
      if (next.id !== s.id) throw new UserError('An edit cannot change which project it belongs to.');
      if (o.origin !== 'system' && patches.some((p) => p.path[0] === 'sequences' || p.path[0] === 'captures' || p.path[0] === 'assets')) assertLocksKept(s.project, next, o.origin !== 'user');
      // Only what a page sends is checked: it may have been worked out on a project that has moved on.
      if (o.baseRev !== undefined) assertSound(s.project, next, patches);
      const entry: HistoryEntry = { id: o.id ?? newId('chg'), at, origin: o.origin, label, patches, inverse };
      const undoable = o.undoable !== false || collidesWithHistory(s, patches);
      await this.#record(s, { t: 'do', rev: s.rev + 1, undoable, entry }, next, undoable ? push(s, entry) : s, { origin: o.origin, patches });
      s.known.add(entry.id);
      return { project: s.project, rev: s.rev };
    });
  }

  /** An edit made in the browser. The inverse is worked out here rather than trusted, so undo always leads back to where this was. */
  async patch(id: string, r: PatchRequest): Promise<PatchResult> {
    if (r.patches.some((p) => p.path.length === 0)) throw new UserError('An edit cannot replace the whole project.');
    try {
      const { rev, known } = await this.change(id, r.label, (d) => { applyChange(d, r.patches); }, { origin: r.origin ?? 'user', baseRev: r.baseRev, id: r.id });
      return { rev, ...(known && { known }) };
    } catch (e) {
      if (e instanceof Error && (/^The project file is damaged at/.test(e.message) || /\[Immer\]|Cannot (read|set) properties/.test(e.message))) {
        throw new UserError('That edit would damage the project, so it was not applied.', { status: 422, hint: e.message.replace('The project file is damaged at', 'Problem at'), cause: e });
      }
      throw e;
    }
  }

  async step(id: string, direction: 'undo' | 'redo'): Promise<ProjectPayload> {
    const s = await this.#get(id);
    await this.#exclusive(s, async () => {
      const from = direction === 'undo' ? s.undo : s.redo;
      const entry = from[from.length - 1];
      if (!entry) throw new UserError(`There is nothing to ${direction}.`, { status: 409 });
      const patches = direction === 'undo' ? entry.inverse : entry.patches;
      const at = new Date().toISOString();
      await this.#record(s, { t: direction, rev: s.rev + 1, at }, applyEntry(s.project, patches, at), direction === 'undo' ? undone(s) : redone(s), { origin: direction, patches });
    });
    return this.payload(id);
  }

  // ── saving ──

  async #save(s: OpenProject): Promise<void> {
    clearTimeout(s.timer);
    s.timer = undefined;
    // Order matters: the journal may only be emptied once both files contain everything in it.
    await writeAtomic(join(s.dir, 'project.cut'), JSON.stringify({ ...s.project, saved: { rev: s.rev } }));
    await writeAtomic(join(s.dir, 'history.json'), JSON.stringify({ rev: s.rev, undo: s.undo, redo: s.redo }));
    await s.journal.truncate(0);
    s.savedRev = s.rev;
    this.#o.onSaved?.(s.id, s.project);
  }
  async save(id: string): Promise<void> { const s = await this.#get(id); await this.#exclusive(s, () => this.#save(s)); }

  async #release(s: OpenProject): Promise<void> {
    await this.#exclusive(s, async () => { if (s.savedRev !== s.rev) await this.#save(s); clearTimeout(s.timer); });
    await s.journal.close();
    this.#open.delete(s.id);
  }
  async close(): Promise<void> {
    for (const p of [...this.#open.values()]) {
      const s = await p.catch(() => null);
      if (s) await this.#release(s).catch((e) => this.#o.log(`Saving ${s.id} while closing failed; its journal is kept.`, e));
    }
  }

  // ── versions ──

  async versions(id: string): Promise<VersionInfo[]> {
    const dir = this.dir(id); // without opening the project: versions matter most when it cannot be opened
    const files = (await readdir(join(dir, 'versions')).catch(() => [] as string[])).filter((f) => f.endsWith('.json'));
    const list = await Promise.all(files.map((f) => readJson<VersionInfo>(join(dir, 'versions', f)).catch(() => null)));
    return list.filter((v): v is VersionInfo => v !== null).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  async addVersion(id: string, label: string, auto: boolean): Promise<VersionInfo> {
    const s = await this.#get(id);
    const list = await this.versions(id);
    // Nothing has changed since the last snapshot, so an automatic one would only be clutter.
    if (auto && list[0]?.rev === s.rev) return list[0];
    const { project, rev } = s;
    const info: VersionInfo = { id: newId('ver'), label, createdAt: new Date().toISOString(), rev, auto, cuts: project.cuts.length };
    const folder = join(s.dir, 'versions');
    await mkdir(folder, { recursive: true });
    await writeAtomic(join(folder, `${info.id}.cut`), JSON.stringify(project));
    await writeAtomic(join(folder, `${info.id}.json`), JSON.stringify(info)); // written last: a version without it does not exist
    for (const old of list.filter((v) => v.auto).slice(AUTO_VERSIONS_KEPT - 1)) await Promise.all([rm(join(folder, `${old.id}.json`), { force: true }), rm(join(folder, `${old.id}.cut`), { force: true })]);
    return info;
  }
  async version(id: string, versionId: string): Promise<Project> {
    const dir = this.dir(id);
    const raw = isId(versionId) ? await readJson(join(dir, 'versions', `${versionId}.cut`)) : null;
    if (!raw) throw notFound('That version');
    return withoutMarks(openProject(raw));
  }
  /**
   * Puts a version back as one undoable change. Where files are on this computer is kept from today, since that is not a creative choice.
   * Which recording is used is one: an asset that had another file behind it gets that one back, with its own working files.
   */
  async restore(id: string, versionId: string): Promise<ProjectPayload> {
    const old = await this.version(id, versionId);
    if (await this.#isDamaged(id)) return this.#replaceDamaged(id, old);
    const label = (await this.versions(id)).find((v) => v.id === versionId)?.label ?? 'earlier version';
    await this.addVersion(id, `Before restoring “${label}”`, true);
    await this.change(id, `Restore “${label}”`, (d) => {
      const now = JSON.parse(JSON.stringify(d)) as Project;
      for (const [k, a] of Object.entries(old.assets)) if (now.assets[k] && (!a.file.hash || !now.assets[k].file.hash || a.file.hash === now.assets[k].file.hash)) old.assets[k] = { ...a, file: now.assets[k].file, derived: { ...a.derived, ...now.assets[k].derived }, offline: now.assets[k].offline };
      const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = old;
      const draft = d as unknown as Record<string, unknown>;
      for (const key of Object.keys(now)) if (!(key in old)) delete draft[key];
      for (const [key, value] of Object.entries(rest)) if (stableStringify(value) !== stableStringify(now[key as keyof Project])) draft[key] = value;
    }, { origin: 'system' });
    return this.payload(id);
  }

  #isDamaged(id: string): Promise<boolean> { return this.#get(id).then(() => false, (e) => { if (e instanceof UserError && e.status === 422) return true; throw e; }); }
  /** Starts again from a version when the project file itself cannot be read. The unreadable files are set aside, not deleted. */
  async #replaceDamaged(id: string, version: Project): Promise<ProjectPayload> {
    const dir = this.dir(id), stamp = Date.now();
    for (const f of ['project.cut', 'journal.jsonl', 'history.json']) if (await exists(join(dir, f))) await rename(join(dir, f), join(dir, `damaged-${stamp}-${f}`));
    await writeAtomic(join(dir, 'project.cut'), JSON.stringify({ ...version, saved: { rev: 0 } }));
    return this.payload(id);
  }

  // ── whole projects ──

  async duplicate(id: string): Promise<ProjectPayload> {
    const s = await this.#get(id);
    const copy = await this.#exclusive(s, async () => {
      const at = new Date().toISOString();
      const project: Project = { ...structuredClone(s.project), id: newId('prj'), name: `${s.project.name} copy`, createdAt: at, updatedAt: at };
      const dir = await this.#writeNew(project);
      const skip = new Set(['project.cut', 'journal.jsonl', 'history.json', 'versions', 'cache', 'exports']), leftover = /\.tmp$|^(journal-)?damaged-/;
      // On APFS and btrfs this shares the blocks, so copying gigabytes of proxies is instant and free.
      for (const name of await readdir(s.dir)) if (!skip.has(name) && !leftover.test(name)) await cp(join(s.dir, name), join(dir, name), { recursive: true, mode: constants.COPYFILE_FICLONE });
      return project.id;
    });
    return this.payload(copy);
  }
  async moveToTrash(id: string): Promise<string> {
    const dir = this.dir(id);
    if (!(await this.#isDamaged(id))) await this.#release(await this.#get(id));
    const gone = Promise.reject<OpenProject>(notFound('That project'));
    gone.catch(() => undefined);
    this.#open.set(id, gone); // nobody may reopen it while its folder moves
    try {
      await mkdir(this.trash, { recursive: true });
      const to = join(this.trash, `${id}~${Date.now()}`);
      await rename(dir, to);
      this.demos.forget(id);
      return to;
    } finally { this.#open.delete(id); }
  }
  async listTrash(): Promise<{ entry: string; id: string; name: string; trashedAt: string }[]> {
    const names = await readdir(this.trash).catch(() => [] as string[]);
    const list = await Promise.all(names.map(async (entry) => {
      const [id, ms] = entry.split('~');
      const raw = await readJson<{ name?: string }>(join(this.trash, entry, 'project.cut')).catch(() => null);
      return raw && ms ? { entry, id, name: raw.name ?? id, trashedAt: new Date(Number(ms)).toISOString() } : null;
    }));
    return list.filter((x) => x !== null).sort((a, b) => (a.trashedAt < b.trashedAt ? 1 : -1));
  }
  async restoreFromTrash(entry: string): Promise<ProjectPayload> {
    const found = (await this.listTrash()).find((t) => t.entry === entry);
    if (!found) throw notFound('That deleted project');
    const dir = this.dir(found.id);
    if (await exists(join(dir, 'project.cut'))) throw new UserError('A project with the same id already exists.', { status: 409 });
    // Pictures that were still being drawn while it was deleted leave a folder without a project in it.
    if (await exists(dir)) await rename(dir, join(this.trash, `${found.id}~leftover-${Date.now()}`));
    await rename(join(this.trash, entry), dir);
    return this.payload(found.id);
  }
  modified(id: string): Promise<number> { return stat(join(this.dir(id), 'project.cut')).then((s) => s.mtimeMs); }
}
