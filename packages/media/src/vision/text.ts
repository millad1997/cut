/** Words that can be read in the picture, from a few frames of each shot. English, on this computer. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { ffmpeg } from '../ffmpeg.ts';
import type { Box } from './scan.ts';

export interface SeenText { t: number; text: string; box: Box; confidence: number }
export interface TextTrack { text: SeenText[]; skipped?: string }

export async function readText(file: string, times: number[], size: { width: number; height: number }, o: { signal?: AbortSignal; onProgress?(done: number): void; /** Asked before each picture, with the moments at which nothing could be read. */ skip?(t: number, empty: number[]): boolean } = {}): Promise<TextTrack> {
  const { signal } = o, out: SeenText[] = [], empty: number[] = [];
  if (!times.length) return { text: out };
  let worker: import('tesseract.js').Worker | null = null;
  const stop = () => { void worker?.terminate(); };
  try {
    const { createWorker, PSM } = await import('tesseract.js');
    const langPath = join(dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
    worker = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: () => undefined });
    signal?.addEventListener('abort', stop, { once: true });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '150' });
    const w = 1280 * Math.min(1, size.width / size.height);
    for (const [i, t] of times.entries()) {
      signal?.throwIfAborted();
      if (o.skip?.(t, empty)) { o.onProgress?.((i + 1) / times.length); continue; }
      const before = out.length, png = await ffmpeg(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `scale=${Math.round(w)}:-2,format=gray`, '-f', 'image2pipe', '-c:v', 'png', 'pipe:1'], { signal, capture: 'stdout' });
      if (!png.length) continue;
      const { data } = await worker.recognize(png, {}, { blocks: true }), W = png.readUInt32BE(16), H = png.readUInt32BE(20);
      for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) {
        // Textures and edges read as stray letters: only confident lines that look like words are kept.
        const words = l.words.filter((x) => x.confidence >= 72 && /[\p{L}\p{N}]{2,}/u.test(x.text)), text = words.map((x) => x.text).join(' ').trim();
        if (!words.some((x) => /[\p{L}]{3,}|\d{2,}/u.test(x.text)) || text.length < 3) continue;
        const { x0, y0, x1, y1 } = l.bbox;
        out.push({ t, text, box: [x0 / W, y0 / H, (x1 - x0) / W, (y1 - y0) / H], confidence: Math.round(words.reduce((s, x) => s + x.confidence, 0) / words.length) / 100 });
      }
      if (out.length === before) empty.push(t);
      o.onProgress?.((i + 1) / times.length);
    }
    return { text: out };
  } catch (e) {
    if (signal?.aborted) throw signal.reason ?? e;
    return { text: out, skipped: `Text in the picture could not be read here. (${e instanceof Error ? e.message.split('\n')[0] : String(e)})` };
  } finally { signal?.removeEventListener('abort', stop); await worker?.terminate().catch(() => undefined); }
}
