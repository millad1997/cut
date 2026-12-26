/**
 * What each platform's numbers mean. `basis` says how CUT knows:
 *  platform:   the platform's own help or announcement text
 *  secondhand: other people's description of it
 *  plain:      the everyday meaning of the label; the platform's exact counting rule was not checked
 * These are descriptions only. No platform publishes how much each one counts towards distribution, so there are no weights here.
 */
import type { Platform } from '@cut/core';
import type { Metric, Unit } from './types.ts';

export interface MetricDef {
  name: string; label: string; unit: Unit;
  /** volume: how many. attention: did they keep watching. response: did they do something. outcome: did it matter to the business. */
  role: 'volume' | 'attention' | 'response' | 'outcome';
  better: 'higher' | 'lower';
  definition: string;
  /** For averages and percentages: what they are taken over. A metric name where CUT can look it up, otherwise words. */
  denominator: string | null;
  /** For counts: what to divide by when comparing posts, best first. */
  per: string[];
  aliases: string[];
  basis: 'platform' | 'secondhand' | 'plain';
  source: { label: string; url: string };
  caveat?: string;
}

const SOURCES = {
  tiktok: { label: 'TikTok: how TikTok recommends content', url: 'https://support.tiktok.com/en/using-tiktok/exploring-videos/how-tiktok-recommends-content' },
  tiktokReport: { label: 'TikTok One reporting terms', url: 'https://ads.tiktok.com/resources/help/article/about-tiktok-one-campaign-reporting' },
  reels: { label: 'Meta: Reels trends and watch-time insights', url: 'https://about.fb.com/news/2023/04/instagram-reels-trending-audio-and-gifts-updates/' },
  reelsSkip: { label: 'Meta: introducing Edits, with skip rate', url: 'https://about.fb.com/news/2025/04/introducing-edits-streamlined-video-creation-app/' },
  shorts: { label: 'YouTube Help: Shorts analytics', url: 'https://support.google.com/youtube/answer/11914225?co=YOUTUBE._YTVideoType%3Dshorts&hl=en' },
};

type Row = Omit<MetricDef, 'label' | 'per' | 'aliases' | 'source' | 'basis' | 'denominator'> & Partial<MetricDef>;
const PER: Record<Platform, string[]> = { tiktok: ['reach', 'views'], reels: ['reach', 'views'], shorts: ['engaged_views', 'views'] };

const count = (name: string, role: MetricDef['role'], definition: string, aliases: string[], extra: Partial<MetricDef> = {}): Row => ({ name, unit: 'count', role, better: 'higher', definition, aliases, ...extra });
const responses = (): Row[] => [
  count('likes', 'response', 'Likes on the post.', ['total likes', 'like']),
  count('comments', 'response', 'Comments on the post.', ['total comments', 'comment', 'comments added']),
  count('follows', 'response', 'Accounts that followed after seeing the post.', ['new followers', 'subscribers', 'subscribers gained', 'follow']),
  count('profile_visits', 'outcome', 'Visits to the profile or channel from the post.', ['profile views', 'profile visit', 'profile activity', 'channel visits']),
  count('link_clicks', 'outcome', 'Clicks on a link from the post or profile, as the link tool or platform counts them.', ['clicks', 'website clicks', 'external link taps', 'bio link clicks', 'link taps']),
  count('conversions', 'outcome', 'Sales, sign-ups or other results you counted yourself and tied to this post.', ['sales', 'signups', 'sign ups', 'purchases', 'orders']),
];
const WATCH_TOTAL = ['watch time', 'total play time', 'total watch time', 'watch time hours', 'watch time minutes', 'total time watched'];

const ROWS: Record<Platform, Row[]> = {
  tiktok: [
    count('views', 'volume', 'Times the video started playing, as TikTok counts them. One person can count more than once.', ['total views', 'video views', 'plays', 'view count', 'video plays']),
    count('reach', 'volume', 'Different accounts that saw the video.', ['reached audience', 'unique viewers', 'accounts reached', 'viewers', 'total viewers']),
    { name: 'watch_time_total', unit: 'seconds', role: 'volume', better: 'higher', definition: 'All the time people spent watching, added up.', aliases: WATCH_TOTAL },
    { name: 'avg_watch_time', unit: 'seconds', role: 'attention', better: 'higher', denominator: 'views', definition: 'Average time watched per view, replays included. One number for the whole video, so it cannot show where people left.', aliases: ['average watch time', 'avg watch time', 'average time watched', 'average view duration', 'average play time'], basis: 'secondhand', source: SOURCES.tiktokReport },
    { name: 'completion_rate', unit: 'percent', role: 'attention', better: 'higher', denominator: 'views', definition: 'Share of views that reached the end of the video.', aliases: ['watched full video', 'full video watched rate', 'completion', 'video completion rate', 'finish rate', 'watched full video rate'], basis: 'platform', source: SOURCES.tiktokReport, caveat: 'From TikTok’s campaign reporting terms. The creator app may word it differently.' },
    count('completions', 'attention', 'Views that reached the end of the video.', ['full video views', 'complete views', 'video completions', 'finished watching']),
    count('skips', 'attention', 'Views the person swiped away from early, where TikTok or a tool reports it.', ['skipped', 'swipes away'], { better: 'lower', caveat: 'CUT found no published TikTok rule for how early counts as a skip.' }),
    { name: 'skip_rate', unit: 'percent', role: 'attention', better: 'lower', denominator: 'views', definition: 'Share of views that were skipped early, where reported.', aliases: ['skipped rate', 'swipe away rate'], caveat: 'CUT found no published TikTok rule for how early counts as a skip.' },
    count('shares', 'response', 'Times people shared the video.', ['total shares', 'share', 'sends']),
    count('saves', 'response', 'Times people added the video to their favourites.', ['favorites', 'favourites', 'total favorites', 'bookmarks', 'total saves', 'save']),
    count('search_views', 'volume', 'Views that came from TikTok search.', ['views from search', 'search video views']),
    { name: 'search_share', unit: 'percent', role: 'volume', better: 'higher', denominator: 'views', definition: 'Share of views that came from TikTok search.', aliases: ['search', 'traffic source search', 'traffic from search'] },
    count('non_follower_views', 'volume', 'Views from people who do not follow the account.', ['views from non followers', 'non followers']),
    ...responses(),
  ],
  reels: [
    count('views', 'volume', 'Times the reel started to play or replay, as Instagram counts them.', ['plays', 'total views', 'video views', 'initial plays', 'reel plays']),
    count('reach', 'volume', 'Different accounts that saw the reel at least once.', ['accounts reached', 'reached accounts', 'reached']),
    count('non_follower_reach', 'volume', 'Accounts reached that do not follow you.', ['non followers reached', 'reach from non followers', 'accounts reached non followers']),
    { name: 'watch_time_total', unit: 'seconds', role: 'volume', better: 'higher', definition: 'All the time people spent watching, replays included.', aliases: WATCH_TOTAL, basis: 'platform' },
    { name: 'avg_watch_time', unit: 'seconds', role: 'attention', better: 'higher', denominator: 'views', definition: 'Average time watched per play. One number for the whole reel, so it cannot show where people left.', aliases: ['average watch time', 'avg watch time', 'average time watched', 'average view duration'], basis: 'platform' },
    { name: 'skip_rate', unit: 'percent', role: 'attention', better: 'lower', denominator: 'views', definition: 'Share of views where the person skipped during the first three seconds.', aliases: ['skipped', 'skips rate', 'skip', 'views skipped'], basis: 'secondhand', source: SOURCES.reelsSkip, caveat: 'Instagram describes it as an estimate and may not show it on every reel.' },
    count('sends', 'response', 'Times people sent the reel to someone in a message.', ['sent', 'dm shares', 'shares via dm', 'sends in dms']),
    count('shares', 'response', 'Times the reel was shared, by message or otherwise, as the export counts them.', ['total shares', 'share', 'reshares']),
    count('saves', 'response', 'Times people saved the reel.', ['saved', 'total saves', 'bookmarks', 'save']),
    ...responses(),
  ],
  shorts: [
    count('views', 'volume', 'Raw plays: times the Short started to play or replay, with no minimum watch time.', ['total views', 'video views', 'raw views', 'plays'], { basis: 'platform', caveat: 'YouTube changed what counts as a view on Shorts, and sources disagree on when. Views from before and after the change are not the same thing.' }),
    count('engaged_views', 'volume', 'Views that carried on past the first moments. Not the same as raw plays.', ['engaged view'], { basis: 'platform' }),
    count('shown_in_feed', 'volume', 'Times the Short was put in front of someone in the Shorts feed.', ['impressions', 'shown in feed times', 'times shown in feed']),
    count('reach', 'volume', 'Different people who watched.', ['unique viewers', 'viewers', 'accounts reached']),
    { name: 'chose_to_view', unit: 'percent', role: 'attention', better: 'higher', denominator: 'shown_in_feed', definition: 'How often people viewed the Short instead of swiping away when it appeared in the feed.', aliases: ['viewed vs swiped away', 'viewed versus swiped away', 'viewed', 'stayed to watch', 'how many chose to view'], basis: 'platform' },
    { name: 'swiped_away', unit: 'percent', role: 'attention', better: 'lower', denominator: 'shown_in_feed', definition: 'How often people swiped away when the Short appeared in the feed.', aliases: ['swiped away rate', 'swipe away'], basis: 'platform' },
    { name: 'watch_time_total', unit: 'seconds', role: 'volume', better: 'higher', definition: 'All the time people spent watching.', aliases: WATCH_TOTAL },
    { name: 'avg_view_duration', unit: 'seconds', role: 'attention', better: 'higher', denominator: 'engaged_views', definition: 'Average time watched by people who stayed to watch. One number for the whole Short, so it cannot show where people left.', aliases: ['average view duration', 'average duration', 'avg view duration', 'average watch time', 'avg watch time'], basis: 'platform' },
    { name: 'avg_percentage_viewed', unit: 'percent', role: 'attention', better: 'higher', denominator: 'engaged_views', definition: 'Average share of the Short that was watched. Replays can push it past 100.', aliases: ['average percentage viewed', 'avg percentage viewed', 'average percent viewed', 'percentage viewed'], basis: 'secondhand' },
    count('shares', 'response', 'Times people used the share button.', ['total shares', 'share', 'sends']),
    count('saves', 'response', 'Times the Short was added to a playlist.', ['videos added to playlists', 'saves to playlist', 'added to playlists', 'saved', 'save']),
    count('search_views', 'volume', 'Views that came from YouTube search.', ['views from search', 'youtube search']),
    ...responses(),
  ],
};

export const METRICS: Record<Platform, MetricDef[]> = Object.fromEntries((Object.keys(ROWS) as Platform[]).map((p) => [p, ROWS[p].map((r) => ({
  label: (r.name[0].toUpperCase() + r.name.slice(1)).replace(/_/g, ' ').replace('Avg', 'Average').replace('Non follower', 'Non-follower'),
  denominator: null, basis: 'plain', source: SOURCES[p], ...r,
  per: r.per ?? (r.unit === 'count' && r.role !== 'volume' ? PER[p] : []),
  aliases: [r.name.replace(/_/g, ' '), ...(r.aliases ?? [])],
}))])) as unknown as Record<Platform, MetricDef[]>;

/** Header text without units, punctuation or accents, so "Average watch time (sec)" and "average_watch_time" agree. */
export const normHeader = (s: string): string => (/^[a-z]+([A-Z][a-z]*)+$/.test(s) ? s.replace(/([A-Z])/g, ' $1') : s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/\(\s*(%|percent|sec|secs|seconds|s|hours|hrs|minutes|mins|h|m)\s*\)/g, ' ').replace(/[()]/g, ' ').replace(/\bvs\./g, 'vs').replace(/[%_\-–—:./]+/g, ' ').replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim();

export const metricDef = (platform: Platform, name: string): MetricDef | undefined => METRICS[platform].find((m) => m.name === name);

/** Finds the metric a column or label refers to. Exact names only: a near miss is shown to the user instead of guessed. */
export function matchMetric(header: string, platform?: Platform | null): MetricDef | null {
  const h = normHeader(header);
  const isPct = /%|percent|\brate\b/i.test(header);
  const order: Platform[] = platform ? [platform] : ['tiktok', 'reels', 'shorts'];
  for (const p of order) {
    const hits = METRICS[p].filter((m) => m.aliases.includes(h));
    const hit = hits.find((m) => (m.unit === 'percent') === isPct) ?? hits[0];
    if (hit) return hit;
  }
  return null;
}

export const OTHER = 'other:';
export function makeMetric(platform: Platform, name: string, value: number | null, o: { source: string; asReportedName: string; unit?: Unit }): Metric {
  const d = metricDef(platform, name);
  if (d) return { name, value, unit: d.unit, definition: d.definition, denominator: d.denominator, source: o.source, asReportedName: o.asReportedName };
  return { name: name.startsWith(OTHER) ? name : OTHER + name, value, unit: o.unit ?? 'other', definition: 'Not a number CUT knows for this platform. Kept as reported and left out of comparisons.', denominator: null, source: o.source, asReportedName: o.asReportedName };
}
