/**
 * Where the camera stands for one picture of the page. Every crop is weighed by what is really there at that moment: the subject
 * whole with page on both sides of it, no line of type cut through, and as little empty page as the page allows.
 */
import type { Rect, Vec3 } from '@cut/core';
import { price } from '@cut/website/direct/frame.ts';
import type { Seen } from '@cut/website/direct/see.ts';
import type { Place } from './stage.ts';

/** More enlargement than this turns the page's type soft. */
export const SHARP = 1.7;
/** Past its own width the page goes on in its own colour, up to this much. */
const WIDER = 1.32;
export interface Wanted {
  /** Has to be in the picture whole. */ must: Rect;
  /** Fills the picture up as far as there is room: the rest of the board, whatever stands around an answer. */ also?: Rect;
  /** Page on both sides of the subject, CSS px. */ pad?: number;
  /** The width a camera already has, when this picture follows straight on from another. */ like?: number;
}
export interface Crop { view: Vec3; /** Share of the visible height, top and bottom together, in which the page has nothing. */ blank: number; /** The subject is whole. */ whole: boolean; /** Page pixels at which the clear part of the picture ends, and where its last content ends. */ ends: number; filled: number }

const round = (v: number) => Math.round(v * 100) / 100;
/** The part of `r` that lies outside a window, as a share of its size, both ways. */
function lost([x, y, w, h]: Rect, [vx, vy, vw, vh]: Rect): number {
  const a = Math.max(0, vx - x) + Math.max(0, x + w - vx - vw), b = Math.max(0, vy - y) + Math.max(0, y + h - vy - vh);
  return Math.min(1, a / Math.max(1, w)) + Math.min(1, b / Math.max(1, h));
}
/** First and last row with something on it inside a window. */
function filled(seen: Seen, [x, y, w, h]: Rect): [number, number] {
  let a = y + h, z = y;
  for (const { rect: [tx, ty, tw, th] } of seen.things) if (tx < x + w && tx + tw > x && ty < y + h && ty + th > y && th > 3) { a = Math.min(a, Math.max(y, ty)); z = Math.max(z, Math.min(y + h, ty + th)); }
  return a < z ? [a, z] : [y, y + h];
}

/** Lines of one heading or paragraph that an edge at `y` would part: half of a sentence reads worse than none of it. */
function torn(seen: Seen, y: number, [x, , w]: Rect): number {
  const type = seen.things.filter((t) => t.kind === 'type' && t.rect[0] < x + w && t.rect[0] + t.rect[2] > x && t.rect[2] > t.rect[3] * 2);
  let n = 0;
  for (const { rect: a } of type) if (a[1] + a[3] <= y + 1 && y - a[1] - a[3] < a[3] * 1.2) for (const { rect: z } of type) if (z[1] >= y - 1 && z[1] - a[1] - a[3] < Math.min(a[3], z[3]) * 0.9 && Math.abs(z[0] - a[0]) < 6 && Math.max(a[3], z[3]) < Math.min(a[3], z[3]) * 1.5) n++;
  return n;
}

export function crop(seen: Seen, dpr: number, place: Pick<Place, 'box' | 'clear'>, o: Wanted): Crop {
  const { must, also } = o, [, , bw, bh] = place.box, [cx, cy, cw, ch] = place.clear, pad = o.pad ?? 8, page = seen.width, share = cw / bw, runsOn = bh - cy - ch > 60;
  const least = Math.max(bw / dpr / SHARP, (must[2] + pad * 2) / share), plain = seen.rows.slice(Math.max(0, Math.floor(must[1])), Math.ceil(must[1] + must[3])).every((r) => r.edge !== null), most = Math.max(Math.min(least, page), plain ? page * WIDER : page);
  // Behind the app's own header, at the very edge of the frame, it matters less what the picture cuts.
  // As close as the subject allows, and no further away than it takes to see all of it.
  const want = Math.min(most, Math.max(least, ((must[3] + pad * 2) * bw) / ch));
  let best: { cost: number; crop: Crop } | null = null;
  const across = o.like ? [o.like] : Array.from({ length: Math.floor((most - want) / 4) + 1 }, (_, i) => want + i * 4);
  for (const w of across) {
    const px = bw / w, h = bh / px, high = ch / px, mid = must[0] + must[2] / 2 - (cx + cw / 2 - bw / 2) / px;
    const x = (w >= page ? page / 2 : Math.min(page - w / 2, Math.max(w / 2, mid))) - w / 2;
    // Hung so that the subject stands anywhere between the two edges of the clear part.
    const lo = must[1] + must[3] + pad - high - cy / px, hi = must[1] - pad - cy / px, a = Math.min(lo, hi), z = Math.max(lo, hi);
    for (let y = Math.max(-cy / px, a - 24); y <= z + 24; y += 2) {
      const window: Rect = [x + cx / px, y + cy / px, cw / px, high], gone = lost(must, window), [top, end] = filled(seen, window), blank = (top - window[1] + window[1] + high - end) / high;
      const cost = price(seen, [x, y, w, h], { top: cy > 60 ? 0.3 : 1, bottom: runsOn ? 0.4 : 1, ...(runsOn && { covered: window[1] + high }) })
        + (cy > 60 || runsOn ? price(seen, window, { top: cy > 60 ? 0.2 : 0, bottom: runsOn ? 0.5 : 0 }) : 0)
        + (cy > 60 ? 0 : torn(seen, y, [x, y, w, h]) * 4)
        + (gone > 0.004 ? 30 + gone * 60 : 0) + Math.max(0, blank - 0.07) * 60 + (also ? lost(also, window) * 5 : 0) + (w / want - 1) * 9 + (w > page ? 0.4 : 0);
      if (!best || cost < best.cost - 1e-6) best = { cost, crop: { view: [round(x + w / 2), round(y + h / 2), round(w)], blank, whole: gone <= 0.004, ends: window[1] + high, filled: end } };
    }
  }
  return best!.crop;
}
