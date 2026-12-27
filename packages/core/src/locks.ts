/**
 * What a lock promises: nothing that is seen or heard in the locked part changes. The edit functions refuse to touch locked clips;
 * this compares the result instead, so it also catches a change that arrives some other way: inside a nested timeline, through a page
 * that was filmed again or a file that was exchanged, from a card laid on top, or from chat, insights and old browser tabs.
 */
import type { Clip, Lock, Project, Sequence, Track } from './schema.ts';
import { clipEnd } from './flatten.ts';
import { stableStringify } from './hash.ts';
import { clearRange, LockedError } from './ops.ts';
import { framesToSec } from './time.ts';

type Aspect = Lock['what'][number];
const FOREVER = Number.MAX_SAFE_INTEGER;
const isSound = (c: Clip): c is Extract<Clip, { kind: 'audio' | 'synth' }> => c.kind === 'audio' || c.kind === 'synth';
const pick = (c: Clip, keys: string[]) => Object.fromEntries(keys.map((k) => [k, (c as Record<string, unknown>)[k]]));

/** The part of a track inside [from, to), cut out with the same functions the editor uses. */
function slice(seq: Sequence, track: Track, from: number, to: number): Clip[] {
  const near = track.clips.filter((c) => c.start < to && clipEnd(c) > from).map((c) => ({ ...c, locked: false }));
  const t = JSON.parse(JSON.stringify({ ...track, locked: false, clips: near })) as Track, s: Sequence = { ...seq, locks: [], tracks: [t] };
  for (const c of t.clips) {
    const v = c as { in?: unknown; out?: unknown };
    if (c.start < from) delete v.in;
    if (clipEnd(c) > to) delete v.out;
    if (!isSound(c)) continue;
    // Only a fade that reaches into the range can be heard there.
    if (c.start + c.fadeIn <= from) c.fadeIn = 0;
    if (clipEnd(c) - c.fadeOut >= to) c.fadeOut = 0;
    // How long a generated sound is as a whole decides how it is arranged.
    if (c.kind === 'synth') c.params = { ...c.params, offset: Number(c.params.offset) || 0, length: Number(c.params.length) || framesToSec(c.duration, seq.fps) };
  }
  if (from > 0) clearRange(s, t, 0, from);
  clearRange(s, t, to, FOREVER);
  return t.clips;
}

type Exchanged = (kind: 'assets' | 'captures', id: string) => boolean;
/** Which recordings and shots show something else in `after` than they did in `before`. */
function exchanged(before: Project, after: Project): Exchanged {
  const known = new Map<string, boolean>();
  const film = (p: Project, id: string) => { const c = p.captures[id]; return stableStringify([c.viewport, c.frames, c.anchors, c.events, c.layers]); };
  const differs: Exchanged = (kind, id) => {
    const a = before[kind][id], b = after[kind][id];
    if (a === b || !a) return false;
    if (!b) return true;
    if (kind === 'captures') return film(before, id) !== film(after, id);
    const x = before.assets[id].file.hash, y = after.assets[id].file.hash;
    return !!x && !!y && x !== y;
  };
  return (kind, id) => {
    const key = `${kind}/${id}`;
    if (!known.has(key)) known.set(key, differs(kind, id));
    return known.get(key)!;
  };
}

interface View {
  p: Project; aspect: Aspect; exchanged: Exchanged;
  /** A person may mute, solo and hide things to check something, without unlocking first. Nothing automatic may. */
  strict: boolean;
}
/** What a range of a timeline shows and plays, as plain data. Null when there is nothing of that kind. Ids and names do not count. */
function shown(v: View, seqId: string, from: number, to: number, trackIds: string[] = [], depth = 0): unknown {
  const seq = v.p.sequences[seqId], end = Math.min(to, seq?.duration ?? 0), { aspect } = v, everything = aspect === 'all';
  if (!seq || end <= from || depth > 8) return null;
  const solo = seq.tracks.some((t) => t.kind === 'audio' && t.solo), buses = new Set<string>();

  const content = (c: Clip): unknown => {
    const inside = c.kind === 'sequence' ? shown(v, c.sequenceId, c.sourceIn, c.sourceIn + c.duration, [], depth + 1) : null;
    const at = { start: c.start - from, duration: c.duration }, nameless = { ...c, ...at, id: '', name: '', linkId: '', color: '', beat: '', evidenceId: '' };
    if (isSound(c) && (everything || (aspect === 'music' && c.bus === 'music'))) buses.add(c.bus);
    if (aspect === 'captions') return c.kind === 'caption' ? nameless : inside && { ...at, inside };
    if (aspect === 'music') return isSound(c) && c.bus === 'music' ? nameless : inside && { ...at, inside };
    if (aspect === 'framing') return 'transform' in c ? { ...pick(c, ['transform', 'box', 'fit', 'crop', 'view', 'camera']), ...at, inside } : null;
    if (aspect === 'trims') return { ...pick(c, ['kind', 'assetId', 'captureId', 'sourceIn', 'speed', 'timeMap', 'enabled']), ...at, inside };
    if (c.kind === 'sequence') return { ...nameless, sequenceId: '', inside };
    if (c.kind === 'scene3d') return { ...nameless, planes: c.planes.map((plane) => { const s = plane.source; return { ...plane, source: s.type === 'sequence' ? shown(v, s.sequenceId, 0, c.duration, [], depth + 1) : s, other: s.type === 'asset' ? v.exchanged('assets', s.assetId) : (s.type === 'capture' || s.type === 'layer') && v.exchanged('captures', s.captureId) }; }) };
    const other = ('assetId' in c && v.exchanged('assets', c.assetId)) || (c.kind === 'capture' && v.exchanged('captures', c.captureId)) || ('effects' in c && c.effects.some((e) => typeof e.params.assetId === 'string' && v.exchanged('assets', e.params.assetId)));
    return { ...nameless, other };
  };
  const style = (t: Track): unknown => {
    if (aspect === 'trims' || aspect === 'framing') return null;
    const off = v.strict && (t.kind === 'audio' ? t.muted || (solo && !t.solo) : t.hidden);
    return t.kind === 'caption' ? { off, look: t.captionStyle, y: t.captionY, wide: t.captionMaxWidth, burnIn: t.burnIn } : { off };
  };
  const tracks = seq.tracks.filter((t) => !trackIds.length || trackIds.includes(t.id)).flatMap((t) => {
    const clips = slice(seq, t, from, end).map(content).filter((x) => x !== null);
    return clips.length ? [{ style: style(t), clips }] : [];
  });
  if (!tracks.length) return null;
  const alone = seq.buses.some((b) => b.solo);
  const desk = seq.buses.filter((b) => buses.has(b.id)).map((b) => ({ id: b.id, gain: b.gain, fx: b.fx, duck: b.duck, off: v.strict && (b.muted || (alone && !b.solo)) }));
  return { tracks, desk, ...(everything && !trackIds.length && { size: [seq.width, seq.height, seq.fps], background: seq.background, master: depth ? null : seq.master }) };
}
/** Positions in a recording are sums of fractions, so two ways to the same frame may differ far behind the decimal point. */
const plain = (v: unknown): string => stableStringify(v).replace(/-?\d+\.\d{7,}(?:e[-+]?\d+)?/g, (n) => String(Math.round(Number(n) * 1e6) / 1e6));
const same = (a: unknown, b: unknown): boolean => plain(a) === plain(b);

/**
 * Throws `LockedError` when `after` changes something that is locked in `before` and still locked in `after`.
 * A person may unlock and edit in one step, or delete a whole cut; anything automatic (`strict`) may do neither, nor touch the lock itself.
 */
export function assertLocksKept(before: Project, after: Project, strict: boolean): void {
  if (before.sequences === after.sequences && before.captures === after.captures && before.assets === after.assets) return;
  const then = { p: before, strict, exchanged: () => false }, now = { p: after, strict, exchanged: exchanged(before, after) };
  for (const seq of Object.values(before.sequences)) {
    if (!seq.locks.length && !seq.tracks.some((t) => t.locked || t.clips.some((c) => c.locked))) continue;
    const next = after.sequences[seq.id];
    if (!next) { if (strict) throw new LockedError(`“${seq.name}”`); continue; }

    for (const lock of seq.locks) {
      const refuse = (): never => { throw new LockedError(lock.reason ? `This part (${lock.reason})` : 'This part of the timeline', lock.id); };
      const mine = next.locks.find((l) => l.id === lock.id);
      if (!mine || mine.to - mine.from !== lock.to - lock.from || !same([mine.trackIds, mine.what], [lock.trackIds, lock.what])) { if (strict) refuse(); continue; }
      const shift = mine.from - lock.from, others = strict ? otherOpenings(seq, lock) : [];
      for (const aspect of lock.what) {
        const a = shown({ ...then, aspect }, seq.id, lock.from, lock.to, lock.trackIds);
        // Subtitles, music and framing may move together with their lock when time is added before them. Trims stay where they are.
        if (shift && a !== null && (aspect === 'all' || aspect === 'trims')) refuse();
        if (!same(a, shown({ ...now, aspect }, seq.id, mine.from, mine.to, lock.trackIds))) refuse();
        for (const o of others) if (!same(shown({ ...then, aspect }, o.id, o.from, o.to), shown({ ...now, aspect }, o.id, o.from, o.to))) refuse();
      }
    }
    for (const t of seq.tracks) {
      const nt = next.tracks.find((x) => x.id === t.id);
      if (t.locked && !(nt && !nt.locked && !strict)) {
        if (!nt?.locked || !same(shown({ ...then, aspect: 'all' }, seq.id, 0, FOREVER, [t.id]), shown({ ...now, aspect: 'all' }, seq.id, 0, FOREVER, [t.id]))) throw new LockedError(`Track “${t.name}”`);
      }
      for (const c of t.clips) {
        if (!c.locked) continue;
        const nc = next.tracks.flatMap((x) => x.clips).find((x) => x.id === c.id);
        if (nc && !nc.locked && !strict) continue;
        if (!nc?.locked || !same(single(then, seq, c), single(now, next, nc))) throw new LockedError(`“${c.name || c.kind}”`);
      }
    }
  }
}
/** One clip by itself, wherever on the timeline it is. */
function single(v: Omit<View, 'aspect'>, seq: Sequence, c: Clip): unknown {
  const alone: Sequence = { ...seq, duration: clipEnd(c), buses: [], tracks: [{ ...seq.tracks[0], id: 'one', kind: 'visual', hidden: false, clips: [c] }] };
  return [c.start, shown({ ...v, aspect: 'all', p: { ...v.p, sequences: { ...v.p.sequences, [seq.id]: alone } } }, seq.id, 0, clipEnd(c), ['one'])];
}
/** The openings that are not switched on but take the place of a locked one, with the part of them that is locked. */
function otherOpenings(seq: Sequence, lock: Lock): { id: string; from: number; to: number }[] {
  const o = seq.openings, on = o && seq.tracks.find((t) => t.clips.some((c) => c.id === o.clipId)), clip = on?.clips.find((c) => c.id === o!.clipId);
  if (!o || !on || clip?.kind !== 'sequence' || (lock.trackIds.length && !lock.trackIds.includes(on.id))) return [];
  const from = Math.max(lock.from, clip.start), to = Math.min(lock.to, clipEnd(clip)), shift = clip.sourceIn - clip.start;
  return to > from ? o.variants.filter((x) => x.sequenceId !== clip.sequenceId).map((x) => ({ id: x.sequenceId, from: from + shift, to: to + shift })) : [];
}

/**
 * The same project with every lock also written on the timelines that are shown inside the locked part, so that edit functions, which
 * look at one timeline at a time, leave those alone too. For working out an edit; never save it.
 */
export function withInheritedLocks(p: Project): Project {
  const sequences = { ...p.sequences };
  const pass = (seq: Sequence, lock: Lock, depth: number): void => {
    if (depth > 8) return;
    const inner = otherOpenings(seq, lock);
    for (const t of seq.tracks) if (!lock.trackIds.length || lock.trackIds.includes(t.id)) for (const c of t.clips) {
      const from = Math.max(lock.from, c.start) - c.start, to = Math.min(lock.to, clipEnd(c)) - c.start;
      if (to <= from) continue;
      if (c.kind === 'sequence') inner.push({ id: c.sequenceId, from: from + c.sourceIn, to: to + c.sourceIn });
      if (c.kind === 'scene3d') for (const x of c.planes) if (x.source.type === 'sequence') inner.push({ id: x.source.sequenceId, from, to });
    }
    for (const { id, from, to } of inner) {
      const child = sequences[id];
      if (!child) continue;
      const own: Lock = { ...lock, id: `${lock.id}>${id}`, from, to, trackIds: [] };
      sequences[id] = { ...child, locks: [...child.locks, own] };
      pass(child, own, depth + 1);
    }
  };
  for (const s of Object.values(p.sequences)) for (const l of s.locks) pass(s, l, 0);
  return { ...p, sequences };
}
