import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { makeTrack, type AudioClip, type CaptionClip, type Job, type Narrator, type ResearchSnapshot, type Transcript } from '@cut/core';
import { encodeWav } from '@cut/audio';
import { afterEach, expect, test } from 'vitest';
import type { ServiceOverrides } from '../src/index.ts';
import { asset, harness, plan, quiet, type Harness } from './helpers.ts';

let h: Harness | undefined;
afterEach(async () => { await h?.dispose(); h = undefined; });

const tone = (level: number, seconds = 2) => encodeWav({ sampleRate: 48000, channels: [0, 1].map(() => Float32Array.from({ length: 48000 * seconds }, (_, i) => level * Math.sin(i / 20))) }, 16);
function narrator(spoken: string[]): Narrator {
  return { id: 'fake', label: 'Fake voices', local: true, voices: [{ id: 'ann', label: 'Ann', lang: 'en-US' }], speak: async (o) => {
    spoken.push(o.voice!);
    const path = 'media/narration/x.wav';
    await mkdir(join(o.projectDir, dirname(path)), { recursive: true });
    await writeFile(join(o.projectDir, path), tone(0.2, 1));
    return { asset: { ...asset('nar', path, 'project'), kind: 'audio' }, lines: [] };
  } };
}
const words = (...list: [string, number][]): Transcript['words'] => list.map(([text, t0]) => ({ text, t0, t1: t0 + 0.3 }));
/** Copies instead of converting: what is tested here is where the recording goes, not ffmpeg. */
const media = (loud = 0.3): ServiceOverrides['media'] => ({
  ffmpeg: async (args) => { const text = await readFile(args[2], 'utf8'); if (text === 'broken') throw new Error('Invalid data found'); await writeFile(args.at(-1)!, tone(text === 'silent' ? 0 : loud)); return Buffer.alloc(0); },
  importAsset: async (file, o) => ({ ...asset('mine', file), kind: 'audio', name: o!.name!, origin: o!.origin!, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: 2, startSec: 0 } }),
  buildDerived: async (a) => ({ audio: a.file.path }),
});
async function start(services: ServiceOverrides): Promise<{ id: string; cutId: string; dir: string }> {
  h = await harness({ services: { ...quiet, ...services } });
  const id = (await h.call('POST', '/api/projects', { name: 'P' })).body.project.id as string, made = plan('i', 'tiktok', 'The trip');
  const line = (cid: string, at: number, text: string): CaptionClip => ({ id: cid, kind: 'caption', name: '', start: at, duration: 25, locked: false, enabled: true, text, words: [] });
  const voice: AudioClip = { id: 'v', kind: 'audio', name: '', start: 40, duration: 30, locked: false, enabled: true, assetId: 'nar', sourceIn: 0, speed: 1, clean: false, channel: 'both', gain: 0, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'voice', fx: [] };
  made.sequences[0].tracks.push(makeTrack('audio', 'Voice', [voice]), makeTrack('caption', 'Subtitles', [line('a', 40, 'Two left.'), line('b', 80, 'Then Sam.')], { burnIn: false, lang: 'en' }));
  await h.server.app.store.change(id, 'Make', (d) => { d.assets.nar = { ...asset('nar', 'media/n.wav', 'project'), kind: 'audio', origin: 'narration' }; for (const s of made.sequences) d.sequences[s.id] = s; d.cuts.push(made.cut); }, { origin: 'director' });
  return { id, cutId: made.cut.id, dir: join(h.home, 'projects', id) };
}
async function send(id: string, cutId: string, content: string, fields: Record<string, string> = {}): Promise<Job> {
  const b = 'xxBOUNDARYxx', parts = [...Object.entries(fields).map(([k, v]) => `--${b}\r\ncontent-disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`), `--${b}\r\ncontent-disposition: form-data; name="file"; filename="My take.webm"\r\ncontent-type: audio/webm\r\n\r\n${content}\r\n`, `--${b}--\r\n`];
  const r = await h!.call<Job>('POST', `/api/projects/${id}/cuts/${cutId}/voiceover`, Buffer.from(parts.join('')) as never, { 'content-type': `multipart/form-data; boundary=${b}` });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return h!.finish(r.body);
}

test('voices are listed, and a sample is spoken by the voice asked for', async () => {
  const spoken: string[] = [];
  await start({ speech: { createWriter: async () => null, createNarrator: async () => narrator(spoken) } });
  expect((await h!.call('GET', '/api/voices')).body).toMatchObject({ engine: 'Fake voices', local: true, voices: [{ id: 'ann' }] });
  const r = await h!.call('GET', '/api/voices/ann/sample');
  expect([r.status, r.headers['content-type'], spoken]).toEqual([200, 'audio/wav', ['ann']]);
  expect((await h!.call('GET', '/api/voices/bob/sample')).status).toBe(404);
});
test('without a narrator the list says so instead of failing', async () => {
  await start({});
  expect((await h!.call('GET', '/api/voices')).body).toMatchObject({ engine: null, voices: [] });
  expect((await h!.call('GET', '/api/voices/ann/sample')).body).toEqual({ error: 'No narrator is installed.', hint: 'Download the voices under Setup.' });
});

test('a recording is listened to, levelled and placed line by line, and one undo takes it all out again', async () => {
  const { id, cutId, dir } = await start({ media: media(0.02), speech: { ...quiet.speech, transcribe: async (_f, o) => ({ id: 'tr', assetId: o.assetId, lang: 'en', engine: 'fake', imported: false, speakers: {}, sentences: [], words: words(['two', 0.2], ['left', 0.6], ['then', 1.2], ['sam', 1.6]) }) } });
  expect((await h!.call('GET', `/api/projects/${id}/cuts/${cutId}/script`)).body.lines.map((l: { text: string; from: number }) => [l.text, Math.round(l.from * 30)])).toEqual([['First', 0], ['Two left.', 40], ['Then Sam.', 80]].slice(1));
  const job = await send(id, cutId, 'take', { place: 'lines', recorded: 'yes', original: 'keep' });
  expect(job.state, JSON.stringify(job.error)).toBe('done');
  expect(job.result).toMatchObject({ cutId, placed: 'lines', pieces: 2, words: 4, agreement: 1, replaced: 1 });
  const { project, undoLabel } = await h!.project(id), main = project.sequences[project.cuts[0].sequenceId], mine = main.tracks.find((t) => t.name === 'Your voice')!.clips as AudioClip[];
  expect(undoLabel).toBe('Use your voice in “The trip”');
  expect(mine.map((c) => [c.start, c.assetId])).toEqual([[40, 'mine'], [80, 'mine']]);
  expect(mine[0].gain).toBeGreaterThan(8); // the take was much quieter than the narration it stands in for
  expect(project.assets.mine).toMatchObject({ name: 'My take', origin: 'voiceover', transcriptId: 'tr', rights: { provenance: 'Recorded by you in CUT' }, file: { scope: 'project' } });
  expect((await readdir(join(dir, 'media', 'voiceover'))).filter((f) => f.startsWith('incoming'))).toEqual([]);
  const back = (await h!.call('POST', `/api/projects/${id}/undo`)).body.project;
  expect(back.sequences[back.cuts[0].sequenceId].tracks.find((t: { name: string }) => t.name === 'Voice').clips).toHaveLength(1);
  expect(back.assets.mine).toBeUndefined();
});
test('without a speech model the recording is still used, as one piece, and the limit is said', async () => {
  const { id, cutId } = await start({ media: media(), speech: { ...quiet.speech, transcribe: async () => { throw Object.assign(new Error('The speech model is not installed.'), { hint: 'Download it under Setup.' }); } } });
  const job = await send(id, cutId, 'take', { place: 'whole', startsAt: '0.5', recorded: 'yes' });
  expect(job.state).toBe('done');
  expect((job.result!.warnings as string[])[0]).toBe('CUT could not listen to the recording, so it was placed as one piece and the subtitles are unchanged. The speech model is not installed. Download it under Setup.');
  const { project } = await h!.project(id), main = project.sequences[project.cuts[0].sequenceId];
  expect(main.tracks.find((t) => t.kind === 'caption')!.clips).toHaveLength(2);
  expect(main.tracks.find((t) => t.name === 'Your voice')!.clips[0]).toMatchObject({ start: 30, sourceIn: 1.5 }); // the opening, a second long, holds the start
});
test('silence and files without sound are refused, and nothing is left behind', async () => {
  const { id, cutId, dir } = await start({ media: media() });
  expect((await send(id, cutId, 'silent', { recorded: 'yes' })).error).toMatchObject({ message: 'Nothing can be heard in this recording.' });
  expect((await send(id, cutId, 'broken')).error).toMatchObject({ message: 'This file has no sound that CUT can read.' });
  expect(await readdir(join(dir, 'media', 'voiceover'))).toEqual([]);
  expect((await h!.project(id)).project.cuts[0].direction.voice).toBe('captions');
});

test('what was read in a screenshot is confirmed or left out by the user, never while frozen', async () => {
  const seen = (id: string) => ({ id, title: 'Screenshot', idea: '', platform: 'reels', market: null, niche: null, language: null, sourceId: 'import-screenshot', url: null, creator: null, publishedAt: null, retrievedAt: '2026-12-26T10:00:00Z', period: null, basis: 'reported', sponsorship: 'unknown', attributes: { premise: 'Views 1Z' }, metrics: [], quality: 0.1, limitations: ['not confirmed yet'] });
  const snap = { id: 'res1', version: 1, retrievedAt: '2026-12-26T10:00:00Z', mode: 'evergreen', frozen: false, query: { terms: [], audience: '', market: 'broad', platforms: [] }, sources: [{ id: 'import-screenshot', name: 'Your screenshots', url: null, status: 'manual', note: '', retrievedAt: null, covers: null }], observations: [seen('a'), seen('b')], trends: [], searches: [], evergreen: [], why: [], limitations: [] } as unknown as ResearchSnapshot;
  const { id } = await start({ research: { importResearch: async () => snap } }), post = (body: object) => h!.call('POST', `/api/projects/${id}/research/confirm`, body);
  expect((await post({ observationId: 'a', text: 'x' })).status).toBe(409);
  await h!.finish((await h!.call<Job>('POST', `/api/projects/${id}/research`, { action: 'import', notes: 'n' })).body);
  const ok = await post({ observationId: 'a', text: 'Views 12' });
  expect(ok.body.observations.find((o: { id: string }) => o.id === 'a').metrics).toEqual([{ name: 'Views', value: 12, unit: '' }]);
  expect(ok.body.mode).toBe('manual');
  const without = await post({ observationId: 'b', discard: true });
  expect(without.body.observations.map((o: { id: string }) => o.id)).toEqual(['a']);
  expect((await post({ observationId: 'b', discard: true })).status).toBe(404);
  await h!.finish((await h!.call<Job>('POST', `/api/projects/${id}/research`, { action: 'freeze' })).body);
  expect((await post({ observationId: 'a', text: 'Views 13' })).body.error).toMatch(/frozen/);
});
