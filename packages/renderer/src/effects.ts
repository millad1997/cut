/**
 * Effects work on a layer: the clip drawn on its own, in its own box, before its transform. Lengths are in sequence
 * pixels of the untransformed clip, so a look does not change with preview size.
 */
import { noise1, type AnimContext, type Effect, type EffectGraph, type Rect } from '@cut/core';
import type { z } from 'zod';
import type { EffectType as EffectTypeSchema } from '@cut/core';
import { directionalBlur, drawBlurred, extendEdges, gaussian } from './blur.ts';
import { asImage, context } from './cache.ts';
import { rectShadow } from './device.ts';
import { fade, parseColour } from './colour.ts';
import { clamp, mul, rotation, roundRectPath, scaling, translate, union, val, type Mat } from './geometry.ts';
import { cubeFromPicture, gradePixels, lutPixels, LUT_PRESETS } from './grade.ts';
import { fetchPicture } from './media.ts';
import { drawGrain } from './textures.ts';
import type { Ctx2D, Env, Surface } from './types.ts';
import { warn } from './types.ts';

export type EffectType = z.infer<typeof EffectTypeSchema>;
/** Numeric parameters have a range. Text ones are a colour, an image asset id, or one of `options`; their min/max/step are 0. */
export interface EffectParam { key: string; label: string; min: number; max: number; step: number; default: number | string; options?: string[] }

const n = (key: string, label: string, min: number, max: number, step: number, def: number): EffectParam => ({ key, label, min, max, step, default: def });
const t = (key: string, label: string, def: string, options?: string[]): EffectParam => ({ key, label, min: 0, max: 0, step: 0, default: def, ...(options ? { options } : {}) });

export const EFFECT_PARAMS: Record<EffectType, EffectParam[]> = {
  blur: [n('radius', 'Radius', 0, 200, 1, 12)],
  color: [
    n('exposure', 'Exposure', -3, 3, 0.05, 0), n('contrast', 'Contrast', -1, 1, 0.01, 0), n('highlights', 'Highlights', -1, 1, 0.01, 0), n('shadows', 'Shadows', -1, 1, 0.01, 0),
    n('temperature', 'Temperature', -1, 1, 0.01, 0), n('tint', 'Green–magenta', -1, 1, 0.01, 0), n('saturation', 'Saturation', 0, 2, 0.01, 1), n('vibrance', 'Vibrance', -1, 1, 0.01, 0), n('hue', 'Hue', -180, 180, 1, 0),
    n('lift', 'Lift', -0.5, 0.5, 0.01, 0), n('gamma', 'Gamma', 0.3, 3, 0.01, 1), n('gain', 'Gain', 0, 2, 0.01, 1),
  ],
  lut: [t('preset', 'Look', 'film', ['none', ...Object.keys(LUT_PRESETS)]), t('assetId', 'LUT image', ''), n('amount', 'Amount', 0, 1, 0.01, 1)],
  vignette: [n('amount', 'Amount', 0, 1, 0.01, 0.4), n('size', 'Size', 0, 1, 0.01, 0.55), n('softness', 'Softness', 0.05, 1, 0.01, 0.7), t('color', 'Colour', '#000000')],
  grain: [n('amount', 'Amount', 0, 1, 0.01, 0.2), n('size', 'Grain size', 0.5, 6, 0.1, 1.4), n('fps', 'Changes per second', 0, 30, 1, 24)],
  glow: [n('radius', 'Radius', 1, 200, 1, 36), n('amount', 'Amount', 0, 2, 0.01, 0.6), n('threshold', 'Only brighter than', 0, 1, 0.01, 0.55)],
  sharpen: [n('amount', 'Amount', 0, 2, 0.01, 0.5), n('radius', 'Radius', 0.5, 5, 0.1, 1.2)],
  chromatic: [n('amount', 'Distance', 0, 60, 0.5, 5), n('angle', 'Angle', 0, 360, 1, 0)],
  pixelate: [n('size', 'Block size', 2, 200, 1, 18)],
  shake: [n('amount', 'Distance', 0, 120, 1, 10), n('speed', 'Shakes per second', 0.5, 30, 0.5, 7), n('rotation', 'Rotation', 0, 10, 0.1, 0.5), n('cover', 'Zoom to hide edges', 0, 1, 1, 1)],
  'motion-blur': [n('shutter', 'Shutter angle', 0, 720, 10, 180), n('samples', 'Samples', 2, 16, 1, 8), n('length', 'Fixed smear', 0, 400, 1, 0), n('angle', 'Smear angle', 0, 360, 1, 0)],
  'drop-shadow': [n('blur', 'Blur', 0, 200, 1, 48), n('x', 'Across', -200, 200, 1, 0), n('y', 'Down', -200, 200, 1, 18), n('opacity', 'Opacity', 0, 1, 0.01, 0.4), t('color', 'Colour', '#000000')],
  rounded: [n('radius', 'Radius', 0, 540, 1, 36)],
  outline: [n('width', 'Width', 0, 60, 0.5, 6), t('color', 'Colour', '#ffffff')],
  halftone: [n('size', 'Dot spacing', 4, 60, 1, 12), n('angle', 'Angle', 0, 90, 1, 30), n('amount', 'Amount', 0, 1, 0.01, 1), t('color', 'Ink', '#111111'), t('paper', 'Paper', '#f4f1ea')],
  scanlines: [n('size', 'Line spacing', 2, 40, 1, 6), n('amount', 'Amount', 0, 1, 0.01, 0.3), n('roll', 'Roll per second', -400, 400, 1, 0)],
  displace: [n('amount', 'Distance', 0, 200, 1, 18), n('scale', 'Wave size', 20, 1200, 5, 260), n('speed', 'Movement', 0, 10, 0.1, 1)],
  tint: [t('color', 'Light colour', '#ffd9a8'), t('dark', 'Dark colour', '#161427'), n('amount', 'Amount', 0, 1, 0.01, 0.7)],
  invert: [n('amount', 'Amount', 0, 1, 0.01, 1)],
  letterbox: [n('ratio', 'Picture shape (width ÷ height)', 0.4, 3, 0.01, 2.39), n('amount', 'Closed', 0, 1, 0.01, 1), t('color', 'Colour', '#000000')],
};

export interface Layer {
  surface: Surface;
  /** Area covered, in the clip's own units. */
  rect: Rect;
  /** Device pixels per unit. */
  k: number;
  /** The clip's box in the same units. */
  box: Rect;
  /** Filled edge to edge (video, image, page). Blurs then keep solid edges instead of fading them. */
  solid: boolean;
}

/** Points a layer's context at clip units. */
export function layerContext(l: Layer): Ctx2D {
  const c = context(l.surface);
  c.setTransform(l.k, 0, 0, l.k, -l.rect[0] * l.k, -l.rect[1] * l.k);
  c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  return c;
}
function pixelContext(l: Layer): Ctx2D { const c = context(l.surface); c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; return c; }
export function emptyLayer(env: Env, like: Omit<Layer, 'surface'>): Layer { return { ...like, surface: env.cache.scratch(Math.round(like.rect[2] * like.k), Math.round(like.rect[3] * like.k)) }; }
/** Offset of layer `b` inside layer `a`, in pixels. They differ once an effect has made one of them larger. */
const offset = (a: Layer, b: Layer): [number, number] => [Math.round((b.rect[0] - a.rect[0]) * a.k), Math.round((b.rect[1] - a.rect[1]) * a.k)];
export function copyLayer(env: Env, l: Layer): Layer { const c = { ...l, surface: env.cache.scratch(l.surface.width, l.surface.height) }; context(c.surface).drawImage(asImage(l.surface), 0, 0); return c; }

type Params = Effect['params'];
export interface Reader { num(key: string): number; str(key: string): string }
export function readParams(env: Env, type: EffectType, params: Params, f: number, a: AnimContext): Reader {
  const table = EFFECT_PARAMS[type];
  const def = (key: string) => { const d = table.find((p) => p.key === key); if (!d) throw new Error(`Effect ${type} has no parameter ${key}`); return d; };
  return {
    num(key) { const d = def(key), v = params[key]; if (typeof v === 'boolean') return v ? d.max : d.min; if (typeof v === 'string' || Array.isArray(v)) return Number(d.default); return clamp(val(env, v, f, a, Number(d.default)), d.min, d.max); },
    str(key) { const v = params[key]; return typeof v === 'string' && v ? v : String(def(key).default); },
  };
}

/** How far an effect can paint outside the pixels it is given. */
function reach(type: EffectType, p: Reader): number {
  switch (type) {
    case 'blur': return p.num('radius') * 1.6;
    case 'drop-shadow': return p.num('blur') * 1.6 + Math.max(Math.abs(p.num('x')), Math.abs(p.num('y')));
    case 'glow': return p.num('radius') * 1.8;
    case 'outline': return p.num('width') + 2;
    case 'chromatic': return p.num('amount');
    case 'displace': return p.num('amount');
    case 'motion-blur': return p.num('length');
    default: return 0;
  }
}
type Active = { type: EffectType; params: Params };
/** These add something around the picture. Every other effect keeps a full-bleed picture inside its own box. */
const OUTSIDE = new Set<EffectType>(['drop-shadow', 'outline']);
/** Gives a layer more room on every side without touching what is drawn. */
function grow(env: Env, l: Layer, by: number): void {
  const n = Math.ceil(by * l.k), s = env.cache.scratch(l.surface.width + n * 2, l.surface.height + n * 2);
  context(s).drawImage(asImage(l.surface), n, n);
  env.cache.release(l.surface);
  l.surface = s; l.rect = [l.rect[0] - n / l.k, l.rect[1] - n / l.k, s.width / l.k, s.height / l.k]; l.solid = false;
}
export function effectMargin(env: Env, list: Active[], f: number, a: AnimContext): number { return list.reduce((m, e) => m + reach(e.type, readParams(env, e.type, e.params, f, a)), 0); }

/** Camera shake as a matrix in clip units, so it costs nothing and stays sharp. */
export function shakeMatrix(p: Reader, box: Rect, sec: number, seed: number): Mat {
  const d = p.num('amount'), sp = p.num('speed'), r = p.num('rotation'), cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
  const w = (ch: number) => 0.75 * noise1(sec * sp, seed + ch) + 0.25 * noise1(sec * sp * 2.3, seed + ch + 50);
  const zoom = p.num('cover') >= 0.5 ? 1 + 2 * Math.max(d / box[2], d / box[3]) + (Math.sin((r * Math.PI) / 180) * Math.max(box[2] / box[3], box[3] / box[2])) : 1;
  return mul(translate(cx + w(1) * d, cy + w(2) * d), mul(rotation(w(3) * r), mul(scaling(zoom), translate(-cx, -cy))));
}

/** Colours a layer's silhouette. */
function silhouette(env: Env, l: Layer, color: string): Surface {
  const s = env.cache.scratch(l.surface.width, l.surface.height), c = context(s);
  c.drawImage(asImage(l.surface), 0, 0);
  c.globalCompositeOperation = 'source-in'; c.fillStyle = color; c.fillRect(0, 0, s.width, s.height);
  c.globalCompositeOperation = 'source-over';
  return s;
}

function pixels(l: Layer, fn: (d: Uint8ClampedArray, w: number, h: number) => void): void {
  const c = pixelContext(l), w = l.surface.width, h = l.surface.height, img = c.getImageData(0, 0, w, h);
  fn(img.data, w, h);
  c.putImageData(img, 0, 0);
}

export function applyEffect(env: Env, l: Layer, e: Active, f: number, a: AnimContext): void {
  const p = readParams(env, e.type, e.params, f, a), sec = f / env.fps, seed = env.p.seed + (a.seed ?? 0);
  // The outline of a full-bleed picture is simply its box, so its shadow and border need no silhouette.
  const boxy = l.solid;
  if (boxy && OUTSIDE.has(e.type)) grow(env, l, reach(e.type, p));
  const { surface, k, box } = l, W = surface.width, H = surface.height;
  switch (e.type) {
    case 'blur': {
      const sigma = (p.num('radius') / 2) * k;
      if (sigma < 0.2) return;
      const b = gaussian(env.cache, surface, sigma, l.solid ? 'clamp' : 'transparent'), c = pixelContext(l);
      c.clearRect(0, 0, W, H); drawBlurred(c, b); env.cache.release(b.surface);
      return;
    }
    case 'color': {
      const g = Object.fromEntries(EFFECT_PARAMS.color.map((q) => [q.key, p.num(q.key)])) as Record<string, number>;
      if (EFFECT_PARAMS.color.every((q) => g[q.key] === q.default)) return;
      pixels(l, (d) => gradePixels(d, g));
      return;
    }
    case 'lut': {
      const amount = p.num('amount'), id = typeof e.params.assetId === 'string' ? e.params.assetId : '';
      if (amount <= 0) return;
      if (id) {
        const pic = fetchPicture(env, { type: 'image', assetId: id });
        if (!pic) return;
        const cube = env.cache.value(`cube|${pic.stable}`, () => cubeFromPicture(env, pic));
        if (!cube) { warn(env, 'The LUT image is not in a layout CUT can read. Use a square HALD image or a strip that is N×N wide and N high.'); return; }
        pixels(l, (d) => lutPixels(d, cube, amount));
        return;
      }
      const name = p.str('preset');
      if (name === 'none') return;
      const preset = LUT_PRESETS[name];
      if (!preset) { warn(env, `There is no colour look called “${name}”.`); return; }
      pixels(l, (d) => gradePixels(d, preset, amount));
      return;
    }
    case 'vignette': {
      const c = layerContext(l), cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2, r = Math.hypot(box[2], box[3]) / 2;
      const inner = p.num('size') * 0.9, outer = Math.min(1.25, inner + p.num('softness') * 0.9);
      const col = p.str('color'), g = c.createRadialGradient(0, 0, r * inner, 0, 0, r * outer);
      // Squared falloff: a straight ramp shows a visible ring where it begins.
      for (let i = 0; i <= 8; i++) g.addColorStop(i / 8, fade(col, p.num('amount') * (i / 8) ** 2));
      c.globalCompositeOperation = 'source-atop'; c.fillStyle = g;
      c.translate(cx, cy);
      const s = 1 / Math.SQRT2; c.scale((box[2] / r) * s, (box[3] / r) * s);
      c.fillRect(-r * 1.5, -r * 1.5, r * 3, r * 3);
      return;
    }
    case 'grain': {
      const c = layerContext(l), rate = p.num('fps');
      c.globalCompositeOperation = 'source-atop'; c.translate(box[0], box[1]);
      drawGrain(c, env, box[2], box[3], p.num('amount') * 0.45, p.num('size'), seed * 17 + (rate > 0 ? Math.floor(sec * rate) : 0));
      return;
    }
    case 'glow': {
      const amount = p.num('amount'), th = p.num('threshold') * 255, sigma = (p.num('radius') / 2) * k;
      if (amount <= 0) return;
      const q = Math.min(1, Math.max(0.125, 2 / Math.max(2, sigma)));
      const s = env.cache.scratch(Math.ceil(W * q), Math.ceil(H * q)), sc = context(s);
      sc.imageSmoothingQuality = 'medium'; sc.drawImage(asImage(surface), 0, 0, W * q, H * q);
      const img = sc.getImageData(0, 0, s.width, s.height), d = img.data;
      for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2], g = th >= 255 ? 0 : clamp((y - th) / Math.max(24, (255 - th) * 0.6), 0, 1); d[i + 3] *= g; }
      sc.putImageData(img, 0, 0);
      const b = gaussian(env.cache, s, sigma * q, l.solid ? 'clamp' : 'transparent'), c = pixelContext(l);
      c.globalCompositeOperation = l.solid ? 'screen' : 'lighter';
      c.scale(1 / q, 1 / q);
      for (let left = amount; left > 0.001; left -= 1) { c.globalAlpha = Math.min(1, left); drawBlurred(c, b); }
      env.cache.release(s, b.surface); pixelContext(l);
      return;
    }
    case 'sharpen': {
      const amount = p.num('amount');
      if (amount <= 0) return;
      const b = gaussian(env.cache, surface, Math.max(0.5, p.num('radius') * k), 'clamp'), s = env.cache.scratch(W, H);
      drawBlurred(context(s), b);
      const soft = context(s).getImageData(0, 0, W, H).data;
      env.cache.release(b.surface, s);
      pixels(l, (d) => { for (let i = 0; i < d.length; i += 4) { d[i] += (d[i] - soft[i]) * amount; d[i + 1] += (d[i + 1] - soft[i + 1]) * amount; d[i + 2] += (d[i + 2] - soft[i + 2]) * amount; } });
      return;
    }
    case 'chromatic': {
      const r = (p.num('angle') * Math.PI) / 180, d0 = p.num('amount') * k, dx = Math.round(Math.cos(r) * d0), dy = Math.round(Math.sin(r) * d0);
      if (dx || dy) pixels(l, (d, w, h) => splitChannels(d, w, h, dx, dy, l.solid));
      return;
    }
    case 'pixelate': {
      const size = Math.max(1, p.num('size') * k), cw = Math.max(1, Math.round(W / size)), ch = Math.max(1, Math.round(H / size));
      if (size < 1.5) return;
      const s = env.cache.scratch(cw, ch), sc = context(s), c = pixelContext(l);
      sc.imageSmoothingQuality = 'medium'; sc.drawImage(asImage(surface), 0, 0, cw, ch);
      if (l.solid) { const img = sc.getImageData(0, 0, cw, ch); for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; sc.putImageData(img, 0, 0); }
      c.clearRect(0, 0, W, H); c.imageSmoothingEnabled = false; c.drawImage(asImage(s), 0, 0, W, H); c.imageSmoothingEnabled = true;
      env.cache.release(s);
      return;
    }
    case 'shake': {
      const s = copyLayer(env, l), c = layerContext(l), m = shakeMatrix(p, box, sec, seed);
      c.clearRect(...l.rect); c.transform(...m); c.drawImage(asImage(s.surface), l.rect[0], l.rect[1], W / k, H / k);
      env.cache.release(s.surface);
      return;
    }
    // Blur from the clip's own movement is made in render.ts by sampling between frames; this is the fixed smear.
    case 'motion-blur': {
      const len = p.num('length') * k, ang = (p.num('angle') * Math.PI) / 180;
      if (!l.solid) { directionalBlur(env.cache, surface, len, ang); return; }
      // Smear a copy with extended edges, so the frame does not fade towards its border.
      const pad = Math.ceil(len / 2) + 2, big = env.cache.scratch(W + pad * 2, H + pad * 2);
      extendEdges(context(big), surface, pad); directionalBlur(env.cache, big, len, ang);
      const c = pixelContext(l); c.clearRect(0, 0, W, H); c.drawImage(asImage(big), -pad, -pad); env.cache.release(big);
      return;
    }
    case 'drop-shadow': {
      if (boxy) {
        const c = layerContext(l);
        c.globalCompositeOperation = 'destination-over';
        rectShadow(c, env, box, 0, { blur: Math.max(1, p.num('blur')), x: p.num('x'), y: p.num('y'), alpha: p.num('opacity'), color: p.str('color') });
        return;
      }
      const s = silhouette(env, l, p.str('color')), b = gaussian(env.cache, s, Math.max(0.3, (p.num('blur') / 2) * k)), c = pixelContext(l);
      c.globalCompositeOperation = 'destination-over'; c.globalAlpha = p.num('opacity');
      c.translate(p.num('x') * k, p.num('y') * k); drawBlurred(c, b);
      env.cache.release(s, b.surface); pixelContext(l);
      return;
    }
    case 'rounded': {
      const c = layerContext(l);
      c.globalCompositeOperation = 'destination-in'; c.fillStyle = '#000';
      c.beginPath(); roundRectPath(c, ...box, p.num('radius')); c.fill();
      c.globalCompositeOperation = 'source-over';
      l.solid = false;
      return;
    }
    case 'outline': {
      const r = p.num('width') * k;
      if (r < 0.3) return;
      if (boxy) {
        const c = layerContext(l), o = p.num('width');
        c.globalCompositeOperation = 'destination-over'; c.fillStyle = p.str('color');
        c.beginPath(); roundRectPath(c, box[0] - o, box[1] - o, box[2] + o * 2, box[3] + o * 2, o); c.fill();
        return;
      }
      const s = silhouette(env, l, p.str('color')), c = pixelContext(l), steps = Math.min(48, Math.max(12, Math.ceil(r * 3)));
      c.globalCompositeOperation = 'destination-over';
      for (let i = 0; i < steps; i++) { const q = (i / steps) * Math.PI * 2; c.drawImage(asImage(s), Math.cos(q) * r, Math.sin(q) * r); }
      if (r > 4) for (let i = 0; i < 12; i++) { const q = (i / 12) * Math.PI * 2; c.drawImage(asImage(s), Math.cos(q) * r * 0.5, Math.sin(q) * r * 0.5); }
      env.cache.release(s); pixelContext(l);
      return;
    }
    case 'halftone': halftone(env, l, p); return;
    case 'scanlines': {
      const c = layerContext(l), size = p.num('size'), off = (((p.num('roll') * sec) % size) + size) % size;
      c.globalCompositeOperation = 'source-atop'; c.fillStyle = `rgba(0,0,0,${p.num('amount')})`;
      c.beginPath(); for (let y = box[1] - size + off; y < box[1] + box[3]; y += size) c.rect(box[0], y, box[2], size * 0.5); c.fill();
      return;
    }
    case 'displace': {
      const d0 = p.num('amount') * k, sc = p.num('scale') * k, sp = p.num('speed');
      if (d0 >= 0.5) pixels(l, (d, w, h) => displace(d, w, h, d0, sc, sec * sp, seed));
      return;
    }
    case 'tint': {
      const amount = p.num('amount'), hi = parseColour(p.str('color')), lo = parseColour(p.str('dark'));
      if (amount > 0) pixels(l, (d) => {
        const ramp = [0, 1, 2].map((q) => Float32Array.from({ length: 256 }, (_, y) => (lo[q] + ((hi[q] - lo[q]) * y) / 255) * amount)), keep = 1 - amount, [r, g, b] = ramp;
        for (let i = 0; i < d.length; i += 4) {
          const y = (54 * d[i] + 183 * d[i + 1] + 19 * d[i + 2]) >> 8;
          d[i] = d[i] * keep + r[y]; d[i + 1] = d[i + 1] * keep + g[y]; d[i + 2] = d[i + 2] * keep + b[y];
        }
      });
      return;
    }
    case 'invert': { const m = p.num('amount'); if (m > 0) pixels(l, (d) => { for (let i = 0; i < d.length; i += 4) for (let q = 0; q < 3; q++) d[i + q] += (255 - 2 * d[i + q]) * m; }); return; }
    case 'letterbox': {
      const c = layerContext(l), want = p.num('ratio'), m = p.num('amount'), [x, y, w, h] = box;
      c.fillStyle = p.str('color');
      const bar = Math.max(0, (h - w / want) / 2) * m, side = Math.max(0, (w - h * want) / 2) * m;
      if (bar > 0) { c.fillRect(x, y, w, bar); c.fillRect(x, y + h - bar, w, bar); }
      if (side > 0) { c.fillRect(x, y, side, h); c.fillRect(x + w - side, y, side, h); }
      return;
    }
  }
}

/** Red moves one way, blue the other. */
function splitChannels(d: Uint8ClampedArray, w: number, h: number, dx: number, dy: number, clampEdges: boolean): void {
  const s = new Uint32Array(d.buffer.slice(0) as ArrayBuffer);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    let rx = x - dx, ry = y - dy, bx = x + dx, by = y + dy;
    if (clampEdges) { rx = clamp(rx, 0, w - 1); bx = clamp(bx, 0, w - 1); ry = clamp(ry, 0, h - 1); by = clamp(by, 0, h - 1); }
    const r = rx < 0 || ry < 0 || rx >= w || ry >= h ? 0 : s[ry * w + rx], b = bx < 0 || by < 0 || bx >= w || by >= h ? 0 : s[by * w + bx], g = s[i];
    const ra = r >>> 24, ga = g >>> 24, ba = b >>> 24, al = Math.max(ra, ga, ba), j = i * 4;
    if (!al) { d[j + 3] = 0; continue; }
    d[j] = ((r & 255) * ra) / al; d[j + 1] = (((g >>> 8) & 255) * ga) / al; d[j + 2] = (((b >>> 16) & 255) * ba) / al; d[j + 3] = al;
  }
}

/** Shifts pixels along a smooth moving noise field, like heat haze or a reflection in water. */
function displace(d: Uint8ClampedArray, w: number, h: number, amount: number, scale: number, time: number, seed: number): void {
  const s = d.slice(), cell = 8, gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2, fx = new Float32Array(gw * gh), fy = new Float32Array(gw * gh);
  const field = (x: number, y: number, ch: number) => noise1(x / scale + noise1(y / scale + time * 0.4, seed + ch) * 1.3 + ch * 9, seed + ch) * 0.6 + noise1(y / scale + time * 0.7 + ch * 5, seed + ch + 3) * 0.4;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { fx[y * gw + x] = field(x * cell, y * cell, 1) * amount; fy[y * gw + x] = field(x * cell, y * cell, 2) * amount; }
  for (let y = 0; y < h; y++) {
    const gy = y / cell, y0 = gy | 0, ty = gy - y0;
    for (let x = 0; x < w; x++) {
      const gx = x / cell, x0 = gx | 0, tx = gx - x0, q = y0 * gw + x0;
      const ax = (fx[q] * (1 - tx) + fx[q + 1] * tx) * (1 - ty) + (fx[q + gw] * (1 - tx) + fx[q + gw + 1] * tx) * ty;
      const ay = (fy[q] * (1 - tx) + fy[q + 1] * tx) * (1 - ty) + (fy[q + gw] * (1 - tx) + fy[q + gw + 1] * tx) * ty;
      const X = clamp(x + ax, 0, w - 1.001), Y = clamp(y + ay, 0, h - 1.001), ix = X | 0, iy = Y | 0, u = X - ix, v = Y - iy;
      const a = (iy * w + ix) * 4, b = a + 4, c = a + w * 4, e = c + 4, o = (y * w + x) * 4;
      const wa = (1 - u) * (1 - v) * s[a + 3], wb = u * (1 - v) * s[b + 3], wc = (1 - u) * v * s[c + 3], we = u * v * s[e + 3], sum = wa + wb + wc + we;
      d[o + 3] = sum;
      if (sum > 0) for (let ch = 0; ch < 3; ch++) d[o + ch] = (s[a + ch] * wa + s[b + ch] * wb + s[c + ch] * wc + s[e + ch] * we) / sum;
    }
  }
}

function halftone(env: Env, l: Layer, p: Reader): void {
  const { surface, k } = l, W = surface.width, H = surface.height, cell = Math.max(3, p.num('size') * k), ang = (p.num('angle') * Math.PI) / 180;
  const sw = Math.max(1, Math.ceil(W / cell)), sh = Math.max(1, Math.ceil(H / cell)), small = env.cache.scratch(sw, sh), sc = context(small);
  sc.imageSmoothingQuality = 'medium'; sc.drawImage(asImage(surface), 0, 0, sw, sh);
  const d = sc.getImageData(0, 0, sw, sh).data, out = env.cache.scratch(W, H), c = context(out);
  c.fillStyle = p.str('paper'); c.fillRect(0, 0, W, H);
  c.fillStyle = p.str('color'); c.beginPath();
  const cs = Math.cos(ang), sn = Math.sin(ang), n = Math.ceil(Math.hypot(W, H) / cell / 2) + 1;
  for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
    const x = W / 2 + (i * cs - j * sn) * cell, y = H / 2 + (i * sn + j * cs) * cell;
    if (x < -cell || y < -cell || x > W + cell || y > H + cell) continue;
    const q = (clamp(Math.floor(y / cell), 0, sh - 1) * sw + clamp(Math.floor(x / cell), 0, sw - 1)) * 4;
    const dark = 1 - (0.2126 * d[q] + 0.7152 * d[q + 1] + 0.0722 * d[q + 2]) / 255, r = Math.sqrt(dark) * cell * 0.72;
    if (r > 0.3) { c.moveTo(x + r, y); c.arc(x, y, r, 0, Math.PI * 2); }
  }
  c.fill();
  // Keep the original outline, then lay the print over the original by `amount`.
  c.globalCompositeOperation = 'destination-in'; c.drawImage(asImage(surface), 0, 0); c.globalCompositeOperation = 'source-over';
  const t2 = pixelContext(l); t2.globalAlpha = p.num('amount'); t2.drawImage(asImage(out), 0, 0); t2.globalAlpha = 1;
  env.cache.release(small, out);

}

// ───────────────────────────── node graph ─────────────────────────────

/** Parameters of the nodes that are not effects, for the node editor. */
export const NODE_PARAMS: Record<'input' | 'output' | 'merge' | 'mask' | 'transform' | 'solid' | 'noise', EffectParam[]> = {
  input: [], output: [],
  merge: [t('mode', 'Blend', 'normal', ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'add', 'difference', 'darken', 'lighten']), n('mix', 'Mix', 0, 1, 0.01, 1)],
  mask: [t('channel', 'Use', 'alpha', ['alpha', 'luma']), n('invert', 'Invert', 0, 1, 1, 0)],
  transform: [n('x', 'Across', -4000, 4000, 1, 0), n('y', 'Down', -4000, 4000, 1, 0), n('scale', 'Scale', 0, 10, 0.01, 1), n('rotation', 'Rotation', -360, 360, 0.5, 0)],
  solid: [t('color', 'Colour', '#ffffff')],
  noise: [n('size', 'Grain size', 0.5, 40, 0.5, 2), n('amount', 'Amount', 0, 1, 0.01, 1), n('fps', 'Changes per second', 0, 30, 1, 0)],
};
/** Input ports: `merge` lays `over` on `in`; `mask` keeps `in` where `mask` is solid (or bright). */
export const NODE_PORTS: Record<string, string[]> = { merge: ['in', 'over'], mask: ['in', 'mask'] };

export const COMPOSITE: Record<string, GlobalCompositeOperation> = { normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', 'soft-light': 'soft-light', add: 'lighter', difference: 'difference', darken: 'darken', lighten: 'lighten' };

/** Keeps `l` only where `m` is solid. */
export function multiplyAlpha(l: Layer, m: Layer, channel: 'alpha' | 'luma', invert: boolean): void {
  if (channel === 'luma') pixels(m, (d) => { for (let i = 0; i < d.length; i += 4) d[i + 3] = ((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) * d[i + 3]) / 255; });
  const c = pixelContext(l);
  c.globalCompositeOperation = invert ? 'destination-out' : 'destination-in';
  c.drawImage(asImage(m.surface), ...offset(l, m));
  c.globalCompositeOperation = 'source-over';
}

export function graphEffects(g: EffectGraph): Active[] { return g.nodes.filter((x) => x.type in EFFECT_PARAMS).map((x) => ({ type: x.type as EffectType, params: x.params })); }

/** Evaluates the graph from `output` backwards. A node nobody can compute passes its input through and is reported. */
export function applyGraph(env: Env, input: Layer, g: EffectGraph, f: number, a: AnimContext): Layer {
  const out = g.nodes.find((x) => x.type === 'output');
  if (!out) { warn(env, 'The effect graph has no output node, so it was skipped.'); return input; }
  const done = new Map<string, Layer>(), open = new Set<string>(), made: Surface[] = [];
  const track = (l: Layer): Layer => { made.push(l.surface); return l; };
  const run = (id: string): Layer | null => {
    const ready = done.get(id);
    if (ready) return ready;
    if (open.has(id)) { warn(env, 'The effect graph loops back on itself. The looping connection was ignored.'); return null; }
    const node = g.nodes.find((x) => x.id === id);
    if (!node) return null;
    open.add(id);
    const from = (port: string): Layer | null => { const e = g.edges.find((x) => x.to === id && x.port === port); return e ? run(e.from) : null; };
    const num = (key: string) => { const d = NODE_PARAMS[node.type as keyof typeof NODE_PARAMS].find((q) => q.key === key)!, v = node.params[key]; return typeof v === 'boolean' ? Number(v) : typeof v === 'string' || Array.isArray(v) ? Number(d.default) : val(env, v, f, a, Number(d.default)); };
    const str = (key: string) => { const v = node.params[key]; return typeof v === 'string' && v ? v : String(NODE_PARAMS[node.type as keyof typeof NODE_PARAMS].find((q) => q.key === key)!.default); };
    let r: Layer | null;
    switch (node.type) {
      case 'input': r = input; break;
      case 'output': r = from('in'); break;
      case 'solid': { r = track(emptyLayer(env, input)); const c = layerContext(r); c.fillStyle = str('color'); c.fillRect(...input.box); break; }
      case 'noise': {
        r = track(emptyLayer(env, input)); const c = layerContext(r), rate = num('fps');
        c.fillStyle = '#808080'; c.fillRect(...input.box); c.translate(input.box[0], input.box[1]);
        drawGrain(c, env, input.box[2], input.box[3], num('amount'), num('size'), (a.seed ?? 1) + (rate > 0 ? Math.floor((f / env.fps) * rate) : 0));
        break;
      }
      case 'merge': {
        const base = from('in'), over = from('over');
        if (!base || !over) { r = base ?? over; break; }
        r = track(emptyLayer(env, { ...base, rect: union(base.rect, over.rect) })); const c = pixelContext(r);
        c.drawImage(asImage(base.surface), ...offset(r, base));
        c.globalAlpha = clamp(num('mix'), 0, 1); c.globalCompositeOperation = COMPOSITE[str('mode')] ?? 'source-over';
        c.drawImage(asImage(over.surface), ...offset(r, over));
        break;
      }
      case 'mask': {
        const base = from('in'), m = from('mask');
        if (!base || !m) { r = base; break; }
        r = track(copyLayer(env, base)); multiplyAlpha(r, track(copyLayer(env, m)), str('channel') === 'luma' ? 'luma' : 'alpha', num('invert') >= 0.5);
        break;
      }
      case 'transform': {
        const base = from('in');
        if (!base) { r = null; break; }
        r = track(emptyLayer(env, base)); const c = layerContext(r), cx = base.box[0] + base.box[2] / 2, cy = base.box[1] + base.box[3] / 2;
        c.transform(...mul(translate(cx + num('x'), cy + num('y')), mul(rotation(num('rotation')), mul(scaling(Math.max(0.0001, num('scale'))), translate(-cx, -cy)))));
        c.drawImage(asImage(base.surface), base.rect[0], base.rect[1], base.surface.width / base.k, base.surface.height / base.k); r.solid = false;
        break;
      }
      default: { const base = from('in'); r = base ? track(copyLayer(env, base)) : null; if (r) applyEffect(env, r, { type: node.type as EffectType, params: node.params }, f, a); }
    }
    open.delete(id);
    if (r) done.set(id, r);
    return r;
  };
  const result = run(out.id);
  if (!result) warn(env, 'Nothing is connected to the effect graph’s output, so it was skipped.');
  const keep = result ?? input;
  for (const s of made) if (s !== keep.surface) env.cache.release(s);
  if (keep !== input) env.cache.release(input.surface);
  return keep;
}

