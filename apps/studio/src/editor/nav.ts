import type { Project } from '@cut/core';
import { navigate, to } from '../router.ts';
import { currentProject, useEditor, useHead } from './state.ts';

/** Timelines that contain this one. */
export function containers(p: Project, seqId: string): string[] {
  return Object.values(p.sequences).filter((s) => s.id !== seqId && (s.openings?.variants.some((v) => v.sequenceId === seqId) || s.tracks.some((t) => t.clips.some((c) => (c.kind === 'sequence' && c.sequenceId === seqId) || (c.kind === 'scene3d' && c.planes.some((x) => x.source.type === 'sequence' && x.source.sequenceId === seqId)))))).map((s) => s.id);
}
export function openTimeline(id: string): void {
  const { seqId, trail, set } = useEditor.getState(), p = currentProject();
  if (!p?.sequences[id] || id === seqId) return;
  const back = trail.indexOf(id), f = useHead.getState().frame, holds = (outer: string, inner: string) => p.sequences[outer].tracks.flatMap((t) => t.clips).find((c) => c.kind === 'sequence' && c.sequenceId === inner);
  // The same moment stays on screen when going in or out.
  const into = holds(seqId, id), from = holds(id, seqId);
  const enterAt = into?.kind === 'sequence' && f >= into.start && f < into.start + into.duration ? f - into.start + into.sourceIn : from?.kind === 'sequence' ? from.start + f - from.sourceIn : 0;
  set({ enterAt, trail: back >= 0 ? trail.slice(0, back) : from ? trail : [...trail, seqId] });
  navigate(to.edit(p.id, id));
}

/** Puts the cursor in a field of the inspector, opening it first when needed. */
export function focusField(name: string, tries = 12): void {
  const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-field="${name}"]:not(:disabled)`);
  if (el) { el.focus(); el.select(); return; }
  useEditor.getState().set({ rightPanel: 'inspector' });
  if (tries) requestAnimationFrame(() => focusField(name, tries - 1));
}
