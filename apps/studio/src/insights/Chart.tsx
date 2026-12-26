/** The retention graph on a post's page, above frames of the video it belongs to. */
import type { Drop, DropReport } from '@cut/insights/drops.ts';
import type { PredictedIssue } from '@cut/insights/explain.ts';
import type { RetentionCurve } from '@cut/insights/types.ts';
import { useRef, useState, type PointerEvent } from 'react';
import { useSize } from '../editor/useSize.ts';
import { Picture } from '../ui/Picture.tsx';
import { CurveLine, DropMarks, Guesses, guessHeight, Legend, readingAt, topOf } from './Plot.tsx';
import { stillOf, type Edit } from './useEdit.ts';
import { at } from './words.ts';

const HEIGHT = 190, LEFT = 40, MARKS = 24;
const STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

export function RetentionChart({ curve, report, issues, edit, selected, now, onDrop, onIssue, onSeek }: {
  curve: RetentionCurve; report: DropReport | null; issues: PredictedIssue[]; edit: Edit | null; selected: string | null; /** Playback position. */ now?: number;
  onDrop(d: Drop): void; onIssue(i: PredictedIssue): void; onSeek?(sec: number): void;
}) {
  const box = useRef<HTMLDivElement>(null), size = useSize(box), [hover, setHover] = useState<number | null>(null);
  const seq = edit?.project.sequences[edit.cut.sequenceId], fps = seq ? seq.fps.num / seq.fps.den : 30;
  const total = Math.max(curve.durationSec, seq ? seq.duration / fps : 0), w = Math.max(0, size.w - LEFT), x = (sec: number) => (sec / total) * w;
  const step = STEPS.find((s) => (s / total) * w >= 56) ?? 600, ticks = Array.from({ length: Math.floor(total / step) + 1 }, (_, i) => i * step).filter((t) => x(t) < w - 20 || t === 0);
  const top = topOf(curve), rows = top > 100 ? [0, 50, 100, top] : [0, 25, 50, 75, 100], drops = report?.drops ?? [];
  const aspect = seq ? seq.width / seq.height : 9 / 16, frameW = Math.max(26, Math.round(66 * aspect)), frames = w ? Math.max(1, Math.floor(w / frameW)) : 0;
  const secAt = (e: PointerEvent) => Math.max(0, Math.min(total, ((e.clientX - box.current!.getBoundingClientRect().left - LEFT) / w) * total));
  return (
    <figure className="ap-chart">
      <Legend measured guesses={issues.length > 0} />
      <div className="ap-chart-box" ref={box} onPointerMove={(e) => setHover(secAt(e))} onPointerLeave={() => setHover(null)} onClick={(e) => onSeek?.(Math.max(0, Math.min(total, ((e.clientX - box.current!.getBoundingClientRect().left - LEFT) / w) * total)))}>
        {w > 0 && <>
          <div className="ap-chart-plot" style={{ height: HEIGHT + MARKS, paddingLeft: LEFT }}>
            {rows.map((r) => <span key={r} className="ap-chart-pct mono" style={{ top: MARKS + HEIGHT - (r / top) * HEIGHT }}>{r}%</span>)}
            <svg width={w} height={HEIGHT} style={{ top: MARKS }} role="img" aria-label={`Share of viewers still watching, from ${Math.round(curve.points[0].pct)}% at ${at(curve.points[0].t)} to ${Math.round(curve.points.at(-1)!.pct)}% at ${at(curve.points.at(-1)!.t)}`}>
              {rows.map((r) => <line key={r} x1={0} x2={w} y1={HEIGHT - (r / top) * HEIGHT} y2={HEIGHT - (r / top) * HEIGHT} className={r ? 'ap-chart-grid' : 'ap-chart-base'} />)}
              <CurveLine curve={curve} drops={drops} selected={selected} x={x} height={HEIGHT} dots={w / curve.points.length > 12} />
            </svg>
            <div className="ap-chart-over" style={{ left: LEFT, width: w }}><DropMarks drops={drops} selected={selected} x={x} onPick={onDrop} /></div>
          </div>
          <div className="ap-chart-axis mono" style={{ marginLeft: LEFT }}>{ticks.map((t) => <span key={t} style={{ left: x(t) }}>{at(t)}</span>)}</div>
          {edit && seq && <div className="ap-film" style={{ marginLeft: LEFT }} aria-hidden>{Array.from({ length: frames }, (_, i) => <Picture key={i} src={stillOf(edit, Math.min(seq.duration - 1, ((i + 0.5) / frames) * total * fps), 80)} alt="" style={{ width: w / frames }} fallback={<i style={{ width: w / frames }} />} loading="lazy" />)}</div>}
          {issues.length > 0 && <div className="ap-guesses" style={{ marginLeft: LEFT, height: guessHeight(issues) }}><Guesses issues={issues} selected={selected} x={x} onPick={onIssue} /></div>}
          {now !== undefined && <i className="ap-chart-now" style={{ left: LEFT + x(Math.min(now, total)) }} />}
          {hover !== null && <><i className="ap-chart-cross" style={{ left: LEFT + x(hover) }} /><span className="ap-chart-tip mono" style={{ left: Math.min(LEFT + x(hover) + 8, size.w - 190) }}>{readingAt(curve, hover)}</span></>}
        </>}
      </div>
    </figure>
  );
}
