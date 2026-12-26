import { asImage, context, type RenderCache } from './cache.ts';
import type { Ctx2D, Surface } from './types.ts';

/** Safari only recently gained `ctx.filter`; elsewhere it is assigned as a plain property and ignored. */
export function supportsFilter(cache: RenderCache): boolean {
  return cache.value('supports-filter', () => {
    const c = cache.measure();
    if (!('filter' in c)) return false;
    const before = c.filter;
    c.filter = 'blur(2px)';
    const ok = c.filter === 'blur(2px)';
    c.filter = before || 'none';
    return ok;
  });
}

/** Three box passes on premultiplied pixels: visually a Gaussian. Used where `ctx.filter` is missing. */
function boxBlur(ctx: Ctx2D, w: number, h: number, sigma: number): void {
  const img = ctx.getImageData(0, 0, w, h), d = img.data, n = w * h;
  const src = new Float32Array(n * 4), tmp = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) { const a = d[i * 4 + 3] / 255; src[i * 4] = d[i * 4] * a; src[i * 4 + 1] = d[i * 4 + 1] * a; src[i * 4 + 2] = d[i * 4 + 2] * a; src[i * 4 + 3] = d[i * 4 + 3]; }
  const r = Math.max(1, Math.round((Math.sqrt(4 * sigma * sigma + 1) - 1) / 2)), span = 2 * r + 1;
  const pass = (a: Float32Array, b: Float32Array, count: number, len: number, step: number, stride: number) => {
    for (let line = 0; line < count; line++) for (let ch = 0; ch < 4; ch++) {
      const o = line * stride + ch;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += i >= 0 && i < len ? a[o + i * step] : 0;
      for (let i = 0; i < len; i++) {
        b[o + i * step] = sum / span;
        const add = i + r + 1, sub = i - r;
        sum += (add < len ? a[o + add * step] : 0) - (sub >= 0 ? a[o + sub * step] : 0);
      }
    }
  };
  for (let k = 0; k < 3; k++) { pass(src, tmp, h, w, 4, w * 4); pass(tmp, src, w, h, w * 4, 4); }
  for (let i = 0; i < n; i++) { const a = src[i * 4 + 3] / 255; d[i * 4] = a ? src[i * 4] / a : 0; d[i * 4 + 1] = a ? src[i * 4 + 1] / a : 0; d[i * 4 + 2] = a ? src[i * 4 + 2] / a : 0; d[i * 4 + 3] = src[i * 4 + 3]; }
  ctx.putImageData(img, 0, 0);
}

/** Smoothly halves a surface `levels` times. The caller releases the result. */
export function halve(cache: RenderCache, src: CanvasImageSource, w: number, h: number, levels: number): Surface {
  let cur: CanvasImageSource = src, cw = w, ch = h, last: Surface | null = null;
  for (let i = 0; i < levels; i++) {
    const nw = Math.max(1, Math.ceil(cw / 2)), nh = Math.max(1, Math.ceil(ch / 2));
    const s = cache.scratch(nw, nh), c = context(s);
    c.imageSmoothingEnabled = true;
    c.imageSmoothingQuality = 'low';
    c.drawImage(cur, 0, 0, cw, ch, 0, 0, cw / 2, ch / 2);
    if (last) cache.release(last);
    last = s; cur = asImage(s); cw = nw; ch = nh;
  }
  return last!;
}

/**
 * Draws a picture at (pad, pad) with its border pixels stretched outwards. The outermost `skip` rows and columns can be
 * partly covered when a box ends between two pixels, so the next ones in take their place.
 */
export function extendEdges(c: Ctx2D, from: Surface, pad: number, skip = 1): void {
  const w = from.width, h = from.height, m = w > 8 && h > 8 ? skip : 0, iw = w - m * 2, ih = h - m * 2, far = pad + m, im = asImage(from);
  const cols = [[m, 1, 0, far], [m, iw, far, iw], [m + iw - 1, 1, far + iw, far]] as const, rows = [[m, 1, 0, far], [m, ih, far, ih], [m + ih - 1, 1, far + ih, far]] as const;
  c.imageSmoothingEnabled = false;
  for (const [sy, sh, dy, dh] of rows) for (const [sx, sw, dx, dw] of cols) c.drawImage(im, sx, sy, sw, sh, dx, dy, dw, dh);
  c.imageSmoothingEnabled = true;
}

export interface Blurred { surface: Surface; /** Blurred pixels per source pixel. */ k: number; /** Padding around the picture, in blurred pixels. */ pad: number }

/**
 * Gaussian blur of `sigma` source pixels. Large blurs run on a reduced copy, which is many times faster and looks the same.
 * `edge: 'clamp'` extends the border pixels outwards so a full-frame picture keeps solid edges.
 * The caller draws the result with `drawBlurred` and then releases `surface`.
 */
export function gaussian(cache: RenderCache, src: Surface, sigma: number, edge: 'transparent' | 'clamp' = 'transparent'): Blurred {
  const levels = sigma > 3 ? Math.min(6, Math.floor(Math.log2(sigma / 1.5))) : 0;
  const small = levels ? halve(cache, asImage(src), src.width, src.height, levels) : null;
  const k = 1 / 2 ** levels, s = sigma * k, pad = Math.ceil(s * 3) + 1;
  const from = small ?? src, w = from.width, h = from.height;
  const padded = cache.scratch(w + pad * 2, h + pad * 2), pc = context(padded);
  if (edge === 'clamp') extendEdges(pc, from, pad, small ? 2 : 1); else pc.drawImage(asImage(from), pad, pad);
  if (small) cache.release(small);
  if (s < 0.25) return { surface: padded, k, pad };
  if (supportsFilter(cache)) {
    const out = cache.scratch(padded.width, padded.height), oc = context(out);
    oc.filter = `blur(${s}px)`;
    oc.drawImage(asImage(padded), 0, 0);
    oc.filter = 'none';
    cache.release(padded);
    return { surface: out, k, pad };
  }
  boxBlur(pc, padded.width, padded.height, s);
  return { surface: padded, k, pad };
}

/** Draws a blurred picture so that its content lines up with a source that was `w`×`h` px and is shown at 0,0. */
export function drawBlurred(ctx: Ctx2D, b: Blurred): void {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'low';
  ctx.drawImage(asImage(b.surface), -b.pad / b.k, -b.pad / b.k, b.surface.width / b.k, b.surface.height / b.k);
}

/**
 * Averages a surface with moved copies of itself, halving the distance each time: n rounds equal 2ⁿ samples.
 * `reach` is the longest distance any pixel travels; enough rounds are used that no separate copies are visible.
 * Long smears run at half size, which nobody can see in a picture this blurred.
 */
function smear(cache: RenderCache, src: Surface, reach: number, put: (c: Ctx2D, im: CanvasImageSource, w: number, h: number, part: number, sign: 1 | -1) => void): void {
  if (reach < 1) return;
  const small = reach > 40 ? halve(cache, asImage(src), src.width, src.height, 1) : null, q = small ? 0.5 : 1;
  const w = small ? small.width : src.width, h = small ? small.height : src.height;
  const rounds = Math.min(8, Math.max(2, Math.ceil(Math.log2((reach * q) / 1.25))));
  let a = small ?? cache.scratch(w, h), b = cache.scratch(w, h);
  if (!small) context(a).drawImage(asImage(src), 0, 0);
  for (let i = 0; i < rounds; i++) {
    const c = context(b);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, w, h);
    c.globalAlpha = 0.5;
    put(c, asImage(a), w, h, 1 / 2 ** (i + 2), 1);
    c.globalCompositeOperation = 'lighter';
    put(c, asImage(a), w, h, 1 / 2 ** (i + 2), -1);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    [a, b] = [b, a];
  }
  const c = context(src);
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, src.width, src.height);
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'low';
  c.drawImage(asImage(a), 0, 0, w / q, h / q);
  cache.release(a, b);
}

/** Straight-line smear of `length` px at `angle` radians, in place. */
export function directionalBlur(cache: RenderCache, src: Surface, length: number, angle: number): void {
  const q = length > 40 ? 0.5 : 1, dx = Math.cos(angle) * length * q, dy = Math.sin(angle) * length * q;
  smear(cache, src, length, (c, im, _w, _h, part, sign) => c.drawImage(im, dx * part * sign, dy * part * sign));
}

/** Streaks away from the centre, in place. `amount` is the total change of size, 0.1 = 10%. */
export function zoomBlur(cache: RenderCache, src: Surface, amount: number): void {
  smear(cache, src, (amount * Math.hypot(src.width, src.height)) / 2, (c, im, w, h, part, sign) => {
    // Copies are only ever enlarged: a shrunken one would let the border of the frame fade out.
    const k = sign > 0 ? 1 + 2 * amount * part : 1;
    c.drawImage(im, (w * (1 - k)) / 2, (h * (1 - k)) / 2, w * k, h * k);
  });
}
