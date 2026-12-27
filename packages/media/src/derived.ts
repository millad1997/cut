import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Asset } from '@cut/core';
import { fingerprintFile, REPLACED, resolveFile, wasReplaced } from './asset.ts';
import { BT709_TAGS, toSdr } from './color.ts';
import { encoderInfo, hardwareArgs } from './encoder.ts';
import { abortError, isAbort, MediaError } from './errors.ts';
import { ffmpeg, runFfmpeg } from './ffmpeg.ts';
import { DIRECT_IMAGE_CODECS, DISPUTED_IMAGE_CODECS, storedAs, uprightPng } from './images.ts';
import { probeCached } from './probe.ts';

export const PROXY_LONGEST = 1280;
const AUDIO_RATE = 48000;

export interface DerivedOptions {
  signal?: AbortSignal;
  onProgress?(p: { stage: 'audio' | 'waveform' | 'proxy' | 'thumbs' | 'image'; label: string; progress: number }): void;
  /** Which files to make. Default: everything that applies to the asset. */
  only?: ('audio' | 'waveform' | 'proxy' | 'thumbs')[];
  /** Seconds per section of the light copy. Recordings of five sections and more are written that way. Default 120. */
  sectionSec?: number;
}
/** Peaks between -1 and 1 of the louder channel, `perSecond` pairs for each second, starting at source second 0. */
export interface Waveform { version: 1; perSecond: number; durationSec: number; min: number[]; max: number[] }
/** `thumbs/index.json`. Picture i (`0000.jpg`, `0001.jpg`, …) shows source second `i * everySec`. */
export interface ThumbIndex { version: 1; everySec: number; count: number; width: number; height: number }

/**
 * Makes the working files for an asset in `derived/<assetId>/` and returns their project-relative paths. If another recording is put
 * behind the asset later, its files go to a folder of their own in there, so undoing that finds the first ones as they were.
 * Finished files are kept, so calling this again after an interruption continues where it stopped. The light copy of a long
 * recording is written in sections, and goes on with the last whole one.
 * All of them count time from the first picture, exactly like clips do.
 */
export async function buildDerived(asset: Asset, projectDir: string, o: DerivedOptions = {}): Promise<Asset['derived']> {
  const file = resolveFile(asset.file, projectDir);
  if (await wasReplaced(asset.file)) throw new MediaError(`Another file has been saved under the name of “${asset.name}” since it was added.`, REPLACED);
  const p = await probeCached(file);
  const want = (k: 'audio' | 'waveform' | 'proxy' | 'thumbs') => !o.only || o.only.includes(k);
  const folder = await folderFor(projectDir, file, asset), dir = join(projectDir, folder), rel = (n: string) => `${folder}/${n}`;
  // Only what was made from this very recording is taken over.
  const out: Asset['derived'] = Object.fromEntries(Object.entries(asset.derived).filter(([k, f]) => k === 'analysis' || (f && dirname(f) === folder)));
  await removeLeftovers(dir);

  if (p.kind === 'image') {
    const codec = p.imageCodec ?? '', direct = DIRECT_IMAGE_CODECS.has(codec) && !(DISPUTED_IMAGE_CODECS.has(codec) && (await storedAs(file)).orientation !== 1);
    if (!direct && want('proxy')) {
      await atomic(join(dir, 'image.png'), (tmp) => uprightPng(file, tmp, { heic: codec === 'heic', signal: o.signal }));
      out.proxy = rel('image.png');
      o.onProgress?.({ stage: 'image', label: 'Converting the picture', progress: 1 });
    }
    return out;
  }

  const wav = join(dir, 'audio.wav');
  const duration = Math.max(p.video?.durationSec ?? 0, p.audio?.durationSec ?? 0);
  if (p.audio && want('audio')) {
    const label = 'Preparing the sound';
    await atomic(wav, (tmp) => extractAudio(file, p, tmp, o.signal, (s) => o.onProgress?.({ stage: 'audio', label, progress: clamp(s / duration) })));
    out.audio = rel('audio.wav');
    o.onProgress?.({ stage: 'audio', label, progress: 1 });
  }
  if (p.audio && want('waveform') && await exists(wav)) {
    await atomic(join(dir, 'waveform.json'), async (tmp) => writeFile(tmp, JSON.stringify(await waveformOf(wav, o.signal))));
    out.waveform = rel('waveform.json');
    o.onProgress?.({ stage: 'waveform', label: 'Drawing the waveform', progress: 1 });
  }
  if (p.video && want('proxy')) {
    const label = 'Making a light copy for editing';
    const report = (s: number) => o.onProgress?.({ stage: 'proxy', label, progress: clamp(s / p.video!.durationSec) }), sheet = join(dir, 'thumbs');
    const section = o.sectionSec ?? SECTION;
    await atomic(join(dir, 'proxy.mp4'), (tmp) => (p.video!.durationSec >= section * 5 ? makeLongProxy(file, p, p.audio && wav, tmp, want('thumbs') ? sheet : null, section, o.signal, report) : makeProxy(file, p, p.audio && wav, tmp, o.signal, report)));
    out.proxy = rel('proxy.mp4');
    o.onProgress?.({ stage: 'proxy', label, progress: 1 });
  }
  if (p.video && want('thumbs') && await exists(join(dir, 'proxy.mp4'))) {
    const label = 'Making thumbnails';
    await atomic(join(dir, 'thumbs'), (tmp) => makeThumbs(join(dir, 'proxy.mp4'), p.video!.durationSec, tmp, o.signal, (s) => o.onProgress?.({ stage: 'thumbs', label, progress: clamp(s / p.video!.durationSec) })));
    out.thumbs = rel('thumbs');
    o.onProgress?.({ stage: 'thumbs', label, progress: 1 });
  }
  return out;
}

/** What the footage studio wrote down about a recording. It has fixed names, so it changes places with the recording. */
const NOTES = ['analysis.json', 'transcript.json'];
/** The first recording of an asset has `derived/<assetId>` to itself; `source.json` in there says which one that is, and whose notes lie there now. */
async function folderFor(projectDir: string, file: string, asset: Asset): Promise<string> {
  const base = `derived/${asset.id}`, dir = join(projectDir, base), stamp = join(dir, 'source.json'), s = await stat(file);
  const hash = asset.file.hash && asset.file.size === s.size ? asset.file.hash : await fingerprintFile(file), own = (h: string) => join(dir, h.slice(0, 12));
  await mkdir(dir, { recursive: true });
  const known = await readFile(stamp, 'utf8').then((t) => JSON.parse(t) as { hash?: string; notes?: string }, () => ({ hash: undefined, notes: undefined }));
  const first = known.hash ?? hash, notes = known.notes ?? first;
  if (notes !== hash) {
    await mkdir(own(notes), { recursive: true });
    for (const n of NOTES) {
      await rename(join(dir, n), join(own(notes), n)).catch(() => undefined);
      await rename(join(own(hash), n), join(dir, n)).catch(() => undefined);
    }
  }
  if (known.hash === undefined || notes !== hash) await writeFile(stamp, JSON.stringify({ hash: first, notes: hash }));
  if (hash === first) return base;
  await mkdir(own(hash), { recursive: true });
  return `${base}/${hash.slice(0, 12)}`;
}

const clamp = (x: number) => Math.min(1, Math.max(0, Number.isFinite(x) ? x : 0));
const exists = (f: string) => stat(f).then(() => true, () => false);

let serial = 0;
/** Writes beside the target and renames, so a half-written file is never mistaken for a finished one. */
async function atomic(target: string, make: (tmp: string) => Promise<unknown>): Promise<void> {
  if (await exists(target)) return;
  const tmp = `${target.replace(/(\.[^./]+)?$/, '')}.part-${process.pid}-${serial++}${extname(target)}`;
  try { await make(tmp); await rename(tmp, target); } catch (e) { await rm(tmp, { force: true, recursive: true }); throw e; }
}
async function removeLeftovers(dir: string): Promise<void> {
  for (const n of await readdir(dir)) {
    const pid = Number(/\.part-(\d+)/.exec(n)?.[1]);
    if (pid && pid !== process.pid && !alive(pid)) await rm(join(dir, n), { force: true, recursive: true });
  }
}
function alive(pid: number): boolean { try { process.kill(pid, 0); return true; } catch { return false; } }

type Probed = Awaited<ReturnType<typeof probeCached>>;

/** 48 kHz stereo 16-bit, sample 0 = the first picture. Silence is added, or sound cut, where the tracks start apart; gaps inside the sound stay gaps. */
async function extractAudio(file: string, p: Probed, out: string, signal: AbortSignal | undefined, onProgress: (sec: number) => void): Promise<void> {
  const zero = p.video ? p.video.startSec - p.containerStartSec : p.audio!.startSec - p.containerStartSec;
  const filter = `asetpts=PTS-(${zero.toFixed(6)})/TB,aresample=${AUDIO_RATE}:async=1:first_pts=0:min_hard_comp=0.02`;
  await ffmpeg(['-i', file, '-map', `0:${p.audioIndex}`, '-vn', '-af', filter, '-ac', '2', '-ar', String(AUDIO_RATE), '-c:a', 'pcm_s16le', '-f', 'wav', '-rf64', 'auto', out], { signal, onProgress });
}

/** How the light copy is drawn and written. `from` is the frame it starts with, for going on in the middle of a recording. */
function proxyPlan(p: Probed, from = 0) {
  const v = p.video!, k = Math.min(1, PROXY_LONGEST / Math.max(v.width, v.height)), even = (n: number) => Math.max(2, Math.round((n * k) / 2) * 2);
  const fps = p.nominalFps ?? { num: 30, den: 1 }, rate = `${fps.num}/${fps.den}`, at = (from * fps.den) / fps.num;
  // Each output slot shows the source frame that is on screen at that second. 2 ms of slack absorbs container clock rounding.
  const timing = from ? `settb=AVTB,setpts=PTS-${v.startSec.toFixed(6)}/TB-2000,fps=${rate}:round=up:start_time=${at.toFixed(6)},setpts=N` : `settb=AVTB,setpts=PTS-STARTPTS-2000,fps=${rate}:round=up:start_time=0`;
  return { fps, at, gop: Math.max(6, Math.round(fps.num / fps.den / 2)), filter: `${timing},${toSdr(v, { width: even(v.width), height: even(v.height) }, 'yuv420p', 'fast')}`,
    // Going on starts at a key frame at least a second early, so that the frame which is on screen by then is among the first ones.
    seek: from ? ['-copyts', '-noaccurate_seek', '-ss', Math.max(0, v.startSec - p.containerStartSec + at - 1).toFixed(6)] : [] };
}
const software = (preset: string): string[] => ['-c:v', 'libx264', '-preset', preset, '-crf', '23', '-bf', '0', '-pix_fmt', 'yuv420p', ...(process.env.CUT_THREADS ? ['-threads', process.env.CUT_THREADS] : [])];
/**
 * A hardware decoder that is lost partway leaves pictures out and still ends well. Its error text gives it away; the copy is then
 * made again without it, and at last without any hardware.
 */
async function withHardware(preset: string, build: (codec: string[], decode: string[]) => Promise<{ stderr: string }>): Promise<void> {
  const { hardware } = await encoderInfo();
  if (hardware) for (const decode of process.env.CUT_HWDEC === '0' ? [[]] : [['-hwaccel', 'videotoolbox'], []]) {
    try { if (!(await build(hardwareArgs(55), decode)).stderr.trim() || !decode.length) return; } catch (e) { if (isAbort(e)) throw e; }
  }
  await build(software(preset), []);
}

async function makeProxy(file: string, p: Probed, wav: string | undefined, out: string, signal: AbortSignal | undefined, onProgress: (sec: number) => void): Promise<void> {
  const { fps, gop, filter } = proxyPlan(p);
  await withHardware('veryfast', (codec, decode) => runFfmpeg([
    ...decode, '-i', file, ...(wav ? ['-i', wav] : []), '-map', `0:${p.videoIndex}`, ...(wav ? ['-map', '1:a', ...SOUND] : []),
    '-vf', filter, ...codec, '-g', String(gop), ...BT709_TAGS, '-t', (p.video!.durationSec + 0.0005).toFixed(4), '-video_track_timescale', timescale(fps), '-movflags', '+faststart', '-f', 'mp4', out,
  ], { signal, onProgress, logLevel: 'error' }));
}
const SOUND = ['-c:a', 'aac', '-b:a', '128k'], timescale = (fps: { num: number }) => String(fps.num * (fps.num < 1000 ? 512 : 1));

const SECTION = 120;
/**
 * The same light copy for a long recording. One ffmpeg writes it as a row of short pieces that are joined without encoding them
 * again, and draws the thumbnails along the way, because it has every picture in its hands anyway. After a pause or a crash it goes
 * on behind the last whole piece.
 */
async function makeLongProxy(file: string, p: Probed, wav: string | undefined, out: string, sheet: string | null, section: number, signal: AbortSignal | undefined, onProgress: (sec: number) => void): Promise<void> {
  const work = join(dirname(out), 'proxy.work'), v = p.video!, first = proxyPlan(p), { fps, gop } = first, each = Math.max(1, Math.round((section * fps.num) / fps.den / gop)) * gop, plan = JSON.stringify({ version: 1, filter: first.filter, each, seconds: v.durationSec }), sound = join(work, 'sound.m4a'), thumbs = join(work, 'thumbs');
  const pieces = async () => (await readdir(work).catch(() => [])).filter((f) => /^\d+\.h264$/.test(f)).sort();
  if (await readFile(join(work, 'plan.json'), 'utf8').catch(() => '') !== plan) await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  await writeFile(join(work, 'plan.json'), plan);
  // The last piece may have been cut off in the middle of a frame.
  const last = (await pieces()).at(-1);
  if (last) await rm(join(work, last));
  // Sound and thumbnails are only there when a run went through from the beginning.
  let whole = false;
  await withHardware('superfast', async (codec, decode) => {
    const have = await pieces(), from = have.length * each, { filter, seek, at } = proxyPlan(p, from), draws = !from && sheet !== null && !(await exists(sheet));
    if (draws) await mkdir(thumbs, { recursive: true });
    const cuts = Array.from({ length: Math.ceil((v.durationSec * fps.num) / fps.den / each) }, (_, i) => (i + 1) * each).join(','), until = (v.durationSec - at + 0.0005).toFixed(4);
    const done = await runFfmpeg([
      ...decode, ...seek, '-i', file, ...(wav && !from ? ['-i', wav] : []), '-filter_complex', draws ? `[0:${p.videoIndex}]${filter},split=2[copy][small];[small]${sheetFilter(v.durationSec)}[sheet]` : `[0:${p.videoIndex}]${filter}[copy]`,
      '-map', '[copy]', ...codec, '-g', String(gop), '-force_key_frames', `expr:not(mod(n,${each}))`, ...BT709_TAGS, '-t', until, '-flags:v', '-global_header', '-fps_mode', 'passthrough', '-f', 'segment', '-segment_format', 'h264', '-segment_frames', cuts, '-segment_start_number', String(have.length), join(work, '%05d.h264'),
      ...(draws ? ['-map', '[sheet]', ...SHEET, join(thumbs, '%04d.jpg')] : []), ...(wav && !from ? ['-map', '1:a', ...SOUND, '-t', until, '-f', 'mp4', sound] : []),
    ], { signal, onProgress: (s) => onProgress(at + s), logLevel: 'error' }).catch(async (e) => { if (!isAbort(e)) await clear(); throw e; });
    // What a lost decoder left behind cannot be told from good pieces, so all of them go.
    if (decode.length && done.stderr.trim()) await clear(); else whole = !from;
    return done;
  });
  async function clear() { for (const f of await pieces()) await rm(join(work, f)); await rm(thumbs, { recursive: true, force: true }); }
  const film = join(work, 'film.h264');
  await rm(film, { force: true });
  for (const f of await pieces()) await pipeline(createReadStream(join(work, f)), createWriteStream(film, { flags: 'a' }), { signal });
  await runFfmpeg(['-f', 'h264', '-framerate', `${fps.num}/${fps.den}`, '-i', film, ...(wav ? ['-i', whole ? sound : wav] : []), '-map', '0:v', ...(wav ? ['-map', '1:a', ...(whole ? ['-c:a', 'copy'] : SOUND)] : []), '-c:v', 'copy',
    '-t', (v.durationSec + 0.0005).toFixed(4), '-video_track_timescale', timescale(fps), '-movflags', '+faststart', '-f', 'mp4', out], { signal, logLevel: 'error' });
  if (whole && sheet && await exists(thumbs) && !(await exists(sheet))) { await indexThumbs(thumbs, v.durationSec); await rename(thumbs, sheet); }
  await rm(work, { recursive: true, force: true });
}

/** Dense enough to scrub a short clip, but never more than about 600 files for a long recording. */
const everySecOf = (durationSec: number): number => [0.5, 1, 2, 5, 10, 20, 30].find((s) => durationSec / s <= 600) ?? 60;
const SMALL = "scale='if(gt(iw,ih),240,-2)':'if(gt(iw,ih),-2,240)',setparams=range=tv,scale=out_range=pc", SHEET = ['-start_number', '0', '-q:v', '4', '-f', 'image2', '-c:v', 'mjpeg'];
/** Picks the pictures that are on screen at every step, out of the finished copy's own frames. */
const sheetFilter = (durationSec: number): string => `fps=1/${everySecOf(durationSec)}:round=up:start_time=0,${SMALL}`;

async function makeThumbs(proxy: string, durationSec: number, dir: string, signal: AbortSignal | undefined, onProgress: (sec: number) => void): Promise<void> {
  await mkdir(dir, { recursive: true });
  await ffmpeg(['-skip_frame', 'nokey', '-i', proxy, '-an', '-vf', `fps=1/${everySecOf(durationSec)}:round=down:start_time=0,${SMALL}`, ...SHEET, join(dir, '%04d.jpg')], { signal, onProgress });
  await indexThumbs(dir, durationSec);
}
async function indexThumbs(dir: string, durationSec: number): Promise<void> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.jpg'));
  if (!files.length) throw new MediaError('No thumbnails could be made from this file.');
  const size = (await probeCached(join(dir, '0000.jpg'))).image!;
  await writeFile(join(dir, 'index.json'), JSON.stringify({ version: 1, everySec: everySecOf(durationSec), count: files.length, width: size.width, height: size.height } satisfies ThumbIndex));
}

/** Reads the WAV in pieces, so an hour of sound does not have to fit in memory. */
export async function waveformOf(wav: string, signal?: AbortSignal): Promise<Waveform> {
  const { dataStart, dataBytes } = await wavLayout(wav);
  const total = Math.floor(dataBytes / 4), durationSec = total / AUDIO_RATE;
  const perSecond = durationSec > 1200 ? 50 : 100, step = AUDIO_RATE / perSecond;
  const min: number[] = [], max: number[] = [];
  let lo = 0, hi = 0, n = 0, rest: Buffer = Buffer.alloc(0);
  const push = () => { min.push(Math.round((lo / 32768) * 1000) / 1000); max.push(Math.round((hi / 32768) * 1000) / 1000); lo = hi = n = 0; };
  for await (const piece of createReadStream(wav, { start: dataStart, end: dataStart + total * 4 - 1, highWaterMark: 1 << 20 })) {
    if (signal?.aborted) throw abortError();
    const b: Buffer = rest.length ? Buffer.concat([rest, piece as Buffer]) : piece as Buffer;
    const whole = b.length - (b.length % 4);
    for (let i = 0; i < whole; i += 4) {
      const l = b.readInt16LE(i), r = b.readInt16LE(i + 2);
      if (l < lo) lo = l; if (r < lo) lo = r;
      if (l > hi) hi = l; if (r > hi) hi = r;
      if (++n === step) push();
    }
    rest = b.subarray(whole);
  }
  if (n) push();
  return { version: 1, perSecond, durationSec, min, max };
}

/** Finds the sample data in a WAV or RF64 file. */
export async function wavLayout(file: string): Promise<{ dataStart: number; dataBytes: number; channels: number; sampleRate: number; bits: number }> {
  const f = await open(file, 'r');
  try {
    const { size } = await f.stat();
    const head = Buffer.alloc(Math.min(size, 4096));
    await f.read(head, 0, head.length, 0);
    if (!['RIFF', 'RF64'].includes(head.toString('latin1', 0, 4)) || head.toString('latin1', 8, 12) !== 'WAVE') throw new MediaError(`${file} is not a WAV file.`);
    let at = 12, channels = 0, sampleRate = 0, bits = 0;
    while (at + 8 <= head.length) {
      const id = head.toString('latin1', at, at + 4), length = head.readUInt32LE(at + 4);
      if (id === 'fmt ') { channels = head.readUInt16LE(at + 10); sampleRate = head.readUInt32LE(at + 12); bits = head.readUInt16LE(at + 22); }
      if (id === 'data') return { dataStart: at + 8, dataBytes: Math.min(length === 0xffffffff || length === 0 ? Infinity : length, size - at - 8), channels, sampleRate, bits };
      at += 8 + length + (length % 2);
    }
    throw new MediaError(`${file} has no sound data.`);
  } finally { await f.close(); }
}
