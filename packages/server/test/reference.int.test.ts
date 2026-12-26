/** Learning a look through the API: what is kept, what is not, and what happens to cuts. References are drawn here; only story-finding and exporting are replaced. */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { edit, stableStringify, type Job, type Project, type VideoClip } from '@cut/core';
import { CutBuilder, recipeFor } from '@cut/director';
import { storyOf, type LearnedLook, type StyledRecord } from '@cut/reference';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeFilm } from '../../reference/test/film.ts';
import { fakeExporter, fakeStudio, harness, idea, quiet, type Harness } from './helpers.ts';

const LOGO = 'ZORBLAX', NAME = 'secret-campaign-final.mp4';
let h: Harness, id = '', reference = '', lookId = '';
const at = (rest = '', p = id) => `/api/projects/${p}${rest}`, project = async (p = id): Promise<Project> => (await h.project(p)).project;
const filesIn = async (dir: string): Promise<string[]> => (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name).slice(h.home.length + 1)).sort();

/** A plain cut with the kit every studio uses, from whatever film is in the project. */
const direct = async (ctx: Parameters<Parameters<typeof fakeStudio>[2] & object>[0], i: Parameters<Parameters<typeof fakeStudio>[2] & object>[1], o: Parameters<Parameters<typeof fakeStudio>[2] & object>[2]) => {
  const r = recipeFor(o.destination, i, ctx, o), b = new CutBuilder({ project: ctx.project, name: `Cut ${o.destination}`, scope: `${i.id}${o.destination}${ctx.project.cuts.length}`, recipe: r }), film = Object.values(ctx.project.assets).find((a) => a.video)!.id;
  b.videoClip(film, { from: 0, to: 6, beat: 'setup' }); b.videoClip(film, { from: 7, to: 10, beat: 'payoff' });
  b.captionsFromWords('we tried it once and then we tried it again until it worked'.split(' ').map((text, k) => ({ text, t0: 0.4 + k * 0.4, t1: 0.75 + k * 0.4 }))); b.bed();
  const { sequence } = b.build();
  return { cut: { id: `cut_${sequence.id}`, ideaId: i.id, destination: o.destination, sequenceId: sequence.id, name: sequence.name, look: r.look.id, direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'source' as const }, post: { caption: '', title: '', searchPhrases: [], hashtags: [] }, covers: [], testPlan: [], warnings: [], approved: false, createdAt: new Date(0).toISOString() }, sequences: [sequence], assets: [] };
};

beforeAll(async () => {
  h = await harness({ services: { ...quiet, exporter: fakeExporter(), footage: { studio: fakeStudio('footage', [idea('f', 'footage', 1)], direct), analyzeFootage: async () => ({ transcripts: [], evidence: [], analyses: {} }) } } });
  const dir = join(h.home, '..', 'reference-input');
  await mkdir(dir, { recursive: true });
  reference = join(dir, NAME);
  await makeFilm({
    file: reference, w: 640, h: 360, seed: 11, shots: [1, 0.8, 1.2, 1, 0.9, 1.1, 1, 1].map((sec) => ({ sec })), mark: { text: LOGO, size: 18, x: 0.04, y: 0.09 }, grade: { exposure: -0.2, saturation: 0.3, temperature: -0.3 },
    words: { list: ['TRY THIS', 'ONE THING', 'BEFORE YOU', 'BUY MORE', 'THEN LOOK', 'AT THAT', 'BIG CHANGE'].map((text, i) => ({ from: 0.1 + i, to: 0.9 + i, text })), family: 'Inter', weight: 900, size: 40, y: 0.7, color: '#ffffff', outline: '#000000' }, sound: { bed: { style: 'circuit', bpm: 120 } },
  });
  id = (await h.call('POST', '/api/projects', { name: 'Looks' })).body.project.id;
  const own = join(dir, 'mine.mp4');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=2560x1440:r=30:d=11', '-f', 'lavfi', '-i', 'sine=330:d=11', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', own]);
  await h.finish((await h.call('POST', at('/media'), { paths: [own] })).body as Job);
}, 300_000);
afterAll(() => h.dispose());

describe('what may be used as a reference', () => {
  it('is up to three local videos, and never a link', async () => {
    const ask = async (paths: string[]) => { const r = await h.call('POST', at('/references'), { paths }); return [r.status, r.body.error] as const; };
    expect((await ask(['https://www.tiktok.com/@a/video/1']))[1]).toBe('CUT does not download videos from other sites.');
    expect((await ask([join(h.home, 'nothing.mp4')]))[0]).toBe(404); expect((await ask(['relative.mp4']))[0]).toBe(400);
    expect((await ask([join(h.home, 'cut.sqlite')]))[0]).toBe(415); expect((await ask([]))[0]).toBe(400);
    expect((await ask([reference, reference, reference, reference]))[1]).toMatch(/up to 3/);
  });
});

describe('learning from an uploaded reference', () => {
  it('keeps numbers and nothing else', async () => {
    const before = await filesIn(h.home), edge = '----cut-test-edge', film = await readFile(reference);
    const body = Buffer.concat([Buffer.from(`--${edge}\r\ncontent-disposition: form-data; name="label"\r\n\r\nCool and quick\r\n--${edge}\r\ncontent-disposition: form-data; name="files"; filename="${NAME}"\r\ncontent-type: video/mp4\r\n\r\n`), film, Buffer.from(`\r\n--${edge}--\r\n`)]);
    const job = await h.finish((await h.call('POST', at('/references'), body, { 'content-type': `multipart/form-data; boundary=${edge}` })).body as Job);
    expect(job, JSON.stringify(job.error)).toMatchObject({ state: 'done', result: { measured: 1 } });
    lookId = job.result!.lookId as string;
    const look = (await project()).looks[lookId] as LearnedLook;
    expect(look.label).toBe('Cool and quick'); expect(look.learned.references).toHaveLength(1); expect(look.learned.targets.captions).toMatchObject({ caps: true, backing: 'outline' }); expect(look.motion.shot.even).toBeGreaterThan(0.7); expect(look.motion.shot.even).toBeLessThan(1.4);
    // Nothing new on disk except the project's own bookkeeping: no copy, no frame, no sound.
    const fresh = (await filesIn(h.home)).filter((f) => !before.includes(f));
    expect(fresh.filter((f) => !/(project\.cut(\.\w+\.tmp)?|journal\.jsonl|\.sqlite(-\w+)?|versions\/[^/]+)$/.test(f))).toEqual([]);
    // And nothing in any file that comes from the reference: not its name, its logo, its words, or pixels in disguise.
    for (const f of await filesIn(h.home)) if ((await stat(join(h.home, f))).size < 3e7 && !/^projects\/[^/]+\/derived\//.test(f)) { const raw = (await readFile(join(h.home, f))).toString('latin1'); for (const secret of [LOGO, 'zorblax', 'secret-campaign', 'BUY MORE', 'buy more']) expect(raw.includes(secret), `${secret} in ${f}`).toBe(false); }
    expect(JSON.stringify(look)).not.toMatch(/data:|base64|[A-Za-z0-9+/]{60,}/);
    expect(Object.values((await project()).assets).map((a) => a.name)).toEqual(['mine.mp4']);
    expect(await readFile(reference)).toEqual(film);
  }, 200_000);
});

describe('new cuts in a learned look', () => {
  it('are directed in it and matched to the footage', async () => {
    const now = await h.project(id), { change } = edit(now.project, 'Look', (d: Project) => { d.brief.look = lookId; });
    expect((await h.call('POST', at('/patch'), { baseRev: now.rev, ...change })).status).toBe(200);
    await h.finish((await h.call('POST', at('/ideas'), {})).body as Job);
    const job = await h.finish((await h.call('POST', at('/make'), { platforms: ['tiktok'], quality: 'draft' })).body as Job);
    expect(job, JSON.stringify([job.error, job.stages])).toMatchObject({ state: 'done' });
    const p = await project(), cut = p.cuts[0], pictures = p.sequences[cut.sequenceId].tracks.flatMap((t) => t.clips).filter((c): c is VideoClip => c.kind === 'video');
    expect(cut.look).toBe(lookId); expect(pictures.length).toBeGreaterThan(2); // six seconds in one shot is not how this reference looks
    expect(cut.direction.shots).toMatch(/step closer|graded towards/);
    for (const c of pictures) expect(c.effects.filter((e) => e.type === 'color')).toHaveLength(1);
  });
});

describe('styling a cut', () => {
  it('makes a copy that tells the same story, and one undo takes it back', async () => {
    const now = await h.project(id), { change } = edit(now.project, 'Look', (d: Project) => { d.brief.look = 'documentary'; });
    await h.call('POST', at('/patch'), { baseRev: now.rev, ...change });
    await h.finish((await h.call('POST', at('/make'), { platforms: ['reels'], quality: 'draft' })).body as Job);
    const p = await project(), cut = p.cuts.at(-1)!, original = stableStringify(p.sequences[cut.sequenceId]);
    const job = await h.finish((await h.call('POST', at(`/looks/${lookId}/apply`), { cutId: cut.id })).body as Job);
    expect(job, JSON.stringify(job.error)).toMatchObject({ state: 'done', result: { cutId: cut.id } });
    const q = await project(), copy = q.cuts.find((c) => c.id === job.result!.styledCutId)!, record = (q.settings.styled as Record<string, StyledRecord>)[copy.id];
    expect(stableStringify(q.sequences[cut.sequenceId])).toBe(original); expect(copy).toMatchObject({ look: lookId, approved: false }); expect(record).toMatchObject({ from: cut.id, look: lookId }); expect(record.changes.length).toBeGreaterThan(1);
    expect(storyOf(q.sequences, copy.sequenceId)).toEqual(storyOf(q.sequences, cut.sequenceId)); expect(stableStringify(q.sequences[copy.sequenceId])).not.toBe(original);
    expect(Object.keys(q.assets)).toEqual(Object.keys(p.assets));
    // A copy of a copy would hide what it came from.
    expect((await h.call('POST', at(`/looks/${lookId}/apply`), { cutId: copy.id })).status).toBe(409);
    // Doing it again replaces the copy instead of piling them up.
    const again = await h.finish((await h.call('POST', at(`/looks/${lookId}/apply`), { cutId: cut.id, replace: copy.id })).body as Job), r = await project();
    expect(r.cuts.some((c) => c.id === copy.id)).toBe(false); expect(r.cuts).toHaveLength(q.cuts.length); expect(Object.keys(r.sequences)).toHaveLength(Object.keys(q.sequences).length);
    await h.call('POST', at('/undo')); expect((await project()).cuts.some((c) => c.id === copy.id)).toBe(true); await h.call('POST', at('/redo'));
    expect((await h.call('DELETE', at(`/styled/${again.result!.styledCutId as string}`))).status).toBe(200);
    const end = await project(); expect(end.cuts).toHaveLength(p.cuts.length); expect(Object.keys(end.sequences).sort()).toEqual(Object.keys(p.sequences).sort());
  });
});

describe('the library', () => {
  it('carries a look to another project and lets go of it', async () => {
    expect((await h.call('PUT', `/api/looks/${lookId}`, { projectId: id })).status).toBe(200);
    const [kept] = (await h.call('GET', '/api/looks')).body as LearnedLook[]; expect(kept).toMatchObject({ id: lookId, label: 'Cool and quick' });
    const other = (await h.call('POST', '/api/projects', { name: 'Second' })).body.project.id as string;
    expect((await h.call('POST', at('/looks', other), { from: lookId })).status).toBe(200); expect((await project(other)).looks[lookId]).toEqual(kept);
    expect((await h.call('DELETE', `/api/looks/${lookId}`)).status).toBe(200); expect((await h.call('GET', '/api/looks')).body).toEqual([]);
    expect((await project(other)).looks[lookId]).toEqual(kept); // projects keep their own copy
    expect((await h.call('POST', at('/looks', other), { from: lookId })).status).toBe(404); expect((await h.call('PUT', '/api/looks/..%2F..%2Fx', { projectId: id })).status).toBe(404);
  });
});
