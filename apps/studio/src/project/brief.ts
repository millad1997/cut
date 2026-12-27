import type { Brief } from '@cut/core';
import { useProject } from '../state/project.ts';

/** Changing a field makes it the user's own, so it stops being shown as an assumption. */
export function setBrief(label: string, change: Partial<Brief>): boolean {
  return useProject.getState().edit(label, (d) => {
    Object.assign(d.brief, change);
    d.brief.assumed = d.brief.assumed.filter((k) => !(k in change));
  });
}
