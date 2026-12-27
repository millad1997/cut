/** The transcript beside the recording. What is selected stands out; a click goes there; any sentence can become a start or an end. */
import { wordRange, type LeftOut, type Removal, type Select } from '@cut/footage/long/model.ts';
import type { Transcript } from '@cut/core';
import { memo, useEffect, useMemo, useRef } from 'react';
import { clock } from '../lib/format.ts';
import { cx } from '../ui/index.tsx';
import { player, useLong } from './state.ts';

interface Para { speaker?: string; from: number; to: number }
export function Words({ transcript: t, selects, current, aside, removals, onEdge, onPick }: { transcript: Transcript; selects: Select[]; current: Select | null; aside?: LeftOut[]; removals?: Removal[]; onEdge?(edge: 'in' | 'out', sec: number): void; /** Begins a select of one's own with this sentence. */ onPick?(s: { t0: number; t1: number }): void }) {
  const list = useRef<HTMLDivElement>(null), sentence = useLong((s) => s.sentence), playing = useLong((s) => s.playing);
  const paras = useMemo(() => { const out: Para[] = []; t.sentences.forEach((s, i) => { const p = out.at(-1), before = t.sentences[i - 1]; if (p && p.speaker === s.speaker && s.t0 - before.t1 < 2.5 && i - p.from < 7) p.to = i + 1; else out.push({ speaker: s.speaker, from: i, to: i + 1 }); }); return out; }, [t]);
  const live = useMemo(() => selects.filter((s) => s.status !== 'rejected'), [selects]);
  const go = (sec: number, smooth: boolean) => { const i = t.sentences.findIndex((s) => s.t1 > sec), el = list.current?.querySelector(`[data-s="${Math.max(0, i)}"]`); if (el && list.current) { const r = el.getBoundingClientRect(), b = list.current.getBoundingClientRect(); if (r.top < b.top + 8 || r.bottom > b.bottom - 60) list.current.scrollBy({ top: r.top - b.top - 48, behavior: smooth ? 'smooth' : 'auto' }); } };
  useEffect(() => { if (current) go(current.t0 + 0.2, false); }, [current?.id, t]);
  useEffect(() => { if (playing && sentence >= 0) go(t.sentences[sentence]?.t0 + 0.1, true); }, [sentence, playing]);
  const people = Object.keys(t.speakers).length;
  return (
    <div className="lf-words" ref={list} tabIndex={0} aria-label="Transcript">
      {paras.map((p) => <Paragraph key={p.from} t={t} p={p} live={live} current={current} aside={aside} removals={removals} now={sentence >= p.from && sentence < p.to ? sentence : -1} named={people > 1} onEdge={onEdge} onPick={onPick} />)}
    </div>
  );
}
const Paragraph = memo(function Paragraph({ t, p, live, current, aside, removals, now, named, onEdge, onPick }: { t: Transcript; p: Para; live: Select[]; current: Select | null; aside?: LeftOut[]; removals?: Removal[]; now: number; named: boolean; onEdge?(edge: 'in' | 'out', sec: number): void; onPick?(s: { t0: number; t1: number }): void }) {
  const first = t.sentences[p.from], end = t.sentences[p.to - 1].t1, here = live.filter((s) => s.t0 < end && s.t1 > first.t0), out = aside?.find((a) => a.kind !== 'thin' && a.t0 < end - 0.2 && a.t1 > first.t0 + 0.2), who = first.speaker ? t.speakers[first.speaker] : undefined, gone = removals?.filter((r) => r.out && r.from < end && r.to > first.t0 && r.text) ?? [];
  return (
    <section className={cx('lf-para', here.some((s) => s.id === current?.id) && 'now', here.some((s) => s.status === 'approved') && 'approved', here.length > 0 && 'in', out && 'out')}>
      <header><button type="button" className="mono" onClick={() => player.seek(first.t0)} title="Go there">{clock(first.t0)}</button>{named && <span style={{ '--who': who?.color ?? 'var(--text-3)' } as React.CSSProperties}>{who?.label ?? 'Someone'}</span>}{out && <em title={out.why}>Left out</em>}</header>
      <p>{t.sentences.slice(p.from, p.to).map((s, k) => {
        const inside = current && s.t1 > current.t0 + 0.05 && s.t0 < current.t1 - 0.05, cut = inside && (s.t0 < current.t0 - 0.02 || s.t1 > current.t1 + 0.02), dead = gone.some((r) => r.from <= s.t0 + 0.15 && r.to >= s.t1 - 0.15);
        return <span key={s.id} data-s={p.from + k} className={cx('lf-line', now === p.from + k && 'playing', inside && 'inside', dead && 'dead')} onClick={() => player.seek(s.t0)}>
          {cut ? <Partial t={t} s={s} a={current.t0} z={current.t1} /> : gone.length && !dead ? <Struck t={t} s={s} gone={gone} /> : s.text}{' '}
          {(onEdge || onPick) && <span className="lf-here">{onEdge && <><button type="button" onClick={(e) => { e.stopPropagation(); onEdge('in', s.t0); }}>Start here</button><button type="button" onClick={(e) => { e.stopPropagation(); onEdge('out', s.t1); }}>End here</button></>}{onPick && <button type="button" onClick={(e) => { e.stopPropagation(); onPick(s); }}>New select</button>}</span>}
        </span>;
      })}</p>
    </section>
  );
});
/** A sentence that a select cuts through: the part outside is grey. */
function Partial({ t, s, a, z }: { t: Transcript; s: Transcript['sentences'][number]; a: number; z: number }) { const w = t.words.slice(s.w0, s.w1), on = w.map((x) => (x.t0 + x.t1) / 2 > a && (x.t0 + x.t1) / 2 < z); return <>{w.map((x, i) => <span key={i} className={on[i] ? undefined : 'lf-off'}>{x.text} </span>)}</>; }
function Struck({ t, s, gone }: { t: Transcript; s: Transcript['sentences'][number]; gone: Removal[] }) { return <>{t.words.slice(s.w0, s.w1).map((x, i) => (gone.some((r) => (x.t0 + x.t1) / 2 > r.from && (x.t0 + x.t1) / 2 < r.to) ? <s key={i}>{x.text} </s> : `${x.text} `))}</>; }

/** The words around one end, with the cut between them. */
export function EdgeWords({ transcript: t, select: s, edge }: { transcript: Transcript; select: Select; edge: 'in' | 'out' }) {
  const [a, z] = wordRange(t.words, s.t0, s.t1), text = (f: number, l: number) => t.words.slice(Math.max(0, f), Math.min(t.words.length, l)).map((w) => w.text).join(' ');
  return edge === 'in' ? <p className="lf-edge-words"><span className="lf-off">{text(a - 7, a)}</span><i aria-label="Start" /><b>{text(a, Math.min(z + 1, a + 8))}</b></p> : <p className="lf-edge-words"><b>{text(Math.max(a, z - 7), z + 1)}</b><i aria-label="End" /><span className="lf-off">{text(z + 1, z + 8)}</span></p>;
}
