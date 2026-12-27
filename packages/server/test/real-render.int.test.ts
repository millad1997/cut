/** Real files, ffmpeg and frames through the HTTP API. Only the story-finding part is replaced, because it needs models. */
import { execFileSync } from 'node:child_process';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DEFAULT_RENDER, edit, makeSequence, makeTrack, type ExportRecord, type Job, type Project } from '@cut/core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { fakeStudio, harness, idea, quiet, text, type Harness } from './helpers.ts';

let h: Harness, id: string, source: string;
const at = (rest = '') => `/api/projects/${id}${rest}`;
beforeAll(async () => {
  h = await harness({ services: { ...quiet, footage: { studio: fakeStudio('footage', [idea('f', 'footage', 1)]), analyzeFootage: async () => ({ transcripts: [], evidence: [], analyses: {} }) } } });
  source = join(h.home, 'my clips 100% #1');
  await mkdir(source);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=11', '-f', 'lavfi', '-i', 'sine=330:d=11', '-pix_fmt', 'yuv420p', '-threads', '2', '-c:v', 'libx264', '-c:a', 'aac', join(source, 'take 1.mp4')]);
  await writeFile(join(source, 'broken.mov'), 'not a movie');
  id = (await h.call('POST', '/api/projects', { name: 'Real' })).body.project.id;
});
afterAll(() => h.dispose());

test('a folder of footage becomes a finished file through the API, and survives a pause', async () => {
  const added = await h.finish((await h.call('POST', at('/media'), { paths: [source] })).body as Job);
  expect(added, JSON.stringify(added.error)).toMatchObject({ state: 'done', result: { failures: [{ name: 'broken.mov' }] } });
  const now = await h.project(id), a = Object.values(now.project.assets)[0];
  expect(a).toMatchObject({ kind: 'video', video: { width: 640, height: 360 }, derived: { proxy: expect.any(String), audio: expect.any(String), waveform: expect.any(String) } });

  const seq = makeSequence({ id: 'seq', name: 'Vertical', width: 1080, height: 1920, duration: 300 });
  const base = { name: '', start: 0, duration: 300, locked: false, enabled: true, assetId: a.id, sourceIn: 0.5, speed: 1 };
  seq.tracks = [
    makeTrack('visual', 'Picture', [{ ...base, id: 'v', kind: 'video', blend: 'normal', effects: [], box: [1080, 1920], fit: 'cover', transform: { x: 540, y: 960, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 } }]),
    makeTrack('visual', 'Titles', [text('t', 0, 300, 'It works')]),
    makeTrack('audio', 'Sound', [{ ...base, id: 's', kind: 'audio', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'source', fx: [], clean: false, channel: 'both' }]),
  ];
  const { change } = edit(now.project, 'Add', (d: Project) => { d.sequences.seq = seq; });
  expect((await h.call('POST', at('/patch'), { baseRev: now.rev, ...change })).status).toBe(200);

  const still = await h.call('GET', at('/still?seq=seq&f=30&w=360'));
  expect(still.status, JSON.stringify(still.body).slice(0, 300)).toBe(200);
  await writeFile(join(h.home, '..', 'still.jpg'), still.raw);
  const mix = await h.call('GET', at('/mix?seq=seq&music=full'));
  expect(mix.raw.subarray(0, 4).toString()).toBe('RIFF');
  expect((await h.call('GET', at('/mix?seq=seq&music=full'), undefined, { 'if-none-match': String(mix.headers.etag) })).status).toBe(304);
  const frame = await h.call('GET', at(`/assets/${a.id}/frame?t=2&w=320`));
  expect([...frame.raw.subarray(0, 2)]).toEqual([0xff, 0xd8]);

  const chunks = async () => { const dir = join(h.home, 'projects', id, 'cache', 'chunks'); return Object.fromEntries(await Promise.all((await readdir(dir).catch(() => [] as string[])).filter((n) => !n.includes('.part')).map(async (n) => [n, (await stat(join(dir, n))).ino] as const))); };
  const job = (await h.call('POST', at('/render'), { sequenceId: 'seq', settings: { ...DEFAULT_RENDER, quality: 'draft', scale: 0.5 } })).body as Job;
  for (let i = 0; i < 6000 && !Object.keys(await chunks()).length; i++) await new Promise((r) => setTimeout(r, 20));
  await h.call('POST', `/api/jobs/${job.id}/pause`);
  await h.finish(job);
  await h.restart();
  const finished = await chunks();
  const resumed = h.server.app.jobs.get(job.id);
  if (resumed.state === 'paused') await h.call('POST', `/api/jobs/${job.id}/resume`); // a very fast machine may have finished already
  const done = await h.finish(job);
  if (resumed.state === 'paused') { expect(Object.keys(finished).length).toBeGreaterThan(0); expect(await chunks()).toMatchObject(finished); } // finished parts were kept, not drawn again
  expect(done, JSON.stringify(done.error)).toMatchObject({ state: 'done' });

  const [record] = (await h.call('GET', at('/exports'))).body as ExportRecord[];
  expect(record).toMatchObject({ width: 540, height: 960, durationSec: 10 });
  expect(record.qa.filter((q) => q.status === 'fail')).toEqual([]);
  const file = join(h.home, 'projects', id, record.file);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString()) as { streams: { codec_name: string; nb_frames: string }[] };
  expect(probe.streams.map((s) => s.codec_name).sort()).toEqual(['aac', 'h264']);
  expect(probe.streams.find((s) => s.codec_name === 'h264')!.nb_frames).toBe('300');
  const part = await h.call('GET', at(`/files/${record.file}`), undefined, { range: 'bytes=0-1023' });
  expect(part).toMatchObject({ status: 206, headers: { 'content-type': 'video/mp4', 'content-length': '1024' } });
});
