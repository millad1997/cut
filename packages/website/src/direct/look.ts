/** Looks at the filmed pictures themselves: where the words of a result really are, and what colour the page is around a subject. */
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { join } from 'node:path';
import type { Capture, Rect } from '@cut/core';

export interface InkLine { rect: Rect; /** Share of the line's box that is ink. Type is airy, bars and buttons are solid. */ fill: number }
const images = new Map<string, Promise<Image>>();
export function openFrame(projectDir: string, file: string): Promise<Image> {
  const key = join(projectDir, file);
  let p = images.get(key);
  if (!p) { p = loadImage(key); images.set(key, p); if (images.size > 4) images.delete(images.keys().next().value!); }
  return p;
}
export const frameOf = (c: Capture, sec: number): string => (c.frames.findLast((f) => f.t <= sec + 1e-4) ?? c.frames[0]).file;

/** Frame files are named after their contents, so what was measured once stays true. Without this every cut would decode the same pictures again. */
const measured = new Map<string, Promise<unknown>>();
const once = <T>(what: string, projectDir: string, c: Capture, sec: number, r: Rect, make: () => Promise<T>): Promise<T> => remember([what, c.viewport.width, ...r.map((v) => v.toFixed(2))].join('|'), projectDir, frameOf(c, sec), make);
export function remember<T>(what: string, projectDir: string, file: string, make: () => Promise<T>): Promise<T> {
  const key = `${what}|${join(projectDir, file)}`;
  let p = measured.get(key) as Promise<T> | undefined;
  if (!p) { p = make(); p.catch(() => measured.delete(key)); measured.set(key, p); if (measured.size > 3000) measured.delete(measured.keys().next().value!); }
  return p;
}
/** Pixels of a CSS rectangle, at the capture's own density. */
async function pixels(projectDir: string, c: Capture, sec: number, r: Rect): Promise<{ d: Uint8ClampedArray; w: number; h: number; k: number }> {
  const img = await openFrame(projectDir, frameOf(c, sec)), k = img.width / c.viewport.width;
  const x = Math.max(0, Math.round(r[0] * k)), y = Math.max(0, Math.round(r[1] * k)), w = Math.max(1, Math.min(img.width - x, Math.round(r[2] * k))), h = Math.max(1, Math.min(img.height - y, Math.round(r[3] * k)));
  const cv = createCanvas(w, h), ctx = cv.getContext('2d');
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  return { d: ctx.getImageData(0, 0, w, h).data, w, h, k };
}
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
/** The commonest colour, and how much of the area has it. */
function mode(d: Uint8ClampedArray): { rgb: [number, number, number]; share: number } {
  const n = new Map<number, number>();
  for (let i = 0; i < d.length; i += 4) { const k = ((d[i] >> 2) << 16) | ((d[i + 1] >> 2) << 8) | (d[i + 2] >> 2); n.set(k, (n.get(k) ?? 0) + 1); }
  const [k, count] = [...n].reduce((a, b) => (b[1] > a[1] ? b : a));
  return { rgb: [((k >> 16) & 63) * 4 + 2, ((k >> 8) & 63) * 4 + 2, (k & 63) * 4 + 2], share: count / (d.length / 4) };
}

/** Lines of type inside a rectangle, top to bottom, measured from the picture. */
export const inkLines = (projectDir: string, c: Capture, sec: number, r: Rect): Promise<InkLine[]> => once('ink', projectDir, c, sec, r, () => readLines(projectDir, c, sec, r));
async function readLines(projectDir: string, c: Capture, sec: number, r: Rect): Promise<InkLine[]> {
  // Two pixels in: a border around the area is not a line of text.
  const inset: Rect = [r[0] + 3, r[1] + 3, Math.max(4, r[2] - 6), Math.max(4, r[3] - 6)];
  const { d, w, h, k } = await pixels(projectDir, c, sec, inset), bg = mode(d).rgb;
  const on = (x: number, y: number) => { const i = (y * w + x) * 4; return Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 90; };
  const rows = Array.from({ length: h }, (_, y) => { let n = 0; for (let x = 0; x < w; x++) if (on(x, y)) n++; return n; });
  const out: InkLine[] = [], gap = Math.max(2, Math.round(2.2 * k));
  for (let y = 0; y < h; y++) {
    if (!rows[y]) continue;
    let end = y, blank = 0;
    for (let z = y; z < h && blank <= gap; z++) if (rows[z]) { end = z; blank = 0; } else blank++;
    let x0 = w, x1 = 0, ink = 0;
    for (let yy = y; yy <= end; yy++) for (let x = 0; x < w; x++) if (on(x, yy)) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); ink++; }
    const box: Rect = [inset[0] + x0 / k, inset[1] + y / k, (x1 - x0 + 1) / k, (end - y + 1) / k];
    if (box[3] >= 4 && box[2] >= 3) out.push({ rect: box.map((v) => Math.round(v * 100) / 100) as Rect, fill: ink / ((x1 - x0 + 1) * (end - y + 1)) });
    y = end;
  }
  return out;
}
/** Neither a solid bar nor the thin arcs that a panel's round corners leave. */
const isType = (l: InkLine): boolean => l.fill < 0.62 && l.fill > 0.06;
const union = (rs: Rect[]): Rect => { const x = Math.min(...rs.map((r) => r[0])), y = Math.min(...rs.map((r) => r[1])); return [x, y, Math.max(...rs.map((r) => r[0] + r[2])) - x, Math.max(...rs.map((r) => r[1] + r[3])) - y]; };

/** The part of a result a viewer came for: its largest line of type, with any line of the same size that belongs to it. Null when there is no type. */
export async function headlineOf(projectDir: string, c: Capture, sec: number, r: Rect): Promise<Rect | null> {
  const lines = (await inkLines(projectDir, c, sec, r)).filter((l) => isType(l) && l.rect[2] / l.rect[3] > 0.7 && l.rect[3] < r[3] * 0.95);
  if (!lines.length) return null;
  const tall = Math.max(...lines.map((l) => l.rect[3])), big = lines.filter((l) => l.rect[3] >= tall * 0.72);
  const at = big.findIndex((l) => l.rect[3] === tall), group = [big[at]];
  for (let i = at + 1; i < big.length && big[i].rect[1] - (group.at(-1)!.rect[1] + group.at(-1)!.rect[3]) < tall * 0.8; i++) group.push(big[i]);
  for (let i = at - 1; i >= 0 && group[0].rect[1] - (big[i].rect[1] + big[i].rect[3]) < tall * 0.8; i--) group.unshift(big[i]);
  return union(group.map((l) => l.rect));
}
/** All type inside a rectangle. */
export async function typeIn(projectDir: string, c: Capture, sec: number, r: Rect): Promise<Rect | null> {
  const lines = (await inkLines(projectDir, c, sec, r)).filter(isType);
  return lines.length ? union(lines.map((l) => l.rect)) : null;
}
/** The highest place above an area where a crop begins on a whole line or row instead of slicing one. */
export async function wholeRowAbove(projectDir: string, c: Capture, sec: number, r: Rect, reach: number): Promise<number> {
  const top = Math.max(0, r[1] - reach), lines = await inkLines(projectDir, c, sec, [0, top, c.viewport.width, r[1] - top + 6]);
  return Math.min(r[1], ...lines.filter((l) => l.rect[1] > top + 4.5).map((l) => l.rect[1]));
}
/** The page's own colour along the line where a crop will end, so the ground above the picture continues it. Null when it is nowhere one colour. */
export async function pageColour(projectDir: string, c: Capture, sec: number, y: number): Promise<string | null> {
  for (const at of [y, y + 5, y - 8, y - 20, y - 40, 2]) {
    if (at < 1 || at > c.viewport.height - 3) continue;
    const strip: Rect = [0, at, c.viewport.width, 2], m = await once('colour', projectDir, c, sec, strip, async () => mode((await pixels(projectDir, c, sec, strip)).d));
    if (m.share > 0.7) return hex(...m.rgb);
  }
  return null;
}
/** Whether a line of type stands on its own just above an area: a field's caption, and not the lower half of something else. */
export async function captionAbove(projectDir: string, c: Capture, sec: number, r: Rect, reach = 26): Promise<Rect | null> {
  const strip: Rect = [r[0], Math.max(0, r[1] - reach), Math.min(r[2], 260), reach - 2], lines = await inkLines(projectDir, c, sec, strip);
  const own = lines.filter((l) => isType(l) && l.rect[3] < reach * 0.8 && l.rect[1] > strip[1] + 3.5);
  return own.length === lines.length && own.length ? union(own.map((l) => l.rect)) : null;
}
/** The largest illustration or photograph on a page: a stretch without text that has several colours in it. Null when there is none. */
export async function pictureOn(projectDir: string, c: Capture): Promise<Rect | null> {
  const w = c.viewport.width, text = c.anchors.flatMap((a) => (a.track[0]?.rect ? [a.track[0].rect] : [])).sort((a, b) => a[1] - b[1]);
  let best: Rect | null = null, from = 0;
  for (const next of [...text, [0, c.viewport.height, w, 0] as Rect]) {
    const gap: Rect = [0, from + 4, w, next[1] - from - 8];
    from = Math.max(from, next[1] + next[3]);
    if (gap[3] < 90) continue;
    const found = await once('picture', projectDir, c, 0, gap, async () => pictureWithin((await pixels(projectDir, c, 0, gap)), gap));
    if (found && (!best || found[2] * found[3] > best[2] * best[3])) best = found;
  }
  return best;
}
function pictureWithin({ d, w, h, k }: { d: Uint8ClampedArray; w: number; h: number; k: number }, at: Rect): Rect | null {
  const shade = (x: number, y: number) => { const i = (y * w + x) * 4; return ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4); }, step = Math.max(1, Math.round(k * 2)), n = new Map<number, number>(), ground = shade(1, 0), busy: number[] = [];
  let total = 0;
  for (let y = 0; y < h; y += step) { let other = 0; for (let x = 0; x < w; x += step) { const s = shade(x, y); n.set(s, (n.get(s) ?? 0) + 1); total++; if (s !== ground) other++; } if (other > (w / step) * 0.15) busy.push(y); }
  const colours = [...n.values()].filter((v) => v / total > 0.004).length;
  if (colours < 5 || busy.length * step < 80 * k) return null;
  return [at[0], at[1] + busy[0] / k, at[2], (busy.at(-1)! - busy[0] + step) / k];
}
