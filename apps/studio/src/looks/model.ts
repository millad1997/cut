/** Questions the looks panel asks about a project, and the edits it makes. */
import type { Cut, Project } from '@cut/core';
import { stableStringify } from '@cut/core';
import { adjustLook, learnedOf, resolveLook, type LearnedLook, type LookChange } from '@cut/reference/look.ts';
import type { StyledRecord } from '@cut/reference/apply.ts';
import { useProject } from '../state/project.ts';

export const learnedLook = (p: Project, id: string): LearnedLook | null => { const raw = p.looks[id] as { label?: string } | undefined, learned = learnedOf(raw); return raw && learned ? ({ ...(raw as object), id, label: raw.label ?? 'Learned look', learned } as LearnedLook) : null; };
export const learnedLooks = (p: Project): LearnedLook[] => Object.keys(p.looks).map((id) => learnedLook(p, id)).filter((l) => l !== null).sort((a, b) => b.learned.createdAt.localeCompare(a.learned.createdAt));
export const styledRecords = (p: Project): Record<string, StyledRecord> => (p.settings.styled ?? {}) as Record<string, StyledRecord>;

/** Replaces only the parts that changed, so an undo step stays small. */
function put(label: string, look: LearnedLook): void {
  useProject.getState().edit(label, (d) => {
    const now = d.looks[look.id] as Record<string, unknown> | undefined;
    if (!now) return;
    for (const k of new Set([...Object.keys(now), ...Object.keys(look)])) { const v = (look as unknown as Record<string, unknown>)[k]; if (stableStringify(now[k]) !== stableStringify(v)) { if (v === undefined) delete now[k]; else now[k] = v; } }
  });
}
export const changeLook = (look: LearnedLook, change: LookChange, label: string): void => put(label, adjustLook(look, change));
export const putLook = (look: LearnedLook, label: string): void => put(label, look);
export const renameLook = (look: LearnedLook, name: string): void => { if (name.trim() && name.trim() !== look.label) put(`Rename look to ${name.trim()}`, resolveLook({ id: look.id, label: name.trim().slice(0, 80), learned: look.learned })); };
/** New cuts would fail in a look that is gone, so the brief lets go of it at the same time. */
export const deleteLook = (look: LearnedLook): void => { useProject.getState().edit(`Delete the look ${look.label}`, (d) => { delete d.looks[look.id]; if (d.brief.look === look.id) d.brief.look = 'auto'; }); };
export const useForNewCuts = (id: string): void => { useProject.getState().edit('Change look', (d) => { d.brief.look = id; d.brief.assumed = d.brief.assumed.filter((k) => k !== 'look'); }); };

export interface Pair { original: Cut; styled: Cut | null; record: StyledRecord | null; /** The look was changed after the copy was made. */ behind: boolean }
/** Every cut that can be shown in this look, with its styled copy if there is one. */
export function pairs(p: Project, look: LearnedLook): Pair[] {
  const styled = styledRecords(p);
  return p.cuts.filter((c) => !styled[c.id] && p.sequences[c.sequenceId]).map((original) => {
    const id = Object.keys(styled).findLast((k) => styled[k].from === original.id && styled[k].look === look.id), copy = id ? (p.cuts.find((c) => c.id === id) ?? null) : null;
    return { original, styled: copy, record: copy ? styled[copy.id] : null, behind: !!copy && look.learned.updatedAt > copy.createdAt };
  });
}
