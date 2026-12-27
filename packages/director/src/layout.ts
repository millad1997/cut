/** Where things go: turns a look, a destination and a canvas size into pixel boxes that avoid the app's own interface. */
import { PLATFORMS, isPlatform, safeArea, type Destination, type Rect, type TextStyle, type Vec2 } from '@cut/core';
import type { HookPlacement, Look } from './looks.ts';

export interface TextSpot { x: number; y: number; /** Which point of the text block sits at x,y. */ anchor: Vec2; align: TextStyle['align']; maxWidth: number; maxHeight: number; maxLines: number }
export interface Layout {
  width: number; height: number;
  /** Type and margins were designed at 1080 on the short side; multiply by this. */
  k: number;
  picture: Rect;
  /** The part of the picture that stays clear of the app's interface and the captions. Aim subjects here. */
  stage: Rect;
  /** The same while a headline or a step is up. */
  stageWithHook: Rect;
  hook: TextSpot; label: TextSpot;
  /**
   * `y` is the centre of the caption block and `alt` the next best place. The block is always centred on the canvas, `maxWidth`
   * wide; `wrap` is the width lines may really use at `y`, smaller where buttons cover the right side.
   */
  caption: { y: number; alt: number; maxWidth: number; wrap: number; maxLines: number };
  safe: Rect;
}

/** What part of the app covers this rectangle, in words, or null when it is clear. */
export function coveredBy(r: Rect, dest: Destination, width: number, height: number, slack = 4): string | null {
  const [x, y, w, h] = r;
  if (isPlatform(dest) && height > width) {
    const p = PLATFORMS[dest], kx = width / 1080, ky = height / 1920;
    if (y < p.safe.top * ky - slack) return `the ${p.name} header`;
    if (y + h > height - p.safe.bottom * ky + slack) return `the ${p.name} caption area`;
    if (x < p.safe.left * kx - slack) return 'the left edge';
    for (const o of p.overlay) if (o.kind === 'rail' && x < (o.x + o.w) * kx && x + w > o.x * kx + slack && y < (o.y + o.h) * ky && y + h > o.y * ky) return `the ${p.name} buttons on the right`;
    if (x + w > width * 0.965 + slack) return 'the right edge';
    return null;
  }
  const s = safeArea(dest, width, height);
  if (x < s.x - slack || y < s.y - slack || x + w > s.x + s.w + slack || y + h > s.y + s.h + slack) return 'the edge of the frame';
  return null;
}

/** Right-hand limit for content between two heights: the button rail only occupies part of the frame. */
export function rightLimit(dest: Destination, w: number, h: number, y0: number, y1: number, margin: number): number {
  let r = w - margin;
  if (isPlatform(dest) && h > w) for (const o of PLATFORMS[dest].overlay) if (o.kind === 'rail' && y0 < ((o.y + o.h) * h) / 1920 && y1 > (o.y * h) / 1920) r = Math.min(r, (o.x * w) / 1080 - 12);
  return r;
}

export function layoutFor(look: Look, dest: Destination, size: { width: number; height: number } = { width: 1080, height: 1920 }, placement: HookPlacement = look.framing.hook): Layout {
  const { width: w, height: h } = size;
  const k = Math.min(w, h) / 1080;
  const s = safeArea(dest, w, h);
  const top = s.y, bottom = s.y + s.h;
  const m = Math.max(72 * k, s.x);
  const kind = look.framing.layout;
  const align = look.type.hook.align;
  const spot = (x0: number, y: number, x1: number, maxHeight: number, maxLines: number, vertical: 0 | 0.5 | 1, a = align): TextSpot => {
    const ax = a === 'left' ? 0 : a === 'right' ? 1 : 0.5;
    return { x: Math.round(x0 + (x1 - x0) * ax), y: Math.round(y), anchor: [ax, vertical], align: a, maxWidth: Math.round(x1 - x0), maxHeight: Math.round(maxHeight), maxLines };
  };
  const cap = look.type.caption;
  const capLines = look.captions.preset === 'punchy' ? 1 : 2;
  const capHalf = (n: number) => (n * cap.size * cap.lineHeight * k) / 2 + (cap.box?.padY ?? 0) * k;
  const labelSpot = (x0: number, y: number, x1: number, v: 0 | 0.5 | 1 = 0) => spot(x0, y, x1, look.type.label.size * 2.6 * k, 2, v, look.type.label.align);
  const lowY = bottom - 24 * k - capHalf(2);
  /** Widest block, centred on the canvas, whose lines stay clear at this height. Includes the padding of a caption's panel. */
  const captionWidth = (y: number, left = Math.max(48 * k, s.x)) => {
    const r = rightLimit(dest, w, h, y - capHalf(2), y + capHalf(2), left);
    if (cap.align !== 'left') { const wide = Math.round(2 * Math.min(r - w / 2, w / 2 - left)); return { maxWidth: wide, wrap: wide }; }
    return { maxWidth: Math.round(w - 2 * left), wrap: Math.round(r - left) };
  };

  if (kind === 'bleed') {
    const capY = look.captions.y !== undefined ? Math.max(top + 24 * k + capHalf(2), Math.min(lowY, h * look.captions.y)) : look.captions.spot === 'edge' ? h * 0.63 : look.captions.spot === 'low' ? lowY : Math.min(lowY, h * 0.665);
    const right = (y0: number, y1: number) => rightLimit(dest, w, h, y0, y1, m);
    const y = placement === 'top' ? top + 44 * k : placement === 'centre' ? h * 0.4 : capY - capHalf(2) - 40 * k;
    const maxH = placement === 'lower' ? h * 0.3 : h * 0.24;
    const y0 = placement === 'top' ? y : placement === 'centre' ? y - maxH / 2 : y - maxH;
    const hook = spot(m, y, right(y0, y0 + maxH), maxH, 4, placement === 'top' ? 0 : placement === 'centre' ? 0.5 : 1);
    const label = placement === 'top' ? labelSpot(m, top + 44 * k, right(top, top + 200 * k)) : labelSpot(m, top + 36 * k, right(top, top + 200 * k));
    const stage: Rect = [0, top, w, Math.max(200 * k, capY - capHalf(2) - 20 * k - top)], under = y0 + maxH * 0.86;
    const stageWithHook: Rect = placement === 'lower' ? [0, top, w, y0 + maxH * 0.14 - top] : [0, under, w, Math.max(200 * k, bottom - under)];
    return { width: w, height: h, k, picture: [0, 0, w, h], stage, stageWithHook, hook, label, caption: { y: Math.round(capY), alt: Math.round(capY), ...captionWidth(capY), maxLines: capLines }, safe: [s.x, s.y, s.w, s.h] };
  }

  if (w > h * 1.15) {
    // Wide frames: words in a left column, picture on the right.
    const col = w * 0.42;
    const pic: Rect = kind === 'page' ? [col + m, 0, w - col - m, h] : kind === 'inset' ? [col + m, h * 0.11, w - col - m + 60 * k, h * 0.78] : [col + m, h * 0.1, w - col - 2 * m, h * 0.8];
    const hook = spot(m, h * 0.5, col, h * 0.6, 6, 0.5, 'left');
    const low = Math.round(bottom - capHalf(2) - 10 * k), head = look.captions.spot === 'headline';
    // Headline captions take the text column; the others run along the bottom, centred.
    const caption = head && cap.align === 'left' ? { y: Math.round(h * 0.5), alt: Math.round(h * 0.5), maxWidth: Math.round(w - 2 * m), wrap: Math.round(col - m), maxLines: 4 } : { y: low, alt: low, maxWidth: Math.round(w * 0.6), wrap: Math.round(w * 0.6), maxLines: 2 };
    return { width: w, height: h, k, picture: pic.map(Math.round) as Rect, stage: pic.map(Math.round) as Rect, stageWithHook: pic.map(Math.round) as Rect, hook, label: labelSpot(m, top + 10 * k, col), caption, safe: [s.x, s.y, s.w, s.h] };
  }

  if (kind === 'page') {
    const split = Math.round(h * (look.framing.split ?? 0.505));
    const y0 = split + 52 * k, y1 = bottom - 12 * k;
    const x1 = rightLimit(dest, w, h, y0, y1, m);
    const hook = spot(m, y0, x1, y1 - y0, 3, 0);
    const capY = y0 + look.type.label.size * 1.9 * k + capHalf(2);
    return { width: w, height: h, k, picture: [0, 0, w, split], stage: [0, top, w, split - top - 40 * k], stageWithHook: [0, top, w, split - top - 40 * k], hook, label: labelSpot(m, y0 - 10 * k, x1), caption: { y: Math.round(capY), alt: Math.round(split - capHalf(2) - 60 * k), ...captionWidth(capY, m), maxLines: 2 }, safe: [s.x, s.y, s.w, s.h] };
  }

  // Words above, picture below.
  const y0 = top + (kind === 'print' ? 30 : 44) * k;
  const split = Math.round(h * (kind === 'inset' ? 0.32 : kind === 'card' ? 0.3 : 0.315));
  const x1 = rightLimit(dest, w, h, y0, split, m);
  const hook = spot(m, y0, x1, split - y0 - 44 * k, 3, 0);
  const picture = (kind === 'inset' ? [44 * k, split, w - 88 * k, h - split + look.framing.radius * k * 1.5]
    : kind === 'card' ? [36 * k, split, w - 72 * k, h - split - 36 * k]
      : [w * 0.1 - 8 * k, split + 10 * k, w * 0.8, Math.min(w * 1.04, h - split - 90 * k)]).map(Math.round) as Rect;
  const capY = look.captions.spot === 'headline' ? (y0 + split - 44 * k) / 2 : lowY;
  const stageBottom = Math.min(picture[1] + picture[3], look.captions.spot === 'headline' ? bottom : lowY - capHalf(2) - 12 * k);
  const stage: Rect = [picture[0], picture[1], picture[2], Math.round(Math.max(200 * k, stageBottom - picture[1]))];
  return {
    width: w, height: h, k, picture, stage, stageWithHook: stage, hook, label: labelSpot(m, y0, x1),
    caption: { y: Math.round(capY), alt: Math.round(lowY), ...captionWidth(capY, cap.align === 'left' ? m : undefined), maxLines: 2 }, safe: [s.x, s.y, s.w, s.h],
  };
}

/** A type style designed at 1080, scaled to another canvas. */
export function scaleStyle(s: TextStyle, k: number): TextStyle {
  if (k === 1) return { ...s };
  return {
    ...s, size: s.size * k, // tracking is relative to the size already
    ...(s.stroke && { stroke: { ...s.stroke, width: s.stroke.width * k } }),
    ...(s.shadow && { shadow: { ...s.shadow, blur: s.shadow.blur * k, x: s.shadow.x * k, y: s.shadow.y * k } }),
    ...(s.box && { box: { ...s.box, padX: s.box.padX * k, padY: s.box.padY * k, radius: s.box.radius * k } }),
  };
}
