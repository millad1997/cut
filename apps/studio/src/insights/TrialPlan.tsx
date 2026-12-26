/** A plan to follow by hand in the Instagram app. CUT cannot post, so every step is the user's. */
import { trialReelsPlan, type TrialPlan } from '@cut/insights/plan.ts';
import { Copy, ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { copyText } from '../project/Results.tsx';
import { Button, Checkbox, Dialog, Note } from '../ui/index.tsx';
import { useProjectById } from './parts.tsx';
import { useGoal } from './state.ts';

const asText = (p: TrialPlan): string => [p.title, '', p.eligibility, '', ...p.versions.map((v, i) => `${String.fromCharCode(65 + i)}. ${v.name}: ${v.difference}`), '', ...p.steps.map((s, i) => `${i + 1}. ${s.title}. ${s.detail}`), '', 'Write down:', ...p.record.map((r) => `- ${r.label}: ${r.definition}`), '', `Deciding: ${p.decide}`, '', ...p.caveats, '', `${p.source.label}: ${p.source.url}`].join('\n');

export function TrialPlanSheet({ projectId, onClose }: { projectId: string; onClose(): void }) {
  const project = useProjectById(projectId), { goal } = useGoal(projectId), reels = project?.cuts.filter((c) => c.destination === 'reels') ?? [];
  const [off, setOff] = useState<Set<string>>(new Set()), chosen = reels.filter((c) => !off.has(c.id)), plan = chosen.length ? trialReelsPlan(chosen, goal) : null;
  return (
    <Dialog title={plan?.title ?? 'Trial Reels'} width={820} onClose={onClose} foot={plan && <><span className="export-sum">For accounts that have the Trial switch</span><Button onClick={() => void copyText(asText(plan), 'plan')}><Copy size={13} />Copy as text</Button><Button tone="light" onClick={onClose}>Done</Button></>}>
      {!project ? <p className="quiet" aria-busy>Opening the project</p> : !reels.length ? <Note>This project has no Reels. Make a cut for Reels first, because Trial Reels only exist on Instagram.</Note> : (
        <div className="ap-trial">
          <Note>{plan?.eligibility ?? 'Choose at least one Reel.'}</Note>
          <section><h3>Versions</h3><ul className="ap-trial-versions">{reels.map((c) => <li key={c.id}><Checkbox label={<><b>{c.name}</b> <span className="quiet">{c.derivedFrom?.change ?? 'The original version.'}</span></>} checked={!off.has(c.id)} onChange={(on) => { const next = new Set(off); if (on) next.delete(c.id); else next.add(c.id); setOff(next); }} /></li>)}</ul></section>
          {plan && <>
            <section><h3>What to do</h3><ol className="ap-trial-steps">{plan.steps.map((s) => <li key={s.title}><b>{s.title}</b><p>{s.detail}</p></li>)}</ol></section>
            <section><h3>What to write down</h3><dl className="ap-trial-record">{plan.record.map((r) => <div key={r.name}><dt>{r.label}</dt><dd>{r.definition}</dd></div>)}</dl></section>
            <section><h3>How to decide</h3><p>{plan.decide}</p><ul className="ap-drop-notes">{plan.caveats.map((c) => <li key={c}>{c}</li>)}</ul></section>
            <p className="quiet"><a className="link" href={plan.source.url} target="_blank" rel="noreferrer">{plan.source.label}<ExternalLink size={11} /></a> {plan.source.note}</p>
          </>}
        </div>
      )}
    </Dialog>
  );
}
