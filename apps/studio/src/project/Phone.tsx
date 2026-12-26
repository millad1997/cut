import { isPlatform, type Destination } from '@cut/core';
import { Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useImperativeHandle, useRef, useState, type ReactNode, type Ref } from 'react';
import { clock } from '../lib/format.ts';
import { useConnection } from '../state/events.ts';
import { usePlayback } from '../state/playback.ts';
import { cx, IconButton } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { Guides } from './Guides.tsx';

export interface PhoneHandle { play(): void; pause(): void; seek(sec: number): void }
export interface Mark { sec: number; label: string }

/** One vertical video at the size of a phone, with its own transport. */
export function Phone({ id, src, poster, label, destination, aspect, seconds, marks = [], loop, children, ref }: { loop?: boolean;
  id: string; src?: string; poster?: string; label: string; destination: Destination; aspect: number; /** Expected length, shown until the file has loaded. */ seconds: number; marks?: Mark[]; children?: ReactNode; ref?: Ref<PhoneHandle>;
}) {
  const video = useRef<HTMLVideoElement>(null), transport = useRef<HTMLDivElement>(null);
  const [playing, setPlaying] = useState(false), [now, setNow] = useState(0), [measured, setLength] = useState(0), [failed, setFailed] = useState(false);
  const { sounding, setSounding, guides } = usePlayback();
  const loud = sounding === id, length = measured || seconds;
  const seek = (t: number) => { const v = video.current; if (v) { v.currentTime = t; setNow(t); } };
  useImperativeHandle(ref, () => ({ play: () => void video.current?.play().catch(() => {}), pause: () => video.current?.pause(), seek }));
  const epoch = useConnection((s) => s.epoch);
  useEffect(() => { setFailed(false); setPlaying(false); setNow(0); }, [src, epoch]);
  // timeupdate fires four times a second, too coarse for a scrubber.
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function tick() { const t = video.current?.currentTime ?? 0; setNow(t); raf = requestAnimationFrame(tick); });
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) void v.play().catch(() => {}); else v.pause(); }; // a file that cannot play reports it through onError

  return (
    <div className="phone">
      <div className={cx('phone-screen', aspect > 1 && 'wide')} style={{ aspectRatio: aspect }}>
        {src && !failed ? (
          <video key={epoch} ref={video} src={src} poster={poster} muted={!loud} loop={loop} playsInline preload="metadata" aria-label={label} tabIndex={-1} onClick={toggle}
            onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} onLoadedMetadata={(e) => setLength(e.currentTarget.duration)} onError={() => setFailed(true)} />
        ) : poster ? <Picture src={poster} alt={`First frame of ${label}`} /> : null}
        {guides && isPlatform(destination) && aspect < 1 && <Guides platform={destination} />}
        {src && !failed && !playing && <button type="button" className="phone-play" aria-label={`Play ${label}`} onClick={() => { toggle(); transport.current?.querySelector('button')?.focus({ preventScroll: true }); /* this button goes away while it plays */ }}><Play size={22} fill="currentColor" /></button>}
        {failed && <p className="phone-message">This file could not be played. It may have been moved or deleted.</p>}
        {children}
      </div>
      {src && (
        <div ref={transport} className="transport" role="group" aria-label={label}>
          <IconButton size="sm" label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}</IconButton>
          <span className="scrub">
            <input type="range" min={0} max={length || 1} step={1 / 30} value={Math.min(now, length || 1)} aria-label={`Position in ${label}`} aria-valuetext={clock(now)} onChange={(e) => seek(Number(e.target.value))} style={{ '--at': `${length ? (now / length) * 100 : 0}%` } as React.CSSProperties} />
            {length > 0 && marks.map((m) => <i key={m.label} style={{ left: `${(m.sec / length) * 100}%` }} title={`${m.label} at ${clock(m.sec)}`} />)}
          </span>
          <span className="mono transport-time">{clock(now)}<span className="quiet">/{clock(length)}</span></span>
          <IconButton size="sm" label={loud ? 'Sound off' : 'Sound on'} onClick={() => setSounding(loud ? null : id)}>{loud ? <Volume2 size={14} /> : <VolumeX size={14} />}</IconButton>
          <IconButton size="sm" label="Full screen" onClick={() => void video.current?.requestFullscreen?.()}><Maximize size={13} /></IconButton>
        </div>
      )}
    </div>
  );
}
