/** The original and its one-change alternate, side by side, with the prediction that was written down before either was compared. */
import { framesToSec, type Cut, type ExportRecord, type Project } from '@cut/core';
import { Check, Pause, Play, Scissors } from 'lucide-react';
import { createRef, useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { savedQuality } from '../project/MakeBar.tsx';
import { cutSeconds, PLATFORM_NAME, results } from '../project/model.ts';
import { Phone, type PhoneHandle } from '../project/Phone.tsx';
import { navigate, to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, Dialog, Note, ProgressBar } from '../ui/index.tsx';
import { insightsApi } from './api.ts';
import { useProjectById } from './parts.tsx';
import { useInsights, type Sheet } from './state.ts';
import { at } from './words.ts';

export function Versions({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'versions' }>; onClose(): void }) {
  const project = useProjectById(sheet.projectId), exports = useExports((s) => s.byProject[sheet.projectId]), jobs = useProjectJobs(sheet.projectId), outcome = useInsights((s) => s.data?.outcomes.find((o) => o.cutId === sheet.cutId));
  useEffect(() => { useExports.getState().load(sheet.projectId).catch((e) => toastError(e, 'The finished files could not be listed.')); }, [sheet.projectId]);
  const alt = project?.cuts.find((c) => c.id === sheet.cutId), base = project?.cuts.find((c) => c.id === alt?.derivedFrom?.cutId);
  if (!project) return <Dialog title="Side by side" onClose={onClose}><p className="quiet" aria-busy>Opening the project</p></Dialog>;
  if (!alt) return <Dialog title="Side by side" onClose={onClose}><Note>This alternate is no longer in the project. It was probably undone.</Note></Dialog>;
  const p = outcome?.prediction;
  return (
    <Dialog title={sheet.made ? 'Alternate made' : 'Side by side'} width={900} onClose={onClose} foot={<>
      {sheet.made && useProject.getState().payload?.project.id === project.id && <Button tone="plain" onClick={() => { void useProject.getState().undo(); onClose(); }}>Undo</Button>}
      <span className="spacer" />
      <Button onClick={() => { onClose(); navigate(to.edit(project.id, alt.sequenceId)); }}><Scissors size={13} />Open in the editor</Button><Button tone="light" onClick={onClose}>Done</Button></>}>
      <div className="ap-twoup">
        <p className="ap-twoup-change"><Check size={15} aria-hidden /><span><b>One change.</b> {alt.derivedFrom?.change} Everything else is the same as the original.</span></p>
        <Pair project={project} base={base} alt={alt} exports={exports ?? []} job={jobs.find((j) => j.kind === 'insight' && isActive(j) && (j.input.cutIds as string[]).includes(alt.id))} compareAt={p ? [p.before.sec, p.after.sec] : null} />
        <section className="ap-predicts"><h3>What to look for after posting both</h3>
          <p>{p?.text ?? alt.derivedFrom?.prediction}</p>
          {p && <p>{p.reverseIf}</p>}
          {p && <p className="quiet">{p.caveat}</p>}
        </section>
        {alt.warnings.length > 0 && <ul className="ap-drop-notes">{alt.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
      </div>
    </Dialog>
  );
}

function Pair({ project, base, alt, exports, job, compareAt }: { project: Project; base?: Cut; alt: Cut; exports: ExportRecord[]; job?: ReturnType<typeof useProjectJobs>[number]; compareAt: [number, number] | null }) {
  const all = useMemo(() => results(project, exports), [project, exports]), pair = [base, alt].filter((c) => !!c).map((c) => ({ cut: c, r: all.find((x) => x.cut.id === c.id)! })).filter((x) => x.r);
  const phones = useRef([createRef<PhoneHandle>(), createRef<PhoneHandle>()]), [playing, setPlaying] = useState(false), [busy, setBusy] = useState(false);
  const missing = pair.filter((x) => !x.r.file || x.r.stale), both = pair.length === 2 && !missing.length;
  const make = async () => { setBusy(true); try { useJobs.getState().put(await insightsApi.makeVersions(project.id, missing.map((x) => x.cut.id), savedQuality())); } catch (e) { toastError(e, 'The versions were not started.'); } finally { setBusy(false); } };
  const over = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(over.current), []);
  const from = (sec: [number, number]) => {
    phones.current.forEach((r, i) => { r.current?.seek(Math.max(0, sec[i])); r.current?.play(); });
    setPlaying(true); clearTimeout(over.current);
    over.current = setTimeout(() => setPlaying(false), Math.max(...pair.map((x, i) => cutSeconds(x.r.sequence) - Math.max(0, sec[i]))) * 1000);
  };
  const pause = () => { phones.current.forEach((r) => r.current?.pause()); setPlaying(false); };
  return (
    <>
      <ul className="ap-pair-phones">{pair.map(({ cut, r }, i) => {
        const seq = r.sequence, mark = compareAt?.[cut.id === alt.id ? 1 : 0], paid = cut.promise ? framesToSec(cut.promise.paidAtFrame, seq.fps) : null, stage = job?.stages.find((s) => s.id === cut.id), usable = r.file && !r.stale;
        const marks = [...(mark !== undefined ? [{ sec: Math.min(mark, cutSeconds(seq)), label: 'Compare here' }] : []), ...(paid !== null ? [{ sec: paid, label: 'Result' }] : [])];
        return (
          <li key={cut.id}>
            <h3>{cut.id === alt.id ? 'Alternate' : 'Original'}<span className="mono">{at(cutSeconds(seq))}</span></h3>
            <Phone ref={phones.current[i]} id={`v-${cut.id}`} label={`${cut.id === alt.id ? 'Alternate' : 'Original'}, ${PLATFORM_NAME[cut.destination]}`} destination={cut.destination} aspect={seq.width / seq.height} seconds={cutSeconds(seq)} src={usable ? url.file(project.id, r.file!.file) : undefined} marks={marks}
              poster={url.still(project.id, seq.id, mark !== undefined ? Math.min(seq.duration - 1, Math.round((mark * seq.fps.num) / seq.fps.den)) : 0, 540, contentHash(project, seq.id))}>
              {!usable && <span className="phone-tag">{mark !== undefined ? `Still frame at ${at(mark)}` : 'Still frame'}</span>}
              {stage && stage.state !== 'done' && <div className="phone-wait"><div><p>{stage.state === 'running' ? 'Making the video' : 'Next in line'}{stage.progress ? <span className="mono"> {Math.round(stage.progress * 100)}%</span> : null}</p><ProgressBar value={stage.state === 'running' ? stage.progress ?? null : 0} label="Making the video" /></div></div>}
            </Phone>
          </li>
        );
      })}</ul>
      {!base && <Note>The original cut is no longer in the project, so there is nothing to put beside this one.</Note>}
      <div className="ap-pair-bar">
        {missing.length > 0 && !job && <Button tone="light" busy={busy} onClick={() => void make()}>{missing.length === 2 ? 'Make both videos' : `Make the ${missing[0].cut.id === alt.id ? 'alternate' : 'original'}’s video`}</Button>}
        {both && <Button onClick={() => (playing ? pause() : from([0, 0]))}>{playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}{playing ? 'Pause both' : 'Play both'}</Button>}
        {both && compareAt && <Button onClick={() => from([compareAt[0] - 3, compareAt[1] - 3])}>Play both into the moment to compare</Button>}
        {missing.length > 0 && <p className="quiet">{job ? 'You can close this. The videos also appear with your other cuts.' : 'Compare the stills now, or make the videos to watch them together.'}</p>}
      </div>
    </>
  );
}
