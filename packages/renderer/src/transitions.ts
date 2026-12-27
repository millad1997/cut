/**
 * Transitions belong to clips. A clip can arrive (`in`) or leave (`out`) on its own; when two clips on a track overlap,
 * the pair is choreographed together: the arriving clip's `in` decides, or the leaving clip's `out` when there is none.
 */
import { clipEnd, ease, type Clip, type Ease, type Track, type Transition, type Vec2, type VisualClip } from '@cut/core';
import { drawBlurred, directionalBlur, gaussian, zoomBlur } from './blur.ts';
import { asImage, context } from './cache.ts';
import { clamp, mix } from './geometry.ts';
import type { Ctx2D, Env, Surface } from './types.ts';

export interface Phase { t: Transition; side: 'in' | 'out'; /** 0..1, never exactly 0 or 1 while running. */ p: number; /** The other clip of the pair is on screen too. */ paired: boolean }

export const isVisual = (c: Clip): c is VisualClip => c.kind !== 'audio' && c.kind !== 'synth' && c.kind !== 'caption';
/** Clips that fill their box, so another picture placed over them hides them completely. */
export const isSolid = (c: VisualClip): boolean => c.kind === 'video' || c.kind === 'image' || c.kind === 'capture' || c.kind === 'sequence' || c.kind === 'texture' || c.kind === 'adjustment';

export function phasesAt(track: Track, clip: VisualClip, frame: number): Phase[] {
  const out: Phase[] = [], end = clipEnd(clip), f = frame - clip.start;
  const others = track.clips.filter((c): c is VisualClip => c.id !== clip.id && c.enabled && isVisual(c));
  const prev = others.find((c) => c.start < clip.start && clipEnd(c) > clip.start);
  const next = others.find((c) => c.start > clip.start && c.start < end);
  const enter = clip.in ?? (prev?.out ? { ...prev.out, frames: clipEnd(prev) - clip.start } : undefined);
  if (enter && f < enter.frames) out.push({ t: enter, side: 'in', p: clamp((f + 1) / (enter.frames + 1), 0, 1), paired: Boolean(prev && frame < clipEnd(prev)) });
  if (next && (next.in || clip.out)) {
    const t = next.in ?? { ...clip.out!, frames: end - next.start };
    if (frame >= next.start) out.push({ t, side: 'out', p: clamp((frame - next.start + 1) / (t.frames + 1), 0, 1), paired: true });
  } else if (clip.out && frame >= end - clip.out.frames) out.push({ t: clip.out, side: 'out', p: clamp((frame - (end - clip.out.frames) + 1) / (clip.out.frames + 1), 0, 1), paired: false });
  return out;
}

export interface Effectuation {
  opacity: number; dx: number; dy: number; scale: number;
  /** Extra blur radius in sequence px, straight smear and zoom smear. */
  blur: number; smear: { length: number; angle: number } | null; zoomSmear: number;
  overlay: { color: string; alpha: number } | null;
  /** Visible part of the frame, 0..1 along `dir`. */
  wipe: { dir: 'left' | 'right' | 'up' | 'down'; from: number; to: number; edge?: string } | null;
  /** Fill the area a moving full-frame picture leaves behind with its mirror image instead of a black gap. */
  mirror: boolean;
}
export const NEUTRAL: Effectuation = { opacity: 1, dx: 0, dy: 0, scale: 1, blur: 0, smear: null, zoomSmear: 0, overlay: null, wipe: null, mirror: false };

const IN_OUT: Ease = { bezier: [0.65, 0, 0.35, 1] }, SNAP: Ease = { bezier: [0.76, 0, 0.18, 1] }, LAND: Ease = { bezier: [0.16, 1, 0.3, 1] }, LEAVE: Ease = { bezier: [0.7, 0, 0.84, 0] }, GLIDE: Ease = { bezier: [0.55, 0, 0.1, 1] };
const DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], in: [-1, 0], out: [1, 0] } as const;

/** What a transition does to one clip at this moment, for a w×h frame. */
export function effectuate(ph: Phase, w: number, h: number, solid: boolean): Effectuation {
  const { t, side, p, paired } = ph, r: Effectuation = { ...NEUTRAL }, inn = side === 'in', unit = Math.min(w, h) / 1080;
  const e = (single: Ease, both: Ease = SNAP) => ease(t.ease ?? (paired ? both : single), p, t.frames / 30);
  const [ux, uy] = DIRS[t.dir ?? 'left'], span = ux ? w : h;
  switch (t.type) {
    case 'dissolve': { const v = e('inOut', 'inOut'); r.opacity = inn ? v : paired && solid ? 1 : 1 - v; break; }
    case 'dip': {
      const v = e('linear', 'linear'), color = t.color ?? '#000000';
      if (paired) { r.opacity = inn && v < 0.5 ? 0 : 1; r.overlay = { color, alpha: inn ? clamp(2 - 2 * v, 0, 1) : clamp(2 * v, 0, 1) }; }
      else r.overlay = { color, alpha: inn ? 1 - v : v };
      break;
    }
    case 'whip': {
      const v = e(inn ? LAND : LEAVE, SNAP);
      const q = Math.min(1, p + 0.02), speed = Math.abs(ease(t.ease ?? (paired ? SNAP : inn ? LAND : LEAVE), q, t.frames / 30) - v) / 0.02;
      // Alone, a clip travels a little over half the frame: the neighbour's matching half completes the move across the cut.
      const travel = paired ? 1 : 0.62, off = (inn ? -(1 - v) : v) * travel * span;
      r.dx = ux * off; r.dy = uy * off; r.mirror = !(inn && paired);
      r.smear = { length: clamp((speed * travel * span) / t.frames, 0, span * 0.45), angle: ux ? 0 : Math.PI / 2 };
      break;
    }
    case 'zoom': {
      const toward = t.dir === 'out' ? -1 : 1, v = e(inn ? LAND : LEAVE, SNAP);
      const amount = inn ? 1 - v : v;
      r.scale = inn ? (toward > 0 ? mix(1, 0.72, amount) : mix(1, 1.45, amount)) : toward > 0 ? mix(1, 1.6, amount) : mix(1, 0.72, amount);
      r.mirror = true;
      r.zoomSmear = 0.16 * Math.sin(Math.PI * clamp(amount, 0, 1));
      r.opacity = inn && paired ? clamp((v - 0.35) / 0.3, 0, 1) : inn && !solid ? clamp(p * 3, 0, 1) : !inn && !solid ? 1 - v : 1;
      break;
    }
    case 'slide': {
      const v = e(inn ? LAND : LEAVE, GLIDE);
      if (inn) { r.dx = -ux * span * (1 - v); r.dy = -uy * span * (1 - v); }
      else if (paired) { r.dx = ux * span * 0.32 * v; r.dy = uy * span * 0.32 * v; r.overlay = { color: '#000000', alpha: 0.35 * v }; }
      else { r.dx = ux * span * v; r.dy = uy * span * v; }
      break;
    }
    case 'wipe': {
      const v = e(IN_OUT, IN_OUT), dir = t.dir === 'right' || t.dir === 'up' || t.dir === 'down' || t.dir === 'left' ? t.dir : 'right';
      if (inn) r.wipe = { dir, from: 0, to: v, edge: t.color }; else if (!paired) r.wipe = { dir, from: v, to: 1, edge: t.color };
      break;
    }
    case 'blur': {
      const v = e('outCubic', 'inOut'), amount = inn ? 1 - v : v;
      r.blur = 70 * unit * amount;
      r.opacity = inn ? clamp(v * 1.6, 0, 1) : paired && solid ? 1 : clamp((1 - v) * 1.6, 0, 1);
      r.scale = 1 + 0.04 * amount;
      break;
    }
    case 'flash': {
      const v = e('linear', 'linear'), color = t.color ?? '#ffffff';
      if (paired) { r.opacity = inn && v < 0.5 ? 0 : 1; r.overlay = { color, alpha: inn ? clamp(2 - 2 * v, 0, 1) ** 1.6 : clamp(2 * v, 0, 1) ** 2.4 }; }
      else r.overlay = { color, alpha: inn ? (1 - v) ** 1.6 : v ** 2.4 };
      break;
    }
    case 'match': {
      // One continuous push through the cut: the first shot is still growing when the second takes over the same growth.
      const v = p, push = 0.07;
      if (paired) { r.mirror = true; r.scale = inn ? 1 - push * (1 - v) : 1 + push * v; r.opacity = inn ? clamp((v - 0.42) / 0.16, 0, 1) : 1; }
      else r.scale = inn ? 1 + push * (1 - ease('outCubic', v)) : 1 + push * ease('inCubic', v);
      break;
    }
  }
  return r;
}

export function combine(list: Effectuation[]): Effectuation {
  return list.reduce((a, b) => ({
    opacity: a.opacity * b.opacity, dx: a.dx + b.dx, dy: a.dy + b.dy, scale: a.scale * b.scale, blur: Math.max(a.blur, b.blur),
    smear: b.smear ?? a.smear, zoomSmear: Math.max(a.zoomSmear, b.zoomSmear), overlay: b.overlay ?? a.overlay, wipe: b.wipe ?? a.wipe, mirror: a.mirror || b.mirror,
  }), NEUTRAL);
}
/** Whether the clip has to be drawn on its own surface first. */
export const needsSurface = (x: Effectuation): boolean => x.mirror || x.blur > 0.3 || Boolean(x.smear && x.smear.length > 1) || x.zoomSmear > 0.002 || Boolean(x.overlay && x.overlay.alpha > 0.002);

/**
 * Puts a clip that was drawn on a full-frame surface onto the picture. `centre` is the middle of its sequence in device
 * pixels; `fills` means the clip covers the whole canvas.
 */
export function compositeTransition(ctx: Ctx2D, env: Env, s: Surface, x: Effectuation, k: number, centre: Vec2, fills: boolean): void {
  const w = s.width, h = s.height;
  if (x.overlay && x.overlay.alpha > 0.002) {
    const c = context(s);
    c.save(); c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-atop'; c.globalAlpha = x.overlay.alpha; c.fillStyle = x.overlay.color; c.fillRect(0, 0, w, h); c.restore();
  }
  if (x.zoomSmear > 0.002) zoomBlur(env.cache, s, x.zoomSmear);
  let blurred: ReturnType<typeof gaussian> | null = null;
  if (x.blur > 0.3) blurred = gaussian(env.cache, s, (x.blur / 2) * k, fills ? 'clamp' : 'transparent');
  const dx = x.dx * k, dy = x.dy * k;
  const paint = (c: Ctx2D, ox: number, oy: number, xs: number[], ys: number[]) => {
    c.save();
    c.setTransform(1, 0, 0, 1, ox, oy);
    c.translate(centre[0] + dx, centre[1] + dy); c.scale(x.scale, x.scale); c.translate(-centre[0], -centre[1]);
    for (const iy of ys) for (const ix of xs) {
      c.save();
      // Odd tiles are flipped so edges meet themselves.
      c.translate(ix * w + (ix & 1 ? w : 0), iy * h + (iy & 1 ? h : 0)); c.scale(ix & 1 ? -1 : 1, iy & 1 ? -1 : 1);
      if (blurred) drawBlurred(c, blurred); else c.drawImage(asImage(s), 0, 0);
      c.restore();
    }
    c.restore();
  };
  const smeared = x.smear && x.smear.length > 1 ? x.smear : null;
  // Which neighbours of the picture are mirror images: all when it may mirror; otherwise only the side it comes from,
  // so the clip it is pushing out stays visible.
  const around = (d: number): number[] => (!fills ? [0] : x.scale < 1 && x.mirror ? [-1, 0, 1] : !smeared ? (x.mirror && d ? (d > 0 ? [-1, 0] : [0, 1]) : [0]) : x.mirror ? [-1, 0, 1] : d > 0 ? [0, 1] : [-1, 0]);
  if (smeared) {
    const across = smeared.angle === 0, pad = Math.ceil((smeared.length * k) / 2) + 2, px = across ? pad : 0, py = across ? 0 : pad;
    const m = env.cache.scratch(w + px * 2, h + py * 2);
    paint(context(m), px, py, across ? around(dx) : [0], across ? [0] : around(dy));
    directionalBlur(env.cache, m, smeared.length * k, smeared.angle);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(asImage(m), -px, -py); ctx.restore();
    env.cache.release(m);
  } else paint(ctx, 0, 0, dx || x.scale < 1 ? around(dx) : [0], dy || x.scale < 1 ? around(dy) : [0]);
  if (blurred) env.cache.release(blurred.surface);
}
