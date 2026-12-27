/**
 * Works out what a checkpoint needs: which filmed page the viewer takes over and how to bring a freshly opened one to the same
 * state. Also proposes where to put a checkpoint. Pure: it reads the project and nothing else.
 */
import { clipEnd, fpsNumber, mapTime, unmapTime, type ActionStep, type Capture, type Project, type Rect, type Target, type TimeMap } from '@cut/core';
import { CheckpointChoices, LIVE_VERSION, type CheckpointData, type Mark, type Placement, type Resume } from './manifest.ts';
import { pagesAt, round, type Shown } from './pages.ts';
import { cornersOf, fromCorners, landing, project } from './perspective.ts';

/** Something the person can change, told in one sentence. */
export class LiveError extends Error {
  readonly hint?: string;
  constructor(message: string, hint?: string) { super(message); this.name = 'LiveError'; this.hint = hint; }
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

/** The film's own next moment at which the page shows what the viewer is asked to bring about, and has come to rest. Null when the film leaves the page before that. */
function doneAt(p: Project, seqId: string, frame: number, c: Capture, t: number, want: { selector: string; text?: string }): { frame: number; placement: Placement | null } | null {
  const plain = (s: string) => s.replace(/\s+/g, ''), track = c.anchors.find((a) => a.target.selector === want.selector)?.text, says = track?.find((x) => x.t > t + EPS && want.text !== undefined && plain(x.text).includes(plain(want.text)));
  if (!says) return null;
  const rest = Math.max(says.t, c.events.find((e) => e.type === 'settle' && e.t >= says.t - EPS)?.t ?? says.t), seq = p.sequences[seqId], last = Math.min(seq.duration, frame + Math.round(fpsNumber(seq.fps) * 10));
  for (let f = frame + 1; f < last; f++) {
    const page = pagesAt(p, seqId, f).find((x) => x.captureId === c.id);
    if (!page) return null;
    if (page.time >= rest - EPS) return { frame: f, placement: page.placement };
  }
  return null;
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

/** A film may show details of a page beside the page itself. The viewer gets the largest, if it can be covered. */
const main = (pages: Shown[]): Shown | undefined => pages.toSorted((a, b) => Number(Boolean(b.placement)) - Number(Boolean(a.placement)) || b.size - a.size)[0];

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
  const shown = pagesAt(p, seqId, frame).filter((x) => p.captures[x.captureId]);
  const pick = shown.find((s) => s.clip.id === o.clipId) ?? main(shown);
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
  const v = pick.placement?.view, inWindow = (x: Placement): Placement => ({ ...x, view: [x.view[0], round(x.view[1] - win.scroll), x.view[2], x.view[3]] }), done = resume.when === 'state' ? doneAt(p, seqId, frame, c, t, resume) : null;
  return {
    version: LIVE_VERSION, clipId: pick.clip.id, captureId: c.id, captureTime: round(t),
    url: o.url ?? c.finalUrl ?? c.url, window: { width: win.width, height: win.height }, mobile: c.viewport.mobile,
    placement: pick.placement && v ? inWindow(pick.placement) : null,
    steps, marks, instructions: o.instructions?.trim() || invitation(next), resume, ...(done && { done: { frame: done.frame, placement: done.placement && inWindow(done.placement) } }), fallback: o.fallback ?? 'guided', mine: o.mine ?? false, allowFraming: o.allowFraming ?? false, chosen: Object.keys(CheckpointChoices.shape).filter((k) => o[k as keyof CheckpointChoices] !== undefined), notes,
  };
}

// ───────────────────────────── where to put one ─────────────────────────────

export interface Suggestion { frame: number; label: string; why: string; score: number; data: CheckpointData }

/** One stretch of the film that plays a filmed page. Frames are the film's; `origin` is where its time map starts. */
interface Stretch { captureId: string; map: TimeMap; origin: number; from: number; to: number; travel: number }
function stretches(p: Project, seqId: string): Stretch[] {
  const out: Stretch[] = [];
  const visit = (id: string, offset: number, from: number, to: number, depth: number): void => {
    const seq = p.sequences[id];
    if (!seq || depth > 8) return;
    for (const track of seq.tracks) if (track.kind === 'visual' && !track.hidden) for (const c of track.clips) {
      const origin = offset + c.start, a = Math.max(from, origin), b = Math.min(to, offset + clipEnd(c), offset + seq.duration);
      if (!c.enabled || b <= a) continue;
      if (c.kind === 'capture') out.push({ captureId: c.captureId, map: c.timeMap, origin, from: a, to: b, travel: c.pointer.travel });
      if (c.kind === 'sequence') visit(c.sequenceId, origin - c.sourceIn, a, b, depth + 1);
      if (c.kind === 'scene3d') for (const pl of c.planes) {
        if (pl.source.type === 'capture') out.push({ captureId: pl.source.captureId, map: pl.source.timeMap, origin, from: a, to: b, travel: pl.source.pointer?.travel ?? 0 });
        if (pl.source.type === 'sequence') visit(pl.source.sequenceId, origin, a, b, depth + 1);
      }
    }
  };
  visit(seqId, 0, 0, p.sequences[seqId].duration, 0);
  return out;
}

const mapOf = (x: Placement) => fromCorners(x.view, x.quad ?? boxCorners(x));
function boxCorners({ box: b }: Placement) {
  const a = (b.rotation * Math.PI) / 180, m = [Math.cos(a), -Math.sin(a), b.cx, Math.sin(a), Math.cos(a), b.cy, 0, 0, 1] as Parameters<typeof landing>[0];
  return landing(m, [-b.w / 2, -b.h / 2, b.w, b.h]);
}
/** How far the page's visible corners travel in the picture from one frame to the next, px. */
const drift = (p: Placement, q: Placement): number => { const A = mapOf(p), B = mapOf(q); return Math.max(...cornersOf(p.view).map(([x, y]) => { const u = project(A, x, y), v = project(B, x, y); return Math.hypot(u[0] - v[0], u[1] - v[1]); })); };

/**
 * Proposes the moment right before the action that decides the story: the page has settled, the camera rests, the control is in
 * view, and the finger has not started moving yet. The page may have been on screen since an earlier shot. Returns nothing when
 * the film never shows somebody using a page.
 */
export function suggestCheckpoints(p: Project, seqId: string, limit = 3): Suggestion[] {
  const root = p.sequences[seqId];
  if (!root) throw new LiveError('That timeline is not in this project.');
  const fps = fpsNumber(root.fps), promise = p.cuts.find((c) => c.sequenceId === seqId)?.promise?.paidAtFrame ?? root.markers.find((m) => m.kind === 'payoff')?.frame;
  const seenAt = new Map<number, Shown[]>(), pages = (f: number): Shown[] => { let s = seenAt.get(f); if (!s) seenAt.set(f, (s = pagesAt(p, seqId, f))); return s; };

  /** The best frame to stop at before `s` happens at frame `hit`. */
  const before = (c: Capture, s: ActionStep, t: number, hit: number, travel: number): { f: number; cost: number; page: Shown } | null => {
    // The page rests from its last new picture on, or, when something on it never stops moving, from where it was called settled.
    const settled = c.events.findLast((e) => e.t <= t + EPS && e.stepId !== s.id && e.type === 'settle')?.t ?? 0, rest = Math.min(settled, c.frames.findLast((f) => f.t < t - EPS)?.t ?? 0);
    const calm = hit - travel - 1, target = c.events.find((e) => e.stepId === s.id && e.rect)?.rect;
    let best: ReturnType<typeof before> = null;
    for (let f = hit - 1; f >= Math.max(0, hit - Math.round(fps * 1.5)); f--) {
      const page = main(pages(f).filter((x) => x.captureId === c.id && x.time <= t + EPS && x.time >= rest - EPS));
      if (!page) break;
      const next = pages(f + 1).find((x) => x.captureId === c.id && x.clip.id === page.clip.id), pl = page.placement;
      const moving = pl && next?.placement ? drift(pl, next.placement) / root.width : 0, spot = pl && target ? project(mapOf(pl), target[0] + target[2] / 2, target[1] + target[3] / 2) : null;
      const inView = !pl || !target || (spot![0] > 0 && spot![0] < root.width && spot![1] > 0 && spot![1] < root.height && target[1] > pl.view[1] && target[1] + target[3] < pl.view[1] + pl.view[3] && target[0] + target[2] / 2 > pl.view[0] && target[0] + target[2] / 2 < pl.view[0] + pl.view[2]);
      const cost = Math.min(3, moving * 400) + (inView ? 0 : 2) + (pl ? 0 : 3) + (page.notes.length ? 1 : 0) + Math.abs(f - calm) / fps + (f > calm ? 0.4 : 0);
      if (!best || cost < best.cost - 1e-9) best = { f, cost, page };
    }
    return best;
  };

  const found: Suggestion[] = [];
  for (const x of stretches(p, seqId)) {
    const c = p.captures[x.captureId];
    if (!c) continue;
    const acts = c.script.filter((s) => ACTS.has(s.type) && startOf(c, s.id) !== null);
    // The script names its own result; otherwise the last action that changed something is the one that mattered.
    const ranks = [acts.filter((s) => s.expect?.text), acts.filter((s) => c.events.some((e) => e.stepId === s.id && e.type === 'change')), acts];
    for (const [rank, steps] of ranks.entries()) {
      const here = steps.toReversed().flatMap((s, back): Suggestion[] => {
        const t = startOf(c, s.id)!, f = unmapTime(x.map, t);
        if (f === null) return [];
        // The film may hold its breath on this very moment. The action begins when the hold ends, if it does.
        let hit = x.origin + Math.ceil(f - 1e-6);
        while (hit < x.to && mapTime(x.map, hit + 1 - x.origin) <= t + EPS) hit++;
        if (hit < x.from || hit >= x.to) return [];
        const best = before(c, s, t, hit, x.travel);
        if (!best) return [];
        const data = describeCheckpoint(p, seqId, best.f, { clipId: best.page.clip.id }), paid = promise !== undefined && promise >= hit && promise - hit < fps * 3;
        const score = (rank === 0 ? 0.45 : 0.25) - (back ? 0.05 : 0) + (paid ? 0.25 : 0) + (data.placement ? 0.2 : 0) + (best.f > fps * 1.5 ? 0.1 : 0) - Math.min(0.3, best.cost * 0.08);
        const name = s.target?.text || s.target?.name || s.label;
        return [{ frame: best.f, label: `Your turn: ${name}`, why: `The film is about to use ${quoted(name)}${s.expect?.text ? `, and the page answers ${quoted(s.expect.text)}` : ', which changes the page'}.`, score: round(Math.max(0, score), 100), data }];
      });
      found.push(...here);
      if (here.length) break;
    }
  }
  const seen = new Set<string>(), out: Suggestion[] = [];
  for (const x of found.sort((a, b) => b.score - a.score || b.frame - a.frame)) {
    const key = `${x.data.captureId}|${x.label}`;
    // Something in the middle of the work is no turn for the viewer when the film has a real one.
    if (seen.has(key) || out.some((o) => Math.abs(o.frame - x.frame) < fps * 2) || x.score < (out[0]?.score ?? 0) - 0.3) continue;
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
