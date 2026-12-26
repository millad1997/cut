/** One post next to the user's own comparable posts, or one version of a cut next to another. "Inconclusive" is the usual answer, and it says why. */
import { BUCKETS, type Bucket, type PostRecord } from '@cut/insights/types.ts';
import { comparePosts, compareVersions, type Comparison as Result, type Measured } from '@cut/insights/compare.ts';
import type { Goal } from '@cut/insights/goals.ts';
import type { InsightsState } from '@cut/insights/wire.ts';
import { useMemo, useState } from 'react';
import { plural } from '../lib/format.ts';
import { cx, Segmented } from '../ui/index.tsx';
import { VERDICT } from './Posts.tsx';
import { amount, counted, latestPoint, platformName, POINTS, pointName, postTitle } from './words.ts';

/** Posts of other edits of the same cut: its alternates, its original, or another opening. */
function family(r: PostRecord, data: InsightsState): { label: string; posts: PostRecord[]; mine: PostRecord[] }[] {
  const c = r.post.creative;
  if (!c) return [];
  const groups = new Map<string, PostRecord[]>();
  for (const x of data.records) if (x.post.creative && x.post.projectId === r.post.projectId && x.post.platform === r.post.platform && x.post.creative.hash !== c.hash && (x.post.creative.bodyHash === c.bodyHash || related(data, x.post.cutId, r.post.cutId))) groups.set(x.post.creative.hash, [...(groups.get(x.post.creative.hash) ?? []), x]);
  const mine = data.records.filter((x) => x.post.creative?.hash === c.hash && x.post.platform === r.post.platform);
  return [...groups.values()].map((posts) => ({ posts, mine, label: posts[0].post.cutId === r.post.cutId ? `Opening “${posts[0].post.creative!.openingLabel ?? 'another'}”` : data.links[posts[0].post.id]?.cutName ?? postTitle(posts[0].post) }));
}
const related = (data: InsightsState, a: string | null, b: string | null) => !!a && !!b && a !== b && data.outcomes.some((o) => (o.baseCutId === a && o.cutId === b) || (o.baseCutId === b && o.cutId === a));

export function Comparison({ record, data, goal }: { record: PostRecord; data: InsightsState; goal: Goal }) {
  const latest = latestPoint(record), [point, setPoint] = useState<Bucket>(latest && latest !== 'other' ? latest : '24h'), others = useMemo(() => family(record, data), [record, data]), [against, setAgainst] = useState(-1);
  const c = useMemo((): Result => { const f = others[against]; return f ? compareVersions(f.posts, f.mine, { bucket: point, goal, names: ['the other version', 'this one'] }) : comparePosts(record, data.records, { bucket: point, goal }); }, [record, data, point, goal, others, against]);
  const g = c.goal?.measure, rest = c.measures.filter((m) => m.id !== g?.id), title = (id: string) => { const r = data.records.find((x) => x.post.id === id); return r ? postTitle(r.post, data.links[id]?.cutName) : 'A post'; };
  return (
    <section aria-labelledby="compare-title">
      <div className="section-head"><h2 id="compare-title">Against your own posts</h2><span className="spacer" />
        {others.length > 0 && <select className="select sm" aria-label="Compare with" value={against} onChange={(e) => setAgainst(Number(e.target.value))}><option value={-1}>Comparable posts</option>{others.map((o, i) => <option key={i} value={i}>{o.label}, {plural(o.posts.length, 'post')}</option>)}</select>}
        <Segmented size="sm" label="Review point" value={point} options={POINTS.map((p) => ({ value: p, label: pointName[p] }))} onChange={setPoint} />
      </div>
      <div className="ap-cmp-top"><p className={cx('ap-cmp-verdict', c.verdict)}>{VERDICT[c.verdict]}</p><p>{c.summary}</p></div>
      {(g || rest.length > 0) && <table className="ap-cmp">
        <thead><tr><th>Number</th><th className="n">{against < 0 ? 'This post' : 'This version'}</th><th className="n">{against < 0 ? 'Your median' : 'Other version'}</th><th>Where it falls</th><th>What that means</th></tr></thead>
        <tbody>{[...(g ? [g] : []), ...rest].map((m) => <Line key={m.id} m={m} mine={m.id === g?.id} platform={record.post.platform} />)}</tbody>
        {c.volume.length > 0 && <tbody><tr className="group"><th colSpan={5} scope="rowgroup">How many saw it. Kept apart, because being shown more is not a result.</th></tr>{c.volume.map((m) => <Line key={m.id} m={m} platform={record.post.platform} />)}</tbody>}
      </table>}
      <ul className="ap-drop-notes">{c.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      {c.excluded.length > 0 && <details className="weak"><summary>{plural(c.excluded.length, 'post')} left out, and why</summary><ul>{c.excluded.map((e) => <li key={e.postId}><b>{title(e.postId)}</b><span>{e.reasons.join(' ')}</span></li>)}</ul></details>}
      <p className="sr-only">Compared at {point === 'other' ? 'another age' : BUCKETS[point].label} on {platformName(record.post.platform)}.</p>
    </section>
  );
}
function Line({ m, mine, platform }: { m: Measured; mine?: boolean; platform: PostRecord['post']['platform'] }) {
  const f = (v: number | null) => (v === null ? <span className="ap-none">Not reported</span> : amount(v, m.unit)), n = m.reference.posts;
  const good = m.verdict === 'higher' || m.verdict === 'lower' ? (m.verdict === m.better ? 'good' : 'poor') : '';
  return (
    <tr className={cx(mine && 'wanted')}>
      <th scope="row"><span>{m.label}{mine && <em>your goal</em>}</span>{m.denominator && m.kind === 'rate' && <small>{m.subject.events?.toLocaleString('en')} of {m.subject.viewers?.toLocaleString('en')} {counted(platform, m.denominator)}</small>}</th>
      <td className="n mono">{f(m.subject.value)}</td>
      <td className="n mono">{n ? f(m.reference.median) : <span className="ap-none">None yet</span>}{n > 0 && <small>{plural(n, 'post')}{m.reference.viewers && m.denominator ? `, ${m.reference.viewers.toLocaleString('en')} ${counted(platform, m.denominator)}` : ''}</small>}</td>
      <td><Strip m={m} /></td>
      <td><b className={cx('ap-cmp-word', m.verdict, good)}>{m.verdict === 'unknown' ? 'Unknown' : VERDICT[m.verdict]}</b><small>{m.why}{m.interval && m.reference.median !== null ? ` Likely gap ${gap(m.interval[0])} to ${gap(m.interval[1])} points.` : ''}</small></td>
    </tr>
  );
}
const gap = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v) < 10 ? Math.round(Math.abs(v) * 100) / 100 : Math.round(Math.abs(v))}`;

/** The range of the user's earlier posts, their median, and this post with the range chance allows. */
function Strip({ m }: { m: Measured }) {
  const { low, high, median, posts } = m.reference, v = m.subject.value;
  if (v === null || median === null || low === null || high === null) return null;
  const whisk = m.interval ? [median + m.interval[0], median + m.interval[1]] : [v, v], lo = Math.min(low, v, whisk[0]), hi = Math.max(high, v, whisk[1]), pad = (hi - lo || Math.abs(v) || 1) * 0.08, W = 200, x = (n: number) => ((n - lo + pad) / (hi - lo + 2 * pad)) * W;
  return (
    <svg className="ap-strip" width={W} height={26} role="img" aria-label={`Your ${posts} earlier posts run from ${amount(low, m.unit)} to ${amount(high, m.unit)}, with a median of ${amount(median, m.unit)}. This one is ${amount(v, m.unit)}.`}>
      <line x1={0} x2={W} y1={13} y2={13} className="ap-chart-grid" />
      <rect x={x(low)} width={Math.max(2, x(high) - x(low))} y={9} height={8} rx={2} className="ap-strip-range"><title>{`Your earlier posts: ${amount(low, m.unit)} to ${amount(high, m.unit)}`}</title></rect>
      <rect x={x(median) - 1} width={2} y={5} height={16} className="ap-strip-median"><title>{`Your median: ${amount(median, m.unit)}`}</title></rect>
      {m.interval && <line x1={x(whisk[0])} x2={x(whisk[1])} y1={13} y2={13} className="ap-strip-likely" />}
      <circle cx={x(v)} cy={13} r={5} className="ap-strip-this"><title>{`This post: ${amount(v, m.unit)}`}</title></circle>
    </svg>
  );
}
