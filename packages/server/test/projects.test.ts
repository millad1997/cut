import { appendFile, mkdir, readdir, readFile, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { edit, makeSequence, makeTrack, type Project, type ProjectPayload, type VersionInfo } from '@cut/core';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { whyNot } from '../src/db.ts';
import { asset, capture, evidence, harness, idea, text, type Harness } from './helpers.ts';

let h: Harness, p: ProjectPayload;
const url = (rest = '') => `/api/projects/${p.project.id}${rest}`;
/** What the browser does: make the edit locally, then send its patches. */
async function send(label: string, recipe: (d: Project) => void, extra: Record<string, unknown> = {}) {
  const now = await h.project(p.project.id);
  const { change } = edit(now.project, label, recipe);
  return h.call('POST', url('/patch'), { baseRev: now.rev, label, patches: change.patches, inverse: change.inverse, ...extra });
}
beforeEach(async () => {
  h = await harness();
  p = (await h.call('POST', '/api/projects', { name: 'First' })).body;
  await send('Add a timeline', (d) => { const s = makeSequence({ id: 'seq', name: 'Cut', width: 1080, height: 1920, duration: 200 }); s.tracks = [{ ...makeTrack('visual', 'V1', [text('a', 0, 60), text('b', 60, 60), text('c', 120, 60)]), id: 'v1' }]; d.sequences.seq = s; });
});
afterEach(() => h.dispose());

test('creates, lists, renames and reads projects', async () => {
  expect(p.project.name).toBe('First');
  await h.call('PATCH', url(), { name: 'Second', brief: { audience: 'cyclists' }, brand: { colors: ['#123456'] } });
  const now = await h.project(p.project.id);
  expect(now.project.name).toBe('Second');
  expect(now.project.brief.audience).toBe('cyclists');
  const list = (await h.call('GET', '/api/projects')).body;
  expect(list).toMatchObject([{ id: p.project.id, name: 'Second', studios: [], cuts: 0, exports: 0, offlineAssets: 0 }]);
  expect((await h.call('GET', '/api/projects/nope')).status).toBe(404);
  expect((await h.call('PATCH', url(), { brief: { goal: 'fame' } })).status).toBe(400);
});

test('an edit based on an old revision is refused with the current one', async () => {
  const stale = await h.call('POST', url('/patch'), { baseRev: 0, label: 'Late', patches: [{ op: 'replace', path: ['name'], value: 'x' }], inverse: [] });
  expect(stale.status).toBe(409);
  expect(stale.body.rev).toBe(1);
  expect((await h.project(p.project.id)).project.name).toBe('First');
});

test('an edit that would damage the project is refused and leaves it as it was', async () => {
  const bad = [
    [{ op: 'replace', path: ['sequences', 'seq', 'duration'], value: -4 }],
    [{ op: 'replace', path: ['sequences', 'missing', 'duration'], value: 4 }],
    [{ op: 'replace', path: ['id'], value: 'prj_other' }],
    [{ op: 'replace', path: [], value: {} }],
    [{ op: 'add', path: ['__proto__', 'polluted'], value: true }],
  ];
  for (const patches of bad) {
    const r = await h.call('POST', url('/patch'), { baseRev: 1, label: 'Bad', patches, inverse: [] });
    expect(r.status, JSON.stringify(patches)).toBeGreaterThanOrEqual(400);
    expect(r.status).toBeLessThan(500);
  }
  const now = await h.project(p.project.id);
  expect(now.rev).toBe(1);
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

test('undo and redo survive a restart, and do not trust the inverse the browser sent', async () => {
  await send('Move a title', (d) => { d.sequences.seq.tracks[0].clips[2].start = 140; }, { inverse: [{ op: 'replace', path: ['name'], value: 'hijacked' }] });
  await send('Rename', (d) => { d.name = 'Renamed'; });
  expect((await h.call('POST', url('/undo'))).body).toMatchObject({ project: { name: 'First' }, canRedo: true, redoLabel: 'Rename', undoLabel: 'Move a title' });

  await h.restart();
  const back = await h.project(p.project.id);
  expect(back).toMatchObject({ canUndo: true, canRedo: true, undoLabel: 'Move a title', redoLabel: 'Rename' });
  expect(back.recovered).toBeUndefined();
  const undone = (await h.call('POST', url('/undo'))).body as ProjectPayload;
  expect(undone.project.sequences.seq.tracks[0].clips[2].start).toBe(120);
  expect(undone.project.name).toBe('First');
  await h.call('POST', url('/redo'));
  expect((await h.call('POST', url('/redo'))).body.project.name).toBe('Renamed');
  expect((await h.call('POST', url('/redo'))).status).toBe(409);
});

test('background results stay off the undo stack unless they touch what an undo step refers to', async () => {
  const { store } = h.server.app, id = p.project.id;
  await send('Rename', (d) => { d.name = 'Renamed'; });
  await store.change(id, 'Add clip', (d) => { d.assets.x = asset('x', '/nowhere.mp4'); }, { origin: 'system', undoable: false });
  expect((await h.project(id)).undoLabel).toBe('Rename');
  await h.call('POST', url('/undo'));
  const now = await h.project(id);
  expect(now.project.name).toBe('First');
  expect(now.project.assets.x).toBeDefined();

  // The user edits idea 1 by position. New ideas shift positions, so replacing the list must itself be undoable.
  await store.change(id, 'Ideas', (d) => { d.ideas = [idea('i0', 'website', 1), idea('i1', 'website', 2)]; }, { origin: 'system', undoable: false });
  await send('Reword hook', (d) => { d.ideas[1].hook = 'mine'; });
  await store.change(id, 'New story ideas', (d) => { d.ideas = [idea('i9', 'website', 3), d.ideas[1]]; }, { origin: 'system', undoable: false });
  expect((await h.project(id)).undoLabel).toBe('New story ideas');
  await h.call('POST', url('/undo'));
  const ideas = (await h.call('POST', url('/undo'))).body.project.ideas;
  expect(ideas.map((i: { id: string; hook: string }) => [i.id, i.hook])).toEqual([['i0', 'h'], ['i1', 'h']]);
});

test('locked material cannot be changed by anyone, and automatic edits cannot unlock it', async () => {
  await send('Lock the middle', (d) => { d.sequences.seq.locks.push({ id: 'l1', from: 60, to: 120, trackIds: [], what: ['all'], reason: 'approved' }); });
  const change = (recipe: (d: Project) => void, origin = 'user') => send('Edit', recipe, { origin });
  const clips = (d: Project) => d.sequences.seq.tracks[0].clips;

  expect((await change((d) => { clips(d)[0].duration = 50; })).status).toBe(200); // outside the lock
  const r = await change((d) => { clips(d)[1].start = 66; });
  expect(r.status).toBe(423);
  expect(r.body.error).toContain('approved');
  expect((await change((d) => { clips(d).splice(1, 1); })).status).toBe(423);
  expect((await change((d) => { (clips(d)[1] as { text: string }).text = 'new words'; })).status).toBe(423);
  expect((await change((d) => { d.sequences.seq.locks = []; }, 'chat')).status).toBe(423);
  expect((await change((d) => { delete d.sequences.seq; }, 'insights')).status).toBe(423);

  // A clip that reaches into the lock may still be changed on its free side.
  await change((d) => { clips(d)[1].start = 60; clips(d)[1].duration = 60; d.sequences.seq.locks[0] = { id: 'l2', from: 80, to: 100, trackIds: [], what: ['all'], reason: '' }; });
  expect((await change((d) => { clips(d)[1].duration = 45; })).status).toBe(200);
  expect((await change((d) => { clips(d)[1].duration = 35; })).status).toBe(423);

  // A person can unlock and edit in one step.
  expect((await change((d) => { d.sequences.seq.locks = []; (clips(d)[1] as { text: string }).text = 'free'; })).status).toBe(200);
  await change((d) => { d.sequences.seq.tracks[0].locked = true; });
  expect((await change((d) => { clips(d)[0].start = 1; })).status).toBe(423);
});

test('switching an opening respects locks', async () => {
  const { plan } = await import('./helpers.ts');
  const made = plan('i', 'tiktok');
  await h.server.app.store.change(p.project.id, 'Make', (d) => { for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); }, { origin: 'director' });
  const at = url(`/cuts/${made.cut.id}/opening`);
  const r = await h.call('POST', at, { variantId: 'b' });
  expect(r.body.project.sequences[made.cut.sequenceId].openings.active).toBe('b');
  expect((await h.call('POST', at, { variantId: 'zz' })).status).toBe(404);
  await send('Lock opening', (d) => { d.sequences[made.cut.sequenceId].locks.push({ id: 'k', from: 0, to: 30, trackIds: [], what: ['all'], reason: '' }); });
  expect((await h.call('POST', at, { variantId: 'a' })).status).toBe(423);
});

test('named and automatic versions can be compared and restored, and restoring can be undone', async () => {
  const v = (await h.call('POST', url('/versions'), { label: 'Approved' })).body as VersionInfo;
  await send('Rename', (d) => { d.name = 'Later'; delete d.sequences.seq; d.assets.n = asset('n', '/new/place.mp4'); });
  expect((await h.call('GET', url(`/versions/${v.id}`))).body.project.name).toBe('First');
  const r = (await h.call('POST', url(`/versions/${v.id}/restore`))).body as ProjectPayload;
  expect(r.project.name).toBe('First');
  expect(r.project.sequences.seq.tracks[0].clips).toHaveLength(3);
  expect(r.undoLabel).toBe('Restore “Approved”');
  const list = (await h.call('GET', url('/versions'))).body as VersionInfo[];
  expect(list.map((x) => [x.label, x.auto])).toEqual([['Before restoring “Approved”', true], ['Approved', false]]);
  expect((await h.call('POST', url('/undo'))).body.project).toMatchObject({ name: 'Later', assets: { n: {} } });
  expect((await h.call('GET', url('/versions/..%2F..%2Fproject'))).status).toBe(404);
});

test('duplicating gives an independent project with its own history and files', async () => {
  await writeFile(join(h.home, 'projects', p.project.id, 'media.txt'), 'x');
  const copy = (await h.call('POST', url('/duplicate'))).body as ProjectPayload;
  expect(copy.project).toMatchObject({ name: 'First copy', sequences: { seq: {} } });
  expect(copy.project.id).not.toBe(p.project.id);
  expect(copy).toMatchObject({ rev: 0, canUndo: false });
  expect(await readFile(join(h.home, 'projects', copy.project.id, 'media.txt'), 'utf8')).toBe('x');
  expect((await h.call('GET', '/api/projects')).body).toHaveLength(2);
});

test('deleting moves to the trash and can be reversed', async () => {
  await h.call('DELETE', url());
  expect((await h.call('GET', url())).status).toBe(404);
  expect((await h.call('GET', '/api/projects')).body).toEqual([]);
  const [t] = (await h.call('GET', '/api/trash')).body;
  expect(t.name).toBe('First');
  expect((await h.call('POST', `/api/trash/${t.entry}/restore`)).body.project.name).toBe('First');
});

test('a journal cut off mid-line loses only the unfinished change', async () => {
  await send('Rename', (d) => { d.name = 'Saved'; });
  await h.server.close();
  const dir = join(h.home, 'projects', p.project.id);
  const line = (rev: number, name: string) => JSON.stringify({ t: 'do', rev, undoable: true, entry: { id: `c${rev}`, at: '2026-01-01T00:00:00Z', origin: 'user', label: name, patches: [{ op: 'replace', path: ['name'], value: name }], inverse: [{ op: 'replace', path: ['name'], value: 'Saved' }] } });
  await appendFile(join(dir, 'journal.jsonl'), `${line(3, 'From journal')}\n${line(4, 'Torn').slice(0, 60)}`);
  await h.restart();
  const back = await h.project(p.project.id);
  expect(back).toMatchObject({ rev: 3, recovered: true, undoLabel: 'From journal', project: { name: 'From journal' } });
  expect((await stat(join(dir, 'journal.jsonl'))).size).toBe(0);
  await send('Go on', (d) => { d.name = 'Next'; });
  expect((await h.project(p.project.id)).recovered).toBeUndefined();
});

test('a damaged project file is reported, not replaced, and can be recovered from a version', async () => {
  const v = (await h.call('POST', url('/versions'), { label: 'Good' })).body as VersionInfo;
  await h.server.close();
  const file = join(h.home, 'projects', p.project.id, 'project.cut');
  await writeFile(file, '{"format":"cut",');
  await h.restart();
  const r = await h.call('GET', url());
  expect(r.status).toBe(422);
  expect(r.body.hint).toContain('versions');
  expect(await readFile(file, 'utf8')).toBe('{"format":"cut",');
  expect((await h.call('GET', '/api/projects')).body[0].name).toContain('cannot be read');

  const [listed] = (await h.call('GET', url('/versions'))).body as VersionInfo[];
  expect(listed.id).toBe(v.id);
  expect((await h.call('POST', url(`/versions/${v.id}/restore`))).body.project).toMatchObject({ name: 'First', sequences: { seq: {} } });
  expect((await readdir(join(h.home, 'projects', p.project.id))).some((f) => /^damaged-\d+-project\.cut$/.test(f))).toBe(true);

  await h.server.close();
  await writeFile(file, 'gone');
  await h.restart();
  expect((await h.call('DELETE', url())).status).toBe(200); // even an unreadable project can be put away
});

test('two servers cannot use the same folder', async () => {
  const { createServer } = await import('../src/index.ts');
  await expect(createServer({ home: h.home })).rejects.toThrow(/already running/);
});

test('a full disk is not taken for a second copy of CUT', () => {
  const full = new DatabaseSync(':memory:');
  full.exec('CREATE TABLE t (a); PRAGMA max_page_count = 2;');
  let error: unknown;
  try { for (;;) full.exec(`INSERT INTO t VALUES ('${'x'.repeat(4000)}')`); } catch (e) { error = e; }
  expect(whyNot(h.home, error)).toMatchObject({ message: expect.stringMatching(/disk with the folder .* is full/), hint: expect.stringMatching(/trash.*cache/) });
  const other = Object.assign(new Error('file is not a database'), { errcode: 26 });
  expect(whyNot(h.home, other)).toBe(other);
});

test('pictures of an interrupted website reading go away in time, and nothing a version or an undo step shows does', async () => {
  const { id } = p.project, dir = join(h.home, 'projects', id, 'captures'), store = h.server.app.store;
  const names = ['cap_used', 'cap_undone', 'cap_version', 'cap_lost', 'cap_new'], put = (n: string) => store.change(id, `Film ${n}`, (d) => { d.captures[n] = capture(n); }, { origin: 'user' });
  for (const n of names) { await mkdir(join(dir, n), { recursive: true }); await writeFile(join(dir, n, '0.png'), n); }
  await put('cap_version');
  await store.addVersion(id, 'Before', false);
  await store.change(id, 'Remove', (d) => { delete d.captures.cap_version; }, { origin: 'system', undoable: false });
  await put('cap_used');
  await put('cap_undone');
  await h.call('POST', `/api/projects/${id}/undo`);
  const old = new Date(Date.now() - 2 * 86_400_000);
  for (const n of names.slice(0, 4)) await utimes(join(dir, n), old, old);
  await h.restart();
  await h.project(id);
  await expect.poll(async () => (await readdir(dir)).sort()).toEqual(['cap_new', 'cap_undone', 'cap_used', 'cap_version']);
});

test('correcting a transcript keeps ids of sentences that did not move', async () => {
  const word = (t0: number, textValue: string) => ({ t0, t1: t0 + 0.3, text: textValue });
  await h.server.app.store.change(p.project.id, 'Transcript', (d) => {
    d.transcripts.t = { id: 't', assetId: 'x', lang: 'en', engine: 'test', imported: false, speakers: {}, words: [word(0, 'It'), word(0.4, 'hums.'), word(1, 'Fixed.')], sentences: [{ id: 's-a', w0: 0, w1: 2, t0: 0, t1: 0.7, text: 'It hums.' }, { id: 's-b', w0: 2, w1: 3, t0: 1, t1: 1.3, text: 'Fixed.' }] };
    d.evidence.e = evidence('e', 'footage');
  }, { origin: 'system' });
  const r = await h.call('POST', url('/transcripts/t'), { words: [word(0, 'It'), word(0.4, 'still'), word(0.7, 'hums.'), word(1, 'Fixed!')] });
  expect(r.body.sentences.map((s: { id: string; text: string }) => [s.id, s.text])).toEqual([['s-a', 'It still hums.'], ['s-b', 'Fixed!']]);
  expect((await h.call('POST', url('/transcripts/nope'), { words: [] })).status).toBe(404);
});
