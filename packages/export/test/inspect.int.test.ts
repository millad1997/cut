import { mkdirSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ffmpeg } from '@cut/media';
import { OUT } from '../../media/test/testmedia.ts';
import { inspectExport, type Expected } from '../src/inspect.ts';

const dir = join(OUT, 'inspect-test');
const good: Expected = { width: 180, height: 320, fps: 30, durationSec: 4, audio: true, audible: true, container: 'mp4' };
const TONE = 'sine=440:r=48000:d=4,volume=4', MOVING = 'testsrc2=s=180x320:r=30:d=4';
const make = async (name: string, picture = MOVING, sound: string | null = TONE, extra: string[] = []) => {
  const f = join(dir, name);
  await ffmpeg(['-f', 'lavfi', '-i', picture, ...(sound ? ['-f', 'lavfi', '-i', sound] : []), '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-c:a', 'aac', '-movflags', '+faststart', ...extra, f]);
  return f;
};
const status = async (f: string, e: Partial<Expected> = {}) => Object.fromEntries((await inspectExport(f, { ...good, ...e })).map((c) => [c.id, c.status]));
beforeAll(() => { mkdirSync(dir, { recursive: true }); });

describe('inspectExport', () => {
  it('passes a healthy file on every check', async () => {
    expect(new Set(Object.values(await status(await make('good.mp4'))))).toEqual(new Set(['pass']));
  });
  it('catches wrong size, length and rate', async () => {
    expect(await status(await make('good.mp4'), { width: 1080, height: 1920, durationSec: 6, fps: 25 })).toMatchObject({ size: 'fail', duration: 'fail', fps: 'fail' });
  });
  it('catches missing and silent sound', async () => {
    expect(await status(await make('mute.mp4', MOVING, null))).toMatchObject({ audio: 'fail' });
    expect(await status(await make('silent.mp4', MOVING, 'anullsrc=r=48000:cl=stereo,atrim=end=4'))).toMatchObject({ audio: 'pass', loudness: 'fail' });
    expect(await status(join(dir, 'silent.mp4'), { audible: false })).toMatchObject({ loudness: 'warn' });
  });
  it('notices sound that is out of step or shorter than the picture', async () => {
    expect(await status(await make('short.mp4', MOVING, 'sine=440:d=3'))).toMatchObject({ sync: 'fail' });
  });
  it('notices a black first frame, a black gap and a frozen picture', async () => {
    expect(await status(await make('black.mp4', `${MOVING},drawbox=c=black:t=fill:enable='lt(n,20)'`))).toMatchObject({ 'first-frame': 'warn', black: 'warn' });
    expect(await status(await make('still.mp4', 'testsrc2=s=180x320:r=30:d=0.03,loop=119:1,setpts=N/30/TB'))).toMatchObject({ 'first-frame': 'pass', 'opening-moves': 'warn' });
    expect(await status(await make('gap.mp4', `${MOVING},drawbox=c=black:t=fill:enable='between(n,60,80)'`))).toMatchObject({ 'first-frame': 'pass', black: 'warn' });
  });
  it('fails a damaged file', async () => {
    const f = await make('damaged.mp4'), h = await open(f, 'r+'), { size } = await stat(f);
    await h.write(Buffer.alloc(3000, 0x5a), 0, 3000, Math.floor(size * 0.6));
    await h.close();
    expect((await status(f)).decode).toBe('fail');
  });
});
