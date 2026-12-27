/** Wikipedia readership, Hacker News and Google News. Each sends only the topic terms, plus the country where stated. */
import type { Observation } from '@cut/core';
import { hashString } from '@cut/core';
import { cleanText, count, DAY_MS, decodeEntities, isoDay, looksLikeInstruction, machineDate, sayDay, stem, stems } from '../text.ts';
import { FetchError } from '../http.ts';
import { nothing, type Provider, type ProviderContext, type ProviderResult, type Signal, type Window } from '../types.ts';
import { compareWeeks, type DayValue } from '../windows.ts';
import { askRobots } from './pages.ts';

const json = async <T>(ctx: ProviderContext, url: string, headers?: Record<string, string>) => {
  const g = await ctx.http.get(url, { headers });
  try { return { data: JSON.parse(g.body.toString('utf8')) as T, got: g }; } catch { throw new FetchError('http', 'The answer was not in the documented format'); }
};
const quoted = (terms: string[]): string => terms.map((t) => `“${t}”`).join(', ');
const days = (end: number, n: number): string[] => Array.from({ length: n }, (_, i) => isoDay(end - i * DAY_MS));
const windowsOf = (values: Map<string, number>, last: number, unit: string, label: string): Window[] => {
  const w = (name: string, from: number, n: number): Window => { const d = days(last - from * DAY_MS, n).filter((x) => values.has(x)); return { label: `${name}, ${label}`, from: isoDay(last - (from + n - 1) * DAY_MS), to: isoDay(last - from * DAY_MS), value: d.length === n ? d.reduce((s, x) => s + values.get(x)!, 0) : null, unit, sample: d.length }; };
  return [w('Last 7 days', 0, 7), w('Preceding 7 days', 7, 7)];
};
const series = (values: Map<string, number>, last: number, from: number): DayValue[] => days(last - from * DAY_MS, 7).filter((d) => values.has(d)).map((d) => ({ day: d, value: values.get(d)!, of: null }));

export const wikimedia: Provider = {
  id: 'wikimedia', name: 'Wikipedia readership', url: 'https://wikimedia.org/api/rest_v1/', needsKey: null, local: false,
  covers: 'How many people read the English Wikipedia articles closest to the topic, day by day. It shows curiosity about a subject, not demand for a video.',
  async run(ctx) {
    const wiki = ctx.endpoint('wikipedia', 'https://en.wikipedia.org/'), rest = ctx.endpoint('wikimedia', 'https://wikimedia.org/');
    const titles: { title: string; term: string }[] = [];
    for (const term of ctx.query.terms) {
      const { data } = await json<{ query?: { search?: { title: string }[] } }>(ctx, `${wiki}w/api.php?${new URLSearchParams({ action: 'query', list: 'search', srsearch: term, srlimit: '5', srnamespace: '0', format: 'json', formatversion: '2' })}`);
      const want = stems(term);
      // The search always returns something. Only an article whose own title shares the topic's words is used.
      const hit = (data.query?.search ?? []).find((s) => { const t = new Set(stems(s.title)); return want.filter((w) => t.has(w)).length >= Math.min(2, want.length); });
      if (hit && !titles.some((t) => t.title === hit.title)) titles.push({ title: hit.title, term });
    }
    if (!titles.length) return nothing('empty', `Sent ${quoted(ctx.query.terms)}. No Wikipedia article has a title close enough to the topic`);
    const yesterday = Date.parse(`${isoDay(ctx.now)}T00:00:00Z`) - DAY_MS, first = yesterday - 30 * DAY_MS, day = (ms: number) => isoDay(ms).replace(/-/g, '');
    const observations: Observation[] = [], signals: Signal[] = []; let stale = false, newest = '', at = '', oldest = '';
    for (const { title, term } of titles) {
      const { data, got } = await json<{ items?: { timestamp: string; views: number }[] }>(ctx, `${rest}api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/daily/${day(first)}/${day(yesterday)}`);
      stale ||= got.stale; at = got.retrievedAt;
      const views = new Map((data.items ?? []).filter((i) => /^\d{10}$/.test(i.timestamp) && Number.isFinite(i.views)).map((i) => [`${i.timestamp.slice(0, 4)}-${i.timestamp.slice(4, 6)}-${i.timestamp.slice(6, 8)}`, i.views]));
      if (!views.size) continue;
      const lastDay = [...views.keys()].sort().pop()!, last = Date.parse(`${lastDay}T00:00:00Z`), firstDay = [...views.keys()].sort()[0];
      if (lastDay > newest) newest = lastDay; if (!oldest || firstDay < oldest) oldest = firstDay;
      const c = compareWeeks(series(views, last, 0), series(views, last, 7), { minimum: 200, what: ['view', 'views'] }), total = [...views.values()].reduce((a, b) => a + b, 0);
      const id = `obs_${hashString(`wiki${title}`).slice(0, 12)}`, url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
      observations.push({ id, title: `Wikipedia article “${cleanText(title, 120)}”`, idea: `Curiosity about ${term}.`, platform: 'search', market: null, niche: null, language: 'en', sourceId: 'wikimedia', url, creator: null, publishedAt: null, retrievedAt: at, period: { from: firstDay, to: lastDay }, basis: 'inspected', sponsorship: 'organic', attributes: {}, metrics: [{ name: 'Page views in this period', value: total, unit: 'views' }], quality: 0.6, limitations: ['Counts readers of one encyclopedia article, worldwide.'] });
      signals.push({ key: 'topic', name: `Readers of “${cleanText(title, 80)}” on Wikipedia`, idea: `Curiosity about ${term}, measured by encyclopedia readers.`, sourceId: 'wikimedia', platform: 'search',
        windows: [...windowsOf(views, last, 'page views', 'Wikipedia'), { label: 'Last 30 days, Wikipedia', from: firstDay, to: lastDay, value: total, unit: 'page views', sample: views.size }],
        direction: c.direction, growth: c.growth, reason: c.reason, popularity: `${c.recent.toLocaleString('en-US')} Wikipedia views in the last 7 days`, creators: null, quality: 0.6, observationIds: [id] });
    }
    if (!signals.length) return nothing('empty', `Sent ${quoted(ctx.query.terms)}. Wikipedia has no daily figures for the closest article`);
    const current = !stale && ctx.now.getTime() - Date.parse(newest) < 4 * DAY_MS;
    return { status: current ? 'ok' : 'cached', current, retrievedAt: at, covers: `${sayDay(oldest)} to ${sayDay(newest)}`, note: `Sent ${quoted(ctx.query.terms)}. Closest ${titles.length === 1 ? 'article' : 'articles'}: ${titles.map((t) => cleanText(t.title, 80)).join(', ')}`, observations, signals, searches: [], limitations: [] };
  },
};

export const hackernews: Provider = {
  id: 'hackernews', name: 'Hacker News', url: 'https://hn.algolia.com/api', needsKey: null, local: false,
  covers: 'What a technology-minded community posted about the topic. It is one audience, mostly software people, and not a general public.',
  async run(ctx) {
    const base = ctx.endpoint('hackernews', 'https://hn.algolia.com/'), end = Math.floor(ctx.now.getTime() / 3600_000) * 3600;
    interface Hit { objectID: string; title?: string; url?: string; author?: string; points?: number | null; created_at_i?: number }
    const hits: Hit[] = []; let stale = false, at = '', capped = false;
    for (const term of ctx.query.terms) {
      const { data, got } = await json<{ hits?: Hit[]; nbHits?: number }>(ctx, `${base}api/v1/search_by_date?${new URLSearchParams({ query: `"${term}"`, tags: 'story', numericFilters: `created_at_i>${end - 30 * 86400},created_at_i<=${end}`, hitsPerPage: '500', advancedSyntax: 'true' })}`);
      stale ||= got.stale; at = got.retrievedAt; capped ||= (data.nbHits ?? 0) > 500;
      for (const h of data.hits ?? []) if (h.title && h.created_at_i && !hits.some((x) => x.objectID === h.objectID)) hits.push(h);
    }
    if (!hits.length) return nothing('empty', `Sent ${quoted(ctx.query.terms)}. Nothing was posted about it in the last 30 days`);
    // One person posting repeatedly, or the same link posted twice, counts once a week.
    const once = new Map<string, Hit>();
    for (const h of hits) { const week = Math.floor((end - h.created_at_i!) / (7 * 86400)); for (const k of [`${week}|${h.author}`]) if (!once.has(k)) once.set(k, h); }
    const list = [...new Map([...once.values()].map((h) => [h.url ?? h.objectID, h])).values()], values = new Map(days(end * 1000, 30).map((d) => [d, 0]));
    for (const h of list) { const d = Math.floor((end - h.created_at_i!) / 86400), k = isoDay(end * 1000 - d * DAY_MS); if (values.has(k)) values.set(k, values.get(k)! + 1); }
    const last = Date.parse(isoDay(end * 1000)), c = compareWeeks(series(values, last, 0), series(values, last, 7), { minimum: 20, what: ['post', 'posts'] });
    const recent = list.filter((h) => end - h.created_at_i! < 7 * 86400), authors = new Set(recent.map((h) => h.author)).size;
    const observations = list.filter((h) => !looksLikeInstruction(h.title!)).sort((a, b) => (b.points ?? 0) - (a.points ?? 0)).slice(0, 5).map((h): Observation => ({
      id: `obs_${hashString(`hn${h.objectID}`).slice(0, 12)}`, title: cleanText(decodeEntities(h.title!), 200), idea: `Interest in ${ctx.query.terms.join(', ')} among software people.`, platform: 'web', market: null, niche: 'technology', language: 'en', sourceId: 'hackernews', url: `https://news.ycombinator.com/item?id=${encodeURIComponent(h.objectID)}`, creator: h.author ? cleanText(h.author, 60) : null, publishedAt: new Date(h.created_at_i! * 1000).toISOString(), retrievedAt: at, period: null, basis: 'reported', sponsorship: 'unknown', attributes: {}, metrics: typeof h.points === 'number' ? [{ name: 'Points', value: h.points, unit: 'points' }] : [], quality: 0.35, limitations: ['CUT read the title and score, not the linked page.'] }));
    return {
      status: stale ? 'cached' : 'ok', current: !stale, retrievedAt: at, covers: `${sayDay((end - 30 * 86400) * 1000)} to ${sayDay(end * 1000)}`, note: `Sent ${quoted(ctx.query.terms)}. Found ${count(list.length, 'separate post')} in 30 days`, observations, searches: [],
      signals: [{ key: 'topic', name: `Hacker News posts about ${quoted(ctx.query.terms)}`, idea: `Interest in ${ctx.query.terms.join(', ')} among software people.`, sourceId: 'hackernews', platform: 'web', windows: [...windowsOf(values, last, 'separate posts', 'Hacker News'), { label: 'Last 30 days, Hacker News', from: isoDay((end - 30 * 86400) * 1000), to: isoDay(end * 1000), value: list.length, unit: 'separate posts', sample: hits.length }], direction: capped ? 'unknown' : c.direction, growth: capped ? null : c.growth, reason: capped ? 'There were more results than one request returns, so the weeks were not compared.' : c.reason, popularity: `${count(recent.length, 'post')} by ${count(authors, 'person', 'people')} on Hacker News in the last 7 days`, creators: authors, quality: 0.4, observationIds: observations.map((o) => o.id) }],
      limitations: [],
    };
  },
};

/** Minimal RSS 2.0 reading: items with plain or CDATA children. */
export function readRss(xml: string): { title: string; link: string; date: string; source: string }[] {
  const pick = (item: string, tag: string) => { const m = item.match(new RegExp(`<${tag}(?:\\s[^>]{0,300})?>([\\s\\S]{0,2000}?)</${tag}>`, 'i')); return m ? decodeEntities(m[1].replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, '')) : ''; };
  return xml.split(/<item[\s>]/i).slice(1, 201).map((i) => ({ title: pick(i, 'title'), link: pick(i, 'link').trim(), date: pick(i, 'pubDate'), source: pick(i, 'source') }));
}
export const googlenews: Provider = {
  id: 'googlenews', name: 'Google News', url: 'https://news.google.com/', needsKey: null, local: false,
  covers: 'Recent headlines Google News lists for the topic in the chosen country. Results are ranked and cut off by Google, so counts are a lower bound.',
  async run(ctx): Promise<ProviderResult> {
    const base = ctx.endpoint('googlenews', 'https://news.google.com/'), region = ctx.query.region ?? 'US', midnight = Date.parse(isoDay(ctx.now));
    const rows: { title: string; link: string; date: string; outlet: string }[] = []; let stale = false, at = '', capped = false;
    // This feed has no published terms for programs, so the site's own rules for automated readers decide.
    await askRobots(ctx.http, `${base}rss/search`);
    for (const term of ctx.query.terms) for (const back of [0, 7]) {
      const after = isoDay(midnight - (back + 7) * DAY_MS), before = isoDay(midnight - back * DAY_MS);
      const got = await ctx.http.get(`${base}rss/search?${new URLSearchParams({ q: `"${term}" after:${after} before:${before}`, hl: 'en', gl: region, ceid: `${region}:en` })}`, { gapMs: 1000 });
      const items = readRss(got.body.toString('utf8'));
      stale ||= got.stale; at = got.retrievedAt; capped ||= items.length >= 100;
      for (const i of items) { const d = machineDate(i.date, ctx.now); if (d && i.title && isoDay(d) >= after && isoDay(d) < before) rows.push({ title: cleanText(i.title, 220), link: /^https:\/\//.test(i.link) ? i.link : '', date: d, outlet: cleanText(i.source, 80) }); }
    }
    const list = [...new Map(rows.map((r) => [stems(r.title.replace(/ - [^-]{2,60}$/, '')).join(' '), r])).values()].filter((r) => { const t = new Set(stems(r.title)); return ctx.query.terms.some((q) => q.split(' ').map(stem).some((w) => t.has(w))); });
    if (!list.length) return nothing('empty', `Sent ${quoted(ctx.query.terms)}${ctx.query.region ? ` and the country ${ctx.query.market}` : ''}. No headlines came back for the last 14 days`);
    const last = midnight - DAY_MS, values = new Map(days(last, 14).map((d) => [d, list.filter((r) => isoDay(r.date) === d).length]));
    const c = compareWeeks(series(values, last, 0), series(values, last, 7), { minimum: 20, what: ['headline', 'headlines'] }), recent = list.filter((r) => Date.parse(r.date) >= midnight - 7 * DAY_MS), outlets = new Set(recent.map((r) => r.outlet).filter(Boolean)).size;
    const observations = recent.filter((r) => !looksLikeInstruction(r.title)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5).map((r): Observation => ({ id: `obs_${hashString(r.link || r.title).slice(0, 12)}`, title: r.title, idea: `Interest in ${ctx.query.terms.join(', ')}, measured by news headlines.`, platform: 'news', market: ctx.query.region ? ctx.query.market : null, niche: null, language: 'en', sourceId: 'googlenews', url: r.link || null, creator: r.outlet || null, publishedAt: r.date, retrievedAt: at, period: null, basis: 'reported', sponsorship: 'unknown', attributes: {}, metrics: [], quality: 0.35, limitations: ['CUT read the headline, not the article.'] }));
    return {
      status: stale ? 'cached' : 'ok', current: !stale, retrievedAt: at, covers: `${sayDay(midnight - 14 * DAY_MS)} to ${sayDay(last)}`, note: `Sent ${quoted(ctx.query.terms)}${ctx.query.region ? ` and the country ${ctx.query.market}` : ' with the United States edition'}. Kept ${count(list.length, 'separate headline')}`, observations, searches: [], limitations: [],
      signals: [{ key: 'topic', name: `Google News headlines about ${quoted(ctx.query.terms)}`, idea: `Interest in ${ctx.query.terms.join(', ')}, measured by news headlines.`, sourceId: 'googlenews', platform: 'news', windows: windowsOf(values, last, 'separate headlines', 'Google News'), direction: capped ? 'unknown' : c.direction, growth: capped ? null : c.growth, reason: capped ? 'Google News returned its maximum number of results, so the weeks cannot be compared.' : c.reason, popularity: `${count(recent.length, 'Google News headline')} from ${count(outlets, 'outlet')} in the last 7 days`, creators: outlets, quality: 0.4, observationIds: observations.map((o) => o.id) }],
    };
  },
};
