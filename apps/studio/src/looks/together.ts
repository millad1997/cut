/** Plays two videos of the same length as one: same start, same moment, one sound at a time. */
import { useEffect, useRef, useState } from 'react';

export interface Together { bind(side: 0 | 1): (el: HTMLVideoElement | null) => void; playing: boolean; now: number; toggle(): void; seek(t: number): void }
export function useTogether(key: string, seconds: number): Together {
  const players = useRef<(HTMLVideoElement | null)[]>([null, null]), [playing, setPlaying] = useState(false), [now, setNow] = useState(0);
  const ready = () => players.current.filter((v): v is HTMLVideoElement => !!v && v.readyState > 0);
  useEffect(() => { setPlaying(false); setNow(0); }, [key]);
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function tick() {
      const v = ready();
      if (v.length && !v.some((x) => x.seeking)) {
        // Whichever is ahead slows down. A seek would cost the decoder more than it gains.
        const slowest = Math.min(...v.map((x) => x.currentTime));
        for (const x of v) { const ahead = x.currentTime - slowest, rate = ahead < 0.02 ? 1 : ahead > 0.3 ? 0.1 : Math.max(0.25, 1 - ahead * 4); if (Math.abs(x.playbackRate - rate) > 0.02) x.playbackRate = rate; }
        if (v.every((x) => x.ended || x.currentTime >= seconds - 0.05)) for (const x of v) { x.currentTime = 0; x.playbackRate = 1; void x.play().catch(() => {}); }
        setNow(slowest);
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, seconds]);
  const seek = (t: number) => { for (const v of ready()) v.currentTime = t; setNow(t); };
  return {
    playing, now, seek, bind: (side) => (el) => { players.current[side] = el; },
    toggle: () => { const v = ready(); for (const x of v) if (playing) x.pause(); else { x.playbackRate = 1; if (Math.abs(x.currentTime - now) > 0.05) x.currentTime = now; void x.play().catch(() => {}); } setPlaying(!playing && v.length > 0); },
  };
}
