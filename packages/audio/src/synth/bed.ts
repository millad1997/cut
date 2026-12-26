/** Arranges and renders the rhythmic beds described in styles.ts. */
import type { SynthClip } from '@cut/core';
import { Biquad } from '../filters.ts';
import { createFx, Reverb, type Fx } from '../fx.ts';
import { addScaled, clamp, dbToGain, RATE, Rng } from '../pcm.ts';
import { CHORDS, STYLES, type Bar, type Chord, type NoteOpts, type Style } from './styles.ts';
import { audible, INSTRUMENTS, midiHz, type Group, type Instrument, type InstrumentId, type Sample } from './voices.ts';

export type Params = SynthClip['params'];
export interface BedInfo { id: string; label: string; mood: string; bpm: number }
export const BED_STYLES: BedInfo[] = STYLES.map(({ id, label, mood, bpm }) => ({ id, label, mood, bpm }));

const numeric = (v: string | number | undefined): number | undefined => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && Number.isFinite(n) ? n : undefined; };
export const readNumber = (params: Params, key: string, def: number, lo: number, hi: number): number => clamp(numeric(params[key]) ?? def, lo, hi);

/** 'D', 'F#', 'Bb', 'A minor' or semitones above C. The style decides whether the bed is major or minor. */
function readKey(v: string | number | undefined, fallback: number): number {
  const n = numeric(v);
  if (n !== undefined) return ((Math.round(n) % 12) + 12) % 12;
  const m = typeof v === 'string' ? /^\s*([A-Ga-g])([#♯b♭]?)/.exec(v) : null;
  if (!m) return fallback;
  return (({ c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 } as Record<string, number>)[m[1].toLowerCase()] + (/[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0) + 12) % 12;
}

interface Plan { style: Style; bpm: number; key: number; energy: number; loop: boolean; /** Bars before the final downbeat, or bars per loop. */ bars: number; beat: number; bar: number }
/** Seconds that must remain after the final downbeat for its chord to ring. */
const RING = 1;

function readPlan(params: Params, seconds: number): Plan {
  const id = String(params.style ?? STYLES[0].id), style = STYLES.find((s) => s.id === id);
  if (!style) throw new Error(`There is no bed called “${id}”. Choose one of: ${STYLES.map((s) => s.id).join(', ')}.`);
  const bpm = readNumber(params, 'bpm', style.bpm, 50, 200), beat = 60 / bpm, bar = beat * 4, loop = readNumber(params, 'loop', 0, 0, 1) >= 0.5, asked = numeric(params.bars);
  const fit = Math.max(0, Math.floor((seconds - RING) / bar + 1e-6)), whole = Math.round(seconds / bar);
  const bars = loop ? clamp(Math.round(asked ?? (whole >= 1 && whole <= 16 && Math.abs(seconds - whole * bar) < 0.02 ? whole : 8)), 1, 64) : asked === undefined ? fit : clamp(Math.round(asked), 0, fit);
  return { style, bpm, key: readKey(params.key, style.key), energy: readNumber(params, 'energy', 0.6, 0, 1), loop, bars, beat, bar };
}

/**
 * Where the beats fall, in seconds from the start of the sound. Beat 0 is at 0 and the last entry is the final downbeat,
 * where the bed resolves (a looping bed keeps going to the end). The tempo never depends on the length, so changing a
 * clip's length moves its ending but not the beats before it.
 */
export function gridOf(params: Params, seconds: number): { bpm: number; beats: number[]; downbeats: number[] } {
  const { bpm, beat, bars, loop } = readPlan(params, seconds), n = loop ? Math.ceil(seconds / beat - 1e-6) : bars * 4 + 1, beats = Array.from({ length: n }, (_, i) => i * beat);
  return { bpm, beats, downbeats: beats.filter((_, i) => i % 4 === 0) };
}

// ───────────────────────────── arrangement ─────────────────────────────

type Section = Bar['section'];
const FULLNESS: Record<Section, number> = { intro: 0.36, main: 0.62, lift: 0.79, break: 0.38, peak: 1, turn: 0.82 };

function arrange(bars: number, loop: boolean): Section[] {
  const run = (s: Section, n: number): Section[] => Array(Math.max(0, n)).fill(s);
  if (loop) return [...run('main', Math.ceil(bars / 2)), ...run('lift', Math.floor(bars / 2))];
  if (bars < 1) return [];
  let rest = bars - 1;
  const intro = rest >= 11 ? 2 : rest >= 4 ? 1 : 0, out = run('intro', intro);
  rest -= intro;
  for (; rest > 24; rest -= 16) out.push(...run('main', 4), ...run('lift', 4), ...run('break', 2), ...run('peak', 6));
  if (rest <= 5) out.push(...run('main', Math.ceil(rest * 0.6)), ...run('lift', Math.floor(rest * 0.4)));
  else {
    const pause = rest >= 13 ? 2 : 1, before = Math.round((rest - pause) * 0.55), main = before > 5 ? Math.ceil(before / 2) : before;
    out.push(...run('main', main), ...run('lift', before - main), ...run('break', pause), ...run('peak', rest - pause - before));
  }
  return [...out, 'turn'];
}

/** Chord tones near `low`, choosing the inversion that moves least from the previous chord. The bass has the root, so big chords drop it. */
function voice([offset, quality]: Chord, key: number, low: number, before: number[] | null): number[] {
  const tones: readonly number[] = CHORDS[quality], pcs = (tones.length > 4 ? tones.slice(1) : tones).map((t) => (key + offset + t) % 12);
  const stacked = pcs.map((pc) => low + ((pc - (low % 12) + 12) % 12)).sort((a, b) => a - b);
  let best = stacked, cost = Infinity;
  for (let r = -1; r < stacked.length; r++) {
    const v = stacked.map((m, i) => (r < 0 ? (i === stacked.length - 1 ? m - 12 : m) : i < r ? m + 12 : m)).sort((a, b) => a - b);
    let c = Math.max(0, low - 3 - v[0]) * 4 + Math.max(0, v[v.length - 1] - low - 17) * 2 + (v[1] - v[0] < 2 ? 8 : 0);
    if (before) for (let i = 0; i < v.length; i++) c += Math.abs(v[i] - before[Math.min(i, before.length - 1)]);
    else c += Math.abs(v[0] - low - 3);
    if (c < cost) { cost = c; best = v; }
  }
  return best;
}

interface Event { at: number; inst: InstrumentId; midi: number; sec: number; vel: number; take: number; gain: number; pan: number; send: number; to?: number; kick: boolean }
const HIT: Record<string, number> = { X: 1, x: 0.8, o: 0.55, '-': 0.32 };
const kit = INSTRUMENTS as Record<InstrumentId, Instrument>;
const ORDER = new Map(Object.keys(INSTRUMENTS).map((k, i) => [k, i]));

/** Writes the notes of a whole bed (or of one loop cycle). Times are in samples from beat 0. */
function compose(plan: Plan, seed: number, seconds: number): Event[] {
  const { style, key, energy, beat, bar, bars, loop } = plan, events: Event[] = [], step = beat / 4, sections = arrange(bars, loop);
  const chordAt = (i: number): Chord => {
    if (!loop && i >= bars) return style.home;
    const k = i % bars, section = sections[k];
    return section === 'turn' ? style.turn : style.chords[section === 'lift' ? 1 : 0][k % style.chords[0].length];
  };
  const rootOf = ([offset]: Chord): number => { const pc = (key + offset) % 12; return style.bassLow + ((pc - (style.bassLow % 12) + 12) % 12); };
  const counts = new Map<string, number>();
  const swung = (s: number): number => { const pair = Math.floor(s / 2) * 2, p = s - pair; return pair + (p < 1 ? p * (1 + style.swing) : 1 + style.swing + (p - 1) * (1 - style.swing)); };

  const barAt = (i: number, section: Section, fullness: number, fill: Bar['fill'], fresh: boolean, chord: number[]): Bar => {
    const start = i * bar;
    const note = (inst: InstrumentId, midi: number, s: number, len: number, vel: number, o: NoteOpts = {}): void => {
      const it = kit[inst], push = 1 + (energy - 0.6) * (it.group === 'drums' || it.group === 'bass' ? 0.4 : 0.15);
      const roll = new Rng(seed * 7919 + i * 911 + Math.round(s * 24) * 31 + ORDER.get(inst)! * 104729 + midi), kick = inst.startsWith('kick') || inst === 'stomp';
      // Kicks and downbeats sit exactly on the grid; everything else breathes by a few milliseconds.
      const loose = kick || s === 0 ? 0 : (it.group === 'drums' ? 0.0022 : 0.0045) * roll.bi(), take = counts.get(inst) ?? 0;
      counts.set(inst, take + 1);
      events.push({
        at: Math.max(0, Math.round((start + swung(s) * step + (o.late ?? 0) / 1000 + loose) * RATE)), inst, midi, sec: len * step,
        vel: clamp(vel * push * (1 + 0.09 * roll.bi()), 0.05, 1), take: take % (it.takes ?? 1),
        gain: dbToGain(o.gain ?? 0), pan: o.pan ?? it.pan ?? 0, send: o.send ?? it.send ?? 0, to: o.to, kick,
      });
    };
    return {
      index: i, section, fill, fresh, chord, root: rootOf(chordAt(i)), nextRoot: rootOf(chordAt(i + 1)), note,
      on: (x) => fullness + (energy - 0.6) * 0.6 >= x,
      pick: (id, options) => options[Math.floor(new Rng(seed * 131 + id * 17).next() * options.length)],
      chance: (id, p) => new Rng(seed * 257 + id * 37 + i * 1013).next() < p,
      hits: (inst, pattern, vel = 1, o) => { for (let s = 0; s < pattern.length; s++) if (HIT[pattern[s]]) note(inst, 60, s, 1, HIT[pattern[s]] * vel, o); },
      strum: (inst, s, len, vel, o = {}) => chord.forEach((m, k) => note(inst, m + (o.up ?? 0), s, len, vel * (k === chord.length - 1 ? 1 : 0.88), { ...o, late: (o.late ?? 0) + k * (o.spread ?? 7) })),
      tone: (t, octave = 0) => chord[((t % chord.length) + chord.length) % chord.length] + 12 * (Math.floor(t / chord.length) + octave),
    };
  };

  let chord: number[] | null = null;
  for (let i = 0; i < bars; i++) {
    const s = sections[i], next = sections[i + 1], fresh = i === 0 ? !loop : s !== sections[i - 1];
    const fill = s === 'turn' ? (bars >= 4 ? 2 : 1) : next === 'peak' && s !== 'peak' ? 2 : (next && next !== s) || (loop && i === bars - 1) || i % 4 === 3 ? 1 : 0;
    chord = voice(chordAt(i), key, style.chordLow, chord);
    const b = barAt(i, s, FULLNESS[s] + (s === 'intro' && next !== 'intro' ? 0.06 : 0), fill, fresh, chord);
    style.play(b);
    if (fresh && (s === 'main' || s === 'peak') && i > 0 && b.on(0.5)) b.note('wash', 60, 0, 16, s === 'peak' ? 0.9 : 0.6);
    if (fill === 2 && b.on(0.3)) b.note('lift', 60, 0, 15.7, 0.6);
  }
  if (!loop) {
    const b = barAt(bars, 'turn', 1, 0, true, voice(style.home, key, style.chordLow, chord)), e = style.ending, len = Math.min(3.6, seconds - bars * bar) / step;
    b.strum(e.chord, 0, len, 0.58, { spread: 14, send: 0.35 });
    b.note(e.bass, b.root, 0, len, 0.9);
    b.note(e.hit, 60, 0, 1, 1);
    if (e.soft) b.note(e.soft, 60, 0, 16, 0.8);
    if (e.lead) b.note(e.lead, b.tone(0, 1), 0, len, 0.7, { send: 0.4 });
  }
  return events.sort((a, b) => a.at - b.at);
}

// ───────────────────────────── rendering ─────────────────────────────

const GROUPS: Group[] = ['drums', 'bass', 'music', 'lead'];
/** Longest ring of any note; seeking starts this much earlier. */
const WARM = RATE * 4;
const CHUNK = 4096;
const WIDTH = 1.35;

/** Renders a bed in order, block by block, so its length costs no memory. */
export class Bed {
  readonly seconds: number;
  private plan: Plan; private events: Event[]; private cycle: number; private seed: number; private cache = new Map<string, Sample>(); private trim: number; private total: number;
  private fadeFrom: number;
  private cursor = NaN; private next = 0; private active: { l: Float32Array; r: Float32Array; gl: number; gr: number; send: number; group: number; at: number }[] = [];
  private buf!: [Float32Array, Float32Array][]; private wet!: [Float32Array, Float32Array]; private groupFx!: Fx[]; private room!: Reverb; private glue!: Fx; private wide!: Biquad;
  private mid = new Float32Array(CHUNK); private side = new Float32Array(CHUNK); private press = new Float32Array(CHUNK); private low!: Biquad[]; private duck = 0; private duckTo = 0;

  constructor(params: Params, seed: number, seconds: number) {
    this.seconds = seconds; this.seed = seed; this.plan = readPlan(params, seconds); this.total = Math.round(seconds * RATE);
    const { bars, bar, loop, style } = this.plan;
    this.cycle = loop ? bars * bar * RATE : 0; this.events = compose(this.plan, seed, seconds); this.trim = dbToGain(style.trim);
    const last = Math.round(bars * bar * RATE);
    this.fadeFrom = loop ? Infinity : Math.max(last + 0.25 * (this.total - last), this.total - 1.6 * RATE);
  }

  read(from: number, n: number, l: Float32Array, r: Float32Array): void {
    if (from !== this.cursor) this.seek(from);
    for (let i = 0; i < n; i += CHUNK) this.chunk(Math.min(CHUNK, n - i), l, r, i);
  }

  private seek(from: number): void {
    const { style, beat } = this.plan;
    const eq = (mid: number, freq: number, low: number): Fx[] => [createFx({ type: 'highpass', params: { freq: low } }), createFx({ type: 'eq', params: { midFreq: freq, midGain: mid, midQ: 0.7 } })];
    const chain = (list: Fx[]): Fx => ({ latency: 0, tailSec: 0, process(l, r, n) { for (const f of list) f.process(l, r, n); } });
    // Keys and leads give way between 1 and 4 kHz, where speech is understood.
    this.groupFx = [createFx({ type: 'saturate', params: { drive: 2 } }), createFx({ type: 'eq', params: { midFreq: 260, midGain: -2, midQ: 0.8 } }), chain(eq(-4, 2100, 130)), chain(eq(-3, 2600, 190))];
    this.room = new Reverb({ mix: 0.9, decay: style.room.decay, size: style.room.size, damp: style.room.damp, preDelayMs: clamp((beat / 16) * 1000, 8, 40) }, 0);
    this.glue = createFx({ type: 'saturate', params: { drive: 2.5 } }); this.wide = new Biquad('highpass', 140, 0.6); this.low = [new Biquad('highpass', 29), new Biquad('highpass', 29)];
    this.buf = GROUPS.map(() => [new Float32Array(CHUNK), new Float32Array(CHUNK)]); this.wet = [new Float32Array(CHUNK), new Float32Array(CHUNK)];
    this.active = []; this.duck = this.duckTo = 0;
    // A loop also needs the end of its previous pass ringing underneath, so it warms up before zero.
    this.cursor = from <= 0 && !this.cycle ? from : from - WARM;
    this.next = this.firstEventAt(Math.max(this.cycle ? -Infinity : 0, this.cursor));
    const skip = from - this.cursor, l = new Float32Array(CHUNK), r = new Float32Array(CHUNK);
    for (let i = 0; i < skip; i += CHUNK) this.chunk(Math.min(CHUNK, skip - i), l, r, 0);
  }
  /** Event `i` in an endless list. Each pass of a loop starts on its exact time, so a long loop never drifts off the grid. */
  private event(i: number): { e: Event; at: number } | null {
    const n = this.events.length;
    if (!n) return null;
    if (!this.cycle) return i < n ? { e: this.events[i], at: this.events[i].at } : null;
    const lap = Math.floor(i / n), e = this.events[i - lap * n];
    return { e, at: e.at + Math.round(lap * this.cycle) };
  }
  private firstEventAt(sample: number): number {
    const n = this.events.length, lap = this.cycle ? Math.floor(sample / this.cycle) : 0;
    let i = lap * n;
    for (let x = this.event(i); x && x.at < sample; x = this.event(i)) i++;
    return i;
  }
  private sound(e: Event): Sample {
    // Timbre comes in four strengths; loudness itself stays continuous.
    const layer = Math.min(3, Math.floor(e.vel * 4)), key = `${e.inst}:${e.midi}:${Math.round(e.sec * 100)}:${layer}:${e.take}:${e.to ?? ''}`;
    let s = this.cache.get(key);
    if (!s) {
      const drum = kit[e.inst].group === 'drums' && e.inst !== 'wood', tonic = midiHz(24 + this.plan.key);
      const made = kit[e.inst].make({ hz: drum ? tonic : midiHz(e.midi), sec: e.sec, vel: (layer + 0.8) / 4, rng: new Rng(this.seed * 31 + e.take * 7 + e.midi * 1009 + ORDER.get(e.inst)! * 57), to: e.to === undefined ? undefined : midiHz(e.to) });
      s = made instanceof Float32Array ? audible(made) : made;
      this.cache.set(key, s);
    }
    return s;
  }

  private chunk(n: number, outL: Float32Array, outR: Float32Array, at: number): void {
    const { buf, wet, plan, active } = this, end = this.cursor + n, mix = plan.style.mix, pump = 1 - dbToGain(-plan.style.pump), attack = 1 / (0.004 * RATE);
    const recover = Math.exp(-1 / (Math.min(0.12, plan.beat * 0.24) * RATE));
    for (const [l, r] of [...buf, wet]) { l.fill(0, 0, n); r.fill(0, 0, n); }
    const kicks: number[] = [];
    for (let x = this.event(this.next); x && x.at < end; x = this.event(++this.next)) {
      const { e } = x, it = kit[e.inst], s = this.sound(e), [l, r] = s instanceof Float32Array ? [s, s] : s, a = ((clamp(e.pan, -1, 1) + 1) * Math.PI) / 4;
      const g = it.level * e.gain * Math.pow(e.vel, 1.25);
      active.push({ l, r, gl: g * Math.SQRT2 * Math.cos(a), gr: g * Math.SQRT2 * Math.sin(a), send: e.send, group: GROUPS.indexOf(it.group), at: x.at });
      if (e.kick) kicks.push(x.at - this.cursor);
    }
    for (let k = active.length - 1; k >= 0; k--) {
      const v = active[k], off = this.cursor - v.at, i0 = Math.max(0, -off), count = Math.min(n, v.l.length - off) - i0, [bl, br] = buf[v.group];
      addScaled(bl, i0, v.l, i0 + off, count, v.gl); addScaled(br, i0, v.r, i0 + off, count, v.gr);
      if (v.send > 0) addScaled(wet[v.gl > v.gr ? 0 : 1], i0, v.gl > v.gr ? v.l : v.r, i0 + off, count, (v.gl + v.gr) * v.send);
      if (v.at + v.l.length <= end) { active[k] = active[active.length - 1]; active.pop(); }
    }
    GROUPS.forEach((_, k) => this.groupFx[k].process(buf[k][0], buf[k][1], n));
    this.room.process(wet[0], wet[1], n);

    const { mid, side, press } = this, [gd, gb, gm, gl] = GROUPS.map((g) => dbToGain(mix[g]));
    this.pressCurve(kicks, n, pump, attack, recover);
    for (let c = 0; c < 2; c++) {
      const sum = c ? side : mid;
      sum.fill(0); addScaled(sum, 0, buf[2][c], 0, n, gm); addScaled(sum, 0, buf[3][c], 0, n, gl); addScaled(sum, 0, wet[c], 0, n, 1);
      addPressed(sum, buf[1][c], press, gb, n); addScaled(sum, 0, buf[0][c], 0, n, gd);
    }
    // Stereo width lives above 140 Hz; below that the bed is mono.
    toMidSide(mid, side, n); this.wide.run(side, side, 0, n); fromMidSide(mid, side, n);
    this.low[0].run(mid, mid, 0, n); this.low[1].run(side, side, 0, n); this.glue.process(mid, side, n);
    outL.fill(0, at, at + n); outR.fill(0, at, at + n);
    addScaled(outL, at, mid, 0, n, this.trim); addScaled(outR, at, side, 0, n, this.trim);
    if (end > this.fadeFrom) for (let i = 0; i < n; i++) {
      const t = this.cursor + i, g = t < this.fadeFrom ? 1 : t >= this.total ? 0 : Math.cos(((t - this.fadeFrom) / (this.total - this.fadeFrom)) * (Math.PI / 2)) ** 2;
      outL[at + i] *= g; outR[at + i] *= g;
    }
    this.cursor = end;
  }
  /** Each kick presses everything but the drums down for a moment. */
  private pressCurve(kicks: number[], n: number, depth: number, attack: number, recover: number): void {
    let { duck, duckTo } = this;
    for (let i = 0, k = 0; i < n; i++) {
      if (k < kicks.length && i >= kicks[k]) { duckTo = 1; k++; }
      if (duckTo > duck) { duck += attack; if (duck >= 1) { duck = 1; duckTo = 0; } } else duck *= recover;
      this.press[i] = 1 - depth * duck;
    }
    this.duck = duck < 1e-9 ? 0 : duck; this.duckTo = duckTo;
  }
}
/** Applies the kick's pressure to the sum so far, then adds the bass, which gives way only partly. */
function addPressed(sum: Float32Array, bass: Float32Array, press: Float32Array, gain: number, n: number): void { for (let i = 0; i < n; i++) sum[i] = sum[i] * press[i] + bass[i] * gain * (0.3 + 0.7 * press[i]); }
function toMidSide(l: Float32Array, r: Float32Array, n: number): void { for (let i = 0; i < n; i++) { const a = l[i], b = r[i]; l[i] = (a + b) * 0.5; r[i] = (a - b) * 0.5; } }
function fromMidSide(m: Float32Array, s: Float32Array, n: number): void { for (let i = 0; i < n; i++) { const a = m[i], b = s[i] * WIDTH; m[i] = a + b; s[i] = a - b; } }
