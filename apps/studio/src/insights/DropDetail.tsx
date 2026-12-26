/** One drop, taken apart: what was on screen, said, heard and cut, two possible reasons, and a one-change version to test each. */
import { framesToSec, type Project } from '@cut/core';
import { KIND_LABEL, proposeAlternate, type Alternate } from '@cut/insights/alternates.ts';
import type { Drop, DropReport } from '@cut/insights/drops.ts';
import { explain, type AlternateKind, type PredictedIssue } from '@cut/insights/explain.ts';
import type { PostRecord, RetentionCurve } from '@cut/insights/types.ts';
import type { Levels } from '@cut/insights/wire.ts';
import { ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { url } from '../api.ts';
import { plural } from '../lib/format.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx, IconButton, Note } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { insightsApi } from './api.ts';
import { useInsights } from './state.ts';
import { stillOf, type Edit } from './useEdit.ts';
import { at } from './words.ts';

export interface SeenDrop { drop: Drop; report: DropReport; curve: RetentionCurve; record: PostRecord }
type Tried = Partial<Record<AlternateKind, Alternate | { ok: false; why: string }>>;
const KINDS = Object.keys(KIND_LABEL) as AlternateKind[];

/** Works out each possible change a moment after the panel opens, one at a time, so the replay starts without a hitch. */
function useTests(edit: Edit, drop: Drop, curve: RetentionCurve, order: AlternateKind[], variantId: string | undefined, on: boolean): Tried {
  const [tried, set] = useState<Tried>({}), key = order.join();
  useEffect(() => {
    set({});
    if (!on) return;
    let stop = false, timer: ReturnType<typeof setTimeout>;
    const next = (i: number) => {
      if (stop || i >= order.length) return;
      const kind = order[i], r = proposeAlternate(edit.project, edit.cut, drop, { kind, curve, ...(kind === 'swap-opening' && variantId && { variantId }) });
      set((t) => ({ ...t, [kind]: r.ok ? r : { ok: false, why: r.skipped[0]?.why ?? 'This is not possible here.' } }));
      timer = setTimeout(() => next(i + 1), 16);
    };
    timer = setTimeout(() => next(0), 60);
    return () => { stop = true; clearTimeout(timer); };
  }, [edit, drop, curve, key, variantId, on]);
  return tried;
}

export function DropDetail({ seen, edit, exact, onReplay, onPick, onClose }: { seen: SeenDrop; edit: Edit; /** False when only a changed copy of the cut is left to look at. */ exact: boolean; onReplay(from: number, to: number): void; onPick(d: Drop): void; onClose(): void }) {
  const { drop, report, curve, record } = seen, { moment: m } = drop, seq = edit.project.sequences[edit.cut.sequenceId], order = report.drops, i = order.findIndex((d) => d.id === drop.id);
  const others = seq.openings?.variants.filter((v) => v.id !== seq.openings!.active) ?? [], [variant, setVariant] = useState(others[0]?.id);
  const reasons = useMemo(() => explain(drop, edit.project, edit.cut), [drop, edit]);
  const wanted = useMemo(() => [...new Set([...reasons.flatMap((r) => r.tests), ...KINDS])], [reasons]), tried = useTests(edit, drop, curve, wanted, variant, report.aligned);
  const [making, setMaking] = useState<AlternateKind | null>(null);

  const possible = (k: AlternateKind) => tried[k]?.ok === true, first = reasons[0].tests.find(possible), firstDone = first || reasons[0].tests.every((k) => tried[k]);
  const second = firstDone ? reasons[1].tests.find((k) => possible(k) && k !== first) ?? reasons[1].tests.find(possible) : undefined;
  const make = async (kind: AlternateKind) => {
    setMaking(kind);
    try {
      const made = await insightsApi.alternate(edit.project.id, { cutId: edit.cut.id, kind, postId: record.post.id, curveId: curve.id, dropId: drop.id, ...(kind === 'swap-opening' && variant && { variantId: variant }) });
      if (useProject.getState().payload?.project.id === edit.project.id) await useProject.getState().refresh();
      await useInsights.getState().load();
      useInsights.getState().open({ kind: 'versions', projectId: edit.project.id, cutId: made.cut.id, made: made.verified });
    } catch (e) { toastError(e, 'The alternate was not made.'); } finally { setMaking(null); }
  };
  const test = (kind: AlternateKind | undefined, tests: AlternateKind[]) => {
    const r = kind && tried[kind];
    if (r?.ok) return <Test kind={kind!} r={r} busy={making === kind} disabled={making !== null} onMake={() => void make(kind!)}>{kind === 'swap-opening' && others.length > 1 && <OpeningPick edit={edit} value={variant} onChange={setVariant} />}</Test>;
    if (!report.aligned) return null;
    if (!tests.length) return <p className="ap-test-none">CUT has no automatic change for this one. Try it by hand in the editor.</p>;
    if (tests.some((k) => !tried[k])) return <p className="ap-test-none" aria-busy>Working out a change to test this</p>;
    return <p className="ap-test-none">{KIND_LABEL[tests[0]]} is not possible: {(tried[tests[0]] as { why: string }).why}</p>;
  };

  return (
    <div className="ap-drop">
      <header className="ap-drop-head">
        <h3>{drop.zone === 'opening' ? 'People left at the start' : drop.zone === 'ending' ? 'People left at the end' : 'People left here'}<span className="mono">{at(drop.fromSec)} to {at(drop.toSec)}</span></h3>
        <Button size="sm" onClick={() => onReplay(m.replay.from, m.replay.to)}><RotateCcw size={12} />Replay</Button>
        {order.length > 1 && <><IconButton size="sm" label="Drop before this one in the list" disabled={i <= 0} onClick={() => onPick(order[i - 1])}><ChevronLeft size={14} /></IconButton><span className="mono quiet">{i + 1}/{order.length}</span><IconButton size="sm" label="Next drop in the list" disabled={i >= order.length - 1} onClick={() => onPick(order[i + 1])}><ChevronRight size={14} /></IconButton></>}
        <IconButton size="sm" label="Close" onClick={onClose}><X size={14} /></IconButton>
      </header>
      <div className="ap-drop-body">
        <section className="ap-drop-size">
          <p className="ap-drop-lead"><b>{Math.round(drop.fromPct)}%</b> were still watching, then <b>{Math.round(drop.toPct)}%</b>.</p>
          <p>{drop.timesUsual !== null && drop.timesUsual > 1.05 ? `That is ${Math.round(drop.timesUsual * 10) / 10} times as fast as this video usually loses people. ` : ''}{drop.viewersLost !== null ? `About ${drop.viewersLost.toLocaleString('en')} ${drop.viewersLost === 1 ? 'viewer' : 'viewers'}. ` : ''}The moment is known to within {drop.timingSec} s.</p>
          {(drop.notes.length > 0 || drop.confidence === 'slight') && <ul className="ap-drop-notes">{drop.confidence === 'slight' && <li>This is a slight drop. It could be noise in the graph.</li>}{drop.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        </section>
        <Moment drop={drop} edit={edit} exact={exact} />
        <section className="ap-reasons" aria-label="Two possible reasons">
          <h4>Two possible reasons</h4>
          {!report.aligned && <Note tone="warn">{report.warnings[0]} Attach the post to the version that went out before testing a change.</Note>}
          <ol>
            {reasons.map((r, n) => (
              <li key={r.cause}>
                <p className="ap-reason-text">{r.text}</p>
                <ul className="ap-reason-facts">{r.facts.map((f) => <li key={f}>{f}</li>)}</ul>
                {test(n ? second : first, r.tests)}
              </li>
            ))}
          </ol>
          <p className="ap-reason-note">These are guesses built on what is on the timeline. A graph shows when people left, never why.</p>
          {report.aligned && <OtherTests tried={tried} used={[first, second]} making={making} onMake={(k) => void make(k)} />}
        </section>
      </div>
    </div>
  );
}

function OpeningPick({ edit, value, onChange }: { edit: Edit; value?: string; onChange(id: string): void }) {
  const o = edit.project.sequences[edit.cut.sequenceId].openings!;
  return <select className="select sm" aria-label="Which opening" value={value} onChange={(e) => onChange(e.target.value)}>{o.variants.filter((v) => v.id !== o.active).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>;
}
function Test({ kind, r, busy, disabled, onMake, children }: { kind: AlternateKind; r: Alternate; busy: boolean; disabled: boolean; onMake(): void; children?: React.ReactNode }) {
  return (
    <div className="ap-test">
      <p><b>{KIND_LABEL[kind]}.</b> {r.change.summary}</p>
      {children}
      <details><summary>What should happen</summary><p>{r.prediction.text}</p><p>{r.prediction.reverseIf}</p></details>
      <Button size="sm" tone="light" busy={busy} disabled={disabled} onClick={onMake}>Make this alternate</Button>
    </div>
  );
}
function OtherTests({ tried, used, making, onMake }: { tried: Tried; used: (AlternateKind | undefined)[]; making: AlternateKind | null; onMake(k: AlternateKind): void }) {
  const rest = KINDS.filter((k) => !used.includes(k) && tried[k]);
  if (!rest.length) return null;
  return (
    <details className="ap-other-tests"><summary>Other single changes</summary><ul>{rest.map((k) => {
      const r = tried[k]!;
      return <li key={k} className={cx(!r.ok && 'no')}><p><b>{KIND_LABEL[k]}.</b> {r.ok ? r.change.summary : r.why}</p>{r.ok && <Button size="sm" busy={making === k} disabled={making !== null} onClick={() => onMake(k)}>Make this alternate</Button>}</li>;
    })}</ul></details>
  );
}

// ── the moment itself ──

const known = new Map<string, Promise<Levels>>();
function useLevels(edit: Edit, on: boolean): Levels | null | undefined {
  const [levels, set] = useState<Levels | null>(), key = `${edit.project.id}|${edit.cut.sequenceId}|${edit.hash}`;
  useEffect(() => {
    if (!on) return;
    let gone = false;
    const p = known.get(key) ?? insightsApi.levels(edit.project.id, edit.cut.sequenceId, edit.current || !edit.postId ? undefined : edit.postId);
    known.set(key, p);
    p.then((l) => { if (!gone) set(l); }, () => { known.delete(key); if (!gone) set(null); });
    return () => { gone = true; };
  }, [key, on]);
  return levels;
}
const levelAt = (l: Levels, sec: number): number => l.lufs[Math.max(0, Math.min(l.lufs.length - 1, Math.round((sec - l.windowSec / 2) / l.stepSec)))];
function loudness(l: Levels, sec: number): string {
  const v = levelAt(l, sec), gap = Math.round(v - l.overall);
  if (v <= -69.5) return 'Silent at this moment.';
  return `${v.toFixed(1).replace('-', '−')} LUFS, ${gap === 0 ? 'as loud as' : `${Math.abs(gap)} dB ${gap < 0 ? 'quieter' : 'louder'} than`} the cut as a whole.`;
}

const BUS: Record<string, string> = { voice: 'voice', source: 'original sound', sfx: 'effects', music: 'music' };
function Moment({ drop, edit, exact }: { drop: Drop; edit: Edit; exact: boolean }) {
  const { moment: m } = drop, seq = edit.project.sequences[edit.cut.sequenceId], fps = seq.fps, sec = (f: number) => framesToSec(f, fps);
  const heard = m.sound.length > 0 || seq.tracks.some((t) => t.kind === 'audio' && t.clips.length), levels = useLevels(edit, heard);
  const shots = [drop.fromFrame, drop.steepestFrame, Math.min(seq.duration - 1, drop.toFrame)].filter((f, i, a) => a.indexOf(f) === i), top = m.picture[0], pay = edit.cut.promise?.paidAtFrame;
  // Only the kinds of sound that are playing: names of single effects and spoken clips say nothing here.
  const edits = editsNear(m.edits, m.sec), beds = [...new Set(m.sound.map((s) => BUS[s.bus] ?? s.name))];
  return (
    <section className="ap-moment" aria-label="At that moment">
      <ul className="ap-moment-shots">{shots.map((f) => <li key={f} className={cx(f === drop.steepestFrame && 'on')}><Picture src={stillOf(edit, f, 216)} alt={`Frame at ${at(sec(f))}`} style={{ aspectRatio: seq.width / seq.height }} fallback={<i style={{ aspectRatio: seq.width / seq.height }} />} /><span className="mono">{at(sec(f))}</span></li>)}</ul>
      <dl className="ap-moment-facts">
        {!exact && <div><dt>Careful</dt><dd>The posted edit is no longer available, so this is the cut as it is now.</dd></div>}
        <div><dt>Picture</dt><dd>{top ? <>{top.name}{top.source && <span className="quiet"> at {at(top.source.sec)} of the recording</span>}</> : 'No shot, only text or a background.'}</dd></div>
        <div><dt>Line</dt><dd>{!m.lines.length ? 'Nothing is said or subtitled.' : m.lines.length === 1 ? `“${m.lines[0].text}”` : <ul>{m.lines.slice(0, 5).map((l) => <li key={l.sec} className={cx(l.sec !== m.line?.sec && 'aside')}><span className="mono">{at(l.sec)}</span> “{l.text}”</li>)}</ul>}</dd></div>
        {m.onScreenText.length > 0 && <div><dt>Text</dt><dd>{m.onScreenText.map((t) => `“${t.text}”`).join(', ')}</dd></div>}
        <div><dt>Sound</dt><dd>{!heard ? 'This cut has no sound.' : levels === undefined ? <span className="quiet" aria-busy>Measuring the mix</span> : levels === null ? 'The mix could not be measured.' : <>{loudness(levels, m.sec)}<Meter levels={levels} from={sec(m.replay.from)} to={sec(m.replay.to)} a={drop.fromSec} b={drop.toSec} /></>}{beds.length > 0 && <span className="quiet">Playing: {beds.join(', ')}.</span>}</dd></div>
        <div><dt>Edit</dt><dd>{edits.length ? <ul>{edits.slice(0, 5).map((e) => <li key={e.label}><span className="mono">{at(e.sec)}</span> {e.label}{e.times > 1 && <span className="quiet">, {e.times} times by {at(e.last)}</span>}</li>)}{edits.length > 5 && <li className="quiet">and {plural(edits.length - 5, 'other change')}</li>}</ul> : 'No cut, text or action changes here.'}</dd></div>
        <div><dt>Result</dt><dd>{m.payoffShown === null ? 'This cut has no moment marked as its result.' : m.payoffShown ? `Already shown${pay !== undefined ? `, at ${at(sec(pay))}` : ''}.` : `Not shown yet${pay !== undefined ? `. It comes at ${at(sec(pay))}` : ''}.`}</dd></div>
      </dl>
    </section>
  );
}
/** The same thing happening over and over is one entry. Cuts first, then whatever is closest to the fastest loss. */
function editsNear(list: Drop['moment']['edits'], sec: number): { label: string; sec: number; last: number; times: number }[] {
  const by = new Map<string, { label: string; what: string; sec: number; last: number; times: number }>();
  for (const e of list) { const k = by.get(e.label); if (k) { k.last = e.sec; k.times++; } else by.set(e.label, { label: e.label.charAt(0).toUpperCase() + e.label.slice(1), what: e.what, sec: e.sec, last: e.sec, times: 1 }); }
  const rank = (e: { what: string }) => (e.what === 'cut' ? 0 : e.what === 'screen' ? 2 : 1);
  return [...by.values()].sort((a, b) => rank(a) - rank(b) || Math.abs(a.sec - sec) - Math.abs(b.sec - sec));
}
/** Loudness of the finished mix across the replayed seconds, with the drop marked. */
function Meter({ levels, from, to, a, b }: { levels: Levels; from: number; to: number; a: number; b: number }) {
  const n = Math.max(1, Math.round((to - from) / levels.stepSec)), W = 220, H = 26, lo = -50, hi = Math.max(-6, levels.overall + 8), w = W / n;
  return (
    <svg className="ap-meter" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Loudness from ${at(from)} to ${at(to)}`}>
      <rect x={((a - from) / (to - from)) * W} width={Math.max(2, ((b - a) / (to - from)) * W)} y={0} height={H} className="ap-curve-drop on" />
      {Array.from({ length: n }, (_, i) => { const v = levelAt(levels, from + (i + 0.5) * levels.stepSec), h = Math.max(1, ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * H); return <rect key={i} x={i * w} width={Math.max(0.5, w - 1)} y={H - h} height={h} />; })}
    </svg>
  );
}

export function GuessDetail({ issue, onClose }: { issue: PredictedIssue; onClose(): void }) {
  return (
    <div className="ap-drop ap-guess-detail">
      <header className="ap-drop-head"><h3>CUT’s guess<span className="mono">{at(issue.fromSec)} to {at(issue.toSec)}</span></h3><IconButton size="sm" label="Close" onClick={onClose}><X size={14} /></IconButton></header>
      <div className="ap-drop-body">
        <p className="ap-drop-lead">{issue.message}</p>
        <p>{issue.suggestion}</p>
        <dl className="ap-moment-facts"><div><dt>Rule</dt><dd>{issue.rule}</dd></div><div><dt>Basis</dt><dd>A rule of thumb of CUT’s own, applied to the edit. Nobody’s viewing was measured, so there is no number to go with it.</dd></div></dl>
      </div>
    </div>
  );
}
export const cutStill = (p: Project, seqId: string, frame: number, width: number, hash: string): string => url.still(p.id, seqId, frame, width, hash.slice(0, 12));
