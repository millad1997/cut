/**
 * Where the page and the words sit for one shot. The page always fills its part of the frame at a size a phone can show, and the
 * words get a clean area of their own: on full-bleed looks the page's own ground colour is carried on above the subject, so the
 * site's headline is cropped away instead of being written over.
 */
import type { Capture, Rect, Vec3 } from '@cut/core';
import { rightLimit, unionRect, viewFor, type CutBuilder, type Recipe, type TextSpot } from '@cut/director';

/** One way of framing: a picture box, the camera in it, and where words go meanwhile. */
export interface Framing {
  /** Undefined = the look's own picture area, with its rounding, shadow and frame. */
  box: Rect | undefined; view: Vec3;
  /** Words area on the canvas while this framing is up. */
  words: Rect;
  /** Centre line for subtitles. */
  captionY: number;
  /** The subject is centred, not hung from the top edge of the picture. */
  close?: boolean;
}
export interface Cam { capture: Capture; ground: string | null }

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
  private get k(): number { return this.b.layout.k; }
  private get bottom(): number { const s = this.b.layout.safe; return s[1] + s[3]; }
  private get margin(): number { return Math.max(72 * this.k, this.b.layout.safe[0]); }

  /** Lays the ground for full-bleed looks. Every sequence of a cut needs its own, openings included. */
  paint(b: CutBuilder, seconds: number): void {
    if (!this.bleed) return;
    b.add('ground', { kind: 'texture', at: 0, dur: seconds, name: 'Page ground', texture: 'solid', colors: [this.ground], box: [b.width, b.height], transform: { x: b.width / 2, y: b.height / 2 } });
  }

  /** Wide frames: the picture stands beside a column of words. */
  private get beside(): Rect { const { b } = this, p = b.layout.picture, x = Math.round(b.width * 0.44); return p[0] ? p : [x, 0, b.width - x, b.height]; }
  private get column(): Rect { const h = this.b.height; return [96 * this.k, h * 0.16, this.beside[0] - 150 * this.k, h * 0.68]; }

  /** The subject under (or beside) a clear area for words. The subject's top edge sits right at the edge of the picture. */
  shared(target: Rect | Rect[], o: { pad?: number; /** Keeps the box of another shot, so the camera can travel between the two. */ like?: Framing } = {}): Framing {
    const { b, k } = this, r = unionRect(Array.isArray(target[0]) ? (target as Rect[]) : [target as Rect]), page = this.cam.capture.viewport, pad = o.pad ?? 7;
    const across = Math.min(page.width, Math.max(r[2] + pad * 2, (b.layout.picture[2] / page.dpr) / SHARP));
    if (this.wide) {
      const box = this.beside, w = Math.min(page.width, Math.max(across, ((r[3] + pad * 2) * box[2]) / box[3]));
      return { box: this.bleed ? box : undefined, view: this.lockTop(r, box, w, pad, true), words: this.column, captionY: b.layout.caption.y };
    }
    if (o.like?.box) { const box = o.like.box, short = r[3] + pad * 2 < (across * box[3]) / box[2]; return { ...o.like, view: this.lockTop(r, box, across, pad, short && !this.bleed) }; }
    if (this.bleed) {
      const top = b.layout.safe[1], height = (r[3] * b.width) / across, least = top + 370 * k, most = top + 500 * k;
      const split = Math.round(Math.min(most, Math.max(least, this.bottom - height - 24 * k))), box: Rect = [0, split, b.width, b.height - split];
      return { box, view: this.lockTop(r, box, across, pad), words: [this.margin, top + 40 * k, b.width - 2 * this.margin, split - top - 64 * k], captionY: top + 40 * k + (split - top - 64 * k) / 2 };
    }
    if (this.kind === 'page') {
      // The page takes as much height as its subject needs; the words below keep room for two large lines.
      const split = Math.round(Math.min(this.bottom - 330 * k, Math.max(b.height * 0.46, ((r[3] + pad * 2) * b.width) / across))), box: Rect = [0, 0, b.width, split], y = split + 46 * k;
      return { box, view: this.lockTop(r, box, across, pad), words: [this.margin, y, rightLimit(b.destination, b.width, b.height, y, this.bottom, this.margin) - this.margin, this.bottom - y], captionY: y + (this.bottom - y) * 0.36 };
    }
    const box = b.layout.picture, stage = b.stage();
    const v = r[3] * (box[2] / across) > stage[3] ? this.lockTop(r, box, across, pad) : viewFor(r, [box[2], box[3]], { page, pad, stage, minWidth: across });
    const [hx, hy, hw] = [b.layout.hook.x - b.layout.hook.maxWidth * b.layout.hook.anchor[0], b.layout.hook.y, b.layout.hook.maxWidth];
    return { box: undefined, view: v, words: [hx, hy, hw, box[1] - hy - 40 * k], captionY: b.layout.caption.y };
  }
  private lockTop(r: Rect, box: Rect, across: number, pad: number, centre = false): Vec3 {
    const page = this.cam.capture.viewport, high = (across * box[3]) / box[2], cx = Math.min(page.width - across / 2, Math.max(across / 2, r[0] + r[2] / 2));
    const top = centre && r[3] + pad * 2 < high ? r[1] + r[3] / 2 - high / 2 : r[1] - pad;
    // Past the end of the page its own colour carries on, which is better than slicing whatever stands above the subject.
    return [round(cx), round(Math.max(top, 0) + high / 2), round(across)];
  }

  /** Where a slow move into a framing starts: a little further out where the page has room, a little closer where it has not. The top edge stays put. */
  approach(fr: Framing, k = 1.07): Vec3 {
    const page = this.cam.capture.viewport, [x, y, w] = fr.view, box = fr.box ?? this.b.layout.picture, tall = box[3] / box[2], w2 = w * k <= page.width ? w * k : w * 0.98, locked = !!fr.box && !fr.close;
    return [round(Math.min(page.width - w2 / 2, Math.max(w2 / 2, x))), round(locked ? y + ((w2 - w) * tall) / 2 : y), round(w2)];
  }
  /** One thing, as large as it stays sharp, in the middle of the clear part of the frame. */
  close(target: Rect | Rect[], o: { pad?: number; least?: number } = {}): Framing {
    const { b } = this, page = this.cam.capture.viewport;
    const box: Rect = this.wide && this.bleed ? [0, 0, b.width, b.height] : this.kind === 'page' && !this.wide ? [0, 0, b.width, this.pageSplit] : b.layout.picture;
    const stage: Rect = this.kind === 'page' && !this.wide ? [0, b.layout.safe[1] * 0.5, box[2], box[3] - b.layout.safe[1] * 0.5 - 30 * this.k] : b.stage();
    const minWidth = Math.max(o.least ?? 0, box[2] / page.dpr / SHARP);
    const view = viewFor(target, [box[2], box[3]], { page, pad: o.pad ?? 26, stage, minWidth });
    const custom = this.kind === 'page' && !this.wide;
    return { close: true, box: custom ? box : undefined, view, words: this.wordsBelow(box), captionY: custom ? box[3] + 46 * this.k + (this.bottom - box[3] - 46 * this.k) * 0.36 : b.layout.caption.y };
  }
  private pageSplit = 0;
  /** Close shots keep the division of the frame that the cut's main shared shot has. */
  settle(fr: Framing): void { if (fr.box) this.pageSplit = fr.box[1] + fr.box[3]; }
  /** Height in page pixels that stays clear of the app's own interface when a subject this wide is on screen. */
  roomFor(r: Rect): number { const fr = this.shared(r), box = fr.box ?? this.b.layout.picture; return ((Math.min(box[1] + box[3], this.wide ? Infinity : this.bottom) - box[1]) * fr.view[2]) / box[2] - 10; }
  private wordsBelow(box: Rect): Rect {
    const { b, k } = this;
    if (this.kind === 'page') { const y = box[3] + 46 * k; return [this.margin, y, rightLimit(b.destination, b.width, b.height, y, this.bottom, this.margin) - this.margin, this.bottom - y]; }
    if (this.wide) return this.column;
    if (this.bleed) { const top = b.layout.safe[1] + 40 * k; return [this.margin, top, b.width - 2 * this.margin, 360 * k]; }
    const h = b.layout.hook; return [h.x - h.maxWidth * h.anchor[0], h.y, h.maxWidth, b.layout.picture[1] - h.y - 40 * k];
  }

  /** A text spot that fills a words area the way this look sets its headlines. */
  spot(words: Rect, o: { lines?: number; v?: 0 | 0.5 | 1 } = {}): Partial<TextSpot> {
    const align = this.recipe.look.type.hook.align, ax = align === 'left' ? 0 : align === 'right' ? 1 : 0.5, v = o.v ?? (this.wide ? 0.5 : 0);
    return { x: Math.round(words[0] + words[2] * ax), y: Math.round(words[1] + words[3] * v), anchor: [ax, v], align, maxWidth: Math.round(words[2]), maxHeight: Math.round(words[3]), maxLines: o.lines ?? (this.wide ? 6 : 4) };
  }
}
const round = (v: number) => Math.round(v * 100) / 100;
