/** What the project settings show: a way into learned looks, and the looks this project already has. */
import type { Project } from '@cut/core';
import { lazy, Suspense } from 'react';
import { Sparkle } from 'lucide-react';
import { useProject } from '../state/project.ts';
import { Button } from '../ui/index.tsx';
import { useLooks } from './store.ts';

const LooksDialog = lazy(async () => ({ default: (await import('./LooksDialog.tsx')).LooksDialog }));

/** Label and one line about each learned look, for the list of looks in the brief. Damaged ones are left out. */
export const savedLooks = (p: Project | undefined): { id: string; label: string; blurb: string }[] => Object.entries(p?.looks ?? {}).flatMap(([id, l]) => { const v = l as { label?: unknown; blurb?: unknown; type?: unknown }; return v?.type && typeof v.label === 'string' ? [{ id, label: v.label, blurb: typeof v.blurb === 'string' ? v.blurb : '' }] : []; });

export function LooksEntry() {
  const some = savedLooks(useProject((s) => s.payload?.project)).length > 0;
  return <Button size="sm" onClick={() => useLooks.getState().show(some ? '' : 'new')}><Sparkle size={13} />{some ? 'Adjust learned looks' : 'Learn a look from references'}</Button>;
}
/** The window itself. It is mounted on its own, because the popover that holds the entry closes as soon as something else is clicked. */
export function LooksHost({ project }: { project: Project }) {
  const open = useLooks((s) => s.open);
  return open === null ? null : <Suspense fallback={null}><LooksDialog project={project} /></Suspense>;
}
