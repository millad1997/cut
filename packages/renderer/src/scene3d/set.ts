/**
 * The room: a backdrop that curves into the floor, lit by the same lamps as the objects. Everything here is soft, so it is
 * worked out on every fourth pixel and enlarged with a trace of noise that hides colour steps.
 */
import type { Vec3 } from '@cut/core';
import { parseColour } from '../colour.ts';
import { dot, ray, sub, type Camera, type Frame } from './math.ts';
import type { Target } from './fill.ts';
import type { Lights } from './light.ts';
import { alloc, open, release } from './kernel.ts';
import { pack, srgbTable, toLinear } from './pixels.ts';
import type { ShadowMap } from './shadow.ts';

export interface Room { background: string | null; floor: { y: number; reflect: number; fade: number; color: string | null } | null }
const STEP = 4;
const linear = (c: string): Vec3 => { const p = parseColour(c); return [toLinear(p[0]), toLinear(p[1]), toLinear(p[2])]; };

/** Paints the whole target. Without a background only shadows on the floor are drawn, on a clear picture. */
export function drawRoom(T: Target, cam: Camera, room: Room, lights: Lights, shadow: ShadowMap | null): void {
  const bg = room.background ? linear(room.background) : null, floor = room.floor, ground = floor?.color ? linear(floor.color) : bg, k = open(), all = k.words.subarray(T.at / 4, T.at / 4 + T.w * T.h);
  if (bg && lights.none && !floor) { all.fill(pack(...parseColour(room.background!))); return; }
  if (!bg && !(shadow && floor)) { all.fill(0); return; }
  const nx = Math.ceil(T.w / STEP) + 2, ny = Math.ceil(T.h / STEP) + 2, cells = alloc(nx * ny * 16), d0 = ray(cam, 0, 0), dark: Vec3 = [0, 0, 0];
  const p = [
    cells, nx, ny, bg ? 1 : 0, ground ? 1 : 0, lights.none ? 0 : 1, floor ? 1 : 0, floor?.y ?? 0, floor?.reflect ?? 0, 1400 + 3.2 * (floor?.fade ?? 600), ...(bg ?? dark), ...(ground ?? dark), ...cam.pos,
    ...d0, ...sub(ray(cam, STEP, 0), d0), ...sub(ray(cam, 0, STEP), d0), shadow?.at ?? 0, shadow?.nx ?? 0, shadow?.ny ?? 0, shadow?.cell ?? 1, shadow?.frame.o[0] ?? 0, shadow?.frame.o[2] ?? 0, 0.004, srgbTable(),
    lights.lamps.length, ...lights.lamps.flatMap((l) => [...l.pos, l.power, dot(l.pos, l.pos), l.rgb[0] / 255, l.rgb[1] / 255, l.rgb[2] / 255]),
  ];
  k.doubles.set(p, k.params / 8);
  k.room(k.params);
  k.enlarge(cells, nx, T.at, T.w, T.h);
  release(cells);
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
