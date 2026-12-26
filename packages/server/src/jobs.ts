/**
 * The job queue. Jobs live in SQLite so nothing is forgotten when CUT stops: queued jobs start again, running ones come
 * back as `interrupted` and continue when the user says so. A task keeps notes for that in its `memo`.
 */
import type { DatabaseSync } from 'node:sqlite';
import { newId, type Job, type JobKind, type JobStage, type JobState, type Progress } from '@cut/core';
import { describeError, isAbort, messageOf, notFound, UserError } from './errors.ts';
import type { EventHub } from './events.ts';

export type Lane = 'render' | 'analysis' | 'light';
export interface TaskSpec {
  lane: Lane;
  /** Resuming continues from finished work instead of starting over. Only such tasks can be paused. */
  resumable: boolean;
  run(t: TaskContext): Promise<void>;
}
export interface StageSpec { id: string; label: string; /** Relative share of the work, used only for the overall bar. */ weight?: number }
export interface TaskContext {
  readonly id: string;
  readonly projectId: string;
  readonly input: Record<string, unknown>;
  readonly signal: AbortSignal;
  /** Survives a restart. */
  readonly memo: Record<string, unknown>;
  remember(patch: Record<string, unknown>): void;
  title(text: string): void;
  /** May be called again when more is known; rows that already exist keep their state. */
  stages(list: StageSpec[]): void;
  update(stageId: string, patch: Partial<Pick<JobStage, 'state' | 'detail' | 'label'>> & { progress?: number | null }): void;
  /** Runs `fn` as one stage, with a line below it for each step that `fn` reports. The stage fails with the error's own message, and the error is passed on. */
  step<T>(stageId: string, fn: (progress: Progress) => Promise<T>): Promise<T>;
  skip(stageId: string, why: string): void;
  /** Adds to `job.result` and publishes it, so finished parts are usable before the whole job is. */
  result(patch: Record<string, unknown>): void;
  /** Something worth telling the user that did not stop the job. Kept in `result.warnings`. */
  warn(message: string): void;
}

type StopReason = 'cancel' | 'pause' | 'shutdown';
/** The abort reason. Shaped like any other AbortError so collaborators that rethrow it behave normally. */
class Stopped extends Error {
  readonly why: StopReason;
  constructor(why: StopReason) { super('Cancelled.'); this.name = 'AbortError'; this.why = why; }
}
interface Live { job: Job; task: string; memo: Record<string, unknown>; /** False until the running task has listed its stages, so rows of an earlier run are replaced. */ listed?: boolean; stop?: AbortController; settled?: Promise<void>; weights: Map<string, number>; savedAt: number; /** The database does not have its latest state yet. */ unsaved?: boolean; from: { at: number; progress: number } }

const FINISHED: JobState[] = ['done', 'failed', 'cancelled'];
const SAVE_EVERY_MS = 1000;
const KEEP_FINISHED = 300;
const RETRY_SAVE_MS = 5000;
const now = () => new Date().toISOString();

export interface JobQueueOptions { db: DatabaseSync; events: EventHub; tasks: Record<string, TaskSpec>; limits: Record<Lane, number>; log(message: string, error?: unknown): void; /** Called when work begins, and again when the last running job has ended. */ onWorking?(working: boolean): void }

export class JobQueue {
  readonly #o: JobQueueOptions;
  /** Every job that is not finished, plus the ones finished since the server started. */
  readonly #live = new Map<string, Live>();
  #working = false;
  #closing = false;
  /** Set while something could not be written down, for example on a full disk. The jobs carry on from memory meanwhile. */
  #retry?: NodeJS.Timeout;
  /** The database is gone. A task that ignored its signal must not crash on its way out. */
  #closed = false;

  constructor(o: JobQueueOptions) {
    this.#o = o;
    const rows = o.db.prepare(`SELECT task, job, memo FROM jobs WHERE state NOT IN ('done','failed','cancelled') ORDER BY created_at, rowid`).all() as { task: string; job: string; memo: string }[];
    for (const r of rows) {
      const live = this.#track(JSON.parse(r.job) as Job, r.task, JSON.parse(r.memo));
      if (live.job.state !== 'running') continue;
      this.#settleStages(live, 'waiting');
      this.#set(live, 'interrupted', { error: { message: 'CUT stopped while this was running.', hint: live.job.resumable ? 'Resume to continue with the parts that were already finished.' : 'Resume to start it again.', retryable: true } });
    }
    o.db.prepare(`DELETE FROM jobs WHERE state IN ('done','failed','cancelled') AND id NOT IN (SELECT id FROM jobs ORDER BY created_at DESC LIMIT ?)`).run(KEEP_FINISHED);
  }
  /** Starts work left over from last time. Separate from the constructor so the server can finish wiring itself up. */
  start(): void { this.#pump(); }

  add(o: { task: string; kind: JobKind; title: string; projectId?: string; input: Record<string, unknown> }): Job {
    const spec = this.#o.tasks[o.task];
    if (!spec) throw new Error(`No task called ${o.task}`);
    const job: Job = { id: newId('job'), ...(o.projectId && { projectId: o.projectId }), kind: o.kind, title: o.title, state: 'queued', progress: null, stages: [], createdAt: now(), input: o.input, resumable: spec.resumable };
    const live = this.#track(job, o.task, {});
    this.#publish(live, true);
    setImmediate(() => this.#pump());
    return structuredClone(job);
  }

  list(projectId?: string): Job[] {
    const rows = this.#o.db.prepare(`SELECT id, job FROM jobs WHERE (?1 IS NULL OR project_id = ?1) ORDER BY created_at DESC, rowid DESC LIMIT 200`).all(projectId ?? null) as { id: string; job: string }[];
    const unknown = [...this.#live.values()].filter((l) => l.unsaved && (!projectId || l.job.projectId === projectId) && !rows.some((r) => r.id === l.job.id)).reverse();
    return [...unknown.map((l) => structuredClone(l.job)), ...rows.map((r) => structuredClone(this.#live.get(r.id)?.job) ?? (JSON.parse(r.job) as Job))];
  }
  get(id: string): Job { return structuredClone(this.#find(id).job); }
  /** What a newly opened tab needs: unfinished jobs, and those that finished while it may have been reconnecting. */
  snapshot(): Job[] { return [...this.#live.values()].filter((l) => !FINISHED.includes(l.job.state) || Date.now() - Date.parse(l.job.finishedAt!) < 10 * 60_000).map((l) => structuredClone(l.job)); }

  cancel(id: string): Job {
    const l = this.#find(id);
    if (l.stop) this.#stop(l, 'cancel');
    else if (!FINISHED.includes(l.job.state)) this.#set(l, 'cancelled', { finishedAt: now() });
    else throw new UserError(`This job is already ${l.job.state}.`, { status: 409 });
    return structuredClone(l.job);
  }
  pause(id: string): Job {
    const l = this.#find(id);
    if (l.job.state !== 'running' && l.job.state !== 'queued') throw new UserError(`Only a job that is waiting or running can be paused. This one is ${l.job.state}.`, { status: 409 });
    if (l.stop) {
      if (!l.job.resumable) throw new UserError('This kind of job cannot be paused, because it would have to start over.', { status: 409, hint: 'Let it finish, or cancel it.' });
      this.#stop(l, 'pause');
    } else this.#set(l, 'paused');
    return structuredClone(l.job);
  }
  /** Continues a paused or interrupted job, and tries a failed or cancelled one again. Finished parts are kept. */
  resume(id: string): Job {
    const l = this.#find(id);
    if (l.stop || l.job.state === 'queued') throw new UserError('This job is already on its way.', { status: 409 });
    if (l.job.state === 'done') throw new UserError('This job is already done.', { status: 409 });
    delete l.job.finishedAt;
    l.settled = undefined;
    this.#set(l, 'queued', { error: undefined, etaSec: undefined });
    setImmediate(() => this.#pump());
    return structuredClone(l.job);
  }

  /** Resolves when the job stops running, whatever the outcome. */
  async settled(id: string): Promise<Job> {
    const l = this.#find(id);
    while (l.job.state === 'queued' || l.stop) await (l.settled ?? new Promise((r) => setTimeout(r, 5)));
    return structuredClone(l.job);
  }
  async cancelProject(projectId: string): Promise<void> {
    const mine = [...this.#live.values()].filter((l) => l.job.projectId === projectId && !FINISHED.includes(l.job.state));
    for (const l of mine) this.cancel(l.job.id);
    await Promise.all(mine.map((l) => l.settled));
  }
  async close(waitMs = 8000): Promise<void> {
    this.#closing = true;
    const running = [...this.#live.values()].filter((l) => l.stop);
    for (const l of running) this.#stop(l, 'shutdown');
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all(running.map((l) => l.settled)), new Promise((r) => { timer = setTimeout(r, waitMs); })]);
    clearTimeout(timer);
    clearTimeout(this.#retry);
    if (this.#retry) this.#saveRest();
    this.#closed = true;
  }

  // ── running ──

  #track(job: Job, task: string, memo: Record<string, unknown>): Live {
    const live: Live = { job, task, memo, weights: new Map(), savedAt: 0, from: { at: 0, progress: 0 } };
    this.#live.set(job.id, live);
    return live;
  }
  #find(id: string): Live {
    const live = this.#live.get(id);
    if (live) return live;
    const r = this.#o.db.prepare('SELECT task, job, memo FROM jobs WHERE id=?').get(id) as { task: string; job: string; memo: string } | undefined;
    if (!r) throw notFound('That job');
    return this.#track(JSON.parse(r.job) as Job, r.task, JSON.parse(r.memo));
  }
  #stop(l: Live, reason: StopReason): void {
    if (l.stop!.signal.aborted) return;
    for (const s of l.job.stages) if (s.state === 'running') s.detail = 'Stopping…';
    l.stop!.abort(new Stopped(reason));
    this.#publish(l, true);
  }

  #pump(): void {
    if (!this.#closing) this.#startWaiting();
    const working = [...this.#live.values()].some((l) => l.stop);
    if (working !== this.#working) { this.#working = working; this.#o.onWorking?.(working); }
  }
  #startWaiting(): void {
    const busy: Record<Lane, number> = { render: 0, analysis: 0, light: 0 };
    for (const l of this.#live.values()) if (l.stop) busy[this.#o.tasks[l.task].lane]++;
    for (const l of this.#live.values()) {
      if (l.job.state !== 'queued' || l.stop) continue;
      const spec = this.#o.tasks[l.task];
      if (!spec) { this.#set(l, 'failed', { finishedAt: now(), error: { message: 'This kind of job no longer exists in this version of CUT.', retryable: false } }); continue; }
      if (busy[spec.lane] >= this.#o.limits[spec.lane]) continue;
      busy[spec.lane]++;
      l.settled = this.#run(l, spec);
    }
  }

  async #run(l: Live, spec: TaskSpec): Promise<void> {
    const stop = (l.stop = new AbortController());
    l.from = { at: Date.now(), progress: 0 };
    l.job.progress = null;
    l.listed = false;
    this.#set(l, 'running', { startedAt: l.job.startedAt ?? now(), error: undefined });
    let outcome: { state: JobState; patch?: Partial<Job> };
    try {
      await spec.run(this.#context(l, stop.signal));
      outcome = { state: 'done', patch: { progress: 1, finishedAt: now() } };
      this.#settleStages(l, 'done');
    } catch (e) {
      // Once stopped, whatever comes out is a consequence of stopping: some collaborators have their own word for it.
      if (stop.signal.aborted) {
        if (!isAbort(e) && !/cancel|stop|abort/i.test(String(e))) this.#o.log(`Job “${l.job.title}” reported this while stopping.`, e);
        const reason = (stop.signal.reason as Stopped).why;
        this.#settleStages(l, reason === 'cancel' ? 'skipped' : 'waiting');
        outcome = reason === 'cancel' ? { state: 'cancelled', patch: { finishedAt: now() } }
          : reason === 'pause' ? { state: 'paused' }
          : { state: 'interrupted', patch: { error: { message: 'CUT was closed while this was running.', hint: 'Resume to continue.', retryable: true } } };
      } else {
        const d = describeError(e);
        if (d.unexpected) this.#o.log(`Job “${l.job.title}” failed.`, e);
        this.#settleStages(l, 'failed', d.message);
        outcome = { state: 'failed', patch: { finishedAt: now(), error: { message: d.message, ...(d.hint && { hint: d.hint }), retryable: d.retryable } } };
      }
    }
    l.stop = undefined;
    l.job.etaSec = undefined;
    this.#set(l, outcome.state, outcome.patch);
    this.#pump();
  }

  #context(l: Live, signal: AbortSignal): TaskContext {
    const { job } = l;
    const find = (id: string): JobStage => { const s = job.stages.find((x) => x.id === id); if (!s) throw new Error(`Unknown stage ${id}`); return s; };
    const update: TaskContext['update'] = (id, patch) => {
      if (signal.aborted) return;
      const s = find(id), before = s.state;
      if (patch.state === 'done') { delete s.progress; delete s.detail; }
      const { progress, ...rest } = patch;
      Object.assign(s, rest);
      if (progress === null) delete s.progress; else if (progress !== undefined) s.progress = Math.min(1, Math.max(0, progress));
      this.#measure(l);
      this.#publish(l, s.state !== before);
    };
    /** Collaborators name their own sub-stages. Each becomes a visible row, so no bar ever jumps backwards. */
    const follow = (id: string): Progress => {
      let row = id;
      return (p) => {
        if (signal.aborted) return;
        const parent = find(id);
        if (parent.state !== 'running') return; // a last report that arrives after the work was handed over
        const own = `${id}/${p.stage}`;
        if (p.stage !== id && !job.stages.some((s) => s.id === own)) {
          const after = job.stages.findLastIndex((s) => s.id === id || s.id.startsWith(`${id}/`));
          job.stages.splice(after + 1, 0, { id: own, label: p.label ?? p.stage, state: 'running' });
        }
        const next = p.stage === id ? id : own;
        if (row !== next && row !== id) { const old = job.stages.find((s) => s.id === row); if (old?.state === 'running') { old.state = 'done'; delete old.progress; delete old.detail; } }
        row = next;
        if (next !== id && p.label) parent.detail = p.label;
        update(next, { state: 'running', progress: p.progress ?? null, detail: p.detail, ...(p.label && next !== id && { label: p.label }) });
      };
    };
    return {
      id: job.id, projectId: job.projectId ?? '', input: job.input, signal, memo: l.memo,
      remember: (patch) => { Object.assign(l.memo, patch); this.#save(l); },
      title: (text) => { job.title = text; this.#publish(l, true); },
      stages: (list) => {
        l.weights = new Map(list.map((s) => [s.id, s.weight ?? 1]));
        const known = l.listed ? job.stages : [];
        job.stages = list.flatMap(({ id, label }) => {
          const rows = known.filter((s) => s.id === id || s.id.startsWith(`${id}/`));
          return rows.length ? rows : [{ id, label, state: 'waiting' as const }];
        });
        l.listed = true;
        this.#publish(l, true);
      },
      update,
      step: async (id, fn) => {
        signal.throwIfAborted();
        update(id, { state: 'running' });
        try {
          const value = await fn(follow(id));
          job.stages = job.stages.filter((s) => !s.id.startsWith(`${id}/`)); // a finished stage needs one line, not its whole story
          update(id, { state: 'done' });
          return value;
        } catch (e) {
          if (!signal.aborted) for (const s of job.stages) if (s.state === 'running' && (s.id === id || s.id.startsWith(`${id}/`))) update(s.id, { state: 'failed', progress: null, detail: describeError(e).message });
          throw e;
        }
      },
      skip: (id, why) => update(id, { state: 'skipped', progress: null, detail: why }),
      result: (patch) => { job.result = { ...job.result, ...patch }; this.#publish(l, true); },
      warn: (message) => { const list = (job.result?.warnings as string[] | undefined) ?? []; if (!list.includes(message)) { job.result = { ...job.result, warnings: [...list, message] }; this.#publish(l, true); } },
    };
  }

  /** Overall progress is finished stages plus the measured part of running ones. With nothing measurable it stays null. */
  #measure(l: Live): void {
    let total = 0, done = 0, measured = false;
    for (const s of l.job.stages) {
      const w = l.weights.get(s.id) ?? 0;
      total += w;
      if (s.state === 'done' || s.state === 'skipped' || s.state === 'failed') done += w;
      else if (s.state === 'running' && s.progress !== undefined && w) { done += w * s.progress; measured = true; }
    }
    const waitingOnUnknown = l.job.stages.some((s) => s.state === 'running' && l.weights.has(s.id)) && !measured;
    const p = total && !waitingOnUnknown ? done / total : null;
    l.job.progress = p === null ? null : Math.max(p, l.job.progress ?? 0);
    if (p === null) { l.job.etaSec = undefined; return; }
    if (!l.from.progress) l.from = { at: Date.now(), progress: p || 1e-6 };
    const seconds = (Date.now() - l.from.at) / 1000, gained = p - l.from.progress;
    l.job.etaSec = seconds > 3 && gained > 0.03 ? Math.round((seconds * (1 - p)) / gained) : undefined;
  }

  #settleStages(l: Live, state: 'done' | 'failed' | 'skipped' | 'waiting', detail?: string): void {
    for (const s of l.job.stages) {
      if (s.state === 'running') { s.state = state; delete s.progress; if (detail) s.detail = detail; else delete s.detail; } else if (s.state === 'waiting' && state !== 'waiting') s.state = 'skipped';
    }
  }
  #set(l: Live, state: JobState, patch: Partial<Job> = {}): void { Object.assign(l.job, { state }, patch); this.#publish(l, true); }
  #publish(l: Live, important = false): void {
    if (important || Date.now() - l.savedAt > SAVE_EVERY_MS) this.#save(l);
    this.#o.events.job(l.job, { now: important });
  }
  #save(l: Live): void {
    if (this.#closed) return;
    l.savedAt = Date.now();
    try { this.#write(l); } catch (e) {
      // Losing a note about a job must not stop the job, and least of all the ones that wait behind it.
      l.unsaved = true;
      if (this.#retry) return;
      this.#o.log('A job could not be written to the database. CUT keeps it in memory and tries again.', e);
      this.#o.events.emit({ type: 'notice', level: 'error', message: `CUT cannot write to its database (${messageOf(e)}). Jobs carry on, but would be forgotten if CUT stopped now. Check that the disk has free space.` });
      const again = () => { this.#retry = this.#saveRest() ? undefined : setTimeout(again, RETRY_SAVE_MS).unref(); };
      this.#retry = setTimeout(again, RETRY_SAVE_MS).unref();
    }
  }
  /** Writes down what could not be written before. Returns false while that still fails. */
  #saveRest(): boolean {
    try { for (const l of this.#live.values()) if (l.unsaved) this.#write(l); return true; } catch { return false; }
  }
  #write(l: Live): void {
    this.#o.db.prepare(`INSERT INTO jobs (id, project_id, task, state, created_at, job, memo) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state, job=excluded.job, memo=excluded.memo`)
      .run(l.job.id, l.job.projectId ?? null, l.task, l.job.state, l.job.createdAt, JSON.stringify(l.job), JSON.stringify(l.memo));
    l.unsaved = false;
  }
}
