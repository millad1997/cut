import { newId, type Clip, type Effect } from '@cut/core';
import { EFFECT_PARAMS } from '@cut/renderer';
import { Eye, EyeOff, Pipette, Plus, X } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import { toast } from '../../state/ui.ts';
import { cx } from '../../ui/index.tsx';
import { onClips } from '../commands.ts';
import { addNode, removeNode } from '../logic/graph.ts';
import { neutralBalance } from '../logic/grade.ts';
import { getPath, setPath, setValue, valueAt } from '../logic/keys.ts';
import { follow } from '../pointer.ts';
import { cancelPreview, commit, finishPreview, preview, useEd } from '../state.ts';
import { contextFor } from '../viewer/stage.ts';
import { isEffects } from './Effects.tsx';
import { NumberField, Section, showSection } from './fields.tsx';
import { Prop, useTarget, useWrite } from './Prop.tsx';

const P = Object.fromEntries(EFFECT_PARAMS.color.map((d) => [d.key, d]));
/** Where the clip's colour lives: in its list of effects, or on a node. */
const placeOf = (c: Clip): string | null => { if (!isEffects(c)) return null; const list = c.graph ? c.graph.nodes : c.effects, i = (list as { type: string }[]).findIndex((x) => x.type === 'color'); return i < 0 ? null : `${c.graph ? 'graph.nodes' : 'effects'}.${i}`; };

/** Colour is one effect like any other, but it is the one people look for first, so it is always here. */
export function Colour() {
  const { clip } = useTarget(), { blocked, set } = useWrite('style');
  if (!isEffects(clip)) return null;
  const at = placeOf(clip), e = at ? (getPath(clip, at) as Partial<Effect>) : null, on = !!e && (!!clip.graph || !!e.enabled);
  const start = () => { showSection('Colour'); set('Add colour', (c) => { if (!isEffects(c) || placeOf(c)) return; if (c.graph) addNode(c.graph, 'color', c.graph.nodes.find((n) => n.type === 'input')?.id ?? null); else c.effects.unshift({ id: newId('fx'), type: 'color', enabled: true, params: {} }); }); };
  if (!at || !e) return <Section title="Colour" open={false} action={<button type="button" className="mini" aria-label="Adjust colour" title={blocked ?? 'Adjust colour'} disabled={!!blocked} onClick={start}><Plus size={13} /></button>}><button type="button" className="btn sm" disabled={!!blocked} onClick={start}><Plus size={13} />Adjust colour</button></Section>;
  const reset = () => set('Reset colour', (c) => { if (!isEffects(c)) return; if (c.graph) { const n = c.graph.nodes.find((x) => x.type === 'color'); if (n) removeNode(c.graph, n.id); } else c.effects = c.effects.filter((x) => x.type !== 'color'); });
  const row = (...keys: string[]) => keys.map((k) => { const d = P[k]; return <Prop key={k} what="style" label={d.label} path={`${at}.params.${k}`} fallback={Number(d.default)} parts={[{ label: d.label, min: d.min, max: d.max, step: d.step, from: Number(d.default) }]} />; });
  return (
    <Section title="Colour" action={<>{!clip.graph && <button type="button" className="mini" aria-pressed={!on} aria-label={on ? 'Compare without colour' : 'Show colour'} title={on ? 'Compare without colour' : 'Show colour'} disabled={!!blocked} onClick={() => set(on ? 'Switch colour off' : 'Switch colour on', (c) => { const x = getPath(c, at) as Effect; x.enabled = !on; })}>{on ? <Eye size={13} /> : <EyeOff size={13} />}</button>}<button type="button" className="mini" title="Reset" aria-label="Reset colour" disabled={!!blocked} onClick={reset}><X size={13} /></button></>}>
      <Console at={at} />
      {row('exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'vibrance', 'hue')}
      <Finer>{row('temperature', 'tint', 'lift', 'gamma', 'gain')}</Finer>
    </Section>
  );
}
/** Numbers, keyframes and expressions for what the console sets by eye. */
function Finer({ children }: { children: React.ReactNode }) { return <details className="finer"><summary>Balance and tones as numbers</summary><div>{children}</div></details>; }

/** The balance of the whole picture on a plane, and three levels for its dark, middle and bright parts. */
function Console({ at }: { at: string }) {
  const { clip, ids, p, seq, f } = useTarget(), { blocked } = useWrite('style'), { pipette, set } = useEd('pipette', 'set'), pad = useRef<HTMLDivElement>(null), ctx = contextFor(p, seq, clip);
  const now = (k: string) => valueAt(getPath(clip, `${at}.params.${k}`), f, ctx, Number(P[k].default)), put = (v: Record<string, number>) => onClips(ids, 'style', (c) => { const x = placeOf(c); if (x) for (const [k, n] of Object.entries(v)) setPath(c, `${x}.params.${k}`, setValue(getPath(c, `${x}.params.${k}`) ?? Number(P[k].default), f, n)); });
  const t = now('temperature'), m = now('tint'), two = (n: number) => Math.round(n * 100) / 100, cap = (n: number) => two(Math.max(-1, Math.min(1, n)));
  const balance = (e: PointerEvent<HTMLDivElement>) => {
    if (blocked) return;
    const r = pad.current!.getBoundingClientRect(), fine = 0.25;
    let v = { temperature: t, tint: m };
    follow(e, { cursor: 'none', move(dx, dy, q) { const k = q.shiftKey ? 1 : fine * 2; v = { temperature: cap(t + (dx / (r.width / 2)) * k), tint: cap(m - (dy / (r.height / 2)) * k) }; preview(put(v)); }, end(moved, keep) { if (moved && keep) finishPreview('Balance colour'); else cancelPreview(); } });
  };
  const neutral = () => {
    if (pipette) { set({ pipette: null }); return; }
    set({ crop: false, pipette: (r, g, b) => { const v = neutralBalance([r, g, b], { temperature: t, tint: m }); set({ pipette: null }); if (!v) { toast('That spot is too dark, too bright or too colourful to judge by. Pick something grey or white in even light.', 'info'); return; } commit('Balance colour to neutral', put(v)); } });
  };
  return (
    <div className={cx('grade', blocked && 'is-blocked')} title={blocked ?? undefined}>
      <div className="grade-pad">
        <div ref={pad} className="plane" role="slider" tabIndex={0} aria-label="Colour balance" aria-valuenow={Math.round(t * 100)} aria-valuetext={`Temperature ${two(t)}, tint ${two(m)}`} title="Drag to warm, cool or tint the picture. Shift is coarser, double-click resets" onPointerDown={balance} onDoubleClick={() => { if (!blocked) commit('Reset colour balance', put({ temperature: 0, tint: 0 })); }}
          onKeyDown={(e) => { const by = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, 0.02], ArrowDown: [0, -0.02] }[e.key]; if (!by || blocked) return; e.preventDefault(); e.stopPropagation(); commit('Balance colour', put({ temperature: cap(t + by[0]), tint: cap(m + by[1]) })); }}><i style={{ left: `${(t + 1) * 50}%`, top: `${(1 - m) * 50}%` }} /></div>
        <button type="button" className="mini-text" aria-pressed={!!pipette} disabled={!!blocked} title="Then click something in the picture that should be grey or white" onClick={neutral}><Pipette size={12} aria-hidden />{pipette ? 'Click it in the picture' : 'Pick a neutral'}</button>
      </div>
      {([['lift', 'Shadows', 'dark'], ['gamma', 'Midtones', 'mid'], ['gain', 'Highlights', 'light']] as const).map(([k, label, tone]) => <Level key={k} label={label} k={k} tone={tone} value={now(k)} blocked={blocked} on={{ show: (v) => { preview(put({ [k]: v })); }, save: () => { finishPreview(`Change ${label.toLowerCase()}`); }, set: (v) => { commit(`Change ${label.toLowerCase()}`, put({ [k]: v })); } }} />)}
    </div>
  );
}
/** Middle of the travel is always “unchanged”, although gamma runs from a third to three. */
const toTravel = (k: string, v: number): number => (k === 'gamma' ? 0.5 + Math.log(v) / Math.log(3) / 2 : k === 'lift' ? 0.5 + v : v / 2);
const fromTravel = (k: string, u: number): number => { const x = Math.max(0, Math.min(1, u)); return Math.round((k === 'gamma' ? Math.max(0.3, 3 ** ((x - 0.5) * 2)) : k === 'lift' ? x - 0.5 : x * 2) * 100) / 100; };
function Level({ label, k, tone, value, blocked, on }: { label: string; k: 'lift' | 'gamma' | 'gain'; tone: string; value: number; blocked: string | null; on: { show(v: number): void; save(): void; set(v: number): void } }) {
  const d = P[k], u = toTravel(k, value), rest = Number(d.default);
  const drag = (e: PointerEvent<HTMLDivElement>) => { if (blocked) return; const h = e.currentTarget.getBoundingClientRect().height; follow(e, { cursor: 'ns-resize', move(_dx, dy, m) { on.show(fromTravel(k, u - (dy / h) * (m.shiftKey ? 1 : 0.45))); }, end(moved, keep) { if (moved && keep) on.save(); else cancelPreview(); } }); };
  return (
    <div className="grade-level">
      <div className={cx('well', tone)} role="slider" tabIndex={0} aria-label={`${label} (${k})`} aria-orientation="vertical" aria-valuemin={d.min} aria-valuemax={d.max} aria-valuenow={value} title={`${label}: ${k}. Drag up or down, double-click resets`} onPointerDown={drag} onDoubleClick={() => { if (!blocked) on.set(rest); }}
        onKeyDown={(e) => { if (blocked || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return; e.preventDefault(); e.stopPropagation(); on.set(Math.max(d.min, Math.min(d.max, Math.round((value + (e.key === 'ArrowUp' ? 1 : -1) * d.step) * 100) / 100))); }}><b style={{ bottom: `${Math.min(u, 0.5) * 100}%`, height: `${Math.abs(u - 0.5) * 100}%` }} /><i style={{ bottom: `${u * 100}%` }} /></div>
      <NumberField label={`${label} ${k}`} value={value} min={d.min} max={d.max} step={d.step} disabled={blocked} on={on} />
      <span>{label}</span>
    </div>
  );
}
