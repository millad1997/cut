/**
 * What changed between two states of the same timeline, as short sentences tied to a place. Used next to the two pictures
 * when versions are compared, and to mark what a suggestion would do.
 */
import { clipEnd, fpsNumber, framesToSec, hashJson, shiftLocalTimes, sourceTimeAt, type Clip, type Project, type Sequence, type Track } from '@cut/core';

export interface Difference {
  id: string; text: string;
  kind: 'time' | 'picture' | 'words' | 'sound' | 'opening';
  /** Where to look, in frames of each state. Null when there is nothing of it there. */
  now: number | null; then: number | null;
}

interface Spot { clip: Clip; track: Track }
interface Pair { a: Spot; b: Spot; /** Frames this piece now plays later than it did. */ by: number }

const spots = (s: Sequence): Spot[] => s.tracks.flatMap((track) => track.clips.map((clip) => ({ track, clip })));
const isShot = (c: Clip): boolean => c.kind === 'video' || c.kind === 'capture' || c.kind === 'image' || c.kind === 'scene3d' || c.kind === 'sequence';
const sec = (frames: number, s: Sequence): string => `${Number(framesToSec(Math.abs(frames), s.fps).toFixed(1)) || Number(framesToSec(Math.abs(frames), s.fps).toFixed(2))} s`;
const same = (x: unknown, y: unknown): boolean => x === y || hashJson(x ?? null) === hashJson(y ?? null);
const short = (t: string): string => { const v = t.replace(/\s+/g, ' ').trim(); return v.length > 44 ? `${v.slice(0, 42).trimEnd()}…` : v; };

function nameOf(c: Clip, p: Project): string {
  if (c.kind === 'text' || c.kind === 'caption') return `“${short(c.text) || 'Empty text'}”`;
  const n = c.name || ('assetId' in c ? p.assets[c.assetId]?.name : c.kind === 'capture' ? p.captures[c.captureId]?.name : c.kind === 'sequence' ? p.sequences[c.sequenceId]?.name : c.kind === 'synth' ? c.generator : '') || c.kind;
  return `“${short(n)}”`;
}

/** Frames by which `b` plays later than `a`, measured on the recording they share, so trims and splits do not count as moves. */
function shiftOf(a: Clip, b: Clip, s: Sequence): number {
  if (a.id === b.id && a.start === b.start && a.duration === b.duration) return 0; // only slipped
  if ((a.kind === 'video' || a.kind === 'audio') && a.kind === b.kind && !a.timeMap && !b.timeMap) return Math.round(b.start - a.start - ((b.sourceIn - a.sourceIn) / b.speed) * fpsNumber(s.fps));
  return b.start - a.start;
}
/** Every clip of now with the one it came from: itself, or the clip it was cut out of. */
function pairUp(s0: Sequence, s1: Sequence): { pairs: Pair[]; added: Spot[]; removed: Spot[] } {
  const before = spots(s0), byId = new Map(before.map((x) => [x.clip.id, x])), used = new Set<string>(), pairs: Pair[] = [], added: Spot[] = [];
  for (const b of spots(s1)) {
    let a = byId.get(b.clip.id);
    if (!a && (b.clip.kind === 'video' || b.clip.kind === 'audio')) {
      const c = b.clip, mid = sourceTimeAt(c, c.duration / 2, s1.fps);
      a = before.find(({ clip: x }) => x.kind === c.kind && 'assetId' in x && x.assetId === c.assetId && (x.kind === 'video' || x.kind === 'audio') && mid >= sourceTimeAt(x, 0, s0.fps) && mid <= sourceTimeAt(x, x.duration, s0.fps));
    }
    // A subtitle or generated sound cut in two keeps its words or character, but no recording to recognise it by.
    if (!a) { added.push(b); continue; }
    used.add(a.clip.id);
    pairs.push({ a, b, by: shiftOf(a.clip, b.clip, s1) });
  }
  return { pairs, added, removed: before.filter((x) => !used.has(x.clip.id)) };
}

const decibels = (v: unknown): string | null => (typeof v === 'number' ? `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(Number(v.toFixed(1)))} dB` : null);
const look = (c: Clip): unknown => { const x = c as Record<string, unknown>; return [x.style, x.spans, x.effects, x.graph, x.mask, x.blend, x.animIn, x.animOut, x.in, x.out, x.fill, x.stroke, x.colors, x.texture, x.device, x.radius, x.pointer, x.highlights, x.shape]; };
const framing = (c: Clip): unknown => { const x = c as Record<string, unknown>; return [x.transform, x.crop, x.view, x.fit, x.box, x.maxWidth, c.kind === 'caption' ? c.y : null]; };

/** The clip with its keyframes counted from where it used to begin: trimming the start renumbers them all without changing what is seen. */
function recount(a: Clip, b: Clip): Clip {
  const parts = [framing, look, level], odd = parts.filter((of) => !same(of(a), of(b)));
  // Ripple moves a clip as well as trimming it, so its length says what its place alone cannot.
  if (odd.length && a.duration !== b.duration) for (const by of new Set([b.start - a.start, a.duration - b.duration])) {
    if (!by) continue;
    const c = JSON.parse(JSON.stringify(b)) as Clip;
    shiftLocalTimes(c, by);
    if (odd.some((of) => same(of(a), of(c)))) return c;
  }
  return b;
}
const level = (c: Clip): unknown => ('gain' in c ? c.gain : null);

/** Changes inside one clip that is in both states. */
function inside(a: Clip, now: Clip, p: Project, opening: boolean): { text: string; kind: Difference['kind'] }[] {
  const b = recount(a, now), out: { text: string; kind: Difference['kind'] }[] = [], name = nameOf(b, p), x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  if (a.enabled !== b.enabled) out.push({ text: `${name} switched ${b.enabled ? 'on' : 'off'}`, kind: 'picture' });
  if ((a.kind === 'text' || a.kind === 'caption') && 'text' in b && a.text !== b.text) out.push({ text: `“${short(a.text)}” is now “${short(b.text)}”`, kind: 'words' });
  if (!opening && a.kind === 'sequence' && b.kind === 'sequence' && a.sequenceId !== b.sequenceId) out.push({ text: `${name} plays another timeline`, kind: 'picture' });
  if (!same(framing(a), framing(b))) out.push({ text: `${b.kind === 'caption' ? 'Position' : 'Framing or movement'} of ${name}`, kind: 'picture' });
  if (!same(look(a), look(b))) {
    const what = [
      !same(x.style, y.style) || !same(x.spans, y.spans) ? 'text style' : '', !same(x.animIn, y.animIn) || !same(x.animOut, y.animOut) ? 'text animation' : '',
      !same(x.effects, y.effects) || !same(x.graph, y.graph) ? 'colour or effects' : '', !same(x.in, y.in) || !same(x.out, y.out) ? 'transition' : '', !same(x.mask, y.mask) ? 'mask' : '', !same(x.blend, y.blend) ? 'blending' : '',
    ].filter(Boolean);
    out.push({ text: `Look of ${name}${what.length ? `: ${what.join(', ')}` : ''}`, kind: 'picture' });
  }
  if ((a.kind === 'audio' || a.kind === 'synth') && (b.kind === 'audio' || b.kind === 'synth')) {
    const from = decibels(a.gain), to = decibels(b.gain);
    if (!same(a.gain, b.gain)) out.push({ text: from && to ? `${name} from ${from} to ${to}` : `Volume of ${name}`, kind: 'sound' });
    if (!same([a.pan, a.fadeIn, a.fadeOut, a.bus, a.fx, x.clean, x.channel, x.generator, x.seed, (x.params as Record<string, unknown> | undefined)?.style], [b.pan, b.fadeIn, b.fadeOut, b.bus, b.fx, y.clean, y.channel, y.generator, y.seed, (y.params as Record<string, unknown> | undefined)?.style])) out.push({ text: `Sound of ${name}: fades, effects or balance`, kind: 'sound' });
  }
  if (!same(x.speed, y.speed) || (!same(x.timeMap, y.timeMap) && a.duration === b.duration)) out.push({ text: `Speed of ${name}`, kind: 'time' });
  if (a.start === b.start && a.duration === b.duration && 'sourceIn' in a && 'sourceIn' in b && a.sourceIn !== b.sourceIn && same(x.speed, y.speed)) out.push({ text: `${name} shows a different part of its recording`, kind: 'picture' });
  return out;
}

export function differences(then: Project, now: Project, seqId: string, depth = 0): Difference[] {
  const s0 = then.sequences[seqId], s1 = now.sequences[seqId], out: Difference[] = [];
  if (!s0 || !s1) return [{ id: 'none', kind: 'time', now: s1 ? 0 : null, then: s0 ? 0 : null, text: s1 ? 'This cut did not exist yet.' : 'This cut has been removed since.' }];
  if (s0 === s1 && !depth) { const o = s1.openings; if (!o || o.variants.every((v) => then.sequences[v.sequenceId] === now.sequences[v.sequenceId])) return out; }
  const put = (kind: Difference['kind'], text: string, n: number | null, t: number | null) => { if (!out.some((d) => d.text === text && d.now === n)) out.push({ id: `${kind}${out.length}${n}${t}${text}`, kind, text, now: n, then: t }); };
  const { pairs, added, removed } = pairUp(s0, s1);

  // ── time: how far the main shots have moved tells where something was taken out or put in ──
  const count = new Map<string, number>();
  for (const x of pairs) if (isShot(x.b.clip) && x.b.track.kind === 'visual') count.set(x.b.track.id, (count.get(x.b.track.id) ?? 0) + 1);
  const mainId = [...count].sort((a, b) => b[1] - a[1])[0]?.[0], heard = pairs.filter((x) => x.b.clip.kind === 'audio');
  // Footage cut by its words changes in the sound as finely as in the picture; whichever holds more pieces shows more.
  const line = (mainId ? pairs.filter((x) => x.b.track.id === mainId) : heard).sort((a, b) => a.b.clip.start - b.b.clip.start);
  const steps: { at: number; by: number }[] = [];
  let by = 0;
  for (const x of line) {
    if (x.by === by) continue;
    const d = x.by - by, gone = removed.filter((r) => r.track.id === x.a.track.id && r.clip.start < x.a.clip.start && clipEnd(r.clip) > x.a.clip.start + d - 1).reduce((n, r) => n + r.clip.duration, 0);
    if (gone !== -d) put('time', d < 0 ? `${sec(d, s1)} taken out` : `${sec(d, s1)} added`, x.b.clip.start, Math.max(0, x.b.clip.start - by));
    steps.push({ at: x.b.clip.start, by: x.by });
    by = x.by;
  }
  const expected = (at: number): number => steps.findLast((s) => s.at <= at)?.by ?? 0;

  // ── clips ──
  let movedCues = 0, firstCue: [number, number] | null = null;
  for (const { a, b, by: d } of pairs) {
    const n = b.clip.start, t = a.clip.start, off = d - expected(n);
    const long = b.clip.kind === 'synth' && (b.clip.generator === 'bed' || b.clip.generator === 'room');
    if (off && Math.abs(off) > 1 && !line.some((x) => x.b === b) && !long) {
      if (b.clip.kind === 'caption') { movedCues++; firstCue ??= [n, t]; } else if (b.clip.kind !== 'audio' || !b.clip.linkId) put('time', `${nameOf(b.clip, now)} ${sec(off, s1)} ${off > 0 ? 'later' : 'earlier'}`, n, t);
    }
    if (a.clip.id !== b.clip.id) continue;
    if (a.track.id !== b.track.id && b.track.kind === 'visual') put('picture', `${nameOf(b.clip, now)} is on “${b.track.name}”`, n, t);
    const grew = b.clip.duration - a.clip.duration, next = pairs.find((x) => x.b.track === b.track && x.a.clip.start >= clipEnd(a.clip) && x.b.clip.start >= clipEnd(b.clip));
    // A trim that pulled the next shot along is already told as time taken out.
    const told = (!!next && next.by - d === grew) || pairs.some((x) => x.a.clip === a.clip && x.b.clip !== b.clip);
    if (Math.abs(grew) > 1 && !told && !long && b.clip.kind !== 'caption' && !(b.clip.kind === 'audio' && b.clip.linkId) && !(line.some((x) => x.b === b) && !next)) put('time', `${nameOf(b.clip, now)} ${sec(grew, s1)} ${grew > 0 ? 'longer' : 'shorter'}`, n, t);
    // Which opening is in use is told by its name, further down.
    for (const c of inside(a.clip, b.clip, now, b.clip.id === s1.openings?.clipId)) put(c.kind, c.text, n, t);
  }
  if (movedCues) put('words', movedCues === 1 ? 'One subtitle moved' : `${movedCues} subtitles moved`, firstCue![0], firstCue![1]);
  const mapBack = (f: number): number => Math.max(0, f - expected(f)), forward = (f: number): number => { let r = 0; for (const s of steps) if (s.at - s.by <= f) r = s.by; return Math.max(0, Math.min(s1.duration - 1, f + r)); };
  for (const { clip: c } of added) put(c.kind === 'caption' ? 'words' : 'transform' in c ? 'picture' : 'sound', `${nameOf(c, now)} added`, c.start, mapBack(c.start));
  for (const { clip: c } of removed) if (!(c.kind === 'audio' && c.linkId)) put(c.kind === 'caption' ? 'words' : 'transform' in c ? 'picture' : 'sound', `${nameOf(c, then)} removed`, forward(c.start), c.start);
  if (s0.duration !== s1.duration && s1.duration - s0.duration !== by) { const d = s1.duration - s0.duration - by; if (Math.abs(d) > 1) put('time', `Ending ${sec(d, s1)} ${d > 0 ? 'longer' : 'shorter'}`, s1.duration - 1, s0.duration - 1); }

  // ── tracks, buses and the timeline itself ──
  const old = new Map(s0.tracks.map((t) => [t.id, t]));
  for (const t of s1.tracks) {
    const o = old.get(t.id), at = t.clips[0]?.start ?? 0, was = o?.clips[0]?.start ?? 0;
    if (!o) continue;
    if (o.hidden !== t.hidden) put('picture', `“${t.name}” ${t.hidden ? 'hidden' : 'shown'}`, at, was);
    if (o.muted !== t.muted) put('sound', `“${t.name}” ${t.muted ? 'muted' : 'heard again'}`, at, was);
    if (o.solo !== t.solo) put('sound', `Solo on “${t.name}” ${t.solo ? 'on' : 'off'}`, at, was);
    if (!same([o.captionStyle, o.captionY, o.captionMaxWidth, o.burnIn], [t.captionStyle, t.captionY, t.captionMaxWidth, t.burnIn])) put('words', same(o.captionStyle, t.captionStyle) ? 'Subtitle position' : 'Subtitle style', at, was);
  }
  for (const b of s1.buses) { const o = s0.buses.find((x) => x.id === b.id); if (o && o.gain !== b.gain) put('sound', `${b.name} from ${decibels(o.gain)} to ${decibels(b.gain)}`, 0, 0); if (o && o.muted !== b.muted) put('sound', `${b.name} ${b.muted ? 'muted' : 'heard again'}`, 0, 0); if (o && !same([o.duck, o.fx], [b.duck, b.fx])) put('sound', `${b.name}: ducking or effects`, 0, 0); }
  if (s0.background !== s1.background) put('picture', 'Background colour', 0, 0);
  if (!same(s0.master, s1.master)) put('sound', 'Loudness target', 0, 0);
  if (s0.width !== s1.width || s0.height !== s1.height) put('picture', `Picture size ${s0.width} × ${s0.height} to ${s1.width} × ${s1.height}`, 0, 0);

  // ── openings, and other timelines inside this one ──
  const o0 = s0.openings, o1 = s1.openings, title = (o: typeof o0) => short(o?.variants.find((v) => v.id === o.active)?.label ?? 'nothing');
  if (o0 && o1 && o0.active !== o1.active) put('opening', `Opens with “${title(o1)}” instead of “${title(o0)}”`, 0, 0);
  for (const v of o1?.variants ?? []) if (!o0?.variants.some((x) => x.sequenceId === v.sequenceId) && v.id !== o1!.active) put('opening', `New opening “${short(v.label)}”`, 0, 0);
  if (depth < 3) for (const { a, b } of pairs) {
    if (a.clip.kind !== 'sequence' || b.clip.kind !== 'sequence' || a.clip.sequenceId !== b.clip.sequenceId || !now.sequences[b.clip.sequenceId]) continue;
    const { start, sourceIn, sequenceId } = b.clip, where = s1.openings?.clipId === b.clip.id ? 'Opening' : short(now.sequences[sequenceId].name);
    for (const d of differences(then, now, sequenceId, depth + 1)) put(d.kind, `${where}: ${d.text}`, d.now === null ? null : start + d.now - sourceIn, d.then === null ? null : a.clip.start + d.then - a.clip.sourceIn);
  }
  return out.sort((x, y) => (x.now ?? x.then ?? 0) - (y.now ?? y.then ?? 0));
}

/** The frame of `then` that shows what `now` shows at `f`: the same moment of the same shot. Null when that shot is not in it. */
export function sameMoment(then: Project, now: Project, seqId: string, f: number): number | null {
  const s0 = then.sequences[seqId], s1 = now.sequences[seqId];
  if (!s0 || !s1) return null;
  const under = spots(s1).filter((x) => f >= x.clip.start && f < clipEnd(x.clip) && x.clip.enabled);
  const lead = under.find((x) => x.clip.kind === 'video' || x.clip.kind === 'capture') ?? under.find((x) => isShot(x.clip)) ?? under.find((x) => x.clip.kind === 'audio') ?? under.find((x) => 'transform' in x.clip);
  if (!lead) return f < s0.duration ? f : null;
  const { pairs } = pairUp(s0, s1), hit = pairs.find((x) => x.b.clip === lead.clip);
  if (!hit) return null;
  const g = f - hit.by;
  return g >= hit.a.clip.start && g < clipEnd(hit.a.clip) ? g : null;
}
