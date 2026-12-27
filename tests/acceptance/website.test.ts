import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { ExportRecord } from '@cut/core';
import { serve } from '../../fixtures/serve.mjs';
import { difference, ffprobe, grey, level, sound, startApp, wordsOf, type AppUnderTest } from '../app.ts';

let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('website'); });
afterAll(() => app?.close());

async function sane(e: ExportRecord, dir: string) {
  const f = await ffprobe(join(dir, e.file));
  expect([f.width, f.height]).toEqual([1080, 1920]);
  expect(f.channels).toBe(2);
  expect(Math.abs(f.video - f.audio)).toBeLessThan(0.1);
  expect(f.frames).toBe(Math.round(e.durationSec * f.fps));
  expect(e.durationSec).toBeGreaterThanOrEqual(6);
  expect(e.durationSec).toBeLessThanOrEqual(31);
  expect(e.qa.filter((q) => q.status === 'fail')).toEqual([]);
  expect(level(await sound(join(dir, e.file), 0, e.durationSec))).toBeGreaterThan(-45);
}

describe('a working date picker, given only its address', () => {
  let id: string, exports: ExportRecord[];
  test('three different finished videos come out', async () => {
    const site = await serve('commonday');
    id = await app.create('Date picker');
    await app.site(id, site.url);
    exports = await app.make(id);
    const p = await app.project(id);
    expect(exports).toHaveLength(3);
    for (const e of exports) await sane(e, app.dir(id));
    expect(p.ideas.filter((i) => i.status !== 'rejected').length).toBeGreaterThanOrEqual(6);
    expect(new Set(p.cuts.map((c) => c.ideaId)).size).toBe(3);
    expect(new Set(p.cuts.map((c) => c.look)).size).toBe(3);
    expect(new Set(p.cuts.map((c) => c.post.caption)).size).toBe(3);
    // Not one edit in three skins: the pictures differ throughout.
    const [a, b, c] = await Promise.all(exports.map((e) => grey(join(app.dir(id), e.file), 0, 8, 2)));
    for (const [x, y] of [[a, b], [b, c], [a, c]]) expect(x.slice(0, y.length).filter((f, i) => y[i] && difference(f, y[i]) > 8).length).toBeGreaterThan(Math.min(x.length, y.length) * 0.8);
    await site.close();
  });
  test('it says only what it saw: six friends, eight weekends, one left', async () => {
    const p = await app.project(id), words = wordsOf(p);
    expect(words).toMatch(/six|6/i);
    expect(words).toMatch(/Feb 6/);
    expect(words).not.toMatch(/\b(million|thousands|customers|#1|guarantee|viral)\b/i);
    for (const c of p.cuts) {
      expect(c.promise, `${c.name} pays off its promise`).toBeTruthy();
      expect(c.promise!.paidAtFrame).toBeLessThan(p.sequences[c.sequenceId].duration);
    }
  });
  test('openings can be swapped without touching one frame or sample of the body', async () => {
    const p = await app.project(id), cut = p.cuts.find((c) => p.sequences[c.sequenceId].openings!.variants.length >= 3)!, o = p.sequences[cut.sequenceId].openings!;
    const before = exports.find((e) => e.cutId === cut.id)!, other = o.variants.find((v) => v.id !== o.active)!;
    await app.call('POST', `projects/${id}/cuts/${cut.id}/opening`, { variantId: other.id });
    await app.finish(await app.call('POST', `projects/${id}/render`, { sequenceId: cut.sequenceId, cutId: cut.id, settings: { quality: 'draft', container: 'mp4', scale: 1, alpha: false, music: 'full', captions: 'burned', encoder: 'auto', stems: false } }));
    const after = (await app.exports(id)).find((e) => e.cutId === cut.id && e.id !== before.id)!, handoff = o.handoff / 30, rest = Math.min(6, before.durationSec - handoff);
    const [x, y] = await Promise.all([before, after].map((e) => grey(join(app.dir(id), e.file), handoff, rest)));
    x.forEach((f, i) => expect(difference(f, y[i])).toBeLessThan(0.6));
    const [first, second] = await Promise.all([before, after].map((e) => grey(join(app.dir(id), e.file), 0, 0.3)));
    expect(difference(first[0], second[0])).toBeGreaterThan(2);
    const [s, t] = await Promise.all([before, after].map((e) => sound(join(app.dir(id), e.file), handoff + 0.3, rest - 0.4)));
    expect(Math.abs(level(s) - level(t))).toBeLessThan(1.5);
  });
});

describe('the same site with no weekend in common', () => {
  test('no hook, title, caption or line claims success', async () => {
    const site = await serve('commonday', { common: 'none' });
    const id = await app.create('No overlap');
    await app.site(id, site.url);
    const [e] = await app.make(id, { platforms: ['tiktok'], count: 1 });
    await sane(e, app.dir(id));
    const words = wordsOf(await app.project(id));
    expect(words).not.toMatch(/one (weekend|date) (left|works|survives)|who.s booking|found (it|one)|1 weekend/i);
    expect(words).toMatch(/\b(none|no|zero|nothing|not one|0)\b/i);
    await site.close();
  });
  test('when the site changes, its shots are refilmed and the changed claim is flagged', async () => {
    const site = await serve('commonday');
    const id = await app.create('Changing site');
    await app.site(id, site.url);
    site.set({ common: 'none' });
    await app.finish(await app.call('POST', `projects/${id}/recapture`, {}));
    const p = await app.project(id);
    expect(Object.values(p.captures).some((c) => c.status === 'claim-changed' && c.issues.length > 0)).toBe(true);
    await site.close();
  });
});

test('a page with nothing to operate still yields an honest video', async () => {
  const site = await serve('nightlibrary');
  const id = await app.create('Static page');
  await app.site(id, site.url);
  const [e] = await app.make(id, { platforms: ['reels'], count: 1 });
  await sane(e, app.dir(id));
  const p = await app.project(id);
  expect(p.sites[0].interactive).toBe(false);
  expect(Object.values(p.sequences).flatMap((s) => s.tracks.flatMap((t) => t.clips)).some((c) => c.kind === 'synth' && c.generator === 'tap')).toBe(false);
  await site.close();
});

test('a different kind of product works without any change', async () => {
  const site = await serve('shelfmath');
  const id = await app.create('Pack prices');
  await app.site(id, site.url);
  const [e] = await app.make(id, { platforms: ['shorts'], count: 1 });
  await sane(e, app.dir(id));
  expect(wordsOf(await app.project(id))).toMatch(/pack/i);
  await site.close();
});
