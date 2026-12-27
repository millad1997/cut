import type { ServerResponse } from 'node:http';
import type { Job, ServerEvent } from '@cut/core';

const JOB_INTERVAL_MS = 100;
const HEARTBEAT_MS = 15_000;
/** A tab that stopped reading (asleep, or paused in a debugger) is dropped; it reconnects and gets a fresh snapshot. */
const MAX_BACKLOG = 8 * 1024 * 1024;

/** Fan-out of server events. Job progress is limited to about ten updates a second per job; the latest state always arrives. */
export class EventHub {
  readonly #listeners = new Set<(e: ServerEvent) => void>();
  readonly #jobs = new Map<string, { last: number; timer?: NodeJS.Timeout; next?: Job }>();
  readonly #streams = new Set<ServerResponse>();

  subscribe(fn: (e: ServerEvent) => void): () => void { this.#listeners.add(fn); return () => this.#listeners.delete(fn); }
  emit(e: ServerEvent): void { for (const fn of [...this.#listeners]) fn(e); }

  job(job: Job, o: { now?: boolean } = {}): void {
    const slot = this.#jobs.get(job.id) ?? { last: 0 };
    this.#jobs.set(job.id, slot);
    const wait = slot.last + JOB_INTERVAL_MS - Date.now();
    if (o.now || wait <= 0) {
      clearTimeout(slot.timer);
      slot.timer = undefined;
      slot.last = Date.now();
      this.emit({ type: 'job', job: structuredClone(job) });
      if (job.finishedAt) this.#jobs.delete(job.id);
      return;
    }
    slot.next = job;
    slot.timer ??= setTimeout(() => { slot.timer = undefined; if (slot.next) this.job(slot.next, { now: true }); }, wait);
  }

  /** Serves one browser tab. `snapshot` brings it up to date before live events start. */
  stream(res: ServerResponse, snapshot: ServerEvent[]): void {
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive', 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
    const send = (e: ServerEvent) => {
      if (res.writableLength > MAX_BACKLOG) { res.destroy(); return; }
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    res.write('retry: 1000\n\n');
    snapshot.forEach(send);
    const stop = this.subscribe(send);
    const beat = setInterval(() => res.write(': still here\n\n'), HEARTBEAT_MS);
    this.#streams.add(res);
    res.on('error', () => undefined); // the tab went away mid-write; `close` follows
    res.on('close', () => { stop(); clearInterval(beat); this.#streams.delete(res); });
  }

  close(): void {
    for (const s of this.#jobs.values()) clearTimeout(s.timer);
    for (const s of this.#streams) s.end();
    this.#listeners.clear();
  }
}
