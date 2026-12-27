/** The CUT side of the protocol: starts an inference process when needed, restarts it after a crash, and lets it go when idle. */
import { fork, type ChildProcess } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { abortError, SpeechError, throwIfAborted } from '../errors.ts';
import type { Reply, Request } from './protocol.ts';

export interface WorkerOptions {
  /** Used in messages: “The transcriber stopped unexpectedly.” */
  name: string;
  /** Models stay loaded this long after the last request. */
  idleMs: number;
  /** How long a cancelled request may take to finish before the process is ended. */
  graceMs?: number;
  env?: Record<string, string>;
}
interface Task { op: string; args: unknown; signal?: AbortSignal; ok(v: unknown): void; no(e: Error): void }

export class Worker {
  private child: ChildProcess | null = null;
  private queue: Task[] = [];
  private busy = false;
  private nextId = 1;
  private idle: NodeJS.Timeout | undefined;
  private log = '';
  private readonly entry: URL;
  private readonly o: WorkerOptions;
  constructor(entry: URL, o: WorkerOptions) { this.entry = entry; this.o = o; }

  get running(): boolean { return this.child !== null; }

  call<T>(op: string, args: unknown, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(abortError());
    let leave = () => {};
    return new Promise<T>((ok, no) => {
      const task: Task = { op, args, signal, ok: ok as (v: unknown) => void, no };
      leave = () => { const i = this.queue.indexOf(task); if (i >= 0) { this.queue.splice(i, 1); no(abortError()); } };
      signal?.addEventListener('abort', leave, { once: true });
      this.queue.push(task);
      void this.pump();
    }).finally(() => signal?.removeEventListener('abort', leave));
  }

  /** Ends the process now. Waiting requests start a new one. */
  stop(): void {
    clearTimeout(this.idle);
    const c = this.child;
    this.child = null;
    c?.kill('SIGKILL');
  }

  private async pump(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    clearTimeout(this.idle);
    try {
      for (let t = this.queue.shift(); t; t = this.queue.shift()) {
        try { t.ok(await this.run(t)); } catch (e) { t.no(e as Error); }
      }
    } finally { this.busy = false; }
    this.child?.unref(); this.child?.channel?.unref();
    this.idle = setTimeout(() => this.stop(), this.o.idleMs);
    this.idle.unref();
  }

  private async run(t: Task): Promise<unknown> {
    for (let tries = 0; ; tries++) {
      throwIfAborted(t.signal);
      const r = await this.send(t);
      if ('value' in r) return r.value;
      if ('error' in r) throw r.error;
      // The process died. One restart covers a stray crash; a second means this input does it every time.
      if (tries) throw new SpeechError(`${this.o.name} stopped unexpectedly (${r.died}).`, { hint: r.died === 'SIGKILL' ? 'The computer probably ran out of memory. Close other apps and try again.' : `Try again. If it keeps happening, run “./cut doctor”.${lastLine(this.log)}` });
    }
  }

  private send(t: Task): Promise<{ value: unknown } | { error: Error } | { died: string }> {
    const child = this.child ?? this.start(), id = this.nextId++;
    child.ref(); child.channel?.ref();
    return new Promise((done) => {
      let timer: NodeJS.Timeout | undefined;
      const finish = (r: { value: unknown } | { error: Error } | { died: string }) => {
        clearTimeout(timer);
        child.off('message', onMessage); child.off('exit', onExit); child.off('error', onError);
        t.signal?.removeEventListener('abort', onAbort);
        done(t.signal?.aborted ? { error: abortError() } : r);
      };
      const onMessage = (m: Reply) => { if (m.id === id) finish(m.ok ? { value: m.value } : { error: new SpeechError(m.message, { hint: m.hint }) }); };
      const onExit = (code: number | null, sig: string | null) => { if (this.child === child) this.child = null; finish({ died: sig ?? `code ${code}` }); };
      const onError = (e: Error) => { if (this.child === child) this.child = null; finish({ error: new SpeechError(`${this.o.name} could not be started: ${e.message}`) }); };
      const onAbort = () => { timer = setTimeout(() => this.stop(), this.o.graceMs ?? 1500); };
      child.on('message', onMessage); child.once('exit', onExit); child.once('error', onError);
      t.signal?.addEventListener('abort', onAbort, { once: true });
      child.send({ id, op: t.op, args: t.args } satisfies Request, (e) => { if (e) child.kill('SIGKILL'); });
    });
  }

  private start(): ChildProcess {
    this.log = '';
    // execArgv is emptied so that debugger and test-runner flags do not reach the child.
    const child = fork(fileURLToPath(this.entry), [], { execArgv: ['--disable-warning=ExperimentalWarning'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'], env: { ...process.env, ...this.o.env } });
    for (const s of [child.stdout, child.stderr]) {
      s?.on('data', (b: Buffer) => { this.log = (this.log + b).slice(-4000); });
      (s as unknown as { unref?(): void } | null)?.unref?.();
    }
    child.once('exit', () => { if (this.child === child) this.child = null; });
    this.child = child;
    return child;
  }
}

const lastLine = (log: string): string => { const l = log.trim().split('\n').at(-1); return l ? ` Last message: ${l.slice(0, 200)}` : ''; };

/** Leaves room for the browser and the encoder; more than six threads brings speech models little. */
export function speechThreads(): number {
  const set = Number(process.env.CUT_SPEECH_THREADS);
  return Number.isInteger(set) && set > 0 ? set : Math.max(1, Math.min(6, Math.floor(availableParallelism() / 2)));
}
