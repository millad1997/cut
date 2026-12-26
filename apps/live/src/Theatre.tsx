/** The room: film, live window, and the bar below, which belongs to whoever is in charge right now. */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Message } from './App.tsx';
import { Controls } from './Controls.tsx';
import { GuidedLayer } from './GuidedLayer.tsx';
import { Mark, PlayIcon, ReplayIcon } from './icons.tsx';
import { LiveBar } from './LiveBar.tsx';
import type { Player } from './player.ts';

const IDLE_MS = 2600;

export function Theatre({ player, onReload }: { player: Player; onReload(): void }) {
  const s = useSyncExternalStore(player.subscribe, player.snapshot), m = player.manifest;
  const room = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), win = useRef<HTMLDivElement>(null);
  const idle = useIdle(s.phase === 'playing');
  const cue = useCue(video, s.captions);
  useEffect(() => player.attach(stage.current!, video.current!, win.current!), [player]);
  useKeys(player, room);

  const handing = s.checkpoint !== null, busy = handing && s.phase !== 'matching';
  // The demo had the keyboard. When it is gone, the film gets it back.
  const wasBusy = useRef(false);
  useEffect(() => { if (wasBusy.current && !busy) room.current?.querySelector<HTMLElement>('.controls .play')?.focus({ preventScroll: true }); wasBusy.current = busy; }, [busy]);

  if (s.failed) return <Message title="This film cannot be shown" text={s.failed} action={<button type="button" className="btn light" onClick={onReload}><ReplayIcon />Try again</button>} />;
  const turns = m.checkpoints.length, seconds = Math.round(m.video.frames / player.fps);
  return (
    <div className="room" ref={room} data-phase={s.phase} data-mode={s.mode ?? undefined} data-idle={idle || undefined} data-wide={m.video.width > m.video.height || undefined}>
      <header className="title"><Mark size={18} /><h1>{m.title}</h1></header>
      <div className="stage" ref={stage}>
        <video ref={video} src={`./${m.video.src}`} poster={`./${m.video.poster}`} playsInline preload="auto" tabIndex={-1} aria-label={m.title} onClick={() => player.toggle()}>
          {m.captions.map((c, i) => <track key={c.lang} kind="captions" srcLang={c.lang} label={c.label} src={`./${c.src}`} default={i === 0} />)}
        </video>
        {cue && !handing && <p className="cue"><span>{cue}</span></p>}
        <div className="gate"><div className="window" ref={win} style={{ opacity: 0 }} inert={!['aligned', 'opening', 'live'].includes(s.phase) || s.restarting} data-open={s.phase === 'live' || undefined} /></div>
        {s.mode === 'guided' && s.phase === 'live' && s.checkpoint?.guided && <GuidedLayer player={player} state={s} guided={s.checkpoint.guided} win={win} />}
        {s.phase === 'start' && (
          <button type="button" className="begin" onClick={() => void player.play()}>
            <span className="plate">
              <span className="plate-play"><PlayIcon size={24} /><span className="sr-only">Play</span></span>
              <span className="plate-text"><b>{m.title}</b><span>{seconds} seconds{turns > 0 && `. You take over ${turns === 1 ? 'once' : `${turns} times`}.`}</span></span>
            </span>
          </button>
        )}
        {s.waiting && s.phase === 'playing' && <span className="pass floating" role="status" aria-label="Loading"><i /></span>}
        {s.message && <p className="toast" role="status">{s.message}</p>}
      </div>
      {handing ? <LiveBar player={player} state={s} /> : <Controls player={player} state={s} room={room} />}
      <p className="sr-only" aria-live="polite">{announce(s.phase, s.mode, s.checkpoint?.instructions)}</p>
    </div>
  );
}

function announce(phase: string, mode: string | null, what: string | undefined): string {
  if (phase === 'matching') return 'The film has paused. The product is opening at this moment.';
  if (phase === 'live') return mode === 'guided' ? `Guided recording, not the live product. ${what ?? ''}` : `You are in control of the live product. ${what ?? ''}`;
  return phase === 'returning' ? 'Back to the film.' : '';
}

/** True after a while without touching anything, while the film plays. */
function useIdle(watching: boolean): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!watching) { setIdle(false); return; }
    let t: ReturnType<typeof setTimeout>;
    const wake = () => { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(!document.querySelector('.controls :focus-visible, .controls [data-menu]')), IDLE_MS); };
    wake();
    const types = ['pointermove', 'pointerdown', 'keydown'] as const;
    for (const x of types) addEventListener(x, wake);
    return () => { clearTimeout(t); for (const x of types) removeEventListener(x, wake); };
  }, [watching]);
  return idle;
}

/** The subtitle on screen now. The browser keeps the time; the player draws the words. */
function useCue(video: React.RefObject<HTMLVideoElement | null>, on: boolean): string {
  const [text, setText] = useState('');
  useEffect(() => {
    const track = video.current?.textTracks[0];
    if (!track) return;
    track.mode = 'hidden';
    // The file breaks lines for the film's own type; here the line breaks itself, except where the speaker changes.
    const read = () => setText([...(track.activeCues ?? [])].map((c) => (c as VTTCue).text.replace(/<[^>]*>/g, '').replace(/\n(?![-\u2013\u2014])/g, ' ')).join('\n'));
    track.addEventListener('cuechange', read);
    return () => track.removeEventListener('cuechange', read);
  }, [video]);
  return on ? text : '';
}

export function fullScreen(room: HTMLElement | null): void {
  if (document.fullscreenElement) { void document.exitFullscreen(); return; }
  if (room?.requestFullscreen) { void room.requestFullscreen().catch(() => {}); return; }
  // iPhones only let the film itself fill the screen, without checkpoints.
  (room?.querySelector('video') as unknown as { webkitEnterFullscreen?(): void } | null)?.webkitEnterFullscreen?.();
}

function useKeys(player: Player, room: React.RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const s = player.state, on = e.target as HTMLElement, m = player.manifest;
      if (e.key === 'Escape') { if (s.checkpoint) { e.preventDefault(); void player.resume(); } return; }
      if (s.checkpoint) return;
      const button = on.closest?.('button,a,[role=slider],[role=menu]');
      const by = (sec: number) => player.seek(s.frame + sec * player.fps);
      switch (e.key) {
        case ' ': if (button && !button.matches('[role=slider]')) return; player.toggle(); break;
        case 'k': player.toggle(); break;
        case 'ArrowLeft': if (on.closest?.('[role=slider]')) return; by(-2); break;
        case 'ArrowRight': if (on.closest?.('[role=slider]')) return; by(2); break;
        case ',': player.pause(); player.seek(s.frame - 1); break;
        case '.': player.pause(); player.seek(s.frame + 1); break;
        case 'm': player.setMuted(!s.muted); break;
        case 'c': if (m.captions.length) player.setCaptions(!s.captions); break;
        case 'f': fullScreen(room.current); break;
        case 'l': { const c = m.checkpoints.find((x) => x.frame >= s.frame) ?? m.checkpoints[0]; if (c) void player.enter(c.id); break; }
        default: return;
      }
      e.preventDefault();
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, [player, room]);
}
