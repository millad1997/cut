import { EffectType, newId, type Effect, type VisualClip } from '@cut/core';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, Workflow, X } from 'lucide-react';
import { Menu } from '../../ui/index.tsx';
import { getPath, setPath } from '../logic/keys.ts';
import { effectName, paramsOf } from '../logic/properties.ts';
import { useEditor } from '../state.ts';
import { ColorField, Pick, Row, Section, showSection } from './fields.tsx';
import { Prop, useTarget, useWrite } from './Prop.tsx';

export const isEffects = (c: unknown): c is VisualClip => !!c && typeof c === 'object' && 'effects' in c;

export function Effects() {
  const { clip } = useTarget(), { blocked, set } = useWrite('style');
  if (!isEffects(clip)) return null;
  if (clip.graph) return <Section title="Effects"><p className="prop-hint">{clip.graph.nodes.length - 2 === 1 ? 'One effect' : `${clip.graph.nodes.length - 2} effects`}, connected as nodes.</p><button type="button" className="btn sm" onClick={() => useEditor.getState().set({ dock: 'nodes' })}><Workflow size={13} />Open nodes</button></Section>;
  const add = (type: (typeof EffectType.options)[number]) => { showSection('Effects'); return set(`Add ${effectName(type).toLowerCase()}`, (c) => { if (isEffects(c)) c.effects.push({ id: newId('fx'), type, enabled: true, params: {} }); }); };
  const swap = (i: number, by: number) => set('Reorder effects', (c) => { if (!isEffects(c) || !c.effects[i + by]) return; const [e] = c.effects.splice(i, 1); c.effects.splice(i + by, 0, e); });
  return (
    <Section title="Effects" open={clip.effects.some((e) => e.type !== 'color')} action={<Menu size="sm" label="Add an effect" trigger={<Plus size={13} />} items={EffectType.options.filter((t) => t !== 'color').map((t) => ({ label: effectName(t), disabled: !!blocked, run: () => { add(t); } }))} />}>
      {!clip.effects.some((e) => e.type !== 'color') && <p className="prop-hint">No effects. Colour has its own section above.</p>}
      {clip.effects.map((e, i) => e.type === 'color' ? null : (
        <div className={e.enabled ? 'effect' : 'effect off'} key={e.id}>
          <div className="effect-head"><strong>{effectName(e.type)}</strong>
            <button type="button" className="mini" aria-label={`Move ${effectName(e.type)} up`} title="Earlier" disabled={!i || !!blocked} onClick={() => swap(i, -1)}><ArrowUp size={12} /></button>
            <button type="button" className="mini" aria-label={`Move ${effectName(e.type)} down`} title="Later" disabled={i === clip.effects.length - 1 || !!blocked} onClick={() => swap(i, 1)}><ArrowDown size={12} /></button>
            <button type="button" className="mini" aria-pressed={!e.enabled} aria-label={e.enabled ? 'Switch off' : 'Switch on'} title={e.enabled ? 'Switch off' : 'Switch on'} disabled={!!blocked} onClick={() => set(e.enabled ? 'Switch effect off' : 'Switch effect on', (c) => { if (isEffects(c) && c.effects[i]) c.effects[i].enabled = !e.enabled; })}>{e.enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button>
            <button type="button" className="mini" aria-label={`Remove ${effectName(e.type)}`} title="Remove" disabled={!!blocked} onClick={() => set(`Remove ${effectName(e.type).toLowerCase()}`, (c) => { if (isEffects(c)) c.effects.splice(i, 1); })}><X size={13} /></button></div>
          <ParamRows type={e.type} at={`effects.${i}`} values={e.params} />
        </div>
      ))}
    </Section>
  );
}

/** Every setting of an effect or node. `at` is where it lives on the clip, such as "effects.2". */
export function ParamRows({ type, at, values }: { type: string; at: string; values: Effect['params'] }) {
  const { p } = useTarget(), { blocked, live, set } = useWrite('style'), images = Object.values(p.assets).filter((a) => a.kind === 'image');
  return paramsOf(type).map((d) => {
    const path = `${at}.params.${d.key}`;
    if (typeof d.default === 'number') return <Prop key={d.key} what="style" label={d.label} path={path} fallback={d.default} parts={[{ label: d.label, min: d.min, max: d.max, step: d.step }]} />;
    const v = typeof values[d.key] === 'string' && values[d.key] ? String(values[d.key]) : d.default, put = (c: unknown, x: string) => { if (getPath(c, at)) setPath(c, path, x); }, label = `Change ${d.label.toLowerCase()}`;
    if (d.options) return <Row key={d.key} label={d.label}><Pick label={d.label} disabled={blocked} value={v} options={d.options} onChange={(x) => set(label, (c) => put(c, x))} /></Row>;
    if (d.key === 'assetId') return images.length ? <Row key={d.key} label={d.label}><Pick label={d.label} disabled={blocked} value={v} options={[{ value: '', label: 'None' }, ...images.map((a) => ({ value: a.id, label: a.name }))]} onChange={(x) => set(label, (c) => put(c, x))} /></Row> : null;
    return <Row key={d.key} label={d.label}><ColorField label={d.label} disabled={blocked} value={v} on={live(label, put)} /></Row>;
  });
}
