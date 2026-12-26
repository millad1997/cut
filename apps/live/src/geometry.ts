/** Where the film and the live window go. All numbers are CSS px inside the stage. */
import type { Placement } from '@cut/livekit/manifest.ts';
import { between, fromCorners, landing, type Mat3, type Quad } from '@cut/livekit/perspective.ts';

export interface Size { width: number; height: number }
export interface Box { x: number; y: number; w: number; h: number }
/** How the live window lies on the stage. It keeps its own size; the rest is one transform and one clip. */
export interface Pose { x: number; y: number; scale: number; rotation: number; /** top, right, bottom, left, in the window's own px. */ clip: [number, number, number, number]; radius: number; /** Set while a camera sees the window at an angle; then it decides alone where the window lies. */ matrix?: Mat3 }

export function contain(s: Size, area: Box, most = Infinity): Box & { scale: number } {
  const scale = Math.max(0.01, Math.min(area.w / s.width, area.h / s.height, most)), w = s.width * scale, h = s.height * scale;
  return { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h, scale };
}

/** Lays the window exactly over the page as the film shows it, camera view, rounding and rotation included. */
export function alignedPose(film: Box, video: Size, p: Placement, win: Size): Pose {
  const k = film.w / video.width, { view: v, box: b } = p, scale = (k * b.w) / v[2], a = (b.rotation * Math.PI) / 180;
  const mx = (v[0] + v[2] / 2) * scale, my = (v[1] + v[3] / 2) * scale;
  return {
    x: film.x + k * b.cx - (mx * Math.cos(a) - my * Math.sin(a)), y: film.y + k * b.cy - (mx * Math.sin(a) + my * Math.cos(a)), scale, rotation: b.rotation,
    clip: [v[1], win.width - v[0] - v[2], win.height - v[1] - v[3], v[0]].map((n) => Math.max(0, n)) as Pose['clip'], radius: (k * b.radius) / scale,
    ...(p.quad && { matrix: fromCorners(v, p.quad.map(([x, y]) => [film.x + k * x, film.y + k * y]) as Quad) }),
  };
}
const matrixOf = (p: Pose): Mat3 => { if (p.matrix) return p.matrix; const a = (p.rotation * Math.PI) / 180, c = Math.cos(a) * p.scale, s = Math.sin(a) * p.scale; return [c, -s, p.x, s, c, p.y, 0, 0, 1]; };
/** The poses on the way between two, evenly spaced. The visible part keeps straight sides and its corners travel in straight lines. */
export function wayBetween(from: Pose, to: Pose, win: Size, steps: number): Pose[] {
  const shown = (c: Pose['clip']): [number, number, number, number] => [c[3], c[0], win.width - c[1] - c[3], win.height - c[0] - c[2]], a = landing(matrixOf(from), shown(from.clip)), b = landing(matrixOf(to), shown(to.clip));
  return Array.from({ length: steps + 1 }, (_, i) => {
    if (i === 0) return from;
    if (i === steps) return to;
    const t = i / steps, mix = (p: number, q: number) => p + (q - p) * t, clip = from.clip.map((n, j) => mix(n, to.clip[j])) as Pose['clip'];
    return { x: 0, y: 0, rotation: 0, scale: mix(from.scale, to.scale), clip, radius: mix(from.radius, to.radius), matrix: fromCorners(shown(clip), between(a, b, t)) };
  });
}

/** A size that is comfortable to use: as large as the stage allows, never larger than life. Whole pixels keep its edges clean. */
export function openPose(win: Size, area: Box): Pose {
  const scale = Math.floor(contain(win, area, 1).w) / win.width, w = win.width * scale, h = Math.floor(win.height * scale);
  return { x: Math.round(area.x + (area.w - w) / 2), y: Math.round(area.y + (area.h - h) / 2), scale, rotation: 0, clip: [0, 0, win.height - h / scale, 0], radius: 8 / scale };
}
/** For a page made for a big screen on a small one: large enough to hit things. The stage scrolls, starting where the action is. */
export function largePose(win: Size, area: Box, focus: [number, number]): { pose: Pose; scroll: [number, number] } {
  const scale = Math.min(1, Math.max(0.8, area.w / win.width)), to = (size: number, room: number, f: number) => Math.round(Math.max(0, Math.min(size * scale - room, f * scale - room / 2)));
  return { pose: { x: area.x, y: area.y, scale, rotation: 0, clip: [0, 0, 0, 0], radius: 8 / scale }, scroll: [to(win.width, area.w, focus[0]), to(win.height, area.h, focus[1])] };
}
export const shifted = (p: Pose, [dx, dy]: [number, number]): Pose => ({ ...p, x: p.x - dx, y: p.y - dy });

/** The transform belongs to the window, the clip to what is in it, so that the window can cast a shadow. */
export const poseTransform = (p: Pose): string => {
  if (!p.matrix) return `translate(${p.x}px, ${p.y}px) rotate(${p.rotation}deg) scale(${p.scale})`;
  const [a, b, c, d, e, f, g, h, i] = p.matrix.map((n) => n / p.matrix![8]);
  return `matrix3d(${[a, d, 0, g, b, e, 0, h, 0, 0, 1, 0, c, f, 0, i].join(',')})`;
};
export const poseClip = (p: Pose): string => `inset(${p.clip.map((n) => `${n}px`).join(' ')} round ${p.radius}px)`;
