import { readFile } from 'node:fs/promises';
import { createCanvas, ImageData, loadImage, type Canvas } from '@napi-rs/canvas';
import type { Project } from '@cut/core';
import { inProject, MediaError, openFrameReader, type FrameReader } from '@cut/media';
import { collectRequests, requestKey, type FrameRequest, type RenderHost, type Surface } from '@cut/renderer';
import type { SourceFile } from './plan.ts';

interface Still { canvas: Canvas; pixels: number }
interface Shot { canvas: Canvas; t0: number; t1: number }
/** One open video. Two clips of the same file at different times get a cursor each, so they never fight over one decoder. */
interface Cursor { assetId: string; reader: FrameReader; shots: Shot[]; used: number }

/** Decoded pictures kept per process: about 240 MB of stills. */
const STILL_PIXELS = 60e6;
const MAX_CURSORS = 6;
/** A cursor within this many seconds of the wanted time is reused rather than opening another. */
const NEAR = 1.5;

/** Loads the pictures the renderer asks for, with bounded memory. Call `prepare(frame)` before `renderFrame`. */
export class FrameHost implements RenderHost {
  readonly warnings: string[] = [];
  readonly #p: Project;
  readonly #dir: string;
  readonly #sources: Record<string, SourceFile>;
  readonly #quality: 'fast' | 'good';
  readonly #threads: number;
  #stills = new Map<string, Still>();
  #stillPixels = 0;
  #cursors: Cursor[] = [];
  #now = new Map<string, Canvas>();
  #tick = 0;
  /** Files played backwards somewhere; their readers keep more frames. */
  readonly #backwards: Set<string>;

  constructor(o: { project: Project; projectDir: string; sources: Record<string, SourceFile>; quality?: 'fast' | 'good'; /** Decoder threads per open file; 0 = as many as useful. */ threads?: number }) {
    this.#p = o.project; this.#dir = o.projectDir; this.#sources = o.sources; this.#quality = o.quality ?? 'good'; this.#threads = o.threads ?? 2;
    this.#backwards = new Set(Object.values(o.project.sequences).flatMap((s) => s.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'video' && c.timeMap?.some((k, i, all) => i > 0 && k.s < all[i - 1].s) ? [c.assetId] : [])))));
  }

  createCanvas(w: number, h: number): Surface { return createCanvas(w, h) as unknown as Surface; }
  image(r: FrameRequest): CanvasImageSource | null { return (this.#now.get(requestKey(r)) ?? null) as unknown as CanvasImageSource | null; }

  /** Loads everything `frame` (a whole sequence frame) needs. */
  async prepare(sequenceId: string, frame: number): Promise<void> {
    this.#tick++;
    const now = new Map<string, Canvas>();
    const requests = collectRequests(this.#p, sequenceId, frame);
    // Requests for one video run in order, so each finds the cursor the previous one left; different files load side by side.
    const groups = new Map<string, FrameRequest[]>();
    for (const r of requests) { const k = r.type === 'video' ? `v:${r.assetId}` : requestKey(r); groups.set(k, [...(groups.get(k) ?? []), r]); }
    await Promise.all([...groups.values()].map(async (g) => {
      for (const r of g.sort((a, b) => (a.type === 'video' && b.type === 'video' ? a.sec - b.sec : 0))) now.set(requestKey(r), r.type === 'video' ? await this.#video(r.assetId, r.sec) : await this.#still(r));
    }));
    this.#now = now;
  }

  close(): void {
    for (const c of this.#cursors) c.reader.close();
    this.#cursors = []; this.#stills.clear(); this.#now.clear(); this.#stillPixels = 0;
  }

  async #video(assetId: string, sec: number): Promise<Canvas> {
    const src = this.#sources[assetId];
    if (!src) throw new MediaError(`“${this.#p.assets[assetId]?.name ?? assetId}” was not prepared for rendering.`);
    for (const c of this.#cursors) {
      const shot = c.assetId === assetId && c.shots.find((s) => sec >= s.t0 - 0.0015 && sec < s.t1 - 0.0015);
      if (shot) { c.used = this.#tick; return shot.canvas; }
    }
    const cursor = this.#cursor(assetId, src, sec);
    const f = await cursor.reader.frameAt(sec);
    for (const w of cursor.reader.warnings.splice(0)) this.warnings.push(`“${this.#p.assets[assetId].name}”: ${w}`);
    // Two surfaces per cursor: the one shown now and the one before it, which another clip may still be showing in this frame.
    const old = cursor.shots.length >= 2 ? cursor.shots.shift()! : null;
    const canvas = old?.canvas ?? createCanvas(f.width, f.height);
    canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(f.data.buffer, f.data.byteOffset, f.data.length), f.width, f.height), 0, 0);
    cursor.shots.push({ canvas, t0: f.t0, t1: f.t1 });
    return canvas;
  }

  #cursor(assetId: string, src: SourceFile, sec: number): Cursor {
    const mine = this.#cursors.filter((c) => c.assetId === assetId);
    // A cursor already used for this frame is busy with another moment of the same file.
    const near = mine.filter((c) => c.used < this.#tick && c.reader.distance(sec) <= NEAR + 1).sort((a, b) => a.reader.distance(sec) - b.reader.distance(sec))[0];
    let c = near ?? mine.find((x) => x.used < this.#tick - 1);
    if (!c) {
      while (this.#cursors.length >= MAX_CURSORS) {
        const oldest = this.#cursors.filter((x) => x.used < this.#tick).sort((a, b) => a.used - b.used)[0];
        if (!oldest) break;
        oldest.reader.close();
        this.#cursors.splice(this.#cursors.indexOf(oldest), 1);
      }
      c = { assetId, reader: openFrameReader(src.path, { width: src.width, height: src.height, quality: this.#quality, threads: this.#threads, keep: this.#backwards.has(assetId) ? 16 : 4 }), shots: [], used: 0 };
      this.#cursors.push(c);
    }
    c.used = this.#tick;
    return c;
  }

  async #still(r: Exclude<FrameRequest, { type: 'video' }>): Promise<Canvas> {
    const key = requestKey(r), hit = this.#stills.get(key);
    if (hit) { this.#stills.delete(key); this.#stills.set(key, hit); return hit.canvas; }
    const file = this.#stillFile(r);
    let img;
    try { img = await loadImage(await readFile(file.path)); } catch (e) {
      const gone = (e as NodeJS.ErrnoException).code === 'ENOENT';
      throw new MediaError(gone ? `${file.what} is missing (${file.path}).` : `${file.what} could not be opened: ${(e as Error).message}`, { hint: file.hint, cause: e });
    }
    const canvas = createCanvas(img.width, img.height);
    canvas.getContext('2d').drawImage(img, 0, 0);
    const pixels = img.width * img.height;
    this.#stills.set(key, { canvas, pixels });
    this.#stillPixels += pixels;
    for (const [k, s] of this.#stills) {
      if (this.#stillPixels <= STILL_PIXELS || k === key) break;
      this.#stills.delete(k);
      this.#stillPixels -= s.pixels;
    }
    return canvas;
  }
  #stillFile(r: Exclude<FrameRequest, { type: 'video' }>): { path: string; what: string; hint: string } {
    if (r.type === 'image') {
      const src = this.#sources[r.assetId];
      if (!src) throw new MediaError(`The picture “${this.#p.assets[r.assetId]?.name ?? r.assetId}” is not in the project.`);
      return { path: src.path, what: `The picture “${this.#p.assets[r.assetId].name}”`, hint: 'Relink the picture or remove the clip.' };
    }
    const c = this.#p.captures[r.captureId];
    const file = r.type === 'capture' ? c?.frames[r.frame]?.file : c?.layers.find((l) => l.id === r.layerId)?.file;
    if (!file) throw new MediaError(`Part of the website shot “${c?.name ?? r.captureId}” is not in the project.`, { hint: 'Film the site again.' });
    return { path: inProject(this.#dir, file), what: `A picture from the website shot “${c.name}”`, hint: 'Film the site again to replace it.' };
  }
}
