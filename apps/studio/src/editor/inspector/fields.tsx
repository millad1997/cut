/** Dense form controls for the inspector. Anything draggable previews live and ends as one undo step. */
import { evalExpression } from '@cut/core';
import { ChevronRight } from 'lucide-react';
import { useEffect, useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cx } from '../../ui/index.tsx';
import { cancelPreview, useEdited } from '../state.ts';

export interface Live<T> { /** Shows a value without saving it. */ show(v: T): void; /** Saves what is shown. */ save(): void; /** Shows and saves in one go. */ set(v: T): void }

const places = (step: number): number => (step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3);
export interface NumberProps { label: string; value: number; min?: number; max?: number; step?: number; unit?: string; on: Live<number>; disabled?: string | null; bare?: string; field?: string }
/** Drag sideways to change, click to type. Typing accepts sums such as 1080/2. Shift is coarser, Alt is finer. */
export function NumberField({ label, value, min = -Infinity, max = Infinity, step = 1, unit, on, disabled, bare, field }: NumberProps) {
  const [text, setText] = useState<string | null>(null), box = useRef<HTMLInputElement>(null);
  const fit = (v: number) => Math.min(max, Math.max(min, Number(v.toFixed(places(step) + 1)))), shown = Number(value.toFixed(places(step))).toString();
  const finish = (commit: boolean) => {
    const t = text;
    setText(null);
    if (!commit || t === null || t.trim() === shown) return;
    try { const v = evalExpression(t.replace(unit ?? '%%', '').replace(',', '.'), { value }); if (typeof v === 'number' && Number.isFinite(v)) on.set(fit(v)); } catch { /* not a number: the field goes back to what it was */ }
  };
  const down = (e: PointerEvent<HTMLElement>) => {
    if (disabled || text !== null || e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget, x0 = e.clientX, from = value;
    let moved = false, acc = 0, last = x0;
    el.setPointerCapture(e.pointerId);
    const move = (m: globalThis.PointerEvent) => {
      if (!moved && Math.abs(m.clientX - x0) < 3) return;
      if (!moved) { moved = true; document.body.classList.add('scrubbing'); }
      acc += (m.clientX - last) * (m.shiftKey ? 8 : m.altKey ? 0.1 : 1); last = m.clientX;
      on.show(fit(Math.round((from + acc * step) / step) * step));
    };
    const end = (save: boolean) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); removeEventListener('keydown', key, true); document.body.classList.remove('scrubbing'); if (moved) { if (save) on.save(); else cancelPreview(); } else if (save) { setText(shown); requestAnimationFrame(() => { box.current?.focus(); box.current?.select(); }); } };
    const up = () => end(true), key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false); } };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); addEventListener('keydown', key, true);
  };
  return (
    <span className={cx('num', disabled && 'is-blocked')} title={disabled ?? `${label}. Drag to change, click to type`} onPointerDown={down}>
      {bare && <span className="num-label" aria-hidden>{bare}</span>}
      <input ref={box} role="spinbutton" aria-label={label} aria-valuenow={value} data-field={field} disabled={!!disabled} readOnly={text === null} value={text ?? shown} inputMode="decimal"
        onFocus={() => { if (text === null && !disabled) { setText(shown); requestAnimationFrame(() => box.current?.select()); } }} onChange={(e) => setText(e.target.value)} onBlur={() => finish(true)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') { finish(true); box.current?.blur(); } else if (e.key === 'Escape') { finish(false); box.current?.blur(); }
          else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = fit(value + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1)); on.set(v); setText(Number(v.toFixed(places(step))).toString()); }
          else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') box.current?.blur();
        }} />
      {unit && <span className="num-unit" aria-hidden>{unit}</span>}
    </span>
  );
}

export function Row({ label, children, hint, wide }: { label: ReactNode; children: ReactNode; hint?: ReactNode; wide?: boolean }) { return <div className={cx('prop', wide && 'wide')}><span className="prop-label">{label}</span><div className="prop-body">{children}</div>{hint && <p className="prop-hint">{hint}</p>}</div>; }
export function Section({ title, children, open = true, action }: { title: string; children: ReactNode; open?: boolean; action?: ReactNode }) {
  const [shown, setShown] = useState(() => sections.get(title) ?? open), id = useId();
  return (
    <section className="sec">
      <div className="sec-head"><button type="button" aria-expanded={shown} aria-controls={id} onClick={() => { sections.set(title, !shown); setShown(!shown); }}><ChevronRight size={13} className={shown ? 'turned' : ''} aria-hidden />{title}</button>{action}</div>
      {shown && <div className="sec-body" id={id}>{children}</div>}
    </section>
  );
}
/** Stays the same while moving from clip to clip. */
const sections = new Map<string, boolean>();

export function Pick<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: readonly (T | { value: T; label: string })[]; onChange(v: T): void; disabled?: string | null }) {
  return <select className="select sm" aria-label={label} title={disabled ?? undefined} disabled={!!disabled} value={value} onChange={(e) => onChange(e.target.value as T)}>{options.map((o) => { const v = typeof o === 'string' ? o : o.value; return <option key={v} value={v}>{typeof o === 'string' ? words(o) : o.label}</option>; })}</select>;
}
export const words = (id: string): string => { const t = id.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/-/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
export function Switch({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange(v: boolean): void; disabled?: string | null }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} title={disabled ?? undefined} disabled={!!disabled} onClick={() => onChange(!checked)}><i /></button>;
}

// ───────────── colour ─────────────

export function parseColor(c: string): { hex: string; alpha: number } {
  const h = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (h) { let v = h[1]; if (v.length <= 4) v = [...v].map((x) => x + x).join(''); return { hex: `#${v.slice(0, 6).toLowerCase()}`, alpha: v.length === 8 ? parseInt(v.slice(6), 16) / 255 : 1 }; }
  const m = /^rgba?\(([^)]+)\)$/i.exec(c.trim());
  if (m) { const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : Number(x))); return { hex: `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`, alpha: a }; }
  return { hex: '#ffffff', alpha: 1 };
}
const join = (hex: string, alpha: number): string => { if (alpha >= 0.999) return hex; const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${Number(alpha.toFixed(2))})`; };

export function ColorField({ label, value, on, disabled, alpha }: { label: string; value: string; on: Live<string>; disabled?: string | null; alpha?: boolean }) {
  const { hex, alpha: a } = parseColor(value), p = useEdited(), picker = useRef<HTMLInputElement>(null), live = useRef(on);
  live.current = on;
  const swatches = [...new Set([...(p?.brand.colors ?? []), ...(p?.sites.flatMap((s) => s.colors) ?? [])].map((c) => parseColor(c).hex))].slice(0, 7);
  // The browser's own `change` event fires once, when the picker closes; React only offers the one that fires on every move.
  useEffect(() => { const el = picker.current!, done = () => live.current.save(); el.addEventListener('change', done); return () => el.removeEventListener('change', done); }, []);
  return (
    <span className={cx('color', disabled && 'is-blocked')} title={disabled ?? undefined}>
      <label className="color-well" style={{ '--c': value } as React.CSSProperties}><input ref={picker} type="color" aria-label={label} disabled={!!disabled} value={hex} onInput={(e) => on.show(join(e.currentTarget.value, a))} onChange={() => undefined} /></label>
      <HexInput label={label} hex={hex} disabled={!!disabled} onChange={(v) => on.set(join(v, a))} />
      {alpha && <NumberField label={`${label} opacity`} value={a * 100} min={0} max={100} unit="%" disabled={disabled} on={{ show: (v) => on.show(join(hex, v / 100)), save: on.save, set: (v) => on.set(join(hex, v / 100)) }} />}
      {!alpha && swatches.length > 0 && !disabled && <span className="ed-swatches">{swatches.map((c) => <button key={c} type="button" title={`Use ${c}`} aria-label={`Use ${c}`} style={{ background: c }} onClick={() => on.set(join(c, a))} />)}</span>}
    </span>
  );
}
function HexInput({ label, hex, onChange, disabled }: { label: string; hex: string; onChange(v: string): void; disabled: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const done = () => { const t = text?.trim().replace(/^#?/, '#') ?? ''; setText(null); if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(t)) { const v = parseColor(t).hex; if (v !== hex) onChange(v); } };
  return <input className="hex mono" aria-label={`${label} code`} disabled={disabled} value={text ?? hex} onFocus={(e) => { setText(hex); e.target.select(); }} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(null); } }} />;
}

/** Text that is saved when the cursor leaves it, and shown in the picture while typing. */
export function TextArea({ label, value, onShow, onSave, disabled, rows = 2, field, placeholder }: { label: string; value: string; onShow?(v: string): void; onSave(v: string): void; disabled?: string | null; rows?: number; field?: string; placeholder?: string }) {
  const [text, setText] = useState<string | null>(null), start = useRef(value);
  const done = (keep: boolean) => { const t = text; setText(null); if (onShow) cancelPreview(); if (keep && t !== null && t !== start.current) onSave(t); };
  return <textarea className="textarea" rows={rows} aria-label={label} data-field={field} placeholder={placeholder} title={disabled ?? undefined} disabled={!!disabled} value={text ?? value} onFocus={() => { start.current = value; setText(value); }} onChange={(e) => { setText(e.target.value); onShow?.(e.target.value); }} onBlur={() => done(true)}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { done(false); e.currentTarget.blur(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) e.currentTarget.blur(); }} />;
}
export function Input({ label, value, onSave, placeholder, field, disabled }: { label: string; value: string; onSave(v: string): void; placeholder?: string; field?: string; disabled?: string | null }) {
  const [text, setText] = useState<string | null>(null);
  return <input className="input sm" aria-label={label} placeholder={placeholder} data-field={field} title={disabled ?? undefined} disabled={!!disabled} value={text ?? value} onFocus={() => setText(value)} onChange={(e) => setText(e.target.value)} onBlur={() => { const t = text; setText(null); if (t !== null && t !== value) onSave(t); }}
    onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(null); const el = e.currentTarget; requestAnimationFrame(() => el.blur()); } }} />;
}
