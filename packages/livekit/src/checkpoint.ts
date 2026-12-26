/**
 * Works out, for one frame of a film, which filmed page is on screen, exactly where it sits, and how to bring a freshly opened
 * page to the same state. Pure: it reads the project and nothing else.
 */
import { at, clipEnd, fpsNumber, mapTime, sourceTimeAt, unmapTime, type ActionStep, type AnimContext, type Capture, type CaptureClip, type Clip, type Project, type Rect, type Sequence, type Target, type TimeMap, type Transform, type Vec3 } from '@cut/core';
import { deviceInsets } from '@cut/renderer';
import { CheckpointChoices, LIVE_VERSION, type CheckpointData, type Mark, type Placement, type Resume } from './manifest.ts';

/** Something the person can change, told in one sentence. */
export class LiveError extends Error {
  readonly hint?: string;
  constructor(message: string, hint?: string) { super(message); this.name = 'LiveError'; this.hint = hint; }
}

// ───────────────────────────── where the page sits ─────────────────────────────

type Mat = [number, number, number, number, number, number];
const mul = (a: Mat, b: Mat): Mat => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const round = (n: number, d = 1000) => Math.round(n * d) / d;

/** The same context the renderer gives a clip, so expressions land on the same numbers. */
function contextOf(p: Project, c: Clip, fps: number): AnimContext {
  let seed = p.seed;
  for (let i = 0; i < c.id.length; i++) seed = (Math.imul(seed, 31) + c.id.charCodeAt(i)) | 0;
  return { fps, duration: c.duration, seed };
}
/** The renderer's clip placement without the 3D tilt, which is reported instead. */
function matrixOf(t: Transform, w: number, h: number, f: number, a: AnimContext): { m: Mat; flat: boolean } {
  const n = (v: Transform['x'] | undefined, d: number) => (v === undefined ? d : at(v, f, a));
  const s = n(t.scale, 1), r = (n(t.rotation, 0) * Math.PI) / 180, c = Math.cos(r), q = Math.sin(r);
  const m: Mat = mul([c * s, q * s, -q * s, c * s, n(t.x, 0), n(t.y, 0)], [1, 0, 0, 1, -t.anchor[0] * w, -t.anchor[1] * h]);
  return { m, flat: Math.abs(n(t.rotX, 0)) < 0.05 && Math.abs(n(t.rotY, 0)) < 0.05 && Math.abs(n(t.skewX, 0)) < 0.05 };
}

/** A filmed page that is on screen at some frame. */
export interface Shown {
  clip: Clip; captureId: string;
  /** Seconds in the capture. */
  time: number;
  /** Root frame at which the clip starts. */
  origin: number;
  /** Null when no flat page can cover it. */
  placement: Placement | null;
  /** Share of the picture it fills. */
  size: number;
  notes: string[];
}

const PLAIN = new Set(['rounded', 'drop-shadow', 'outline']);
const inTransition = (c: { duration: number; in?: { frames: number }; out?: { frames: number } }, f: number) => Boolean((c.in && f < c.in.frames) || (c.out && f >= c.duration - c.out.frames));

/** Every filmed page on screen, topmost last. */
export function pagesAt(p: Project, seqId: string, frame: number): Shown[] {
  const out: Shown[] = [], root = p.sequences[seqId];
  if (!root) throw new LiveError('That timeline is not in this project.');
  const visit = (seq: Sequence, at0: number, base: Mat | null, origin: number, inherited: string[], depth: number): void => {
    if (depth > 8 || at0 < 0 || at0 >= seq.duration) return;
    const fps = fpsNumber(seq.fps);
    for (const track of seq.tracks) {
      if (track.kind !== 'visual' || track.hidden) continue;
      for (const c of track.clips) {
        if (!c.enabled || at0 < c.start || at0 >= clipEnd(c)) continue;
        const f = at0 - c.start, a = contextOf(p, c, fps);
        if (c.kind === 'scene3d') {
          for (const pl of c.planes) if (pl.source.type === 'capture') out.push({ clip: c, captureId: pl.source.captureId, time: mapTime(pl.source.timeMap, f), origin: origin + c.start, placement: null, size: 0.2, notes: ['The page is part of a 3D scene at this moment, so the live page cannot take its exact place.'] });
          continue;
        }
        if (c.kind !== 'capture' && c.kind !== 'sequence') continue;
        const [w, h] = c.box, { m: own, flat } = matrixOf(c.transform, w, h, f, a), notes = [...inherited];
        if (!flat) notes.push('The page is tilted at this moment, so the live page cannot take its exact place.');
        if (inTransition(c, f)) notes.push('The shot is in the middle of a transition at this moment.');
        const opacity = at(c.transform.opacity, f, a);
        if (opacity < 0.98) notes.push('The shot is partly transparent at this moment.');
        const faithful = flat && !inTransition(c, f) && opacity >= 0.98 && base !== null;
        const m = base && mul(base, own);
        if (c.kind === 'sequence') {
          const inner = p.sequences[c.sequenceId];
          if (!inner) continue;
          const s = Math.min(w / inner.width, h / inner.height);
          visit(inner, c.sourceIn + f, faithful && m ? mul(m, [s, 0, 0, s, (w - inner.width * s) / 2, (h - inner.height * s) / 2]) : null, origin + c.start - c.sourceIn, notes, depth + 1);
          continue;
        }
        if (c.effects.some((e) => e.enabled && !PLAIN.has(e.type)) || c.graph) notes.push('The shot has a colour or blur effect that the live page will not have.');
        if (c.mask) notes.push('The shot is masked, and the live page will show more of itself.');
        const v = at(c.view, f, a) as Vec3, vh = (v[2] * h) / w, s = m ? Math.hypot(m[0], m[1]) : 0;
        const radius = Math.max(at(c.radius, f, a), deviceInsets(c.device, w, h).radius) * s;
        out.push({
          clip: c, captureId: c.captureId, time: sourceTimeAt({ sourceIn: 0, speed: 1, timeMap: c.timeMap }, f, seq.fps), origin: origin + c.start, notes,
          size: Math.min(1, m ? (w * h * s * s) / (root.width * root.height) : 0.2),
          placement: faithful && m ? {
            view: [round(v[0] - v[2] / 2), round(v[1] - vh / 2), round(v[2]), round(vh)],
            box: { cx: round(m[0] * (w / 2) + m[2] * (h / 2) + m[4]), cy: round(m[1] * (w / 2) + m[3] * (h / 2) + m[5]), w: round(w * s), h: round(h * s), rotation: round((Math.atan2(m[1], m[0]) * 180) / Math.PI), radius: round(radius) },
          } : null,
        });
      }
    }
  };
  visit(root, frame, [1, 0, 0, 1, 0, 0], 0, [], 0);
  return out;
}

// ───────────────────────────── how to get there ─────────────────────────────

const ACTS = new Set<ActionStep['type']>(['tap', 'type', 'press', 'select', 'slide', 'hover', 'drag', 'goto']);
const EPS = 0.002;
/** Seconds at which a step begins to show, or null when it left no trace in the film. */
export const startOf = (c: Capture, stepId: string): number | null => c.events.find((e) => e.stepId === stepId && e.type !== 'change' && e.type !== 'settle')?.t ?? null;
const settledAt = (c: Capture, stepId: string): number | null => c.events.findLast((e) => e.stepId === stepId && e.type === 'settle')?.t ?? null;
/** The film records a new picture only when something changed, so a step is over once no more pictures belong to it. */
const stillChanging = (c: Capture, t: number, until: number): boolean => c.frames.some((f) => f.t > t + EPS && f.t < until - EPS);

/** The script steps that lie before a moment of the film, with the last one cut short if it was still going on. */
export function stepsUntil(c: Capture, t: number, prelude: { target: Target; label: string }[] = []): { steps: ActionStep[]; busy: string | null } {
  let last = -1;
  c.script.forEach((s, i) => { const t0 = startOf(c, s.id); if (t0 !== null && t0 < t - EPS) last = i; });
  const steps: ActionStep[] = prelude.map((x, i) => ({ id: `prelude-${i}`, type: 'tap', target: x.target, label: x.label, waitFor: { stableMs: 200 } }));
  let busy: string | null = null;
  c.script.slice(0, last + 1).forEach((s, i) => {
    if (s.type === 'hold') return;
    const step = structuredClone(s);
    if (i === last) {
      const done = settledAt(c, s.id);
      if (done !== null && t < done - EPS && stillChanging(c, t, done)) busy = s.label || s.type;
      if (s.type === 'type') { const soFar = c.events.findLast((e) => e.stepId === s.id && e.type === 'type' && e.t < t - EPS)?.text ?? ''; if (soFar !== s.value) { step.value = soFar; delete step.waitFor; delete step.expect; } }
    }
    steps.push(step);
  });
  return { steps, busy };
}

const valueAt = <T extends { t: number }>(list: T[], t: number): T | undefined => list.findLast((x) => x.t <= t + EPS) ?? list[0];
const overlaps = (r: Rect, w: number, h: number) => r[0] < w && r[1] < h && r[0] + r[2] > 0 && r[1] + r[3] > 0;

/** A page filmed as one tall picture is shown live in a window of normal height, scrolled to where the camera looks. */
function windowFor(c: Capture, placement: Placement | null): { width: number; height: number; scroll: number } {
  const { width, height, mobile } = c.viewport, usual = Math.round(width * (mobile ? 2.174 : 0.625));
  const wholePage = c.script.every((s) => s.type === 'hold') && height > usual * 1.05;
  if (!wholePage) return { width, height, scroll: 0 };
  const v = placement?.view ?? [0, 0, width, usual], h = Math.min(height, Math.max(usual, Math.ceil(v[3])));
  return { width, height: h, scroll: Math.round(Math.max(0, Math.min(height - h, v[1] + v[3] / 2 - h / 2))) };
}

const quoted = (s: string) => `“${s.length > 60 ? `${s.slice(0, 59)}…` : s}”`;
/** The next thing the film does to the page, as an invitation. */
function invitation(s: ActionStep | undefined): string {
  const name = s?.target?.text || s?.target?.name;
  if (!s || !name) return 'This is the real page. Try it, then continue the film.';
  if (s.type === 'type') return `Your turn. Type something into ${quoted(name)}.`;
  if (s.type === 'select' || s.type === 'slide') return `Your turn. Change ${quoted(name)} and watch what happens.`;
  return `Your turn. Tap ${quoted(name)}, or try something else.`;
}
export const nextAction = (c: Capture, t: number): ActionStep | undefined => c.script.find((s) => ACTS.has(s.type) && (startOf(c, s.id) ?? -1) >= t - EPS);

export interface DescribeOptions extends CheckpointChoices {
  /** Which clip to hand over when several pages are on screen. When it is not one of them, the largest is taken. */
  clipId?: string;
  /** Taps that clear a cookie notice, kept with the capture. */
  prelude?: { target: Target; label: string }[];
}
/** Everything a checkpoint at this frame needs. Throws when no filmed page is on screen. */
export function describeCheckpoint(p: Project, seqId: string, frame: number, o: DescribeOptions = {}): CheckpointData {
  const seq = p.sequences[seqId];
  if (!seq) throw new LiveError('That timeline is not in this project.');
  if (!Number.isInteger(frame) || frame < 0 || frame >= seq.duration) throw new LiveError(`Frame ${frame} is outside this timeline, which has ${seq.duration} frames.`);
  const shown = pagesAt(p, seqId, frame).filter((s) => p.captures[s.captureId]);
  const pick = shown.find((s) => s.clip.id === o.clipId) ?? shown.toSorted((a, b) => Number(Boolean(b.placement)) - Number(Boolean(a.placement)) || b.size - a.size)[0];
  if (!pick) throw new LiveError('No filmed page is on screen at this frame, so there is nothing to hand over.', 'Move the checkpoint to a moment that shows your website.');
  const c = p.captures[pick.captureId], t = Math.max(0, pick.time), win = windowFor(c, pick.placement), notes = [...pick.notes];
  const { steps, busy } = stepsUntil(c, t, o.prelude);
  if (win.scroll) steps.push({ id: 'to-view', type: 'scrollTo', value: `y=${win.scroll}`, label: 'Scroll to the part on screen' });
  if (busy) notes.push(`The page is still reacting to ${quoted(busy)} at this moment. A little later it has settled.`);
  const marks: Mark[] = c.anchors.flatMap((a) => {
    const r = valueAt(a.track, t)?.rect;
    if (!r) return [];
    const rect: Rect = [r[0], round(r[1] - win.scroll), r[2], r[3]];
    return overlaps(rect, win.width, win.height) ? [{ selector: a.target.selector, text: valueAt(a.text, t)?.text ?? '', rect }] : [];
  }).slice(0, 14);
  const next = nextAction(c, t), goal = next?.expect ?? next?.waitFor;
  const resume: Resume = o.resume ?? (goal?.selector && goal.text ? { when: 'state', selector: goal.selector, text: goal.text } : { when: 'button' });
  const v = pick.placement?.view;
  return {
    version: LIVE_VERSION, clipId: pick.clip.id, captureId: c.id, captureTime: round(t),
    url: o.url ?? c.finalUrl ?? c.url, window: { width: win.width, height: win.height }, mobile: c.viewport.mobile,
    placement: pick.placement && v ? { ...pick.placement, view: [v[0], round(v[1] - win.scroll), v[2], v[3]] } : null,
    steps, marks, instructions: o.instructions?.trim() || invitation(next), resume, fallback: o.fallback ?? 'guided', mine: o.mine ?? false, allowFraming: o.allowFraming ?? false, chosen: Object.keys(CheckpointChoices.shape).filter((k) => o[k as keyof CheckpointChoices] !== undefined), notes,
  };
}

// ───────────────────────────── where to put one ─────────────────────────────

export interface Suggestion { frame: number; label: string; why: string; score: number; data: CheckpointData }

/** Root frame at which a clip first shows a source moment, or null when it was cut out. */
const frameOf = (map: TimeMap, t: number): number | null => { const f = unmapTime(map, t); return f === null ? null : Math.ceil(f - 1e-6); };
const viewAt = (p: Project, c: CaptureClip, f: number, fps: number): Vec3 => at(c.view, f, contextOf(p, c, fps)) as Vec3;

/**
 * Proposes the moment right before the action that decides the story: the page has settled, the camera rests, the control is in
 * view, and the finger has not started moving yet. Returns nothing when the film never shows somebody using a page.
 */
export function suggestCheckpoints(p: Project, seqId: string, limit = 3): Suggestion[] {
  const root = p.sequences[seqId];
  if (!root) throw new LiveError('That timeline is not in this project.');
  const fps = fpsNumber(root.fps), promise = p.cuts.find((c) => c.sequenceId === seqId)?.promise?.paidAtFrame ?? root.markers.find((m) => m.kind === 'payoff')?.frame;
  const found: Suggestion[] = [];
  const consider = (clip: CaptureClip, origin: number, from: number, to: number) => {
    const c = p.captures[clip.captureId];
    if (!c) return;
    const acts = c.script.filter((s) => ACTS.has(s.type) && startOf(c, s.id) !== null);
    // The script names its own result; otherwise the last action that changed something is the one that mattered.
    const decisive = acts.filter((s) => s.expect?.text), changed = acts.filter((s) => c.events.some((e) => e.stepId === s.id && e.type === 'change'));
    const s = decisive.at(-1) ?? changed.at(-1) ?? acts.at(-1);
    if (!s) return;
    const t = startOf(c, s.id)!, hit = frameOf(clip.timeMap, t);
    if (hit === null || origin + hit <= from || origin + hit >= to) return;
    // The page rests from its last new picture on, or, when something on it never stops moving, from where it was called settled.
    const settled = c.events.findLast((e) => e.t <= t + EPS && e.stepId !== s.id && e.type === 'settle')?.t ?? 0;
    const before = Math.min(settled, c.frames.findLast((f) => f.t < t - EPS)?.t ?? 0);
    const lo = Math.max(from - origin, frameOf(clip.timeMap, before) ?? 0, hit - Math.round(fps * 1.5)), hi = hit - 1;
    if (hi < lo) return;
    const calm = hit - clip.pointer.travel - 1, target = c.events.find((e) => e.stepId === s.id && e.rect)?.rect;
    let best: { f: number; cost: number } | null = null;
    for (let f = lo; f <= hi; f++) {
      const v = viewAt(p, clip, f, fps), u = viewAt(p, clip, Math.min(clip.duration - 1, f + 1), fps);
      const moving = (Math.hypot(u[0] - v[0], u[1] - v[1]) + Math.abs(u[2] - v[2])) / v[2], vh = (v[2] * clip.box[1]) / clip.box[0];
      const seen = !target || (target[0] + target[2] / 2 > v[0] - v[2] / 2 && target[0] + target[2] / 2 < v[0] + v[2] / 2 && target[1] > v[1] - vh / 2 && target[1] + target[3] < v[1] + vh / 2);
      const cost = Math.min(3, moving * 400) + (seen ? 0 : 2) + (inTransition(clip, f) ? 3 : 0) + Math.abs(f - calm) / fps + (f > calm ? 0.4 : 0);
      if (!best || cost < best.cost - 1e-9) best = { f, cost };
    }
    if (!best) return;
    const frame = origin + best.f, data = describeCheckpoint(p, seqId, frame, { clipId: clip.id });
    const paid = promise !== undefined && promise >= origin + hit && promise - origin - hit < fps * 3;
    const score = (s.expect?.text ? 0.45 : 0.25) + (paid ? 0.25 : 0) + (data.placement ? 0.2 : 0) + (frame > fps * 1.5 ? 0.1 : 0) - Math.min(0.3, best.cost * 0.08);
    const name = s.target?.text || s.target?.name || s.label;
    found.push({ frame, label: `Your turn: ${name}`, why: `The film is about to use ${quoted(name)}${s.expect?.text ? `, and the page answers ${quoted(s.expect.text)}` : ', which changes the page'}.`, score: round(Math.max(0, score), 100), data });
  };
  const visit = (id: string, offset: number, from: number, to: number, depth: number): void => {
    const seq = p.sequences[id];
    if (!seq || depth > 8) return;
    for (const track of seq.tracks) if (track.kind === 'visual' && !track.hidden) for (const c of track.clips) {
      if (!c.enabled) continue;
      const a = Math.max(from, offset + c.start), b = Math.min(to, offset + clipEnd(c));
      if (b <= a) continue;
      if (c.kind === 'capture') consider(c, offset + c.start, a, b);
      if (c.kind === 'sequence') visit(c.sequenceId, offset + c.start - c.sourceIn, a, b, depth + 1);
    }
  };
  visit(seqId, 0, 0, root.duration, 0);
  const seen = new Set<string>(), out: Suggestion[] = [];
  for (const x of found.sort((a, b) => b.score - a.score || b.frame - a.frame)) {
    const key = `${x.data.captureId}|${x.label}`;
    if (seen.has(key) || out.some((o) => Math.abs(o.frame - x.frame) < fps * 2)) continue;
    seen.add(key);
    out.push(x);
  }
  return out.slice(0, limit);
}


/** What a person decided about a stored checkpoint, ready to be passed to `describeCheckpoint` again. */
export function choicesOf(data: unknown): DescribeOptions {
  const d = (data ?? {}) as Record<string, unknown>, chosen = Array.isArray(d.chosen) ? d.chosen : [];
  const r = CheckpointChoices.safeParse(Object.fromEntries(Object.keys(CheckpointChoices.shape).filter((k) => chosen.includes(k)).map((k) => [k, d[k]])));
  return { ...(r.success ? r.data : {}), ...(typeof d.clipId === 'string' && { clipId: d.clipId }) };
}
