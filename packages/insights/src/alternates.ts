/**
 * One-change alternates. The original cut is never touched: its timeline and everything nested in it are copied, one edit
 * is made to the copy, and the result is then compared with the original frame by frame. If anything else moved, the
 * alternate is thrown away and the reason is given.
 */
import {
  activateOpening, assertUnlocked, at, clipEnd, collectDeps, framesToSec, hashJson, isAnimated, isAudible, LockedError, mapTime, newId, rippleDelete, secToFrames, sourceTimeAt, splitClip, trimClip,
  type Asset, type Clip, type Cut, type CutPlan, type Project, type Sequence, type Track,
} from '@cut/core';
import type { Drop } from './drops.ts';
import { explain, type AlternateKind } from './explain.ts';
import { retentionAt } from './retention.ts';
import { detectable, viewersFor } from './stats.ts';
import { isBed, PICTURE_KINDS, quietRanges, readTimeline, secs, short, type Shown, type Span, type Timeline } from './timeline.ts';
import type { Prediction, RetentionCurve } from './types.ts';
import { contentHash, NOT_CONTENT } from './version.ts';

export interface OneChange { kind: AlternateKind; summary: string; why: string }
export interface Alternate extends CutPlan {
  ok: true; change: OneChange; prediction: Prediction;
  /** Proof that the rest is the same: every remaining frame was compared with the frame it came from. `framesChanged` are new frames, or ones where a transition became a straight cut. */
  verified: { framesCompared: number; framesChanged: number; framesRemoved: number; unchangedThroughout: string[] };
  /** Changes that were tried first and could not be made. */
  skipped: { kind: AlternateKind; why: string }[];
}
export interface AlternateRefusal { ok: false; skipped: { kind: AlternateKind; why: string }[] }
export interface AlternateOptions { kind?: AlternateKind; variantId?: string; holdSec?: number; curve?: RetentionCurve | null; now?: string }

export const KIND_LABEL: Record<AlternateKind, string> = { 'payoff-forward': 'Result earlier', 'tighten-setup': 'Tighter setup', 'swap-opening': 'Other opening', 'hold-result': 'Result held longer', 'remove-beat': 'One beat out' };
const ALL: AlternateKind[] = ['payoff-forward', 'tighten-setup', 'swap-opening', 'hold-result', 'remove-beat'];

/** A change that cannot be made honestly. The message is shown to the user. */
class CannotChange extends Error {}
const no = (why: string): never => { throw new CannotChange(why); };

/** After-frame ranges and the original frames they came from. `src: null` = new frames. */
type Piece = { from: number; to: number; src: number | null };
interface Made {
  pieces: Piece[];
  /** The range of the original that the edit works on. */
  span: Span;
  /** Where an original frame is now, or null if it is gone. */
  move(f: number): number | null;
  summary: string; why: string; at: { before: number; after: number; what: string }; warnings: string[];
  /** A blend between two shots had to become a straight cut. */
  blended?: boolean;
}

const PROTECTED = /hook|payoff|proof|result|correct|turn|button|cta/i;
const PROTECTED_ROLES = new Set(['hook', 'payoff', 'proof', 'correction', 'turn', 'failure', 'context']);

/** Copies a cut's timeline and everything nested in it under new ids, so later edits to one never reach the other. */
function copySequences(p: Project, rootId: string, label: string): { root: Sequence; sequences: Sequence[] } {
  const ids = new Set<string>();
  const need = (id: string) => { if (ids.has(id) || !p.sequences[id]) return; for (const d of collectDeps(p, id).sequences) ids.add(d); for (const v of p.sequences[id].openings?.variants ?? []) need(v.sequenceId); };
  need(rootId);
  const to = new Map([...ids].map((id) => [id, newId('seq')]));
  const rename = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(rename); return; }
    const r = o as Record<string, unknown>;
    for (const [k, v] of Object.entries(r)) if (k === 'sequenceId' && typeof v === 'string' && to.has(v)) r[k] = to.get(v); else rename(v);
  };
  const sequences = [...ids].map((id) => { const s = JSON.parse(JSON.stringify(p.sequences[id])) as Sequence; rename(s.tracks); if (s.openings) rename(s.openings.variants); s.id = to.get(id)!; return s; });
  const root = sequences.find((s) => s.id === to.get(rootId))!;
  root.name = `${root.name} · ${label}`;
  return { root, sequences };
}

/** Clips that lie underneath the edit: music, room tone, and backgrounds or labels that span the whole affected range. */
const underneath = (c: Clip, from: number, to: number): boolean => c.start <= from && clipEnd(c) >= to && (isBed(c) || (!PICTURE_KINDS.has(c.kind) && c.kind !== 'sequence' && c.kind !== 'caption' && !isAudible(c)));
const bedLike = (c: Clip, from: number, to: number) => isBed(c) || underneath(c, from, to);
/** Reaches across the whole range and beyond it on at least one side. */
const spans = (c: Clip, from: number, to: number) => c.start <= from && clipEnd(c) >= to && c.duration > to - from;

function free(seq: Sequence, track: Track, c: Clip, from: number, to: number): void {
  const a = Math.max(from, c.start), b = Math.min(to, clipEnd(c));
  if (b <= a) return;
  assertUnlocked(seq, track, c, a, b);
  for (const scope of c.kind === 'caption' ? ['captions'] as const : isBed(c) ? ['music'] as const : []) assertUnlocked(seq, track, c, a, b, scope);
}

/** Lengthens or shortens a clip that keeps playing under an edit at `frame`, keeping any fade-out attached to its end. */
function resizeUnderneath(c: Clip, frame: number, delta: number): void {
  const local = frame - c.start, gone = Math.max(0, -delta);
  const visit = (o: unknown): void => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(visit); return; }
    const k = (o as { keys?: { f: number }[] }).keys;
    if (Array.isArray(k)) { for (const x of k) if (x.f >= local + gone) x.f += delta; else if (x.f > local) x.f = local; return; }
    Object.values(o).forEach(visit);
  };
  visit(c);
  c.duration = Math.max(1, c.duration + delta);
}

interface Move { frames: number; stagger?: number }
class Editor {
  readonly p: Project; readonly seq: Sequence; readonly t: Timeline; readonly cut: Cut; readonly body: number;
  constructor(p: Project, seq: Sequence, cut: Cut) {
    this.p = p; this.seq = seq; this.cut = cut;
    this.t = readTimeline(p, cut.sequenceId, cut);
    this.body = seq.openings?.handoff ?? 0;
  }
  s(f: number): string { return secs(framesToSec(f, this.seq.fps)); }
  f(sec: number): number { return secToFrames(sec, this.seq.fps); }

  /** The top picture at a frame, on the main timeline only: nested timelines are edited by opening them. */
  shot(frame: number): Shown {
    const s = this.t.pictures.filter((x) => x.from <= frame && x.to > frame && x.sequenceId === this.cut.sequenceId).pop();
    if (s) return s;
    if (frame < this.body) return no('That moment is inside the opening, which can only be swapped.');
    return no(this.t.pictures.some((x) => x.from <= frame && x.to > frame) ? 'The shots there are inside a nested timeline. Open it and make the change there.' : 'There is no shot on the timeline there.');
  }
  result(): NonNullable<Timeline['payoff']> { return this.t.payoff ?? no('CUT does not know which moment is the result. Mark it with a payoff marker and try again.'); }

  /** Refuses to cut where it would break a word, a line on screen, or (when `sentence`) a thought. */
  safeCut(frame: number, sentence: boolean): void {
    if (frame <= 0 || frame >= this.t.duration) return;
    const inWord = this.t.words.find((w) => w.from + 1 < frame && w.to - 1 > frame);
    if (inWord) no(`The word “${short(inWord.text, 30)}” runs across the edit at ${this.s(frame)}.`);
    for (const tr of this.seq.tracks) for (const c of tr.clips) {
      if (!c.enabled || c.start >= frame || clipEnd(c) <= frame) continue;
      if (c.kind === 'caption') no(`The subtitle “${short(c.text, 40)}” runs across the edit at ${this.s(frame)}.`);
      if (c.kind === 'audio' && c.bus === 'voice' && !this.t.words.length) no(`A voice runs across the edit at ${this.s(frame)}, and there is no transcript to show where its words begin and end.`);
    }
    if (!sentence) return;
    const before = this.t.words.filter((w) => w.to <= frame + 1).pop(), after = this.t.words.find((w) => w.from >= frame - 1);
    if (before && after && !/[.!?…]["'”’)]?$/.test(before.text) && after.from - before.to < this.f(0.5)) no(`The sentence around “${short(before.text, 30)} ${short(after.text, 30)}” continues across the edit at ${this.s(frame)}.`);
  }

  /** Whether a shot plays a part in the story, going by the evidence behind it and the beat it was cut for. */
  plays(c: Clip, roles: string[], beat?: RegExp): boolean { return !!this.p.evidence[c.evidenceId ?? '']?.roles.some((r) => roles.includes(r)) || !!beat?.test(c.beat ?? ''); }
  /** The top-level shots, without the opening. */
  shots(): Shown[] { return this.t.pictures.filter((x) => x.sequenceId === this.cut.sequenceId && x.from >= this.body); }

  /**
   * Subtitles and labels often stay a few frames past the cut they belong to, and voices overlap it. Left alone, those frames
   * would turn up beside the wrong shot. They are trimmed off as long as they hold no word. Returns the original frames that
   * look or sound different because of it.
   */
  trimOverhang(frame: number, range: Span): Span[] {
    const little = this.f(0.2), out: Span[] = [];
    if (frame <= 0 || frame >= this.t.duration) return out;
    for (const tr of this.seq.tracks) for (const c of [...tr.clips]) {
      const start = c.start, end = clipEnd(c), tail = end - frame, head = frame - start;
      if (!c.enabled || tail <= 0 || head <= 0 || PICTURE_KINDS.has(c.kind) || c.kind === 'sequence' || c.kind === 'synth' || (c.kind === 'audio' && c.bus === 'sfx') || bedLike(c, range.from, range.to)) continue;
      const words = c.kind === 'caption' ? c.words.map((w) => ({ from: start + w.f0, to: start + w.f1 })) : isAudible(c) ? this.t.words : [];
      const spoken = (from: number, to: number) => words.some((w) => w.from < to - 1 && w.to > from + 1);
      const x = c as { in?: Move; out?: Move; animIn?: Move; animOut?: Move; fadeIn?: number; fadeOut?: number }, long = (m?: Move) => (m ? m.frames + (m.stagger ?? 0) * 40 : 0);
      if (tail <= little && tail < head && !spoken(frame, end)) {
        free(this.seq, tr, c, frame, end);
        out.push({ from: Math.max(0, frame - Math.max(long(x.out), long(x.animOut), x.fadeOut ?? 0)), to: end });
        trimClip(this.seq, c.id, 'out', -tail, { solo: true });
      } else if (head <= little && head < tail && !spoken(start, frame)) {
        free(this.seq, tr, c, start, frame);
        out.push({ from: start, to: frame + Math.max(long(x.in), long(x.animIn), x.fadeIn ?? 0) });
        trimClip(this.seq, c.id, 'in', head, { solo: true });
      }
    }
    return out;
  }

  /** Effects that sit across an edit, such as a whoosh into the next shot or a hit ringing out of the last one, and the side they belong to. */
  acrossEdits(edits: number[], range: Span): { track: Track; clip: Clip; at: number; leads: boolean }[] {
    return this.seq.tracks.flatMap((track) => track.clips.flatMap((clip) => {
      if (!clip.enabled || !(clip.kind === 'synth' || clip.kind === 'audio') || clip.bus !== 'sfx' || bedLike(clip, range.from, range.to)) return [];
      const hit = edits.filter((f) => clip.start < f && clipEnd(clip) > f), at = hit[0];
      return hit.length === 1 ? [{ track, clip, at, leads: at - clip.start <= clipEnd(clip) - at }] : [];
    }));
  }

  splitAt(frame: number, range: Span): void {
    for (const tr of this.seq.tracks) for (const c of [...tr.clips]) {
      if (bedLike(c, range.from, range.to) || c.start >= frame || clipEnd(c) <= frame || !tr.clips.includes(c)) continue;
      if (!PICTURE_KINDS.has(c.kind) && c.kind !== 'sequence' && c.kind !== 'audio') no(`“${short('text' in c ? c.text : c.name || c.kind, 40)}” runs across the edit at ${this.s(frame)} and cannot be cut in two.`);
      splitClip(this.seq, c.id, frame);
    }
  }

  /**
   * A transition blends two neighbouring shots. When they are about to be parted it has to go, or a few frames of the wrong
   * shot would flash up at the new edit. Returns the original frames that look different because of that.
   */
  straighten(frame: number): Span {
    const out = { from: frame, to: frame };
    for (const tr of this.seq.tracks) {
      const next = tr.clips.find((c) => c.start === frame), prev = tr.clips.find((c) => c.start < frame && clipEnd(c) > frame && (PICTURE_KINDS.has(c.kind) || c.kind === 'sequence'));
      if (tr.kind !== 'visual' || !next || !prev || !('in' in next) || !next.in) continue;
      out.to = Math.max(out.to, clipEnd(prev));
      if ('out' in prev && prev.out) { out.from = Math.min(out.from, clipEnd(prev) - prev.out.frames); delete prev.out; }
      prev.duration = frame - prev.start;
      delete next.in;
    }
    return out;
  }

  /** Locks and markers follow the material they belong to. */
  remap(move: (f: number) => number | null): void {
    this.seq.markers = this.seq.markers.flatMap((m) => { const f = move(m.frame); return f === null ? [] : [{ ...m, frame: f }]; }).sort((a, b) => a.frame - b.frame);
    for (const l of this.seq.locks) {
      const a = move(l.from), b = move(l.to - 1);
      if (a === null || b === null || b - a !== l.to - 1 - l.from) no(l.reason ? `The change would break up a locked part (${l.reason}).` : 'The change would break up a locked part.');
      l.from = a!; l.to = b! + 1;
    }
  }

  removeTime(from: number, to: number, seams?: { trimmed: Span[] }): Pick<Made, 'pieces' | 'span' | 'move' | 'blended'> {
    const n = to - from, under: { track: Track; clip: Clip }[] = [];
    for (const track of this.seq.tracks) for (const c of track.clips) if (clipEnd(c) > from) free(this.seq, track, c, from, Infinity);
    const straight = seams ? [this.straighten(from), this.straighten(to)] : [], changed = [...straight, ...(seams?.trimmed ?? [])];
    // The core ripple would cut the music in two and restart it, so whatever runs underneath is lifted out and shortened instead.
    for (const track of this.seq.tracks) {
      const stay = track.clips.filter((c) => spans(c, from, to) && bedLike(c, from, to));
      if (!stay.length) continue;
      track.clips = track.clips.filter((c) => !stay.includes(c));
      under.push(...stay.map((clip) => ({ track, clip })));
    }
    const markers = this.seq.markers, locks = this.seq.locks;
    this.seq.locks = []; this.seq.markers = [];
    rippleDelete(this.seq, from, to);
    for (const u of under) { resizeUnderneath(u.clip, from, -n); u.track.clips.push(u.clip); u.track.clips.sort((a, b) => a.start - b.start); }
    this.seq.locks = locks; this.seq.markers = markers;
    const move = (f: number) => (f < from ? f : f < to ? null : f - n);
    this.remap(move);
    return { pieces: carve([{ from: 0, to: from, src: 0 }, { from, to: this.seq.duration, src: to }], changed), span: { from, to }, move, blended: straight.some((x) => x.to > x.from) };
  }

  // ── the five changes ──

  payoffForward(drop: Drop): Made {
    const r = this.result();
    if (r.frame <= drop.fromFrame) no('The result is already on screen before people leave.');
    const first = this.shot(r.from), last = this.shot(r.to - 1), a = first.from, shots = this.shots();
    // A reaction means nothing away from what caused it, so it travels with the result.
    let b = last.to, reaction = false;
    for (let next; (next = shots.find((x) => x.from === b && this.plays(x.clip, ['reaction'], /react|laugh/i))); reaction = true) b = next.to;
    // Land on an edit that already exists, at or before the point people leave. Behind a failed attempt or a wrong guess, the
    // result would seem to come from it, so in a story that has any it can only go straight after the opening.
    const before = shots.filter((x) => x.from < a), tries = before.some((x) => this.plays(x.clip, ['attempt', 'failure', 'correction']));
    const dest = Math.max(this.body, ...(tries ? [] : before.map((x) => x.from).filter((f) => f <= Math.max(drop.fromFrame, this.body))));
    if (dest >= a) no('The result already comes straight after the opening.');
    if (dest + r.frame - a >= drop.toFrame) no(`Even moved as early as it can go, the result would appear at ${this.s(dest + r.frame - a)}, after people had left.`);
    const n = b - a, m = a - dest, range = { from: dest, to: b };
    for (const track of this.seq.tracks) for (const c of track.clips) if (!bedLike(c, dest, b)) free(this.seq, track, c, dest, b);
    const trimmed = [dest, a, b].flatMap((f) => this.trimOverhang(f, range)), across = this.acrossEdits([dest, a, b], range);
    for (const f of [dest, a, b]) this.safeCut(f, true);
    const straight = [dest, a, b].map((f) => this.straighten(f)), changed = [...straight, ...trimmed];
    for (const x of across) x.track.clips.splice(x.track.clips.indexOf(x.clip), 1);
    for (const f of [dest, a, b]) this.splitAt(f, range);
    const move = (f: number) => (f < dest || f >= b ? f : f < a ? f + n : f - m);
    for (const track of this.seq.tracks) for (const c of track.clips) if (!bedLike(c, dest, b) && c.start >= dest && c.start < b) c.start = move(c.start);
    // Each of these keeps its place against the shot it belongs to, so it is heard over a different neighbour now.
    const over: Span[] = across.map(({ track, clip: c, at, leads }) => {
      const home = leads ? at : at - 1, by = move(home) - home;
      changed.push(leads ? { from: c.start, to: at } : { from: at, to: clipEnd(c) });
      c.start += by;
      if (c.start < this.body || clipEnd(c) > this.t.duration || track.clips.some((x) => x.start < clipEnd(c) && clipEnd(x) > c.start)) no(`The sound “${c.name || c.kind}” at ${this.s(at)} belongs to that edit and has no room beside the moved shot.`);
      track.clips.push(c);
      return leads ? { from: c.start, to: at + by } : { from: at + by, to: clipEnd(c) };
    });
    for (const track of this.seq.tracks) track.clips.sort((x, y) => x.start - y.start);
    this.remap(move);
    const warnings = [...(b >= this.t.duration - 2 ? ['This version now ends on the setup, because the result moved to the front. Watch the ending before you post it.'] : []), ...(tries ? ['The result now comes before the attempts that led to it. Check that nobody could think an earlier attempt worked.'] : [])];
    return {
      span: range, move, blended: straight.some((x) => x.to > x.from),
      pieces: carveNew(carve([{ from: 0, to: dest, src: 0 }, { from: dest, to: dest + n, src: a }, { from: dest + n, to: b, src: dest }, { from: b, to: this.t.duration, src: b }], changed), over), warnings,
      summary: `The result now appears at ${this.s(dest + r.frame - a)} instead of ${this.s(r.frame)}, because its shot${reaction ? ' and the reaction to it' : ''} moved to ${this.s(dest)}${tries && this.body ? ', straight after the opening' : ''}. Every other shot keeps its order and length.`, why: 'If people leave because the setup runs long, showing the result sooner should keep more of them.',
      at: { before: drop.toFrame, after: drop.toFrame, what: `${this.s(drop.toFrame)}, the same moment on the clock` },
    };
  }

  tightenSetup(drop: Drop): Made {
    if (drop.toFrame <= this.body) no('People left during the opening, which can only be swapped.');
    if (this.t.payoff && this.t.payoff.frame <= drop.fromFrame) no('People left after the result had appeared, so a tighter setup would not reach them.');
    const end = this.t.payoff && this.t.payoff.frame > this.body ? this.t.payoff.frame - this.f(0.6) : drop.toFrame;
    const pad = this.f(0.13), min = this.f(0.4);
    const busy: Span[] = [...this.t.changes.map((c) => ({ from: c.frame - pad, to: c.frame + pad })), ...this.t.motions, ...this.t.texts.flatMap((x) => [{ from: x.from, to: x.from + this.f(0.7) }, { from: x.to - this.f(0.5), to: x.to }])];
    const slack = quietRanges(this.t, this.body, end).flatMap((q) => {
      let parts: Span[] = [{ from: q.from + pad, to: q.to - pad }];
      for (const b of busy) parts = parts.flatMap((x) => (b.to <= x.from || b.from >= x.to ? [x] : [{ from: x.from, to: b.from }, { from: b.to, to: x.to }])).filter((x) => x.to > x.from);
      return parts;
    }).map((x) => {
      // Never shorten a shot to a flash.
      const shot = this.t.pictures.filter((s) => s.from <= x.from && s.to > x.from).pop(), from = Math.ceil(x.from), keep = this.f(1.2);
      return { from, to: Math.min(Math.floor(x.to), shot ? from + (shot.to - shot.from) - keep : Infinity) };
    }).filter((x) => x.to - x.from >= min);
    const soon = slack.filter((x) => x.from < drop.toFrame);
    if (slack.length && !soon.length) no('The slack in the setup comes after the point where people left, so taking it out would not reach them.');
    const near = (x: Span) => (x.to - x.from) / (1 + Math.max(0, x.from - drop.fromFrame, drop.fromFrame - x.to) / this.f(2));
    const pick = soon.filter((x) => { try { this.safeCut(x.from, false); this.safeCut(x.to, false); return true; } catch { return false; } }).sort((a, b) => near(b) - near(a))[0]
      ?? no(`Every part of the setup${this.t.payoff ? ' before the result' : ''} carries words, movement or something changing, so there is no slack to take out.`);
    if (this.t.audio.some((a) => a.from < pick.to && a.to > pick.from && !isBed(a.clip) && a.clip.kind === 'audio') && !this.t.words.length) no('There is recorded sound in the setup and no transcript of it, so CUT cannot tell which parts are empty.');
    const shot = this.t.pictures.filter((x) => x.from <= pick.from && x.to > pick.from).pop();
    const edit = this.removeTime(pick.from, pick.to);
    const n = pick.to - pick.from, story = this.t.payoff && this.t.payoff.frame >= pick.to ? this.t.payoff.frame : Math.max(pick.to, drop.toFrame);
    return {
      ...edit, warnings: shot?.clip.kind === 'video' ? ['This makes a jump inside one recorded shot. Check that it looks deliberate.'] : [],
      summary: `${this.s(n)} with nothing said and nothing changing was taken out of the setup, at ${this.s(pick.from)}.`, why: 'If the setup has slack in it, removing the slack should bring more people through to the result.',
      at: { before: story, after: story - n, what: this.t.payoff ? 'the moment the result appears' : 'the end of the setup' },
    };
  }

  swapOpening(drop: Drop | null, variantId?: string): Made {
    const o = this.seq.openings ?? no('This cut has only one opening.');
    const v = o.variants.find((x) => (variantId ? x.id === variantId : x.id !== o.active)) ?? no(variantId ? 'That opening is not part of this cut.' : 'This cut has only one opening. Add an alternative first.');
    if (v.id === o.active) no('That opening is already the one in use.');
    for (const track of this.seq.tracks) for (const c of track.clips) if (c.id === o.clipId) free(this.seq, track, c, 0, o.handoff);
    const was = o.variants.find((x) => x.id === o.active)?.label ?? 'the current one';
    if (this.p.sequences[v.sequenceId]?.duration !== o.handoff) no(`The opening “${v.label}” does not end where the rest of the video begins, so it cannot be swapped in.`);
    activateOpening(this.p, this.seq.id, v.id);
    // People leaving later may have been the wrong people from the start. That can only be seen where they left, not where the opening ends.
    const later = drop && drop.zone !== 'opening' && drop.toFrame > o.handoff ? Math.min(drop.toFrame, this.t.duration - 1) : null;
    return {
      span: { from: 0, to: o.handoff }, move: (f) => (f < o.handoff ? null : f),
      pieces: [{ from: 0, to: o.handoff, src: null }, { from: o.handoff, to: this.t.duration, src: o.handoff }], warnings: [],
      summary: `The first ${this.s(o.handoff)} is now “${v.label}” instead of “${was}”. Everything after it is the same.`, // The note an opening was written with compares it to other openings, not always to this one, so it is not a reason here.
      why: later === null ? `“${v.label}” may hold more of the people who see it than “${was}” does.` : `“${v.label}” may bring in more people who want what comes later than “${was}” does.`,
      at: later === null ? { before: o.handoff, after: o.handoff, what: `${this.s(o.handoff)}, where both openings join the same video` } : { before: later, after: later, what: `${this.s(later)}, just after the drop` },
    };
  }

  holdResult(drop: Drop | null, sec = 0.8): Made {
    if (drop && drop.toFrame <= this.result().frame) no('People left before the result appeared, so holding it longer would not reach them.');
    const r = this.result(), shot = this.shot(r.to - 1), end = shot.to, n = Math.max(1, this.f(Math.min(3, Math.max(0.2, sec))));
    const range = { from: end, to: end }, trimmed = this.trimOverhang(end, range);
    this.safeCut(end, true);
    const touched: [Track, Clip][] = [];
    for (const track of this.seq.tracks) for (const c of track.clips) if (clipEnd(c) >= end) { if (!bedLike(c, end, end)) touched.push([track, c]); free(this.seq, track, c, clipEnd(c) === end ? c.start : end, Infinity); }
    // A shot that runs on under the next one's transition is held where the cut is, and its tail follows.
    const tails = touched.filter(([tr, c]) => PICTURE_KINDS.has(c.kind) && c.start < end && clipEnd(c) > end && tr.clips.some((x) => x.start === end)).map(([, c]) => c);
    for (const [, c] of touched) if (PICTURE_KINDS.has(c.kind) && c.start < end && clipEnd(c) > end && !tails.includes(c)) no(`“${c.name || 'Another picture'}” runs across the end of the result, so holding it would break that shot.`);
    const parked = tails.map((c) => { const track = this.seq.tracks.find((t) => t.clips.includes(c))!; track.clips.splice(track.clips.indexOf(c), 1); return { track, c }; });
    this.splitAt(end, range);
    for (const { track, c } of parked) { track.clips.push(c); track.clips.sort((x, y) => x.start - y.start); }
    let grown = false, tail = 0;
    const extend = (c: Clip) => {
      if (c.kind === 'video' || c.kind === 'audio') {
        const file = this.p.assets[c.assetId], have = (c.kind === 'video' ? file?.video?.durationSec : file?.audio?.durationSec ?? file?.video?.durationSec) ?? 0;
        const fits = !c.timeMap && sourceTimeAt(c, c.duration + n, this.seq.fps) <= have - 0.05;
        if (c.kind === 'audio') { if (!fits || !c.linkId || !grown) return; }
        else if (fits) grown = true;
        else {
          const map = c.timeMap ?? [{ f: 0, s: c.sourceIn }, { f: c.duration, s: sourceTimeAt(c, c.duration, this.seq.fps) }];
          // Freeze on the last frame that was actually shown, not the one after it.
          c.timeMap = freeze(map, c.duration, n);
        }
      } else if (c.kind === 'capture') c.timeMap = freeze(c.timeMap, c.duration, n);
      else if (c.kind === 'sequence') { const inner = this.p.sequences[c.sequenceId] ?? null; if (!inner || c.sourceIn + c.duration + n > inner.duration) no('The result is a nested timeline that ends there. Open it and hold the last shot inside it.'); }
      else if (c.kind === 'scene3d') { for (const x of c.planes) if (x.source.type === 'capture') x.source.timeMap = freeze(x.source.timeMap, c.duration, n); }
      else if (c.kind === 'caption' || c.kind === 'synth') return;
      // A fade or transition at the end of the shot now happens at its new end.
      if (c.kind === 'audio') tail = Math.max(tail, c.fadeOut); else if (c.out) tail = Math.max(tail, c.out.frames);
      c.duration += n;
    };
    const byPicture = this.seq.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip }))).sort((x, y) => Number(y.clip.kind === 'video') - Number(x.clip.kind === 'video'));
    for (const { clip: c } of byPicture) {
      if (c.start >= end) c.start += n;
      else if (tails.includes(c)) holdInside(this.seq, c, end - c.start, n);
      else if (clipEnd(c) > end) resizeUnderneath(c, end, n);
      else if (clipEnd(c) === end) { if (isBed(c)) { if (c.kind === 'synth') c.duration += n; } else extend(c); }
    }
    for (const track of this.seq.tracks) for (const c of track.clips) if (c.kind === 'audio' && isBed(c) && !c.timeMap && sourceTimeAt(c, c.duration, this.seq.fps) > (this.p.assets[c.assetId]?.audio?.durationSec ?? Infinity)) no('The music file is not long enough to cover a longer result.');
    this.seq.duration += n;
    const move = (f: number) => (f < end ? f : f + n), steady = Math.max(0, end - tail);
    this.remap(move);
    const silent = !this.t.audio.some((a) => isBed(a.clip) && a.from <= end && a.to >= end) && !grown && this.t.audio.some((a) => a.to >= end - 2);
    return {
      span: range, move,
      pieces: carve([{ from: 0, to: steady, src: 0 }, { from: steady, to: end + n, src: null }, { from: end + n, to: this.seq.duration, src: end }], trimmed),
      warnings: [...(silent ? [`There is no sound under the extra ${this.s(n)}. Add room tone if the silence is noticeable.`] : [])],
      summary: `The result stays on screen ${this.s(n)} longer${grown ? ', using more of the original shot' : ', held on its last frame'}. Everything after it moves back by the same amount.`, why: 'If the result went by too quickly to take in, more time on it should keep people through to the next beat.',
      at: { before: Math.min(end, this.t.duration - 1), after: Math.min(end + n, this.seq.duration - 1), what: 'the end of the result' },
    };
  }

  removeBeat(drop: Drop): Made {
    const s = this.shot(drop.steepestFrame), from = s.from, to = s.to, r = this.t.payoff;
    if (from < this.body) no('That moment is inside the opening, which can only be swapped.');
    if (r && r.from < to && r.to > from) no('That shot is the result the cut promises, so it stays.');
    const ev = s.clip.evidenceId ? this.p.evidence[s.clip.evidenceId] : undefined, role = PROTECTED.test(s.clip.beat ?? '') ? s.clip.beat : ev?.roles.find((x) => PROTECTED_ROLES.has(x));
    if (role) no(`That shot does the job of “${role}”. Taking it out could change what the video says.`);
    if (to - from >= (this.t.duration - this.body) * 0.5) no('That shot is half of the video or more, so taking it out would leave a different video.');
    const trimmed = [from, to].flatMap((f) => this.trimOverhang(f, { from, to }));
    this.safeCut(from, true); this.safeCut(to, true);
    const said = this.t.words.filter((w) => w.from >= from && w.to <= to).map((w) => w.text).join(' ');
    const edit = this.removeTime(from, to, { trimmed });
    const at = Math.min(to, this.t.duration - 1);
    return {
      ...edit, warnings: said ? [`The line “${short(said, 90)}” goes with it. Check that the video still says what the speaker meant.`] : [],
      summary: `The ${this.s(to - from)} shot “${short(s.clip.beat || s.clip.name || s.clip.kind, 40)}” at ${this.s(from)} is out. The rest is the same.`, why: 'If that beat is where people lose interest, more of them should reach the one after it.',
      at: { before: at, after: Math.max(0, at - (to - from)), what: 'the start of the next shot' },
    };
  }
}

function freeze(map: { f: number; s: number }[], duration: number, n: number): { f: number; s: number }[] {
  const shown = map.filter((k) => k.f < duration - 1), last = mapTime(map, duration - 1);
  return [...shown, { f: duration - 1, s: last }, { f: duration - 1 + n, s: last }].filter((k, i, a) => i === 0 || k.f > a[i - 1].f);
}

/** Marks the frames whose picture changed because a transition was removed, so they are not claimed to be identical. */
function carve(pieces: Piece[], changed: Span[]): Piece[] {
  let out = pieces;
  for (const c of changed) if (c.to > c.from) out = out.flatMap((x) => {
    if (x.src === null) return [x];
    const a = Math.max(x.src, c.from), b = Math.min(x.src + x.to - x.from, c.to), at = x.from - x.src;
    return b <= a ? [x] : [{ from: x.from, to: a + at, src: x.src }, { from: a + at, to: b + at, src: null }, { from: b + at, to: x.to, src: b }].filter((y) => y.to > y.from);
  });
  return out;
}

/** The same, for frames counted in the new version. */
function carveNew(pieces: Piece[], changed: Span[]): Piece[] {
  let out = pieces;
  for (const c of changed) out = out.flatMap((x) => {
    const a = Math.max(x.from, c.from), b = Math.min(x.to, c.to), src = (f: number) => (x.src === null ? null : x.src + f - x.from);
    return x.src === null || b <= a ? [x] : [{ from: x.from, to: a, src: x.src }, { from: a, to: b, src: null }, { from: b, to: x.to, src: src(b) }].filter((y) => y.to > y.from);
  });
  return out;
}

/** Holds the frame before `local` for `n` more frames, in the middle of a clip. Everything after it follows unchanged. */
function holdInside(seq: Sequence, c: Clip, local: number, n: number): void {
  const wait = (map: { f: number; s: number }[]) => { const s = mapTime(map, local - 1); return [...map.filter((k) => k.f < local - 1), { f: local - 1, s }, { f: local - 1 + n, s }, { f: local + n, s: mapTime(map, local) }, ...map.filter((k) => k.f > local).map((k) => ({ ...k, f: k.f + n }))]; };
  if (c.kind === 'video') c.timeMap = wait(c.timeMap ?? [{ f: 0, s: c.sourceIn }, { f: c.duration, s: sourceTimeAt(c, c.duration, seq.fps) }]);
  if (c.kind === 'capture') { c.timeMap = wait(c.timeMap); for (const h of c.highlights) { if (h.from >= local) h.from += n; if (h.to >= local) h.to += n; } }
  if (c.kind === 'scene3d') for (const x of c.planes) if (x.source.type === 'capture') x.source.timeMap = wait(x.source.timeMap);
  resizeUnderneath(c, c.start + local, n);
}

// ── verification ──

/** Everything a clip contributes to one frame, with animation worked out, so the same picture gives the same value wherever the clip now starts. */
function clipState(p: Project, c: Clip, local: number, fps: Sequence['fps'], hashes: Map<string, string>): unknown {
  const ctx = { fps: fps.num / fps.den, duration: c.duration }, skip = new Set([...NOT_CONTENT, 'start', 'duration', 'color', 'sourceIn', 'timeMap', 'in', 'out', 'animIn', 'animOut', 'fadeIn', 'fadeOut', 'words', 'highlights', 'sequenceId', 'enabled']);
  const round = (n: number) => Math.round(n * 1e4) / 1e4;
  const settle = (o: unknown, top = false): unknown => {
    if (typeof o === 'number') return round(o);
    if (!o || typeof o !== 'object') return o;
    if (isAnimated(o)) return settle(at(o as unknown as number, local, ctx));
    if (Array.isArray(o)) return o.map((x) => settle(x));
    return Object.fromEntries(Object.entries(o).filter(([k]) => !(top && skip.has(k)) && k !== 'id').map(([k, v]) => [k, settle(v)]));
  };
  const left = c.duration - 1 - local, v = c as Record<string, any>, out: Record<string, unknown> = { ...(settle(c, true) as object) };
  if ('sourceIn' in c && c.kind !== 'sequence') out.src = round(sourceTimeAt(c, local, fps)); else if ('timeMap' in c && c.timeMap) out.src = round(mapTime(c.timeMap, local));
  if (c.kind === 'sequence') { out.src = c.sourceIn + local; if (!hashes.has(c.sequenceId)) hashes.set(c.sequenceId, contentHash(p, c.sequenceId)); out.nested = hashes.get(c.sequenceId); }
  for (const [k, n] of [['in', local], ['animIn', local], ['out', left], ['animOut', left]] as const) if (v[k]) { const len = v[k].frames + (v[k].stagger ?? 0) * 40; if (n < len) out[k] = [v[k], n]; }
  if (v.fadeIn && local < v.fadeIn) out.fadeIn = [v.fadeIn, local];
  if (v.fadeOut && left < v.fadeOut) out.fadeOut = [v.fadeOut, left];
  if (c.kind === 'caption') out.words = c.words.map((w) => [w.text, w.f0 - local, w.f1 - local]);
  if (c.kind === 'capture') out.highlights = c.highlights.filter((h) => h.from <= local && h.to > local).map((h) => ({ ...h, from: h.from - local, to: h.to - local }));
  if (c.kind === 'texture' || c.kind === 'particles' || c.kind === 'scene3d' || c.kind === 'synth') out.local = local;
  return out;
}

/** Compares every kept frame of the alternate with the original frame it came from. Throws if anything else differs. */
export function verifyOneChange(p: Project, before: Sequence, after: Sequence, pieces: Piece[], change: Span): Alternate['verified'] {
  const hashes = new Map<string, string>(), under = (c: Clip) => bedLike(c, change.from, change.to);
  const setup = (s: Sequence) => hashJson({ w: s.width, h: s.height, fps: s.fps, bg: s.background, buses: s.buses, master: s.master, tracks: s.tracks.map((t) => ({ ...t, clips: undefined })) });
  if (setup(before) !== setup(after)) throw new Error('track or mix settings changed');
  const cache = new Map<string, string>();
  const state = (s: Sequence, stay: Set<string>, frame: number): string => s.tracks.map((t) => t.clips.filter((c) => c.enabled && !stay.has(c.id) && c.start <= frame && clipEnd(c) > frame).map((c) => {
    const key = `${s.id}|${c.id}|${frame - c.start}`;
    if (!cache.has(key)) cache.set(key, JSON.stringify(clipState(p, c, frame - c.start, s.fps, hashes)));
    return cache.get(key);
  }).sort().join('+')).join('/');
  const underBefore = before.tracks.flatMap((t) => t.clips.filter(under)), stay = new Set(underBefore.map((c) => c.id));
  for (const c of underBefore) {
    const same = after.tracks.flatMap((t) => t.clips).filter((x) => x.id === c.id)[0];
    if (!same) { if (c.start >= change.from && clipEnd(c) <= change.to) continue; throw new Error(`“${c.name || c.kind}” is missing`); }
    const bare = (x: Clip) => { const { start: _s, duration: _d, ...rest } = x as Clip & Record<string, unknown>; return hashJson(JSON.parse(JSON.stringify(rest, (k, v) => (k === 'keys' ? (v as { v: unknown }[]).map((y) => y.v) : v)))); };
    const delta = after.duration - before.duration, over = change.from === change.to ? c.start < change.from && clipEnd(c) >= change.from : spans(c, change.from, change.to);
    if (same.start !== c.start + (c.start >= change.to && !over ? delta : 0) || (same.duration !== c.duration && !(over && same.duration === c.duration + delta))) throw new Error(`“${c.name || c.kind}” moved or changed length`);
    if (bare(same) !== bare(c)) throw new Error(`“${c.name || c.kind}” changed`);
  }
  let framesCompared = 0, framesChanged = 0;
  for (const piece of pieces) {
    if (piece.src === null) { framesChanged += piece.to - piece.from; continue; }
    for (let f = piece.from; f < piece.to; f++) {
      const was = piece.src + f - piece.from;
      if (was >= before.duration) throw new Error(`frame ${f} has no original`);
      if (state(after, stay, f) !== state(before, stay, was)) throw new Error(`something else changed at ${secs(framesToSec(was, before.fps))} of the original`);
      framesCompared++;
    }
  }
  const covered = pieces.reduce((n, x) => n + x.to - x.from, 0);
  if (covered !== after.duration) throw new Error('the length does not add up');
  return { framesCompared, framesChanged, framesRemoved: before.duration - framesCompared, unchangedThroughout: underBefore.map((c) => c.name || ('text' in c ? `“${short(c.text, 40)}”` : c.kind)) };
}

// ── the alternate ──

function predict(m: Made, ed: Editor, kind: AlternateKind, drop: Drop | null, curve?: RetentionCurve | null): Prediction {
  const sec = (f: number) => framesToSec(f, ed.seq.fps), before = sec(m.at.before), after = sec(m.at.after);
  const measured = curve ? retentionAt(curve, before) : drop && Math.abs(before - drop.toSec) < 0.5 ? drop.toPct : null;
  const base = Math.min(95, measured ?? 50), views = curve?.views ?? null;
  // A believable gap is one the likely number of viewers can show, and never less than three points.
  const minimum = Math.min(30, Math.max(3, Math.ceil(views ? detectable(base, views) : 5))), need = Math.ceil(viewersFor(base, minimum) / 50) * 50;
  const now = measured === null ? '' : ` In this post it was ${Math.round(measured)}%.`;
  return {
    metric: 'retention', direction: 'up', before: { sec: before, pct: measured }, after: { sec: after }, minimumDifference: minimum, viewersPerVersion: need,
    text: `${m.why} At ${m.at.what}${after !== before ? ` (${secs(before)} in the original, ${secs(after)} here)` : ''}, a larger share should still be watching than in the original.${now} Believe a gap of ${minimum} points or more, with about ${need.toLocaleString('en')} views on each version. Anything smaller could be chance.${views ? '' : ' The number of viewers behind the original is not recorded, so that figure assumes a middling audience.'}`,
    reverseIf: `If the share still watching there is ${minimum} points lower with about ${need.toLocaleString('en')} views on each, ${{ 'payoff-forward': 'the setup was earning its time, so put the result back', 'tighten-setup': 'the pause was doing work, so put it back', 'swap-opening': 'the original opening is the better one', 'hold-result': 'the hold is too long, so go back to the original length', 'remove-beat': 'the beat was helping, so put it back' }[kind]}. A gap smaller than ${minimum} points either way settles nothing.`,
    caveat: 'Two separate posts reach different people at different times, so a gap between them is a hint about this change, not proof of it. Repeat it before you rely on it.',
  };
}

function build(p: Project, cut: Cut, drop: Drop | null, kind: AlternateKind, o: AlternateOptions): Omit<Alternate, 'skipped'> {
  const original = p.sequences[cut.sequenceId];
  if (!original) return no('That cut’s timeline is missing from the project.');
  if (!drop && kind !== 'swap-opening' && kind !== 'hold-result') no('This change needs a measured drop to aim at. Add a retention graph for this cut first.');
  const { root, sequences } = copySequences(p, original.id, KIND_LABEL[kind]);
  const all: Project = { ...p, sequences: { ...p.sequences, ...Object.fromEntries(sequences.map((s) => [s.id, s])) } }, ed = new Editor(all, root, cut);
  const made = kind === 'payoff-forward' ? ed.payoffForward(drop!) : kind === 'tighten-setup' ? ed.tightenSetup(drop!) : kind === 'swap-opening' ? ed.swapOpening(drop, o.variantId) : kind === 'hold-result' ? ed.holdResult(drop, o.holdSec) : ed.removeBeat(drop!);
  const pieces = made.pieces.filter((x) => x.to > x.from);
  let verified: Alternate['verified'];
  try { verified = verifyOneChange(all, original, root, pieces, made.span); } catch (e) { return no(`CUT could not make this change without disturbing something else (${(e as Error).message}), so it was not made.`); }
  const { move } = made;
  const promise = cut.promise ? { ...cut.promise, paidAtFrame: move(cut.promise.paidAtFrame) ?? no('The change would remove the frame that pays off the promise.') } : undefined;
  const prediction = predict(made, ed, kind, drop, o.curve);
  const music = root.tracks.some((t) => t.clips.some((c) => isBed(c) && (c.kind === 'audio' || c.kind === 'synth') && c.bus === 'music')) && kind !== 'swap-opening';
  return {
    ok: true, change: { kind, summary: made.summary, why: made.why }, prediction, verified, sequences, assets: [] as Asset[],
    cut: {
      ...structuredClone(JSON.parse(JSON.stringify(cut))) as Cut, id: newId('cut'), sequenceId: root.id, name: `${cut.name} · ${KIND_LABEL[kind]}`, promise, approved: false, createdAt: o.now ?? new Date().toISOString(),
      covers: cut.covers.flatMap((c) => { const f = move(c.frame); return f === null ? [] : [{ ...c, frame: f }]; }),
      testPlan: [prediction.text, prediction.reverseIf, prediction.caveat],
      warnings: [...made.warnings, ...(made.blended ? ['A blend between two shots had to become a straight cut, because those shots are no longer next to each other.'] : []), ...(music ? ['The music keeps playing in place, so shots that landed on its beat may now miss it.'] : [])],
      derivedFrom: { cutId: cut.id, change: made.summary, prediction: prediction.text },
    },
  };
}

/** Which changes suit a drop, best first: what the two hypotheses suggest, then the rest. */
export function rankChanges(p: Project, cut: Cut, drop: Drop | null): AlternateKind[] {
  if (!drop) return ['swap-opening', 'hold-result'];
  return [...new Set([...explain(drop, p, cut).flatMap((e) => e.tests), ...ALL])];
}

/** Makes the first change on the list that can be made without touching anything locked or altering anything else. */
export function proposeAlternate(p: Project, cut: Cut, drop: Drop | null, o: AlternateOptions = {}): Alternate | AlternateRefusal {
  const skipped: { kind: AlternateKind; why: string }[] = [];
  for (const kind of o.kind ? [o.kind] : rankChanges(p, cut, drop)) {
    try { return { ...build(p, cut, drop, kind, o), skipped }; } catch (e) {
      if (!(e instanceof CannotChange || e instanceof LockedError)) throw e;
      skipped.push({ kind, why: e.message });
    }
  }
  return { ok: false, skipped };
}
/** Tries every change without keeping it, so the UI can say what is possible and why the rest is not. */
export function alternateOptions(p: Project, cut: Cut, drop: Drop | null): { kind: AlternateKind; label: string; possible: boolean; summary: string }[] {
  return ALL.map((kind) => { const r = proposeAlternate(p, cut, drop, { kind }); return { kind, label: KIND_LABEL[kind], possible: r.ok, summary: r.ok ? r.change.summary : r.skipped[0]?.why ?? '' }; });
}
