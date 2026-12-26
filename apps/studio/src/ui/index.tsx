/** Small shared controls. Everything here is keyboard operable and styled from tokens.css. */
import { AlertTriangle, Check, CircleAlert, Info, LoaderCircle, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useUi, type Toast } from '../state/ui.ts';

export const cx = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ');

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { tone?: 'plain' | 'light' | 'web' | 'film' | 'danger'; size?: 'sm' | 'lg'; busy?: boolean; ref?: RefObject<HTMLButtonElement | null> };
export function Button({ tone, size, busy, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cx('btn', tone, tone === 'danger' && 'plain', size, className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy && <LoaderCircle size={14} className="spin" aria-hidden />}{children}
    </button>
  );
}
export function IconButton({ label, tone = 'plain', className, ...rest }: Omit<ButtonProps, 'children'> & { label: string; children: ReactNode }) {
  return <Button tone={tone} className={cx('icon', className)} aria-label={label} title={label} {...rest} />;
}

/** Radio group drawn as one strip. Arrow keys move the choice. */
export function Segmented<T extends string>({ label, value, options, onChange, size }: { label: string; value: T; options: { value: T; label: ReactNode; title?: string; disabled?: boolean }[]; onChange(v: NoInfer<T>): void; size?: 'sm' }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const usable = options.filter((o) => !o.disabled);
    const next = usable[(usable.findIndex((o) => o.value === value) + step + usable.length) % usable.length];
    if (!next) return;
    onChange(next.value);
    ref.current?.querySelectorAll<HTMLButtonElement>('button')[options.indexOf(next)]?.focus();
  };
  return (
    <div className={cx('seg', size)} role="radiogroup" aria-label={label} ref={ref} onKeyDown={onKey}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={o.value === value} tabIndex={o.value === value ? 0 : -1} title={o.title} disabled={o.disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children(id: string): ReactNode }) {
  const id = useId();
  return <div className="field"><label className="field-label" htmlFor={id}>{label}</label>{children(id)}{hint && <p className="field-hint">{hint}</p>}</div>;
}
export function Checkbox({ label, checked, onChange, disabled }: { label: ReactNode; checked: boolean; onChange(v: boolean): void; disabled?: boolean }) {
  return <label className="check"><input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /><span>{label}</span></label>;
}

/** `value` null means the amount of work is unknown, and the bar says so by moving instead of filling. */
export function ProgressBar({ value, label, color }: { value: number | null; label: string; color?: string }) {
  const known = value !== null;
  return (
    <div className={cx('bar', !known && 'unknown')} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={known ? Math.round(value * 100) : undefined} style={color ? ({ '--bar': color } as React.CSSProperties) : undefined}>
      <i style={known ? { transform: `scaleX(${Math.min(1, Math.max(0, value))})` } : undefined} />
    </div>
  );
}

/** Native modal dialog: focus stays inside and Escape closes it. `sheet` docks it to the right edge. */
export function Dialog({ title, onClose, children, foot, width, sheet, head }: { title: string; onClose(): void; children: ReactNode; foot?: ReactNode; width?: number; sheet?: boolean; head?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Closed while it is still in the page: only then does the browser put the focus back on whatever opened it.
  useLayoutEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close(); }, []);
  return createPortal(
    <dialog ref={ref} className={cx('dialog', sheet && 'sheet')} aria-labelledby={id} style={width ? ({ '--dialog-w': `${width}px` } as React.CSSProperties) : undefined}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => { if (e.target === ref.current) onClose(); }}>
      <div className="dialog-body">
        <div className="dialog-head"><h2 id={id}>{title}</h2>{head}<IconButton label="Close" onClick={onClose}><X size={16} /></IconButton></div>
        <div className="dialog-main">{children}</div>
        {foot && <div className="dialog-foot">{foot}</div>}
      </div>
    </dialog>, document.body);
}

/** Floating panel attached to a button. Rendered in the browser's top layer so it also works inside dialogs. */
export function Popover({ anchor, onClose, children, className, align = 'start', label }: { anchor: RefObject<HTMLElement | null>; onClose(): void; children: ReactNode; className?: string; align?: 'start' | 'end'; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [host] = useState(() => anchor.current?.closest('dialog') ?? document.body);
  const place = useCallback(() => {
    const a = anchor.current?.getBoundingClientRect(), el = ref.current;
    if (!a || !el) return;
    const { offsetWidth: w, offsetHeight: h } = el, gap = 6;
    const x = align === 'end' ? a.right - w : a.left;
    const below = a.bottom + gap + h <= innerHeight - 8 || a.top - gap - h < 8;
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - w - 8))}px`;
    el.style.top = `${Math.max(8, below ? Math.min(a.bottom + gap, innerHeight - h - 8) : a.top - gap - h)}px`;
  }, [anchor, align]);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showPopover();
    place();
    (el.querySelector<HTMLElement>('[autofocus], input, select, textarea, button, a') ?? el).focus({ preventScroll: true });
    const size = new ResizeObserver(place);
    size.observe(el);
    return () => size.disconnect();
  }, [place]);
  useEffect(() => {
    const down = (e: PointerEvent) => { const t = e.target as Node; if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose(); };
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); anchor.current?.focus(); } };
    addEventListener('pointerdown', down, true); addEventListener('keydown', key, true); addEventListener('resize', place); addEventListener('scroll', place, true);
    return () => { removeEventListener('pointerdown', down, true); removeEventListener('keydown', key, true); removeEventListener('resize', place); removeEventListener('scroll', place, true); };
  }, [anchor, onClose, place]);
  return createPortal(<div ref={ref} popover="manual" className={cx('pop', className)} role="dialog" aria-label={label} tabIndex={-1}>{children}</div>, host);
}

export interface MenuItem { label: string; icon?: ReactNode; run?(): void; href?: string; download?: string; note?: string; danger?: boolean; disabled?: boolean; rule?: boolean }
/** Button that opens a list of actions. Up and Down move, Escape closes. */
export function Menu({ label, items, trigger, className, size, tone = 'plain', align = 'end' }: { label: string; items: MenuItem[]; trigger: ReactNode; className?: string; size?: 'sm'; tone?: ButtonProps['tone']; align?: 'start' | 'end' }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>('a, button:not(:disabled)')];
    all[(all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus();
  };
  return (
    <>
      <Button ref={anchor} tone={tone} size={size} className={className} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>{trigger}</Button>
      {open && (
        <Popover anchor={anchor} onClose={close} align={align} label={label}>
          <div className="menu" role="menu" onKeyDown={onKey} onClick={(e) => e.stopPropagation()}>
            {items.map((m, i) => (
              <div key={i} role="none">
                {m.rule && <hr />}
                {m.href
                  ? <a role="menuitem" href={m.href} download={m.download ?? ''} onClick={close}>{m.icon}{m.label}{m.note && <small className="mono">{m.note}</small>}</a>
                  : <button type="button" role="menuitem" className={cx(m.danger && 'danger')} disabled={m.disabled} onClick={() => { close(); anchor.current?.focus(); m.run?.(); }}>{m.icon}{m.label}{m.note && <small className="mono">{m.note}</small>}</button>}
              </div>
            ))}
          </div>
        </Popover>
      )}
    </>
  );
}

export function Note({ tone, children, action }: { tone?: 'warn' | 'error'; children: ReactNode; action?: ReactNode }) {
  const Icon = tone === 'error' ? CircleAlert : tone === 'warn' ? AlertTriangle : Info;
  return <div className={cx('note', tone)} role={tone === 'error' ? 'alert' : undefined}><Icon size={15} aria-hidden /><div style={{ flex: 1, minWidth: 0 }}>{children}</div>{action}</div>;
}

function ToastRow({ t }: { t: Toast }) {
  const dismiss = useUi((s) => s.dismiss);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!t.ms || held) return;
    const timer = setTimeout(() => dismiss(t.id), t.ms);
    return () => clearTimeout(timer);
  }, [t, held, dismiss]);
  const Icon = t.tone === 'error' ? CircleAlert : t.tone === 'warn' ? AlertTriangle : t.tone === 'ok' ? Check : null;
  return (
    <div className={cx('toast', t.tone)} role={t.tone === 'error' ? 'alert' : 'status'} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      {Icon && <Icon size={15} aria-hidden />}
      <div className="toast-text"><p>{t.message}</p>{t.detail && <small>{t.detail}</small>}</div>
      {t.action && <button type="button" onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}
      <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)}><X size={14} /></button>
    </div>
  );
}
export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const ref = useRef<HTMLDivElement>(null), [host, setHost] = useState<HTMLElement>(document.body);
  // While a dialog is open the browser lets nothing outside it be clicked, so notices move into it. Otherwise “Undo” would be dead.
  useLayoutEffect(() => {
    const pick = () => setHost([...document.querySelectorAll<HTMLElement>('body > dialog[open]')].at(-1) ?? document.body), watch = new MutationObserver(pick);
    const opened = new MutationObserver(pick);
    pick(); watch.observe(document.body, { childList: true }); opened.observe(document.body, { subtree: true, attributeFilter: ['open'] });
    return () => { watch.disconnect(); opened.disconnect(); };
  }, []);
  // Re-entering the top layer keeps notices above a dialog that opened after them.
  useLayoutEffect(() => { const el = ref.current!; if (el.matches(':popover-open')) el.hidePopover(); if (toasts.length && el.isConnected) el.showPopover(); }, [toasts, host]);
  return createPortal(<div ref={ref} popover="manual" className="toasts" aria-live="polite">{toasts.map((t) => <ToastRow key={t.id} t={t} />)}</div>, host);
}
