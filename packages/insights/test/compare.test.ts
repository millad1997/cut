import { describe, expect, it } from 'vitest';
import { ageOf, comparePosts, compareVersions, durationBand, goalReading, mismatches, reviewPoints, trialReelsPlan, type CreativeVersion } from '../src/index.ts';
import { bootstrapRateDifference, detectable, viewersFor } from '../src/stats.ts';
import { makeProject, record } from './helpers.ts';

const usual = (n: number, sends: (i: number) => number = (i) => 28 + (i % 5) * 2, extra = {}) => Array.from({ length: n }, (_, i) => record({ uploadedAt: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00.000Z`, ...extra }, { views: 3000, reach: 2000, sends: sends(i), avg_watch_time: 6 + (i % 4) / 2 }));

describe('ages and bands', () => {
  it('only claims a review point when the dates are good enough', () => {
    const up = '2026-12-01T10:00:00.000Z', plus = (h: number) => new Date(Date.parse(up) + h * 36e5).toISOString();
    expect(ageOf(up, 'time', plus(3), 'time').bucket).toBe('early');
    expect(ageOf(up, 'time', plus(24), 'time').bucket).toBe('24h');
    expect(ageOf(up, 'time', plus(15), 'time').bucket).toBe('other');
    expect(ageOf(up, 'day', plus(24), 'day').bucket).toBe('other');
    expect(ageOf(up, 'day', plus(170), 'day').bucket).toBe('7d');
    expect(ageOf(null, null, plus(24), 'time')).toEqual({ hours: null, bucket: 'other' });
    expect(ageOf(up, 'time', plus(-30), 'time').hours).toBeNull();
  });
  it('bands lengths', () => expect([null, 7, 8, 14, 15, 120].map(durationBand)).toEqual([null, 'up to 8 s', 'up to 8 s', '8 to 15 s', '8 to 15 s', 'over 90 s']));
});

describe('statistics', () => {
  it('gives wide intervals to tiny samples, honest ones to none out of many, and the same answer every time', () => {
    const small = bootstrapRateDifference([{ num: 1, den: 20 }], [{ num: 1, den: 25 }]), big = bootstrapRateDifference([{ num: 500, den: 10_000 }], [{ num: 300, den: 10_000 }]);
    expect(small[0]).toBeLessThan(0); expect(small[1]).toBeGreaterThan(0);
    expect(big[0]).toBeGreaterThan(0.01); expect(big[1]).toBeLessThan(0.03);
    const none = bootstrapRateDifference([{ num: 0, den: 300 }], [{ num: 0, den: 300 }]);
    expect(none[1]).toBeGreaterThan(0);
    expect(bootstrapRateDifference([{ num: 5, den: 90 }], [{ num: 9, den: 80 }], { seed: 4 })).toEqual(bootstrapRateDifference([{ num: 5, den: 90 }], [{ num: 9, den: 80 }], { seed: 4 }));
  });
  it('covers the truth about 95% of the time', () => {
    let hit = 0;
    for (let k = 0; k < 120; k++) { const [lo, hi] = bootstrapRateDifference([{ num: 40 + (((k * 37) % 21) - 10) * 0.6, den: 1000 }], [{ num: 40, den: 1000 }], { seed: k, rounds: 400 }); if (lo <= 0 && hi >= 0) hit++; }
    expect(hit).toBeGreaterThanOrEqual(110);
  });
  it('knows how many viewers a gap needs', () => { expect(detectable(50, viewersFor(50, 5))).toBeCloseTo(5, 1); expect(viewersFor(50, 5)).toBeGreaterThan(1500); });
});

describe('comparing with my own history', () => {
  it('calls a clear difference, with sample sizes, an interval and the warning about cause', () => {
    const c = comparePosts(record({ id: 'me' }, { views: 3100, reach: 2100, sends: 120 }), usual(8), { bucket: '24h', goal: 'sends' });
    expect(c.verdict).toBe('higher');
    const g = c.goal!.measure!;
    expect(g).toMatchObject({ id: 'sends', denominator: 'reach', kind: 'rate', reference: { posts: 8 }, subject: { events: 120, viewers: 2100 } });
    expect(g.interval![0]).toBeGreaterThan(0);
    expect(c.notes[0]).toMatch(/cannot show that the hook/);
    expect(c.summary).toMatch(/from 8 comparable posts at 24 hours/);
    expect(c.volume.map((m) => m.id)).toEqual(['views', 'reach']);
    expect(c.measures.some((m) => m.role === 'volume')).toBe(false);
  });
  it('is inconclusive with few posts, few viewers or few events', () => {
    const say = (me: Record<string, number | null>, n = 8) => { const c = comparePosts(record({}, me), usual(n), { bucket: '24h', goal: 'sends' }); return [c.verdict, c.summary]; };
    expect(say({ reach: 2100, sends: 120 }, 3)).toEqual(['inconclusive', expect.stringMatching(/Only 3 comparable posts/)]);
    expect(say({ reach: 40, sends: 4 })).toEqual(['inconclusive', expect.stringMatching(/Only 40 people/)]);
    expect(say({ reach: 200, sends: 3 })).toEqual(['inconclusive', expect.stringMatching(/Only 3 of these happened/)]);
    expect(say({ reach: 2100, sends: 38 })[0]).not.toBe('higher');
  });
  it('treats a missing value as unknown, not zero', () => {
    const c = comparePosts(record({}, { views: 3000, reach: 2000, sends: null, shares: null }), usual(8), { bucket: '24h', goal: 'sends' });
    expect(c.goal!.measure).toBeNull();
    expect(c.verdict).toBe('inconclusive');
    expect(c.summary).toMatch(/unknown. It is not zero/);
    const g = goalReading(record({}, { views: 3000, sends: null }), 'sends', '24h');
    expect(g).toMatchObject({ value: null, rate: null, views: 3000 });
    // A blank in the history shrinks the sample instead of dragging the median down.
    const h = [...usual(6), record({}, { views: 3000, reach: 2000, sends: null })];
    expect(comparePosts(record({}, { reach: 2100, sends: 60 }), h, { bucket: '24h', goal: 'sends' }).goal!.measure!.reference.posts).toBe(6);
  });
  it('leaves out paid, trial, other-platform, other-length, undated and other-age posts, each with a reason', () => {
    const me = record({}, { reach: 2000, sends: 50 }), m = { reach: 2000, sends: 50 };
    const odd = [record({ sponsorship: 'paid' }, m), record({ sponsorship: 'unknown' }, m), record({ trial: true }, m), record({ trial: null }, m), record({ platform: 'tiktok' }, m), record({ durationSec: 45 }, m), record({ durationSec: null }, m), record({}, m, null), record({}, m, 170)];
    const c = comparePosts(me, [...odd, ...usual(6)], { bucket: '24h', goal: 'sends' });
    expect(c.references).toHaveLength(6);
    expect(c.excluded).toHaveLength(odd.length);
    expect(c.excluded.map((x) => x.reasons.join(' '))).toEqual([/organic, the other paid/, /not recorded as organic or paid/, /trial reel/, /not recorded as a trial/, /TikTok/, /different bands/, /length of one/, /no reading/, /no reading/].map((re) => expect.stringMatching(re)));
  });
  it('does not compare two hours with ten, though both are early', () => {
    expect(mismatches(record({}, {}, 2), record({}, {}, 10), 'early').join()).toMatch(/different ages \(2 and 10 hours\)/);
    expect(mismatches(record({}, {}, 3), record({}, {}, 4), 'early')).toEqual([]);
  });
  it('does not make much of beating a few posts on a number with no audience behind it', () => {
    const w = (n: number) => comparePosts(record({}, { avg_watch_time: 9 }), usual(n), { bucket: '24h' }).measures.find((m) => m.id === 'avg_watch_time')!;
    expect(w(8)).toMatchObject({ verdict: 'inconclusive', interval: null, why: expect.stringMatching(/about once in 9 posts/) });
    expect(w(12).verdict).toBe('higher');
  });
  it('never mixes raw views with engaged views', () => {
    const s = (m: Record<string, number>) => record({ platform: 'shorts' }, m), hist = [...Array.from({ length: 6 }, () => s({ views: 5000, engaged_views: 3000, shares: 30 })), s({ views: 5000, shares: 30 })];
    const m = comparePosts(s({ views: 5000, engaged_views: 3000, shares: 90 }), hist, { bucket: '24h', goal: 'sends' }).goal!.measure!;
    expect([m.denominator, m.reference.posts, m.reference.median]).toEqual(['views', 7, 0.6]);
    const e = comparePosts(s({ engaged_views: 3000, shares: 90 }), hist, { bucket: '24h', goal: 'sends' }).goal!.measure!;
    expect([e.denominator, e.reference.posts, e.reference.median]).toEqual(['engaged_views', 6, 1]);
  });
});

describe('comparing two versions', () => {
  const v = (hash: string): CreativeVersion => ({ sequenceId: 's', hash, bodyHash: 'same', openingVariantId: hash, openingLabel: hash });
  const post = (hash: string, sends: number, day = 1) => record({ creative: v(hash), uploadedAt: `2026-12-0${day}T10:00:00.000Z` }, { reach: 4000, sends });
  it('will not credit a change on one post each, however big the gap', () => {
    const c = compareVersions([post('a', 40)], [post('b', 160, 4)], { bucket: '24h', goal: 'sends' });
    expect(c.verdict).toBe('inconclusive');
    expect(c.goal!.measure!.interval![0]).toBeGreaterThan(0);
    expect(c.summary).toMatch(/do differ on this, but there is only one post of each/);
    expect(c.notes).toEqual(expect.arrayContaining([expect.stringMatching(/same after the opening/), expect.stringMatching(/3 days apart/)]));
  });
  it('reaches a verdict with repeats, and none across platforms', () => {
    expect(compareVersions([1, 2, 3].map((d) => post('a', 40 + d, d)), [1, 2, 3].map((d) => post('b', 120 + d, d)), { bucket: '24h', goal: 'sends' }).verdict).toBe('higher');
    const x = compareVersions([post('a', 40)], [record({ platform: 'tiktok', trial: false }, { reach: 4000, shares: 400 })], { bucket: '24h', goal: 'sends' });
    expect([x.verdict, x.references]).toEqual(['inconclusive', []]);
    expect(x.summary).toMatch(/not like for like/);
  });
});

describe('review points and trial reels', () => {
  it('schedules the three readings and says what is still missing', () => {
    const r = record({ uploadedAt: '2026-12-01T10:00:00.000Z' }, { views: 100, sends: null }), p = reviewPoints(r, 'sends', new Date('2026-12-04T10:00:00Z'));
    expect(p.map((x) => [x.bucket, x.state])).toEqual([['early', 'missed'], ['24h', 'done'], ['7d', 'upcoming']]);
    expect(p[2].dueAt).toBe('2026-12-08T10:00:00.000Z');
    expect(p[1].record.find((m) => m.name === 'views')!.have).toBe(true);
    expect(p[1].record.find((m) => m.name === 'sends')!.have).toBe(false);
    r.post.uploadedAt = null;
    expect(reviewPoints({ ...r, snapshots: [] }, 'sends').every((x) => x.state === 'not-posted' && x.dueAt === null)).toBe(true);
  });
  it('plans a manual trial for Reels only', () => {
    const { cut } = makeProject(), alt = { ...cut, id: 'cut2', name: 'Trip · Result earlier', derivedFrom: { cutId: 'cut1', change: 'The result plays earlier.', prediction: '' } };
    const plan = trialReelsPlan([cut, alt], 'sends');
    expect(plan.versions[1].difference).toBe('The result plays earlier.');
    expect(plan.record.map((m) => m.name)).toContain('sends');
    expect(plan.caveats.join(' ')).toMatch(/not a controlled experiment/);
    expect(() => trialReelsPlan([{ ...cut, destination: 'tiktok' }], 'sends')).toThrow(/only exist on Instagram/);
  });
});
