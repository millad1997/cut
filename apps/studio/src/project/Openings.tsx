import type { Project } from '@cut/core';
import { useState } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import type { Result } from './model.ts';

export async function useOpening(projectId: string, cutId: string, variantId: string): Promise<void> {
  await api.switchOpening(projectId, cutId, variantId);
  await useProject.getState().refresh();
}

/** The openings of one cut, shown by their real first frames. The rest of the cut stays exactly the same. */
export function Openings({ project, r, onCompare }: { project: Project; r: Result; onCompare(): void }) {
  const o = r.sequence.openings!;
  const [busy, setBusy] = useState('');
  const pick = async (id: string) => { setBusy(id); try { await useOpening(project.id, r.cut.id, id); } catch (e) { toastError(e, 'The opening was not switched.'); } finally { setBusy(''); } };
  return (
    <div className="openings">
      <div className="openings-row" role="radiogroup" aria-label={`Opening of ${r.cut.name}`}>
        {o.variants.map((v, i) => (
          <button key={v.id} type="button" role="radio" aria-checked={o.active === v.id} aria-busy={busy === v.id} className={cx(busy === v.id && 'busy')} title={`${v.label}. ${v.hypothesis}`} disabled={!!busy} onClick={() => o.active !== v.id && void pick(v.id)}>
            <Picture src={url.still(project.id, v.sequenceId, 0, 120, contentHash(project, v.sequenceId))} alt="" loading="lazy" fallback={<i className="no-picture" />} />
            <span><b className="mono">{'ABCDEF'[i]}</b><span className="clamp-2">{v.label}</span></span>
          </button>
        ))}
      </div>
      <Button size="sm" tone="plain" aria-label={`Compare openings of ${r.cut.name}`} onClick={onCompare}>Compare openings</Button>
    </div>
  );
}
