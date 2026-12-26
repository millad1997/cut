/** The CUT mark: two clips meeting at a slanted edit, one step apart. */
export function Mark({ size = 24 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden><path fill="var(--web)" d="M4 4h16.5L12 24H4z" /><path fill="var(--film)" d="M20 8h8v20H11.5z" /></svg>;
}
