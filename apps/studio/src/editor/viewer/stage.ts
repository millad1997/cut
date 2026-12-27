/** Geometry between the picture on screen and the sequence, and edits made directly on the picture. */
import { clipEnd, fpsNumber, type AnimContext, type Clip, type Project, type Rect, type Sequence, type VisualClip } from '@cut/core';
import { clipBounds, type RenderHost } from '@cut/renderer';
import { valueAt } from '../logic/keys.ts';

export const isVisual = (c: Clip): c is VisualClip => 'transform' in c;
/** The same seed the renderer uses, so an expression with noise reads the same number here as on screen. */
export function contextFor(p: Project, s: Sequence, c: Clip): AnimContext {
  let seed = p.seed;
  for (let i = 0; i < c.id.length; i++) seed = (Math.imul(seed, 31) + c.id.charCodeAt(i)) | 0;
  return { fps: fpsNumber(s.fps), duration: c.duration, seed };
}
export interface Outline { rect: Rect; rotation: number; /** Anchor point in sequence pixels: what the clip scales and turns around. */ ax: number; ay: number }
/** Outline before rotation, so handles can turn with the clip. */
export function outlineOf(p: Project, s: Sequence, c: VisualClip, frame: number, host: RenderHost): Outline | null {
  if (frame < c.start || frame >= clipEnd(c)) return null;
  const f = frame - c.start, ctx = contextFor(p, s, c), rotation = valueAt(c.transform.rotation, f, ctx, 0);
  const flat = { ...c, transform: { ...c.transform, rotation: 0 } } as VisualClip;
  const q = rotation ? { ...p, sequences: { ...p.sequences, [s.id]: { ...s, tracks: s.tracks.map((t) => (t.clips.includes(c) ? { ...t, clips: t.clips.map((x) => (x === c ? flat : x)) } : t)) } } } : p;
  const rect = clipBounds(q, s.id, c.id, frame, host);
  return rect && { rect, rotation, ax: valueAt(c.transform.x, f, ctx, 0), ay: valueAt(c.transform.y, f, ctx, 0) };
}

/** The topmost clip a person would mean by clicking there. Full-frame backgrounds only count when nothing else is hit. */
export function clipAt(p: Project, s: Sequence, frame: number, x: number, y: number, host: RenderHost): string | null {
  let behind: string | null = null;
  for (const t of [...s.tracks].reverse()) {
    if (t.kind === 'audio' || t.hidden || t.locked) continue;
    for (const c of t.clips) {
      if (!c.enabled || frame < c.start || frame >= clipEnd(c) || c.kind === 'adjustment') continue;
      const r = clipBounds(p, s.id, c.id, frame, host);
      if (!r || x < r[0] || y < r[1] || x > r[0] + r[2] || y > r[1] + r[3]) continue;
      if (c.kind === 'texture' || c.kind === 'particles') { behind ??= c.id; continue; }
      return c.id;
    }
  }
  return behind;
}

/** Part of the source a picture clip shows when nothing was chosen: what `fit` leaves visible. */
export function visibleCrop(sourceAspect: number, box: readonly [number, number], fit: 'cover' | 'contain'): Rect {
  const b = box[0] / box[1];
  if (fit === 'contain' || Math.abs(sourceAspect - b) < 1e-4) return [0, 0, 1, 1];
  return sourceAspect > b ? [(1 - b / sourceAspect) / 2, 0, b / sourceAspect, 1] : [0, (1 - sourceAspect / b) / 2, 1, sourceAspect / b];
}
/** Trims a crop to the shape of the box, as the renderer does, so dragging moves the picture by exactly the pointer's distance. */
export function shapedCrop(crop: Rect, sourceAspect: number, box: readonly [number, number]): Rect {
  const [x, y, w, h] = crop, pic = (w * sourceAspect) / h, b = box[0] / box[1];
  if (pic > b) { const n = (h * b) / sourceAspect; return [x + (w - n) / 2, y, n, h]; }
  const n = (w * sourceAspect) / b;
  return [x, y + (h - n) / 2, w, n];
}
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const panCrop = (c: Rect, dx: number, dy: number): Rect => [clamp(c[0] - dx * c[2], 0, 1 - c[2]), clamp(c[1] - dy * c[3], 0, 1 - c[3]), c[2], c[3]];
/** `k` above 1 zooms in, around the middle of what is showing. */
export function zoomCrop(c: Rect, k: number): Rect {
  const s = clamp(1 / k, 0.05 / Math.min(c[2], c[3]), 1 / Math.max(c[2], c[3])), w = c[2] * s, h = c[3] * s;
  return [clamp(c[0] + (c[2] - w) / 2, 0, 1 - w), clamp(c[1] + (c[3] - h) / 2, 0, 1 - h), w, h];
}
export const round = (v: number, places = 0): number => { const k = 10 ** places; return Math.round(v * k) / k; };
