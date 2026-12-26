/** Turns a story idea into a finished, editable cut for one destination. */
import type { Capture, CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { checkCut, contrast, CutBuilder, cutScope, finishCut, luminance, parseHex, recipeFor, withGround, type OpeningSpec, type Recipe } from '@cut/director';
import { shownFor, shownIn, trialsOf } from '../story/demo.ts';
import { askedOn, headlineOn, lookFor, shapeOf, siteName } from '../story/propose.ts';
import { postNotes, type Shape } from '../story/shapes.ts';
import { answerLines, answerMoments, directAnswers } from './answers.ts';
import { Cam, Framer } from './frame.ts';
import { breath, ground, lengthOf, type Job, type Laid } from './job.ts';
import { directNarrow, narrowLines, restsOf } from './narrow.ts';
import { directPage } from './page.ts';
import { reviewed } from './review.ts';
import { Voice } from './voice.ts';

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, shown = shownFor(p, idea), base = recipeOf(ctx, idea, o);
  const page = (shown?.film ?? p.captures[p.evidence[idea.evidence[0]]?.source.captureId ?? ''])?.id, first = page ? await Cam.of(ctx.projectDir, p.captures[page], []) : null, recipe = first ? onSite(base, p.sites[0]?.colors ?? [], first.ground) : base;
  if (!shown) return directPage(ctx, idea, recipe, o);
  const size = o.size ?? { width: 1080, height: 1920 }, landscape = size.width > size.height, narrow = shown.narrows, length = lengthOf(o.targetSec);
  const capture: Capture = landscape && shown.second && !shown.second.viewport.mobile ? shown.second : shown.film, shape: Shape = shapeOf(idea) ?? 'predicament';
  const b = new CutBuilder({ project: p, recipe, name: `${idea.title}`, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const moments = (c: Capture) => (narrow ? restsOf(c, [...new Set(c.events.flatMap((e) => e.stepId ?? []))]) : answerMoments(shown, c));
  const cam = await Cam.of(ctx.projectDir, capture, moments(capture)), second = narrow && !landscape && shown.second && o.destination === 'shorts' ? await Cam.of(ctx.projectDir, shown.second, moments(shown.second)) : null;
  const more = length === 'long' && !narrow ? shownIn(p).filter((x) => x.facts.demoId !== shown.facts.demoId && !x.narrows && x.main.strength >= 0.6 && x.film.viewport.mobile === capture.viewport.mobile && trialsOf(x.facts).length > 0).slice(0, 2) : [];
  const said = narrow ? narrowLines({ idea, shown, shape, length }) : answerLines({ idea, shown, shape, more, length }, askedOn(p));
  const voice = await Voice.record(ctx, said, recipe.voice === 'narration', recipe.pace === 'quick' ? 1.16 : 1.06), beat = b.useBeat();
  const j: Job = { ctx, idea, shape, o, recipe, b, cam, second, f: new Framer(b, recipe, cam), voice, shown, site: siteName(p), length, more, quiet: [], grounds: new Map(), beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);
  const laid = await (narrow ? directNarrow(j) : directAnswers(j)), built: CutBuilder[] = [b];
  breath(j, laid.loops);
  ground(j, b, b.now);
  b.room();
  const asked = o.targetSec?.[0] ?? 0, runs = Math.round(b.now), warnings = length === 'long' && runs < asked - 1 ? [`The filmed material carries about ${runs} seconds. CUT did not stretch it to ${asked}.`] : [];
  // Openings are laid out by the assembler on timelines of their own; their words belong in the subtitle files too.
  const openings = laid.openings.map((x) => ({ ...x, build: (q: CutBuilder, sec: number) => { built.push(q); x.build(q, sec); ground(j, q, sec); } }));
  const plan = await finishCut(ctx, { idea, recipe, builder: b, openings, warnings, evidence: j.evidence, post: { productName: j.site, ...postNotes(shown, headlineOn(p)) }, covers: [{ at: 0, label: 'First frame' }, ...j.covers] });
  return reviewed(ctx, withSubtitles(ctx, described(plan, recipe, openings[0], laid), voice, built), cam, { loops: laid.loops });
}

/** Looks that set words on a flat ground of their own take it from the site: a page and the words under it should look like one thing. */
function onSite(r: Recipe, colors: string[], page: string): Recipe {
  if (r.look.framing.layout !== 'page') return r;
  const chroma = (c: string) => { const x = parseHex(c); return x ? Math.max(x.r, x.g, x.b) - Math.min(x.r, x.g, x.b) : 0; };
  // A dark page simply goes on. Otherwise its deepest colour, the more colourful the better.
  const own = luminance(page) < 0.08 ? page : colors.filter((c) => parseHex(c) && luminance(c) < 0.066 && contrast(c, '#ffffff') > 7).sort((a, b) => chroma(b) - chroma(a))[0];
  return own ? { ...r, look: withGround(r.look, own) } : r;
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
