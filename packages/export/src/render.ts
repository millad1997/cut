import { copyFile, mkdir, open, readdir, rename, rm, stat, statfs, utimes, writeFile } from 'node:fs/promises';
import { cpus } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { collectDeps, fpsNumber, getSequence, type Project, type RenderSettings } from '@cut/core';
import { abortError, ffmpeg, ffmpegHas, ffprobe, MediaError, TEST_MARK } from '@cut/media';
import { chooseFormat, clock, workerCount, type Format } from './formats.ts';
import { slim } from './engine.ts';
import { contentHash, planRender, seeThrough, type Chunk, type RenderPlan } from './plan.ts';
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
  const { projectDir, settings } = o, project = settings.alpha ? seeThrough(o.project, o.sequenceId) : o.project;
  const plan = await planRender({ ...o, project }, format);
  // Whatever is made from generated test recordings stays recognisable as that, also when somebody adds the finished file to another project.
  const test = [...collectDeps(project, o.sequenceId).assets].some((id) => project.assets[id]?.testAsset);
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

  const { chunks: _chunks, ...shared } = plan;
  const draw = async (list: Chunk[]) => {
    const workers = Math.min(workerCount(), list.length), started = performance.now(), recent: [number, number][] = [];
    warnings.push(...await renderChunks(list, {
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
  };
  if (todo.length) await draw(todo);
  if (o.signal?.aborted) throw abortError();
  tell('Putting it together', plan.frames);

  const tmp = join(dirname(o.outFile), `.${basename(o.outFile, extname(o.outFile))}.part-${process.pid}${extname(o.outFile)}`);
  try {
    const put = () => (pictures ? collectPictures(plan, outFor, tmp) : assemble(plan, format, plan.chunks.map(outFor), mix?.file ?? null, tmp, settings, test, o.signal));
    try { await put(); } catch (e) {
      // A power cut can leave a part of an earlier render incomplete. Such parts are drawn again; anything else is a real problem.
      const broken: Chunk[] = [];
      if (!o.signal?.aborted && !pictures) for (const c of plan.chunks) if (!todo.includes(c) && await packets(outFor(c)) !== c.to - c.from) broken.push(c);
      if (!broken.length) throw e;
      for (const c of broken) await rm(outFor(c), { force: true });
      todo.push(...broken);
      ready = broken.reduce((n, c) => n - (c.to - c.from), plan.frames);
      await draw(broken);
      await put();
    }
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
    contentHash: contentHash(o.project, o.sequenceId), warnings: [...new Set(warnings)], chunks: { total: plan.chunks.length, reused: plan.chunks.length - todo.length },
  };
}

async function isFinished(path: string, c: Chunk, pictures: boolean): Promise<boolean> {
  if (!pictures) return stat(path).then((s) => s.size > 0, () => false);
  const have = new Set(await readdir(path).catch(() => [] as string[]));
  for (let n = c.from; n < c.to; n++) if (!have.has(pictureName(n)) || !(await isWholePng(join(path, pictureName(n))))) return false;
  return true;
}
/** Every PNG ends with the same marker, so one that was cut off can be told without decoding it. */
async function isWholePng(file: string): Promise<boolean> {
  const f = await open(file, 'r');
  try { const { size } = await f.stat(), end = Buffer.alloc(8); return size > 8 && (await f.read(end, 0, 8, size - 8)).bytesRead === 8 && end.toString('latin1', 0, 4) === 'IEND'; } finally { await f.close(); }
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
async function assemble(plan: RenderPlan, format: Format, files: string[], mix: string | null, out: string, settings: RenderSettings, test: boolean, signal?: AbortSignal): Promise<void> {
  const list = `${out}.txt`, palette = `${out}.palette.png`, { timescale, ticks } = clock(plan.fps), sec = (frames: number) => (frames * plan.fps.den) / plan.fps.num;
  await writeFile(list, `ffconcat version 1.0\n${plan.chunks.map((c, i) => `${listLine(files[i])}\nduration ${sec(c.to - c.from).toFixed(9)}`).join('\n')}\n`);
  const input = ['-f', 'concat', '-safe', '0', '-i', list];
  try {
    if (format.container === 'gif') {
      // A GIF may leave out pictures that repeat, so its parts are counted instead of the result.
      if ((await Promise.all(files.map(packets))).some((n, i) => n !== plan.chunks[i].to - plan.chunks[i].from)) throw new MediaError('A part of this GIF is incomplete.', { hint: 'Export it again.' });
      const colours = settings.quality === 'draft' ? 128 : 256, dither = settings.quality === 'draft' ? 'bayer:bayer_scale=4' : 'sierra2_4a', timed = `settb=1/${timescale},setpts=N*${ticks}`;
      // In two passes: choosing the colours and using them at once would keep every picture in memory until the last one has been seen.
      await ffmpeg([...input, '-an', '-vf', `${timed},palettegen=max_colors=${colours}:stats_mode=diff:reserve_transparent=${settings.alpha ? 1 : 0}`, '-frames:v', '1', '-update', '1', '-f', 'image2', palette], { signal });
      await ffmpeg([...input, '-i', palette, '-an', '-filter_complex', `[0:v]${timed}[v];[v][1:v]paletteuse=dither=${dither}:diff_mode=rectangle${settings.alpha ? ':alpha_threshold=128' : ''}`, '-loop', '0', '-f', 'gif', out], { signal });
      return;
    }
    // The concat reader adds up chunk lengths in microseconds; writing times from frame numbers keeps every frame exact.
    const times = format.container === 'webm' ? `setts=ts=round(N*${1000 * plan.fps.den}/${plan.fps.num})`
      : format.reorders ? `setts=pts=round(PTS/${ticks})*${ticks}:dts=round(DTS/${ticks})*${ticks}` : `setts=ts=N*${ticks}`;
    const length = sec(plan.frames).toFixed(6);
    const sound = mix && format.audio ? ['-i', mix, '-map', '0:v:0', '-map', '1:a:0', '-af', `apad=whole_dur=${length},atrim=end=${length}`, ...format.audio] : ['-map', '0:v:0', '-an'];
    const muxer = { mp4: ['-movflags', '+faststart', '-video_track_timescale', String(timescale), '-f', 'mp4'], mov: ['-movflags', '+faststart', '-video_track_timescale', String(timescale), '-f', 'mov'], webm: [...(settings.alpha ? ['-metadata:s:v:0', 'alpha_mode=1'] : []), '-f', 'webm'] }[format.container as 'mp4' | 'mov' | 'webm'];
    await ffmpeg([...input, ...sound, '-c:v', 'copy', '-bsf:v', times, '-map_metadata', '-1', ...(test ? ['-metadata', `comment=${TEST_MARK}`] : []), ...muxer, out], { signal });
    await verifyJoin(out, plan);
  } finally { for (const f of [list, palette]) await rm(f, { force: true }); }
}

/** Counts packets and checks that they are evenly spaced. A damaged cache file must never become a delivered video. */
async function verifyJoin(file: string, plan: RenderPlan): Promise<void> {
  const { stdout } = await ffprobe(['-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]);
  const times = stdout.split('\n').filter(Boolean).map((l) => Number(l.split(',')[0])).sort((a, b) => a - b), step = plan.fps.den / plan.fps.num;
  const uneven = times.findIndex((t, i) => Math.abs(t - times[0] - i * step) > 0.0021);
  if (times.length === plan.frames && uneven < 0) return;
  throw new MediaError(times.length !== plan.frames ? `The finished file has ${times.length} frames instead of ${plan.frames}.` : `The finished file has an uneven frame at ${uneven}.`, { hint: 'Render again. If that does not help, choose another size or frame rate.' });
}
/** Pictures in one part of the video; 0 when it cannot be read. */
async function packets(file: string): Promise<number> {
  return ffprobe(['-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file]).then((r) => parseInt(r.stdout, 10) || 0, () => 0);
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
