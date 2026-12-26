/** The seven groups of a learned look: what was measured, what the look does with it, and how strongly. */
import { certaintyOf, describe, disagreements, isChanged, JOIN_NAMES, resetGroup, type LearnedLook } from '@cut/reference/look.ts';
import { GROUP_LABEL, GROUPS, type Certainty, type GroupId, type Measurement, type Spread, type Targets } from '@cut/reference/types.ts';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { clockTenths } from '../lib/format.ts';
import { Button, Checkbox, cx, Segmented } from '../ui/index.tsx';
import { DotPlot, FaceMap, Meters, Palette, PlaceMap, type Row } from './Charts.tsx';
import { changeLook, putLook } from './model.ts';

const SURE: Record<Certainty, { label: string; title: string }> = {
  good: { label: 'Measured well', title: 'Enough shots or captions to read this as a measurement.' }, fair: { label: 'Rough', title: 'The size of it is right. The exact number may not be.' },
  low: { label: 'Only a hint', title: 'Too little to go on. This group starts switched off.' }, none: { label: 'Not measured', title: 'There is nothing to aim for here.' },
};
const pc = (v: number) => `${Math.round(v * 100)}%`, sec = (v: number) => `${v < 10 ? v.toFixed(1) : Math.round(v)} s`, px = (v: number) => `${Math.round(v)} px`;
type Look = { look: LearnedLook };

export function Groups({ look }: Look) {
  const odd = disagreements(look.learned.references);
  return <div className="look-groups">{GROUPS.map((g) => <GroupCard key={g} look={look} id={g} odd={odd[g]} />)}</div>;
}

function GroupCard({ look, id, odd }: Look & { id: GroupId; odd?: string }) {
  const { mix, targets, references } = look.learned, m = mix[id], has = targets[id] !== null, sure = certaintyOf(references, id), name = GROUP_LABEL[id], lower = name.toLowerCase();
  const notes = notesOf(references, id);
  return (
    <section className={cx('look-group', (!m.on || !has) && 'off')} aria-label={name}>
      <header>
        <Checkbox label={<h3>{name}</h3>} checked={m.on && has} disabled={!has} onChange={(on) => changeLook(look, { mix: { [id]: { on } } }, `Turn ${lower} ${on ? 'on' : 'off'}`)} />
        <span className={cx('sure', sure)} title={SURE[sure].title}>{SURE[sure].label}</span>
        <span className="spacer" />
        {has && <Slide label="Amount" value={m.amount} min={0} max={100} step={5} disabled={!m.on} format={(v) => `${v}%`} onCommit={(amount) => changeLook(look, { mix: { [id]: { amount } } }, `Set ${lower} to ${amount}%`)} />}
      </header>
      <p className="look-says">{describe(references, id)}</p>
      {odd && <p className="look-odd">{odd}</p>}
      {(has || sure !== 'none') && <div className="look-body"><div className="look-chart"><Chart look={look} id={id} /></div>{has && <div className="look-controls"><Controls look={look} id={id} />{isChanged(look.learned, id) && <Button size="sm" tone="plain" onClick={() => putLook({ ...resetGroup(look, id), learned: { ...resetGroup(look, id).learned, updatedAt: new Date().toISOString() } }, `Reset ${lower}`)}>Back to what was measured</Button>}</div>}</div>}
      <details className="look-more"><summary>Numbers and limits</summary><Numbers refs={references} id={id} />{notes.length > 0 && <ul>{notes.map((n) => <li key={n}>{n}</li>)}</ul>}</details>
    </section>
  );
}

/** Limits that hold for every reference once, the others with the reference they belong to. */
const notesOf = (refs: Measurement[], id: GroupId): string[] => [...new Set(refs.flatMap((r, i) => r[id].notes.map((n) => (refs.every((x) => x[id].notes.includes(n)) ? n : `Reference ${i + 1}: ${n}`))))];
/** A slider that shows its value while it moves and saves once, when it is let go. */
export function Slide({ label, value, min, max, step, format, onCommit, disabled, wide }: { label: string; value: number; min: number; max: number; step: number; format(v: number): string; onCommit(v: number): void; disabled?: boolean; wide?: boolean }) {
  const [draft, setDraft] = useState(value), [from, setFrom] = useState(value), held = useRef(draft);
  if (from !== value) { setFrom(value); setDraft(value); } // undo, or a change elsewhere
  useEffect(() => { held.current = draft; }, [draft]);
  const save = () => { if (held.current !== value) onCommit(held.current); };
  return <label className={cx('slide', wide && 'wide', disabled && 'disabled')}><span>{label}</span><span className="scrub"><input type="range" min={min} max={max} step={step} value={draft} disabled={disabled} aria-valuetext={format(draft)} onChange={(e) => { held.current = Number(e.target.value); setDraft(held.current); }} onPointerUp={save} onKeyUp={save} onBlur={save} style={{ '--at': `${((draft - min) / (max - min)) * 100}%` } as CSSProperties} /></span><output className="mono">{format(draft)}</output></label>;
}

// ───────────── what can be changed ─────────────

type T<G extends GroupId> = NonNullable<Targets[G]>;
function Controls({ look, id }: Look & { id: GroupId }) {
  const t = look.learned.targets, set = <G extends GroupId>(g: G, change: Partial<T<G>>, label: string) => changeLook(look, { targets: { [g]: change } }, label);
  switch (id) {
    case 'rhythm': { const v = t.rhythm!; return <><Slide wide label="Normal shot" value={v.shot} min={0.4} max={10} step={0.1} format={sec} onCommit={(shot) => set('rhythm', { shot }, 'Change shot length')} /><Slide wide label="Cuts on the beat" value={v.onBeat} min={0} max={1} step={0.05} format={pc} onCommit={(onBeat) => set('rhythm', { onBeat }, 'Change cuts on the beat')} /></>; }
    case 'captions': { const v = t.captions!; return <>
      <Slide wide label="Size" value={v.size} min={34} max={170} step={1} format={px} onCommit={(size) => set('captions', { size }, 'Change caption size')} />
      <Slide wide label="Weight" value={v.weight} min={300} max={900} step={50} format={String} onCommit={(weight) => set('captions', { weight }, 'Change caption weight')} />
      <Slide wide label="Words at a time" value={v.words} min={1} max={14} step={1} format={(n) => String(Math.round(n))} onCommit={(words) => set('captions', { words }, 'Change words at a time')} />
      <Slide wide label="Height on screen" value={v.y} min={0.1} max={0.9} step={0.01} format={(n) => `${pc(n)} down`} onCommit={(y) => set('captions', { y }, 'Move captions')} />
      <div className="look-row"><Segmented size="sm" label="Behind the letters" value={v.backing} options={[{ value: 'box', label: 'Panel' }, { value: 'outline', label: 'Outline' }, { value: 'bare', label: 'Shadow' }]} onChange={(backing) => set('captions', { backing }, 'Change what is behind the letters')} /><Checkbox label="Capitals" checked={v.caps} onChange={(caps) => set('captions', { caps }, `Turn capitals ${caps ? 'on' : 'off'}`)} /></div>
      <div className="look-row"><Ink label="Letters" value={v.color} onCommit={(color) => set('captions', { color }, 'Change letter colour')} />{v.backing === 'box' && <Ink label="Panel" value={v.boxColor} onCommit={(boxColor) => set('captions', { boxColor }, 'Change panel colour')} />}</div></>; }
    case 'colour': { const v = t.colour!; return <><Slide wide label="Brightness" value={v.brightness} min={0.1} max={0.8} step={0.01} format={pc} onCommit={(brightness) => set('colour', { brightness }, 'Change brightness')} /><Slide wide label="Contrast" value={v.contrast} min={0.2} max={1} step={0.01} format={pc} onCommit={(contrast) => set('colour', { contrast }, 'Change contrast')} /><Slide wide label="Colour" value={v.saturation} min={0} max={0.5} step={0.01} format={pc} onCommit={(saturation) => set('colour', { saturation }, 'Change colour strength')} /><Slide wide label="Warmth" value={v.warmth} min={-0.4} max={0.4} step={0.01} format={(n) => (Math.abs(n) < 0.005 ? 'neutral' : `${n > 0 ? 'warm' : 'cool'} ${Math.round(Math.abs(n) * 100)}`)} onCommit={(warmth) => set('colour', { warmth }, 'Change warmth')} />{v.ground && <div className="look-row"><Ink label="Behind website shots" value={v.ground} onCommit={(ground) => set('colour', { ground }, 'Change ground colour')} /></div>}</>; }
    case 'camera': { const v = t.camera!; return <><Slide wide label="Push per second" value={v.push} min={-8} max={8} step={0.1} format={(n) => (Math.abs(n) < 0.05 ? 'none' : `${n > 0 ? 'in' : 'out'} ${Math.abs(n).toFixed(1)}%`)} onCommit={(push) => set('camera', { push }, 'Change push')} /><Slide wide label="Shots that move" value={v.share} min={0} max={1} step={0.05} format={pc} onCommit={(share) => set('camera', { share }, 'Change moving shots')} /><Slide wide label="Handheld shake" value={v.shake} min={0} max={10} step={0.2} format={(n) => (n < 0.1 ? 'none' : n.toFixed(1))} onCommit={(shake) => set('camera', { shake, ...(shake > 0 && v.held === 0 && { held: 1 }) }, 'Change shake')} /></>; }
    case 'transitions': { const v = t.transitions!; return <><Segmented size="sm" label="Kind of transition" value={v.kind} options={[{ value: 'cut', label: 'Cuts only' }, { value: 'dissolve', label: 'Dissolve' }, { value: 'dip', label: 'Dip' }, { value: 'whip', label: 'Whip' }, { value: 'slide', label: 'Slide' }]} onChange={(kind) => set('transitions', { kind, share: kind === 'cut' ? 0 : v.share || 0.2 }, 'Change transition')} />{v.kind !== 'cut' && <><Slide wide label="How many" value={v.share} min={0} max={1} step={0.05} format={pc} onCommit={(share) => set('transitions', { share }, 'Change number of transitions')} /><Slide wide label="Length" value={v.seconds} min={0.1} max={1.5} step={0.05} format={(n) => `${n.toFixed(2)} s`} onCommit={(seconds) => set('transitions', { seconds }, 'Change transition length')} /></>}</>; }
    case 'framing': { const v = t.framing!; return <><Slide wide label="Face height" value={v.size} min={0.08} max={0.7} step={0.01} format={pc} onCommit={(size) => set('framing', { size }, 'Change face size')} /><Slide wide label="Room above" value={v.headroom} min={0} max={0.4} step={0.01} format={pc} onCommit={(headroom) => set('framing', { headroom }, 'Change headroom')} /></>; }
    case 'sound': { const v = t.sound!; return <><Checkbox label="Music, made by CUT" checked={v.music} onChange={(music) => set('sound', { music }, `Turn music ${music ? 'on' : 'off'}`)} />{v.music && <><Slide wide label="Tempo" value={v.bpm ?? 100} min={60} max={180} step={1} format={(n) => `${Math.round(n)} BPM`} onCommit={(bpm) => set('sound', { bpm }, 'Change tempo')} /><Slide wide label="Music level" value={v.level} min={-12} max={6} step={1} format={(n) => `${n > 0 ? '+' : ''}${n} dB`} onCommit={(level) => set('sound', { level }, 'Change music level')} /></>}<Slide wide label="Effects a minute" value={v.effects} min={0} max={60} step={1} format={String} onCommit={(effects) => set('sound', { effects }, 'Change effects')} /></>; }
  }
}
function Ink({ label, value, onCommit }: { label: string; value: string; onCommit(v: string): void }) {
  const [draft, setDraft] = useState(value), [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setDraft(value); }
  return <label className="ink"><input type="color" value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => { if (draft !== value) onCommit(draft); }} />{label}</label>;
}

// ───────────── what was measured ─────────────

const NAME = (refs: Measurement[], i: number) => (refs.length > 1 ? `Reference ${i + 1}` : 'Reference');
const rowsOf = (refs: Measurement[], get: (r: Measurement) => Spread | null | undefined): Row[] => refs.flatMap((r, i) => { const s = get(r); return s?.n ? [{ label: NAME(refs, i), spread: s }] : []; });
const reach = (rows: Row[], least: number, more: (number | null | undefined)[] = []) => { const v = Math.max(least, ...rows.map((r) => r.spread.values.at(-1) ?? 0), ...more.map((x) => x ?? 0)), step = v > 20 ? 10 : v > 8 ? 4 : v > 3 ? 2 : 1; return Math.ceil(v / step) * step; };

function Chart({ look, id }: Look & { id: GroupId }) {
  const { references: refs, targets: t } = look.learned, first = refs.find((r) => r[id].data);
  if (!first) return null;
  switch (id) {
    case 'rhythm': { const rows = rowsOf(refs, (r) => r.rhythm.data?.shots); return <DotPlot rows={rows} from={0} to={reach(rows, 2, [t.rhythm?.shot])} format={sec} one="shot" target={t.rhythm?.shot} what="How long each shot lasts" ends={['0 s', sec(reach(rows, 2, [t.rhythm?.shot]))]} />; }
    case 'captions': { const rows = rowsOf(refs, (r) => r.captions.data?.size), y = refs.map((r) => r.captions.data).filter((c) => !!c); return <div className="with-place"><div><DotPlot rows={rows} from={20} to={Math.max(120, reach(rows, 100, [t.captions?.size]))} format={px} one="caption" bins={24} target={t.captions?.size} what="Size of each caption" /><DotPlot rows={rowsOf(refs, (r) => r.captions.data?.hold)} from={0} to={reach(rowsOf(refs, (r) => r.captions.data?.hold), 2)} format={sec} one="caption" bins={24} what="How long each stays" ends={['0 s', sec(reach(rowsOf(refs, (r) => r.captions.data?.hold), 2))]} /></div>{y[0] && <PlaceMap aspect={first.width / first.height} lines={y[0].y} target={t.captions?.y ?? null} what={`Captions sit about ${pc(y[0].y.median)} down the picture`} />}</div>; }
    case 'colour': return <>{refs.map((r, i) => r.colour.data && <Palette key={i} name={NAME(refs, i)} colours={r.colour.data.palette} />)}{([['brightness', 'Brightness', 0, 1, ['dark', 'bright']], ['contrast', 'Contrast', 0, 1, ['flat', 'strong']], ['saturation', 'Colour', 0, 0.5, ['grey', 'vivid']], ['warmth', 'Warmth', -0.4, 0.4, ['cool', 'warm']]] as const).map(([k, label, a, b, ends]) => <Strip key={k} label={label} rows={rowsOf(refs, (r) => r.colour.data?.[k])} from={a} to={b} target={t.colour?.[k] ?? null} ends={ends} />)}</>;
    case 'camera': { const c = refs.map((r) => r.camera.data).filter((x) => !!x), avg = (k: 'still' | 'push' | 'pan' | 'handheld' | 'unclear') => c.reduce((n, x) => n + x[k], 0) / c.length; return <Meters what="Screen time by what the camera does" parts={([['Still', 'still'], ['Pushing in or out', 'push'], ['Panning', 'pan'], ['Handheld', 'handheld'], ['Could not tell', 'unclear']] as const).map(([label, k]) => ({ label, value: avg(k), text: pc(avg(k)) }))} />; }
    case 'transitions': { const tr = refs.map((r) => r.transitions.data).filter((x) => !!x), n = tr.reduce((q, x) => q + x.n, 0); return n ? <Meters what="How shots are joined" parts={JOIN_NAMES.map(([k, , many]) => { const q = tr.reduce((a, x) => a + (x.counts[k] ?? 0), 0); return { k, q, label: many.replace(/^./, (x) => x.toUpperCase()) }; }).filter((p) => p.q > 0 || p.k === 'cut' || p.k === 'dissolve').map((p) => ({ label: p.label, value: p.q / n, text: String(p.q) }))} /> : <p className="quiet">No joins were found.</p>; }
    case 'framing': { const f = first.framing.data!; return <div className="with-place"><FaceMap aspect={first.width / first.height} size={f.size} x={f.x} y={f.y} target={t.framing} what={`Faces fill ${pc(f.size.p10)} to ${pc(f.size.p90)} of the height, usually ${pc(f.size.median)}`} /><DotPlot rows={rowsOf(refs, (r) => r.framing.data?.size)} from={0} to={1} format={pc} one="picture" bins={24} target={t.framing?.size} what={f.basis === 'faces' ? 'Face height in the picture' : 'Height of what moves'} /></div>; }
    case 'sound': { const s = refs.map((r) => r.sound.data).filter((x) => !!x), avg = (get: (x: (typeof s)[number]) => number | null) => { const v = s.map(get).filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }, part = (label: string, v: number | null) => ({ label, value: v ?? 0, text: v === null ? 'unknown' : pc(v) }); return <Meters what="Running time with each kind of sound" parts={[part('Music', avg((x) => x.music)), part('Speech', avg((x) => x.speech)), part('Silence', avg((x) => x.silence))]} />; }
  }
}
/** One line of dots between two ends, for things that only make sense in comparison. */
function Strip({ label, rows, from, to, target, ends }: { label: string; rows: Row[]; from: number; to: number; target: number | null; ends: readonly [string, string] }) {
  const at = (v: number) => `${Math.min(1, Math.max(0, (v - from) / (to - from))) * 100}%`;
  return <div className="look-strip"><span>{label}</span><span className="look-strip-line" role="img" aria-label={`${label}: usually ${Math.round(((rows[0].spread.median - from) / (to - from)) * 100)} on a scale from ${ends[0]} at 0 to ${ends[1]} at 100`}>{rows.map((r, i) => <span key={i} className="look-strip-dots">{r.spread.values.map((v, k) => <i key={k} style={{ left: at(v) }} title={`${rows.length > 1 ? `${r.label}, ` : ''}one shot at ${Math.round(((v - from) / (to - from)) * 100)}`} />)}</span>)}{target !== null && <b style={{ left: at(target) }} title="Your setting" />}</span><span className="look-strip-ends"><em>{ends[0]}</em><em>{ends[1]}</em></span></div>;
}

/** The same facts as a table, one column per reference. */
function Numbers({ refs, id }: { refs: Measurement[]; id: GroupId }) {
  const span = (s: Spread | null | undefined, f: (v: number) => string) => (s?.n ? `${f(s.median)} (middle half ${f(s.p25)} to ${f(s.p75)}; true middle ${f(s.lo)} to ${f(s.hi)}; ${s.n} measured)` : 'unknown'), two = (v: number) => v.toFixed(2), some = (v: number | null | undefined, f: (v: number) => string) => (v === null || v === undefined ? 'unknown' : f(v));
  const lines = (r: Measurement): [string, string][] => {
    const a = r.rhythm.data, w = r.captions.data, c = r.colour.data, m = r.camera.data, j = r.transitions.data, f = r.framing.data, s = r.sound.data;
    switch (id) {
      case 'rhythm': return a ? [['Shot length', span(a.shots, (v) => `${v.toFixed(2)} s`)], ['First shot', `${a.first.toFixed(2)} s`], ['Cuts a minute', a.cutsPerMinute.toFixed(0)], ['Cuts on a beat', a.beats ? `${pc(a.beats.on.value)} (${pc(a.beats.on.lo)} to ${pc(a.beats.on.hi)}), ${pc(a.beats.chance)} by chance` : 'unknown'], ['Cuts in a pause of the speech', a.speech ? `${pc(a.speech.inPause.value)} (${pc(a.speech.inPause.lo)} to ${pc(a.speech.inPause.hi)}), ${pc(a.speech.chance)} by chance` : 'unknown'], ['Looked at', `${clockTenths(r.measured)} of ${clockTenths(r.seconds)}`]] : [];
      case 'captions': return w ? [['Size, on a picture 1080 wide', span(w.size, px)], ['Stays for', span(w.hold, (v) => `${v.toFixed(2)} s`)], ['Words at a time', span(w.words, (v) => v.toFixed(0))], ['Letters on a line', span(w.lineChars, (v) => v.toFixed(0))], ['Words a second', two(w.wordsPerSec)], ['Height on screen', span(w.y, pc)], ['Aligned', w.align === 'center' ? 'centred' : w.align], ['In capitals', `${pc(w.caps.value)} (${pc(w.caps.lo)} to ${pc(w.caps.hi)})`], ['Letters', `${w.weight ?? 'weight unknown'}${w.stem ? `, stems ${(w.stem.median * 100).toFixed(1)}% of the size` : ''}`], ['Behind them', Object.entries(w.backing).filter(([, v]) => v > 0).map(([k, v]) => `${{ box: 'a panel', outline: 'an outline', plain: 'a plain ground', bare: 'the picture' }[k as 'box']} ${pc(v)}`).join(', ') || 'unknown'], ['Words on screen', `${pc(w.shown)} of the time`], ['Headline', w.titles ? `${w.titles.n}, ${px(w.titles.size)}, for ${sec(w.titles.hold)}` : 'none found']] : [];
      case 'colour': return c ? [['Brightness', span(c.brightness, two)], ['Contrast', span(c.contrast, two)], ['Colour', span(c.saturation, two)], ['Warmth', span(c.warmth, two)], ['Darkest and lightest', `${pc(c.blacks)} and ${pc(c.whites)}`], ['Main colours', c.palette.map((p) => `${p.hex} ${pc(p.share)}`).join(', ')]] : [];
      case 'camera': return m ? [['Push', m.pushRate ? span(m.pushRate, (v) => `${v.toFixed(1)}% a second`) : 'none found'], ['Pan', m.panRate ? span(m.panRate, (v) => `${v.toFixed(2)} widths a second`) : 'none found'], ['Shake', span(m.shake, (v) => `${v.toFixed(1)} thousandths of the width`)], ['Shots looked at', String(m.shots)]] : [];
      case 'transitions': return j ? [['Joins', String(j.n)], ['Length of the ones that are not cuts', j.seconds ? span(j.seconds, (v) => `${v.toFixed(2)} s`) : 'none found']] : [];
      case 'framing': return f ? [[f.basis === 'faces' ? 'Face height' : 'Height of what moves', span(f.size, pc)], ['From the left', span(f.x, pc)], ['From the top', span(f.y, pc)], ['Room above the head', f.headroom ? span(f.headroom, pc) : 'unknown'], ['Found in', `${pc(f.seen.value)} of ${f.seen.n} looks`], ['People at once', f.people ? f.people.toFixed(1) : 'unknown']] : [];
      case 'sound': return s ? [['Loudness', `${s.lufs.toFixed(1)} LUFS`], ['Loudness range', `${s.range.toFixed(1)} LU`], ['Highest peak', `${s.peak.toFixed(1)} dB`], ['Tempo', some(s.bpm, (v) => `${Math.round(v)} BPM, steadiness ${pc(s.pulse)}`)], ['Effects a minute', some(s.effects, (v) => v.toFixed(0))]] : [];
    }
  };
  const all = refs.map(lines), names = [...new Set(all.flat().map(([k]) => k))];
  if (!names.length) return null;
  return <table className="look-table">{refs.length > 1 && <thead><tr><td />{refs.map((_, i) => <th key={i} scope="col">{NAME(refs, i)}</th>)}</tr></thead>}<tbody>{names.map((n) => <tr key={n}><th scope="row">{n}</th>{all.map((l, i) => <td key={i}>{l.find(([k]) => k === n)?.[1] ?? 'unknown'}</td>)}</tr>)}</tbody></table>;
}
export type { ReactNode };
