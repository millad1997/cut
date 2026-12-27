/** Perspective mapping of a flat picture, computed per pixel so straight lines stay straight and edges stay clean in every engine. */
import { asImage, context } from './cache.ts';
import { halve } from './blur.ts';
import type { Mat } from './geometry.ts';
import type { Ctx2D, Env, Surface } from './types.ts';

/** Row-major 3×3 homography. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];
export const mul3 = (a: Mat3, b: Mat3): Mat3 => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6])) as Mat3;
export const fromAffine = (m: Mat): Mat3 => [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
export function invert3(m: Mat3): Mat3 | null {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-14) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det) as Mat3;
}
export const project = (m: Mat3, x: number, y: number): [number, number, number] => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w, w]; };

/** Tilt around (ax, ay) in local units, with CSS's meaning of the angles: positive rotX sends the top edge away, positive rotY the right edge. */
export function tiltMatrix(rotX: number, rotY: number, distance: number, ax: number, ay: number): Mat3 {
  const rx = (rotX * Math.PI) / 180, ry = (rotY * Math.PI) / 180, cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry);
  // Screen x = X·cy + Y·sx·sy, y = Y·cx, depth = −X·sy + Y·sx·cy, divided by (1 − depth / distance).
  const spin: Mat3 = [cy, sx * sy, 0, 0, cx, 0, sy / distance, (-sx * cy) / distance, 1];
  return mul3(fromAffine([1, 0, 0, 1, ax, ay]), mul3(spin, fromAffine([1, 0, 0, 1, -ax, -ay])));
}

/** Draws `src` so that its pixel (u, v) lands at `h`·(u, v) in device pixels. Uses the context's alpha and blend mode. */
export function warp(ctx: Ctx2D, env: Env, src: Surface, h: Mat3): void {
  let W = src.width, H = src.height, m = h, from = src, small: Surface | null = null;
  const corners = () => ([[0, 0], [W, 0], [W, H], [0, H]] as const).map(([x, y]) => project(m, x, y));
  let c = corners();
  if (c.some((p) => p[2] <= 1e-4)) return; // A corner is behind the viewer.
  const area = Math.abs(c.reduce((s, p, i) => { const q = c[(i + 1) % 4]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  const levels = Math.min(4, Math.max(0, Math.floor(Math.log2(Math.sqrt((W * H) / Math.max(1, area))) + 0.25)));
  if (levels) { small = halve(env.cache, asImage(src), W, H, levels); from = small; m = mul3(m, fromAffine([2 ** levels, 0, 0, 2 ** levels, 0, 0])); W = small.width; H = small.height; c = corners(); }
  const x0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[0]))) - 1), y0 = Math.max(0, Math.floor(Math.min(...c.map((p) => p[1]))) - 1);
  const x1 = Math.min(ctx.canvas.width, Math.ceil(Math.max(...c.map((p) => p[0]))) + 1), y1 = Math.min(ctx.canvas.height, Math.ceil(Math.max(...c.map((p) => p[1]))) + 1);
  const inv = invert3(m), ow = x1 - x0, oh = y1 - y0;
  if (!inv || ow <= 0 || oh <= 0) { if (small) env.cache.release(small); return; }
  const s = context(from).getImageData(0, 0, W, H).data;
  if (small) env.cache.release(small);
  const out = env.cache.scratch(ow, oh), oc = context(out), img = oc.createImageData(ow, oh), d = img.data;
  const [a, b, e, f, g, i, p, q, r] = inv;
  for (let y = 0; y < oh; y++) {
    const Y = y + y0 + 0.5;
    for (let x = 0; x < ow; x++) {
      const X = x + x0 + 0.5, w = p * X + q * Y + r;
      if (w <= 0) continue;
      const u = (a * X + b * Y + e) / w, v = (f * X + g * Y + i) / w;
      if (u < -1 || v < -1 || u > W + 1 || v > H + 1) continue;
      // Edge coverage from how fast the source position changes per output pixel.
      const du = Math.hypot(a - u * p, b - u * q) / w, dv = Math.hypot(f - v * p, g - v * q) / w;
      const cu = Math.min(u, W - u) / du + 0.5, cv = Math.min(v, H - v) / dv + 0.5;
      if (cu <= 0 || cv <= 0) continue;
      const cover = Math.min(1, cu) * Math.min(1, cv);
      const uu = Math.min(W - 1, Math.max(0, u - 0.5)), vv = Math.min(H - 1, Math.max(0, v - 0.5));
      const ix = Math.min(W - 2, uu | 0), iy = Math.min(H - 2, vv | 0), tx = uu - ix, ty = vv - iy;
      const A = (iy * W + ix) * 4, B = A + 4, C = A + W * 4, D = C + 4;
      const wa = (1 - tx) * (1 - ty) * s[A + 3], wb = tx * (1 - ty) * s[B + 3], wc = (1 - tx) * ty * s[C + 3], wd = tx * ty * s[D + 3], sum = wa + wb + wc + wd;
      if (sum <= 0) continue;
      const o = (y * ow + x) * 4;
      d[o] = (s[A] * wa + s[B] * wb + s[C] * wc + s[D] * wd) / sum;
      d[o + 1] = (s[A + 1] * wa + s[B + 1] * wb + s[C + 1] * wc + s[D + 1] * wd) / sum;
      d[o + 2] = (s[A + 2] * wa + s[B + 2] * wb + s[C + 2] * wc + s[D + 2] * wd) / sum;
      d[o + 3] = sum * cover;
    }
  }
  oc.putImageData(img, 0, 0);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(asImage(out), x0, y0); ctx.restore();
  env.cache.release(out);
}
