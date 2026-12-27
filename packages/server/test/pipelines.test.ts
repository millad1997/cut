import { mkdir, readdir, readFile, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createProject, type Job, type MakeRequest, type ResearchSnapshot, type SiteSummary, type Writer } from '@cut/core';
import { afterEach, describe, expect, test } from 'vitest';
import { choosePicks } from '../src/pipelines/make.ts';
import { applyRecapture } from '../src/pipelines/recapture.ts';
import { siteAddress } from '../src/pipelines/site.ts';
import type { ServiceOverrides } from '../src/index.ts';
import { asset, capture, evidence, fakeExporter, fakeStudio, harness, idea, plan, quiet, text, type Harness } from './helpers.ts';

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });
const create = async (services: ServiceOverrides) => { h = await harness({ services: { ...quiet, ...services } }); return (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string; };
const run = async (url: string, body: object) => { const r = await h!.call('POST', url, body); if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return h!.finish(r.body as Job); };
const project = async (id: string) => (await h!.project(id)).project;

const site = (extra: Partial<SiteSummary> = {}): SiteSummary => ({ url: 'http://localhost:9/', title: 'Dates', productName: 'Pickday', description: 'Find a weekend that works', promise: 'One date everyone can make', audience: 'groups of friends', problem: '', colors: ['#101010', '#ff5500'], fonts: ['Inter'], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01', ...extra });
const six = (studio: 'website' | 'footage') => Array.from({ length: 6 }, (_, i) => idea(`${studio[0]}${i}`, studio, 0.9 - i / 10));
const snapshot = (id: string, retrievedAt = new Date().toISOString()): ResearchSnapshot => ({ id, version: 1, retrievedAt, mode: 'live', frozen: false, query: { terms: ['dates'], audience: '', market: 'broad', platforms: [] }, sources: [], observations: [], trends: [], searches: [], evergreen: [], why: [], limitations: [] });
/** Reads file names instead of contents: “bad…” cannot be opened, “.wav” is sound. */
const fakeMedia: ServiceOverrides['media'] = {
  importAsset: async (file) => { if (basename(file).startsWith('bad')) throw Object.assign(new Error('This file is damaged, or it is not a media file.'), { hint: 'Copy it again.' }); return { ...asset(`ast_${basename(file)}`, file), name: basename(file), kind: /\.png$/.test(file) ? 'image' : 'video', file: { path: file, scope: 'original', hash: await readFile(file, 'utf8') } }; },
  buildDerived: async (a, _d, o) => { if (a.name.startsWith('stuck')) throw new Error('No picture could be read.'); o.onProgress({ stage: 'proxy', progress: 1 }); return { proxy: `derived/${a.id}/proxy.mp4` }; },
  fingerprintFile: (f) => readFile(f, 'utf8'),
};
const fakeFootage = (ideas = six('footage')): ServiceOverrides['footage'] => ({
  studio: fakeStudio('footage', ideas),
  analyzeFootage: async ({ assets }) => ({
    transcripts: assets.map((a) => ({ id: `tr_${a.id}`, assetId: a.id, lang: 'en', engine: 'fake', imported: false, speakers: {}, sentences: [], words: ['The', 'amplifier', 'hums.', 'Fix', 'the', 'amplifier', 'ground.'].map((text, i) => ({ t0: i, t1: i + 0.5, text })) })),
    evidence: assets.map((a) => evidence(`ev_${a.id}`, 'footage', { assetId: a.id })), analyses: {},
  }),
});

test('addresses are read the way people type them', () => {
  expect(siteAddress('example.com')).toBe('https://example.com/');
  expect(siteAddress(' localhost:5173/app ')).toBe('http://localhost:5173/app');
  expect(siteAddress('http://localhost:3000')).toBe('http://localhost:3000/');
  expect(siteAddress('http://[::1]:3000/')).toBe('http://[::1]:3000/');
  for (const bad of ['file:///etc/passwd', 'javascript:alert(1)', 'https://user:pw@example.com', 'not a site', 'intranet']) expect(() => siteAddress(bad), bad).toThrow();
});

describe('choosing ideas', () => {
  const ideas = ['a', 'b', 'c', 'd'].map((x, i) => idea(x, 'website', 1 - i / 10)).concat(idea('weak', 'website', 2, { status: 'rejected' }));
  const suggested = [{ ideaId: 'b', destination: 'tiktok', why: '1' }, { ideaId: 'c', destination: 'reels', why: '2' }, { ideaId: 'a', destination: 'shorts', why: '3' }] as const;
  const pick = (request: Partial<MakeRequest>) => choosePicks({ request: { platforms: ['tiktok', 'reels', 'shorts'], quality: 'draft', ...request }, ideas, suggested: [...suggested] }).map((p) => `${p.ideaId}>${p.destination}`);
  test('follows the studio for the default run', () => expect(pick({})).toEqual(['b>tiktok', 'c>reels', 'a>shorts']));
  test('makes one cut for one platform', () => expect(pick({ platforms: ['reels'] })).toEqual(['c>reels']));
  test('fills more cuts than suggestions with the strongest unused ideas, never a rejected one', () => expect(pick({ platforms: ['tiktok'], count: 9 })).toEqual(['b>tiktok', 'c>tiktok', 'a>tiktok', 'd>tiktok']));
  test('one chosen idea goes to every platform', () => expect(pick({ ideaIds: ['d'] })).toEqual(['d>tiktok', 'd>reels', 'd>shorts']));
  test('several chosen ideas are spread over the platforms', () => expect(pick({ ideaIds: ['a', 'd'], platforms: ['tiktok', 'shorts'] })).toEqual(['a>tiktok', 'd>shorts']));
  test('the full set is every pair', () => { expect(pick({ matrix: true })).toHaveLength(9); expect(new Set(pick({ matrix: true })).size).toBe(9); });
  test('exactly the ticked pairs, in one run', () => expect(pick({ pairs: [{ ideaId: 'd', platform: 'reels' }, { ideaId: 'a', platform: 'tiktok' }, { ideaId: 'a', platform: 'reels' }, { ideaId: 'a', platform: 'reels' }] })).toEqual(['d>reels', 'a>tiktok', 'a>reels']));
  describe('with a website and footage that have nothing to do with each other', () => {
    const both = [...six('website'), ...six('footage')], all = [{ ideaId: 'w0', destination: 'tiktok', why: '' }, { ideaId: 'w1', destination: 'reels', why: '' }, { ideaId: 'w2', destination: 'shorts', why: '' }, { ideaId: 'f0', destination: 'tiktok', why: '' }, { ideaId: 'f1', destination: 'reels', why: '' }, { ideaId: 'f2', destination: 'shorts', why: '' }] as const;
    const mixed = (ideas = both, suggested: readonly { ideaId: string; destination: 'tiktok' | 'reels' | 'shorts'; why: string }[] = all, request: Partial<MakeRequest> = {}) => choosePicks({ request: { platforms: ['tiktok', 'reels', 'shorts'], quality: 'draft', ...request }, ideas, suggested: [...suggested] }).map((p) => p.ideaId[0]);
    test('neither is left out', () => { for (const order of [all, [...all].reverse()]) expect(new Set(mixed(both, order)).size).toBe(2); });
    test('the stronger one gets the odd slot', () => expect(mixed(both.map((i) => (i.studio === 'footage' ? { ...i, score: { ...i.score, total: i.score.total + 1 } } : i))).sort()).toEqual(['f', 'f', 'w']));
    test('they take turns beyond what was suggested', () => expect(mixed(both, all, { count: 8 }).filter((x) => x === 'f')).toHaveLength(4));
    test('stories that use both go first, and what is left is shared', () => {
      const c = idea('c0', 'combined', 0.1);
      expect(mixed([...both, c], [...all, { ideaId: 'c0', destination: 'reels', why: '' }]).sort()).toEqual(['c', 'f', 'w']);
    });
  });
  test('an idea that is gone is an error, not a silent substitute', () => expect(() => pick({ ideaIds: ['zz'] })).toThrow(/no longer/));
});

test('a website becomes captures, evidence, an assumed brief and ideas; reading it again keeps what cuts use', async () => {
  let round = 0;
  const id = await create({ website: { studio: fakeStudio('website', six('website')), analyzeSite: async (o) => {
    round++;
    const pause = () => new Promise((r) => setTimeout(r, 110)); // longer than the interval between progress events
    o.onProgress({ stage: 'open', label: 'Opening the page', progress: null });
    await pause();
    o.onProgress({ stage: 'film', label: 'Filming', progress: 0.5 });
    await pause();
    return { site: site({ promise: round === 1 ? 'One date everyone can make' : 'Changed' }), captures: [capture(`c${round}`), capture(`d${round}`)], evidence: [evidence(`e${round}`, 'website', { captureId: `c${round}` })] };
  } } });
  const lines = new Set<string>();
  h!.server.app.events.subscribe((e) => { if (e.type === 'job') for (const s of e.job.stages) lines.add(`${s.label} ${s.state} ${s.progress ?? ''}`.trim()); });
  const job = await run(`/api/projects/${id}/site`, { url: 'http://localhost:9' });
  expect([...lines]).toEqual(expect.arrayContaining(['Opening the page done', 'Filming running 0.5']));
  expect(job).toMatchObject({ state: 'done', result: { captures: 2, evidence: 1, ideas: 6 } });
  expect(job.stages.map((s) => [s.id, s.state])).toEqual([['look', 'done'], ['research', 'skipped'], ['ideas', 'done']]);
  let p = await project(id);
  expect(p.brief).toMatchObject({ topic: 'date, weekend', audience: 'groups of friends', market: 'broad' });
  expect(p.brief.assumed.sort()).toEqual(['audience', 'market', 'topic']);
  expect(p.brand).toMatchObject({ name: 'Pickday', colors: ['#101010', '#ff5500'] });

  await h!.call('PATCH', `/api/projects/${id}`, { brief: { audience: 'families' } });
  const made = plan('w0', 'tiktok');
  made.sequences[0].tracks[0].clips[1].evidenceId = 'e1';
  made.sequences[0].tracks.push({ ...structuredClone(made.sequences[0].tracks[0]), id: 'cap', clips: [{ ...structuredClone(made.sequences[0].tracks[0].clips[1]), id: 'capclip', kind: 'capture', captureId: 'c1', timeMap: [{ f: 0, s: 0 }, { f: 90, s: 1 }], box: [1080, 1920], view: [195, 400, 390], pointer: { style: 'touch', color: '#fff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [] } as never] });
  await h!.server.app.store.change(id, 'Make', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); d.ideas[0].status = 'made'; }, { origin: 'director' });

  await run(`/api/projects/${id}/site`, { url: 'http://localhost:9' });
  p = await project(id);
  expect(Object.keys(p.captures).sort()).toEqual(['c1', 'c2', 'd2']); // d1 was unused, c1 is in the cut
  expect(Object.keys(p.evidence).sort()).toEqual(['e1', 'e2']);
  expect(p.sites).toHaveLength(1);
  expect(p.brief).toMatchObject({ topic: 'changed, weekend, dates', audience: 'families' }); // the assumption moved with the site, the person's answer did not
  expect(p.ideas.filter((i) => i.id === 'w0')).toHaveLength(1);
});

test('cancelling an import also stops a file that is still being read', async () => {
  let reading!: () => void;
  const started = new Promise<void>((r) => { reading = r; });
  const id = await create({ footage: fakeFootage(), media: { ...fakeMedia, importAsset: (_f, o) => new Promise((_, no) => { reading(); o!.signal!.addEventListener('abort', () => no(o!.signal!.reason)); }) } });
  await writeFile(join(h!.home, 'endless.mp4'), 'x');
  const job = (await h!.call('POST', `/api/projects/${id}/media`, { paths: [join(h!.home, 'endless.mp4')] })).body as Job;
  await started;
  await h!.call('POST', `/api/jobs/${job.id}/cancel`);
  expect((await h!.finish(job)).state).toBe('cancelled');
});

test('a folder is imported recursively, bad files are named and the rest carry on', async () => {
  const id = await create({ media: fakeMedia, footage: fakeFootage() });
  const folder = join(h!.home, 'source');
  await mkdir(join(folder, 'day 2'), { recursive: true });
  for (const f of ['take 1.mov', 'day 2/take 2.mp4', 'bad.mp4', 'stuck.mov', 'notes.txt', '.hidden.mp4']) await writeFile(join(folder, f), `contents of ${f}`);
  await symlink(folder, join(folder, 'day 2', 'loop'));
  const before = await readdir(folder);
  const job = await run(`/api/projects/${id}/media`, { paths: [folder, '/nowhere/x.mp4'] });
  expect(job.state).toBe('done');
  const failures = job.result!.failures as { name: string; error: string }[];
  expect(failures.map((f) => f.name).sort()).toEqual(['bad.mp4', 'stuck.mov', 'x.mp4']);
  expect(failures.find((f) => f.name === 'bad.mp4')!.error).toBe('This file is damaged, or it is not a media file. Copy it again.');
  const p = await project(id);
  expect(Object.values(p.assets).map((a) => a.name).sort()).toEqual(['stuck.mov', 'take 1.mov', 'take 2.mp4']);
  expect(Object.values(p.assets).find((a) => a.name === 'take 1.mov')).toMatchObject({ derived: { proxy: expect.any(String) }, transcriptId: 'tr_ast_take 1.mov' });
  expect(p.brief).toMatchObject({ topic: 'amplifier, ground, hums, fix', language: 'en' });
  expect(p.ideas).toHaveLength(6);
  expect(await readdir(folder)).toEqual(before); // originals untouched

  const again = await run(`/api/projects/${id}/media`, { paths: [join(folder, 'take 1.mov')] });
  expect(again).toMatchObject({ state: 'done', result: { alreadyThere: 1 } });
  const allBad = await run(`/api/projects/${id}/media`, { paths: [join(folder, 'bad.mp4')] });
  expect(allBad).toMatchObject({ state: 'failed', error: { message: expect.stringContaining('bad.mp4 could not be added') } });
});

test('a recording nobody could listen to says so, and is listened to once that is possible', async () => {
  let installed = false;
  const studied: { assets: string[]; before: unknown }[] = [], words = fakeFootage(), dirOf = (id: string) => join(h!.home, 'projects', id);
  const id = await create({ media: fakeMedia, footage: { ...words, analyzeFootage: async (o) => {
    const file = (a: string) => join(o.projectDir, 'derived', a, 'analysis.json'), r = await words!.analyzeFootage!(o);
    studied.push({ assets: o.assets.map((a) => a.name), before: await readFile(file(o.assets[0].id), 'utf8').then(JSON.parse, () => null) });
    for (const a of o.assets) await mkdir(join(o.projectDir, 'derived', a.id), { recursive: true });
    const analyses = Object.fromEntries(o.assets.map((a) => [a.id, { done: { sound: '2:x', vision: '1:x' }, skipped: [...(installed ? [] : ['Nothing was transcribed: Transcription is not installed yet.', 'Laughter was not looked for.']), ...(a.name === 'b.mp4' ? ['This clip has no sound.'] : [])] }]));
    return { ...r, transcripts: installed ? r.transcripts : [], analyses };
  } } });
  const files = ['a.mp4', 'b.mp4'].map((n) => join(h!.home, n));
  for (const f of files) await writeFile(f, f);
  const first = await run(`/api/projects/${id}/media`, { paths: files });
  expect(first).toMatchObject({ state: 'done', result: { transcripts: 0 } });
  expect(first.result!.warnings).toEqual([expect.stringMatching(/^a\.mp4, b\.mp4: Nothing was transcribed: Transcription is not installed yet\. .*Listen again/), 'a.mp4, b.mp4: Laughter was not looked for.']);
  expect((await project(id)).assets['ast_a.mp4'].meta).toMatchObject({ unheard: true, skipped: ['Nothing was transcribed: Transcription is not installed yet.', 'Laughter was not looked for.'] });
  expect((await h!.call('POST', `/api/projects/${id}/longform`, {})).body.error).toMatch(/could not listen/);

  installed = true;
  // Adding the file again and “Listen again” both do it. What was finished stays, except for the sound, whose missing parts are not marked.
  expect(await run(`/api/projects/${id}/media`, { paths: [files[0]] })).toMatchObject({ state: 'done', result: { transcripts: 1, alreadyThere: 0 } });
  expect(await run(`/api/projects/${id}/assets/ast_b.mp4/listen`, {})).toMatchObject({ state: 'done', title: 'Listening to b.mp4 again', result: { transcripts: 1 } });
  expect(studied.map((s) => s.assets)).toEqual([['a.mp4', 'b.mp4'], ['a.mp4'], ['b.mp4']]);
  expect(studied[1].before).toEqual({ done: { vision: '1:x' }, skipped: [] });
  const { assets } = await project(id);
  for (const a of ['ast_a.mp4', 'ast_b.mp4']) { expect(assets[a].meta).toEqual({}); expect(assets[a].transcriptId).toBe(`tr_${a}`); }
  expect(await run(`/api/projects/${id}/media`, { paths: files })).toMatchObject({ state: 'done', result: { alreadyThere: 2 } });
  expect(studied).toHaveLength(3);
  expect(await readFile(join(dirOf(id), 'derived/ast_b.mp4/analysis.json'), 'utf8')).toBeTruthy();
});

test('uploads stream into the project and are stored by relative path', async () => {
  const id = await create({ media: fakeMedia, footage: fakeFootage() });
  const form = new FormData();
  form.append('files', new Blob(['x'.repeat(300_000)]), '../../evil: name?.mp4');
  form.append('files', new Blob(['words']), 'readme.txt');
  form.append('files', new Blob(['y']), 'b.mov');
  const encoded = new Response(form);
  const r = await h!.server.http.inject({ method: 'POST', url: `/api/projects/${id}/media`, headers: { host: 'localhost', 'content-type': encoded.headers.get('content-type')! }, payload: Buffer.from(await encoded.arrayBuffer()) });
  expect(r.statusCode).toBe(200);
  const job = await h!.finish(r.json() as Job);
  expect(job.state).toBe('done');
  expect((job.result!.failures as { name: string }[]).map((f) => f.name)).toEqual(['readme.txt']);
  const files = Object.values((await project(id)).assets).map((a) => a.file);
  expect(files.map((f) => [f.scope, f.path]).sort()).toEqual([['project', 'media/uploads/b.mov'], ['project', 'media/uploads/evil_ name_.mp4']]);
  expect((await stat(join(h!.home, 'projects', id, 'media/uploads/evil_ name_.mp4'))).size).toBe(300_000);
});

describe('make', () => {
  const setup = async (services: ServiceOverrides) => {
    const id = await create(services);
    await h!.server.app.store.change(id, 'Site', (d) => { d.sites.push(site()); d.ideas = six('website'); }, { origin: 'system', undoable: false });
    return id;
  };
  const all = { platforms: ['tiktok', 'reels', 'shorts'], quality: 'draft' };

  test('three cuts arrive one by one, each an undoable change, and are playable as they finish', async () => {
    const seen: { sequenceId: string; quality: string }[] = [];
    const id = await setup({ website: { studio: fakeStudio('website', []) }, exporter: fakeExporter({ seen: seen as never }) });
    const counts: number[] = [];
    h!.server.app.events.subscribe((e) => { if (e.type === 'export') counts.push((e.export.file && 1) as number); });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job).toMatchObject({ state: 'done', title: 'Making 3 cuts', result: { exports: [expect.any(String), expect.any(String), expect.any(String)] } });
    expect(counts).toHaveLength(3);
    const p = await h!.project(id);
    expect(p.project.cuts.map((c) => [c.ideaId, c.destination])).toEqual([['w0', 'tiktok'], ['w1', 'reels'], ['w2', 'shorts']]);
    expect(p.project.ideas.filter((i) => i.status === 'made')).toHaveLength(3);
    expect(p.undoLabel).toMatch(/^Make Short: /);
    const second = await run(`/api/projects/${id}/make`, all);
    expect((second.result!.picks as { ideaId: string }[]).map((x) => x.ideaId)).toEqual(['w3', 'w4', 'w5']); // something new the second time
    for (let i = 0; i < 5; i++) await h!.call('POST', `/api/projects/${id}/undo`);
    expect((await h!.call('GET', `/api/projects/${id}/versions`)).body.at(-1)).toMatchObject({ label: 'Before making 3 cuts', auto: true, cuts: 0 });
    const undone = (await h!.call('POST', `/api/projects/${id}/undo`)).body;
    expect(undone.project.cuts).toEqual([]);
    expect(undone.project.sequences).toEqual({});
    expect(undone.canUndo).toBe(false);
  });

  test('one failed direction and one failed render do not cost the others', async () => {
    const id = await setup({
      website: { studio: fakeStudio('website', [], async (_c, i, o) => { if (i.id === 'w1') throw new Error('The shot list is empty.'); return plan(i.id, o.destination); }) },
      exporter: fakeExporter({ fail: (() => { let n = 0; return () => (n++ === 0 ? 'The encoder stopped.' : null); })() }),
    });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job.state).toBe('done');
    expect(job.result!.exports).toHaveLength(1);
    expect(job.result!.warnings).toEqual([expect.stringContaining('The shot list is empty.'), expect.stringContaining('The encoder stopped.')]);
    expect(job.stages.map((s) => s.state)).toEqual(['skipped', 'done', 'done', 'failed', 'failed', 'skipped', 'done', 'done']);
    expect((await project(id)).cuts).toHaveLength(2);
  });

  test('a fault inside CUT is written down with its place in the code, and the page gets a plain sentence', async () => {
    const id = await setup({ website: { studio: fakeStudio('website', [], async () => { const shot = undefined as unknown as { pad: number }; return shot.pad as never; }) }, exporter: fakeExporter() });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job).toMatchObject({ state: 'failed', error: { message: expect.stringMatching(/^None of the 3 cuts could be made\. TikTok: .*CUT hit a fault of its own\..*cut\.log/) } });
    expect(JSON.stringify(job)).not.toContain('undefined');
    expect(h!.logs.filter((l) => l.includes("reading 'pad'"))).toHaveLength(3);
  });

  test('with a website and footage together, cuts that use both come first', async () => {
    const id = await setup({ website: { studio: fakeStudio('website', []) }, combined: { studio: fakeStudio('combined', []) }, exporter: fakeExporter() });
    await h!.server.app.store.change(id, 'More ideas', (d) => { d.ideas.push(...['m0', 'm1'].map((x) => idea(x, 'combined', 0.5))); }, { origin: 'system', undoable: false });
    const job = await run(`/api/projects/${id}/make`, all);
    expect((job.result!.picks as { ideaId: string }[]).map((x) => x.ideaId).slice(0, 2)).toEqual(['m0', 'm1']);
  });

  test('the first video is ready while the last cut is still being directed', async () => {
    let finished = 0, seenByLast = -1, release = () => {};
    const firstExport = new Promise<void>((ok) => { release = ok; });
    const id = await setup({ website: { studio: fakeStudio('website', [], async (_c, i, o) => { if (i.id === 'w2') { await firstExport; seenByLast = finished; } return plan(i.id, o.destination); }) }, exporter: fakeExporter() });
    h!.server.app.events.subscribe((e) => { if (e.type === 'export') { finished++; release(); } });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job.state).toBe('done');
    expect(seenByLast).toBeGreaterThanOrEqual(1);
    expect(finished).toBe(3);
  });

  test('a damaged direction is refused before it reaches the project', async () => {
    const id = await setup({ website: { studio: fakeStudio('website', [], async (_c, i, o) => { const p = plan(i.id, o.destination); p.sequences[0].duration = -1; return p; }) }, exporter: fakeExporter() });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job).toMatchObject({ state: 'failed', error: { message: expect.stringContaining('None of the 3 cuts') } });
    expect((await project(id)).cuts).toEqual([]);
  });

  test('a missing part fails with a sentence instead of pretending', async () => {
    const id = await setup({ website: { studio: fakeStudio('website', []) }, exporter: { exportKit: undefined as never } });
    const job = await run(`/api/projects/${id}/make`, all);
    expect(job).toMatchObject({ state: 'failed', error: { message: 'Rendering does not support this yet.', retryable: false } });
    expect((await h!.call('POST', `/api/projects/${id}/chat`, { text: 'make it shorter', sequenceId: 'nope' })).status).toBe(404);
  });

  test('openings are rendered from the same body without changing the project', async () => {
    const seen: { sequenceId: string; project: { sequences: Record<string, { openings?: { active: string } }> } }[] = [];
    const id = await setup({ website: { studio: fakeStudio('website', []) }, exporter: fakeExporter({ seen: seen as never }) });
    await run(`/api/projects/${id}/make`, { ...all, platforms: ['tiktok'] });
    const { cuts, sequences } = await project(id);
    const rev = (await h!.project(id)).rev;
    seen.length = 0;
    const job = await run(`/api/projects/${id}/cuts/${cuts[0].id}/openings/render`, { quality: 'draft' });
    expect(Object.keys(job.result!.openings as object)).toEqual(['a', 'b']);
    expect(seen.map((s) => s.project.sequences[cuts[0].sequenceId].openings!.active)).toEqual(['a', 'b']);
    expect((await h!.project(id)).rev).toBe(rev);
    expect(sequences[cuts[0].sequenceId].openings!.active).toBe('a');
  });
});

test('research is off until asked for, keeps earlier snapshots, and never runs for confidential projects', async () => {
  let runs = 0;
  const id = await create({ research: { runResearch: async (o) => { expect(o.project.settings.research).toBe('on'); return snapshot(`r${++runs}`); }, applyToIdeas: (r, ideas) => ({ snapshot: { ...r, why: [{ choice: 'c', because: 'b' }] }, comparison: { ideaId: ideas[1].id }, fits: ideas.map((i) => ({ ideaId: i.id, trendId: 't1' })) }) }, website: { studio: fakeStudio('website', six('website')), analyzeSite: async () => ({ site: site(), captures: [], evidence: [] }) } });
  const at = `/api/projects/${id}/research`;
  expect((await h!.call('GET', at)).body).toBeNull();
  await run(`/api/projects/${id}/site`, { url: 'http://localhost:9' });
  expect(runs).toBe(0);
  expect((await run(at, { action: 'freeze' })).state).toBe('failed');
  await run(at, { action: 'now' });
  expect((await h!.call('GET', at)).body.id).toBe('r1');
  await run(at, { action: 'now' });
  expect(await readdir(join(h!.home, 'projects', id, 'research'))).toHaveLength(1);
  await run(at, { action: 'freeze' });
  expect((await run(at, { action: 'now' })).error!.message).toContain('frozen');
  expect((await project(id)).research).toMatchObject({ frozen: true, mode: 'live' });

  const blank = async () => (await h!.call('POST', '/api/projects', {})).body.project;
  expect((await blank()).settings.research).toBe('off'); // one project’s yes is not a yes for the next
  expect((await h!.call('POST', '/api/setup/research', { newProjects: true })).body).toMatchObject({ id: 'research', status: 'ready', local: false });
  const next = (await blank()).id;
  const read = await run(`/api/projects/${next}/site`, { url: 'http://localhost:9' });
  expect(read).toMatchObject({ state: 'done', stages: [{}, { id: 'research', state: 'skipped', detail: expect.stringMatching(/Waits until you make cuts/) }, {}] });
  expect(runs).toBe(2); // the topic was guessed a moment ago, and nobody has seen the words yet
  await run(`/api/projects/${next}/ideas`, { refresh: true });
  expect(runs).toBe(3);
  expect((await project(next)).ideas.map((i) => i.trendId)).toEqual(['t1', undefined, 't1', 't1', 't1', 't1']); // one idea stays free of trends for comparison
  expect((await h!.call('GET', `/api/projects/${next}/research`)).body.why).toHaveLength(1);
  await h!.call('PATCH', `/api/projects/${next}`, { brief: { confidential: true } });
  expect((await run(`/api/projects/${next}/research`, { action: 'now' })).error!.message).toContain('confidential');
  expect(runs).toBe(3);
  expect((await h!.call('POST', '/api/setup/research', { newProjects: false })).body.status).toBe('optional');
  expect((await blank()).settings.research).toBe('off');
});

test('making cuts is the yes for a project that follows the choice, and its ideas are then compared with what was found', async () => {
  let runs = 0;
  const id = await create({ research: { runResearch: async () => snapshot(`r${++runs}`), applyToIdeas: (r, ideas) => ({ snapshot: r, comparison: null, fits: ideas.map((i) => ({ ideaId: i.id, trendId: 't1' })) }) }, website: { studio: fakeStudio('website', six('website')), analyzeSite: async () => ({ site: site(), captures: [], evidence: [] }) }, exporter: fakeExporter() });
  await h!.server.app.store.change(id, 'x', (d) => { d.settings.research = 'on'; }, { origin: 'system', undoable: false });
  await run(`/api/projects/${id}/site`, { url: 'http://localhost:9' });
  expect([runs, (await project(id)).ideas[0].trendId]).toEqual([0, undefined]);
  expect((await run(`/api/projects/${id}/make`, { platforms: ['tiktok'], count: 1 })).state).toBe('done');
  expect([runs, (await project(id)).ideas[0].trendId]).toEqual([1, 't1']);
});

test('a confidential project never reaches a writer on another computer, from chat or from a job', async () => {
  const sent: string[] = [], away: Writer = { id: 'ollama:big', label: 'big (Ollama)', local: false, json: async (o) => { sent.push(o.prompt); throw new Error('unused'); } };
  let given: unknown;
  const id = await create({ speech: { createWriter: async () => away, createNarrator: async () => null }, website: { studio: { ...fakeStudio('website', six('website')), propose: async (ctx) => { given = ctx.writer; return six('website'); } }, analyzeSite: async () => ({ site: site(), captures: [], evidence: [] }) } });
  const made = plan('w0', 'tiktok');
  await h!.server.app.store.change(id, 'x', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); }, { origin: 'system', undoable: false });
  const ask = () => h!.call('POST', `/api/projects/${id}/chat`, { text: 'make it feel like Dana never mentioned the Northwind takeover', sequenceId: made.cut.sequenceId });
  await h!.call('PATCH', `/api/projects/${id}`, { brief: { confidential: true } });
  expect((await ask()).status).toBe(200); expect(sent).toEqual([]);
  await run(`/api/projects/${id}/site`, { url: 'http://localhost:9' }); expect(given).toBeNull();
  await h!.call('PATCH', `/api/projects/${id}`, { brief: { confidential: false } });
  await ask(); expect(sent.join()).toContain('Northwind');
});

test('recapture replaces shots as one undoable change and marks cuts whose claim is gone', async () => {
  const id = await create({ website: { recapture: async ({ project: p }) => ({
    captures: [{ ...p.captures.c1, pageTitle: 'New' }], changes: [{ captureId: 'c1', status: 'claim-changed', detail: 'The page no longer says “free”.' }],
    evidence: [{ ...p.evidence.e1, claim: 'Two dates remain' }], withdrawn: [{ evidenceId: 'e2', claim: 'It is free', captureId: 'c1' }, { evidenceId: 'e3', claim: 'Unused', captureId: 'c1' }],
  }) } });
  const made = plan('w0', 'tiktok');
  await h!.server.app.store.change(id, 'x', (d) => {
    d.captures.c1 = capture('c1');
    for (const e of ['e1', 'e2', 'e3']) d.evidence[e] = evidence(e, 'website', { captureId: 'c1' });
    for (const s of made.sequences) d.sequences[s.id] = s;
    d.ideas = [idea('w0', 'website', 1, { evidence: ['e1', 'e2'], status: 'made' }), idea('w1', 'website', 1, { evidence: ['e3'] })];
    d.cuts.push(made.cut);
  }, { origin: 'system', undoable: false });
  expect((await h!.call('POST', `/api/projects/${id}/recapture`, { captureIds: ['zz'] })).status).toBe(404);
  const job = await run(`/api/projects/${id}/recapture`, {});
  expect(job.result).toMatchObject({ changes: [{ status: 'claim-changed' }], warnings: [expect.stringContaining('free')] });
  const p = await project(id);
  expect(p.captures.c1.pageTitle).toBe('New');
  expect(p.evidence.e1.claim).toBe('Two dates remain');
  expect(Object.keys(p.evidence)).toEqual(['e1', 'e2']); // e2 stays, because a cut still says it
  expect(p.cuts[0].warnings).toEqual(['The site no longer shows this: It is free']);
  expect(p.ideas[1]).toMatchObject({ status: 'rejected' });
  const back = (await h!.call('POST', `/api/projects/${id}/undo`)).body.project;
  expect([back.captures.c1.pageTitle, back.cuts[0].warnings]).toEqual(['t', []]);
});

test('a cut is marked while the site shows something else than it says, and no longer once the fact is back', () => {
  const d = createProject('P'), made = plan('w0', 'tiktok'), fact = (claim: string) => ({ ...evidence('e1', 'website', { captureId: 'c1' }), claim });
  for (const s of made.sequences) d.sequences[s.id] = s;
  d.sequences[made.cut.sequenceId].tracks[0].clips.push({ ...text('shot', 90, 30), kind: 'capture', captureId: 'c1', timeMap: [{ f: 0, s: 0 }], box: [1080, 1920], view: [195, 422, 390], pointer: { style: 'none', color: '#fff', size: 1, travel: 1 }, device: 'none', radius: 0, highlights: [] } as never);
  d.captures.c1 = capture('c1'); d.evidence.e1 = fact('One weekend works'); d.ideas = [idea('w0', 'website', 1, { evidence: ['e1'] })]; d.cuts.push(made.cut);
  const film = (status: 'ok' | 'claim-changed', claim: string | null, detail = '') => applyRecapture(d, { captures: [{ ...capture('c1'), status, issues: detail ? [detail] : [] }], changes: [{ captureId: 'c1', status, detail }], evidence: claim ? [fact(claim)] : [], withdrawn: [] });
  const cut = d.cuts[0], marked = ['The site no longer shows this: One weekend works'];
  film('claim-changed', 'No weekend works', 'It used to say “One”. It now says “No”.');
  expect(cut.warnings).toEqual(marked); expect(d.captures.c1.status).toBe('claim-changed');
  film('ok', null); // filmed again without a change: the cut still says what is no longer there
  expect(cut.warnings).toEqual(marked);
  film('claim-changed', 'Two weekends work', 'It used to say “No”. It now says “Two”.');
  expect(cut.warnings).toEqual(marked); // still about what the cut says, not about what the last film said
  film('claim-changed', 'One weekend works', 'It used to say “Two”. It now says “One”.');
  expect(cut.warnings).toEqual([]); expect(cut.gone).toBeUndefined(); expect(d.captures.c1).toMatchObject({ status: 'ok', issues: [] });
});

test('the notes on a cut are worked out from the edit as it is now', async () => {
  const id = await create({}), made = plan('w0', 'tiktok'), at = `/api/projects/${id}/cuts/${made.cut.id}/checks`;
  await h!.server.app.store.change(id, 'x', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.sequences[made.cut.sequenceId].master.normalize = false; d.cuts.push(made.cut); }, { origin: 'system', undoable: false });
  expect((await h!.call('GET', at)).body.notes).toContain('Loudness levelling is off for this cut.');
  await h!.server.app.store.change(id, 'x', (d) => { d.sequences[made.cut.sequenceId].master.normalize = true; }, { origin: 'user' });
  expect((await h!.call('GET', at)).body.notes).not.toContain('Loudness levelling is off for this cut.');
  expect((await h!.call('GET', `/api/projects/${id}/cuts/nope/checks`)).status).toBe(404);
});

test('relinking finds files that moved together and refuses a different recording', async () => {
  const id = await create({ media: fakeMedia, footage: fakeFootage() });
  const old = join(h!.home, 'old'), moved = join(h!.home, 'moved');
  await mkdir(old);
  for (const f of ['a.mp4', 'b.mp4']) await writeFile(join(old, f), `contents ${f}`);
  await run(`/api/projects/${id}/media`, { paths: [old] });
  await rename(old, moved);
  await h!.restart();
  await h!.project(id);
  for (let i = 0; i < 100 && !Object.values((await project(id)).assets).every((a) => a.offline); i++) await new Promise((r) => setTimeout(r, 5));
  expect((await h!.call('GET', '/api/projects')).body[0].offlineAssets).toBe(2);

  await writeFile(join(moved, 'other.mp4'), 'something else');
  const wrong = await h!.call('POST', `/api/projects/${id}/assets/ast_a.mp4/relink`, { path: join(moved, 'other.mp4') });
  expect(wrong).toMatchObject({ status: 409, body: { canAccept: true, error: expect.stringContaining('not the same recording') } });
  const r = await h!.call('POST', `/api/projects/${id}/assets/ast_a.mp4/relink`, { path: moved });
  expect(r.body).toMatchObject({ offline: false, file: { path: join(moved, 'a.mp4') } });
  const p = await project(id);
  expect(p.assets['ast_b.mp4']).toMatchObject({ offline: false, file: { path: join(moved, 'b.mp4') } });
  expect(p.assets['ast_a.mp4'].derived.proxy).toBeDefined();
});

test('stills and mixes are cached by content, not by address', async () => {
  let stills = 0, mixes = 0;
  const id = await create({ renderer: { RENDERER_VERSION: 't1', FONTS: [] }, exporter: { renderStill: async () => { stills++; return Buffer.from('jpeg'); }, mixHash: () => 'same-sound', cachedMix: async (o) => { mixes++; const file = join(o.projectDir, 'mix.wav'); await writeFile(file, 'wav'); return { file, lufs: -14, truePeak: -1 }; } } });
  const made = plan('i', 'tiktok');
  await h!.server.app.store.change(id, 'Make', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; }, { origin: 'director' });
  const seq = made.cut.sequenceId, still = `/api/projects/${id}/still?seq=${seq}&f=5&w=200`, mix = `/api/projects/${id}/mix?seq=${seq}&music=full`;
  const [a, b] = await Promise.all([h!.call('GET', still), h!.call('GET', still)]);
  expect([a.status, b.status, stills]).toEqual([200, 200, 1]);
  expect(a.headers['content-type']).toBe('image/jpeg');
  expect((await h!.call('GET', still, undefined, { 'if-none-match': String(a.headers.etag) })).status).toBe(304);
  const sound = await h!.call('GET', mix);
  expect(sound).toMatchObject({ status: 200, headers: { 'content-type': 'audio/wav' } });

  await h!.server.app.store.change(id, 'Words', (d) => { const c = d.sequences[seq].tracks[0].clips[1]; if (c.kind === 'text') c.text = 'new'; }, { origin: 'user' });
  expect((await h!.call('GET', still)).headers.etag).not.toBe(a.headers.etag);
  expect((await h!.call('GET', mix, undefined, { 'if-none-match': String(sound.headers.etag) })).status).toBe(304);
  expect([stills, mixes]).toEqual([2, 1]);
  expect((await h!.call('GET', `/api/projects/${id}/still?seq=${seq}&f=-1`)).status).toBe(400);
});
