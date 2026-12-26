/** Turns a story idea into a finished, editable cut for one destination. */
import type { Capture, CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { checkCut, CutBuilder, cutScope, finishCut, recipeFor } from '@cut/director';
import { shownFor, type Shown } from '../story/demo.ts';
import { askedOn, shapeOf, siteName } from '../story/propose.ts';
import type { Shape } from '../story/shapes.ts';
import { answerLines, directAnswers } from './answers.ts';
import { Framer } from './frame.ts';
import type { Job } from './job.ts';
import { pageColour } from './look.ts';
import { directNarrow, narrowLines } from './narrow.ts';
import { Voice } from './voice.ts';

/** Where the picture will be cropped when words sit above it: the ground there continues the page. */
const topOf = (s: Shown, c: Capture): number => Math.min(...c.events.filter((e) => e.stepId === s.facts.steps[0].id && e.rect).map((e) => e.rect![1]), ...(s.narrows ? c.anchors.filter((a) => a.id === 'options').flatMap((a) => (a.track[0]?.rect ? [a.track[0].rect[1]] : [])) : []), c.viewport.height);

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, shown = shownFor(p, idea), recipe = recipeFor(o.destination, idea, ctx, o);
  if (!shown) throw new Error('page stories come next');
  const size = o.size ?? { width: 1080, height: 1920 }, landscape = size.width > size.height;
  const capture: Capture = landscape && shown.second && !shown.second.viewport.mobile ? shown.second : shown.film;
  const shape: Shape = shapeOf(idea) ?? 'predicament';
  const b = new CutBuilder({ project: p, recipe, name: `${idea.title}`, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const camera = async (c: Capture) => ({ capture: c, ground: await pageColour(ctx.projectDir, c, 0, Math.max(2, topOf(shown, c) - (shown.narrows ? 12 : 34))) });
  const cam = await camera(capture), second = !landscape && shown.second ? await camera(shown.second) : null;
  const narrow = shown.narrows, said = narrow ? narrowLines({ idea, shown, shape }) : answerLines({ idea, shown, shape }, askedOn(p));
  const voice = await Voice.record(ctx, said, recipe.voice === 'narration', recipe.pace === 'quick' ? 1.08 : 1);
  const beat = b.useBeat();
  const j: Job = { ctx, idea, shape, o, recipe, b, cam, second, f: new Framer(b, recipe, cam), voice, shown, site: siteName(p), beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);
  const laid = await (narrow ? directNarrow(j) : directAnswers(j)), built: CutBuilder[] = [b];
  j.f.paint(b, b.now);
  b.room();
  // Openings are laid out by the assembler on timelines of their own; their words belong in the subtitle files too.
  const openings = laid.openings.map((x) => ({ ...x, build: (q: CutBuilder, sec: number) => { built.push(q); x.build(q, sec); } }));
  const plan = await finishCut(ctx, { idea, recipe, builder: b, openings, evidence: j.evidence, covers: [{ at: 0, label: 'First frame' }, ...j.covers] });
  return withSubtitles(ctx, plan, voice, built);
}

function withSubtitles(ctx: StudioContext, plan: CutPlan, voice: Voice, built: CutBuilder[]): CutPlan {
  let added = false;
  plan.sequences.forEach((s, i) => { const t = built[i] && voice.subtitles(built[i], s); if (t) { s.tracks.push(t); added = true; } });
  if (!added) return plan;
  const p = ctx.project, byId = <T extends { id: string }>(l: readonly T[]) => Object.fromEntries(l.map((x) => [x.id, x]));
  const known = new Set(checkCut({ ...p, evidence: { ...p.evidence, ...byId(plan.evidence ?? []) }, assets: { ...p.assets, ...byId(plan.assets) }, sequences: { ...p.sequences, ...byId(plan.sequences) } }, plan.cut));
  // The check ran before the subtitles were there.
  return { ...plan, cut: { ...plan.cut, warnings: plan.cut.warnings.filter((w) => !/no subtitles/.test(w) || known.has(w)) } };
}
