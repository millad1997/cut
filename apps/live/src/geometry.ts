/** Where the film and the live window go. All numbers are CSS px inside the stage. */
import type { Placement } from '@cut/livekit/manifest.ts';

export interface Size { width: number; height: number }
export interface Box { x: number; y: number; w: number; h: number }
/** How the live window lies on the stage. It keeps its own size; the rest is one transform and one clip. */
export interface Pose { x: number; y: number; scale: number; rotation: number; /** top, right, bottom, left, in the window's own px. */ clip: [number, number, number, number]; radius: number }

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
  };
}

/** A size that is comfortable to use: as large as the stage allows, never larger than life. Whole pixels keep its edges clean. */
export function openPose(win: Size, area: Box): Pose {
  const scale = Math.floor(contain(win, area, 1).w) / win.width, w = win.width * scale, h = win.height * scale;
  return { x: Math.round(area.x + (area.w - w) / 2), y: Math.round(area.y + (area.h - h) / 2), scale, rotation: 0, clip: [0, 0, 0, 0], radius: 8 / scale };
}
/** For a page made for a big screen on a small one: large enough to hit things, with the stage scrolling. */
export const largePose = (win: Size, area: Box): Pose => { const s = Math.min(1, Math.max(0.8, area.w / win.width)); return { x: area.x, y: area.y, scale: s, rotation: 0, clip: [0, 0, 0, 0], radius: 8 / s }; };

export const poseStyle = (p: Pose): { transform: string; clipPath: string } => ({ transform: `translate(${p.x}px, ${p.y}px) rotate(${p.rotation}deg) scale(${p.scale})`, clipPath: `inset(${p.clip.map((n) => `${n}px`).join(' ')} round ${p.radius}px)` });
