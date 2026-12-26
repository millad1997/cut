import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Brief, ExportRecord } from '@cut/core';
import { serve } from '../../fixtures/serve.mjs';
import { ffprobe, recording, startApp, type AppUnderTest } from '../app.ts';

let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('lengths'); });
afterAll(() => app?.close());

const length = (id: string, targetSec: Brief['targetSec']) => app.call('PATCH', `projects/${id}`, { brief: { targetSec } });
async function made(id: string, known: ExportRecord[]): Promise<{ e: ExportRecord; seconds: number }> {
  await app.make(id, { platforms: ['tiktok'], count: 1 });
  const e = (await app.exports(id)).find((x) => !known.some((k) => k.id === x.id))!, f = await ffprobe(join(app.dir(id), e.file));
  expect(e.qa.filter((q) => q.status === 'fail')).toEqual([]);
  expect(f.frames).toBe(Math.round(f.video * f.fps));
  return { e, seconds: f.video };
}

test('a website: a loop of six seconds, and a story of 45 to 90 seconds or an honest word why it is shorter', async () => {
  const site = await serve('commonday'), id = await app.create('Lengths');
  await app.site(id, site.url);
  await length(id, [5, 7]);
  const loop = await made(id, []);
  expect(loop.seconds).toBeGreaterThanOrEqual(4.5);
  expect(loop.seconds).toBeLessThanOrEqual(8);
  await length(id, [45, 90]);
  const long = await made(id, [loop.e]), cut = (await app.project(id)).cuts.find((c) => c.id === long.e.cutId)!;
  console.log('website', loop.seconds, long.seconds, cut.warnings);
  if (long.seconds < 45) expect(cut.warnings.join(' ')).toMatch(/short|second|length|material/i);
  expect(long.seconds).toBeGreaterThan(loop.seconds * 2);
  await site.close();
});

test('a recording: 45 to 90 seconds', async () => {
  const id = await app.create('Long talk');
  await app.media(id, await recording('interview'));
  await length(id, [45, 90]);
  const long = await made(id, []), cut = (await app.project(id)).cuts.find((c) => c.id === long.e.cutId)!;
  console.log('footage', long.seconds, cut.warnings);
  if (long.seconds < 45) expect(cut.warnings.join(' ')).toMatch(/short|second|length|material/i);
  expect(long.seconds).toBeLessThanOrEqual(92);
});
