/**
 * Light on surfaces. An interface seen squarely keeps its exact colours whatever the lights do; as it turns away it
 * dims and picks up a sheen from the lamps. Solid bodies (device edges) are lit like metal in a small studio.
 */
import type { Scene3DClip, Vec3 } from '@cut/core';
import { parseColour } from '../colour.ts';
import { at3, dot, sub, unit, type Camera, type Frame } from './math.ts';
import type { Shade } from './fill.ts';
import { lightLeft, type ShadowMap } from './shadow.ts';

export interface Lamp { dir: Vec3; pos: Vec3 | null; power: number; rgb: Vec3; rim: boolean }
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
export function surfaceShade(f: Frame, cam: Camera, l: Lights, shadow: ShadowMap | null, o: { gloss: number; lit: boolean; fade?: (x: number, y: number) => number; /** Where this rectangle starts on the surface the shadows were worked out for. */ dx: number; dy: number }): ((x: number, y: number, out: Shade) => void) | null {
  const back = dot(sub(cam.pos, f.o), f.n) < 0, n: Vec3 = back ? [-f.n[0], -f.n[1], -f.n[2]] : f.n;
  const turned = 1 + dot(n, cam.fwd), front = facing(l, [0, 0, 1]);
  const dim = o.lit && !l.none ? 1 - 0.85 * ramp(turned / 0.1) * (1 - Math.min(1, facing(l, n) / front)) : 1;
  const sheen = o.lit && !l.none ? o.gloss * ramp(turned / 0.02) : 0, lamps = sheen > 0.001 ? l.lamps.filter((x) => dot(n, x.dir) > 0) : [];
  const fade = o.fade;
  if (!shadow && !lamps.length && dim > 0.999 && !fade) return null;
  return (x, y, out) => {
    out.m = shadow ? dim * lightLeft(shadow, x + o.dx, y + o.dy) : dim;
    out.s = 0;
    out.a = fade ? fade(x, y) : 1;
    if (!lamps.length) return;
    const p = at3(f, x, y), v = unit(sub(cam.pos, p));
    let s = 0;
    for (const a of lamps) {
      const d = a.pos ? unit(sub(a.pos, p)) : a.dir, h = unit([v[0] + d[0], v[1] + d[1], v[2] + d[2]]), c = Math.max(0, dot(n, h)), c2 = c * c, c8 = c2 * c2 * c2 * c2, c32 = c8 * c8 * c8 * c8;
      s += a.power * (0.16 * c8 * c2 * c2 + 0.5 * c32 * c32 * c8);
    }
    out.s = Math.min(0.6, s * sheen);
  };
}

/** The dim studio that shiny edges reflect: darker below, a soft strip overhead, and the lamps themselves. */
export function studio(l: Lights, d: Vec3, out: Vec3): void {
  const up = d[1] * 0.5 + 0.5, strip = Math.exp(-(((d[1] - 0.62) / 0.16) ** 2)) * 0.5, side = Math.exp(-(((Math.abs(d[0]) - 0.86) / 0.1) ** 2)) * 0.32, base = l.ambient * (0.1 + 0.4 * up * up) + (strip + side) * Math.min(1, l.ambient + 0.4);
  out[0] = out[1] = out[2] = base;
  for (const a of l.lamps) {
    const c = Math.max(0, dot(d, a.dir)), c4 = c * c * c * c, g = a.power * (0.9 * c4 * c4 * c4 + 0.12 * c);
    out[0] += (g * a.rgb[0]) / 255; out[1] += (g * a.rgb[1]) / 255; out[2] += (g * a.rgb[2]) / 255;
  }
}
/** Light arriving on a dull surface. */
export function wash(l: Lights, n: Vec3, out: Vec3): void {
  const base = l.ambient * (0.7 + 0.3 * n[1]);
  out[0] = out[1] = out[2] = base;
  for (const a of l.lamps) { const g = a.power * Math.max(0, dot(n, a.dir)); out[0] += (g * a.rgb[0]) / 255; out[1] += (g * a.rgb[1]) / 255; out[2] += (g * a.rgb[2]) / 255; }
}
