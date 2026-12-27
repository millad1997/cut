/** The combined studio: a recording and a website in one project, joined where one really talks about the other. */
import type { Destination, StoryIdea, Studio, StudioContext } from '@cut/core';
import { hashJson } from '@cut/core';
import { dedupeIdeas, factsFrom, guardLine, recipeFor, writeLines } from '@cut/director';
import { bondsOf, evidenceOfSpeech, siteOf, type Bond } from './bond.ts';
import { direct } from './direct.ts';
import { ideasOf, shapeOf, type Shape } from './stories.ts';

/** Below this the two sources are about different things. */
export const RELATED = 0.25;
const WRITER_MS = 45_000;

/** One rejected idea that says why the two sources were not joined, with the nearest miss so the user can judge it. */
function refusal(ctx: StudioContext, why: string): StoryIdea {
  return { id: `mix_none_${hashJson([ctx.project.id, why]).replace(/[^a-z0-9]/gi, '').slice(0, 8)}`, studio: 'combined', title: 'Recording and website kept apart', archetype: 'demonstration', hook: '', firstFrame: '', viewer: '', payoff: '', shareLine: '', whyWatch: '', sourceNote: '', evidence: [], beats: [], score: { total: 0, parts: {} }, evergreen: true, status: 'rejected', rejectedReason: why, writer: 'rules' };
}
export function whyApart(site: string, bonds: Bond[], o: { spoken: boolean; shown: boolean; /** Set when nothing was said in English. */ foreign?: string }): string {
  if (!o.shown) return `CUT has not filmed anything happening on ${site}, so the recording has nothing to be put next to.`;
  if (!o.spoken) return 'Nothing is said in the recordings, so there are no words to match with the product.';
  if (o.foreign) return `The recording is in “${o.foreign}”. CUT can only match English speech with a website, so it makes separate videos from each.`;
  const near = bonds.map((b) => b.nearest).filter((m) => m !== null).sort((a, b) => b.score - a.score)[0];
  return `The recording and ${site} are about different things. ${near ? `The closest sentence is “${near.speech.text}”, which ${near.reasons[0]} but nothing else that was filmed.` : `No sentence names anything that was filmed on ${site}.`} CUT makes separate videos from each instead.`;
}

export const studio: Studio = {
  id: 'combined',
  async propose(ctx) {
    ctx.onProgress({ stage: 'ideas', label: 'Matching what is said with what the product does', progress: 0.1 });
    const { bonds, reels, shown } = await bondsOf(ctx), best = bonds[0], p = ctx.project, langs = reels.flatMap((r) => (r.transcript?.lang ? [r.transcript.lang.toLowerCase()] : []));
    if (!best || best.strength < RELATED) return [refusal(ctx, whyApart(siteOf(p), bonds, { spoken: reels.some((r) => r.lines.length > 0), shown: shown.length > 0, ...(langs.length && !langs.some((l) => l.startsWith('en')) && { foreign: langs[0] }) }))];
    ctx.onProgress({ stage: 'ideas', label: 'Finding stories', progress: 0.4, detail: `${best.matches.length} sentences match the film` });
    const { ideas, bonus } = ideasOf(p, best), lookup = { ...p.evidence, ...Object.fromEntries(best.speech.map((s) => evidenceOfSpeech(p, best, s)).map((e) => [e.id, e])) };
    for (const i of ideas) {
      const both = new Set(i.evidence.map((id) => lookup[id]?.studio));
      if (i.status !== 'rejected' && both.size < 2) { i.status = 'rejected'; i.rejectedReason = 'It would rest on one of the two sources only.'; }
      const g = guardLine(i.hook, [...factsFrom(i.evidence.map((id) => lookup[id]).filter((e) => !!e)), best.site]);
      if (!g.ok && i.status !== 'rejected') { i.status = 'rejected'; i.rejectedReason = g.problems[0]; }
    }
    const ranked = dedupeIdeas(ideas, { max: 99, evidence: lookup, minScore: 0.4 }).map((i) => ({ ...i, score: { ...i.score, total: Math.round(Math.min(1, Math.max(0, i.score.total + (bonus.get(i.id) ?? 0))) * 100) / 100 } }));
    const good = ranked.filter((i) => i.status !== 'rejected').sort((a, b) => b.score.total - a.score.total), top = good.slice(0, 6), rest = good.slice(6).map((i) => ({ ...i, status: 'rejected' as const, rejectedReason: 'Stronger ideas filled the list.' }));
    return [...(ctx.writer ? await improve(ctx, best, top) : top), ...rest, ...ranked.filter((i) => i.status === 'rejected')];
  },
  pick,
  direct,
};

/** A writer may word the line people send with the clip. Quotations and counts stay as they are. */
async function improve(ctx: StudioContext, b: Bond, ideas: StoryIdea[]): Promise<StoryIdea[]> {
  if (!ideas.length) return ideas;
  ctx.onProgress({ stage: 'ideas', label: 'Trying better wording', progress: 0.7 });
  const ev = [...new Set(ideas.flatMap((i) => i.evidence))].map((id) => ctx.project.evidence[id]).filter((e) => !!e), facts = [...factsFrom(ev), b.site], signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(WRITER_MS)]);
  try {
    const w = await writeLines({ ...ctx, signal }, { facts, candidates: 2, lines: ideas.map((i, n) => ({ id: `s${n + 1}`, purpose: `what someone would type when they send “${i.title}” to one particular friend`, fallback: i.shareLine, maxChars: 80 })) });
    return ideas.map((i, n) => (w.report[n].engine === 'rules' || !guardLine(w.report[n].text, facts).ok ? i : { ...i, shareLine: w.report[n].text, writer: w.report[n].engine }));
  } catch (e) { if (ctx.signal.aborted) throw e; return ideas; }
}

// ───────────────────────────── three for the default run ─────────────────────────────

const FIT: Record<'tiktok' | 'reels' | 'shorts', Record<Shape, number>> = {
  tiktok: { punch: 0.26, answer: 0.16, test: 0.14, react: 0.12, person: 0.08, show: 0.04, product: 0.06 },
  reels: { react: 0.2, answer: 0.2, product: 0.14, person: 0.12, punch: 0.1, test: 0.02, show: 0.02 },
  shorts: { show: 0.24, test: 0.18, answer: 0.14, person: 0.08, product: 0.08, react: 0, punch: 0 },
};
/** Two ideas of one family lean on the same moment. */
const FAMILY: Record<Shape, string> = { punch: 'turn', react: 'turn', answer: 'story', person: 'story', show: 'proof', test: 'proof', product: 'page' };
const WHY: Record<Shape, string> = {
  answer: 'It starts from a problem somebody really had, and the product answers it.', show: 'People look this up, and every step is said and shown.', test: 'Statements that are checked on screen are easy to follow and easy to argue with.', punch: 'It is short, it turns on one tap, and it ends on the driest line in the recording.',
  react: 'The wait and the reaction are real, and the page is next to the face.', product: 'The page can carry it without sound.', person: 'One person telling it straight suits people who already follow you.',
};
export function pick(ctx: StudioContext, ideas: StoryIdea[]): { ideaId: string; destination: Destination; why: string }[] {
  const wanted = ctx.project.brief.platforms.length ? ctx.project.brief.platforms : (['tiktok', 'reels', 'shorts'] as const), usable = ideas.filter((i) => i.status !== 'rejected').slice(0, 9);
  if (!usable.length) return [];
  const look = (i: StoryIdea, d: Destination) => recipeFor(d, i, ctx).look.id;
  let best: { score: number; picks: { idea: StoryIdea; dest: (typeof wanted)[number] }[] } = { score: -Infinity, picks: [] };
  const walk = (at: number, picks: typeof best.picks, score: number) => {
    if (at === wanted.length) { if (score > best.score) best = { score, picks }; return; }
    const dest = wanted[at];
    for (const idea of usable) {
      const shape = shapeOf(idea), twice = picks.some((p) => p.idea === idea);
      if (twice && usable.length >= wanted.length) continue;
      const kin = picks.filter((p) => FAMILY[shapeOf(p.idea)] === FAMILY[shape]).length, same = picks.filter((p) => look(p.idea, p.dest) === look(idea, dest)).length;
      walk(at + 1, [...picks, { idea, dest }], score + idea.score.total + (FIT[dest][shape] ?? 0) - kin * 0.18 - same * 0.2 - (twice ? 0.5 : 0));
    }
  };
  walk(0, [], 0);
  return best.picks.map(({ idea, dest }) => ({ ideaId: idea.id, destination: dest, why: WHY[shapeOf(idea)] }));
}
