/** One post: where people left, what the platform reported, how that compares, and what to change next. */
import { framesToSec } from '@cut/core';
import type { RetentionCurve } from '@cut/insights/types.ts';
import { ChartSpline, Ellipsis, ExternalLink, Pencil, Scissors, Trash2, Unlink } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { plural } from '../lib/format.ts';
import { Phone, type PhoneHandle } from '../project/Phone.tsx';
import { navigate, to } from '../router.ts';
import { useExports } from '../state/exports.ts';
import { toast } from '../state/ui.ts';
import { Button, Menu, Note } from '../ui/index.tsx';
import type { InsightsState } from '@cut/insights/wire.ts';
import { insightsApi } from './api.ts';
import { MakingCover, useMaking } from './Making.tsx';
import { RetentionChart } from './Chart.tsx';
import { Comparison } from './Comparison.tsx';
import { DropDetail, GuessDetail } from './DropDetail.tsx';
import { Next } from './Next.tsx';
import { Numbers } from './Numbers.tsx';
import { isVideo, useProjectById } from './parts.tsx';
import { act, useGoal, useInsights } from './state.ts';
import { secondsOf, stillOf, useEdit, useIssues, useReport } from './useEdit.ts';
import { at, curveName, paidWord, platformName, postTitle, when } from './words.ts';

export function PostPage({ data, postId, projectId }: { data: InsightsState; postId: string; projectId?: string }) {
  const record = data.records.find((r) => r.post.id === postId) ?? null, link = data.links[postId], open = useInsights((s) => s.open), { goal } = useGoal(projectId ?? record?.post.projectId), project = useProjectById(link && !link.gone ? link.projectId : null);
  const state = useEdit(record), edit = state && 'edit' in state ? state.edit : null, curves = useMemo(() => [...(record?.curves ?? [])].sort((a, b) => (b.takenAt ?? '').localeCompare(a.takenAt ?? '')), [record]);
  const [picked, setPicked] = useState<string | null>(null), curve: RetentionCurve | null = curves.find((c) => c.id === picked) ?? curves[0] ?? null, report = useReport(edit, curve), issues = useIssues(edit?.project ?? null, edit?.cut.sequenceId ?? '', edit?.cut);
  const [item, setItem] = useState<string | null>(null), drop = report?.drops.find((d) => d.id === item), guess = issues.find((i) => i.id === item);
  const exports = useExports((s) => (link ? s.byProject[link.projectId] : undefined)), making = useMaking(edit?.project.id, edit?.cut.id), phone = useRef<PhoneHandle>(null), stop = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (link && !link.gone) useExports.getState().load(link.projectId).catch(() => {}); }, [link?.projectId, link?.gone]);
  useEffect(() => () => clearTimeout(stop.current), []);
  if (!record) return <div className="empty"><h3>This post is no longer in the playbook.</h3><p><a className="link" href={to.insights(projectId)}>See all posts</a></p></div>;

  const { post } = record, seq = edit?.project.sequences[edit.cut.sequenceId];
  // A file is only shown when it is exactly what was posted.
  const hash = edit && contentHash(edit.project, edit.cut.sequenceId), file = edit ? exports?.find((e) => e.id === post.creative?.kept?.id) ?? exports?.find((e) => e.contentHash === hash && isVideo(e)) : undefined;
  const replay = (from: number, end: number) => { if (!seq) return; const a = framesToSec(from, seq.fps), b = framesToSec(end, seq.fps); clearTimeout(stop.current); phone.current?.seek(a); phone.current?.play(); stop.current = setTimeout(() => phone.current?.pause(), (b - a) * 1000 + 150); };
  const remove = async () => { if (await act(() => insightsApi.deletePost(post.id), 'The post was not removed.')) { toast('Removed the post and its numbers from CUT.', 'info', { detail: 'The post itself is untouched.' }); navigate(to.insights(projectId)); } };
  const detach = async () => { if (await act(() => insightsApi.detach(post.id), 'The post was not detached.')) toast('The post is no longer attached to a cut.', 'info'); };
  const dropCurve = async () => { if (curve && await act(() => insightsApi.deleteCurve(curve.id), 'The graph was not removed.')) toast('Removed that graph.', 'info'); };

  return (
    <div className="ap-post">
      <header className="ap-post-head">
        <h1>{postTitle(post, link?.cutName)}</h1>
        <p>{platformName(post.platform)}{post.trial && <span className="tag warn">Trial Reel, shown to non-followers first</span>}<span>{post.uploadedAt ? `Posted ${when(post.uploadedAt, post.uploadedPrecision)}` : 'Posting time not recorded'}</span><span>{paidWord[post.sponsorship]}</span>{post.durationSec && <span>{at(post.durationSec)} long</span>}<span>{post.audience ? `For ${post.audience}` : 'Audience not recorded'}</span></p>
        <div className="ap-post-actions">{post.url && <a className="btn" href={post.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} />Open post</a>}<Button onClick={() => open({ kind: 'post', postId: post.id, projectId: post.projectId ?? undefined })}><Pencil size={13} />Edit</Button>
          <Menu label="More for this post" className="icon" trigger={<Ellipsis size={16} />} items={[...(link ? [{ label: 'Attach to another edit', icon: <Scissors size={14} />, run: () => open({ kind: 'attach', postId: post.id }) }, { label: 'Detach from its cut', icon: <Unlink size={14} />, run: () => void detach() }] : []), ...(curve ? [{ label: 'Remove this graph', icon: <ChartSpline size={14} />, run: () => void dropCurve() }] : []), { label: 'Remove from CUT', icon: <Trash2 size={14} />, danger: true, rule: true, run: () => void remove() }]} /></div>
      </header>
      <div className="ap-post-main">
        <section aria-labelledby="leave-title">
          <div className="section-head"><h2 id="leave-title">Where people left</h2>
            {curves.length > 1 ? <select className="select sm" aria-label="Which graph" value={curve!.id} onChange={(e) => { setPicked(e.target.value); setItem(null); }}>{curves.map((c) => <option key={c.id} value={c.id}>{sentenceOf(curveName(c))}</option>)}</select> : curve && <p>{sentenceOf(curveName(curve))}</p>}
            <span className="spacer" />{curve && <Button size="sm" onClick={() => open({ kind: 'curve', postId: post.id })}>Add another graph</Button>}</div>
          {!curve ? <div className="empty"><h3>No retention graph yet</h3><p>{record.snapshots.length ? 'The numbers below are totals and averages. Many different graphs share the same average, so CUT will not draw one from them. ' : ''}Export the graph from the platform, or type in a few points from it.</p><Button tone="light" onClick={() => open({ kind: 'curve', postId: post.id })}>Add a retention graph</Button></div> : (
            <>
              {report && !report.aligned && <Note tone="warn">{report.warnings[0]}</Note>}
              <RetentionChart curve={curve} report={report} issues={edit ? issues : []} edit={edit} selected={item} onDrop={(d) => { setItem(d.id); replay(d.moment.replay.from, d.moment.replay.to); }} onIssue={(i) => setItem(i.id)} onSeek={(s) => { clearTimeout(stop.current); phone.current?.seek(s); }} />
              {curve.notes.map((n) => <p key={n} className="quiet">{n}</p>)}
              {!link && <p className="ap-chart-say">Attach this post to its cut to mark the moments people left and see what was on screen.</p>}
              {drop && report && edit ? <DropDetail key={drop.id} seen={{ drop, report, curve, record }} edit={edit} exact onReplay={replay} onPick={(d) => { setItem(d.id); replay(d.moment.replay.from, d.moment.replay.to); }} onClose={() => setItem(null)} />
                : guess ? <GuessDetail issue={guess} onClose={() => setItem(null)} />
                  : report && <p className="ap-chart-say">{!report.drops.length ? 'Nobody left unusually fast at any one moment. The audience thinned out steadily.' : `${plural(report.drops.length, 'moment')} lost people faster than the rest of this video. Pick a numbered mark to replay it.`}{report.rises.length > 0 && ` The line rises at ${report.rises.map((r) => at(r.fromSec)).join(', ')}, which means people replayed that part.`}</p>}
              <details className="weak ap-points"><summary>The {curve.points.length} measured points</summary><ul className="mono">{curve.points.map((q) => <li key={q.t}>{at(q.t)}<b>{Math.round(q.pct * 10) / 10}%</b></li>)}</ul><p>From {curve.source}{curve.asReportedName && `, under the heading “${curve.asReportedName}”`}.</p></details>
            </>
          )}
        </section>
        {edit && project && <Next project={edit.project} cut={edit.cut} record={record} report={report} curve={curve} data={data} goal={goal} />}
        <Numbers record={record} goal={goal} />
        <Comparison record={record} data={data} goal={goal} />
      </div>
      <aside className="ap-post-side" aria-label="The cut that was posted">
        {!link ? <div className="empty"><h3>Not attached to a cut</h3><p>Attach it to see what was on screen when people left, and to make a changed version.</p><Button tone="light" onClick={() => open({ kind: 'attach', postId: post.id })}>Attach to a cut</Button></div>
          : link.gone || (state && 'why' in state) ? <Note tone="warn" action={<Button size="sm" onClick={() => open({ kind: 'attach', postId: post.id })}>Attach again</Button>}>{link.gone ?? (state as { why: string }).why}</Note>
            : !edit || !seq ? <div className="skeleton" style={{ aspectRatio: '9 / 16' }} /> : (
              <>
                <Phone ref={phone} id={`post-${post.id}`} label={postTitle(post, link.cutName)} destination={edit.cut.destination} aspect={seq.width / seq.height} seconds={secondsOf(edit)} src={file && url.file(edit.project.id, file.file)} poster={stillOf(edit, drop?.steepestFrame ?? guess?.fromFrame ?? 0, 540)} marks={report?.drops.map((d) => ({ sec: d.fromSec, label: `Drop ${d.rank}` }))}>{!file && <span className="phone-tag">Still frame{drop ? ` at ${at(framesToSec(drop.steepestFrame, seq.fps))}` : ''}</span>}{!file && <MakingCover stage={making.job?.stages.find((s) => s.id === edit.cut.id)} />}</Phone>
                <div className="ap-post-cut"><p><b>{edit.cut.name}</b></p>
                  <p className="quiet">{edit.current ? 'The cut in your project is still exactly what was posted.' : 'The cut has been edited since. CUT kept the posted version, and that is what you see here.'}{post.creative?.openingLabel && ` Opening: “${post.creative.openingLabel}”.`}{!file && (edit.current ? ' It has no finished video yet. Make it to replay the moments people left.' : ' No finished video of the posted version is left, so its moments are shown as stills.')}</p>
                  {making.problem && <Note tone="error">{making.problem.message} {making.problem.hint}</Note>}
                  {!file && edit.current && !making.job && <Button tone="light" busy={making.busy} onClick={() => void making.make([edit.cut.id])}>Make its video</Button>}
                  <a className="btn" href={to.edit(edit.project.id, edit.cut.sequenceId)}><Scissors size={13} />Open in the editor</a></div>
              </>
            )}
        <Experiments data={data} cutId={post.cutId} projectId={post.projectId} />
      </aside>
    </div>
  );
}
const sentenceOf = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Alternates already made from this cut. */
function Experiments({ data, cutId, projectId }: { data: InsightsState; cutId: string | null; projectId: string | null }) {
  const open = useInsights((s) => s.open), mine = data.outcomes.filter((o) => cutId && o.baseCutId === cutId && o.cutId && o.projectId === projectId), project = useProjectById(mine[0]?.projectId), there = mine.filter((o) => project?.cuts.some((c) => c.id === o.cutId));
  if (!there.length) return null;
  return <section className="ap-tested"><h3>Alternates of this cut</h3><ul>{there.map((o) => <li key={o.id}><p>{o.change}</p><Button size="sm" onClick={() => open({ kind: 'versions', projectId: o.projectId!, cutId: o.cutId! })}>Side by side</Button></li>)}</ul></section>;
}
