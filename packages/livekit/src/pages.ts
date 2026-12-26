/**
 * Where a filmed page sits in the picture at one frame, however it got there: a plain clip, a sequence inside a sequence, a
 * tilted card or a screen in a 3D scene. Uses the renderer's own matrices, so the answer is where the page was really drawn.
 */
import { at, clipEnd, fpsNumber, mapTime, sourceTimeAt, type AnimContext, type Capture, type Clip, type Project, type Rect, type Scene3DClip, type Sequence, type Transform, type Vec3 } from '@cut/core';
import { deviceInsets } from '@cut/renderer';
import { depthOf, at3, dot, makeCamera, mulS, planeFrame, sub, type Camera, type Frame } from '@cut/renderer/scene3d/math.ts';
import { fromAffine, mul3, tiltMatrix } from '@cut/renderer/warp.ts';
import type { Placement } from './manifest.ts';
import { landing, type Mat3, type Quad } from './perspective.ts';

/** A filmed page that is on screen at some frame. */
export interface Shown {
  clip: Clip; captureId: string;
  /** Seconds in the capture. */
  time: number;
  /** Null when no live page can cover it. */
  placement: Placement | null;
  /** Share of the picture it fills. */
  size: number;
  notes: string[];
}

export const round = (n: number, d = 1000) => Math.round(n * d) / d;
export const inTransition = (c: { duration: number; in?: { frames: number }; out?: { frames: number } }, f: number) => Boolean((c.in && f < c.in.frames) || (c.out && f >= c.duration - c.out.frames));
const PLAIN = new Set(['rounded', 'drop-shadow', 'outline']);

/** The same context the renderer gives a clip, so expressions land on the same numbers. */
export function contextOf(p: Project, c: Clip, fps: number): AnimContext {
  let seed = p.seed;
  for (let i = 0; i < c.id.length; i++) seed = (Math.imul(seed, 31) + c.id.charCodeAt(i)) | 0;
  return { fps, duration: c.duration, seed };
}
function matrixOf(t: Transform, w: number, h: number, f: number, a: AnimContext): Mat3 {
  const n = (v: Transform['x'] | undefined, d: number) => (v === undefined ? d : at(v, f, a)), ax = t.anchor[0] * w, ay = t.anchor[1] * h;
  const s = n(t.scale, 1), r = (n(t.rotation, 0) * Math.PI) / 180, k = Math.tan((n(t.skewX, 0) * Math.PI) / 180), c = Math.cos(r), q = Math.sin(r), rx = n(t.rotX, 0), ry = n(t.rotY, 0);
  const m = mul3(fromAffine([c * s, q * s, (c * k - q) * s, (q * k + c) * s, n(t.x, 0), n(t.y, 0)]), fromAffine([1, 0, 0, 1, -ax, -ay])) as Mat3;
  return Math.abs(rx) > 0.01 || Math.abs(ry) > 0.01 ? mul3(m, tiltMatrix(rx, ry, t.perspective ?? Math.max(w, h) * 1.6, ax, ay)) as Mat3 : m;
}

/** Describes the box [0,w]×[0,h] as the viewer sees it. Null when part of it is behind the camera. */
function seat(m: Mat3, w: number, h: number, view: Rect, radius: number): Placement | null {
  if ([[0, 0], [w, 0], [w, h], [0, h]].some(([x, y]) => (m[6] * x + m[7] * y + m[8]) / m[8] < 0.02)) return null;
  const q = landing(m, [0, 0, w, h]), side = (i: number, j: number) => Math.hypot(q[j][0] - q[i][0], q[j][1] - q[i][1]);
  const W = (side(0, 1) + side(3, 2)) / 2, H = (side(0, 3) + side(1, 2)) / 2, cx = (q[0][0] + q[2][0] + q[1][0] + q[3][0]) / 4, cy = (q[0][1] + q[2][1] + q[1][1] + q[3][1]) / 4;
  const turn = Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]), c = Math.cos(turn), s = Math.sin(turn);
  // A plain rectangle keeps its simple description; anything a camera has bent keeps its four corners.
  const plain = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).every(([a, b], i) => Math.hypot(cx + (a * W * c - b * H * s) / 2 - q[i][0], cy + (a * W * s + b * H * c) / 2 - q[i][1]) < 0.02) && Math.abs(W / w - H / h) < 1e-4;
  const box = { cx: round(cx), cy: round(cy), w: round(W), h: round(H), rotation: plain ? round((turn * 180) / Math.PI) : 0, radius: round((radius * W) / w) };
  return { view: view.map((n) => round(n)) as Rect, box, ...(!plain && { quad: q.map(([x, y]) => [round(x), round(y)]) as Quad }) };
}

/** Units of a plane in a 3D scene → pixels of the scene's picture. */
function planeMatrix(cam: Camera, fr: Frame): Mat3 {
  const o = sub(fr.o, cam.pos), row = (d: Vec3, c: number) => [fr.u, fr.v, o].map((a) => c * dot(a, cam.fwd) + dot(a, d));
  return [...row(mulS(cam.right, cam.f), cam.cx), ...row(mulS(cam.up, -cam.f), cam.cy), ...row([0, 0, 0], 1)] as Mat3;
}
type Plane = Scene3DClip['planes'][number];
interface Standing { plane: Plane; frame: Frame; opacity: number }
function sceneAt(p: Project, c: Scene3DClip, f: number, fps: number): { cam: Camera; planes: Standing[] } {
  const a = { fps, duration: c.duration, seed: p.seed }, k = c.camera;
  return {
    cam: makeCamera(at(k.pos, f, a), at(k.target, f, a), at(k.fov, f, a), at(k.roll, f, a), c.box[0], c.box[1], null, 0),
    planes: c.planes.map((plane) => ({ plane, opacity: at(plane.opacity, f, a), frame: planeFrame(at(plane.pos, f, a), at(plane.rot, f, a), plane.size[0], plane.size[1]) })),
  };
}
/** Whether something stands clearly before the page, seen from the camera. The page's own parts lie on it and do not count. */
function covered(cam: Camera, page: Standing, others: Standing[]): boolean {
  const middle = (s: Standing) => depthOf(cam, at3(s.frame, s.frame.w / 2, s.frame.h / 2)), bounds = (s: Standing) => { const q = landing(planeMatrix(cam, s.frame), [0, 0, s.frame.w, s.frame.h]), x = q.map((v) => v[0]), y = q.map((v) => v[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
  const [x0, y0, x1, y1] = bounds(page), depth = middle(page);
  return others.some((s) => { if (s === page || s.opacity < 0.1 || middle(s) > depth * 0.985 || middle(s) <= 0) return false; const b = bounds(s); return (Math.min(x1, b[2]) - Math.max(x0, b[0])) * (Math.min(y1, b[3]) - Math.max(y0, b[1])) > 0.02 * (x1 - x0) * (y1 - y0) && b[2] > x0 && b[0] < x1; });
}

/** The part of a page that a plane of a 3D scene shows: the whole picture, cropped to the plane's shape. */
function planeView(c: Capture, w: number, h: number): Rect {
  const { width, height } = c.viewport, s = Math.max(w / width, h / height);
  return [(width - w / s) / 2, (height - h / s) / 2, w / s, h / s];
}

/** Every filmed page on screen, topmost last. */
export function pagesAt(p: Project, seqId: string, frame: number): Shown[] {
  const out: Shown[] = [], root = p.sequences[seqId];
  if (!root) return out;
  const share = (b: Placement | null) => (b ? Math.min(1, (b.box.w * b.box.h) / (root.width * root.height)) : 0.2);
  /** `base` maps this sequence to the film; null when that is not a mapping a live page could follow. `corner` rounds a page that fills it. */
  const visit = (seq: Sequence, at0: number, base: Mat3 | null, inherited: string[], depth: number, corner: number): void => {
    if (depth > 8 || at0 < 0 || at0 >= seq.duration) return;
    const fps = fpsNumber(seq.fps);
    for (const track of seq.tracks) {
      if (track.kind !== 'visual' || track.hidden) continue;
      for (const c of track.clips) {
        if (!c.enabled || at0 < c.start || at0 >= clipEnd(c) || (c.kind !== 'capture' && c.kind !== 'sequence' && c.kind !== 'scene3d')) continue;
        const f = at0 - c.start, a = contextOf(p, c, fps), [w, h] = c.box, notes = [...inherited];
        const changing = inTransition(c, f), opacity = at(c.transform.opacity, f, a);
        if (changing) notes.push('The shot is in the middle of a transition at this moment.');
        if (opacity < 0.98) notes.push('The shot is partly transparent at this moment.');
        const m = base && !changing && opacity >= 0.98 ? mul3(base, matrixOf(c.transform, w, h, f, a)) as Mat3 : null;
        if (c.kind === 'scene3d') {
          const { cam, planes } = sceneAt(p, c, f, fps);
          for (const s of planes) {
            const { plane, frame: fr } = s, src = plane.source, [pw, ph] = plane.size;
            if (s.opacity < 0.02 || (src.type !== 'capture' && src.type !== 'sequence') || dot(sub(cam.pos, fr.o), fr.n) <= 0) continue;
            const own = [...notes, ...(s.opacity < 0.98 ? ['The page is partly transparent at this moment.'] : [])], on = m && s.opacity >= 0.98 ? mul3(m, planeMatrix(cam, fr)) as Mat3 : null;
            const radius = Math.max(plane.radius, deviceInsets(plane.device, pw, ph).radius), before = out.length;
            if (src.type === 'capture') {
              const cap = p.captures[src.captureId], placement = on && cap ? seat(on, pw, ph, planeView(cap, pw, ph), radius) : null;
              if (cap) out.push({ clip: c, captureId: cap.id, time: mapTime(src.timeMap, f), placement, size: share(placement), notes: own });
            } else {
              const inner = p.sequences[src.sequenceId];
              if (inner) visit(inner, Math.floor(f + 1e-6), on && mul3(on, contained(inner, pw, ph)) as Mat3, own, depth + 1, radius / Math.min(pw / inner.width, ph / inner.height));
            }
            if (out.length > before && covered(cam, s, planes)) for (const x of out.slice(before)) x.notes.push('Something else in the scene covers part of the page at this moment.');
          }
          continue;
        }
        if (c.kind === 'sequence') {
          const inner = p.sequences[c.sequenceId];
          if (inner) visit(inner, c.sourceIn + f, m && mul3(m, contained(inner, w, h)) as Mat3, notes, depth + 1, 0);
          continue;
        }
        if (c.effects.some((e) => e.enabled && !PLAIN.has(e.type)) || c.graph) notes.push('The shot has a colour or blur effect that the live page will not have.');
        if (c.mask) notes.push('The shot is masked, and the live page will show more of itself.');
        const v = at(c.view, f, a) as Vec3, vh = (v[2] * h) / w, fills = w * h > seq.width * seq.height * 0.98;
        const placement = m && seat(m, w, h, [v[0] - v[2] / 2, v[1] - vh / 2, v[2], vh], Math.max(at(c.radius, f, a), deviceInsets(c.device, w, h).radius, fills ? corner : 0));
        if (m && !placement) notes.push('The camera is too close to the page at this moment for the live page to take its exact place.');
        out.push({ clip: c, captureId: c.captureId, time: sourceTimeAt({ sourceIn: 0, speed: 1, timeMap: c.timeMap }, f, seq.fps), placement, size: share(placement), notes });
      }
    }
  };
  visit(root, frame, [1, 0, 0, 0, 1, 0, 0, 0, 1], [], 0, 0);
  return out;
}
/** A sequence keeps its shape inside the box it is shown in. */
const contained = (s: Sequence, w: number, h: number): Mat3 => { const k = Math.min(w / s.width, h / s.height); return fromAffine([k, 0, 0, k, (w - s.width * k) / 2, (h - s.height * k) / 2]) as Mat3; };
