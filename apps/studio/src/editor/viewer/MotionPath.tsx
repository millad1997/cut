/** The way a clip travels, drawn on the picture: one dot per frame, a stop per keyframe, and handles that bend it. */
import type { Project, Sequence, VisualClip } from '@cut/core';
import type { PointerEvent } from 'react';
import { onClip } from '../commands.ts';
import { player } from '../engine/player.ts';
import { bendPath, movePathKey, pathFrames, pathKeys, type Arm, type PathKey } from '../logic/curves.ts';
import { valueAt, type Animated } from '../logic/keys.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, finishPreview, preview, useEditor } from '../state.ts';
import { contextFor, isVisual, round } from './stage.ts';

/** Handles that are folded into their stop are drawn this far out, so there is something to take hold of. */
const STUB = 26;

export function MotionPath({ p, seq, c, k, blocked }: { p: Project; seq: Sequence; c: VisualClip; k: number; blocked: string | null }) {
  const key = useEditor((s) => s.key), frames = pathFrames(c);
  if (!frames) return null;
  const ctx = contextFor(p, seq, c), stops = pathKeys(c, ctx), mine = key?.clipId === c.id && (key.path === 'transform.x' || key.path === 'transform.y') ? stops.find((s) => Math.abs(s.f - key.f) < 0.5) : undefined;
  const from = Math.max(0, frames[0]), to = Math.min(c.duration, frames.at(-1)!), every = Math.max(1, Math.ceil((to - from) / 240)), dots: [number, number][] = [];
  for (let f = from; f <= to; f += every) dots.push([valueAt(c.transform.x, f, ctx, 0) * k, valueAt(c.transform.y, f, ctx, 0) * k]);
  if (!dots.length || dots.every((d) => Math.hypot(d[0] - dots[0][0], d[1] - dots[0][1]) < 1)) return null;
  const write = (v: { x: Animated; y: Animated }) => preview(onClip(c.id, 'framing', (d) => { if (isVisual(d)) { d.transform.x = v.x as typeof d.transform.x; d.transform.y = v.y as typeof d.transform.y; } }));
  const pick = (s: PathKey) => useEditor.getState().set({ key: { clipId: c.id, path: typeof c.transform.x === 'number' ? 'transform.y' : 'transform.x', f: s.f } });
  const pull = (e: PointerEvent<Element>, label: string, step: (x: number, y: number, alone: boolean) => void, click?: () => void) => {
    if (blocked) { e.stopPropagation(); return; }
    follow(e, { cursor: 'grabbing', move: (dx, dy, m) => step(dx / k, dy / k, m.altKey), end(moved, keep) { if (moved && keep) finishPreview(label); else { cancelPreview(); click?.(); } } });
  };
  const stop = (e: PointerEvent<Element>, s: PathKey) => { pick(s); pull(e, 'Move a stop of the path', (dx, dy) => write(movePathKey(c, s.f, [round(s.x + dx, 1), round(s.y + dy, 1)], ctx)), () => { player().pause(); player().seek(c.start + Math.min(c.duration - 1, s.f)); }); };
  /** Screen position of a handle, pulled out a little when it has no length of its own. */
  const armAt = (s: PathKey, arm: Arm): [number, number] | null => {
    const a = s[arm];
    if (!a) return null;
    const dx = (a[0] - s.x) * k, dy = (a[1] - s.y) * k;
    if (Math.hypot(dx, dy) >= 8) return [a[0] * k, a[1] * k];
    const next = stops[stops.indexOf(s) + (arm === 'out' ? 1 : -1)], ax = (next.x - s.x) * k, ay = (next.y - s.y) * k, l = Math.hypot(ax, ay) || 1;
    return [s.x * k + (ax / l) * Math.min(STUB, l / 2), s.y * k + (ay / l) * Math.min(STUB, l / 2)];
  };
  const bend = (e: PointerEvent<Element>, s: PathKey, arm: Arm, at: [number, number]) => pull(e, 'Bend the path', (dx, dy, alone) => write(bendPath(c, s.f, arm, [at[0] / k + dx, at[1] / k + dy], ctx, alone)));
  return (
    <svg className="motion-path" aria-label="Path of the selected clip">
      <path className="way" d={dots.map((d, i) => `${i ? 'L' : 'M'}${d[0].toFixed(1)} ${d[1].toFixed(1)}`).join('')} />
      {dots.map((d, i) => <circle key={i} className="step" cx={d[0]} cy={d[1]} r={1.5} />)}
      {mine && (['in', 'out'] as const).map((arm) => { const a = armAt(mine, arm); return a && <g key={arm} className="arm"><path d={`M${mine.x * k} ${mine.y * k}L${a[0]} ${a[1]}`} /><circle cx={a[0]} cy={a[1]} r={4.5} data-path-arm={`${mine.f}:${arm}`} onPointerDown={(e) => bend(e, mine, arm, a)}><title>Bend the path. Hold Alt to move only this side</title></circle></g>; })}
      {stops.map((s) => <rect key={s.f} className={s === mine ? 'knot on' : 'knot'} x={-4.5} y={-4.5} width={9} height={9} transform={`translate(${s.x * k} ${s.y * k}) rotate(45)`} data-path-key={s.f} onPointerDown={(e) => stop(e, s)}><title>Frame {s.f}</title></rect>)}
    </svg>
  );
}
