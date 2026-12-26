/**
 * Paints one flat rectangle, seen in perspective, into a picture buffer.
 *
 * Work goes in runs of sixteen pixels that start on multiples of sixteen. The position on the plane is exact at both ends of
 * a run and linear between them. Each pixel is the average of several filtered reads spread over the area it covers, taken
 * from the picture size where that area is about two pixels wide: sharp enough for interface text, dense enough not to
 * shimmer. Focus blur uses the same reads, spread over a disc. A picture that lands exactly pixel on pixel is copied unchanged.
 * The loops are in kernel/kernel.c; this file hands them their numbers.
 */
import type { Vec3 } from '@cut/core';
import { open } from './kernel.ts';
import type { Frame, PlaneMap, Pt } from './math.ts';
import type { Texture } from './pixels.ts';
import type { ShadowMap } from './shadow.ts';

/** `at` is the address of the first pixel. */
export interface Target { w: number; h: number; at: number }
/** How light falls on a surface. */
export interface Surface3D {
  frame: Frame; eye: Vec3;
  /** 1 = its own colours, less = darker. */
  dim: number;
  /** Strength of the lamps' sheen. */
  sheen: number; lamps: { pos: Vec3; power: number }[];
  shadow: ShadowMap | null; /** Where this rectangle starts on the surface the shadows belong to. */ dx: number; dy: number;
  /** Fades out with height over a floor: a·x + b·y + c is the height. */
  fade: { a: number; b: number; c: number; over: number } | null;
}
export interface Fill {
  map: PlaneMap;
  /** Size and corner radius in plane units. */
  w: number; h: number; r: number;
  /** Convex outline on screen, already limited to what is in front of the camera; may reach past the edges to leave room for soft ones. */
  screen: Pt[];
  tex: Texture | null;
  /** Packed colour when there is no picture. */
  color: number;
  /** Plane units → picture pixels: u = ox + x·sx, v = oy + y·sy. */
  uv: [ox: number, oy: number, sx: number, sy: number];
  opacity: number;
  /** Packed colour of the sheen. */
  tint: number;
  light: Surface3D | null;
  /** Straight cuts without smoothing: a·x + b·y + c ≥ 0. Two halves of one surface meet exactly. */
  cuts: [number, number, number][];
  /** Focus blur radius in pixels is `blur`·|1 − focus·iz| + `soft`. */
  blur: number; focus: number; soft: number;
  /** Reads per side of a pixel: 4 for finished pictures, 1 for quick ones. */
  probes: number;
}

export function fill(T: Target, f: Fill): void {
  if (f.screen.length < 3 || f.opacity <= 0.002) return;
  const k = open(), d = k.doubles, m = f.map, l = f.light, s = l?.shadow ?? null;
  let i = k.params / 8;
  const put = (...v: number[]) => { for (const x of v) d[i++] = x; };
  put(T.at, T.w, T.h, m.zx, m.zy, m.z0, m.au, m.ux, m.uy, m.u0, m.av, m.vx, m.vy, m.v0);
  put(f.w, f.h, f.r, ...f.uv, f.opacity, f.blur, f.focus, f.soft, f.probes, f.color, f.tint, l ? 1 : 0);
  if (l) put(l.dim, l.sheen, ...l.frame.o, ...l.frame.u, ...l.frame.v, ...l.frame.n, ...l.eye); else i += 17;
  put(s?.at ?? 0, s?.nx ?? 0, s?.ny ?? 0, s?.cell ?? 1, l?.dx ?? 0, l?.dy ?? 0, l?.fade?.a ?? 0, l?.fade?.b ?? 0, l?.fade?.c ?? 0, l?.fade?.over ?? 0);
  const lamps = l?.lamps.slice(0, 8) ?? [], cuts = f.cuts.slice(0, 6), corners = f.screen.slice(0, 24);
  put(lamps.length); for (const a of lamps) put(...a.pos, a.power);
  put(cuts.length); for (const c of cuts) put(...c);
  put(corners.length); for (const c of corners) put(...c);
  put(f.tex?.levels.length ?? 0); for (const t of f.tex?.levels ?? []) put(t.at, t.w, t.h);
  k.fill(k.params);
}
