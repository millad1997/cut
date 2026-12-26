import { flattenAudio, fpsNumber, hashJson, type Bus, type Project, type Sequence } from '@cut/core';
import { Volume2, VolumeX } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { cx } from '../../ui/index.tsx';
import { player, usePreview } from '../engine/player.ts';
import { busLevels } from '../engine/workshop.ts';
import type { BusLevels } from '../engine/worker.ts';
import { commit, finishPreview, preview, useEdited, useHead, useSequence } from '../state.ts';
import { NumberField, Row } from '../inspector/fields.tsx';

const FLOOR = -60, WINDOW_SEC = 20;
const lift = (db: number): number => Math.max(0, Math.min(1, (db - FLOOR) / -FLOOR));

/** Levels of every bus around the playhead, measured by running the real mixer over that stretch. */
function useBusLevels(p: Project, seq: Sequence): { read(bus: string, frame: number): number; problem: string | null; busy: boolean } {
  const fps = fpsNumber(seq.fps), size = Math.round(WINDOW_SEC * fps), slot = useHead((s) => Math.floor(s.frame / size));
  const key = useMemo(() => hashJson([seq.id, seq.buses, flattenAudio(p, seq.id)]), [p, seq]);
  const store = useRef(new Map<string, BusLevels>()), [state, setState] = useState<{ problem: string | null; busy: boolean }>({ problem: null, busy: true });
  useEffect(() => {
    let live = true;
    const load = async (n: number) => {
      const id = `${key}|${n}`, from = n * size, to = Math.min(seq.duration, from + size);
      if (store.current.has(id) || from >= seq.duration || n < 0) return;
      const l = await busLevels(p, seq.id, [from, to]);
      if (store.current.size > 12) store.current.clear();
      store.current.set(id, l);
    };
    const timer = setTimeout(() => { // a fader being dragged asks many times; only the last one matters
      setState((s) => ({ ...s, busy: true }));
      load(slot).then(() => { if (live) { setState({ problem: null, busy: false }); return load(slot + 1); } }).catch((e: Error) => { if (live) setState({ problem: e.message, busy: false }); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [key, slot, size]);
  return { ...state, read(bus, frame) { const n = Math.floor(frame / size), l = store.current.get(`${key}|${n}`)?.buses[bus]; if (!l) return -Infinity; const v = l[Math.floor(((frame - n * size) / fps) * 60)] ?? 0; return v > 0 ? 20 * Math.log10(v) : -Infinity; } };
}

export function Mixer() {
  const p = useEdited(), seq = useSequence();
  return p && seq ? <Desk p={p} seq={seq} /> : null;
}
function Desk({ p, seq }: { p: Project; seq: Sequence }) {
  const levels = useBusLevels(p, seq), meters = useRef(new Map<string, HTMLElement>()), read = useRef(levels.read), sound = usePreview((s) => s.sound);
  read.current = levels.read;
  useEffect(() => { // Written straight to the page: sixty updates a second would be wasted on React.
    const held = new Map<string, { v: number; peak: number; at: number }>();
    let raf = 0;
    const show = (id: string, db: number, t: number) => {
      const el = meters.current.get(id), h = held.get(id) ?? { v: 0, peak: 0, at: 0 }, now = lift(db);
      if (!el) return;
      h.v = Math.max(now, h.v - 0.022);
      if (now >= h.peak) { h.peak = now; h.at = t; } else if (t - h.at > 900) h.peak = Math.max(0, h.peak - 0.012);
      held.set(id, h);
      el.style.setProperty('--v', String(h.v)); el.style.setProperty('--p', String(h.peak)); el.classList.toggle('is-hot', h.peak > lift(-1.2));
    };
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const pl = player(), on = pl.rate === 1;
      for (const b of seq.buses) show(b.id, on ? read.current(b.id, pl.frame) : -Infinity, t);
      const [l, r] = on ? pl.sound.levels() : [-Infinity, -Infinity];
      show('master-l', l, t); show('master-r', r, t);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [seq.buses]);
  const ref = (id: string) => (el: HTMLElement | null) => { if (el) meters.current.set(id, el); else meters.current.delete(id); };
  const solo = seq.buses.some((b) => b.solo) || seq.tracks.some((t) => t.kind === 'audio' && t.solo);
  return (
    <div className="mixer">
      {solo && <p className="mixer-warn">Solo is on. Exports will contain only what you hear now.</p>}
      {levels.problem && <p className="mixer-warn">Bus levels could not be measured. {levels.problem}</p>}
      <div className="buses">
        {seq.buses.map((b) => <Strip key={b.id} b={b} seq={seq} meter={ref(b.id)} />)}
        <div className="bus master">
          <strong>Master</strong>
          <div className="bus-main"><div className="scale" aria-hidden>{[0, -6, -12, -24, -40, -60].map((d) => <span key={d} style={{ bottom: `${lift(d) * 100}%` }}>{d ? -d : 0}</span>)}</div><i className="meter" ref={ref('master-l')} /><i className="meter" ref={ref('master-r')} /></div>
          <small className="quiet">{seq.master.normalize ? `${seq.master.lufs} LUFS` : 'As mixed'}</small>
        </div>
      </div>
      <p className="panel-hint">{sound === 'updating' || levels.busy ? 'Measuring the mix after your last change.' : 'Bus meters show each bus after its fader and ducking. Master shows what you hear.'}</p>
      {seq.buses.filter((b) => b.duck).map((b) => <div key={b.id} className="duck"><Row label={`${b.name} under ${seq.buses.find((x) => x.id === b.duck!.by)?.name.toLowerCase() ?? b.duck!.by}`}><NumberField label="Ducking" value={b.duck!.amount} min={-40} max={0} step={0.5} unit="dB" on={busLive(seq, b.id, 'Change ducking', (x, v) => { if (x.duck) x.duck.amount = v; })} /></Row><Row label="Comes back in"><NumberField label="Ducking release" value={b.duck!.releaseMs} min={20} max={3000} step={10} unit="ms" on={busLive(seq, b.id, 'Change ducking', (x, v) => { if (x.duck) x.duck.releaseMs = v; })} /></Row></div>)}
    </div>
  );
}
const onBus = (seq: Sequence, id: string, put: (b: Bus) => void) => (d: Project) => { const b = d.sequences[seq.id].buses.find((x) => x.id === id); if (b) put(b); };
const busLive = (seq: Sequence, id: string, label: string, put: (b: Bus, v: number) => void) => ({ show: (v: number) => { preview(onBus(seq, id, (b) => put(b, v))); }, save: () => { finishPreview(label); }, set: (v: number) => { commit(label, onBus(seq, id, (b) => put(b, v))); } });

function Strip({ b, seq, meter }: { b: Bus; seq: Sequence; meter(el: HTMLElement | null): void }) {
  const gain = busLive(seq, b.id, `Change ${b.name.toLowerCase()} level`, (x, v) => { x.gain = v; }), ref = useRef<HTMLInputElement>(null), save = useRef(gain.save);
  save.current = gain.save;
  useEffect(() => { const el = ref.current!, done = () => save.current(); el.addEventListener('change', done); return () => el.removeEventListener('change', done); }, []);
  const flag = (label: string, put: (x: Bus) => void) => commit(label, onBus(seq, b.id, put));
  return (
    <div className={cx('bus', b.muted && 'off')}>
      <strong className="clamp-1" title={b.name}>{b.name}</strong>
      <div className="bus-main"><input ref={ref} className="fader" type="range" min={-60} max={12} step={0.5} value={b.gain} aria-label={`${b.name} level`} aria-valuetext={`${b.gain} decibels`} onInput={(e) => gain.show(Number(e.currentTarget.value))} onChange={() => undefined} onDoubleClick={() => gain.set(0)} style={{ '--at': (b.gain + 60) / 72 } as React.CSSProperties} /><i className="meter" ref={meter} /></div>
      <NumberField label={`${b.name} gain`} value={b.gain} min={-60} max={12} step={0.5} on={gain} />
      <div className="bus-flags"><button type="button" className="tl-flag" aria-pressed={b.solo} title="Solo" aria-label={`Solo ${b.name}`} onClick={() => flag(b.solo ? 'Solo off' : 'Solo bus', (x) => { x.solo = !b.solo; })}>S</button><button type="button" className="mini" aria-pressed={b.muted} title={b.muted ? 'Turn on' : 'Mute'} aria-label={`${b.muted ? 'Turn on' : 'Mute'} ${b.name}`} onClick={() => flag(b.muted ? 'Unmute bus' : 'Mute bus', (x) => { x.muted = !b.muted; })}>{b.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}</button></div>
    </div>
  );
}
