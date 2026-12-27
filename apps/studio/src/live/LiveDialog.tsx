/** Turning a film into a player that stops at a moment and hands over the real page. */
import type { Project } from '@cut/core';
import { ChevronLeft, ChevronRight, Plus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api, url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock, clockTenths, hostOf } from '../lib/format.ts';
import { markJobSeen } from '../project/JobList.tsx';
import type { Result } from '../project/model.ts';
import { useJobs, useProjectJobs, isActive } from '../state/jobs.ts';
import { useLives } from '../state/lives.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, cx, Dialog, Field, IconButton, Note, ProgressBar, Segmented } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { LiveList } from './LiveList.tsx';
import { describe, isLocal, placedMoments, requestFor, secondsOf, type Described, type Moment } from './model.ts';
import './live.css';

type Hint = { frame: number; label: string; why: string; clipId?: string };
let nextKey = 1;
const fresh = (h: Omit<Hint, 'why'>): Moment => ({ key: `new-${nextKey++}`, frame: h.frame, label: h.label, clipId: h.clipId, own: {} });

export function LiveDialog({ project, r, onClose }: { project: Project; r: Result; onClose(): void }) {
  const { cut, sequence } = r;
  const [moments, setMoments] = useState<Moment[]>(() => placedMoments(project, sequence.id)), [open, setOpen] = useState(0);
  const [hints, setHints] = useState<Hint[] | null>(null), [problem, setProblem] = useState(''), [publicDemo, setPublicDemo] = useState(''), [started, setStarted] = useState('');
  useEffect(() => {
    let here = true;
    api.liveSuggestions(project.id, sequence.id).then((list) => {
      if (!here) return;
      const found = list.map((s) => ({ frame: s.frame, label: s.label, why: s.why, clipId: s.data.clipId }));
      setHints(found);
      setMoments((m) => (m.length || !found.length ? m : [fresh(found[0])]));
    }).catch((e) => { if (here) { setHints([]); setProblem(e instanceof Error ? e.message : String(e)); } });
    return () => { here = false; };
  }, [project.id, sequence.id]);

  const jobs = useProjectJobs(project.id), job = jobs.find((j) => j.kind === 'live' && j.input.sequenceId === sequence.id && (isActive(j) || j.id === started));
  const lives = (useLives((s) => s.byProject[project.id]) ?? []).filter((l) => l.sequenceId === sequence.id), made = job?.state === 'done' ? lives.find((l) => l.id === job.result?.liveId) : undefined;
  const described = useMemo(() => moments.map((m) => describe(project, sequence.id, m)), [project, sequence.id, moments]);
  const at = Math.min(open, Math.max(0, moments.length - 1)), moment = moments[at], change = (c: Partial<Moment>) => setMoments((l) => l.with(at, { ...l[at], ...c }));
  const clash = moments.some((m, i) => moments.findIndex((x) => x.frame === m.frame) !== i), ready = moments.length > 0 && described.every((d) => d.ok) && !clash;
  const make = async () => {
    try { const j = await api.makeLive(project.id, requestFor(sequence.id, moments, publicDemo)); useJobs.getState().put(j); setStarted(j.id); } catch (e) { toastError(e, 'The interactive version was not started.'); }
  };
  const add = (h?: Hint) => { const f = h ?? { frame: Math.min(sequence.duration - 1, (moment?.frame ?? 0) + Math.round(sequence.fps.num / sequence.fps.den) * 2), label: '' }; setMoments((l) => [...l, h ? fresh(h) : { ...fresh(f), label: undefined }]); setOpen(moments.length); };
  const left = (hints ?? []).filter((h) => !moments.some((m) => Math.abs(m.frame - h.frame) < 3));

  const working = job && isActive(job), over = job && !working && job.id === started ? job.id : '';
  useEffect(() => { if (over) markJobSeen(over); }, [over]);
  return (
    <Dialog title={`Make “${cut.name}” interactive`} width={1040} onClose={onClose} foot={
      <><p className="live-foot">The MP4 stays an ordinary video. Only the web player made here is interactive.</p>
        {made ? <><Button onClick={onClose}>Done</Button><Button onClick={() => setStarted('')}>Change something</Button></> : <><Button onClick={onClose}>{working ? 'Close' : 'Cancel'}</Button><Button tone="light" disabled={!ready} busy={!!working} onClick={() => void make()}>{working ? 'Making it' : lives.length ? 'Make it again' : 'Make the player'}</Button></>}
      </>}>
      {working ? <Working job={job} /> : made ? (
        <div className="live-made"><h3>The player is ready.</h3><p>This is how the real page compared with the film at each moment.</p><LiveList project={project} lives={[made]} />{warnings(job).filter((w) => !made.checkpoints.some((c) => w.startsWith(`${c.label}: `))).map((w) => <Note key={w} tone="warn">{w}</Note>)}</div>
      ) : (
        <>
          {job?.state === 'failed' && job.error && <Note tone="error">{job.error.message}{job.error.hint && <small>{job.error.hint}</small>}</Note>}
          {problem && <Note tone="warn">{problem}</Note>}
          {hints === null && !moments.length && <div className="skeleton" style={{ height: 420 }} aria-busy />}
          {hints !== null && !moments.length && (
            <div className="empty"><h3>CUT found no moment to suggest.</h3><p>This film never shows somebody using the page. You can still choose a moment that shows your website.</p><Button onClick={() => add()}>Choose a moment</Button></div>
          )}
          {moment && (
            <>
              <div className="moments">
                <Segmented label="Moments" value={String(at)} options={moments.map((m, i) => ({ value: String(i), label: <>{clock(secondsOf(project, sequence.id, m.frame))}{!described[i].ok && <span className="sr-only">, needs attention</span>}</> }))} onChange={(v) => setOpen(Number(v))} />
                {left.map((h) => <Button key={h.frame} size="sm" title={h.why} onClick={() => add(h)}><Plus size={12} />{h.label.replace(/^Your turn: /, '')}, {clock(secondsOf(project, sequence.id, h.frame))}</Button>)}
                <Button size="sm" tone="plain" onClick={() => add()}><Plus size={12} />Another moment</Button>
                <span className="spacer" />
                {moments.length > 1 && <Button size="sm" tone="plain" onClick={() => { setMoments((l) => l.toSpliced(at, 1)); setOpen(0); }}><X size={12} />Remove this moment</Button>}
              </div>
              <div className="live-edit" key={moment.key}>
                <Finder project={project} sequenceId={sequence.id} moment={moment} d={described[at]} all={moments} why={hints?.find((h) => h.frame === moment.frame)?.why} onMove={(frame) => { const h = hints?.find((x) => x.frame === frame); change({ frame, clipId: h?.clipId, ...(moment.id ? {} : { label: h?.label }) }); }} />
                <Settings moment={moment} d={described[at]} publicDemo={publicDemo} onPublicDemo={setPublicDemo} onChange={(own) => change({ own: { ...moment.own, ...own } })} onLabel={(label) => change({ label: label || undefined })} />
              </div>
              {clash && <Note tone="warn">Two moments are on the same frame. Move or remove one.</Note>}
            </>
          )}
          {lives.length > 0 && <div className="live-before"><h3>Made before</h3><LiveList project={project} lives={lives} /></div>}
        </>
      )}
    </Dialog>
  );
}

const warnings = (j: { result?: Record<string, unknown> } | undefined): string[] => (Array.isArray(j?.result?.warnings) ? (j.result.warnings as string[]) : []);

function Working({ job }: { job: NonNullable<ReturnType<typeof useProjectJobs>[number]> }) {
  return (
    <div className="live-working" role="status">
      <p>CUT opens the real page, repeats the filmed steps and compares it with the film. You can close this; it goes on by itself.</p>
      <ol>{job.stages.map((s) => <li key={s.id} className={s.state}><span>{s.label}{s.detail && s.state === 'running' && <small>{s.detail}</small>}</span><ProgressBar label={s.label} value={s.state === 'done' ? 1 : s.state === 'running' ? s.progress ?? null : 0} /></li>)}</ol>
    </div>
  );
}

/** The exact frame the film stops on, with the part of the picture that becomes the real page outlined. */
function Finder({ project, sequenceId, moment, d, all, why, onMove }: { project: Project; sequenceId: string; moment: Moment; d: Described; all: Moment[]; why?: string; onMove(frame: number): void }) {
  const seq = project.sequences[sequenceId], [shown, setShown] = useState(moment.frame), fps = seq.fps.num / seq.fps.den, last = seq.duration - 1, version = contentHash(project, sequenceId);
  // The picture is drawn on the server, so it follows the slider when it rests instead of queueing every frame passed.
  useEffect(() => { const t = setTimeout(() => setShown(moment.frame), 140); return () => clearTimeout(t); }, [moment.frame]);
  const step = (by: number) => onMove(Math.max(0, Math.min(last, moment.frame + by)));
  const place = d.ok && shown === moment.frame ? d.data.placement : null, corners = place && (place.quad ?? boxOf(place.box));
  return (
    <div className={cx('finder', seq.width > seq.height && 'wide')}>
      <div className="finder-picture" style={{ aspectRatio: `${seq.width} / ${seq.height}` }}>
        <Picture src={url.still(project.id, sequenceId, shown, 960, version)} alt={`The film at ${clockTenths(moment.frame / fps)}`} fallback={<span className="quiet">This frame could not be drawn.</span>} />
        {corners && <svg viewBox={`0 0 ${seq.width} ${seq.height}`} aria-hidden><polygon points={corners.map((c) => c.join(',')).join(' ')} /></svg>}
      </div>
      <div className="finder-row">
        <IconButton size="sm" label="One frame back" disabled={moment.frame <= 0} onClick={() => step(-1)}><ChevronLeft size={15} /></IconButton>
        <span className="scrub">
          <input type="range" min={0} max={last} step={1} value={moment.frame} aria-label="Where the film stops" aria-valuetext={clockTenths(moment.frame / fps)} onChange={(e) => onMove(Number(e.target.value))} style={{ '--at': `${(moment.frame / last) * 100}%` } as React.CSSProperties} />
          {all.filter((m) => m !== moment).map((m) => <i key={m.key} style={{ left: `${(m.frame / last) * 100}%` }} title="Another moment" />)}
        </span>
        <IconButton size="sm" label="One frame on" disabled={moment.frame >= last} onClick={() => step(1)}><ChevronRight size={15} /></IconButton>
        <span className="mono">{clockTenths(moment.frame / fps)}</span>
      </div>
      {!d.ok ? <Note tone="warn">{d.message}{d.hint && <small>{d.hint}</small>}</Note> : <>{why && <p className="quiet">{why}</p>}{d.data.notes.map((n) => <Note key={n} tone="warn">{n}</Note>)}</>}
    </div>
  );
}
function boxOf(b: { cx: number; cy: number; w: number; h: number; rotation: number }): [number, number][] {
  const a = (b.rotation * Math.PI) / 180;
  return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([x, y]) => { const u = (x * b.w) / 2, v = (y * b.h) / 2; return [b.cx + u * Math.cos(a) - v * Math.sin(a), b.cy + u * Math.sin(a) + v * Math.cos(a)]; });
}

const LIMIT = 140;
function Settings({ moment, d, publicDemo, onPublicDemo, onChange, onLabel }: { moment: Moment; d: Described; publicDemo: string; onPublicDemo(v: string): void; onChange(own: Partial<Moment['own']>): void; onLabel(v: string): void }) {
  if (!d.ok) return <div className="live-settings"><p className="quiet">The settings come back once the film shows your page at this moment.</p></div>;
  const { data, goal } = d, address = data.url, local = isLocal(address), text = moment.own.instructions ?? data.instructions;
  return (
    <div className="live-settings">
      <Field label="What viewers are told" hint={`${LIMIT - text.length} characters left. It has to fit two lines on a phone.`}>{(id) => <textarea id={id} className="textarea" rows={2} maxLength={LIMIT} value={text} onChange={(e) => onChange({ instructions: e.target.value || undefined })} />}</Field>
      <Field label="The film goes on" hint={data.resume.when === 'state' ? 'The Continue button is always there too.' : undefined}>{() => (
        <div className="choices" role="radiogroup" aria-label="The film goes on">
          <Choice on={data.resume.when === 'button'} onPick={() => onChange({ resume: { when: 'button' } })}>When they press Continue</Choice>
          {goal && <Choice on={data.resume.when === 'state'} onPick={() => onChange({ resume: { when: 'state', ...goal } })}>By itself, once the page shows {goal.text ? `“${goal.text}”` : 'the result'}</Choice>}
        </div>
      )}</Field>
      <Field label="If the real page cannot be shown">{() => (
        <div className="choices" role="radiogroup" aria-label="If the real page cannot be shown">
          <Choice on={data.fallback === 'guided'} onPick={() => onChange({ fallback: 'guided' })}>Show a guided recording, labelled as one</Choice>
          <Choice on={data.fallback === 'skip'} onPick={() => onChange({ fallback: 'skip' })}>Let the film play on</Choice>
        </div>
      )}</Field>
      <div className="live-site">
        <p><b>{hostOf(address)}</b> {local ? 'runs on this computer, so CUT may open it and repeat the filmed steps there.' : data.mine ? 'is yours. CUT opens it and repeats the filmed steps there.' : 'is only opened live if it is yours. Otherwise viewers get the recording.'}</p>
        {!local && <Checkbox label={`${hostOf(address)} is my site`} checked={data.mine} onChange={(mine) => onChange({ mine, ...(!mine && { allowFraming: undefined }) })} />}
        {!local && data.mine && <Checkbox label="Show it even if it asks not to be shown inside other pages" checked={data.allowFraming} onChange={(allowFraming) => onChange({ allowFraming })} />}
      </div>
      <details className="export-more"><summary>More</summary><div>
        <Field label="Name of this moment">{(id) => <input id={id} className="input" maxLength={80} value={moment.label ?? ''} placeholder="Shown on the timeline" onChange={(e) => onLabel(e.target.value)} />}</Field>
        <Field label="Use another address for the demo" hint="For example a copy that holds only sample data.">{(id) => <input id={id} className="input" inputMode="url" value={moment.own.url ?? ''} placeholder={address} onChange={(e) => onChange({ url: e.target.value.trim() || undefined })} />}</Field>
        <Field label="Public address of the demo" hint="Only for a player you will put on your own website. The folder explains what the demo needs.">{(id) => <input id={id} className="input" inputMode="url" value={publicDemo} placeholder="https://demo.example.com" onChange={(e) => onPublicDemo(e.target.value)} />}</Field>
      </div></details>
    </div>
  );
}
const Choice = ({ on, onPick, children }: { on: boolean; onPick(): void; children: React.ReactNode }) => <button type="button" role="radio" aria-checked={on} onClick={onPick}><i aria-hidden />{children}</button>;
