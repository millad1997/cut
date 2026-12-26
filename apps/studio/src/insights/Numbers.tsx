/** Every number of one post at each review point, with what it means and where it came from. Nothing missing is shown as zero. */
import type { Goal } from '@cut/insights/goals.ts';
import { goalReading, GOALS } from '@cut/insights/goals.ts';
import { metricDef, OTHER, type MetricDef } from '@cut/insights/metrics.ts';
import { reviewPoints, type ReviewPoint } from '@cut/insights/plan.ts';
import { snapshotFor, type Metric, type PostRecord, type Snapshot } from '@cut/insights/types.ts';
import { Trash2 } from 'lucide-react';
import { useMemo } from 'react';
import { Button, cx, IconButton } from '../ui/index.tsx';
import { toast } from '../state/ui.ts';
import { insightsApi } from './api.ts';
import { act, useInsights } from './state.ts';
import { amount, counted, dayAndTime, hoursOld, latestPoint, metricLabel, NOT_REPORTED, pointName, sentence, share, takenOver, when, windowOf } from './words.ts';

const GROUPS: [MetricDef['role'] | 'other', string][] = [['volume', 'How many saw it'], ['attention', 'Whether they kept watching'], ['response', 'What they did'], ['outcome', 'Results for you'], ['other', 'Kept as reported']];

export function Numbers({ record: r, goal }: { record: PostRecord; goal: Goal }) {
  const points = useMemo(() => reviewPoints(r, goal), [r, goal]), open = useInsights((s) => s.open), { post } = r;
  const main = points.map((p) => snapshotFor(r, p.bucket)), shown = new Set(main.filter(Boolean).map((s) => s!.id)), extra = r.snapshots.filter((s) => !shown.has(s.id)).sort((a, b) => (a.hoursSincePosting ?? 0) - (b.hoursSincePosting ?? 0));
  const names = useMemo(() => [...new Set([...points[1].record.map((x) => x.name), ...r.snapshots.flatMap((s) => s.metrics.map((m) => m.name))])], [points, r]);
  const latest = latestPoint(r), wanted = (latest && goalReading(r, goal, latest).metric) ?? GOALS[goal].measures[post.platform][0], cols: { point: ReviewPoint | null; snap: Snapshot | undefined }[] = [...points.map((point, i) => ({ point, snap: main[i] })), ...extra.map((snap) => ({ point: null, snap }))];
  const remove = async (s: Snapshot) => { if (await act(() => insightsApi.deleteReading(s.id), 'The reading was not removed.')) toast('Removed that reading.', 'info'); };
  return (
    <section aria-labelledby="numbers-title">
      <div className="section-head"><h2 id="numbers-title">Numbers</h2><span className="spacer" /><Button size="sm" onClick={() => open({ kind: 'numbers', postId: post.id, mode: 'type' })}>Type in a reading</Button><Button size="sm" onClick={() => open({ kind: 'numbers', postId: post.id, mode: 'file' })}>From a file</Button></div>
      <div className="ap-numbers-scroll"><table className="ap-numbers">
        <thead><tr><th>Number</th>{cols.map(({ point, snap }, i) => <th key={i} className={cx('n', point?.state)}><PointHead point={point} snap={snap} onRemove={snap && (() => void remove(snap))} /></th>)}</tr></thead>
        {GROUPS.map(([role, label]) => {
          const rows = names.filter((n) => (metricDef(post.platform, n)?.role ?? 'other') === role);
          return rows.length > 0 && (
            <tbody key={role}>
              <tr className="group"><th colSpan={cols.length + 1} scope="rowgroup">{label}</th></tr>
              {rows.map((n) => {
                const def = metricDef(post.platform, n), any = r.snapshots.flatMap((s) => s.metrics).find((m) => m.name === n), over = takenOver(post.platform, def?.denominator ?? any?.denominator ?? null);
                return (
                  <tr key={n} className={cx(n === wanted && 'wanted')}>
                    <th scope="row"><span>{n.startsWith(OTHER) ? sentence(any?.asReportedName ?? n.slice(OTHER.length)) : metricLabel(post.platform, n)}{n === wanted && <em>your goal</em>}</span><small>{def?.definition ?? any?.definition}{over && ` Taken over ${over}.`}{def?.caveat && ` ${def.caveat}`}{def && def.basis !== 'plain' && <> <a className="link" href={def.source.url} target="_blank" rel="noreferrer noopener" title={def.source.label}>{def.basis === 'platform' ? 'Source' : 'Reported by others'}</a></>}</small></th>
                    {cols.map(({ snap }, i) => <td key={i} className="n">{snap ? <Value m={snap.metrics.find((m) => m.name === n)} snap={snap} def={def} platform={post.platform} /> : null}</td>)}
                  </tr>
                );
              })}
            </tbody>
          );
        })}
      </table></div>
      <p className="quiet ap-source-line">Definitions with a source follow the platform’s own page. The others give the everyday meaning of the label. No platform publishes how much each number counts towards who sees a post, so CUT does not weigh them.</p>
    </section>
  );
}
function PointHead({ point, snap, onRemove }: { point: ReviewPoint | null; snap?: Snapshot; onRemove?(): void }) {
  const name = point ? pointName[point.bucket] : pointName.other, from = [...new Set(snap?.metrics.filter((m) => m.value !== null).map((m) => m.source))];
  const state = snap ? <>{hoursOld(snap.hoursSincePosting)}{snap.takenAt && <>, read {when(snap.takenAt, 'day')}</>}{from.length > 0 && <span className="from" title={from.join(', ')}>From {from.map((f) => (f === 'Typed in' || f === 'Pasted text' ? f.toLowerCase().replace('typed in', 'typing') : f)).join(', ')}</span>}</> : point?.state === 'open' ? <>Due now, until {dayAndTime(point.closesAt!)}</> : point?.state === 'upcoming' ? <>Due {dayAndTime(point.dueAt!)}</> : point?.state === 'missed' ? 'No reading was made then' : point ? windowOf(point.bucket) : '';
  return <div className="ap-point-head" title={point?.use}><span>{onRemove && <IconButton size="sm" label={`Remove the ${name.toLowerCase()} reading`} onClick={onRemove}><Trash2 size={12} /></IconButton>}{name}</span><small>{state}</small></div>;
}
function Value({ m, snap, def, platform }: { m?: Metric; snap: Snapshot; def?: MetricDef; platform: PostRecord['post']['platform'] }) {
  if (!m || m.value === null) return <span className="ap-none">{NOT_REPORTED}</span>;
  const per = def?.per.find((d) => (snap.metrics.find((x) => x.name === d)?.value ?? 0) > 0), whole = per && snap.metrics.find((x) => x.name === per)!.value!;
  return <><span className="mono" title={`${m.asReportedName}, from ${m.source}`}>{amount(m.value, m.unit)}</span>{whole && <small>{share(m.value, whole)} of {counted(platform, per!)}</small>}</>;
}
