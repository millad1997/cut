import { framesToSec, isPlatform, type Project } from '@cut/core';
import { Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api, url } from '../api.ts';
import { clockTenths } from '../lib/format.ts';
import { contentHash } from '../lib/content-hash.ts';
import { useJobs, useProjectJobs, isActive } from '../state/jobs.ts';
import { usePlayback } from '../state/playback.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx, Dialog, IconButton, ProgressBar } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { savedQuality } from './quality.tsx';
import type { Result } from './model.ts';
import { useOpening } from './Openings.tsx';
import { Guides } from './Guides.tsx';

/**
 * Keeps players on the same moment by slowing down whichever is ahead. Seeking would be simpler, but every seek costs a
 * decoder far more than a frame, so on a busy computer it drives the players further apart.
 */
function keepInStep(players: HTMLVideoElement[]): number {
  const slowest = Math.min(...players.map((v) => v.currentTime));
  for (const v of players) {
    const ahead = v.currentTime - slowest;
    const rate = ahead < 0.02 ? 1 : ahead > 0.3 ? 0.1 : Math.max(0.25, 1 - ahead * 4);
    if (Math.abs(v.playbackRate - rate) > 0.02) v.playbackRate = rate;
  }
  return slowest;
}

/** Every opening at phone size, played from one clock so the same moment is on screen in each. */
export function CompareOpenings({ project, r, onClose }: { project: Project; r: Result; onClose(): void }) {
  const o = r.sequence.openings!, { cut, sequence } = r;
  const handoff = framesToSec(o.handoff, sequence.fps);
  const videos = useRef<Record<string, HTMLVideoElement | null>>({});
  const [playing, setPlaying] = useState(false), [now, setNow] = useState(0), [sound, setSound] = useState<string | null>(null), [busy, setBusy] = useState('');
  const guides = usePlayback((s) => s.guides);
  const job = useProjectJobs(project.id).find((j) => j.kind === 'opening' && j.input.cutId === cut.id && isActive(j));
  const missing = o.variants.filter((v) => !r.openings[v.id]);
  const all = () => Object.values(videos.current).filter((v): v is HTMLVideoElement => !!v && v.readyState > 0);

  useEffect(() => { usePlayback.getState().setSounding(null); }, []);
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function tick() {
      const players = all();
      if (players.length && !players.some((v) => v.seeking)) {
        const t = keepInStep(players);
        // Only the openings differ, so playback loops shortly after the handoff.
        if (t >= handoff + 1.5 || players.every((v) => v.ended)) for (const v of players) { v.currentTime = 0; v.playbackRate = 1; void v.play().catch(() => {}); }
        setNow(t);
      }
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing, handoff]);
  const toggle = () => { for (const v of all()) if (playing) v.pause(); else void v.play().catch(() => {}); setPlaying(!playing); };
  const seek = (t: number) => { for (const v of all()) v.currentTime = t; setNow(t); };
  const render = async () => { try { useJobs.getState().put(await api.renderOpenings(project.id, cut.id, savedQuality(), missing.map((v) => v.id))); } catch (e) { toastError(e, 'The openings were not started.'); } };
  const use = async (id: string) => { setBusy(id); try { await useOpening(project.id, cut.id, id); } catch (e) { toastError(e, 'The opening was not switched.'); } finally { setBusy(''); } };
  const span = handoff + 1.5;

  return (
    <Dialog title="Compare openings" width={Math.min(1240, 340 * o.variants.length + 60)} onClose={onClose}>
      <p className="compare-intro">Everything after <span className="mono">{clockTenths(handoff)}</span> is identical, so the only difference is how the cut starts.</p>
      <ul className="compare" style={{ '--n': o.variants.length } as React.CSSProperties}>
        {o.variants.map((v, i) => {
          const file = r.openings[v.id], on = o.active === v.id;
          return (
            <li key={v.id} className={cx(on && 'on')}>
              <div className="phone-screen" style={{ aspectRatio: sequence.width / sequence.height, '--ar': sequence.width / sequence.height } as React.CSSProperties}>
                {file ? <video ref={(el) => { videos.current[v.id] = el; }} src={url.file(project.id, file.file)} muted={sound !== v.id} playsInline preload="auto" aria-label={`Opening ${'ABCDEF'[i]}, ${v.label}`} onClick={toggle} />
                  : <Picture src={url.still(project.id, v.sequenceId, Math.min(o.handoff - 1, Math.round((now * sequence.fps.num) / sequence.fps.den)), 540, contentHash(project, v.sequenceId))} alt={`Opening ${'ABCDEF'[i]}, still frame`} />}
                {guides && isPlatform(cut.destination) && <Guides platform={cut.destination} />}
                {!file && <span className="phone-tag">Still frame, not rendered yet</span>}
              </div>
              <div className="compare-text">
                <h3><b className="mono">{'ABCDEF'[i]}</b> {v.label}</h3>
                <p>{v.hypothesis}</p>
                <div>
                  <Button size="sm" tone={on ? undefined : 'light'} disabled={on} busy={busy === v.id} onClick={() => void use(v.id)}>{on ? 'In use' : 'Use this one'}</Button>
                  {file && <IconButton size="sm" label={sound === v.id ? 'Sound off' : `Hear opening ${'ABCDEF'[i]}`} onClick={() => setSound(sound === v.id ? null : v.id)}>{sound === v.id ? <Volume2 size={14} /> : <VolumeX size={14} />}</IconButton>}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="compare-bar">
        <IconButton tone="light" label={playing ? 'Pause' : 'Play all together'} disabled={missing.length === o.variants.length} onClick={toggle}>{playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}</IconButton>
        <span className="scrub"><input type="range" min={0} max={span} step={1 / 30} value={Math.min(now, span)} aria-label="Position in all openings" aria-valuetext={clockTenths(now)} onChange={(e) => seek(Number(e.target.value))} style={{ '--at': `${(Math.min(now, span) / span) * 100}%` } as React.CSSProperties} /><i style={{ left: `${(handoff / span) * 100}%` }} title={`Same from ${clockTenths(handoff)}`} /></span>
        <span className="mono">{clockTenths(now)}</span>
        {job ? <span className="compare-job">Making the openings<ProgressBar value={job.progress} label="Making the openings" /></span>
          : missing.length > 0 && <Button onClick={() => void render()}>{missing.length === o.variants.length ? 'Make all openings playable' : `Make the other ${missing.length === 1 ? 'one' : missing.length} playable`}</Button>}
      </div>
    </Dialog>
  );
}
