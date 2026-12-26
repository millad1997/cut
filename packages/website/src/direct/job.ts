/** Everything one cut is made with, and the small moves every kind of cut shares: headlines, a running count, the sign-off, time in beats. */
import type { CaptureClip, DirectOptions, Evidence, Rect, StoryIdea, StudioContext, TextStyle } from '@cut/core';
import { hashJson } from '@cut/core';
import { measureText, scaleStyle, type CutBuilder, type OpeningSpec, type Recipe } from '@cut/director';
import type { Shown } from '../story/demo.ts';
import type { Shape } from '../story/shapes.ts';
import type { Cam, Framer, Framing } from './frame.ts';
import type { Voice } from './voice.ts';

export interface Job {
  ctx: StudioContext; idea: StoryIdea; shape: Shape; o: DirectOptions; recipe: Recipe;
  b: CutBuilder; f: Framer; cam: Cam; voice: Voice; shown: Shown | null; site: string;
  /** Seconds per beat of the music, or of a comfortable tapping hand when there is none. */
  beat: number;
  /** Facts counted while directing, so that every number on screen has something to point at. */
  evidence: Evidence[];
  covers: { at: number; label: string }[];
}
/** What a body needs before the openings can be built: where it starts, and the framing and film second it starts on. */
export interface Laid { handoff: number; openings: OpeningSpec[] }

export const line = (idea: StoryIdea, role: string, n = 0): string => idea.beats.filter((b) => b.role === role)[n]?.line.trim() ?? '';
export const evidenceOf = (idea: StoryIdea, role: string): string | undefined => idea.beats.find((b) => b.role === role)?.evidenceId;

/** First beat at or after a time. */
export const nextBeat = (j: Job, sec: number, step = 1): number => { const g = j.beat * step; return Math.ceil(sec / g - 0.02) * g; };

/** The headline of a moment, set in the look's own type and filling the words area. */
export function headline(j: Job, b: CutBuilder, text: string, fr: Framing, o: { at: number; to: number; emphasis?: string; lines?: number; still?: boolean; style?: Partial<TextStyle>; v?: 0 | 0.5 | 1 }) {
  return b.hook(text, { at: o.at, to: o.to, emphasis: o.emphasis, spot: j.f.spot(fr.words, { lines: o.lines, v: o.v }), style: o.style, minSize: 60, ...(o.still ? { animIn: undefined } : {}) });
}

/** "6 weekends left", with only the number changing. Each value stays until the next one lands. */
export function counter(j: Job, b: CutBuilder, values: { at: number; n: number }[], to: number, label: string, fr: Framing): void {
  const { look } = j.recipe, k = b.layout.k, num = { ...look.type.number, size: Math.min(look.type.number.size, fr.words[3] / k * 0.74), align: 'left' as const };
  const pad = num.box?.padX ?? 0, digits = Math.max(...values.map((v) => measureText(String(v.n), scaleStyle(num, k), 1e6).width)) + 2 * pad * k, gap = (num.box ? 26 : 34) * k;
  const lab: TextStyle = { ...look.type.hook, size: Math.round(look.type.hook.size * 0.72), align: 'left' }, labW = Math.min(fr.words[2] - digits - gap, measureText(label, scaleStyle(lab, k), 1e6).width + 2 * (lab.box?.padX ?? 0) * k + 4);
  const centred = look.type.hook.align === 'center', x = centred ? Math.round(fr.words[0] + (fr.words[2] - digits - gap - labW) / 2) : Math.round(fr.words[0]);
  const high = num.size * num.lineHeight * k + 2 * (num.box?.padY ?? 0) * k, y = Math.round(centred || j.f.wide ? fr.words[1] + fr.words[3] / 2 : fr.words[1] + Math.min(fr.words[3], high) / 2);
  values.forEach((v, i) => b.text(String(v.n), { at: v.at, to: values[i + 1]?.at ?? to, role: 'label', style: num, spot: { x, y, anchor: [0, 0.5], align: 'left', maxWidth: Math.ceil(digits) + 8, maxHeight: 520 * k, maxLines: 1 }, animIn: i ? { type: 'pop', frames: 5, stagger: 0, by: 'block', ease: 'outBack' } : look.motion.labelIn }));
  b.text(label, { at: values[0].at, to, role: 'label', style: lab, spot: { x: Math.round(x + digits + gap), y, anchor: [0, 0.5], align: 'left', maxWidth: Math.ceil(labW), maxHeight: 260 * k, maxLines: 2 }, minSize: 44, animIn: look.motion.labelIn });
}

/** The product's name, small, once the point has been made. */
export function credit(j: Job, b: CutBuilder, at: number, to: number, y?: number): void {
  const k = b.layout.k, st = j.recipe.look.type.label, spot = b.layout.label;
  if (to - at < 0.8) return;
  b.text(j.site, { at, to, role: 'credit', style: st, spot: y === undefined ? spot : { ...spot, y, maxHeight: 120 * k }, animIn: j.recipe.look.motion.labelIn });
}

/** Tap sounds that climb as the choices add up, with the deciding one an octave lower and weightier. */
export function tapSound(j: Job, b: CutBuilder, at: number, i: number, o: { last?: boolean; x?: number } = {}): void {
  const h = j.recipe.look.sound.tap, scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21], pitch = Number(h.params?.pitch ?? 0) + (o.last ? -5 : scale[Math.min(i, scale.length - 1)]);
  b.sfx(h.gen, { at, gain: h.gain + (o.last ? 3 : 0), params: { ...h.params, pitch }, pan: o.x === undefined ? 0 : Math.round((o.x - 0.5) * 40) / 100, name: `${h.gen}: tap ${i + 1}` });
}
/** Makes the music hold its breath: down before the turn, back on the beat that answers it. */
export function breath(j: Job, spans: { from: number; to: number; depth?: number }[]): void {
  const bed = j.b.bed();
  if (!bed) return;
  const base = typeof bed.gain === 'number' ? bed.gain : 0, keys: { f: number; v: number; ease?: 'linear' }[] = [{ f: 0, v: base, ease: 'linear' }];
  for (const s of spans.filter((x) => x.to - x.from > 0.25)) keys.push({ f: j.b.frame(s.from), v: base, ease: 'linear' }, { f: j.b.frame(s.from + 0.16), v: base - (s.depth ?? 26), ease: 'linear' }, { f: j.b.frame(s.to) - 1, v: base - (s.depth ?? 26), ease: 'linear' }, { f: j.b.frame(s.to) + 1, v: base, ease: 'linear' });
  if (keys.length > 1) bed.gain = { keys: keys.filter((k, i) => !i || k.f > keys[i - 1].f) };
}
/** A counted fact about a moment of the film, kept with the project so the number on screen can be traced. */
export function counted(j: Job, claim: string, captureId: string, t0: number, t1: number): string {
  const id = `ev_${hashJson([j.b.scope, claim]).replace(/[^a-z0-9]/gi, '').slice(0, 10)}`;
  if (!j.evidence.some((e) => e.id === id)) j.evidence.push({ id, studio: 'website', kind: 'state', roles: ['attempt'], claim, basis: 'observed', source: { captureId, t0, t1 }, strength: 0.5, context: [], data: {} });
  return id;
}
export const mid = (r: Rect): [number, number] => [r[0] + r[2] / 2, r[1] + r[3] / 2];
export const endOf = (b: CutBuilder, c: CaptureClip): number => b.sec(c.start + c.duration);
