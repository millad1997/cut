/** What a project promises to keep: locked parts, the shots its timelines use, the recording behind each asset, and every edit exactly once. */
import { copyFile, mkdir, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { edit, makeSequence, makeTrack, type Capture, type CaptureClip, type Job, type Project, type ServerEvent, type SynthClip, type TextClip } from '@cut/core';
import { afterEach, describe, expect, test } from 'vitest';
import type { ServiceOverrides } from '../src/index.ts';
import { asset, capture, evidence, fakeExporter, fakeStudio, harness, idea, plan, quiet, text, type Harness } from './helpers.ts';

let h: Harness;
afterEach(() => h.dispose());
async function open(services: ServiceOverrides = {}, setup?: (d: Project) => void, o = {}): Promise<string> {
  h = await harness({ services: { ...quiet, ...services }, ...o });
  const id = (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string;
  if (setup) await h.server.app.store.change(id, 'Setup', setup, { origin: 'system', undoable: false });
  return id;
}
const project = async (id: string) => (await h.project(id)).project;
const run = async (url: string, body: object = {}) => { const r = await h.call('POST', url, body); if (r.status >= 400) throw new Error(`${r.status} ${JSON.stringify(r.body)}`); return h.finish(r.body as Job); };
async function send(id: string, recipe: (d: Project) => void, extra: Record<string, unknown> = {}) {
  const now = await h.project(id), { change } = edit(now.project, 'Edit', recipe);
  return h.call('POST', `/api/projects/${id}/patch`, { baseRev: now.rev, label: 'Edit', patches: change.patches, inverse: change.inverse, ...extra });
}
const until = async (check: () => boolean | Promise<boolean>) => { for (let i = 0; i < 600; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error('Timed out waiting.'); };
const page = (id: string, captureId: string, start: number, duration: number): CaptureClip => ({ ...text(id, start, duration), kind: 'capture', captureId, timeMap: [{ f: 0, s: 0 }, { f: duration, s: 1 }], box: [1080, 1920], view: [195, 400, 390], pointer: { style: 'touch', color: '#fff', size: 1, travel: 12 }, device: 'none', radius: 0, highlights: [] }) as unknown as CaptureClip;
const site = (url: string) => ({ url, title: 't', productName: 'Tab', description: '', promise: '', audience: '', problem: '', colors: [], fonts: [], interactive: true, pages: [], claims: [], capturedAt: '2026-01-01' });

describe('a locked part', () => {
  const locked = () => {
    const made = plan('i', 'tiktok'), main = made.sequences[0], tap: SynthClip = { id: 'tap', name: '', kind: 'synth', generator: 'tap', params: {}, seed: 1, start: 40, duration: 10, locked: false, enabled: true, gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'sfx', fx: [] };
    main.tracks[0].clips[1] = page('shot', 'cap', 30, 90);
    main.tracks.push(makeTrack('audio', 'Effects', [tap]));
    main.locks = [{ id: 'k', from: 0, to: 120, trackIds: [], what: ['all'], reason: 'approved' }];
    return { made, main, fill: (d: Project) => { d.captures.cap = capture('cap'); for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); d.ideas.push(idea('i', 'website', 1)); } };
  };
  test('is safe from everything automatic, wherever the change is made', async () => {
    const { made, main, fill } = locked(), id = await open({}, fill);
    const tries: [string, (d: Project) => void][] = [
      ['words in the opening', (d) => { (d.sequences[made.sequences[1].id].tracks[0].clips[0] as TextClip).text = 'Else'; }],
      ['a card on top', (d) => { d.sequences[main.id].tracks.push(makeTrack('visual', 'Card', [text('card', 0, 120)])); }],
      ['a hidden track', (d) => { d.sequences[main.id].tracks[0].hidden = true; }],
      ['muted buses', (d) => { for (const b of d.sequences[main.id].buses) b.muted = true; }],
      ['a shorter timeline', (d) => { d.sequences[main.id].duration = 40; }],
      ['a smaller lock', (d) => { d.sequences[main.id].locks[0].to = 1; }],
      ['new film', (d) => { d.captures.cap.frames[0].hash = 'new'; }],
    ];
    for (const [what, recipe] of tries) for (const origin of ['chat', 'insights']) expect((await send(id, recipe, { origin })).status, `${what} from ${origin}`).toBe(423);
    expect((await send(id, tries[0][1])).status).toBe(423);
    expect((await send(id, tries[3][1])).status).toBe(200); // a person listening to something else
  });
  test('keeps its picture when the site is filmed again, and says so', async () => {
    const { main, fill } = locked(), film: ServiceOverrides['website'] = { recapture: async ({ project: p }) => ({ captures: ['cap', 'free'].map((c): Capture => ({ ...p.captures[c], frames: [{ t: 0, file: 'new.png', hash: 'new' }], status: 'claim-changed', issues: ['It now says 12.'] })), changes: [] }) };
    const id = await open({ website: film }, (d) => { fill(d); d.captures.free = capture('free'); });
    const job = await run(`/api/projects/${id}/recapture`);
    expect(job).toMatchObject({ state: 'done', result: { warnings: [expect.stringContaining('“cap” is in a locked part')] } });
    const p = await project(id);
    expect([p.captures.cap.frames[0].hash, p.captures.free.frames[0].hash]).toEqual(['cap', 'new']);
    expect(p.captures.cap).toMatchObject({ status: 'claim-changed', issues: ['It now says 12.'] });
    await send(id, (d) => { d.sequences[main.id].locks = []; });
    await run(`/api/projects/${id}/recapture`);
    expect((await project(id)).captures.cap.frames[0].hash).toBe('new');
  });
});

describe('edits from the page', () => {
  const timeline = (d: Project) => { d.sequences.s = makeSequence({ id: 's', name: 's', width: 1080, height: 1920, duration: 300, tracks: [makeTrack('visual', 'V', [text('a', 0, 100), text('b', 100, 100)])] }); };
  test('are applied once, however often they are sent, also across a crash', async () => {
    const id = await open({}, timeline), now = await h.project(id), { change } = edit(now.project, 'Paste', (d) => { d.sequences.s.tracks[0].clips.push(text('c', 200, 100)); }), body = { id: 'edt_1', baseRev: now.rev, label: 'Paste', patches: change.patches };
    expect((await h.call('POST', `/api/projects/${id}/patch`, body)).body).toEqual({ rev: now.rev + 1 });
    expect((await h.call('POST', `/api/projects/${id}/patch`, body)).body).toEqual({ rev: now.rev + 1, known: true });
    await h.restart();
    expect((await h.call('POST', `/api/projects/${id}/patch`, body)).body).toMatchObject({ known: true });
    expect((await project(id)).sequences.s.tracks[0].clips.map((c) => c.id)).toEqual(['a', 'b', 'c']);
    await h.call('POST', `/api/projects/${id}/undo`);
    expect((await h.call('POST', `/api/projects/${id}/patch`, body)).body).toMatchObject({ known: true }); // undone is not the same as never arrived
    expect((await project(id)).sequences.s.tracks[0].clips).toHaveLength(2);
  });
  test('cannot leave two clips with one id, or on top of each other, except where they blend', async () => {
    const id = await open({}, timeline), clips = (d: Project) => d.sequences.s.tracks[0].clips as TextClip[];
    for (const bad of [(d: Project) => { clips(d).push(text('b', 200, 50)); }, (d: Project) => { clips(d)[1].start = 90; }]) expect(await send(id, bad)).toMatchObject({ status: 422, body: { error: expect.stringContaining('would damage the project') } });
    expect((await send(id, (d) => { clips(d)[1].start = 90; clips(d)[1].in = { type: 'dissolve', frames: 10 }; })).status).toBe(200);
    // An overlap that is there already does not stand in the way of putting it right.
    expect((await send(id, (d) => { delete clips(d)[1].in; clips(d)[0].text = 'x'; })).status).toBe(422);
    await h.server.app.store.change(id, 'Old fault', (d) => { delete clips(d)[1].in; }, { origin: 'system' });
    expect((await send(id, (d) => { clips(d)[0].text = 'x'; })).status).toBe(200);
  });
});

describe('shots that timelines use', () => {
  let visit = 0;
  const website = (direct?: NonNullable<Parameters<typeof fakeStudio>[2]>): ServiceOverrides['website'] => ({ studio: fakeStudio('website', [idea('i', 'website', 1)], direct), analyzeSite: async ({ url }) => { visit++; return { site: site(url), captures: [capture(`cap${visit}`, url)], evidence: [evidence(`ev${visit}`, 'website', { url, captureId: `cap${visit}` })] }; } });
  test('stay when the site is read again, also for campaign stills, unused openings and clips that are switched off', async () => {
    visit = 0;
    const id = await open({ website: website() });
    await run(`/api/projects/${id}/site`, { url: 'http://localhost:9/' });
    await h.server.app.store.change(id, 'Stills', (d) => { d.sequences.still = makeSequence({ id: 'still', name: 'Square still', width: 1080, height: 1920, duration: 30, role: 'film', tracks: [makeTrack('visual', 'V', [{ ...page('p', 'cap1', 0, 30), evidenceId: 'ev1', enabled: false }])] }); }, { origin: 'director' });
    await run(`/api/projects/${id}/site`, { url: 'http://localhost:9/pricing' });
    let p = await project(id);
    expect([Object.keys(p.captures), Object.keys(p.evidence)]).toEqual([['cap1', 'cap2'], ['ev1', 'ev2']]);
    expect((await h.call('GET', `/api/projects/${id}/versions`)).body.map((v: { label: string }) => v.label)).toContain('Before reading localhost:9 again');
    await run(`/api/projects/${id}/site`, { url: 'http://localhost:9/' });
    p = await project(id);
    expect(Object.keys(p.captures)).toEqual(['cap1', 'cap3']); // nothing used the second visit
  });
  test('come back with a cut that was directed while the site was read again', async () => {
    visit = 0;
    let go!: () => void;
    const wait = new Promise<void>((r) => { go = r; }), id = await open({ exporter: fakeExporter(), website: website(async (ctx, i, o) => { const p = plan(i.id, o.destination); p.sequences[0].tracks[0].clips[1] = { ...page('shot', Object.keys(ctx.project.captures)[0], 30, 90), evidenceId: 'ev1' }; await wait; return p; }) });
    await run(`/api/projects/${id}/site`, { url: 'http://localhost:9/' });
    const make = (await h.call('POST', `/api/projects/${id}/make`, { platforms: ['tiktok'] })).body as Job;
    await until(async () => (h.server.app.jobs.get(make.id).stages.some((s) => s.id.startsWith('direct') && s.state === 'running')));
    await run(`/api/projects/${id}/site`, { url: 'http://localhost:9/pricing' });
    expect(Object.keys((await project(id)).captures)).toEqual(['cap2']);
    go();
    expect((await h.finish(make)).state).toBe('done');
    const p = await project(id);
    expect([Object.keys(p.captures).sort(), Object.keys(p.evidence).sort()]).toEqual([['cap1', 'cap2'], ['ev1', 'ev2']]);
  });
});

test('making an idea again works after a cut of it was removed', async () => {
  // Like the real studios, this one names its timelines after the number of the take.
  const takes: number[] = [];
  const id = await open({ exporter: fakeExporter(), website: { studio: fakeStudio('website', [], async (_c, i, o) => {
    takes.push(o.variation ?? 0);
    const p = plan(i.id, o.destination), names = p.sequences.map((s, n) => [s.id, `seq_take${o.variation}_${n}`]);
    return JSON.parse(names.reduce((t, [a, b]) => t.replaceAll(a, b), JSON.stringify(p)));
  }) } }, (d) => { d.sites = [site('http://localhost:9/')]; d.ideas = [idea('i', 'website', 1)]; });
  const make = async () => (await run(`/api/projects/${id}/make`, { platforms: ['tiktok'], ideaIds: ['i'] })).state;
  expect([await make(), await make()]).toEqual(['done', 'done']);
  await send(id, (d) => { const gone = d.cuts.shift()!; for (const s of Object.keys(d.sequences)) if (s.startsWith('seq_take0')) delete d.sequences[s]; expect(gone.sequenceId).toBe('seq_take0_0'); });
  expect([await make(), await make()]).toEqual(['done', 'done']);
  expect(takes).toEqual([0, 1, 2, 3]); // every number once, so nothing was directed for nothing
  // A project from before the numbers were written down finds a free one too.
  await send(id, (d) => { delete d.settings.takes; });
  expect(await make()).toBe('done');
});

describe('the recording behind an asset', () => {
  /** A file's words stand for its contents; the working copy says what it was made from. */
  const media: ServiceOverrides['media'] = {
    importAsset: async (file) => { const { size, mtimeMs } = await import('node:fs').then((f) => f.statSync(file)), hash = await readFile(file, 'utf8'); return { ...asset('ast', file), name: 'clip', file: { path: file, scope: 'original', hash, size, mtimeMs } }; },
    fingerprintFile: (f) => readFile(f, 'utf8'),
    buildDerived: async (a, dir) => { const rel = `derived/ast/${a.file.hash}`; await mkdir(join(dir, rel), { recursive: true }); await copyFile(a.file.path, join(dir, rel, 'proxy.mp4')); return { proxy: `${rel}/proxy.mp4` }; },
  };
  const footage: ServiceOverrides['footage'] = { studio: fakeStudio('footage', []), analyzeFootage: async () => ({ transcripts: [], evidence: [], analyses: {} }) };
  async function withClip() {
    const id = await open({ media, footage }), file = join(h.home, 'clip.mp4');
    await writeFile(file, 'red');
    await run(`/api/projects/${id}/media`, { paths: [file] });
    return { id, file, now: async () => (await project(id)).assets.ast, idle: () => until(() => h.server.app.jobs.list(id).every((j) => j.state !== 'queued' && j.state !== 'running')) };
  }
  test('that was replaced on disk is noticed, and the person decides', async () => {
    const { id, file, now, idle } = await withClip();
    await writeFile(file, 'blue'); await h.restart(); await now();
    // Pictures come from the working copy at once, even before anybody looked inside the file.
    expect((await h.call('GET', `/api/projects/${id}/assets/ast/original`)).raw.toString()).toBe('red');
    await until(async () => (await now()).changed === true);
    expect(await now()).toMatchObject({ offline: false, file: { hash: 'red' }, derived: { proxy: 'derived/ast/red/proxy.mp4' } });
    // The old file comes back: nothing to decide any more. A new date alone means nothing either.
    await writeFile(file, 'red'); await utimes(file, 1, 1); await h.restart(); await now();
    await until(async () => (await now()).changed === undefined);
    await writeFile(file, 'blue'); await h.restart(); await now();
    await until(async () => (await now()).changed === true);
    expect((await h.call('POST', `/api/projects/${id}/assets/ast/relink`, { path: file, accept: true })).body).toMatchObject({ file: { hash: 'blue' } });
    await idle();
    expect(await now()).toMatchObject({ derived: { proxy: 'derived/ast/blue/proxy.mp4' } });
    expect((await now()).changed).toBeUndefined();
  });
  test('comes back with its own working files when choosing another is undone, or an earlier version is restored', async () => {
    const { id, now, idle } = await withClip(), other = join(h.home, 'other.mp4');
    await writeFile(other, 'blue');
    const v = (await h.call('POST', `/api/projects/${id}/versions`, { label: 'Before' })).body;
    await h.call('POST', `/api/projects/${id}/assets/ast/relink`, { path: other, accept: true }); await idle();
    const says = async () => { const a = await now(); return [a.file.hash, a.derived.proxy && await readFile(join(h.home, 'projects', id, a.derived.proxy), 'utf8')]; };
    expect(await says()).toEqual(['blue', 'blue']);
    while ((await now()).file.hash === 'blue') await h.call('POST', `/api/projects/${id}/undo`);
    await idle(); // the stand-in for ffmpeg writes in place, so its file may be read half written before this
    expect(await says()).toEqual(['red', 'red']);
    expect((await h.project(id)).canRedo).toBe(true); // getting the files ready again is not an edit
    while ((await h.project(id)).canRedo) await h.call('POST', `/api/projects/${id}/redo`);
    await idle();
    expect(await says()).toEqual(['blue', 'blue']);
    await h.call('POST', `/api/projects/${id}/versions/${v.id}/restore`); await idle();
    expect(await says()).toEqual(['red', 'red']);
  });
});

test('a project deleted while its pictures are drawn can be restored', async () => {
  let started = 0;
  const id = await open({ renderer: { RENDERER_VERSION: 't', FONTS: [] }, exporter: { renderStill: async () => { started++; await new Promise((r) => setTimeout(r, 30)); return Buffer.from('jpeg'); } } }, (d) => { d.sequences.s = makeSequence({ id: 's', name: 's', width: 10, height: 10, duration: 300 }); });
  const stills = Array.from({ length: 8 }, (_, i) => h.call('GET', `/api/projects/${id}/still?seq=s&f=${i}`));
  await until(() => started > 0);
  await h.call('DELETE', `/api/projects/${id}`);
  const answers = (await Promise.all(stills)).map((r) => r.status);
  expect(answers.filter((s) => s !== 200 && s !== 404)).toEqual([]);
  expect(await readdir(join(h.home, 'projects'))).toEqual([]);
  await mkdir(join(h.home, 'projects', id, 'cache', 'stills'), { recursive: true }); // left by an older version of CUT, or by the exporter
  const [t] = (await h.call('GET', '/api/trash')).body;
  expect((await h.call('POST', `/api/trash/${t.entry}/restore`)).status).toBe(200);
  expect((await project(id)).name).toBe('P');
  expect((await h.call('GET', '/api/trash')).body).toEqual([]);
});

test('jobs carry on when the database cannot be written, and are written down once it can', async () => {
  const made = plan('i', 'tiktok'), id = await open({ exporter: fakeExporter({ frameMs: 5 }) }, (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); }, { concurrency: { render: 1 } });
  const { db, events, jobs } = h.server.app, prepare = db.prepare.bind(db), notices: string[] = [];
  let full = false;
  events.subscribe((e: ServerEvent) => { if (e.type === 'notice') notices.push(e.message); });
  (db as { prepare: typeof prepare }).prepare = (sql) => { if (full && sql.startsWith('INSERT INTO jobs')) throw new Error('database or disk is full'); return prepare(sql); };
  const render = async () => (await h.call('POST', `/api/projects/${id}/render`, { sequenceId: made.cut.sequenceId })).body as Job;
  const first = await render(), second = await render();
  await until(() => jobs.get(first.id).state === 'running');
  full = true;
  const third = await render();
  expect(jobs.list(id)).toHaveLength(3);
  for (const j of [first, second, third]) expect((await h.finish(j)).state).toBe('done');
  expect(notices).toEqual([expect.stringContaining('database or disk is full')]);
  full = false;
  await h.restart();
  expect(h.server.app.jobs.list(id).map((j) => j.state)).toEqual(['done', 'done', 'done']);
});
