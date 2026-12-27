/**
 * Camera moves as a person would direct them: where to look, how much to see, from which side. Poses are joined by one
 * smooth path (it never stops at a pose unless told to) and written as keys on every second frame, ready to edit.
 */
import type { Anim, Scene3DClip, Vec3 } from '@cut/core';
import { keys } from '@cut/core';
import { makeCamera, toScreen } from '@cut/renderer/scene3d/math.ts';

export interface Pose {
  /** Frame inside the shot. */
  f: number;
  /** Point looked at, world units. */
  at: Vec3;
  /** Width of the world seen at that point. */
  see: number;
  /** Degrees: + looks from the right, + looks from above. */
  yaw?: number; pitch?: number; roll?: number; fov?: number;
  /** Lens width; 0 = everything sharp. */
  lens?: number;
  /** Point in focus; default is the point looked at. */
  focus?: Vec3;
  /** Comes to rest here instead of passing through. */
  stop?: boolean;
  /** Share of the usual speed with which it passes through, 0–1. */
  slow?: number;
}
type Channel = [x: number, y: number, z: number, see: number, yaw: number, pitch: number, roll: number, fov: number, lens: number, fx: number, fy: number, fz: number];
const channels = (p: Pose): Channel => { const q = p.focus ?? p.at; return [...p.at, Math.log(p.see), p.yaw ?? 0, p.pitch ?? 0, p.roll ?? 0, p.fov ?? 30, p.lens ?? 0, ...q]; };

/** Where the camera stands to see `see` units across a frame of this shape. */
export function stand(c: { at: Vec3; see: number; yaw: number; pitch: number; fov: number }, aspect: number): Vec3 {
  const d = c.see / aspect / 2 / Math.tan((c.fov * Math.PI) / 360), y = (c.yaw * Math.PI) / 180, p = (c.pitch * Math.PI) / 180;
  return [c.at[0] + Math.sin(y) * Math.cos(p) * d, c.at[1] + Math.sin(p) * d, c.at[2] + Math.cos(y) * Math.cos(p) * d];
}

/** Values at frame `f` on the smooth path through the poses. */
export function poseAt(poses: Pose[], f: number): Channel {
  const n = poses.length;
  if (n === 1 || f <= poses[0].f) return channels(poses[0]);
  if (f >= poses[n - 1].f) return channels(poses[n - 1]);
  let i = 0;
  while (f >= poses[i + 1].f) i++;
  const a = channels(poses[i]), b = channels(poses[i + 1]), span = poses[i + 1].f - poses[i].f, t = (f - poses[i].f) / span;
  /** Speed through pose k: none at a stop and at turning points, otherwise the mean of both sides, held back so that nothing overshoots. */
  const slope = (k: number, c: number): number => {
    if (k === 0 || k === n - 1 || poses[k].stop) return 0;
    const v = channels(poses[k])[c], p = (v - channels(poses[k - 1])[c]) / (poses[k].f - poses[k - 1].f), q = (channels(poses[k + 1])[c] - v) / (poses[k + 1].f - poses[k].f);
    return p * q <= 0 ? 0 : ((2 * p * q) / (p + q)) * (poses[k].slow ?? 1);
  };
  const h = (c: number): number => { const t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * a[c] + (t3 - 2 * t2 + t) * span * slope(i, c) + (3 * t2 - 2 * t3) * b[c] + (t3 - t2) * span * slope(i + 1, c); };
  return a.map((_, c) => h(c)) as Channel;
}

/**
 * The nearest pose from a given side that holds all the points, with `room` as the share of the frame kept free at each
 * edge. `place` moves the group inside the frame: −1 left or bottom, 0 middle, 1 right or top, as far as there is space.
 */
export function holdAll(points: Vec3[], side: { yaw: number; pitch: number; fov?: number }, aspect: number, room = 0.08, place: [number, number] = [0, 0]): Pick<Pose, 'at' | 'see' | 'yaw' | 'pitch' | 'fov'> {
  const fov = side.fov ?? 30, W = 1000 * aspect, H = 1000;
  let at = [0, 1, 2].map((i) => (Math.min(...points.map((p) => p[i])) + Math.max(...points.map((p) => p[i]))) / 2) as Vec3, see = Math.max(1, ...points.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]))) * 2.4;
  for (let i = 0; i < 24; i++) {
    const cam = makeCamera(stand({ at, see, yaw: side.yaw, pitch: side.pitch, fov }, aspect), at, fov, 0, W, H, null, 0), s = points.map((p) => toScreen(cam, p));
    if (s.some((q) => q[2] < 1)) { see *= 1.5; continue; }
    const x0 = Math.min(...s.map((q) => q[0])), x1 = Math.max(...s.map((q) => q[0])), y0 = Math.min(...s.map((q) => q[1])), y1 = Math.max(...s.map((q) => q[1])), k = Math.max((x1 - x0) / (W * (1 - room * 2)), (y1 - y0) / (H * (1 - room * 2)));
    const free = [W * (1 - room * 2) - (x1 - x0) / k, H * (1 - room * 2) - (y1 - y0) / k], unitPx = see / W, dx = ((x0 + x1) / 2 - W / 2 - (place[0] * free[0]) / 2) * unitPx, dy = (H / 2 - (y0 + y1) / 2 - (place[1] * free[1]) / 2) * unitPx;
    at = [at[0] + cam.right[0] * dx + cam.up[0] * dy, at[1] + cam.right[1] * dx + cam.up[1] * dy, at[2] + cam.right[2] * dx + cam.up[2] * dy];
    see *= 1 + (k - 1) * 0.8;
    if (Math.abs(k - 1) < 0.002 && Math.hypot(dx, dy) < see * 0.001) break;
  }
  return { at, see, yaw: side.yaw, pitch: side.pitch, fov };
}

export function shoot(poses: Pose[], duration: number, aspect: number, o: { blur?: Scene3DClip['camera']['motionBlur']; step?: number; ease?: (t: number) => number } = {}): Scene3DClip['camera'] {
  const step = o.step ?? 2, pos: [number, Vec3][] = [], target: [number, Vec3][] = [], roll: [number, number][] = [], fov: [number, number][] = [], lens: [number, number][] = [], focus: [number, number][] = [];
  const r = (v: number, d = 1000) => Math.round(v * d) / d;
  for (let f = 0; ; f = Math.min(duration, f + step)) {
    const c = poseAt(poses, f), at: Vec3 = [c[0], c[1], c[2]], eye = stand({ at, see: Math.exp(c[3]), yaw: c[4], pitch: c[5], fov: c[7] }, aspect);
    const view = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]], l = Math.hypot(...view), depth = ((c[9] - eye[0]) * view[0] + (c[10] - eye[1]) * view[1] + (c[11] - eye[2]) * view[2]) / l;
    pos.push([f, eye.map((v) => r(v)) as Vec3]); target.push([f, at.map((v) => r(v)) as Vec3]); roll.push([f, r(c[6])]); fov.push([f, r(c[7])]); lens.push([f, r(Math.max(0, c[8]))]); focus.push([f, r(depth)]);
    if (f >= duration) break;
  }
  const same = <T,>(list: [number, T][]) => list.every((x) => JSON.stringify(x[1]) === JSON.stringify(list[0][1]));
  const put = <T,>(list: [number, T][]): Anim<T> => (same(list) ? list[0][1] : keys(...list.map(([f, v]) => [f, v, 'linear'] as [number, T, 'linear'])));
  const sharp = lens.every((x) => x[1] === 0);
  return { pos: put(pos), target: put(target), fov: put(fov), roll: put(roll), aperture: sharp ? 0 : put(lens), ...(sharp ? {} : { focus: put(focus) }), ...(o.blur ? { motionBlur: o.blur } : {}) } as Scene3DClip['camera'];
}
