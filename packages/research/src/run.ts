import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { newId, Platform, ResearchSnapshot, type Observation, type Progress, type Project } from '@cut/core';
import { decide, dedupe, formatTrends, isFormatTrend, signalTrends } from './analyze.ts';
import { EVERGREEN } from './evergreen.ts';
import { CHECKED, EXAMPLES, EXAMPLES_SOURCE } from './examples.ts';
import { factsOf, type Facts } from './formats.ts';
import { createHttp, FetchError } from './http.ts';
import { gdelt } from './providers/gdelt.ts';
import { MANUAL, manualSources } from './providers/manual.ts';
import { pages } from './providers/pages.ts';
import { googlenews, hackernews, wikimedia } from './providers/public.ts';
import { youtube } from './providers/youtube.ts';
import { buildQuery } from './query.ts';
import { loadSnapshot } from './snapshot.ts';
import { count, DAY_MS, listOf, sayDay } from './text.ts';
import { nothing, type Provider, type ProviderInfo, type ProviderResult, type Source } from './types.ts';

const RUNNERS: Provider[] = [gdelt, pages, wikimedia, googlenews, hackernews, youtube];
/** Every source CUT knows, for the settings and research screens. All of them are outside this computer. */
export const PROVIDERS: ProviderInfo[] = [...RUNNERS.map(({ run: _, ...info }) => info), ...MANUAL];

export interface RunOptions {
  project: Project; projectDir: string; signal: AbortSignal; onProgress?: Progress;
  /** Defaults to the brief's platforms. */
  platforms?: Platform[];
  /** Downloaded samples are the same for every project, so this is best shared. Defaults to CUT_HOME/cache/research. */
  cacheDir?: string;
  /** Provider ids, or implementations. */
  providers?: (string | Provider)[];
  now?: Date;
  /** Extra public report pages to read. */
  pages?: string[];
  /** Tests: other addresses per provider, and permission to use a local server. */
  endpoints?: Record<string, string>; allowPrivateHosts?: boolean; env?: Record<string, string | undefined>;
}
const PROVIDER_MS = 100_000;

export function defaultCacheDir(projectDir: string): string {
  const parent = dirname(projectDir), home = process.env.CUT_HOME ?? (basename(parent) === 'projects' ? dirname(parent) : join(homedir(), 'CUT'));
  return join(home, 'cache', 'research');
}

/**
 * Checks what is moving and returns a snapshot. The caller saves it. Never throws because a source failed;
 * throws only when cancelled, or when the project is frozen and its snapshot is gone.
 */
export async function runResearch(o: RunOptions): Promise<ResearchSnapshot> {
  const now = o.now ?? new Date(), { project } = o, previous = await loadSnapshot(o.projectDir).catch(() => null);
  if (project.research?.frozen || previous?.frozen) {
    if (previous) return previous;
    throw new Error('The research for this project is frozen, but research.json is missing or damaged. Unfreeze it to run a new check.');
  }
  o.signal.throwIfAborted();
  const query = buildQuery(project), platforms = o.platforms ?? project.brief.platforms, facts = factsOf(project);
  query.platforms = platforms;
  const kept = keepImports(previous);
  const base = { id: newId('res'), now, query, platforms, facts, project, imports: kept };
  if (!query.allowed) return assemble({ ...base, results: [], examples: false });

  const http = createHttp({ cacheDir: o.cacheDir ?? defaultCacheDir(o.projectDir), now, signal: o.signal, allowPrivate: o.allowPrivateHosts });
  const chosen = (o.providers ?? RUNNERS).map((p) => (typeof p === 'string' ? RUNNERS.find((r) => r.id === p) : p)).filter((p): p is Provider => !!p);
  let done = 0; const progress = o.onProgress ?? (() => undefined);
  progress({ stage: 'research', label: 'Checking public sources', progress: 0, detail: `Sending only ${query.terms.map((t) => `“${t}”`).join(', ')}` });
  const results = await Promise.all(chosen.map(async (p): Promise<[Provider, ProviderResult]> => {
    // Each source has its own time limit, so a slow one cannot hold up the edit.
    const limit = AbortSignal.timeout(PROVIDER_MS), signal = AbortSignal.any([o.signal, limit]);
    try {
      const r = await p.run({ query, http, now, cacheDir: o.cacheDir ?? defaultCacheDir(o.projectDir), signal, onProgress: progress, env: o.env ?? process.env, endpoint: (id, d) => o.endpoints?.[id] ?? d, pages: o.pages ?? [] });
      return [p, r];
    } catch (e) {
      o.signal.throwIfAborted();
      const why = limit.aborted ? 'It took too long and was stopped' : e instanceof FetchError ? e.message : 'Its answer could not be read';
      return [p, nothing(e instanceof FetchError && e.kind === 'blocked' ? 'blocked' : 'error', `${why.replace(/\.$/, '')}. Nothing from it was used`)];
    } finally { progress({ stage: 'research', label: 'Checking public sources', progress: ++done / chosen.length, detail: `${p.name} done` }); }
  }));
  o.signal.throwIfAborted();
  return assemble({ ...base, results, examples: true });
}

export interface Imports { observations: Observation[]; sources: Source[]; trends: ResearchSnapshot['trends'] }
export const isImport = (id: string): boolean => id.startsWith('import-');
/** What the user added by hand survives every refresh. */
export function keepImports(s: ResearchSnapshot | null): Imports { return s ? { observations: s.observations.filter((x) => isImport(x.sourceId)), sources: s.sources.filter((x) => isImport(x.id)), trends: s.trends.filter((t) => t.id.startsWith('trend_import')) } : { observations: [], sources: [], trends: [] }; }

interface Assembly { id: string; now: Date; query: ReturnType<typeof buildQuery>; platforms: Platform[]; facts: Facts; project: Project; imports: Imports; results: [Provider, ProviderResult][]; examples: boolean }
function assemble(a: Assembly): ResearchSnapshot {
  const { now, query, results, imports } = a, limitations: string[] = [];
  // A report that was read in this run replaces the dated example taken from it.
  const read = new Set(results.flatMap(([p, r]) => (p.id === 'pages' && r.status === 'ok' ? r.observations.map((x) => x.url) : [])));
  const examples = a.examples ? EXAMPLES.filter((e) => a.platforms.includes(e.platform as Platform) && !read.has(e.url)) : [];
  const { observations, merged } = dedupe([...results.flatMap(([, r]) => r.observations), ...examples, ...imports.observations]);
  const measured = signalTrends(results.flatMap(([, r]) => r.signals), a.facts);
  const trends = decide([...formatTrends(observations, a.facts, now), ...measured.trends, ...imports.trends], observations, a.platforms, a.facts, now);

  const live = results.some(([, r]) => r.current), old = examples.length > 0 || results.some(([, r]) => !r.current && r.observations.length > 0), added = imports.observations.length > 0;
  const mode: ResearchSnapshot['mode'] = live ? (old || added ? 'mixed' : 'live') : old ? 'cached' : added ? 'manual' : 'evergreen';

  if (query.reason) limitations.push(query.reason);
  if (mode === 'evergreen') limitations.push('No trend data is behind these cuts. They follow lasting storytelling principles.');
  if (mode === 'cached') limitations.push('Nothing current could be read, so this rests on older, dated material.');
  if (query.allowed) {
    for (const p of a.platforms) if (!results.some(([, r]) => r.current && r.observations.some((x) => x.platform === p))) limitations.push(`Nothing current was read about ${NAME[p]} itself${examples.some((e) => e.platform === p) ? '. Dated reports were used and are marked as such.' : '.'}`);
    limitations.push(`Sources that take a search received only the topic words${query.region ? ' and, where they support it, the country' : ''}. The audience and the platforms were used on this computer.`);
    if (query.withheld.length) limitations.push(`${count(query.withheld.length, 'part')} of the brief ${query.withheld.length === 1 ? 'was' : 'were'} not sent, because ${query.withheld.length === 1 ? 'it' : 'they'} could identify the project.`);
    const age = Math.floor((now.getTime() - Date.parse(CHECKED)) / DAY_MS);
    if (examples.length && age > 14) limitations.push(`The dated examples are ${count(age, 'day')} old.`);
  }
  if (merged) limitations.push(`${count(merged, 'copy', 'copies')} of the same item ${merged === 1 ? 'was' : 'were'} merged.`);
  limitations.push(...measured.conflicts, ...results.flatMap(([, r]) => r.limitations));
  if (trends.length) limitations.push('None of this predicts views. Each choice is an experiment to compare with your own results.');

  const sources: Source[] = [...results.map(([p, r]): Source => ({ id: p.id, name: p.name, url: p.url, status: r.status, note: r.note, retrievedAt: r.retrievedAt, covers: r.covers })), ...(examples.length ? [EXAMPLES_SOURCE] : []), ...(query.allowed ? manualSources(a.platforms) : []), ...imports.sources];
  return ResearchSnapshot.parse({
    id: a.id, version: 1, retrievedAt: now.toISOString(), mode, frozen: false, query: { terms: query.terms, audience: query.audience, market: query.market, platforms: a.platforms },
    sources, observations, trends, searches: results.flatMap(([, r]) => r.searches), evergreen: EVERGREEN, why: reasons(trends, observations, a.facts), limitations,
  });
}
const NAME: Record<Platform, string> = { tiktok: 'TikTok', reels: 'Instagram Reels', shorts: 'YouTube Shorts' };

/** What the panel lists under "What changed in the edit": the applied trends, and always one evergreen comparison. */
export function reasons(trends: ResearchSnapshot['trends'], observations: Observation[], facts: Facts | null): ResearchSnapshot['why'] {
  const say = (t: ResearchSnapshot['trends'][number]) => {
    const seen = observations.filter((o) => t.observationIds.includes(o.id)), dates = seen.map((o) => o.publishedAt).filter((d): d is string => !!d).sort();
    return `${listOf([...new Set(seen.map((o) => sourceName(o)))].slice(0, 3))} described it${dates.length ? ` on ${sayDay(dates[dates.length - 1])}` : ', without a date'}${seen.length && seen.every((o) => o.sourceId === 'examples') ? ', according to a list that came with CUT' : ''}. ${t.fitWhy}`;
  };
  const eg = EVERGREEN.find((e) => e.id === (facts?.reaction ? 'eg-emotion' : facts?.situation ? 'eg-recognition' : facts?.action ? 'eg-useful' : 'eg-clarity'))!;
  return [
    ...trends.filter((t) => t.decision === 'applied' && isFormatTrend(t)).map((t) => ({ choice: t.choice, because: say(t), trendId: t.id })),
    { choice: 'Keep one cut free of trends, as the comparison.', because: `${eg.principle} ${eg.basis}`, evergreenId: eg.id },
  ];
}
const sourceName = (o: Observation): string => { if (isImport(o.sourceId)) return 'Your own reference'; try { const h = new URL(o.url!).hostname.replace(/^www\./, ''); return ({ 'later.com': 'Later', 'xyla.ai': 'Xyla', 'lightreel.ai': 'Lightreel', 'youtube.com': 'YouTube' } as Record<string, string>)[h] ?? h; } catch { return 'A source without a link'; } };
