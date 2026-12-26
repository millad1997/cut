/** Marks where the recorded action goes. It lies over the live window, so the mark keeps its size however large the page is shown. */
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { Guided } from '@cut/livekit/manifest.ts';
import type { Player, State } from './player.ts';

export function GuidedLayer({ player, state: s, guided, win }: { player: Player; state: State; guided: Guided; win: RefObject<HTMLDivElement | null> }) {
  const [at, setAt] = useState<{ x: number; y: number; k: number } | null>(null);
  useLayoutEffect(() => {
    const read = () => { const w = win.current, stage = w?.parentElement; if (!w || !stage) return; const r = w.getBoundingClientRect(), o = stage.getBoundingClientRect(); setAt({ x: r.left - o.left, y: r.top - o.top, k: r.width / guided.window.width }); };
    read();
    // Only after the player has laid the window out again.
    const later = () => requestAnimationFrame(read);
    addEventListener('resize', later);
    return () => removeEventListener('resize', later);
  }, [guided, win, s.phase]);
  if (!at) return null;
  const step = s.guidedStep !== null ? guided.steps[s.guidedStep] : undefined, r = step?.rect ?? (step?.point ? ([step.point[0] - 24, step.point[1] - 24, 48, 48] as const) : null);
  const pad = 5;
  return (
    <div className="guide" style={{ left: at.x, top: at.y, width: guided.window.width * at.k, height: guided.window.height * at.k }} onPointerDown={() => { if (step) player.missStep(); }}>
      {r && step && (
        <button type="button" className="spot" key={s.guidedStep} aria-label={step.label} data-missed={s.missed || undefined} autoFocus
          style={{ left: r[0] * at.k - pad, top: r[1] * at.k - pad, width: r[2] * at.k + pad * 2, height: r[3] * at.k + pad * 2 }}
          onPointerDown={(e) => e.stopPropagation()} onClick={() => player.doStep()} />
      )}
    </div>
  );
}
