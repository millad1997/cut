/**
 * Where the page and the words sit for one shot. The page always fills its part of the frame at a size a phone can show, and the
 * words get a clean area of their own: on full-bleed looks the page's own ground colour is carried on above the subject, so the
 * site's headline is cropped away instead of being written over.
 */
import type { Capture, Rect, Vec3 } from '@cut/core';
import { rightLimit, unionRect, viewFor, type CutBuilder, type Recipe, type TextSpot, type ViewKey } from '@cut/director';

/** One way of framing: a picture box, the camera in it, and where words go meanwhile. */
export interface Framing {
  /** Undefined = the look's own picture area, with its rounding, shadow and frame. */
  box: Rect | undefined; view: Vec3;
  /** Words area on the canvas while this framing is up. */
  words: Rect;
  /** The subject is centred, not hung from the top edge of the picture. */
  close?: boolean;
}
export interface Cam { capture: Capture; ground: string | null; /** The page's colour at its lower edge, for pictures that reach past it. */ foot: string | null }

/** More enlargement than this turns the page's type soft. */
const SHARP = 1.7;
export class Framer {
  readonly b: CutBuilder; readonly recipe: Recipe; readonly cam: Cam;
  readonly wide: boolean;
  private readonly kind: string;
  constructor(b: CutBuilder, recipe: Recipe, cam: Cam) { this.b = b; this.recipe = recipe; this.cam = cam; this.kind = recipe.look.framing.layout; this.wide = b.width > b.height; }

  get bleed(): boolean { return this.kind === 'bleed'; }
  /** Canvas colour behind the words on full-bleed looks. */
  get ground(): string { return this.cam.ground ?? this.recipe.look.palette.ground; }
  /** What carries on below the end of the page. */
  get foot(): string { return this.cam.foot ?? this.ground; }
  private get k(): number { return this.b.layout.k; }
  private get bottom(): number { const s = this.b.layout.safe; return s[1] + s[3] - 14 * this.k; }
  /** Page looks run to the top of the frame, but the app writes its own name there. The page starts just under it. */
  private get head(): number { return this.kind === 'page' && !this.wide ? Math.round(Math.max(0, this.b.layout.safe[1] - 40 * this.k)) : 0; }
  private get margin(): number { return Math.max(72 * this.k, this.b.layout.safe[0]); }

  /** Carries the page's own colour on where the page itself is cropped away. Every sequence of a cut needs its own, openings included. */
  paint(b: CutBuilder, seconds: number, /** Stretches in which the page does not reach up to the band above it. */ bare: { from: number; to: number }[] = []): void {
    const high = this.bleed ? b.height : this.head ? this.head + 2 : 0;
    let from = 0;
    const fill = (to: number, color = this.ground) => { if (high && to - from > 0.02) b.add('ground', { kind: 'texture', at: from, dur: to - from, name: 'Page ground', texture: 'solid', colors: [color], box: [b.width, high], transform: { x: b.width / 2, y: high / 2 } }); from = Math.max(from, to); };
    if (!this.bleed) for (const x of bare) { fill(x.from); fill(x.to, this.recipe.look.palette.ground); }
    fill(seconds);
  }

  /** Wide frames: the picture stands beside a column of words. */
  private get beside(): Rect { const { b } = this, p = b.layout.picture, x = Math.round(b.width * 0.44); return p[0] ? p : [x, 0, b.width - x, b.height]; }
  private get column(): Rect { const h = this.b.height; return [96 * this.k, h * 0.16, this.beside[0] - 150 * this.k, h * 0.68]; }

  /** The subject under (or beside) a clear area for words. The subject's top edge sits right at the edge of the picture. */
  shared(target: Rect | Rect[], o: { pad?: number; /** Keeps the box of another shot, so the camera can travel between the two. */ like?: Framing; /** A line or two of the page with our words as the main thing: the two meet in the middle of the frame instead of leaving its lower half empty. */ low?: boolean } = {}): Framing {
    const { b, k } = this, r = unionRect(Array.isArray(target[0]) ? (target as Rect[]) : [target as Rect]), page = this.cam.capture.viewport, pad = o.pad ?? 7;
    const across = Math.min(page.width, Math.max(r[2] + pad * 2, (b.layout.picture[2] / page.dpr) / SHARP));
    if (this.wide) {
      const box = this.beside, w = Math.min(page.width, Math.max(across, ((r[3] + pad * 2) * box[2]) / box[3]));
      return { box: this.bleed ? box : undefined, view: this.lockTop(r, box, w, pad, true), words: this.column };
    }
    if (o.like?.box) { return { ...o.like, view: this.lockTop(r, o.like.box, across, pad) }; }
    if (this.bleed) {
      const top = b.layout.safe[1], height = (r[3] * b.width) / across, least = top + 370 * k, most = top + (o.low ? 640 : 500) * k;
      const split = Math.round(Math.min(most, Math.max(least, this.bottom - height - 24 * k))), box: Rect = [0, split, b.width, b.height - split];
      return { box, view: this.lockTop(r, box, across, pad), words: [this.margin, top + 40 * k, b.width - 2 * this.margin, split - top - 64 * k] };
    }
    if (this.kind === 'page') {
      // The page takes as much height as its subject needs; the words below keep room for two large lines and a name.
      const split = Math.round(Math.min(this.bottom - 290 * k, Math.max(b.height * 0.46, this.head + ((r[3] + pad * 2) * b.width) / across))), box: Rect = [0, this.head, b.width, split - this.head], y = split + 46 * k;
      return { box, view: this.lockTop(r, box, across, pad), words: [this.margin, y, rightLimit(b.destination, b.width, b.height, y, this.bottom, this.margin) - this.margin, this.bottom - y] };
    }
    const box = b.layout.picture;
    const [hx, hy, hw] = [b.layout.hook.x - b.layout.hook.maxWidth * b.layout.hook.anchor[0], b.layout.hook.y, b.layout.hook.maxWidth];
    return { box: undefined, view: this.lockTop(r, box, across, pad), words: [hx, hy, hw, box[1] - hy - 40 * k] };
  }
  private lockTop(r: Rect, box: Rect, across: number, pad: number, centre = false): Vec3 {
    const page = this.cam.capture.viewport, high = (across * box[3]) / box[2], cx = Math.min(page.width - across / 2, Math.max(across / 2, r[0] + r[2] / 2));
    const top = centre && r[3] + pad * 2 < high ? r[1] + r[3] / 2 - high / 2 : r[1] - pad;
    // Past the end of the page its own colour carries on, which is better than slicing whatever stands above the subject.
    return [round(cx), round(Math.max(top, 0) + high / 2), round(across)];
  }

  /** Where a slow move into a framing starts: a little further out where the page has room, a little closer where it has not. The top edge stays put. */
  approach(fr: Framing, k = 1.07): Vec3 {
    const page = this.cam.capture.viewport, [x, y, w] = fr.view, box = fr.box ?? this.b.layout.picture, tall = box[3] / box[2], w2 = w * k <= page.width ? w * k : w * (1 - Math.min(0.1, (k - 1) * 0.6)), locked = !!fr.box && !fr.close;
    // Coming in from closer, the left edge stays too: that is where lines of text begin.
    const cx = w2 < w ? x - (w - w2) / 2 : x;
    return [round(Math.min(page.width - w2 / 2, Math.max(w2 / 2, cx))), round(locked ? y + ((w2 - w) * tall) / 2 : y), round(w2)];
  }
  /** The very first picture of an opening on this framing. A loop ends on it. */
  outset(fr: Framing): Vec3 { return this.arrive(fr, 2)[0].view; }
  /**
   * Camera for the first picture of a cut: it lands in the first half second, which is when people decide whether anything is
   * happening here, then keeps creeping until it stands where the next shot begins.
   */
  arrive(fr: Framing, until: number, k = 1.2): ViewKey[] {
    const rest = this.approach(fr, 1.035), land = Math.min(0.6, until * 0.4);
    return [{ t: 0, view: this.approach(fr, k), ease: 'outCubic' }, { t: land, view: rest, ease: 'linear' }, { t: until, view: fr.view }];
  }
  /** One thing, as large as it stays sharp, in the middle of the clear part of the frame. */
  close(target: Rect | Rect[], o: { pad?: number; least?: number; /** An answer in its own panel: the picture begins just above the panel instead of slicing whatever stands over it. */ panel?: boolean } = {}): Framing {
    const { b, k } = this, page = this.cam.capture.viewport, custom = this.kind === 'page' && !this.wide;
    const box: Rect = this.wide && this.bleed ? [0, 0, b.width, b.height] : custom ? [0, this.head, b.width, this.pageSplit - this.head] : b.layout.picture;
    const stage: Rect = custom ? [0, 0, box[2], box[3] - 30 * k] : b.stage();
    const minWidth = Math.max(o.least ?? 0, box[2] / page.dpr / SHARP);
    const view = viewFor(target, [box[2], box[3]], { page, pad: o.pad ?? 26, stage, minWidth }), r = unionRect(Array.isArray(target[0]) ? (target as Rect[]) : [target as Rect]), px = box[2] / view[2];
    if (!this.bleed && !this.wide && o.panel) view[1] = round(Math.max(0, r[1] - 30) + box[3] / px / 2);
    return { close: true, box: custom ? box : undefined, view, words: this.wordsBelow(box, [box[1] + (r[1] - view[1]) * px + box[3] / 2, r[3] * px]) };
  }
  private pageSplit = 0;
  /** Close shots keep the division of the frame that the cut's main shared shot has. */
  settle(fr: Framing): void { if (fr.box) this.pageSplit = fr.box[1] + fr.box[3]; }
  /** Height in page pixels that stays clear of the app's own interface when a subject this wide is on screen. */
  roomFor(r: Rect): number { const fr = this.shared(r), box = fr.box ?? this.b.layout.picture; return ((Math.min(box[1] + box[3], this.wide ? Infinity : this.bottom) - box[1]) * fr.view[2]) / box[2] - 10; }
  private wordsBelow(box: Rect, /** Top and height of the subject on the canvas. */ [top, high]: [number, number]): Rect {
    const { b, k } = this;
    if (this.wide) return this.column;
    if (this.kind === 'page') { const y = box[1] + box[3] + 46 * k; return [this.margin, y, rightLimit(b.destination, b.width, b.height, y, this.bottom, this.margin) - this.margin, this.bottom - y]; }
    if (this.bleed) {
      // The words stop above the subject. Near the top of a page there may be no room for that, and they go under it.
      const y = b.layout.safe[1] + 40 * k, tall = 360 * k, room = Math.min(tall, top - y - 50 * k), under = top + high + 70 * k;
      return room >= 200 * k || under + tall > this.bottom ? [this.margin, y, b.width - 2 * this.margin, Math.max(200 * k, room)] : [this.margin, under, b.width - 2 * this.margin, tall];
    }
    const h = b.layout.hook; return [h.x - h.maxWidth * h.anchor[0], h.y, h.maxWidth, b.layout.picture[1] - h.y - 40 * k];
  }

  /** A text spot that fills a words area the way this look sets its headlines. */
  spot(words: Rect, o: { lines?: number; v?: 0 | 0.5 | 1 } = {}): Partial<TextSpot> {
    const align = this.recipe.look.type.hook.align, ax = align === 'left' ? 0 : align === 'right' ? 1 : 0.5, v = o.v ?? (this.wide ? 0.5 : 0);
    return { x: Math.round(words[0] + words[2] * ax), y: Math.round(words[1] + words[3] * v), anchor: [ax, v], align, maxWidth: Math.round(words[2]), maxHeight: Math.round(words[3]), maxLines: o.lines ?? (this.wide ? 6 : 4) };
  }
}
const round = (v: number) => Math.round(v * 100) / 100;
