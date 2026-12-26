/** Turns a story idea into a finished, editable cut for one destination. */
import type { Capture, CutPlan, DirectOptions, StoryIdea, StudioContext } from '@cut/core';
import { CutBuilder, cutScope, finishCut, recipeFor } from '@cut/director';
import { shownFor } from '../story/demo.ts';
import { shapeOf, siteName } from '../story/propose.ts';
import type { Shape } from '../story/shapes.ts';
import { Framer } from './frame.ts';
import type { Job } from './job.ts';
import { pageColour } from './look.ts';
import { directNarrow, narrowLines } from './narrow.ts';
import { Voice } from './voice.ts';

export async function direct(ctx: StudioContext, idea: StoryIdea, o: DirectOptions): Promise<CutPlan> {
  const { project: p } = ctx, shown = shownFor(p, idea), recipe = recipeFor(o.destination, idea, ctx, o);
  if (!shown) throw new Error('page stories come next');
  const size = o.size ?? { width: 1080, height: 1920 }, landscape = size.width > size.height;
  const capture: Capture = landscape && shown.second && !shown.second.viewport.mobile ? shown.second : shown.film;
  const shape: Shape = shapeOf(idea) ?? 'predicament';
  const b = new CutBuilder({ project: p, recipe, name: `${idea.title}`, scope: cutScope(ctx, idea, o.destination, o.variation), size: o.size });
  const top = b.anchorRect(capture.id, 'options', 0)?.[1] ?? 20;
  const cam = { capture, ground: await pageColour(ctx.projectDir, capture, 0, Math.max(2, top - 12)) };
  const said = narrowLines({ idea, shown, shape });
  const voice = await Voice.record(ctx, said, recipe.voice === 'narration', recipe.pace === 'quick' ? 1.08 : 1);
  const beat = b.useBeat();
  const j: Job = { ctx, idea, shape, o, recipe, b, cam, f: new Framer(b, recipe, cam), voice, shown, site: siteName(p), beat: beat ? 60 / beat.bpm : 0.6, evidence: [], covers: [] };
  voice.attach(b);
  const { openings } = await directNarrow(j);
  j.f.paint(b, b.now);
  b.room();
  return finishCut(ctx, { idea, recipe, builder: b, openings, evidence: j.evidence, covers: [{ at: 0, label: 'First frame' }, ...j.covers] });
}
