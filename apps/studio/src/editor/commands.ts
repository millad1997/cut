/** Everything a button or key can do to the open timeline. */
import {
  clipEnd, newId, rippleDelete, snapPoints,
  type Clip, type EffectGraph, type Lock, type Project, type Sequence, type Track,
} from '@cut/core';
import { useProject } from '../state/project.ts';
import { toast } from '../state/ui.ts';
import { player } from './engine/player.ts';
import { keysOf, getPath, setPath } from './logic/keys.ts';
import { assertFree, duplicate, moveClips, onTimeline, place, remove, split, withLinks, type ChangeOf } from './logic/timeline.ts';
import { moveKeys, removeKeys } from './logic/curves.ts';
import { disconnect, removeNode } from './logic/graph.ts';
import { commit, currentSequence, keyFrames, leadOf, selected, under, useEditor, useHead } from './state.ts';

const ed = () => useEditor.getState();
const seqId = () => ed().seqId;
export const change = (label: string, recipe: (s: Sequence, p: Project) => void, o: { ripple?: boolean } = {}): boolean => commit(label, onTimeline(seqId(), recipe, o));

/** Draft recipe that changes one clip after checking the locks that apply to that kind of change. */
export const onClip = (id: string, what: ChangeOf, recipe: (c: Clip, t: Track, s: Sequence) => void): ((p: Project) => void) => onTimeline(seqId(), (s) => {
  const [g] = selected(s, [id]);
  if (!g) throw new Error('That clip is no longer on the timeline.');
  assertFree(s, g.track, g.clip, what);
  recipe(g.clip, g.track, s);
});
export const onClips = (ids: string[], what: ChangeOf, recipe: (c: Clip, t: Track, s: Sequence) => void): ((p: Project) => void) => onTimeline(seqId(), (s) => {
  for (const g of selected(s, ids)) { assertFree(s, g.track, g.clip, what); recipe(g.clip, g.track, s); }
});

export const clipName = (c: Clip, p?: Project | null): string => {
  if (c.kind === 'text') return c.text.replace(/\s+/g, ' ').trim() || 'Empty text';
  if (c.kind === 'caption') return c.text || 'Empty subtitle';
  if (c.name) return c.name;
  if ('assetId' in c) return p?.assets[c.assetId]?.name ?? 'Missing file';
  if (c.kind === 'capture') return p?.captures[c.captureId]?.name ?? 'Missing page';
  if (c.kind === 'sequence') return p?.sequences[c.sequenceId]?.name ?? 'Missing timeline';
  if (c.kind === 'synth') return c.generator.replace('-', ' ');
  return { shape: 'Shape', texture: 'Background', particles: 'Particles', scene3d: '3D scene', adjustment: 'Adjustment' }[c.kind as string] ?? c.kind;
};

// ───────────── selection ─────────────

export function select(ids: string[], o: { add?: boolean } = {}): void {
  const cur = ed().selection;
  ed().set({ selection: o.add ? (ids.every((i) => cur.includes(i)) ? cur.filter((i) => !ids.includes(i)) : [...new Set([...cur, ...ids])]) : ids, key: null, crop: false, pipette: null });
}
export const selectAll = (): void => { const s = currentSequence(); if (s) select(s.tracks.filter((t) => !t.locked).flatMap((t) => t.clips.map((c) => c.id))); };

// ───────────── cutting ─────────────

export function splitAtPlayhead(everywhere = false): void {
  const s = currentSequence(), f = useHead.getState().frame;
  if (!s) return;
  const here = under(s, f).filter((g) => g.clip.start < f), chosen = here.filter((g) => ed().selection.includes(g.clip.id));
  // With nothing chosen, a cut goes through what is seen and heard, but not through beds, backgrounds or subtitles.
  const targets = everywhere ? here.filter((g) => !g.track.locked) : chosen.length ? chosen : here.filter((g) => !g.track.locked && (g.clip.kind === 'video' || g.clip.kind === 'capture'));
  if (!targets.length) { toast(here.length ? 'Select the clip to split, or hold Shift to split every track.' : 'There is nothing under the playhead to split.', 'info'); return; }
  let made: string[] = [];
  if (change(targets.length > 1 ? 'Split clips' : 'Split clip', (q) => { made = split(q, targets.map((g) => g.clip.id), f); }) && made.length) select([made[0]]);
}
export function deleteSelection(ripple = ed().ripple): void {
  const { key, selection, dock, node } = ed();
  if (dock === 'nodes' && node) { removePicked(); return; }
  if (key) { deleteKey(); return; }
  // The clip itself is out of sight here, and nobody deletes a whole shot by reaching for a keyframe.
  if (dock !== 'cut') { toast(dock === 'nodes' ? 'Pick a node or a connection to delete it.' : 'Pick a keyframe to delete it.', 'info'); return; }
  if (!selection.length) return;
  if (change(ripple ? 'Delete and close the gap' : selection.length > 1 ? 'Delete clips' : 'Delete clip', (s) => remove(s, selection, ripple), { ripple })) select([]);
}
/** Trims the clips under the playhead up to it, on the side asked for. */
export function trimToPlayhead(edge: 'in' | 'out'): void {
  const s = currentSequence(), f = useHead.getState().frame;
  if (!s) return;
  const g = under(s, f).filter((x) => !x.track.locked), pickd = g.find((x) => ed().selection.includes(x.clip.id)) ?? g.findLast((x) => x.clip.kind === 'video' || x.clip.kind === 'capture');
  if (!pickd) return;
  const { clip } = pickd, [a, b] = edge === 'in' ? [clip.start, f] : [f + 1, clipEnd(clip)];
  if (b <= a) return;
  if (ed().ripple) { if (change('Trim to playhead', (q) => rippleDelete(q, a, b), { ripple: true }) && edge === 'in') player().seek(a); return; }
  change('Trim to playhead', (q) => { const made = split(q, [clip.id], edge === 'in' ? f : f + 1); remove(q, edge === 'in' ? [clip.id] : made.slice(0, 1), false); });
}
export function closeGap(trackId: string, frame: number): void {
  const t = currentSequence()?.tracks.find((x) => x.id === trackId);
  if (!t) return;
  const from = Math.max(0, ...t.clips.filter((c) => clipEnd(c) <= frame).map(clipEnd)), to = Math.min(Infinity, ...t.clips.filter((c) => c.start > frame).map((c) => c.start));
  if (Number.isFinite(to)) change('Close gap', (s) => rippleDelete(s, from, to), { ripple: true });
}
export function deleteRange(): void {
  const { range } = ed();
  if (range.in === null || range.out === null) { toast('Mark a range with I and O first.', 'info'); return; }
  const from = range.in, to = range.out;
  if (change('Delete range', (s) => rippleDelete(s, from, to), { ripple: true })) { ed().set({ range: { in: null, out: null } }); player().seek(from); }
}

// ───────────── clipboard ─────────────

let clipboard: { seq: string; from: number; items: { trackId: string; kind: Track['kind']; clip: Clip }[] } | null = null;
export function copySelection(): boolean {
  const s = currentSequence();
  if (!s || !ed().selection.length) return false;
  const group = withLinks(s, ed().selection).filter((g) => g.clip.id !== s.openings?.clipId);
  if (!group.length) return false;
  clipboard = { seq: s.id, from: Math.min(...group.map((g) => g.clip.start)), items: group.map((g) => ({ trackId: g.track.id, kind: g.track.kind, clip: JSON.parse(JSON.stringify(g.clip)) as Clip })) };
  return true;
}
export function cutSelection(): void { if (copySelection()) deleteSelection(); }
export function paste(): void {
  const s = currentSequence(), board = clipboard, at = useHead.getState().frame;
  if (!s || !board) { toast('Copy a clip first.', 'info'); return; }
  const clips = duplicate(board.items.map((i) => i.clip));
  clips.forEach((c) => { c.start += at - board.from; });
  if (change(clips.length > 1 ? 'Paste clips' : 'Paste clip', (q) => place(q, clips.map((clip, i) => {
    const t = q.tracks.find((x) => x.id === board.items[i].trackId) ?? q.tracks.find((x) => x.kind === board.items[i].kind);
    if (!t) throw new Error(`This timeline has no ${board.items[i].kind} track. Add one first.`);
    return { trackId: t.id, clip };
  }), ed().ripple ? 'ripple' : 'overwrite'), { ripple: ed().ripple })) select(clips.map((c) => c.id));
}

// ───────────── moving about ─────────────

export function jumpToEdit(dir: 1 | -1): void {
  const s = currentSequence(), f = useHead.getState().frame;
  if (!s) return;
  const points = snapPoints(s), to = dir > 0 ? points.find((p) => p > f) : points.findLast((p) => p < f);
  if (to !== undefined) { player().pause(); player().seek(to); }
}
export function nudge(frames: number): void {
  const { key, selection } = ed();
  if (key) { moveSelectedKey(frames); return; }
  if (!selection.length) return;
  change('Nudge', (s) => { moveClips(s, selection, { delta: frames }); });
}
export function setIn(): void { const f = useHead.getState().frame, { range } = ed(); ed().set({ range: { in: f, out: range.out !== null && range.out <= f ? null : range.out } }); }
export function setOut(): void { const f = useHead.getState().frame + 1, { range } = ed(); ed().set({ range: { out: f, in: range.in !== null && range.in >= f ? null : range.in } }); }
export function rangeFromSelection(): void {
  const g = selected(currentSequence(), ed().selection);
  if (g.length) ed().set({ range: { in: Math.min(...g.map((x) => x.clip.start)), out: Math.max(...g.map((x) => clipEnd(x.clip))) } });
}

// ───────────── markers and locks ─────────────

export function addMarker(): void { const frame = useHead.getState().frame; change('Add marker', (s) => { s.markers.push({ id: newId('mrk'), frame, label: '', kind: 'note' }); }); }
export function editMarker(id: string, label: string | null): void { change(label === null ? 'Delete marker' : 'Name marker', (s) => { const i = s.markers.findIndex((m) => m.id === id); if (i < 0) return; if (label === null) s.markers.splice(i, 1); else s.markers[i].label = label; }); }

/** The stretch a new lock would cover: the marked range, or the selected clips. */
export function lockTarget(): { from: number; to: number; trackIds: string[]; label: string } | null {
  const s = currentSequence(), { range, selection } = ed();
  if (!s) return null;
  if (range.in !== null && range.out !== null) return { from: range.in, to: range.out, trackIds: [], label: 'the marked range, on every track' };
  const g = selected(s, selection);
  if (!g.length) return null;
  const tracks = [...new Set(g.map((x) => x.track))];
  return { from: Math.min(...g.map((x) => x.clip.start)), to: Math.max(...g.map((x) => clipEnd(x.clip))), trackIds: tracks.map((t) => t.id), label: `the selection on ${tracks.length === 1 ? `“${tracks[0].name}”` : `${tracks.length} tracks`}` };
}
export function addLock(target: { from: number; to: number; trackIds: string[] }, what: Lock['what'], reason: string): boolean {
  return change('Add lock', (s) => { s.locks.push({ id: newId('lck'), from: target.from, to: target.to, trackIds: target.trackIds, what, reason }); });
}
export const removeLock = (id: string): boolean => change('Remove lock', (s) => { s.locks = s.locks.filter((l) => l.id !== id); });
export function toggleClipLock(ids: string[]): void {
  const g = selected(currentSequence(), ids), on = !g.every((x) => x.clip.locked);
  change(on ? 'Lock clip' : 'Unlock clip', (s) => { for (const x of selected(s, ids)) x.clip.locked = on; });
}
export const setTrack = (id: string, label: string, set: Partial<Track>): boolean => change(label, (s) => { const t = s.tracks.find((x) => x.id === id); if (t) Object.assign(t, set); });

// ───────────── keys ─────────────

export function deleteKey(): void {
  const { key } = ed();
  if (!key) return;
  const frames = keyFrames(key);
  if (commit(frames.length > 1 ? 'Delete keyframes' : 'Delete keyframe', onClip(key.clipId, guards(key.path), (c) => setPath(c, key.path, removeKeys(getPath(c, key.path), frames))))) ed().set({ key: null });
}
export function moveSelectedKey(by: number): void {
  const { key } = ed();
  if (!key) return;
  const frames = keyFrames(key), d = Math.max(by, -Math.min(...frames));
  if (d && commit(frames.length > 1 ? 'Move keyframes' : 'Move keyframe', onClip(key.clipId, guards(key.path), (c) => setPath(c, key.path, moveKeys(getPath(c, key.path), frames, d))))) ed().set({ key: { ...key, f: key.f + d, more: key.more?.map((x) => x + d) } });
}
/** Which locks guard an animated value. */
export const guards = (path: string): ChangeOf => (path === 'gain' || path === 'pan' ? 'sound' : /^(effects|graph|mask|radius|params|trim)\b/.test(path) ? 'style' : 'framing');
/** Every animated value on a clip, with a path to reach it. */
export function animatedPaths(c: Clip): { path: string; frames: number[] }[] {
  const out: { path: string; frames: number[] }[] = [];
  const visit = (v: unknown, path: string, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 6) return;
    const k = keysOf(v);
    if (k && k.every((x) => typeof x.f === 'number')) { out.push({ path, frames: k.map((x) => x.f) }); return; }
    for (const [name, x] of Object.entries(v)) if (name !== 'words' && name !== 'timeMap' && name !== 'spans') visit(x, path ? `${path}.${name}` : name, depth + 1);
  };
  visit(c, '', 0);
  return out;
}

// ───────────── nodes ─────────────

export const changeGraph = (id: string, fn: (g: EffectGraph) => void): ((p: Project) => void) => onClip(id, 'style', (c) => { if ('graph' in c && c.graph) fn(c.graph); });
/** Deletes the picked node or connection. Used by the button and by the Delete key. */
export function removePicked(): boolean {
  const { node, selection } = useEditor.getState(), seq = currentSequence(), clip = node && seq ? leadOf(seq, selection)?.clip : null;
  if (!node || !clip) return false;
  const m = /^edge:(.+):([^:]+)$/.exec(node), ok = commit(m ? 'Disconnect nodes' : 'Delete node', changeGraph(clip.id, (g) => { if (m) disconnect(g, m[1], m[2]); else removeNode(g, node); }));
  if (ok) useEditor.setState({ node: null });
  return ok;
}


export const undo = (): void => { void useProject.getState().undo(); };
export const redo = (): void => { void useProject.getState().redo(); };

export const setEnabled = (ids: string[], on: boolean): boolean => change(on ? 'Switch clip on' : 'Switch clip off', (s) => { for (const g of selected(s, ids)) { assertFree(s, g.track, g.clip, 'timing'); g.clip.enabled = on; } });
export const setLinked = (ids: string[], on: boolean): boolean => change(on ? 'Link clips' : 'Unlink clips', (s) => {
  const link = on ? newId('link') : undefined;
  for (const g of withLinks(s, ids)) { assertFree(s, g.track, g.clip, 'timing'); if (link) g.clip.linkId = link; else delete g.clip.linkId; }
});
