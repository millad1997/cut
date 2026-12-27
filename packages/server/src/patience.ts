/**
 * Better wording is a bonus, a finished video is the point. Each job gives the writer a fixed amount of waiting; after that
 * the studios are told it is too slow here and use CUT's own lines, which are already true and usable.
 */
import type { Writer } from '@cut/core';

const setting = Number(process.env.CUT_WRITER_PATIENCE);
export const PATIENCE = { callMs: 40_000, totalMs: Number.isFinite(setting) && setting > 0 ? setting * 1000 : 90_000 };

export class SlowWriterError extends Error { constructor() { super('it was too slow on this computer just now'); this.name = 'SlowWriterError'; } }

export function patient(writer: Writer, limits = PATIENCE): Writer {
  let left = limits.totalMs;
  return {
    ...writer,
    async json<T>(o: Parameters<Writer['json']>[0]): Promise<T> {
      o.signal?.throwIfAborted();
      if (left <= 0) throw new SlowWriterError();
      const stop = new AbortController(), forward = () => stop.abort(o.signal?.reason), began = Date.now();
      o.signal?.addEventListener('abort', forward, { once: true });
      let late = false, timer: NodeJS.Timeout | undefined;
      try {
        // Raced rather than only aborted: a busy inference process may take a while to notice that nobody is waiting.
        return await Promise.race([
          writer.json<T>({ ...o, signal: stop.signal }),
          new Promise<never>((_, no) => { timer = setTimeout(() => { late = true; no(new SlowWriterError()); stop.abort(); }, Math.min(limits.callMs, left)); }),
        ]);
      } finally {
        clearTimeout(timer);
        o.signal?.removeEventListener('abort', forward);
        left -= Date.now() - began;
        if (late) left = 0; // one miss is enough: the next line would wait just as long
      }
    },
  };
}
