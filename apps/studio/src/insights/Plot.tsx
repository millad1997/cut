/**
 * The two things drawn along a video, in two visual languages that cannot be mistaken for each other:
 *  measured: a solid line through the points a platform reported, with solid marks where people left
 *  guessed:  hatched, dashed blocks on their own strip, without any numbers
 */
import type { Drop } from '@cut/insights/drops.ts';
import type { PredictedIssue } from '@cut/insights/explain.ts';
import { retentionAt } from '@cut/insights/retention.ts';
import type { RetentionCurve } from '@cut/insights/types.ts';
import { useId, useMemo, type ReactNode } from 'react';
import { cx } from '../ui/index.tsx';
import { at } from './words.ts';

export type Scale = (sec: number) => number;
/** Replays can push a curve past 100, so the top follows the data. */
export const topOf = (c: RetentionCurve): number => Math.max(100, Math.ceil(Math.max(...c.points.map((p) => p.pct)) / 20) * 20);

/** Straight lines between the reported points. Smoothing would draw values nobody measured. */
export function CurveLine({ curve, drops, selected, x, height, dots }: { curve: RetentionCurve; drops: Drop[]; selected?: string | null; x: Scale; height: number; dots?: boolean }) {
  const top = topOf(curve), y = (pct: number) => height - (pct / top) * height, p = curve.points;
  const line = p.map((q, i) => `${i ? 'L' : 'M'}${x(q.t).toFixed(1)} ${y(q.pct).toFixed(1)}`).join('');
  const last = p[p.length - 1];
  const part = (d: Drop) => {
    const inside = p.filter((q) => q.t > d.fromSec && q.t < d.toSec);
    return [{ t: d.fromSec, pct: d.fromPct }, ...inside, { t: d.toSec, pct: d.toPct }].map((q, i) => `${i ? 'L' : 'M'}${x(q.t).toFixed(1)} ${y(q.pct).toFixed(1)}`).join('');
  };
  return (
    <g>
      <path d={`${line}L${x(last.t).toFixed(1)} ${height}L${x(p[0].t).toFixed(1)} ${height}Z`} className="ap-curve-area" />
      {drops.map((d) => <rect key={d.id} x={x(d.fromSec)} width={Math.max(2, x(d.toSec) - x(d.fromSec))} y={0} height={height} className={cx('ap-curve-drop', d.confidence, selected === d.id && 'on')} />)}
      <path d={line} className="ap-curve-line" />
      {drops.map((d) => <path key={d.id} d={part(d)} className={cx('ap-curve-fall', d.confidence)} />)}
      {dots && p.map((q) => <circle key={q.t} cx={x(q.t)} cy={y(q.pct)} r={2.5} className="ap-curve-dot" />)}
    </g>
  );
}

/** Numbered marks that open a drop. Real buttons, so they work from the keyboard. */
export function DropMarks({ drops, selected, x, onPick }: { drops: Drop[]; selected?: string | null; x: Scale; onPick(d: Drop): void }) {
  const spots = [...drops].map((d) => ({ d, px: x((d.fromSec + d.toSec) / 2) })).sort((a, b) => a.px - b.px);
  return spots.map(({ d, px }, i) => {
    const room = Math.min(px - (spots[i - 1]?.px ?? -Infinity), (spots[i + 1]?.px ?? Infinity) - px) > 62;
    return (
      <button key={d.id} type="button" className={cx('ap-drop-mark', d.confidence, selected === d.id && 'on')} style={{ left: px }} aria-pressed={selected === d.id} onClick={(e) => { e.stopPropagation(); onPick(d); }} onPointerDown={(e) => e.stopPropagation()}
        title={`${d.confidence === 'slight' ? 'Slight drop' : 'Drop'}: ${Math.round(d.fromPct)}% to ${Math.round(d.toPct)}%, ${at(d.fromSec)} to ${at(d.toSec)}`} aria-label={`Drop ${d.rank}, ${Math.round(d.lostPts)} points lost between ${at(d.fromSec)} and ${at(d.toSec)}${d.confidence === 'slight' ? ', slight' : ''}`}>
        <b>{d.rank}</b>{room && <span>−{Math.round(d.lostPts)}</span>}
      </button>
    );
  });
}

export const GUESS_ROW = 12;
/** Overlapping guesses go on separate rows, three at most. */
export function rowsOf(issues: PredictedIssue[]): { issue: PredictedIssue; row: number }[] {
  const ends: number[] = [];
  return [...issues].sort((a, b) => a.fromFrame - b.fromFrame || b.toFrame - a.toFrame).map((issue) => {
    let row = ends.findIndex((e) => e <= issue.fromFrame);
    if (row < 0) row = ends.length < 3 ? ends.length : ends.indexOf(Math.min(...ends));
    ends[row] = Math.max(ends[row] ?? 0, issue.toFrame);
    return { issue, row };
  });
}
export function Guesses({ issues, selected, x, onPick }: { issues: PredictedIssue[]; selected?: string | null; x: Scale; onPick(i: PredictedIssue): void }) {
  const rows = useMemo(() => rowsOf(issues), [issues]);
  return rows.map(({ issue, row }) => (
    <button key={issue.id} type="button" className={cx('ap-guess', selected === issue.id && 'on')} aria-pressed={selected === issue.id} style={{ left: x(issue.fromSec), width: Math.max(8, x(issue.toSec) - x(issue.fromSec) - 1), top: row * GUESS_ROW }}
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onPick(issue); }} title={`CUT’s guess: ${issue.message}`} aria-label={`CUT’s guess, ${at(issue.fromSec)} to ${at(issue.toSec)}: ${issue.message}`} />
  ));
}
export const guessHeight = (issues: PredictedIssue[]): number => Math.max(0, ...rowsOf(issues).map((r) => r.row + 1)) * GUESS_ROW;

export function Legend({ measured, guesses, onGuesses, children }: { measured: boolean; guesses?: boolean; onGuesses?(on: boolean): void; children?: ReactNode }) {
  const id = useId();
  return (
    <ul className="ap-plot-key" aria-label="What the marks mean">
      {measured && <li><svg width="22" height="12" aria-hidden><path d="M1 3 8 5 14 9 21 10" className="ap-curve-line" /></svg>Measured: still watching</li>}
      {measured && <li><i className="ap-key-drop" aria-hidden />Measured: unusual drop</li>}
      {onGuesses ? <li><button type="button" id={id} className="ap-key-guess" aria-pressed={guesses} onClick={() => onGuesses(!guesses)} title={guesses ? 'Hide CUT’s guesses' : 'Show CUT’s guesses'}><i aria-hidden />CUT’s guess, nobody measured it</button></li> : guesses && <li><i className="ap-key-hatch" aria-hidden />CUT’s guess, nobody measured it</li>}
      {children}
    </ul>
  );
}

/** What the crosshair says at a moment. Blank outside the measured part instead of a made-up number. */
export function readingAt(curve: RetentionCurve | null, sec: number): string {
  const pct = curve && retentionAt(curve, sec);
  return pct === null || pct === undefined ? `${at(sec)}, not measured` : `${at(sec)}, ${Math.round(pct)}% still watching`;
}
