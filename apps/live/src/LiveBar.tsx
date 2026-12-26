/** The bar while the viewer is in charge: what this is, what to try, and the way back. */
import { useEffect, useRef, useState } from 'react';
import { GUIDED_LABEL } from '@cut/livekit/manifest.ts';
import { InfoIcon, PlayIcon, ReplayIcon } from './icons.tsx';
import type { Player, State } from './player.ts';

export function LiveBar({ player, state: s }: { player: Player; state: State }) {
  const c = s.checkpoint!, guided = s.mode === 'guided', opening = s.phase === 'matching', steps = c.guided?.steps ?? [];
  const link = s.session?.checkpoints[c.id], live = link && 'link' in link ? link.link : null;
  if (opening) return (
    <div className="livebar" role="status">
      <span className="chip" data-kind="opening"><i />Opening</span>
      <p className="say"><span>{live ? `Bringing ${live.host} to this moment` : 'Opening the recording of this moment'}{s.steps && s.steps.total > 1 && <span className="quiet">, step {Math.min(s.steps.done + 1, s.steps.total)} of {s.steps.total}</span>}</span></p>
      <button type="button" className="btn plain" onClick={() => void player.resume()}>Skip</button>
    </div>
  );
  const next = s.guidedStep !== null ? steps[s.guidedStep] : null, done = guided && s.guidedStep !== null && s.guidedStep >= steps.length;
  const say = s.phase === 'returning' ? 'Back to the film' : guided
    ? s.missed > 0 && next ? 'Only the recorded steps work here.' : done ? 'That is everything that was recorded.' : next ? `${next.label}` : 'Playing what was recorded'
    : s.goingOn !== null ? 'That is what the film shows next.' : c.instructions;
  return (
    <div className="livebar" role="region" aria-label="Your turn" data-kind={guided ? 'guided' : 'live'}>
      <span className="chip" data-kind={guided ? 'guided' : 'live'}><i />{guided ? GUIDED_LABEL : <>Live{live && <span className="quiet">{live.host}</span>}</>}<About state={s} live={live} matched={!guided && !s.changed} /></span>
      <p className="say"><span>{s.restarting ? 'Starting over' : say}{guided && next && steps.length > 1 && !s.missed && <span className="quiet"> {s.guidedStep! + 1} of {steps.length}</span>}</span>{!guided && s.changed && s.goingOn === null && <small>This page has changed since it was filmed.</small>}</p>
      <div className="acts">
        {s.small && <button type="button" className="btn plain" onClick={() => player.setLarge(!s.large)}>{s.large ? 'Smaller' : 'Larger'}</button>}
        {s.goingOn !== null ? <button type="button" className="btn plain" onClick={() => player.stay()}>Stay here</button> : <button type="button" className="btn plain again" disabled={s.restarting} onClick={() => void player.startOver()}><ReplayIcon /><span>Start over</span></button>}
        <button type="button" className="btn light" onClick={() => void player.resume()}><PlayIcon size={12} /><span>Continue<span className="wide-only"> the film</span></span>{s.goingOn !== null && <span className="count" key={s.goingOn}>{s.goingOn}</span>}</button>
      </div>
    </div>
  );
}

/** What the viewer is looking at, in full: where it runs, how close it is to the film, and what was changed on the way. */
function About({ state: s, live, matched }: { state: State; live: { host: string; changes: string[] } | null; matched: boolean }) {
  const [open, setOpen] = useState(false), box = useRef<HTMLSpanElement>(null), c = s.checkpoint!, guided = s.mode === 'guided';
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (e.type === 'blur' || !box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    // A tap inside the demo never reaches this page; losing focus to it does.
    addEventListener('pointerdown', away); addEventListener('blur', away); addEventListener('keydown', esc, true);
    return () => { removeEventListener('pointerdown', away); removeEventListener('blur', away); removeEventListener('keydown', esc, true); };
  }, [open]);
  return (
    <span className="about" ref={box}>
      <button type="button" aria-label={guided ? 'Why this is a recording' : 'About this live page'} aria-expanded={open} onClick={() => setOpen(!open)}><InfoIcon size={15} /></button>
      {open && (
        <span className="about-box" role="dialog" aria-label={guided ? 'Why this is a recording' : 'About this live page'}>
          {guided ? <>
            <b>You are looking at pictures of the product, taken when the film was made.</b>
            <span>Your taps play what was recorded.</span>
            {s.why && <span>{s.why}</span>}
          </> : <>
            <b>This is the real page at {live?.host}, opened in a frame of its own.</b>
            <span>{matched && c.match.score !== null && c.match.verdict !== 'different' ? c.match.note : s.changed ?? c.match.note}</span>
            {live?.changes.map((x) => <span key={x}>{x}</span>)}
            <span>It starts empty each time and is not signed in to anything.</span>
          </>}
        </span>
      )}
    </span>
  );
}
