/** Everything one cut is made with, and the small moves every kind of cut shares: headlines, a running count, the sign-off, time in beats. */
import type { CaptureClip, DirectOptions, Evidence, StoryIdea, StudioContext, TextAnim, TextStyle, Transition } from '@cut/core';
import { hashJson } from '@cut/core';
import { breakText, measureText, readingSec, scaleStyle, type CutBuilder, type HighlightSpec, type OpeningSpec, type Recipe, type SourceSpan, type ViewKey } from '@cut/director';
import type { Shown } from '../story/demo.ts';
import type { Shape } from '../story/shapes.ts';
import { pointerColour, type Cam, type Framer, type Framing } from './frame.ts';
import type { Voice } from './voice.ts';

export interface Job {
  ctx: StudioContext; idea: StoryIdea; shape: Shape; o: DirectOptions; recipe: Recipe;
  b: CutBuilder; f: Framer; cam: Cam; /** The same demonstration filmed at the other size. */ second: Cam | null;
  voice: Voice; shown: Shown | null; site: string;
  /** How much time was asked for. A loop keeps the turn and nothing else; a long cut adds chapters instead of slowing down. */
  length: Length;
  /** Other demonstrations on the same site, for long cuts. */
  more: Shown[];
  /** Seconds per beat of the music, or of a comfortable tapping hand when there is none. */
  beat: number;
  /** Facts counted while directing, so that every number on screen has something to point at. */
  evidence: Evidence[];
  covers: { at: number; label: string }[];
  /** Moments before a turn when the music holds its breath. */
  quiet: { from: number; to: number }[];
  /** The page's own colour behind the words, shot by shot, for looks where the page fills the frame. Openings are timelines of their own. */
  grounds: Map<CutBuilder, { from: number; to: number; color: string }[]>;
}
export type Length = 'loop' | 'normal' | 'long';
export const lengthOf = (sec?: [number, number]): Length => (sec && sec[1] <= 8 ? 'loop' : sec && sec[0] >= 35 ? 'long' : 'normal');
/** What a body needs before the openings can be built: where it starts, and the framing and film second it starts on. */
export interface Laid {
  handoff: number; openings: OpeningSpec[];
  /** What was really done, for the card. */
  shots: string; sound?: string; text: string; ending: string;
  /** The last picture is the first one again, so the music should not end either. */
  loops?: boolean;
}
/** Research may move one opening to the front, when this story has one of that kind. The idea's own line leads otherwise. */
export function leading<T extends string>(j: Job, ids: T[], kinds: Partial<Record<Recipe['opening'], T[]>>): T[] {
  const asked = j.recipe.reasons.some((r) => r.axis === 'opening' && r.trendId) ? ids.find((id) => kinds[j.recipe.opening]?.includes(id)) : undefined;
  return asked ? [asked, ...ids.filter((x) => x !== asked)] : ids;
}

export const beats = (idea: StoryIdea, role: string) => idea.beats.filter((b) => b.role === role);
export const line = (idea: StoryIdea, role: string, n = 0): string => beats(idea, role)[n]?.line.trim() ?? '';
export const evidenceOf = (idea: StoryIdea, role: string): string | undefined => idea.beats.find((b) => b.role === role)?.evidenceId;

// ───────────────────────────── pictures ─────────────────────────────

export interface Shot {
  at: number; spans: SourceSpan[]; /** The lower part runs in its own time. */ underSpans?: SourceSpan[];
  /** Camera keys from the shot's start; otherwise the framing itself, with an optional slow push. */ keys?: ViewKey[]; drift?: number;
  highlights?: HighlightSpec[]; /** False when nothing is touched in this shot. */ finger?: boolean; transition?: Transition | 'accent' | 'cut' | null;
  beat?: string; evidenceId?: string;
}
/** Films one framing: the picture, its second part when it has one, a finger that stands out from this page, and the ground above. */
export function shoot(j: Job, b: CutBuilder, cam: Cam, fr: Framing, o: Shot): CaptureClip {
  // The finger is drawn in proportion to its picture; in a picture that is only a strip it keeps the size it has elsewhere.
  const strip = fr.box ? Math.min(b.width, b.height) / Math.min(fr.box[2], fr.box[3], Math.min(b.width, b.height)) : 1, size = Math.min(6, strip);
  const { at, spans, beat, evidenceId, highlights } = o, look = { matte: fr.matte, sounds: false, beat, evidenceId, at, spans, pointer: o.finger === false ? { style: 'none' as const } : { color: pointerColour(fr.matte, j.recipe.look), size, ...(fr.under && { travel: 6 }) } };
  const clip = b.captureClip(cam.capture.id, { ...look, box: fr.box, ...(o.keys ? { viewKeys: o.keys } : { view: fr.view, drift: fr.under ? 0 : o.drift }), highlights, transition: o.transition ?? null });
  if (fr.under) b.captureClip(cam.capture.id, { ...look, ...(o.underSpans && { spans: o.underSpans, pointer: { style: 'none' as const } }), role: 'detail', box: fr.under.box, view: fr.under.view, transition: null });
  band(j, b, at, at + spans.reduce((n, s) => n + (s.dur ?? s.to - s.from), 0), fr.ground);
  return clip;
}
export function band(j: Job, b: CutBuilder, from: number, to: number, color: string): void { if (j.f.bleed) j.grounds.set(b, [...(j.grounds.get(b) ?? []), { from, to, color }]); }
/** Lays the page's own colour under everything, once all shots of a timeline are in place. */
export function ground(j: Job, b: CutBuilder, seconds: number): void {
  const list = [...(j.grounds.get(b) ?? [])].sort((x, y) => x.from - y.from);
  let from = 0;
  list.forEach((x, i) => {
    const next = list[i + 1], to = next ? next.from : seconds;
    if ((next && next.color === x.color) || to - from < 0.02) return;
    b.add('ground', { kind: 'texture', at: from, dur: to - from, name: 'Page ground', texture: 'solid', colors: [x.color], box: [b.width, b.height], transform: { x: b.width / 2, y: b.height / 2 } });
    from = to;
  });
}

// ───────────────────────────── time ─────────────────────────────

/** Where the body begins: on a beat, or half a beat when waiting for the whole one would only be waiting. */
export function handoffAt(j: Job, sec: number): number { const whole = nextBeat(j, sec); return whole - sec <= 0.3 ? whole : nextBeat(j, sec, 0.5); }
/** First beat at or after a time, on a whole frame. */
export const nextBeat = (j: Job, sec: number, step = 1): number => { const g = j.beat * step; return j.b.sec(j.b.frame(Math.ceil(sec / g - 0.02) * g)); };

/** The look's own entrance, kept short: in a cut full of short lines, waiting for the words to arrive is dead time. They leave with the picture. */
const arrival = (j: Job): TextAnim => { const a = j.recipe.look.motion.hookIn; return { ...a, frames: Math.min(a.frames, 10), stagger: Math.min(a.stagger, 2) }; };
/** Seconds a line set as a headline has to be up: read once, with its arrival on top. */
export function readable(j: Job, text: string, /** The first line of a cut is there from the first frame. */ first = false): number {
  return text.trim() ? readingSec(text) * 0.86 + 0.05 + (first ? 0 : Math.max(arrival(j).frames, j.recipe.look.motion.labelIn.frames) / 60) : 0;
}
/** "10" at the end of a line and "pm" at the start of the next: slightly smaller type keeps the two together. */
const TORN = /\d\n(?:[ap]m|°|%|\p{L}{1,2})(?![\p{L}])/iu;
const NONE: TextAnim = { type: 'none', frames: 0, stagger: 0, by: 'block' };
/** The headline of a moment, set in the look's own type and filling the words area. */
export function headline(j: Job, b: CutBuilder, text: string, fr: Framing, o: { at: number; to: number; emphasis?: string; lines?: number; /** Was up already in the shot before, so it does not arrive again. */ on?: boolean; style?: Partial<TextStyle>; v?: 0 | 0.5 | 1; /** Larger or smaller than the look would set it. */ size?: number }): void {
  if (!text.trim()) return;
  // A word or two can be much larger than a sentence, and should be.
  const { look } = j.recipe, grow = (fr.large ? 1.35 : 1) * (look.framing.layout === 'page' || look.type.hook.size < 100 ? 1.2 : 1) * (text.length <= 13 ? 1.4 : text.length <= 22 ? 1.15 : 1);
  const size = [1, 0.92, 0.85, 0.78].map((q) => Math.round(look.type.hook.size * grow * (o.size ?? 1) * q)), whole = size.find((n) => !TORN.test(breakText(text, scaleStyle({ ...look.type.hook, size: n }, b.layout.k), fr.words[2]))) ?? size[0];
  b.hook(text, { at: o.at, to: o.to, emphasis: o.emphasis, spot: j.f.spot(fr.words, { lines: o.lines, v: j.f.wide ? 0.5 : o.v }), style: { size: whole, ...o.style }, minSize: 60, animIn: o.on ? NONE : o.at > 0 ? arrival(j) : undefined, animOut: NONE });
}

/** "6 routes left", with only the number changing. Each value stays until the next one lands. */
export function counter(j: Job, b: CutBuilder, values: { at: number; n: number }[], to: number, label: string, fr: Framing, /** Was up already in the shot before. */ on = false): void {
  const { look } = j.recipe, k = b.layout.k, num = { ...look.type.number, size: Math.min(look.type.number.size * (look.framing.layout === 'bleed' ? 1.3 : 1), (fr.words[3] / k) * 0.74), align: 'left' as const };
  const pad = num.box?.padX ?? 0, digits = Math.max(...values.map((v) => measureText(String(v.n), scaleStyle(num, k), 1e6).width)) + 2 * pad * k, gap = (num.box ? 26 : 34) * k;
  const lab: TextStyle = { ...look.type.hook, size: Math.round(look.type.hook.size * 0.8), align: 'left' }, labW = Math.min(fr.words[2] - digits - gap, measureText(label, scaleStyle(lab, k), 1e6).width + 2 * (lab.box?.padX ?? 0) * k + 4);
  const centred = look.type.hook.align === 'center', x = centred ? Math.round(fr.words[0] + (fr.words[2] - digits - gap - labW) / 2) : Math.round(fr.words[0]);
  const high = num.size * num.lineHeight * k + 2 * (num.box?.padY ?? 0) * k, y = Math.round(centred || j.f.wide ? fr.words[1] + fr.words[3] / 2 : fr.words[1] + Math.min(fr.words[3], high) / 2);
  values.forEach((v, i) => b.text(String(v.n), { at: v.at, to: values[i + 1]?.at ?? to, role: 'label', style: num, spot: { x, y, anchor: [0, 0.5], align: 'left', maxWidth: Math.ceil(digits) + 8, maxHeight: 520 * k, maxLines: 1 }, animIn: i ? { type: 'pop', frames: 5, stagger: 0, by: 'block', ease: 'outBack' } : on ? NONE : look.motion.labelIn }));
  b.text(label, { at: values[0].at, to, role: 'label', style: lab, spot: { x: Math.round(x + digits + gap), y, anchor: [0, 0.5], align: 'left', maxWidth: Math.ceil(labW), maxHeight: 260 * k, maxLines: 2 }, minSize: 44, animIn: on ? NONE : look.motion.labelIn });
}

/** A numbered step where the headline goes, set like the running count. */
export const numbered = (j: Job, b: CutBuilder, n: number, text: string, at: number, to: number, fr: Framing): void => counter(j, b, [{ at, n }], to, text.replace(/\.$/, ''), fr);

/** The site's name in place of a headline, for moments when the page itself is all there is to read. */
export function kicker(j: Job, b: CutBuilder, at: number, to: number, fr: Framing): void {
  const st = { ...j.recipe.look.type.label, size: Math.max(52, j.recipe.look.type.label.size) };
  b.text(j.site, { at, to, role: 'label', style: st, spot: { ...j.f.spot(fr.words, { lines: 1 }), align: st.align, ...(st.align === 'left' ? { x: Math.round(fr.words[0]), anchor: [0, 0] as [number, number] } : {}) }, animIn: at ? j.recipe.look.motion.labelIn : undefined });
}
/** The product's name, small, under the last line. */
export function credit(j: Job, b: CutBuilder, at: number, to: number, fr: Framing): void {
  const k = b.layout.k, st = { ...j.recipe.look.type.label, size: Math.max(46, j.recipe.look.type.label.size), align: j.recipe.look.type.hook.align }, ax = st.align === 'center' ? 0.5 : 0, [x, y, w, h] = fr.words;
  if (!j.site || to - at < creditSec(j)) return;
  b.text(j.site, { at, to, role: 'credit', style: st, spot: { x: Math.round(x + w * ax), y: Math.round(y + h), anchor: [ax, 1], align: st.align, maxWidth: Math.round(w), maxHeight: 90 * k, maxLines: 1 }, animIn: j.recipe.look.motion.labelIn });
}

/** The name under the last line: when it comes in, and how long it needs from then on. */
const CREDIT_AT = 0.45, creditSec = (j: Job): number => (j.site ? readingSec(j.site) * 0.87 + j.recipe.look.motion.labelIn.frames / 60 : 0);
/** How long the closing picture has to stand for its line and the name under it to be read. */
export const closingSec = (j: Job): number => Math.max((j.voice.spoken ? j.voice.sec('button') : 0) + 0.35, readable(j, j.voice.text('button')) + 0.35, j.site ? CREDIT_AT + creditSec(j) + 0.05 : 0);
/** The closing line with the product's name under it. */
export function signOff(j: Job, at: number, to: number, fr: Framing, /** Right above the picture instead of at the top of the space for words. */ low = false): void {
  const { b } = j, [x, y, w, h] = fr.words;
  headline(j, b, j.voice.text('button'), { ...fr, words: [x, y, w, h - 84 * b.layout.k] }, { at: at + 0.05, to, lines: 2, v: low ? 1 : 0 });
  credit(j, b, at + CREDIT_AT, to, fr);
}

/** Tap sounds that climb as the choices add up, with the deciding one lower and weightier. */
export function tapSound(j: Job, b: CutBuilder, at: number, i: number, o: { last?: boolean; x?: number } = {}): void {
  const h = j.recipe.look.sound.tap, scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21], pitch = Number(h.params?.pitch ?? 0) + (o.last ? -5 : scale[Math.min(i, scale.length - 1)]);
  b.sfx(h.gen, { at, gain: h.gain + (o.last ? 3 : 0), params: { ...h.params, pitch }, pan: o.x === undefined ? 0 : Math.round((o.x - 0.5) * 40) / 100, name: `${h.gen}: tap ${i + 1}` });
}
/** Lays the music, down before each turn and back on the beat that answers it. It runs on in a loop, and otherwise lands its last chord under the ending. */
export function breath(j: Job, loops = false): void {
  // The last chord falls on a bar line. When that would leave seconds of fading sound under the ending, the music plays on and is faded instead.
  const end = j.b.now, bar = j.beat * 4, tail = ((end - 1.2) % bar) + 1.2, fades = !loops && tail > 2.6, bed = j.b.bed(loops || fades ? { params: { loop: 1 } } : {});
  if (!bed) return;
  const base = typeof bed.gain === 'number' ? bed.gain : 0, keys: { f: number; v: number; ease?: 'linear' }[] = [{ f: 0, v: base, ease: 'linear' }];
  for (const s of j.quiet.filter((x) => x.to - x.from > 0.25).sort((a, z) => a.from - z.from)) keys.push({ f: j.b.frame(s.from), v: base, ease: 'linear' }, { f: j.b.frame(s.from + 0.16), v: base - 26, ease: 'linear' }, { f: j.b.frame(s.to) - 1, v: base - 26, ease: 'linear' }, { f: j.b.frame(s.to) + 1, v: base, ease: 'linear' });
  if (fades) keys.push({ f: j.b.frame(end - 1.1), v: base, ease: 'linear' }, { f: j.b.frame(end) - 1, v: base - 30, ease: 'linear' });
  if (keys.length > 1) bed.gain = { keys: keys.filter((k, i) => !i || k.f > keys[i - 1].f) };
}
/** The look's own flourish for a reveal, but only inside one picture area: across two different ones a transition shows its seams. */
export const flourish = (j: Job, same: boolean): 'accent' | null => (same && !j.f.bleed && j.recipe.look.motion.accent.type !== 'zoom' ? 'accent' : null);
/** A counted fact about a moment of the film, kept with the project so the number on screen can be traced. */
export function counted(j: Job, claim: string, captureId: string, t0: number, t1: number, result = false): string {
  const id = `ev_${hashJson([j.b.scope, claim]).replace(/[^a-z0-9]/gi, '').slice(0, 10)}`;
  if (!j.evidence.some((e) => e.id === id)) j.evidence.push({ id, studio: 'website', kind: 'state', roles: result ? ['proof'] : ['attempt'], claim, basis: 'observed', source: { captureId, t0, t1 }, strength: 0.5, context: [], data: {} });
  return id;
}
