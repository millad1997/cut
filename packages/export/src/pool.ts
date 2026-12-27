import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { abortError, MediaError } from '@cut/media';
import type { Chunk } from './plan.ts';
import type { FromWorker, ToWorker, WorkerInit } from './worker.ts';

const ENTRY = fileURLToPath(new URL('./worker.ts', import.meta.url));

/** The video encoder failed, so another encoder may still work. */
export class EncoderError extends MediaError {}

export interface PoolOptions {
  init: WorkerInit; workers: number; signal?: AbortSignal;
  outFor(c: Chunk): string;
  /** Total frames finished so far across all chunks. */
  onFrames(done: number): void;
}

/** Renders the chunks with several processes. Returns warnings. The first real failure stops everything; a crashed process gets one retry. */
export async function renderChunks(chunks: Chunk[], o: PoolOptions): Promise<string[]> {
  if (o.signal?.aborted) throw abortError();
  if (!chunks.length) return [];
  const waiting = [...chunks], warnings = new Set<string>(), retried = new Set<number>(), progress = new Map<number, number>();
  const children = new Set<ChildProcess>();
  let finished = 0;
  const report = () => o.onFrames([...progress.values()].reduce((a, b) => a + b, 0));

  try {
    await new Promise<void>((resolve, reject) => {
      const stop = () => reject(abortError());
      o.signal?.addEventListener('abort', stop, { once: true });
      const start = () => {
        // No inherited flags: a debugger port or test loader from the parent would break the child.
        const child = fork(ENTRY, [], { execArgv: ['--disable-warning=ExperimentalWarning'], serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
        children.add(child);
        let current: Chunk | null = null, stderr = '';
        const say = (m: ToWorker) => child.send(m, (e) => { if (e) child.kill('SIGKILL'); });
        const next = () => {
          current = waiting.shift() ?? null;
          if (current) say({ type: 'chunk', chunk: current, out: o.outFor(current) });
          else child.disconnect();
        };
        child.stderr!.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-4096); });
        child.on('message', (m: FromWorker) => {
          switch (m.type) {
            case 'ready': m.warnings.forEach((w) => warnings.add(w)); next(); break;
            case 'frame': progress.set(m.chunk, m.done); report(); break;
            case 'chunk':
              m.warnings.forEach((w) => warnings.add(w));
              current = null;
              if (++finished === chunks.length) resolve(); else next();
              break;
            case 'error': reject(m.encoder ? new EncoderError(m.message, { hint: m.hint, detail: m.detail }) : new MediaError(m.message, { hint: m.hint, detail: m.detail })); break;
          }
        });
        child.once('error', (e) => reject(new MediaError(`A render process could not start: ${e.message}`)));
        child.once('exit', (code, signal) => {
          children.delete(child);
          if (code === 0 && !current) return;
          const failure = new MediaError(`A render process stopped unexpectedly (${signal ?? `exit ${code}`})${reason(stderr)}`, { hint: 'Finished parts are kept, so rendering again continues from here. If it repeats, close other apps to free memory.', detail: stderr });
          if (!current || retried.has(current.index)) return reject(failure);
          retried.add(current.index);
          progress.delete(current.index);
          waiting.unshift(current);
          start();
        });
        say(o.init);
      };
      for (let i = 0; i < Math.min(o.workers, chunks.length); i++) start();
    });
    return [...warnings];
  } finally {
    await Promise.all([...children].map((c) => new Promise<void>((r) => { if (c.exitCode !== null || c.signalCode) return r(); c.once('exit', () => r()); c.kill('SIGKILL'); })));
  }
}

/** The line of a crash report that says what happened. */
function reason(stderr: string): string {
  const lines = stderr.split('\n').map((l) => l.trim()).filter((l) => l && !/^(at |Node\.js v)/.test(l));
  const line = lines.find((l) => /^\w*(Error|FATAL)\b/.test(l)) ?? lines.at(-1);
  return line ? `: ${line}` : '.';
}
