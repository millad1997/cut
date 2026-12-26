/**
 * Where the person, the page and the words go. Three arrangements: the person alone, the page alone, and the page with the
 * person small beside it. In the last one the person never sits on the page: they get a strip, a tile among the words, or a column.
 */
import type { Rect, TextStyle } from '@cut/core';
import { charsPerLine, rightLimit, scaleStyle, type CutBuilder, type Recipe, type TextSpot } from '@cut/director';

export type Kind = 'face' | 'both' | 'page';
export interface Place { box: Rect; /** The look's own picture area, with its rounding, shadow and frame. */ own: boolean; /** What stays clear of the app and the words, in the box's own px. */ clear: Rect }
export interface Words { y?: number; style?: Partial<TextStyle>; /** Width the lines are broken at. */ wrap?: number; lines: number }
export interface Stage {
  bleed: boolean; wide: boolean;
  face: Place; page: Place; shared: Place;
  /** The page under a headline. Full-frame looks lay it lower and carry its own colour on above it. */
  titled: Place & { /** Where the headline goes when the look has no place of its own for it. */ words?: Partial<TextSpot> };
  /** The person while the page is up, or null when there is no room for them. */
  tile: { box: Rect; radius: number; /** Where the face sits in the tile, and how much of its height it takes. */ at: [number, number]; head: number } | null;
  words: Record<Kind, Words>;
  /** Beside or under the tile: a place for who is talking. */
  byline: { x: number; y: number; maxWidth: number } | null;
}

export function stageFor(b: CutBuilder, recipe: Recipe, /** Gives the person half the frame instead of a tile, for when their face is the point. */ halves = false): Stage {
  const l = b.layout, { width: W, height: H, k } = l, look = recipe.look, bleed = look.framing.layout === 'bleed', wide = W > H * 1.15, [px, py, pw, ph] = l.picture, [sx, sy, sw, sh] = l.safe, bottom = sy + sh;
  const own = (clear: Rect): Place => ({ box: l.picture, own: true, clear }), inBox = ([x, y, w, h]: Rect): Rect => [x - px, y - py, w, h], cap = look.type.caption, line = cap.size * cap.lineHeight * k;
  const half = (n: number, scale = 1) => (n * line * scale) / 2 + (cap.box?.padY ?? 0) * k, whole = own(inBox(l.stage)), radius = look.framing.radius ? Math.round(Math.max(14, look.framing.radius * 0.6) * k) : 0;

  if (wide) {
    if (bleed) {
      const w = Math.round(W * 0.655), low = Math.round(bottom - half(2) - 6 * k), page: Rect = [0, 0, w, H];
      return { bleed, wide, face: own([0, sy, W, low - half(2) - sy]), page: own([0, sy, W, low - half(2) - 20 * k - sy]), titled: { box: [Math.round(W * 0.42), 0, W - Math.round(W * 0.42), H], own: false, clear: [0, sy, W * 0.56, sh], words: { x: Math.round(sx + 40 * k), y: Math.round(H / 2), anchor: [0, 0.5], align: 'left', maxWidth: Math.round(W * 0.42 - sx - 90 * k), maxHeight: Math.round(H * 0.6), maxLines: 6 } }, shared: { box: page, own: false, clear: [30 * k, sy, w - 60 * k, low - half(2) - 24 * k - sy] },
        tile: { box: [w + 6, 0, W - w - 6, H], radius: 0, at: [0.5, 0.36], head: 0.26 }, words: { face: { y: low, lines: 2 }, both: { y: low, lines: 2 }, page: { y: low, lines: 2 } }, byline: null };
    }
    const x = l.hook.x, col = l.hook.maxWidth, th = Math.round(H * 0.3), tile: Rect = [x, Math.round(bottom - th), Math.round(th * 0.95), th], y = Math.round((sy + tile[1]) / 2);
    const words: Words = { y, lines: 4, wrap: col, style: { align: 'left' } };
    return { bleed, wide, face: whole, page: whole, shared: whole, titled: whole, tile: { box: tile, radius, at: [0.5, 0.42], head: 0.42 }, words: { face: words, both: words, page: words }, byline: { x: tile[0] + tile[2] + 26 * k, y: tile[1] + tile[3], maxWidth: col - tile[2] - 26 * k } };
  }

  // Page above, person below, and a band of their own for the words between the two: they cover neither.
  const rows = l.caption.maxLines, scale = bleed ? (rows > 1 ? 0.92 : 0.84) : 1, band = Math.round(half(rows, scale) * 2 + 40 * k), y0 = Math.round(sy + sh * 0.545), y1 = y0 + band, seen = bottom - y1;
  const stacked = {
    shared: { box: [0, 0, W, y0] as Rect, own: false, clear: [0, sy, W, y0 - sy - 12 * k] as Rect },
    tile: { box: [0, y1, W, H - y1] as Rect, radius: 0, at: [0.5, Math.min(0.42, (seen * 0.5) / (H - y1))] as [number, number], head: Math.min(0.4, (seen * 0.5) / (H - y1)) },
    both: { y: Math.round((y0 + y1) / 2), lines: rows, style: { size: cap.size * scale * k } } as Words, byline: null,
  };
  if (bleed) {
    const low = Math.round(sy + 400 * k);
    return { bleed, wide, face: whole, page: own([0, sy, W, l.caption.y - half(2) - 24 * k - sy]), shared: stacked.shared, tile: stacked.tile,
      titled: { box: [0, low, W, H - low], own: false, clear: [0, 0, W, bottom - low], words: { x: Math.round(l.hook.align === 'left' ? l.hook.x : W / 2), y: Math.round(sy + 36 * k), anchor: [l.hook.align === 'left' ? 0 : 0.5, 0], align: l.hook.align, maxWidth: Math.round(W - 2 * Math.max(72 * k, sx)), maxHeight: Math.round(low - sy - 62 * k), maxLines: 3 } },
      words: { face: { lines: rows }, both: stacked.both, page: { y: l.caption.y, lines: rows } }, byline: { x: sx + 28 * k, y: bottom - 18 * k, maxWidth: sw * 0.8 } };
  }

  const right = rightLimit(b.destination, W, H, l.hook.y, l.hook.y + l.hook.maxHeight, l.hook.x - l.hook.maxWidth * l.hook.anchor[0]), left = Math.round(l.hook.x - l.hook.maxWidth * l.hook.anchor[0]);
  if (look.framing.layout === 'page') {
    // Set like a quotation in a magazine: the words, and under them a small portrait with the name.
    const top = py + ph + 40 * k, size = 1.3, need = half(2, size) * 2, th = Math.round(Math.min(300 * k, bottom - top - need - 34 * k)), tall = th >= 130 * k, box: Rect = [left, Math.round(bottom - th), Math.round(th * 0.86), th];
    const words = (space: number): Words => ({ y: Math.round(top + space / 2), lines: 2, style: { size: cap.size * size * k } });
    if (halves) return { bleed, wide, face: whole, page: whole, titled: whole, ...stacked, words: { face: words(bottom - top), both: stacked.both, page: words(bottom - top) } };
    return { bleed, wide, face: whole, page: whole, shared: whole, titled: whole, tile: tall ? { box, radius: 0, at: [0.5, 0.45], head: 0.44 } : null, words: { face: words(bottom - top), both: words(tall ? need + 10 * k : bottom - top), page: words(bottom - top) }, byline: tall ? { x: box[0] + box[2] + 26 * k, y: box[1] + box[3], maxWidth: right - box[0] - box[2] - 26 * k } : null };
  }

  // Words above, picture below: the person looks out from the corner next to what they are saying.
  const top = l.hook.y, high = Math.round(py - top - 40 * k), tw = Math.round(Math.min(264 * k, high * 0.92)), fits = high >= 150 * k, box: Rect = [Math.round(right - tw), Math.round(top), tw, high], gap = 34 * k, wrap = Math.round(box[0] - gap - left);
  const beside: Words = { y: Math.round(top + high / 2), lines: high > 260 * k ? 3 : 2, wrap, style: { align: 'left' } }, full: Words = { y: Math.round(top + high / 2), lines: 2 };
  if (halves) return { bleed, wide, face: whole, page: whole, titled: whole, ...stacked, words: { face: full, both: stacked.both, page: full } };
  return { bleed, wide, face: whole, page: whole, shared: whole, titled: whole, tile: fits ? { box, radius: look.framing.layout === 'print' ? 4 : radius, at: [0.5, 0.42], head: 0.42 } : null, words: { face: full, both: fits ? beside : full, page: full }, byline: null };
}

/** How many characters fit in the words area of an arrangement, for cutting speech into subtitles. */
export function capacity(b: CutBuilder, recipe: Recipe, w: Words): number {
  const st = { ...scaleStyle(recipe.look.type.caption, b.layout.k), ...w.style }, across = (w.wrap ?? b.layout.caption.wrap) - 2 * (st.box?.padX ?? 0);
  return Math.floor(charsPerLine(st, across) * (w.lines === 1 ? 0.95 : w.lines * 0.88));
}
