import { EffectType, newId, type VisualClip } from '@cut/core';
import { EFFECT_PARAMS } from '@cut/renderer';
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, X } from 'lucide-react';
import { Menu } from '../../ui/index.tsx';
import { ColorField, Pick, Row, Section, showSection, words } from './fields.tsx';
import { Prop, useTarget, useWrite } from './Prop.tsx';

export const effectName = (t: string): string => ({ color: 'Colour', lut: 'Film look', chromatic: 'Colour fringes', displace: 'Ripple' })[t] ?? words(t);
const isEffects = (c: unknown): c is VisualClip => !!c && typeof c === 'object' && 'effects' in c;

export function Effects() {
  const { clip, p } = useTarget(), { blocked, live, set } = useWrite('style');
  if (!isEffects(clip)) return null;
  const add = (type: (typeof EffectType.options)[number]) => { showSection('Effects'); return set(`Add ${effectName(type).toLowerCase()}`, (c) => { if (isEffects(c)) c.effects.push({ id: newId('fx'), type, enabled: true, params: {} }); }); };
  const swap = (i: number, by: number) => set('Reorder effects', (c) => { if (!isEffects(c) || !c.effects[i + by]) return; const [e] = c.effects.splice(i, 1); c.effects.splice(i + by, 0, e); });
  const images = Object.values(p.assets).filter((a) => a.kind === 'image');
  return (
    <Section title="Effects" open={clip.effects.some((e) => e.type !== 'color')} action={<Menu size="sm" label="Add an effect" trigger={<Plus size={13} />} items={EffectType.options.filter((t) => t !== 'color').map((t) => ({ label: effectName(t), disabled: !!blocked, run: () => { add(t); } }))} />}>
      {clip.graph && <p className="prop-hint">This clip uses an effect graph, which replaces this list.</p>}
      {!clip.effects.some((e) => e.type !== 'color') && <p className="prop-hint">No effects. Colour has its own section above.</p>}
      {clip.effects.map((e, i) => e.type === 'color' ? null : (
        <div className={e.enabled ? 'effect' : 'effect off'} key={e.id}>
          <div className="effect-head"><strong>{effectName(e.type)}</strong>
            <button type="button" className="mini" aria-label={`Move ${effectName(e.type)} up`} title="Earlier" disabled={!i || !!blocked} onClick={() => swap(i, -1)}><ArrowUp size={12} /></button>
            <button type="button" className="mini" aria-label={`Move ${effectName(e.type)} down`} title="Later" disabled={i === clip.effects.length - 1 || !!blocked} onClick={() => swap(i, 1)}><ArrowDown size={12} /></button>
            <button type="button" className="mini" aria-pressed={!e.enabled} aria-label={e.enabled ? 'Switch off' : 'Switch on'} title={e.enabled ? 'Switch off' : 'Switch on'} disabled={!!blocked} onClick={() => set(e.enabled ? 'Switch effect off' : 'Switch effect on', (c) => { if (isEffects(c) && c.effects[i]) c.effects[i].enabled = !e.enabled; })}>{e.enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button>
            <button type="button" className="mini" aria-label={`Remove ${effectName(e.type)}`} title="Remove" disabled={!!blocked} onClick={() => set(`Remove ${effectName(e.type).toLowerCase()}`, (c) => { if (isEffects(c)) c.effects.splice(i, 1); })}><X size={13} /></button></div>
          {EFFECT_PARAMS[e.type].map((d) => {
            if (typeof d.default === 'number') return <Prop key={d.key} what="style" label={d.label} path={`effects.${i}.params.${d.key}`} fallback={d.default} parts={[{ label: d.label, min: d.min, max: d.max, step: d.step }]} />;
            const v = typeof e.params[d.key] === 'string' && e.params[d.key] ? String(e.params[d.key]) : d.default, put = (c: unknown, x: string) => { if (isEffects(c) && c.effects[i]) c.effects[i].params[d.key] = x; };
            if (d.options) return <Row key={d.key} label={d.label}><Pick label={d.label} disabled={blocked} value={v} options={d.options} onChange={(x) => set(`Change ${d.label.toLowerCase()}`, (c) => put(c, x))} /></Row>;
            if (d.key === 'assetId') return images.length ? <Row key={d.key} label={d.label}><Pick label={d.label} disabled={blocked} value={v} options={[{ value: '', label: 'None' }, ...images.map((a) => ({ value: a.id, label: a.name }))]} onChange={(x) => set(`Change ${d.label.toLowerCase()}`, (c) => put(c, x))} /></Row> : null;
            return <Row key={d.key} label={d.label}><ColorField label={d.label} disabled={blocked} value={v} on={live(`Change ${d.label.toLowerCase()}`, put)} /></Row>;
          })}
        </div>
      ))}
    </Section>
  );
}

/** Colour is one effect like any other, but it is the one people look for first, so it is always here. */
export function Colour() {
  const { clip } = useTarget(), { blocked, set } = useWrite('style');
  if (!isEffects(clip)) return null;
  const i = clip.effects.findIndex((x) => x.type === 'color'), e = clip.effects[i];
  const start = () => { showSection('Colour'); set('Add colour', (c) => { if (isEffects(c)) c.effects.unshift({ id: newId('fx'), type: 'color', enabled: true, params: {} }); }); };
  if (!e) return <Section title="Colour" open={false} action={<button type="button" className="mini" aria-label="Adjust colour" title={blocked ?? 'Adjust colour'} disabled={!!blocked} onClick={start}><Plus size={13} /></button>}><button type="button" className="btn sm" disabled={!!blocked} onClick={start}><Plus size={13} />Adjust colour</button></Section>;
  return (
    <Section title="Colour" action={<><button type="button" className="mini" aria-pressed={!e.enabled} aria-label={e.enabled ? 'Compare without colour' : 'Show colour'} title={e.enabled ? 'Compare without colour' : 'Show colour'} disabled={!!blocked} onClick={() => set(e.enabled ? 'Switch colour off' : 'Switch colour on', (c) => { if (isEffects(c)) c.effects[i].enabled = !e.enabled; })}>{e.enabled ? <Eye size={13} /> : <EyeOff size={13} />}</button><button type="button" className="mini" title="Reset" aria-label="Reset colour" disabled={!!blocked} onClick={() => set('Reset colour', (c) => { if (isEffects(c)) c.effects = c.effects.filter((x) => x.type !== 'color'); })}><X size={13} /></button></>}>
      {EFFECT_PARAMS.color.map((d) => <Prop key={d.key} what="style" label={d.label} path={`effects.${i}.params.${d.key}`} fallback={Number(d.default)} parts={[{ label: d.label, min: d.min, max: d.max, step: d.step }]} />)}
    </Section>
  );
}
