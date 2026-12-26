import { applyPatches, enablePatches, produceWithPatches, setAutoFreeze, type Patch } from 'immer';
import type { Project } from './schema.ts';

enablePatches();
setAutoFreeze(false);

export type { Patch };
export interface Change { label: string; patches: Patch[]; inverse: Patch[] }

/** Runs an edit against a project and returns the new project plus an undoable change. Nothing is modified if the recipe throws. */
export function edit(project: Project, label: string, recipe: (draft: Project) => void): { project: Project; change: Change } {
  const [next, patches, inverse] = produceWithPatches(project, (d) => { recipe(d as Project); });
  return { project: next as Project, change: { label, patches, inverse } };
}
export const applyChange = (p: Project, patches: Patch[]): Project => applyPatches(p, patches) as Project;

/** Client and server both keep one of these. `rev` counts applied changes and is how they detect divergence. */
export interface HistoryEntry extends Change { id: string; at: string; origin: 'user' | 'chat' | 'director' | 'insights' | 'system' }
