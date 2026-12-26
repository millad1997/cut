/** Drawings of what each studio does with its source. They are labels, not data, and are hidden from screen readers. */

const W = 760, H = 92;

/** One page, filmed closer and closer: the whole layout, the control, the result. */
export function WebsiteStrip() {
  const frame = (i: number, zoom: number, fx: number, fy: number, on: boolean) => {
    const w = 166, h = 88, x = 6 + i * 178;
    return (
      <g key={i} transform={`translate(${x} 2)`}>
        <clipPath id={`ws${i}`}><rect width={w} height={h} rx="3" /></clipPath>
        <rect width={w} height={h} rx="3" fill="var(--well)" />
        <g clipPath={`url(#ws${i})`}>
          <g transform={`translate(${w / 2} ${h / 2}) scale(${zoom}) translate(${-fx} ${-fy})`} fill="var(--surface-4)">
            <rect x="8" y="8" width="26" height="5" /><rect x="96" y="8" width="36" height="5" fill="var(--surface-3)" />
            <rect x="8" y="22" width="60" height="8" /><rect x="8" y="34" width="46" height="4" fill="var(--surface-3)" /><rect x="8" y="41" width="50" height="4" fill="var(--surface-3)" />
            <rect x="78" y="22" width="54" height="54" fill="var(--surface-2)" />
            {[0, 1, 2, 3].map((r) => [0, 1, 2, 3].map((c) => <rect key={`${r}${c}`} x={83 + c * 11.5} y={27 + r * 11.5} width="9" height="9" fill={on && r === 2 && c === 1 ? 'var(--web)' : 'var(--surface-4)'} />))}
            <rect x="8" y="54" width="28" height="10" rx="2" />
          </g>
        </g>
      </g>
    );
  };
  return (
    <svg className="strip" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMinYMid slice" aria-hidden>
      {frame(0, 1, 70, 44, false)}{frame(1, 1.7, 92, 48, false)}{frame(2, 2.8, 103, 52, true)}{frame(3, 6, 97, 54.5, true)}
    </svg>
  );
}

/** A long recording with the kept moments marked. */
export function FootageStrip() {
  const bars = Array.from({ length: 152 }, (_, i) => {
    const speech = Math.abs(Math.sin(i * 0.71) * Math.sin(i * 0.23 + 1) + 0.35 * Math.sin(i * 1.9));
    const pause = (i > 26 && i < 32) || (i > 70 && i < 80) || (i > 118 && i < 123);
    return pause ? 3 : 6 + speech * 58;
  });
  const kept = (i: number) => (i >= 32 && i <= 58) || (i >= 96 && i <= 118);
  return (
    <svg className="strip" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMaxYMid slice" aria-hidden>
      <rect x="0" y="2" width={W} height="88" fill="var(--well)" />
      {[[32, 58], [96, 118]].map(([a, b]) => <rect key={a} x={a * 5 - 1.5} y="2" width={(b - a + 1) * 5} height="88" fill="var(--film-dim)" />)}
      {bars.map((h, i) => <rect key={i} x={i * 5} y={46 - h / 2} width="2" height={h} fill={kept(i) ? 'var(--film)' : 'var(--surface-4)'} />)}
    </svg>
  );
}
