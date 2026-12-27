import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { edit, setCaptionText, type ExportRecord, type PatchRequest, type ProjectPayload } from '@cut/core';
import { difference, ffprobe, grey, level, recording, sound, startApp, wordsOf, type AppUnderTest } from '../app.ts';

const RENDER = { quality: 'draft', container: 'mp4', scale: 1, alpha: false, music: 'full', captions: 'burned', encoder: 'auto', stems: false };
let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('footage'); });
afterAll(() => app?.close());

describe('a recording of a repair that first goes wrong', () => {
  let id: string, exports: ExportRecord[];
  test('three different finished videos come out of the files alone', async () => {
    id = await app.create('Repair');
    await app.media(id, await recording('repair'));
    exports = await app.make(id);
    expect(exports).toHaveLength(3);
    for (const e of exports) {
      const f = await ffprobe(join(app.dir(id), e.file));
      expect([f.width, f.height, f.channels]).toEqual([1080, 1920, 2]);
      expect(Math.abs(f.video - f.audio)).toBeLessThan(0.1);
      expect(e.qa.filter((q) => q.status === 'fail')).toEqual([]);
      expect(e.sidecars.map((s) => s.kind)).toEqual(expect.arrayContaining(['srt', 'vtt', 'cover', 'first-frame', 'clean-mix', 'post', 'sources', 'plan', 'project']));
    }
  });
  test('the false start is gone and the corrected diagnosis is never left standing alone', async () => {
    const p = await app.project(id);
    for (const c of p.cuts) {
      const words = wordsOf(p, c.id).replace(/\s+/g, ' ');
      expect(words).not.toMatch(/start again|speaker is,? um/i);
      if (/must be the power supply/i.test(words)) expect(words).toMatch(/not the power/i);
    }
  });
  test('the true difference can be heard at a comparable loudness', async () => {
    const p = await app.project(id), tones = (x: Float32Array) => { let re = 0, im = 0; for (let i = 0; i < x.length; i++) { const a = (2 * Math.PI * 120 * i) / 16000; re += x[i] * Math.cos(a); im += x[i] * Math.sin(a); } return 20 * Math.log10(Math.hypot(re, im) / x.length + 1e-9); };
    // Source seconds of the hum and of the clean take, from the generator's own log.
    const [hum, clean] = [[8.9, 11.7], [40.6, 43.3]];
    const found = p.cuts.flatMap((c) => { const e = exports.find((x) => x.cutId === c.id)!, s = p.sequences[c.sequenceId]; const at = ([a, b]: number[]) => s.tracks.flatMap((t) => t.clips).flatMap((k) => (k.kind === 'audio' && k.sourceIn < b - 0.8 && k.sourceIn + k.duration / 30 > a + 0.8 ? [[Math.max(a, k.sourceIn), k.start / 30 + Math.max(0, a - k.sourceIn), Math.min(b, k.sourceIn + k.duration / 30) - Math.max(a, k.sourceIn)]] : []))[0]; const x = at(hum), y = at(clean); return x && y ? [{ file: join(app.dir(id), e.file), x, y }] : []; });
    expect(found.length).toBeGreaterThan(0);
    for (const f of found) {
      const a = await sound(f.file, f.x[1] + 0.2, f.x[2] - 0.4), b = await sound(f.file, f.y[1] + 0.2, f.y[2] - 0.4);
      expect(Math.abs(level(a) - level(b))).toBeLessThan(4);
      expect(tones(a) - tones(b)).toBeGreaterThan(12);
    }
  });
  test('one changed caption survives a save, a restart and an export, and locked material stays put', async () => {
    const cut = (await app.project(id)).cuts[0], old = exports.find((e) => e.cutId === cut.id)!;
    const payload = await app.call<ProjectPayload>('GET', `projects/${id}`), seq = payload.project.sequences[cut.sequenceId];
    const track = seq.tracks.find((t) => t.kind === 'caption' && t.clips.length > 3)!, cap = track.clips[Math.floor(track.clips.length / 2)];
    const change = edit(payload.project, 'Correct a caption and lock the picture', (d) => {
      const s = d.sequences[cut.sequenceId];
      setCaptionText(s, cap.id, 'EDITED HERE');
      s.locks.push({ id: 'lock_test', from: 0, to: s.duration, trackIds: s.tracks.filter((t) => t.kind === 'visual').map((t) => t.id), what: ['all'], reason: 'approved' });
    }).change;
    await app.call('POST', `projects/${id}/patch`, { baseRev: payload.rev, label: change.label, patches: change.patches, inverse: change.inverse } satisfies PatchRequest);
    const home = app.home;
    await app.close();
    const { createServer } = await import('@cut/server');
    const again = await createServer({ home, port: 0 }), base = await again.listen();
    try {
      const reopened = ((await (await fetch(`${base}/api/projects/${id}`)).json()) as ProjectPayload).project;
      const clip = reopened.sequences[cut.sequenceId].tracks.flatMap((t) => t.clips).find((c) => c.id === cap.id)!;
      expect(clip.kind === 'caption' && clip.text).toBe('EDITED HERE');
      const job = (await (await fetch(`${base}/api/projects/${id}/render`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sequenceId: cut.sequenceId, cutId: cut.id, settings: RENDER }) })).json()) as { id: string };
      await again.app.jobs.settled(job.id);
      const fresh = ((await (await fetch(`${base}/api/projects/${id}/exports`)).json()) as ExportRecord[]).find((e) => e.cutId === cut.id && e.id !== old.id)!;
      const [a, b] = await Promise.all([old, fresh].map((e) => grey(join(home, 'projects', id, e.file), 0, old.durationSec, 10)));
      const changed = a.flatMap((f, i) => (difference(f, b[i]) > 0.35 ? [i / 10] : []));
      expect(changed.length).toBeGreaterThan(0);
      for (const t of changed) { expect(t).toBeGreaterThanOrEqual(cap.start / 30 - 0.15); expect(t).toBeLessThanOrEqual((cap.start + cap.duration) / 30 + 0.15); }
    } finally { await again.close(); app = await startApp('footage-2'); }
  });
});

test('a silent folder yields a video without pretending to have heard anything', async () => {
  const id = await app.create('Marbles');
  await app.media(id, await recording('marbles'));
  const p = await app.project(id);
  expect(Object.values(p.transcripts).flatMap((t) => t.words)).toEqual([]);
  expect(Object.values(p.evidence).every((e) => e.basis === 'observed')).toBe(true);
  const [e] = await app.make(id, { platforms: ['tiktok'], count: 1 });
  expect((await ffprobe(join(app.dir(id), e.file))).height).toBe(1920);
});

test('an interview keeps what the guest corrected and leaves out what she asked to leave out', async () => {
  const id = await app.create('Interview');
  await app.media(id, await recording('interview'));
  const p = await app.project(id), usable = p.ideas.filter((i) => i.status !== 'rejected');
  expect(new Set(Object.values(p.transcripts).flatMap((t) => t.words.map((w) => w.speaker))).size).toBe(2);
  expect(usable.length).toBeGreaterThanOrEqual(3);
  await app.make(id, { platforms: ['tiktok', 'shorts'], count: 2 });
  const words = wordsOf(await app.project(id));
  expect(words).not.toMatch(/owes me money|leave that out/i);
  if (/twenty twelve|2012/i.test(words)) expect(words).toMatch(/twenty fourteen|2014|food truck/i);
});
