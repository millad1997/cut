/**
 * The studio's own edit functions refuse to touch locked material. This checks the result instead of the intent, so an
 * edit that reaches the server some other way (chat, insights, a regenerated cut, an old browser tab) is held to the same rule.
 */
import { clearRange, clipEnd, LockedError, stableStringify, type Clip, type Lock, type Project, type Sequence, type Track } from '@cut/core';

type Aspect = Lock['what'][number];
const isMusic = (c: Clip) => (c.kind === 'audio' || c.kind === 'synth') && c.bus === 'music';
const pick = (c: Clip, keys: string[]) => Object.fromEntries(keys.map((k) => [k, (c as Record<string, unknown>)[k]]));

/** What a clip shows or plays inside a range, with ids and names left out because they do not change the picture. */
function content(c: Clip, aspect: Aspect): unknown {
  if (aspect === 'captions') return c.kind === 'caption' ? { ...c, id: '', name: '', linkId: '', locked: false } : null;
  if (aspect === 'music') return isMusic(c) ? { ...c, id: '', name: '', linkId: '', locked: false } : null;
  if (aspect === 'framing') return 'transform' in c ? pick(c, ['start', 'duration', 'transform', 'box', 'fit', 'crop', 'view', 'camera']) : null;
  if (aspect === 'trims') return pick(c, ['kind', 'start', 'duration', 'assetId', 'captureId', 'sequenceId', 'sourceIn', 'speed', 'timeMap', 'enabled']);
  return { ...c, id: '', name: '', linkId: '', locked: false, color: '' };
}

/** The part of a track inside [from, to), cut out with the same functions the editor uses. */
function slice(seq: Sequence, track: Track, from: number, to: number): Clip[] {
  const s: Sequence = structuredClone({ ...seq, locks: [], tracks: [{ ...track, locked: false, clips: track.clips.map((c) => ({ ...c, locked: false })) }] });
  const t = s.tracks[0];
  for (const c of t.clips) if ('in' in c || 'out' in c) { const v = c as { in?: unknown; out?: unknown }; if (c.start < from) delete v.in; if (clipEnd(c) > to) delete v.out; }
  if (from > 0) clearRange(s, t, 0, from);
  clearRange(s, t, to, Number.MAX_SAFE_INTEGER);
  return t.clips;
}

function sameInRange(before: Sequence, after: Sequence, trackId: string, from: number, to: number, aspects: Aspect[]): boolean {
  const a = before.tracks.find((t) => t.id === trackId), b = after.tracks.find((t) => t.id === trackId);
  if (!a) return true;
  if (!b) return slice(before, a, from, to).length === 0;
  const x = slice(before, a, from, to), y = slice(after, b, from, to);
  return aspects.every((w) => {
    const list = (clips: Clip[]) => stableStringify(clips.map((c) => content(c, w)).filter(Boolean));
    return list(x) === list(y);
  });
}

/**
 * Throws `LockedError` when `after` changes something that is locked in `before` and still locked in `after`.
 * A person may unlock and edit in one step, or delete a whole cut; anything automatic (`strict`) may do neither.
 */
export function assertLocksKept(before: Project, after: Project, strict: boolean): void {
  for (const seq of Object.values(before.sequences)) {
    const next = after.sequences[seq.id];
    if (next === seq) continue;
    const guarded = seq.locks.length > 0 || seq.tracks.some((t) => t.locked || t.clips.some((c) => c.locked));
    if (!guarded) continue;
    if (!next) { if (strict) throw new LockedError(`“${seq.name}”`); continue; }

    for (const lock of seq.locks) {
      if (!next.locks.some((l) => l.id === lock.id)) { if (strict) throw new LockedError(lock.reason || 'This part of the timeline', lock.id); continue; }
      for (const t of seq.tracks) {
        if (lock.trackIds.length && !lock.trackIds.includes(t.id)) continue;
        if (!sameInRange(seq, next, t.id, lock.from, lock.to, lock.what)) throw new LockedError(lock.reason ? `This part (${lock.reason})` : 'This part of the timeline', lock.id);
      }
    }
    for (const t of seq.tracks) {
      const nt = next.tracks.find((x) => x.id === t.id);
      if (t.locked && (strict || nt?.locked !== false)) {
        if (!nt || stableStringify(nt.clips) !== stableStringify(t.clips)) throw new LockedError(`Track “${t.name}”`);
      }
      for (const c of t.clips) {
        if (!c.locked) continue;
        const nc = next.tracks.flatMap((x) => x.clips).find((x) => x.id === c.id);
        if (nc && !nc.locked && !strict) continue;
        if (!nc || stableStringify({ ...nc, locked: true }) !== stableStringify(c)) throw new LockedError(`“${c.name || c.kind}”`);
      }
    }
  }
}
