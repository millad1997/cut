import type { PredictedIssue } from '@cut/insights/explain.ts';
import type { RetentionCurve } from '@cut/insights/types.ts';
import { describe, expect, it } from 'vitest';
import { readingAt, rowsOf, topOf } from '../src/insights/Plot.tsx';
import { amount, hoursOld, postTitle, sameFrames, share } from '../src/insights/words.ts';
import { parseRoute, to } from '../src/router.ts';

const curve = (points: [number, number][]): RetentionCurve => ({ id: 'c', postId: null, takenAt: null, durationSec: 10, points: points.map(([t, pct]) => ({ t, pct })), spacingSec: 1, resolutionPct: 1, views: null, source: 's', asReportedName: 'r', notes: [] });
const issue = (id: string, fromFrame: number, toFrame: number) => ({ id, fromFrame, toFrame }) as PredictedIssue;

describe('after posting', () => {
  it('has its own addresses, with and without a project', () => {
    for (const [href, route] of [
      [to.insights(), { page: 'insights', view: 'posts' }], [to.insights('p1'), { page: 'insights', id: 'p1', view: 'posts' }], [to.insights('p1', 'playbook'), { page: 'insights', id: 'p1', view: 'playbook' }], [to.insights(undefined, { post: 'a b' }), { page: 'insights', view: 'post', post: 'a b' }],
    ] as const) expect(parseRoute(href)).toEqual(route);
    expect(parseRoute('#/insights/nonsense')).toEqual({ page: 'missing' });
    expect('id' in parseRoute(to.insights())).toBe(false);
  });
  it('says nothing about moments nobody measured', () => {
    const c = curve([[1, 90], [2, 80], [3, 70], [4, 60], [5, 50]]);
    expect(readingAt(c, 2.5)).toBe('2.5 s, 75% still watching');
    expect(readingAt(c, 0.5)).toBe('0.5 s, not measured');
    expect(readingAt(c, 9)).toBe('9 s, not measured');
    expect(topOf(curve([[0, 100], [1, 113], [2, 90], [3, 80], [4, 70]]))).toBe(120);
  });
  it('never hides one guess behind another', () => {
    const rows = rowsOf([issue('long', 0, 300), issue('a', 10, 20), issue('b', 30, 40), issue('c', 15, 35)]);
    const at = Object.fromEntries(rows.map((r) => [r.issue.id, r.row]));
    expect(at.long).toBe(0);
    expect(at.a).toBe(1);
    expect(at.c).toBe(2);
    expect(at.b).toBe(1);
  });
  it('claims only what the check of an alternate proves', () => {
    expect(sameFrames({ framesCompared: 465, framesChanged: 0, framesRemoved: 0 })).toMatch(/All 465 frames are also in the original, and only their order/);
    expect(sameFrames({ framesCompared: 1379, framesChanged: 86, framesRemoved: 86 })).toBe('CUT checked the timeline frame by frame. 1,379 frames are the same as in the original and 86 differ.');
    expect(sameFrames({ framesCompared: 387, framesChanged: 27, framesRemoved: 3 })).toMatch(/original, 27 are new or changed and 3 of the original are gone\.$/);
    expect(sameFrames({ framesCompared: 400, framesChanged: 0, framesRemoved: 1 })).toMatch(/original, 1 of the original is gone\.$/);
  });
  it('writes numbers the way the platforms do', () => {
    expect(amount(1402, 'count')).toBe('1,402');
    expect(amount(6.14, 'seconds')).toBe('6.1 s');
    expect(amount(2.561, 'percent')).toBe('2.56%');
    expect(share(31, 1210)).toBe('2.56%');
    expect(hoursOld(24.2)).toBe('24 hours old');
    expect(hoursOld(null)).toBe('Age not known');
    expect(postTitle({ title: null, externalId: null, url: null, platform: 'reels' } as never)).toBe('Untitled Reels post');
  });
});
