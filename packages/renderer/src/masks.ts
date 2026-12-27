import type { AnimContext, Mask, Rect } from '@cut/core';
import { drawBlurred, gaussian } from './blur.ts';
import { asImage, context } from './cache.ts';
import type { Layer } from './effects.ts';
import { roundRectPath, val } from './geometry.ts';
import { parsePath, tracePolys, type Poly } from './path.ts';
import type { Ctx2D, Env } from './types.ts';
import { warn } from './types.ts';

/** Adds the mask outline to the current path, in units where the clip box is w×h. */
export function maskPath(ctx: Ctx2D, env: Env, m: Mask, w: number, h: number, f: number, a: AnimContext): void {
  const r = m.rect ? val(env, m.rect, f, a, [0, 0, 1, 1] as Rect) : ([0, 0, 1, 1] as Rect);
  if (m.type === 'path') {
    const ps = env.cache.value<Poly[]>(`path|${m.path ?? ''}`, () => { try { return parsePath(m.path ?? '', 0.001); } catch (e) { warn(env, `A mask could not be used. ${(e as Error).message}`); return []; } });
    tracePolys(ctx, ps, r[2] * w, r[3] * h, r[0] * w, r[1] * h);
    return;
  }
  const x = r[0] * w, y = r[1] * h, rw = Math.max(0, r[2] * w), rh = Math.max(0, r[3] * h);
  if (m.type === 'ellipse') { ctx.moveTo(x + rw, y + rh / 2); ctx.ellipse(x + rw / 2, y + rh / 2, rw / 2, rh / 2, 0, 0, Math.PI * 2); }
  else roundRectPath(ctx, x, y, rw, rh, val(env, m.radius, f, a, 0));
}

/** Hard-edged masks can be a plain clip, which needs no extra surface. */
export const isHardMask = (env: Env, m: Mask, f: number, a: AnimContext): boolean => m.type !== 'clip' && val(env, m.feather, f, a, 0) <= 0.01;

export function clipToMask(ctx: Ctx2D, env: Env, m: Mask, w: number, h: number, f: number, a: AnimContext): void {
  ctx.beginPath();
  if (m.invert) ctx.rect(-1e5, -1e5, 2e5, 2e5);
  maskPath(ctx, env, m, w, h, f, a);
  ctx.clip(m.invert ? 'evenodd' : 'nonzero');
}

export function maskLayer(env: Env, l: Layer, m: Mask, f: number, a: AnimContext): void {
  const feather = val(env, m.feather, f, a, 0), s = env.cache.scratch(l.surface.width, l.surface.height), c = context(s);
  c.setTransform(l.k, 0, 0, l.k, (l.box[0] - l.rect[0]) * l.k, (l.box[1] - l.rect[1]) * l.k);
  c.fillStyle = '#fff';
  c.beginPath(); maskPath(c, env, m, l.box[2], l.box[3], f, a); c.fill();
  const t = context(l.surface);
  t.setTransform(1, 0, 0, 1, 0, 0);
  t.globalCompositeOperation = m.invert ? 'destination-out' : 'destination-in';
  if (feather > 0.01) {
    // `destination-in` clears everything outside what is drawn, so the soft edge is flattened to full size first.
    const b = gaussian(env.cache, s, (feather / 2) * l.k), flat = env.cache.scratch(s.width, s.height);
    drawBlurred(context(flat), b);
    t.drawImage(asImage(flat), 0, 0);
    env.cache.release(b.surface, flat);
  } else t.drawImage(asImage(s), 0, 0);
  t.globalCompositeOperation = 'source-over';
  env.cache.release(s);
}
