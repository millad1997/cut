import { activateOpening, framesToSec, fpsNumber, refreshDuration, type Project, type Sequence } from '@cut/core';
import { Bookmark, Lock, X } from 'lucide-react';
import { Button } from '../../ui/index.tsx';
import * as cmd from '../commands.ts';
import { player } from '../engine/player.ts';
import { openingOf } from '../logic/timeline.ts';
import { openTimeline } from '../nav.ts';
import { commit, finishPreview, preview } from '../state.ts';
import { lockWords } from '../timeline/draw.ts';
import { ColorField, Input, NumberField, Row, Section, Switch, type Live } from './fields.tsx';

/** Shown while nothing is selected: the timeline itself. */
export function SequencePanel({ seq, p }: { seq: Sequence; p: Project }) {
  const live = <T,>(label: string, put: (s: Sequence, v: T) => void): Live<T> => { const r = (v: T) => (d: Project) => put(d.sequences[seq.id], v); return { show: (v) => { preview(r(v)); }, save: () => { finishPreview(label); }, set: (v) => { commit(label, r(v)); } }; };
  const at = (f: number) => `${framesToSec(f, seq.fps).toFixed(1)} s`, end = Math.max(0, ...seq.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration))), inside = openingOf(p, seq.id), o = seq.openings;
  return (
    <div className="inspector">
      <header className="ins-head">
        <div className="ins-title"><span className="kind">{inside ? 'Opening' : 'Cut'}</span></div>
        <Input label="Name" value={seq.name} onSave={(v) => { if (v.trim()) commit('Rename timeline', (d) => { d.sequences[seq.id].name = v.trim(); }); }} />
        <dl className="ed-facts"><dt>Picture</dt><dd>{seq.width} × {seq.height}, {Number(fpsNumber(seq.fps).toFixed(3))} fps</dd><dt>Length</dt><dd>{at(seq.duration)}, {seq.duration} frames</dd><dt>On it</dt><dd>{seq.tracks.reduce((n, t) => n + t.clips.length, 0)} clips on {seq.tracks.length} tracks</dd></dl>
        {inside ? <p className="prop-hint">This opening is always {inside.handoff} frames long, so it can be swapped with the others without moving “{inside.cut.name}”. Anything past the end is not shown.</p>
          : end < seq.duration && end > 0 && <Row label="Empty end"><button type="button" className="btn sm" onClick={() => cmd.change('Fit length to clips', refreshDuration)}>Shorten to {at(end)}</button></Row>}
      </header>
      {o && <Section title="Openings">
        {o.variants.map((v) => <div key={v.id} className={v.id === o.active ? 'variant on' : 'variant'}>
          <button type="button" aria-pressed={v.id === o.active} onClick={() => { if (v.id !== o.active) commit('Switch opening', (d) => activateOpening(d, seq.id, v.id)); }}><strong>{v.label}</strong><span>{v.hypothesis}</span></button>
          <Button size="sm" tone="plain" onClick={() => openTimeline(v.sequenceId)}>Edit</Button></div>)}
        <p className="prop-hint">All of them end at frame {o.handoff}. The rest of the cut stays the same.</p>
      </Section>}
      <Section title="Picture"><Row label="Background"><ColorField label="Background colour" value={seq.background} on={live('Change background', (s, v: string) => { s.background = v; })} /></Row></Section>
      <Section title="Loudness">
        <Row label="Even out"><Switch label="Bring the mix to a target loudness" checked={seq.master.normalize} onChange={(on) => { commit('Change loudness target', (d) => { d.sequences[seq.id].master.normalize = on; }); }} />{seq.master.normalize && <NumberField label="Target loudness" value={seq.master.lufs} min={-31} max={-8} step={0.5} unit="LUFS" on={live('Change loudness target', (s, v: number) => { s.master.lufs = v; })} />}</Row>
        <Row label="Never above"><NumberField label="Highest peak" value={seq.master.truePeak} min={-6} max={0} step={0.1} unit="dBTP" on={live('Change peak limit', (s, v: number) => { s.master.truePeak = v; })} /></Row>
      </Section>
      {seq.locks.length > 0 && <Section title="Locked parts">{seq.locks.map((l) => <div className="listed" key={l.id}><Lock size={12} aria-hidden /><button type="button" onClick={() => player().seek(l.from)}><strong>{l.reason || lockWords(l.what)}</strong><span>{at(l.from)} to {at(l.to)}{l.reason ? `. ${lockWords(l.what)}` : ''}{l.trackIds.length ? `, ${l.trackIds.map((id) => seq.tracks.find((t) => t.id === id)?.name).filter(Boolean).join(', ')}` : ', every track'}</span></button><button type="button" className="mini" aria-label="Remove lock" title="Remove lock" onClick={() => cmd.removeLock(l.id)}><X size={13} /></button></div>)}</Section>}
      {seq.markers.length > 0 && <Section title="Markers">{[...seq.markers].sort((a, b) => a.frame - b.frame).map((m) => <div className="listed" key={m.id}><Bookmark size={12} aria-hidden /><button type="button" onClick={() => player().seek(m.frame)}><strong>{m.label || 'Marker'}</strong><span>{at(m.frame)}</span></button>{m.kind !== 'handoff' && <button type="button" className="mini" aria-label="Delete marker" title="Delete marker" onClick={() => cmd.editMarker(m.id, null)}><X size={13} /></button>}</div>)}</Section>}
    </div>
  );
}
