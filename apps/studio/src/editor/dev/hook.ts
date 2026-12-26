/** Lets browser tests ask where things are on the timeline canvas. Loaded by the development server only. */
import { player } from '../engine/player.ts';
import { currentSequence, useEditor, useHead } from '../state.ts';
import { useProject } from '../../state/project.ts';
import { lanesOf, TOP } from '../timeline/layout.ts';

const clips = () => currentSequence()?.tracks.flatMap((t) => t.clips) ?? [];
export const hook = {
  editor: () => useEditor.getState(), head: () => useHead.getState(), project: () => useProject.getState(), player, sequence: currentSequence, clips,
  /** Page position of a point in a clip: `along` 0..1, or frames from its start when `frames` is set. */
  spot(id: string, along = 0.5, frames?: number): { x: number; y: number } | null {
    const seq = currentSequence(), box = document.querySelector('[data-testid=timeline]')?.getBoundingClientRect(), { left, scale } = useEditor.getState();
    if (!seq || !box) return null;
    for (const l of lanesOf(seq)) { const c = l.track.clips.find((x) => x.id === id); if (c) return { x: box.left + (c.start + (frames ?? c.duration * along) - left) * scale, y: box.top + TOP + l.y + l.h * 0.7 }; }
    return null;
  },
  ruler(frame: number): { x: number; y: number } { const box = document.querySelector('[data-testid=timeline]')!.getBoundingClientRect(), { left, scale } = useEditor.getState(); return { x: box.left + (frame - left) * scale, y: box.top + 12 }; },
};
