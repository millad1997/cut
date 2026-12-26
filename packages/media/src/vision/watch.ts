/**
 * One decode for everything that is measured over the whole picture: where things move (`scan.ts`) and where shots change
 * (`picture.ts`). A long recording is read in parts of ten minutes. With `pieces` at hand a finished part is never read again.
 */
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import type { VideoInfo } from '@cut/core';
import { toSdr } from '../color.ts';
import { abortError, MediaError } from '../errors.ts';
import { explain, waitFor } from '../ffmpeg.ts';
import { PICTURE_LONG, Track, type FrameSeries, type PictureScan } from '../picture.ts';
import { probeCached } from '../probe.ts';
import { tools } from '../tools.ts';
import { Sight, type ScanOptions, type Seen, type VisionScan } from './scan.ts';

/** Finished parts of a long job, by name. */
export interface Pieces { get<T>(key: string): T | undefined; put(key: string, value: unknown): void }
export interface WatchOptions extends ScanOptions { pieces?: Pieces; /** Leaves the shot changes out. */ only?: 'vision'; /** Seconds read at a time. */ partSec?: number }
export interface Watched { vision: VisionScan; picture: PictureScan }

/** Pictures needed before a part begins: a flash is told from a cut by looking four frames back. */
const WARM = 4;

export async function watchPicture(file: string, o: WatchOptions = {}): Promise<Watched> {
  const p = await probeCached(file), v = p.video;
  if (!v) throw new MediaError('This file has no picture to analyse.');
  const k = PICTURE_LONG / Math.max(v.width, v.height), small = { width: Math.max(8, Math.round(v.width * k)), height: Math.max(8, Math.round(v.height * k)) };
  const rate = p.nominalFps ?? { num: 30, den: 1 }, fps = rate.num / rate.den, part = o.partSec ?? 600, parts = v.durationSec > part * 1.5 ? Math.round(v.durationSec / part) : 1;
  const sight = new Sight(v), seen: Seen = { active: [], camera: [], looks: [] }, track = new Track(small.width, small.height, fps);
  for (let i = 0; i < parts; i++) {
    const key = `watched:${part}:${i}/${parts}`, had = o.pieces?.get<{ seen: Seen; frames: FrameSeries }>(key);
    const got = had ?? await watchPart(i * part, i === parts - 1 ? null : (i + 1) * part);
    if (!had) o.pieces?.put(key, got);
    for (const x of got.seen.active) seen.active.push(x);
    for (const x of got.seen.camera) seen.camera.push(x);
    for (const x of got.seen.looks) seen.looks.push(x);
    track.join(got.frames);
    o.onProgress?.((i + 1) / parts);
  }
  if (!seen.active.length) throw new MediaError('No picture could be read from this file.', { hint: 'It may be damaged.' });
  return { vision: { durationSec: v.durationSec, cols: sight.cols, rows: sight.rows, perSecond: Sight.rate / 2, ...seen, looksPerSecond: sight.looksPerSecond }, picture: { durationSec: track.diff.length / fps, fps, ...track.result(0.5) } };

  async function watchPart(from: number, to: number | null): Promise<{ seen: Seen; frames: FrameSeries }> {
    const info = v as VideoInfo, whole = o.only !== 'vision', eyes = new Sight(info, from * Sight.rate), shots = new Track(small.width, small.height, fps);
    // Numbers of the first and the last picture of this part, on both clocks. The first ones before it are only for comparing.
    const a = Math.round(from * fps), warm = Math.min(WARM, a), end = to ?? info.durationSec, tinies = Math.round(end * fps) - a + warm, wides = Math.ceil(end * Sight.rate - 0.02) - from * Sight.rate + (from ? 1 : 0);
    // The last picture lasts as long as the others, which ffmpeg forgets when it starts in the middle of a file. How many there are is known.
    const count = (n: number) => (from || to !== null ? ['-frames:v', String(n)] : []), hold = from && to === null ? 'tpad=stop_mode=clone:stop_duration=1,' : '';
    const zero = from ? `setpts=PTS-${info.startSec.toFixed(6)}/TB-2000` : 'setpts=PTS-STARTPTS-2000', at = (sec: number) => (from ? sec.toFixed(6) : '0');
    const wide = `${hold}fps=${Sight.rate}:round=up:start_time=${at(from - 1 / Sight.rate)},${area(info, { width: sight.width, height: sight.height })}`, tiny = `${hold}fps=${rate.num}/${rate.den}:round=up:start_time=${at((a - warm) / fps)},${area(info, small)}`;
    const args = ['-hide_banner', '-nostats', '-loglevel', 'error', '-nostdin', '-threads', process.env.CUT_THREADS ?? '0', ...(from ? ['-copyts', '-ss', (info.startSec - p.containerStartSec + from - 1).toFixed(6)] : []), '-i', file,
      '-filter_complex', whole ? `[0:${p.videoIndex}]settb=AVTB,${zero},split=2[a][b];[a]${wide}[wide];[b]${tiny}[tiny]` : `[0:${p.videoIndex}]settb=AVTB,${zero},${wide}[wide]`,
      '-map', '[wide]', ...count(wides), '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1', ...(whole ? ['-map', '[tiny]', ...count(tinies), '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:3'] : [])];
    const child = spawn(tools.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe', whole ? 'pipe' : 'ignore'] }), done = waitFor(child, o.signal);
    done.catch(() => undefined);
    let stderr = '';
    child.stderr!.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-8192); });
    let n = 0;
    await Promise.all([
      frames(child.stdout as Readable, sight.width * sight.height * 3, (rgb, i) => {
        if (from && !i) { eyes.warm(rgb); return rgb; }
        eyes.add(rgb);
        if (++n % 50 === 0) o.onProgress?.(Math.min(1, (from + n / Sight.rate) / info.durationSec));
        return rgb;
      }),
      whole ? frames(child.stdio[3] as Readable, small.width * small.height * 3, (rgb) => shots.add(rgb)) : null,
    ]);
    const { code, signal } = await done;
    if (o.signal?.aborted) throw abortError();
    if (code !== 0 && !n) throw explain(stderr, [file], signal);
    if (to === null) eyes.end();
    return { seen: eyes.seen, frames: shots.series(warm) };
  }
}
const area = (v: VideoInfo, size: { width: number; height: number }): string => toSdr(v, size, 'rgb24', 'fast').replace('flags=bilinear', 'flags=area');
/** Cuts a stream of raw pictures into whole ones. `take` gets each of them and hands back a buffer for the next. */
async function frames(from: Readable, size: number, take: (rgb: Buffer, i: number) => Buffer): Promise<void> {
  let part: Buffer = Buffer.alloc(size), filled = 0, i = 0;
  for await (const chunk of from as AsyncIterable<Buffer>) for (let at = 0; at < chunk.length;) {
    const n = Math.min(size - filled, chunk.length - at);
    chunk.copy(part, filled, at, at + n);
    filled += n; at += n;
    if (filled === size) { part = take(part, i++); filled = 0; }
  }
}
