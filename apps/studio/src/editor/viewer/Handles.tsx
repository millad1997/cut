import { type Project, type Rect, type Sequence, type VisualClip } from '@cut/core';
import { useRef, useState, type PointerEvent } from 'react';
import { onClip } from '../commands.ts';
import { player } from '../engine/player.ts';
import { setValue, valueAt } from '../logic/keys.ts';
import { lockReason } from '../logic/timeline.ts';
import { cancelPreview, finishPreview, preview, selected, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { contextFor, isVisual, outlineOf, panCrop, round, shapedCrop, visibleCrop, zoomCrop } from './stage.ts';

type Start = { x: number; y: number };
/** Follows a pointer from press to release, ending in one undo step. */
function follow(e: PointerEvent<Element>, label: string, step: (dx: number, dy: number, e: globalThis.PointerEvent, at: Start) => void, done?: () => void): void {
  e.preventDefault(); e.stopPropagation();
  const el = e.currentTarget as HTMLElement, from = { x: e.clientX, y: e.clientY };
  let moved = false;
  el.setPointerCapture(e.pointerId);
  const move = (m: globalThis.PointerEvent) => { if (!moved && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 3) return; moved = true; step(m.clientX - from.x, m.clientY - from.y, m, { x: m.clientX, y: m.clientY }); };
  const end = (keep: boolean) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); removeEventListener('keydown', key, true); if (moved && keep) finishPreview(label); else cancelPreview(); done?.(); };
  const up = () => end(true), key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false); } };
  el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); addEventListener('keydown', key, true);
}

/** Outline and handles of the selected clip. `k` is screen pixels per sequence pixel. */
export function Handles({ k }: { k: number }) {
  const p = useEdited(), seq = useSequence(), ids = useEditor((s) => s.selection), crop = useEditor((s) => s.crop), frame = useHead((s) => s.settled), playing = useHead((s) => s.rate !== 0);
  const [one] = selected(seq, ids);
  if (!p || !seq || ids.length > 4 || !one || playing) return null;
  // A selected picture usually brings its linked sound along; the picture is what can be handled here.
  const g = selected(seq, ids).find((x) => isVisual(x.clip)) ?? one;
  if (!isVisual(g.clip) || g.track.hidden || !g.clip.enabled) return null;
  const c = g.clip, blocked = lockReason(seq, g.track, c, 'framing');
  if (crop && (c.kind === 'video' || c.kind === 'image' || c.kind === 'capture')) return <Reframe p={p} seq={seq} c={c} k={k} frame={frame} blocked={blocked} />;
  if (c.kind === 'adjustment') return null;
  return <Move p={p} seq={seq} c={c} k={k} frame={frame} blocked={blocked} />;
}

function Move({ p, seq, c, k, frame, blocked }: { p: Project; seq: Sequence; c: VisualClip; k: number; frame: number; blocked: string | null }) {
  const [guides, setGuides] = useState<{ x: boolean; y: boolean }>({ x: false, y: false }), ref = useRef<HTMLDivElement>(null);
  const o = outlineOf(p, seq, c, frame, player().host);
  if (!o) return null;
  const f = frame - c.start, ctx = contextFor(p, seq, c), [x, y, w, h] = o.rect, box = { left: x * k, top: y * k, width: w * k, height: h * k };
  const now = { x: o.ax, y: o.ay, scale: valueAt(c.transform.scale, f, ctx, 1), rotation: o.rotation };
  const write = (v: Partial<typeof now>) => preview(onClip(c.id, 'framing', (d) => { if (!isVisual(d)) return; for (const [name, n] of Object.entries(v)) (d.transform as Record<string, unknown>)[name] = setValue((d.transform as Record<string, unknown>)[name], f, n); }));

  const move = (e: PointerEvent<Element>) => follow(e, 'Move on the picture', (dx, dy, m) => {
    let nx = now.x + dx / k, ny = now.y + dy / k;
    if (m.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) ny = now.y; else nx = now.x; }
    // Centring is the one alignment people reach for constantly.
    const cx = x + w / 2 + nx - now.x, cy = y + h / 2 + ny - now.y, sx = Math.abs(cx - seq.width / 2) * k < 6 && useEditor.getState().snapping, sy = Math.abs(cy - seq.height / 2) * k < 6 && useEditor.getState().snapping;
    if (sx) nx += seq.width / 2 - cx;
    if (sy) ny += seq.height / 2 - cy;
    setGuides({ x: sx, y: sy });
    write({ x: round(nx, 1), y: round(ny, 1) });
  }, () => setGuides({ x: false, y: false }));
  const centre = () => { const r = ref.current!.parentElement!.getBoundingClientRect(); return { x: r.left + o.ax * k, y: r.top + o.ay * k }; };
  const scale = (e: PointerEvent<Element>) => { const a = centre(), d0 = Math.max(8, Math.hypot(e.clientX - a.x, e.clientY - a.y)); follow(e, 'Scale on the picture', (_x, _y, _m, q) => write({ scale: round(Math.max(0.02, (now.scale * Math.hypot(q.x - a.x, q.y - a.y)) / d0), 3) })); };
  const turn = (e: PointerEvent<Element>) => { const a = centre(), t0 = Math.atan2(e.clientY - a.y, e.clientX - a.x); follow(e, 'Rotate on the picture', (_x, _y, m, q) => { let r = now.rotation + ((Math.atan2(q.y - a.y, q.x - a.x) - t0) * 180) / Math.PI; r = ((r + 540) % 360) - 180; if (m.shiftKey || Math.abs(r) < 1.5) r = Math.round(r / 15) * 15; write({ rotation: round(r, 1) }); }); };

  return (
    <>
      {guides.x && <i className="guide-line v" />}{guides.y && <i className="guide-line h" />}
      <div ref={ref} className={blocked ? 'handles is-blocked' : 'handles'} title={blocked ?? undefined} style={{ ...box, transform: `rotate(${o.rotation}deg)`, transformOrigin: `${(o.ax - x) * k}px ${(o.ay - y) * k}px` }} onPointerDown={blocked ? undefined : move}>
        {!blocked && <>{(['nw', 'ne', 'sw', 'se'] as const).map((n) => <i key={n} className={`handle ${n}`} data-handle={n} onPointerDown={scale} />)}<i className="handle turn" data-handle="turn" onPointerDown={turn} /></>}
      </div>
    </>
  );
}

/** Drag to choose what part of the source shows; pull a corner to go closer. The result is visible all along. */
function Reframe({ p, seq, c, k, frame, blocked }: { p: Project; seq: Sequence; c: Extract<VisualClip, { kind: 'video' | 'image' | 'capture' }>; k: number; frame: number; blocked: string | null }) {
  const o = outlineOf(p, seq, c, frame, player().host);
  if (!o) return null;
  const f = frame - c.start, ctx = contextFor(p, seq, c), size = valueAt(c.transform.scale, f, ctx, 1) * k, [x, y, w, h] = o.rect;
  const box: Rect = c.kind === 'capture' ? [o.ax - c.transform.anchor[0] * c.box[0] * (size / k), o.ay - c.transform.anchor[1] * c.box[1] * (size / k), c.box[0] * (size / k), c.box[1] * (size / k)] : [x, y, w, h];
  let pan: (dx: number, dy: number) => void, zoom: (z: number) => void;
  if (c.kind === 'capture') {
    const cap = p.captures[c.captureId], v = valueAt(c.view, f, ctx, [(cap?.viewport.width ?? 390) / 2, (cap?.viewport.height ?? 800) / 2, cap?.viewport.width ?? 390]) as [number, number, number], unit = v[2] / (c.box[0] * size);
    const write = (n: [number, number, number]) => preview(onClip(c.id, 'framing', (d) => { if (d.kind === 'capture') d.view = setValue(d.view, f, n.map((q) => round(q, 1))) as typeof d.view; }));
    pan = (dx, dy) => write([v[0] - dx * unit, v[1] - dy * unit, v[2]]);
    zoom = (z) => write([v[0], v[1], Math.max(24, Math.min((cap?.viewport.width ?? 1280) * 1.6, v[2] / z))]);
  } else {
    const a = p.assets[c.assetId], s = a?.video ?? a?.image, aspect = s ? s.width / s.height : 1;
    const crop = c.crop ? shapedCrop(valueAt(c.crop, f, ctx, [0, 0, 1, 1]) as Rect, aspect, c.box) : visibleCrop(aspect, c.box, 'cover');
    const write = (n: Rect) => preview(onClip(c.id, 'framing', (d) => { if (d.kind === 'video' || d.kind === 'image') d.crop = setValue(d.crop ?? n, f, n.map((q) => round(q, 4))) as typeof d.crop; }));
    pan = (dx, dy) => write(panCrop(crop, dx / (c.box[0] * size), dy / (c.box[1] * size)));
    zoom = (z) => write(zoomCrop(crop, z));
  }
  const corner = (e: PointerEvent<Element>) => {
    const r = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, d0 = Math.max(10, Math.hypot(e.clientX - cx, e.clientY - cy));
    follow(e, 'Zoom the framing', (_x, _y, _m, q) => zoom(Math.hypot(q.x - cx, q.y - cy) / d0));
  };
  return (
    <div className={blocked ? 'reframe is-blocked' : 'reframe'} title={blocked ?? undefined} style={{ left: box[0] * k, top: box[1] * k, width: box[2] * k, height: box[3] * k, transform: `rotate(${o.rotation}deg)` }} onPointerDown={blocked ? undefined : (e) => follow(e, 'Reframe', (dx, dy) => pan(dx, dy))}>
      <i className="third v1" /><i className="third v2" /><i className="third h1" /><i className="third h2" />
      {!blocked && (['nw', 'ne', 'sw', 'se'] as const).map((n) => <i key={n} className={`handle ${n}`} data-handle={n} onPointerDown={corner} />)}
    </div>
  );
}
