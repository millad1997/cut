import { clock } from '../../lib/format.ts';
import { useMemo, useRef } from 'react';
import { framesToSec, type Sequence } from '@cut/core';
import { CornerDownLeft, LoaderCircle } from 'lucide-react';
import { Button, Checkbox, cx, Segmented } from '../../ui/index.tsx';
import { useProject } from '../../state/project.ts';
import { useWriter, whereWordsGo } from '../../state/writer.ts';
import { player } from '../engine/player.ts';
import { useEditor } from '../state.ts';
import { apply, ask, choose, examplesFor, putAway, setAfter, useDirect } from './direct.ts';

/** Say what should change, see it on the picture and timeline, then apply it or put it away. */
export function Direct() {
  const p = useProject((s) => s.payload?.project), seqId = useEditor((s) => s.seqId), d = useDirect(), box = useRef<HTMLTextAreaElement>(null);
  const seq = p?.sequences[seqId], examples = useMemo(() => (p ? examplesFor(p, seqId) : []), [p, seqId]);
  if (!p || !seq) return null;
  const send = () => { if (d.text.trim()) void ask(d.text); };
  const use = (t: string) => {
    useDirect.setState({ text: t });
    const gap = t.indexOf('“”');
    if (gap < 0) { void ask(t); return; }
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(gap + 1, gap + 1); }); // the new words are the user's to write
  };
  return (
    <div className="direct">
      <form className="direct-ask" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <label htmlFor="direct-text">What should change?</label>
        <textarea id="direct-text" ref={box} className="textarea" rows={3} value={d.text} placeholder="Say it the way you would to an editor" onChange={(e) => useDirect.setState({ text: e.target.value })}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } if (e.key === 'Escape') e.currentTarget.blur(); }} />
        <Button type="submit" tone={d.asked === null || d.text.trim() !== d.asked ? 'light' : undefined} size="sm" busy={d.busy === 'reading'} disabled={!d.text.trim()}>Show me<CornerDownLeft size={13} aria-hidden /></Button>
      </form>
      <div className="direct-body">
        {d.asked === null ? <>
          {examples.length > 0 && <section><h3>For this cut</h3><ul className="direct-try">{examples.map((t) => <li key={t}><button type="button" onClick={() => use(t)}>{t.replace('“”', '“…”')}</button></li>)}</ul></section>}
          <p className="panel-hint">You see the result before anything is saved. Locked parts stay as they are.</p>
          {d.done.length > 0 && <section><h3>Applied</h3><ul className="direct-done">{d.done.map((x, i) => <li key={d.done.length - i}><strong>{x.summary}</strong><span>“{x.request}”</span></li>)}</ul></section>}
        </> : <Proposal seq={seq} confidential={p.brief.confidential} />}
      </div>
      {d.asked !== null && d.busy !== 'reading' && <div className="panel-foot">
        <Button size="sm" tone="light" disabled={!d.steps.some((x) => x.on) || d.busy !== null} onClick={apply}>{applyLabel(d.steps.filter((x) => x.on).length)}</Button>
        <Button size="sm" onClick={putAway}>{d.steps.length ? 'Put away' : 'Clear'}</Button>
      </div>}
    </div>
  );
}
export const applyLabel = (n: number): string => (n > 1 ? `Apply ${n} changes` : 'Apply');

function Proposal({ seq, confidential }: { seq: Sequence; confidential: boolean }) {
  const d = useDirect(), writer = useWriter(), at = (f: number) => clock(framesToSec(f, seq.fps));
  if (d.busy === 'reading') return <p className="direct-wait" role="status"><LoaderCircle size={13} className="spin" aria-hidden />Reading your request. {whereWordsGo(writer, confidential)}</p>;
  if (d.problem) return <p className="direct-wait" role="alert">{d.problem} <button type="button" className="link" onClick={() => void ask(d.asked!)}>Try again</button></p>;
  return (
    <>
      <section aria-live="polite">
        <h3>{d.steps.length ? 'Understood' : 'Nothing to change'}{d.busy === 'checking' && <LoaderCircle size={12} className="spin" aria-label="Working it out again" />}</h3>
        {d.steps.map(({ step, change, on }) => (
          <div key={step} className={cx('direct-step', !on && 'off')}>
            <Checkbox checked={on} onChange={(v) => void choose(step, v)} label={<strong>{change.summary}</strong>} />
            {change.detail && <p>{change.detail}</p>}
            {change.range && on && <button type="button" className="mini-text mono" title="Go there" onClick={() => { player().pause(); player().seek(change.range![0]); }}>{at(change.range[0])} to {at(change.range[1])}</button>}
          </div>
        ))}
        {d.steps.length > 0 && <Segmented size="sm" label="Compare" value={d.after ? 'after' : 'before'} onChange={(v) => setAfter(v === 'after')} options={[{ value: 'after', label: 'With changes' }, { value: 'before', label: 'As it was' }]} />}
      </section>
      {d.skipped.length > 0 && <section><h3>Left out</h3>{d.skipped.map((s, i) => <div className="direct-skip" key={i}><strong>{s.what}</strong><p>{s.why}</p></div>)}</section>}
    </>
  );
}

/** One line above the picture while a suggestion is on screen, so nobody mistakes it for the saved cut. */
export function SuggestionBar() {
  const shown = useEditor((s) => s.shown), d = useDirect();
  if (d.asked === null || !d.steps.length || d.busy === 'reading') return null;
  const n = d.steps.filter((x) => x.on).length;
  return (
    <div className="stage-bar" role="status">
      <span className="clamp-1">{shown ? <><strong>Suggestion</strong> {d.steps.filter((x) => x.on).map((x) => x.change.summary).join(', ')}</> : <><strong>As it was</strong> {n ? 'The suggestion is hidden' : 'No change is ticked'}</>}</span>
      <Segmented size="sm" label="Compare" value={shown ? 'after' : 'before'} onChange={(v) => setAfter(v === 'after')} options={[{ value: 'before', label: 'Before' }, { value: 'after', label: 'After', disabled: !n }]} />
      <Button size="sm" onClick={putAway}>Put away</Button>
      <Button size="sm" tone="light" disabled={!n || d.busy !== null} onClick={apply}>{applyLabel(n)}</Button>
    </div>
  );
}
