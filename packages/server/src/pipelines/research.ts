import { UserError } from '../errors.ts';
import type { TaskSpec } from '../jobs.ts';
import { loadResearch, saveResearch, type Kit } from './shared.ts';

export type ResearchInput = { action: 'now'; /** Whether projects made from now on research too. Left out, that choice stays as it is. */ newProjects?: boolean } | { action: 'freeze' | 'unfreeze' | 'off' } | { action: 'import'; urls?: string[]; notes?: string; csv?: string; screenshots?: string[]; platform?: string };
const LABELS = { now: 'Checking what is moving in this topic', freeze: 'Freezing this research', unfreeze: 'Unfreezing this research', off: 'Turning research off', import: 'Reading your references' };

export const researchTask = (kit: Kit): TaskSpec => ({
  lane: 'light', resumable: false,
  async run(t) {
    const input = t.input as unknown as ResearchInput;
    t.stages([{ id: input.action, label: LABELS[input.action] }]);
    await t.step(input.action, async (onProgress) => {
      const { project, dir } = await kit.store.read(t.projectId);
      const known = await loadResearch(dir, project);
      const setting = (value: 'on' | 'off') => kit.store.change(t.projectId, `Turn research ${value}`, (d) => { d.settings.research = value; }, { origin: 'system', undoable: false });

      if (input.action === 'off') { await setting('off'); return; }
      if (input.action === 'freeze' || input.action === 'unfreeze') {
        if (!known) throw new UserError('There is no research in this project yet.', { hint: 'Use Research now first.', retryable: false });
        await saveResearch(kit, t.projectId, { ...known, frozen: input.action === 'freeze' });
        return;
      }
      if (input.action === 'import') {
        const { importResearch } = await kit.services.use('research', 'importResearch');
        await saveResearch(kit, t.projectId, await importResearch({ project, projectDir: dir, previous: known, urls: input.urls ?? [], notes: input.notes ?? '', csv: input.csv ?? '', screenshots: input.screenshots ?? [], ...(input.platform && { platform: input.platform }), signal: t.signal, onProgress }));
        return;
      }
      if (project.brief.confidential) throw new UserError('This project is marked confidential, so nothing about it is sent to public sources.', { hint: 'Turn that off in the brief, or import references yourself.', retryable: false });
      if (known?.frozen) throw new UserError('This research is frozen.', { hint: 'Unfreeze it first if you want a new snapshot.', retryable: false });
      const { runResearch } = await kit.services.use('research', 'runResearch');
      // Pressing the button is the permission for this project. Others follow only when that was chosen as well.
      const { project: now } = await setting('on');
      if (input.action === 'now' && input.newProjects !== undefined) kit.prefs.set('research', input.newProjects ? 'on' : 'off');
      await saveResearch(kit, t.projectId, await runResearch({ project: now, projectDir: dir, signal: t.signal, onProgress }));
    });
  },
});
