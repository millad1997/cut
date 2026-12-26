/** What was tried, what it taught, and where those lessons may be used. Private, exportable, and erasable. */
import type { Cut, Project } from '@cut/core';
import { KIND_LABEL } from '@cut/insights/alternates.ts';
import { findDrops } from '@cut/insights/drops.ts';
import { notesFor, type Note as Lesson, type Outcome } from '@cut/insights/playbook.ts';
import { snapshotFor, type Bucket, type PostRecord } from '@cut/insights/types.ts';
import type { InsightsState } from '@cut/insights/wire.ts';
import { Download, Ellipsis, FlaskConical, RotateCcw, Trash2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { dayTime, plural } from '../lib/format.ts';
import { navigate, to } from '../router.ts';
import { useProject } from '../state/project.ts';
import { toast, toastError } from '../state/ui.ts';
import { Button, Dialog, Field, Menu, Note, Segmented } from '../ui/index.tsx';
import { EXPORT_URL, insightsApi } from './api.ts';
import { Next } from './Next.tsx';
import { act, brandOf, recordsOfCut, useGoal, useInsights } from './state.ts';
import { hashOf, useEdit, useReport } from './useEdit.ts';
import { platformName, POINTS, pointName, postTitle } from './words.ts';

export function Playbook({ data, project }: { data: InsightsState; project: Project | null }) {
  return (
    <>
      <Recommend data={data} project={project} />
      <Tried data={data} project={project} />
      <Lessons data={data} project={project} />
      <Yours data={data} />
    </>
  );
}

// ── the one next thing ──

type Subject = { key: string; label: string; record: PostRecord | null; cut?: Cut };
function Recommend({ data, project }: { data: InsightsState; project: Project | null }) {
  const subjects = useMemo((): Subject[] => {
    const posted = data.records.filter((r) => data.links[r.post.id] && !data.links[r.post.id].gone && (!project || r.post.projectId === project.id)).sort((a, b) => Number(!!b.curves.length) - Number(!!a.curves.length) || (b.post.uploadedAt ?? '').localeCompare(a.post.uploadedAt ?? ''));
    return [...posted.map((r) => ({ key: r.post.id, record: r, label: `${platformName(r.post.platform)}, ${postTitle(r.post, data.links[r.post.id].cutName)}` })), ...(project?.cuts ?? []).filter((c) => project!.sequences[c.sequenceId] && !c.derivedFrom && !posted.some((r) => r.post.cutId === c.id)).map((c) => ({ key: c.id, record: null, cut: c, label: `${c.name}, not posted yet` }))];
  }, [data, project]);
  const [key, setKey] = useState(''), s = subjects.find((x) => x.key === key) ?? subjects[0], state = useEdit(s?.record), { goal } = useGoal(project?.id ?? s?.record?.post.projectId);
  const live = useMemo(() => (project && s?.cut ? { project, cut: s.cut, current: true, postId: null, hash: hashOf(project, s.cut.sequenceId) } : null), [project, s]), edit = live ?? (state && 'edit' in state ? state.edit : null);
  const curve = [...(s?.record?.curves ?? [])].sort((a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? ''))[0] ?? null, report = useReport(edit, curve);
  if (!s) return <section className="ap-next"><h2>Try this next</h2><p>{project ? 'This project has no cuts yet. Make one, post it, and CUT recommends one change to test.' : 'Attach a post to a cut made with CUT, and one change to test appears here.'}</p></section>;
  return (
    <div className="ap-recommend">
      {subjects.length > 1 && <label className="ap-goal"><span>For</span><select className="select" value={s.key} onChange={(e) => setKey(e.target.value)}>{subjects.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select></label>}
      {edit ? <Next project={edit.project} cut={edit.cut} record={s.record} report={report} curve={curve} data={data} goal={goal} /> : state && 'why' in state ? <Note tone="warn">{state.why}</Note> : <div className="skeleton" style={{ height: 200 }} />}
    </div>
  );
}

// ── experiments ──

const RESULT: Record<Outcome['result'], string> = { pending: 'Waiting for numbers', held: 'Prediction held', reversed: 'Went the other way', inconclusive: 'Inconclusive' };
const freshest = (list: PostRecord[]): PostRecord | undefined => [...list].sort((a, b) => Number(!!b.curves.length) - Number(!!a.curves.length) || (b.post.uploadedAt ?? '').localeCompare(a.post.uploadedAt ?? ''))[0];
function Tried({ data, project }: { data: InsightsState; project: Project | null }) {
  const list = data.outcomes.filter((o) => !project || o.projectId === project.id).sort((a, b) => b.at.localeCompare(a.at));
  return (
    <section aria-labelledby="tried-title">
      <h2 id="tried-title">Experiments</h2>
      {list.length ? <ul className="ap-tried">{list.map((o) => <Experiment key={o.id} o={o} data={data} from={project || !o.projectId ? null : data.projects[o.projectId] ?? 'a deleted project'} />)}</ul> : <p className="quiet">None yet. When you make a one-change alternate, its prediction is written down here before you post it, so it cannot be reworded afterwards.</p>}
    </section>
  );
}
function Experiment({ o, data, from }: { o: Outcome; data: InsightsState; from: string | null }) {
  const open = useInsights((s) => s.open), [busy, setBusy] = useState(false), a = freshest(recordsOfCut(data, o.baseCutId, o.projectId)), b = freshest(recordsOfCut(data, o.cutId, o.projectId));
  const bucket: Bucket = [...POINTS].reverse().find((p) => a && b && snapshotFor(a, p) && snapshotFor(b, p)) ?? '7d';
  const todo: { text: string; label: string; run(): void }[] = [
    ...(!a ? [{ text: 'The original has no post here.', label: 'Add its post', run: () => open({ kind: 'post' as const, projectId: o.projectId ?? undefined, cutId: o.baseCutId ?? undefined }) }] : !a.curves.length ? [{ text: 'The original’s post has no retention graph.', label: 'Add it', run: () => open({ kind: 'curve' as const, postId: a.post.id }) }] : []),
    ...(!b ? [{ text: 'The alternate has not been posted.', label: 'I posted it', run: () => open({ kind: 'post' as const, projectId: o.projectId ?? undefined, cutId: o.cutId ?? undefined }) }] : !b.curves.length ? [{ text: 'The alternate’s post has no retention graph.', label: 'Add it', run: () => open({ kind: 'curve' as const, postId: b.post.id }) }] : []),
    ...(a && b && !POINTS.some((p) => snapshotFor(a, p) && snapshotFor(b, p)) ? [{ text: `The two posts have no numbers from the same review point${a.snapshots.length && b.snapshots.length ? '' : ' yet'}.`, label: 'Add numbers', run: () => open({ kind: 'numbers' as const, postId: a.snapshots.length ? b.post.id : a.post.id, mode: 'type' as const }) }] : []),
  ];
  const check = async () => {
    setBusy(true);
    const r = await act(() => insightsApi.settle(o.id, { original: a!.post.id, alternate: b!.post.id, bucket }), 'The prediction was not checked.');
    setBusy(false);
    if (r) toast(`${RESULT[r.outcome.result]}.`, r.outcome.result === 'inconclusive' ? 'info' : 'ok', { detail: r.note ? 'A lesson was added below.' : 'Nothing was added to your lessons, because this settles nothing.' });
  };
  return (
    <li>
      <div className="ap-tried-head"><b>{o.kind === 'other' ? 'Change' : KIND_LABEL[o.kind]}</b><span className={`tag ${o.result === 'held' ? 'ok' : o.result === 'reversed' ? 'warn' : ''}`}>{RESULT[o.result]}</span><span className="quiet">{dayTime(o.at)}{from && `, ${from}`}</span></div>
      <p>{o.change}</p>
      {o.evidence && <p className="ap-tried-evidence">{o.evidence}</p>}
      {o.prediction && <details className="weak"><summary>The prediction, as written down</summary><p>{o.prediction.text}</p><p>{o.prediction.reverseIf}</p><p>{o.prediction.caveat}</p></details>}
      {todo.length > 0 && <ul className="ap-todo">{todo.map((t) => <li key={t.text}>{t.text} <button type="button" className="link" onClick={t.run}>{t.label}</button></li>)}</ul>}
      <div className="ap-tried-actions">{a?.curves.length && b?.curves.length ? <Button size="sm" tone={o.result === 'pending' ? 'light' : undefined} busy={busy} onClick={() => void check()}>{o.result === 'pending' ? 'Check the prediction' : 'Check again'}{POINTS.includes(bucket as '7d') ? ` at ${pointName[bucket].toLowerCase()}` : ''}</Button> : null}{o.projectId && o.cutId && <Button size="sm" tone="plain" onClick={() => open({ kind: 'versions', projectId: o.projectId!, cutId: o.cutId! })}>Side by side</Button>}</div>
    </li>
  );
}

// ── lessons ──

const STATUS: Record<Lesson['status'], string> = { hypothesis: 'Your own note', supported: 'Held once', contradicted: 'Did not hold' };
function Lessons({ data, project }: { data: InsightsState; project: Project | null }) {
  const here = { projectId: project?.id ?? null, brand: brandOf(project) }, { usable, needConsent } = project ? notesFor(data.notes, data.consents, here) : { usable: data.notes, needConsent: [] };
  const allowed = (n: Lesson) => project && n.projectId !== project.id && data.consents.some((c) => c.noteId === n.id);
  return (
    <section aria-labelledby="lessons-title">
      <h2 id="lessons-title">Lessons</h2>
      <p className="ap-lead">{project ? `What CUT may use in ${project.name}.` : 'Everything learned so far, from every project.'} One test is a hint. Repeat it before you rely on it.</p>
      {usable.length > 0 && <ul className="ap-lessons">{usable.map((n) => <LessonRow key={n.id} n={n} project={project} allowed={!!allowed(n)} data={data} />)}</ul>}
      {!usable.length && <p className="quiet">No lessons {project ? 'for this project ' : ''}yet. A checked experiment adds one, unless it was inconclusive.</p>}
      {needConsent.length > 0 && <div className="ap-ask"><h3>From elsewhere</h3><p className="quiet">CUT does not carry these over by itself.</p><ul className="ap-lessons">{needConsent.map(({ note, question }) => (
        <li key={note.id}><div><p>{note.text}</p><p className="ap-ask-question">{question}</p></div><Button size="sm" onClick={() => void act(() => insightsApi.allow(note.id, here), 'That was not saved.')}>Use it here</Button></li>
      ))}</ul></div>}
      <Write project={project} />
    </section>
  );
}
function LessonRow({ n, project, allowed, data }: { n: Lesson; project: Project | null; allowed: boolean; data: InsightsState }) {
  const open = useInsights((s) => s.open);
  const apply = async (cut: Cut) => {
    // Aim at this cut's own biggest drop when it has been measured.
    const r = freshest(recordsOfCut(data, cut.id, project!.id).filter((x) => x.curves.length && x.post.creative?.hash === hashOf(project!, cut.sequenceId))), curve = r?.curves[0], drop = r && curve ? findDrops(curve, project!, cut.sequenceId, { cut }).drops.find((d) => d.zone !== 'ending') : undefined;
    try {
      const made = await insightsApi.alternate(project!.id, { cutId: cut.id, kind: n.kind as keyof typeof KIND_LABEL, noteId: n.id, ...(drop && { postId: r!.post.id, curveId: curve!.id, dropId: drop.id }) });
      await useProject.getState().refresh(); await useInsights.getState().load();
      open({ kind: 'versions', projectId: project!.id, cutId: made.cut.id, made: made.verified });
    } catch (e) { toastError(e, 'The lesson was not applied.'); }
  };
  const cuts = project?.cuts.filter((c) => project.sequences[c.sequenceId] && !c.derivedFrom) ?? [], origin = n.projectId && data.projects[n.projectId], where = n.scope === 'brand' ? `For everything by ${n.brand}` : n.projectId === project?.id && project ? 'From this project' : `From ${origin ?? 'a deleted project'}${n.brand && n.brand !== origin ? `, for ${n.brand}` : ''}`;
  return (
    <li>
      <div><p>{n.text}</p><p className="quiet"><span className={`tag ${n.status === 'supported' ? 'ok' : n.status === 'contradicted' ? 'warn' : ''}`}>{STATUS[n.status]}</span> {where}. {n.evidence.text}{allowed && ' You agreed to use it here.'}</p></div>
      {project && n.kind && n.kind !== 'other' && n.status !== 'contradicted' && cuts.length > 0 && <Menu label="Try this lesson on a cut" size="sm" tone={undefined} trigger={<><FlaskConical size={12} />Try it on a cut</>} items={cuts.map((c) => ({ label: c.name, run: () => void apply(c) }))} />}
      <Menu label="More for this lesson" size="sm" className="icon" trigger={<Ellipsis size={14} />} items={[
        ...(n.brand ? [{ label: n.scope === 'brand' ? 'Keep to its own project' : `Use for all of ${n.brand}`, run: () => void act(() => insightsApi.editNote(n.id, { scope: n.scope === 'brand' ? 'project' : 'brand' }), 'The lesson was not changed.') }] : []),
        ...(allowed ? [{ label: 'Stop using it here', run: () => void act(() => insightsApi.disallow(n.id), 'That was not saved.') }] : []),
        { label: 'Delete', danger: true, icon: <Trash2 size={13} />, rule: true, run: () => void act(() => insightsApi.deleteNote(n.id), 'The lesson was not deleted.') },
      ]} />
    </li>
  );
}
function Write({ project }: { project: Project | null }) {
  const [on, setOn] = useState(false), [text, setText] = useState(''), [scope, setScope] = useState<'project' | 'brand'>('project'), brand = brandOf(project);
  if (!project) return null;
  if (!on) return <Button size="sm" className="ap-write-note" onClick={() => setOn(true)}>Write a lesson of your own</Button>;
  const save = async () => { if (await act(() => insightsApi.addNote({ text, scope, projectId: project.id, brand }), 'The lesson was not saved.')) { setOn(false); setText(''); } };
  return (
    <div className="ap-write">
      <Field label="Your lesson">{(id) => <textarea id={id} className="textarea" autoFocus maxLength={1000} rows={3} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      <div>{brand && <Segmented size="sm" label="Where it applies" value={scope} options={[{ value: 'project', label: 'This project' }, { value: 'brand', label: `Everything by ${brand}` }]} onChange={setScope} />}<span className="spacer" /><Button size="sm" onClick={() => setOn(false)}>Cancel</Button><Button size="sm" tone="light" disabled={!text.trim()} onClick={() => void save()}>Save lesson</Button></div>
    </div>
  );
}

// ── the user's own copy ──

function Yours({ data }: { data: InsightsState }) {
  const [erasing, setErasing] = useState(false), input = useRef<HTMLInputElement>(null), readings = data.records.reduce((n, r) => n + r.snapshots.length, 0), graphs = data.records.reduce((n, r) => n + r.curves.length, 0);
  const counts = `${plural(data.records.length, 'post')}, ${plural(readings, 'reading')}, ${plural(graphs, 'graph')}, ${plural(data.outcomes.length, 'experiment')} and ${plural(data.notes.length, 'lesson')}`, nothing = !data.records.length && !data.outcomes.length && !data.notes.length;
  const restore = async (f: File | undefined) => {
    if (!f) return;
    let raw: object;
    try { raw = JSON.parse(await f.text()) as object; } catch { toast(`${f.name} is not a playbook CUT exported.`, 'error'); return; }
    const r = await act(() => insightsApi.restore(raw), 'Nothing was brought back.');
    if (r) toast(`Brought back ${plural(r.posts, 'post')}, ${plural(r.readings, 'reading')} and ${plural(r.graphs, 'graph')}.`, 'ok');
  };
  const erase = async () => { if (await act(() => insightsApi.reset(), 'Nothing was erased.')) { setErasing(false); toast('Your posts, numbers and lessons were erased.', 'info', { detail: 'Projects, cuts and videos are untouched.' }); navigate(to.insights()); } };
  return (
    <section aria-labelledby="yours-title">
      <h2 id="yours-title">Your data</h2>
      <p className="ap-lead">{counts}, kept in <span className="mono ap-path">{data.file}</span>. None of it is sent anywhere.</p>
      <div className="ap-yours">
        <a className="btn" href={EXPORT_URL} download aria-disabled={nothing || undefined}><Download size={13} />Export everything</a>
        <Button onClick={() => input.current?.click()}><RotateCcw size={13} />Bring back an export</Button>
        <Button tone="danger" disabled={nothing} onClick={() => setErasing(true)}><Trash2 size={13} />Erase everything</Button>
        <input ref={input} type="file" hidden accept=".json,application/json" onChange={(e) => { void restore(e.target.files?.[0]); e.target.value = ''; }} />
      </div>
      {data.imports.length > 0 && <details className="weak"><summary>{plural(data.imports.length, 'import')}</summary><ul>{data.imports.map((i) => { const r = JSON.parse(i.result) as Record<string, number>; return <li key={i.id}><b>{i.name}</b><span>{dayTime(i.at)}. {[r.postsAdded && `${plural(r.postsAdded, 'post')} added`, r.readingsAdded && `${plural(r.readingsAdded, 'reading')} added`, r.readingsUpdated && `${plural(r.readingsUpdated, 'reading')} corrected`].filter(Boolean).join(', ') || 'Nothing new'}.</span></li>; })}</ul></details>}
      {erasing && <Dialog title="Erase everything?" onClose={() => setErasing(false)} foot={<><a className="btn" href={EXPORT_URL} download><Download size={13} />Export first</a><span className="spacer" /><Button onClick={() => setErasing(false)}>Keep it</Button><Button tone="danger" onClick={() => void erase()}>Erase</Button></>}><p className="ap-dialog-lead">This removes {counts} for good, for every project. Your projects, cuts and videos stay, and so do the posts themselves.</p></Dialog>}
    </section>
  );
}
