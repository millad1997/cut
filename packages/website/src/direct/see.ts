/**
 * What stands on a filmed page at one moment, measured from the picture: lines of type, solid shapes, and the colour along every
 * row. A crop that knows this can end between two things instead of through one of them.
 */
import { createCanvas } from '@napi-rs/canvas';
import type { Capture, Rect } from '@cut/core';
import { frameOf, openFrame, remember } from './look.ts';

export interface Thing { rect: Rect; kind: 'type' | 'shape'; /** A shape with other things on it. */ panel?: boolean }
export interface Row { color: string; /** Share of the row in that colour. */ share: number; /** Colour at both ends, when they are the same: the page can be continued sideways there. */ edge: string | null }
/** Everything in CSS pixels of the page. `rows[y]` describes the line of pixels at y. */
export interface Seen { width: number; height: number; things: Thing[]; rows: Row[]; /** Stretches between two lines of the same sentence or heading: an edge there leaves half of it behind. */ joins: [number, number][] }

const DIFFERS = 48;
const hex = (k: number) => `#${[(k >> 16) & 255, (k >> 8) & 255, k & 255].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export const see = (projectDir: string, c: Capture, sec: number): Promise<Seen> => remember(`see|${c.viewport.width}`, projectDir, frameOf(c, sec), () => measure(projectDir, c, sec));

async function measure(projectDir: string, c: Capture, sec: number): Promise<Seen> {
  const img = await openFrame(projectDir, frameOf(c, sec)), w = Math.round(c.viewport.width), h = Math.round((img.height * w) / img.width), cv = createCanvas(w, h), ctx = cv.getContext('2d');
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data, rgb = new Uint32Array(w * h);
  for (let i = 0; i < rgb.length; i++) rgb[i] = (d[i * 4] << 16) | (d[i * 4 + 1] << 8) | d[i * 4 + 2];
  const rows = Array.from({ length: h }, (_, y): Row => { const m = commonest(rgb, w, 0, y, w, y + 1); const a = rgb[y * w], z = rgb[(y + 1) * w - 1]; return { color: hex(m.color), share: m.share, edge: apart(a, z) <= 10 ? hex(a) : null }; });
  const things: Thing[] = [];
  explore(rgb, w, [0, 0, w, h], things, 0);
  // Not things: the counters inside letters, and the thin arcs that round corners leave.
  const shapes = things.filter((t) => t.kind === 'shape'), type = things.filter((t) => t.kind === 'type');
  const inside = ([x, y, tw, th]: Rect, [X, Y, W, H]: Rect) => x >= X && y >= Y && x + tw <= X + W && y + th <= Y + H;
  const corner = ([x, y, tw, th]: Rect) => tw < 24 && th < 24 && shapes.some(({ rect: [X, Y, W, H] }) => Math.min(Math.abs(x - X), Math.abs(x + tw - X - W)) < 5 && Math.min(Math.abs(y - Y), Math.abs(y + th - Y - H)) < 5);
  const kept = type.filter((t) => !corner(t.rect) && !type.some((o) => o !== t && o.rect[2] * o.rect[3] > t.rect[2] * t.rect[3] * 2 && inside(t.rect, o.rect)));
  const joins = kept.flatMap(({ rect: a }) => kept.flatMap(({ rect: b }): [number, number][] => { const gap = b[1] - a[1] - a[3], tall = Math.max(a[3], b[3]); return gap > 0 && gap < tall * 0.9 && Math.abs(a[0] - b[0]) < 5 && Math.min(a[3], b[3]) > tall * 0.6 && tall > 8 ? [[a[1] + a[3], b[1]]] : []; }));
  return { width: w, height: h, rows, things: [...shapes, ...kept], joins };
}
const apart = (a: number, b: number) => Math.abs((a >> 16) - (b >> 16)) + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) + Math.abs((a & 255) - (b & 255));
function commonest(rgb: Uint32Array, w: number, x0: number, y0: number, x1: number, y1: number): { color: number; share: number } {
  const n = new Map<number, number>();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const k = rgb[y * w + x]; n.set(k, (n.get(k) ?? 0) + 1); }
  let color = 0, most = 0;
  for (const [k, v] of n) if (v > most) { most = v; color = k; }
  let near = 0;
  for (const [k, v] of n) if (apart(k, color) <= 10) near += v;
  return { color, share: near / Math.max(1, (x1 - x0) * (y1 - y0)) };
}

/** Finds connected marks that differ from an area's own ground; solid ones are panels, and are explored the same way. */
function explore(rgb: Uint32Array, w: number, [ax, ay, aw, ah]: Rect, out: Thing[], depth: number): void {
  const bg = commonest(rgb, w, ax, ay, ax + aw, ay + ah).color, seen = new Uint8Array(aw * ah), stack: number[] = [], small: Rect[] = [];
  const on = (x: number, y: number) => apart(rgb[(ay + y) * w + ax + x], bg) > DIFFERS;
  for (let y0 = 0; y0 < ah; y0++) for (let x0 = 0; x0 < aw; x0++) {
    if (seen[y0 * aw + x0] || !on(x0, y0)) continue;
    let l = x0, r = x0, t = y0, b = y0, n = 0;
    seen[y0 * aw + x0] = 1; stack.push(y0 * aw + x0);
    while (stack.length) {
      const p = stack.pop()!, x = p % aw, y = (p - x) / aw;
      n++; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > b) b = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = x + dx, Y = y + dy, q = Y * aw + X;
        if (X >= 0 && Y >= 0 && X < aw && Y < ah && !seen[q] && on(X, Y)) { seen[q] = 1; stack.push(q); }
      }
    }
    const rw = r - l + 1, rh = b - t + 1, rect: Rect = [ax + l, ay + t, rw, rh], solid = n / (rw * rh);
    if (Math.min(rw, rh) >= 12 && solid > 0.82) {
      const before = out.length, shape: Thing = { rect, kind: 'shape' };
      out.push(shape);
      if (depth < 4 && rw >= 40 && rh >= 16) explore(rgb, w, [ax + l + 2, ay + t + 2, rw - 4, rh - 4], out, depth + 1);
      if (out.length > before + 1) shape.panel = true;
    } else if (rh > 60 || (rw > 60 && solid < 0.3 && rh > 16)) out.push({ rect, kind: 'shape' });
    else if (rw > 24 && rh <= 3) out.push({ rect, kind: 'shape' });
    else if (n >= 2) small.push(rect);
  }
  out.push(...lines(small));
}
/** Letters into lines: neighbours of similar height on the same line, no further apart than a wide word space. */
function lines(marks: Rect[]): Thing[] {
  const rows: Rect[] = [];
  for (const m of marks.sort((a, b) => a[0] - b[0])) {
    const at = rows.findLast((r) => { const h = Math.max(r[3], m[3], 8), over = Math.min(r[1] + r[3], m[1] + m[3]) - Math.max(r[1], m[1]); return over > -h * 0.25 && m[0] - (r[0] + r[2]) < h * 0.75 && Math.min(r[3], m[3]) > 0 && Math.max(r[1] + r[3], m[1] + m[3]) - Math.min(r[1], m[1]) < h * 1.7; });
    if (!at) { rows.push([...m]); continue; }
    const x = Math.min(at[0], m[0]), y = Math.min(at[1], m[1]), r = Math.max(at[0] + at[2], m[0] + m[2]), b = Math.max(at[1] + at[3], m[1] + m[3]);
    at[0] = x; at[1] = y; at[2] = r - x; at[3] = b - y;
  }
  return rows.filter((r) => r[2] >= 4 && r[3] >= 4).map((rect) => ({ rect, kind: 'type' as const }));
}

/** One thing that a crop goes through, and how much of it is lost. */
export interface Slice { thing: Thing; lost: number; side: 'left' | 'right' | 'top' | 'bottom' }
/** Things a visible area cuts. Type may never be cut; a shape may be when so much of it is gone that it reads as a close-up. */
export function slicedBy(seen: Pick<Seen, 'things'>, [vx, vy, vw, vh]: Rect, sides: Slice['side'][] = ['left', 'right', 'top', 'bottom']): Slice[] {
  const out: Slice[] = [];
  for (const thing of seen.things) {
    const [x, y, w, h] = thing.rect, l = vx - x, r = x + w - (vx + vw), t = vy - y, b = y + h - (vy + vh);
    if (l >= w || r >= w || t >= h || b >= h) continue;
    const over = ([['left', l / w], ['right', r / w], ['top', t / h], ['bottom', b / h]] as const).filter(([s, v]) => v > 0 && sides.includes(s) && v * (s === 'left' || s === 'right' ? w : h) > 1);
    if (!over.length) continue;
    const [side, lost] = over.reduce((a, z) => (z[1] > a[1] ? z : a)), beside = side === 'left' || side === 'right';
    // Only its rim is in the picture anyway: that it also ends at a side is not what anyone notices.
    if ((beside ? Math.min(y + h, vy + vh) - Math.max(y, vy) : Math.min(x + w, vx + vw) - Math.max(x, vx)) / (beside ? h : w) < 0.25) continue;
    out.push({ thing, lost, side });
  }
  return out;
}
/** Whether a cut is one that a viewer would take for a mistake: a letter's edge that still shows, or a shape that just misses the frame. */
export const looksWrong = ({ thing: { rect: [, , w, h], kind }, lost, side }: Slice): boolean => {
  const left = (1 - lost) * (side === 'left' || side === 'right' ? w : h);
  return kind === 'type' ? lost > 0.04 && left > 2.5 : Math.min(w, h) > 4 && lost > 0.05 && lost < 0.26;
};
