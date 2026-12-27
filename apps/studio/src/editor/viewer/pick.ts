import { select } from '../commands.ts';
import { player } from '../engine/player.ts';
import { currentProject, currentSequence, useEditor, useHead } from '../state.ts';
import { clipAt } from './stage.ts';

/** Selects the topmost clip at a point on screen. Clicking the selected clip again keeps it. */
export function pickAt(clientX: number, clientY: number): void {
  const p = currentProject(), seq = currentSequence(), r = document.querySelector('[data-testid=preview]')?.getBoundingClientRect();
  if (!p || !seq || !r) return;
  const x = ((clientX - r.left) / r.width) * seq.width, y = ((clientY - r.top) / r.height) * seq.height;
  const id = x < 0 || y < 0 || x > seq.width || y > seq.height ? null : clipAt(p, seq, useHead.getState().frame, x, y, player().host);
  if (id && useEditor.getState().selection.includes(id)) return;
  select(id ? [id] : []);
}
