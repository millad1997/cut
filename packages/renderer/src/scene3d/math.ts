/**
 * World, camera and planes.
 *
 * Right-handed, y up, the camera looks along −z when it stands on the +z side of its target. Plane rotations are degrees,
 * applied roll (z), then pitch (x), then yaw (y): +x brings the top edge towards the viewer, +y sends the right edge away.
 * `fov` is the vertical angle of view. At distance `height / 2 / tan(fov / 2)` one world unit is one pixel of the clip's box.
 */
import type { Vec3 } from '@cut/core';

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mulS = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: Vec3): number => Math.sqrt(dot(a, a));
export const unit = (a: Vec3): Vec3 => { const l = len(a); return l > 1e-9 ? mulS(a, 1 / l) : [0, 0, 1]; };
/** Cosines of right angles come out as 6e-17; snapping them keeps an upright plane exactly upright. */
const snap = (v: number): number => (Math.abs(v) < 1e-12 ? 0 : Math.abs(v - 1) < 1e-12 ? 1 : Math.abs(v + 1) < 1e-12 ? -1 : v);
const trig = (deg: number): [number, number] => { const r = (deg * Math.PI) / 180; return [snap(Math.cos(r)), snap(Math.sin(r))]; };

/** A flat rectangle in the world. (0,0) is its top-left corner; `u` runs right, `v` runs down, `n` faces its front. */
export interface Frame { o: Vec3; u: Vec3; v: Vec3; n: Vec3; w: number; h: number }
export const at3 = (p: Frame, x: number, y: number): Vec3 => [p.o[0] + p.u[0] * x + p.v[0] * y, p.o[1] + p.u[1] * x + p.v[1] * y, p.o[2] + p.u[2] * x + p.v[2] * y];

export function rotate(rot: Vec3, p: Vec3): Vec3 {
  const [cx, sx] = trig(rot[0]), [cy, sy] = trig(rot[1]), [cz, sz] = trig(rot[2]);
  const x1 = p[0] * cz - p[1] * sz, y1 = p[0] * sz + p[1] * cz, z1 = p[2];
  const y2 = y1 * cx - z1 * sx, z2 = y1 * sx + z1 * cx;
  return [x1 * cy + z2 * sy, y2, -x1 * sy + z2 * cy];
}
export function planeFrame(pos: Vec3, rot: Vec3, w: number, h: number): Frame {
  const u = rotate(rot, [1, 0, 0]), up = rotate(rot, [0, 1, 0]), n = rotate(rot, [0, 0, 1]);
  return { o: add(pos, add(mulS(u, -w / 2), mulS(up, h / 2))), u, v: mulS(up, -1), n, w, h };
}
/** The same surface with a different rectangle on it: `x`, `y` in the parent's units, `lift` along its normal. */
export const inset = (p: Frame, x: number, y: number, w: number, h: number, lift = 0): Frame => ({ ...p, o: add(at3(p, x, y), mulS(p.n, lift)), w, h });
/** Mirror image in a horizontal floor. The normal is mirrored too, so front stays front. */
export const mirror = (p: Frame, y: number): Frame => { const f = (a: Vec3): Vec3 => [a[0], -a[1], a[2]]; return { o: [p.o[0], 2 * y - p.o[1], p.o[2]], u: f(p.u), v: f(p.v), n: f(p.n), w: p.w, h: p.h }; };

export interface Camera { pos: Vec3; fwd: Vec3; right: Vec3; up: Vec3; /** Focal length in output pixels. */ f: number; cx: number; cy: number; focus: number; /** Blur radius in pixels for something infinitely far behind the focus. */ blur: number }
export function makeCamera(pos: Vec3, target: Vec3, fov: number, roll: number, w: number, h: number, focus: number | null, aperture: number): Camera {
  const fwd = unit(sub(target, pos));
  let right = cross(fwd, [0, 1, 0]);
  right = len(right) < 1e-6 ? [1, 0, 0] : unit(right);
  let up = cross(right, fwd);
  if (roll) { const [c, s] = trig(roll); [right, up] = [add(mulS(right, c), mulS(up, -s)), add(mulS(right, s), mulS(up, c))]; }
  const f = h / 2 / Math.tan((Math.min(170, Math.max(1, fov)) * Math.PI) / 360), dist = Math.max(1, focus ?? len(sub(target, pos)));
  return { pos, fwd, right, up, f, cx: w / 2, cy: h / 2, focus: dist, blur: aperture > 0 ? (aperture * f) / dist / 2 : 0 };
}
/** Screen x, y and depth along the view. */
export function toScreen(c: Camera, p: Vec3): Vec3 {
  const d = sub(p, c.pos), z = dot(d, c.fwd);
  return [c.cx + (c.f * dot(d, c.right)) / z, c.cy - (c.f * dot(d, c.up)) / z, z];
}
export const depthOf = (c: Camera, p: Vec3): number => dot(sub(p, c.pos), c.fwd);
/** Direction through a screen point, scaled so that its length along the view is 1. */
export const ray = (c: Camera, x: number, y: number): Vec3 => { const a = (x - c.cx) / c.f, b = (c.cy - y) / c.f; return [c.fwd[0] + c.right[0] * a + c.up[0] * b, c.fwd[1] + c.right[1] * a + c.up[1] * b, c.fwd[2] + c.right[2] * a + c.up[2] * b]; };

/**
 * Screen point → point on the plane, as straight-line functions of x and y:
 *   iz = zx·x + zy·y + z0 (one over depth), px = au + (ux·x + uy·y + u0) / iz, py likewise.
 */
export interface PlaneMap { zx: number; zy: number; z0: number; au: number; ux: number; uy: number; u0: number; av: number; vx: number; vy: number; v0: number }
export function planeMap(c: Camera, p: Frame): PlaneMap | null {
  const oc = sub(p.o, c.pos), k = dot(oc, p.n);
  if (Math.abs(k) < 1e-6) return null; // Seen exactly edge-on.
  const lin = (a: Vec3): [number, number, number] => { const x = dot(c.right, a) / c.f, y = -dot(c.up, a) / c.f; return [x, y, dot(c.fwd, a) - x * c.cx - y * c.cy]; };
  const n = lin(p.n), u = lin(p.u), v = lin(p.v);
  return { zx: n[0] / k, zy: n[1] / k, z0: n[2] / k, au: -dot(oc, p.u), ux: u[0], uy: u[1], u0: u[2], av: -dot(oc, p.v), vx: v[0], vy: v[1], v0: v[2] };
}

export type Pt = [number, number];
/** Keeps the part of a convex outline (in plane units) where a·x + b·y + c ≥ 0. */
export function clipHalf(poly: Pt[], a: number, b: number, c: number): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], dp = a * p[0] + b * p[1] + c, dq = a * q[0] + b * q[1] + c;
    if (dp >= 0) out.push(p);
    if (dp >= 0 !== dq >= 0) { const t = dp / (dp - dq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
/** Half-plane of a frame that is in front of the near limit, or above a floor: value(x, y) = a·x + b·y + c. */
export const nearCut = (c: Camera, p: Frame, near: number): [number, number, number] => [dot(p.u, c.fwd), dot(p.v, c.fwd), dot(sub(p.o, c.pos), c.fwd) - near];
export const aboveCut = (p: Frame, y: number): [number, number, number] => [p.u[1], p.v[1], p.o[1] - y];

/** Signed distance to a rounded rectangle [0,w]×[0,h]; negative inside. */
export function sdRound(x: number, y: number, w: number, h: number, r: number): number {
  const qx = Math.abs(x - w / 2) - w / 2 + r, qy = Math.abs(y - h / 2) - h / 2 + r;
  return Math.min(Math.max(qx, qy), 0) + Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) - r;
}
