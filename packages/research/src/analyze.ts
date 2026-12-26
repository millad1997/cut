/** Turns observations and measured signals into trends: grouped by idea, copies removed, each part judged separately. */
import type { Observation, Trend } from '@cut/core';
import { hashString } from '@cut/core';
import { EXAMPLE_FORMAT, NOT_FOUND } from './examples.ts';
import { formatById, formatOf, type Facts, type Format } from './formats.ts';
import { cleanText, count, DAY_MS, listOf, stems } from './text.ts';
import type { Signal } from './types.ts';

/** Sources that measure interest in a subject. Their items are not examples of a video format. */
const MEASURES = new Set(['gdelt', 'wikimedia', 'hackernews', 'googlenews']);
export const UNCONFIRMED = 'Read from a picture by text recognition and not confirmed yet, so it is not used.';
const hostOf = (url: string | null): string | null => { try { return url ? new URL(url).hostname.replace(/^(www|m)\./, '') : null; } catch { return null; } };
export function sameLink(url: string): string {
  try { const u = new URL(url); u.hash = ''; for (const k of [...u.searchParams.keys()]) if (/^(utm_\w+|fbclid|gclid|igsh|igshid|si|feature|_r|_t|is_from_webapp|sender_device|ref)$/i.test(k)) u.searchParams.delete(k); return `${u.hostname.replace(/^(www|m)\./, '')}${u.pathname.replace(/\/$/, '')}${u.search}`.toLowerCase(); } catch { return url; }
}

/** Reposts and syndicated copies become one observation. The earliest publication is kept, because later ones are copies. */
export function dedupe(list: Observation[]): { observations: Observation[]; merged: number } {
  const kept: Observation[] = [], index = new Map<string, Observation>(); let merged = 0;
  for (const o of [...list].sort((a, b) => (a.publishedAt ?? '9').localeCompare(b.publishedAt ?? '9'))) {
    const title = stems(o.title).join(' '), page = MEASURES.has(o.sourceId) || o.sourceId === 'pages' || o.sourceId === 'examples';
    const keys = [`t|${title}`, ...(o.url && !page ? [`u|${sameLink(o.url)}`] : [])];
    const same = title.split(' ').length >= 4 || keys.length > 1 ? keys.map((k) => index.get(k)).find((x) => x && x.sourceId !== 'examples') : undefined;
    if (same) {
      merged++;
      const from = o.creator ?? hostOf(o.url), note = from ? `Also carried by ${from}.` : 'The same item appeared more than once.';
      if (!same.limitations.includes(note)) same.limitations = [...same.limitations, note];
      if (same.sponsorship === 'unknown') same.sponsorship = o.sponsorship;
      for (const k of keys) index.set(k, same);
      continue;
    }
    const copy = structuredClone(o);
    kept.push(copy); for (const k of keys) index.set(k, copy);
  }
  const order = new Map(list.map((o, i) => [o.id, i]));
  return { observations: kept.sort((a, b) => order.get(a.id)! - order.get(b.id)!), merged };
}

const newest = (o: Observation[]): number => Math.max(0, ...o.map((x) => Date.parse(x.publishedAt ?? x.period?.to ?? '') || 0));
const kindOf = (o: Observation): Format | null => formatById(EXAMPLE_FORMAT[o.id] ?? '') ?? formatOf(o.title) ?? formatOf(`${o.attributes.premise ?? ''} ${o.idea}`);

/** Trends in how videos are made. A report or a list of examples never shows growth, so the direction stays unknown. */
export function formatTrends(all: Observation[], facts: Facts | null, now: Date): Trend[] {
  const groups = new Map<string, { format: Format | null; list: Observation[] }>();
  for (const o of all) {
    if (MEASURES.has(o.sourceId) || o.limitations.includes(UNCONFIRMED)) continue;
    const format = kindOf(o), key = `${format?.id ?? `other-${hashString(stems(o.title).sort().join(' ')).slice(0, 8)}`}${o.sponsorship === 'paid' ? '-paid' : ''}`;
    const g = groups.get(key) ?? { format, list: [] }; g.list.push(o); groups.set(key, g);
  }
  const trends = [...groups].map(([key, { format, list: every }]): Trend => {
    // Something nobody could find again supports nothing. By itself it is still listed, and turned down for that.
    const found = every.filter((o) => !o.limitations.includes(NOT_FOUND)), list = found.length ? found : every;
    // One creator or one publisher counts once, however often they posted.
    const voices = new Set(list.map((o) => o.creator ?? hostOf(o.url) ?? o.sourceId)), creators = new Set(list.flatMap((o) => o.creator ?? [])), paid = key.endsWith('-paid');
    const last = newest(list), age = last ? (now.getTime() - last) / DAY_MS : null, freshness = age === null ? 0.7 : age <= 14 ? 1 : age <= 45 ? 0.7 : 0.4;
    const share = list.flatMap((o) => o.metrics.filter((m) => m.unit === '%' && /share/i.test(m.name)).map((m) => `${m.value}% of openings in the sample of ${hostOf(o.url) ?? 'one source'}`))[0];
    const [fit, fitWhy] = !found.length ? [0, NOT_FOUND] : !format ? [0.2, 'CUT does not know this format well enough to say how your material would carry it. Open the source and judge for yourself.'] : facts?.analysed ? format.fit(facts) : [Math.min(0.5, format.fit({ analysed: false, website: !!facts?.website, footage: !!facts?.footage, action: true, attempt: true, comparison: 4, payoff: true, reaction: true, speech: true, detail: true, situation: true, price: true })[0]), 'Your source had not been analysed yet, so this is provisional.'] as [number, string];
    return {
      id: `trend_${key}`, name: `${format?.name ?? cleanText(list[0].title, 80)}${paid ? ' (paid posts)' : ''}`, idea: format?.idea ?? list[0].idea, platforms: [...new Set(list.map((o) => o.platform as string))], observationIds: list.map((o) => o.id), windows: [], direction: 'unknown',
      popularity: `${paid ? 'paid placements only, ' : ''}described by ${count(voices.size, 'independent source')}${share ? `, ${share}` : ''}`, growth: null, creators: creators.size || null,
      quality: Math.round(Math.min(0.7, (Math.max(...list.map((o) => o.quality)) + Math.min(2, voices.size - 1) * 0.1) * freshness * (paid ? 0.6 : 1)) * 100) / 100, fit, fitWhy: `${fitWhy}${paid ? ' Paid reach says nothing about what people choose to watch.' : ''}`, decision: 'considered', choice: '',
    };
  });
  const known = trends.filter((t) => !t.id.startsWith('trend_other-')), other = trends.filter((t) => t.id.startsWith('trend_other-')).sort((a, b) => b.quality - a.quality).slice(0, 4);
  return [...known, ...other];
}

const ANGLE_FIT: Record<string, (f: Facts) => [number, string]> = {
  cost: (f) => (f.price ? [0.5, 'The source shows a price or a saving, so it can speak to this.'] : [0.1, 'The source shows nothing about price or savings, and CUT will not add a claim.']),
  howto: (f) => (f.action && f.payoff ? [0.5, 'The source shows steps and a result.'] : [0.2, 'The source does not show enough steps to copy.']),
  warning: (f) => (f.attempt || f.situation ? [0.45, 'The source shows a problem or something going wrong.'] : [0.15, 'Nothing goes wrong in the source, so a warning would be invented.']),
  choice: (f) => (f.comparison ? [0.5, 'The source compares real options.'] : [0.15, 'The source does not compare anything.']),
  story: (f) => (f.speech ? [0.45, 'Someone tells their own story in the source.'] : [0.15, 'No person tells a story in the source.']),
};
/** Trends from measured interest. Sources that disagree cancel the direction instead of being averaged. */
export function signalTrends(signals: Signal[], facts: Facts | null): { trends: Trend[]; conflicts: string[] } {
  const groups = new Map<string, Signal[]>(), conflicts: string[] = [];
  for (const s of signals) groups.set(s.key, [...(groups.get(s.key) ?? []), s]);
  const trends = [...groups].map(([key, list]): Trend => {
    const known = list.filter((s) => s.direction !== 'unknown').sort((a, b) => b.quality - a.quality), sides = new Set(known.map((s) => s.direction)), clash = sides.has('rising') && sides.has('fading');
    const lead = known[0] ?? [...list].sort((a, b) => b.quality - a.quality)[0], agreed = !clash && known.length > 0;
    const name = list.length > 1 ? `Interest in ${lead.idea.replace(/^(Interest in|Curiosity about) |,? (measured|among).*$|\.$/g, '')}` : lead.name;
    const dispute = clash ? `Sources disagree about “${name}”: ${listOf(known.map((s) => `${s.name} (${s.direction})`))}. The direction is treated as unknown.` : '';
    if (dispute) conflicts.push(dispute);
    const [fit, why]: [number, string] = lead.angle ? (facts?.analysed ? ANGLE_FIT[lead.angle](facts) : [0.3, 'Your source had not been analysed yet, so this is provisional.']) : key === 'topic' || key === 'topic:shorts' ? [0.5, 'This is the project’s own subject. Interest in a subject does not show which edit works.'] : [0.35, 'This is wider than the project’s topic. Interest in a subject does not show which edit works.'];
    return {
      id: `trend_${key.replace(/[^\w-]+/g, '-')}`, name: name.charAt(0).toUpperCase() + name.slice(1), idea: lead.idea, platforms: [...new Set(list.map((s) => s.platform as string))], observationIds: [...new Set(list.flatMap((s) => s.observationIds))], windows: list.flatMap((s) => s.windows),
      direction: agreed ? lead.direction : 'unknown', growth: agreed && lead.growth !== null ? Math.round(lead.growth * 100) / 100 : null, popularity: list.map((s) => s.popularity).filter(Boolean).join('; ') || null, creators: lead.creators,
      quality: Math.round((clash ? lead.quality * 0.6 : lead.quality) * 100) / 100, fit, fitWhy: `${why} ${clash ? dispute : lead.reason}`, decision: 'considered', choice: '',
    };
  });
  return { trends, conflicts };
}

export const isFormatTrend = (t: Trend): boolean => !!formatById(formatIdOf(t));
export const formatIdOf = (t: Trend): string => t.id.replace(/^trend_/, '').replace(/-paid$/, '');
const editFor = (t: Trend, f: Facts | null): string => { const x = formatById(formatIdOf(t))!; return f?.website && !f.footage ? x.website : f?.footage && !f.website ? x.footage : `Website: ${x.website} Footage: ${x.footage}`; };

/**
 * Settles what each trend changed. At most one format per platform is applied, only with enough fit and recent evidence.
 * The weakest is always turned down, because a check that approves everything is not a check. The one exception is a
 * single trend that earned its place.
 */
export function decide(trends: Trend[], observations: Observation[], platforms: string[], facts: Facts | null, now: Date): Trend[] {
  const seen = new Map(observations.map((o) => [o.id, o])), out = trends.map((t) => ({ ...t }));
  const recent = (t: Trend) => { const last = newest(t.observationIds.flatMap((id) => seen.get(id) ?? [])); return last > 0 && now.getTime() - last <= 45 * DAY_MS; };
  const applied = new Set<string>();
  if (facts?.analysed) for (const p of platforms) {
    const best = out.filter((t) => isFormatTrend(t) && !t.id.endsWith('-paid') && t.fit >= 0.55 && t.platforms.includes(p) && recent(t)).sort((a, b) => b.fit * b.quality - a.fit * a.quality)[0];
    if (best) applied.add(best.id);
  }
  for (const t of out) t.decision = applied.has(t.id) ? 'applied' : t.fit < 0.3 ? 'rejected' : 'considered';
  if (out.length > 1 && !out.some((t) => t.decision === 'rejected')) {
    const spare = out.filter((t) => t.decision !== 'applied'), weakest = (spare.length ? spare : out).sort((a, b) => a.fit - b.fit || Number(isFormatTrend(b)) - Number(isFormatTrend(a)) || a.quality - b.quality)[0];
    weakest.decision = 'rejected'; weakest.fitWhy = `The weakest fit of ${out.length}. ${weakest.fitWhy}`;
  } else if (out.length === 1 && out[0].decision === 'considered') out[0].decision = 'rejected';
  for (const t of out) t.choice = t.decision === 'rejected' ? 'Not used. The story is better without it.' : !isFormatTrend(t) ? (t.id.startsWith('trend_angle-') && t.direction !== 'unknown' ? `An option to test. Frame the opening as: ${t.idea.replace(/^The subject is framed /, '')}` : 'Context only. It changed no edit.') : t.decision === 'applied' ? editFor(t, facts) : `An option to test. ${editFor(t, facts)}`;
  const rank = { applied: 0, considered: 1, rejected: 2 };
  return out.sort((a, b) => rank[a.decision] - rank[b.decision] || b.fit * b.quality - a.fit * a.quality);
}
