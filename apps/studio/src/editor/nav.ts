import type { Project } from '@cut/core';
import { navigate, to } from '../router.ts';
import { currentProject, useEditor } from './state.ts';

/** Timelines that contain this one. */
export function containers(p: Project, seqId: string): string[] {
  return Object.values(p.sequences).filter((s) => s.id !== seqId && (s.openings?.variants.some((v) => v.sequenceId === seqId) || s.tracks.some((t) => t.clips.some((c) => (c.kind === 'sequence' && c.sequenceId === seqId) || (c.kind === 'scene3d' && c.planes.some((x) => x.source.type === 'sequence' && x.source.sequenceId === seqId)))))).map((s) => s.id);
}
export function openTimeline(id: string): void {
  const { seqId, trail, set } = useEditor.getState(), p = currentProject();
  if (!p?.sequences[id] || id === seqId) return;
  const back = trail.indexOf(id);
  set({ trail: back >= 0 ? trail.slice(0, back) : [...trail, seqId] });
  navigate(to.edit(p.id, id));
}

/** Puts the cursor in a field of the inspector, opening it first when needed. */
export function focusField(name: string): void {
  useEditor.getState().set({ rightPanel: 'inspector' });
  requestAnimationFrame(() => requestAnimationFrame(() => { const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${name}"]`); el?.focus(); el?.select?.(); }));
}
