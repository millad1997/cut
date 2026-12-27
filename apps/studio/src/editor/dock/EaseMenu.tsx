import { ease as play, EaseName, type Ease } from '@cut/core';
import { ChevronDown } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button, cx, Popover } from '../../ui/index.tsx';
import { EASE_LABELS, Easing } from '../inspector/Keyframes.tsx';

const SPRINGS: { label: string; spring: { stiffness: number; damping: number; mass: number } }[] = [
  { label: 'Soft spring', spring: { stiffness: 90, damping: 16, mass: 1 } }, { label: 'Quick spring', spring: { stiffness: 260, damping: 26, mass: 1 } },
  { label: 'Lively spring', spring: { stiffness: 220, damping: 12, mass: 1 } }, { label: 'Heavy spring', spring: { stiffness: 120, damping: 14, mass: 2.4 } },
];
export function easeLabel(e: Ease | undefined): string {
  if (e === undefined) return EASE_LABELS.inOutCubic;
  if (typeof e === 'string') return EASE_LABELS[e];
  if ('bezier' in e) return 'Own curve';
  return SPRINGS.find((s) => s.spring.stiffness === e.spring.stiffness && s.spring.damping === e.spring.damping && s.spring.mass === (e.spring.mass ?? 1))?.label ?? 'Spring';
}
/** The curve itself, small. The names alone tell nobody what a movement feels like. */
export function EaseThumb({ value, span = 0.8, size = 34 }: { value: Ease | undefined; span?: number; size?: number }) {
  const S = size, pad = S * 0.24, d = Array.from({ length: 41 }, (_, i) => `${i ? 'L' : 'M'}${(3 + (i / 40) * (S - 6)).toFixed(1)} ${(S - pad - play(value ?? 'inOutCubic', i / 40, span) * (S - pad * 2)).toFixed(1)}`).join('');
  return <svg className="ease-thumb" width={S} height={S} viewBox={`0 0 ${S} ${S}`} aria-hidden><path d={d} /></svg>;
}

/** Every built-in easing and spring by its shape, plus the exact curve to bend by hand. */
export function EaseMenu({ value, span, disabled, show, save, set }: { value: Ease | undefined; span: number; disabled: string | null; show(e: Ease): void; save(): void; set(e: Ease): void }) {
  const anchor = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), now = easeLabel(value);
  const all: { label: string; ease: Ease }[] = [...EaseName.options.map((n) => ({ label: EASE_LABELS[n], ease: n as Ease })), ...SPRINGS.map((s) => ({ label: s.label, ease: { spring: s.spring } }))];
  return (
    <>
      <Button ref={anchor} size="sm" className="ease-button" aria-haspopup="dialog" aria-expanded={open} disabled={!!disabled} title={disabled ?? 'How the movement leaves this keyframe'} onClick={() => setOpen((o) => !o)}><EaseThumb value={value} span={span} size={20} />{now}<ChevronDown size={12} aria-hidden /></Button>
      {open && <Popover anchor={anchor} label="Easing" onClose={() => setOpen(false)}>
        <div className="ease-menu">
          <div className="ease-grid" role="radiogroup" aria-label="Easing">{all.map((x) => <button key={x.label} type="button" role="radio" aria-checked={now === x.label} className={cx(now === x.label && 'on')} onClick={() => set(x.ease)}><EaseThumb value={x.ease} /><span>{x.label}</span></button>)}</div>
          <Easing value={value} span={span} show={show} save={save} set={set} blocked={null} />
        </div>
      </Popover>}
    </>
  );
}
