/**
 * Looks at a laid-out cut the way a strict viewer would, using what is known about the filmed pages: is anything sliced by the edge
 * of a picture, is the first frame a finished one, does too much come after the answer, does the voice drop out, does a loop close.
 * What it finds goes on the cut as a warning; a cover that would show a sliced page is not offered.
 */
import { at, type CaptureClip, type Clip, type CutPlan, type Rect, type Sequence, type StudioContext, type Vec3 } from '@cut/core';
import { looksWrong, see, slicedBy, type Slice } from './see.ts';

const FPS = 30;
/** Seconds of the cut that are allowed to pass without a word when someone tells the story. */
const SILENCE = 3.2;
/** Share of a cut that may follow the answer. */
const AFTER = 0.56;
const captures = (s: Sequence): CaptureClip[] => s.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((t) => t.clips).filter((c): c is CaptureClip => c.kind === 'capture');
const ends = (c: Clip) => c.start + c.duration;

/** Page area a capture clip shows at one of its frames, in CSS pixels, without what lies beyond the bottom of the canvas. */
function shownAt(c: CaptureClip, f: number, s: Sequence): Rect {
  const [x, y, w] = at(c.view, f, { fps: FPS, duration: c.duration }) as Vec3, px = c.box[0] / w, top = y - c.box[1] / px / 2, cy = typeof c.transform.y === 'number' ? c.transform.y : s.height / 2, over = Math.max(0, cy + c.box[1] / 2 - s.height);
  return [x - w / 2, top, w, (c.box[1] - over) / px];
}
const sourceAt = (c: CaptureClip, f: number): number => { let i = 0; while (i + 1 < c.timeMap.length - 1 && c.timeMap[i + 1].f <= f) i++; const a = c.timeMap[i], b = c.timeMap[i + 1]; return b.f === a.f ? b.s : a.s + ((Math.max(a.f, Math.min(f, b.f)) - a.f) / (b.f - a.f)) * (b.s - a.s); };

/** Type or shapes that the sides of the picture cut through at one frame of a sequence. */
export async function slicedAt(ctx: Pick<StudioContext, 'project' | 'projectDir'>, s: Sequence, frame: number, sides: Slice['side'][] = ['left', 'right'], /** Part of the page a crop may go through: an illustration, or what stands under a list. */ loose: Rect | null = null): Promise<Slice[]> {
  const out: Slice[] = [];
  for (const c of captures(s)) {
    if (c.start > frame || ends(c) <= frame) continue;
    const f = frame - c.start, page = ctx.project.captures[c.captureId], seen = await see(ctx.projectDir, page, sourceAt(c, f));
    out.push(...slicedBy(seen, shownAt(c, f, s), sides).filter((x) => looksWrong(x) && !(loose && x.thing.kind === 'shape' && x.thing.rect[1] >= loose[1] - 2 && x.thing.rect[1] + x.thing.rect[3] <= loose[1] + loose[3] + 2)));
  }
  return out;
}
/** Share of a cut that follows its answer, and share in which nothing moves for a second or more. */
export function pacing(s: Sequence, paidAt: number | undefined): { after: number; still: number } {
  const moving = new Array<boolean>(s.duration).fill(false), mark = (from: number, to: number) => { for (let f = Math.max(0, Math.round(from)); f < Math.min(s.duration, Math.round(to)); f++) moving[f] = true; };
  for (const c of s.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((t) => t.clips)) {
    if (c.kind !== 'texture') mark(c.start, c.start + 5);
    if (c.kind === 'capture') {
      c.timeMap.slice(1).forEach((b, i) => { const a = c.timeMap[i]; if (b.s - a.s > 0.03) mark(c.start + a.f, c.start + b.f); });
      const keys = Array.isArray(c.view) || 'expr' in c.view ? [] : c.view.keys;
      keys.slice(1).forEach((b, i) => { const a = keys[i]; if (Math.max(...b.v.map((v, n) => Math.abs(v - a.v[n]))) / a.v[2] > 0.05) mark(c.start + a.f, c.start + b.f); });
      c.highlights.forEach((h) => mark(c.start + h.from, c.start + h.from + 11));
    }
  }
  let still = 0, run = 0;
  for (let f = 0; f <= s.duration; f++) if (f < s.duration && !moving[f]) run++; else { if (run >= FPS) still += run; run = 0; }
  return { after: paidAt === undefined ? 0 : 1 - paidAt / s.duration, still: still / s.duration };
}
/** Longest time without speech in a narrated cut, opening included. */
function silence(list: Sequence[]): { sec: number; at: number } {
  const [main, first] = list, says = [main, first].flatMap((s) => (s ? s.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'audio' && c.bus === 'voice') : [])).sort((a, b) => a.start - b.start);
  let sec = 0, from = 0, at0 = 0;
  for (const c of [...says, { start: main.duration, duration: 0 } as Clip]) { if ((c.start - from) / FPS > sec) { sec = (c.start - from) / FPS; at0 = from / FPS; } from = Math.max(from, ends(c)); }
  return { sec, at: at0 };
}

/** First moment at which two lines are spoken over each other. Clips carry a little silence around the words, which may overlap. */
function talkedOver(s: Sequence): number | null {
  const says = s.tracks.flatMap((t) => t.clips).filter((c) => c.kind === 'audio' && c.bus === 'voice').sort((a, b) => a.start - b.start);
  for (let i = 1; i < says.length; i++) if (ends(says[i - 1]) - says[i].start > 6) return says[i].start / FPS;
  return null;
}

export async function reviewed(ctx: StudioContext, plan: CutPlan, o: { loops?: boolean; /** Second at which the answer has been given in full, when saying it takes a while. */ answered?: number; loose?: Rect | null } = {}): Promise<CutPlan> {
  const [main, ...openings] = plan.sequences, warnings = [...plan.cut.warnings], say = (s: string) => { if (!warnings.includes(s)) warnings.push(s); }, paidAt = o.answered !== undefined ? o.answered * FPS : plan.cut.promise?.paidAtFrame;
  for (const [i, s] of plan.sequences.entries()) {
    const seconds = new Set<string>(), label = i ? `Opening “${main.openings?.variants[i - 1]?.label ?? s.name}”: ` : '';
    for (const c of captures(s)) {
      // A camera on its way somewhere may cross a line. Where it stands, nothing may be cut.
      for (const f of new Set([c.start, c.start + c.duration - 1])) { const cut = await slicedAt(ctx, s, f, undefined, o.loose); if (cut.length && !seconds.has(cut[0].side)) { seconds.add(cut[0].side); say(`${label}the shot at ${(f / FPS).toFixed(1)} s cuts through ${cut[0].thing.kind === 'type' ? 'a line of type' : 'part of the page'} at its ${cut[0].side} edge.`); break; } }
    }
  }
  for (const s of plan.sequences) { const over = talkedOver(s); if (over !== null) say(`Two lines are spoken over each other at ${over.toFixed(1)} s.`); }
  const p = pacing(main, paidAt);
  if (p.after > AFTER) say(`${Math.round(p.after * 100)}% of this cut comes after the answer. People tend to leave once they have it.`);
  if (plan.cut.direction.voice === 'narration') { const q = silence([main, openings[0]]); if (q.sec > SILENCE) say(`Nobody speaks for ${q.sec.toFixed(1)} s from ${q.at.toFixed(1)} s, although this cut has a narrator.`); }
  if (o.loops && openings[0]) {
    const a = captures(openings[0]).find((c) => c.start === 0), z = captures(main).filter((c) => ends(c) >= main.duration - 1).sort((x, y) => ends(y) - ends(x))[0];
    if (a && z) { const va = shownAt(a, 0, openings[0]), vz = shownAt(z, z.duration - 1, main); if (va.some((v, i) => Math.abs(v - vz[i]) > 4)) say('The last picture is not the first one again, so a replay will jump.'); }
  }
  const covers = [];
  for (const c of plan.cut.covers) { const s = c.frame < (main.openings?.handoff ?? 0) && openings[0] ? openings[0] : main; if (!(await slicedAt(ctx, s, c.frame, undefined, o.loose)).length) covers.push(c); }
  return { ...plan, cut: { ...plan.cut, warnings, covers: covers.length ? covers : plan.cut.covers } };
}
