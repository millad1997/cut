/** What the user brings: links, notes, spreadsheets and screenshots. Kept across refreshes and always labelled as theirs. */
import { hashString, newId, Platform, ResearchSnapshot, type Observation, type Progress, type Project } from '@cut/core';
import { decide, dedupe, formatTrends, isFormatTrend, signalTrends, UNCONFIRMED } from './analyze.ts';
import { importCsv, readNumber } from './csv.ts';
import { EVERGREEN } from './evergreen.ts';
import { factsOf } from './formats.ts';
import { createHttp, FetchError, isPrivateHost } from './http.ts';
import { figuresIn, readPicture } from './ocr.ts';
import { fetchPage, platformIn, readRoundup } from './providers/pages.ts';
import { defaultCacheDir, isImport, reasons } from './run.ts';
import { cleanText, count, findDate, isoDay, looksLikeInstruction } from './text.ts';
import type { Signal, Source } from './types.ts';

type Where = Observation['platform'];
interface Details { platform?: Where; market?: string; creator?: string; publishedAt?: string; sponsorship?: Observation['sponsorship']; attributes?: Observation['attributes'] }
export type ImportInput =
  | ({ kind: 'url'; url: string; /** What the user saw. Its presence makes this an inspected example. */ note?: string } & Details)
  | ({ kind: 'note'; text: string } & Details)
  | ({ kind: 'csv'; text: string } & Details)
  | ({ kind: 'screenshot'; /** A file path or the picture itself. */ image: string | Uint8Array } & Details);
export interface ImportOptions { project?: Project; projectDir?: string; cacheDir?: string; signal?: AbortSignal; onProgress?: Progress; now?: Date; /** False keeps every link closed. Links are never opened for confidential projects. */ open?: boolean; allowPrivateHosts?: boolean }

export class FrozenError extends Error { constructor() { super('This research is frozen. Unfreeze it before adding anything.'); this.name = 'FrozenError'; } }

const emptySnapshot = (now: Date, p?: Project): ResearchSnapshot => ({ id: newId('res'), version: 1, retrievedAt: now.toISOString(), mode: 'evergreen', frozen: false, query: { terms: [], audience: '', market: 'broad', platforms: p?.brief.platforms ?? [] }, sources: [], observations: [], trends: [], searches: [], evergreen: EVERGREEN, why: reasons([], [], p ? factsOf(p) : null), limitations: [] });

export function importResearch(snapshot: ResearchSnapshot | null, input: ImportInput | ImportInput[], o?: ImportOptions): Promise<ResearchSnapshot>;
/** The form the server uses. */
export function importResearch(bundle: { project: Project; projectDir: string; previous: ResearchSnapshot | null; urls?: string[]; notes?: string; csv?: string; screenshots?: (string | Uint8Array)[]; platform?: string; signal?: AbortSignal; onProgress?: Progress; now?: Date; allowPrivateHosts?: boolean }): Promise<ResearchSnapshot>;
export async function importResearch(a: unknown, b?: ImportInput | ImportInput[], c: ImportOptions = {}): Promise<ResearchSnapshot> {
  if (b) return add(a as ResearchSnapshot | null, Array.isArray(b) ? b : [b], c);
  const x = a as { project: Project; projectDir: string; previous: ResearchSnapshot | null; urls?: string[]; notes?: string; csv?: string; screenshots?: (string | Uint8Array)[]; platform?: string } & ImportOptions;
  const platform = x.platform ? { platform: (Platform.safeParse(x.platform).data ?? platformIn(x.platform)) as Where } : {};
  return add(x.previous, [
    ...(x.urls ?? []).map((url) => ({ kind: 'url' as const, url, ...platform })), ...(x.notes?.trim() ? [{ kind: 'note' as const, text: x.notes, ...platform }] : []),
    ...(x.csv?.trim() ? [{ kind: 'csv' as const, text: x.csv, ...platform }] : []), ...(x.screenshots ?? []).map((image) => ({ kind: 'screenshot' as const, image, ...platform })),
  ], x);
}

async function add(snapshot: ResearchSnapshot | null, inputs: ImportInput[], o: ImportOptions): Promise<ResearchSnapshot> {
  if (snapshot?.frozen) throw new FrozenError();
  if (!inputs.length) throw new Error('There was nothing to add.');
  const now = o.now ?? new Date(), base = snapshot ? structuredClone(snapshot) : emptySnapshot(now, o.project);
  const found: Observation[] = [], signals: Signal[] = [], notes: string[] = [], sources = new Map<string, Source>();
  const mayOpen = (o.open ?? true) && !o.project?.brief.confidential;
  const http = createHttp({ cacheDir: o.cacheDir ?? defaultCacheDir(o.projectDir ?? process.cwd()), now, signal: o.signal, allowPrivate: o.allowPrivateHosts });
  const source = (id: string, name: string, note: string) => { const old = sources.get(id); sources.set(id, { id, name, url: null, status: 'manual', retrievedAt: now.toISOString(), covers: null, note: old ? `${old.note}. ${note}` : note }); };
  const make = (i: Details, x: Partial<Observation> & Pick<Observation, 'title' | 'sourceId'>): Observation => ({
    id: `obs_${hashString(`${x.sourceId}|${x.url ?? ''}|${x.title}`).slice(0, 12)}`, idea: x.title, platform: i.platform ?? 'other', market: i.market ?? null, niche: null, language: null, url: null, creator: i.creator ? cleanText(i.creator, 80) : null,
    publishedAt: i.publishedAt ? findDate(i.publishedAt, now)?.iso ?? null : null, retrievedAt: now.toISOString(), period: null, basis: 'reported', sponsorship: i.sponsorship ?? 'unknown', attributes: i.attributes ?? {}, metrics: [], quality: 0.4, limitations: [], ...x,
  });

  for (const [n, i] of inputs.entries()) {
    o.signal?.throwIfAborted();
    o.onProgress?.({ stage: 'import', label: 'Reading your references', progress: n / inputs.length });
    if (i.kind === 'note') {
      const text = cleanText(i.text, 2000);
      if (!text) throw new Error('The note is empty.');
      if (looksLikeInstruction(text)) { notes.push('A note read like an instruction to software, so it was left out. Describe what you saw instead.'); continue; }
      found.push(make({ ...i, platform: i.platform ?? named(platformIn(text)) }, { sourceId: 'import-note', title: cleanText(text, 140), idea: cleanText(text, 300), basis: 'inspected', attributes: { premise: cleanText(text, 600), ...i.attributes }, limitations: ['Your own note. CUT did not check it.'] }));
      source('import-note', 'Your notes', 'Written by you');
    } else if (i.kind === 'csv') {
      const r = importCsv(i.text, { now, platform: i.platform ?? null, market: i.market });
      found.push(...r.observations); signals.push(...r.signals); notes.push(...r.notes);
      source('import-csv', 'Your spreadsheet', r.signals.length ? `Read ${count(r.signals.length, 'daily series', 'daily series')}` : `Read ${count(r.observations.length, 'row')}`);
    } else if (i.kind === 'screenshot') {
      const r = await readPicture(i.image, o.signal), bad = looksLikeInstruction(r.text);
      if (!r.text || bad) { notes.push(bad ? 'A screenshot contained text addressed to software, so it was left out.' : 'No text could be read in a screenshot. Type the figures as a note instead.'); continue; }
      found.push(make(i, { sourceId: 'import-screenshot', id: newId('obs'), title: `Screenshot added on ${isoDay(now)}`, idea: 'Text read from your screenshot, waiting for you to confirm it.', attributes: { ...i.attributes, premise: r.text }, quality: Math.min(0.2, r.confidence * 0.2), limitations: [UNCONFIRMED, `Text recognition was ${Math.round(r.confidence * 100)}% sure of its reading.`] }));
      source('import-screenshot', 'Your screenshots', 'Check the text CUT read, then confirm it');
    } else found.push(...await fromUrl(i));
  }

  async function fromUrl(i: Extract<ImportInput, { kind: 'url' }>): Promise<Observation[]> {
    let u: URL; try { u = new URL(i.url.trim()); } catch { throw new Error(`“${cleanText(i.url, 80)}” is not a web address.`); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only web addresses can be added.');
    u.username = u.password = '';
    const seen = i.note && !looksLikeInstruction(i.note) ? cleanText(i.note, 600) : '', host = u.hostname.replace(/^www\./, ''), where = i.platform ?? named(platformIn(host.replace(/\./g, ' ')));
    const plain = (why: string, title = `${host}${u.pathname === '/' ? '' : cleanText(decodeURI(u.pathname).replace(/[-_/]+/g, ' '), 80)}`, x: Partial<Observation> = {}): Observation[] => [make({ ...i, platform: where }, { sourceId: 'import-url', url: u.href, title: cleanText(title, 160), idea: seen || cleanText(title, 160), basis: seen ? 'inspected' : 'reported', attributes: { ...(seen && { premise: seen }), ...i.attributes }, limitations: [seen ? 'Described by you. CUT did not check it.' : 'CUT has not seen what this link shows.', ...(why ? [why] : [])], ...x })];
    source('import-url', 'Your links', `Added ${host}`);
    if (!mayOpen) return plain('The link was not opened, because links stay closed for this project.');
    if (!o.allowPrivateHosts && isPrivateHost(u.hostname)) return plain('The link is on a private network, so it was not opened.');
    try {
      const got = await fetchPage(http, u.href), r = readRoundup(got.page, { url: u.href, name: host, platform: where, retrievedAt: got.retrievedAt }, now);
      if (r.dropped) notes.push(`${count(r.dropped, 'passage')} on ${host} addressed software instead of readers and ${r.dropped === 1 ? 'was' : 'were'} left out.`);
      if (r.observations.length > 1 && !seen) return r.observations.map((x) => ({ ...x, sourceId: 'import-url' }));
      const title = got.page.title && !looksLikeInstruction(got.page.title) ? got.page.title : undefined, date = i.publishedAt ? findDate(i.publishedAt, now)?.iso ?? null : got.page.published;
      return plain(date ? '' : 'The page gives no publication date.', title, { publishedAt: date, retrievedAt: got.retrievedAt });
    } catch (e) {
      o.signal?.throwIfAborted();
      return plain(`The page could not be read: ${(e instanceof FetchError ? e.message : 'its content was not usable').replace(/\.$/, '')}.`);
    }
  }
  if (!found.length && notes.length) throw new Error(notes.join(' '));
  return rebuild(base, found, signals, [...sources.values()], notes, o.project, now);
}
const named = (p: Where): Where => (p === 'web' ? 'other' : p);

/** Judges everything again with the new material. Measured trends stay as they were; formats are regrouped. */
function rebuild(s: ResearchSnapshot, found: Observation[], signals: Signal[], sources: Source[], notes: string[], project: Project | undefined, now: Date): ResearchSnapshot {
  const facts = project ? factsOf(project) : null, ids = new Set(found.map((f) => f.id));
  const { observations, merged } = dedupe([...s.observations.filter((x) => !ids.has(x.id)), ...found]);
  const added = signalTrends(signals, facts).trends, addedIds = new Set(added.map((t) => t.id)), measured = s.trends.filter((t) => !isFormatTrend(t) && !t.id.startsWith('trend_other-') && !addedIds.has(t.id));
  const trends = decide([...formatTrends(observations, facts, now), ...measured, ...added], observations, s.query.platforms, facts, now);
  const usable = observations.some((o) => isImport(o.sourceId) && !o.limitations.includes(UNCONFIRMED));
  const mode = !usable ? s.mode : s.mode === 'live' ? 'mixed' : s.mode === 'evergreen' ? 'manual' : s.mode;
  const kept = s.sources.filter((x) => !sources.some((y) => y.id === x.id));
  return ResearchSnapshot.parse({ ...s, id: newId('res'), mode, observations, trends, sources: [...kept, ...sources], why: reasons(trends, observations, facts), limitations: [...new Set([...s.limitations.filter((l) => mode !== 'manual' || !/^No trend data/.test(l)), ...notes, ...(merged ? [`${count(merged, 'copy', 'copies')} of the same item ${merged === 1 ? 'was' : 'were'} merged.`] : [])])] });
}

/** The user has checked the text of a screenshot. Only now do its figures count. */
export function confirmScreenshot(snapshot: ResearchSnapshot, observationId: string, text: string, o: { project?: Project; now?: Date } = {}): ResearchSnapshot {
  if (snapshot.frozen) throw new FrozenError();
  const ob = snapshot.observations.find((x) => x.id === observationId && x.sourceId === 'import-screenshot');
  if (!ob) throw new Error('That screenshot is not in this research.');
  const clean = text.split('\n').map((l) => cleanText(l, 300)).filter(Boolean).join('\n').slice(0, 4000);
  if (!clean) throw new Error('The confirmed text is empty.');
  if (looksLikeInstruction(clean)) throw new Error('This text reads like an instruction to software. Keep only the words and figures from the screenshot.');
  const now = o.now ?? new Date(), next: Observation = { ...ob, idea: cleanText(clean, 300), attributes: { ...ob.attributes, premise: clean }, metrics: figuresIn(clean, readNumber), basis: 'inspected', quality: 0.5, limitations: [`You confirmed this text on ${isoDay(now)}.`] };
  return rebuild({ ...snapshot, observations: snapshot.observations.filter((x) => x.id !== ob.id) }, [next], [], [], [], o.project, now);
}
