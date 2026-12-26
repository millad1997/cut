/**
 * A flat page seen by a camera is always a four-sided shape. These few functions map a rectangle to such a shape. They run in the
 * browser, where the player hands the result to CSS, and in Node, where the check draws the same picture.
 */
import type { Rect } from '@cut/core/schema.ts';

export type Point = [number, number];
/** Top left, top right, bottom right, bottom left. */
export type Quad = [Point, Point, Point, Point];
/** Row-major 3×3 homography. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const project = (m: Mat3, x: number, y: number): Point => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w]; };
export const cornersOf = (r: Rect): Quad => [[r[0], r[1]], [r[0] + r[2], r[1]], [r[0] + r[2], r[1] + r[3]], [r[0], r[1] + r[3]]];
export const landing = (m: Mat3, r: Rect): Quad => cornersOf(r).map(([x, y]) => project(m, x, y)) as Quad;

/** The one mapping that puts the corners of `r` on the corners of `q`. */
export function fromCorners(r: Rect, q: Quad): Mat3 {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const ax = x1 - x2, ay = y1 - y2, bx = x3 - x2, by = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, d = ax * by - bx * ay || 1e-9;
  const g = (sx * by - bx * sy) / d, h = (ax * sy - sx * ay) / d;
  // For the unit square, then for `r`.
  const u = [x1 - x0 + g * x1, x3 - x0 + h * x3, x0], v = [y1 - y0 + g * y1, y3 - y0 + h * y3, y0], w = [g, h, 1];
  return [u, v, w].flatMap(([a, b, c]) => [a / r[2], b / r[3], c - (a * r[0]) / r[2] - (b * r[1]) / r[3]]) as Mat3;
}
export function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det) as Mat3;
}
export const between = (p: Quad, q: Quad, t: number): Quad => p.map(([x, y], i) => [x + (q[i][0] - x) * t, y + (q[i][1] - y) * t]) as Quad;
