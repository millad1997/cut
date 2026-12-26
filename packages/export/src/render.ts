import { copyFile, mkdir, readdir, rename, rm, stat, statfs, unlink, utimes, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { fpsNumber, getSequence, type Project, type RenderSettings } from '@cut/core';
import { abortError, ffmpeg, ffmpegHas, ffprobe, MediaError } from '@cut/media';
import { chooseFormat, clock, workerCount, type Format } from './formats.ts';
import { contentHash, planRender, type Chunk, type RenderPlan } from './plan.ts';
import { EncoderError, renderChunks } from './pool.ts';
import { cachedMix } from './sound.ts';
import { pictureName } from './worker.ts';

export interface RenderProgress {
  /** Frames that are finished on disk, out of `total`. Reused frames count as finished. */
  frame: number; total: number;
  /** A sentence fragment for the user, for example "Drawing frames". */
  stage: string;
  /** Frames drawn per second right now; 0 until the first one is done. */
  fps: number;
}
export interface RenderOptions {
  project: Project; projectDir: string; sequenceId: string; settings: RenderSettings;
  /** Finished file. For a PNG sequence this is a folder. An existing file is replaced only once the new one is complete. */
  outFile: string;
  signal?: AbortSignal;
  onProgress?(p: RenderProgress): void;
}
export interface RenderResult {
  file: string; bytes: number; width: number; height: number; durationSec: number; fps: number; frames: number;
  encoder: string; hasAudio: boolean; loudness?: { lufs: number; truePeak: number };
  contentHash: string; warnings: string[];
  chunks: { total: number; reused: number };
}

const CACHE_BYTES = 8e9;

export async function renderSequence(o: RenderOptions): Promise<RenderResult> {
  if (o.signal?.aborted) throw abortError();
  const { fps } = getSequence(o.project, o.sequenceId), format = await chooseFormat(o.settings, fps);
  const spare = format.encoder === 'h264_videotoolbox' && o.settings.encoder === 'auto' && (await ffmpegHas('encoders')).has('libx264') ? await chooseFormat({ ...o.settings, encoder: 'software' }, fps) : null;
  return renderWith(o, format, spare);
}

/** Renders with `format`. If its encoder gives up partway (a Mac allows only so many hardware sessions), starts over with `spare`. */
export async function renderWith(o: RenderOptions, format: Format, spare: Format | null): Promise<RenderResult> {
  try { return await render(o, format); } catch (e) {
    if (!spare || !(e instanceof EncoderError)) throw e;
    const r = await render(o, spare);
    return { ...r, warnings: [...r.warnings, `The ${format.encoder} encoder stopped working, so CUT used ${spare.encoder} instead. (${e.message})`] };
  }
}

async function render(o: RenderOptions, format: Format): Promise<RenderResult> {
  const { project, projectDir, settings } = o;
  const plan = await planRender(o, format);
  const warnings: string[] = [];
  const tell = (stage: string, frame: number, fps = 0) => o.onProgress?.({ frame, total: plan.frames, stage, fps });

  const cache = join(projectDir, 'cache', 'chunks');
  await mkdir(cache, { recursive: true });
  await mkdir(dirname(o.outFile), { recursive: true });
  await checkSpace(projectDir, plan, format);

  // Sound first: it is quick, and a missing recording should be reported before minutes of drawing.
  const mix = format.audio ? await cachedMix({ project, projectDir, sequenceId: o.sequenceId, music: settings.music, range: settings.range, signal: o.signal, onProgress: () => tell('Mixing the sound', 0) }) : null;
  if (mix) warnings.push(...mix.warnings);

  // Picture sequences are chunked too, but resume by looking at which pictures are already there.
  const pictures = format.chunkExt === null;
  const outFor = (c: Chunk) => join(cache, pictures ? `${c.key}-png` : `${c.key}.${format.chunkExt}`);
  const todo: Chunk[] = [];
  let ready = 0;
  for (const c of plan.chunks) {
    if (await isFinished(outFor(c), c, pictures)) { ready += c.to - c.from; await touch(outFor(c)); } else todo.push(c);
  }
  tell(todo.length ? 'Drawing frames' : 'Putting it together', ready);

  const workers = Math.min(workerCount(), todo.length), started = performance.now(), recent: [number, number][] = [];
  const { chunks: _chunks, ...shared } = plan;
  if (todo.length) {
    warnings.push(...await renderChunks(todo, {
      init: { type: 'init', project: slim(project), projectDir, plan: shared, format, threads: Math.max(1, Math.floor(cpus().length / workers)), quality: settings.quality === 'draft' ? 'fast' : 'good' },
      workers, signal: o.signal, outFor,
      onFrames: (done) => {
        const now = performance.now();
        recent.push([now, done]);
        while (recent.length > 2 && now - recent[0][0] > 5000) recent.shift();
        const [t0, d0] = now - started < 5000 ? [started, 0] : recent[0];
        tell('Drawing frames', Math.min(plan.frames, ready + done), now > t0 ? ((done - d0) * 1000) / (now - t0) : 0);
      },
    }));
  }
  if (o.signal?.aborted) throw abortError();
  tell('Putting it together', plan.frames);

  const tmp = join(dirname(o.outFile), `.${basename(o.outFile, extname(o.outFile))}.part-${process.pid}${extname(o.outFile)}`);
  try {
    if (pictures) await collectPictures(plan, outFor, tmp);
    else await assemble(plan, format, plan.chunks.map(outFor), mix?.file ?? null, tmp, settings, o.signal);
    if (pictures) await rm(o.outFile, { recursive: true, force: true });
    await rename(tmp, o.outFile);
  } catch (e) {
    await rm(tmp, { recursive: true, force: true });
    throw e;
  }
  await pruneCache(projectDir, new Set(plan.chunks.map((c) => basename(outFor(c)))));
  return {
    file: o.outFile, bytes: await sizeOf(o.outFile), width: plan.width, height: plan.height, frames: plan.frames, fps: fpsNumber(plan.fps), durationSec: (plan.frames * plan.fps.den) / plan.fps.num,
    encoder: format.encoder, hasAudio: mix !== null, ...(mix && mix.lufs > -69 && { loudness: { lufs: mix.lufs, truePeak: mix.truePeak } }),
    contentHash: contentHash(project, o.sequenceId), warnings: [...new Set(warnings)], chunks: { total: plan.chunks.length, reused: plan.chunks.length - todo.length },
  };
}

/** Workers draw pictures; the parts of a project they never read can be large. */
function slim(p: Project): Project { return { ...p, transcripts: {}, evidence: {}, ideas: [], cuts: [], comments: [], sites: [] }; }

async function isFinished(path: string, c: Chunk, pictures: boolean): Promise<boolean> {
  if (!pictures) return stat(path).then((s) => s.size > 0, () => false);
  const have = new Set(await readdir(path).catch(() => [] as string[]));
  for (let n = c.from; n < c.to; n++) if (!have.has(pictureName(n))) return false;
  return true;
}
const touch = async (f: string) => { const now = new Date(); await utimes(f, now, now).catch(() => undefined); };
async function sizeOf(path: string): Promise<number> {
  const s = await stat(path);
  if (!s.isDirectory()) return s.size;
  let total = 0;
  for (const n of await readdir(path)) total += (await stat(join(path, n))).size;
  return total;
}

async function checkSpace(dir: string, plan: RenderPlan, format: Format): Promise<void> {
  const s = await statfs(dir).catch(() => null);
  if (!s) return;
  const free = s.bavail * s.bsize, perPixel = { mp4: 0.05, webm: 0.04, gif: 1.2, png: 1.2, mov: 0.8 }[format.container];
  const need = plan.width * plan.height * plan.frames * perPixel * 2 + 2e8;
  if (free < need) throw new MediaError(`There is not enough free space on this disk: about ${gb(need)} are needed and ${gb(free)} are free.`, { hint: 'Free some space or choose a smaller size.' });
}
const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.ceil(n / 1e6)} MB`);

async function collectPictures(plan: RenderPlan, outFor: (c: Chunk) => string, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  for (const c of plan.chunks) for (let n = c.from; n < c.to; n++) await copyFile(join(outFor(c), pictureName(n)), join(dir, pictureName(n)));
}

const listLine = (f: string) => `file '${f.replace(/'/g, "'\\''")}'`;

/** Joins finished chunks without re-encoding the picture, and adds the sound. */
async function assemble(plan: RenderPlan, format: Format, files: string[], mix: string | null, out: string, settings: RenderSettings, signal?: AbortSignal): Promise<void> {
  const list = `${out}.txt`, { timescale, ticks } = clock(plan.fps), sec = (frames: number) => (frames * plan.fps.den) / plan.fps.num;
  await writeFile(list, `ffconcat version 1.0\n${plan.chunks.map((c, i) => `${listLine(files[i])}\nduration ${sec(c.to - c.from).toFixed(9)}`).join('\n')}\n`);
  const input = ['-f', 'concat', '-safe', '0', '-i', list];
  try {
    if (format.container === 'gif') {
      const colours = settings.quality === 'draft' ? 128 : 256, dither = settings.quality === 'draft' ? 'bayer:bayer_scale=4' : 'sierra2_4a';
      await ffmpeg([...input, '-an', '-filter_complex', `[0:v]settb=1/${timescale},setpts=N*${ticks},split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=diff${settings.alpha ? ':reserve_transparent=1' : ':reserve_transparent=0'}[p];[b][p]paletteuse=dither=${dither}:diff_mode=rectangle${settings.alpha ? ':alpha_threshold=128' : ''}`, '-loop', '0', '-f', 'gif', out], { signal });
      return;
    }
    // The concat reader adds up chunk lengths in microseconds; writing times from frame numbers keeps every frame exact.
    const times = format.container === 'webm' ? `setts=ts=round(N*${1000 * plan.fps.den}/${plan.fps.num})`
      : format.reorders ? `setts=pts=round(PTS/${ticks})*${ticks}:dts=round(DTS/${ticks})*${ticks}` : `setts=ts=N*${ticks}`;
    const length = sec(plan.frames).toFixed(6);
    const sound = mix && format.audio ? ['-i', mix, '-map', '0:v:0', '-map', '1:a:0', '-af', `apad=whole_dur=${length},atrim=end=${length}`, ...format.audio] : ['-map', '0:v:0', '-an'];
    const muxer = { mp4: ['-movflags', '+faststart', '-video_track_timescale', String(timescale), '-f', 'mp4'], mov: ['-movflags', '+faststart', '-video_track_timescale', String(timescale), '-f', 'mov'], webm: [...(settings.alpha ? ['-metadata:s:v:0', 'alpha_mode=1'] : []), '-f', 'webm'] }[format.container as 'mp4' | 'mov' | 'webm'];
    await ffmpeg([...input, ...sound, '-c:v', 'copy', '-bsf:v', times, '-map_metadata', '-1', ...muxer, out], { signal });
    await verifyJoin(out, plan);
  } finally { await unlink(list).catch(() => undefined); }
}

/** Counts packets and checks that they are evenly spaced. A damaged cache file must never become a delivered video. */
async function verifyJoin(file: string, plan: RenderPlan): Promise<void> {
  const { stdout } = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]);
  const times = stdout.split('\n').filter(Boolean).map((l) => Number(l.split(',')[0])).sort((a, b) => a - b), step = plan.fps.den / plan.fps.num;
  const uneven = times.findIndex((t, i) => Math.abs(t - times[0] - i * step) > 0.0021);
  if (times.length === plan.frames && uneven < 0) return;
  throw new MediaError(times.length !== plan.frames ? `The finished file has ${times.length} frames instead of ${plan.frames}.` : `The finished file has an uneven frame at ${uneven}.`, { hint: 'Clear the render cache for this project, then render again.' });
}

/** Keeps recent chunks and mixes up to a size limit, oldest out first. Everything here can be made again. */
export async function pruneCache(projectDir: string, keep: Set<string> = new Set(), limit = CACHE_BYTES): Promise<void> {
  const entries: { path: string; bytes: number; at: number }[] = [];
  for (const folder of ['chunks', 'mix', 'sound']) {
    const dir = join(projectDir, 'cache', folder);
    for (const n of await readdir(dir).catch(() => [] as string[])) {
      const path = join(dir, n), s = await stat(path).catch(() => null);
      if (!s) continue;
      const pid = Number(/\.part-(\d+)/.exec(n)?.[1]);
      if (pid && Date.now() - s.mtimeMs > 3_600_000) { await rm(path, { force: true }); continue; }
      if (!pid && !keep.has(n)) entries.push({ path, bytes: s.isDirectory() ? await sizeOf(path) : s.size, at: s.mtimeMs });
    }
  }
  let total = entries.reduce((a, e) => a + e.bytes, 0);
  for (const e of entries.sort((a, b) => a.at - b.at)) {
    if (total <= limit) break;
    await rm(e.path, { recursive: true, force: true });
    total -= e.bytes;
  }
}
