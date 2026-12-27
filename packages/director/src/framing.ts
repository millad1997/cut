/**
 * Camera work over a captured page. A view is [centreX, centreY, visibleWidth] in CSS pixels, exactly what a capture clip's
 * `view` takes. The rules: text a viewer must read is at least 34 px tall on a 1080-wide canvas, and the camera is still
 * before anyone is asked to read.
 */
import { at, mapTime, type Capture, type CaptureClip, type Ease, type Rect, type Vec3 } from '@cut/core';

/** Smallest font size, in canvas px at 1080 wide, that reads comfortably on a phone held normally. */
export const MIN_TEXT_PX = 34;

export function unionRect(rects: Rect[]): Rect {
  if (!rects.length) throw new Error('There is nothing to frame: no rectangles were given.');
  const x = Math.min(...rects.map((r) => r[0])), y = Math.min(...rects.map((r) => r[1]));
  return [x, y, Math.max(...rects.map((r) => r[0] + r[2])) - x, Math.max(...rects.map((r) => r[1] + r[3])) - y];
}

export interface ViewOptions {
  /** Breathing room around the target, CSS px. */
  pad?: number;
  /** Never closer than this many CSS px across: keeps some context and avoids magnifying past the capture's sharpness. */
  minWidth?: number;
  maxWidth?: number;
  /** Capture viewport. When given, the camera stays on the page instead of showing matte. */
  page?: { width: number; height: number };
  /** Part of the box, in the box's own px, that is clear of captions and app buttons. The target is centred there. */
  stage?: Rect;
}

/** The camera that shows the target(s) as large as the box allows. */
export function viewFor(target: Rect | Rect[], box: [number, number], o: ViewOptions = {}): Vec3 {
  const r = unionRect(Array.isArray(target[0]) ? (target as Rect[]) : [target as Rect]);
  const [bw, bh] = box;
  const [sx, sy, sw, sh] = o.stage ?? [0, 0, bw, bh];
  const pad = o.pad ?? 20;
  // Fit the padded target inside the clear part of the box, then express that as the width across the whole box.
  const scale = Math.min(sw / (r[2] + pad * 2), sh / (r[3] + pad * 2));
  let width = bw / scale;
  const pageMax = o.page ? Math.min(o.page.width, (o.page.height * bw) / bh) : Infinity;
  width = Math.min(Math.max(width, o.minWidth ?? 0), o.maxWidth ?? Infinity, pageMax);
  const px = bw / width;
  let cx = r[0] + r[2] / 2 - (sx + sw / 2 - bw / 2) / px;
  let cy = r[1] + r[3] / 2 - (sy + sh / 2 - bh / 2) / px;
  if (o.page) {
    const hw = width / 2, hh = (width * bh) / bw / 2;
    cx = clamp(cx, hw, o.page.width - hw);
    cy = clamp(cy, hh, o.page.height - hh);
  }
  return [round(cx), round(cy), round(width)];
}
const clamp = (v: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
const round = (v: number) => Math.round(v * 100) / 100;

/** The whole page as the box can show it: full width where possible, otherwise full height. */
export const wholePage = (page: { width: number; height: number }, box: [number, number]): Vec3 => viewFor([0, 0, page.width, page.height], box, { pad: 0, page });

/** Where a CSS rectangle lands on the canvas for a given camera and box. */
export function project(rect: Rect, view: Vec3, box: Rect): Rect {
  const s = box[2] / view[2];
  return [box[0] + box[2] / 2 + (rect[0] - view[0]) * s, box[1] + box[3] / 2 + (rect[1] - view[1]) * s, rect[2] * s, rect[3] * s];
}

/** Where a page rectangle (or a tracked element) sits on the canvas at a clip-relative frame, camera move included. */
export function captureRect(clip: CaptureClip, target: { rect?: Rect; anchorId?: string }, capture: Capture | undefined, frame: number, fps: number): Rect | null {
  const track = target.rect ? undefined : capture?.anchors.find((a) => a.id === target.anchorId)?.track, sec = mapTime(clip.timeMap, frame);
  const rect = target.rect ?? track?.findLast((k) => k.t <= sec + 1e-6)?.rect;
  if (!rect) return null;
  const c = { fps, duration: clip.duration }, x = at(clip.transform.x, frame, c), y = at(clip.transform.y, frame, c);
  return project(rect, at(clip.view, frame, c), [x - clip.box[0] / 2, y - clip.box[1] / 2, clip.box[0], clip.box[1]]);
}

export interface Legibility { px: number; /** Points on a 390 pt wide phone. */ pt: number; ok: boolean; note: string }
/** How large page text of `cssPx` appears to someone holding a phone. */
export function legibility(cssPx: number, view: Vec3, boxWidth: number, canvasWidth = 1080): Legibility {
  return phoneSize((cssPx * boxWidth) / view[2], canvasWidth);
}
/** The same estimate for type drawn directly on the canvas. */
export function phoneSize(px: number, canvasWidth = 1080): Legibility {
  const at1080 = (px * 1080) / canvasWidth, pt = (at1080 * 390) / 1080;
  const ok = at1080 >= MIN_TEXT_PX;
  return { px: round(at1080), pt: round(pt), ok, note: ok ? `about ${pt.toFixed(0)} pt on a phone` : `only about ${pt.toFixed(0)} pt on a phone; ${MIN_TEXT_PX} px (${((MIN_TEXT_PX * 390) / 1080).toFixed(0)} pt) is the smallest comfortable size` };
}

/**
 * Cameras for reading `rects`. One view when everything is legible at once, otherwise the fewest consecutive groups that are,
 * so a wide table becomes a pan and not a smudge. `textPx` is the smallest CSS font size that has to be read.
 */
export function viewsFor(rects: Rect[], box: [number, number], o: ViewOptions & { textPx: number; canvasWidth?: number }): Vec3[] {
  const limit = (o.textPx * box[0] * 1080) / (MIN_TEXT_PX * (o.canvasWidth ?? 1080));
  const fits = (g: Rect[]) => viewFor(g, box, { ...o, page: undefined, minWidth: 0 })[2] <= limit + 0.01;
  const groups: Rect[][] = [];
  for (const r of rects) {
    const last = groups[groups.length - 1];
    if (last && fits([...last, r])) last.push(r); else groups.push([r]);
  }
  return groups.map((g) => viewFor(g, box, { ...o, minWidth: Math.min(o.minWidth ?? 0, limit), maxWidth: Math.min(o.maxWidth ?? Infinity, limit) }));
}

export interface CameraStop {
  view: Vec3;
  /** Seconds from the start of the shot by which the camera has stopped and the view can be read. */
  at: number;
  /** Seconds the view must stay readable. Defaults to 0.6. */
  hold?: number;
}
export interface ViewKey { t: number; view: Vec3; ease?: Ease }
export interface PathOptions { /** Seconds for a normal move. */ move?: number; /** Stillness before `at`. */ settle?: number; ease?: Ease; /** Slow push after the last stop, as a fraction of its width. */ drift?: number; duration?: number }

/** Size of a move as the viewer feels it: distance in screen widths plus zoom in doublings. */
export const moveSize = (a: Vec3, b: Vec3): number => Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.min(a[2], b[2]) + Math.abs(Math.log2(b[2] / a[2]));

/**
 * Turns stops into camera keys. Bigger moves take longer; every move ends `settle` seconds before its stop; and when there is no
 * time to move gracefully the camera cuts, because a rushed pan is worse than a cut.
 */
export function planCamera(stops: CameraStop[], o: PathOptions = {}): ViewKey[] {
  if (!stops.length) throw new Error('A camera path needs at least one stop.');
  const s = [...stops].sort((a, b) => a.at - b.at);
  const settle = o.settle ?? 0.12, base = o.move ?? 0.7, ease = o.ease ?? 'inOutCubic';
  const keys: ViewKey[] = [{ t: 0, view: s[0].view }];
  for (let i = 1; i < s.length; i++) {
    const from = s[i - 1], to = s[i];
    const size = moveSize(from.view, to.view);
    if (size < 0.004) continue;
    const arrive = Math.max(0, to.at - settle);
    const free = (i === 1 ? Math.max(0, from.at) : from.at) + (from.hold ?? 0.6);
    const wanted = base * clamp(0.55 + size * 0.45, 0.55, 1.7);
    const time = Math.min(wanted, arrive - free);
    const last = keys[keys.length - 1];
    if (time < 0.24) {
      // A cut: hold the old view until the frame the new one is needed.
      const t = Math.max(last.t, Math.min(to.at, Math.max(arrive, free)));
      last.ease = 'hold';
      keys.push({ t, view: to.view });
      continue;
    }
    const leave = arrive - time;
    if (leave > last.t + 1e-6) keys.push({ t: leave, view: from.view, ease }); else last.ease = ease;
    keys.push({ t: arrive, view: to.view });
  }
  const last = keys[keys.length - 1];
  if (o.drift && o.duration !== undefined && o.duration > last.t + 0.5) {
    last.ease = 'linear';
    keys.push({ t: o.duration, view: [last.view[0], last.view[1], round(last.view[2] * (1 - o.drift))] });
  }
  return keys;
}

/** Seconds someone needs to notice and read a line once. Deliberately generous: half of viewers read more slowly than the maker. */
export function readingSec(text: string): number {
  const chars = text.replace(/\s+/g, ' ').trim().length;
  return chars ? Math.round((0.35 + chars / 16) * 100) / 100 : 0;
}
