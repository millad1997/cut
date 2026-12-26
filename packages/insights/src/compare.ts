/**
 * Comparing posts like for like. Posts that differ in platform, paid status, trial status, length or age are left out and
 * listed with the reason, never averaged in. The usual answer with a handful of posts is "inconclusive", and it says so.
 */
import type { Platform } from '@cut/core';
import { GOALS, type Goal } from './goals.ts';
import { METRICS, type MetricDef } from './metrics.ts';
import { bootstrapRateDifference, median, quantile, type Rate } from './stats.ts';
import { BUCKETS, snapshotFor, valueOf, type Bucket, type PostRecord, type Snapshot } from './types.ts';

export const MIN_POSTS = 5, MIN_VIEWERS = 100, MIN_EVENTS = 5;
const BANDS = [0, 8, 15, 30, 60, 90, Infinity];
export function durationBand(sec: number | null): string | null {
  if (sec === null) return null;
  const i = BANDS.findIndex((_, k) => sec > BANDS[k] - (k ? 0 : 1) && sec <= BANDS[k + 1]);
  return BANDS[i + 1] === Infinity ? `over ${BANDS[i]} s` : `${i ? `${BANDS[i]} to ` : 'up to '}${BANDS[i + 1]} s`;
}
const NAMES: Record<Platform, string> = { tiktok: 'TikTok', reels: 'Instagram Reels', shorts: 'YouTube Shorts' };
const PAID = { organic: 'organic', paid: 'paid', unknown: 'not recorded as organic or paid' };
const TRIAL = (t: boolean | null) => (t === null ? 'not recorded as a trial reel or a normal one' : t ? 'a trial reel, shown to non-followers first' : 'a normal reel');

/** Reasons two posts cannot be compared at a review point. Empty means like for like. */
export function mismatches(a: PostRecord, b: PostRecord, bucket: Bucket): string[] {
  const out: string[] = [], x = a.post, y = b.post;
  if (x.platform !== y.platform) out.push(`One is on ${NAMES[x.platform]} and the other on ${NAMES[y.platform]}. They count differently and reach different people.`);
  if (x.brand && y.brand && x.brand.trim().toLowerCase() !== y.brand.trim().toLowerCase()) out.push(`One was posted for ${x.brand} and the other for ${y.brand}, so different people follow them.`);
  if (x.sponsorship !== y.sponsorship) out.push(`One is ${PAID[x.sponsorship]}, the other ${PAID[y.sponsorship]}.`);
  if (x.platform === 'reels' && y.platform === 'reels' && x.trial !== y.trial) out.push(`One is ${TRIAL(x.trial)}, the other ${TRIAL(y.trial)}.`);
  const da = durationBand(x.durationSec), db = durationBand(y.durationSec);
  if (!da || !db) out.push('The length of one of them is not recorded.'); else if (da !== db) out.push(`Their lengths are in different bands (${da} and ${db}).`);
  const sa = snapshotFor(a, bucket), sb = snapshotFor(b, bucket), where = bucket === 'other' ? 'another age' : BUCKETS[bucket].label;
  if (!sa || !sb) { out.push(`${!sa && !sb ? 'Neither has' : 'One has no'} reading at ${where}.`); return out; }
  const ha = sa.hoursSincePosting, hb = sb.hoursSincePosting;
  if (ha === null || hb === null) out.push('The age of one reading is not known.');
  // Early numbers climb fast: two hours and ten hours are both "early" but are not the same moment.
  else if ((bucket === 'early' || bucket === 'other') && Math.max(ha, hb) / Math.max(0.5, Math.min(ha, hb)) > (bucket === 'early' ? 1.5 : 1.25)) out.push(`The readings were taken at different ages (${ha} and ${hb} hours).`);
  return out;
}

export interface Measured {
  id: string; label: string; role: MetricDef['role']; better: 'higher' | 'lower'; definition: string;
  kind: 'rate' | 'value'; unit: 'percent' | 'seconds' | 'count';
  /** What a rate is divided by, the same for every post in the comparison. */
  denominator: string | null;
  subject: { value: number | null; events: number | null; viewers: number | null };
  reference: { median: number | null; low: number | null; high: number | null; posts: number; viewers: number | null };
  difference: number | null;
  /** 95% bootstrap interval for the difference. Null when there is no count of viewers to base one on. */
  interval: [number, number] | null;
  verdict: 'higher' | 'lower' | 'typical' | 'inconclusive' | 'unknown';
  why: string;
}
export interface Comparison {
  bucket: Bucket; subjects: string[]; references: string[];
  excluded: { postId: string; reasons: string[] }[];
  /** The number that answers the user's goal, or null when nobody reported it. */
  goal: { goal: Goal; label: string; measure: Measured | null; note: string } | null;
  measures: Measured[];
  /** How many people saw it, kept apart from what they did. */
  volume: Measured[];
  verdict: 'higher' | 'lower' | 'typical' | 'inconclusive'; summary: string; notes: string[];
}

const NOT_ISOLATED = 'These are separate posts. Who saw them, when they went out and how the platform spread them all differ, so this cannot show that the hook, or any other single thing, caused a difference.';
const fmt = (v: number, unit: Measured['unit']) => (unit === 'percent' ? `${Math.round(v * (Math.abs(v) < 10 ? 100 : 10)) / (Math.abs(v) < 10 ? 100 : 10)}%` : unit === 'seconds' ? `${Math.round(v * 10) / 10} s` : Math.round(v).toLocaleString('en'));

/** Counts and percentages as (events, viewers), so the size of the audience can be taken into account. */
function rateOf(s: Snapshot | undefined, d: MetricDef, den: string): Rate | null {
  const v = valueOf(s, d.name), n = valueOf(s, den);
  if (v === null || n === null || n <= 0) return null;
  return { num: d.unit === 'percent' ? (v / 100) * n : v, den: n };
}

function measure(d: MetricDef, subjects: (Snapshot | undefined)[], refs: (Snapshot | undefined)[], seed: number): Measured {
  const base = { id: d.name, label: d.label, role: d.role, better: d.better, definition: d.definition };
  const dens = d.unit === 'count' ? d.per : d.unit === 'percent' && d.denominator && /^[a-z_]+$/.test(d.denominator) ? [d.denominator] : [];
  const usable = dens.map((den) => ({ den, a: subjects.map((s) => rateOf(s, d, den)).filter((r) => r !== null), b: refs.map((s) => rateOf(s, d, den)).filter((r) => r !== null) })).filter((x) => x.a.length)
    .sort((x, y) => y.b.length - x.b.length)[0];
  if (usable && (usable.b.length || d.unit === 'count')) {
    const { a, b, den } = usable, pct = (r: Rate) => (100 * r.num) / r.den, value = median(a.map(pct)), viewers = a.reduce((n, r) => n + r.den, 0), events = a.reduce((n, r) => n + r.num, 0), all = b.map(pct);
    const out: Measured = {
      ...base, label: d.unit === 'count' ? `${d.label} per ${den === 'reach' ? 'person reached' : den === 'engaged_views' ? 'engaged view' : 'view'}` : d.label, kind: 'rate', unit: 'percent', denominator: den,
      subject: { value, events: Math.round(events), viewers }, reference: { median: b.length ? median(all) : null, low: b.length ? Math.min(...all) : null, high: b.length ? Math.max(...all) : null, posts: b.length, viewers: b.reduce((n, r) => n + r.den, 0) },
      difference: b.length ? value - median(all) : null, interval: null, verdict: 'inconclusive', why: '',
    };
    if (!b.length) return { ...out, why: 'There is nothing comparable to set this against yet.' };
    const [lo, hi] = bootstrapRateDifference(a, b, { seed }); out.interval = [lo * 100, hi * 100];
    const expected = viewers * (median(all) / 100);
    if (viewers < MIN_VIEWERS) return { ...out, why: `Only ${viewers.toLocaleString('en')} ${den === 'reach' ? 'people' : 'views'} behind this number.` };
    if (Math.max(events, expected) < MIN_EVENTS) return { ...out, why: `Only ${Math.round(events)} of these happened, too few to tell from chance.` };
    if (b.length < MIN_POSTS) return { ...out, why: `Only ${b.length === 1 ? 'one comparable post' : `${b.length} comparable posts`}. CUT waits for at least ${MIN_POSTS}.` };
    const mid = median(all);
    if (out.interval[0] <= 0 && out.interval[1] >= 0) return mid > 0 && Math.max(-out.interval[0], out.interval[1]) < mid * 0.25 ? { ...out, verdict: 'typical', why: 'It is close to your usual rate, and the audience was big enough to be fairly sure.' } : { ...out, why: 'The likely range includes no difference at all.' };
    const [p10, p90] = b.length >= 10 ? [quantile(all, 0.1), quantile(all, 0.9)] : [out.reference.low!, out.reference.high!];
    if (value >= p10 && value <= p90) return { ...out, verdict: 'typical', why: 'It differs from your median, but your own posts often land this far from it.' };
    return { ...out, verdict: value > mid ? 'higher' : 'lower', why: `It is ${value > mid ? 'above' : 'below'} the range your ${b.length} comparable posts usually land in.` };
  }
  const a = subjects.map((s) => valueOf(s, d.name)).filter((v) => v !== null), b = refs.map((s) => valueOf(s, d.name)).filter((v) => v !== null);
  const value = a.length ? median(a) : null, mid = b.length ? median(b) : null;
  const out: Measured = {
    ...base, kind: 'value', unit: d.unit === 'percent' ? 'percent' : d.unit === 'seconds' ? 'seconds' : 'count', denominator: d.denominator, subject: { value, events: null, viewers: null },
    reference: { median: mid, low: b.length ? Math.min(...b) : null, high: b.length ? Math.max(...b) : null, posts: b.length, viewers: null }, difference: value !== null && mid !== null ? value - mid : null, interval: null, verdict: 'inconclusive', why: '',
  };
  if (value === null) return { ...out, verdict: 'unknown', why: 'Not reported for this post, so it is unknown. It is not zero.' };
  if (b.length < MIN_POSTS) return { ...out, why: b.length ? `Only ${b.length === 1 ? 'one comparable post reports' : `${b.length} comparable posts report`} this. CUT waits for at least ${MIN_POSTS}.` : 'No comparable post reports this.' };
  const beyond = value > out.reference.high! ? 'higher' : value < out.reference.low! ? 'lower' : null;
  // With n earlier posts, a perfectly ordinary new one still beats them all once in n+1 tries.
  if (beyond && b.length >= 10) return { ...out, verdict: beyond, why: `It is ${beyond} than all ${b.length} comparable posts.` };
  if (beyond) return { ...out, why: `It is ${beyond} than all ${b.length} comparable posts, but that happens by luck about once in ${b.length + 1} posts.` };
  return { ...out, verdict: 'typical', why: `It is inside the range of your ${b.length} comparable posts.` };
}


function run(subjects: PostRecord[], pool: PostRecord[], bucket: Bucket, goal: Goal | null, seed: number) {
  const first = subjects[0], excluded: Comparison['excluded'] = [], refs: PostRecord[] = [];
  for (const r of pool) { const why = mismatches(first, r, bucket); if (why.length) excluded.push({ postId: r.post.id, reasons: why }); else refs.push(r); }
  const a = subjects.map((r) => snapshotFor(r, bucket)), b = refs.map((r) => snapshotFor(r, bucket)), platform = first.post.platform;
  const all = METRICS[platform].map((d) => measure(d, a, b, seed)), reported = all.filter((m) => m.verdict !== 'unknown');
  const names = goal ? GOALS[goal].measures[platform] : [], hit = names.map((n) => reported.find((m) => m.id === n)).find(Boolean) ?? null;
  return {
    refs, excluded, measures: reported.filter((m) => m.role !== 'volume'), volume: reported.filter((m) => m.role === 'volume'),
    goal: goal ? { goal, label: GOALS[goal].label, measure: hit, note: hit ? GOALS[goal].note : `${GOALS[goal].label} was not reported at this point, so it is unknown. It is not zero.` } : null,
  };
}

export interface CompareOptions { bucket: Bucket; goal?: Goal | null; seed?: number; /** What to call the two versions, in the order they are given. */ names?: [string, string] }

/** One post against the user's own comparable history. */
export function comparePosts(subject: PostRecord, history: PostRecord[], o: CompareOptions): Comparison {
  const r = run([subject], history.filter((h) => h.post.id !== subject.post.id), o.bucket, o.goal ?? null, o.seed ?? 1);
  const at = o.bucket === 'other' ? 'this age' : BUCKETS[o.bucket].label, notes = [NOT_ISOLATED], g = r.goal?.measure;
  if (r.excluded.length) notes.push(`${r.excluded.length} of your other posts ${r.excluded.length === 1 ? 'was' : 'were'} left out because ${r.excluded.length === 1 ? 'it is' : 'they are'} not like for like.`);
  const audiences = new Set([subject, ...r.refs].map((x) => x.post.audience?.toLowerCase()).filter(Boolean));
  if (audiences.size > 1) notes.push('Some of these posts were aimed at different audiences.');
  if (subject.post.sponsorship === 'unknown') notes.push('Nobody recorded whether these posts were organic or paid, so paid promotion may be mixed in.');
  if (subject.post.trial) notes.push('This is a trial reel, so its viewers are people who do not follow you. It is compared only with other trial reels.');
  let summary: string, verdict: Comparison['verdict'] = 'inconclusive';
  if (!snapshotFor(subject, o.bucket)) summary = `This post has no reading at ${at} yet.`;
  else if (!r.refs.length) summary = `None of your other posts can be compared with this one at ${at}, so there is no verdict.`;
  else if (r.goal && !g) summary = `${r.goal.note} Record it to compare posts on it.`;
  else if (g && g.subject.value !== null && g.reference.median !== null) {
    verdict = g.verdict === 'unknown' ? 'inconclusive' : g.verdict;
    summary = `${g.label}: ${fmt(g.subject.value, g.unit)} against your median of ${fmt(g.reference.median, g.unit)} from ${g.reference.posts} comparable post${g.reference.posts === 1 ? '' : 's'} at ${at}. ${verdict === 'inconclusive' ? 'Inconclusive. ' : ''}${g.why}`;
  } else summary = g ? `${g.label}: ${fmt(g.subject.value!, g.unit)}. ${g.why}` : `${r.refs.length} comparable post${r.refs.length === 1 ? '' : 's'} at ${at}. Choose a goal for a verdict.`;
  return { bucket: o.bucket, subjects: [subject.post.id], references: r.refs.map((x) => x.post.id), excluded: r.excluded, goal: r.goal, measures: r.measures, volume: r.volume, verdict, summary, notes };
}

/** Version B against version A of the same cut. One post each can show that two posts differ, never why. */
export function compareVersions(a: PostRecord[], b: PostRecord[], o: CompareOptions): Comparison {
  if (!a.length || !b.length) throw new Error('Choose at least one post for each version.');
  const outOfStep = b.slice(1).map((x) => ({ postId: x.post.id, reasons: mismatches(b[0], x, o.bucket) })).filter((x) => x.reasons.length), fair = b.filter((x) => !outOfStep.some((y) => y.postId === x.post.id));
  const r = run(fair, a, o.bucket, o.goal ?? null, o.seed ?? 1), notes = [NOT_ISOLATED];
  const va = a[0].post.creative, vb = b[0].post.creative;
  notes.push(!va || !vb ? 'CUT does not know exactly which edit one of these posts used, so other things may differ between them.' : va.hash === vb.hash ? 'Both posts used exactly the same edit, so any difference between them is chance, timing or audience.' : va.bodyHash === vb.bodyHash ? 'The two edits are the same after the opening.' : 'The two edits differ in more than the opening.');
  const posted = [...a, ...b].map((x) => x.post.uploadedAt).filter((x) => x !== null).map((x) => Date.parse(x));
  if (posted.length > 1 && Math.max(...posted) - Math.min(...posted) > 24 * 3_600_000) notes.push(`They were posted up to ${Math.round((Math.max(...posted) - Math.min(...posted)) / 86_400_000)} days apart.`);
  const enough = r.refs.length >= 3 && fair.length >= 3, cap = (m: Measured): Measured => (enough || m.verdict === 'unknown' ? versionVerdict(m) : { ...m, verdict: 'inconclusive', why: `${m.interval && (m.interval[0] > 0 || m.interval[1] < 0) ? 'These posts do differ on this, but there' : 'There'} ${r.refs.length + fair.length <= 2 ? 'is only one post of each version' : 'are too few posts of each version'}, and the same video posted twice can differ this much. Post each at least three times to judge the change.` });
  const measures = r.measures.map(cap), goal = r.goal ? { ...r.goal, measure: r.goal.measure ? cap(r.goal.measure) : null } : null, g = goal?.measure ?? null;
  const verdict = !r.refs.length || !g || g.verdict === 'unknown' ? 'inconclusive' : g.verdict;
  const summary = !r.refs.length ? `These posts are not like for like, so there is no verdict. ${r.excluded[0].reasons.join(' ')}`
    : g && g.subject.value !== null && g.reference.median !== null ? `${g.label}: ${fmt(g.reference.median, g.unit)} for ${(o.names ?? ['the first version', 'the second'])[0]} and ${fmt(g.subject.value, g.unit)} for ${(o.names ?? ['the first version', 'the second'])[1]}. ${verdict === 'inconclusive' ? 'Inconclusive. ' : ''}${g.why}`
      : goal ? `${goal.note}` : 'Choose a goal for a verdict.';
  return { bucket: o.bucket, subjects: fair.map((x) => x.post.id), references: r.refs.map((x) => x.post.id), excluded: [...r.excluded, ...outOfStep], goal, measures, volume: r.volume, verdict, summary, notes };
}
function versionVerdict(m: Measured): Measured {
  if (!m.interval) return { ...m, verdict: 'inconclusive', why: 'There is no count of viewers behind this number, so CUT cannot say how much is chance.' };
  if ((m.subject.viewers ?? 0) < MIN_VIEWERS || Math.max(m.subject.events ?? 0, ((m.reference.median ?? 0) / 100) * (m.subject.viewers ?? 0)) < MIN_EVENTS) return { ...m, verdict: 'inconclusive', why: 'Too few people or events behind this number.' };
  return m.interval[0] > 0 ? { ...m, verdict: 'higher', why: `The likely gap is between ${fmt(m.interval[0], 'percent')} and ${fmt(m.interval[1], 'percent')}, in points.` } : m.interval[1] < 0 ? { ...m, verdict: 'lower', why: `The likely gap is between ${fmt(m.interval[0], 'percent')} and ${fmt(m.interval[1], 'percent')}, in points.` } : { ...m, verdict: 'inconclusive', why: 'The likely range includes no difference at all.' };
}
