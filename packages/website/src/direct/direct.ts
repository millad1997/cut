/** Turns a story idea into a finished, editable cut for one destination. */
import type { Capture, CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { checkCut, CutBuilder, cutScope, finishCut, recipeFor, type OpeningSpec, type Recipe } from '@cut/director';
import { shownFor, shownIn, trialsOf, type Shown } from '../story/demo.ts';
import { askedOn, lookFor, shapeOf, siteName } from '../story/propose.ts';
import type { Shape } from '../story/shapes.ts';
import { answerLines, directAnswers } from './answers.ts';
import { Framer } from './frame.ts';
import { breath, lengthOf, type Job, type Laid } from './job.ts';
import { pageColour } from './look.ts';
import { directNarrow, narrowLines } from './narrow.ts';
import { directPage } from './page.ts';
import { Voice } from './voice.ts';

/** Where the picture will be cropped when words sit above it: the ground there continues the page. */
const topOf = (s: Shown, c: Capture): number => Math.min(...c.events.filter((e) => e.stepId === s.facts.steps[0].id && e.rect).map((e) => e.rect![1]), ...(s.narrows ? c.anchors.filter((a) => a.id === 'options').flatMap((a) => (a.track[0]?.rect ? [a.track[0].rect[1]] : [])) : []), c.viewport.height);

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, shown = shownFor(p, idea), recipe = recipeOf(ctx, idea, o);
  if (!shown) return directPage(ctx, idea, recipe, o);
  const size = o.size ?? { width: 1080, height: 1920 }, landscape = size.width > size.height;
  const capture: Capture = landscape && shown.second && !shown.second.viewport.mobile ? shown.second : shown.film;
  const shape: Shape = shapeOf(idea) ?? 'predicament';
  const b = new CutBuilder({ project: p, recipe, name: `${idea.title}`, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const camera = async (c: Capture) => ({ capture: c, ground: await pageColour(ctx.projectDir, c, 0, Math.max(2, topOf(shown, c) - (shown.narrows ? 12 : 34))), foot: await pageColour(ctx.projectDir, c, 0, c.viewport.height - 6) });
  const cam = await camera(capture), second = !landscape && shown.second ? await camera(shown.second) : null;
  const narrow = shown.narrows, length = lengthOf(o.targetSec);
  const more = length === 'long' && !narrow ? shownIn(p).filter((x) => x.facts.demoId !== shown.facts.demoId && !x.narrows && x.main.strength >= 0.6 && x.film.viewport.mobile === capture.viewport.mobile && trialsOf(x.facts).length > 0).slice(0, 2) : [];
  const said = narrow ? narrowLines({ idea, shown, shape, length }) : answerLines({ idea, shown, shape, more, length }, askedOn(p));
  const voice = await Voice.record(ctx, said, recipe.voice === 'narration', recipe.pace === 'quick' ? 1.08 : 1);
  const beat = b.useBeat();
  const j: Job = { ctx, idea, shape, o, recipe, b, cam, second, f: new Framer(b, recipe, cam), voice, shown, site: siteName(p), length, more, quiet: [], bare: [], beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);
  const laid = await (narrow ? directNarrow(j) : directAnswers(j)), built: CutBuilder[] = [b];
  breath(j, laid.loops);
  j.f.paint(b, b.now, j.bare);
  b.room();
  const asked = o.targetSec?.[0] ?? 0, runs = Math.round(b.now), warnings = length === 'long' && runs < asked - 1 ? [`The filmed material carries about ${runs} seconds. CUT did not stretch it to ${asked}.`] : [];
  // Openings are laid out by the assembler on timelines of their own; their words belong in the subtitle files too.
  const openings = laid.openings.map((x) => ({ ...x, build: (q: CutBuilder, sec: number) => { built.push(q); x.build(q, sec); } }));
  const plan = await finishCut(ctx, { idea, recipe, builder: b, openings, warnings, evidence: j.evidence, covers: [{ at: 0, label: 'First frame' }, ...j.covers] });
  return withSubtitles(ctx, described(plan, recipe, openings[0], laid), voice, built);
}

/** The card says what this cut really does. The recipe only says what it set out to do. */
export function described(plan: CutPlan, recipe: Recipe, first: OpeningSpec, d: Pick<Laid, 'shots' | 'sound' | 'text' | 'ending'>): CutPlan {
  const why = (axis: Recipe['reasons'][number]['axis']) => recipe.reasons.filter((r) => r.axis === axis).map((r) => `${r.choice}. ${r.because}`).join(' '), trend = recipe.reasons.find((r) => r.axis === 'opening' && r.trendId);
  return { ...plan, cut: { ...plan.cut, direction: { voice: recipe.voice, opening: `${first.label}. ${first.hypothesis}${trend ? ` ${trend.because}` : ''}`, shots: `${d.shots} ${why('look')}`, sound: [d.sound, why('voice'), why('sound')].filter(Boolean).join(' '), text: d.text, ending: d.ending } } };
}

/** The director's recipe, with the look a shape was made for unless someone asked for another one. */
function recipeOf(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Recipe {
  const own = o.look || ctx.project.brief.look !== 'auto' || o.variation ? null : lookFor(shapeOf(idea), o.destination);
  if (!own) return recipeFor(o.destination, idea, ctx, o);
  const r = recipeFor(o.destination, idea, ctx, { ...o, look: own.look });
  return { ...r, reasons: r.reasons.map((x) => (x.axis === 'look' ? { ...x, because: own.why } : x)) };
}

export function withSubtitles(ctx: StudioContext, plan: CutPlan, voice: Voice, built: CutBuilder[]): CutPlan {
  let added = false;
  plan.sequences.forEach((s, i) => { const t = built[i] && voice.subtitles(built[i], s); if (t) { s.tracks.push(t); added = true; } });
  if (!added) return plan;
  const p = ctx.project, byId = <T extends { id: string }>(l: readonly T[]) => Object.fromEntries(l.map((x) => [x.id, x]));
  const known = new Set(checkCut({ ...p, evidence: { ...p.evidence, ...byId(plan.evidence ?? []) }, assets: { ...p.assets, ...byId(plan.assets) }, sequences: { ...p.sequences, ...byId(plan.sequences) } }, plan.cut));
  // The check ran before the subtitles were there.
  return { ...plan, cut: { ...plan.cut, warnings: plan.cut.warnings.filter((w) => !/no subtitles/.test(w) || known.has(w)) } };
}
