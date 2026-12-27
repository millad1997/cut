/**
 * The filmed product, retimed to a voice. Taps move to the words that name them; between taps the film keeps its real motion
 * and only its rests are stretched or skipped. The film runs on one clock for the whole cut, so every shot of it agrees.
 */
import type { Capture, CaptureClip, Rect, StudioContext, Vec3 } from '@cut/core';
import { moveSize, unionRect, type CameraStop, type CutBuilder, type Recipe, type SourceSpan } from '@cut/director';
import { Cam, Framer, type Framing } from '@cut/website/direct/frame.ts';
import { captionAbove, headlineOf, inkLines, typeIn } from '@cut/website/direct/look.ts';
import { playPins, type Pin } from '@cut/website/direct/time.ts';
import { mainSteps, restUntil, stepTime, trialsOf, type Shown } from '@cut/website/story/demo.ts';
import { crop, type Crop } from './crop.ts';
import type { Place } from './stage.ts';

export interface Tap { id: string; name: string; t0: number; shown: number; /** The first picture in which the page has answered. */ reacts: number; /** The last moment at which nothing but this step has happened. */ rest: number; rect: Rect; /** Top of the control with the caption that names it. */ top: number; point: [number, number]; left?: number; action: string; /** What the page answers after this step. */ answer?: Answer }
export interface Answer { area: Rect; /** The type in it that says it. */ type: Rect; /** Everything drawn in it and just under it, so that nothing is put on top. */ ink: Rect[] }
/** One part of the film that belongs to one sentence: which taps, and when each of them lands in the cut. */
export interface Act { from: number; taps: { tap: Tap; at: number; /** End of the word it lands on. Nothing but the press itself is heard over a name. */ said?: number }[]; /** The outcome has to be readable by then. */ by?: number }
export type Scene = 'start' | 'follow' | 'last' | 'answer';

type Fields = Pick<Film, 'c' | 'shown' | 'b' | 'cam' | 'framer' | 'taps' | 'start' | 'done' | 'board' | 'options' | 'answer' | 'headline' | 'ground'>;
export class Film {
  readonly c: Capture; readonly shown: Shown; readonly b: CutBuilder; readonly cam: Cam; readonly framer: Framer; readonly taps: Tap[];
  /** Film seconds: untouched, and everything at rest. */
  readonly start: number; readonly done: number;
  readonly board: Rect; readonly options: Rect | null; readonly answer: Rect; readonly headline: Rect;
  /** The page's colour at its foot. */
  readonly ground: string;
  private constructor(o: Fields) { this.c = o.c; this.shown = o.shown; this.b = o.b; this.cam = o.cam; this.framer = o.framer; this.taps = o.taps; this.start = o.start; this.done = o.done; this.board = o.board; this.options = o.options; this.answer = o.answer; this.headline = o.headline; this.ground = o.ground; }

  static async read(ctx: Pick<StudioContext, 'projectDir'>, b: CutBuilder, recipe: Recipe, shown: Shown, c: Capture): Promise<Film> {
    const at = (id: string, sec: number) => b.anchorRect(c.id, id, sec), steps = mainSteps(shown.facts), next = (t: number) => Math.min(Infinity, ...c.events.filter((e) => e.point && e.t > t + 1e-3).map((e) => e.t));
    const taps = steps.map((s): Tap => {
      const t = stepTime(c, s.id), e = c.events.find((x) => x.stepId === s.id && x.point), own = c.anchors.find((a) => a.id.startsWith('control-') && a.label === s.name), rect: Rect = e?.rect ?? (own ? at(own.id, t.t0) : null) ?? [0, 0, c.viewport.width, 40];
      // A page is sometimes only declared at rest in the very instant of the next press. Held there, the finger would press at
      // the start of the wait and the page would answer at its end.
      const rest = Math.max(t.shown, Math.min(restUntil(c, s.id), next(t.t0) - 0.05));
      return { id: s.id, name: s.name, t0: t.t0, shown: t.shown, reacts: Math.min(rest, c.frames.find((f) => f.t > t.t0 + 1e-3)?.t ?? t.shown), rest, rect, top: rect[1], point: e?.point ?? [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2], left: s.left, action: s.action };
    });
    const done = taps.at(-1)?.rest ?? 0, options = at('options', done), stated = at('result', done), answers = c.anchors.filter((a) => /^answer(-\d+)?$/.test(a.id)).flatMap((a) => { const r = at(a.id, done); return r ? [r] : []; });
    const answer = stated ?? (answers.length ? unionRect(answers) : options ?? taps.at(-1)?.rect ?? [0, 0, c.viewport.width, c.viewport.height]);
    // The picture can say where the big type is; without it the whole area will do.
    const soft = async <T>(f: () => Promise<T>): Promise<T | null> => { try { return await f(); } catch { return null; } }, dir = ctx.projectDir;
    const saying = async (t: number, r: Rect): Promise<Rect> => { const big = await soft(() => headlineOf(dir, c, t, r)), type = await soft(() => typeIn(dir, c, t, r)); return (big && type && type[2] <= big[2] * 1.7 && type[3] <= big[3] * 4 ? type : big) ?? r; };
    const read = async (t: number, area: Rect): Promise<Answer> => ({ area, type: await saying(t, area), ink: ((await soft(() => inkLines(dir, c, t, [area[0], area[1], area[2], Math.min(area[3] + 64, c.viewport.height - area[1])]))) ?? []).map((l) => l.rect) });
    const end = await read(done, answer), headline = end.type;
    if (taps.length) taps[taps.length - 1].answer = end;
    const prior = taps.at(-2), area = prior && at('result', prior.rest);
    if (shown.narrows && prior && area) prior.answer = await read(prior.rest, area);
    let board = unionRect([...taps.map((t) => t.rect), ...(options ? [options] : [])]);
    if (!shown.narrows) {
      // Fields are named by the line above them, and every answer along the way is as wide as its own words.
      for (const t of taps) t.top = Math.min(t.rect[1], (await soft(() => captionAbove(dir, c, 0, t.rect)))?.[1] ?? t.rect[1]);
      for (const { last } of trialsOf(shown.facts)) { const t = taps.find((x) => x.id === last.id), area = t && at('result', t.rest); if (t && area && !t.answer) t.answer = await read(t.rest, area); }
      // The highest place above them at which a picture begins on a whole line.
      const reach = Math.max(0, board[1] - 64), above = (await soft(() => inkLines(dir, c, 0, [0, reach, c.viewport.width, board[1] - reach + 6]))) ?? [], top = Math.min(board[1], ...taps.map((t) => t.top), ...above.map((l) => l.rect[1]).filter((y) => y > reach + 4.5));
      board = [board[0], top, board[2], board[1] + board[3] - top];
    }
    const cam = await Cam.of(dir, c, taps.map((t) => t.rest));
    return new Film({ c, shown, b, cam, framer: new Framer(b, recipe, cam), taps, start: Math.max(0, (taps[0]?.t0 ?? 0) - 0.04), done, board, options, answer, headline, ground: cam.foot });
  }
  get last(): Tap { return this.taps[this.taps.length - 1]; }
  /** Rest before the deciding step: everything else is chosen. */
  get ready(): number { return this.taps.at(-2)?.rest ?? this.start; }
  /** Everything a choice and its answer take up on the page. */
  get whole(): Rect { return unionRect([this.board, this.answer]); }

  // ── camera ──

  private crops = new Map<string, Crop>();
  private frame(place: Place, must: Rect, sec: number, also?: Rect, far?: number): Crop {
    const key = [place.box, place.clear, must, sec, also ?? [], far ?? 0].flat().map((v) => Math.round(v * 10)).join();
    let c = this.crops.get(key);
    if (!c) this.crops.set(key, (c = crop(this.cam.at(sec), this.c.viewport.dpr, place, { must, also, far })));
    return c;
  }
  /** The width at which the page fills the picture, times `n`. */
  private far(n: number): number { return Math.max(this.c.viewport.width, this.whole[2] + 16) * n; }
  /**
   * The choices and their answer in one still picture, when it can hold them at a size people can read. Where the picture goes
   * on behind the app's own caption, smaller would only mean emptier.
   */
  private all(place: Place): Crop | null { const c = this.frame(place, this.whole, this.ready, undefined, this.far(place.box[3] - place.clear[1] - place.clear[3] > 60 ? 1.2 : 1.36)); return c.whole ? c : null; }
  private control(t: Tap): Rect { return [t.rect[0], t.top, t.rect[2], t.rect[1] + t.rect[3] - t.top]; }
  /** One control with the answer it changes, as large as both fit; the control alone where they stand too far apart. */
  private around(place: Place, tap: Tap): Crop {
    const { whole } = this, area = tap.answer?.area ?? this.answer, sec = tap.rest, row = this.control(tap), own: Rect = [whole[0], row[1], whole[2], row[3]], far = this.far(1.14);
    // Every picture of the run has the page at nearly one size: a camera that zooms from tap to tap only makes people nervous.
    // Only the step that settles it may be seen from further away, because its answer has to be there whole.
    const both = this.frame(place, unionRect([own, area]), sec, whole, far);
    if (both.whole) return both;
    if (tap === this.last) { const c = this.frame(place, unionRect([own, area]), sec, whole, this.far(1.36)); if (c.whole) return c; }
    const said = this.frame(place, unionRect([own, tap.answer?.type ?? this.headline]), sec, whole, far);
    return said.whole ? said : this.frame(place, own, sec, this.board, far);
  }
  private on(place: Place, tap: Tap): Crop {
    const close = this.around(place, tap);
    const { area, type } = tap.answer ?? { area: this.answer, type: this.headline }, near = this.frame(place, area, tap.rest, this.whole, this.far(1.14));
    // The control is done with: the picture may come closer to its answer, and never goes back from it.
    if (this.within(close, place, area)) return near.whole && near.view[2] < close.view[2] * 0.93 ? near : close;
    const c = near.whole ? near : this.frame(place, area, tap.rest, this.whole, this.far(1.36));
    // An answer that is taller than the picture is shown by the words that say it.
    return c.whole ? c : this.frame(place, type, tap.rest, area);
  }
  private within(c: Crop, place: Place, r: Rect): boolean { const px = place.box[2] / c.view[2], top = c.view[1] - place.box[3] / px / 2 + place.clear[1] / px; return r[1] >= top - 2 && r[1] + r[3] <= c.ends + 2; }
  /** Whether the answer can be read while this control is being used, or the picture has to go to it. */
  shows(place: Place, tap: Tap): boolean { return !!this.all(place) || this.within(this.around(place, tap), place, tap.answer?.type ?? this.headline); }
  crop(scene: Scene, place: Place, tap = this.last): Crop {
    const all = this.all(place);
    if (scene === 'follow') return all ?? this.around(place, tap);
    // What can be counted on the page stands at the top of the choices.
    if (scene === 'start') return all ?? this.frame(place, [this.whole[0], this.board[1], this.whole[2], Math.min(this.board[3], 90)], 0, this.board, this.far(1.14));
    // The deciding step is seen from nearer, unless that would only be a nudge.
    const near = scene === 'last' ? this.around(place, tap) : this.on(place, tap);
    return all && moveSize(all.view, near.view) < 0.2 ? all : near;
  }
  view(scene: Scene, place: Place, tap = this.last): Vec3 { return this.crop(scene, place, tap).view; }
  /** The camera walks down with the finger, and stays where it is as long as the next control and its answer can be seen from there. */
  follow(place: Place, taps: { tap: Tap; at: number }[], from: number): CameraStop[] {
    const out: { crop: Crop; stop: CameraStop }[] = [];
    for (const { tap, at } of taps) {
      const best = this.crop('follow', place, tap), last = out.at(-1), area = tap.answer?.area ?? this.answer, shows = (c: Crop) => this.within(c, place, this.control(tap)) && (this.within(c, place, area) || !this.within(best, place, area));
      if (!last || !shows(last.crop)) out.push({ crop: best, stop: { view: best.view, at: last ? Math.max(0.2, at - from + 0.05) : 0, hold: 0.1 } });
    }
    return out.length ? out.map((x) => x.stop) : [{ view: this.view('start', place), at: 0 }];
  }
  /** The page under (or beside) a headline: before anything is chosen, or with the outcome. */
  titled(scene: Scene): Framing {
    const sec = scene === 'answer' ? this.done : 0, all = this.whole, high = Math.min(all[3], this.framer.roomFor(all, sec));
    if (high >= all[3] || scene !== 'answer' || this.answer[1] < this.board[1]) return this.framer.shared([all[0], all[1], all[2], high], { sec });
    // Begins on a whole row instead of slicing one.
    const end = all[1] + all[3], tops = this.taps.map((t) => t.top).filter((y) => y >= end - high && y < this.answer[1]), top = tops.length ? Math.min(...tops) : end - high;
    return this.framer.shared([all[0], top, all[2], end - top], { sec });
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
      act.taps.forEach(({ tap, at }, n) => {
        if (fr(at) > fr(pins.at(-1)!.at)) pins.push({ src: tap.t0, at });
        // However much time there is until the next one, the page answers a press as fast as it really did.
        const answered = at + tap.reacts - tap.t0, room = (act.taps[n + 1]?.at ?? Infinity) - 0.1;
        if (answered < room && fr(answered) > fr(pins.at(-1)!.at)) pins.push({ src: tap.reacts, at: answered });
      });
      const last = act.taps.at(-1)!, settle = last.tap.rest - last.tap.t0;
      // Slow pages: what is said must already be on screen.
      if (act.by !== undefined && last.at + last.tap.shown - last.tap.t0 > act.by && fr(act.by) > fr(pins.at(-1)!.at)) pins.push({ src: last.tap.shown + 0.03, at: act.by });
      const rests = Math.min(end, Math.max(last.at + Math.min(settle, 0.9), (act.by ?? 0) + 0.3));
      pins.push({ src: last.tap.rest, at: Math.max(rests, last.at + 0.1, pins.at(-1)!.at + 0.04) });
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
export function tapSounds(b: CutBuilder, recipe: Recipe, clip: CaptureClip, film: Film, taps: { tap: Tap; at: number }[], quiet = 7): void {
  const h = recipe.look.sound.tap, scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21], from = b.sec(clip.start), to = b.sec(clip.start + clip.duration);
  for (const { tap, at } of taps) {
    if (at < from - 0.01 || at > to - 0.02) continue;
    const i = film.taps.indexOf(tap), last = tap === film.last;
    b.sfx(h.gen, { at, gain: h.gain - quiet + (last ? 2 : 0), params: { ...h.params, pitch: Number(h.params?.pitch ?? 0) + (last ? -5 : scale[Math.min(i, scale.length - 1)]) }, pan: Math.round((tap.point[0] / film.c.viewport.width - 0.5) * 40) / 100, name: `${h.gen}: ${tap.name}` });
  }
}
