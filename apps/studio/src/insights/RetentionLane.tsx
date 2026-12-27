/**
 * Audience retention along the editor's timeline, frame for frame. The editor mounts this above its ruler:
 *   <RetentionLane sequenceId pxPerFrame scrollLeft width onSeek onReplay />
 * `scrollLeft` is in pixels and may be negative, exactly as the ruler is drawn. Height is the lane's own business; it can be folded.
 * What was measured and what CUT merely suspects are drawn differently and never mixed (see Plot.tsx).
 */
import { framesToSec } from '@cut/core';
import type { Drop } from '@cut/insights/drops.ts';
import type { PredictedIssue } from '@cut/insights/explain.ts';
import { AlertTriangle, ChevronDown, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProject } from '../state/project.ts';
import { Button, cx } from '../ui/index.tsx';
import { DropDetail, GuessDetail } from './DropDetail.tsx';
import './insights.css';
import { CurveLine, DropMarks, Guesses, guessHeight, Legend, readingAt } from './Plot.tsx';
import { Sheets } from './Sheets.tsx';
import { recordsOfCut, useInsights, useInsightsData } from './state.ts';
import { hashOf, useEdit, useIssues, useReport } from './useEdit.ts';
import { curveName, platformName } from './words.ts';

export interface RetentionLaneProps { sequenceId: string; pxPerFrame: number; scrollLeft: number; width: number; onSeek(frame: number): void; onReplay(from: number, to: number): void }
const PLOT = 78, TOP = 4, LINE = PLOT - TOP, KEEP = 'cut.retention-lane';
/** `open` is only set once somebody folds or opens the lane. Until then it is open exactly when there is a measured graph: guesses alone are not worth a quarter of the timeline. */
const kept = (): { open?: boolean; guesses: boolean } => { try { return { guesses: true, ...JSON.parse(localStorage.getItem(KEEP) ?? '{}') }; } catch { return { guesses: true }; } };

export function RetentionLane({ sequenceId, pxPerFrame, scrollLeft, width, onSeek, onReplay }: RetentionLaneProps) {
  const project = useProject((s) => s.payload?.project ?? null), seq = project?.sequences[sequenceId], cut = project?.cuts.find((c) => c.sequenceId === sequenceId);
  const { data } = useInsightsData(), open = useInsights((s) => s.open);
  const [view, setView] = useState(kept), [picked, setPicked] = useState<string | null>(null), [item, setItem] = useState<string | null>(null), [hover, setHover] = useState<number | null>(null);
  const change = (v: Partial<ReturnType<typeof kept>>) => setView((old) => { const next = { ...old, ...v }; try { localStorage.setItem(KEEP, JSON.stringify(next)); } catch { /* private window */ } return next; });
  const lane = useRef<HTMLElement>(null);

  const mine = useMemo(() => recordsOfCut(data, cut?.id, project?.id), [data, cut?.id, project?.id]);
  const graphs = useMemo(() => mine.flatMap((record) => record.curves.map((curve) => ({ record, curve }))).sort((a, b) => (b.curve.takenAt ?? '').localeCompare(a.curve.takenAt ?? '')), [mine]);
  const shown = graphs.find((g) => g.curve.id === picked) ?? graphs[0] ?? null;
  const unfolded = view.open ?? !!shown;
  const edit = useEdit(shown?.record), watched = edit && 'edit' in edit ? edit.edit : null;
  // Without a copy of what was posted, the graph is laid over the cut as it is now, and the lane says so.
  const live = useMemo(() => (project && cut ? { project, cut, current: false, postId: null, hash: hashOf(project, cut.sequenceId) } : null), [project, cut]);
  const report = useReport(watched ?? (edit ? live : null), shown?.curve), issues = useIssues(project, sequenceId, cut);
  useEffect(() => setItem(null), [sequenceId, shown?.curve.id]);
  if (!seq || !cut) return null;

  const fps = seq.fps, x = (sec: number) => exactFrame(sec, fps) * pxPerFrame - scrollLeft, drops = report?.drops ?? [], drop = drops.find((d) => d.id === item), guess = issues.find((i) => i.id === item);
  const pick = (d: Drop) => { setItem(d.id); onReplay(d.moment.replay.from, d.moment.replay.to); };
  const pickGuess = (i: PredictedIssue) => { setItem(i.id); onSeek(i.fromFrame); };
  const guessH = view.guesses ? guessHeight(issues) : 0, changed = shown && watched && !watched.current, parent = cut.derivedFrom && project!.cuts.find((c) => c.id === cut.derivedFrom!.cutId);
  const frameAt = (clientX: number) => (clientX - lane.current!.querySelector('.ap-lane-plot')!.getBoundingClientRect().left + scrollLeft) / pxPerFrame;
  // Said in a few words here, because the row is narrow; the whole sentence is one hover away.
  const problem: [string, string] | null = changed ? ['Edited since it was posted', 'The cut has been edited since it was posted, so what is under the graph may have moved. Open a drop to see the edit people watched.'] : edit && 'why' in edit ? ['Posted edit not found', edit.why] : report && !report.aligned ? ['Different lengths', report.warnings[0]] : null;

  return (
    <section className={cx('ap-lane', !unfolded && 'folded')} ref={lane} aria-label="Audience retention" style={{ width }}>
      <header className="ap-lane-head">
        <button type="button" className="ap-lane-title" aria-expanded={unfolded} onClick={() => change({ open: !unfolded })}><ChevronDown size={13} aria-hidden />Retention</button>
        {graphs.length > 1 && <select className="select sm" aria-label="Which graph" value={shown!.curve.id} onChange={(e) => setPicked(e.target.value)}>{graphs.map((g) => <option key={g.curve.id} value={g.curve.id}>{platformName(g.record.post.platform)}, {curveName(g.curve)}</option>)}</select>}
        {graphs.length === 1 && <span className="ap-lane-source clamp-1">{platformName(shown!.record.post.platform)}, {curveName(shown!.curve)}</span>}
        {problem && <span className="ap-lane-warn" title={problem[1]}><AlertTriangle size={12} aria-hidden />{problem[0]}</span>}
        <span className="spacer" />
        {unfolded && <Legend measured={!!shown} guesses={view.guesses} onGuesses={issues.length ? (guesses) => change({ guesses }) : undefined} />}
        <Button size="sm" tone="plain" onClick={() => { change({ open: undefined }); open({ kind: 'curve', projectId: project!.id, cutId: cut.id, ...(mine.length === 1 && { postId: mine[0].post.id }) }); }}><Plus size={12} />Graph</Button>
      </header>
      {unfolded && (
        <div className="ap-lane-plot" style={{ height: (shown ? PLOT : 34) + (guessH ? guessH + 6 : 0) }} onPointerMove={(e) => setHover(frameAt(e.clientX))} onPointerLeave={() => setHover(null)} onClick={(e) => onSeek(Math.max(0, Math.min(seq.duration - 1, Math.floor(frameAt(e.clientX)))))}>
          {shown ? (
            <>
              <svg width={width} height={LINE} style={{ top: TOP, overflow: 'visible' }} aria-hidden>
                <line x1={0} x2={width} y1={LINE / 2} y2={LINE / 2} className="ap-chart-grid" />
                <CurveLine curve={shown.curve} drops={drops} selected={item} x={x} height={LINE} dots={(shown.curve.spacingSec * fps.num * pxPerFrame) / fps.den > 12} />
              </svg>
              <DropMarks drops={drops} selected={item} x={x} onPick={pick} />
            </>
          ) : <p className="ap-lane-empty" style={{ left: Math.max(8, -scrollLeft + 8) }}>{parent ? <>This version has not been measured. Its graph belongs to the post you make with it.</> : mine.length ? 'This cut has a post, but no retention graph yet. An average cannot be drawn as a graph.' : 'No measured graph yet. After you post this cut, add the platform’s retention graph to see where people left.'}</p>}
          {guessH > 0 && <div className="ap-guesses" style={{ height: guessH }}><Guesses issues={issues} selected={item} x={x} onPick={pickGuess} /></div>}
          {hover !== null && hover >= 0 && hover < seq.duration && shown && <><i className="ap-chart-cross" style={{ left: hover * pxPerFrame - scrollLeft }} /><span className="ap-chart-tip mono" style={{ left: Math.max(2, Math.min(hover * pxPerFrame - scrollLeft + 8, width - 180)) }}>{readingAt(shown.curve, framesToSec(hover, fps))}</span></>}
        </div>
      )}
      {(drop || guess) && <Aside lane={lane} onClose={() => setItem(null)}>{drop && report ? <DropDetail key={drop.id} seen={{ drop, report, curve: shown!.curve, record: shown!.record }} edit={(watched ?? live)!} exact={!!watched} onReplay={onReplay} onPick={pick} onClose={() => setItem(null)} /> : guess && <GuessDetail issue={guess} onClose={() => setItem(null)} />}</Aside>}
      <Sheets />
    </section>
  );
}
/** Unrounded, so the line passes through the measured moment itself and not the nearest frame. */
const exactFrame = (sec: number, fps: { num: number; den: number }) => (sec * fps.num) / fps.den;

/** Beside the picture and above the timeline, so the replay it is about stays in view. */
function Aside({ lane, onClose, children }: { lane: React.RefObject<HTMLElement | null>; onClose(): void; children: React.ReactNode }) {
  const [bottom, setBottom] = useState(0);
  useLayoutEffect(() => {
    const anchor = lane.current?.closest<HTMLElement>('.ed-timeline') ?? lane.current;
    if (!anchor) return;
    const place = () => setBottom(Math.max(0, innerHeight - anchor.getBoundingClientRect().top));
    place();
    const size = new ResizeObserver(place);
    size.observe(anchor); addEventListener('resize', place);
    return () => { size.disconnect(); removeEventListener('resize', place); };
  }, [lane]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => { // Escape closes what is on top first: a dialog or menu, then this, then whatever the editor does with it.
    const key = (e: KeyboardEvent) => { if (e.key !== 'Escape' || document.querySelector('dialog[open], .pop:popover-open')) return; e.preventDefault(); e.stopImmediatePropagation(); close.current(); };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, []);
  return createPortal(<aside className="ap-lane-aside" style={{ bottom }} aria-label="What happened at this moment">{children}</aside>, document.body);
}
