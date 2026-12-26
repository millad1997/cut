import { get } from 'node:http';
import type { Job, ServerEvent } from '@cut/core';
import { afterEach, expect, test } from 'vitest';
import { fakeExporter, fakeStudio, harness, idea, plan, quiet, type Harness } from './helpers.ts';

let h: Harness;
afterEach(() => h.dispose());

/** A project with one finished cut, ready to render. */
async function withCut(): Promise<{ id: string; sequenceId: string; cutId: string }> {
  const id = (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string;
  const made = plan('i', 'tiktok');
  await h.server.app.store.change(id, 'Make', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); d.ideas.push(idea('i', 'website', 1)); }, { origin: 'director' });
  return { id, sequenceId: made.cut.sequenceId, cutId: made.cut.id };
}
const until = async (check: () => boolean | Promise<boolean>) => { for (let i = 0; i < 600; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error('Timed out waiting.'); };
const state = async (id: string): Promise<Job> => ((await h.call('GET', '/api/jobs')).body as Job[]).find((j) => j.id === id)!;

test('a render reports measured progress, publishes its file and tells every tab', async () => {
  h = await harness({ services: { ...quiet, exporter: fakeExporter({ frameMs: 12 }) } });
  const c = await withCut();
  const events: ServerEvent[] = [];
  h.server.app.events.subscribe((e) => events.push(e));
  const job = (await h.call('POST', `/api/projects/${c.id}/render`, { sequenceId: c.sequenceId, cutId: c.cutId, settings: { quality: 'high' } })).body as Job;
  expect(job).toMatchObject({ state: 'queued', kind: 'render', resumable: true });
  const done = await h.finish(job);
  expect(done).toMatchObject({ state: 'done', progress: 1, stages: [{ id: 'render', state: 'done' }] });
  const [record] = (await h.call('GET', `/api/projects/${c.id}/exports`)).body;
  expect(record).toMatchObject({ cutId: c.cutId, settings: { quality: 'high', container: 'mp4', music: 'full' } });
  expect(done.result).toEqual({ exports: [record.id] });
  expect(events.some((e) => e.type === 'export' && e.export.id === record.id)).toBe(true);
  const progress = events.filter((e) => e.type === 'job' && e.job.state === 'running').map((e) => (e as { job: Job }).job.progress).filter((x) => x !== null);
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  expect((await h.call('POST', `/api/projects/${c.id}/render`, { sequenceId: 'nope' })).status).toBe(404);
});

test('cancel stops a running render; retry finishes it', async () => {
  h = await harness({ services: { ...quiet, exporter: fakeExporter({ frameMs: 15 }) } });
  const c = await withCut();
  const job = (await h.call('POST', `/api/projects/${c.id}/render`, { sequenceId: c.sequenceId })).body as Job;
  await until(async () => (await state(job.id)).progress! > 0.2);
  await h.call('POST', `/api/jobs/${job.id}/cancel`);
  expect(await h.finish(job)).toMatchObject({ state: 'cancelled', stages: [{ state: 'skipped' }] });
  expect((await h.call('GET', `/api/projects/${c.id}/exports`)).body).toEqual([]);
  expect((await h.call('POST', `/api/jobs/${job.id}/cancel`)).status).toBe(409);
  expect((await h.call('POST', `/api/jobs/${job.id}/retry`)).body.state).toBe('queued');
  expect((await h.finish(job)).state).toBe('done');
  expect((await h.call('POST', '/api/jobs/nope/cancel')).status).toBe(404);
});

test('pause and resume continue a batch where it stopped', async () => {
  const seen: { sequenceId: string; quality: string; project: never }[] = [];
  h = await harness({ services: { ...quiet, website: { studio: fakeStudio('website', []) }, exporter: fakeExporter({ frameMs: 6, seen: seen as never }) } });
  const id = (await h.call('POST', '/api/projects', {})).body.project.id as string;
  await h.server.app.store.change(id, 'Ideas', (d) => { d.ideas = ['a', 'b', 'c'].map((x, i) => idea(x, 'website', 3 - i)); d.captures = {}; d.sites = [{ url: 'http://localhost:9/', title: 't', productName: 'p', interactive: true, capturedAt: '', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], pages: [], claims: [] }]; }, { origin: 'system' });
  const job = (await h.call('POST', `/api/projects/${id}/make`, { platforms: ['tiktok', 'reels', 'shorts'], quality: 'draft' })).body as Job;
  await until(async () => ((await state(job.id)).result?.exports as string[] | undefined)?.length === 1 && seen.length === 2);
  await h.call('POST', `/api/jobs/${job.id}/pause`);
  await until(async () => (await state(job.id)).state === 'paused');

  await h.restart();
  expect((await state(job.id)).state).toBe('paused');
  await h.call('POST', `/api/jobs/${job.id}/resume`);
  const done = await h.finish(job);
  expect(done.state).toBe('done');
  expect(done.result!.exports).toHaveLength(3);
  expect(seen).toHaveLength(4); // three cuts, plus the one that was interrupted halfway
  expect((await h.project(id)).project.cuts).toHaveLength(3); // directed once
});

test('running jobs come back as interrupted after a restart and queued ones carry on', async () => {
  h = await harness({ services: { ...quiet, exporter: fakeExporter({ frameMs: 25 }) }, concurrency: { render: 1 } });
  const c = await withCut();
  const start = async () => (await h.call('POST', `/api/projects/${c.id}/render`, { sequenceId: c.sequenceId })).body as Job;
  const [first, second] = [await start(), await start()];
  await until(async () => (await state(first.id)).state === 'running');
  expect((await state(second.id)).state).toBe('queued');
  await h.restart();
  expect(await state(first.id)).toMatchObject({ state: 'interrupted', error: { retryable: true } });
  expect((await h.finish(second)).state).toBe('done');
  await h.call('POST', `/api/jobs/${first.id}/resume`);
  const done = await h.finish(first);
  expect(done.state).toBe('done');
  expect(done.error).toBeUndefined();
});

test('a job of a kind that cannot continue refuses to pause', async () => {
  h = await harness({ services: { ...quiet, website: { analyzeSite: (o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(Object.assign(new Error('Stopped before the site was finished.'), { code: 'cancelled' })))) } } });
  const id = (await h.call('POST', '/api/projects', {})).body.project.id as string;
  const job = (await h.call('POST', `/api/projects/${id}/site`, { url: 'localhost:9' })).body as Job;
  expect((await h.call('POST', `/api/projects/${id}/site`, { url: 'http://localhost:9/' })).body.id).toBe(job.id); // a double click does not start it twice
  await until(async () => (await state(job.id)).state === 'running');
  expect((await h.call('POST', `/api/jobs/${job.id}/pause`)).status).toBe(409);
  await h.call('DELETE', `/api/projects/${id}`); // deleting the project cancels its work first
  expect((await state(job.id)).state).toBe('cancelled');
});

test('events: a snapshot on connect, about ten updates a second per job, and the final state always arrives', async () => {
  h = await harness({ port: 0, services: { ...quiet, exporter: { exportKit: async (k) => { for (let i = 0; i < 200; i++) { k.onProgress({ frame: i, total: 200, stage: 'Drawing', fps: 0 }); await new Promise((r) => setTimeout(r, 3)); } throw new Error('The disk went away.'); } } } });
  const c = await withCut();
  const address = await h.server.listen();
  const job = (await h.call('POST', `/api/projects/${c.id}/render`, { sequenceId: c.sequenceId })).body as Job;
  const got: ServerEvent[] = [];
  const req = get(`${address}/api/events`, (res) => {
    let rest = '';
    res.setEncoding('utf8').on('data', (s: string) => { const parts = (rest + s).split('\n\n'); rest = parts.pop()!; for (const x of parts) if (x.startsWith('data: ')) got.push(JSON.parse(x.slice(6)) as ServerEvent); });
  });
  req.on('error', () => undefined);
  const t0 = Date.now();
  await h.finish(job);
  const seconds = (Date.now() - t0) / 1000;
  await until(() => got.some((e) => e.type === 'job' && e.job.state === 'failed'));
  const updates = got.filter((e) => e.type === 'job' && e.job.id === job.id);
  expect(updates.length).toBeGreaterThan(3);
  expect(updates.length).toBeLessThan(seconds * 10 + 8);
  expect((updates[updates.length - 1] as { job: Job }).job.error).toMatchObject({ message: 'The disk went away.', retryable: true });

  const late: ServerEvent = await new Promise((resolve) => { const r = get(`${address}/api/events`, (res) => { let s = ''; res.on('data', (b) => { s += b; const m = /data: (.*)\n\n/.exec(s); if (m) { resolve(JSON.parse(m[1]) as ServerEvent); r.destroy(); } }); }); r.on('error', () => undefined); });
  expect(late).toMatchObject({ type: 'job', job: { id: job.id, state: 'failed' } });
  req.destroy();
});
