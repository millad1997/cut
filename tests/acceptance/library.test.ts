import { execFile } from 'node:child_process';
import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { clipEnd } from '@cut/core';
import { difference, ffprobe, grey, level, recording, root, sound, startApp, type AppUnderTest } from '../app.ts';

const run = promisify(execFile);
let app: AppUnderTest;
beforeAll(async () => { process.env.CUT_WRITER = 'none'; app = await startApp('library'); });
afterAll(() => app?.close());

test('clips from the same folder are shown where somebody speaks of them, over sound that goes on', async () => {
  const [talk] = await recording('interview'), dir = join(root, '.cut-test/acceptance/library-source');
  await mkdir(dir, { recursive: true });
  await copyFile(talk, join(dir, 'interview.mp4'));
  // Test pictures with no people in them. CUT goes by the names; IMG_0007 says nothing and has to stay out.
  for (const [name, source] of [['wedding-cake.mp4', 'testsrc2'], ['croissants.mp4', 'smptehdbars'], ['sourdough-jar.mp4', 'mandelbrot'], ['bread oven.mp4', 'testsrc'], ['IMG_0007.mp4', 'rgbtestsrc']])
    await run('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `${source}=s=1280x720:r=30`, '-t', '6', '-pix_fmt', 'yuv420p', '-metadata', 'comment=cut:test-asset', join(dir, name)]);
  const id = await app.create('Bakery');
  await app.media(id, [dir]);
  const files = await app.make(id), p = await app.project(id), named = (assetId: string) => p.assets[assetId].name;
  let shown = 0;
  for (const e of files) {
    const cut = p.cuts.find((c) => c.id === e.cutId)!, s = p.sequences[cut.sequenceId], clips = s.tracks.flatMap((t) => t.clips), over = clips.flatMap((c) => (c.kind === 'video' && named(c.assetId) !== 'interview' ? [c] : []));
    expect(e.qa.filter((q) => q.status === 'fail')).toEqual([]);
    expect(over.map((c) => named(c.assetId))).not.toContain('IMG_0007');
    const f = await ffprobe(join(app.dir(id), e.file));
    for (const c of over) {
      shown++;
      expect(c.duration).toBeGreaterThanOrEqual(33);
      expect(clipEnd(c), 'the ending belongs to whoever says it').toBeLessThan(s.duration - 15);
      expect(cut.warnings.join(' ')).toContain(named(c.assetId));
      const at = c.start / f.fps, len = c.duration / f.fps, voice = await sound(join(app.dir(id), e.file), at, len), [before, during] = await Promise.all([grey(join(app.dir(id), e.file), Math.max(0, at - 0.4), 0.2), grey(join(app.dir(id), e.file), at + len / 2, 0.2)]);
      expect(level(voice), `${named(c.assetId)}: the talk goes on`).toBeGreaterThan(-32);
      expect(difference(before[0], during[0]), `${named(c.assetId)}: the picture changes`).toBeGreaterThan(15);
    }
  }
  expect(shown).toBeGreaterThan(0);
});
