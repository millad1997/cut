/**
 * News coverage from the GDELT 2 Global Knowledge Graph.
 *
 * GDELT publishes one public file every 15 minutes with the articles it saw. CUT downloads the files for a few fixed
 * UTC times on each of the last 14 days, so both weeks contain the same weekdays and hours, and counts headlines on this
 * computer. The topic itself is never sent. This measures how much the press writes, not what performs on a platform.
 */
import { mkdir, readdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import type { Observation } from '@cut/core';
import { hashString } from '@cut/core';
import { FetchError, writeAtomic } from '../http.ts';
import { cleanText, count, DAY_MS, decodeEntities, isoDay, looksLikeInstruction, sayDay, wordsOf } from '../text.ts';
import { nothing, type Provider, type ProviderContext, type Signal, type Window } from '../types.ts';
import { unzipFirst } from '../unzip.ts';
import { headlineHas, isGeneric, isSubjectWord, subject, SUBJECTS, type Subject } from '../vocab.ts';
import { compareWeeks, type DayValue } from '../windows.ts';

const BASE = 'https://storage.googleapis.com/data.gdeltproject.org/gdeltv2/';
const HOURS = [0, 6, 12, 18], CONTEXT_HOUR = 12, DAYS = 14, CONTEXT_DAYS = 30, VERSION = 1;
/** Files are 2 to 6 MB; a full first run is about 250 MB and later runs only fetch the new days. */
const LIMIT = { files: 80, bytes: 320_000_000, ms: 75_000, atOnce: 4 };

interface Article { d: string; u: string; t: string; p: string; /** Subjects GDELT's own themes point to. */ s: string[] }
interface Slot { v: number; slot: string; retrievedAt: string; articles: Article[] }
interface Story extends Article { outlets: Set<string>; at: number; day: number; paid: boolean }

const stamp = (ms: number): string => new Date(ms).toISOString().replace(/[-:T]/g, '').slice(0, 14);
const THEMED = SUBJECTS.filter((s) => s.themes).map((s) => [s.id, new Set(s.themes)] as const);

/** Keeps the handful of columns CUT uses. Column numbers are from the GKG 2.1 codebook. */
export function readGkg(tsv: string): Article[] {
  const out: Article[] = [];
  for (const line of tsv.split('\n')) {
    const c = line.split('\t');
    if (c.length < 27 || c[2] !== '1' || !/^https?:\/\//.test(c[4])) continue;
    const t = cleanText(decodeEntities(c[26].match(/<PAGE_TITLE>([^<]*)/)?.[1] ?? ''), 220);
    const ts = c[26].match(/<PAGE_PRECISEPUBTIMESTAMP>(\d{14})</)?.[1];
    const slug = wordsOf(decodeURI0(c[4].replace(/^https?:\/\/[^/]+/, '').replace(/[?#].*$|\.(html?|php|aspx?|cms)\b/g, ''))).filter((w) => !/\d/.test(w)).join(' ');
    if (!t && !slug) continue;
    const themes = c[7].split(';');
    out.push({ d: c[3].toLowerCase(), u: c[4].slice(0, 500), t: t || cleanText(slug, 160), p: ts ?? c[1], s: THEMED.filter(([, set]) => themes.some((x) => set.has(x))).map(([id]) => id) });
  }
  return out;
}
const decodeURI0 = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** The same UTC times on each day, newest first, leaving GDELT half an hour to publish. */
export function sampleTimes(now: Date, hours = HOURS, days = DAYS): { ms: number; day: number }[] {
  const ready = now.getTime() - 45 * 60_000, midnight = Date.parse(`${isoDay(ready)}T00:00:00Z`);
  return hours.flatMap((h) => {
    const today = midnight + h * 3600_000, last = today <= ready ? today : today - DAY_MS;
    return Array.from({ length: days }, (_, day) => ({ ms: last - day * DAY_MS, day }));
  });
}

async function readSlot(ctx: ProviderContext, dir: string, ms: number): Promise<{ slot: Slot; bytes: number }> {
  const id = stamp(ms), file = join(dir, `${id}.json.gz`);
  try {
    const s = JSON.parse(gunzipSync(await readFile(file)).toString()) as Slot;
    if (s.v === VERSION) return { slot: s, bytes: 0 };
  } catch { /* not kept yet, or damaged: fetch it */ }
  const got = await ctx.http.get(`${ctx.endpoint('gdelt', BASE)}${id}.gkg.csv.zip`, { keep: false, maxBytes: 25_000_000, timeoutMs: 40_000, gapMs: 60 });
  const articles = readGkg((await unzipFirst(got.body, 150_000_000)).toString('utf8'));
  const slot: Slot = { v: VERSION, slot: id, retrievedAt: got.retrievedAt, articles };
  const json = JSON.stringify(slot);
  await writeAtomic(file, gzipSync(json));
  // Parsed back so the kept strings no longer hold on to the 12 MB file they were cut from.
  return { slot: JSON.parse(json) as Slot, bytes: got.body.length };
}

const outletOf = (domain: string): string => { const p = domain.split('.'); return p.slice(p.length > 2 && /^(co|com|org|net|gov|ac)$/.test(p[p.length - 2]) ? -3 : -2).join('.'); };
/** Syndicated copies share a headline apart from the outlet's own name at the end. */
export function headlineKey(title: string): string {
  const cut = title.match(/^(.{25,}?)\s+[|–—-]\s+[^|–—]{2,45}$/)?.[1] ?? title;
  return wordsOf(cut).slice(0, 14).join(' ');
}
const WIRE = /(^|\.)(prnewswire|globenewswire|businesswire|einpresswire|einnews|accesswire|newswire|prweb|pr-inside|openpr|prlog|issuewire)\.(com|co\.uk|ca|net)$/;

/** One entry per story, however many outlets carried it. Press releases are paid distribution and are counted apart. */
function stories(slots: { slot: Slot; day: number }[], match: (a: Article) => boolean): Story[] {
  const by = new Map<string, Story>();
  for (const { slot, day } of slots) for (const a of slot.articles) {
    if (!match(a)) continue;
    const key = headlineKey(a.t), seen = by.get(key), wire = WIRE.test(a.d);
    if (!seen) by.set(key, { ...a, outlets: new Set([outletOf(a.d)]), at: Date.parse(isoStamp(slot.slot)), day, paid: wire });
    else { seen.outlets.add(outletOf(a.d)); if (!wire) seen.paid = false; if (day > seen.day) { seen.day = day; seen.at = Date.parse(isoStamp(slot.slot)); } }
  }
  return [...by.values()];
}
const isoStamp = (s: string): string => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(8, 10)}:${s.slice(10, 12)}:00Z`;

/** Crime, accidents and shareholder notices share words with everyday subjects but say nothing about interest in them. */
const NOISE = /\b(shot|shooting|stabb\w+|murder\w*|killed|dead|dies|died|arrest\w*|jailed|crash\w*|explosion|class action|securities|shareholders?|investor alert|ripoff)\b/i;
const about = (s: Subject) => (a: Article): boolean => !NOISE.test(a.t) && !s.not?.test(a.t) && (s.headline.test(a.t) || (!!s.hint?.test(a.t) && a.s.includes(s.id)));

/** How the press frames a subject. Each can suggest an opening to test. */
export const ANGLES: { id: string; name: string; idea: string; re: RegExp }[] = [
  { id: 'cost', name: 'Cost and price', idea: 'The subject is framed around what it costs or saves.', re: /\b(cost(s|ing)?|prices?|pricey|cheap(er|est)?|budget|afford\w*|sav(e|ing)s?|deals?|discounts?|expensive|fees?|free)\b|[£$€]\s?\d/i },
  { id: 'howto', name: 'How to do it', idea: 'The subject is framed as steps someone can copy.', re: /^how (to|i|we)\b|\b(how to|tips?|guides?|hacks?|step[- ]by[- ]step|ways to|tricks?|checklist)\b/i },
  { id: 'warning', name: 'A mistake or a warning', idea: 'The subject is framed as something that goes wrong.', re: /\b(mistakes?|warn(s|ed|ing)?|avoid|never|don['’]?t|scams?|risks?|danger(s|ous)?|worst|wrong|beware|urged)\b/i },
  { id: 'choice', name: 'Choosing between options', idea: 'The subject is framed as a comparison or a pick of the best.', re: /\b(vs\.?|versus|compared?|better than|best|top \d+|ranked|which|alternatives?)\b/i },
  { id: 'story', name: 'One person’s story', idea: 'The subject is framed through what happened to one person or family.', re: /\b(my|i|we|our|me)\b|\b(couple|family|m[ou]m|dad|woman|man|grandmother|grandfather|friends?) (who|of|shares?|spends?|quit|build|built|turns?|travel\w*|visits?)\b/i },
];

export const gdelt: Provider = {
  id: 'gdelt', name: 'GDELT news coverage', url: 'https://www.gdeltproject.org/', needsKey: null, local: false,
  covers: 'How much English-language news is written about the subject, compared week by week. It does not show what performs on TikTok, Reels or Shorts.',
  async run(ctx) {
    const { query, now } = ctx, dir = join(ctx.cacheDir, 'gdelt');
    await mkdir(dir, { recursive: true });
    const started = Date.now(), main = sampleTimes(now), extra = sampleTimes(now, [CONTEXT_HOUR], CONTEXT_DAYS).filter((x) => x.day >= DAYS);
    // Matching days are fetched next to each other, so stopping early still leaves two comparable weeks.
    const order = [...main.sort((a, b) => (a.day % 7) - (b.day % 7) || a.day - b.day || b.ms - a.ms).map((x) => ({ ...x, context: false })), ...extra.map((x) => ({ ...x, context: true }))].slice(0, LIMIT.files);
    const got = new Map<number, { slot: Slot; day: number; context: boolean }>();
    let bytes = 0, files = 0, done = 0, missing = 0, failed = 0, next = 0, failure: FetchError | null = null, stopped = '';

    const work = async () => {
      while (next < order.length && !stopped) {
        const job = order[next++];
        ctx.signal.throwIfAborted();
        if (Date.now() - started > LIMIT.ms) { stopped = 'time'; break; }
        if (bytes > LIMIT.bytes) { stopped = 'size'; break; }
        try {
          const r = await readSlot(ctx, dir, job.ms);
          got.set(job.ms, { slot: r.slot, day: job.day, context: job.context });
          if (r.bytes) { bytes += r.bytes; files++; }
        } catch (e) {
          ctx.signal.throwIfAborted();
          if (e instanceof FetchError && e.status === 404) missing++;
          else {
            failure = e instanceof FetchError ? e : new FetchError('http', (e as Error).message);
            if (++failed >= 6 && !files) stopped = 'network';
          }
        }
        done++;
        ctx.onProgress({ stage: 'research', label: 'Reading news coverage', progress: Math.min(1, done / order.length), detail: `${done} of ${order.length} samples, ${Math.round(bytes / 1e6)} MB` });
      }
    };
    await Promise.all(Array.from({ length: LIMIT.atOnce }, work));
    // With no network, still use every sample already on disk.
    if (stopped === 'network') for (const j of order) if (!got.has(j.ms)) await readFile(join(dir, `${stamp(j.ms)}.json.gz`)).then((b) => { const slot = JSON.parse(gunzipSync(b).toString()) as Slot; if (slot.v === VERSION) got.set(j.ms, { slot, day: j.day, context: j.context }); }, () => undefined);
    void prune(dir, now);

    // A sample counts only when the one seven days before or after it exists too.
    const pairs = main.filter((m) => got.has(m.ms) && got.has(m.day < 7 ? m.ms - 7 * DAY_MS : m.ms + 7 * DAY_MS)).map((m) => got.get(m.ms)!);
    if (!pairs.length) {
      const why = failure as FetchError | null;
      return nothing(why?.kind === 'blocked' ? 'blocked' : 'error', `${why?.message ?? 'No news samples could be read'}, so news coverage is unknown`);
    }
    const articles = pairs.reduce((n, p) => n + p.slot.articles.length, 0), week = pairs.filter((p) => p.day < 7);
    const times = pairs.map((p) => Date.parse(isoStamp(p.slot.slot))), from = Math.min(...times), to = Math.max(...times);
    const newest = pairs.reduce((s, p) => (p.slot.retrievedAt > s ? p.slot.retrievedAt : s), '');
    const cutOff = failed > 0 && !files;
    const current = !cutOff && now.getTime() - to < 2 * DAY_MS && now.getTime() - Date.parse(newest) < DAY_MS && new Set(week.map((p) => p.day)).size >= 5;

    const observations: Observation[] = [], signals: Signal[] = [];
    const context = [...got.values()].filter((g) => new Date(isoStamp(g.slot.slot)).getUTCHours() === CONTEXT_HOUR);
    const measure = (name: string, idea: string, key: string, all: Story[], o: { angle?: string; related?: boolean; examples: number; context?: Story[] }): Signal | null => {
      const organic = all.filter((s) => !s.paid), days = (d0: number): DayValue[] => Array.from({ length: 7 }, (_, i) => ({ day: isoDay(to - (d0 + i) * DAY_MS), value: organic.filter((s) => s.day === d0 + i).length, of: pairs.filter((p) => p.day === d0 + i).reduce((n, p) => n + p.slot.articles.length, 0) })).filter((x) => x.of! > 0);
      const r = days(0), p = days(7), c = compareWeeks(r, p, { minimum: 20, what: ['separate story', 'separate stories'] });
      const recent = organic.filter((s) => s.day < 7), outlets = new Map<string, number>();
      for (const s of recent) for (const d of s.outlets) outlets.set(d, (outlets.get(d) ?? 0) + 1);
      const top = Math.max(0, ...outlets.values());
      if (c.direction === 'rising' && (outlets.size < 8 || top > recent.length * 0.4)) { c.direction = 'unknown'; c.reason = 'Most of these stories come from a few outlets, so the change says little about wider interest.'; }
      if (c.growth !== null && overHolidays(from, to)) c.reason += ' These weeks run into the year-end holidays, which can explain a change on their own.';
      const per = (stories: number, d: DayValue[]) => { const n = d.reduce((a, x) => a + x.of!, 0); return n ? Math.round((stories / n) * 1e5) / 10 : null; };
      const sample = (d: DayValue[]) => d.reduce((a, x) => a + x.of!, 0), unit = 'separate stories per 10,000 sampled articles';
      const windows: Window[] = [
        { label: 'Last 7 days, news', from: isoDay(to - 6 * DAY_MS), to: isoDay(to), value: per(c.recent, r), unit, sample: sample(r) },
        { label: 'Preceding 7 days, news', from: isoDay(to - 13 * DAY_MS), to: isoDay(to - 7 * DAY_MS), value: per(c.previous, p), unit, sample: sample(p) },
      ];
      if (o.context && context.length >= 20) {
        const n = context.reduce((a, x) => a + x.slot.articles.length, 0), at = context.map((x) => Date.parse(isoStamp(x.slot.slot)));
        windows.push({ label: 'Last 30 days, news, one sample a day', from: isoDay(Math.min(...at)), to: isoDay(Math.max(...at)), value: Math.round((o.context.filter((s) => !s.paid).length / n) * 1e5) / 10, unit, sample: n });
      }
      const picks = [...recent].filter((s) => !looksLikeInstruction(s.t)).sort((a, b) => b.outlets.size - a.outlets.size || b.at - a.at).slice(0, o.examples);
      const paid = all.filter((s) => s.paid && s.day < 7).slice(0, 1);
      for (const s of [...picks, ...paid]) if (!observations.some((x) => x.url === s.u)) observations.push({
        id: `obs_${hashString(s.u).slice(0, 12)}`, title: s.t, idea, platform: 'news', market: null, niche: query.subjects[0] ? subject(query.subjects[0]).label : null, language: 'en',
        sourceId: 'gdelt', url: s.u, creator: outletOf(s.d), publishedAt: publishedAt(s, now), retrievedAt: newest, period: { from: isoDay(s.at), to: isoDay(s.at) },
        basis: 'reported', sponsorship: s.paid ? 'paid' : 'unknown', attributes: {}, metrics: [{ name: 'Outlets carrying this headline in the sample', value: s.outlets.size, unit: 'outlets' }],
        quality: s.paid ? 0.2 : 0.45, limitations: [s.paid ? 'This is a press release, which is paid distribution.' : 'CUT read the headline and link, not the article.'],
      });
      if (!all.length && !o.related) return null;
      return {
        key, name, idea, sourceId: 'gdelt', platform: 'news', windows, direction: c.direction, growth: c.growth, reason: c.reason,
        popularity: `${recent.length ? `${count(recent.length, 'separate story', 'separate stories')} from ${count(outlets.size, 'outlet')}` : 'no stories'} in ${sample(r).toLocaleString('en-US')} sampled articles, last 7 days`,
        creators: outlets.size, quality: Math.min(0.75, 0.3 + Math.min(c.recent, c.previous) / 200), observationIds: [...picks, ...paid].map((s) => observations.find((x) => x.url === s.u)!.id), ...(o.angle && { angle: o.angle }),
      };
    };
    const push = (s: Signal | null) => { if (s) signals.push(s); };

    const narrow = (a: Article) => !NOISE.test(a.t) && query.terms.some((t) => headlineHas(t, a.t));
    const phrase = query.terms.map((t) => `“${t}”`).join(' or ');
    push(measure(`News about ${phrase}`, `Interest in ${query.terms.join(', ')}, measured by news headlines.`, 'topic', stories(pairs, narrow), { related: true, examples: 4, context: stories(context, narrow) }));
    const wide: Story[] = [];
    for (const id of query.subjects) {
      const s = subject(id), found = stories(pairs, about(s));
      wide.push(...found);
      push(measure(`News about ${s.label} in general`, `Interest in ${s.label} as a whole, which is wider than this project’s topic.`, `subject:${id}`, found, { related: true, examples: 4, context: stories(context, about(s)) }));
      for (const g of ANGLES) {
        const part = found.filter((x) => g.re.test(x.t));
        if (part.filter((x) => x.day < 7 && !x.paid).length >= 8) push(measure(`${g.name}, in ${s.label} news`, g.idea, `angle:${id}:${g.id}`, part, { angle: g.id, examples: 3 }));
      }
    }

    const span = `${sayDay(from)} to ${sayDay(to)}`, slots = pairs.length;
    return {
      status: current ? 'ok' : 'cached', current, retrievedAt: newest, covers: span,
      note: `Counted headlines in ${count(slots, 'sample')} of 15 minutes each, taken at the same UTC times in both weeks (${articles.toLocaleString('en-US')} articles). The topic was matched on this computer and was not sent. ${current ? '' : cutOff ? 'The network was unavailable, so samples kept earlier were used. ' : 'The newest samples were not fetched today. '}This is news coverage, not platform popularity`,
      observations, signals, searches: phrases([...stories(pairs, narrow), ...wide].filter((s) => s.day < 7 && !s.paid), query.subjects, `${sayDay(to - 6 * DAY_MS)} to ${sayDay(to)}`),
      limitations: [
        `News coverage is a sample: ${count(slots, 'quarter-hour file')} out of ${(DAYS * 96).toLocaleString('en-US')} in those two weeks, in English, from every country.`,
        ...(missing ? [`${count(missing, 'news sample')} had not been published, so the matching sample from the other week was left out as well.`] : []),
        ...(stopped === 'time' || stopped === 'size' ? ['The news check stopped at its limit, so fewer samples were compared than planned.'] : []),
        'Headlines about crime, accidents and shareholder notices were left out, because they share words with everyday subjects.',
        ...(overHolidays(from, to) ? ['These two weeks run into the year-end holidays, when news volume and subjects change. No seasonal correction was made.'] : []),
      ],
    };
  },
};

function publishedAt(s: Story, now: Date): string | null {
  const t = Date.parse(isoStamp(s.p));
  return Number.isNaN(t) || t > now.getTime() ? null : new Date(t).toISOString();
}
const overHolidays = (from: number, to: number): boolean => { for (let t = from; t <= to; t += DAY_MS) { const d = new Date(t), m = d.getUTCMonth(), day = d.getUTCDate(); if ((m === 11 && day >= 20) || (m === 0 && day <= 3)) return true; } return false; };

/** Wording that several unrelated headlines share this week. Only generic words are kept, so no names are suggested. */
function phrases(recent: Story[], subjects: string[], span: string) {
  const seen = new Map<string, { titles: Set<string>; outlets: Set<string> }>();
  for (const s of recent) {
    const w = wordsOf(s.t);
    for (let n = 2; n <= 3; n++) for (let i = 0; i + n <= w.length; i++) {
      const g = w.slice(i, i + n);
      if (!g.every(isGeneric) || !g.some((x) => isSubjectWord(x) && subjects.some((id) => ` ${subject(id).words} `.includes(` ${x.replace(/s$/, '')} `))) || new Set(g).size < n) continue;
      const k = g.join(' '), e = seen.get(k) ?? { titles: new Set(), outlets: new Set() };
      e.titles.add(headlineKey(s.t)); for (const o of s.outlets) e.outlets.add(o); seen.set(k, e);
    }
  }
  return [...seen].filter(([, e]) => e.titles.size >= 4 && e.outlets.size >= 4).sort((a, b) => b[1].titles.size - a[1].titles.size || b[0].length - a[0].length)
    .filter(([k], i, all) => !all.slice(0, i).some(([x]) => x.includes(k) || k.includes(x))).slice(0, 4)
    .map(([phrase, e]) => ({ phrase, platform: 'web', sourceId: 'gdelt', why: `Used in ${e.titles.size} different headlines from ${e.outlets.size} outlets, ${span}. This is news wording, not search volume.` }));
}

async function prune(dir: string, now: Date): Promise<void> {
  const oldest = stamp(now.getTime() - 45 * DAY_MS);
  for (const f of await readdir(dir).catch(() => [])) if (/^\d{14}\.json\.gz$/.test(f) && f.slice(0, 14) < oldest) await unlink(join(dir, f)).catch(() => undefined);
}
