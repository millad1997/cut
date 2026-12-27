import type { TaskSpec } from '../jobs.ts';
import { filmTask } from './film.ts';
import { ideasTask } from './ideas.ts';
import { versionsTask } from './insights.ts';
import { liveTask } from './live.ts';
import { longformTasks } from './longform.ts';
import { makeTask } from './make.ts';
import { mediaTask, proxyTask } from './media.ts';
import { modelTask } from './model.ts';
import { recaptureTask } from './recapture.ts';
import { openingTask, renderTask } from './render.ts';
import { referenceTask, styleTask } from './reference.ts';
import { researchTask } from './research.ts';
import type { Kit } from './shared.ts';
import { siteTask } from './site.ts';
import { voiceoverTask } from './voiceover.ts';

export const allTasks = (kit: Kit): Record<string, TaskSpec> => ({
  site: siteTask(kit), media: mediaTask(kit), proxy: proxyTask(kit), ideas: ideasTask(kit), make: makeTask(kit),
  render: renderTask(kit), opening: openingTask(kit), recapture: recaptureTask(kit), research: researchTask(kit), model: modelTask(kit), live: liveTask(kit), film: filmTask(kit), reference: referenceTask(kit), style: styleTask(kit), versions: versionsTask(kit), voiceover: voiceoverTask(kit), ...longformTasks(kit),
});
