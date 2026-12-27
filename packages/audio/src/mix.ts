/**
 * The one mixer behind both preview and export.
 *
 *   clip:   source → speed / channel → tone & dynamics fx → gain · fades · 3 ms edges → echo & reverb → pan
 *   bus:    clips → bus fx → gain → ducking
 *   master: buses → loudness gain → true-peak limiter
 *
 * Everything runs in blocks. `mixSequence` returns the finished audio; `mixStream` hands it over block by block and never
 * holds more than a few seconds, so use it to write long mixes to disk.
 */
import { at, flattenAudio, getSequence, type Anim, type AnimContext, type AudioClip, type Bus, type FlatAudio, type Project, type Sequence, type SynthClip } from '@cut/core';
import { DelayLine } from './filters.ts';
import { FxChain, rings } from './fx.ts';
import { Limiter, planGain, type GainPlan } from './limiter.ts';
import { loudnessOf, Meter } from './loudness.ts';
import { addScaled, clamp, dbToGain, gainToDb, multiply, poleFor, RATE, scale, SILENCE_DB, smoothstep, stereo, type Pcm } from './pcm.ts';
import { reach, resample } from './resample.ts';
import { isWhole, openSynth, type SynthReader } from './synth/index.ts';

/** 48 kHz stereo (mono is accepted), silence outside the file. `from` and `to` always fall on whole samples. */
export interface PcmSource { read(assetId: string, o: { clean: boolean; from: number; to: number }): Promise<Pcm> }
export interface MixOptions {
  /** 'none' leaves the music bus out, for sound added inside another app. */
  music: 'full' | 'none';
  /** Also return each bus on its own. The stems add up to the master. */
  stems?: boolean;
  /** Frames [from, to). The result is that part of the full mix, at the full mix's level. */
  range?: [number, number];
  /** Skips loudness measurement and uses this gain. Pass the `gainDb` of an earlier mix to get matching excerpts quickly. */
  gainDb?: number;
  signal?: AbortSignal;
  onProgress?(fraction: number): void;
}
export interface MixReport { lufs: number; truePeak: number; gainDb: number; warnings: string[] }
export interface MixResult extends MixReport { master: Pcm; stems: Record<string, Pcm> }

const BLOCK = 32768;
/** Edge ramp that keeps cuts free of clicks: 3 ms. */
const RAMP = 144;
/** Gain and pan are evaluated every 128 samples (2.7 ms) and interpolated between, so even a stepped keyframe cannot click. */
const CONTROL = 128;
/** Effects hear this much of the source before a clip begins, so they do not start cold on its first word. */
const WARM = Math.round(RATE * 0.3);
/** A range starts mixing this early so compressors, echoes and ducking are already in the right state. */
const PREROLL = BLOCK * 8;
/** No clip effect rings longer than this (see FxChain). */
const LONGEST_TAIL = RATE * 10;
/** Slower than this counts as a freeze, which is silent. */
const FREEZE = 0.01;

// ───────────────────────────── clips ─────────────────────────────

interface Plan extends FlatAudio {
  name: string; at0: number; from0: number; to0: number; perFrame: number; joinIn: boolean; joinOut: boolean; rampIn: boolean; rampOut: boolean; ctx: AnimContext;
  /** Set while measuring. */
  clipped: number; clippedAt: number;
}

const rampUp = Float32Array.from({ length: RAMP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / RAMP));

/** Plays one clip. Blocks must be requested in order. */
class Voice {
  private plan: Plan; private src: PcmSource; private pre: FxChain; private post: FxChain; private synth: SynthReader | null; private onWarning: (s: string) => void;
  readonly start: number; readonly end: number; readonly done: number;
  private fed = -1; private l = new Float32Array(BLOCK); private r = new Float32Array(BLOCK); private measure: boolean;
  outL = new Float32Array(BLOCK); outR = new Float32Array(BLOCK);

  constructor(plan: Plan, src: PcmSource, measure: boolean, onWarning: (s: string) => void) {
    this.plan = plan; this.src = src; this.measure = measure; this.onWarning = onWarning;
    const c = plan.clip, split = c.fx.findIndex((f) => rings(f.type)), cut = split < 0 ? c.fx.length : split;
    this.pre = new FxChain(c.fx.slice(0, cut)); this.post = new FxChain(c.fx.slice(cut));
    this.synth = c.kind === 'synth' ? openSynth(c.generator, c.params, c.seed, (c.duration * plan.perFrame) / RATE) : null;
    this.start = plan.from0; this.end = plan.to0 + (plan.joinOut ? RAMP : 0); this.done = this.end + Math.round(this.post.tailSec * RATE);
  }

  /** Fills outL/outR with this clip's contribution to timeline samples [from, from + n). */
  async render(from: number, n: number): Promise<void> {
    const { pre, post, l, r, outL, outR } = this, late = pre.latency + post.latency, plain = pre.empty && post.empty;
    outL.fill(0); outR.fill(0);
    if (this.fed < 0) {
      this.fed = Math.max(this.start, from) - (pre.empty ? 0 : WARM);
      if (pre.adaptive && this.plan.clip.kind === 'audio') await this.prime();
    }
    const goal = plain ? Math.min(from + n, this.end) : from + n + late;
    while (this.fed < goal) {
      const a = this.fed, m = Math.min(BLOCK, goal - a);
      await this.input(a, m, l, r);
      pre.process(l, r, m);
      this.shape(a - pre.latency, m, l, r);
      post.process(l, r, m);
      const t = a - late, skip = Math.max(0, from - t);
      if (skip < m) this.pan(t, skip, m, l, r, from);
      this.fed = a + m;
    }
  }

  private async prime(): Promise<void> {
    const n = Math.min(this.end - this.start, RATE * 4), l = new Float32Array(n), r = new Float32Array(n), was = this.measure;
    this.measure = false; await this.input(this.start, n, l, r); this.measure = was;
    this.pre.prime(l, r);
  }

  /** Unshaped clip audio at timeline samples [from, from + n), before the clip's own start and end too, where the source has any. */
  private async input(from: number, n: number, l: Float32Array, r: Float32Array): Promise<void> {
    const { plan } = this, c = plan.clip;
    if (c.kind === 'synth') { this.synth!.read(from - Math.round(plan.at0), n, l, r); return; }
    const first = c.sourceIn * RATE;
    if (!c.timeMap) {
      if (c.speed === 1) {
        const s = Math.round(first - plan.at0) + from, pcm = await this.read(c, s, s + n, from);
        l.set(pcm[0]); r.set(pcm[1]);
      } else await this.play(c, first + (from - plan.at0) * c.speed, c.speed, from, 0, n, l, r);
    } else {
      const map = c.timeMap, last = map.length - 2, edge = (i: number) => Math.ceil(plan.at0 + map[i].f * plan.perFrame);
      const rate = (i: number) => { const d = (map[i + 1].f - map[i].f) * plan.perFrame; return d > 0 ? ((map[i + 1].s - map[i].s) * RATE) / d : 0; };
      const frozen = (i: number) => i >= 0 && i <= last && Math.abs(rate(i)) < FREEZE;
      for (let i = 0; i <= last; i++) {
        const segFrom = i === 0 ? -Infinity : edge(i), segTo = i === last ? Infinity : edge(i + 1), a = Math.max(from, segFrom), b = Math.min(from + n, segTo);
        if (b <= a) continue;
        if (frozen(i)) { l.fill(0, a - from, b - from); r.fill(0, a - from, b - from); continue; }
        await this.play(c, map[i].s * RATE + (a - plan.at0 - map[i].f * plan.perFrame) * rate(i), rate(i), a, a - from, b - a, l, r);
        for (let t = a; t < b; t++) {
          const g = (frozen(i - 1) && t - segFrom < RAMP ? rampUp[t - segFrom] : 1) * (frozen(i + 1) && segTo - 1 - t < RAMP ? rampUp[segTo - 1 - t] : 1);
          if (g !== 1) { l[t - from] *= g; r[t - from] *= g; }
        }
      }
    }
    if (c.channel === 'left') r.set(l.subarray(0, n));
    else if (c.channel === 'right') l.set(r.subarray(0, n));
    else if (c.channel === 'mono') for (let i = 0; i < n; i++) l[i] = r[i] = (l[i] + r[i]) / 2;
  }

  private async play(c: AudioClip, pos: number, rate: number, timeline: number, at: number, n: number, l: Float32Array, r: Float32Array): Promise<void> {
    const other = pos + rate * (n - 1), pad = reach(rate), base = Math.floor(Math.min(pos, other)) - pad, pcm = await this.read(c, base, Math.ceil(Math.max(pos, other)) + pad + 1, timeline);
    resample(pcm[0], base, pos, rate, l, at, n); resample(pcm[1], base, pos, rate, r, at, n);
  }

  /** Source samples [from, to). */
  private async read(c: AudioClip, from: number, to: number, timeline: number): Promise<[Float32Array, Float32Array]> {
    const { plan } = this;
    let pcm: Pcm;
    try { pcm = await this.src.read(c.assetId, { clean: c.clean, from: from / RATE, to: to / RATE }); }
    catch (e) { throw new Error(`The sound of “${plan.name}” could not be read: ${(e as Error).message}`, { cause: e }); }
    if (pcm.sampleRate !== RATE) throw new Error(`The sound of “${plan.name}” arrived at ${pcm.sampleRate} Hz; the mixer needs ${RATE} Hz.`);
    const n = to - from, fit = (x: Float32Array | undefined) => { if (x && x.length === n) return x; const y = new Float32Array(n); if (x) y.set(x.subarray(0, n)); return y; };
    const l = fit(pcm.channels[0]), r = pcm.channels.length > 1 ? fit(pcm.channels[1]) : l;
    if (this.measure) this.countClipping(l, r, timeline);
    return [l, r];
  }
  /** Three samples in a row at full scale means the recorder ran out of room there. */
  private countClipping(l: Float32Array, r: Float32Array, timeline: number): void {
    for (let i = Math.max(0, this.start - timeline), end = Math.min(l.length, this.end - timeline), run = 0; i < end; i++) {
      run = Math.max(Math.abs(l[i]), Math.abs(r[i])) >= 0.9995 ? run + 1 : 0;
      if (run === 3) { if (!this.plan.clipped++) this.plan.clippedAt = timeline + i; }
    }
  }

  /** Clip gain automation, fades and edge ramps for timeline samples [from, from + n). */
  private shape(from: number, n: number, l: Float32Array, r: Float32Array): void {
    const { plan, start, end } = this, c = plan.clip, lead = Math.max(0, Math.min(n, start - from)), stop = Math.max(lead, Math.min(n, end - from));
    if (lead > 0) { l.fill(0, 0, lead); r.fill(0, 0, lead); }
    if (stop < n) { l.fill(0, stop, n); r.fill(0, stop, n); }
    if (stop === lead) return;
    const fades = c.fadeIn > 0 || c.fadeOut > 0;
    const level = (f: number) => {
      let g = dbToGain(clamp(this.value(c.gain, f, 'volume'), SILENCE_DB, 60));
      if (c.fadeIn > 0 && f < c.fadeIn) g *= Math.sin((Math.PI / 2) * clamp(f / c.fadeIn, 0, 1));
      if (c.fadeOut > 0 && f > c.duration - c.fadeOut) g *= Math.sin((Math.PI / 2) * clamp((c.duration - f) / c.fadeOut, 0, 1));
      return g;
    };
    if (typeof c.gain === 'number' && !fades) { const g = level(0); scale(l, stop, g); scale(r, stop, g); }
    else this.automate(from, lead, stop, level, (i, g) => { l[i] *= g; r[i] *= g; });
    if (plan.rampIn) for (let i = lead, k = from + lead - start; i < stop && k < RAMP; i++, k++) { l[i] *= rampUp[k]; r[i] *= rampUp[k]; }
    // A continued clip fades out while its continuation fades in; both ramps add up to exactly one.
    if (plan.rampOut) for (let i = Math.max(lead, end - RAMP - from); i < stop; i++) { const k = i + from - (end - RAMP), g = 1 - rampUp[k]; l[i] *= g; r[i] *= g; }
  }

  /** Equal-power balance; the centre is unchanged and a hard-panned side gains 3 dB. */
  private pan(t: number, skip: number, n: number, l: Float32Array, r: Float32Array, from: number): void {
    const c = this.plan.clip, { outL, outR } = this, o = t - from, angle = (f: number) => ((clamp(this.value(c.pan, f, 'pan'), -1, 1) + 1) * Math.PI) / 4;
    if (c.pan === 0) { outL.set(l.subarray(skip, n), o + skip); outR.set(r.subarray(skip, n), o + skip); return; }
    const place = (i: number, a: number) => { outL[o + i] = l[i] * Math.SQRT2 * Math.cos(a); outR[o + i] = r[i] * Math.SQRT2 * Math.sin(a); };
    if (typeof c.pan === 'number') { const a = angle(0); addScaled(outL, o + skip, l, skip, n - skip, Math.SQRT2 * Math.cos(a)); addScaled(outR, o + skip, r, skip, n - skip, Math.SQRT2 * Math.sin(a)); }
    else this.automate(t, skip, n, angle, place);
  }

  /** Calls `apply` for buffer indices [a, b) with a value interpolated between control points fixed to the clip, not to the block. */
  private automate(from: number, a: number, b: number, value: (clipFrame: number) => number, apply: (i: number, v: number) => void): void {
    const { at0, perFrame } = this.plan, origin = Math.round(at0);
    for (let i = a; i < b;) {
      const k = Math.floor((from + i - origin) / CONTROL), next = Math.min(b, (k + 1) * CONTROL + origin - from), v0 = value((k * CONTROL) / perFrame);
      const dv = (value(((k + 1) * CONTROL) / perFrame) - v0) / CONTROL;
      for (let j = from + i - origin - k * CONTROL; i < next; i++, j++) apply(i, v0 + dv * j);
    }
  }
  private value(a: Anim<number>, f: number, what: string): number {
    if (typeof a === 'number') return a;
    try { const v = at(a, f, this.plan.ctx); if (Number.isFinite(v)) return v; } catch (e) { this.onWarning(`The ${what} expression on “${this.plan.name}” does not work (${(e as Error).message}), so its base value was used.`); }
    return 'expr' in a ? (a.base ?? 0) : 0;
  }
}

// ───────────────────────────── buses ─────────────────────────────

/** Music stays down through pauses this short, so it does not surge between words. */
/** A gap this long before the next clip is a real break, and the music may come back up. */
const SOON_SEC = 2.5;
/** Never shorter, or the music would flutter between syllables. */
const LEAST_HOLD_SEC = 0.25;
/** Follows a key signal and returns the gain for the bus it lowers. */
class Ducker {
  private spec: NonNullable<Bus['duck']>; private power = 0; private db = 0; private last = 1; private held = 0; private fall = poleFor(12); private att: number; private rel: number;
  static readonly STEP = 32;
  constructor(spec: NonNullable<Bus['duck']>) {
    this.spec = spec;
    // attackMs / releaseMs are the time to cover 90% of the change.
    this.att = poleFor(spec.attackMs / 2.3, RATE / Ducker.STEP); this.rel = poleFor(spec.releaseMs / 2.3, RATE / Ducker.STEP);
  }
  /** `over`: nothing more is coming on the bus it listens to, so there is no next sentence to wait for. */
  run(l: Float32Array, r: Float32Array, n: number, out: Float32Array, over: boolean): void {
    const { STEP } = Ducker, { amount, threshold } = this.spec, least = (LEAST_HOLD_SEC * RATE) / STEP, hold = Math.max(least, ((this.spec.holdMs ?? 0) / 1000) * (RATE / STEP));
    if (over) this.held = Math.min(this.held, least);
    for (let i = 0; i < n; i += STEP) {
      const to = Math.min(n, i + STEP);
      for (let j = i; j < to; j++) { const x = (l[j] * l[j] + r[j] * r[j]) / 2; this.power += (x - this.power) * this.fall; }
      const active = smoothstep(threshold - 3, threshold + 3, 10 * Math.log10(this.power + 1e-12)), want = -Math.abs(amount) * active;
      if (want < this.db) { this.db += (want - this.db) * this.att; this.held = hold; }
      else if (this.held > 0) this.held--;
      else this.db += (want - this.db) * this.rel;
      const g = dbToGain(this.db), step = (g - this.last) / STEP;
      for (let j = i, v = this.last; j < to; j++) { v += step; out[j] = v; }
      this.last = g;
    }
  }
}

interface BusRun { bus: Bus; /** Clips not started yet, in order. */ waiting: Plan[]; live: Voice[]; l: Float32Array; r: Float32Array; chain: FxChain; align: DelayLine[]; look: DelayLine[]; duck: Ducker | null; curve: Float32Array }
interface Block { pos: number; n: number; master: Float32Array[]; buses: Float32Array[][] }

class Mixer {
  readonly seq: Sequence; readonly total: number; readonly perFrame: number; readonly busIds: string[]; readonly warnings: string[] = [];
  private plans: Plan[]; private buses: Bus[]; private src: PcmSource; private signal?: AbortSignal;

  constructor(p: Project, seqId: string, src: PcmSource, o: MixOptions) {
    this.seq = getSequence(p, seqId); this.src = src; this.signal = o.signal;
    this.perFrame = (RATE * this.seq.fps.den) / this.seq.fps.num; this.total = Math.round(this.seq.duration * this.perFrame);
    const known = [...this.seq.buses], solo = known.some((b) => b.solo), flat = flattenAudio(p, seqId);
    for (const id of new Set(flat.map((f) => f.bus))) if (!known.some((b) => b.id === id)) known.push({ id, name: id, gain: 0, muted: false, solo: false, fx: [] });
    this.buses = known.filter((b) => !b.muted && (!solo || b.solo) && !(o.music === 'none' && b.id === 'music'));
    for (const b of this.buses) if (b.duck && !known.some((k) => k.id === b.duck!.by)) this.warn(`“${b.name}” is set to dip under a bus called “${b.duck.by}”, which this timeline does not have, so it plays at full level.`);
    this.plans = this.plan(p, flat.filter((f) => this.buses.some((b) => b.id === f.bus)));
    this.busIds = this.buses.map((b) => b.id).filter((id) => this.plans.some((v) => v.bus === id));
    if (!flat.length) this.warn('This timeline has no sound.');
    else if (!this.plans.length) this.warn(o.music === 'none' && flat.every((f) => f.bus === 'music') ? 'Without music, this timeline has no sound.' : 'Every sound on this timeline is muted.');
  }
  warn = (s: string): void => { if (!this.warnings.includes(s)) this.warnings.push(s); };

  private plan(p: Project, flat: FlatAudio[]): Plan[] {
    const out: Plan[] = [];
    for (const f of flat) {
      let clip = f.clip;
      const asset = clip.kind === 'audio' ? p.assets[clip.assetId] : undefined, name = clip.name || asset?.name || (clip.kind === 'synth' ? clip.generator : clip.id);
      if (clip.kind === 'audio') {
        if (!asset) throw new Error(`“${name}” uses a recording that is no longer in this project. Relink it or remove the clip.`);
        if (!asset.audio && asset.kind !== 'audio') { this.warn(`“${name}” has no sound of its own.`); continue; }
        if (clip.clean && !asset.derived.audioClean) { this.warn(`“${name}” has no noise-reduced version yet, so its original sound was used.`); clip = { ...clip, clean: false }; }
      }
      const at0 = f.origin * this.perFrame, whole = clip.kind === 'synth' && isWhole(clip.generator, clip.params, (clip.duration * this.perFrame) / RATE);
      out.push({
        ...f, clip, name, at0, from0: Math.round(f.from * this.perFrame), to0: Math.min(this.total, Math.round(f.to * this.perFrame)), perFrame: this.perFrame, joinIn: false, joinOut: false,
        // Generated sounds begin and end at zero by themselves, and a ramp would dull the attack of a tap.
        rampIn: !whole || f.from > f.origin, rampOut: !whole || f.to < f.origin + clip.duration,
        ctx: { fps: this.seq.fps.num / this.seq.fps.den, duration: clip.duration, seed: clip.kind === 'synth' ? clip.seed : p.seed }, clipped: 0, clippedAt: 0,
      });
    }
    // Two clips that continue the same recording (a split, or a trimmed-and-healed edit) must sound uncut.
    for (const a of out) for (const b of out) if (a !== b && !a.joinOut && !b.joinIn && a.to0 === b.from0 && continues(a, b)) { a.joinOut = b.joinIn = true; }
    return out;
  }

  /** Mixes [from, to), starting earlier when effects need it, and passes unnormalised blocks to `sink` in order. */
  async run(from: number, to: number, measure: boolean, sink: (b: Block) => void | Promise<void>, onProgress?: (f: number) => void): Promise<void> {
    const begin = Math.max(0, Math.floor((from - PREROLL) / BLOCK) * BLOCK), silent = new Float32Array(BLOCK);
    const chains = this.buses.map((b) => new FxChain(b.fx)), busLate = Math.max(0, ...chains.map((c) => c.latency));
    const ducks = this.buses.map((b) => (b.duck && this.buses.some((k) => k.id === b.duck!.by) && b.duck.by !== b.id ? b.duck : null));
    // Buses run slightly late so ducking can hear the voice coming and be down when it arrives.
    const look = Math.round((clamp(Math.max(0, ...ducks.map((d) => d?.attackMs ?? 0)), 0, 150) / 1000) * RATE), late = busLate + look;
    const runs: BusRun[] = this.buses.map((bus, i) => ({
      bus, chain: chains[i], waiting: this.plans.filter((p) => p.bus === bus.id && p.to0 + LONGEST_TAIL > begin).sort((a, b) => a.from0 - b.from0), live: [], l: new Float32Array(BLOCK), r: new Float32Array(BLOCK),
      align: [0, 1].map(() => new DelayLine(busLate - chains[i].latency)), look: [0, 1].map(() => new DelayLine(look)), duck: ducks[i] ? new Ducker(ducks[i]!) : null, curve: new Float32Array(BLOCK),
    }));
    for (let pos = begin; pos < to + late; pos += BLOCK) {
      this.signal?.throwIfAborted();
      const n = Math.min(BLOCK, to + late - pos);
      for (const b of runs) {
        b.live = b.live.filter((v) => v.done > pos);
        while (b.waiting.length && b.waiting[0].from0 < pos + n) b.live.push(new Voice(b.waiting.shift()!, this.src, measure, this.warn));
      }
      await Promise.all(runs.flatMap((b) => b.live.map((v) => v.render(pos, n))));
      for (const b of runs) {
        b.l.fill(0); b.r.fill(0);
        for (const v of b.live) { addScaled(b.l, 0, v.outL, 0, n, 1); addScaled(b.r, 0, v.outR, 0, n, 1); }
        b.chain.process(b.l, b.r, n);
        const g = dbToGain(b.bus.gain);
        scale(b.l, n, g); scale(b.r, n, g);
        b.align[0].run(b.l, n); b.align[1].run(b.r, n);
      }
      for (const b of runs) if (b.duck) { const key = runs.find((k) => k.bus.id === b.bus.duck!.by); b.duck.run(key?.l ?? silent, key?.r ?? silent, n, b.curve, !key || (!key.live.length && !(key.waiting[0]?.from0 < pos + SOON_SEC * RATE))); }
      const skip = Math.max(0, late - (pos - begin));
      const master = [new Float32Array(Math.max(0, n - skip)), new Float32Array(Math.max(0, n - skip))], buses: Float32Array[][] = [];
      for (const b of runs) {
        b.look[0].run(b.l, n); b.look[1].run(b.r, n);
        if (b.duck) { multiply(b.l, n, b.curve); multiply(b.r, n, b.curve); }
        if (skip >= n) continue;
        addScaled(master[0], 0, b.l, skip, n - skip, 1); addScaled(master[1], 0, b.r, skip, n - skip, 1);
        if (this.busIds.includes(b.bus.id)) buses.push([b.l.slice(skip, n), b.r.slice(skip, n)]);
      }
      if (skip < n) {
        const at0 = pos + skip - late, block = { pos: at0, n: n - skip, master, buses };
        this.closeEnd(block);
        await sink(block);
      }
      onProgress?.(Math.min(1, (pos + n - begin) / (to + late - begin)));
    }
  }
  /** An echo still ringing on the last frame ends in a ramp rather than a click. */
  private closeEnd(b: Block): void {
    const from = this.total - RAMP;
    if (b.pos + b.n <= from) return;
    for (const pair of [b.master, ...b.buses]) for (const x of pair) for (let i = Math.max(0, from - b.pos); i < b.n; i++) x[i] *= 1 - rampUp[Math.min(RAMP - 1, b.pos + i - from)];
  }

  explain(plan: GainPlan, target: number): void {
    const now = plan.lufs.toFixed(1);
    if (plan.limitedBy === 'silent') { if (this.plans.length) this.warn('Nothing can be heard: every sound on this timeline is silent or far too quiet.'); }
    else if (plan.limitedBy === 'spiky') this.warn(`The mix sits at ${now} LUFS instead of ${target}. It is mostly short sounds, and raising it further would flatten them.`);
    else if (plan.limitedBy === 'peaks') this.warn(`The mix sits at ${now} LUFS instead of ${target}. Going louder would need heavy limiting and sound squashed.`);
    else if (plan.limitedBy === 'quiet') this.warn(`The mix sits at ${now} LUFS instead of ${target}. The recordings are so quiet that raising them further would mostly raise noise.`);
    else if (plan.gain > dbToGain(18)) this.warn(`The recordings were very quiet and were raised by ${Math.round(gainToDb(plan.gain))} dB, so background noise may be noticeable.`);
    for (const p of this.plans) if (p.clipped >= 5) this.warn(`“${p.name}” is distorted at its source: the recording was too loud and clipped in ${p.clipped} places, first at ${clock(p.clippedAt / RATE)}. Lowering it cannot undo that.`);
  }
}

const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function continues(a: Plan, b: Plan): boolean {
  const x = a.clip, y = b.clip;
  if (x.kind !== 'audio' || y.kind !== 'audio' || a.bus !== b.bus || x.assetId !== y.assetId || x.clean !== y.clean || x.channel !== y.channel) return false;
  if (x.timeMap || y.timeMap || x.speed !== y.speed || x.fadeOut || y.fadeIn) return false;
  const line = (p: Plan, c: AudioClip) => c.sourceIn * RATE - p.at0 * c.speed;
  return Math.abs(line(a, x) - line(b, y)) < 0.75;
}

// ───────────────────────────── master ─────────────────────────────

/** Applies the master gain and limiter to master and stems alike, trailing its input by the limiter's look-ahead. */
class Finisher {
  private limiter: Limiter; private held: Float32Array[] | null = null; private pos = -1;
  constructor(gain: number, ceiling: number) { this.limiter = new Limiter(2, gain, ceiling); }
  push(b: Block): Block {
    if (this.pos < 0) this.pos = b.pos;
    return this.apply([...b.master, ...b.buses.flat()], this.limiter.push(b.master));
  }
  flush(): Block | null { return this.held ? this.apply(this.held.map(() => new Float32Array(0)), this.limiter.flush()) : null; }
  private apply(fresh: Float32Array[], g: Float32Array): Block {
    const all = fresh.map((x, k) => { const h = this.held?.[k]; if (!h?.length) return x; const y = new Float32Array(h.length + x.length); y.set(h); y.set(x, h.length); return y; });
    const out = all.map((x) => { const y = x.slice(0, g.length); multiply(y, y.length, g); return y; });
    this.held = all.map((x) => x.slice(g.length));
    const block = { pos: this.pos, n: g.length, master: out.slice(0, 2), buses: Array.from({ length: (out.length - 2) / 2 }, (_, i) => out.slice(2 + i * 2, 4 + i * 2)) };
    this.pos += g.length;
    return block;
  }
}

function setup(p: Project, seqId: string, src: PcmSource, o: MixOptions) {
  const mixer = new Mixer(p, seqId, src, o), m = mixer.seq.master;
  const from = o.range ? clamp(Math.round(o.range[0] * mixer.perFrame), 0, mixer.total) : 0, to = o.range ? clamp(Math.round(o.range[1] * mixer.perFrame), from, mixer.total) : mixer.total;
  if (to <= from) throw new Error('The requested range is empty.');
  const choose = (meter: Meter | null): number => {
    if (o.gainDb !== undefined) return dbToGain(o.gainDb);
    const plan = planGain(meter!, m.lufs, m.truePeak);
    if (m.normalize || plan.limitedBy === 'silent') mixer.explain(plan, m.lufs); else mixer.explain({ gain: 1, lufs: m.lufs, limitedBy: 'nothing' }, m.lufs);
    return m.normalize ? plan.gain : 1;
  };
  return { mixer, from, to, ceiling: m.truePeak, choose };
}
const report = (meter: Meter, gain: number, warnings: string[]): MixReport => { const l = loudnessOf(meter.finish()); return { lufs: l.integrated, truePeak: l.truePeak, gainDb: gainToDb(gain), warnings }; };

/** Mixes a sequence and returns finished 48 kHz stereo. Holds the whole result in memory (23 MB a minute); see `mixStream` for long films. */
export async function mixSequence(p: Project, seqId: string, src: PcmSource, o: MixOptions): Promise<MixResult> {
  const { mixer, from, to, ceiling, choose } = setup(p, seqId, src, o), whole = from === 0 && to === mixer.total;
  const master = stereo(to - from), stems: Record<string, Pcm> = {}, final = new Meter(2, RATE, true);
  if (o.stems) for (const id of mixer.busIds) stems[id] = stereo(to - from);
  const store = (b: Block) => {
    const a = Math.max(0, from - b.pos), z = Math.min(b.n, to - b.pos);
    if (z <= a) return;
    const put = (d: Pcm, s: Float32Array[]) => { for (let c = 0; c < 2; c++) d.channels[c].set(s[c].subarray(a, z), b.pos + a - from); };
    put(master, b.master);
    if (o.stems) mixer.busIds.forEach((id, i) => put(stems[id], b.buses[i]));
  };
  const finish = (b: Block | null) => { if (!b) return; store(b); const a = Math.max(0, from - b.pos), z = Math.min(b.n, to - b.pos); if (z > a) final.push(b.master.map((x) => x.subarray(a, z))); };

  let gain: number;
  if (whole && o.gainDb === undefined) {
    // One pass: mix into the result, choose the gain, then finish it in place.
    const meter = new Meter(2);
    await mixer.run(0, to, true, (b) => { meter.push(b.master); store(b); }, (f) => o.onProgress?.(f * 0.9));
    gain = choose(meter.finish());
    const fin = new Finisher(gain, ceiling), pcms = [master, ...(o.stems ? mixer.busIds.map((id) => stems[id]) : [])];
    for (let i = 0; i < to; i += BLOCK) { const z = Math.min(to, i + BLOCK), cut = pcms.map((d) => d.channels.map((x) => x.slice(i, z))); finish(fin.push({ pos: i, n: z - i, master: cut[0], buses: cut.slice(1) })); }
    finish(fin.flush());
  } else {
    gain = await gainFor(mixer, o, choose, 0.8);
    const fin = new Finisher(gain, ceiling);
    await mixer.run(from, to, o.gainDb !== undefined, (b) => finish(fin.push(b)), (f) => o.onProgress?.(0.8 + f * 0.2));
    finish(fin.flush());
  }
  return { master, stems, ...report(final, gain, mixer.warnings) };
}

/** Same mix as `mixSequence`, delivered in order through `write` without holding it all. Mixes twice: once to measure, once to write. */
export async function mixStream(p: Project, seqId: string, src: PcmSource, o: MixOptions, write: (master: Pcm, stems: Record<string, Pcm>) => void | Promise<void>): Promise<MixReport & { samples: number }> {
  const { mixer, from, to, ceiling, choose } = setup(p, seqId, src, o), final = new Meter(2, RATE, true), gain = await gainFor(mixer, o, choose, 0.5), fin = new Finisher(gain, ceiling);
  const emit = async (b: Block | null) => {
    if (!b) return;
    const a = Math.max(0, from - b.pos), z = Math.min(b.n, to - b.pos);
    if (z <= a) return;
    const cut = (x: Float32Array[]): Pcm => ({ sampleRate: RATE, channels: x.map((c) => c.subarray(a, z)) }), master = cut(b.master);
    final.push(master.channels);
    await write(master, o.stems ? Object.fromEntries(mixer.busIds.map((id, i) => [id, cut(b.buses[i])])) : {});
  };
  await mixer.run(from, to, o.gainDb !== undefined, (b) => emit(fin.push(b)), (f) => o.onProgress?.(0.5 + f * 0.5));
  await emit(fin.flush());
  return { ...report(final, gain, mixer.warnings), samples: to - from };
}

async function gainFor(mixer: Mixer, o: MixOptions, choose: (m: Meter | null) => number, share: number): Promise<number> {
  if (o.gainDb !== undefined) return choose(null);
  const meter = new Meter(2);
  await mixer.run(0, mixer.total, true, (b) => meter.push(b.master), (f) => o.onProgress?.(f * share));
  return choose(meter.finish());
}
