/** Things that go wrong on real computers, tried through the real server. Lower-level cases live beside each package. */
import { execFile } from 'node:child_process';
import { mkdir, readFile, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ChatProposal, Job, Project, ProjectPayload, Transcript } from '@cut/core';
import { root, startApp, type AppUnderTest } from '../app.ts';

const run = promisify(execFile), media = join(root, '.cut-test/resilience');
const ff = (...a: string[]) => run('ffmpeg', ['-y', '-v', 'error', ...a]);
let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; await mkdir(media, { recursive: true }); app = await startApp('resilience'); });
afterAll(() => app?.close());
const start = async (path: string, body: unknown): Promise<Job> => { const j = await app.call<Job>('POST', path, body); await app.server.app.jobs.settled(j.id); return (await app.call<Job[]>('GET', 'jobs')).find((x) => x.id === j.id)!; };

test('an address that cannot be opened ends with one clear sentence and leaves the project usable', async () => {
  const id = await app.create('Unreachable');
  const job = await start(`projects/${id}/site`, { url: 'http://localhost:9' });
  expect(job.state).toBe('failed');
  expect(job.error!.message).toMatch(/localhost:9|could not|reach|open/i);
  expect(job.error!.message).not.toMatch(/ECONNREFUSED|net::|stack|at \w+ \(/);
  expect((await app.project(id)).sites).toEqual([]);
});

test('one broken file does not cost the good ones, and missing sound is not invented', async () => {
  const good = join(media, 'good.mp4'), broken = join(media, 'broken.mp4'), text = join(media, 'notes.mp4');
  await ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=6', '-an', '-pix_fmt', 'yuv420p', good);
  await ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=6', '-pix_fmt', 'yuv420p', broken);
  await truncate(broken, 4000);
  await writeFile(text, 'this is not a video');
  const id = await app.create('Mixed');
  const job = await start(`projects/${id}/media`, { paths: [good, broken, text] });
  expect(job.state).toBe('done');
  expect(JSON.stringify(job.result)).toMatch(/broken\.mp4/);
  expect(JSON.stringify(job.result)).toMatch(/notes\.mp4/);
  const p = await app.project(id), assets = Object.values(p.assets);
  expect(assets.map((a) => a.name)).toEqual([expect.stringMatching(/^good/)]);
  expect(assets[0].audio).toBeUndefined();
  expect(assets[0].derived.audio).toBeUndefined();
  expect(Object.keys(p.transcripts)).toEqual([]);
});

test('a long recording with a changing frame rate keeps picture and time together', async () => {
  const parts = await Promise.all([['a', 30, 200], ['b', 12, 200], ['c', 24, 200]].map(async ([n, r, d]) => { const f = join(media, `vfr-${n}.mkv`); await ff('-f', 'lavfi', '-i', `testsrc=s=320x180:r=${r}:d=${d}`, '-f', 'lavfi', '-i', `sine=f=440:d=${d}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f); return f; }));
  await writeFile(join(media, 'list.txt'), parts.map((f) => `file '${f}'`).join('\n'));
  const long = join(media, 'long-vfr.mp4');
  await ff('-f', 'concat', '-safe', '0', '-i', join(media, 'list.txt'), '-c', 'copy', '-fps_mode', 'passthrough', long);
  const id = await app.create('Long');
  expect((await start(`projects/${id}/media`, { paths: [long] })).state).toBe('done');
  const p: Project = await app.project(id), a = Object.values(p.assets)[0];
  expect(a.video!.vfr).toBe(true);
  expect(a.video!.durationSec).toBeCloseTo(600, 0);
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', join(app.dir(id), a.derived.proxy!)]);
  expect(Math.abs(Number(stdout) - 600)).toBeLessThan(0.5);
}, 1_500_000);

test('subtitles with impossible times are repaired out loud', async () => {
  const f = join(media, 'talk.mp4');
  await ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=12', '-f', 'lavfi', '-i', 'sine=f=300:d=12', '-pix_fmt', 'yuv420p', f);
  const id = await app.create('Subtitles');
  await start(`projects/${id}/media`, { paths: [f] });
  const asset = Object.keys((await app.project(id)).assets)[0];
  const srt = '1\n00:00:05,000 --> 00:00:04,000\nBackwards in time\n\n2\n00:00:01,000 --> 00:00:09,000\nFar too long\n';
  const r = await app.call<{ problems: string[] } & Transcript>('POST', `projects/${id}/transcripts/${asset}`, { import: { format: 'srt', text: srt } });
  expect(r.problems.length).toBeGreaterThan(0);
  const t = Object.values((await app.project(id)).transcripts)[0];
  expect(t.imported).toBe(true);
  t.words.forEach((w, i) => { expect(w.t1).toBeGreaterThan(w.t0); if (i) expect(w.t0).toBeGreaterThanOrEqual(t.words[i - 1].t0); });
});

test('locked material is refused by chat and by a direct edit alike', async () => {
  const id = await app.create('Locked'), { makeSequence, makeTrack, edit, LockedError, trimClip } = await import('@cut/core');
  const open = await app.call<ProjectPayload>('GET', `projects/${id}`);
  const seq = makeSequence({ id: 'seq1', name: 'Main', width: 1080, height: 1920, duration: 90 });
  seq.tracks = [makeTrack('caption', 'Subtitles', [{ id: 'c1', kind: 'caption', name: '', start: 0, duration: 60, locked: false, enabled: true, text: 'Approved words', words: [] }], { captionStyle: { family: 'Inter', weight: 700, italic: false, size: 60, lineHeight: 1.1, tracking: 0, color: '#ffffff', align: 'center', uppercase: false } })];
  seq.locks = [{ id: 'l1', from: 0, to: 90, trackIds: [], what: ['all'], reason: 'approved' }];
  const { change } = edit(open.project, 'Add', (d) => { d.sequences.seq1 = seq; });
  await app.call('POST', `projects/${id}/patch`, { baseRev: open.rev, label: 'Add', patches: change.patches, inverse: change.inverse });
  const reply = await app.call<ChatProposal>('POST', `projects/${id}/chat`, { text: 'make the captions bigger', sequenceId: 'seq1' });
  expect(reply.changes).toEqual([]);
  expect(reply.skipped[0].why).toMatch(/locked/i);
  expect(() => trimClip(structuredClone(seq), 'c1', 'out', -10)).toThrow(LockedError);
  const before = await readFile(join(app.dir(id), 'project.cut'), 'utf8').catch(() => '');
  const now = await app.call<ProjectPayload>('GET', `projects/${id}`);
  await expect(app.call('POST', `projects/${id}/patch`, { baseRev: now.rev, label: 'Sneak', origin: 'chat', patches: [{ op: 'replace', path: ['sequences', 'seq1', 'tracks', 0, 'clips', 0, 'duration'], value: 30 }], inverse: [] })).rejects.toThrow(/423|locked/i);
  expect(before).not.toContain('"duration":30,');
});
