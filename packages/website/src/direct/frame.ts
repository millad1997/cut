/**
 * Where the page and the words sit for one shot. Every crop is chosen by what stands on the page at that moment: the edges of the
 * picture fall between things, lines of type are always whole, and the subject stays clear of the app's own interface. Words get
 * an area of their own: on full-bleed looks the page's ground carries on above the subject, elsewhere the look has room for them.
 */
import type { Capture, Rect, Vec3 } from '@cut/core';
import { contrast, rightLimit, unionRect, type CutBuilder, type Recipe, type TextSpot, type ViewKey } from '@cut/director';
import { looksWrong, see, slicedBy, type Seen } from './see.ts';

/** One way of framing: a picture box, the camera in it, and where words go meanwhile. */
export interface Framing {
  /** Undefined = the look's own picture area, with its rounding, shadow and frame. */
  box: Rect | undefined; view: Vec3;
  /** Words area on the canvas while this framing is up. */
  words: Rect;
  /** The subject is centred, not hung from the top edge of the picture. */
  close?: boolean;
  /** A second part of the same page, right below the first: two things that belong together and stand too far apart for one picture. */
  under?: { box: Rect; view: Vec3 };
  /** The page's own colour along the top edge of the picture, and at its sides. */
  ground: string; matte: string;
  /** The words are the picture here, and are set larger than beside one. */ large?: boolean;
}

/** One film with everything measured in it that framing needs. */
export class Cam {
  readonly capture: Capture;
  private readonly seen: { t: number; s: Seen }[];
  private constructor(capture: Capture, seen: { t: number; s: Seen }[]) { this.capture = capture; this.seen = seen; }
  static async of(projectDir: string, c: Capture, moments: number[]): Promise<Cam> {
    const at = [...new Set([0, ...moments])].sort((a, b) => a - b), seen: { t: number; s: Seen }[] = [];
    for (const t of at) seen.push({ t, s: await see(projectDir, c, t) });
    return new Cam(c, seen);
  }
  /** What stood on the page at the last measured moment before `sec`. */
  at(sec: number): Seen { return (this.seen.findLast((x) => x.t <= sec + 1e-3) ?? this.seen[0]).s; }
  /** Everything that stands there at any of these moments: a row that is pale at first and dark once chosen may not be sliced then either. */
  during(moments: number | number[]): Seen {
    if (typeof moments === 'number') return this.at(moments);
    const all = [...new Set(moments.map((t) => this.at(t)))];
    return all.length === 1 ? all[0] : { ...all[0], things: all.flatMap((s) => s.things) };
  }
  get ground(): string { return this.at(0).rows[2]?.color ?? '#ffffff'; }
  get foot(): string { return this.at(0).rows.at(-6)?.color ?? this.ground; }
}

/** More enlargement than this turns the page's type soft. */
const SHARP = 1.7;
/** Breathing room that has to be left between the edge of the picture and a line of type, as a share of its width. */
const MARGIN = 0.035;
/** Room between the edge of the picture and a panel that is seen from its side, in page pixels. */
const CLEAR = 10;
export interface Weights { top: number; bottom: number; /** Page row from which on the app's own interface covers the picture: what is cut there matters less. */ covered?: number }
/** How bad a crop looks: a line of type cut through is worst, a shape that just misses the edge comes next, tight margins last. */
export function price(seen: Seen, [x0, y0, w, h]: Rect, k: Weights): number {
  const x1 = x0 + w, y1 = y0 + h, m = w * 0.012, l = x0 <= 0 ? x0 : x0 + m, r = x1 >= seen.width ? x1 : x1 - m;
  let n = 0;
  for (const { rect: [x, y, tw, th], kind } of seen.things) {
    if (x + tw <= x0 || x >= x1 || y + th <= y0 || y >= y1) continue;
    const type = kind === 'type', dim = y > (k.covered ?? Infinity) ? 0.7 : 1, out = Math.max(l - x, x + tw - r), up = y0 - y, down = y + th - y1, seenV = Math.min(1, (Math.min(y1, y + th) - Math.max(y0, y)) / th);
    if (seenV > 0.2) {
      if (out > 0.5) {
        const lost = out / tw;
        if (type) n += (1 - lost) * tw > 0.4 ? 9 * dim : 0;
        else if (th > 4) n += dim * ((1 - lost) * tw < 12 ? 2 : lost < 0.32 ? 6 : tw / th > 6 && th < 50 ? 5 : 0.7);
      } else if (type && Math.min(x - x0, x1 - x - tw) < w * MARGIN) n += 1.5 * dim;
    }
    if (up > 0.5) n += k.top * (type ? 9 : th > 60 ? (up / th < 0.15 ? 1.2 : 0.6) : th > 4 ? 3 : 0);
    if (down > 0.5) n += k.bottom * (type ? (down / th < 0.985 ? 6 : 0) : th > 60 ? 0.4 : th > 4 ? 2 : 0);
  }
  // Type that only just fits looks as if it did not.
  for (const { rect: [x, y, tw, th], kind } of seen.things) if (kind === 'type' && x + tw > x0 && x < x1) { const under = y1 - y - th, over = y - y0; if (under >= -0.5 && under < 6) n += 2.5 * k.bottom; if (over >= -0.5 && over < 4) n += 2 * k.top; }
  for (const [from, to] of seen.joins) { if (y1 > from && y1 < to + 1) n += 3 * k.bottom; if (y0 > from - 1 && y0 < to) n += 2 * k.top; }
  return n;
}
const round = (v: number) => Math.round(v * 100) / 100;
const rectOf = (t: Rect | Rect[]): Rect => unionRect(Array.isArray(t[0]) ? (t as Rect[]) : [t as Rect]);
const steps = (from: number, to: number, by: number): number[] => { const out: number[] = []; for (let v = from; v <= to + 1e-6; v += by) out.push(v); return out.length ? out : [from]; };

export interface ShareOptions {
  /** Film second whose picture this is, or several when it changes while the shot is up. */ sec: number | number[];
  pad?: number;
  /** Keeps the box of another shot, so the camera can travel between the two. */ like?: Framing;
  /** A line or two of the page with our words as the main thing: the two meet in the middle of the frame instead of leaving its lower half empty. */ low?: boolean;
  /** Never closer than this many CSS pixels across. */ least?: number;
  /** The subject is an illustration: a crop may go through what is drawn in it, but still not through type. */ drawn?: boolean;
  /** Only type matters: what else stands around may be cut. */ typeOnly?: boolean;
  /** In the middle of the picture instead of at its top. */ centre?: boolean;
}

export class Framer {
  readonly b: CutBuilder; readonly recipe: Recipe; readonly cam: Cam;
  readonly wide: boolean;
  private readonly kind: string;
  constructor(b: CutBuilder, recipe: Recipe, cam: Cam) { this.b = b; this.recipe = recipe; this.cam = cam; this.kind = recipe.look.framing.layout; this.wide = b.width > b.height; }

  get bleed(): boolean { return this.kind === 'bleed'; }
  /** The picture reaches the top of the frame and the words stand below it. */
  get page(): boolean { return this.kind === 'page' && !this.wide; }
  private get k(): number { return this.b.layout.k; }
  private get safeTop(): number { return this.b.layout.safe[1]; }
  private get bottom(): number { const s = this.b.layout.safe; return s[1] + s[3] - 14 * this.k; }
  private get margin(): number { return Math.max(72 * this.k, this.b.layout.safe[0]); }
  /** Where the app writes its own name on pictures that run to the top of the frame: the subject begins below it. */
  private get head(): number { return Math.round(Math.max(0, this.safeTop - 50 * this.k)); }

  /** Wide frames: the picture stands beside a column of words. */
  private get beside(): Rect { const { b } = this, p = b.layout.picture, x = Math.round(b.width * 0.44); return p[0] ? p : [x, 0, b.width - x, b.height]; }
  private get column(): Rect { const h = this.b.height; return [96 * this.k, h * 0.16, this.beside[0] - 150 * this.k, h * 0.68]; }
  private wordsUnder(split: number): Rect { const y = split + 46 * this.k, { b } = this; return [this.margin, y, rightLimit(b.destination, b.width, b.height, y, this.bottom, this.margin) - this.margin, this.bottom - y]; }

  /** Widths worth trying. Past the page's own width its ground carries on at the sides, where that is one plain colour. */
  private widths(r: Rect, boxW: number, pad: number, least: number, seen: Seen, from: number, to: number): number[] {
    const min = Math.min(seen.width, Math.max(r[2] + pad * 2, least, boxW / this.cam.capture.viewport.dpr / SHARP)), side = seen.rows[Math.max(0, Math.round(from))]?.edge;
    const plain = !!side && seen.rows.slice(Math.max(0, Math.round(from)), Math.round(to)).every((x) => x.edge === side);
    return [...steps(min, seen.width, 4), seen.width, ...(plain ? steps(seen.width + 8, seen.width * 1.32, 8) : [])];
  }
  private lefts(r: Rect, w: number, pad: number, page: number): number[] {
    if (w >= page) return [(page - w) / 2];
    const a = Math.max(0, r[0] + r[2] + pad - w), z = Math.min(page - w, r[0] - pad), lo = Math.min(a, z), hi = Math.max(a, z);
    return [...steps(lo, hi, Math.max(2, (hi - lo) / 12)), hi];
  }
  private sideColour(seen: Seen, y: number): string { return seen.rows[Math.min(seen.rows.length - 1, Math.max(0, Math.round(y)))].edge ?? this.cam.foot; }

  /** The subject under (or beside, or above) a clear area for words. */
  shared(target: Rect | Rect[], o: ShareOptions): Framing {
    const { b, k } = this, r = rectOf(target), pad = o.pad ?? 7, all = this.cam.during(o.sec), seen: Seen = o.typeOnly ? { ...all, things: all.things.filter((t) => t.kind === 'type') } : o.drawn ? { ...all, things: all.things.filter((t) => t.kind === 'type' && (t.rect[1] > r[1] + r[3] || t.rect[1] + t.rect[3] < r[1])) } : all, page = seen.width, W = b.width;
    let best: { cost: number; f: Framing } | null = null;
    const keep = (cost: number, f: () => Framing) => { if (!best || cost < best.cost - 1e-6) best = { cost, f: f() }; };
    const wider = (w: number, want: number) => (w > page ? 0.6 + (w / page - 1) * 9 : 0) + (Math.min(w, page) / want - 1) * 7;
    const aside = (x: number, w: number) => Math.abs(x + w / 2 - r[0] - r[2] / 2) / 90;

    if (this.wide || !(this.bleed || this.page)) {
      const box = this.wide ? this.beside : b.layout.picture, high = this.wide ? box[3] : Math.min(box[1] + box[3], this.bottom) - box[1], tall = this.wide ? box[3] : box[3] - Math.max(0, box[1] + box[3] - b.height), words = this.wide ? this.column : this.headline;
      const ws = this.widths(r, box[2], pad, o.least ?? 0, seen, r[1], r[1] + r[3]), want = ws[0];
      for (const w of ws) for (const x of this.lefts(r, w, pad, page)) {
        const px = box[2] / w, h = r[3] * px, over = Math.max(0, h + 2 * pad * px - high), middle = this.wide || !!o.centre, ideal = middle ? (high - h) / 2 : pad * px;
        for (const gap of middle ? steps(pad - 40, pad + 46, 2) : steps(pad, pad + 46, 2)) {
          const y = middle ? r[1] - Math.max(pad, ideal / px - gap + pad) : r[1] - gap;
          const cost = price(seen, [x, y, w, tall / px], { top: 1, bottom: this.wide ? 1 : 0.15, covered: y + high / px }) + wider(w, want) + aside(x, w) + over / 50 + Math.abs(gap - pad) / 26 + (y < 0 ? 1 : 0);
          keep(cost, () => ({ box: this.wide && this.bleed ? box : undefined, view: this.view(x, y, w, box), words, ground: this.recipe.look.palette.ground, matte: this.sideColour(seen, r[1]) }));
        }
      }
      return best!.f;
    }
    if (this.page) {
      // The page takes three fifths of the frame or more; the words below keep room for two large lines.
      const last = this.bottom - 262 * k, splits = o.like?.box ? [o.like.box[3]] : steps(Math.min(last, b.height * 0.6), last, 14 * k), ws = this.widths(r, W, pad, o.least ?? 0, seen, r[1], r[1] + r[3]), want = ws[0];
      for (const split of splits) for (const w of ws) for (const x of this.lefts(r, w, pad, page)) {
        const px = W / w, h = r[3] * px, over = Math.max(0, h + 24 * k - (split - this.head)), ideal = this.head + Math.max(0, (split - this.head - h) * 0.42);
        for (const top of steps(this.head - 40 * k, Math.max(this.head, Math.min(ideal + 180 * k, split - h - 12 * k)), 10 * k)) {
          const y = r[1] - top / px, cost = price(seen, [x, y, w, split / px], { top: 0.9, bottom: 1 }) + wider(w, want) + aside(x, w) + over / 50 + Math.abs(top - ideal) / (150 * k);
          keep(cost, () => ({ box: [0, 0, W, Math.round(split)], view: this.view(x, y, w, [0, 0, W, Math.round(split)]), words: this.wordsUnder(split), ground: this.recipe.look.palette.ground, matte: this.sideColour(seen, r[1]) }));
        }
      }
      return best!.f;
    }
    const least = this.safeTop + 340 * k, most = this.safeTop + (o.low ? 640 : 500) * k, ws = this.widths(r, W, pad, o.least ?? 0, seen, r[1] - 40, r[1] + r[3]), want = ws[0];
    for (const w of ws) for (const x of this.lefts(r, w, pad, page)) {
      const px = W / w;
      for (const gap of steps(pad, pad + 40, 2)) {
        const y = r[1] - gap, high = (r[3] + gap) * px, split = o.like?.box ? o.like.box[1] : Math.round(Math.min(most, Math.max(least, this.bottom - high - 20 * k))), over = Math.max(0, split + high - this.bottom), row = seen.rows[Math.max(0, Math.round(y))];
        const cost = price(seen, [x, y, w, (b.height - split) / px], { top: 1, bottom: 0.1, covered: y + (this.bottom - split) / px }) + (1 - row.share) * 12 + wider(w, want) + aside(x, w) + over / 110 + Math.max(0, split + high - b.height) / 12 + (gap - pad) / 26 + (y < 0 ? 1 : 0);
        keep(cost, () => { const box: Rect = [0, split, W, b.height - split]; return { box, view: this.view(x, y, w, box), words: [this.margin, this.safeTop + 40 * k, W - 2 * this.margin, split - this.safeTop - 64 * k], ground: row.color, matte: this.sideColour(seen, r[1]) }; });
      }
    }
    return best!.f;
  }
  private view(x: number, y: number, w: number, box: Rect): Vec3 { return [round(x + w / 2), round(y + (w * box[3]) / box[2] / 2), round(w)]; }
  private get headline(): Rect { const h = this.b.layout.hook, x = h.x - h.maxWidth * h.anchor[0]; return [x, h.y, h.maxWidth, this.b.layout.picture[1] - h.y - 40 * this.k]; }

  /** Two parts of the page in one picture, the space between them left out when it would push one of them off the frame. */
  joined(one: Rect, two: Rect, o: ShareOptions): Framing {
    const [a, z] = one[1] <= two[1] ? [one, two] : [two, one], both = unionRect([a, z]), seen = this.cam.during(o.sec), room = this.roomFor(both, Array.isArray(o.sec) ? o.sec[0] : o.sec);
    if (both[3] <= room || this.wide || !(this.bleed || this.page) || z[1] - (a[1] + a[3]) < 24) return this.shared(both, o);
    const { b, k } = this, W = b.width, w = seen.width, px = W / w, clear = (y: number, way: -1 | 1, reach: number): number => { for (let d = 0; d <= reach; d++) { const at = Math.round(y + way * d); if (at < 0 || at >= seen.rows.length) break; if (seen.rows[at].share > 0.985 && !seen.things.some(({ rect: t }) => t[3] > 3 && t[1] < at && t[1] + t[3] > at + 1)) return at; } return y; };
    const a0 = clear(a[1] - 6, -1, 36), a1 = clear(a[1] + a[3] + 8, 1, 14), z0 = Math.max(a1, clear(z[1] - 10, -1, 24)), high = (a1 - a0) * px, low = (z[1] + z[3] - z0) * px;
    if (this.page) {
      const split = o.like?.box ? o.like.box[3] : Math.round(Math.min(this.bottom - 262 * k, Math.max(b.height * 0.6, this.head + high + low + 24 * k))), first: Rect = [0, 0, W, Math.round(this.head + high)], second: Rect = [0, first[3], W, split - first[3]];
      // What stands above the first part may show, but not half of it.
      const extra = steps(0, Math.max(0, split - first[3] - low - 12 * k), 6 * k).map((v) => ({ v, cost: price(seen, [0, a1 - (first[3] + v) / px, w, 8], { top: 1, bottom: 0 }) + v / (160 * k) })).reduce((m, z) => (z.cost < m.cost ? z : m)).v;
      first[3] = second[1] = Math.round(first[3] + extra); second[3] = split - first[3];
      return { box: first, view: this.view(0, a1 - first[3] / px, w, first), words: this.wordsUnder(split), ground: this.recipe.look.palette.ground, matte: this.sideColour(seen, a0), under: { box: second, view: this.view(0, z0, w, second) } };
    }
    const least = this.safeTop + 340 * k, split = Math.round(Math.min(this.safeTop + 500 * k, Math.max(least, this.bottom - high - low - 20 * k))), first: Rect = [0, split, W, Math.round(high)], y2 = split + first[3], second: Rect = [0, y2, W, b.height - y2];
    return { box: first, view: this.view(0, a0, w, first), words: [this.margin, this.safeTop + 40 * k, W - 2 * this.margin, split - this.safeTop - 64 * k], ground: seen.rows[a0].color, matte: this.sideColour(seen, a0), under: { box: second, view: this.view(0, z0, w, second) } };
  }

  /** A heading of the page at the end of the picture, with our words right under it: the page asks, and what follows answers. */
  headed(r: Rect, o: { sec: number; like?: Framing }): Framing {
    const { b, k } = this, W = b.width;
    if (this.wide || !(this.bleed || this.page)) return this.shared(r, { ...o, low: true });
    const seen = this.cam.at(o.sec), px = W / seen.width, row = seen.rows[Math.max(0, Math.round(r[1] - 6))], pad = 14, matte = this.sideColour(seen, r[1]);
    if (this.page) { const box: Rect = o.like?.box ?? [0, 0, W, Math.round(b.height * 0.6)]; return { box, view: this.view(0, r[1] + r[3] + pad - box[3] / px, seen.width, box), words: this.wordsUnder(box[3]), ground: this.recipe.look.palette.ground, matte }; }
    const box: Rect = [0, Math.round(this.safeTop + (this.bottom - this.safeTop) * 0.17), W, Math.round((r[3] + 2 * pad) * px)], y = box[1] + box[3] + 30 * k;
    return { box, view: this.view(0, r[1] - pad, seen.width, box), words: [this.margin, y, rightLimit(b.destination, W, b.height, y, y + 620 * k, this.margin) - this.margin, 620 * k], ground: row.color, matte, large: true };
  }

  /** The same picture in two parts that meet at a page row nothing crosses, so that each can run in its own time. Null where the look rounds its picture. */
  parted(fr: Framing, above: Rect, below: Rect, sec: number): Framing | null {
    if (fr.under) return fr;
    if (!fr.box || !(this.bleed || this.page)) return null;
    const seen = this.cam.at(sec), from = Math.ceil(above[1] + above[3]) + 1, to = Math.floor(below[1]) - 1, middle = (from + to) / 2;
    const rows = steps(from, to, 1).filter((y) => seen.rows[y]?.share > 0.985 && !seen.things.some(({ rect: t }) => t[3] > 3 && t[1] < y && t[1] + t[3] > y)).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle)), y = rows[0];
    if (y === undefined) return null;
    const [bx, by, bw, bh] = fr.box, px = bw / fr.view[2], top = fr.view[1] - bh / px / 2, high = Math.round((y - top) * px);
    if (high < 40 || high > bh - 40) return null;
    const one: Rect = [bx, by, bw, high], two: Rect = [bx, by + high, bw, bh - high], x = fr.view[0] - fr.view[2] / 2;
    return { ...fr, box: one, view: this.view(x, top, fr.view[2], one), under: { box: two, view: this.view(x, top + high / px, fr.view[2], two) } };
  }

  /** One thing, as large as it stays sharp, in the middle of the clear part of the frame. */
  close(target: Rect | Rect[], o: { sec: number; pad?: number; least?: number; like?: Framing; /** The panel the subject stands on. Where it is wider than the picture, it begins with a clear margin and runs off the far side. */ panel?: Rect }): Framing {
    const { b } = this, r = rectOf(target), seen = this.cam.at(o.sec), page = seen.width, pad = o.pad ?? 22;
    if (this.page || this.wide) return { ...this.shared(r, { sec: o.sec, pad, least: o.least, like: this.wide ? undefined : o.like ?? this.main }), close: true };
    const box: Rect = b.layout.picture, [, sy, , sh] = b.stage(), ws = this.widths(r, box[2], pad, o.least ?? 0, seen, r[1], r[1] + r[3]), want = ws[0];
    let best = Infinity, view: Vec3 = [page / 2, r[1] + r[3] / 2, page];
    const on = this.bleed && o.panel && o.panel[1] <= r[1] && o.panel[1] + o.panel[3] >= r[1] + r[3] && o.panel[3] < page ? o.panel : null;
    /** A panel that ends almost on the edge of the picture looks like a mistake, on either side of it. */
    const nearMiss = (x: number, w: number) => (on ? [on[0] - x, x + w - on[0] - on[2]].reduce((n, gap) => n + (gap > 0 && gap < CLEAR ? (CLEAR - gap) * 0.5 : gap <= 0 && gap > -6 ? 3 : 0), 0) : 0);
    for (const w of ws) for (const x of [...this.lefts(r, w, pad, page), ...(on && on[2] + CLEAR > w && r[0] + r[2] + pad / 2 <= on[0] - CLEAR + w ? [Math.max(0, on[0] - CLEAR)] : [])]) {
      // Together with its panel the subject may sit a little lower than it would alone: less of what lies below, which is often nothing, comes into the picture.
      const px = box[2] / w, middle = on ? on[1] + on[3] / 2 - (Math.max((sy + sh / 2) / box[3], 0.45) * box[3]) / px : r[1] + r[3] / 2 - (sy + sh / 2) / px, end = seen.height - box[3] / px;
      for (const shift of steps(-34, 34, 4)) {
        const y = Math.max(0, Math.min(Math.max(0, end), middle + shift)), cost = price(seen, [x, y, w, box[3] / px], { top: this.bleed ? 0.4 : 1, bottom: this.wide ? 1 : 0.1, covered: y + (sy + sh) / px }) + nearMiss(x, w) + (w > page ? 3 : 0) + (w / want - 1) * 6 + Math.abs(x + w / 2 - r[0] - r[2] / 2) / 90 + Math.abs(shift) / 40 + Math.max(0, (r[3] * box[2]) / w - sh) / 60;
        if (cost < best) { best = cost; view = this.view(x, y, w, box); }
      }
    }
    const px = box[2] / view[2], top = box[1] + (r[1] - view[1]) * px + box[3] / 2;
    return { close: true, box: undefined, view, words: this.wordsNear(top, r[3] * px), ground: this.cam.ground, matte: this.sideColour(seen, r[1]) };
  }
  private main: Framing | undefined;
  /** Close shots keep the division of the frame that the cut's main shared shot has. */
  settle(fr: Framing): void { if (fr.box && !fr.under) this.main = fr; }
  /** Height in page pixels that stays clear of the app's own interface when a subject this wide is on screen. */
  roomFor(r: Rect, sec: number): number {
    const { b, k } = this, w = Math.min(this.cam.at(sec).width, Math.max(r[2] + 14, b.width / this.cam.capture.viewport.dpr / SHARP));
    if (this.wide || !(this.bleed || this.page)) { const box = this.wide ? this.beside : b.layout.picture; return ((Math.min(box[1] + box[3], this.wide ? Infinity : this.bottom) - box[1]) * w) / box[2] - 12; }
    return ((this.page ? this.bottom - 262 * k - this.head : this.bottom - this.safeTop - 340 * k) * w) / b.width - 12;
  }
  private wordsNear(/** Top and height of the subject on the canvas. */ top: number, high: number): Rect {
    const { b, k } = this;
    if (this.wide) return this.column;
    if (!this.bleed) return this.headline;
    // The words stop above the subject. Near the top of a page there may be no room for that, and they go under it.
    const y = this.safeTop + 40 * k, tall = 360 * k, room = Math.min(tall, top - y - 50 * k), under = top + high + 70 * k;
    return room >= 200 * k || under + tall > this.bottom ? [this.margin, y, b.width - 2 * this.margin, Math.max(200 * k, room)] : [this.margin, under, b.width - 2 * this.margin, tall];
  }

  /**
   * Camera for the first picture of a cut. The first frame is the cover and has to be a finished picture, so the camera never starts
   * closer than it ends: it comes in from the whole width of the page where there is any, and otherwise stands still.
   */
  arrive(fr: Framing, until: number, /** The subject of the shot: it may not leave the picture on the way. */ sec: number): ViewKey[] {
    const page = this.cam.at(sec).width, w = Math.min(page, fr.view[2] * 1.16);
    if (fr.under || w < fr.view[2] * 1.035) return [{ t: 0, view: fr.view }];
    const box = fr.box ?? this.b.layout.picture, tall = box[3] / box[2], top = fr.view[1] - (fr.view[2] * tall) / 2, x = Math.min(page - w / 2, Math.max(w / 2, fr.view[0]));
    const wide: Vec3 = [round(x), round(fr.close ? fr.view[1] : top + (w * tall) / 2), round(w)], wrong = slicedBy(this.cam.at(sec), this.visible({ ...fr, view: wide }), ['left', 'right']).some(looksWrong), from: Vec3 = wrong && page > w ? [page / 2, round(fr.close ? fr.view[1] : top + (page * tall) / 2), page] : wide;
    return [{ t: 0, view: from, ease: 'outCubic' }, { t: Math.min(0.7, until * 0.4), view: fr.view }];
  }
  /** Page area that a framing shows, without what the app covers at the bottom, or all of it. */
  visible(fr: Pick<Framing, 'box' | 'view'>, all = false): Rect {
    const box = fr.box ?? (this.wide && this.bleed ? this.beside : this.b.layout.picture), px = box[2] / fr.view[2], high = Math.max(40, Math.min(box[1] + box[3], this.wide || all ? this.b.height : this.bottom) - box[1]);
    return [fr.view[0] - fr.view[2] / 2, fr.view[1] - box[3] / px / 2, fr.view[2], high / px];
  }

  /** A text spot that fills a words area the way this look sets its headlines. */
  spot(words: Rect, o: { lines?: number; v?: 0 | 0.5 | 1 } = {}): Partial<TextSpot> {
    const align = this.recipe.look.type.hook.align, ax = align === 'left' ? 0 : align === 'right' ? 1 : 0.5, v = o.v ?? (this.wide ? 0.5 : 0);
    return { x: Math.round(words[0] + words[2] * ax), y: Math.round(words[1] + words[3] * v), anchor: [ax, v], align, maxWidth: Math.round(words[2]), maxHeight: Math.round(words[3]), maxLines: o.lines ?? (this.wide ? 6 : 4) };
  }
}

/** A mark people can see where it is drawn, judged by the ground just above it: on a dark panel of a pale page it has to be light. */
export const markColour = (seen: Pick<Seen, 'rows'>, r: Rect, look: Recipe['look']): string => pointerColour(seen.rows[Math.min(seen.rows.length - 1, Math.max(0, Math.round(r[1] - 4)))].color, look);
/** A finger people can see: the first colour that stands out from the page it moves over. */
export function pointerColour(page: string, look: Recipe['look']): string {
  const { accent, ink, panel } = look.palette;
  return [accent, ink, panel, '#101114', '#ffffff'].find((c) => /^#[0-9a-f]{6}$/i.test(c) && contrast(c, page) >= 3) ?? '#101114';
}
