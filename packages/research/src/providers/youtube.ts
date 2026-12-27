/** YouTube Data API v3 with the user's own key, sent as a header so it never reaches a URL, a log or a cached file. */
import type { Observation } from '@cut/core';
import { hashString } from '@cut/core';
import { cleanText, count, DAY_MS, decodeEntities, isoDay, looksLikeInstruction, machineDate, sayDay } from '../text.ts';
import { nothing, type Provider } from '../types.ts';

interface Search { items?: { id?: { videoId?: string } }[] }
interface Video {
  id: string; snippet?: { title?: string; channelId?: string; channelTitle?: string; publishedAt?: string; defaultAudioLanguage?: string };
  statistics?: { viewCount?: string; likeCount?: string; commentCount?: string }; contentDetails?: { duration?: string }; paidProductPlacementDetails?: { hasPaidProductPlacement?: boolean };
}
export const seconds = (iso = ''): number | null => { const m = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/); return m && iso.length > 2 ? +(m[1] ?? 0) * 86400 + +(m[2] ?? 0) * 3600 + +(m[3] ?? 0) * 60 + +(m[4] ?? 0) : null; };
const number = (s?: string): number | null => (s !== undefined && /^\d+$/.test(s) ? Number(s) : null);
const median = (a: number[]): number => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export const youtube: Provider = {
  id: 'youtube', name: 'YouTube Data API', url: 'https://developers.google.com/youtube/v3', needsKey: 'YOUTUBE_API_KEY', local: false,
  covers: 'Recent short videos YouTube returns for the topic, their public view counts, and how each compares with the same channel’s usual. It does not include retention or Studio data.',
  async run(ctx) {
    const key = ctx.env.YOUTUBE_API_KEY?.trim();
    if (!key) return nothing('needs-key', 'Add your own free API key as YOUTUBE_API_KEY to include YouTube. Nothing was sent');
    const base = ctx.endpoint('youtube', 'https://www.googleapis.com/youtube/v3/'); let stale = false, at = '';
    const call = async <T>(path: string, q: Record<string, string>): Promise<T> => {
      const g = await ctx.http.get(`${base}${path}?${new URLSearchParams(q)}`, { headers: { 'x-goog-api-key': key }, gapMs: 120 });
      stale ||= g.stale; at = g.retrievedAt; return JSON.parse(g.body.toString('utf8')) as T;
    };
    const videos = async (ids: string[]): Promise<Video[]> => (ids.length ? (await call<{ items?: Video[] }>('videos', { part: 'snippet,statistics,contentDetails,paidProductPlacementDetails', id: ids.slice(0, 50).join(','), maxResults: '50' })).items ?? [] : []);

    const now = Math.floor(ctx.now.getTime() / 3600_000) * 3600_000, term = ctx.query.terms[0], windows = [[7, 0], [14, 7], [30, 14]] as const;
    const found = new Map<string, number>();
    for (const [i, [from, to]] of windows.entries()) {
      const r = await call<Search>('search', { part: 'id', type: 'video', q: term, order: 'viewCount', videoDuration: 'short', maxResults: '25', publishedAfter: new Date(now - from * DAY_MS).toISOString(), publishedBefore: new Date(now - to * DAY_MS).toISOString(), relevanceLanguage: 'en', ...(ctx.query.region && { regionCode: ctx.query.region }) });
      for (const x of r.items ?? []) if (x.id?.videoId && /^[\w-]{6,20}$/.test(x.id.videoId) && !found.has(x.id.videoId)) found.set(x.id.videoId, i);
    }
    // The API's "short" means under four minutes. Shorts can be up to three.
    const list = (await videos([...found.keys()])).flatMap((v) => {
      const views = number(v.statistics?.viewCount), published = machineDate(v.snippet?.publishedAt, ctx.now), length = seconds(v.contentDetails?.duration);
      return v.snippet?.title && published && length && length <= 180 && !looksLikeInstruction(v.snippet.title) ? [{ v, views, published, length, window: found.get(v.id) ?? 2, paid: v.paidProductPlacementDetails?.hasPaidProductPlacement === true }] : [];
    });
    if (!list.length) return nothing('empty', `Sent “${term}”${ctx.query.region ? ` and the country ${ctx.query.market}` : ''}. No short videos came back for the last 30 days`);

    // Each creator counts once: their best performer represents the idea.
    const one = [...new Map(list.sort((a, b) => a.window - b.window || (b.views ?? 0) - (a.views ?? 0)).map((x) => [`${x.window}|${x.v.snippet!.channelId}`, x] as const).reverse()).values()].reverse();
    const top = one.slice(0, 6), usual = new Map<string, { ratio: number; posts: number } | null>();
    const channels = await call<{ items?: { id: string; contentDetails?: { relatedPlaylists?: { uploads?: string } } }[] }>('channels', { part: 'contentDetails', id: top.map((x) => x.v.snippet!.channelId ?? '').filter((c) => /^[\w-]+$/.test(c)).join(','), maxResults: '50' }).catch(() => null);
    for (const x of top.filter((t) => t.views !== null)) {
      const uploads = channels?.items?.find((c) => c.id === x.v.snippet!.channelId)?.contentDetails?.relatedPlaylists?.uploads;
      if (!uploads) continue;
      const recent = await call<{ items?: { contentDetails?: { videoId?: string } }[] }>('playlistItems', { part: 'contentDetails', playlistId: uploads, maxResults: '30' }).catch(() => null);
      const age = now - Date.parse(x.published);
      // Views keep growing, so only posts of a similar age today are a fair comparison.
      const peers = (await videos((recent?.items ?? []).map((i) => i.contentDetails?.videoId ?? '').filter((id) => id && id !== x.v.id))).filter((p) => { const t = now - Date.parse(p.snippet?.publishedAt ?? ''), len = seconds(p.contentDetails?.duration); return t > age * 0.5 && t < Math.max(age * 2, age + 3 * DAY_MS) && len !== null && len <= 180; }).flatMap((p) => number(p.statistics?.viewCount) ?? []);
      usual.set(x.v.id, peers.length >= 5 && median(peers) > 0 ? { ratio: x.views! / median(peers), posts: peers.length } : null);
    }
    const observations = top.map(({ v, views, published, length, paid }): Observation => {
      const u = usual.get(v.id);
      return {
        id: `obs_${hashString(`yt${v.id}`).slice(0, 12)}`, title: cleanText(decodeEntities(v.snippet!.title!), 160), idea: `Short videos about ${term}.`, platform: 'shorts', market: ctx.query.region ? ctx.query.market : null, niche: null, language: v.snippet!.defaultAudioLanguage ?? null, sourceId: 'youtube',
        url: `https://www.youtube.com/watch?v=${v.id}`, creator: v.snippet!.channelTitle ? cleanText(v.snippet!.channelTitle, 80) : null, publishedAt: published, retrievedAt: at, period: { from: isoDay(published), to: isoDay(at) }, basis: 'reported', sponsorship: paid ? 'paid' : 'unknown', attributes: {},
        metrics: [...(views !== null ? [{ name: 'Views so far', value: views, unit: 'views' }] : []), { name: 'Length', value: length, unit: 'seconds' }, ...(u ? [{ name: 'Times the channel’s median for posts of a similar age', value: Math.round(u.ratio * 10) / 10, unit: '×' }] : [])],
        quality: u ? 0.55 : 0.35, limitations: ['CUT read the title and public counts. Nobody has looked at the picture or sound yet.', ...(paid ? ['The creator declared a paid promotion.'] : []), u ? `Compared with ${u.posts} of the channel’s posts of a similar age.` : 'There were too few posts of a similar age to compare with the channel’s usual.'],
      };
    });
    const week = one.filter((x) => x.window === 0 && !x.paid), creators = new Set(week.map((x) => x.v.snippet!.channelId)).size, above = week.filter((x) => (usual.get(x.v.id)?.ratio ?? 0) >= 1.5).length;
    return {
      status: stale ? 'cached' : 'ok', current: !stale && week.length > 0, retrievedAt: at, covers: `${sayDay(now - 30 * DAY_MS)} to ${sayDay(now)}`, note: `Sent “${term}”${ctx.query.region ? ` and the country ${ctx.query.market}` : ''} with your key. Read ${count(list.length, 'short video')} from ${count(new Set(list.map((x) => x.v.snippet!.channelId)).size, 'channel')}`, observations, searches: [],
      signals: [{ key: 'topic:shorts', name: `Short videos about “${term}” on YouTube`, idea: `Short videos about ${term}, by independent channels.`, sourceId: 'youtube', platform: 'shorts',
        windows: windows.slice(0, 2).map(([from, to], i) => { const n = one.filter((x) => x.window === i && !x.paid).length; return { label: i ? 'Preceding 7 days, YouTube' : 'Last 7 days, YouTube', from: isoDay(now - from * DAY_MS), to: isoDay(now - to * DAY_MS), value: n, unit: 'channels in the first 25 results', sample: 25 }; }),
        direction: 'unknown', growth: null, reason: 'YouTube returns a fixed number of top results, and older posts have had longer to collect views, so the two weeks cannot show growth.', popularity: `${count(creators, 'channel')} in the top results of the last 7 days${above ? `, ${above} well above ${above === 1 ? 'its' : 'their'} own usual` : ''}`, creators, quality: 0.45, observationIds: observations.map((o) => o.id) }],
      limitations: [],
    };
  },
};
