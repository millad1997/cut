/** One recommendation: what to try next, what it rests on, and what would change CUT's mind. */
import type { Cut, Project } from '@cut/core';
import type { DropReport } from '@cut/insights/drops.ts';
import type { Goal } from '@cut/insights/goals.ts';
import { nextExperiment, type Experiment } from '@cut/insights/playbook.ts';
import type { PostRecord, RetentionCurve } from '@cut/insights/types.ts';
import type { InsightsState } from '@cut/insights/wire.ts';
import { useEffect, useState } from 'react';
import { KIND_LABEL } from '@cut/insights/alternates.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button } from '../ui/index.tsx';
import { insightsApi } from './api.ts';
import { useInsights } from './state.ts';

const BASIS: Record<Experiment['basis'], string> = { measured: 'From this cut’s own retention graph', compared: 'From how this post did against your others', 'starting-point': 'A starting point. Nothing has been measured yet' };

export function Next({ project, cut, record, report, curve, data, goal }: { project: Project; cut: Cut; record: PostRecord | null; report: DropReport | null; curve: RetentionCurve | null; data: InsightsState; goal: Goal }) {
  const [e, setE] = useState<Experiment | null>(null), [busy, setBusy] = useState(false), open = useInsights((s) => s.open);
  // Trying out changes takes a moment, so it waits until the page is on screen.
  useEffect(() => { setE(null); const t = setTimeout(() => setE(nextExperiment({ project, cut, record, report, curve, history: data.records, outcomes: data.outcomes, goal })), 120); return () => clearTimeout(t); }, [project, cut, record, report, curve, data, goal]);
  const make = async () => {
    if (!e?.alternate || e.kind === 'collect') return;
    setBusy(true);
    try {
      const made = await insightsApi.alternate(project.id, { cutId: cut.id, kind: e.kind, ...(record && { postId: record.post.id }), ...(curve && { curveId: curve.id }), ...(e.dropId && { dropId: e.dropId }) });
      if (useProject.getState().payload?.project.id === project.id) await useProject.getState().refresh();
      await useInsights.getState().load();
      open({ kind: 'versions', projectId: project.id, cutId: made.cut.id, made: made.verified });
    } catch (err) { toastError(err, 'The alternate was not made.'); } finally { setBusy(false); }
  };
  return (
    <section className="ap-next" aria-labelledby="next-title">
      <h2 id="next-title">Try this next</h2>
      {!e ? <p className="quiet" aria-busy>Weighing up what to change</p> : (
        <>
          <div className="ap-next-what"><h3>{e.title}</h3><p>{e.change}</p>{e.alternate ? <Button tone="light" busy={busy} onClick={() => void make()}>Make this alternate</Button> : record && <Button tone="light" onClick={() => open({ kind: 'curve', postId: record.post.id })}>Add a retention graph</Button>}</div>
          <dl className="facts ap-next-why">
            <div><dt>{BASIS[e.basis]}</dt><dd><ul>{e.why.filter((w) => !e.prediction?.startsWith(w)).map((w) => <li key={w}>{w}</li>)}</ul></dd></div>
            {e.prediction && <div><dt>Prediction</dt><dd>{e.prediction}</dd></div>}
            <div><dt>What would reverse this</dt><dd>{e.reverseIf}</dd></div>
            <div><dt>Write down</dt><dd>{e.record.join('. ')}.</dd></div>
            {e.passedOver.length > 0 && <div><dt>Passed over</dt><dd><ul>{e.passedOver.map((x) => <li key={x.kind}>{KIND_LABEL[x.kind]}: {x.why}</li>)}</ul></dd></div>}
          </dl>
        </>
      )}
    </section>
  );
}
