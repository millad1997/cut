import { framesToSec, type Job, type Project } from '@cut/core';
import { Pause, Play } from 'lucide-react';
import { createRef, useRef, useState, type RefObject } from 'react';
import { clock, dayTime } from '../lib/format.ts';
import { Button, Segmented } from '../ui/index.tsx';
import { SplitName } from '../ui/SplitName.tsx';
import { CompareOpenings } from './CompareOpenings.tsx';
import { CutActions, revealFile } from './CutActions.tsx';
import { ASPECTS, Checks, Direction, Files, type Aspect } from './Facts.tsx';
import { GuidesControl } from './Guides.tsx';
import { cutSeconds, PLATFORM_NAME, type Result } from './model.ts';
import { Openings } from './Openings.tsx';
import type { PhoneHandle } from './Phone.tsx';
import { Post } from './Post.tsx';
import { Unclear } from './Unclear.tsx';
import { Screen } from './Screen.tsx';

export { copyText } from './Facts.tsx';

/** Names a batch by the cut that was there first. The one in front changes when the next arrives, and every player would start over. */
const firstMade = (b: Result[]): string => b.reduce((a, r) => (r.cut.createdAt < a.cut.createdAt ? r : a)).cut.id;

export function Results({ project, batches, jobs }: { project: Project; batches: Result[][]; jobs: Job[] }) {
  const list = batches.flat();
  const [aspect, setAspect] = useState<Aspect>('direction');
  const [all, setAll] = useState(false);
  const phones = useRef(new Map<string, RefObject<PhoneHandle | null>>());
  const phoneOf = (id: string) => { let r = phones.current.get(id); if (!r) phones.current.set(id, (r = createRef<PhoneHandle>())); return r; };
  const making = jobs.filter((j) => j.kind === 'make');
  if (!list.length) return making.length ? <section className="results"><header className="section-head"><h2>Your cuts</h2></header><p className="empty">Each cut appears here as soon as it can be played. You can leave this page; CUT keeps working.</p></section> : null;

  const playAll = () => { for (const r of list) { const p = phoneOf(r.cut.id).current; if (all) p?.pause(); else p?.play(); } setAll(!all); };
  return (
    <section className="results" aria-labelledby="results-title">
      <header className="section-head">
        <h2 id="results-title">Your cuts</h2>
        <Segmented size="sm" label="Show under each cut" value={aspect} onChange={setAspect} options={ASPECTS} />
        <span className="spacer" />
        {list.some((r) => r.file) && <Button size="sm" tone="plain" onClick={playAll}>{all ? <Pause size={13} /> : <Play size={13} />}{all ? 'Pause all' : 'Play all'}</Button>}
        <GuidesControl />
      </header>
      {batches.map((batch, i) => (
        <div key={firstMade(batch)} className="batch">
          {batches.length > 1 && <p className="batch-when">{i ? 'Made' : 'Newest, made'} {dayTime(batch[0].cut.createdAt)}</p>}
          <ul className="cuts">{batch.map((r) => <CutColumn key={r.cut.id} project={project} r={r} aspect={aspect} jobs={jobs} phone={phoneOf(r.cut.id)} />)}</ul>
        </div>
      ))}
    </section>
  );
}

function CutColumn({ project, r, aspect, jobs, phone }: { project: Project; r: Result; aspect: Aspect; jobs: Job[]; phone: RefObject<PhoneHandle | null> }) {
  const { cut, sequence, file } = r;
  const [comparing, setComparing] = useState(false);
  const seconds = cutSeconds(sequence), paid = cut.promise ? framesToSec(cut.promise.paidAtFrame, sequence.fps) : null;

  return (
    <li className="cut" id={`cut-${cut.id}`} tabIndex={-1}>
      <header className="cut-head"><h3>{PLATFORM_NAME[cut.destination]}{cut.derivedFrom && <span className="tag">Alternate</span>}</h3><span className="mono">{clock(seconds)}</span>{cut.derivedFrom ? <p><SplitName name={cut.name} tail={cut.name.slice(cut.name.lastIndexOf(' · '))} /></p> : <p className="clamp-1" title={cut.name}>{cut.name}</p>}</header>
      <Screen project={project} r={r} jobs={jobs} phone={phone} />
      {sequence.openings && sequence.openings.variants.length > 1 && <Openings project={project} r={r} onCompare={() => setComparing(true)} />}
      <Unclear project={project} cut={cut} onPlay={(t) => { phone.current?.seek(t); phone.current?.play(); }} />
      <CutActions project={project} r={r} />
      <div className="cut-facts">
        {aspect === 'direction' && <Direction project={project} r={r} paid={paid} onPlay={(t) => { phone.current?.seek(t); phone.current?.play(); }} />}
        {aspect === 'post' && <Post project={project} cut={cut} />}
        {aspect === 'checks' && <Checks project={project} cut={cut} file={file} fps={sequence.fps.num / sequence.fps.den} onSeek={(t) => phone.current?.seek(t)} />}
        {aspect === 'files' && <Files project={project} r={r} onReveal={() => void revealFile(project.id, file!.id)} />}
      </div>
      {comparing && <CompareOpenings project={project} r={r} onClose={() => setComparing(false)} />}
    </li>
  );
}
