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

let waiting = 0;
/** True for the moment between asking for a field and it being there, when typing must not trigger shortcuts. */
export const isWaitingForField = (): boolean => waiting > 0;
/** Puts the cursor in a field of the selected clip, opening the inspector first when needed. */
export function focusField(name: string): void {
  const id = useEditor.getState().selection[0], turn = ++waiting;
  if (!id) { waiting = 0; return; }
  useEditor.getState().set({ rightPanel: 'inspector' });
  const until = performance.now() + 1500;
  const look = () => {
    if (turn !== waiting) return;
    const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-clip="${id}"] [data-field="${name}"]:not(:disabled)`);
    if (el) { el.focus(); el.select(); }
    if (el || performance.now() > until) waiting = 0; else requestAnimationFrame(look);
  };
  look();
}
