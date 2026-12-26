import { BED_STYLES, synth } from '@cut/audio';
import type { Asset, Capture, Project, Sequence, SynthClip } from '@cut/core';
import { ArrowUpRight, Captions, Circle, Layers2, Minus, Play, Square, Type } from 'lucide-react';
import { useEffect, useState } from 'react';
import { clock } from '../../lib/format.ts';
import { change, select } from '../commands.ts';
import { player } from '../engine/player.ts';
import { insertAdjustment, insertAsset, insertCaption, insertCapture, insertShape, insertSound, insertText } from '../logic/insert.ts';
import { useEdited, useEditor, useSequence } from '../state.ts';
import { Section } from '../inspector/fields.tsx';
import { focusField } from '../nav.ts';

const SOUNDS: { id: SynthClip['generator']; label: string }[] = [{ id: 'tap', label: 'Tap' }, { id: 'click', label: 'Click' }, { id: 'key', label: 'Key press' }, { id: 'pop', label: 'Pop' }, { id: 'tick', label: 'Tick' }, { id: 'whoosh', label: 'Whoosh' }, { id: 'riser', label: 'Riser' }, { id: 'impact', label: 'Impact' }, { id: 'sub-drop', label: 'Low drop' }, { id: 'shimmer', label: 'Shimmer' }, { id: 'success', label: 'Success' }, { id: 'error', label: 'Error' }, { id: 'room', label: 'Room tone' }];

export function Add() {
  const p = useEdited(), seq = useSequence(), ripple = useEditor((s) => s.ripple);
  if (!p || !seq) return null;
  const at = () => player().frame, mode = ripple ? 'ripple' : 'overwrite' as const;
  const put = (label: string, make: (s: Sequence, d: Project) => string, then?: () => void) => { let id = ''; if (change(label, (s, d) => { id = make(s, d); }, { ripple })) { select([id]); then?.(); } };
  const media = Object.values(p.assets).filter((a) => a.origin !== 'render' && a.origin !== 'synth'), pages = Object.values(p.captures);
  return (
    <div className="add">
      <p className="panel-hint">Added at the playhead on a free track{ripple ? ', moving what follows' : ''}.</p>
      <Section title="Text and shapes">
        <div className="add-tiles">
          <button type="button" onClick={() => put('Add text', (s, d) => insertText(d, s, at()), () => focusField('text'))}><Type size={16} />Text</button>
          <button type="button" onClick={() => put('Add subtitle', (s) => insertCaption(s, at()), () => focusField('text'))}><Captions size={16} />Subtitle</button>
          <button type="button" onClick={() => put('Add rectangle', (s) => insertShape(s, at(), 'rect'))}><Square size={16} />Rectangle</button>
          <button type="button" onClick={() => put('Add ellipse', (s) => insertShape(s, at(), 'ellipse'))}><Circle size={16} />Ellipse</button>
          <button type="button" onClick={() => put('Add line', (s) => insertShape(s, at(), 'line'))}><Minus size={16} />Line</button>
          <button type="button" onClick={() => put('Add arrow', (s) => insertShape(s, at(), 'arrow'))}><ArrowUpRight size={16} />Arrow</button>
          <button type="button" title="Its colour and effects apply to everything below it" onClick={() => put('Add adjustment', (s) => insertAdjustment(s, at()))}><Layers2 size={16} />Adjustment</button>
        </div>
      </Section>
      {media.length > 0 && <Section title="Recordings and pictures">{media.map((a) => <MediaRow key={a.id} a={a} p={p} onAdd={() => put(`Add ${a.name}`, (s, d) => insertAsset(d, s, a, at(), mode))} />)}</Section>}
      {pages.length > 0 && <Section title="Website shots">{pages.map((c) => <PageRow key={c.id} c={c} p={p} onAdd={() => put(`Add ${c.name}`, (s) => insertCapture(s, c, at(), mode))} />)}</Section>}
      <Section title="Sounds">{SOUNDS.map((s) => <SoundRow key={s.id} label={s.label} onHear={() => player().sound.audition(synth(s.id, {}, 1, s.id === 'room' ? 3 : s.id === 'riser' ? 1.5 : 1))} onAdd={() => put(`Add ${s.label.toLowerCase()}`, (q) => insertSound(q, at(), s.id, s.label))} />)}</Section>
      <Section title="Music beds" open={false}>{BED_STYLES.map((b) => <SoundRow key={b.id} label={b.label} note={`${b.bpm} BPM`} title={b.mood} onHear={() => player().sound.audition(synth('bed', { style: b.id }, 1, 8))} onAdd={() => put(`Add ${b.label} bed`, (q) => insertSound(q, 0, 'bed', b.label, { style: b.id }))} />)}</Section>
    </div>
  );
}
/** Redraws a row once its small picture has arrived. */
function useSmall(): void { const [, set] = useState(0); useEffect(() => { const l = player().smallListeners, f = () => set((n) => n + 1); l.add(f); return () => { l.delete(f); }; }, []); }
function Thumb({ img, ratio }: { img: HTMLImageElement | ImageBitmap | null; ratio: number }) {
  return <canvas className="row-thumb" width={88} height={56} aria-hidden ref={(c) => { const x = c?.getContext('2d'); if (!x || !img) return; const w = Math.max(88, 56 * ratio), h = w / ratio; x.drawImage(img, (88 - w) / 2, Math.min(0, (56 - h) / (ratio < 1 ? 6 : 2)), w, h); }} />;
}
function MediaRow({ a, p, onAdd }: { a: Asset; p: Project; onAdd(): void }) {
  useSmall();
  const v = a.video ?? a.image, small = player().small, img = a.kind === 'video' ? small.thumb(p, a.id, (a.video?.durationSec ?? 0) * 0.3) : a.kind === 'image' ? small.picture(p, { type: 'image', assetId: a.id }) : null, sec = a.video?.durationSec ?? a.audio?.durationSec;
  return <button type="button" className="add-row" disabled={a.offline} title={a.offline ? 'This file is not where it used to be. Relink it on the project page.' : `Add ${a.name}`} onClick={onAdd}>{a.kind === 'audio' ? <span className="row-thumb sound" /> : <Thumb img={img} ratio={v ? v.width / v.height : 1.6} />}<span className="clamp-1">{a.name}</span><small className="mono">{sec ? clock(sec) : ''}</small></button>;
}
function PageRow({ c, p, onAdd }: { c: Capture; p: Project; onAdd(): void }) {
  useSmall();
  const img = c.frames.length ? player().small.picture(p, { type: 'capture', captureId: c.id, frame: c.frames.length - 1 }) : null;
  return <button type="button" className="add-row" disabled={!c.frames.length} title={`Add ${c.name}`} onClick={onAdd}><Thumb img={img} ratio={c.viewport.width / c.viewport.height} /><span className="clamp-1">{c.name}</span><small className="mono">{clock(c.durationSec)}</small></button>;
}
function SoundRow({ label, note, title, onHear, onAdd }: { label: string; note?: string; title?: string; onHear(): void; onAdd(): void }) {
  return <div className="sound-row"><button type="button" className="mini" aria-label={`Hear ${label}`} title="Hear it" onClick={onHear}><Play size={12} /></button><button type="button" className="sound-add" title={title ?? `Add ${label}`} onClick={onAdd}><span>{label}</span>{note && <small className="mono">{note}</small>}</button></div>;
}
