/**
 * Light on surfaces. An interface seen squarely keeps its exact colours whatever the lights do; as it turns away it
 * dims and picks up a sheen from the lamps. Solid bodies (device edges) are lit like metal in a small studio.
 */
import type { Scene3DClip, Vec3 } from '@cut/core';
import { parseColour } from '../colour.ts';
import { dot, sub, unit, type Camera, type Frame } from './math.ts';
import type { Surface3D } from './fill.ts';
import type { ShadowMap } from './shadow.ts';

export interface Lamp { dir: Vec3; pos: Vec3; power: number; rgb: Vec3; rim: boolean }
export interface Lights { ambient: number; lamps: Lamp[]; /** The lamp that casts shadows. */ key: Lamp | null; /** Average lamp colour, for sheens. */ tint: Vec3; none: boolean }
const DEFAULTS: Record<string, Vec3> = { key: [-900, 1400, 1600], rim: [900, 900, -1200] };

export function readLights(list: Scene3DClip['lights']): Lights {
  let ambient = 0;
  const lamps: Lamp[] = [];
  for (const l of list) {
    if (l.type === 'ambient') { ambient += l.intensity; continue; }
    const pos = l.pos ?? DEFAULTS[l.type], c = parseColour(l.color);
    lamps.push({ pos, dir: unit(pos), power: l.intensity, rgb: [c[0], c[1], c[2]], rim: l.type === 'rim' });
  }
  const keys = lamps.filter((l) => !l.rim), sum = lamps.reduce((s, l) => s + l.power, 0) || 1;
  const tint = [0, 1, 2].map((i) => (lamps.length ? lamps.reduce((s, l) => s + l.rgb[i] * l.power, 0) / sum : 255)) as Vec3;
  return { ambient: ambient || (lamps.length ? 0.35 : 1), lamps, key: keys.sort((a, b) => b.power - a.power)[0] ?? null, tint, none: !list.length };
}

/** Share of the light on a front-facing surface that comes from the key lamp: how dark its shadow is. */
export const keyShare = (l: Lights): number => { if (!l.key) return 0; const k = l.key.power * Math.max(0.2, l.key.dir[2]); return Math.min(0.8, k / (k + l.ambient)); };

const facing = (l: Lights, n: Vec3): number => { let s = l.ambient; for (const x of l.lamps) s += x.power * (x.rim ? 0.4 : 1) * Math.max(0, dot(n, x.dir)); return s; };
const ramp = (t: number): number => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

/** Returns null when the surface needs no shading at all. */
export function surfaceLight(f: Frame, cam: Camera, l: Lights, o: { gloss: number; lit: boolean; shadow: ShadowMap | null; dx: number; dy: number; fade: Surface3D['fade'] }): Surface3D | null {
  const back = dot(sub(cam.pos, f.o), f.n) < 0, n: Vec3 = back ? [-f.n[0], -f.n[1], -f.n[2]] : f.n;
  const turned = 1 + dot(n, cam.fwd), front = facing(l, [0, 0, 1]);
  const dim = o.lit && !l.none ? 1 - 0.85 * ramp(turned / 0.1) * (1 - Math.min(1, facing(l, n) / front)) : 1;
  const sheen = o.lit && !l.none ? o.gloss * ramp(turned / 0.02) : 0, lamps = sheen > 0.001 ? l.lamps.filter((x) => dot(n, x.dir) > 0) : [];
  if (!o.shadow && !lamps.length && dim > 0.999 && !o.fade) return null;
  return { frame: { ...f, n }, eye: cam.pos, dim, sheen, lamps, shadow: o.shadow, dx: o.dx, dy: o.dy, fade: o.fade };
}

/** Lamps as the kernel reads them: position, power, squared distance, colour 0–1. */
export const lampBlock = (l: Lights): number[] => l.lamps.flatMap((x) => [...x.pos, x.power, dot(x.pos, x.pos), x.rgb[0] / 255, x.rgb[1] / 255, x.rgb[2] / 255]);
