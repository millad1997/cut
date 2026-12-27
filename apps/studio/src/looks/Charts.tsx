/**
 * Small charts for measured looks. One rule: every mark is something that was measured, one mark per shot, cut or caption
 * wherever there is room. Your own setting is a dashed line, so it can never be mistaken for a measurement.
 */
import type { Spread } from '@cut/reference/types.ts';
import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '../ui/index.tsx';

export interface Row { label: string; spread: Spread }
interface PlotProps { rows: Row[]; from: number; to: number; format(v: number): string; /** What one mark is: “shot”, “caption”. */ one: string; many?: string; target?: number | null; what: string; ends?: [string, string]; /** Fewer columns where there is less room. */ bins?: number }
const share = (v: number, from: number, to: number) => Math.min(1, Math.max(0, (v - from) / (to - from || 1)));

/** One dot per value, stacked where values are close; columns when there are too many dots to count. */
export function DotPlot({ rows, from, to, format, one, many = `${one}s`, target, what, ends, bins: BINS = 40 }: PlotProps) {
  const binned = rows.map((r) => { const b = Array<number>(BINS).fill(0); for (const v of r.spread.values) b[Math.min(BINS - 1, Math.floor(share(v, from, to) * BINS))]++; return b; }), scaled = rows.map((r, i) => { const k = r.spread.n / Math.max(1, r.spread.values.length); return binned[i].map((n) => Math.round(n * k)); }), top = Math.max(1, ...scaled.flat()), dots = top <= 7;
  const [at, setAt] = useState<{ row: number; bin: number } | null>(null), edge = (b: number) => from + ((to - from) * b) / BINS;
  const move = (e: KeyboardEvent, row: number) => { const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!step) return; e.preventDefault(); const full = scaled[row].map((n, b) => (n ? b : -1)).filter((b) => b >= 0), now = at?.row === row ? full.indexOf(at.bin) : step > 0 ? -1 : full.length; setAt({ row, bin: full[Math.min(full.length - 1, Math.max(0, now + step))] }); };
  return (
    <figure className="plot" aria-label={what}>
      <figcaption className="plot-title">{what}</figcaption>
      {rows.map((r, row) => (
        <div key={row} className="plot-row">
          {rows.length > 1 && <span className="plot-name">{r.label}</span>}
          <div className={cx('plot-area', !dots && 'columns')} style={{ '--top': Math.max(dots ? 3 : 1, top) } as CSSProperties} role="img" tabIndex={0} aria-label={`${r.label}: ${r.spread.n} ${r.spread.n === 1 ? one : many}, middle value ${format(r.spread.median)}, half of them between ${format(r.spread.p25)} and ${format(r.spread.p75)}`}
            onPointerMove={(e) => { const q = e.currentTarget.getBoundingClientRect(), b = Math.floor(((e.clientX - q.left) / q.width) * BINS), full = scaled[row].map((n, i) => (n ? i : -1)).filter((i) => i >= 0); if (full.length) { const near = full.reduce((x, y) => (Math.abs(y - b) < Math.abs(x - b) ? y : x)); setAt(Math.abs(near - b) <= 3 ? { row, bin: near } : null); } }} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={(e) => move(e, row)}>
            {scaled[row].map((n, b) => n > 0 && (dots
              ? Array.from({ length: n }, (_, i) => <i key={`${b}.${i}`} className={cx('dot', at?.row === row && at.bin === b && 'on')} style={{ left: `${((b + 0.5) / BINS) * 100}%`, bottom: `${i * 9}px` }} />)
              : <i key={b} className={cx('column', at?.row === row && at.bin === b && 'on')} style={{ left: `${(b / BINS) * 100}%`, width: `calc(${100 / BINS}% - 2px)`, height: `${(n / top) * 100}%` }} />))}
            {at?.row === row && <span className="plot-tip" style={{ left: `${((at.bin + 0.5) / BINS) * 100}%` }} data-side={at.bin > BINS * 0.7 ? 'left' : at.bin < BINS * 0.3 ? 'right' : undefined}><b>{scaled[row][at.bin]} {scaled[row][at.bin] === 1 ? one : many}</b> {format(edge(at.bin))} to {format(edge(at.bin + 1))}</span>}
          </div>
          <Middle spread={r.spread} from={from} to={to} format={format} />
        </div>
      ))}
      {target !== undefined && target !== null && <Setting v={target} from={from} to={to} named={rows.length > 1} narrow={BINS < 40}>{format(target)}</Setting>}
      <div className={cx('plot-axis', rows.length > 1 && 'named')}><span>{ends?.[0] ?? format(from)}</span><span>{ends?.[1] ?? format(to)}</span></div>
    </figure>
  );
}
/** The middle half as a bar and the middle value as a tick. */
function Middle({ spread: s, from, to, format }: { spread: Spread; from: number; to: number; format(v: number): string }) {
  const a = share(s.p25, from, to), b = share(s.p75, from, to);
  return <div className="plot-middle" title={`Middle ${format(s.median)}. Half are between ${format(s.p25)} and ${format(s.p75)}. With this many values the true middle lies between ${format(s.lo)} and ${format(s.hi)}.`}><i style={{ left: `${a * 100}%`, width: `${Math.max(0.6, (b - a) * 100)}%` }} /><b style={{ left: `${share(s.median, from, to) * 100}%` }} /></div>;
}
function Setting({ v, from, to, children, named, narrow }: { v: number; from: number; to: number; children: ReactNode; named?: boolean; narrow?: boolean }) {
  const x = share(v, from, to);
  return <div className={cx('plot-setting', named && 'named')} aria-hidden><div><i style={{ left: `${x * 100}%` }}><span data-side={x > (narrow ? 0.45 : 0.72) ? 'left' : undefined}>Your setting {children}</span></i></div></div>;
}

export interface Part { label: string; value: number; text: string }
/** Parts of one whole on a common baseline. A part of nothing is listed, so its absence can be read too. */
export function Meters({ parts, what }: { parts: Part[]; what: string }) {
  return <ul className="meters" aria-label={what}>{parts.map((p) => <li key={p.label} className={cx(p.value < 0.005 && 'nil')}><span>{p.label}</span><span className="meter" aria-hidden><i style={{ width: `${Math.min(1, Math.max(0, p.value)) * 100}%` }} /></span><span className="mono">{p.text}</span></li>)}</ul>;
}
/** Swatches in proportion. The colours are the data. */
export function Palette({ colours, name }: { colours: { hex: string; share: number }[]; name: string }) {
  const total = colours.reduce((n, c) => n + c.share, 0) || 1;
  return <div className="palette" role="img" aria-label={`${name}, main colours: ${colours.map((c) => `${c.hex} ${Math.round(c.share * 100)}%`).join(', ')}`}>{colours.map((c) => <i key={c.hex} style={{ background: c.hex, flexGrow: c.share / total }} title={`${name}: ${c.hex}, ${Math.round(c.share * 100)}% of the picture`} />)}</div>;
}

/** The same area for every shape, so a wide reference does not look more important than a tall one. */
const frameOf = (aspect: number): CSSProperties => ({ aspectRatio: aspect, width: Math.round(Math.min(136, 96 * Math.sqrt(aspect))) });
/** A little frame in the shape of the reference, with a line at the height of every caption. */
export function PlaceMap({ aspect, lines, target, what }: { aspect: number; lines: Spread; target: number | null; what: string }) {
  return <div className="place" style={frameOf(aspect)} role="img" aria-label={what}>{lines.values.map((v, i) => <i key={i} style={{ top: `${v * 100}%` }} />)}{target !== null && <b style={{ top: `${target * 100}%` }} title={`Your setting, ${Math.round(target * 100)}% down`} />}</div>;
}
/** Faces as outlines at the size and place they were found: the smaller, the usual and the larger ones. */
export function FaceMap({ aspect, size, x, y, target, what }: { aspect: number; size: Spread; x: Spread; y: Spread; target: { size: number; headroom: number } | null; what: string }) {
  const box = (h: number, cx_: number, cy: number): CSSProperties => ({ height: `${h * 100}%`, width: `${((h * 0.8) / aspect) * 100}%`, left: `${cx_ * 100}%`, top: `${cy * 100}%` });
  return <div className="place faces" style={frameOf(aspect)} role="img" aria-label={what}>{[size.p10, size.median, size.p90].map((h, i) => <i key={i} className={cx(i === 1 && 'usual')} style={box(h, x.median, y.median)} />)}{target && <b style={box(target.size, x.median, target.headroom + target.size * 0.85)} title="Your setting" />}</div>;
}
