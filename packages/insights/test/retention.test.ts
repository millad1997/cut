import { describe, expect, it } from 'vitest';
import { rng } from '@cut/core';
import { explain, findDrops, parseRetention, predictedIssues, retentionAt } from '../src/index.ts';
import { curve, makeProject } from './helpers.ts';

const ok = (o: Parameters<typeof parseRetention>[0]) => { const r = parseRetention(o); if (!r.ok) throw new Error(r.reason); return r; };

describe('reading a retention graph', () => {
  it('places percent-of-video points on the clock and keeps replays above 100%', () => {
    const r = ok({ name: 'r.csv', durationSec: 20, text: 'Video position (%),Absolute audience retention (%),Relative audience retention (%)\n0,112.5,60\n25,80,55\n50,86,50\n75,60,50\n100,41,40' });
    expect(r.curve.points.map((p) => [p.t, p.pct])).toEqual([[0, 112.5], [5, 80], [10, 86], [15, 60], [20, 41]]);
    expect(r.curve.notes[0]).toMatch(/above 100%/);
    expect(r.problems.some((p) => /compares this video with others/.test(p.message))).toBe(true);
    expect(retentionAt(r.curve, 7.5)).toBe(83);
  });
  it('reads clock times, ratios and decimal commas', () => {
    expect(ok({ name: 'r', text: 'Time\tStill watching\n0:00\t100%\n0:02\t71%\n0:04\t60%\n0:06\t55%\n0:08\t50%' }).curve).toMatchObject({ durationSec: 8, spacingSec: 2, resolutionPct: 1 });
    const r = ok({ name: 'r', durationSec: 10, text: 'elapsedVideoTimeRatio;audienceWatchRatio\n0,01;1,2\n0,25;0,8\n0,5;0,6\n0,75;0,5\n1;0,4' });
    expect([r.detected.x, r.detected.y, r.curve.points[1]]).toEqual(['ratio', 'ratio', { t: 2.5, pct: 80 }]);
  });
  it('leaves gaps blank instead of filling them', () => {
    const r = ok({ name: 'r', durationSec: 10, text: 'seconds,retention %\n1,90\n2,\n3,70\n4,65\n5,60\n6,58' });
    expect(r.curve.points).toHaveLength(5);
    expect(retentionAt(r.curve, 0.5)).toBeNull();
    expect(retentionAt(r.curve, 9)).toBeNull();
    expect(r.curve.notes).toHaveLength(2);
  });
  it('refuses to draw a curve from an average, and says why', () => {
    for (const text of ['Views,Average watch time\n1000,0:07', 'Post,Views,Average percentage viewed (%)\n1,10,50\n2,11,52\n3,12,55\n4,10,40\n5,9,44', '{"average_watch_time": 7.2, "views": 100}']) {
      const r = parseRetention({ name: 'x', text, durationSec: 15 });
      expect(r).toMatchObject({ ok: false, code: 'aggregate-only' });
      if (!r.ok) expect(r.reason).toMatch(/Many different curves give the same average/);
    }
  });
  it('asks for what it needs and rejects what is not a curve', () => {
    const code = (text: string, durationSec?: number) => { const r = parseRetention({ name: 'x', text, durationSec }); return r.ok ? 'ok' : r.code; };
    const five = (h: string, xs: number[]) => `${h}\n${xs.map((x, i) => `${x},${100 - i * 10}`).join('\n')}`;
    expect(code(five('position,retention', [0, 25, 50, 75, 100]))).toBe('needs-duration');
    expect(code(five('x,retention', [0, 25, 50, 75, 99]))).toBe('needs-unit');
    expect(code('time,retention\n0,100\n1,80\n2,70', 10)).toBe('too-few-points');
    expect(code('time,relative retention\n0,1\n1,1\n2,1\n3,1\n4,1', 10)).toBe('not-a-curve');
    for (const junk of ['', 'hello', '[1,2', '{"points":[]}', 'a,b,c\n1']) expect(code(junk, 10), junk).not.toBe('ok');
  });
});

describe('finding drops', () => {
  const { project, cut } = makeProject();
  it('sees nothing unusual in a steadily fading curve, even with rounding', () => {
    for (const base of [0.01, 0.03, 0.08]) expect(findDrops(curve([], { base }), project, 'main').drops, String(base)).toEqual([]);
    expect(findDrops(curve([], { dur: 135, step: 1.35 }), project, 'main').drops).toEqual([]);
    const [d] = findDrops(curve([[60, 61, 0.35]], { base: 0.01, dur: 135, step: 1.35 }), project, 'main').drops;
    expect(Math.abs(d.fromSec - 60)).toBeLessThan(2);
  });
  it('finds a drop, and what was on screen, said, heard and cut there', () => {
    const r = findDrops(curve([[5, 5.6, 0.25]]), project, 'main', { cut });
    expect(r.drops).toHaveLength(1);
    const d = r.drops[0];
    expect(d).toMatchObject({ type: 'measured-drop', zone: 'middle', confidence: 'clear', rank: 1 });
    expect(Math.abs(d.fromSec - 5)).toBeLessThan(0.35);
    expect(Math.abs(d.toSec - 5.6)).toBeLessThan(0.35);
    expect(d.steepestFrame).toBeGreaterThanOrEqual(145);
    expect(d.steepestFrame).toBeLessThanOrEqual(170);
    expect(d.moment.picture[0]).toMatchObject({ clipId: 'second', beat: 'context', source: { name: 'film.mov' } });
    expect(d.moment.line!.text).toBe('Then you wait for the last person.');
    expect(d.moment.onScreenText[0].text).toBe('Weekender');
    expect(d.moment.sound.map((s) => s.bus)).toEqual(['music']);
    expect(d.moment.edits.some((e) => e.what === 'cut' && e.frame === 150)).toBe(true);
    expect(d.moment.payoffShown).toBe(false);
  });
  it('labels the start and the end as places every video loses people', () => {
    const r = findDrops(curve([[0, 0.9, 0.4], [14.2, 15, 0.3]]), project, 'main', { cut });
    expect(r.drops.map((d) => d.zone).sort()).toEqual(['ending', 'opening']);
  });
  it('doubts a drop made of a few people, and one with no view count', () => {
    expect(findDrops(curve([[5, 5.6, 0.12]], { views: 40 }), project, 'main').drops[0]).toMatchObject({ confidence: 'slight' });
    expect(findDrops(curve([[5, 5.6, 0.25]], { views: null }), project, 'main').drops[0]).toMatchObject({ viewersLost: null });
  });
  it('holds up against the luck of real viewers', () => {
    const r = rng(3), views = 600;
    const audience = (extra: number) => {
      const points: { t: number; pct: number }[] = [];
      for (let i = 0, alive = views; i <= 100; i++) {
        const t = i * 0.15, leave = 1 - Math.exp(-0.0075) * (t >= 5 && t < 5.6 ? (1 - extra) ** 0.25 : 1);
        points.push({ t, pct: Math.round((1000 * alive) / views) / 10 });
        for (let k = alive; k > 0; k--) if (r() < leave) alive--;
      }
      return { ...curve(), points, resolutionPct: 0.1, views };
    };
    let falseAlarms = 0, found = 0;
    for (let k = 0; k < 25; k++) {
      if (findDrops(audience(0), project, 'main').drops.some((d) => d.confidence === 'clear')) falseAlarms++;
      const top = findDrops(audience(0.2), project, 'main').drops[0];
      if (top?.confidence === 'clear' && Math.abs(top.steepestFrame / 30 - 5.3) < 0.6) found++;
    }
    expect(falseAlarms).toBeLessThanOrEqual(2);
    expect(found).toBeGreaterThanOrEqual(22);
  });
  it('reports replays, and a graph that does not fit the timeline', () => {
    const c = curve([], { dur: 24 });
    c.points[40].pct += 9;
    const r = findDrops(c, project, 'main');
    expect(r.rises[0].gainPts).toBeGreaterThan(7);
    expect(r.aligned).toBe(false);
    expect(r.warnings[0]).toMatch(/24 s long and this timeline is 15 s/);
  });
  it('works with a handful of hand-typed points', () => {
    const r = findDrops({ ...curve(), points: [[0, 100], [3, 92], [6, 85], [8, 50], [12, 46], [15, 43]].map(([t, pct]) => ({ t, pct })), spacingSec: 3 }, project, 'main', { cut });
    expect(r.drops[0].fromSec).toBeGreaterThan(4);
    expect(r.drops[0]).toMatchObject({ confidence: 'slight' });
  });
});

describe('explanations and predictions', () => {
  const { project, cut } = makeProject();
  it('gives exactly two different hypotheses built on facts from the timeline', () => {
    for (const at of [0.2, 4, 5, 9, 12.5]) {
      const d = findDrops(curve([[at, at + 0.6, 0.3]]), project, 'main', { cut }).drops[0], e = explain(d, project, cut);
      expect(e).toHaveLength(2);
      expect(e[0].cause).not.toBe(e[1].cause);
      for (const x of e) { expect(x.type).toBe('hypothesis'); expect(x.text).toMatch(/\bmay\b/); expect(x.facts.length).toBeGreaterThan(0); }
    }
  });
  it('points at the still page, the wait, or the answer already given', () => {
    const at = (s: number) => explain(findDrops(curve([[s, s + 0.6, 0.3]]), project, 'main', { cut }).drops[0], project, cut).map((e) => e.cause);
    expect(at(4).some((c) => c === 'nothing-changes' || c === 'dead-air')).toBe(true);
    expect(at(5.8)).toContain('long-setup');
    expect(at(0.2)[0]).toBe('weak-opening');
    expect(at(12.5)).toContain('answer-given');
  });
  it('keeps predicted issues apart from anything measured', () => {
    const issues = predictedIssues(project, 'main', cut);
    expect(issues.length).toBeGreaterThan(0);
    for (const i of issues) { expect(i.type).toBe('predicted-issue'); expect(i.basis).toBe('cut-rule-of-thumb'); expect(JSON.stringify(i)).not.toMatch(/viewers|"lost|Pct/); }
    expect(issues.map((i) => i.cause)).toContain('nothing-changes');
  });
});

describe('units in headings', () => {
  it('does not invent headings for points typed without any', () => {
    const text = '0 100\n3 70\n6 52\n9 44\n12 40\n15 38', ask = parseRetention({ text, name: 'Pasted text' });
    expect(ask).toMatchObject({ ok: false, code: 'needs-unit' });
    expect(!ask.ok && ask.reason).toMatch(/^CUT cannot tell whether the first column is seconds/);
    const r = parseRetention({ text, name: 'Pasted text', xUnit: 'seconds', durationSec: 15.5 });
    expect(r.ok && [r.curve.asReportedName, r.curve.points.length]).toEqual(['', 6]);
  });
  it('believes "seconds" over "position", and still asks when a bare position could be either', () => {
    const text = (h: string) => `${h},Still watching (%)\n${Array.from({ length: 12 }, (_, i) => `${i},${100 - i * 5}`).join('\n')}`;
    expect(parseRetention({ text: text('Video position (seconds)'), name: 'a.csv', durationSec: 30 })).toMatchObject({ ok: true, detected: { x: 'seconds' } });
    expect(parseRetention({ text: text('Video position (%)'), name: 'a.csv', durationSec: 30 })).toMatchObject({ ok: true, detected: { x: 'percent' } });
    expect(parseRetention({ text: text('Video position'), name: 'a.csv', durationSec: 30 })).toMatchObject({ ok: false, code: 'needs-unit' });
  });
});
