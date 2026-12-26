/** Every post at a glance: the number that matters, how it sits against the user's own history, and which reading is due. */
import type { Project } from '@cut/core';
import { comparePosts, type Comparison } from '@cut/insights/compare.ts';
import { goalReading, GOALS, type Goal } from '@cut/insights/goals.ts';
import { reviewPoints, type ReviewPoint } from '@cut/insights/plan.ts';
import type { PostRecord } from '@cut/insights/types.ts';
import type { InsightsState } from '@cut/insights/wire.ts';
import { ChartSpline, FlaskConical } from 'lucide-react';
import { useMemo } from 'react';
import { url } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock, plural } from '../lib/format.ts';
import { cutSeconds, PLATFORM_NAME } from '../project/model.ts';
import { navigate, to } from '../router.ts';
import { Button, cx } from '../ui/index.tsx';
import { Mark } from '../ui/Mark.tsx';
import { Picture } from '../ui/Picture.tsx';
import { postedStill } from './api.ts';
import { recordsOfCut, useGoal, useInsights } from './state.ts';
import { amount, counted, dayAndTime, latestPoint, metricLabel, platformName, pointName, postTitle, share, when } from './words.ts';

export const VERDICT: Record<Comparison['verdict'], string> = { higher: 'Higher than usual', lower: 'Lower than usual', typical: 'Usual for you', inconclusive: 'Inconclusive' };

export function Posts({ data, project }: { data: InsightsState; project: Project | null }) {
  const { goal } = useGoal(project?.id), open = useInsights((s) => s.open);
  const mine = project ? data.records.filter((r) => r.post.projectId === project.id) : data.records, rest = project ? data.records.filter((r) => r.post.projectId !== project.id) : [];
  const due = useMemo(() => mine.flatMap((r) => reviewPoints(r, goal).filter((p) => p.state === 'open').map((p) => ({ r, p }))).sort((a, b) => (a.p.closesAt ?? '').localeCompare(b.p.closesAt ?? '')), [mine, goal]);
  const unposted = project ? project.cuts.filter((c) => project.sequences[c.sequenceId] && !recordsOfCut(data, c.id, project.id).length) : [];
  return (
    <>
      {due.length > 0 && (
        <section aria-labelledby="due-title"><h2 id="due-title">Time to look</h2>
          <ul className="ap-due">{due.map(({ r, p }) => <li key={r.post.id + p.bucket}><b>{pointName[p.bucket]}</b><a className="link clamp-1" href={to.insights(project?.id, { post: r.post.id })}>{postTitle(r.post, data.links[r.post.id]?.cutName)}</a><span className="quiet">{platformName(r.post.platform)}, until {dayAndTime(p.closesAt!)}</span><Button size="sm" onClick={() => open({ kind: 'numbers', postId: r.post.id, mode: 'type' })}>Add numbers</Button></li>)}</ul>
        </section>
      )}
      <section aria-labelledby="posts-title">
        <h2 id="posts-title" className={cx(!data.records.length && 'sr-only')}>{project ? `Posts from ${project.name}` : 'Your posts'}</h2>
        {mine.length ? <Table records={mine} data={data} goal={goal} projectId={project?.id} /> : data.records.length ? <p className="quiet">None of your posts is attached to a cut from this project yet.</p> : <Empty />}
      </section>
      {unposted.length > 0 && (
        <section aria-labelledby="unposted-title"><h2 id="unposted-title">Not posted yet, as far as CUT knows</h2>
          <ul className="ap-unposted">{unposted.map((c) => { const s = project!.sequences[c.sequenceId]; return (
            <li key={c.id}><Picture src={url.still(project!.id, s.id, 0, 108, contentHash(project!, s.id))} alt="" loading="lazy" fallback={<Mark size={16} />} /><div><b className="clamp-2">{c.name}</b><small>{PLATFORM_NAME[c.destination]}, {clock(cutSeconds(s))}</small><span><Button size="sm" onClick={() => open({ kind: 'post', projectId: project!.id, cutId: c.id })}>I posted this</Button>{c.derivedFrom && <Button size="sm" tone="plain" onClick={() => open({ kind: 'versions', projectId: project!.id, cutId: c.id })}>Compare</Button>}</span></div></li>); })}</ul>
        </section>
      )}
      {project && project.cuts.some((c) => c.destination === 'reels') && (
        <section className="ap-trial-line"><FlaskConical size={18} aria-hidden /><div><h2>Trial Reels</h2><p>Some Instagram accounts can show a Reel to people who do not follow them before anyone else sees it. CUT can write you a plan for that. You do the posting.</p></div><Button onClick={() => open({ kind: 'trial', projectId: project.id })}>Plan a trial</Button></section>
      )}
      {rest.length > 0 && <section aria-labelledby="rest-title"><h2 id="rest-title">Your other posts</h2><p className="ap-lead">These are your history. New posts are compared with the ones that are like for like.</p><Table records={rest} data={data} goal={goal} projectId={project?.id} /></section>}
    </>
  );
}

function Empty() {
  const open = useInsights((s) => s.open);
  return (
    <div className="ap-empty">
      <div className="empty"><h3>Come back after you post</h3><p>Tell CUT what the platform reports, and it shows which frame, line and sound people were on when they left. It then makes a version with one thing changed, so your next post teaches you something.</p></div>
      <ul className="ap-ways">
        <li><h4>Add a post</h4><p>Say which cut you posted, where and when. CUT works out when its numbers are worth reading.</p><Button onClick={() => open({ kind: 'post' })}>Add a post</Button></li>
        <li><h4>Bring in numbers</h4><p>Choose a CSV, paste rows, or type what the app shows. A missing number stays unknown.</p><Button onClick={() => open({ kind: 'numbers' })}>Add numbers</Button></li>
        <li><h4>Add a retention graph</h4><p>Export it from the platform or type in points. CUT will not draw one from an average.</p><small className="quiet">Open a post to add its graph.</small></li>
      </ul>
    </div>
  );
}

function Table({ records, data, goal, projectId }: { records: PostRecord[]; data: InsightsState; goal: Goal; projectId?: string }) {
  return (
    <table className="ap-posts">
      <thead><tr><th>Post</th><th>Posted</th><th>{GOALS[goal].label}</th><th>Views</th><th>Against your own posts</th><th>Graph</th><th>Next reading</th></tr></thead>
      <tbody>{records.map((r) => <Row key={r.post.id} r={r} data={data} goal={goal} projectId={projectId} />)}</tbody>
    </table>
  );
}
function Row({ r, data, goal, projectId }: { r: PostRecord; data: InsightsState; goal: Goal; projectId?: string }) {
  const { post } = r, link = data.links[post.id], point = latestPoint(r), g = point ? goalReading(r, goal, point) : null, href = to.insights(projectId, { post: post.id });
  const c = useMemo(() => (point && point !== 'other' ? comparePosts(r, data.records, { bucket: point, goal }) : null), [r, data.records, point, goal]);
  const next = nextPoint(reviewPoints(r, goal));
  return (
    <tr onClick={(e) => { if (!(e.target as HTMLElement).closest('a, button')) navigate(href); }}>
      <td><div className="ap-posts-name">{link && !link.gone ? <Picture src={postedStill(post.id, 0, 108, post.creative?.hash)} alt="" loading="lazy" fallback={<i><Mark size={14} /></i>} /> : <i><Mark size={14} /></i>}<div><a href={href} className="clamp-1">{postTitle(post, link?.cutName)}</a><small>{platformName(post.platform)}{post.trial && ', Trial Reel'}{post.sponsorship === 'paid' && ', paid'}{link ? '' : ', not attached to a cut'}</small></div></div></td>
      <td>{when(post.uploadedAt, 'day')}</td>
      <td>{g?.value !== null && g?.value !== undefined && g.metric ? <><span className="mono">{amount(g.value, unitOf(r, g.metric))}</span><small>{metricLabel(post.platform, g.metric)}{g.rate ? `, ${share(g.rate.value, 1)} of ${counted(post.platform, g.rate.per)}` : ''}</small></> : <span className="ap-none">{point ? 'Not reported' : 'No reading yet'}</span>}</td>
      <td className="mono">{g && g.views !== null ? amount(g.views, 'count') : <span className="ap-none">{point ? 'Not reported' : ''}</span>}{point && <small>{pointName[point]}</small>}</td>
      <td>{c ? <Verdict c={c} /> : <span className="ap-none">{point ? 'Age not known' : ''}</span>}</td>
      <td>{r.curves.length ? <span className="ap-has"><ChartSpline size={14} aria-hidden />{plural(r.curves.length, 'graph')}</span> : <span className="ap-none">None</span>}</td>
      <td>{next}</td>
    </tr>
  );
}
const unitOf = (r: PostRecord, name: string) => r.snapshots.flatMap((s) => s.metrics).find((m) => m.name === name)?.unit ?? 'count';
export function Verdict({ c }: { c: Comparison }) {
  const n = c.goal?.measure?.reference.posts ?? c.references.length;
  return <span className={cx('ap-verdict', c.verdict)}>{VERDICT[c.verdict]}<small>{plural(n, 'comparable post')}</small></span>;
}
function nextPoint(points: ReviewPoint[]): React.ReactNode {
  const open = points.find((p) => p.state === 'open'), soon = points.find((p) => p.state === 'upcoming');
  if (points[0].state === 'not-posted') return <span className="ap-none">Needs a posting time</span>;
  if (open) return <><b>{pointName[open.bucket]}, now</b><small>until {dayAndTime(open.closesAt!)}</small></>;
  if (soon) return <>{pointName[soon.bucket]}<small>{dayAndTime(soon.dueAt!)}</small></>;
  return <span className="ap-none">{points.every((p) => p.state === 'done') ? 'All read' : 'None left'}</span>;
}
