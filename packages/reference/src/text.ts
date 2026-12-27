/**
 * Words on screen: how large, where, how many at a time, for how long. Reading them is only a means to measure them; the words
 * themselves are dropped as soon as they have been counted.
 *
 * 1. Read a frame here and there to find the places where words live.
 * 2. Follow each place several times a second by the outline of its letters, to see exactly when the words change.
 * 3. Read one frame of each caption to count its words, and look at its letters.
 */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { openFrameReader } from '@cut/media';
import { colorHex, emOf, lookOf, weightNumber, weightOf, type PxBox, type WordLook } from './glyphs.ts';
import { eachFrame, type Window } from './scan.ts';
import { certaintyFor, clamp, least, median, round, share, spread } from './stats.ts';
import type { Backing, Group, Words } from './types.ts';

export interface ReadWord { text: string; box: PxBox; conf: number }
export interface ReadLine { words: ReadWord[]; box: PxBox }
/** Something readable at one place for a while. Boxes are 0..1 of the picture. */
export interface Cue { from: number; to: number; words: number; chars: number[]; upper: number; letters: number; em: number; box: [number, number, number, number]; lefts: number[]; rights: number[]; look: WordLook | null; stem: number | null }

interface Reader { read(gray: Uint8Array, w: number, h: number): Promise<ReadLine[]>; close(): Promise<void> }
/** Tesseract on this computer, English letters. Frames are handed over as plain gray pictures in memory. */
export async function openReader(): Promise<Reader> {
  const { createWorker, PSM } = await import('tesseract.js');
  const langPath = join(dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
  const worker = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: () => undefined });
  await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT, user_defined_dpi: '150', debug_file: process.platform === 'win32' ? 'nul' : '/dev/null' });
  return {
    async read(gray, w, h) {
      const { data } = await worker.recognize(Buffer.concat([Buffer.from(`P5\n${w} ${h}\n255\n`), gray]), {}, { blocks: true });
      return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).map((l) => {
        const words = l.words.filter((x) => x.confidence >= 60 && /[\p{L}\p{N}]/u.test(x.text)).map((x): ReadWord => ({ text: x.text, conf: x.confidence, box: [x.bbox.x0, x.bbox.y0, x.bbox.x1, x.bbox.y1] }));
        return { words, box: words.reduce<PxBox>((a, x) => [Math.min(a[0], x.box[0]), Math.min(a[1], x.box[1]), Math.max(a[2], x.box[2]), Math.max(a[3], x.box[3])], [Infinity, Infinity, -Infinity, -Infinity]) };
      }).filter((l) => plausible(l.words));
    },
    close: async () => { await worker.terminate(); },
  };
}
/** Textures and edges read as stray letters. Real words are confident and mostly letters. */
const plausible = (w: ReadWord[]): boolean => { const all = w.map((x) => x.text).join(''), sure = w.reduce((n, x) => n + x.conf * x.text.length, 0) / Math.max(1, all.length); return sure >= 72 && (w.some((x) => /[\p{L}]{3,}|\d{2,}/u.test(x.text) && x.conf >= 78) || (all.length >= 4 && sure >= 84)); };

const heightOf = (l: ReadLine) => median(l.words.map((w) => emOf(w.text, w.box[3] - w.box[1])));
/** Lines that belong together: near each other and of one size. */
function blocks(lines: ReadLine[]): ReadLine[][] {
  const out: ReadLine[][] = [];
  for (const l of [...lines].sort((a, b) => a.box[1] - b.box[1])) {
    const e = heightOf(l), home = out.find((g) => { const p = g[g.length - 1], pe = heightOf(p); return Math.max(e, pe) / Math.min(e, pe) < 1.45 && l.box[1] - p.box[3] < Math.max(e, pe) * 1.1 && l.box[0] < p.box[2] + e && l.box[2] > p.box[0] - e; });
    if (home) home.push(l); else out.push([l]);
  }
  return out;
}
interface Span { zone: Zone; from: number; to: number; win: Window }
interface Zone { y0: number; y1: number; em: number; seen: number; colors: [number, number, number][] }
const SIDE = 720, TRACK = 360, WHITE: [number, number, number] = [250, 250, 250], YELLOW: [number, number, number] = [255, 220, 40], BLACK: [number, number, number] = [12, 12, 12];
const ALPHABET = 'CUT reads Latin letters. Handwriting and other alphabets can be missed.';

export interface TextOptions { size: { width: number; height: number }; windows: Window[]; /** Middles of the shots, which are worth a look each. */ moments: number[]; signal?: AbortSignal; onProgress?(done: number): void; /** For tests. */ reader?: () => Promise<Reader> }
export async function measureText(file: string, o: TextOptions): Promise<Group<Words>> {
  const none = (why: string): Group<Words> => ({ certainty: 'none', data: null, notes: [why] });
  let reader: Reader;
  try { reader = await (o.reader ?? openReader)(); } catch (e) { return none(`Words on screen could not be read on this computer, so they were not measured. (${e instanceof Error ? e.message.split('\n')[0].slice(0, 160) : 'unknown problem'})`); }
  const stop = () => { void reader.close(); };
  o.signal?.addEventListener('abort', stop, { once: true });
  const k = SIDE / Math.min(o.size.width, o.size.height), W = Math.round((o.size.width * Math.min(k, 1.5)) / 2) * 2, H = Math.round((o.size.height * Math.min(k, 1.5)) / 2) * 2;
  const frames = openFrameReader(file, { width: W, height: H, quality: 'good', signal: o.signal });
  try {
    const seconds = o.windows.reduce((n, w) => n + w.to - w.from, 0);
    // ── 1. where words live ──
    const every = clamp(seconds / 60, 0.7, 3), times = [...o.windows.flatMap((w) => Array.from({ length: Math.max(1, Math.floor((w.to - w.from) / every)) }, (_, i) => w.from + (i + 0.5) * every)), ...o.moments.slice(0, 40)].sort((a, b) => a - b).filter((t, i, all) => !i || t - all[i - 1] > 0.3);
    // From all over the film from the start, so that looking can stop once nothing new turns up.
    const looks = times.map((t, i) => ({ t, key: (i * 0.618034) % 1 })).sort((a, b) => a.key - b.key).map((x) => x.t);
    const zones: Zone[] = [], half = { w: Math.round(W * 0.75), h: Math.round(H * 0.75) };
    let fresh = 0, asked = 0;
    const look = async (t: number, i: number, views: ([number, number, number][] | null)[]) => {
      const f = await frames.frameAt(t);
      for (const only of views) for (const b of blocks(await reader.read(shrink(only ? onlyColors(f.data, W, H, only) : grayOf(f.data, W, H), W, H, half.w, half.h), half.w, half.h))) {
        const y0 = b[0].box[1] / half.h, y1 = b[b.length - 1].box[3] / half.h, em = median(b.map(heightOf)) / half.h;
        let z = zones.find((q) => Math.max(q.em, em) / Math.min(q.em, em) < 1.5 && Math.min(q.y1, y1) - Math.max(q.y0, y0) > -0.5 * em);
        if (z) { z.y0 = Math.min(z.y0, y0); z.y1 = Math.max(z.y1, y1); z.em = (z.em * z.seen + em) / (z.seen + 1); z.seen++; } else { fresh = i; zones.push((z = { y0, y1, em, seen: 1, colors: [] })); }
        // Knowing the colour of the letters makes the rest of them readable on any background.
        const long = b.flatMap((l) => l.words).sort((p, q) => q.text.length - p.text.length)[0], k43 = 1 / 0.75, letters = lookOf({ data: f.data, width: W, height: H }, [Math.floor(long.box[0] * k43) - 1, Math.floor(long.box[1] * k43) - 1, Math.ceil(long.box[2] * k43) + 1, Math.ceil(long.box[3] * k43) + 1], em * H);
        if (letters && z.colors.length < 4 && !z.colors.some((c) => c.reduce((n, v, k) => n + Math.abs(v - letters.color[k]), 0) < 90)) z.colors.push(letters.color);
      }
    };
    for (const [i, t] of looks.entries()) {
      o.signal?.throwIfAborted();
      if (i >= 16 && i - fresh >= 12) break;
      asked++;
      // Once as it is and once with nothing but bright letters: on a busy picture the first alone misses captions anybody can read.
      await look(t, i, [null, [WHITE]]);
      o.onProgress?.((0.45 * (i + 1)) / looks.length);
    }
    if (!zones.length) for (const [i, t] of looks.slice(0, 14).entries()) { o.signal?.throwIfAborted(); await look(t, i, [[YELLOW], [BLACK]]); }
    // Not finding any is weaker evidence than finding some.
    if (!zones.length) return { certainty: asked >= 8 ? 'fair' : 'low', data: null, notes: ['CUT found no words on screen, so there is nothing to learn from this reference here.', ALPHABET] };

    // ── 2. when they change ──
    const tk = TRACK / Math.min(o.size.width, o.size.height), tw = Math.round((o.size.width * tk) / 2) * 2, th = Math.round((o.size.height * tk) / 2) * 2, rate = 12, spans: Span[] = [];
    for (const win of o.windows) {
      const trackers = zones.map((z) => new Follow(tw, th, z));
      await eachFrame(file, { win, fps: rate, width: tw, height: th, format: 'gray', signal: o.signal }, (d) => trackers.forEach((t) => t.add(d)));
      trackers.forEach((t, i) => { for (const [a, b] of t.spans(rate)) spans.push({ zone: zones[i], from: win.from + a / rate, to: Math.min(win.to, win.from + b / rate), win }); });
      o.signal?.throwIfAborted();
    }
    o.onProgress?.(0.55);

    // ── 3. what each one is like ──
    // A very wordy film is sampled: reading every caption would take minutes and change nothing.
    const MOST = 90, step = Math.max(1, spans.length / MOST), chosen = spans.sort((a, b) => a.from - b.from).filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step) || i === 0);
    const cues: (Cue & { zone: Zone; key: string })[] = [];
    const lost: Span[] = [];
    for (const [i, s] of chosen.entries()) {
      o.signal?.throwIfAborted();
      // Late in its life everything has arrived, even when words appear one after another.
      const f = await frames.frameAt(s.from + (s.to - s.from) * 0.7), e = s.zone.em * H, y0 = Math.max(0, Math.floor(s.zone.y0 * H - e * 0.9)), y1 = Math.min(H, Math.ceil(s.zone.y1 * H + e * 0.9)), rgba = f.data.subarray(y0 * W * 4, y1 * W * 4), hh = y1 - y0;
      const own = async (g: Uint8Array) => blocks(await reader.read(g, W, hh)).filter((b) => { const q = median(b.map(heightOf)); return q / e < 1.5 && e / q < 1.5; }).flat();
      let lines = s.zone.colors.length ? await own(onlyColors(rgba, W, hh, s.zone.colors)) : [];
      if (!lines.length) lines = await own(grayOf(rgba, W, hh));
      o.onProgress?.(0.55 + (0.45 * (i + 1)) / chosen.length);
      if (!lines.length) { lost.push(s); continue; }
      const words = lines.flatMap((l) => l.words), big = words.filter((x) => /[\p{L}]{2,}/u.test(x.text)), px = { data: f.data, width: W, height: H }, em = median(lines.map(heightOf));
      const seen = big.sort((a, b) => b.text.length - a.text.length).slice(0, 6).map((x) => lookOf(px, [x.box[0] - 1, x.box[1] + y0 - 1, x.box[2] + 1, x.box[3] + y0 + 1], em)).filter((x): x is WordLook => !!x);
      const letters = words.map((x) => x.text).join('').replace(/[^\p{L}]/gu, ''), top = Math.min(...lines.map((l) => l.box[1])), bottom = Math.max(...lines.map((l) => l.box[3])), left = Math.min(...lines.map((l) => l.box[0])), right = Math.max(...lines.map((l) => l.box[2]));
      cues.push({
        zone: s.zone, key: words.map((x) => x.text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')).join(' '), from: s.from, to: s.to, words: words.length, chars: lines.map((l) => l.words.map((x) => x.text).join(' ').length), letters: letters.length, upper: [...letters].filter((c) => c !== c.toLowerCase()).length,
        em: (em / Math.min(W, H)) * 1080, box: [left / W, (top + y0) / H, (right - left) / W, (bottom - top) / H], lefts: lines.map((l) => l.box[0] / W), rights: lines.map((l) => l.box[2] / W), look: common(seen), stem: seen.length ? median(seen.map((x) => x.stem)) / em : null,
      });
    }
    const once = onePlace(cues), unread = lost.filter((s) => !once.some((c) => during(s, c) > 0.5 && Math.min(s.zone.y1, c.box[1] + c.box[3]) > Math.max(s.zone.y0, c.box[1]))).length;
    return summarise(joinSame(once), seconds, spans.length > chosen.length ? Math.round((spans.length * once.length) / Math.max(1, cues.length)) : 0, unread);
  } finally { o.signal?.removeEventListener('abort', stop); frames.close(); await reader.close().catch(() => undefined); }
}

/** The look most of a caption's words agree on. A highlighted word does not decide. */
function common(v: WordLook[]): WordLook | null {
  if (!v.length) return null;
  const kinds = v.map((x) => x.on), on = [...new Set(kinds)].sort((a, b) => kinds.filter((x) => x === b).length - kinds.filter((x) => x === a).length)[0], own = v.filter((x) => x.on === on), mid = (g: (x: WordLook) => number[] | null): [number, number, number] | null => { const q = own.map(g).filter((x): x is number[] => !!x); return q.length ? [0, 1, 2].map((c) => median(q.map((x) => x[c]))) as [number, number, number] : null; };
  return { on, stem: median(v.map((x) => x.stem)), color: mid((x) => x.color)!, behind: mid((x) => x.behind) };
}
function grayOf(rgba: Uint8Array, w: number, h: number): Uint8Array {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 54 + rgba[j + 1] * 183 + rgba[j + 2] * 19) >> 8;
  return g;
}
function shrink(g: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  const out = new Uint8Array(W * H), kx = w / W, ky = h / H;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const X = Math.min(w - 2, x * kx), Y = Math.min(h - 2, y * ky), i = Math.floor(Y) * w + Math.floor(X), fx = X % 1, fy = Y % 1; out[y * W + x] = (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + w] * (1 - fx) + g[i + w + 1] * fx) * fy; }
  return out;
}
/** Dark letters on white, keeping only what has the colour of the letters seen before. */
function onlyColors(rgba: Uint8Array, w: number, h: number, colors: [number, number, number][]): Uint8Array {
  const g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) { let d = 999; for (const c of colors) d = Math.min(d, Math.abs(rgba[j] - c[0]) + Math.abs(rgba[j + 1] - c[1]) + Math.abs(rgba[j + 2] - c[2])); g[i] = clamp((d - 36) * 3.4, 0, 255); }
  return g;
}
/** Part of `a` during which `b` is there too. */
const during = (a: { from: number; to: number }, b: { from: number; to: number }) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from)) / Math.max(0.01, a.to - a.from);
/** A smeared frame can make one place look like two. Words at the same spot at the same time count once, for the place seen more often. */
export function onePlace<T extends { from: number; to: number; box: [number, number, number, number]; zone: { seen: number } }>(cues: T[]): T[] {
  const cover = (a: T, b: T) => { const w = Math.min(a.box[0] + a.box[2], b.box[0] + b.box[2]) - Math.max(a.box[0], b.box[0]), h = Math.min(a.box[1] + a.box[3], b.box[1] + b.box[3]) - Math.max(a.box[1], b.box[1]); return w > 0 && h > 0 ? (w * h) / Math.max(1e-6, Math.min(a.box[2] * a.box[3], b.box[2] * b.box[3])) : 0; }, kept: T[] = [];
  for (const c of [...cues].sort((a, b) => b.zone.seen - a.zone.seen)) if (!kept.some((k) => k.zone !== c.zone && during(c, k) > 0.5 && cover(c, k) > 0.5)) kept.push(c);
  return kept.sort((a, b) => a.from - b.from);
}
/** The same words found twice in a row were on screen the whole time. */
function joinSame<T extends Cue & { zone: Zone; key: string }>(cues: T[]): T[] {
  const out: T[] = [];
  for (const c of cues) { const last = out.findLast((x) => x.zone === c.zone); if (last && c.from - last.to < 0.35 && alike(last.key, c.key)) last.to = c.to; else out.push({ ...c }); }
  return out;
}
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const A = a.split(' '), B = b.split(' '), same = A.filter((x) => B.includes(x)).length;
  return same / Math.max(A.length, B.length) >= 0.75;
}

/** Follows one band of the picture by the sharp edges in it, frame by frame, and says when its words change. */
export class Follow {
  private w: number; private y0: number; private y1: number; private cols: number; private rows: number; private cells: Uint8Array[] = []; private counts: number[] = [];
  constructor(w: number, h: number, z: { y0: number; y1: number; em: number }) {
    this.w = w; const pad = z.em * h * 0.5;
    this.y0 = Math.max(1, Math.floor(z.y0 * h - pad)); this.y1 = Math.min(h - 1, Math.ceil(z.y1 * h + pad)); this.cols = Math.ceil(w / 3); this.rows = Math.max(1, Math.ceil((this.y1 - this.y0) / 3));
  }
  add(g: Uint8Array): void {
    const n = new Uint8Array(this.cols * this.rows), { w } = this;
    for (let y = this.y0; y < this.y1; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x; if (Math.abs(g[i + 1] - g[i - 1]) > 72) n[Math.floor((y - this.y0) / 3) * this.cols + Math.floor(x / 3)]++; }
    const on = n.map((v) => (v >= 2 ? 1 : 0));
    this.cells.push(on); this.counts.push(on.reduce((a, b) => a + b, 0));
  }
  /** Runs of frames showing one set of words, as [first, end). */
  spans(rate: number): [number, number][] {
    const { cells, counts } = this, n = cells.length, busy = [...counts].sort((a, b) => a - b), high = busy[Math.floor(n * 0.9)] ?? 0;
    if (high < 8) return [];
    const need = Math.max(6, high * 0.22), overlap = (a: Uint8Array, b: Uint8Array) => { let both = 0, one = 0, sa = 0, sb = 0; for (let i = 0; i < a.length; i++) { both += a[i] & b[i]; one += a[i] | b[i]; sa += a[i]; sb += b[i]; } return { same: one ? both / one : 1, kept: sa ? both / sa : 0, grew: sb > sa * 1.08 }; };
    // Edges that never move belong to the picture or to a fixed mark; edges that change every frame belong to a moving picture.
    const out: [number, number][] = [];
    let from = -1, anchor: Uint8Array | null = null, lost = 0;
    const end = (at: number) => { if (from >= 0 && at - from >= Math.max(2, rate * 0.14)) out.push([from, at]); from = -1; anchor = null; lost = 0; };
    for (let i = 0; i < n; i++) {
      if (counts[i] < need) { if (from >= 0) end(i); continue; }
      if (from < 0) { from = i; anchor = cells[i]; continue; }
      const o = overlap(anchor!, cells[i]);
      if (o.same > 0.56) { lost = 0; if (o.same < 0.8 && overlap(cells[i - 1], cells[i]).same > 0.8) anchor = cells[i]; continue; }
      // Words that arrive one after another keep the ones already there.
      if (o.kept > 0.72 && o.grew) { anchor = cells[i]; lost = 0; continue; }
      // The first frames of an entrance do not look like the settled words yet.
      if (i - from <= rate * 0.17) { anchor = cells[i]; continue; }
      if (++lost < 2 && i + 1 < n && overlap(anchor!, cells[i + 1]).same > 0.56) continue;
      const at = i - lost + 1;
      end(at); from = at; anchor = cells[i];
    }
    end(n);
    return out;
  }
}

/** Turns captions into numbers. Exposed for tests. */
export function summarise(all: (Cue & { zone: object })[], seconds: number, sampledFrom = 0, unread = 0): Group<Words> {
  const notes: string[] = [];
  // Small print that never leaves is a logo, a name or a watermark. It is not part of the style, and it is not kept.
  const zones = [...new Set(all.map((c) => c.zone))], sum = (cs: Cue[]) => cs.reduce((n, c) => n + c.to - c.from, 0);
  const fixed = zones.filter((z) => { const own = all.filter((c) => c.zone === z); return own.length <= 2 && sum(own) > Math.max(5, seconds * 0.6); });
  if (fixed.length) notes.push('Something that stays on screen all the time, such as a logo or a name, was left out.');
  const cues = all.filter((c) => !fixed.includes(c.zone));
  if (!cues.length) return { certainty: 'fair', data: null, notes: [...notes, 'Apart from that, CUT found no words on screen.'] };
  const by = zones.filter((z) => !fixed.includes(z)).map((z) => cues.filter((c) => c.zone === z)).sort((a, b) => b.length - a.length);
  // Captions change often. A place with one or two large lines that stay is a headline.
  const em = (cs: Cue[]) => median(cs.map((c) => c.em)), main = by[0], heads = by.slice(1).filter((g) => g.length <= 3 && em(g) > em(main) * 1.15).flat(), body = cues.filter((c) => !heads.includes(c));
  const looks = body.map((c) => c.look).filter((x): x is WordLook => !!x), n = body.length, count = (k: WordLook['on']) => looks.filter((l) => l.on === k).length / Math.max(1, looks.length);
  const backing = { box: round(count('box'), 3), outline: round(count('outline'), 3), plain: round(count('plain'), 3), bare: round(count('bare'), 3) } as Record<Backing, number>;
  const middle = (g: (l: WordLook) => [number, number, number] | null): string | null => { const v = looks.map(g).filter((x): x is [number, number, number] => !!x); return v.length ? colorHex([0, 1, 2].map((c) => median(v.map((x) => x[c]))) as [number, number, number]) : null; };
  const stems = body.map((c) => c.stem).filter((x): x is number => x !== null && x > 0.03 && x < 0.32), several = body.filter((c) => c.lefts.length > 1), sway = (v: number[][]) => median(v.map((q) => Math.max(...q) - Math.min(...q)));
  // Alignment shows in lines of different lengths: one edge stays, or the middles do.
  const lefts = several.length ? sway(several.map((c) => c.lefts)) : spreadOf(body.map((c) => c.lefts[0])), rights = several.length ? sway(several.map((c) => c.rights)) : spreadOf(body.map((c) => c.rights[0])), mids = several.length ? sway(several.map((c) => c.lefts.map((l, i) => (l + c.rights[i]) / 2))) : spreadOf(body.map((c) => (c.lefts[0] + c.rights[0]) / 2)), low = Math.min(lefts, rights, mids);
  const align = Math.max(lefts, rights, mids) < 0.012 ? 'mixed' : mids === low ? 'center' : lefts === low ? 'left' : 'right', held = sum(body);
  const letters = body.filter((c) => c.letters >= 3), capital = letters.filter((c) => c.upper / c.letters > 0.8).length;
  if (sampledFrom) notes.push(`About ${sampledFrom} captions were found and an even sample of ${n} was read.`);
  if (unread > n * 0.25) notes.push(`${unread} more ${unread === 1 ? 'moment' : 'moments'} looked like words but could not be read, so the amount of text may be higher.`);
  if (looks.length < n * 0.5) notes.push('What the letters stand on could only be told for some of the captions.');
  if (stems.length && stems.length < 4) notes.push('Letter thickness rests on very few words.');
  notes.push('CUT measures how heavy the letters are, but it does not identify typefaces.', ALPHABET);
  return {
    certainty: least(certaintyFor(n, 8, 4), looks.length >= 3 && unread <= n ? 'good' : 'fair'), notes,
    data: {
      shown: round(clamp(sum(cues) / seconds, 0, 1), 3), cues: sampledFrom || cues.length, size: spread(body.map((c) => c.em), 1), y: spread(body.map((c) => c.box[1] + c.box[3] / 2), 3), align,
      lineChars: spread(body.flatMap((c) => c.chars), 1), words: spread(body.map((c) => c.words), 1), lines: spread(body.map((c) => c.lefts.length), 1), hold: spread(body.map((c) => c.to - c.from), 2), wordsPerSec: round(body.reduce((q, c) => q + c.words, 0) / Math.max(0.1, held), 2),
      caps: share(capital, letters.length), stem: stems.length ? spread(stems) : null, weight: stems.length ? weightOf(median(stems)) : null, backing, color: middle((l) => l.color), boxColor: backing.box >= 0.5 ? middle((l) => (l.on === 'box' ? l.behind : null)) : null,
      titles: heads.length ? { n: heads.length, size: round(em(heads), 1), y: round(median(heads.map((c) => c.box[1] + c.box[3] / 2)), 3), hold: round(median(heads.map((c) => c.to - c.from)), 2) } : null,
    },
  };
}
const spreadOf = (v: number[]): number => { const s = [...v].sort((a, b) => a - b); return s.length > 1 ? s[Math.floor(s.length * 0.85)] - s[Math.floor(s.length * 0.15)] : 0; };
export { weightNumber };
