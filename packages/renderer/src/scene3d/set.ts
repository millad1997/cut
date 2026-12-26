/**
 * The room: a backdrop that curves into the floor, lit by the same lamps as the objects. Everything here is soft, so it is
 * worked out on every fourth pixel and enlarged with a trace of noise that hides colour steps.
 */
import type { Vec3 } from '@cut/core';
import { parseColour } from '../colour.ts';
import { dot, len, ray, sub, unit, type Camera, type Frame } from './math.ts';
import type { Target } from './fill.ts';
import type { Lights } from './light.ts';
import { DITHER, MASK, toLinear, toSrgb } from './pixels.ts';
import { lightLeft, type ShadowMap } from './shadow.ts';

export interface Room { background: string | null; floor: { y: number; reflect: number; fade: number; color: string | null } | null }
const STEP = 4;
const linear = (c: string): Vec3 => { const p = parseColour(c); return [toLinear(p[0]), toLinear(p[1]), toLinear(p[2])]; };

/** Light arriving at a point of the room, 1 at the middle of the set for a lamp of power 1. */
function pool(l: Lights, p: Vec3, n: Vec3, out: Vec3): void {
  out[0] = out[1] = out[2] = 0;
  for (const a of l.lamps) {
    if (!a.pos) continue;
    const d = sub(a.pos, p), q = Math.max(1, dot(d, d)), c = dot(d, n) / Math.sqrt(q);
    if (c <= 0) continue;
    const g = Math.min(3, (a.power * c * dot(a.pos, a.pos)) / q);
    out[0] += (g * a.rgb[0]) / 255; out[1] += (g * a.rgb[1]) / 255; out[2] += (g * a.rgb[2]) / 255;
  }
}

export function drawRoom(T: Target, cam: Camera, room: Room, lights: Lights, shadow: ShadowMap | null): void {
  const bg = room.background ? linear(room.background) : null, floor = room.floor, ground = floor?.color ? linear(floor.color) : bg;
  if (bg && lights.none && !floor) { const c = parseColour(room.background!); T.px.fill((Math.round(c[0]) | (Math.round(c[1]) << 8) | (Math.round(c[2]) << 16) | (255 << 24)) >>> 0); return; }
  if (!bg && !(shadow && floor)) { T.px.fill(0); return; }
  const nx = Math.ceil(T.w / STEP) + 2, ny = Math.ceil(T.h / STEP) + 2, cells = new Float32Array(nx * ny * 4), E: Vec3 = [0, 0, 0];
  const R = 1400 + 3.2 * (floor?.fade ?? 600), shade = lights.none ? 0 : 1;
  const wall: Vec3 = [0, 0, 0], flat: Vec3 = [0, 0, 0], up: Vec3 = [0, 1, 0];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const d = ray(cam, i * STEP, j * STEP), o = (j * nx + i) * 4;
    let onFloor = 0, left = 1;
    if (floor && d[1] < -1e-5 && cam.pos[1] > floor.y) {
      const t = (floor.y - cam.pos[1]) / d[1], p: Vec3 = [cam.pos[0] + d[0] * t, floor.y, cam.pos[2] + d[2] * t], far = Math.hypot(p[0], p[2]) / R, s = Math.min(1, Math.max(0, (1 - far) / 0.62));
      onFloor = s * s * (3 - 2 * s);
      if (onFloor > 0.001) {
        if (shadow) left = lightLeft2(shadow, p);
        if (ground) {
          pool(lights, p, up, E);
          let gloss = 0;
          if (floor.reflect > 0) { const v = unit(sub(cam.pos, p)); for (const a of lights.lamps) if (a.pos) { const l = unit(sub(a.pos, p)), h = unit([v[0] + l[0], v[1] + l[1], v[2] + l[2]]), c = Math.max(0, h[1]) ** 2, c8 = c * c * c * c; gloss += a.power * floor.reflect * 0.05 * c8 * c8 * c8; } }
          for (let k = 0; k < 3; k++) flat[k] = shade ? ground[k] * (0.62 + 0.5 * E[k]) * left + gloss * left : ground[k] * left;
        }
      }
    }
    if (!bg) { cells[o + 3] = (1 - left) * onFloor * 255; continue; }
    if (shade && onFloor < 0.999) {
      // Far side of a dome around the set.
      const b = dot(cam.pos, d), a = dot(d, d), c = dot(cam.pos, cam.pos) - R * R, q = b * b - a * c, t = q > 0 ? (-b + Math.sqrt(q)) / a : R;
      const p: Vec3 = [cam.pos[0] + d[0] * t, cam.pos[1] + d[1] * t, cam.pos[2] + d[2] * t], l = len(p) || 1;
      pool(lights, p, [-p[0] / l, -p[1] / l, -p[2] / l], E);
      for (let k = 0; k < 3; k++) wall[k] = bg[k] * (0.78 + 0.62 * E[k]) + 0.004 * E[k];
    } else for (let k = 0; k < 3; k++) wall[k] = bg[k];
    for (let k = 0; k < 3; k++) cells[o + k] = Math.min(255, toSrgb(Math.min(1, wall[k] + (flat[k] - wall[k]) * onFloor)));
    cells[o + 3] = 255;
  }
  spread(T, cells, nx);
}
/** Shadow map lookup by world position on the floor. Outside the map nothing is shaded. */
function lightLeft2(s: ShadowMap, p: Vec3): number {
  const x = p[0] - s.frame.o[0], y = p[2] - s.frame.o[2];
  return x <= 0 || y <= 0 || x >= s.frame.w || y >= s.frame.h ? 1 : lightLeft(s, x, y);
}
/** The part of the floor that shadows of these objects can reach. */
export function floorFrame(y: number, frames: Frame[], light: Vec3 | null): Frame | null {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  const take = (x: number, z: number, m: number) => { x0 = Math.min(x0, x - m); x1 = Math.max(x1, x + m); z0 = Math.min(z0, z - m); z1 = Math.max(z1, z + m); };
  for (const f of frames) for (const [a, b] of [[0, 0], [f.w, 0], [f.w, f.h], [0, f.h]]) {
    const p: Vec3 = [f.o[0] + f.u[0] * a + f.v[0] * b, f.o[1] + f.u[1] * a + f.v[1] * b, f.o[2] + f.u[2] * a + f.v[2] * b], h = p[1] - y;
    if (h < -1) continue;
    take(p[0], p[2], 60 + h * 0.8);
    if (light && light[1] > p[1] + 1) { const t = (y - light[1]) / (p[1] - light[1]); take(light[0] + (p[0] - light[0]) * t, light[2] + (p[2] - light[2]) * t, 60 + h * 0.5); }
  }
  if (!(x1 > x0)) return null;
  const lim = 9000; x0 = Math.max(x0, -lim); x1 = Math.min(x1, lim); z0 = Math.max(z0, -lim); z1 = Math.min(z1, lim);
  return { o: [x0, y, z0], u: [1, 0, 0], v: [0, 0, 1], n: [0, 1, 0], w: x1 - x0, h: z1 - z0 };
}

/** Enlarges the grid over the whole picture. */
function spread(T: Target, c: Float32Array, nx: number): void {
  const row = new Float32Array(nx * 4), w = T.w, px = T.px;
  for (let y = 0; y < T.h; y++) {
    const v = (y + 0.5) / STEP, j = v | 0, t = v - j, o = j * nx * 4, n = o + nx * 4;
    for (let i = 0; i < row.length; i++) row[i] = (c[o + i] * (1 - t) + c[n + i] * t) * 256;
    const noise = (y & 63) << 6;
    for (let i = 0, x = 0; x < w; i += 4) {
      const dr = (row[i + 4] - row[i]) / STEP, dg = (row[i + 5] - row[i + 1]) / STEP, db = (row[i + 6] - row[i + 2]) / STEP, da = (row[i + 7] - row[i + 3]) / STEP;
      let r = row[i] + dr / 2, g = row[i + 1] + dg / 2, b = row[i + 2] + db / 2, a = row[i + 3] + da / 2;
      for (let e = Math.min(w, x + STEP); x < e; x++, r += dr, g += dg, b += db, a += da) {
        const d = DITHER[noise | (x & 63)];
        px[y * w + x] = ((r + d) >> 8) | (((g + d) >> 8) << 8) | (((b + d) >> 8) << 16) | (((a + d) >> 8) << 24);
      }
    }
  }
}

/** Lays a half-size picture over the full one. */
export function overlayHalf(T: Target, half: Target, rows: [number, number], strength: number): void {
  const k = Math.round(strength * 256), W = half.w, H = half.h, s = half.px;
  for (let y = Math.max(0, rows[0]); y <= Math.min(T.h - 1, rows[1]); y++) {
    const v = (y + 0.5) / 2 - 0.5, y0 = Math.max(0, Math.min(H - 1, Math.floor(v))), y1 = Math.min(H - 1, y0 + 1), fy = y & 1 ? 64 : 192, gy = 256 - fy, o0 = y0 * W, o1 = y1 * W, o = y * T.w;
    for (let x = 0; x < T.w; x++) {
      const i = Math.max(0, (x - 1) >> 1), n = Math.min(W - 1, i + 1), a = s[o0 + i], b = s[o0 + n], c = s[o1 + i], e = s[o1 + n];
      if (!a && !b && !c && !e) continue;
      const fx = x & 1 ? 64 : 192, gx = 256 - fx;
      const mix = (p: number, q: number, f: number, g: number) => ((Math.imul(p, g) + Math.imul(q, f)) >>> 8) & MASK;
      let rb = mix(mix(a & MASK, b & MASK, fx, gx), mix(c & MASK, e & MASK, fx, gx), fy, gy), ag = mix(mix((a >>> 8) & MASK, (b >>> 8) & MASK, fx, gx), mix((c >>> 8) & MASK, (e >>> 8) & MASK, fx, gx), fy, gy);
      rb = (Math.imul(rb, k) >>> 8) & MASK; ag = (Math.imul(ag, k) >>> 8) & MASK;
      const al = ag >>> 16, ia = 256 - (al + (al >> 7)), d = T.px[o + x];
      T.px[o + x] = (rb + (((Math.imul(d & MASK, ia) + 0x800080) >>> 8) & MASK)) | ((ag + (((Math.imul((d >>> 8) & MASK, ia) + 0x800080) >>> 8) & MASK)) << 8);
    }
  }
}
