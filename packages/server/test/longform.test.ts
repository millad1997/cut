import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project, ProjectPayload } from '@cut/core';
import { keepPart, keptParts, longform, setStatus, type Longform } from '@cut/footage/long/model.ts';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { talk } from '../../footage/test/helpers.ts';
import { fakeExporter, harness, type Harness } from './helpers.ts';

const TALK: [string, string, number?][] = [
  ['h', 'Why do you open the shop at four in the morning?', 1.6], ['g', 'Because of the nurses. The hospital changes shift at five and um nobody else sells breakfast.', 0.3], ['g', 'In the first year I opened at seven and threw away half my bread every single day.', 1.9], ['g', 'Now I sell out before the sun comes up.', 0.6],
  ['h', 'What is the worst thing that ever happened with a wedding cake?', 2.4], ['g', 'I delivered a wedding cake to the wrong wedding in the same street.', 0.4], ['g', 'Then the phone rang and it was the other bride.', 0.8], ['h', 'No!', 0.3], ['g', 'I ran back in, but the guests had already cut the cake.', 0.7], ['g', 'So I sent forty croissants and a very long apology.', 0.9],
];
let h: Harness, id: string;
const at = (rest: string) => `/api/projects/${id}/longform${rest}`, now = async () => (await h.project(id)).project, long = (p: Project): Longform => longform(p);
beforeEach(async () => {
  h = await harness({ services: { exporter: fakeExporter(), speech: { createWriter: async () => null, createNarrator: async () => null } } });
  id = (await h.call<ProjectPayload>('POST', '/api/projects', { name: 'Episode' })).body.project.id;
  const m = talk(TALK), { dir } = await h.server.app.store.read(id);
  await mkdir(join(dir, 'derived/a'), { recursive: true }); await writeFile(join(dir, 'derived/a/analysis.json'), JSON.stringify(m.analyses.a));
  await h.server.app.store.change(id, 'Add', (d) => { d.assets = structuredClone(m.assets); d.transcripts = structuredClone(m.transcripts); }, { origin: 'system', undoable: false });
});
afterEach(() => h.dispose());
/** An edit the page makes itself, sent the way the page sends it. */
const edit = async (label: string, recipe: (d: Project) => void) => { await h.server.app.store.change(id, label, recipe, { origin: 'user' }); };

test('selects, master, cleanup and making them, from one request each', async () => {
  const found = await h.call('POST', at('/selects'), { count: 5, targetSec: [10, 40] });
  expect(found.status).toBe(200); expect(long(found.body.project).selects!.items.length).toBe(2); expect(found.body.undoLabel).toBe('Find selects');
  const opened = await h.call('POST', at('/master'), { assetId: 'a' }), seq = opened.body.sequenceId;
  expect((await now()).sequences[seq].role).toBe('master'); expect((await h.call('POST', at('/master'), { assetId: 'a' })).body.sequenceId).toBe(seq);
  const was = (await now()).sequences[seq].duration, clean = await h.call('POST', at(`/master/${seq}/cleanup`), { level: 'tight' });
  expect(clean.body.cleanup.removed).toBeGreaterThan(1); expect((await now()).sequences[seq].duration).toBeLessThan(was);
  await h.call('POST', at(`/master/${seq}/cleanup`), { level: 'none' }); expect((await now()).sequences[seq].duration).toBe(was);
  const s = long(await now()).selects!.items[0];
  await edit('Approve', (d) => setStatus(d, s.id, 'approved'));
  const job = await h.finish((await h.call('POST', at('/shorts'), { selectIds: [s.id], platforms: ['tiktok'], quality: 'draft' })).body);
  expect(job.error).toBeUndefined(); expect(job.state).toBe('done');
  const p = await now(), cut = p.cuts.find((c) => c.id === (job.result!.cutIds as string[])[0])!, own = p.sequences[cut.sequenceId];
  expect(own.parent!.sequenceId).toBe(seq); expect(own.markers.find((m) => m.data?.excerpt)!.data!.excerpt).toMatchObject({ assetId: 'a', t0: s.t0, t1: s.t1 }); expect(long(p).selects!.items[0].cutIds).toEqual([cut.id]);
  // Asking again keeps what was approved, and the master can change without touching the excerpt.
  await h.call('POST', at('/selects'), { count: 5, targetSec: [10, 40] }); expect(long(await now()).selects!.items[0]).toMatchObject({ id: s.id, status: 'approved', cutIds: [cut.id] });
  const before = JSON.stringify(own.tracks), parent = own.parent!; await h.call('POST', at(`/master/${seq}/cleanup`), { level: 'tight' });
  const later = (await now()).sequences[cut.sequenceId]; expect(JSON.stringify(later.tracks)).toBe(before); expect(later.parent!.to - later.parent!.from).toBeLessThan(parent.to - parent.from + 1);
});

test('an excerpt is made again without touching what was approved, or anything else', async () => {
  await h.call('POST', at('/selects'), { count: 2, targetSec: [10, 40] });
  const ids = long(await now()).selects!.items.map((s) => s.id), made = await h.finish((await h.call('POST', at('/shorts'), { selectIds: ids, platforms: ['tiktok'], quality: 'draft' })).body);
  expect(made.state).toBe('done');
  const [one, two] = made.result!.cutIds as string[], seq = (p: Project, c: string) => p.sequences[p.cuts.find((x) => x.id === c)!.sequenceId];
  await edit('Approve parts', (d) => { for (const k of ['trims', 'captions', 'music', 'framing'] as const) keepPart(d, seq(d, one).id, k, true); });
  const before = await now(); expect(keptParts(seq(before, one))).toEqual(['trims', 'captions', 'music', 'framing']);
  const again = await h.finish((await h.call('POST', at(`/shorts/${one}/again`), { quality: 'draft' })).body), after = await now();
  expect(again.error).toBeUndefined(); expect(again.result!.compared).toEqual({ trims: 'same', captions: 'same', music: 'same', framing: 'same' });
  expect(JSON.stringify(seq(after, two))).toBe(JSON.stringify(seq(before, two)));
  await edit('Free it', (d) => { for (const k of ['trims', 'music'] as const) keepPart(d, seq(d, one).id, k, false); });
  const free = await h.finish((await h.call('POST', at(`/shorts/${one}/again`), { quality: 'draft' })).body); expect(free.error).toBeUndefined(); expect(free.result!.kept).toEqual([]); expect((await now()).cuts.length).toBe(before.cuts.length); expect(seq(await now(), one).id).toBe(seq(before, one).id);
});

test('says what is missing instead of pretending', async () => {
  const seq = (await h.call('POST', at('/master'), { assetId: 'a' })).body.sequenceId as string;
  const t = await h.call('POST', at(`/subtitles/${seq}/translate`), { lang: 'es' }); expect(t.status).toBe(409); expect(t.body.error).toMatch(/No writer is installed/); expect(t.body.hint).toMatch(/SRT/);
  const srt = await h.call('GET', at(`/subtitles/${seq}?format=srt`)); expect(srt.headers['content-disposition']).toMatch(/\.en\.srt/); expect(String(srt.body)).toMatch(/00:00:0\d,\d{3} --> /);
  const back = await h.call('POST', at(`/subtitles/${seq}/import`), { lang: 'es', text: String(srt.body).replace(/wedding/g, 'boda') }); expect(back.status).toBe(200); expect(String((await h.call('GET', at(`/subtitles/${seq}?format=srt&lang=es`))).body)).toMatch(/boda/);
  expect((await h.call('POST', at('/angles'), {})).body.error).toMatch(/at least two recordings/);
  expect((await h.call('POST', at('/shorts'), { selectIds: ['nope'], platforms: ['tiktok'] })).status).toBe(404);
  expect((await h.call('POST', '/api/projects/prj_nothing/longform', {})).body.error).toMatch(/project was not found/);
  const empty = (await h.call('POST', '/api/projects', { name: 'x' })).body.project.id; expect((await h.call('POST', `/api/projects/${empty}/longform`, {})).body.error).toMatch(/Nobody speaks/);
});
