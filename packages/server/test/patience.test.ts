import { expect, test } from 'vitest';
import type { Writer } from '@cut/core';
import { patient, SlowWriterError } from '../src/patience.ts';

const writer = (ms: number, honest = true): Writer & { calls: number } => {
  const w = { id: 'w', label: 'w', local: true, calls: 0, json: (o: { signal?: AbortSignal }) => { w.calls++; return new Promise<never>((ok, no) => { const t = setTimeout(() => ok('done' as never), ms); if (honest) o.signal?.addEventListener('abort', () => { clearTimeout(t); no(o.signal!.reason); }); }); } };
  return w;
};
const ask = { system: '', prompt: '', schema: {} };

test('a slow writer is given up once and never waited for again', async () => {
  const w = writer(10_000, false), p = patient(w, { callMs: 60, totalMs: 200 }), began = Date.now();
  await expect(p.json(ask)).rejects.toBeInstanceOf(SlowWriterError);
  await expect(p.json(ask)).rejects.toBeInstanceOf(SlowWriterError);
  expect(w.calls).toBe(1);
  expect(Date.now() - began).toBeLessThan(1000);
});
test('a quick writer works, and cancelling the job still counts as cancelling', async () => {
  const p = patient(writer(5), { callMs: 500, totalMs: 1000 });
  await expect(p.json(ask)).resolves.toBe('done');
  const stop = new AbortController(), slow = patient(writer(5000), { callMs: 3000, totalMs: 3000 }).json({ ...ask, signal: stop.signal });
  stop.abort(new Error('cancelled'));
  await expect(slow).rejects.toThrow('cancelled');
});
