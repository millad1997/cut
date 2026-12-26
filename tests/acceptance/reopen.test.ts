import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { clipEnd, DEFAULT_RENDER, framesToSec, stableStringify, type CaptionClip, type ExportRecord } from '@cut/core';
import { difference, grey, recording, sound, startApp, type AppUnderTest } from '../app.ts';

let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('reopen'); });
afterAll(() => app?.close());

test('a project that is reopened takes a corrected caption into the next export, and locked parts stay exactly as they were', async () => {
  const id = await app.create('Repair');
  await app.media(id, await recording('repair'));
  const [first] = await app.make(id, { platforms: ['tiktok'], count: 1 }), before = await app.project(id), cut = before.cuts[0], seqId = cut.sequenceId, seq = before.sequences[seqId];
  const handoff = seq.openings?.handoff ?? 0, words = seq.tracks.findIndex((t) => t.kind === 'caption'), at = seq.tracks[words].clips.findIndex((c) => c.start > handoff + 60 && c.duration > 14);
  const clip = seq.tracks[words].clips[at] as CaptionClip, music = seq.tracks.findIndex((t) => t.kind === 'audio');
  const patch = (rev: number, label: string, patches: { op: 'replace' | 'add'; path: (string | number)[]; value: unknown }[]) => fetch(`${app.base}/api/projects/${id}/patch`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ baseRev: rev, label, patches, inverse: [] }) });
  const rev = async () => (await app.call<{ rev: number }>('GET', `projects/${id}`)).rev;
  expect((await patch(await rev(), 'Lock sound', [{ op: 'replace', path: ['sequences', seqId, 'tracks', music, 'locked'], value: true }])).status).toBe(200);

  // Quit and start again: everything has to come back from the disk.
  await app.close();
  app = await startApp('reopen', { keep: true });
  const again = await app.project(id);
  expect(again.sequences[seqId].tracks[music].locked).toBe(true);
  expect((await patch(await rev(), 'Louder', [{ op: 'replace', path: ['sequences', seqId, 'tracks', music, 'clips', 0, 'gain'], value: 6 }])).status, 'a locked track refuses').toBe(423);
  expect((await patch(await rev(), 'Correct subtitle', [{ op: 'replace', path: ['sequences', seqId, 'tracks', words, 'clips', at, 'text'], value: 'CORRECTED BY HAND' }, { op: 'replace', path: ['sequences', seqId, 'tracks', words, 'clips', at, 'words'], value: [] }])).status).toBe(200);

  await app.finish(await app.call('POST', `projects/${id}/render`, { sequenceId: seqId, cutId: cut.id, settings: { ...DEFAULT_RENDER, quality: 'draft' } }));
  const second = (await app.exports(id)).find((e: ExportRecord) => e.id !== first.id)!, after = await app.project(id), file = (e: ExportRecord) => join(app.dir(id), e.file);
  // The words are the only thing in the project that is different.
  const rest = (p: typeof after) => { const s = structuredClone(p.sequences[seqId]); s.tracks[words].clips.splice(at, 1); s.tracks[music].locked = false; return stableStringify(s); };
  expect(rest(after)).toBe(rest(before));

  const sec = (f: number) => framesToSec(f, seq.fps), from = sec(clip.start), to = sec(clipEnd(clip));
  const [a, b] = await Promise.all([first, second].map((e) => grey(file(e), 0, e.durationSec, 10)));
  expect(b.length).toBe(a.length);
  const moved = a.map((x, i) => difference(x, b[i])), during = moved.filter((_, i) => i / 10 > from + 0.1 && i / 10 < to - 0.1), elsewhere = moved.filter((_, i) => i / 10 < from - 0.1 || i / 10 > to + 0.1);
  expect(Math.max(...during)).toBeGreaterThan(1);
  expect(Math.max(...elsewhere)).toBeLessThan(0.6);
  const [x, y] = await Promise.all([first, second].map((e) => sound(file(e), 0, e.durationSec)));
  expect(x.reduce((most, v, i) => Math.max(most, Math.abs(v - y[i])), 0)).toBeLessThan(0.01);
  const srt = await (await fetch(`${app.base}/api/projects/${id}/files/${second.sidecars.find((s) => s.kind === 'srt')!.file}`)).text();
  expect(srt).toContain('CORRECTED BY HAND');
});
