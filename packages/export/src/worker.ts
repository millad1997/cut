/** Render worker: draws chunks of one sequence and encodes each to its own file. Runs in a child process so a crash in a native library costs one chunk, not the server. */
import { spawn } from 'node:child_process';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, type Canvas } from '@napi-rs/canvas';
import type { Project } from '@cut/core';
import { explain, MediaError, tools, waitFor } from '@cut/media';
import { renderFrame, type Ctx2D } from '@cut/renderer';
import { registerFonts } from '@cut/renderer/node.ts';
import type { Format } from './formats.ts';
import { clock } from './formats.ts';
import { FrameHost } from './host.ts';
import { sequenceFrame, type Chunk, type RenderPlan } from './plan.ts';

export interface WorkerInit { type: 'init'; project: Project; projectDir: string; plan: Omit<RenderPlan, 'chunks'>; format: Format; threads: number; quality: 'fast' | 'good' }
export type ToWorker = WorkerInit | { type: 'chunk'; chunk: Chunk; /** Final path of the chunk file, or the folder for picture sequences. */ out: string };
export type FromWorker =
  | { type: 'ready'; warnings: string[] }
  | { type: 'frame'; chunk: number; done: number }
  | { type: 'chunk'; chunk: number; warnings: string[] }
  | { type: 'error'; chunk: number | null; message: string; hint?: string; detail?: string; /** The encoder itself refused, as opposed to a problem with the project. */ encoder?: boolean };

const send = (m: FromWorker) => { if (process.connected) process.send!(m); };

export const pictureName = (n: number): string => `frame_${String(n + 1).padStart(6, '0')}.png`;

class Job {
  readonly #o: WorkerInit;
  readonly #host: FrameHost;
  readonly #canvas: Canvas;
  readonly #warnings = new Set<string>();
  constructor(o: WorkerInit) {
    this.#o = o;
    this.#host = new FrameHost({ project: o.project, projectDir: o.projectDir, sources: o.plan.sources, quality: o.quality });
    this.#canvas = createCanvas(o.plan.width, o.plan.height);
  }

  /** Draws output frame `n` and returns the canvas. */
  async #draw(n: number): Promise<Canvas> {
    const { plan, project } = this.#o, f = sequenceFrame(plan, n);
    await this.#host.prepare(plan.sequenceId, Math.floor(f));
    const ctx = this.#canvas.getContext('2d');
    ctx.reset();
    const report = renderFrame(ctx as unknown as Ctx2D, project, plan.sequenceId, f, this.#host, { scale: plan.width / project.sequences[plan.sequenceId].width, captions: plan.captions, transparent: plan.transparent });
    for (const w of [...report.warnings, ...this.#host.warnings.splice(0)]) this.#warnings.add(w);
    if (report.missing.length) throw new MediaError(`Frame ${Math.floor(f)} could not be drawn completely: ${report.missing.map((m) => ('assetId' in m ? project.assets[m.assetId]?.name ?? m.assetId : project.captures[m.captureId]?.name ?? m.captureId)).join(', ')} is not available.`);
    return this.#canvas;
  }

  async chunk(c: Chunk, out: string): Promise<string[]> {
    this.#warnings.clear();
    await (this.#o.format.chunkExt ? this.#encode(c, out) : this.#pictures(c, out));
    return [...this.#warnings];
  }

  async #encode(c: Chunk, out: string): Promise<void> {
    const { plan, format, threads } = this.#o;
    const tmp = `${out.slice(0, -format.chunkExt!.length - 1)}.part-${process.pid}.${format.chunkExt}`;
    const args = [
      '-hide_banner', '-nostats', '-loglevel', 'error', '-y',
      '-f', 'rawvideo', '-pix_fmt', format.pixelFormat, '-s', `${plan.width}x${plan.height}`, '-framerate', `${plan.fps.num}/${plan.fps.den}`, '-i', 'pipe:0',
      '-an', ...format.chunkArgs, '-threads', String(threads), ...(['mp4', 'mov'].includes(format.chunkExt!) ? ['-video_track_timescale', String(clock(plan.fps).timescale)] : []), tmp,
    ];
    const enc = spawn(tools.ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    const done = waitFor(enc);
    done.catch(() => undefined);
    let stderr = '';
    enc.stderr.setEncoding('utf8').on('data', (s: string) => { stderr = (stderr + s).slice(-16384); });
    // A dead encoder shows up as its exit status below; the broken pipe itself says nothing useful.
    enc.stdin.on('error', () => undefined);
    try {
      for (let n = c.from; n < c.to; n++) {
        const canvas = await this.#draw(n);
        const px = canvas.getContext('2d').getImageData(0, 0, plan.width, plan.height).data;
        if (enc.exitCode !== null || enc.stdin.destroyed) break;
        if (!enc.stdin.write(Buffer.from(px.buffer, px.byteOffset, px.byteLength))) await new Promise<void>((r) => { enc.stdin.once('drain', r); enc.stdin.once('close', r); });
        send({ type: 'frame', chunk: c.index, done: n - c.from + 1 });
      }
      enc.stdin.end();
      const { code, signal } = await done;
      if (code !== 0) throw Object.assign(explain(stderr, args, signal), { encoder: true });
      await rename(tmp, out);
    } catch (e) {
      enc.kill('SIGKILL');
      await rm(tmp, { force: true });
      throw e;
    }
  }

  async #pictures(c: Chunk, dir: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    for (let n = c.from; n < c.to; n++) {
      const canvas = await this.#draw(n);
      await writeFile(join(dir, `.part-${process.pid}`), await canvas.encode('png'));
      await rename(join(dir, `.part-${process.pid}`), join(dir, pictureName(n)));
      send({ type: 'frame', chunk: c.index, done: n - c.from + 1 });
    }
  }
}

let job: Job | null = null;
let running: Promise<void> = Promise.resolve();
async function handle(m: ToWorker): Promise<void> {
  const chunk = m.type === 'chunk' ? m.chunk.index : null;
  try {
    if (m.type === 'init') {
      const fonts = registerFonts();
      job = new Job(m);
      send({ type: 'ready', warnings: fonts.failed.length ? [`These fonts could not be loaded: ${fonts.failed.join(', ')}.`] : [] });
    } else {
      const warnings = await job!.chunk(m.chunk, m.out);
      send({ type: 'chunk', chunk: m.chunk.index, warnings });
    }
  } catch (e) {
    const err = e as Error & { hint?: string; detail?: string; encoder?: boolean };
    send({ type: 'error', chunk, message: err.message, hint: err.hint, detail: err.detail ?? err.stack, encoder: err.encoder });
  }
}
process.on('message', (m: ToWorker) => { running = running.then(() => handle(m)); });
// The parent has gone (closed, crashed or killed): nothing is left to render for.
process.on('disconnect', () => process.exit(0));
