/** Lays the shots of the page over the person: one running film, a camera for every part of it, and the taps underneath the voice. */
import type { CaptureClip, StoryIdea, StudioContext, Evidence } from '@cut/core';
import { moveSize, type CameraStop, type CutBuilder, type Recipe, type SourceSpan } from '@cut/director';
import type { Bond } from './bond.ts';
import { slice, tapSounds, type Act, type Film, type Scene } from './page.ts';
import type { Length, Switch } from './script.ts';
import type { Speech } from './speech.ts';
import type { Kind, Stage } from './stage.ts';
import { outcomeOf, type Shape } from './stories.ts';
import type { Talk } from './talk.ts';

/** Everything one cut is made with. */
export interface Job { ctx: StudioContext; idea: StoryIdea; shape: Shape; bond: Bond; recipe: Recipe; b: CutBuilder; stage: Stage; film: Film; facts: string[]; warnings: string[]; length: Length; removed: Talk['removed']; /** Words on screen as headlines, per timeline. */ unseen: Map<CutBuilder, Talk>; ev(s: Speech): Evidence }

/** Every shot of the page. Each one shows the same running film, so they agree with one another at every cut. */
export function pages(j: Job, b: CutBuilder, sw: Switch[], acts: Act[], from: number, until: number, joined: boolean, role: 'picture' | 'detail', titled = false): CaptureClip[] {
  const out: CaptureClip[] = [], { film, stage, recipe, bond } = j, first = acts[0]?.taps[0]?.tap, before = first && film.taps.indexOf(first) > 0 && !sw.some((s) => s.scene === 'start') ? film.taps[film.taps.indexOf(first) - 1].rest : !first && sw[0]?.scene === 'answer' ? film.done : film.start;
  const run = film.run(acts, from, until, before), place = (k: Kind) => (titled ? stage.titled : k === 'both' ? stage.shared : stage.page), taps = acts.flatMap((a) => a.taps);
  const up = sw.map((s, i) => ({ ...s, to: sw[i + 1]?.at ?? until })).filter((s) => s.kind !== 'face' && s.scene && s.to - s.at > 0.03);
  for (let i = 0; i < up.length;) {
    const s = up[i], pl = place(s.kind), group = [s]; const views = (x: (typeof up)[number], start: number): CameraStop[] => {
      if (x.scene === 'follow') return film.follow(pl, taps.filter((t) => t.at >= x.at - 0.05 && t.at < x.to), start).map((v, k) => {
        // After the page was shown at rest the finger starts in that same picture; a nudge now would only look nervous.
        if (!k && group.includes(up[up.indexOf(x) - 1] ?? x) && up[up.indexOf(x) - 1]?.scene === 'start') return { ...v, view: film.view('start', pl), at: x.at - start + 0.2 };
        return k || x.at - start < 0.02 ? v : { ...v, at: x.at - start + 0.2 };
      });
      const view = film.view(x.scene!, pl, taps.filter((t) => t.at < x.to - 0.05).at(-1)?.tap ?? film.last), late = x.at - start;
      // The first picture of a cut is already moving: it lands in the first half second and then holds still enough to read.
      if (titled) return [{ view: [view[0], view[1], Math.min(film.c.viewport.width, view[2] * 1.16)], at: 0, hold: 0 }, { view, at: 0.62, hold: 0.5 }];
      return [{ view, at: late > 0.02 ? late + 0.22 : 0, hold: 0.5 }];
    };
    while (up[i + group.length] && up[i + group.length].kind === s.kind && Math.abs(up[i + group.length].at - group.at(-1)!.to) < 0.02 && (joined || moveSize(views(group.at(-1)!, s.at).at(-1)!.view, views(up[i + group.length], s.at)[0].view) < 0.45)) group.push(up[i + group.length]);
    const to = group.at(-1)!.to, stops = group.flatMap((x) => views(x, s.at)), at = b.sec(b.frame(s.at)), end = b.sec(b.frame(to)), main = group.some((x) => x.scene === 'answer') || group.some((x) => x.scene === 'last') ? bond.shown.main : group.some((x) => x.scene === 'start') ? bond.shown.setup ?? bond.shown.main : bond.shown.main;
    const count = group.find((x) => x.scene === 'start' && film.options && (!titled || j.shape === 'test')), spans: SourceSpan[] = slice(run, at - from, end - from);
    const clip = b.captureClip(film.c.id, {
      at, role, transition: null, sounds: false, spans, view: stops, drift: titled ? 0.04 : 0.022, matte: film.ground ?? undefined, name: NAME[group.at(-1)!.scene!], beat: NAME[group[0].scene!], evidenceId: main.id,
      ...(pl.own ? {} : { box: pl.box, radius: 0 }), pointer: { ...(group.every((x) => x.scene === 'answer' || x.scene === 'start') ? { style: 'none' as const } : {}) },
      highlights: count ? [{ rect: film.options!, style: 'box', pad: 4, from: count.at - s.at + 0.1, to: count.to - s.at }] : [],
    });
    out.push(clip);
    kinds.set(clip, s.kind);
    tapSounds(b, recipe, clip, film, taps);
    if (taps.some((t) => t.tap === film.last && t.at >= at - 0.05 && t.at < end - 0.1)) { const t = taps.find((x) => x.tap === film.last)!.at + film.last.shown - film.last.t0, accent = outcomeOf(bond).none ? b.sfx('error', { at: t, gain: -10 }) : b.accent('reveal', t); if (accent && !outcomeOf(bond).none && typeof accent.gain === 'number') accent.gain -= 8; }
    if (role === 'detail' && pl.own && stage.tile && s.kind === 'both') mount(j, b, at, end);
    i += group.length;
  }
  return out;
}
/** Which arrangement a shot of the page was made for. */
export const kinds = new WeakMap<CaptureClip, Kind>();
const NAME: Record<Scene, string> = { start: 'What is there', follow: 'The choices', last: 'The deciding step', answer: 'The result' };
/** The look puts a shadow and a border behind the picture area on its own, but only while the main track fills it. */
function mount(j: Job, b: CutBuilder, at: number, to: number): void {
  const f = j.recipe.look.framing, k = b.layout.k, [x, y, w, h] = b.layout.picture, edge = (f.border?.width ?? 0) * k;
  if (f.layout === 'bleed' || (!f.shadow && !f.border)) return;
  b.add('mount', { kind: 'shape', name: 'Frame', shape: 'rect', at, dur: to - at, box: [w + edge * 2, h + edge * 2], transform: { x: x + w / 2, y: y + h / 2, rotation: f.rotate }, radius: f.radius * k + edge * 0.3, fill: f.border?.color ?? j.recipe.look.palette.panel, effects: f.shadow ? [{ id: b.id('fx'), type: 'drop-shadow', enabled: true, params: { color: f.shadow.color, opacity: f.shadow.opacity, blur: f.shadow.blur * k, y: f.shadow.y * k, x: 0 } }] : [] });
}
