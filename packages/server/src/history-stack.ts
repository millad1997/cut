/** The undo and redo stacks of one project, as plain data so they can be saved, reloaded and replayed exactly. */
import type { HistoryEntry, Patch } from '@cut/core';

export interface Stacks { undo: HistoryEntry[]; redo: HistoryEntry[] }
const MAX_ENTRIES = 300;
const MAX_BYTES = 24 * 1024 * 1024;

const sizes = new WeakMap<HistoryEntry, number>();
const sizeOf = (e: HistoryEntry): number => { let n = sizes.get(e); if (n === undefined) { n = JSON.stringify(e).length; sizes.set(e, n); } return n; };

/** Oldest entries go first, by count and by size; the newest always stays so the last change can be undone. */
function trim(list: HistoryEntry[]): HistoryEntry[] {
  let bytes = 0, from = list.length;
  while (from > 0 && list.length - from < MAX_ENTRIES) { bytes += sizeOf(list[from - 1]); if (bytes > MAX_BYTES && from < list.length) break; from--; }
  return from === 0 ? list : list.slice(from);
}
export const push = (s: Stacks, e: HistoryEntry): Stacks => ({ undo: trim([...s.undo, e]), redo: [] });
export const undone = (s: Stacks): Stacks => ({ undo: s.undo.slice(0, -1), redo: [...s.redo, s.undo[s.undo.length - 1]] });
export const redone = (s: Stacks): Stacks => ({ undo: [...s.undo, s.redo[s.redo.length - 1]], redo: s.redo.slice(0, -1) });

/** Two edits collide when one contains the other, or when both reach into the same array, whose positions may have moved. */
function collide(a: Patch['path'], b: Patch['path']): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    const index = (v: string | number) => typeof v === 'number' || v === 'length';
    return index(a[i]) && index(b[i]);
  }
  return true;
}
/**
 * Background results (a finished proxy, a transcript) normally stay off the undo stack: undoing a trim should not first
 * undo an analysis. That is only safe while no saved step points at the same data.
 */
export function collidesWithHistory(s: Stacks, patches: Patch[]): boolean {
  return [...s.undo, ...s.redo].some((e) => [...e.patches, ...e.inverse].some((p) => patches.some((q) => collide(p.path, q.path))));
}
