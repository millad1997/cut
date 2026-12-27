/** What the user is trying to get from a post, kept apart from how many times it was played. */
import type { Brief, Platform } from '@cut/core';
import { metricDef } from './metrics.ts';
import { snapshotFor, valueOf, type Bucket, type PostRecord } from './types.ts';

export type Goal = Brief['goal'];
export interface GoalDef { label: string; /** Metrics that measure it, best first. */ measures: Record<Platform, string[]>; note: string }
const each = (names: string[]): Record<Platform, string[]> => ({ tiktok: names, reels: names, shorts: names });

export const GOALS: Record<Goal, GoalDef> = {
  reach: {
    label: 'Qualified reach', measures: { tiktok: ['completions', 'completion_rate', 'reach'], reels: ['non_follower_reach', 'reach'], shorts: ['engaged_views', 'reach'] },
    note: 'No platform says whether the people reached are your intended audience. This is the nearest number it does report, so read the comments and profile visits alongside it.',
  },
  sends: { label: 'Sends', measures: { tiktok: ['shares'], reels: ['sends', 'shares'], shorts: ['shares'] }, note: 'Shares can include copied links and reposts as well as messages to a friend.' },
  saves: { label: 'Saves', measures: each(['saves']), note: 'On YouTube this counts videos added to playlists.' },
  visits: { label: 'Profile visits', measures: each(['profile_visits']), note: 'Platforms do not always say which post led to a visit.' },
  clicks: { label: 'Clicks', measures: each(['link_clicks']), note: 'Link tools and platforms count clicks differently. Compare numbers from the same one.' },
  conversions: { label: 'Conversions', measures: each(['conversions']), note: 'Tie these to a post yourself, for example with a link or code used only there.' },
};

export interface GoalReading {
  goal: Goal; label: string; metric: string | null; value: number | null;
  /** Per person or view, where the platform reported something to divide by. */
  rate: { value: number; per: string } | null;
  /** Always reported separately. Views are not an outcome. */
  views: number | null; note: string;
}
export function goalReading(r: PostRecord, goal: Goal, bucket: Bucket): GoalReading {
  const s = snapshotFor(r, bucket), g = GOALS[goal], metric = g.measures[r.post.platform].find((m) => valueOf(s, m) !== null) ?? null, value = metric ? valueOf(s, metric) : null;
  const per = metric ? metricDef(r.post.platform, metric)?.per.find((d) => (valueOf(s, d) ?? 0) > 0) : undefined;
  return {
    goal, label: g.label, metric, value, rate: value !== null && per ? { value: value / valueOf(s, per)!, per } : null, views: valueOf(s, 'views'),
    note: metric ? g.note : `${g.label} ${s ? 'was not reported for this post at this point' : 'has no reading for this post at this point'}, so it is unknown. It is not zero.`,
  };
}
