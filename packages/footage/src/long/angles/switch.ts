/**
 * Which angle is seen when. Follows whoever talks, shows the listener now and then, opens and re-opens on everybody together,
 * and never cuts faster than the shortest shot allowed. Works on the master's own time, after cleaning up, so a join in the
 * talk can be hidden behind a change of angle. Free of Node: the studio page re-plans with the same function.
 */
import { clipEnd, framesToSec, LockedError, lockAt, newId, secToFrames, type Clip, type Project, type Sequence, type VideoClip } from '@cut/core';
import { clockOf, covers, editLongform, noteLaid, pictureIn, secondAt, toAngle, toEvent, type AngleGroup, type MasterInfo } from '../model.ts';

export interface Shot { from: number; to: number; assetId: string; why: string; own?: boolean }
interface Talk { from: number; to: number; speaker?: string; /** Where sentences end, seconds. */ stops: number[]; words: number }
export interface SwitchInput {
  seconds: number;
  /** Who talks when, in the master's seconds. */
  talks: Talk[];
  /** What each angle can show, and between which seconds of the master it was recording. */
  angles: { assetId: string; shows: Record<string, number>; wide: boolean; from: number; to: number }[];
  /** Places where something was taken out, and how much. */
  joins: { t: number; gone: number }[];
  /** Laughter and the like, and where chapters begin. */
  reactions: number[]; chapters: number[];
  overrides: { from: number; to: number; assetId: string }[];
  options: { minShot: number; reactions: boolean };
}

/** Changes of angle this close to a join are moved onto it, seconds. */
const SNAP = 0.45, SLIVER = 0.22;

export function planShots(o: SwitchInput): Shot[] {
  const { angles, options, seconds } = o, min = options.minShot, there = (a: SwitchInput['angles'][number], f: number, t: number) => a.from <= f + 0.05 && a.to >= t - 0.05;
  const wide = (f: number, t: number) => angles.filter((a) => a.wide && there(a, f, t))[0];
  const on = (v: string | undefined, f: number, t: number) => { const c = angles.filter((a) => there(a, f, t) && v !== undefined && a.shows[v] !== undefined).sort((a, b) => Number(a.wide) - Number(b.wide) || b.shows[v!] - a.shows[v!]); return c[0]; };
  const listener = (v: string | undefined, f: number, t: number) => angles.filter((a) => !a.wide && there(a, f, t) && v !== undefined && a.shows[v] === undefined && Object.keys(a.shows).length > 0)[0];
  const any = (f: number, t: number) => wide(f, t) ?? angles.filter((a) => there(a, f, t))[0] ?? [...angles].sort((a, b) => Math.min(b.to, t) - Math.max(b.from, f) - Math.min(a.to, t) + Math.max(a.from, f))[0];
  const fps = 1e-3, talks = o.talks.filter((t) => t.to - t.from > 0.05);
  // An interjection does not take the picture away from whoever is talking.
  const main = talks.filter((t, i) => t.to - t.from >= Math.min(1.3, min * 0.65) || t.words > 4 || (!talks[i - 1] && !talks[i + 1]));
  let shots: Shot[] = [];
  main.forEach((t, i) => {
    const prev = main[i - 1], next = main[i + 1], from = i ? Math.max(prev.to, t.from - 0.16) : 0, to = next ? Math.max(t.to, next.from - 0.16) : seconds, last = shots.at(-1);
    const a = on(t.speaker, from, to) ?? any(from, to), s: Shot = { from, to, assetId: a.assetId, why: a.wide ? 'Both are in the picture' : 'Shows who is talking' };
    if (last) last.to = from;
    if (last && last.assetId === s.assetId) last.to = to; else shots.push(s);
  });
  if (!shots.length) shots = [{ from: 0, to: seconds, assetId: any(0, seconds).assetId, why: 'Nobody is heard, so everything is shown' }];
  shots[0].from = 0; shots[shots.length - 1].to = seconds;

  // A quick back and forth is one shot of both people instead of a tennis match.
  for (let i = 0; i < shots.length; i++) {
    let j = i; while (j < shots.length && shots[j].to - shots[j].from < min * 1.15) j++;
    if (j - i < 2) continue;
    const w = wide(shots[i].from, shots[j - 1].to);
    if (w) shots.splice(i, j - i, { from: shots[i].from, to: shots[j - 1].to, assetId: w.assetId, why: 'Quick exchange, so both are shown' });
  }
  // Opening and chapters start on everybody.
  for (const c of [0, ...o.chapters.filter((x) => x > min)]) { const s = shots.find((x) => c >= x.from - 0.4 && c < x.to - 0.4), w = s && wide(Math.max(s.from, c - 0.3), Math.min(s.to, c + min * 1.3)); if (s && w && s.assetId !== w.assetId) insert(shots, Math.abs(s.from - c) < 1.2 ? s.from : c, Math.min(s.to, Math.max(c, s.from) + min * 1.25), w.assetId, c ? 'A new part begins' : 'Everybody is introduced', min); }
  // Long answers: the listener for a moment, or everybody, at the end of a sentence. Joins are hidden the same way.
  const speakerAt = (t: number) => main.findLast((x) => x.from <= t)?.speaker;
  let turn = 0;
  for (const j of o.joins) {
    if (j.gone < 0.45) continue;
    const s = shots.find((x) => j.t > x.from + min && j.t < x.to - min), l = s && (options.reactions && turn % 2 === 0 ? listener(speakerAt(j.t), j.t, j.t + 2.4) : undefined) || (s && wide(j.t, j.t + min * 1.4)), end = s && sentenceEnd(talks, j.t, j.t + min, Math.min(s.to, j.t + min * 2.4));
    if (s && l && l.assetId !== s.assetId && end && insert(shots, j.t, end, l.assetId, 'Covers a join in the talk', min)) turn++;
  }
  if (options.reactions || angles.some((a) => a.wide)) for (let guard = 0; guard < 4000; guard++) {
    const s = shots.find((x) => x.to - x.from > Math.max(11, min * 4.5) && !x.own);
    if (!s) break;
    const who = speakerAt(s.from + 1), laugh = o.reactions.find((t) => t > s.from + min && t < s.to - min - 1), lo = s.from + Math.max(min, 4.5), hi = Math.min(s.to - min - 0.5, s.from + 11);
    const at = laugh !== undefined && laugh < hi + 4 ? Math.max(s.from + min, laugh - 0.2) : stopNear(talks, s.from + 7.5, lo, hi) ?? (lo + hi) / 2, seen = options.reactions && (laugh !== undefined || turn % 3 !== 2) ? listener(who, at, at + 2.6) : undefined, a = seen ?? wide(at, at + 4) ?? listener(who, at, at + 2.6), len = seen ? Math.max(min, 1.9) : Math.max(min * 1.4, 3.2);
    turn++;
    if (!a || a.assetId === s.assetId || !insert(shots, at, Math.min(s.to - min, at + len), a.assetId, seen ? (laugh !== undefined ? 'The reaction, where somebody laughs' : 'The person listening') : 'Everybody, for a moment', min)) s.own = true;
  }
  for (const s of shots) delete s.own;
  shots = settle(shots, min, (f, t) => any(f, t).assetId);
  // A change of angle right beside a join would leave a few frames of the old moment. On the join, one cut hides the other.
  for (let i = 1; i < shots.length; i++) {
    const at = shots[i].from, j = o.joins.filter((x) => Math.abs(x.t - at) < SNAP && x.t - shots[i - 1].from >= min * 0.5 && shots[i].to - x.t >= min * 0.5).sort((a, b) => Math.abs(a.t - at) - Math.abs(b.t - at))[0];
    if (j) shots[i - 1].to = shots[i].from = j.t;
  }
  // An angle that was not running is replaced for exactly the time it is missing.
  shots = shots.flatMap((s) => { const a = angles.find((x) => x.assetId === s.assetId)!; if (there(a, s.from, s.to)) return [s]; const f = Math.max(s.from, a.from), t = Math.min(s.to, a.to), other = (p: number, q: number): Shot[] => (q - p > fps ? [{ from: p, to: q, assetId: any(p, q).assetId, why: 'The other angle was not recording' }] : []); return t - f < min ? other(s.from, s.to) : [...other(s.from, f), { ...s, from: f, to: t }, ...other(t, s.to)]; });
  // What a person chose is laid over everything. Only a sliver beside a join or beside the next shot is taken along, or it would flicker.
  const beside = (t: number, out: 1 | -1) => { const near = (l: number[]) => l.filter((x) => Math.abs(x - t) < SLIVER).sort((p, q) => Math.abs(p - t) - Math.abs(q - t))[0]; return near(o.joins.map((j) => j.t)) ?? near(shots.flatMap((s) => [s.from, s.to]).filter((x) => (x - t) * out >= 0)) ?? t; };
  for (const x of o.overrides) { let a = Math.max(0, x.from), z = Math.min(seconds, x.to); if (z - a > SLIVER * 3) { a = beside(a, -1); z = beside(z, 1); } if (z - a < 0.04) continue; shots = [...shots.flatMap((s): Shot[] => (s.to <= a || s.from >= z ? [s] : [...(s.from < a - 0.02 ? [{ ...s, to: a }] : []), ...(s.to > z + 0.02 ? [{ ...s, from: z }] : [])])), { from: a, to: z, assetId: x.assetId, why: 'You chose this angle', own: true }].sort((p, q) => p.from - q.from); }
  const out: Shot[] = [];
  for (const s of shots) { const p = out.at(-1); if (p && p.assetId === s.assetId && Boolean(p.own) === Boolean(s.own)) p.to = s.to; else out.push({ ...s }); }
  return out;
}
/** Lays a shorter shot into a longer one; refuses when what is left on either side would be too short. */
function insert(shots: Shot[], from: number, to: number, assetId: string, why: string, min: number): boolean {
  const i = shots.findIndex((s) => from >= s.from - 1e-6 && from < s.to);
  if (i < 0) return false;
  const s = shots[i], end = Math.min(to, s.to), a = from - s.from < min ? s.from : from, z = s.to - end < min ? s.to : end;
  if (z - a < min * 0.95 || (a === s.from && z === s.to && i > 0 && s.to - s.from < min * 2)) return false;
  shots.splice(i, 1, ...(a > s.from ? [{ ...s, to: a }] : []), { from: a, to: z, assetId, why }, ...(z < s.to ? [{ ...s, from: z }] : []));
  return true;
}
/** No shot shorter than allowed: it is given to its longer neighbour. */
function settle(list: Shot[], min: number, any: (f: number, t: number) => string): Shot[] {
  const s = list.filter((x) => x.to - x.from > 1e-6);
  for (let guard = 0; guard < 10000; guard++) {
    for (let i = 1; i < s.length; i++) if (s[i].assetId === s[i - 1].assetId) { s[i - 1].to = s[i].to; s.splice(i--, 1); }
    const i = s.findIndex((x) => x.to - x.from < min - 1e-6);
    if (i < 0 || s.length === 1) break;
    const p = s[i - 1], n = s[i + 1];
    if (p && (!n || p.to - p.from >= n.to - n.from)) p.to = s[i].to; else n.from = s[i].from;
    s.splice(i, 1);
  }
  void any;
  return s;
}
const stopNear = (t: Talk[], want: number, lo: number, hi: number) => t.flatMap((x) => x.stops).filter((x) => x >= lo && x <= hi).sort((a, b) => Math.abs(a - want) - Math.abs(b - want))[0];
const sentenceEnd = (t: Talk[], from: number, lo: number, hi: number) => (hi > from ? stopNear(t, lo, lo, hi) ?? Math.min(hi, lo) : null);

// ───────────────────────────── from and to the project ─────────────────────────────

/** Everything the plan needs, read from the master as it is now. */
export function switchInput(p: Project, seq: Sequence, m: MasterInfo, g: AngleGroup, reactions: number[] = []): SwitchInput {
  const { fps } = seq, sound = g.angles.find((a) => a.assetId === m.assetId)!, tr = p.assets[m.assetId]?.transcriptId ? p.transcripts[p.assets[m.assetId].transcriptId!] : undefined, at = clockOf(seq, m), sec = (s: number) => framesToSec(at.near(s), fps);
  const talks: Talk[] = [];
  for (const s of tr?.sentences ?? []) {
    const gone = at.frame((s.t0 + s.t1) / 2) === null && at.frame(s.t0) === null;
    if (gone) continue;
    const from = sec(s.t0), to = Math.max(from, sec(s.t1)), last = talks.at(-1);
    if (last && last.speaker === s.speaker && from - last.to < 1.4) { last.to = to; last.stops.push(to); last.words += s.w1 - s.w0; } else talks.push({ from, to, speaker: s.speaker, stops: [to], words: s.w1 - s.w0 });
  }
  const clips = (seq.tracks.find((t) => t.id === m.soundTrack)?.clips ?? []).filter((c) => c.kind === 'audio'), ends = (a: AngleGroup['angles'][number]) => covers(p, a).map((e) => toAngle(sound, e));
  return {
    seconds: framesToSec(seq.duration, fps), talks,
    angles: g.angles.map((a) => { const [s0, s1] = ends(a); return { assetId: a.assetId, shows: a.shows, wide: a.wide, from: sec(s0), to: sec(s1) }; }),
    joins: clips.slice(1).flatMap((c, i) => { const q = clips[i]; return c.kind === 'audio' && q.kind === 'audio' && clipEnd(q) === c.start ? [{ t: framesToSec(c.start, fps), gone: c.sourceIn - q.sourceIn - framesToSec(q.duration, fps) * q.speed }] : []; }),
    reactions: reactions.map(sec), chapters: m.chapters.map((c) => sec(c.t)), overrides: g.overrides.map((o) => ({ from: sec(toAngle(sound, o.from)), to: sec(toAngle(sound, o.to)), assetId: o.assetId })), options: g.options,
  };
}
/** Writes the shots onto the picture track. Every picture is placed by the sound under it, so all angles stay in step. */
export function layShots(d: Project, seqId: string, shots: Shot[]): void {
  const l = editLongform(d), seq = d.sequences[seqId], m = l.masters[seqId], g = m?.groupId ? l.groups[m.groupId] : undefined, track = seq?.tracks.find((t) => t.id === m?.pictureTrack);
  if (!seq || !m || !g || !track) throw new Error('That master has no angles.');
  const held = lockAt(seq, track, 0, seq.duration);
  if (track.locked || held || track.clips.some((c) => c.locked)) throw new LockedError('The picture of this master', held?.id);
  const sound = g.angles.find((a) => a.assetId === m.assetId)!, joins = (seq.tracks.find((t) => t.id === m.soundTrack)?.clips ?? []).flatMap((c) => [c.start, clipEnd(c)]), out: Clip[] = [], { fps, width, height } = seq;
  for (const s of shots) {
    const a = secToFrames(s.from, fps), z = secToFrames(s.to, fps), angle = g.angles.find((x) => x.assetId === s.assetId)!, size = d.assets[s.assetId].video;
    const cuts = [a, ...new Set(joins.filter((f) => f > a && f < z)), z].sort((p, q) => p - q);
    for (let i = 0; i + 1 < cuts.length; i++) {
      const at = secondAt(seq, m, cuts[i]);
      if (at === null || cuts[i + 1] <= cuts[i]) continue;
      const own = pictureIn(d, angle, toEvent(sound, at), cuts[i + 1] - cuts[i], fps);
      out.push({ id: newId('clip'), kind: 'video', name: angle.label, start: cuts[i], duration: cuts[i + 1] - cuts[i], locked: false, enabled: true, transform: { x: width / 2, y: height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [], assetId: s.assetId, sourceIn: own, speed: angle.rate, box: [width, height], fit: size && Math.abs(size.width / size.height - width / height) > 0.5 ? 'contain' : 'cover', angle: s.assetId, beat: s.why } satisfies VideoClip);
    }
  }
  track.clips = out;
  noteLaid(seq, m);
}
/** Plans again with what has been decided: after a cleanup, a changed option, or an angle given back to CUT. */
export function replan(d: Project, seqId: string, reactions: number[] = []): Shot[] {
  const l = editLongform(d), m = l.masters[seqId], g = m?.groupId ? l.groups[m.groupId] : undefined;
  if (!m || !g) return [];
  const shots = planShots(switchInput(d, d.sequences[seqId], m, g, reactions));
  layShots(d, seqId, shots);
  return shots;
}
