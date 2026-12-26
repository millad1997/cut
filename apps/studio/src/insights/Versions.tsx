/** The original and its one-change alternate, side by side, with the prediction that was written down before either was compared. */
import { framesToSec, type Cut, type ExportRecord, type Project } from '@cut/core';
import { Check, Pause, Play, Scissors } from 'lucide-react';
import { createRef, useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { savedQuality } from '../project/MakeBar.tsx';
import { cutSeconds, PLATFORM_NAME } from '../project/model.ts';
import { Phone, type PhoneHandle } from '../project/Phone.tsx';
import { navigate, to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { isActive, useJobs, useProjectJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, Dialog, Note, ProgressBar } from '../ui/index.tsx';
import { insightsApi } from './api.ts';
import { isVideo, useProjectById } from './parts.tsx';
import { useInsights, useRecord, type Sheet } from './state.ts';
import { stillOf, useEdit } from './useEdit.ts';
import { at } from './words.ts';

/** One side of the comparison: a cut inside the project it is read from, which for the original may be the copy kept when it was posted. */
interface Side { cut: Cut; project: Project; label: string; file?: ExportRecord; still(frame: number): string; /** Can still be rendered, because the project holds exactly this edit. */ here: boolean }
const fileOf = (exports: ExportRecord[], p: Project, c: Cut) => exports.find((e) => isVideo(e) && e.sequenceId === c.sequenceId && e.contentHash === contentHash(p, c.sequenceId));

export function Versions({ sheet, onClose }: { sheet: Extract<Sheet, { kind: 'versions' }>; onClose(): void }) {
  const project = useProjectById(sheet.projectId), exports = useExports((s) => s.byProject[sheet.projectId]), jobs = useProjectJobs(sheet.projectId), outcome = useInsights((s) => s.data?.outcomes.find((o) => o.cutId === sheet.cutId && o.projectId === sheet.projectId));
  useEffect(() => { useExports.getState().load(sheet.projectId).catch((e) => toastError(e, 'The finished files could not be listed.')); }, [sheet.projectId]);
  const alt = project?.cuts.find((c) => c.id === sheet.cutId), now = project?.cuts.find((c) => c.id === alt?.derivedFrom?.cutId), post = useRecord(outcome?.postIds[0]), watched = useEdit(post?.post.cutId === now?.id ? post : null);
  // The alternate changes what was posted, so that is what it is put beside, even when the cut has been edited since.
  const posted = watched && 'edit' in watched && !watched.edit.current ? watched.edit : null;
  const sides = useMemo((): Side[] => {
    if (!project || !alt) return [];
    const side = (cut: Cut, label: string): Side => ({ cut, project, label, here: true, file: fileOf(exports ?? [], project, cut), still: (f) => url.still(project.id, cut.sequenceId, f, 540, contentHash(project, cut.sequenceId)) });
    const base = posted ? { cut: posted.cut, project: posted.project, label: 'Original, as posted', here: false, still: (f: number) => stillOf(posted, f, 540), file: exports?.find((e) => e.id === post?.post.creative?.kept?.id) ?? fileOf(exports ?? [], posted.project, posted.cut) } : now && project.sequences[now.sequenceId] ? side(now, 'Original') : null;
    return [...(base ? [base] : []), side(alt, 'Alternate')];
  }, [project, alt, now, posted, exports, post]);
  if (!project) return <Dialog title="Side by side" onClose={onClose}><p className="quiet" aria-busy>Opening the project</p></Dialog>;
  if (!alt) return <Dialog title="Side by side" onClose={onClose}><Note>This alternate is no longer in the project. It was probably undone.</Note></Dialog>;
  const p = outcome?.prediction;
  return (
    <Dialog title={sheet.made ? 'Alternate made' : 'Side by side'} width={820} onClose={onClose} foot={<>
      {sheet.made && useProject.getState().payload?.project.id === project.id && <Button tone="plain" onClick={() => { void useProject.getState().undo(); onClose(); }}>Undo</Button>}
      <span className="spacer" />
      <Button onClick={() => { onClose(); navigate(to.edit(project.id, alt.sequenceId)); }}><Scissors size={13} />Open in the editor</Button><Button tone="light" onClick={onClose}>Done</Button></>}>
      <div className="ap-twoup">
        <div className="ap-twoup-change"><Check size={15} aria-hidden /><div><p><b>One change.</b> {alt.derivedFrom?.change}</p>{sheet.made && <p className="quiet">CUT compared the {sheet.made.framesCompared.toLocaleString('en')} frames this should leave alone with the original. They are identical.</p>}</div></div>
        <Pair projectId={project.id} sides={sides} altId={alt.id} job={jobs.find((j) => j.kind === 'insight' && isActive(j) && (j.input.cutIds as string[]).includes(alt.id))} compareAt={p ? [p.before.sec, p.after.sec] : null} stillAtStart={outcome?.kind === 'swap-opening'} />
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

function Pair({ projectId, sides, altId, job, compareAt, stillAtStart }: { /** Two openings differ before the moment to compare, not at it. */ stillAtStart: boolean; projectId: string; sides: Side[]; altId: string; job?: ReturnType<typeof useProjectJobs>[number]; compareAt: [number, number] | null }) {
  const phones = useRef([createRef<PhoneHandle>(), createRef<PhoneHandle>()]), over = useRef<ReturnType<typeof setTimeout>>(undefined), [playing, setPlaying] = useState(false), [busy, setBusy] = useState(false);
  const length = (s: Side) => cutSeconds(s.project.sequences[s.cut.sequenceId]), missing = sides.filter((x) => !x.file), makeable = missing.filter((x) => x.here), both = sides.length === 2 && !missing.length;
  const make = async () => { setBusy(true); try { useJobs.getState().put(await insightsApi.makeVersions(projectId, makeable.map((x) => x.cut.id), savedQuality())); } catch (e) { toastError(e, 'The versions were not started.'); } finally { setBusy(false); } };
  useEffect(() => () => clearTimeout(over.current), []);
  const from = (sec: [number, number]) => {
    phones.current.forEach((r, i) => { r.current?.seek(Math.max(0, sec[i])); r.current?.play(); });
    setPlaying(true); clearTimeout(over.current);
    over.current = setTimeout(() => setPlaying(false), Math.max(...sides.map((x, i) => length(x) - Math.max(0, sec[i]))) * 1000);
  };
  const pause = () => { phones.current.forEach((r) => r.current?.pause()); setPlaying(false); clearTimeout(over.current); };
  return (
    <>
      <ul className="ap-pair-phones">{sides.map((side, i) => {
        const { cut, file } = side, seq = side.project.sequences[cut.sequenceId], alt = cut.id === altId, mark = compareAt?.[alt ? 1 : 0], still = stillAtStart ? 0 : mark ?? 0, paid = cut.promise ? framesToSec(cut.promise.paidAtFrame, seq.fps) : null, stage = job?.stages.find((s) => s.id === cut.id);
        const marks = [...(mark !== undefined ? [{ sec: Math.min(mark, length(side)), label: 'Compare here' }] : []), ...(paid !== null ? [{ sec: paid, label: 'Result' }] : [])];
        return (
          <li key={cut.id}>
            <h3>{side.label}<span className="mono">{at(length(side))}</span></h3>
            <Phone ref={phones.current[i]} id={`v-${cut.id}`} label={`${side.label}, ${PLATFORM_NAME[cut.destination]}`} destination={cut.destination} aspect={seq.width / seq.height} seconds={length(side)} src={file && url.file(projectId, file.file)} marks={marks}
              poster={side.still(Math.min(seq.duration - 1, Math.round((still * seq.fps.num) / seq.fps.den)))}>
              {!file && <span className="phone-tag">{still ? `Still frame at ${at(still)}` : 'First frame'}</span>}
              {stage && stage.state !== 'done' && <div className="phone-wait"><div><p>{stage.state === 'running' ? 'Making the video' : 'Next in line'}{stage.progress ? <span className="mono"> {Math.round(stage.progress * 100)}%</span> : null}</p><ProgressBar value={stage.state === 'running' ? stage.progress ?? null : 0} label="Making the video" /></div></div>}
            </Phone>
          </li>
        );
      })}</ul>
      {sides.length < 2 && <Note>The original cut is no longer in the project, so there is nothing to put beside this one.</Note>}
      <div className="ap-pair-bar">
        {makeable.length > 0 && !job && <Button tone="light" busy={busy} onClick={() => void make()}>{makeable.length === 2 ? 'Make both videos' : `Make the ${makeable[0].cut.id === altId ? 'alternate' : 'original'}’s video`}</Button>}
        {both && <Button onClick={() => (playing ? pause() : from([0, 0]))}>{playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}{playing ? 'Pause both' : 'Play both'}</Button>}
        {both && compareAt && <Button onClick={() => from([compareAt[0] - 3, compareAt[1] - 3])}>Play both into the moment to compare</Button>}
        {makeable.length > 0 && <p className="quiet">{job ? 'You can close this. The videos also appear with your other cuts.' : 'Compare the stills now, or make the videos to watch them together.'}</p>}
        {!makeable.length && missing.length > 0 && <p className="quiet">The video that was posted is no longer here, so its side stays a still.</p>}
      </div>
    </>
  );
}
