/** Measures type with the renderer's own layout code and fonts, so what is planned here is what gets drawn. */
import type { TextStyle } from '@cut/core';
import { cacheFor } from '@cut/renderer/cache.ts';
import { nodeHost } from '@cut/renderer/node.ts';
import { layoutText } from '@cut/renderer/text-layout.ts';
import type { Env, RenderHost } from '@cut/renderer/types.ts';

let host: RenderHost | null = null;
/** A host with fonts and no pictures: enough for measuring text and clip bounds. */
export const measuringHost = (): RenderHost => (host ??= nodeHost(() => null));

const layOut = (text: string, style: TextStyle, maxWidth: number, maxLines: number | undefined, report: Env['report']) => { const h = measuringHost(); return layoutText({ cache: cacheFor(h), host: h, report } as unknown as Env, { text, style, maxWidth, maxLines }); };

export interface Measured { lines: number; /** Widest line. */ width: number; height: number; size: number; problem?: string }
export function measureText(text: string, style: TextStyle, maxWidth: number, maxLines?: number): Measured {
  const report: Env['report'] = { missing: [], warnings: [] };
  const l = layOut(text, style, maxWidth, maxLines, report);
  return { lines: l.lines.length, width: Math.max(0, ...l.lines.map((x) => x.width)), height: l.h, size: l.size, ...(report.warnings.length && { problem: report.warnings[0] }) };
}

/** The same words with line breaks where they wrap at this width. */
export function breakText(text: string, style: TextStyle, maxWidth: number): string {
  const l = layOut(text, style, maxWidth, undefined, { missing: [], warnings: [] }), words = text.split(/\s+/);
  let i = 0;
  return l.lines.map((line) => { const part = words.slice(i, i + line.words.length); i += line.words.length; return part.join(' '); }).join('\n');
}

export interface Fitted { text: string; style: TextStyle; lines: number; height: number; width: number; /** False when even the smallest size is too big. */ ok: boolean }
/**
 * The largest size, up to the style's own, at which the text fits. A headline made of short sentences gets one per line when that
 * costs little size: "Six friends. / Eight weekends." reads faster than a break in the middle of either.
 */
export function fitText(text: string, style: TextStyle, o: { maxWidth: number; maxHeight: number; maxLines: number; min: number }): Fitted {
  const sentences = text.split(/(?<=[.!?…]["”’)]?)\s+/);
  const plain = shrink(text, style, o);
  if (sentences.length < 2 || sentences.length > o.maxLines || text.includes('\n')) return plain;
  const stacked = shrink(sentences.join('\n'), style, { ...o, maxLines: sentences.length });
  return stacked.ok && stacked.style.size >= Math.max(o.min, plain.style.size * 0.78) ? stacked : plain;
}
function shrink(text: string, style: TextStyle, o: { maxWidth: number; maxHeight: number; maxLines: number; min: number }): Fitted {
  const width = o.maxWidth - (style.box ? 2 * style.box.padX : 0);
  let size = style.size;
  for (;;) {
    const s = { ...style, size }, m = measureText(text, s, width);
    const ok = m.lines <= o.maxLines && m.height <= o.maxHeight && m.size > size * 0.995;
    if (ok || size <= o.min) return { text, style: s, lines: m.lines, height: m.height, width: m.width, ok };
    size = Math.max(o.min, Math.floor(size * 0.97));
  }
}

const SAMPLE = 'the date that works for all of us is on the screen now';
/** Average characters that fit on one line of this width. */
export function charsPerLine(style: TextStyle, maxWidth: number): number {
  const m = measureText(style.uppercase ? SAMPLE.toUpperCase() : SAMPLE, style, 1e6);
  return Math.max(4, Math.floor((maxWidth / m.width) * SAMPLE.length));
}
