import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { beforeAll, describe, expect, it } from 'vitest';
import { importAsset, wasReplaced } from '../src/asset.ts';
import { buildDerived, wavLayout, type ThumbIndex, type Waveform } from '../src/derived.ts';
import { ffmpeg } from '../src/ffmpeg.ts';
import { openFrameReader } from '../src/frames.ts';
import { scanPicture } from '../src/picture.ts';
import { probe } from '../src/probe.ts';
import { cfr, hlg, HLG_PATCHES, lateAudio, latePicture, longVfr, MEDIA, multiAudio, noDuration, noIndex, OUT, readBarcode, rotated, silent, truncated, vfr, vfrKept } from './testmedia.ts';

describe('probe', () => {
  it('reads an ordinary clip', async () => {
    const p = await probe(await cfr());
    expect(p).toMatchObject({ kind: 'video', problems: [], video: { width: 480, height: 270, fps: 30, vfr: false, rotation: 0, hdr: false, alpha: false }, audio: { streams: 1, channels: 2, sampleRate: 44100 } });
    expect(p.video!.durationSec).toBeCloseTo(6, 1);
  });
  it('reports display size for rotated video', async () => expect((await probe(await rotated())).video).toMatchObject({ width: 270, height: 480 }));
  it('recognises generated test recordings by their mark, and nothing else', async () => {
    const made = join(OUT, 'marked.mp4');
    await ffmpeg(['-y', '-i', await silent(), '-c', 'copy', '-metadata', 'comment=cut:test-asset', made]);
    expect((await importAsset(made)).testAsset).toBe(true);
    expect((await importAsset(await silent())).testAsset).toBe(false);
  });
  it('spots true variable frame rate and not container rounding', async () => {
    expect((await probe(await vfr())).video!.vfr).toBe(true);
    expect((await probe(await lateAudio())).video!.vfr).toBe(false);
  });
  it('recognises HDR', async () => expect((await probe(await hlg())).video).toMatchObject({ hdr: true, colorTransfer: 'arib-std-b67', colorPrimaries: 'bt2020' }));
  it('has no audio for a silent file', async () => expect((await probe(await silent())).audio).toBeUndefined());
  it('uses the default of several sound tracks and says so', async () => {
    const p = await probe(await multiAudio());
    expect(p.audio!.streams).toBe(2);
    expect(p.audioIndex).toBe(2);
    expect(p.problems.join()).toMatch(/2 sound tracks.*default/);
  });
  it('measures a file with no length in its header', async () => {
    const p = await probe(await noDuration());
    expect(p.video!.durationSec).toBeGreaterThan(1.8);
    expect(p.video!.durationSec).toBeLessThan(2.2);
  });
  it('explains damaged files in plain words', async () => {
    const p = await probe(await truncated());
    expect(p.video!.durationSec).toBeLessThan(8);
    expect(p.problems.join()).toMatch(/incomplete/);
    await expect(probe(await noIndex())).rejects.toThrow(/cut off before it was finished/);
    await expect(probe(join(MEDIA, 'nope.mp4'))).rejects.toThrow(/could not be found/);
    await expect(probe(join(import.meta.dirname, 'media.int.test.ts'))).rejects.toThrow();
  });
  it('opens every kind of file the import list offers', async () => {
    const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=1'], tone = ['-f', 'lavfi', '-i', 'sine=440:d=1:r=48000'];
    const kinds: Record<string, string[]> = { video: ['mkv', 'avi', 'm2ts', 'mpg', '3gp', 'wmv', 'mxf'], audio: ['mp3', 'm4a', 'aac', 'flac', 'opus', 'aiff', 'caf', 'wma'], image: ['jpg', 'webp', 'gif', 'avif', 'tiff', 'bmp'] };
    let read = 0;
    for (const [kind, list] of Object.entries(kinds)) for (const e of list) {
      const f = join(MEDIA, `kind.${e}`);
      const made = await ffmpeg([...(kind === 'audio' ? [] : picture), ...(kind === 'image' ? ['-frames:v', '1'] : tone), ...(e === '3gp' ? ['-c:v', 'libx264', '-c:a', 'aac'] : []), ...(kind === 'video' ? ['-pix_fmt', 'yuv420p'] : []), f]).then(() => true, () => false);
      if (!made) continue; // this ffmpeg cannot write it, so there is nothing to read
      expect((await probe(f)).kind, e).toBe(kind);
      read++;
    }
    expect(read).toBeGreaterThan(12);
  });
  it('refuses a playlist that calls itself a video, whether it points at another recording or never ends', async () => {
    const other = join(MEDIA, 'someone-elses.mp4'), mpd = (attrs: string, set: string) => `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" minBufferTime="PT1S" ${attrs}><Period id="0" start="PT0S"><AdaptationSet mimeType="video/mp4">${set}</AdaptationSet></Period></MPD>`;
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=25:d=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25', '-movflags', '+frag_keyframe+empty_moov+default_base_moof', other]);
    const still = join(MEDIA, 'playlist.mp4'), live = join(MEDIA, 'live-playlist.mp4');
    writeFileSync(still, mpd('type="static" mediaPresentationDuration="PT2S"', `<Representation id="1" bandwidth="1000" width="320" height="240"><BaseURL>${other}</BaseURL></Representation>`));
    writeFileSync(live, mpd('type="dynamic" availabilityStartTime="2020-01-01T00:00:00Z" minimumUpdatePeriod="PT1S"', `<SegmentTemplate media="${MEDIA}/none-$Number$.mp4" initialization="${other}" startNumber="1" duration="1" timescale="1"/><Representation id="1" bandwidth="1000" width="320" height="240"/>`));
    const signal = AbortSignal.timeout(20_000);
    for (const f of [still, live]) {
      await expect(importAsset(f, { signal })).rejects.toThrow(/not a kind of video, sound or picture file/);
      await expect(ffmpeg(['-i', f, '-f', 'null', '-'], { signal })).rejects.toThrow(/not a kind of video, sound or picture file/);
    }
  });
});

describe('pictures', () => {
  const file = (n: string) => join(MEDIA, n);
  it('reports the upright size of a sideways photo', async () => {
    const c = createCanvas(200, 100), jpeg = await c.encode('jpeg', 90);
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0])]);
    writeFileSync(file('sideways.jpg'), Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.subarray(2)]));
    expect((await probe(file('sideways.jpg'))).image).toMatchObject({ width: 100, height: 200 });
    const img = await loadImage(file('sideways.jpg'));
    expect([img.width, img.height]).toEqual([100, 200]);
  });
  it('converts formats the browser cannot show and leaves the others alone', async () => {
    const dir = join(OUT, 'picture-test');
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
    for (const [n, converted] of [['p.tiff', true], ['p.png', false], ['p.gif', true]] as const) {
      await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25', '-frames:v', '1', file(n)]);
      const a = await importAsset(file(n)), d = await buildDerived(a, dir);
      expect(a.kind, n).toBe('image');
      expect(Boolean(d.proxy), n).toBe(converted);
      if (d.proxy) expect((await loadImage(join(dir, d.proxy))).width).toBe(320);
    }
  });
});

describe('HDR', () => {
  it('maps HLG to natural SDR: paper white stays bright but unclipped, greys stay grey', async () => {
    const r = openFrameReader(await hlg(), { width: 640, height: 180 });
    const f = await r.frameAt(0.2);
    const px = HLG_PATCHES.map((_, i) => Array.from(f.data.subarray((90 * 640 + i * 80 + 40) * 4, (90 * 640 + i * 80 + 40) * 4 + 3)));
    r.close();
    const [black, dark, mid, white, peak, skin, red, blue] = px;
    expect(Math.max(...black)).toBeLessThan(6);
    for (const g of [dark, mid, white, peak]) expect(Math.max(...g) - Math.min(...g), String(g)).toBeLessThanOrEqual(5);
    expect(white[0]).toBeGreaterThan(225); expect(white[0]).toBeLessThan(250);
    expect(peak[0]).toBeGreaterThan(white[0]);
    expect(mid[0]).toBeGreaterThan(100); expect(mid[0]).toBeLessThan(170);
    expect(dark[0]).toBeLessThan(mid[0]);
    expect(skin[0]).toBeGreaterThan(skin[1]); expect(skin[1]).toBeGreaterThan(skin[2]);
    expect(red[0]).toBeGreaterThan(red[1] * 2); expect(blue[2]).toBeGreaterThan(blue[0] * 2);
  });
});

describe('derived files', () => {
  const dir = join(OUT, 'derived-test');
  beforeAll(() => { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); });
  const click = async (wav: string) => {
    const { dataStart } = await wavLayout(wav), b = readFileSync(wav);
    for (let i = dataStart; i + 1 < b.length; i += 4) if (Math.abs(b.readInt16LE(i)) > 8000) return (i - dataStart) / 4 / 48000;
    return NaN;
  };

  it('makes a proxy whose time is source time, even for variable frame rate', async () => {
    const file = await vfr(), before = await stat(file);
    const a = await importAsset(file);
    const stages = new Set<string>();
    const d = await buildDerived(a, dir, { onProgress: (p) => { stages.add(p.stage); expect(p.progress).toBeLessThanOrEqual(1); } });
    expect(d).toEqual({ proxy: `derived/${a.id}/proxy.mp4`, thumbs: `derived/${a.id}/thumbs` });
    expect([...stages]).toEqual(['proxy', 'thumbs']);
    const proxy = join(dir, d.proxy!), p = await probe(proxy);
    expect(p.video).toMatchObject({ vfr: false, fps: 30, colorSpace: 'bt709', colorRange: 'tv', startSec: 0 });
    expect(p.video!.durationSec).toBeCloseTo(a.video!.durationSec, 1);
    const r = openFrameReader(proxy, { width: 480, height: 270 });
    for (let i = 0; i < 236; i += 3) {
      const want = vfrKept.filter((k) => k <= i).at(-1)!;
      expect(readBarcode((await r.frameAt(i / 30)).data, 480, 270), `proxy frame ${i}`).toBe(want);
    }
    r.close();
    const thumbs = JSON.parse(await readFile(join(dir, d.thumbs!, 'index.json'), 'utf8')) as ThumbIndex;
    expect(thumbs).toMatchObject({ everySec: 0.5, width: 240 });
    expect(thumbs.count).toBeGreaterThanOrEqual(15);
    const after = await stat(file);
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
  });
  it('lines sound up with the first picture when it starts late or early', async () => {
    for (const [file, want] of [[await lateAudio(), 1.5], [await latePicture(), 0.6]] as const) {
      const d = await buildDerived(await importAsset(file), dir, { only: ['audio', 'waveform'] });
      expect(await click(join(dir, d.audio!))).toBeCloseTo(want, 3);
      const w = JSON.parse(await readFile(join(dir, d.waveform!), 'utf8')) as Waveform;
      expect(Math.abs(w.max.findIndex((x) => x > 0.3) / w.perSecond - want)).toBeLessThanOrEqual(0.011);
    }
  });
  it('does not drift over a long variable-rate recording', async () => {
    const a = await importAsset(await longVfr());
    expect(a.video!.vfr).toBe(true);
    const d = await buildDerived(a, dir, { only: ['audio', 'proxy'] });
    const gray = await ffmpeg(['-i', join(dir, d.proxy!), '-map', '0:v', '-vf', 'scale=2:2,format=gray', '-f', 'rawvideo', 'pipe:1'], { capture: 'stdout' });
    const flashes: number[] = [], beeps: number[] = [], fps = (await probe(join(dir, d.proxy!))).video!.fps;
    for (let i = 1; i < gray.length / 4; i++) if (gray[i * 4] > 120 && gray[(i - 1) * 4] <= 120) flashes.push(i / fps);
    const { dataStart } = await wavLayout(join(dir, d.audio!)), pcm = readFileSync(join(dir, d.audio!));
    for (let i = dataStart, quiet = 1e6; i + 1 < pcm.length; i += 4) if (Math.abs(pcm.readInt16LE(i)) > 3000) { if (quiet > 48000) beeps.push((i - dataStart) / 4 / 48000); quiet = 0; } else quiet++;
    expect(flashes).toHaveLength(8);
    expect(beeps).toHaveLength(8);
    flashes.forEach((t, i) => { expect(Math.abs(t - (75 + i * 90))).toBeLessThan(1 / 30); expect(Math.abs(t - beeps[i]), `flash ${t}, beep ${beeps[i]}`).toBeLessThan(1 / 30); });
  });
  it('is quick the second time', async () => {
    const a = await importAsset(await cfr());
    const d = await buildDerived(a, dir);
    const t = statSync(join(dir, d.proxy!)).mtimeMs;
    expect(await buildDerived(a, dir)).toEqual(d);
    expect(statSync(join(dir, d.proxy!)).mtimeMs).toBe(t);
  });
  it('starts over when another recording is put behind the same asset, and leaves the files of the first one alone', async () => {
    const a = await importAsset(await cfr()), first = await buildDerived(a, dir, { only: ['audio', 'proxy'] }), notes = join(dir, 'derived', a.id, 'analysis.json'), wide = (await probe(join(dir, first.proxy!))).video!.width;
    writeFileSync(notes, 'about the first');
    const b = { ...(await importAsset(await silent())), id: a.id, derived: first }, second = await buildDerived(b, dir, { only: ['proxy'] });
    expect(second).toEqual({ proxy: `derived/${a.id}/${b.file.hash!.slice(0, 12)}/proxy.mp4` });
    expect((await probe(join(dir, second.proxy!))).video!.width).toBe(320);
    expect([wide, (await probe(join(dir, first.proxy!))).video!.width]).toEqual([wide, wide]);
    expect(wide).not.toBe(320);
    // What was written down about a recording lies under a fixed name, so it goes and comes back with it.
    expect(existsSync(notes)).toBe(false);
    writeFileSync(notes, 'about the second');
    expect(await buildDerived({ ...a, derived: first }, dir, { only: ['audio', 'proxy'] })).toEqual(first);
    expect(readFileSync(notes, 'utf8')).toBe('about the first');
    await buildDerived({ ...b, derived: second }, dir, { only: ['proxy'] });
    expect(readFileSync(notes, 'utf8')).toBe('about the second');
  });
  it('does not make working files from a file that was replaced under the same name', async () => {
    const file = join(dir, 'takes.mp4');
    copyFileSync(await cfr(), file);
    const a = await importAsset(file);
    expect(await wasReplaced(a.file)).toBe(false);
    utimesSync(file, 1, 1);
    expect(await wasReplaced(a.file)).toBe(false); // a new date alone means nothing
    copyFileSync(await silent(), file);
    expect(await wasReplaced(a.file)).toBe(true);
    await expect(buildDerived(a, dir)).rejects.toThrow(/Another file has been saved under the name/);
  });
  it('stops when cancelled and leaves no partial files', async () => {
    const a = await importAsset(await cfr()), c = new AbortController();
    const p = buildDerived(a, dir, { signal: c.signal, onProgress: () => c.abort() });
    await expect(p).rejects.toThrow(/Cancelled/);
    const { readdirSync } = await import('node:fs');
    expect(readdirSync(join(dir, 'derived', a.id)).filter((n) => n.includes('part'))).toEqual([]);
  });
});

describe('picture analysis', () => {
  it('finds cuts to the frame, ignores a flash, and measures movement and brightness', async () => {
    const f = join(MEDIA, 'scenes.mp4');
    await ffmpeg(['-f', 'lavfi', '-i', 'mandelbrot=s=320x180:r=30:start_scale=2:end_scale=0.3:end_pts=60', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30', '-f', 'lavfi', '-i', 'color=0x203040:s=320x180:r=30', '-filter_complex',
      "[0]trim=duration=2[a];[1]trim=duration=1.5,setpts=PTS-STARTPTS[b];[2]trim=duration=2,setpts=PTS-STARTPTS,drawbox=x=0:y=0:w=320:h=180:c=white:t=fill:enable='between(n,30,31)',drawbox=x='20':y=60:w=40:h=40:c=orange:t=fill[c];[a][b][c]concat=n=3:v=1[v]", '-map', '[v]', '-t', '5.5', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', f]);
    const s = await scanPicture(f);
    expect(s.scenes.map((c) => Math.round(c.t * 30))).toEqual([60, 105]);
    const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
    expect(mean(s.motion.slice(8, 14))).toBeGreaterThan(mean(s.motion.slice(15, 17)) + 0.001);
    expect(s.brightness.at(-1)).toBeGreaterThan(0.1);
    expect(s.brightness.at(-1)).toBeLessThan(0.3);
  });
});
