/**
 * The shot vocabulary. Each shot is a named idea with a reason to exist, given a stretch of the film and a few choices, and
 * returns one 3D scene plus the moments that deserve a sound. All of them work from the page's own geometry, so they can be
 * used for any site, reordered, or used alone.
 *
 *   signpost   type stands beside the part of the interface it names, and the camera walks from one to the next
 *   aside      a person on film, standing in the same room as the product and seen before it
 *   skim       low over the controls, following the hand from one to the next
 *   work       the interaction, large and square enough to follow, with what it changes written next to it
 *   glide      a slow pass over one section of a page, close enough to read
 *   lean       close on the deciding control; the answer arrives and the camera goes to it
 *   separate   the page comes apart in depth to show what the answer is made of, then lies flat again, exactly
 *   reveal     from the working screen back to the device it runs on, with the product's name
 *   sway       one slow, endless pass for loops
 */
import { keys, type Anim, type Ease, type Rect, type Scene3DClip, type TimeMap, type Vec3 } from '@cut/core';
import { clamp } from '@cut/renderer/geometry.ts';
import { planeFrame, at3 } from '@cut/renderer/scene3d/math.ts';
import { holdAll, shoot, type Pose } from './camera.ts';
import type { Lines, Spoken, Step } from './material.ts';
import type { Plane, Stage } from './stage.ts';

export interface Cue { /** Frame of the film. */ f: number; what: 'tap' | 'key' | 'answer' | 'open' | 'close' | 'type' | 'move' | 'name'; n?: number }
export interface Shot { name: string; clip: Scene3DClip; cues: Cue[] }
/** First frame and length in the film. */
export interface Span { start: number; length: number }

const GLIDE: Ease = { bezier: [0.5, 0, 0.1, 1] };
const vec = (p: Vec3, dx: number, dy = 0, dz = 0): Vec3 => [p[0] + dx, p[1] + dy, p[2] + dz];

// ───────────────────────────── playing the interaction ─────────────────────────────

/** Film frames (inside a shot) at which steps happen → a map from shot frames to capture seconds. The page waits between steps. */
export function playSteps(steps: Step[], at: number[], length: number, fps: number, before: number, after: number): TimeMap {
  const map: TimeMap = [{ f: 0, s: before }], put = (f: number, s: number) => { const last = map[map.length - 1]; if (f > last.f + 0.01) map.push({ f, s }); else last.s = Math.max(last.s, s); };
  steps.forEach((s, i) => {
    const next = at[i + 1] ?? length + 1e6, room = next - at[i] - 1;
    put(at[i], s.t);
    put(at[i] + Math.min(room, (s.settled - s.t) * fps), s.settled);
    if (at[i + 1] !== undefined) put(at[i + 1] - 1, s.settled);
  });
  const end = map[map.length - 1];
  if (end.f < length) map.push({ f: length, s: steps.length ? end.s : after });
  return map.length > 1 ? map : [{ f: 0, s: before }, { f: length, s: after }];
}

/** How far the reacting board stands off the page while it is in use, as a share of the panel. */
const RISE = 0.085;
/**
 * The page at work with its result standing off it: a live board above, plain ground where it was, and a small push towards
 * the viewer every time it changes. Without a board of its own the page stays whole.
 */
function playing(st: Stage, n: number, map: TimeMap, o: { from: number; pushes?: number[]; pointer?: boolean }): Plane[] {
  const page = st.live(n, map, { pointer: o.pointer }), l = st.m.lift;
  if (!l) return [page];
  const high = depth(st) * RISE, ks: [number, number, Ease | 'hold'][] = o.from < 0 ? [[0, high, 'linear']] : [[0, 0, 'hold'], [o.from, 0, GLIDE], [o.from + 24, high, 'linear']];
  for (const f of o.pushes ?? []) {
    const last = ks[ks.length - 1];
    if (f <= last[0] || f + 5 >= n) continue;
    if (last[1] !== high) ks.push([f - 0.5, high, 'linear']);
    ks.push([f, high, { bezier: [0.2, 0.8, 0.3, 1] }], [f + 5, high * 1.3, { bezier: [0.4, 0, 0.3, 1] }], [f + 22, high, 'linear']);
  }
  // A push that starts before the last one has settled takes over from it.
  const clean = ks.filter((k, i) => !ks.slice(i + 1).some((q) => q[0] <= k[0])), at = st.spot(l.rect), z: Anim<Vec3> = clean.length > 1 ? keys(...clean.map(([f, v, e]) => [f, [at[0], at[1], v], e] as [number, Vec3, Ease])) : [at[0], at[1], high];
  const gone: Anim<number> = o.from < 0 ? 1 : keys([0, 0, 'hold'], [Math.max(1, o.from), 1, 'hold']);
  const patch: Plane = { id: 'patch', source: { type: 'solid', color: l.under }, size: [l.rect[2] + 4, l.rect[3] + 4], pos: at, rot: [0, 0, 0], opacity: gone, radius: l.radius, device: 'none', castShadow: false, lit: true };
  return [page, patch, { ...st.live(n, map, { pointer: false, area: l.rect, pos: z, opacity: gone, id: 'result' }), radius: l.radius }];
}

// ───────────────────────────── shots ─────────────────────────────

/** Where type goes next to the panel: on its left in wide films, above it in tall ones. */
function beside(st: Stage, y: number, gap = 38): { at: Vec3; anchor: [number, number]; align: 'left' | 'right' } {
  return st.tall ? { at: [-st.panel.w / 2, st.panel.h / 2 + gap, 0], anchor: [0, 1], align: 'left' } : { at: [-st.panel.w / 2 - gap, y, 0], anchor: [1, 0.5], align: 'right' };
}

export function signpost(st: Stage, span: Span, o: { lines: Lines['premise']; first: Rect; second: Rect }): Shot {
  const n = span.length, { w: pw, h: ph } = st.panel, hw = pw / 2, hh = ph / 2, a = st.spot(o.first), b = st.spot(o.second), second = o.lines[1], two = second !== undefined, half = Math.round(n * 0.47), start = st.m.steps[0]?.t ?? 0;
  const longest = Math.max(...o.lines.map((l) => l.length)), place = beside(st, a[1]), size = st.tall ? Math.min(pw * 0.15, (pw * 1.75) / longest) : Math.min(pw * 0.112, (pw * 1.25) / longest);
  const one = st.sign(o.lines[0], n, { size, at: place.at, anchor: place.anchor, from: 5, ...(two ? { to: st.tall ? half : half + 4 } : {}), style: { align: place.align } });
  const planes: Plane[] = [st.live(n, [{ f: 0, s: 0 }, { f: n, s: Math.min(0.01, start / 2) }], { pointer: false }), one.plane], cues: Cue[] = [{ f: span.start + 5, what: 'type' }];
  const poses: Pose[] = [];
  if (st.tall) {
    const all = [...st.corners(st.m.panel), ...one.corners];
    poses.push({ f: 0, ...holdAll(all, { yaw: -24, pitch: 6 }, st.aspect, 0.07), lens: st.lens * 0.6, focus: [0, hh + one.h * 0.5, 0] }, { f: half, ...holdAll(all, { yaw: -9, pitch: 4 }, st.aspect, 0.05) }, { f: n, ...holdAll(all, { yaw: 9, pitch: 3 }, st.aspect, 0.045) });
  } else {
    const edge = -hw - 38 - one.w, start = holdAll([...one.corners, [-hw + pw * 0.2, a[1] + one.h, 0], [-hw + pw * 0.2, a[1] - one.h, 0]], { yaw: -32, pitch: 9 }, st.aspect, 0.055);
    poses.push({ f: 0, ...start, lens: st.lens * 0.42, focus: [edge + one.w * 0.6, a[1], 0] });
    // Long enough to be read, then on to the panel.
    if (two) poses.push({ f: Math.min(34, Math.round(half * 0.45)), ...start, see: start.see * 0.97, yaw: -29, lens: st.lens * 0.42, focus: [edge + one.w * 0.6, a[1], 0], slow: 0.4 }, { f: Math.round(half * 0.8), at: [-hw + 20, a[1], 0], see: Math.max(one.w * 1.9, pw * 0.98), yaw: -23, pitch: 7, lens: st.lens * 0.7, focus: [-hw - 10, a[1], 0] });
    // A single line stays: the camera draws back until it stands next to all it speaks of.
    else poses.push({ f: n, ...holdAll([...one.corners, ...st.corners(st.m.panel)], { yaw: -12, pitch: 5 }, st.aspect, 0.06), lens: 0 });
  }
  if (second !== undefined) {
    // The second sign rests on the panel's upper edge, over the things it counts.
    const left = clamp(b[0] - o.second[2] / 2, -hw, hw * 0.2), top = hh + (st.tall ? 38 : 22), other = st.sign(second, n, { size: st.tall ? size : Math.min(size, ((hw - left) / Math.max(1, second.length)) * 1.85), at: [st.tall ? -hw : left, top, 0], anchor: [0, 1], from: half - 4 });
    planes.push(other.plane);
    cues.push({ f: span.start + half - 4, what: 'type' }, { f: span.start + Math.round(half * 0.7), what: 'move' });
    if (!st.tall) poses.push({ f: half + Math.round(n * 0.16), at: [left + other.w * 0.44, hh - 6, 0], see: Math.max(other.w * 1.42, pw * 0.86), yaw: 13, pitch: 3, lens: st.lens * 0.8, focus: [left + other.w * 0.5, hh, 0] }, { f: n, at: [left + other.w * 0.46, hh - 30, 0], see: Math.max(other.w * 1.34, pw * 0.82), yaw: 21, pitch: 5, lens: st.lens * 0.8, focus: [left + other.w * 0.5, hh - 10, 0] });
  }
  return { name: 'signpost', clip: st.scene(span.start, n, 'Signpost', planes, shoot(poses, n, st.aspect)), cues };
}

export function aside(st: Stage, span: Span, o: { said: Spoken }): Shot {
  const n = span.length, { asset, t0, quote } = o.said, { w: pw, h: ph } = st.panel, v = asset.video!, ratio = v.width / v.height, h = ratio > 1 ? Math.min(ph, (pw * 0.86) / ratio) : ph * 1.05, w = h * ratio;
  st.assets.set(asset.id, asset);
  const card: Plane = { id: 'person', source: { type: 'asset', assetId: asset.id, sourceIn: t0 }, size: [w, h], pos: [0, (h - ph) / 2, 0], rot: [0, 0, 0], opacity: 1, radius: Math.min(w, h) * 0.05, device: 'none', castShadow: true, lit: true };
  const c = (h - ph) / 2, all: Vec3[] = [[-w / 2, c + h / 2, 0], [w / 2, c + h / 2, 0], [w / 2, c - h / 2, 0], [-w / 2, c - h / 2, 0]], planes: Plane[] = [st.live(n, [{ f: 0, s: 0 }, { f: n, s: 0.01 }], { pointer: false, pos: st.tall ? [pw * 0.5, ph * 0.3, -ph * 1.3] : [w * 0.5 + pw * 0.62, 0, -ph * 1.1] }), card];
  // The words are written out beside the picture, because many people will watch without sound.
  if (quote.length > 2 && quote.length < 90) {
    const size = st.tall ? w * 0.085 : h * 0.115, s = st.sign(quote, n, { size, from: 6, ...(st.tall ? { at: [-w / 2, c + h / 2 + size * 0.7, 0], anchor: [0, 1], maxWidth: w } : { at: [-w / 2 - h * 0.09, c, 0], anchor: [1, 0.5], maxWidth: h * 0.9 }), enter: { type: 'mask', frames: 16, by: 'line', stagger: 8, ease: 'outExpo' } });
    planes.push(s.plane); all.push(...s.corners);
  }
  const poses: Pose[] = [{ f: 0, ...holdAll(all, { yaw: -17, pitch: 6 }, st.aspect, 0.1), lens: st.lens, focus: [-w * 0.4, c, 0] }, { f: n, ...holdAll(all, { yaw: -7, pitch: 4 }, st.aspect, 0.06), lens: st.lens, focus: [-w * 0.4, c, 0] }];
  return { name: 'aside', clip: { ...st.scene(span.start, n, 'Aside', planes, shoot(poses, n, st.aspect)), evidenceId: o.said.evidence.id }, cues: [] };
}

export function skim(st: Stage, span: Span, o: { steps: Step[]; /** Frames of the film. */ at: number[] }): Shot {
  const n = span.length, { w: pw, h: ph } = st.panel, at = o.at.map((f) => f - span.start), t0 = o.steps[0].t, planes = [st.live(n, playSteps(o.steps, at, n, 30, Math.max(0, t0 - 0.02), t0))];
  /** Where to look for a control: its middle, or its beginning when it runs across the page or is being written in. */
  const look = (s: Step): Vec3 => { const c = st.spot(s.rect), w = s.rect[2]; return w > pw * 0.55 ? [c[0] - w * (st.tall ? 0.24 : 0.17), c[1], 0] : s.kind === 'type' ? [c[0] - w * 0.12, c[1], 0] : c; };
  const wide = Math.min(pw, Math.max(...o.steps.map((s) => Math.min(s.rect[2], pw * 0.55)))), see = st.tall ? Math.max(pw * 0.6, wide * 1.2) : Math.max(pw * 0.6, wide * 1.45), lens = st.lens * 0.5;
  const spots = o.steps.map(look), name = (p: Vec3): Vec3 => vec(p, -see * 0.2), side = (f: number) => ({ yaw: -34 + (16 * f) / n, pitch: 24 - (8 * f) / n, lens });
  const poses: Pose[] = [{ f: 0, at: vec(spots[0], 0, ph * 0.05), see: see * 1.06, ...side(0), focus: name(spots[0]) }];
  // The camera stays while something is being written or reacts, and moves on in between.
  o.steps.forEach((s, i) => {
    const leave = Math.min(at[i] + Math.round((s.strokes.at(-1) ?? 0.2) * 30) + 9, (at[i + 1] ?? n) - 10);
    for (const f of [at[i], leave]) if (f > poses[poses.length - 1].f + 3 && f < n - 3) poses.push({ f, at: vec(spots[i], f === leave ? pw * 0.008 : 0), see: see * (1.02 - (0.05 * f) / n), ...side(f), focus: name(spots[i]), slow: 0.5 });
  });
  poses.push({ f: n, at: vec(spots[spots.length - 1], pw * 0.012, -ph * 0.02), see: see * 0.96, ...side(n), focus: name(spots[spots.length - 1]) });
  return { name: 'skim', clip: st.scene(span.start, n, 'Close pass', planes, shoot(poses, n, st.aspect)), cues: o.steps.map((s, i) => ({ f: o.at[i], what: s.kind === 'type' ? 'key' : 'tap', n: i })) };
}

export function work(st: Stage, span: Span, o: { steps: Step[]; /** Frames of the film. */ at: number[]; readout: Lines['readout']; start: Lines['start']; /** Capture second the page is at when the shot begins. */ before?: number }): Shot {
  const n = span.length, { w: pw, h: ph } = st.panel, at = o.at.map((f) => f - span.start), t0 = o.steps[0]?.t ?? 0, map = playSteps(o.steps, at, n, 30, Math.max(0, o.before ?? t0 - 0.02), t0);
  const planes: Plane[] = playing(st, n, map, { from: 6, pushes: o.steps.flatMap((s, i) => (i && s.said === o.steps[i - 1].said ? [] : [at[i] + 3 + Math.round((s.strokes.at(-1) ?? 0) * 30)])) }), cues: Cue[] = o.steps.map((s, i) => ({ f: o.at[i], what: s.kind === 'type' ? 'key' : 'tap', n: i }));
  const y = st.tall ? 0 : ph * 0.05, place = beside(st, y, st.tall ? 30 : 46), size = st.tall ? pw * 0.24 : ph * 0.36, small = st.tall ? pw * 0.05 : Math.max(20, ph * 0.045);
  let widest = 0;
  const values = [...(o.start ? [{ ...o.start, f: -30 }] : []), ...o.readout.map((r, i) => ({ ...r, f: at[i] }))];
  values.forEach((r, i) => {
    // A value that stays the same stays standing.
    if (r.value.length > 9 || (i > 0 && values[i - 1].value === r.value && values[i - 1].label === r.label)) return;
    const next = values.find((x, j) => j > i && (x.value !== r.value || x.label !== r.label)), from = Math.max(0, r.f + 4), to = next ? next.f + 3 : n, still = r.f < 0;
    const s = st.sign(r.value, n, { size, at: place.at, anchor: [place.anchor[0], st.tall ? 1 : 0.62], from, to, style: { align: place.align }, enter: still ? { type: 'none', frames: 0, by: 'block', stagger: 0 } : { type: 'mask', frames: 11, by: 'block', stagger: 0, ease: 'outExpo' }, ...(next ? { leave: { type: 'fade', frames: 3, by: 'block', stagger: 0 } } : {}) });
    planes.push(s.plane); widest = Math.max(widest, s.w);
    if (r.label && (i === 0 || values[i - 1].label !== r.label)) {
      const until = values.find((x, j) => j > i && x.label !== r.label), l = st.sign(r.label, n, { size: small, role: 'label', at: st.tall ? [st.panel.w / 2, place.at[1], 0] : vec(place.at, 0, -size * 0.52), anchor: [1, 1], from, to: until ? until.f + 3 : n, style: { align: 'right' }, enter: { type: still ? 'none' : 'fade', frames: still ? 0 : 9, by: 'block', stagger: 0 } });
      planes.push(l.plane); widest = Math.max(widest, st.tall ? 0 : l.w);
    }
  });
  // Wide enough for the panel and the widest value; the last view is a little nearer than the first.
  const page = st.corners(st.m.panel), words: Vec3[] = widest ? (st.tall ? [[-pw / 2, place.at[1] + size, 0]] : [[place.at[0] - widest, 0, 0]]) : [], all = [...page, ...words], room = st.tall ? 0.06 : 0.07;
  const from = holdAll(all, { yaw: -21, pitch: 8 }, st.aspect, room + 0.03), mid = holdAll(all, { yaw: -11, pitch: 5 }, st.aspect, room), to = holdAll(all, { yaw: -3, pitch: 3 }, st.aspect, room - 0.03);
  const poses: Pose[] = [{ f: 0, ...from }, { f: Math.round(n * 0.5), ...mid }, { f: n, ...to }];
  return { name: 'work', clip: st.scene(span.start, n, 'Work', planes, shoot(poses, n, st.aspect)), cues };
}

/** `side` −1 enters from the left, 1 from the right. */
export function glide(st: Stage, span: Span, o: { area: Rect; side: -1 | 1; close: boolean }): Shot {
  const n = span.length, [, , w, h] = o.area, half = h / 2, k = o.side, all: Vec3[] = [[-w / 2, half, 0], [w / 2, half, 0], [w / 2, -half, 0], [-w / 2, -half, 0]];
  const planes = [st.live(n, [{ f: 0, s: 0 }, { f: n, s: 0.01 }], { pointer: false, area: o.area })], far = holdAll(all, { yaw: 24 * k, pitch: 7 }, st.aspect, 0.09), near = holdAll(all, { yaw: 8 * k, pitch: 4 }, st.aspect, 0.05);
  // A close pass keeps the lines readable: never less than two thirds of the width in view.
  const tight = Math.max(w * (st.tall ? 0.98 : 1.12), near.see * 0.62), y = half - Math.min(half, tight / st.aspect / 2) * 0.9;
  const poses: Pose[] = o.close ? [{ f: 0, at: [w * 0.1 * k, Math.max(0, y), 0], see: tight * 1.08, yaw: 27 * k, pitch: 9, lens: st.lens * 0.7, focus: [-w * 0.18, Math.max(0, y), 0] }, { f: n, at: [-w * 0.04 * k, -Math.max(0, y) * 0.6, 0], see: tight, yaw: 13 * k, pitch: 5, lens: st.lens * 0.5, focus: [-w * 0.1, -Math.max(0, y) * 0.5, 0] }] : [{ f: 0, ...far }, { f: n, ...near }];
  return { name: 'glide', clip: st.scene(span.start, n, 'Glide', planes, shoot(poses, n, st.aspect), { floor: { y: -half - Math.max(16, h * 0.05), reflect: st.look.floor.reflect, fade: st.look.floor.fade * (h / 550), color: st.look.floor.color } }), cues: [{ f: span.start, what: 'move' }] };
}

export function lean(st: Stage, span: Span, o: { step: Step; before: number; /** Frames of the film on which it starts and has its effect; typing takes a while. */ at: number; done?: number; line: string }): Shot {
  const n = span.length, touch = o.at - span.start, hit = (o.done ?? o.at) - span.start, { w: pw, h: ph } = st.panel, c = st.spot(o.step.rect), res = st.m.result ? st.spot(st.m.result) : c, rw = st.m.result?.[2] ?? pw;
  const planes: Plane[] = playing(st, n, playSteps([o.step], [touch], n, 30, o.before, o.step.settled), { from: -1, pushes: [hit + 4] }), cues: Cue[] = [{ f: o.at, what: o.step.kind === 'type' ? 'key' : 'tap', n: 99 }, { f: (o.done ?? o.at) + 5, what: 'answer' }];
  const size = st.tall ? pw * 0.13 : pw * 0.083, wide = !st.tall, sign = o.line ? st.sign(o.line, n, { size, maxWidth: wide ? size * 7.5 : pw, ...(wide ? { at: [-pw / 2 - 30, c[1], 0], anchor: [1, 0.5], style: { align: 'right' } } : { at: [-pw / 2, ph / 2 + 30, 0], anchor: [0, 1] }), from: 1 }) : null;
  if (sign) { planes.push(sign.plane); cues.push({ f: span.start + 1, what: 'type' }); }
  // Type and the near half of the control's row share the frame.
  const left = -pw / 2, reach = Math.min(pw * 0.62, Math.max(pw * 0.42, c[0] - left)), row = Math.max(o.step.rect[3], ph * 0.16), scene: Vec3[] = [...(sign?.corners ?? []), [wide ? left + reach : pw / 2, c[1] + row, 0], [wide ? left + reach : pw / 2, c[1] - row, 0], [left, c[1] - row, 0]];
  const after = Math.min(n, hit + Math.round((n - hit) * 0.6)), board = !!st.m.lift, full = st.see(rw, st.m.result?.[3] ?? ph * 0.3, wide ? (board ? 0.06 : 0.17) : 0.02), end: Vec3 = [res[0] - (wide ? rw * 0.03 : 0), res[1] + (wide ? ph * 0.06 : 0), 0];
  // A result on a board of its own fills a wide frame edge to edge; bare lines keep a margin, and a tall frame keeps all of it.
  const close = (yaw: number, pitch: number, k: number): Omit<Pose, 'f'> => (wide ? { at: vec(end, k < 1 && board ? 10 : 0), see: Math.max(full, pw * 0.62) * k, yaw, pitch } : holdAll(st.corners(st.m.result ?? o.step.rect), { yaw, pitch }, st.aspect, 0.035 * k));
  const poses: Pose[] = [
    { f: 0, ...holdAll(scene, { yaw: -26, pitch: 11 }, st.aspect, 0.075), lens: st.lens * 0.4, focus: [left - (wide ? (sign?.w ?? 0) * 0.25 : 0), c[1], 0] },
    // The camera waits for the hand, so that the deciding moment can be read; then it goes to the answer.
    { f: hit + 3, ...holdAll(scene, { yaw: -17, pitch: 8 }, st.aspect, 0.045), lens: st.lens * 0.55, focus: [left + reach * 0.15, c[1], 0], slow: 0.25 },
    { f: after, ...close(-11, 5, 1), lens: st.lens * 0.6, focus: res }, { f: n, ...close(-5, 3, 0.95), lens: st.lens * 0.5, focus: res },
  ];
  return { name: 'lean', clip: st.scene(span.start, n, 'Lean in', planes, shoot(poses, n, st.aspect)), cues };
}

/** Heights of the page's parts when it is open, as a share of the panel's height. The answer stays close to its own place, so it is never read under the wrong heading. */
const LIFT = { board: 0.1, answer: 0.19, result: 0.5, detail: 0.6 };
/** A result without a board of its own is loose type: it stays over the page, where it can be read. */
const liftFor = (st: Stage, role: keyof typeof LIFT): number => depth(st) * (st.m.lift || role === 'board' || role === 'answer' ? LIFT[role] : LIFT[role] * 0.48);
/** Tall panels open less, so that the group keeps its shape. */
const depth = (st: Stage): number => Math.min(st.panel.h, st.panel.w * 0.66);

const clipTo = (r: Rect, p: Rect): Rect => { const x = Math.max(r[0], p[0]), y = Math.max(r[1], p[1]); return [x, y, Math.min(r[0] + r[2], p[0] + p[2]) - x, Math.min(r[1] + r[3], p[1] + p[3]) - y]; };

export function separate(st: Stage, span: Span, o: { line: string; /** Capture second everything is shown at. */ second: number; /** Seconds the flat screen stands still at the end. */ rest: number; /** For pages of plain text: opens only a little. */ gentle?: boolean }): Shot {
  const { parts } = st, n = span.length, { w: pw, h: ph } = st.panel, whole = !parts?.list.length;
  const rest = Math.round(o.rest * 30), shut = n - rest, open = Math.round(shut * 0.36), close = Math.round(shut * 0.62), cues: Cue[] = whole ? [] : [{ f: span.start + 3, what: 'open' }, { f: span.start + shut - 4, what: 'close' }];
  /** Frames by which each kind of part waits before it leaves, and arrives later. What lies on something never waits longer than what it lies on. */
  const wait = { board: 0, answer: 0, detail: 6, result: 9 }, late = { board: 0, answer: 3, detail: 6, result: 9 }, list = [...(parts?.list ?? [])], ranks = new Map(list.filter((p) => p.role === 'answer').sort((a, b) => a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]).map((p, i) => [p, i]));
  const boards = list.filter((p) => p.role === 'board');
  const planes: Plane[] = [];
  // While the parts are apart the filmed picture is swapped for them; both lie exactly on each other when that happens.
  // A board that was already standing off the page in the shots before starts from there.
  const risen = st.m.lift && list.some((p) => p.role === 'result') ? depth(st) * RISE : 0, here: Anim<number> = keys([0, risen ? 1 : 0, 'hold'], [1, 1, 'hold'], [shut, 0]), away: Anim<number> = keys([0, risen ? 0 : 1, 'hold'], [1, 0, 'hold'], [shut, 1]);
  const live = st.live(n, [{ f: 0, s: o.second }, { f: n, s: o.second + 0.001 }], { pointer: false, ...(whole ? {} : { opacity: away }) });
  planes.push(live);
  if (!whole) planes.push({ ...st.part(parts!.ground, st.m.panel, 0, { opacity: here, radius: st.radius }), id: 'ground' });
  for (const p of list) {
    const rank = p.role === 'answer' ? ranks.get(p)! : 0, from = 2 + wait[p.role], delay = late[p.role] + Math.min(5, rank), low = p.role === 'result' || p.role === 'detail' ? risen : 0, high = liftFor(st, p.role) * (o.gentle ? 0.55 : 1) * (p.role === 'board' && boards.length > 1 && boards.length < 6 ? 0.7 + (0.6 * boards.indexOf(p)) / (boards.length - 1) : 1);
    planes.push(st.part(p.asset, p.rect, keys([1, low, 'hold'], [from, low, GLIDE], [open + delay, high, { bezier: [0.4, 0, 0.6, 1] }], [close + delay * 0.6, high * 0.94, { bezier: [0.6, 0, 0.12, 1] }], [shut - 1, 0]), { opacity: here, radius: p.radius }));
  }
  const spread = list.flatMap((p) => st.corners(clipTo(p.rect, st.m.panel), liftFor(st, p.role))), apart: Vec3[] = [...st.corners(st.m.panel), ...spread];
  if (o.line) {
    const size = st.tall ? pw * 0.105 : Math.sqrt(pw * ph) * 0.118, s = st.sign(o.line, n, { size, ...(st.tall ? { at: [-pw / 2, ph / 2 + size * 0.42, 0], anchor: [0, 1], maxWidth: pw } : { at: [-pw / 2 - pw * 0.065, ph * 0.06, 0], anchor: [1, 0.5], maxWidth: size * 5.6 }), from: Math.round(open * 0.62), to: Math.min(shut - 4, close + 12), enter: { type: 'mask', frames: 20, by: 'line', stagger: 5, ease: { bezier: [0.16, 0.9, 0.2, 1] } } });
    planes.push(s.plane); apart.push(...s.corners); cues.push({ f: span.start + Math.round(open * 0.62), what: 'type' });
  }
  const flat = restSee(st), poses: Pose[] = [
    { f: 0, at: [0, 0, 0], see: flat * 1.02, yaw: -18, pitch: 8 }, { f: open, ...holdAll(apart, { yaw: o.gentle ? -24 : -34, pitch: o.gentle ? 9 : 14 }, st.aspect, 0.06) }, { f: close, ...holdAll(apart, { yaw: st.tall ? 20 : 4, pitch: 12 }, st.aspect, 0.06) },
    { f: shut, at: [0, 0, 0], see: flat, yaw: 0, pitch: 0, stop: true }, { f: n, at: [0, 0, 0], see: flat, yaw: 0, pitch: 0, stop: true },
  ];
  return { name: 'separate', clip: st.scene(span.start, n, 'Separate', planes, shoot(poses, n, st.aspect)), cues };
}
/** The flat view of the working screen that `separate` ends on and `reveal` starts from. In steps of 16 so that whole page pixels can meet whole film pixels. */
export const restSee = (st: Stage): number => Math.ceil(st.see(st.panel.w, st.panel.h, 0.2) / 16) * 16;

export function reveal(st: Stage, span: Span, o: { name: string; line: string; second: number; /** Frame of the film on which the name lands. */ land: number; /** Start square on the working screen, where `separate` ended, and stand still for some frames. */ match: boolean; still?: number }): Shot {
  const n = span.length, c = st.m.capture, phone = c.viewport.mobile, vh = Math.min(c.viewport.height, phone ? c.viewport.width * 2.17 : c.viewport.height), w = c.viewport.width, h = vh, page: Rect = [0, 0, w, h], tilt = phone ? 0 : -15;
  const pos = st.spot(page), frame = planeFrame(pos, [tilt, 0, 0], w, h), p = st.m.panel, center = at3(frame, p[0] + p[2] / 2, p[1] + p[3] / 2), m = Math.min(w, h);
  const still: TimeMap = [{ f: 0, s: o.second }, { f: n, s: o.second + 0.001 }];
  // A picture of the whole page is taller than the device: only its first screen belongs there.
  const device: Plane = { id: 'device', source: c.viewport.height > vh + 1 ? st.live(n, still, { pointer: false, area: page }).source : { type: 'capture', captureId: c.id, timeMap: still }, size: [w, h], pos, rot: [tilt, 0, 0], opacity: 1, radius: 0, device: phone ? 'phone' : 'laptop', castShadow: true, lit: true };
  const foot = at3(frame, w / 2, h)[1] - (phone ? m * 0.034 + 26 : m * 0.028 + w * 0.0235), body = phone ? w * 1.07 : w * 1.035, name = o.land - span.start, wide = !st.tall;
  const size = wide ? Math.min(w * (phone ? 0.36 : 0.15), (w * (phone ? 1.75 : 0.75)) / (o.name.length * 0.52)) : w * (phone ? 0.2 : 0.12), gap = wide ? w * (phone ? 0.26 : 0.09) : h * (phone ? 0.105 : 0.15), top = wide ? pos[1] + (phone ? h * 0.16 + size * 0.6 : h * 0.2) : pos[1] + h / 2 + gap + (o.line ? size * 0.75 : 0);
  const planes: Plane[] = [device], cues: Cue[] = [{ f: span.start, what: 'move' }, { f: o.land, what: 'name' }], from = Math.max(4, name - 8);
  // Type stands to the left of the device in wide films and over it in tall ones, a little nearer to the camera.
  const at: Vec3 = wide ? [pos[0] - body / 2 - gap, top, 30] : [pos[0] - body / 2, top, 0], title = st.sign(o.name, n, { size, at, anchor: wide ? [1, 0] : [0, 1], from, style: { align: wide ? 'right' : 'left' } }), all: Vec3[] = [...title.corners];
  if (o.line) {
    const l = st.sign(o.line, n, { size: size * 0.27, role: 'label', at: vec(at, 0, -title.h - size * 0.24), anchor: wide ? [1, 0] : [0, 1], from: from + 12, style: { align: wide ? 'right' : 'left', lineHeight: 1.25 }, maxWidth: wide ? Math.max(title.w * 1.05, size * 4.4) : body, enter: { type: 'fade', frames: 16, by: 'line', stagger: 4 } });
    planes.push(l.plane); all.push(...l.corners);
  }
  planes.push(title.plane);
  // In a wide frame a phone runs out of the picture below, so that its screen can be read.
  const low = phone && wide ? pos[1] - h * 0.2 : foot, x0 = pos[0] - body / 2, x1 = pos[0] + body / 2, foot3 = at3(frame, 0, h), lid = at3(frame, 0, 0);
  all.push([x0, lid[1] + 20, lid[2]], [x1, lid[1] + 20, lid[2]], [x0, low, foot3[2]], [x1, low, foot3[2]]);
  if (!phone) all.push([x0, foot, foot3[2] + h * 0.97], [x1, foot, foot3[2] + h * 0.97]);
  const side = wide && !phone ? 1 : -1, near = holdAll(all, { yaw: side * (phone ? 14 : 15), pitch: phone ? 5 : 13 }, st.aspect, 0.05), last = holdAll(all, { yaw: side * (phone ? 19 : 22), pitch: phone ? 4 : 9 }, st.aspect, 0.05);
  const start: Pose = o.match ? { f: 0, at: center, see: restSee(st), yaw: 0, pitch: -tilt, stop: true } : { f: 0, ...near, see: near.see * 0.66, yaw: 10 };
  const poses: Pose[] = [start, ...(o.match ? [{ ...start, f: o.still ?? 5 }] : []), { f: Math.max(24, name + 14), ...near }, { f: n, ...last }];
  return { name: 'reveal', clip: st.scene(span.start, n, 'Reveal', planes, shoot(poses, n, st.aspect), { floor: { y: foot, reflect: st.look.floor.reflect, fade: phone ? 260 : 380, color: st.look.floor.color } }), cues };
}

/** One endless pass: every value ends where it began, so the last frame leads into the first. */
export function sway(st: Stage, span: Span, o: { second: number }): Shot {
  const n = span.length, parts = st.parts, planes: Plane[] = [], all = [...st.corners(st.m.panel), ...(parts?.list ?? []).flatMap((p) => st.corners(clipTo(p.rect, st.m.panel), liftFor(st, p.role)))];
  const wave = (f: (t: number) => number): Anim<number> => keys(...Array.from({ length: Math.ceil(n / 3) + 1 }, (_, i) => { const at = Math.min(n, i * 3); return [at, Math.round(f(at / n) * 100) / 100, 'linear'] as [number, number, 'linear']; }));
  const lift = (t: number, late: number) => { const x = (((t - late) % 1) + 1) % 1; return 0.5 - 0.5 * Math.cos(2 * Math.PI * x); };
  if (parts?.list.length) {
    planes.push({ ...st.part(parts.ground, st.m.panel, 0, { radius: st.radius }), id: 'ground' });
    const answers = parts.list.filter((p) => p.role === 'answer');
    for (const p of parts.list) { const i = answers.indexOf(p); planes.push(st.part(p.asset, p.rect, wave((t) => liftFor(st, p.role) * (0.16 + 0.84 * lift(t, i < 0 ? 0 : 0.012 * i))), { radius: p.radius })); }
  } else planes.push(st.live(n, [{ f: 0, s: o.second }, { f: n, s: o.second + 0.001 }], { pointer: false }));
  // One distance for the whole pass, taken from its widest moments.
  const ends = [-22, 22].map((yaw) => holdAll(all, { yaw, pitch: 13 }, st.aspect, 0.07)), see = Math.max(...ends.map((e) => e.see)), mid = [0, 1, 2].map((i) => (ends[0].at[i] + ends[1].at[i]) / 2) as Vec3;
  const poses = (f: number): Pose => { const a = (2 * Math.PI * f) / n; return { f, at: mid, see: see * (1 - 0.03 * Math.cos(a)), yaw: -22 * Math.cos(a), pitch: 12 + 4 * Math.sin(a) }; };
  const path = Array.from({ length: Math.ceil(n / 2) + 1 }, (_, i) => poses(Math.min(n, i * 2)));
  return { name: 'sway', clip: st.scene(span.start, n, 'Sway', planes, shoot(path, n, st.aspect)), cues: [] };
}
