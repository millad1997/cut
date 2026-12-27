/** The few pictograms the player needs, on a 16 px grid. */
import type { ReactNode } from 'react';

const Icon = ({ children, size = 16, fill = false }: { children: ReactNode; size?: number; fill?: boolean }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
);
type P = { size?: number };
export const PlayIcon = (p: P) => <Icon {...p} fill><path d="M4 2.2v11.6c0 .5.5.8 1 .5l9-5.8a.6.6 0 0 0 0-1L5 1.7c-.5-.3-1 0-1 .5Z" /></Icon>;
export const PauseIcon = (p: P) => <Icon {...p} fill><rect x="3" y="2" width="3.6" height="12" rx=".8" /><rect x="9.4" y="2" width="3.6" height="12" rx=".8" /></Icon>;
export const ReplayIcon = (p: P) => <Icon {...p}><path d="M3 8a5.2 5.2 0 1 0 1.7-3.9L3 5.8" /><path d="M3 2.6v3.2h3.2" /></Icon>;
export const SoundIcon = (p: P) => <Icon {...p}><path d="M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2Z" fill="currentColor" stroke="none" /><path d="M10.4 6a3 3 0 0 1 0 4M12.3 4.2a5.6 5.6 0 0 1 0 7.6" /></Icon>;
export const MutedIcon = (p: P) => <Icon {...p}><path d="M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2Z" fill="currentColor" stroke="none" /><path d="m10.6 6.4 3.2 3.2M13.8 6.4l-3.2 3.2" /></Icon>;
export const CaptionsIcon = (p: P) => <Icon {...p}><rect x="1.8" y="3" width="12.4" height="10" rx="1.6" /><path d="M4.4 10h3.4M10 10h1.6M4.4 7.4H6M8.2 7.4h3.4" /></Icon>;
export const FullIcon = (p: P) => <Icon {...p}><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" /></Icon>;
export const ListIcon = (p: P) => <Icon {...p}><path d="M6 4h7.5M6 8h7.5M6 12h7.5" /><path d="M2.6 4h.1M2.6 8h.1M2.6 12h.1" strokeWidth="2" /></Icon>;
export const InfoIcon = (p: P) => <Icon {...p}><circle cx="8" cy="8" r="6" /><path d="M8 7.4v3.4M8 5.1v.1" /></Icon>;
/** Two clips meeting at a slanted edit. The same mark as the studio. */
export const Mark = ({ size = 20 }: P) => <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden><path fill="var(--web)" d="M4 4h16.5L12 24H4z" /><path fill="var(--film)" d="M20 8h8v20H11.5z" /></svg>;
