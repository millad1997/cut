/** Node-only helpers. Kept out of index.ts so the browser bundle never sees them. */
import { createRequire } from 'node:module';
import { GlobalFonts, createCanvas } from '@napi-rs/canvas';
import { FONTS, type FontFile } from './fonts.ts';
import type { FrameRequest, RenderHost, Surface } from './types.ts';

const require = createRequire(import.meta.url);
/** Absolute path of a bundled font file. */
export const fontPath = (f: FontFile): string => require.resolve(`${f.pkg}/${f.file}`);

let done: { registered: number; failed: string[] } | null = null;
/** Registers every font in FONTS under its family, weight and style. Safe to call more than once. */
export function registerFonts(): { registered: number; failed: string[] } {
  if (done) return done;
  const failed: string[] = [];
  for (const f of FONTS) {
    const name = `${f.family} ${f.weight}${f.italic ? ' italic' : ''}`;
    try {
      if (!GlobalFonts.registerFromPath(fontPath(f), f.family, { weight: String(f.weight), style: f.italic ? 'italic' : 'normal' })) failed.push(name);
    } catch { failed.push(name); }
  }
  return (done = { registered: FONTS.length - failed.length, failed });
}

/** The smallest working host: a canvas factory plus your own picture lookup. */
export function nodeHost(image: (r: FrameRequest) => CanvasImageSource | null): RenderHost {
  registerFonts();
  return { createCanvas: (w, h) => createCanvas(w, h) as unknown as Surface, image };
}
