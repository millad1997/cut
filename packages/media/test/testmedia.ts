/** Test recordings whose every frame carries its own number, so accuracy is measured instead of eyeballed. */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { ffmpeg } from '../src/ffmpeg.ts';

export const OUT = resolve(import.meta.dirname, '../../../.cut-test/export');
export const MEDIA = join(OUT, 'media');
export const BITS = 12;

/** Top half: the frame number as black/white blocks. Bottom half: flat colours for colour checks. */
export function barcode(n: number, w: number, h: number): Buffer {
  const b = Buffer.alloc(w * h * 4, 255);
  const cell = w / BITS;
  for (let x = 0; x < w; x++) {
    const on = (n >> Math.floor(x / cell)) & 1 ? 235 : 20;
    const i = x * 4;
    b[i] = b[i + 1] = b[i + 2] = on;
  }
  for (let y = 1; y < h / 2; y++) b.copy(b, y * w * 4, 0, w * 4);
  const colours = [[200, 40, 40], [40, 180, 60], [40, 60, 200], [128, 128, 128]];
  const row = Math.ceil(h / 2) * w * 4;
  for (let x = 0; x < w; x++) { const c = colours[Math.floor((x / w) * 4)]; b[row + x * 4] = c[0]; b[row + x * 4 + 1] = c[1]; b[row + x * 4 + 2] = c[2]; }
  for (let y = Math.ceil(h / 2) + 1; y < h; y++) b.copy(b, y * w * 4, row, row + w * 4);
  return b;
}
export function readBarcode(d: Uint8Array | Uint8ClampedArray, w: number, h: number): number {
  let n = 0;
  const y = Math.floor(h * 0.25), cell = w / BITS;
  for (let k = 0; k < BITS; k++) if (d[(y * w + Math.floor((k + 0.5) * cell)) * 4] > 127) n |= 1 << k;
  return n;
}
export function* barcodes(count: number, w: number, h: number) { for (let i = 0; i < count; i++) yield barcode(i, w, h); }

async function once(name: string, make: (tmp: string) => Promise<unknown>): Promise<string> {
  const file = join(MEDIA, name);
  if (existsSync(file)) return file;
  mkdirSync(MEDIA, { recursive: true });
  const tmp = join(MEDIA, `tmp-${process.pid}-${name}`);
  await make(tmp);
  renameSync(tmp, file);
  return file;
}
const RAW = (w: number, h: number, fps: string) => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', fps, '-i', 'pipe:0'];
const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p', '-threads', '2', '-vf', 'scale=out_color_matrix=bt709:out_range=tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

/** 30 fps, 6 s, long GOP with B-frames, stereo tone. */
export const cfr = () => once('cfr.mp4', (f) => ffmpeg([...RAW(480, 270, '30'), '-f', 'lavfi', '-i', 'sine=440:r=44100:d=6', ...X264, '-g', '250', '-bf', '3', '-c:a', 'aac', '-ac', '2', f], { input: Readable.from(barcodes(180, 480, 270)) }));
/** Genuinely irregular: frames are dropped in an uneven pattern and there is a 1.5 s stretch with none. */
export const vfrKept = Array.from({ length: 240 }, (_, i) => i).filter((i) => !(i % 7 === 3 || i % 11 === 5 || (i > 100 && i < 145)));
export const vfr = () => once('vfr.mp4', (f) => ffmpeg([...RAW(480, 270, '30'), ...X264.map((a) => (a.startsWith('scale=') ? `select='not(eq(mod(n,7),3)+eq(mod(n,11),5)+between(n,101,144))',${a}` : a)), '-fps_mode', 'vfr', '-g', '60', f], { input: Readable.from(barcodes(240, 480, 270)) }));
/** Stored sideways with a rotation flag, as phones do. Display size 270×480. */
export const rotated = () => once('rotated.mov', async (f) => {
  await cfr();
  await ffmpeg(['-display_rotation', '90', '-i', join(MEDIA, 'cfr.mp4'), '-c', 'copy', '-t', '2', f]);
});
export const silent = () => once('silent.mp4', (f) => ffmpeg([...RAW(320, 180, '25'), ...X264, f], { input: Readable.from(barcodes(75, 320, 180)) }));
/** Sound begins 0.5 s after the picture; one full-scale click 1 s into the sound (1.5 s of picture time). */
export const lateAudio = () => once('late-audio.mkv', (f) => ffmpeg([...RAW(320, 180, '30'), '-itsoffset', '0.5', '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,1.005),0.9,0)':s=48000:d=3", '-map', '0:v', '-map', '1:a', ...X264, '-c:a', 'pcm_s16le', f], { input: Readable.from(barcodes(105, 320, 180)) }));
/** Picture begins 0.4 s after the sound; click at 1 s of sound (0.6 s of picture time). */
export const latePicture = () => once('late-picture.mkv', (f) => ffmpeg([...RAW(320, 180, '30'), '-f', 'lavfi', '-i', "aevalsrc='if(between(t,1,1.005),0.9,0)':s=48000:d=3", '-map', '0:v', '-map', '1:a', ...X264.map((a) => (a.startsWith('scale=') ? `setpts=PTS+0.4/TB,${a}` : a)), '-fps_mode', 'passthrough', '-c:a', 'pcm_s16le', f], { input: Readable.from(barcodes(60, 320, 180)) }));
export const truncated = () => once('truncated.mp4', async (f) => {
  const src = await once('faststart.mp4', (t) => ffmpeg([...RAW(480, 270, '30'), ...X264, '-g', '30', '-movflags', '+faststart', t], { input: Readable.from(barcodes(300, 480, 270)) }));
  const { size } = await stat(src);
  const a = await open(src), b = await open(f, 'w');
  const buf = Buffer.alloc(Math.floor(size * 0.55));
  await a.read(buf, 0, buf.length, 0); await b.write(buf); await a.close(); await b.close();
});
export const noIndex = () => once('no-index.mp4', async (f) => {
  const src = await cfr();
  const a = await open(src), b = await open(f, 'w');
  const buf = Buffer.alloc(40_000);
  await a.read(buf, 0, buf.length, 0); await b.write(buf); await a.close(); await b.close();
});
/** HLG BT.2020 10-bit, like an iPhone HDR clip. */
export const HLG_PATCHES: [number, number, number][] = [[0, 0, 0], [0.38, 0.38, 0.38], [0.5, 0.5, 0.5], [0.75, 0.75, 0.75], [1, 1, 1], [0.62, 0.5, 0.44], [0.7, 0.2, 0.2], [0.2, 0.3, 0.7]];
export const hlg = () => once('hlg.mp4', (f) => {
  const w = 640, h = 180, b = Buffer.alloc(w * h * 6);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) HLG_PATCHES[Math.floor(x / 80)].forEach((c, i) => b.writeUInt16LE(Math.round(c * 65535), (y * w + x) * 6 + i * 2));
  return ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb48le', '-s', `${w}x${h}`, '-r', '30', '-i', 'pipe:0', '-vf', 'scale=out_color_matrix=bt2020:out_range=tv,format=yuv420p10le', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error:pools=2:crf=8:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:range=limited', '-tag:v', 'hvc1', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', '-color_range', 'tv', f], { input: Readable.from(Array.from({ length: 30 }, () => b)) });
});
export const multiAudio = () => once('multi-audio.mkv', (f) => ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2', '-f', 'lavfi', '-i', 'sine=300:d=2', '-f', 'lavfi', '-i', 'sine=900:d=2', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', '-disposition:a:0', '0', '-disposition:a:1', 'default', f]));
/** Like a browser's MediaRecorder: no duration in the header. */
export const noDuration = () => once('no-duration.webm', (f) => ffmpeg([...RAW(320, 180, '30'), '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-b:v', '1M', '-deadline', 'realtime', '-f', 'webm', '-live', '1', f], { input: Readable.from(barcodes(60, 320, 180)) }));
/** White flash with a 1 kHz beep, once a second, exactly together. */
export const flashBeep = () => once('flash-beep.mp4', (f) => ffmpeg(['-f', 'lavfi', '-i', "color=black:s=320x568:r=30:d=6,geq=lum='if(lt(mod(N,30),3),235,16)':cb=128:cr=128", '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t,1),0.1),0.5*sin(2*PI*1000*t),0)':s=48000:d=6", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', f]));
export const alphaWebm = () => once('alpha.webm', (f) => ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=160x160:r=30:d=1,format=rgba,geq=r=255:g=0:b=0:a=\'if(lt(X,80),255,0)\'', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '1M', f]));
/** Twelve minutes at an uneven rate with a long sound track: a flash and a beep together every 90 s, up to the last seconds. */
export const longVfr = () => once('long-vfr.mp4', (f) => ffmpeg(['-f', 'lavfi', '-i', "color=black:s=160x90:r=30:d=720,drawbox=c=white:t=fill:enable='lt(mod(t+15,90),0.2)',select='eq(n,0)+gt(random(1),0.25)+lt(mod(t+15,90),0.3)+gt(mod(t+15,90),89.8)'", '-f', 'lavfi', '-i', "aevalsrc='if(lt(mod(t+15,90),0.2),0.6*sin(2*PI*1000*t),0)':s=44100:d=720", '-fps_mode', 'vfr', '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f]));
