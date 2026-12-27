/** Lays the shots of the page over the person: one running film, a camera for every part of it, and the taps underneath the voice. */
import type { CaptureClip, Ease, Key, Rect, StoryIdea, StudioContext, Evidence, Vec3 } from '@cut/core';
import { moveSize, type CameraStop, type CutBuilder, type Recipe, type SourceSpan, type ViewKey } from '@cut/director';
import { pointerColour, type Framing } from '@cut/website/direct/frame.ts';
import type { Bond } from './bond.ts';
import { slice, tapSounds, type Act, type Film, type Scene } from './page.ts';
import type { Length, Switch } from './script.ts';
import type { Speech } from './speech.ts';
import type { Kind, Place, Stage } from './stage.ts';
import { outcomeOf, type Shape } from './stories.ts';
import type { Talk } from './talk.ts';

/** Everything one cut is made with. */
export interface Job { ctx: StudioContext; idea: StoryIdea; shape: Shape; bond: Bond; recipe: Recipe; b: CutBuilder; stage: Stage; film: Film; facts: string[]; warnings: string[]; length: Length; removed: Talk['removed']; /** The user's own opening words, when they changed the idea's. */ own: string | null; /** Words on screen as headlines, per timeline. */ unseen: Map<CutBuilder, Talk>; ev(s: Speech): Evidence }

/** The film second a timeline starts on: just before the first thing that happens in it. */
const startOf = (film: Film, sw: Switch[], acts: Act[]): number => {
  const first = acts[0]?.taps[0]?.tap, i = first ? film.taps.indexOf(first) : -1;
  return i > 0 && !sw.some((s) => s.scene === 'start') ? film.taps[i - 1].rest : !first && sw[0]?.scene === 'answer' ? film.done : film.start;
};
/** A finger at a tick box: large enough to see, small enough to leave the name next to it readable. */
const FINGER = 0.7;
/** Every shot of the page. Each one shows the same running film, so they agree with one another at every cut. */
export function pages(j: Job, b: CutBuilder, sw: Switch[], acts: Act[], from: number, until: number, joined: boolean, role: 'picture' | 'detail'): CaptureClip[] {
  const out: CaptureClip[] = [], { film, stage, recipe, bond } = j, run = film.run(acts, from, until, startOf(film, sw, acts)), place = (k: Kind) => (k === 'both' ? stage.shared : stage.page), taps = acts.flatMap((a) => a.taps);
  const up = sw.map((s, i) => ({ ...s, to: sw[i + 1]?.at ?? until })).filter((s) => s.kind !== 'face' && s.scene && s.to - s.at > 0.03);
  for (let i = 0; i < up.length;) {
    const s = up[i], pl = place(s.kind), group = [s];
    const views = (x: (typeof up)[number], start: number): CameraStop[] => {
      if (x.scene === 'follow') return film.follow(pl, taps.filter((t) => t.at >= x.at - 0.05 && t.at < x.to), start).map((v, k) => {
        // After the page was shown at rest the finger starts in that same picture; a nudge now would only look nervous.
        if (!k && group.includes(up[up.indexOf(x) - 1] ?? x) && up[up.indexOf(x) - 1]?.scene === 'start') return { ...v, view: film.view('start', pl), at: x.at - start + 0.2 };
        return k || x.at - start < 0.02 ? v : { ...v, at: x.at - start + 0.2 };
      });
      const view = film.view(x.scene!, pl, taps.filter((t) => t.at < x.to - 0.05).at(-1)?.tap ?? film.last), late = x.at - start;
      return [{ view, at: late > 0.02 ? late + 0.5 : 0, hold: 0.5 }];
    };
    while (up[i + group.length] && up[i + group.length].kind === s.kind && Math.abs(up[i + group.length].at - group.at(-1)!.to) < 0.02 && (joined || moveSize(views(group.at(-1)!, s.at).at(-1)!.view, views(up[i + group.length], s.at)[0].view) < 0.45)) group.push(up[i + group.length]);
    const to = group.at(-1)!.to, stops = group.flatMap((x) => views(x, s.at)), at = b.sec(b.frame(s.at)), end = b.sec(b.frame(to)), main = group.some((x) => x.scene === 'answer') || group.some((x) => x.scene === 'last') ? bond.shown.main : group.some((x) => x.scene === 'start') ? bond.shown.setup ?? bond.shown.main : bond.shown.main;
    const count = group.find((x) => x.scene === 'start' && film.options), spans: SourceSpan[] = slice(run, at - from, end - from);
    // Nothing drifts here: the picture was chosen edge by edge, and what moves is the page.
    const clip = b.captureClip(film.c.id, {
      at, role, transition: null, sounds: false, spans, view: stops, matte: film.ground, name: NAME[group.at(-1)!.scene!], beat: NAME[group[0].scene!], evidenceId: main.id,
      ...(pl.own ? {} : { box: pl.box, radius: 0 }), pointer: group.every((x) => x.scene === 'answer' || x.scene === 'start') ? { style: 'none' as const } : { color: pointerColour(film.ground, recipe.look), size: film.c.viewport.mobile ? FINGER : 1 },
      highlights: count ? [{ rect: film.options!, style: 'box', pad: 4, from: count.at - s.at + 0.1, to: count.to - s.at }] : [],
    });
    out.push(clip);
    kinds.set(clip, s.kind);
    sounds(j, b, clip, taps, at, end);
    if (role === 'detail' && pl.own) mount(j, b, at, end);
    if (!pl.own && pl.clear[1] > 60) roof(b, film, clip, pl);
    i += group.length;
  }
  return out;
}
/**
 * Behind the app's header the picture would show the last lines of whatever stands above the choices. The page's own colour
 * covers them, and goes wherever the camera goes.
 */
function roof(b: CutBuilder, film: Film, clip: CaptureClip, pl: Place): void {
  const seen = film.cam.at(film.ready), top = Math.floor(Math.min(film.board[1], film.answer[1])), row = Array.from({ length: 48 }, (_, i) => top - i).find((y) => seen.rows[y]?.share > 0.985 && !seen.things.some(({ rect: t }) => t[3] > 3 && t[1] < y && t[1] + t[3] > y));
  if (row === undefined) return;
  const [x, y, w, h] = pl.box, edge = (v: Vec3) => ((row - v[1]) * w) / v[2] + h / 2, { view } = clip, keys: { f: number; v: Vec3; ease?: Ease }[] = Array.isArray(view) ? [{ f: 0, v: view as Vec3 }] : 'keys' in view ? view.keys as Key<Vec3>[] : [], high = Math.ceil(Math.max(...keys.map((k) => edge(k.v))));
  if (!keys.length || high < 6 || !seen.things.some((t) => t.kind === 'type' && t.rect[1] < row)) return;
  const place = keys.map((k) => ({ ...k, v: Math.round(y + Math.max(0, edge(k.v)) - high / 2) }));
  b.add('detail', { kind: 'texture', at: b.sec(clip.start), dur: b.sec(clip.duration), name: 'Page ground', texture: 'solid', colors: [seen.rows[row].color], box: [w, high], transform: { x: x + w / 2, y: place.length > 1 ? { keys: place } : place[0].v } });
}
function sounds(j: Job, b: CutBuilder, clip: CaptureClip, taps: Act['taps'], at: number, end: number): void {
  const { film, bond, recipe } = j, last = taps.find((t) => t.tap === film.last && t.at >= at - 0.05 && t.at < end - 0.1);
  tapSounds(b, recipe, clip, film, taps);
  if (!last) return;
  const none = outcomeOf(bond).none, change = last.at + film.last.shown - film.last.t0, t = last.said !== undefined && last.said - change < 0.6 ? Math.max(change, last.said + 0.02) : change, accent = none ? b.sfx('error', { at: t, gain: -10 }) : b.accent('reveal', t);
  if (accent && !none && typeof accent.gain === 'number') accent.gain -= 8;
}
/** The first picture of a cut: the page with a clear area for words, already moving when it is seen. Returns that area. */
export function titled(j: Job, b: CutBuilder, scene: Scene, until: number, role: 'picture' | 'detail', o: { /** Marks the options, when they are what the words are about. */ count?: boolean; tap?: number } = {}): { clip: CaptureClip; words: Rect } {
  const { film, recipe, bond, stage } = j, shared = film.titled(scene), /* Where the picture area is the same in the body, the cut to it does not move the page by a hair. */ fr = scene === 'start' && stage.page.own && !shared.box && film.taps.length ? { ...shared, view: film.view('follow', stage.page, film.taps[0]) } : shared, acts: Act[] = o.tap === undefined ? [] : [{ from: 0, taps: [{ tap: film.last, at: o.tap }] }], sw: Switch[] = [{ at: 0, kind: 'page', scene, item: 0 }], run = film.run(acts, 0, until, startOf(film, sw, acts));
  const look = { at: 0, transition: null, sounds: false, spans: run, matte: fr.matte, pointer: acts.length ? { color: pointerColour(fr.matte, recipe.look), size: film.c.viewport.mobile ? FINGER : 1 } : { style: 'none' as const }, name: NAME[scene], beat: NAME[scene], evidenceId: scene === 'answer' ? bond.shown.main.id : (bond.shown.setup ?? bond.shown.main).id };
  // Full-frame looks: the page's own colour carries on under the words. It lies below the page, so no edge of it shows.
  if (fr.box && film.framer.bleed) b.add(role === 'detail' ? 'detail' : 'ground', { kind: 'texture', at: 0, dur: until, name: 'Page ground', texture: 'solid', colors: [film.framer.wide ? fr.matte : fr.ground], ...at([0, 0, b.width, b.height]) });
  const clip = b.captureClip(film.c.id, { ...look, role, box: fr.box, viewKeys: settling(film, fr, scene === 'answer' ? film.done : 0, until), highlights: o.count && film.options ? [{ rect: film.options, style: 'box', pad: 4, from: 0.7, to: until }] : [] });
  if (fr.under) b.captureClip(film.c.id, { ...look, role: 'detail', box: fr.under.box, view: fr.under.view });
  if (role === 'detail' && !fr.box) mount(j, b, 0, until);
  if (acts.length) sounds(j, b, clip, acts[0].taps, 0, until);
  return { clip, words: fr.words };
}
/** The camera comes to rest over the whole of the opening. A page on which nothing happens would otherwise be a photograph. */
function settling(film: Film, fr: Framing, sec: number, until: number): ViewKey[] {
  const own = film.framer.arrive(fr, until, sec), [x, y, w] = fr.view, box = fr.box ?? film.b.layout.picture, tall = box[3] / box[2], from: Vec3 = own.length > 1 ? own[0].view : [x, y + (w * 0.055 * tall) / 2, w * 1.055];
  return [{ t: 0, view: from, ease: { bezier: [0.16, 0.6, 0.3, 1] } }, { t: until - 0.1, view: fr.view }];
}
const at = ([x, y, w, h]: Rect) => ({ box: [w, h], transform: { x: x + w / 2, y: y + h / 2 } });
/** The look's ground rising into the picture where words stand on somebody's picture. */
export function shade(j: Job, b: CutBuilder, from: number, to: number): void {
  const r = j.stage.shade, g = j.recipe.look.palette.ground;
  if (r && to - from > 0.03) b.add('graphics', { kind: 'texture', at: from, dur: to - from, name: 'Shade', texture: 'gradient', colors: [`${g.slice(0, 7)}00`, `${g.slice(0, 7)}C0`, g.slice(0, 7)], params: { angle: 180, grain: 0 }, ...at(r) });
}
/** Which arrangement a shot of the page was made for. */
export const kinds = new WeakMap<CaptureClip, Kind>();
const NAME: Record<Scene, string> = { start: 'What is there', follow: 'The choices', last: 'The deciding step', answer: 'The result' };
/** The look puts a shadow and a border behind the picture area on its own, but only while the main track fills it. */
function mount(j: Job, b: CutBuilder, from: number, to: number): void {
  const f = j.recipe.look.framing, k = b.layout.k, [x, y, w, h] = b.layout.picture, edge = (f.border?.width ?? 0) * k;
  if (f.layout === 'bleed' || (!f.shadow && !f.border)) return;
  b.add('mount', { kind: 'shape', name: 'Frame', shape: 'rect', at: from, dur: to - from, box: [w + edge * 2, h + edge * 2], transform: { x: x + w / 2, y: y + h / 2, rotation: f.rotate }, radius: f.radius * k + edge * 0.3, fill: f.border?.color ?? j.recipe.look.palette.panel, effects: f.shadow ? [{ id: b.id('fx'), type: 'drop-shadow', enabled: true, params: { color: f.shadow.color, opacity: f.shadow.opacity, blur: f.shadow.blur * k, y: f.shadow.y * k, x: 0 } }] : [] });
}
