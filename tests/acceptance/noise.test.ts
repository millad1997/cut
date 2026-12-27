import { execFile } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { level, recording, root, sound, startApp, type AppUnderTest } from '../app.ts';

const run = promisify(execFile);
let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('noise'); });
afterAll(() => app?.close());

/** Quietest tenth of a second in dB: what is left between the words. */
const floor = (x: Float32Array): number => { const n = 1600, parts = Array.from({ length: Math.floor(x.length / n) }, (_, i) => level(x.subarray(i * n, (i + 1) * n))).sort((a, b) => a - b); return parts[Math.floor(parts.length * 0.1)]; };

test('talk over a loud fan comes out with less of the fan, and the recording itself stays as it was', async () => {
  const [talk] = await recording('founder'), dir = join(root, '.cut-test/acceptance/noise-source'), file = join(dir, 'office.mp4');
  await mkdir(dir, { recursive: true });
  await run('ffmpeg', ['-y', '-v', 'error', '-i', talk, '-filter_complex', 'anoisesrc=color=brown:amplitude=0.06:d=300:r=48000:seed=1[n];anoisesrc=color=pink:amplitude=0.02:d=300:r=48000:seed=2[m];[0:a]aresample=48000[v];[v][n][m]amix=inputs=3:duration=first:normalize=0[a]', '-map', '0:v', '-map', '[a]', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', file]);
  const id = await app.create('Office');
  await app.media(id, [file]);
  const [a] = Object.values((await app.project(id)).assets);
  expect(a.derived.audioClean).toMatch(/clean\.wav$/);
  const [before, after] = await Promise.all([a.derived.audio!, a.derived.audioClean!].map((f) => sound(join(app.dir(id), f), 0, 40)));
  expect(after.length).toBe(before.length);
  expect(floor(before) - floor(after)).toBeGreaterThan(5);
  // The voice keeps its level.
  expect(Math.abs(level(before) - level(after))).toBeLessThan(3);

  const [e] = await app.make(id, { platforms: ['tiktok'], count: 1 }), p = await app.project(id);
  const spoken = Object.values(p.sequences).flatMap((s) => s.tracks.flatMap((t) => t.clips)).flatMap((c) => (c.kind === 'audio' && c.assetId === a.id ? [c] : []));
  expect(spoken.length).toBeGreaterThan(0);
  expect(spoken.some((c) => c.clean)).toBe(true);
  expect(e.qa.filter((q) => q.status === 'fail')).toEqual([]);
});

test('a hum that the story is about is not taken away', async () => {
  const id = await app.create('Repair');
  await app.media(id, await recording('repair'));
  const p = await app.project(id);
  expect(Object.values(p.assets).filter((a) => a.derived.audioClean)).toEqual([]);
});
