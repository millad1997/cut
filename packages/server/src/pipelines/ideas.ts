import type { TaskSpec } from '../jobs.ts';
import { proposeIdeas, refreshResearch, type Kit } from './shared.ts';

export const ideasTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    t.stages([{ id: 'research', label: 'Checking what is moving in this topic', weight: 1 }, { id: 'ideas', label: 'Finding stories', weight: 2 }]);
    const { project } = await kit.store.read(t.projectId);
    const waiting = project.ideas.filter((i) => i.status === 'proposed');
    if (waiting.length && !t.input.refresh) {
      t.skip('research', 'Not needed');
      t.skip('ideas', 'There are already ideas to choose from');
      t.result({ ideas: waiting.length });
      return;
    }
    await refreshResearch(kit, t, 'research', true);
    await proposeIdeas(kit, t, 'ideas');
  },
});
