import type { Project } from '@cut/core';
import { LOOKS } from '@cut/director/looks.ts';
import { useState } from 'react';
import { api, type FilmKind } from '../api.ts';
import { savedLooks } from '../looks/index.tsx';
import { QualityPicker, savedQuality } from '../project/quality.tsx';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, Field, Segmented } from '../ui/index.tsx';
import { KINDS, SHAPES, sizeOf, type Shape } from './model.ts';
import './films.css';

/** Little drawings of each shape, because 4:5 says little to most people. */
const Outline = ({ shape }: { shape: Shape }) => { const [w, h] = shape.split(':').map(Number), k = 12 / Math.max(w, h); return <i className="outline" aria-hidden style={{ width: Math.round(w * k), height: Math.round(h * k) }} />; };

export function FilmStarter({ project, onStarted }: { project: Project; onStarted(): void }) {
  const [kind, setKind] = useState<FilmKind>('launch'), [shape, setShape] = useState<Shape>('16:9'), [detail, setDetail] = useState<'hd' | '4k'>('hd');
  const [length, setLength] = useState(0), [look, setLook] = useState(''), [quality, setQuality] = useState(savedQuality), [busy, setBusy] = useState(false);
  const info = KINDS.find((k) => k.id === kind)!, stills = kind === 'stills', size = sizeOf(shape, detail);
  const start = async () => {
    setBusy(true);
    try {
      useJobs.getState().put(await api.makeFilm(project.id, { kind, size, quality, ...(info.lengths[length] && { targetSec: info.lengths[length].value }), ...(look && { look }) }));
      onStarted();
    } catch (e) { toastError(e, 'The film was not started.'); setBusy(false); }
  };
  const looks = [...savedLooks(project), ...Object.values(LOOKS)];
  return (
    <section className="starter" aria-label="Make a film">
      <div className="kinds" role="radiogroup" aria-label="Kind of film">
        {KINDS.map((k) => <button key={k.id} type="button" role="radio" aria-checked={k.id === kind} onClick={() => { setKind(k.id); setLength(0); }}><strong>{k.label}</strong><span>{k.blurb}</span></button>)}
      </div>
      <div className="starter-row">
        {!stills && <Field label="Shape">{() => <Segmented label="Shape" value={shape} options={SHAPES.map((s) => ({ value: s, label: <span className="shape"><Outline shape={s} />{s}</span> }))} onChange={setShape} />}</Field>}
        {!stills && <Field label="Size">{() => <Segmented label="Size" value={detail} options={[{ value: 'hd', label: 'HD' }, { value: '4k', label: '4K', title: 'Twice the lines in each direction. Rendering takes about four times as long.' }]} onChange={setDetail} />}</Field>}
        {info.lengths.length > 0 && <Field label="Length">{(id) => <select id={id} className="select" value={length} onChange={(e) => setLength(Number(e.target.value))}>{info.lengths.map((l, i) => <option key={l.label} value={i}>{l.label}</option>)}</select>}</Field>}
        <Field label="Look">{(id) => <select id={id} className="select" value={look} onChange={(e) => setLook(e.target.value)}><option value="">Taken from the page</option>{looks.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}</select>}</Field>
        {!stills && <Field label="Quality">{() => <QualityPicker value={quality} onChange={setQuality} />}</Field>}
      </div>
      <div className="starter-foot">
        <Button tone="web" busy={busy} onClick={() => void start()}>{stills ? 'Make the stills' : `Make the ${info.label.toLowerCase()}`}</Button>
        <p>{stills ? 'Nine pictures at most, in 16:9, 1:1 and 4:5.' : <><span className="mono">{size.width}×{size.height}</span>{kind === 'launch' && ', with campaign stills'}. It only shows what CUT filmed on {project.sites[0]?.productName || 'your site'}.</>}</p>
      </div>
    </section>
  );
}
