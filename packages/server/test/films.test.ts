import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeSequence, makeTrack, newId, type CutPlan, type Job } from '@cut/core';
import type { FilmOptions, StillSet } from '@cut/film';
import { afterEach, expect, test } from 'vitest';
import type { ServiceOverrides } from '../src/index.ts';
import { composeAt, stillMark } from '../src/pipelines/film.ts';
import { capture, fakeExporter, harness, plan, quiet, text, type Harness } from './helpers.ts';

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });

/** Like the real one, ids follow from what is asked for, so the same question gives the same film. */
const fakeFilm = (asked: FilmOptions[] = []): NonNullable<ServiceOverrides['film']> => ({
  plan: async (_ctx, o) => {
    asked.push(o);
    const p: CutPlan = plan(`film:${o.kind}`, 'web', `Pickday: ${o.kind}`), id = `seq_${o.kind}_${o.size!.width}x${o.size!.height}_${o.variation}`;
    const film = makeSequence({ id, name: p.cut.name, ...o.size!, duration: 90, role: 'film', tracks: [makeTrack('visual', 'Scenes', [text(newId('clip'), 0, 90)])] });
    return { cut: { ...p.cut, id: `cut_${id}`, sequenceId: id }, sequences: [film], assets: [] };
  },
  thumbnails: async (): Promise<StillSet> => {
    const s = (id: string) => makeSequence({ id, name: id, width: 1920, height: 1080, duration: 90, role: 'film', tracks: [makeTrack('visual', 'Scene', [text(newId('clip'), 0, 90)])] });
    return { stills: [{ label: 'The device', sequenceId: 'st1', frame: 89, width: 1920, height: 1080 }, { label: 'The answer', sequenceId: 'st2', frame: 40, width: 1920, height: 1080 }], sequences: [s('st1'), s('st2')], assets: [], warnings: [] };
  },
});
const start = async (film = fakeFilm(), exporter = fakeExporter()) => {
  h = await harness({ services: { ...quiet, film, exporter: { ...exporter, renderStill: async (o) => Buffer.from(`${o.sequenceId}@${o.frame}`) }, renderer: { RENDERER_VERSION: 'r' } } });
  const id = (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string;
  return id;
};
const withSite = async (id: string) => { await h!.server.app.store.change(id, 'Read site', (d) => { d.sites.push({ url: 'http://localhost:9/', title: 'Dates', productName: 'Pickday', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01' }); d.captures.c1 = capture('c1'); }, { origin: 'system', undoable: false }); };
const make = async (id: string, body: object) => { const r = await h!.call<Job>('POST', `/api/projects/${id}/films`, body); expect(r.status, JSON.stringify(r.body)).toBe(200); return h!.finish(r.body); };

test('a film is composed at 1080 lines and drawn larger for 4K', () => {
  expect(composeAt({ width: 3840, height: 2160 })).toEqual({ size: { width: 1920, height: 1080 }, scale: 2 });
  expect(composeAt({ width: 2160, height: 2700 })).toEqual({ size: { width: 1080, height: 1350 }, scale: 2 });
  expect(composeAt({ width: 1080, height: 1920 }).scale).toBe(1);
});

test('a launch film arrives with its file and its stills, as one step that can be undone', async () => {
  const seen: { sequenceId: string; quality: string }[] = [], id = await start(fakeFilm(), fakeExporter({ seen: seen as never }));
  await withSite(id);
  const job = await make(id, { kind: 'launch', size: { width: 3840, height: 2160 }, targetSec: [26, 34], quality: 'draft' });
  expect(job.state, JSON.stringify(job.error)).toBe('done');
  const { project, undoLabel } = await h!.project(id);
  expect(project.cuts.map((c) => c.ideaId)).toEqual(['film:launch']);
  expect(stillMark(project.sequences.st1)).toEqual({ frame: 89, label: 'The device' });
  expect(undoLabel).toBe('Make “Pickday: launch”');
  const [file] = (await h!.call('GET', `/api/projects/${id}/exports`)).body;
  expect(file.settings.scale).toBe(2);
  const stills = file.sidecars.filter((s: { kind: string }) => s.kind === 'cover').map((s: { file: string }) => s.file);
  expect(stills).toEqual([expect.stringMatching(/stills\/the-device-1920x1080\.png$/), expect.stringMatching(/stills\/the-answer-1920x1080\.png$/)]);
  expect(await readFile(join(h!.home, 'projects', id, stills[0]), 'utf8')).toBe('st1@89');
  await h!.call('POST', `/api/projects/${id}/undo`);
  const back = (await h!.project(id)).project;
  expect([back.cuts.length, Object.keys(back.sequences).length]).toEqual([0, 0]);
});

test('asking again gives another take, another size gives the same take, and a number still in use is passed over', async () => {
  const asked: FilmOptions[] = [], id = await start(fakeFilm(asked));
  await withSite(id);
  await make(id, { kind: 'teaser' }); await make(id, { kind: 'teaser' }); await make(id, { kind: 'teaser', size: { width: 1080, height: 1920 } });
  expect(asked.map((o) => [o.size!.width, o.variation])).toEqual([[1920, 0], [1920, 1], [1080, 0]]);
  await h!.server.app.store.change(id, 'Remove', (d) => { d.cuts.splice(0, 1); }, { origin: 'user' }); // its timeline is still there
  expect((await make(id, { kind: 'teaser' })).state).toBe('done');
  expect(asked.at(-1)!.variation).toBe(2);
});

test('stills can be made without a film, keep the user’s changes, and are handed out as the project has them now', async () => {
  const id = await start();
  await withSite(id);
  expect((await make(id, { kind: 'stills' })).state).toBe('done');
  await h!.server.app.store.change(id, 'Edit', (d) => { d.sequences.st1.name = 'Mine'; }, { origin: 'user' });
  await make(id, { kind: 'stills' });
  expect((await h!.project(id)).project.sequences.st1.name).toBe('Mine');
  const r = await h!.call('GET', `/api/projects/${id}/films/stills/st2`);
  expect([r.status, r.raw.toString(), r.headers['content-type']]).toEqual([200, 'st2@40', 'image/png']);
  expect(r.headers['content-disposition']).toContain('the-answer-1920x1080.png');
  expect((await h!.call('GET', `/api/projects/${id}/films/stills/nope`)).status).toBe(404);
});

test('a film needs a website, a sensible length and a shape', async () => {
  const id = await start(), post = (body: object) => h!.call('POST', `/api/projects/${id}/films`, body);
  expect((await post({ kind: 'launch' })).body).toEqual({ error: 'A film is directed from a website, and this project has none yet.', hint: 'Paste an address first.' });
  await withSite(id);
  expect((await post({ kind: 'launch', targetSec: [80, 90] })).body.error).toBe('A launch film runs 20 to 45 seconds.');
  expect((await post({ kind: 'launch', size: { width: 3840, height: 400 } })).status).toBe(400);
  expect((await post({ kind: 'epic' })).status).toBe(400);
});

test('a film that was stopped goes on with the direction it already has', async () => {
  const asked: FilmOptions[] = [], id = await start(fakeFilm(asked), fakeExporter({ frameMs: 60 }));
  await withSite(id);
  const job = (await h!.call<Job>('POST', `/api/projects/${id}/films`, { kind: 'launch' })).body;
  for (let i = 0; i < 100 && !(await h!.project(id)).project.cuts.length; i++) await new Promise((r) => setTimeout(r, 10));
  await h!.restart();
  expect(h!.server.app.jobs.get(job.id).state).toBe('interrupted');
  await h!.call('POST', `/api/jobs/${job.id}/resume`);
  expect((await h!.finish(job)).state).toBe('done');
  expect(asked).toHaveLength(1);
  expect((await h!.call('GET', `/api/projects/${id}/exports`)).body).toHaveLength(1);
});
