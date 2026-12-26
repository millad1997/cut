/** Public trend roundups. Their text is second-hand: CUT stores a short description, the item's own date and the link. */
import type { Observation } from '@cut/core';
import { hashString } from '@cut/core';
import { formatOf } from '../formats.ts';
import { readHtml, robotsAllow, type Page } from '../html.ts';
import { FetchError, USER_AGENT, type Http } from '../http.ts';
import { cleanText, count, DAY_MS, findDate, findMonth, isoDay, looksLikeInstruction, sayDay } from '../text.ts';
import { nothing, type Provider } from '../types.ts';

type Where = Observation['platform'];
export const DEFAULT_PAGES: { url: string; name: string; platform: Where }[] = [
  { url: 'https://later.com/blog/instagram-reels-trends/', name: 'Later, Reels roundup', platform: 'reels' },
  { url: 'https://later.com/blog/tiktok-trends/', name: 'Later, TikTok roundup', platform: 'tiktok' },
  { url: 'https://www.lightreel.ai/blogs/whats-trending-on-instagram', name: 'Lightreel, Instagram report', platform: 'reels' },
  { url: 'https://www.xyla.ai/hooks/tiktok-trends/', name: 'Xyla, TikTok product openings', platform: 'tiktok' },
];
export const platformIn = (s: string): Where => (/\b(tik ?tok)\b/i.test(s) ? 'tiktok' : /\b(instagram|reels?)\b/i.test(s) ? 'reels' : /\b(youtube|shorts)\b/i.test(s) ? 'shorts' : 'web');

/** Reads robots.txt first. If the site cannot say whether CUT may read the address, CUT does not read it. */
export async function askRobots(http: Http, url: string): Promise<void> {
  const u = new URL(url);
  const robots = await http.get(`${u.origin}/robots.txt`, { ttlMs: DAY_MS, gapMs: 1000, maxBytes: 600_000 }).then((g) => g.body.toString('utf8'), (e: FetchError) => { if (e.kind === 'http' && e.status >= 400 && e.status < 500) return ''; throw e; });
  if (!robotsAllow(robots, USER_AGENT, u.pathname + u.search)) throw new FetchError('blocked', 'The site asks automated readers to stay away from this page');
}
export async function fetchPage(http: Http, url: string): Promise<{ page: Page; url: string; retrievedAt: string; stale: boolean; cached: boolean }> {
  await askRobots(http, url);
  const g = await http.get(url, { ttlMs: 6 * 3600_000, gapMs: 1000, headers: { accept: 'text/html,application/xhtml+xml' } });
  if (g.type && !/html|xml|text\/plain/i.test(g.type)) throw new FetchError('http', 'The address is not a web page');
  return { page: readHtml(g.body.toString('utf8'), http.now), url: g.url, retrievedAt: g.retrievedAt, stale: g.stale, cached: g.cached };
}

const FURNITURE = /^(faqs?|frequently asked|related|read (more|next)|table of contents|in this (article|post)|conclusion|sources?|about|share|subscribe|newsletter|sign up|get started|key takeaways|methodology|how (to|do i|we) (find|use|spot|track|choose|pick|know)|what (is|are)|why )/i;
const PERCENT = /(\d{1,3}(?:\.\d)?)\s?%/;

/** Headed items with their own date, or items that describe a kind of opening CUT recognises. */
export function readRoundup(page: Page, src: { url: string; name: string; platform: Where; retrievedAt: string }, now: Date): { observations: Observation[]; dropped: number } {
  const out = new Map<string, Observation>(); let dropped = 0, month: { from: string; to: string } | null = null;
  const pageDate = page.modified ?? page.published, updated = pageDate ? `The page was last dated ${sayDay(pageDate)}.` : 'The page does not say when it was updated.';
  const add = (title: string, text: string, date: string | null, period: { from: string; to: string } | null, metrics: Observation['metrics']) => {
    if (looksLikeInstruction(title) || looksLikeInstruction(text)) { dropped++; return; }
    const said = `${title}. ${text}`, format = formatOf(title) ?? formatOf(text), id = `obs_${hashString(`${src.url}|${title.toLowerCase()}`).slice(0, 12)}`, sound = /\b(song|audio|sound|track|chorus)\b/i.test(text);
    if (out.has(id)) return;
    out.set(id, {
      id, title: cleanText(title, 140), idea: format?.idea ?? cleanText(title, 140), platform: platformIn(title) === 'web' ? src.platform : platformIn(title), market: null, niche: null, language: 'en', sourceId: 'pages', url: src.url, creator: null,
      publishedAt: date ? `${date}T00:00:00.000Z` : null, retrievedAt: src.retrievedAt, period, basis: 'reported', sponsorship: /\b(#ad|sponsored|paid partnership)\b/i.test(said) ? 'paid' : 'unknown',
      attributes: { ...(text && { premise: cleanText(text, 260) }), ...(sound && { sound: 'The report says it uses a particular sound. Rights were not checked.' }) }, metrics, quality: date ? 0.4 : 0.25,
      limitations: [`${src.name} describes this. CUT has not seen the posts.`, ...(date ? [] : [`The item has no date of its own. ${updated}`])],
    });
  };
  for (let i = 0; i < page.blocks.length && out.size < 24; i++) {
    const b = page.blocks[i];
    if (b.level === 0) {
      // A sentence or table row such as "Relatable callout | 34%".
      const share = b.text.match(PERCENT), f = share && b.text.length < 400 ? formatOf(b.text) : null;
      if (f && Number(share![1]) <= 100) add(cleanText(b.text.replace(/\s*\|\s*/g, ' ').trim(), 140), '', null, pageDate ? { from: isoDay(pageDate), to: isoDay(pageDate) } : null, [{ name: 'Share reported by the page', value: Number(share![1]), unit: '%' }]);
      continue;
    }
    const m = findMonth(b.text); if (b.level <= 3 && m) month = m;
    if (b.level < 2 || b.level > 4 || FURNITURE.test(b.text)) continue;
    const body: string[] = []; let date = findDate(b.text, now)?.iso ?? b.date?.slice(0, 10) ?? null;
    for (let k = i + 1; k < page.blocks.length && page.blocks[k].level === 0 && body.join(' ').length < 500; k++) { body.push(page.blocks[k].text); date ??= k < i + 4 ? page.blocks[k].date?.slice(0, 10) ?? findDate(page.blocks[k].text.slice(0, 160), now)?.iso ?? null : null; }
    const text = body.join(' '), heading = cleanText(b.text.replace(findDate(b.text, now)?.text ?? /$^/, '').replace(/^\s*(\d{1,2}[.):]|trend(ing)?( alert)?:|new:)\s*/i, '').replace(/[\s:|–—-]+$/, '').replace(/^[\s:|–—-]+/, ''), 140);
    if (heading.length < 4 || (!date && !formatOf(`${heading}. ${text.slice(0, 300)}`))) continue;
    add(heading, text, date, date ? { from: date, to: date } : month, []);
  }
  return { observations: [...out.values()].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')).slice(0, 15), dropped };
}

export const pages: Provider = {
  id: 'pages', name: 'Public trend reports', url: 'https://later.com/blog/instagram-reels-trends/', needsKey: null, local: false,
  covers: 'What editors and vendors say is moving on each platform. It is second-hand, often marketing, and rarely gives a sample.',
  async run(ctx) {
    const extra = ctx.pages.filter((p) => !DEFAULT_PAGES.some((d) => d.url === p)).map((url) => { let name = 'Your report'; try { name = new URL(url).hostname.replace(/^www\./, ''); } catch { /* reported below */ } return { url, name, platform: platformIn(url.replace(/[-_/]/g, ' ')) }; });
    const list = [...DEFAULT_PAGES.filter((p) => ctx.query.platforms.includes(p.platform as never)).map((p) => ({ ...p, url: ctx.endpoint(`page:${p.name}`, p.url) })), ...extra];
    if (!list.length) return nothing('skipped', 'CUT has no report to read for these platforms. Add a page you trust');
    const observations: Observation[] = [], read: string[] = [], failed: string[] = []; let at = '', stale = false, blocked = 0, dropped = 0;
    await Promise.all(list.map(async (p) => {
      try {
        const got = await fetchPage(ctx.http, p.url), r = readRoundup(got.page, { ...p, retrievedAt: got.retrievedAt }, ctx.now);
        dropped += r.dropped; stale ||= got.stale; if (got.retrievedAt > at) at = got.retrievedAt;
        const newest = r.observations.map((o) => o.publishedAt).filter(Boolean).sort().pop();
        read.push(`${p.name}: ${count(r.observations.length, 'item')}${newest ? `, newest ${sayDay(newest)}` : ', undated'}`);
        observations.push(...r.observations);
      } catch (e) {
        ctx.signal.throwIfAborted();
        if (e instanceof FetchError && e.kind === 'blocked') blocked++;
        failed.push(`${p.name}: ${(e instanceof Error ? e.message : String(e)).replace(/\.$/, '')}`);
      }
    }));
    if (!read.length) return nothing(blocked ? 'blocked' : 'error', failed.join('. '));
    const dated = observations.map((o) => o.publishedAt).filter((d): d is string => !!d).sort(), newest = dated[dated.length - 1];
    // Fetching an old page today does not make it current: only the items' own dates count.
    const current = !stale && !!newest && ctx.now.getTime() - Date.parse(newest) <= 7 * DAY_MS;
    return {
      status: !observations.length ? 'empty' : stale ? 'cached' : 'ok', current, retrievedAt: at, covers: newest ? `Items dated ${sayDay(dated[0])} to ${sayDay(newest)}` : null, note: [...read, ...failed].join('. '), observations, signals: [], searches: [],
      limitations: [...(observations.length && !current ? ['The trend reports were read, but nothing in them is dated within the last seven days, so they are treated as older evidence.'] : []), ...(dropped ? [`${count(dropped, 'passage')} on the report pages addressed software instead of readers and ${dropped === 1 ? 'was' : 'were'} left out.`] : [])],
    };
  },
};
