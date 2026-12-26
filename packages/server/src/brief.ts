/** Fills in the brief from the source itself, so nobody has to answer a questionnaire. Everything filled in is marked as assumed. */
import { Brief, type Project, type SiteSummary, type Transcript } from '@cut/core';

type Field = 'topic' | 'audience' | 'language' | 'market';
export type Draft = Partial<Record<Field, string>>;
const DEFAULTS = Brief.parse({});
/** Fields the user set through the brief form; those are never overwritten. */
export const chosenFields = (p: Project): string[] => (Array.isArray(p.settings.briefChosen) ? (p.settings.briefChosen as string[]) : []);

export function applyDraft(p: Project, draft: Draft): void {
  const chosen = chosenFields(p);
  for (const [key, value] of Object.entries({ market: 'broad', ...draft }) as [Field, string][]) {
    const open = !chosen.includes(key) && (p.brief.assumed.includes(key) || p.brief[key] === DEFAULTS[key]);
    if (!open || !value.trim()) continue;
    p.brief[key] = value.trim();
    if (!p.brief.assumed.includes(key)) p.brief.assumed.push(key);
  }
}

const clip = (s: string, max = 140) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length <= max ? t : `${t.slice(0, max).replace(/\s+\S*$/, '')}…`; };
export const draftFromSite = (s: SiteSummary): Draft => ({ topic: clip([s.promise, s.description, s.title].find((x) => x.trim()) ?? s.productName), audience: clip(s.audience) });

/** Very common words say nothing about a topic. English only; other languages fall back to longer words. */
const COMMON = new Set(`about after again all also always and any are around back because been before being but can cannot come could did does doing done down each even every find first for from get gets getting give goes going gone gonna good got had has have here him his how into its it's i'm just kind know last let let's like little look looking lot made make many maybe mean might more most much need never new next not nothing now off okay one only other our out over people pretty put really right said same say see she should show some something still stuff such take tell than that that's the their them then there there's these they thing things think this those through time too try two under until use used using very wait want was way well went were what when where which while who why will with work working would yeah year yes yet you your you're`.split(/\s+/));

/** The words a recording keeps returning to. A label the user can correct, not a claim about what it means. */
export function draftFromTranscripts(list: Transcript[]): Draft {
  if (!list.length) return {};
  const count = new Map<string, { n: number; word: string }>();
  for (const w of list.flatMap((t) => t.words)) {
    const word = w.text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (word.length < 3 || COMMON.has(word) || /^\d+$/.test(word) || w.flags?.includes('filler')) continue;
    const key = word.replace(/(ies|es|s)$/, '');
    const e = count.get(key) ?? { n: 0, word };
    e.n++;
    count.set(key, e);
  }
  const top = [...count.values()].filter((e) => e.n > 1).sort((a, b) => b.n - a.n || b.word.length - a.word.length).slice(0, 5).map((e) => e.word);
  const spoken = new Map<string, number>();
  for (const t of list) spoken.set(t.lang, (spoken.get(t.lang) ?? 0) + t.words.length);
  const [language] = [...spoken].sort((a, b) => b[1] - a[1])[0];
  return { topic: top.join(', '), language };
}
