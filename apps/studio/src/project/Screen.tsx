import { framesToSec, type Job, type Project } from '@cut/core';
import { useMemo, type RefObject } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, ProgressBar } from '../ui/index.tsx';
import { defaultSettings } from './ExportDialog.tsx';
import { cutSeconds, PLATFORM_NAME, progressOf, type Result } from './model.ts';
import { Phone, type PhoneHandle } from './Phone.tsx';

/** The video itself: the finished file, how far it is, or a way to make it; and a word when it no longer shows the cut as it is. */
export function Screen({ project, r, jobs, phone }: { project: Project; r: Result; jobs: Job[]; phone: RefObject<PhoneHandle | null> }) {
  const { cut, sequence, file } = r, working = progressOf(cut, jobs), percent = working?.value ? <span className="mono"> {Math.round(working.value * 100)}%</span> : null;
  const paid = cut.promise ? framesToSec(cut.promise.paidAtFrame, sequence.fps) : null, handoff = sequence.openings ? framesToSec(sequence.openings.handoff, sequence.fps) : null;
  const marks = useMemo(() => [...(handoff ? [{ sec: handoff, label: 'Body starts' }] : []), ...(paid !== null ? [{ sec: paid, label: 'Payoff' }] : [])], [handoff, paid]);
  const aspect = sequence.width / sequence.height, poster = url.still(project.id, sequence.id, 0, aspect > 1 ? 960 : 540, contentHash(project, sequence.id));
  const make = async () => { try { useJobs.getState().put(await api.render(project.id, { sequenceId: sequence.id, cutId: cut.id, settings: defaultSettings() })); } catch (e) { toastError(e, 'The video was not started.'); } };
  return (
    <div className="cut-screen">
      <Phone ref={phone} id={cut.id} label={`${PLATFORM_NAME[cut.destination]}, ${cut.name}`} destination={cut.destination} aspect={aspect} seconds={cutSeconds(sequence)} src={file && url.file(project.id, file.file)} poster={poster} marks={marks} loop={cut.ideaId === 'film:hero-loop'}>
        {!file && <div className="phone-wait">{working ? <div><p>{working.label}{percent}</p><ProgressBar value={working.value} label={working.label} /></div> : <Button tone="light" aria-label={`Make the video of ${cut.name}`} onClick={() => void make()}>Make the video</Button>}</div>}
      </Phone>
      {r.stale && <div className="stale">{working ? <><p>{working.label}{percent}</p><ProgressBar value={working.value} label={working.label} /></> : <><p>{r.stale === 'opening' ? 'This video still has another opening.' : 'This video may differ from the cut as it is now.'}</p><Button size="sm" aria-label={`Make it again, ${cut.name}`} onClick={() => void make()}>Make it again</Button></>}</div>}
    </div>
  );
}
