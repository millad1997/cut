import { BED_STYLES, synth } from '@cut/audio';
import { clipEnd, type Asset, type Capture, type Project, type Sequence, type SynthClip } from '@cut/core';
import { ArrowUpRight, Captions, Circle, Layers2, Minus, Play, Square, Type } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { clock } from '../../lib/format.ts';
import { change, select } from '../commands.ts';
import { player } from '../engine/player.ts';
import { insertAdjustment, insertAsset, insertCaption, insertCapture, insertShape, insertSound, insertText, onLane } from '../logic/insert.ts';
import { onTimeline } from '../logic/timeline.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, currentSequence, finishPreview, preview, useEdited, useEditor, useSequence } from '../state.ts';
import { pointsFor, snapTo } from '../timeline/drag.ts';
import { dropSpot } from '../timeline/drop.ts';
import { Section } from '../inspector/fields.tsx';
import { focusField } from '../nav.ts';

const SOUNDS: { id: SynthClip['generator']; label: string }[] = [{ id: 'tap', label: 'Tap' }, { id: 'click', label: 'Click' }, { id: 'key', label: 'Key press' }, { id: 'pop', label: 'Pop' }, { id: 'tick', label: 'Tick' }, { id: 'whoosh', label: 'Whoosh' }, { id: 'riser', label: 'Riser' }, { id: 'impact', label: 'Impact' }, { id: 'sub-drop', label: 'Low drop' }, { id: 'shimmer', label: 'Shimmer' }, { id: 'success', label: 'Success' }, { id: 'error', label: 'Error' }, { id: 'room', label: 'Room tone' }];

type Make = (s: Sequence, d: Project, at: number, dropped: boolean) => string;
const mode = (): 'ripple' | 'overwrite' => (useEditor.getState().ripple ? 'ripple' : 'overwrite');
function put(label: string, make: Make, then?: () => void): void {
  let id = '';
  if (change(label, (s, d) => { id = make(s, d, player().frame, false); }, { ripple: useEditor.getState().ripple })) { select([id]); then?.(); }
}
/** Carries something from the list onto the timeline. It is shown in place while it is over a track. */
function carry(e: PointerEvent<HTMLElement>, label: string, make: Make): void {
  const seqId = useEditor.getState().seqId, before = currentSequence(), name = label.replace(/^Add /, ''), ripple = useEditor.getState().ripple;
  let id = '', length = 0, over = false, tag: HTMLElement | null = null;
  if (!before) return;
  follow(e, {
    cursor: 'copy',
    move(_x, _y, m) {
      const spot = dropSpot(m.clientX, m.clientY);
      tag ??= Object.assign(document.body.appendChild(document.createElement('span')), { className: 'carried', textContent: name.charAt(0).toUpperCase() + name.slice(1) });
      tag.style.transform = `translate(${m.clientX + 12}px, ${m.clientY - 28}px)`;
      over = !!spot;
      if (!spot) { cancelPreview(); return; }
      const at = Math.max(0, Math.round(spot.frame) + snapTo(length ? [spot.frame, spot.frame + length] : [spot.frame], 0, pointsFor(before, [])).delta);
      preview(onTimeline(seqId, (s, d) => { id = onLane(s, spot.trackId, () => make(s, d, at, true)); }, { ripple }));
      const c = currentSequence()?.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
      if (c) length = clipEnd(c) - c.start;
    },
    end(moved, keep) {
      tag?.remove();
      if (moved && keep && over && finishPreview(label)) select([id]); else cancelPreview();
      if (moved) addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => removeEventListener('click', swallow, true));
    },
  });
}
/** Letting go over the row a drag began on would otherwise count as pressing it. */
const swallow = (e: Event): void => { e.stopPropagation(); e.preventDefault(); };

function Tile({ icon, label, title, make, then }: { icon: ReactNode; label: string; title?: string; make: Make; then?: () => void }) {
  const name = `Add ${label.toLowerCase()}`;
  return <button type="button" title={title} onPointerDown={(e) => carry(e, name, make)} onClick={() => put(name, make, then)}>{icon}{label}</button>;
}
export function Add() {
  const p = useEdited(), seq = useSequence(), ripple = useEditor((s) => s.ripple);
  // While something is carried the list stays as it was, so the row under the pointer does not go away.
  const held = useRef(p), carrying = useEditor((s) => !!s.draft);
  if (!carrying) held.current = p;
  const q = held.current ?? p;
  if (!q || !seq) return null;
  const media = Object.values(q.assets).filter((a) => a.origin !== 'render' && a.origin !== 'synth'), pages = Object.values(q.captures), text = () => focusField('text');
  return (
    <div className="add">
      <p className="panel-hint">Press to add at the playhead on a free track{ripple ? ', moving what follows' : ''}, or drag onto the timeline.</p>
      <Section title="Text and shapes">
        <div className="add-tiles">
          <Tile icon={<Type size={16} />} label="Text" make={(s, d, at) => insertText(d, s, at)} then={text} />
          <Tile icon={<Captions size={16} />} label="Subtitle" make={(s, _d, at) => insertCaption(s, at)} then={text} />
          <Tile icon={<Square size={16} />} label="Rectangle" make={(s, _d, at) => insertShape(s, at, 'rect')} />
          <Tile icon={<Circle size={16} />} label="Ellipse" make={(s, _d, at) => insertShape(s, at, 'ellipse')} />
          <Tile icon={<Minus size={16} />} label="Line" make={(s, _d, at) => insertShape(s, at, 'line')} />
          <Tile icon={<ArrowUpRight size={16} />} label="Arrow" make={(s, _d, at) => insertShape(s, at, 'arrow')} />
          <Tile icon={<Layers2 size={16} />} label="Adjustment" title="Its colour and effects apply to everything below it" make={(s, _d, at) => insertAdjustment(s, at)} />
        </div>
      </Section>
      {media.length > 0 && <Section title="Recordings and pictures">{media.map((a) => <MediaRow key={a.id} a={a} p={q} make={(s, d, at) => insertAsset(d, s, a, at, mode())} />)}</Section>}
      {pages.length > 0 && <Section title="Website shots">{pages.map((c) => <PageRow key={c.id} c={c} p={q} make={(s, _d, at) => insertCapture(s, c, at, mode())} />)}</Section>}
      <Section title="Sounds">{SOUNDS.map((s) => <SoundRow key={s.id} name={`Add ${s.label.toLowerCase()}`} label={s.label} onHear={() => player().sound.audition(synth(s.id, {}, 1, s.id === 'room' ? 3 : s.id === 'riser' ? 1.5 : 1))} make={(q, _d, at, dropped) => insertSound(q, at, s.id, s.label, {}, dropped)} />)}</Section>
      <Section title="Music beds" open={false}>{BED_STYLES.map((b) => <SoundRow key={b.id} name={`Add ${b.label} bed`} label={b.label} note={`${b.bpm} BPM`} title={b.mood} onHear={() => player().sound.audition(synth('bed', { style: b.id }, 1, 8))} make={(q, _d, at, dropped) => insertSound(q, dropped ? at : 0, 'bed', b.label, { style: b.id }, dropped)} />)}</Section>
    </div>
  );
}
/** Redraws a row once its small picture has arrived. */
function useSmall(): void { const [, set] = useState(0); useEffect(() => { const l = player().smallListeners, f = () => set((n) => n + 1); l.add(f); return () => { l.delete(f); }; }, []); }
function Thumb({ img, ratio }: { img: HTMLImageElement | ImageBitmap | null; ratio: number }) {
  return <canvas className="row-thumb" width={88} height={56} aria-hidden ref={(c) => { const x = c?.getContext('2d'); if (!x || !img) return; const w = Math.max(88, 56 * ratio), h = w / ratio; x.drawImage(img, (88 - w) / 2, Math.min(0, (56 - h) / (ratio < 1 ? 6 : 2)), w, h); }} />;
}
function MediaRow({ a, p, make }: { a: Asset; p: Project; make: Make }) {
  useSmall();
  const v = a.video ?? a.image, small = player().small, img = a.kind === 'video' ? small.thumb(p, a.id, (a.video?.durationSec ?? 0) * 0.3) : a.kind === 'image' ? small.picture(p, { type: 'image', assetId: a.id }) : null, sec = a.video?.durationSec ?? a.audio?.durationSec;
  return <button type="button" className="add-row" disabled={a.offline} title={a.offline ? 'This file is not where it used to be. Relink it on the project page.' : `Add ${a.name}`} onPointerDown={(e) => carry(e, `Add ${a.name}`, make)} onClick={() => put(`Add ${a.name}`, make)}>{a.kind === 'audio' ? <span className="row-thumb sound" /> : <Thumb img={img} ratio={v ? v.width / v.height : 1.6} />}<span className="clamp-1">{a.name}</span><small className="mono">{sec ? clock(sec) : ''}</small></button>;
}
function PageRow({ c, p, make }: { c: Capture; p: Project; make: Make }) {
  useSmall();
  const img = c.frames.length ? player().small.picture(p, { type: 'capture', captureId: c.id, frame: c.frames.length - 1 }) : null;
  return <button type="button" className="add-row" disabled={!c.frames.length} title={`Add ${c.name}`} onPointerDown={(e) => carry(e, `Add ${c.name}`, make)} onClick={() => put(`Add ${c.name}`, make)}><Thumb img={img} ratio={c.viewport.width / c.viewport.height} /><span className="clamp-1">{c.name}</span><small className="mono">{clock(c.durationSec)}</small></button>;
}
function SoundRow({ name, label, note, title, onHear, make }: { name: string; label: string; note?: string; title?: string; onHear(): void; make: Make }) {
  return <div className="sound-row"><button type="button" className="mini" aria-label={`Hear ${label}`} title="Hear it" onClick={onHear}><Play size={12} /></button><button type="button" className="sound-add" title={title ?? `Add ${label}`} onPointerDown={(e) => carry(e, name, make)} onClick={() => put(name, make)}><span>{label}</span>{note && <small className="mono">{note}</small>}</button></div>;
}
