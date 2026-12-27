/** When to look at a post, what to write down, and how to run a Trial Reels test by hand. CUT never posts anything itself. */
import type { Cut, Platform } from '@cut/core';
import { GOALS, type Goal } from './goals.ts';
import { metricDef } from './metrics.ts';
import { BUCKETS, snapshotFor, valueOf, type Bucket, type PostRecord } from './types.ts';

const WATCH: Record<Platform, string[]> = {
  tiktok: ['views', 'reach', 'avg_watch_time', 'completion_rate', 'skips', 'shares', 'saves', 'search_share'],
  reels: ['views', 'reach', 'skip_rate', 'avg_watch_time', 'sends', 'shares', 'saves'],
  shorts: ['views', 'engaged_views', 'chose_to_view', 'avg_view_duration', 'avg_percentage_viewed', 'shares'],
};
const USE: Record<Exclude<Bucket, 'other'>, string> = {
  early: 'Only a check that the post is up, the sound works and the numbers are coming in. It is too soon to judge the edit.',
  '24h': 'The first fair look at the opening. Compare it only with other posts at 24 hours.',
  '7d': 'The point for a verdict. Export the retention graph now if the platform offers one.',
};
export interface ReviewPoint {
  bucket: Exclude<Bucket, 'other'>; label: string; opensAt: string | null; dueAt: string | null; closesAt: string | null;
  state: 'done' | 'open' | 'upcoming' | 'missed' | 'not-posted';
  record: { name: string; label: string; definition: string; have: boolean }[]; use: string;
}
export function reviewPoints(r: PostRecord, goal: Goal, now = new Date()): ReviewPoint[] {
  const up = r.post.uploadedAt ? Date.parse(r.post.uploadedAt) : null, iso = (h: number) => (up === null ? null : new Date(up + h * 3_600_000).toISOString());
  const names = [...new Set([...WATCH[r.post.platform], ...GOALS[goal].measures[r.post.platform].slice(0, 1)])];
  return (Object.entries(BUCKETS) as [ReviewPoint['bucket'], (typeof BUCKETS)['early']][]).map(([bucket, b]) => {
    const snap = snapshotFor(r, bucket), age = up === null ? null : (now.getTime() - up) / 3_600_000;
    return {
      bucket, label: b.label, opensAt: iso(b.from), dueAt: iso(b.ideal), closesAt: iso(b.to), use: USE[bucket],
      state: snap ? 'done' : age === null || age < 0 ? 'not-posted' : age < b.from ? 'upcoming' : age <= b.to ? 'open' : 'missed',
      record: names.flatMap((n) => { const d = metricDef(r.post.platform, n); return d ? [{ name: n, label: d.label, definition: d.definition, have: valueOf(snap, n) !== null }] : []; }),
    };
  });
}

export interface TrialPlan {
  title: string; eligibility: string; versions: { cutId: string; name: string; difference: string }[];
  steps: { title: string; detail: string }[]; record: { name: string; label: string; definition: string }[]; decide: string; caveats: string[];
  source: { label: string; url: string; note: string };
}
/** A checklist to follow in the Instagram app. Refuses cuts made for other platforms. */
export function trialReelsPlan(cuts: Cut[], goal: Goal): TrialPlan {
  if (!cuts.length) throw new Error('Choose at least one Reel to plan a trial for.');
  const wrong = cuts.find((c) => c.destination !== 'reels');
  if (wrong) throw new Error(`“${wrong.name}” was made for ${wrong.destination}. Trial Reels only exist on Instagram, so choose Reels cuts.`);
  const two = cuts.length > 1, names = [...new Set(['views', 'reach', 'skip_rate', 'avg_watch_time', ...GOALS[goal].measures.reels.slice(0, 1), 'saves'])];
  return {
    title: two ? `Trial Reels test of ${cuts.length} versions` : 'Trial Reels check of one version',
    eligibility: 'Instagram decides which accounts can use Trial Reels and has set a minimum number of followers. If the Trial switch is not on your share screen, your account does not have it, and you can post normally instead.',
    versions: cuts.map((c) => ({ cutId: c.id, name: c.name, difference: c.derivedFrom?.change ?? 'The original version.' })),
    steps: [
      { title: 'Export', detail: two ? 'Export each version from CUT with the same quality, cover style and post text.' : 'Export the cut from CUT at the quality you normally post.' },
      { title: 'Post as a trial', detail: 'In the Instagram app, turn on Trial before sharing. It is shown to people who do not follow you, and stays off your profile grid until you share it with everyone.' },
      ...(two ? [{ title: 'Keep the rest the same', detail: 'Post the versions close together, at a similar time of day, with the same text and sound. Change nothing else.' }] : []),
      { title: 'Turn off automatic sharing', detail: 'Instagram can share a trial with your followers by itself if it does well in its first 72 hours. Turn that off while testing, or note when it happened, because the numbers after that include followers.' },
      { title: 'Look at 24 hours', detail: 'Instagram says the main numbers appear about a day after sharing. Write them down in CUT and mark the post as a trial reel.' },
      { title: 'Look again before 72 hours, and at seven days', detail: 'Add the retention graph if Instagram shows one.' },
      { title: 'Decide', detail: 'Share the version you prefer with everyone. From then on it is a different kind of post, so later numbers do not belong with the trial.' },
    ],
    record: names.flatMap((n) => { const d = metricDef('reels', n); return d ? [{ name: n, label: d.label, definition: d.definition }] : []; }),
    decide: two ? 'Prefer one version only if the gap is larger than chance would give with that many views, and shows up again when you repeat it. Otherwise call it inconclusive and keep the one you like.' : 'Compare it with your earlier trial reels, never with your normal reels. With fewer than five of those, treat it as a first reading.',
    caveats: ['People who do not follow you behave differently from people who do. A trial says little about how your followers will respond.', 'Instagram does not split viewers evenly between two trials, so this is not a controlled experiment.', 'CUT cannot post or read these numbers for you. Every step is done by you in the app.'],
    source: { label: 'Meta: Trial Reels', url: 'https://about.fb.com/news/2024/12/trial-reels-try-content-non-followers-first-see-what-perfoms-best/', note: 'Announced in December 2024. Rules may have changed since, so trust what the app shows you.' },
  };
}
