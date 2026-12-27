/** What dragging does, depending on where it starts. Each drag previews live and ends as one undo step, or none. */
import { clipEnd, framesToSec, fpsNumber, snapPoints, sourceTimeAt, type Clip, type Sequence } from '@cut/core';
import { cancelPreview, finishPreview, preview, useEditor, useHead } from '../state.ts';
import { player } from '../engine/player.ts';
import { onClip } from '../commands.ts';
import { moveClips, onTimeline, pick, roll, slip, trim, withLinks } from '../logic/timeline.ts';
import { LANE_SCALE, type Hit, type Lane } from './layout.ts';

/** Shown beside the pointer. `guide` is a frame everything has snapped to. */
export interface Note { text: string; guide: number | null }
export interface Drag { cursor: string; move(frame: number, y: number, e: { altKey: boolean; shiftKey: boolean }): Note | null; end(): void; cancel(): void; box?: { f0: number; f1: number; y0: number; y1: number } }

const signed = (n: number): string => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;
const seconds = (s: Sequence, frames: number): string => `${framesToSec(frames, s.fps).toFixed(2)} s`;

/** Tolerance is measured on screen, so snapping feels the same at every zoom. */
export function snapTo(edges: number[], delta: number, points: number[]): { delta: number; guide: number | null } {
  const { snapping, scale } = useEditor.getState(), whole = Math.round(delta);
  if (!snapping) return { delta: whole, guide: null };
  let best = 8 / scale, out: { delta: number; guide: number | null } = { delta: whole, guide: null };
  for (const e of edges) for (const p of points) { const d = Math.abs(p - (e + delta)); if (d < best) { best = d; out = { delta: Math.round(p - e), guide: p }; } }
  return out;
}
export const pointsFor = (s: Sequence, ids: string[]): number[] => {
  const { range } = useEditor.getState();
  return [...snapPoints(s, ids, useHead.getState().frame), ...[range.in, range.out].filter((x) => x !== null)];
};
const refused = (): string | null => useEditor.getState().refused;

export function scrub(): Drag {
  const p = player(), was = p.rate;
  if (was) p.pause();
  return { cursor: 'default', move(f) { p.seek(Math.floor(f + 1e-6), { scrub: true }); return null; }, end() { p.seek(p.frame); if (was) void p.play(was); }, cancel() { p.seek(p.frame); } };
}
export function markRange(from: number, edge?: 'in' | 'out'): Drag {
  const { range, set } = useEditor.getState(), start = Math.max(0, Math.round(from));
  return {
    cursor: 'ew-resize',
    move(f) {
      const g = Math.max(0, Math.round(f));
      if (edge === 'in') set({ range: { in: Math.min(g, (range.out ?? Infinity) - 1), out: range.out } });
      else if (edge === 'out') set({ range: { in: range.in, out: Math.max(g, (range.in ?? 0) + 1) } });
      else if (g !== start) set({ range: { in: Math.min(g, start), out: Math.max(g, start) } });
      return null;
    }, end() { /* the range is not part of the project */ }, cancel() { set({ range }); },
  };
}
export function moveMarker(seq: Sequence, id: string): Drag {
  const from = seq.markers.find((m) => m.id === id)!.frame;
  let at = from;
  return {
    cursor: 'grabbing',
    move(f) { const s = snapTo([from], f - from, pointsFor(seq, []).filter((p) => p !== from)); at = Math.max(0, Math.min(seq.duration - 1, from + s.delta)); preview((p) => { p.sequences[seq.id].markers.find((m) => m.id === id)!.frame = at; }); return { text: signed(at - from), guide: s.guide }; },
    end() { if (at === from) { cancelPreview(); player().seek(from); } else finishPreview('Move marker'); }, cancel: cancelPreview,
  };
}

export function moveSelection(seq: Sequence, lanes: Lane[], hit: Extract<Hit, { zone: 'clip' }>, ids: string[], copy: boolean): Drag {
  const start = hit.frame, group = withLinks(seq, ids), skip = copy ? [] : group.map((g) => g.clip.id), edges = pick(seq, ids).flatMap((g) => [g.clip.start, clipEnd(g.clip)]), points = pointsFor(seq, skip);
  const alike = lanes.filter((l) => l.track.kind === hit.lane.track.kind), kind = hit.lane.track.kind;
  let made: string[] = ids;
  return {
    cursor: copy ? 'copy' : 'grabbing',
    move(f, y) {
      const s = snapTo(edges, f - start, points), over = alike.find((l) => y >= l.y && y < l.y + l.h) ?? (y < alike[0].y ? alike[0] : y > alike.at(-1)!.y ? alike.at(-1)! : hit.lane);
      const order = seq.tracks.filter((t) => t.kind === kind), shift = order.findIndex((t) => t.id === over.track.id) - order.findIndex((t) => t.id === hit.lane.track.id);
      const delta = Math.max(s.delta, -Math.min(...group.map((g) => g.clip.start)));
      preview(onTimeline(seq.id, (q) => { made = moveClips(q, ids, { delta, lanes: shift, laneKind: kind, copy }); }));
      return { text: refused() ?? `${signed(delta)} frames${copy ? ', copy' : ''}`, guide: s.guide };
    },
    end() { if (finishPreview(copy ? 'Duplicate clip' : ids.length > 1 ? 'Move clips' : 'Move clip') && copy) useEditor.getState().set({ selection: made }); }, cancel: cancelPreview,
  };
}

export function trimEdge(seq: Sequence, clip: Clip, edge: 'in' | 'out', from: number): Drag {
  const at = edge === 'in' ? clip.start : clipEnd(clip), group = withLinks(seq, [clip.id]), points = pointsFor(seq, group.map((g) => g.clip.id));
  return {
    cursor: 'ew-resize',
    move(f, _y, e) {
      const s = snapTo([at], f - from, points), { ripple } = useEditor.getState();
      preview(onTimeline(seq.id, (q, p) => trim(q, p, clip.id, edge, s.delta, { ripple, solo: e.altKey }), { ripple }));
      const now = useEditor.getState().draft?.sequences[seq.id].tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id) ?? clip, moved = now.duration - clip.duration;
      player().peek(edge === 'in' ? now.start : clipEnd(now) - 1);
      return { text: refused() ?? `${signed(moved)} frames, ${seconds(seq, now.duration)}${e.altKey && clip.linkId ? ', this side only' : ''}${ripple ? ', rippling' : ''}`, guide: s.guide };
    },
    end() { finishPreview(useEditor.getState().ripple ? 'Ripple trim' : 'Trim clip'); }, cancel: cancelPreview,
  };
}
/** Pulls a sound's fade out of its corner. The two fades of a clip never overlap. */
export function pullFade(seq: Sequence, clip: Extract<Clip, { fadeIn: number }>, side: 'fadeIn' | 'fadeOut', from: number): Drag {
  const was = clip[side], room = clip.duration - clip[side === 'fadeIn' ? 'fadeOut' : 'fadeIn'];
  let n = was;
  return {
    cursor: 'ew-resize',
    move(f) {
      n = Math.max(0, Math.min(room, Math.round(was + (side === 'fadeIn' ? f - from : from - f))));
      preview(onClip(clip.id, 'sound', (c) => { if (side in c) (c as typeof clip)[side] = n; }));
      return { text: refused() ?? `Fade ${side === 'fadeIn' ? 'in' : 'out'} ${n} frames, ${seconds(seq, n)}`, guide: null };
    },
    end() { if (n === was) cancelPreview(); else finishPreview(side === 'fadeIn' ? 'Change fade in' : 'Change fade out'); }, cancel: cancelPreview,
  };
}
export function rollCut(seq: Sequence, left: Clip, right: Clip, from: number): Drag {
  const at = right.start, points = pointsFor(seq, withLinks(seq, [left.id, right.id]).map((g) => g.clip.id));
  return {
    cursor: 'col-resize',
    move(f, _y, e) {
      const s = snapTo([at], f - from, points);
      preview(onTimeline(seq.id, (q, p) => roll(q, p, left.id, right.id, s.delta, e.altKey)));
      const now = useEditor.getState().draft?.sequences[seq.id].tracks.flatMap((t) => t.clips).find((c) => c.id === right.id)?.start ?? at;
      player().peek(now);
      return { text: refused() ?? `Edit point ${signed(now - at)} frames`, guide: s.guide };
    },
    end() { finishPreview('Roll edit'); }, cancel: cancelPreview,
  };
}
export function slipSource(seq: Sequence, clip: Clip, from: number): Drag {
  const speed = 'speed' in clip && typeof clip.speed === 'number' ? clip.speed : 1;
  return {
    cursor: 'ew-resize',
    move(f) {
      if (clip.kind !== 'video' && clip.kind !== 'audio') return { text: 'Only footage and sound can be slipped.', guide: null };
      const sec = (-(f - from) / fpsNumber(seq.fps)) * speed;
      preview(onTimeline(seq.id, (q, p) => slip(q, p, clip.id, sec)));
      const now = useEditor.getState().draft?.sequences[seq.id].tracks.flatMap((t) => t.clips).find((c) => c.id === clip.id) ?? clip;
      player().peek(clip.start + ('in' in clip && clip.in ? Math.min(clip.in.frames, clip.duration - 1) : 0));
      const a = sourceTimeAt(now as typeof clip, 0, seq.fps), b = sourceTimeAt(now as typeof clip, clip.duration, seq.fps);
      return { text: refused() ?? `Source ${a.toFixed(2)} to ${b.toFixed(2)} s`, guide: null };
    },
    end() { finishPreview('Slip clip'); }, cancel: cancelPreview,
  };
}
export function marquee(lanes: Lane[], f0: number, y0: number, add: boolean): Drag {
  const { set, selection } = useEditor.getState(), before = add ? selection : [];
  const d: Drag = {
    cursor: 'crosshair', box: { f0, f1: f0, y0, y1: y0 },
    move(f, y) {
      d.box = { f0, f1: f, y0, y1: y };
      const [a, b] = [Math.min(f0, f), Math.max(f0, f)], [t, u] = [Math.min(y0, y), Math.max(y0, y)];
      const hit = lanes.filter((l) => l.y < u && l.y + l.h > t && !l.track.locked).flatMap((l) => l.track.clips.filter((c) => c.start < b && clipEnd(c) > a).map((c) => c.id));
      set({ selection: [...new Set([...before, ...hit])] });
      return null;
    }, end() { d.box = undefined; }, cancel() { d.box = undefined; set({ selection: before }); },
  };

  return d;
}
export function resizeLane(seq: Sequence, trackId: string): { move(dy: number): void; end(): void } {
  const was = seq.tracks.find((t) => t.id === trackId)!.height;
  return { move(dy) { preview((p) => { p.sequences[seq.id].tracks.find((t) => t.id === trackId)!.height = Math.round(Math.max(34, Math.min(190, was + dy / LANE_SCALE))); }); }, end() { finishPreview('Resize track'); } };
}
