/** Turns a laid-out builder into the plan the server stores: cut, timelines, post copy, test plan and anything left to fix. */
import type { Asset, Cut, CutPlan, Evidence, Sequence, StoryIdea, StudioContext } from '@cut/core';
import { hashJson } from '@cut/core';
import type { CutBuilder } from './builder.ts';
import { BuildError } from './builder.ts';
import { checkCut } from './check.ts';
import { factsFrom } from './facts.ts';
import { assembleOpenings, type OpeningSpec } from './openings.ts';
import { directionOf, type Recipe } from './recipe.ts';
import { postCopy, testPlan, type PostOptions } from './writing.ts';

export interface FinishOptions {
  idea: StoryIdea; recipe: Recipe; builder: CutBuilder;
  /** Three openings, when the builder reserved a place with `openingUntil`. */
  openings?: OpeningSpec[];
  /** Evidence made while directing, not in the project yet. */
  evidence?: Evidence[];
  covers?: { at: number; label: string }[];
  name?: string; warnings?: string[];
  /** What the studio knows that belongs in the post: the product's name, a detail, phrases from the source. */
  post?: PostOptions;
}
/** Short id scope for a cut: same project, idea, destination and take always give the same ids. */
export const cutScope = (ctx: Pick<StudioContext, 'project'>, idea: StoryIdea, destination: string, variation = 0): string => hashJson([ctx.project.seed, ctx.project.id, idea.id, destination, variation]).replace(/[^a-z0-9]/gi, '').slice(0, 7);

export async function finishCut(ctx: StudioContext, o: FinishOptions): Promise<CutPlan> {
  const { idea, recipe, builder: b } = o;
  let sequences: Sequence[], warnings: string[];
  if (b.opening) {
    if (!o.openings) throw new BuildError('This cut reserved a place for its opening but none was given.');
    const a = assembleOpenings({ main: b, openings: o.openings });
    sequences = a.sequences; warnings = a.warnings;
  } else { const built = b.build(); sequences = [built.sequence]; warnings = built.warnings; }
  const main = sequences[0], promise = b.promise;
  const evidence = { ...ctx.project.evidence, ...Object.fromEntries((o.evidence ?? []).map((e) => [e.id, e])) };
  const used = idea.evidence.map((id) => evidence[id]).filter((e): e is Evidence => !!e);
  const facts = [...factsFrom(used.length ? used : Object.values(evidence)), ...ctx.project.sites.map((s) => s.productName).filter(Boolean)];
  const name = { tiktok: 'TikTok', reels: 'Reel', shorts: 'Short', web: 'Film', other: 'Cut' }[recipe.destination];
  const covers = (o.covers?.map((c) => ({ frame: Math.min(main.duration - 1, b.frame(c.at)), label: c.label })) ?? [{ frame: Math.min(main.duration - 1, b.frame(0.8)), label: 'Hook' }, ...(promise ? [{ frame: Math.min(main.duration - 1, promise.paidAtFrame + b.frame(0.4)), label: 'Payoff' }] : [])]);
  const cut: Cut = {
    id: `cut_${b.scope}`, ideaId: idea.id, destination: recipe.destination, sequenceId: main.id, name: o.name ?? `${idea.title} (${name})`, look: recipe.look.id, direction: directionOf(recipe),
    post: await postCopy(ctx, idea, recipe.destination, facts, { voice: recipe.voice, evidence: used, ...o.post }), covers,
    testPlan: testPlan({ idea, destination: recipe.destination, goal: ctx.project.brief.goal, openings: main.openings, handoffSec: main.openings ? b.sec(main.openings.handoff) : undefined }),
    ...(promise && { promise }), warnings: [], approved: false, createdAt: new Date().toISOString(),
  };
  const merged = { ...ctx.project, evidence, assets: { ...ctx.project.assets, ...byId(b.assets) }, sequences: { ...ctx.project.sequences, ...byId(sequences) } };
  cut.warnings = [...new Set([...recipe.warnings, ...(o.warnings ?? []), ...warnings, ...checkCut(merged, cut)])];
  return { cut, sequences, assets: b.assets as Asset[], ...(o.evidence?.length && { evidence: o.evidence }) };
}
const byId = <T extends { id: string }>(list: readonly T[]): Record<string, T> => Object.fromEntries(list.map((x) => [x.id, x]));
