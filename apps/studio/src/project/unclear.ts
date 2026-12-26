/** Words CUT could not make out are shown as [unclear] or [name] in subtitles and titles. They need a person, once per word. */
import { framesToSec, setCaptionText, walk, type Cut, type Project } from '@cut/core';

export const GAP = /\[(unclear|name)\]/;
export interface Gap { text: string; kind: 'unclear' | 'name'; /** Seconds into the cut, for listening to it. */ at: number }

/** Each sentence with a gap, once, however many openings repeat it. */
export function gapsIn(p: Project, cut: Cut): Gap[] {
  const seq = p.sequences[cut.sequenceId], found = new Map<string, Gap>();
  if (!seq) return [];
  const look = (id: string, active: boolean) => walk(p, id, (c, _t, _s, _o, from) => {
    if (c.kind !== 'caption' && c.kind !== 'text') return;
    const m = GAP.exec(c.text);
    if (m && !found.has(c.text)) found.set(c.text, { text: c.text, kind: m[1] as Gap['kind'], at: active ? framesToSec(from, seq.fps) : 0 });
  });
  look(cut.sequenceId, true);
  for (const v of seq.openings?.variants ?? []) if (v.id !== seq.openings!.active) look(v.sequenceId, false);
  return [...found.values()].sort((a, b) => a.at - b.at);
}

/** Puts the word in everywhere the same sentence appears in this cut: the body, every opening, subtitles and titles. */
export function fillGap(p: Project, cut: Cut, gap: Gap, word: string): void {
  const seq = p.sequences[cut.sequenceId], next = gap.text.replace(GAP, () => word.trim());
  for (const id of new Set([cut.sequenceId, ...(seq.openings?.variants.map((v) => v.sequenceId) ?? [])])) {
    const s = p.sequences[id];
    for (const t of s?.tracks ?? []) for (const c of t.clips) {
      if ((c.kind !== 'caption' && c.kind !== 'text') || c.text !== gap.text) continue;
      if (c.kind === 'caption') setCaptionText(s, c.id, next); else { c.text = next; c.spans = []; }
    }
  }
}
