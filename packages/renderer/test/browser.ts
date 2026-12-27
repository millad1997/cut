/** Runs the renderer inside headless Chromium with the same project, pictures and font files as the Node host. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { build } from 'esbuild';
import { chromium, type Browser, type Page } from 'playwright';
import type { Project } from '@cut/core';
import { collectRequests, FONTS, renderFrame, requestKey, type Ctx2D } from '../src/index.ts';
import { fontPath } from '../src/node.ts';
import { picture, testHost } from './scene.ts';

export interface Rendered { width: number; height: number; data: Uint8ClampedArray; report: { missing: unknown[]; warnings: string[] } }
const host = testHost();
export function inNode(p: Project, f: number, scale = 1, seq = 'main'): Rendered {
  const s = p.sequences[seq], width = Math.round(s.width * scale), height = Math.round(s.height * scale), c = createCanvas(width, height), x = c.getContext('2d') as unknown as Ctx2D;
  const report = renderFrame(x, p, seq, f, host, { scale });
  return { width, height, data: x.getImageData(0, 0, width, height).data, report };
}

export async function openBrowser(options: { noFilter?: boolean } = {}): Promise<{ render(p: Project, f: number, scale?: number, seq?: string): Promise<Rendered & { ms: number }>; page: Page; close(): Promise<void> }> {
  const bundle = await build({
    stdin: { contents: `export * from './index.ts'`, resolveDir: fileURLToPath(new URL('../src', import.meta.url)), loader: 'ts' },
    bundle: true, format: 'iife', globalName: 'CutRenderer', write: false, platform: 'browser', target: 'safari17',
  });
  const browser: Browser = await chromium.launch();
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const fonts = FONTS.map((f) => ({ family: f.family, weight: String(f.weight), style: f.italic ? 'italic' : 'normal', data: readFileSync(fontPath(f)).toString('base64') }));
  await page.evaluate(async (list) => {
    for (const f of list) {
      const face = new FontFace(f.family, Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0)), { weight: f.weight, style: f.style });
      document.fonts.add(await face.load());
    }
  }, fonts);
  if (options.noFilter) await page.evaluate(() => { delete (CanvasRenderingContext2D.prototype as { filter?: string }).filter; });
  await page.evaluate(() => {
    const w = window as any;
    w.pictures = new Map();
    w.host = { createCanvas: (a: number, b: number) => Object.assign(document.createElement('canvas'), { width: a, height: b }), image: (r: any) => w.pictures.get(w.CutRenderer.requestKey(r)) ?? null };
  });
  const sent = new Set<string>();
  return {
    page,
    async render(p, f, scale = 1, seq = 'main') {
      for (const r of collectRequests(p, seq, f)) {
        const key = requestKey(r), c = picture(r) as unknown as { toDataURL(t: string): string } | null;
        if (sent.has(key) || !c) continue;
        sent.add(key);
        await page.evaluate(async ([k, url]) => { const i = new Image(); i.src = url; await i.decode(); (window as any).pictures.set(k, i); }, [key, c.toDataURL('image/png')]);
      }
      const out = await page.evaluate(([project, frame, k, id]) => {
        const w = window as any, s = (project as any).sequences[id as string], c = document.createElement('canvas');
        c.width = Math.round(s.width * (k as number)); c.height = Math.round(s.height * (k as number));
        const x = c.getContext('2d', { willReadFrequently: true })!, t = performance.now();
        const report = w.CutRenderer.renderFrame(x, project, id, frame, w.host, { scale: k });
        x.getImageData(0, 0, 1, 1);
        return { ms: performance.now() - t, report, url: c.toDataURL('image/png'), width: c.width, height: c.height };
      }, [p, f, scale, seq] as const);
      const img = await loadImage(Buffer.from(out.url.split(',')[1], 'base64')), c = createCanvas(out.width, out.height), x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      return { width: out.width, height: out.height, data: x.getImageData(0, 0, out.width, out.height).data as unknown as Uint8ClampedArray, report: out.report, ms: out.ms };
    },
    close: () => browser.close(),
  };
}

/** Mean absolute channel difference (0–255), and the share of pixels where any channel differs by more than `limit`. */
export function difference(a: Rendered, b: Rendered, limit = 24): { mean: number; over: number; max: number } {
  let sum = 0, over = 0, max = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    let m = 0;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a.data[i + c] - b.data[i + c]); sum += d; if (d > m) m = d; }
    if (m > limit) over++;
    if (m > max) max = m;
  }
  return { mean: sum / ((a.data.length / 4) * 3), over: over / (a.data.length / 4), max };
}
