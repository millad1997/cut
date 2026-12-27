import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Worker } from '../src/engine/worker.ts';

let dir: string, w: Worker;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'cut-worker-')); w = new Worker(new URL('./echo-child.ts', import.meta.url), { name: 'The test engine', idleMs: 200, graceMs: 100 }); });
afterEach(() => { w.stop(); rmSync(dir, { recursive: true, force: true }); });

it('answers in order from one process and lets it go when idle', async () => {
  const r = await Promise.all([1, 2, 3].map((x) => w.call<{ x: number; pid: number }>('echo', x)));
  expect(r.map((x) => x.x)).toEqual([1, 2, 3]); expect(new Set(r.map((x) => x.pid)).size).toBe(1);
  await expect.poll(() => w.running, { timeout: 3000 }).toBe(false);
  expect(await w.call('echo', 4)).toMatchObject({ x: 4 });
});
it('passes on messages and hints', async () => { await expect(w.call('fail', 0)).rejects.toMatchObject({ message: 'The file is damaged.', hint: 'Export it again.' }); });
it('restarts after a crash and repeats the request', async () => { expect(await w.call('crashOnce', join(dir, 'flag'))).toBe('recovered'); });
it('gives up on a request that always crashes, says so, and serves the next one', async () => {
  const bad = w.call('crash', 0), next = w.call('echo', 'still here');
  await expect(bad).rejects.toMatchObject({ message: 'The test engine stopped unexpectedly (code 3).', hint: expect.stringContaining('bad input at 0x42') });
  expect(await next).toMatchObject({ x: 'still here' });
});
it('cancels a request that blocks its process, without touching the queue', async () => {
  const stop = new AbortController(), t = Date.now();
  await w.call('echo', 0);
  const slow = w.call('block', 20_000, stop.signal), next = w.call('echo', 'next');
  setTimeout(() => stop.abort(), 50);
  await expect(slow).rejects.toMatchObject({ name: 'AbortError' });
  expect(await next).toMatchObject({ x: 'next' }); expect(Date.now() - t).toBeLessThan(10_000);
});
it('drops a cancelled request that has not started', async () => {
  const stop = new AbortController(), first = w.call('sleep', 100), second = w.call('echo', 2, stop.signal);
  stop.abort();
  await expect(second).rejects.toMatchObject({ name: 'AbortError' }); await first;
});
