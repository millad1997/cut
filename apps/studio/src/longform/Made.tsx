/** Cuts made from one select: watch them, approve parts of them, and make the rest again. */
import type { Cut, Project, Sequence } from '@cut/core';
import { EXCERPT_PARTS, keepPart, keptParts, PART_NAME, type Select } from '@cut/footage/long/model.ts';
import { RefreshCw, Scissors } from 'lucide-react';
import { useState } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock } from '../lib/format.ts';
import { cutSeconds, PLATFORM_NAME, progressOf, results } from '../project/model.ts';
import { savedQuality } from '../project/quality.tsx';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, ProgressBar } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { longApi } from './api.ts';
import { change } from './state.ts';

export function Made({ project, select }: { project: Project; select: Select }) {
  const cuts = select.cutIds.flatMap((id) => { const cut = project.cuts.find((c) => c.id === id), sequence = cut && project.sequences[cut.sequenceId]; return cut && sequence ? [{ cut, sequence }] : []; });
  if (!cuts.length) return null;
  return <section className="lf-made" aria-label="Cuts from this select"><h3>Made from it</h3><ul>{cuts.map((c) => <One key={c.cut.id} project={project} {...c} />)}</ul></section>;
}
function One({ project, cut, sequence }: { project: Project; cut: Cut; sequence: Sequence }) {
  const exports = useExports((s) => s.byProject[project.id]), jobs = useProjectJobs(project.id), r = results({ ...project, cuts: [cut] }, exports ?? [])[0], working = progressOf(cut, jobs.filter(isActive)), again = jobs.find((j) => j.input.task === 'again' && j.input.cutId === cut.id), kept = keptParts(sequence), [busy, setBusy] = useState(false), running = !!again && isActive(again);
  const redo = async () => { setBusy(true); try { useJobs.getState().put(await longApi.again(project.id, cut.id, { quality: savedQuality() })); } catch (e) { toastError(e, 'It was not made again.'); } finally { setBusy(false); } };
  return (
    <li className="lf-cut">
      <div className="lf-cut-screen">{r?.file ? <video src={url.file(project.id, r.file.file)} controls playsInline preload="metadata" poster={url.still(project.id, sequence.id, 0, 360, contentHash(project, sequence.id))} aria-label={cut.name} /> : <Picture src={url.still(project.id, sequence.id, 0, 360, contentHash(project, sequence.id))} alt={`First frame of ${cut.name}`} />}{(working || running) && <div className="lf-cut-wait"><ProgressBar value={working?.value ?? again?.progress ?? null} label={working?.label ?? 'Making it again'} /></div>}</div>
      <div className="lf-cut-side">
        <h4>{PLATFORM_NAME[cut.destination]}<span className="mono">{clock(cutSeconds(sequence))}</span>{r?.stale && <em>The video is older than the cut</em>}</h4>
        <fieldset><legend>Approved, keep as it is</legend>{EXCERPT_PARTS.map((k) => <Checkbox key={k} label={PART_NAME[k]} checked={kept.includes(k)} disabled={running} onChange={(on) => change(`${on ? 'Approve' : 'Free'} ${PART_NAME[k].toLowerCase()}`, (d) => keepPart(d, sequence.id, k, on))} />)}</fieldset>
        {kept.includes('trims') && (kept.includes('captions') || kept.includes('framing')) && <p className="quiet">Subtitles and framing sit on the edit points, so those are held too.</p>}
        <div className="lf-cut-do"><Button size="sm" busy={busy || running} disabled={kept.length === EXCERPT_PARTS.length} onClick={() => void redo()}><RefreshCw size={13} />{kept.length ? 'Make the rest again' : 'Make it again'}</Button><a className="btn plain sm" href={to.edit(project.id, sequence.id)}><Scissors size={13} />Editor</a></div>
        {again?.state === 'done' && typeof again.result?.summary === 'string' && <p className="lf-cut-note">{again.result.summary}</p>}
      </div>
    </li>
  );
}
