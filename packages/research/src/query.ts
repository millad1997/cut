/**
 * Decides what may leave this computer. Only the brief's topic, audience and market are read as candidates, and only
 * ordinary words from `vocab.ts` survive. Everything else in the project is used solely to decide what to hold back.
 */
import type { Platform, Project } from '@cut/core';
import { stem, visible, wordsOf } from './text.ts';
import { isAudienceWord, isFiller, isGeneric, isSubjectWord, subject, subjectsOf } from './vocab.ts';

export interface BuiltQuery {
  /** False means no request may be made at all. */
  allowed: boolean; reason: string | null;
  /** Exactly the phrases public sources receive. */
  terms: string[];
  /** Used on this computer to judge fit. No source receives it. */
  audience: string;
  market: string; region: string | null; platforms: Platform[];
  /** Fixed subject groups, for matching downloaded headlines locally. */
  subjects: string[];
  /** For the screen only. Never written to research.json, because it repeats private words. */
  withheld: { text: string; reason: string }[];
}

/** Research is off for confidential projects and whenever the project's `settings.research` says off. */
export function researchOff(p: Project): string | null {
  if (p.brief.confidential) return 'This project is confidential, so nothing was looked up.';
  const s = p.settings.research;
  if (s === 'off' || s === false || (typeof s === 'object' && s !== null && (s as { enabled?: unknown }).enabled === false)) return 'Research is off for this project, so nothing was looked up.';
  return null;
}

const STOP = new Set('a an the of for to in on with and or at by from is are how what why when who your my our their you we i it its that this as be do does not no into about over under up out via per vs than then so if but us them they he she his her'.split(' '));
const letters = (s: string): string => wordsOf(s).join('').replace(/[^\p{L}]/gu, '');

interface Private { words: Set<string>; phrases: string[][]; joined: Set<string>; prose: string }

/** Everything in the project that identifies it. */
function privateParts(p: Project, assumed: boolean): Private {
  const words = new Set<string>(), phrases: string[][] = [], joined = new Set<string>();
  const camel = (s: string) => s.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2');
  /** Short names hide completely. Longer ones are usually descriptions, so their generic single words may stay. */
  const name = (raw: string, every = false) => {
    for (const part of raw.split(/\s[|–—:·-]\s|[|–—:·]/)) {
      const w = wordsOf(camel(part)).filter((x) => !STOP.has(x));
      if (!w.length) continue;
      for (const x of w) if (every || w.length <= 2 || !isGeneric(x)) words.add(stem(x));
      if (w.length > 1) phrases.push(w.map(stem));
      const j = letters(part); if (j.length > 3) joined.add(j);
    }
  };
  const host = (url: string) => {
    let h = url; try { h = new URL(url).hostname; } catch { h = url.replace(/^\w+:\/\//, '').split(/[/:?#]/)[0]; }
    for (const label of h.split('.').slice(0, -1)) if (label !== 'www') { name(label.replace(/[-_]/g, ' '), true); const j = letters(label); if (j.length > 3) joined.add(j); }
  };
  for (const s of p.sites) { name(s.productName); host(s.url); for (const g of s.pages) host(g.url); }
  for (const c of Object.values(p.captures)) { host(c.url); host(c.finalUrl); }
  if (p.brand.name) name(p.brand.name);
  for (const t of Object.values(p.transcripts)) for (const s of Object.values(t.speakers)) if (!/^speaker\s*\w{0,2}$/i.test(s.label)) name(s.label, true);
  for (const e of [...p.brief.exclude, ...p.brand.avoid]) name(e, true);
  // A person who typed the topic may have named the project after it. A topic CUT inferred may echo a file or project name.
  if (assumed) for (const n of [p.name, ...Object.values(p.assets).flatMap((a) => [a.name, a.file.path.split(/[\\/]/).pop() ?? ''])]) {
    const w = wordsOf(camel(n.replace(/\.\w{2,5}$/, '')).replace(/[_-]/g, ' ')).filter((x) => !STOP.has(x));
    if (w.length > 1) { phrases.push(w.map(stem)); joined.add(w.join('')); } else if (w[0] && !isSubjectWord(w[0])) words.add(stem(w[0]));
  }
  const prose = [
    ...p.sites.flatMap((s) => [s.title, s.description, s.promise, s.problem, s.audience, ...s.claims.map((c) => c.text), ...s.pages.map((g) => g.title)]),
    ...Object.values(p.captures).flatMap((c) => [c.pageTitle, ...c.anchors.flatMap((a) => [a.label, ...a.text.map((t) => t.text)])]),
    ...Object.values(p.evidence).flatMap((e) => [e.claim, e.source.quote ?? '']),
    ...Object.values(p.transcripts).flatMap((t) => (t.sentences.length ? t.sentences.map((s) => s.text) : [t.words.map((w) => w.text).join(' ')])),
  ].map((s) => ` ${wordsOf(s).join(' ')} `).join('|');
  return { words, phrases, joined, prose };
}

/** Splits text into runs of allowed words. Anything unknown, private, quoted or numeric ends a run. */
function safeRuns(raw: string, priv: Private, held: BuiltQuery['withheld']): string[][] {
  const hold = (text: string, reason: string) => { if (text.trim()) held.push({ text: text.trim().slice(0, 80), reason }); };
  let s = visible(raw.normalize('NFKC'));
  s = s.replace(/[“"«][^”"»]{0,400}[”"»]|(^|\s)[‘'][^’']{0,400}[’'](?=\s|$|[.,;!?])/g, (q) => { hold(q, 'quoted text'); return ' | '; });
  s = s.replace(/\S+/g, (w) => {
    const bare = w.replace(/[.,;:!?)\]]+$/, '');
    if (/:\/\/|^www\.|@|#|\\|_/.test(bare) || /[^\s.]\.[^\s.]/.test(bare) || (/\//.test(bare) && !/^[a-z]+\/[a-z]+$/i.test(bare))) { hold(bare, 'an address, handle or file name'); return ' | '; }
    if (/\p{N}/u.test(bare)) { hold(bare, 'a number'); return ' | '; }
    return w.replace(/[’']s\b/g, '');
  });
  const tokens = s.match(/\p{L}+|[|,;:.!?()\[\]{}–—]/gu) ?? [];
  const long = tokens.filter((t) => /\p{L}{4,}/u.test(t)), titled = long.length > 0 && long.filter((t) => /^\p{Lu}/u.test(t)).length / long.length > 0.6;
  const runs: string[][] = []; let run: string[] = [], first = true, afterName = false;
  const end = () => { if (run.length) runs.push(run); run = []; };
  for (const t of tokens) {
    if (!/\p{L}/u.test(t)) { end(); first = /[.!?|]/.test(t); afterName = false; continue; }
    const w = t.toLowerCase(), capital = /^\p{Lu}/u.test(t), start = first;
    first = false;
    if (STOP.has(w)) { end(); afterName = false; continue; }
    if (!isGeneric(w)) { hold(t, 'not an ordinary subject word'); end(); afterName = capital; continue; }
    if (capital && !start && (!titled || afterName)) { hold(t, 'looks like a name'); end(); afterName = false; continue; }
    afterName = false;
    if (priv.words.has(stem(w))) { hold(t, 'part of a private name'); end(); continue; }
    run.push(w);
  }
  end();
  return runs;
}

function refusal(phrase: string[], priv: Private): string | null {
  const st = phrase.map(stem), joined = phrase.join('');
  const inside = (a: string[], b: string[]) => a.length <= b.length && b.some((_, i) => a.every((w, k) => b[i + k] === w));
  if (phrase.length > 1 && priv.phrases.some((n) => inside(n, st) || inside(st, n))) return 'matches a private name';
  for (const j of priv.joined) if (j === joined || (phrase.length > 1 && j.includes(joined)) || (j.length >= 6 && joined.includes(j))) return 'matches a private name';
  if (phrase.length > 2 && priv.prose.includes(` ${phrase.join(' ')} `)) return 'repeats the source word for word';
  return null;
}

/** The best part of a run: at most three words, holding as many subject words as possible, later words first. */
function best(run: string[], size: number): string[] | null {
  let top: string[] | null = null, score = 0;
  for (let n = Math.min(size, run.length); n > 0; n--) for (let i = run.length - n; i >= 0; i--) {
    const part = run.slice(i, i + n), subjects = part.filter(isSubjectWord).length, v = subjects ? subjects * 2 + part.reduce((a, w) => a + (isFiller(w) ? -0.1 : 0.5), 0) : 0;
    if (v > score) { score = v; top = part; }
  }
  return top;
}

export function buildQuery(project: Project): BuiltQuery {
  const b = project.brief, withheld: BuiltQuery['withheld'] = [];
  const off = researchOff(project), market = findMarket(b.market);
  const empty: BuiltQuery = { allowed: false, reason: off, terms: [], audience: '', market: 'broad', region: null, platforms: b.platforms, subjects: [], withheld };
  if (off) return empty;
  if (market.unknown) withheld.push({ text: b.market, reason: 'not a country CUT recognises' });

  const priv = privateParts(project, b.assumed.includes('topic') || !b.topic.trim());
  const runs = safeRuns(b.topic, priv, withheld);
  const found: string[][] = [];
  for (const run of runs) for (const size of [3, 2, 1]) {
    const part = best(run, size);
    if (!part) break;
    const why = refusal(part, priv);
    if (!why) { found.push(part); break; }
    withheld.push({ text: part.join(' '), reason: why });
  }
  const many = found.some((f) => f.length > 1);
  const terms = [...new Set(found.filter((f) => !many || f.length > 1).map((f) => f.join(' ')))].slice(0, 3);

  // Subjects come from the words that passed; failing that, from a count over the source, which yields only a fixed label.
  let subjects = ranked(found.length ? terms.flatMap((t) => t.split(' ')) : runs.flat());
  if (!subjects.length) subjects = ranked(wordsOf([b.topic, b.audience, ...project.sites.flatMap((s) => [s.description, s.promise, s.problem]), ...Object.values(project.evidence).slice(0, 80).map((e) => e.claim)].join(' '))).slice(0, 1);
  if (!terms.length && subjects.length) {
    const t = subject(subjects[0]).term, whole = wordsOf(t).join('');
    if (![...priv.joined].some((j) => j === whole || t.split(' ').includes(j))) terms.push(t);
  }
  if (!terms.length) return { ...empty, reason: b.topic.trim() ? 'CUT could not turn the topic into ordinary subject words without risking a private name, so nothing was looked up. Try a plainer topic, such as “group travel”.' : 'There is no topic yet, so there was nothing to look up.' };

  const audience = safeRuns(b.audience, priv, withheld).map((r) => r.filter((w) => !isFiller(w))).filter((r) => r.some((w) => isAudienceWord(w)) && !refusal(r, priv)).map((r) => r.slice(0, 3).join(' ')).slice(0, 2).join(', ');
  return { allowed: true, reason: null, terms, audience, market: market.name, region: market.region, platforms: b.platforms, subjects: subjects.slice(0, 2), withheld };
}

function ranked(words: string[]): string[] {
  const votes = new Map<string, number>();
  for (const w of words) for (const s of subjectsOf(w)) votes.set(s, (votes.get(s) ?? 0) + 1 / subjectsOf(w).length);
  return [...votes].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

const CODES = 'AE AR AT AU BD BE BG BR CA CH CL CN CO CZ DE DK EE EG ES FI FR GB GH GR HK HR HU ID IE IL IN IS IT JP KE KR LK LT LU LV MA MX MY NG NL NO NP NZ PE PH PK PL PT RO RS SA SE SG SI SK TH TR TW TZ UA UG US VN ZA'.split(' ');
const ALIAS: Record<string, string> = { uk: 'GB', 'great britain': 'GB', britain: 'GB', england: 'GB', scotland: 'GB', wales: 'GB', usa: 'US', us: 'US', america: 'US', 'united states of america': 'US', 'south korea': 'KR', turkey: 'TR', czechia: 'CZ', holland: 'NL', uae: 'AE' };
const BROAD = /^(|broad|any|all|everywhere|global|worldwide|world|international|unknown)$/;
let countries: Map<string, string> | undefined;
function findMarket(raw: string): { name: string; region: string | null; unknown: boolean } {
  const names = new Intl.DisplayNames(['en'], { type: 'region' });
  countries ??= new Map([...CODES.map((c) => [names.of(c)!.toLowerCase(), c] as const), ...CODES.map((c) => [c.toLowerCase(), c] as const), ...Object.entries(ALIAS)]);
  const s = raw.trim().toLowerCase().replace(/\./g, '').replace(/^the /, '');
  if (BROAD.test(s)) return { name: 'broad', region: null, unknown: false };
  const code = countries.get(s) ?? s.split(/,|\/| and |&/).map((x) => countries!.get(x.trim())).find(Boolean);
  return code ? { name: names.of(code)!, region: code, unknown: false } : { name: 'broad', region: null, unknown: true };
}
