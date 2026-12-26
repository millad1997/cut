/** From evidence to story ideas: every shape is tried on every demonstration, the weak ones come back with the reason. */
import { hashJson, type Destination, type Evidence, type Project, type StoryIdea, type StudioContext } from '@cut/core';
import { dedupeIdeas, factsFrom, guardLine, recipeFor, writeLines, type WrittenLines } from '@cut/director';
import { shownFor, shownIn, trialsOf } from './demo.ts';
import { pictureOn } from '../direct/look.ts';
import { pageStories } from './pages.ts';
import { answerStories, narrowingStories, tellingOf, type Asked, type Draft, type Shape } from './shapes.ts';
import { shortName } from './say.ts';

export const siteName = (p: Project): string => shortName(p.sites[0]?.productName || p.brand.name || p.name);
/** The page's own headline when it asks something or names a problem. Site names and slogans do neither. */
export function askedOn(p: Project): Asked | null {
  for (const e of Object.values(p.evidence)) {
    const text = e.source.quote?.trim() ?? '';
    if (e.studio !== 'website' || e.kind !== 'copy' || e.data.role !== 'headline' || text.length > 90) continue;
    if (/\?["”’]?$/.test(text)) return { text, evidence: e, asks: true };
    if (e.roles.includes('problem')) return { text, evidence: e, asks: false };
  }
  return null;
}

/** The first headline of the site, in its own words. */
export const headlineOn = (p: Project): string | null => Object.values(p.evidence).find((e) => e.studio === 'website' && e.kind === 'copy' && e.data.role === 'headline')?.source.quote?.trim() ?? null;

/** The shape is part of the id, so an idea can be directed again after its words were edited. */
const PREFIX = 'web';
export const shapeOf = (idea: StoryIdea): Shape | null => (new RegExp(`^${PREFIX}_([a-z]+)_`).exec(idea.id)?.[1] as Shape | undefined) ?? null;

function toIdea(p: Project, d: Draft): StoryIdea {
  const ev = d.evidence.map((id) => p.evidence[id]).filter((e): e is Evidence => !!e), at = ev[0]?.source;
  const cap = at?.captureId ? p.captures[at.captureId] : undefined, sec = (n?: number) => (n ?? 0).toFixed(1);
  const { shape, key, reject, bonus: _b, ...rest } = d;
  return {
    ...rest, id: `${PREFIX}_${shape}_${hashJson([p.id, shape, key]).replace(/[^a-z0-9]/gi, '').slice(0, 8)}`, studio: 'website',
    sourceNote: cap ? `${siteName(p)}, “${cap.name}”, ${sec(at!.t0)} to ${sec(at!.t1)} s. Rests on ${ev.length} ${ev.length === 1 ? 'fact' : 'facts'}: ${ev[0].claim}` : ev[0]?.claim ?? '',
    score: { total: 0, parts: {} }, evergreen: true, status: reject ? 'rejected' : 'proposed', ...(reject ? { rejectedReason: reject } : {}), writer: 'rules',
  };
}

export async function propose(ctx: StudioContext): Promise<StoryIdea[]> {
  const { project: p } = ctx, name = siteName(p), asked = askedOn(p), shown = shownIn(p);
  ctx.onProgress({ stage: 'ideas', label: 'Finding stories', progress: 0.1, detail: `${shown.length} demonstrations` });
  // Later demonstrations are supporting material: their ideas have to be better to win a place.
  const drafts: Draft[] = shown.flatMap((s, i) => [...narrowingStories(s), ...answerStories(s, i ? null : asked)].map((d) => ({ ...d, bonus: (d.bonus ?? 0) - i * 0.08 })));
  // A story of sentences needs something to look at. Whether the page has a picture is only known by looking.
  const told = pageStories(p, name, shown.length > 0), film = told.flatMap((d) => d.evidence).map((id) => p.evidence[id]?.source.captureId).find((id) => id && p.captures[id]), art = film ? await pictureOn(ctx.projectDir, p.captures[film]).catch(() => null) : null;
  drafts.push(...told.map((d) => (d.shape === 'howto' || art ? d : { ...d, bonus: (d.bonus ?? 0) - 0.15 })));
  const bonus = new Map(drafts.map((d) => [d, d.bonus ?? 0])), made = drafts.map((d) => ({ d, idea: toIdea(p, d) })), pages = new Set(told.map((d) => `${d.shape}|${d.key}`)), stills = new Map(made.filter((m) => pages.has(`${m.d.shape}|${m.d.key}`)).map((m) => [m.idea.id, art ? 1 : 0]));

  const ranked = dedupeIdeas(made.map((m) => m.idea), { max: 99, evidence: p.evidence });
  // What the director's score cannot know: how much a shape gains from exactly these facts.
  const lift = new Map(made.map((m) => [m.idea.id, bonus.get(m.d)!]));
  const scored = ranked.map((i) => ({ ...i, score: { total: Math.round(Math.min(1, Math.max(0, i.score.total + (lift.get(i.id) ?? 0))) * 100) / 100, parts: { ...i.score.parts, ...(stills.has(i.id) ? { picture: stills.get(i.id)! } : {}) } } }));
  return finish(ctx, scored);
}
async function finish(ctx: StudioContext, scored: StoryIdea[]): Promise<StoryIdea[]> {
  const usable = scored.filter((i) => i.status !== 'rejected').sort((a, b) => b.score.total - a.score.total), top = usable.slice(0, 6);
  const rest = usable.slice(6).map((i) => ({ ...i, status: 'rejected' as const, rejectedReason: 'Stronger ideas filled the list.' }));
  const worded = ctx.writer ? await improve(ctx, top) : top;
  return [...worded, ...rest, ...scored.filter((i) => i.status === 'rejected')];
}
const WRITER_MS = 60_000;
/** A writer may offer a better hook. The rule-based one stays unless something at least as concrete survives the fact check. */
async function improve(ctx: StudioContext, ideas: StoryIdea[]): Promise<StoryIdea[]> {
  if (!ideas.length) return ideas;
  ctx.onProgress({ stage: 'ideas', label: 'Trying better wording', progress: 0.6 });
  const ev = [...new Set(ideas.flatMap((i) => i.evidence))].map((id) => ctx.project.evidence[id]).filter((e): e is Evidence => !!e);
  // Better wording is a bonus. A slow machine should not hold the ideas back for it.
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(WRITER_MS)]);
  let lines: WrittenLines;
  try { lines = await writeLines({ ...ctx, signal }, { facts: factsFrom(ev), candidates: 2, lines: ideas.map((i, n) => ({ id: `h${n + 1}`, purpose: `hook for “${i.title}”: ${i.whyWatch}`, fallback: i.hook, maxChars: 58 })) }); }
  catch (e) { if (ctx.signal.aborted) throw e; return ideas; }
  return ideas.map((i, n) => {
    const r = lines.report[n], facts = factsFrom(i.evidence.map((id) => ctx.project.evidence[id]).filter((e): e is Evidence => !!e));
    if (r.engine === 'rules' || !guardLine(r.text, facts).ok) return i;
    return { ...i, hook: r.text, writer: r.engine, beats: i.beats.map((b) => (b.role === 'hook' ? { ...b, line: r.text } : b)) };
  });
}

// ───────────────────────────── three for the default run ─────────────────────────────

/** Which kinds of story suit which app best, before looking at anything else. */
const FIT: Record<'tiktok' | 'reels' | 'shorts', Partial<Record<Shape, number>>> = {
  tiktok: { predicament: 0.2, countdown: 0.16, lastone: 0.12, guess: 0.12, question: 0.06, flip: 0.14, rule: 0.16, callback: 0.18, outcome: 0.18, found: 0.1 },
  reels: { lastone: 0.24, guess: 0.24, outcome: 0.1, sides: 0.14, flip: 0.12, whole: 0.18, callback: 0.12, rule: 0.12, countdown: 0.08, found: 0.12 },
  shorts: { howto: 0.2, question: 0.2, countdown: 0.14, sides: 0.08, outcome: 0.06, rule: 0.08, found: 0.06 },
};
/** Numbered steps have a look made for them. Everything else follows the director's own choice for the destination. */
export const lookFor = (shape: Shape | null, dest: Destination): { look: string; why: string } | null => (shape === 'howto' && dest === 'shorts' ? { look: 'fast-tutorial', why: 'Numbered steps and tight crops of the control being used.' } : null);
const FAMILY: Record<Shape, string> = { predicament: 'race', countdown: 'race', lastone: 'turn', sides: 'turn', flip: 'turn', outcome: 'answer', howto: 'teach', question: 'answer', guess: 'race', found: 'teach', rule: 'detail', callback: 'detail', whole: 'detail', claim: 'none' };

/** What is filmed after the opening, and how: two cuts with the same answer here are one cut in two dresses. */
function bodyOf(p: Project, idea: StoryIdea, dest: Destination): string {
  const shape = shapeOf(idea) ?? 'question', s = shownFor(p, idea), way = dest === 'reels' ? 'one take' : 'cuts';
  if (!s) return `${shape} ${idea.evidence.join()} ${way}`;
  if (!s.narrows) return `${s.facts.demoId} ${tellingOf(shape, trialsOf(s.facts).length)} ${way}`;
  // The desktop angle and its own pace make a Short of the same taps another film.
  return `${s.facts.demoId} ${shape === 'howto' || shape === 'sides' ? shape : `${shape === 'lastone' ? 'turn' : 'race'} ${dest === 'shorts' && s.second ? 'two angles' : way}`}`;
}

export function pick(ctx: StudioContext, ideas: StoryIdea[]): { ideaId: string; destination: Destination; why: string }[] {
  const wanted = ctx.project.brief.platforms.length ? ctx.project.brief.platforms : (['tiktok', 'reels', 'shorts'] as const);
  const usable = ideas.filter((i) => i.status !== 'rejected').slice(0, 9);
  if (!usable.length) return [];
  type Pick = { idea: StoryIdea; dest: (typeof wanted)[number]; look: string; body: string };
  let best: { score: number; picks: Pick[] } = { score: -Infinity, picks: [] };
  const known = new Map<string, Pick>(), of = (idea: StoryIdea, dest: Pick['dest']): Pick => { const k = `${idea.id} ${dest}`; if (!known.has(k)) known.set(k, { idea, dest, look: lookFor(shapeOf(idea), dest)?.look ?? recipeFor(dest, idea, ctx).look.id, body: bodyOf(ctx.project, idea, dest) }); return known.get(k)!; };
  const walk = (at: number, picks: Pick[], score: number) => {
    if (at === wanted.length) { if (score > best.score) best = { score, picks }; return; }
    const dest = wanted[at];
    // Better one cut fewer than the same one twice.
    if (picks.length || at < wanted.length - 1) walk(at + 1, picks, score - 1);
    for (const idea of usable) {
      const x = of(idea, dest), shape = shapeOf(idea) ?? 'question', picture = idea.score.parts.picture;
      if (picks.some((p) => p.body === x.body || (p.idea === idea && usable.length >= wanted.length))) continue;
      const family = picks.filter((p) => FAMILY[shapeOf(p.idea) ?? 'question'] === FAMILY[shape]).length, same = picks.filter((p) => p.look === x.look).length, twin = picks.some((p) => p.idea === idea) ? 0.5 : 0;
      // A Reel has no voice to carry sentences: it needs something that moves, or a picture.
      const silent = dest === 'reels' && picture !== undefined ? (shape === 'howto' ? 0.25 : picture ? 0 : -0.4) : 0;
      walk(at + 1, [...picks, x], score + idea.score.total + (FIT[dest][shape] ?? 0) + silent - family * 0.12 - same * 0.3 - twin);
    }
  };
  walk(0, [], 0);
  const short = wanted.length - best.picks.length, note = short > 0 ? ` The material carries ${best.picks.length === 1 ? 'one different cut' : `${best.picks.length} different cuts`}, so CUT did not make another out of the same shots.` : '';
  return best.picks.map(({ idea, dest }, i) => ({ ideaId: idea.id, destination: dest, why: `${WHY[shapeOf(idea) ?? 'question']}${i === best.picks.length - 1 ? note : ''}` }));
}
const WHY: Record<Shape, string> = {
  predicament: 'It starts from a situation people recognise, which suits a fast feed.', countdown: 'A count that keeps changing gives every second something new.', lastone: 'One tap turns it around, so the picture can carry it without a voice.',
  outcome: 'It opens on an answer and then shows what it depends on.', sides: 'Two results next to each other read at a glance.', howto: 'People look this up, and the steps can be repeated.', question: 'It answers a question people actually ask.',
  guess: 'Viewers commit to a guess before the last value goes in, then check it. It works without a voice.', flip: 'One change and a different answer.', found: 'A feature that is easy to miss.', rule: 'An odd rule is easier to pass on than a description.',
  callback: 'Two details on the page set each other up.', whole: 'A detail first, then the page that explains it.', claim: '',
};
