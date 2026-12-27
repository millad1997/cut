/** Leave to change a site: kept beside the projects, asked before every request, and never brought back by anything but a person. */
import { cp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import type { Job, ServerEvent } from '@cut/core';
import { capture, fakeStudio, harness, quiet, type Harness } from './helpers.ts';

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });
const DEMO = 'http://localhost:5173', stopped = { sentence: '“Add” did not work, probably because CUT only reads sites and refused POST /api; if localhost:5173 is only a demo, mark it as one CUT may change and read it again.', origin: DEMO, canAllow: true };
const site = { url: `${DEMO}/`, title: 'List', productName: 'List', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01T00:00:00Z' };
type May = (origin: string) => boolean;
interface Asked { mayChange: May; signal: AbortSignal }

/** A server whose website studio does what `work` does. */
async function start(work: (o: Asked) => Promise<void> = async () => {}): Promise<{ id: string; run(path: string, body?: object): Promise<Job>; job(path: string, body?: object): Promise<Job>; marks(id?: string): Promise<string[]>; mark(allow: boolean, url?: string, id?: string): Promise<{ status: number; body: any }> }> {
  h = await harness({ services: { ...quiet,
    website: {
      studio: fakeStudio('website', []),
      analyzeSite: async (o: Asked) => { await work(o); return { site, captures: [capture('c1', `${DEMO}/`)], evidence: [], notes: [stopped.sentence], stopped }; },
      recapture: async (o: Asked) => { await work(o); return { captures: [], changes: [{ captureId: 'c1', status: 'failed', detail: `${stopped.sentence} The earlier shot was kept.` }], evidence: [], withdrawn: [], notes: [stopped.sentence], stopped }; },
    },
  } as never });
  const { id } = (await h.call('POST', '/api/projects', { name: 'Demo' })).body.project;
  const job = async (path: string, body: object = {}): Promise<Job> => (await h!.call('POST', `/api/projects/${id}/${path}`, body)).body;
  return {
    id, job, run: async (path, body) => h!.finish(await job(path, body)),
    marks: async (of = id) => (await h!.call('GET', `/api/projects/${of}/demo-sites`)).body.demoSites,
    mark: (allow, url = DEMO, of = id) => h!.call('PUT', `/api/projects/${of}/demo-sites`, { url, allow }),
  };
}

test('a mark reaches both ways of opening a site, for exactly its address, and what was refused comes back with the job', async () => {
  const seen: boolean[][] = [], s = await start(async ({ mayChange }) => { seen.push([DEMO, 'http://localhost:3000', 'http://127.0.0.1:5173'].map(mayChange)); });
  const read = await s.run('site', { url: DEMO });
  expect(read.result).toMatchObject({ stopped, warnings: expect.arrayContaining([stopped.sentence]) });
  expect((await s.mark(true, `${DEMO}/tasks?x=1`)).body).toEqual({ demoSites: [DEMO], stopped: 0 });
  await s.run('site', { url: DEMO });
  const again = await s.run('recapture');
  expect(seen).toEqual([[false, false, false], [true, false, false], [true, false, false]]);
  expect(again.result!.warnings, 'said once').toEqual([stopped.sentence]);
});

test('only sites of this computer and the private network can be marked', async () => {
  const s = await start();
  for (const url of ['https://example.com', 'http://8.8.8.8', 'file:///etc', 'nonsense']) expect(await s.mark(true, url), url).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^Only a site on this computer/) } });
  for (const url of ['http://shop.dev.localhost:3000', 'http://[fd00::1]:3000/', 'http://nas.lan/x']) expect((await s.mark(true, url)).status, url).toBe(200);
  expect((await s.marks()).sort()).toEqual(['http://[fd00::1]:3000', 'http://nas.lan', 'http://shop.dev.localhost:3000']);
  expect((await s.mark(true, DEMO, 'prj_nobody')).status).toBe(404);
});

test('taking it back ends the work that uses it before the answer is given', async () => {
  const asked: { at: number; ok: boolean }[] = []; let ended = 0;
  const s = await start((o) => new Promise((_, no) => {
    const every = setInterval(() => asked.push({ at: Date.now(), ok: o.mayChange(DEMO) }), 5);
    o.signal.addEventListener('abort', () => setTimeout(() => { clearInterval(every); ended = Date.now(); no(o.signal.reason); }, 120), { once: true });
  }));
  const events: ServerEvent[] = [];
  h!.server.app.events.subscribe((e) => { if (e.type === 'demo-sites') events.push(e); });
  await s.mark(true);
  const job = await s.job('site', { url: DEMO });
  await expect.poll(() => asked.some((a) => a.ok)).toBe(true);
  const from = Date.now(), r = await s.mark(false), answered = Date.now();
  expect(r.body).toEqual({ demoSites: [], stopped: 1 });
  expect(ended, 'the work had ended by then').toBeGreaterThan(0);
  expect(answered).toBeGreaterThanOrEqual(ended);
  expect(asked.filter((a) => a.at > from + 60).some((a) => a.ok), 'and could change nothing while it ended').toBe(false);
  expect((await h!.finish(job)).state).toBe('cancelled');
  expect(events).toEqual([{ type: 'demo-sites', projectId: s.id, demoSites: [DEMO] }, { type: 'demo-sites', projectId: s.id, demoSites: [] }]);
});

test('work on another site goes on, and a mark given meanwhile does not count for it', async () => {
  const other = 'http://localhost:3000'; let letGo = () => {}, may: May = () => true;
  const s = await start((o) => { may = o.mayChange; return new Promise((ok) => { letGo = ok; }); });
  await s.mark(true);
  const job = await s.job('site', { url: other });
  await expect.poll(() => h!.server.app.jobs.get(job.id).state).toBe('running');
  await expect.poll(() => may('x')).toBe(false);
  await s.mark(true, other);
  expect([may(DEMO), may(other)]).toEqual([true, false]);
  expect((await s.mark(false)).body.stopped).toBe(0);
  letGo();
  expect((await h!.finish(job)).state).toBe('done');
});

test('neither undo, nor an older version, nor a copy, nor a folder from elsewhere brings it back', async () => {
  const s = await start(), change = async (value: unknown) => { const { rev } = await h!.project(s.id); return h!.call('POST', `/api/projects/${s.id}/patch`, { baseRev: rev, label: 'Old way', patches: [{ op: 'add', path: ['settings', 'demoSites'], value }] }); };
  await s.mark(true);
  const version = (await h!.call('POST', `/api/projects/${s.id}/versions`, { label: 'Good cut' })).body;
  await h!.call('PATCH', `/api/projects/${s.id}`, { name: 'Renamed' });
  await s.mark(false);
  await h!.call('POST', `/api/projects/${s.id}/undo`);
  await h!.call('POST', `/api/projects/${s.id}/versions/${version.id}/restore`);
  expect(await s.marks()).toEqual([]);

  await s.mark(true);
  const copy = (await h!.call('POST', `/api/projects/${s.id}/duplicate`)).body.project.id;
  expect(await s.marks(copy)).toEqual([]);
  // The way it used to be stored gives no leave any more, and leaves the file.
  await change([DEMO]);
  expect((await h!.project(s.id)).project.settings).not.toHaveProperty('demoSites');
  await h!.server.close();
  const at = (id: string) => join(h!.home, 'projects', id, 'project.cut'), raw = JSON.parse(await readFile(at(copy), 'utf8'));
  await cp(join(h!.home, 'projects', copy), join(h!.home, 'projects', 'prj_from_elsewhere'), { recursive: true });
  for (const id of [copy, 'prj_from_elsewhere']) await writeFile(at(id), JSON.stringify({ ...raw, settings: { ...raw.settings, demoSites: [DEMO] } }));
  await h!.restart();
  for (const id of [copy, 'prj_from_elsewhere']) { expect((await h!.project(id)).project.settings, id).not.toHaveProperty('demoSites'); expect(await s.marks(id), id).toEqual([]); }
  expect(await s.marks(), 'a restart changes nothing').toEqual([DEMO]);

  const { trashed } = (await h!.call('DELETE', `/api/projects/${s.id}`)).body;
  await h!.call('POST', `/api/trash/${trashed.split('/').at(-1)}/restore`);
  expect(await s.marks(), 'nor does the bin').toEqual([]);
});
