/**
 * The filmed product, retimed to a voice. Taps move to the words that name them; between taps the film keeps its real motion
 * and only its rests are stretched or skipped. The film runs on one clock for the whole cut, so every shot of it agrees.
 */
import type { Capture, CaptureClip, Rect, StudioContext, Vec3 } from '@cut/core';
import { unionRect, viewFor, type CameraStop, type CutBuilder, type Recipe, type SourceSpan } from '@cut/director';
import { headlineOf, pageColour, typeIn } from '@cut/website/direct/look.ts';
import { playPins, type Pin } from '@cut/website/direct/time.ts';
import { mainSteps, restUntil, stepTime, type Shown } from '@cut/website/story/demo.ts';
import type { Place } from './stage.ts';

export interface Tap { id: string; name: string; t0: number; shown: number; rest: number; rect: Rect; point: [number, number]; left?: number; action: string }
/** One part of the film that belongs to one sentence: which taps, and when each of them lands in the cut. */
export interface Act { from: number; taps: { tap: Tap; at: number }[]; /** The outcome has to be readable by then. */ by?: number }
export type Scene = 'start' | 'follow' | 'last' | 'answer';

/** More enlargement than this turns the page's type soft. */
const SHARP = 1.7;
export class Film {
  readonly c: Capture; readonly shown: Shown; readonly b: CutBuilder; readonly taps: Tap[];
  /** Film seconds: untouched, and everything at rest. */
  readonly start: number; readonly done: number;
  readonly board: Rect; readonly options: Rect | null; readonly answer: Rect; readonly headline: Rect;
  /** The page's colour at its foot, just above the board, and just above the answer. */
  readonly ground: string | null; readonly sky: string | null; readonly over: string | null;
  private constructor(o: Pick<Film, 'c' | 'shown' | 'b' | 'taps' | 'start' | 'done' | 'board' | 'options' | 'answer' | 'headline' | 'ground' | 'sky' | 'over'>) { this.sky = o.sky; this.over = o.over; this.c = o.c; this.shown = o.shown; this.b = o.b; this.taps = o.taps; this.start = o.start; this.done = o.done; this.board = o.board; this.options = o.options; this.answer = o.answer; this.headline = o.headline; this.ground = o.ground; }

  static async read(ctx: Pick<StudioContext, 'projectDir'>, b: CutBuilder, shown: Shown, c: Capture): Promise<Film> {
    const at = (id: string, sec: number) => b.anchorRect(c.id, id, sec);
    const taps = mainSteps(shown.facts).map((s): Tap => {
      const t = stepTime(c, s.id), e = c.events.find((x) => x.stepId === s.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === s.name), rect: Rect = e?.rect ?? (own ? at(own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
      return { id: s.id, name: s.name, t0: t.t0, shown: t.shown, rest: restUntil(c, s.id), rect, point: e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], left: s.left, action: s.action };
    });
    const done = taps.at(-1)?.rest ?? 0, options = at('options', done), stated = at('result', done), answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => { const r = at(a.id, done); return r ? [r] : []; });
    const answer = stated ?? (answers.length ? unionRect(answers) : options ?? taps.at(-1)?.rect ?? [0, 0, c.viewport.width, c.viewport.height]);
    // The picture can say where the big type is; without it the whole area will do.
    const soft = async <T>(f: () => Promise<T>): Promise<T | null> => { try { return await f(); } catch { return null; } };
    const big = await soft(() => headlineOf(ctx.projectDir, c, done, answer)), type = await soft(() => typeIn(ctx.projectDir, c, done, answer)), headline = (big && type && type[2] <= big[2] * 1.7 && type[3] <= big[3] * 4 ? type : big) ?? answer, board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]);
    return new Film({ c, shown, b, taps, start: Math.max(0, (taps[0]?.t0 ?? 0) - 0.04), done, board, options, answer, headline, ground: await soft(() => pageColour(ctx.projectDir, c, 0, c.viewport.height - 6)), sky: await soft(() => pageColour(ctx.projectDir, c, 0, Math.max(2, board[1] - 12))), over: await soft(() => pageColour(ctx.projectDir, c, done, Math.max(2, answer[1] - 9))) });
  }
  get last(): Tap { return this.taps[this.taps.length - 1]; }
  /** Rest before the deciding step: everything else is chosen. */
  get ready(): number { return this.taps.at(-2)?.rest ?? this.start; }

  // ── camera ──

  private look(place: Place, r: Rect, pad: number): Vec3 {
    const { box } = place, { viewport } = this.c;
    return viewFor(r, [box[2], box[3]], { page: viewport, pad, stage: place.clear, minWidth: box[2] / viewport.dpr / SHARP });
  }
  /** Page pixels that fit in the clear part of a place when the board is shown at full width. */
  private room(place: Place): { x: number; w: number; h: number } {
    const all = unionRect([this.board, this.answer]), pad = 7, w = Math.min(this.c.viewport.width, all[2] + pad * 2), scale = place.clear[2] / w;
    return { x: Math.max(0, all[0] - pad), w, h: place.clear[3] / scale };
  }
  /** The control being used, with as much of the answer as fits under or above it. Begins on a whole row where it can. */
  private around(place: Place, control: Rect): Rect {
    const { x, w, h } = this.room(place), pad = 7, below = this.answer[1] >= control[1], end = this.answer[1] + this.answer[3] + pad;
    if (!below) return [x, Math.max(0, Math.min(this.answer[1] - pad, control[1] + control[3] + pad - h)), w, h];
    // Everything fits: the board hangs from the top of the clear part, and only the blank end of the page is left over.
    if (end - Math.min(this.board[1] - pad, this.answer[1] - pad) <= h) return [x, Math.max(0, Math.min(this.board[1], this.answer[1]) - pad), w, h];
    // Where the frame has no words above it, the answer sits on the lower edge and what is under it stays out.
    if (place.clear[1] && control[1] - pad >= end - h && end > h) return [x, end - h, w, h];
    const least = Math.min(this.board[1], this.answer[1]) - pad, wanted = Math.max(least, Math.min(control[1] - pad, end - h)), rows = [this.board[1], ...this.taps.map((t) => t.rect[1])].map((y) => y - pad + 1).filter((y) => y >= wanted - 2 && y <= control[1] - pad + 1), top = Math.max(0, rows.length ? Math.min(...rows) : wanted);
    // Half an answer is worse than none: until it fits, the picture ends just above it.
    if (top + h > this.answer[1] + 4 && top + h < this.headline[1] + this.headline[3] + 4 && this.answer[1] - 5 - h >= 0) return [x, this.answer[1] - 5 - h, w, h];
    return [x, top, w, Math.min(h, end - top)];
  }
  view(scene: Scene, place: Place, tap = this.last): Vec3 {
    const { x, w, h } = this.room(place), { box } = place;
    if (scene === 'start') return this.look(place, [x, Math.max(0, this.board[1] - 9), w, h], 0);
    if (scene === 'answer') {
      const v = this.look(place, this.headline, 24), high = (v[2] * box[3]) / box[2], top = this.answer[1] - 16;
      // An answer in its own panel: the picture begins just above it instead of slicing whatever stands there.
      if (!place.clear[1] && v[1] - high / 2 < top && this.headline[1] + this.headline[3] + 24 < top + (place.clear[3] * v[2]) / box[2]) v[1] = Math.round((top + high / 2) * 100) / 100;
      return v;
    }
    return this.look(place, this.around(place, tap.rect), 0);
  }
  /** The camera walks down with the finger. Steps too small to notice are not taken. */
  follow(place: Place, taps: { tap: Tap; at: number }[], from: number): CameraStop[] {
    const out: CameraStop[] = [];
    for (const { tap, at } of taps) { const view = this.view('follow', place, tap), last = out.at(-1); if (!last || Math.abs(view[1] - last.view[1]) > 26 || Math.abs(view[2] - last.view[2]) > 12) out.push({ view, at: out.length ? Math.max(0.2, at - from + 0.05) : 0, hold: 0.1 }); }
    return out.length ? out : [{ view: this.view('start', place), at: 0 }];
  }

  // ── time ──

  /** The film for the whole cut from `from` on: every act on its words, every rest held until the next one. */
  run(acts: Act[], from: number, until: number, before = this.start): SourceSpan[] {
    const out: SourceSpan[] = [], fr = (s: number) => Math.round(s * 30), hold = (src: number, a: number, z: number) => { if (fr(z) > fr(a)) out.push({ from: src, to: src, dur: (fr(z) - fr(a)) / 30 }); };
    let now = from, src = before;
    acts.forEach((act, k) => {
      const first = act.taps[0], end = acts[k + 1]?.from ?? until, i = this.taps.indexOf(first.tap), lead = i > 0 ? this.taps[i - 1].rest : this.start;
      hold(src, now, act.from);
      const begin = Math.max(now, act.from), pins: Pin[] = [{ src: Math.max(lead, first.tap.t0 - Math.max(0.05, Math.min(1.2, first.at - begin))), at: begin }];
      for (const { tap, at } of act.taps) if (fr(at) > fr(pins.at(-1)!.at)) pins.push({ src: tap.t0, at });
      const last = act.taps.at(-1)!, settle = last.tap.rest - last.tap.t0;
      // Slow pages: what is said must already be on screen.
      if (act.by !== undefined && last.at + last.tap.shown - last.tap.t0 > act.by && fr(act.by) > fr(last.at)) pins.push({ src: last.tap.shown + 0.03, at: act.by });
      const rests = Math.min(end, Math.max(last.at + Math.min(settle, 0.9), (act.by ?? 0) + 0.3));
      pins.push({ src: last.tap.rest, at: Math.max(rests, last.at + 0.1) });
      out.push(...playPins(this.c, pins, k === acts.length - 1 && this.taps.indexOf(last.tap) === this.taps.length - 1));
      now = pins.at(-1)!.at; src = last.tap.rest;
    });
    hold(src, now, until);
    return out;
  }
}
/** The part of a run between two seconds. */
export function slice(spans: SourceSpan[], a: number, z: number): SourceSpan[] {
  const out: SourceSpan[] = [];
  let t = 0;
  for (const s of spans) {
    const d = s.dur ?? s.to - s.from, u = Math.max(a, t), v = Math.min(z, t + d);
    if (v - u > 1e-4) { const at = (x: number) => s.from + ((x - t) / d) * (s.to - s.from); out.push({ from: at(u), to: s.to === s.from ? s.from : at(v), dur: v - u }); }
    t += d;
  }
  return out;
}

/**
 * Times for `n` taps on the words of a sentence, first on `cue` and last on `end`, as even as speech allows. Small words are
 * passed over. Null when there are not enough words that far apart.
 */
export function onWords(words: { t0: number; weight: number }[], n: number, least = 0.3): number[] | null {
  if (!n) return [];
  if (n === 1) return words.length ? [words[0].t0] : null;
  if (words.length < n) return null;
  const last = words.length - 1, ideal = (words[last].t0 - words[0].t0) / (n - 1);
  const best = Array.from({ length: n }, () => words.map(() => ({ c: Infinity, from: -1 })));
  best[0][0] = { c: 0, from: -1 };
  for (let k = 1; k < n; k++) for (let j = k; j <= last; j++) for (let i = k - 1; i < j; i++) {
    const gap = words[j].t0 - words[i].t0;
    if (best[k - 1][i].c === Infinity || gap < least) continue;
    const c = best[k - 1][i].c + ((gap - ideal) / Math.max(0.2, ideal)) ** 2 + (1 - words[j].weight) * 0.5;
    if (c < best[k][j].c) best[k][j] = { c, from: i };
  }
  if (best[n - 1][last].c === Infinity) return null;
  const out: number[] = [];
  for (let k = n - 1, j = last; k >= 0; k--) { out.unshift(words[j].t0); j = best[k][j].from; }
  return out;
}
/** Evenly spaced, for when words are no help. */
export const evenly = (n: number, from: number, to: number): number[] => Array.from({ length: n }, (_, i) => from + (n > 1 ? (i * (to - from)) / (n - 1) : 0));

/** Taps stay under the voice: they climb as the choices add up, and the deciding one is lower and a little louder. */
export function tapSounds(b: CutBuilder, recipe: Recipe, clip: CaptureClip, film: Film, taps: { tap: Tap; at: number }[], quiet = 5): void {
  const h = recipe.look.sound.tap, scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21], from = b.sec(clip.start), to = b.sec(clip.start + clip.duration);
  for (const { tap, at } of taps) {
    if (at < from - 0.01 || at > to - 0.02) continue;
    const i = film.taps.indexOf(tap), last = tap === film.last;
    b.sfx(h.gen, { at, gain: h.gain - quiet + (last ? 3 : 0), params: { ...h.params, pitch: Number(h.params?.pitch ?? 0) + (last ? -5 : scale[Math.min(i, scale.length - 1)]) }, pan: Math.round((tap.point[0] / film.c.viewport.width - 0.5) * 40) / 100, name: `${h.gen}: ${tap.name}` });
  }
}
