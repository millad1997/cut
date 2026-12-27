/** Finding where a measured audience left faster than that same video's own normal rate. */
import { secToFrames, type Cut, type Project } from '@cut/core';
import { retentionAt } from './retention.ts';
import { weightedMedian } from './stats.ts';
import { momentAt, readTimeline, type Moment } from './timeline.ts';
import type { RetentionCurve } from './types.ts';

export interface Drop {
  /** Measured from an audience. Predictions made without one are a different type (see PredictedIssue). */
  type: 'measured-drop';
  id: string; rank: number; curveId: string;
  fromSec: number; toSec: number; fromFrame: number; toFrame: number;
  /** Frame where the loss was fastest. */
  steepestFrame: number;
  /** The start and end of nearly every curve fall quickly, so those are labelled and ranked after drops in the middle. */
  zone: 'opening' | 'middle' | 'ending';
  fromPct: number; toPct: number;
  /** Percentage points lost, and how many of them are beyond this video's usual rate of loss. */
  lostPts: number; extraPts: number; timesUsual: number | null;
  viewersLost: number | null;
  confidence: 'clear' | 'slight';
  /** How far the true moment could be from the one shown. */
  timingSec: number;
  moment: Moment; notes: string[];
}
export interface DropReport {
  drops: Drop[];
  /** Places the curve goes up, which means people replayed them. */
  rises: { fromSec: number; toSec: number; gainPts: number }[];
  /** Share of the remaining viewers who leave in a typical second, in percent, and the noise around it. */
  usualLossPerSec: number; noisePerSec: number;
  /** False when the curve and the timeline are different lengths, so frames may not match what people saw. */
  aligned: boolean; warnings: string[];
}

export function findDrops(curve: RetentionCurve, project: Project, sequenceId: string, o: { cut?: Cut | null; views?: number | null } = {}): DropReport {
  const t = readTimeline(project, sequenceId, o.cut), pts = curve.points, warnings: string[] = [];
  const seqSec = (t.duration * t.fps.den) / t.fps.num, views = o.views ?? curve.views;
  const aligned = Math.abs(seqSec - curve.durationSec) <= Math.max(0.5, seqSec * 0.03);
  if (!aligned) warnings.push(`The posted video was ${Math.round(curve.durationSec * 10) / 10} s long and this timeline is ${Math.round(seqSec * 10) / 10} s. The edit has changed since, or this graph belongs to another post, so the frames shown may not be what people saw.`);
  const first = pts[0].t, last = pts[pts.length - 1].t, step = Math.max(0.05, curve.spacingSec), win = Math.max(0.5, step);
  if (last - first < step * 4) warnings.push('The graph covers very little of the video, so only a rough reading is possible.');
  const read = (s: number) => retentionAt(curve, Math.min(last, Math.max(first, s)))!;
  // Loss is measured against the people still there, so an ordinary fading curve has one steady rate instead of looking steep early on.
  const left = (s: number) => Math.max(0.5, read(s));
  const centres: number[] = [];
  for (let s = first + step / 2; s < last; s += step) centres.push(s);
  const rate = centres.map((c) => { const a = Math.max(first, c - win / 2), b = Math.min(last, c + win / 2); return (Math.log(left(a)) - Math.log(left(b))) / (b - a); });
  // Late in a long video few people are left and rounding swamps the rate, so each moment counts by how many were watching.
  const watching = centres.map(left), usual = Math.max(0, weightedMedian(rate, watching));
  // 1.4826 turns a median deviation into a standard deviation for ordinary noise.
  const noise = 1.4826 * weightedMedian(rate.map((r) => Math.abs(r - usual)), watching);
  // Rounding alone moves a difference by about 0.4 of a step.
  const floor = centres.map((c) => Math.max(noise, (0.41 * curve.resolutionPct) / left(c) / win, 0.001));

  const drops: Drop[] = [], minExtra = Math.max(1.5, 2 * curve.resolutionPct);
  for (let i = 0; i < centres.length; i++) {
    if (rate[i] <= usual + 3 * floor[i]) continue;
    let a = i, b = i;
    while (a > 0 && rate[a - 1] > usual + floor[a - 1]) a--;
    while (b < centres.length - 1 && rate[b + 1] > usual + floor[b + 1]) b++;
    i = b;
    // The smoothing window spreads a drop outwards; pull the ends back to where the measured line itself steepens.
    const raw = (k: number) => (Math.log(left(centres[k] - step / 2)) - Math.log(left(centres[k] + step / 2))) / step;
    while (a < b && raw(a) <= usual + floor[a]) a++;
    while (b > a && raw(b) <= usual + floor[b]) b--;
    const from = centres[a] - step / 2, to = Math.min(last, centres[b] + step / 2), p0 = read(from), p1 = read(to), len = to - from;
    const lost = p0 - p1, extra = lost - p0 * (1 - Math.exp(-usual * len));
    if (extra < minExtra) continue;
    let peak = a;
    for (let k = a; k <= b; k++) if (raw(k) > raw(peak)) peak = k;
    const fromFrame = Math.min(t.duration - 1, secToFrames(from, t.fps)), toFrame = Math.min(t.duration, secToFrames(to, t.fps)), steepest = Math.min(t.duration - 1, secToFrames(centres[peak], t.fps));
    const zone = from < 1 ? 'opening' : to >= curve.durationSec - 0.75 && from >= curve.durationSec - 2.5 ? 'ending' : 'middle';
    const share = Math.min(1, lost / Math.max(p0, 1)), n = views !== null ? (views * p0) / 100 : null;
    const notes: string[] = [], luck = n ? 100 * Math.sqrt((share * (1 - share)) / n) * (p0 / 100) : 0;
    // Three deviations rather than two, because the whole curve is searched and some moment always looks worst.
    const small = n !== null && (extra < 3 * luck || (lost / 100) * views! < 15);
    if (zone === 'opening') notes.push('Almost every video loses people fastest at the start. Compare this with your other posts’ openings before treating it as a fault.');
    if (zone === 'ending') notes.push('People leave as a video finishes, so a fall here is normal.');
    if (small) notes.push(`That is only about ${Math.max(1, Math.round((lost / 100) * views!))} viewers, few enough to be chance.`);
    if (views === null) notes.push('The number of views behind this graph is not recorded, so CUT cannot say how much of this is chance.');
    drops.push({
      type: 'measured-drop', id: `drop_${curve.id}_${fromFrame}`, rank: 0, curveId: curve.id, fromSec: from, toSec: to, fromFrame, toFrame, steepestFrame: steepest, zone,
      fromPct: p0, toPct: p1, lostPts: lost, extraPts: extra, timesUsual: usual > 0.0005 ? (Math.log(left(from)) - Math.log(left(to))) / len / usual : null, viewersLost: views === null ? null : Math.round((lost / 100) * views),
      confidence: !small && centres.length >= 8 && extra >= 3 * floor[peak] * p0 * len ? 'clear' : 'slight', timingSec: Math.round((step / 2) * 100) / 100,
      moment: momentAt(t, steepest, fromFrame, toFrame), notes,
    });
  }
  drops.sort((x, y) => Number(y.zone === 'middle') - Number(x.zone === 'middle') || y.extraPts - x.extraPts).forEach((d, i) => { d.rank = i + 1; });
  const rises: DropReport['rises'] = [];
  for (let i = 1; i < pts.length; i++) {
    const gain = pts[i].pct - pts[i - 1].pct;
    if (gain <= 0) continue;
    const prev = rises[rises.length - 1];
    if (prev && Math.abs(prev.toSec - pts[i - 1].t) < 1e-6) { prev.toSec = pts[i].t; prev.gainPts += gain; } else rises.push({ fromSec: pts[i - 1].t, toSec: pts[i].t, gainPts: gain });
  }
  return { drops, rises: rises.filter((r) => r.gainPts >= Math.max(2, 2 * curve.resolutionPct)), usualLossPerSec: usual * 100, noisePerSec: noise * 100, aligned, warnings };
}
