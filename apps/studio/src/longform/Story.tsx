/** One longer piece from several recordings, in the order things happened. */
import type { Job, Project, Quality } from '@cut/core';
import { Play } from 'lucide-react';
import { useState } from 'react';
import { url } from '../api.ts';
import { sizeOf, type Shape } from '../films/model.ts';
import { clock, plural } from '../lib/format.ts';
import { cutSeconds, results } from '../project/model.ts';
import { QualityPicker, saveQuality, savedQuality } from '../project/quality.tsx';
import { to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, Field, Segmented } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { longApi } from './api.ts';
import { lengthOf, talking } from './state.ts';

const LENGTHS = [{ value: '45-90', label: '45 to 90 s' }, { value: '120-300', label: '2 to 5 min' }, { value: '300-600', label: '5 to 10 min' }];
interface Step { role: string; why: string; assetId: string; t0: number; t1: number; quote: string }
const ROLE: Record<string, string> = { beginning: 'Beginning', development: 'What went wrong', turn: 'What was done', end: 'End' };

export function Story({ project, jobs }: { project: Project; jobs: Job[] }) {
  const talk = talking(project).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), silent = Object.values(project.assets).filter((a) => a.origin === 'import' && a.kind === 'video' && !talk.includes(a)), [off, setOff] = useState<string[]>([]), [length, setLength] = useState(LENGTHS[0].value), [shape, setShape] = useState<Shape>('16:9'), [topic, setTopic] = useState(''), [quality, setQuality] = useState<Quality>(savedQuality), [busy, setBusy] = useState(false), exports = useExports((s) => s.byProject[project.id]);
  const use = [...talk, ...silent].filter((a) => !off.includes(a.id)), made = jobs.filter((j) => j.input.task === 'tale' && Array.isArray(j.result?.cutIds)).flatMap((j) => { const cut = project.cuts.find((c) => c.id === (j.result!.cutIds as string[])[0]); return cut && project.sequences[cut.sequenceId] ? [{ j, cut, r: results({ ...project, cuts: [cut] }, exports ?? [])[0] }] : []; });
  const start = async () => { setBusy(true); try { const [a, z] = length.split('-').map(Number); useJobs.getState().put(await longApi.tale(project.id, { size: sizeOf(shape, 'hd'), quality, targetSec: [a, z], ...(off.length && { assetIds: use.map((x) => x.id) }), ...(topic.trim() && { topic: topic.trim() }) })); } catch (e) { toastError(e, 'The piece was not started.'); } finally { setBusy(false); } };
  return (
    <div className="lf-story">
      <section className="lf-story-ask" aria-label="Make one story">
        <h2>One story from {plural(use.filter((a) => talk.includes(a)).length, 'recording')}</h2>
        <p className="quiet">CUT orders the recordings by when they were made, finds what they have in common, and keeps how it began, what went wrong, what was done, and how it ended. Nothing is told before it happened.</p>
        <Field label="Length">{() => <Segmented label="Length" value={length} options={LENGTHS} onChange={setLength} />}</Field>
        <Field label="Shape">{() => <Segmented label="Shape" value={shape} options={[{ value: '16:9', label: '16:9' }, { value: '9:16', label: '9:16' }, { value: '1:1', label: '1:1' }]} onChange={setShape} />}</Field>
        <Field label="What it is about" hint="Leave it empty and CUT takes what the recordings share.">{(id) => <input id={id} className="input" value={topic} placeholder="The floor of the boat" onChange={(e) => setTopic(e.target.value)} />}</Field>
        <Field label="Quality">{() => <QualityPicker value={quality} onChange={(q) => { saveQuality(q); setQuality(q); }} />}</Field>
        <Button tone="film" size="lg" busy={busy} disabled={!use.some((a) => talk.includes(a))} onClick={() => void start()}>Make the piece</Button>
      </section>
      <section aria-label="Recordings"><h3>Recordings to use</h3><ul className="lf-files">{[...talk, ...silent].map((a) => <li key={a.id}><Picture src={url.assetFrame(project.id, a.id, Math.min(2, lengthOf(a) / 2), 160)} alt="" loading="lazy" /><Checkbox label={a.name} checked={!off.includes(a.id)} onChange={(on) => setOff((x) => (on ? x.filter((y) => y !== a.id) : [...x, a.id]))} /><small className="mono">{clock(lengthOf(a))}{talk.includes(a) ? '' : ', no talk'}</small></li>)}</ul></section>
      <section className="lf-told" aria-label="Pieces">{made.map(({ j, cut, r }) => (
        <article key={j.id}>
          <header><h3>{cut.name}</h3><span className="mono quiet">{clock(cutSeconds(project.sequences[cut.sequenceId]))}</span><a className="btn plain sm" href={to.edit(project.id, cut.sequenceId)}>Open in editor</a></header>
          {r?.file && <video src={url.file(project.id, r.file.file)} controls playsInline preload="metadata" aria-label={cut.name} />}
          <ol>{((j.result?.story as Step[] | undefined) ?? []).map((s, i) => <li key={i}><b>{ROLE[s.role] ?? s.role}</b><span>“{s.quote}”<small className="mono"><Play size={10} aria-hidden /> {project.assets[s.assetId]?.name}, {clock(s.t0)} to {clock(s.t1)}</small></span></li>)}</ol>
          {typeof j.result?.order === 'string' && <p className="quiet">{j.result.order}</p>}
        </article>
      ))}</section>
    </div>
  );
}
