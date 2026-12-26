/**
 * Puts a learned look on a cut that already exists, on a copy. The story is not touched: the same clips in the same order show the
 * same seconds of their sources, the same words are said and shown, and every beat stays on its frame. What changes is how it is
 * shown: extra punch-ins, joins, pushes, colour, the look of the words, and CUT's own music and effects.
 */
import {
  clipEnd, collectDeps, CUE_PRESETS, framesToSec, hashString, isAnimated, lockAt, mapTime, newId, rng, secToFrames, shiftLocalTimes, stableStringify,
  type Anim, type CaptionClip, type CaptureClip, type Clip, type CueOptions, type Cut, type CutPlan, type Effect, type ImageClip, type Key, type Project, type Rect, type Sequence, type SynthClip, type TextClip, type TextStyle, type Track, type Transition, type Vec3, type Vec4, type VideoClip,
} from '@cut/core';
import { bedGrid } from '@cut/audio';
import { breakText, captureRect, charsPerLine, checkCut, contrast, coverCrop, getLook, groupWords, layoutFor, LOOKS, measureText, scaleStyle, type Look } from '@cut/director';
import { gradeTowards, isNeutral } from './colour.ts';
import { regrounded, resolveLook, SHAKE_PX, transitionOf, type LearnedLook } from './look.ts';
import { clamp, mix, quantile, round } from './stats.ts';
import { GROUPS, type GroupId, type Learned } from './types.ts';

export type Picture = VideoClip | CaptureClip | ImageClip;
/** What was measured in the user's own footage. Without it, colour and framing do less and say so. */
export interface Facts { /** RGBA samples per asset. */ pixels?: Record<string, Uint8ClampedArray>; /** Largest face per clip, 0..1 of the source picture. */ faces?: Record<string, Rect>; /** Faces could not be looked for in some of the footage. */ blind?: boolean }
export interface Note { group: GroupId; text: string }
export interface Styled { cut: Cut; sequences: Sequence[]; changes: Note[]; skipped: Note[] }
export interface ApplyOptions { facts?: Facts; now?: string }
/** Kept in the project next to the copy, so the studio can show both together. */
export interface StyledRecord { from: string; look: string; changes: Note[]; skipped: Note[] }

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isPicture = (c: Clip): c is Picture => c.kind === 'video' || c.kind === 'capture' || c.kind === 'image';

/** The look a cut was made in, or one of CUT's own when that is no longer there. */
export function lookOfCut(p: Project, cut: Cut): Look { try { return getLook(cut.look, p.looks); } catch { return LOOKS['premium-minimal']; } }

function copySequences(p: Project, rootId: string, label: string): { root: Sequence; sequences: Sequence[] } {
  const ids = new Set<string>(), need = (id: string) => { if (ids.has(id) || !p.sequences[id]) return; for (const d of collectDeps(p, id).sequences) ids.add(d); for (const v of p.sequences[id].openings?.variants ?? []) need(v.sequenceId); };
  need(rootId);
  const to = new Map([...ids].map((id) => [id, newId('seq')])), rename = (o: unknown): void => { if (!o || typeof o !== 'object') return; if (Array.isArray(o)) { o.forEach(rename); return; } const r = o as Record<string, unknown>; for (const [k, v] of Object.entries(r)) if (k === 'sequenceId' && typeof v === 'string' && to.has(v)) r[k] = to.get(v); else rename(v); };
  const sequences = [...ids].map((id) => { const s = JSON.parse(JSON.stringify(p.sequences[id])) as Sequence; rename(s.tracks); if (s.openings) rename(s.openings.variants); s.id = to.get(id)!; return s; }), root = sequences.find((s) => s.id === to.get(rootId))!;
  root.name = `${root.name}, ${label}`;
  return { root, sequences };
}

export function applyLook(p: Project, cutId: string, look: LearnedLook, o: ApplyOptions = {}): Styled {
  const cut = p.cuts.find((c) => c.id === cutId);
  if (!cut || !p.sequences[cut.sequenceId]) throw new Error('That cut is no longer in the project.');
  const l = look.learned, on = (g: GroupId) => (l.mix[g].on && l.targets[g] ? l.mix[g].amount / 100 : 0), changes: Note[] = [], skipped: Note[] = [], say = (group: GroupId, text: string) => { if (!changes.some((c) => c.text === text)) changes.push({ group, text }); }, no = (group: GroupId, text: string) => { if (!skipped.some((c) => c.text === text)) skipped.push({ group, text }); };
  // The cut keeps its own layout, fonts and palette; the groups move that look towards the reference. At 0 it is the original.
  const own = lookOfCut(p, cut), baseId = LOOKS[cut.look] ? cut.look : ((own as LearnedLook).learned?.base ?? 'premium-minimal'), to = resolveLook({ id: look.id, label: look.label, learned: { ...l, base: baseId } });
  const { root, sequences } = copySequences(p, cut.sequenceId, look.label), work = new Styler(p, cut, own, to, l, o.facts ?? {}, on, say, no);
  for (const s of sequences) work.style(s, s === root);
  work.report();
  const made: Cut = {
    ...(JSON.parse(JSON.stringify(cut)) as Cut), id: newId('cut'), sequenceId: root.id, name: `${cut.name}, ${look.label}`, look: look.id, approved: false, warnings: [], createdAt: o.now ?? new Date().toISOString(),
    direction: {
      ...cut.direction, opening: `The same opening as “${cut.name}”.`, ending: 'The same ending.',
      shots: textOf(changes, ['rhythm', 'camera', 'transitions', 'framing', 'colour']) || 'As in the original.', text: textOf(changes, ['captions']) || 'As in the original.', sound: textOf(changes, ['sound']) || 'As in the original.',
    },
  };
  delete made.derivedFrom;
  // The same checks every cut gets, minus what was already true of the original.
  const before = checkCut(p, cut), whole: Project = { ...p, looks: { ...p.looks, [look.id]: look }, sequences: { ...p.sequences, ...Object.fromEntries(sequences.map((s) => [s.id, s])) } };
  // Fast speech makes fast subtitles in both. That is only worth a warning when the copy has more of them.
  const quick = (w: string) => { const n = /^(One|\d+) subtitles? (?:is|are) faster than/.exec(w)?.[1]; return n === 'One' ? 1 : Number(n ?? 0); }, had = Math.max(0, ...before.map(quick));
  made.checks = checkCut(whole, made);
  made.warnings = [...cut.warnings, ...made.checks.filter((x) => !before.includes(x) && !(quick(x) && quick(x) <= had))];
  const order = (a: Note, b: Note) => GROUPS.indexOf(a.group) - GROUPS.indexOf(b.group);
  return { cut: made, sequences, changes: changes.sort(order), skipped: skipped.sort(order) };
}
const textOf = (c: Note[], g: GroupId[]) => c.filter((x) => g.includes(x.group)).map((x) => x.text).join(' ');

/**
 * The last touches on a new cut that was directed in a learned look. The recipe and the builder already gave it the words, the
 * grade, the shot length and the music; this adds what depends on the finished shots: extra steps closer, the right share of
 * joins and moving shots, and colour matched to the real footage.
 */
export function finishPlan(p: Project, plan: CutPlan, look: LearnedLook, facts: Facts = {}): Note[] {
  const trial: Project = { ...p, assets: { ...Object.fromEntries(plan.assets.map((a) => [a.id, a])), ...p.assets }, evidence: { ...Object.fromEntries((plan.evidence ?? []).map((e) => [e.id, e])), ...p.evidence }, sequences: { ...p.sequences, ...Object.fromEntries(plan.sequences.map((q) => [q.id, q])) } };
  // The saved look the cut was built with may come from an earlier version of CUT, whose grade can differ a little from today's.
  const l = look.learned, notes: Note[] = [], late = new Set<GroupId>(['rhythm', 'camera', 'transitions', 'colour', 'framing']), on = (g: GroupId) => (late.has(g) && l.mix[g].on && l.targets[g] ? l.mix[g].amount / 100 : 0);
  const work = new Styler(trial, plan.cut, lookOfCut(p, plan.cut), look, l, facts, on, (group, text) => { notes.push({ group, text }); }, () => undefined, true);
  for (const s of plan.sequences) work.style(s, s.id === plan.cut.sequenceId);
  const names = namesIn(p);
  for (const s of plan.sequences) for (const t of s.tracks) for (const c of t.clips) if (c.kind === 'text' && c.style.uppercase && names.has(flat(c.text).toLowerCase())) c.style.uppercase = false;
  work.report();
  return notes;
}

/** A name is spelled the way its owner spells it, also in a look that is all capitals. */
const namesIn = (p: Project): Set<string> => new Set([p.brand.name, ...p.sites.map((x) => x.productName)].filter(Boolean).map((x) => x.toLowerCase()));

/** Adds a styled copy to a project draft. With `replace`, an earlier copy of the same cut makes room for it. */
export function addStyled(d: Project, s: Styled, from: string, lookId: string, replace?: string): void {
  const kept = (d.settings.styled ?? {}) as Record<string, StyledRecord>, old = replace && kept[replace]?.from === from ? d.cuts.find((c) => c.id === replace) : undefined;
  if (old) dropStyled(d, old.id);
  for (const q of s.sequences) d.sequences[q.id] = q;
  d.cuts.push(s.cut);
  d.settings.styled = { ...(d.settings.styled as object | undefined), [s.cut.id]: { from, look: lookId, changes: s.changes, skipped: s.skipped } satisfies StyledRecord };
}
/** Removes a styled copy and the timelines that only it uses. */
export function dropStyled(d: Project, cutId: string): void {
  const cut = d.cuts.find((c) => c.id === cutId), kept = { ...(d.settings.styled as Record<string, StyledRecord> | undefined) };
  delete kept[cutId]; d.settings.styled = kept;
  if (!cut) return;
  d.cuts = d.cuts.filter((c) => c.id !== cutId);
  const used = (id: string): string[] => (d.sequences[id] ? [...collectDeps(d, id).sequences, ...(d.sequences[id].openings?.variants ?? []).flatMap((v) => [v.sequenceId, ...(d.sequences[v.sequenceId] ? collectDeps(d, v.sequenceId).sequences : [])])] : []), mine = used(cut.sequenceId), others = new Set(d.cuts.flatMap((c) => used(c.sequenceId)));
  for (const id of new Set(mine)) if (!others.has(id)) delete d.sequences[id];
}

class Styler {
  private p: Project; private cut: Cut; private own: Look; private to: LearnedLook; private l: Learned; private facts: Facts; private on: (g: GroupId) => number; private say: (g: GroupId, t: string) => void; private no: (g: GroupId, t: string) => void;
  private n = { punched: 0, merged: 0, joins: 0, blended: 0, plain: 0, pushed: 0, still: 0, shaken: 0, graded: 0, reframed: 0, cues: 0, before: 0, words: 0, texts: 0, grounds: 0, locked: 0, shots: 0, captured: 0, films: 0 };
  private grades = new Map<string, ReturnType<typeof gradeTowards>>();
  private rand: () => number;
  /** A new cut in this look, which already has the joins its builder gave it. */
  private fresh: boolean;
  constructor(p: Project, cut: Cut, own: Look, to: LearnedLook, l: Learned, facts: Facts, on: Styler['on'], say: Styler['say'], no: Styler['no'], fresh = false) {
    this.fresh = fresh; this.p = p; this.cut = cut; this.own = own; this.to = to; this.l = l; this.facts = facts; this.on = on; this.say = say; this.no = no;
    this.rand = rng(parseInt(hashString(`${p.seed}${cut.id}`).slice(0, 6), 36));
  }

  style(s: Sequence, main: boolean): void {
    const track = this.pictureTrack(s), k = Math.min(s.width, s.height) / 1080;
    if (this.on('sound')) this.sound(s, main);
    if (track) {
      const before = track.clips.filter(isPicture);
      this.n.captured += before.filter((c) => c.kind === 'capture').length; this.n.films += before.filter((c) => c.kind !== 'capture').length;
      const joins = this.on('transitions') ? this.straighten(s, track) : null;
      if (this.on('framing')) this.frame(s, track);
      const extra = this.on('rhythm') ? this.pace(s, track, main) : new Set<string>();
      if (this.on('camera')) this.move(s, track, k);
      if (joins) this.blend(s, track, extra);
      this.n.shots += track.clips.filter(isPicture).length;
    }
    if (this.on('colour')) this.colour(s);
    if (this.on('captions')) this.captions(s, k);
  }

  /** The track that carries the picture: the one with the most film or pages on it. */
  private pictureTrack(s: Sequence): Track | null {
    const long = (t: Track) => t.clips.reduce((n, c) => n + (isPicture(c) || c.kind === 'sequence' ? c.duration : 0), 0);
    return s.tracks.filter((t) => t.kind === 'visual' && !t.hidden && t.clips.some((c) => isPicture(c))).sort((a, b) => Number(b.name.startsWith('Picture')) - Number(a.name.startsWith('Picture')) || long(b) - long(a))[0] ?? null;
  }
  private free(s: Sequence, t: Track, c: Clip, what: 'trims' | 'captions' | 'music' | 'framing' = 'framing'): boolean { const ok = !t.locked && !c.locked && !lockAt(s, t, c.start, clipEnd(c), what) && !lockAt(s, t, c.start, clipEnd(c), 'trims'); if (!ok) this.n.locked++; return ok; }
  private sec(s: Sequence, f: number) { return framesToSec(f, s.fps); }
  /** Two pictures side by side are one composition. Moving closer in one of them would make it look like a mistake. */
  private shares(s: Sequence, t: Track, c: Picture): boolean { return c.kind !== 'capture' && c.box[0] * c.box[1] < s.width * s.height * 0.75 && s.tracks.some((o) => o !== t && !o.hidden && o.clips.some((x) => (x.kind === 'video' || x.kind === 'image') && x.start < clipEnd(c) && clipEnd(x) > c.start && x.box[0] * x.box[1] >= c.box[0] * c.box[1] * 0.5)); }
  /** Longest side of the source behind a clip, for knowing how close it may get before it turns soft. */
  private size(c: Picture): { width: number; height: number } | null { if (c.kind === 'capture') return null; const a = this.p.assets[c.assetId]; return a?.video ?? a?.image ?? null; }

  // ── joins ──

  /** Takes the original look's ordinary joins back to straight cuts. Joins it kept for a turn in the story stay. */
  private straighten(s: Sequence, t: Track): true {
    const usual = this.own.motion.cut?.type;
    if (this.fresh || !usual || usual === this.own.motion.accent.type) return true;
    for (const [i, c] of t.clips.entries()) {
      const prev = t.clips[i - 1];
      if (!prev || !isPicture(c) || !isPicture(prev) || c.in?.type !== usual || clipEnd(prev) <= c.start || !this.free(s, t, c) || !this.free(s, t, prev)) continue;
      prev.duration = c.start - prev.start;
      if ('timeMap' in prev && prev.timeMap) prev.timeMap = trimMap(prev.timeMap, prev.duration);
      delete c.in;
      this.n.plain++;
    }
    return true;
  }
  private blend(s: Sequence, t: Track, extra: Set<string>): void {
    const a = this.on('transitions'), want = this.l.targets.transitions!, had = !this.fresh && this.own.motion.cut ? 1 : 0, kind = a >= 0.5 || !this.own.motion.cut ? transitionOf(want, s.fps.num / s.fps.den) : this.own.motion.cut, share = mix(had, want.share, a);
    const joins = t.clips.flatMap((c, i) => { const prev = t.clips[i - 1]; return prev && isPicture(c) && isPicture(prev) && clipEnd(prev) === c.start && !c.in && !extra.has(c.id) ? [{ c, prev, turn: c.beat !== prev.beat || this.source(c) !== this.source(prev) }] : []; });
    this.n.joins += joins.length;
    const there = this.fresh ? t.clips.filter((c) => isPicture(c) && c.in?.type === kind?.type).length : 0, n = Math.max(0, Math.round((joins.length + there) * share) - there);
    if (!kind || !n) return;
    // Where the story moves on is the natural place for a softer or louder join.
    const order = [...joins.filter((j) => j.turn), ...joins.filter((j) => !j.turn)], picked = n >= joins.length ? joins : spaced(order.slice(0, Math.max(n, joins.filter((j) => j.turn).length)), n);
    for (const { c, prev } of picked) {
      const frames = Math.min(kind.frames, Math.floor(c.duration / 2), Math.floor(prev.duration / 2));
      if (frames < 2 || !this.free(s, t, c) || !this.free(s, t, prev)) continue;
      this.extend(s, prev, frames);
      c.in = { ...kind, frames } as Transition;
      this.n.blended++;
      if (kind.type === 'whip' && this.on('sound') && (this.l.targets.sound?.effects ?? 0) > 8) this.effect(s, 'whoosh', c.start + Math.round(frames / 2), -6);
    }
  }
  private source(c: Picture): string { return c.kind === 'capture' ? c.captureId : c.assetId; }
  /** More of a clip under the next one: from its source while there is some, then its last frame. */
  private extend(s: Sequence, c: Picture, frames: number): void {
    const old = c.duration;
    c.duration += frames;
    if (c.kind === 'image') return;
    if (c.timeMap) { const last = c.timeMap[c.timeMap.length - 1]; if (last.f < c.duration) c.timeMap.push({ f: c.duration, s: mapTime(c.timeMap, old) }); return; }
    if (c.kind !== 'video') return;
    const end = c.sourceIn + this.sec(s, old) * c.speed, spare = (this.p.assets[c.assetId]?.video?.durationSec ?? end) - end;
    if (spare < this.sec(s, frames) * c.speed) c.timeMap = [{ f: 0, s: c.sourceIn }, { f: old, s: end }, { f: c.duration, s: end }];
  }

  // ── rhythm ──

  /** Breaks long shots with a step closer or back, at the lengths the reference uses. Sound, words and timing are not touched. */
  private pace(s: Sequence, t: Track, main: boolean): Set<string> {
    const a = this.on('rhythm'), aim = this.l.targets.rhythm!, seen = this.l.references.flatMap((r) => r.rhythm.data?.shots.values ?? []).sort((x, y) => x - y), scale = seen.length ? aim.shot / (quantile(seen, 0.5) || 1) : 1, extra = new Set<string>(), fps = s.fps.num / s.fps.den;
    /** A length drawn from the whole distribution, not its middle: a real edit is not a metronome. */
    const draw = () => clamp(seen.length >= 4 ? quantile(seen, 0.08 + 0.84 * this.rand()) * scale : aim.shot * mix(aim.quick, aim.slow, this.rand()), 0.5, 15);
    const paid = main ? this.cut.promise?.paidAtFrame : undefined, breaks = this.phrases(s), beats = aim.onBeat * a >= 0.25 ? this.beats(s) : [];
    const clips = [...t.clips];
    for (const c of clips) {
      if (!isPicture(c) || this.shares(s, t, c)) continue;
      const len = this.sec(s, c.duration), typical = mix(len, aim.shot, a);
      if (len < Math.max(1.2, typical * 1.5) || !this.free(s, t, c, 'trims')) continue;
      const at: number[] = [];
      for (let pos = c.start;;) {
        const step = mix(len, draw(), a) * fps, rest = clipEnd(c) - pos;
        if (rest < step * 1.45 || rest < fps * 1.1) break;
        const want = pos + step, reach = step * 0.35, ok = (f: number) => f - pos >= Math.max(12, step * 0.55) && clipEnd(c) - f >= Math.max(15, fps * 0.55) && !(paid !== undefined && f > paid - fps * 0.35 && f < paid + fps * 0.9) && !this.busy(s, c, f);
        const good = [...beats.map((f) => [f, 0] as const), ...breaks.map((f) => [f, beats.length ? 0.4 : 0] as const)].filter(([f]) => Math.abs(f - want) <= reach && ok(f)).sort((x, y) => Math.abs(x[0] - want) / reach + x[1] - Math.abs(y[0] - want) / reach - y[1])[0];
        const f = good ? good[0] : ok(Math.round(want)) ? Math.round(want) : null;
        if (f === null) { pos = Math.round(want); if (clipEnd(c) - pos < step) break; continue; }
        at.push(f); pos = f;
      }
      if (!at.length) continue;
      let last: Picture = c, close = false, made = 0;
      for (const [i, f] of at.entries()) {
        if (!close && !this.canStep(s, last, f, at[i + 1] ?? clipEnd(last))) continue;
        const right = this.split(s, t, last, f);
        // The later part starts from the framing the shot had, so stepping back returns exactly to it.
        close = !close; made++; extra.add(right.id);
        if (close) this.pending.push([right, this.focus(right)]);
        last = right;
      }
      for (const [q, at_] of this.pending.splice(0)) this.closer(q, this.stepFor(q), at_);
      this.n.punched += made ? 1 : 0;
    }
    if (a >= 0.5) this.join(t, s, aim.shot * fps, extra);
    return extra;
  }
  /** The other direction: two pieces of one unbroken take become one shot again when the reference holds longer. */
  private join(t: Track, s: Sequence, want: number, extra: Set<string>): void {
    for (let i = 1; i < t.clips.length; i++) {
      const a = t.clips[i - 1], b = t.clips[i];
      if (a.kind !== 'video' || b.kind !== 'video' || extra.has(b.id) || a.assetId !== b.assetId || a.speed !== b.speed || a.timeMap || b.timeMap || b.in || clipEnd(a) !== b.start || a.duration + b.duration > want * 1.5 || isAnimated(a.crop as Anim<Vec4>) || isAnimated(b.crop as Anim<Vec4>)) continue;
      if (Math.abs(a.sourceIn + this.sec(s, a.duration) * a.speed - b.sourceIn) > 0.6 / (s.fps.num / s.fps.den) || a.evidenceId !== b.evidenceId || !near(a.crop as Vec4 | undefined, b.crop as Vec4 | undefined) || !this.free(s, t, a, 'trims') || !this.free(s, t, b, 'trims')) continue;
      a.duration += b.duration; t.clips.splice(i, 1); i--; this.n.merged++;
    }
  }
  /** Frames at which a new phrase starts, from the captions. */
  private phrases(s: Sequence): number[] {
    const out: number[] = [];
    for (const t of s.tracks) if (t.kind === 'caption') for (const c of t.clips) if (c.kind === 'caption') { if (!c.words.length) { out.push(c.start); continue; } c.words.forEach((w, i) => { const prev = c.words[i - 1]; if (!i || /[.!?,;:]["”’)]?$/.test(prev.text) || w.f0 - prev.f1 > 5) out.push(c.start + Math.max(0, Math.round(w.f0) - 1)); }); }
    return out;
  }
  private beats(s: Sequence): number[] { return s.tracks.flatMap((t) => t.clips).filter((c): c is SynthClip => c.kind === 'synth' && c.generator === 'bed' && c.enabled).flatMap((c) => bedGrid(c.params, this.sec(s, c.duration)).beats.map((b) => c.start + secToFrames(b, s.fps))); }
  /** A tap, a key or a change on the page is being shown right there, and must be seen from one place. */
  private busy(s: Sequence, c: Picture, f: number): boolean {
    if (c.kind !== 'capture') return false;
    const cap = this.p.captures[c.captureId], at = mapTime(c.timeMap, f - c.start);
    return !!cap && (cap.events.some((e) => e.type !== 'settle' && at > e.t - 0.12 && at < e.t + 0.25) || c.highlights.some((h) => Math.abs(h.from - (f - c.start)) < 8));
  }
  /** Pieces of a split shot are still the shot that was looked at. */
  private origin = new Map<string, string>();
  private faceOf(c: Picture): Rect | undefined { return this.facts.faces?.[this.origin.get(c.id) ?? c.id]; }
  private split(s: Sequence, t: Track, c: Picture, f: number): Picture {
    const at = f - c.start, right = JSON.parse(JSON.stringify(c)) as Picture;
    right.id = newId('clip'); this.origin.set(right.id, this.origin.get(c.id) ?? c.id); right.start = f; right.duration = c.duration - at; delete right.in;
    if (right.kind === 'video' && !right.timeMap) right.sourceIn += this.sec(s, at) * right.speed;
    shiftLocalTimes(right, -at);
    c.duration = at; delete c.out;
    if (c.kind === 'capture') { c.highlights = c.highlights.filter((h) => h.from < at).map((h) => ({ ...h, to: Math.min(h.to, at) })); (right as CaptureClip).highlights = (right as CaptureClip).highlights.filter((h) => h.to > 0).map((h) => ({ ...h, from: Math.max(0, h.from) })); }
    t.clips.splice(t.clips.indexOf(c) + 1, 0, right);
    return right;
  }
  private stepFor(c: Picture): number { return c.kind === 'capture' ? 0.82 : 0.78; }
  /** Whether stepping closer keeps everything that matters in view and the picture sharp. */
  private canStep(s: Sequence, c: Picture, from: number, to: number): boolean {
    const z = this.stepFor(c);
    if (c.kind === 'capture') {
      const cap = this.p.captures[c.captureId], fps = s.fps.num / s.fps.den, w = Math.min(...views(c.view).map((v) => v[2]));
      if (!cap || w * z < 150) return false;
      // What is pointed at, pressed or proven in these seconds may not be cut off by the closer view: half a date is worse than no step.
      const t0 = mapTime(c.timeMap, from - c.start) - 0.3, t1 = mapTime(c.timeMap, to - c.start), pressed = cap.events.filter((e) => e.rect && e.type !== 'settle' && e.t >= t0 && e.t <= t1).map((e) => ({ rect: e.rect })), shown = c.highlights.map((h) => ({ rect: h.rect, anchorId: h.anchorId })), proof = this.proof(c);
      if (!pressed.length && !shown.length && !proof) return false;
      const at = this.focus(c, from, to), all = [...pressed, ...shown, ...(proof ? [{ rect: proof }] : [])], whole = (m: { rect?: Rect; anchorId?: string }, f: number) => this.visible(c, c.view, m, f - c.start, fps), closer = (m: { rect?: Rect; anchorId?: string }, f: number) => this.visible(c, zoomView(c.view, z, at), m, f - c.start, fps);
      return [from, Math.round((from + to) / 2), to - 1].every((f) => all.some((m) => whole(m, f) > 0.5) && all.every((m) => closer(m, f) >= whole(m, f) * 0.98));
    }
    const src = this.size(c), crop = src && this.cropOf(c, src), narrow = crop ? Math.min(...crops(crop).map((q) => q[2])) : 0;
    return !!src && narrow * z * src.width >= c.box[0] * 0.42;
  }
  /** Where the page shows what this shot is evidence for. */
  private proof(c: CaptureClip): Rect | null { const e = c.evidenceId ? this.p.evidence[c.evidenceId]?.source : undefined; return e?.rect && e.captureId === c.captureId ? e.rect : null; }
  /** Rectangles on the page that a shot is about. */
  private subjects(c: CaptureClip): { rect?: Rect; anchorId?: string }[] { const e = this.proof(c); return [...c.highlights.map((h) => ({ rect: h.rect, anchorId: h.anchorId })), ...(e ? [{ rect: e, anchorId: undefined }] : [])].filter((x) => x.rect || x.anchorId); }
  /** The point that keeps its place on the canvas while the camera steps closer. */
  private focus(c: Picture, from = c.start, to = clipEnd(c)): [number, number] | null {
    if (c.kind === 'capture') {
      const t0 = mapTime(c.timeMap, from - c.start) - 0.3, t1 = mapTime(c.timeMap, to - c.start), hit = this.p.captures[c.captureId]?.events.filter((e) => e.rect && e.type !== 'settle' && e.t >= t0 && e.t <= t1).map((e) => e.rect!) ?? [];
      if (hit.length) return [hit.reduce((n, q) => n + q[0] + q[2] / 2, 0) / hit.length, hit.reduce((n, q) => n + q[1] + q[3] / 2, 0) / hit.length];
      const r = this.subjects(c).find((x) => x.rect)?.rect;
      return r ? [r[0] + r[2] / 2, r[1] + r[3] / 2] : null;
    }
    const f = this.faceOf(c); return f ? [f[0] + f[2] / 2, f[1] + f[3] * 0.4] : null;
  }
  private cropOf(c: VideoClip | ImageClip, src: { width: number; height: number }): Anim<Vec4> | null { return (c.crop as Anim<Vec4> | undefined) ?? (c.fit === 'cover' ? coverCrop(src, c.box) : null); }
  private pending: [Picture, [number, number] | null][] = [];
  private closer(c: Picture, z: number, at: [number, number] | null): void {
    if (c.kind === 'capture') { c.view = zoomView(c.view, z, at); return; }
    const src = this.size(c), crop = src && this.cropOf(c, src);
    if (crop) c.crop = zoomCrop(crop, z, at);
  }

  // ── framing ──

  private frame(s: Sequence, t: Track): void {
    const a = this.on('framing'), want = this.l.targets.framing!;
    for (const c of t.clips) {
      const face = c.kind === 'video' || c.kind === 'image' ? this.faceOf(c) : undefined;
      if ((c.kind !== 'video' && c.kind !== 'image') || !face || !this.free(s, t, c)) continue;
      // The reference says how large a face is in a whole picture, not in a part of the screen.
      if (c.box[0] * c.box[1] < s.width * s.height * 0.75) continue;
      const src = this.size(c), crop = src && this.cropOf(c, src);
      if (!src || !crop) continue;
      const first = crops(crop)[0], now = face[3] / first[3], goal = mix(now, want.size, a), sharp = (c.box[0] * 0.42) / (first[2] * src.width), z = clamp(now / goal, Math.max(0.5, Math.min(1, sharp)), Math.min(1.6, 1 / Math.max(first[2], first[3])));
      // A face that is not in this shot, or only half, says nothing about its framing.
      const whole = (q: Vec4) => face[0] >= q[0] - 0.005 && face[0] + face[2] <= q[0] + q[2] + 0.005 && face[1] >= q[1] - 0.005 && face[1] + face[3] <= q[1] + q[3] + 0.005;
      if (Math.abs(z - 1) < 0.05 || !whole(first)) continue;
      const next = eachCrop(crop, (q) => { const w = q[2] * z, h = q[3] * z, top = face[1] - face[3] * 0.35, x = face[0] + face[2] / 2 - ((face[0] + face[2] / 2 - q[0]) / q[2]) * w; return inside([x, isAnimated(crop) ? q[1] + (q[3] - h) * 0.4 : top - mix((top - q[1]) / q[3], want.headroom, a) * h, w, h]); });
      if (!whole(crops(next)[0])) continue;
      c.crop = next;
      this.n.reframed++;
    }
  }

  // ── camera ──

  private move(s: Sequence, t: Track, k: number): void {
    const a = this.on('camera'), want = this.l.targets.camera!, all = t.clips.filter((c): c is Picture => isPicture(c) && this.free(s, t, c)), steady = all.filter((c) => c.duration > s.fps.num / s.fps.den * 0.6 && !this.shares(s, t, c)), n = Math.round(steady.length * want.share * a), chosen = new Set(want.push ? spaced(steady, n) : []);
    for (const c of all) {
      const len = this.sec(s, c.duration), by = clamp((Math.abs(want.push) / 100) * len, 0, 0.16);
      // The original look's own slow push gives way; following a subject or a finger does not.
      if (a >= 0.5 && this.own.framing.drift > 0 && drifts(c)) { still(c); this.n.still++; }
      if (chosen.has(c) && by >= 0.008) {
        const src = this.size(c), z = 1 - by, whole: [number, number] = want.push > 0 ? [1, z] : [z, 1], crop = c.kind === 'capture' ? null : src && this.cropOf(c, src);
        if (c.kind === 'capture') { if (this.canPush(s, c, z)) { c.view = ramp(c.view as Anim<Vec3>, c.duration, (v, u) => zoomOne3(v, mix(whole[0], whole[1], u), this.focus(c))); this.n.pushed++; } }
        else if (crop) { c.crop = ramp(crop, c.duration, (v, u) => zoomOne4(v, mix(whole[0], whole[1], u), this.focus(c))); this.n.pushed++; }
      }
    }
    const shake = want.shake * a;
    if (shake > 0.6 && want.held > 0) {
      const film = all.filter((c) => c.kind !== 'capture');
      for (const c of spaced(film, Math.round(film.length * want.held))) { if (c.effects.some((e) => e.type === 'shake')) continue; c.effects.push(fx('shake', { amount: round(shake * SHAKE_PX * k, 1), speed: 3, rotation: 0.2, cover: 1 })); this.n.shaken++; }
      if (all.some((c) => c.kind === 'capture')) this.no('camera', 'Handheld movement was kept off the website shots, because shaking interface text is hard to read.');
    }
  }
  /** A push may not hide more of what a shot is about than the original did. */
  private canPush(s: Sequence, c: CaptureClip, z: number): boolean { const must = this.subjects(c), f = c.duration - 1, fps = s.fps.num / s.fps.den, next = zoomView(c.view, z, this.focus(c)); return must.length && this.p.captures[c.captureId] ? must.every((m) => this.visible(c, next, m, f, fps) >= this.visible(c, c.view, m, f, fps) - 0.02) : z > 0.9; }
  /** How much of something on the page a camera shows, 0..1, at a frame counted from the start of the clip. */
  private visible(c: CaptureClip, view: CaptureClip['view'], m: { rect?: Rect; anchorId?: string }, f: number, fps: number): number { const [W, H] = c.box, r = captureRect({ ...c, transform: { ...c.transform, x: W / 2, y: H / 2 }, view }, m, this.p.captures[c.captureId], f, fps); return !r ? 1 : (Math.max(0, Math.min(W, r[0] + r[2]) - Math.max(0, r[0])) * Math.max(0, Math.min(H, r[1] + r[3]) - Math.max(0, r[1]))) / (r[2] * r[3] || 1); }

  // ── colour ──

  /** The ground around pictures that do not fill the frame. The page in front of it keeps its own colours. */
  private ground(s: Sequence): void {
    const own = this.own.palette, next = this.to.palette.ground, was = own.ground.toLowerCase(), hexed = (c: string) => /^#[0-9a-f]{6}$/i.test(c);
    if (this.fresh || this.own.framing.layout === 'bleed' || next.toLowerCase() === was || !hexed(was)) return;
    const { shade, ink } = regrounded(own, next), behind = s.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'texture' && c.colors[0]?.toLowerCase() === was ? [{ t, c }] : []))), words = s.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'text' && !c.style.box ? [{ t, c }] : [])));
    // All or nothing: a locked headline must not end up on a colour it cannot be read on.
    if ((!behind.length && s.background.toLowerCase() !== was) || ![...behind, ...words].every(({ t, c }) => this.free(s, t, c))) return;
    if (s.background.toLowerCase() === was) s.background = next;
    for (const { c } of behind) c.colors = c.colors.map((x) => (hexed(x) ? shade(x) : x));
    for (const { c } of words) { c.style.color = ink(c.style.color); for (const p of c.spans) if (p.color) p.color = ink(p.color, 3); }
    this.n.grounds++;
  }
  private colour(s: Sequence): void {
    this.ground(s);
    const a = this.on('colour'), want = this.l.targets.colour!, mine = this.own.framing.grade.filter((g) => g.type === 'color'), preset = this.to.framing.grade.find((g) => g.type === 'color')?.params;
    for (const t of s.tracks) for (const c of t.clips) {
      if ((c.kind !== 'video' && c.kind !== 'image') || !this.free(s, t, c)) continue;
      const by = c.effects.filter((e) => e.type === 'color' && !mine.some((g) => same(g.params, e.params)));
      if (by.length) { this.no('colour', 'Shots you graded yourself keep your grade.'); continue; }
      const px = this.facts.pixels?.[c.assetId];
      let g = this.grades.get(c.assetId);
      if (!g && px) this.grades.set(c.assetId, (g = gradeTowards(px, want, a)));
      const params = g ? (isNeutral(g) ? null : { ...g }) : preset ?? null;
      if (!px) this.no('colour', 'Some shots could not be measured, so they got the general grade of this look.');
      c.effects = c.effects.filter((e) => e.type !== 'color');
      if (params) c.effects.unshift(fx('color', params as Effect['params']));
      this.n.graded++;
    }
  }

  // ── words ──

  private captions(s: Sequence, k: number): void {
    const a = this.on('captions'), look = this.to, bleed = this.own.framing.layout === 'bleed', layout = layoutFor(look, this.cut.destination, { width: s.width, height: s.height }), style = scaleStyle(look.type.caption, k);
    for (const t of s.tracks) {
      if (t.kind === 'caption' && t.burnIn && !t.hidden) { // a subtitle file that is not in the picture has no look
        if (t.locked || lockAt(s, t, 0, s.duration, 'captions')) { this.n.locked++; continue; }
        const old = t.captionStyle;
        t.captionStyle = { ...style, align: old?.align ?? style.align };
        if (bleed) { t.captionY = layout.caption.y; t.captionMaxWidth = layout.caption.maxWidth; }
        const wrap = bleed ? layout.caption.wrap : Math.min(layout.caption.wrap, t.captionMaxWidth ?? layout.caption.wrap);
        this.recue(s, t, wrap, a >= 0.5);
        for (const c of t.clips) if (c.kind === 'caption') this.dressCue(c, t.captionStyle, old, wrap, t.captionMaxWidth ?? wrap);
      }
      for (const c of t.clips) if (c.kind === 'text') { this.n.texts++; if (this.free(s, t, c, 'captions')) this.dressText(c, k); }
    }
  }
  /** Shows the same words in smaller or larger groups. Subtitles somebody rewrote by hand are left as they are. */
  private recue(s: Sequence, t: Track, wrap: number, regroup: boolean): void {
    const cues = t.clips.filter((c): c is CaptionClip => c.kind === 'caption');
    this.n.before += cues.length;
    const usable = (c: CaptionClip) => c.words.length > 0 && c.enabled && !c.locked && flat(c.words.map((w) => w.text).join(' ')) === flat(c.text) && !lockAt(s, t, c.start, clipEnd(c), 'captions');
    if (!regroup || !cues.some(usable)) { this.n.cues += cues.length; return; }
    const want = this.l.targets.captions!.words, base = CUE_PRESETS[this.to.captions.preset], line = charsPerLine(t.captionStyle!, wrap - 2 * (t.captionStyle!.box?.padX ?? 0));
    const o: CueOptions = { ...base, maxWords: Math.max(1, Math.round(want * 1.25)), maxChars: this.to.captions.preset === 'punchy' ? Math.min(24, Math.floor(line * 0.95)) : Math.min(Math.max(base.maxChars, Math.round(want * 7)), Math.floor(line * 1.75)), maxSec: Math.min(base.maxSec, 4.2) };
    const out: Clip[] = t.clips.filter((c) => c.kind !== 'caption' || !usable(c)), stops = out.map((c) => c.start);
    let run: CaptionClip[] = [];
    const flush = () => {
      if (!run.length) return;
      const words = run.flatMap((c) => c.words.map((w) => ({ text: w.text, speaker: c.speaker, t0: this.sec(s, c.start + w.f0), t1: this.sec(s, c.start + w.f1), from: c }))), two = (text: string) => measureText(text, t.captionStyle!, wrap).lines <= 2, groups = readable(groupWords(words, o) as (typeof words)[], Math.floor(line * 1.7), two), last = clipEnd(run[run.length - 1]);
      groups.forEach((g, i) => {
        const start = secToFrames(g[0].t0, s.fps), next = groups[i + 1] ? secToFrames(groups[i + 1][0].t0, s.fps) : Math.max(last, start + 1), text = g.map((w) => w.text).join(' '), from = g[0].from;
        const natural = Math.max(secToFrames(g[g.length - 1].t1, s.fps), start + secToFrames(o.minSec, s.fps), start + secToFrames(text.length / 18, s.fps)), end = Math.max(start + 1, Math.min(next, next - natural < secToFrames(0.25, s.fps) ? next : natural));
        out.push({ ...from, id: newId('cap'), start, duration: end - start, text, words: g.map((w) => ({ text: w.text, f0: secToFrames(w.t0, s.fps) - start, f1: Math.max(secToFrames(w.t0, s.fps) - start + 1, secToFrames(w.t1, s.fps) - start) })) });
      });
      run = [];
    };
    for (const c of cues) { if (!usable(c)) { flush(); continue; } const prev = run[run.length - 1]; if (prev && stops.some((x) => x >= clipEnd(prev) && x <= c.start)) flush(); run.push(c); }
    flush();
    t.clips = out.sort((x, y) => x.start - y.start);
    this.n.cues += t.clips.length;
  }
  private dressCue(c: CaptionClip, now: TextStyle, old: TextStyle | undefined, wrap: number, max: number): void {
    const own = c.style as TextStyle | undefined;
    if (own) {
      const base: TextStyle = { ...now, align: own.align ?? now.align }, ground = now.box?.color, seen = (x?: string) => !!x && (!ground || contrast(x, ground) >= 3);
      // Each speaker keeps their colour.
      if (old && own.highlight?.color && own.highlight.color !== old.highlight?.color && now.highlight && now.highlight.mode !== 'none' && seen(own.highlight.color)) base.highlight = { ...now.highlight, color: own.highlight.color };
      if (old && !own.box && own.color !== old.color && seen(own.color)) base.color = own.color;
      // A cue that had been moved onto the picture needs a panel there, unless the new letters bring their own ground.
      if (own.box && !old?.box && !now.box && !now.stroke && !now.shadow) { base.color = own.color; base.box = own.box; }
      if (stableStringify(base) === stableStringify(now)) delete c.style; else c.style = base;
    }
    const st = { ...now, ...c.style } as TextStyle, plain = c.text.replace(/\s+/g, ' ');
    c.text = st.align === 'left' && wrap < max ? breakText(plain, st, wrap) : plain;
  }
  /** Headlines and labels take the weight and case, and shrink a little when that makes them wider. */
  private dressText(c: TextClip, k: number): void {
    const names = namesIn(this.p);
    const role = c.role === 'hook' || c.role === 'title' ? 'hook' : c.role === 'callout' ? 'callout' : 'label', t = this.to.type[role], had = this.own.type[role], count = /^\d{1,2}$/.test(c.text.trim()), swap = t.family !== had.family && (c.style.family === had.family || c.style.family === this.own.type.number.family);
    if ((!swap && (count || (c.style.weight === t.weight && c.style.uppercase === t.uppercase))) || names.has(flat(c.text).toLowerCase())) return;
    const was = measureText(c.text, c.style, c.maxWidth, c.maxLines), next = { ...c.style, weight: swap || c.style.family === t.family ? t.weight : c.style.weight, uppercase: t.uppercase, ...(swap && { family: t.family, italic: false, lineHeight: count ? c.style.lineHeight : t.lineHeight, tracking: t.tracking }) };
    for (let i = 0; i < 40; i++) { const m = measureText(c.text, next, c.maxWidth, c.maxLines); if (m.lines <= was.lines && m.height <= was.height * 1.04 && m.size >= next.size * 0.995 && (!count || m.width <= was.width * 1.02)) break; next.size = round(next.size * 0.97, 1); if (next.size < 30 * k) break; }
    // A numeral stands in line with the words beside it, whatever its size.
    if (count && typeof c.transform.y === 'number') c.transform.y = round(c.transform.y + (0.5 - c.transform.anchor[1]) * (was.height - measureText(c.text, next, c.maxWidth, c.maxLines).height), 1);
    c.style = next;
    this.n.words++;
  }

  // ── sound ──

  private sound(s: Sequence, main: boolean): void {
    const a = this.on('sound'), want = this.l.targets.sound!, look = this.to.sound, beds = s.tracks.flatMap((t) => t.clips.filter((c): c is SynthClip => c.kind === 'synth' && c.generator === 'bed').map((c) => ({ t, c }))), theirs = s.tracks.some((t) => t.clips.some((c) => c.kind === 'audio' && c.bus === 'music' && c.enabled));
    if (theirs) this.no('sound', 'Your own music stays as it is.');
    for (const { t, c } of beds) {
      if (!this.free(s, t, c, 'music')) continue;
      if (!want.music) { if (a >= 0.5) { c.enabled = false; this.say('sound', 'The music is switched off, as in the reference. It is still on the timeline.'); } continue; }
      const style = a >= 0.5 && look.beds[0] ? look.beds[0] : String(c.params.style), sec = this.sec(s, c.duration), bpm = look.bpm, whole = c.params.loop && bpm ? (Math.max(1, Math.round((sec * bpm) / 240)) * 240) / sec : bpm; // a loop has to end on a bar
      c.params = { ...c.params, style, ...(whole && whole >= 50 && whole <= 200 && { bpm: round(whole, 3) }) };
      c.name = `Bed: ${style}`;
      if (typeof c.gain === 'number') c.gain = round(c.gain + want.level * a, 1);
      if (whole) this.say('sound', `CUT’s own music plays at ${Math.round(whole)} beats a minute, the tempo of the reference. None of the reference’s sound is used.`);
    }
    if (main && want.music && a >= 0.5 && !beds.length && !theirs && look.beds[0]) {
      const c: SynthClip = { id: newId('clip'), name: `Bed: ${look.beds[0]}`, kind: 'synth', generator: 'bed', params: { style: look.beds[0], ...(look.bpm && { bpm: look.bpm }) }, seed: this.p.seed % 1_000_000, start: 0, duration: s.duration, locked: false, enabled: true, gain: look.bedGain + want.level * a - 2, pan: 0, fadeIn: 0, fadeOut: Math.min(secToFrames(0.4, s.fps), s.duration - 1), bus: 'music', fx: [] };
      s.tracks.push({ id: newId('trk'), kind: 'audio', name: 'Music', locked: false, hidden: false, muted: false, solo: false, height: 44, burnIn: true, clips: [c] });
      this.say('sound', 'Added music made by CUT, because the reference has music. It makes room for speech.');
    }
    const sfx = s.buses.find((b) => b.id === 'sfx'), by = want.effects < 4 ? -5 * a : want.effects > 14 ? 2 * a : 0;
    if (sfx && by && s.tracks.some((t) => t.clips.some((c) => 'bus' in c && c.bus === 'sfx'))) { sfx.gain = round(sfx.gain + by, 1); this.say('sound', by < 0 ? 'Effects are quieter, since the reference hardly uses any.' : 'Effects are a little louder, since the reference uses many.'); }
    // Even loudness is a compressor's doing. The master level stays at what the apps expect.
    if (want.range < 5 && a >= 0.5) for (const b of s.buses) if ((b.id === 'voice' || b.id === 'source') && !b.fx.some((f) => f.type === 'compressor') && s.tracks.some((t) => t.clips.some((c) => c.kind === 'audio' && c.enabled && c.bus === b.id))) { b.fx = [...b.fx, { type: 'compressor', params: { threshold: -24, ratio: round(1 + 2 * a, 1), attackMs: 10, releaseMs: 160, knee: 8, makeup: round(2 * a, 1) } }]; this.say('sound', 'Speech is held at a more even level, as in the reference.'); }
  }
  /** One of CUT's own effects, on the first effects track with room for it. */
  private effect(s: Sequence, generator: 'whoosh', at: number, gain: number): void {
    const duration = secToFrames(0.6, s.fps), start = Math.max(0, at - Math.round(duration * 0.55));
    if (start + duration > s.duration) return;
    const c: SynthClip = { id: newId('clip'), name: generator, kind: 'synth', generator, params: {}, seed: (start * 7919 + 17) % 1_000_000, start, duration, locked: false, enabled: true, gain, pan: 0, fadeIn: 0, fadeOut: 0, bus: 'sfx', fx: [] }, room = (t: Track) => !t.locked && t.kind === 'audio' && t.name.startsWith('Effects') && !t.clips.some((x) => x.start < start + duration && clipEnd(x) > start);
    let t = s.tracks.find(room);
    if (!t) s.tracks.push((t = { id: newId('trk'), kind: 'audio', name: 'Effects, joins', locked: false, hidden: false, muted: false, solo: false, height: 44, burnIn: true, clips: [] }));
    t.clips.push(c); t.clips.sort((x, y) => x.start - y.start);
  }

  // ── what happened, in words ──

  report(): void {
    const { n, l } = this;
    if (this.on('rhythm')) {
      if (n.punched) this.say('rhythm', `${plural(n.punched, 'long shot')} ${n.punched === 1 ? 'is' : 'are'} broken by a step closer or back, at the lengths the reference uses. The words and their timing are the same.`.replace('long shot are', 'long shots are'));
      if (n.merged) this.say('rhythm', `${plural(n.merged, 'cut')} inside one unbroken take ${n.merged === 1 ? 'was' : 'were'} removed, because the reference holds its shots longer.`);
      if (!n.punched && !n.merged) this.no('rhythm', n.captured && !n.films ? 'The shot lengths stay as they are. Stepping closer in between would have cut off something these shots have to show.' : 'The shot lengths stay as they are. They are already close to the reference, or a change would touch the story.');
    }
    if (this.on('transitions')) { const t = l.targets.transitions!; if (n.blended) this.say('transitions', `${n.blended} of ${plural(n.joins, 'join')} ${n.blended === 1 ? 'is' : 'are'} now ${{ dissolve: 'a dissolve', dip: 'a dip to black', whip: 'a whip', slide: 'a slide', cut: 'a cut' }[t.kind]}${n.blended === 1 ? '' : ' each'}.`); else if (n.plain) this.say('transitions', `${plural(n.plain, 'transition')} became straight cuts.`); else if (t.kind !== 'cut' && t.share > 0) this.no('transitions', n.joins ? 'There are too few joins here for one of them to change.' : 'This cut has no joins between shots to change.'); }
    if (this.on('camera')) { if (n.pushed) this.say('camera', `${plural(n.pushed, 'shot')} ${n.pushed === 1 ? 'moves' : 'move'} slowly ${l.targets.camera!.push > 0 ? 'closer' : 'back'}.`); if (n.shaken) this.say('camera', `${plural(n.shaken, 'shot')} ${n.shaken === 1 ? 'has' : 'have'} a slight handheld movement.`); if (n.still && !n.pushed && !this.fresh) this.say('camera', l.targets.camera!.share < 0.1 || !l.targets.camera!.push ? 'The slow push of the original is gone, because the reference keeps still.' : 'The slow push of the original is gone. The one in the reference would have hidden something these shots show.'); }
    if (this.on('colour')) { if (n.grounds) this.say('colour', 'The ground around the shots takes the main colour of the reference.'); if (n.graded) this.say('colour', `${plural(n.graded, 'shot')} ${n.graded === 1 ? 'is' : 'are'} graded towards the reference, each from its own colours.`); if (n.captured) this.no('colour', 'Website shots keep their own colours, so the product looks the way it really does.'); }
    if (this.on('framing')) { if (n.reframed) this.say('framing', `${plural(n.reframed, 'shot')} ${n.reframed === 1 ? 'is' : 'are'} framed so faces have the size they have in the reference.`); else this.no('framing', n.films ? this.facts.blind || !this.facts.faces ? 'No shot was reframed, because CUT could not look for faces this time. Style the copy again to retry.' : 'No shot was reframed, because CUT found no face in them or they already match.' : 'Website shots keep their framing, because the reference only says how people are framed.'); }
    if (this.on('captions')) { if (n.cues) this.say('captions', `Subtitles follow the size, weight and ground of the reference’s words${n.cues !== n.before ? `, in ${n.cues} groups instead of ${n.before}` : ''}. Every word is the same.`); if (n.words) this.say('captions', `${plural(n.words, 'headline or label', 'headlines and labels')} took on the same weight and case.`); if (!n.cues && !n.words) this.no('captions', n.texts ? 'The headlines and labels already have the weight and case of the reference’s words.' : 'There are no words on screen in this cut.'); }
    if (n.locked) this.no('rhythm', 'Parts you locked were left alone.');
  }
}

// ───────────── cameras and crops ─────────────

const fx = (type: Effect['type'], params: Effect['params']): Effect => ({ id: newId('fx'), type, enabled: true, params });
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
const same = (a: Record<string, unknown>, b: Record<string, unknown>) => { const k = new Set([...Object.keys(a), ...Object.keys(b)]); return [...k].every((x) => a[x] === b[x]); };
const near = (a?: Vec4, b?: Vec4) => (!a && !b) || (!!a && !!b && a.every((v, i) => Math.abs(v - b[i]) < 0.12));
function trimMap(m: NonNullable<VideoClip['timeMap']>, f: number): NonNullable<VideoClip['timeMap']> { const out = m.filter((k) => k.f < f); return [...out, { f, s: mapTime(m, f) }]; }
/** `n` items spread evenly over a list, never the same one twice. */
function spaced<T>(list: T[], n: number): T[] { return n >= list.length ? [...list] : n <= 0 ? [] : Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]); }
const crops = (c: Anim<Vec4>): Vec4[] => (isAnimated(c) ? ((c as { keys?: Key<Vec4>[] }).keys ?? []).map((k) => k.v) : [c as Vec4]);
const views = (c: Anim<Vec3>): Vec3[] => (isAnimated(c) ? ((c as { keys?: Key<Vec3>[] }).keys ?? []).map((k) => k.v) : [c as Vec3]);
const inside = ([x, y, w, h]: Vec4): Vec4 => { const W = Math.min(1, w), H = Math.min(1, h); return [round(clamp(x, 0, 1 - W), 5), round(clamp(y, 0, 1 - H), 5), round(W, 5), round(H, 5)]; };
function eachCrop(c: Anim<Vec4>, f: (v: Vec4) => Vec4): Anim<Vec4> { return isAnimated(c) && 'keys' in (c as object) ? { keys: (c as { keys: Key<Vec4>[] }).keys.map((k) => ({ ...k, v: f(k.v) })) } : isAnimated(c) ? c : f(c as Vec4); }
/** Closer to a point without moving it on the canvas. Without a known subject the point is a little above the middle, where faces are. */
function zoomOne4([x, y, w, h]: Vec4, z: number, at: [number, number] | null): Vec4 { const px = at ? clamp(at[0], x, x + w) : x + w / 2, py = at ? clamp(at[1], y, y + h) : y + h * 0.42; return inside([px - (px - x) * z, py - (py - y) * z, w * z, h * z]); }
function zoomOne3([x, y, w]: Vec3, z: number, at: [number, number] | null): Vec3 { const p = at ?? [x, y]; return [round(p[0] + (x - p[0]) * z, 2), round(p[1] + (y - p[1]) * z, 2), round(w * z, 2)]; }
const zoomCrop = (c: Anim<Vec4>, z: number, at: [number, number] | null): Anim<Vec4> => eachCrop(c, (v) => zoomOne4(v, z, at));
function zoomView(c: Anim<Vec3>, z: number, at: [number, number] | null): Anim<Vec3> { return isAnimated(c) && 'keys' in (c as object) ? { keys: (c as { keys: Key<Vec3>[] }).keys.map((k) => ({ ...k, v: zoomOne3(k.v, z, at) })) } : isAnimated(c) ? c : zoomOne3(c as Vec3, z, at); }
/** Lays a steady change over whatever a camera already does. */
function ramp<T extends number[]>(c: Anim<T>, duration: number, f: (v: T, u: number) => T): Anim<T> {
  if (!isAnimated(c)) return { keys: [{ f: 0, v: f(c as T, 0), ease: 'linear' }, { f: duration, v: f(c as T, 1) }] };
  if (!('keys' in (c as object))) return c;
  const keys = (c as { keys: Key<T>[] }).keys.map((k) => ({ ...k, v: f(k.v, clamp(k.f / duration, 0, 1)) })), last = keys[keys.length - 1], raw = (c as { keys: Key<T>[] }).keys.at(-1)!;
  if (last.f < duration - 6) { last.ease = 'linear'; keys.push({ f: duration, v: f(raw.v, 1) }); }
  if (keys[0].f > 6) keys.unshift({ f: 0, v: f((c as { keys: Key<T>[] }).keys[0].v, 0), ease: 'linear' });
  return { keys };
}
/** The slow push a look adds by itself: from one framing to a slightly tighter one, in a straight line. */
function drifts(c: Picture): boolean {
  const a = (c.kind === 'capture' ? c.view : c.crop) as { keys?: Key<number[]>[] } | undefined;
  if (!a || typeof a !== 'object' || !('keys' in a) || a.keys?.length !== 2 || a.keys[0].ease !== 'linear') return false;
  const [p, q] = a.keys.map((k) => k.v), w = 2, mid = (v: number[]) => (c.kind === 'capture' ? [v[0], v[1]] : [v[0] + v[2] / 2, v[1] + v[3] / 2]), scale = c.kind === 'capture' ? p[2] : 1;
  return q[w] < p[w] && q[w] > p[w] * 0.85 && Math.hypot(mid(p)[0] - mid(q)[0], mid(p)[1] - mid(q)[1]) < 0.02 * scale;
}
function still(c: Picture): void { if (c.kind === 'capture') c.view = views(c.view)[0]; else if (c.crop) c.crop = crops(c.crop as Anim<Vec4>)[0]; }

/** Quick speech in small groups flashes by. A group that would be on screen too briefly to read joins its neighbour in the same sentence. */
function readable<W extends { text: string; t0: number; t1: number; speaker?: string }>(groups: W[][], most: number, fits: (text: string) => boolean): W[][] {
  const out = groups.map((g) => [...g]), text = (g: W[]) => g.map((w) => w.text).join(' ').length, time = (i: number) => (out[i + 1]?.[0].t0 ?? out[i][out[i].length - 1].t1 + 0.4) - out[i][0].t0, ends = (g: W[]) => /[.!?…]["'”’)]?$/.test(g[g.length - 1].text), joins = (a?: W[], b?: W[]) => !!a && !!b && !ends(a) && a[0].speaker === b[0].speaker && b[0].t0 - a[a.length - 1].t1 < 0.5 && text(a) + text(b) + 1 <= most && fits([...a, ...b].map((w) => w.text).join(' '));
  for (let guard = 0; guard < 400; guard++) {
    const i = out.findIndex((g, k) => text(g) / Math.max(0.1, time(k)) > 18 && (joins(g, out[k + 1]) || joins(out[k - 1], g)));
    if (i < 0) break;
    if (joins(out[i], out[i + 1]) && !(joins(out[i - 1], out[i]) && text(out[i - 1]) < text(out[i + 1]))) out.splice(i, 2, [...out[i], ...out[i + 1]]); else out.splice(i - 1, 2, [...out[i - 1], ...out[i]]);
  }
  return out;
}

/** Order, words and facts of a cut, for proving that a styled copy tells the same story. */
export function storyOf(sequences: Record<string, Sequence>, seqId: string): { seconds: number; sources: string[]; words: string; labels: string[]; marks: string[] } {
  const s = sequences[seqId], sources: string[] = [], words: string[] = [], labels: string[] = [];
  const pic = s.tracks.flatMap((t) => t.clips.map((c) => ({ c, t }))).filter(({ c }) => isPicture(c) || c.kind === 'sequence').sort((a, b) => a.c.start - b.c.start || a.t.id.localeCompare(b.t.id));
  for (const { c } of pic) { const key = c.kind === 'sequence' ? 'nested' : c.kind === 'capture' ? c.captureId : (c as VideoClip).assetId; if (sources.at(-1) !== key) sources.push(key); }
  for (const t of s.tracks) for (const c of [...t.clips].sort((a, b) => a.start - b.start)) { if (c.kind === 'caption') words.push(flat(c.text)); if (c.kind === 'text') labels.push(`${c.start} ${flat(c.text)}`); }
  return { seconds: framesToSec(s.duration, s.fps), sources, words: words.join(' '), labels, marks: s.markers.map((m) => `${m.frame} ${m.kind} ${m.label}`) };
}
