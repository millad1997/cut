/** The light copy of a long recording is written in sections. Shown on short clips whose pictures carry their own number. */
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import type { Asset } from '@cut/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { importAsset } from '../src/asset.ts';
import { buildDerived, type ThumbIndex } from '../src/derived.ts';
import { ffmpeg } from '../src/ffmpeg.ts';
import { openFrameReader } from '../src/frames.ts';
import { probe } from '../src/probe.ts';
import { watchPicture } from '../src/vision/watch.ts';
import { cfr, longVfr, OUT, readBarcode, silent, vfr, vfrKept } from './testmedia.ts';

const dir = join(OUT, 'sections-test'), numbers = async (file: string, fps: number, n: number): Promise<number[]> => { const v = (await probe(file)).video!, r = openFrameReader(file, { width: v.width, height: v.height }), out: number[] = []; for (let i = 0; i < n; i++) out.push(readBarcode((await r.frameAt(i / fps)).data, v.width, v.height)); r.close(); return out; };
const work = (a: Asset) => join(dir, 'derived', a.id, 'proxy.work');
beforeAll(() => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); });

describe('a light copy in sections', () => {
  it('shows the same picture at every moment, for a variable rate too, and makes the thumbnails along the way', async () => {
    for (const [file, frames, want] of [[await vfr(), 236, (i: number) => vfrKept.filter((k) => k <= i).at(-1)!], [await cfr(), 180, (i: number) => i]] as const) {
      const a = await importAsset(file), d = await buildDerived(a, dir, { sectionSec: 1 }), proxy = join(dir, d.proxy!), p = await probe(proxy);
      expect(await numbers(proxy, 30, frames)).toEqual(Array.from({ length: frames }, (_, i) => want(i)));
      expect(p.video).toMatchObject({ vfr: false, fps: 30, colorSpace: 'bt709', colorRange: 'tv', startSec: 0 }); expect(p.video!.durationSec).toBeCloseTo(a.video!.durationSec, 1); expect(existsSync(work(a))).toBe(false);
      if (a.audio) expect(p.audio!.durationSec).toBeCloseTo(a.audio.durationSec, 1);
      const t = JSON.parse(await readFile(join(dir, d.thumbs!, 'index.json'), 'utf8')) as ThumbIndex; expect(t.everySec).toBe(0.5); expect(t.count).toBeGreaterThanOrEqual(Math.floor(a.video!.durationSec / 0.5));
      // Thumbnail 4 is what is on screen at two seconds.
      const img = await loadImage(join(dir, d.thumbs!, '0004.jpg')), c = createCanvas(img.width, img.height), g = c.getContext('2d'); g.drawImage(img, 0, 0); expect(readBarcode(g.getImageData(0, 0, img.width, img.height).data, img.width, img.height)).toBe(want(60));
    }
  });
  it('goes on behind the last whole section after it was stopped, without a frame too many or too few', async () => {
    let stopped = 0;
    for (const [file, fps, frames, want] of [[await vfr(), 30, 236, (i: number) => vfrKept.filter((k) => k <= i).at(-1)!], [await cfr(), 30, 180, (i: number) => i], [await silent(), 25, 75, (i: number) => i]] as const) {
      const a = { ...(await importAsset(file)), id: `ast_stopped${frames}` }, sectionSec = frames < 100 ? 0.5 : 1;
      await buildDerived(a, dir, { only: ['audio'] });
      // Four whole pieces and a damaged one, as a crash would leave them.
      const twin = { ...a, id: `${a.id}x` }, stop = new AbortController(), pieces = () => (existsSync(work(a)) ? readdirSync(work(a)).filter((f) => f.endsWith('.h264')) : []);
      const watch = setInterval(() => { if (pieces().length >= 3) stop.abort(); }, 1);
      const first = await buildDerived(a, dir, { sectionSec, signal: stop.signal }).then(() => 'finished', () => 'stopped'); clearInterval(watch);
      if (first === 'stopped') { stopped++; expect(pieces().length).toBeGreaterThan(0); expect(existsSync(join(dir, 'derived', a.id, 'proxy.mp4'))).toBe(false); }
      let began = -1; const d = await buildDerived(a, dir, { sectionSec, onProgress: (p) => { if (p.stage === 'proxy' && began < 0) began = p.progress; } });
      if (first === 'stopped' && frames > 100) expect(began).toBeGreaterThan(0.1);
      expect(await numbers(join(dir, d.proxy!), fps, frames)).toEqual(Array.from({ length: frames }, (_, i) => want(i)));
      expect((await probe(join(dir, d.proxy!))).video!.durationSec).toBeCloseTo((await probe(join(dir, (await buildDerived(twin, dir)).proxy!))).video!.durationSec, 2);
      expect(existsSync(join(dir, d.thumbs!, '0000.jpg'))).toBe(true);
    }
    expect(stopped).toBeGreaterThan(0);
  });
});

it('measures the same in parts, with half of the parts from before, and in one go', async () => {
  const film = join(OUT, 'watch.mp4');
  await ffmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=9', '-f', 'lavfi', '-i', 'mandelbrot=s=320x180:r=25', '-filter_complex', '[1]trim=duration=8.4,setpts=PTS-STARTPTS[m];[0][m]concat=n=2:v=1:a=0', '-c:v', 'libx264', '-g', '12', '-bf', '0', '-pix_fmt', 'yuv420p', film]);
  for (const file of [film, await longVfr()]) {
    const store = new Map<string, string>(), pieces = { get: <T,>(k: string) => (store.has(k) ? (JSON.parse(store.get(k)!) as T) : undefined), put: (k: string, v: unknown) => void store.set(k, JSON.stringify(v)) }, partSec = file === film ? 4 : 180, plain = (x: unknown) => JSON.stringify(x);
    const whole = await watchPicture(file), parts = await watchPicture(file, { partSec, pieces }), n = store.size;
    expect(n).toBeGreaterThan(2); expect(plain(parts) === plain(whole)).toBe(true);
    for (const k of [...store.keys()].slice(1, 3)) store.delete(k);
    expect(plain(await watchPicture(file, { partSec, pieces })) === plain(whole)).toBe(true); expect(store.size).toBe(n);
  }
});
