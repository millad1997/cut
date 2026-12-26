/**
 * Where the person, the page and the words go. Three arrangements: the person alone, the page alone, and the page with the
 * person beside it. In the last one the person never sits on the page and neither do the words: each has an area of its own.
 */
import type { Rect, TextStyle } from '@cut/core';
import { charsPerLine, rightLimit, scaleStyle, type CutBuilder, type Recipe } from '@cut/director';

export type Kind = 'face' | 'both' | 'page';
export interface Place { box: Rect; /** The look's own picture area, with its rounding, shadow and frame. */ own: boolean; /** What stays clear of the app and the words, in the box's own px. */ clear: Rect }
export interface Words { y?: number; style?: Partial<TextStyle>; /** Width the lines are broken at. */ wrap?: number; lines: number }
export interface Stage {
  bleed: boolean; wide: boolean;
  face: Place; page: Place; shared: Place;
  /** The person while the page is up, or null when there is no room for them. */
  tile: { box: Rect; radius: number; /** Where the face sits in the tile, and how much of its height it takes. */ at: [number, number]; head: number; /** Where that is in the frame, in words. */ where: string } | null;
  words: Record<Kind, Words>;
  /** The look's own ground rising into the picture under the words, where they stand on the person's picture. */
  shade: Rect | null;
  /** A place for who is talking: on the person's own picture, or beside the tile. */
  byline: { on: Kind; x: number; y: number; maxWidth: number } | null;
}
/** What the page needs room for: the board with its answer, in CSS px, on a page this wide. */
export interface Fill { rect: Rect; page: number }

export function stageFor(b: CutBuilder, recipe: Recipe, fill: Fill, /** Gives the person half the frame instead of a tile, for when their face is the point. */ halves = false): Stage {
  const l = b.layout, { width: W, height: H, k } = l, look = recipe.look, bleed = look.framing.layout === 'bleed', wide = W > H * 1.15, [px, py, pw, ph] = l.picture, [sx, sy, sw, sh] = l.safe, bottom = sy + sh;
  const own = (clear: Rect): Place => ({ box: l.picture, own: true, clear }), inBox = ([x, y, w, h]: Rect): Rect => [x - px, y - py, w, h], cap = look.type.caption, line = cap.size * cap.lineHeight * k;
  const half = (n: number, scale = 1) => (n * line * scale) / 2 + (cap.box?.padY ?? 0) * k, seen0 = inBox([l.stage[0], l.stage[1], Math.min(l.stage[2], l.stage[0] + l.stage[2] > W ? W - 26 * k - l.stage[0] : Infinity), l.stage[3]]), whole = own(seen0), radius = look.framing.radius ? Math.round(Math.max(14, look.framing.radius * 0.6) * k) : 0;
  /** Canvas height in which the board and its answer can be seen together at a size people can still read. */
  const tall = ((fill.rect[3] + 18) * W) / Math.max(fill.rect[2] + 16, Math.min(fill.page, (fill.rect[2] + 16) * 1.2));

  // A frame that is not clearly upright has no room for one above the other.
  if (wide || (bleed && W > H * 0.85)) {
    if (bleed) {
      // Two panels side by side, and the words on a strip of their own below both.
      const w = Math.round(W * (wide ? 0.655 : 0.62)), y = Math.round(bottom - half(1) - 4 * k), top = Math.round(y - half(1) - 14 * k), low = Math.round(bottom - half(2) - 6 * k);
      return { bleed, wide, shade: null, face: own([0, sy, W, low - half(2) - sy]), page: own([0, sy, W, low - half(2) - 20 * k - sy]), shared: { box: [0, 0, w, top], own: false, clear: [16 * k, 24 * k, w - 32 * k, top - 48 * k] },
        tile: { box: [w + Math.round(6 * k), 0, W - w - Math.round(6 * k), top], radius: 0, at: [0.5, 0.36], head: 0.26, where: 'beside it' }, words: { face: { y: low, lines: 2 }, both: { y, lines: 1 }, page: { y: low, lines: 2 } }, byline: { on: 'face', x: sx, y: low - half(2) - 34 * k, maxWidth: W * (wide ? 0.4 : 0.8) } };
    }
    const x = l.hook.x, col = l.hook.maxWidth, th = Math.round(H * 0.3), tile: Rect = [x, Math.round(bottom - th), Math.round(th * 0.95), th], y = Math.round((sy + tile[1]) / 2);
    const words: Words = { y, lines: 4, wrap: col, style: { align: 'left' } };
    return { bleed, wide, shade: null, face: whole, page: whole, shared: whole, tile: { box: tile, radius, at: [0.5, 0.42], head: 0.42, where: 'small under the words' }, words: { face: words, both: words, page: words }, byline: { on: 'both', x: tile[0] + tile[2] + 26 * k, y: tile[1] + tile[3], maxWidth: col - tile[2] - 26 * k } };
  }

  // Page above, person below, and a band of their own for the words between the two: they cover neither. The page takes what
  // it needs to show a choice and its answer together, as long as a face still has room under it.
  const rows = l.caption.maxLines, scale = bleed ? (rows > 1 ? 0.92 : 0.84) : 1, band = Math.round(half(rows, scale) * 2 + 40 * k), y0 = Math.round(sy + Math.min(sh * (rows > 1 ? 0.58 : 0.62), Math.max(sh * 0.5, tall))), y1 = y0 + band, seen = bottom - y1;
  const stacked = {
    shared: { box: [0, 0, W, y0] as Rect, own: false, clear: [0, sy, W, y0 - sy - 12 * k] as Rect },
    tile: { box: [0, y1, W, H - y1] as Rect, radius: 0, at: [0.5, Math.min(0.42, (seen * 0.56) / (H - y1))] as [number, number], head: Math.min(0.4, (seen * 0.46) / (H - y1)), where: 'below it' },
    both: { y: Math.round((y0 + y1) / 2), lines: rows, style: { size: cap.size * scale * k } } as Words,
  };
  if (bleed) return { bleed, wide, shade: null, face: whole, page: own([0, sy, W, l.caption.y - half(2) - 24 * k - sy]), shared: stacked.shared, tile: stacked.tile, words: { face: { lines: rows }, both: stacked.both, page: { y: l.caption.y, lines: rows } }, byline: { on: 'face', x: sx + 28 * k, y: bottom - 18 * k, maxWidth: sw * 0.8 } };

  const right = rightLimit(b.destination, W, H, l.hook.y, l.hook.y + l.hook.maxHeight, l.hook.x - l.hook.maxWidth * l.hook.anchor[0]), left = Math.round(l.hook.x - l.hook.maxWidth * l.hook.anchor[0]);
  if (look.framing.layout === 'page') {
    // Lines to camera get the frame, with the words where the picture fades into the paper. While the page is up it takes three
    // fifths, and the words stand under it next to a portrait, like a quotation in a magazine.
    const head = Math.max(0, sy - 50 * k), foot = bottom, size = 1.16, faceWords: Words = { y: Math.round(foot - 26 * k - half(2, size)), lines: 2, style: { size: cap.size * size * k, shadow: { color: look.palette.ground, blur: 26 * k, x: 0, y: 0 } } };
    const face: Place = { box: [0, 0, W, Math.round(foot)], own: false, clear: [0, sy, W, foot - sy - half(2, size) * 2 - 40 * k] }, shade: Rect = [0, Math.round(foot - half(2, size) * 2 - 330 * k), W, Math.round(half(2, size) * 2 + 330 * k) + Math.ceil(4 * k)];
    const split = Math.round(Math.min(foot - 300 * k, Math.max(H * 0.56, head + tall))), page: Place = { box: [0, 0, W, split], own: false, clear: [0, head, W, split - head - 6 * k] };
    if (halves) return { bleed, wide, shade, face, page: stacked.shared, shared: stacked.shared, tile: stacked.tile, words: { face: faceWords, both: stacked.both, page: { ...stacked.both } }, byline: null };
    const y = split + 34 * k, th = Math.round(foot - 10 * k - y), box: Rect = [Math.round(right - th * 0.88), Math.round(y), Math.round(th * 0.88), th], wrap = Math.round(box[0] - 34 * k - left), beside: Words = { y: Math.round(y + (th - 58 * k) / 2), lines: 3, wrap, style: { size: Math.round(cap.size * 0.86 * k) } };
    return { bleed, wide, shade, face, page, shared: page, tile: { box, radius: 0, at: [0.5, 0.45], head: 0.46, where: 'small beside the words' }, words: { face: faceWords, both: beside, page: { y: Math.round(split + (foot - split) / 2), lines: 2, style: { size: cap.size * size * k } } }, byline: { on: 'both', x: left, y: box[1] + box[3] + 4 * k, maxWidth: wrap } };
  }

  // Words above, picture below: the person looks out from the corner next to what they are saying.
  const top = l.hook.y, high = Math.round(py - top - 40 * k), tw = Math.round(Math.min(264 * k, high * 0.92)), fits = high >= 150 * k, box: Rect = [Math.round(right - tw), Math.round(top), tw, high], gap = 34 * k, wrap = Math.round(box[0] - gap - left);
  const beside: Words = { y: Math.round(top + high / 2), lines: high > 260 * k ? 3 : 2, wrap, style: { align: 'left' } }, full: Words = { y: Math.round(top + high / 2), lines: 2 };
  if (halves) return { bleed, wide, shade: null, face: whole, page: whole, ...stacked, words: { face: full, both: stacked.both, page: full }, byline: null };
  return { bleed, wide, shade: null, face: whole, page: whole, shared: whole, tile: fits ? { box, radius: look.framing.layout === 'print' ? 4 : radius, at: [0.5, 0.42], head: 0.42, where: 'small beside the words' } : null, words: { face: full, both: fits ? beside : full, page: full }, byline: null };
}

/** How many characters fit in the words area of an arrangement, for cutting speech into subtitles. */
export function capacity(b: CutBuilder, recipe: Recipe, w: Words): number {
  const st = { ...scaleStyle(recipe.look.type.caption, b.layout.k), ...w.style }, across = (w.wrap ?? b.layout.caption.wrap) - 2 * (st.box?.padX ?? 0);
  return Math.floor(charsPerLine(st, across) * (w.lines === 1 ? 0.95 : w.lines * 0.88));
}
