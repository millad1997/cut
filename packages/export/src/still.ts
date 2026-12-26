import { createCanvas } from '@napi-rs/canvas';
import { collectDeps, getSequence, type Project } from '@cut/core';
import { MediaError } from '@cut/media';
import { renderFrame, type Ctx2D, type RenderOptions as DrawOptions } from '@cut/renderer';
import { registerFonts } from '@cut/renderer/node.ts';
import { FrameHost } from './host.ts';
import { decodeScales, sourceHashes, type SourceFile } from './plan.ts';

export interface StillOptions {
  project: Project; projectDir: string; sequenceId: string; frame: number;
  /** Output width; default is the sequence's own. */
  width?: number;
  format: 'png' | 'jpeg';
  /** 0–100 for JPEG. */
  quality?: number;
  captions?: DrawOptions['captions'];
  transparent?: boolean;
  /** Read the light working copies instead of the originals: quicker, slightly softer. */
  fast?: boolean;
}

/** Draws single frames of one sequence. Keep it open for several frames; close it when done. */
export class StillRenderer {
  readonly #o: Omit<StillOptions, 'frame' | 'format' | 'quality'>;
  readonly #width: number; readonly #height: number; readonly #scale: number;
  #host: Promise<FrameHost> | null = null;
  readonly warnings = new Set<string>();
  constructor(o: Omit<StillOptions, 'frame' | 'format' | 'quality'>) {
    const seq = getSequence(o.project, o.sequenceId);
    this.#o = o;
    this.#width = Math.max(1, Math.round(Math.min(o.width ?? seq.width, 8192)));
    this.#scale = this.#width / seq.width;
    this.#height = Math.max(1, Math.round(seq.height * this.#scale));
    registerFonts();
  }
  async #open(): Promise<FrameHost> {
    const { project: p, projectDir, sequenceId, fast } = this.#o, scales = decodeScales(p, sequenceId, this.#scale), sources: Record<string, SourceFile> = {};
    for (const [id, f] of Object.entries(await sourceHashes(p, projectDir, collectDeps(p, sequenceId).assets, fast ?? false, true))) {
      const v = p.assets[id].video, k = scales[id] ?? 1;
      sources[id] = { path: f.path, width: v ? Math.max(2, Math.round(v.width * k)) : 0, height: v ? Math.max(2, Math.round(v.height * k)) : 0 };
    }
    return new FrameHost({ project: p, projectDir, sources, quality: fast ? 'fast' : 'good', threads: 0 });
  }
  async draw(frame: number, format: 'png' | 'jpeg', quality = 90): Promise<Buffer> {
    const { project, sequenceId, captions = 'burned', transparent = false } = this.#o, seq = getSequence(project, sequenceId);
    const f = Math.min(seq.duration - 1, Math.max(0, Math.floor(frame)));
    const host = await (this.#host ??= this.#open());
    await host.prepare(sequenceId, f);
    const canvas = createCanvas(this.#width, this.#height);
    const report = renderFrame(canvas.getContext('2d') as unknown as Ctx2D, project, sequenceId, f, host, { scale: this.#scale, captions, transparent });
    for (const w of [...report.warnings, ...host.warnings]) this.warnings.add(w);
    if (report.missing.length) throw new MediaError(`Frame ${f} could not be drawn completely because ${report.missing.length} picture${report.missing.length === 1 ? ' is' : 's are'} missing.`);
    return format === 'png' ? canvas.encode('png') : canvas.encode('jpeg', quality);
  }
  async close(): Promise<void> { (await this.#host?.catch(() => null))?.close(); this.#host = null; }
}

export async function renderStill(o: StillOptions): Promise<Buffer> {
  const r = new StillRenderer(o);
  try { return await r.draw(o.frame, o.format, o.quality); } finally { await r.close(); }
}
