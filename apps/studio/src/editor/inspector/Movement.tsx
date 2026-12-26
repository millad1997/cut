import { type Clip, type Project, type Sequence, type VisualClip } from '@cut/core';
import { ChartSpline, Wind, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from '../../state/ui.ts';
import { Button, cx, Popover } from '../../ui/index.tsx';
import { animatedPaths, onClips } from '../commands.ts';
import { exprOf, getPath, valueAt } from '../logic/keys.ts';
import { BUILT_IN, giveMotion, projectMotions, shelfMotions, shelve, takeMotion, unshelve, type Motion } from '../logic/motions.ts';
import { movable } from '../logic/properties.ts';
import { commit, useEd } from '../state.ts';
import { contextFor } from '../viewer/stage.ts';
import { Section, showSection } from './fields.tsx';
import { KeyStrip } from './Keyframes.tsx';
import { useTarget, useWrite } from './Prop.tsx';

/** How the clip moves: its keyframes at a glance, and movement to take from or give to other clips. */
export function Movement() {
  const { clip } = useTarget(), { set } = useEd('set'), { blocked } = useWrite('framing'), moves = animatedPaths(clip).length > 0 || movable(clip).some((q) => exprOf(getPath(clip, q.path)) !== null), visual = 'transform' in clip;
  return (
    <Section title="Movement" open={moves} action={<>
      {moves && <button type="button" className="mini" aria-label="Open in curves" title="Open in curves" onClick={() => set({ dock: 'curves' })}><ChartSpline size={13} /></button>}
      {visual && <Presets blocked={blocked} />}
    </>}>
      {moves ? <KeyStrip /> : <p className="prop-hint">Nothing moves yet. Choose a preset, or press a diamond next to a value to set a first keyframe.</p>}
    </Section>
  );
}

function Presets({ blocked }: { blocked: string | null }) {
  const { clip, ids, p, seq } = useTarget(), anchor = useRef<HTMLButtonElement>(null), [open, setOpen] = useState(false), [name, setName] = useState<string | null>(null), [, again] = useState(0);
  const mine = projectMotions(p), kept = new Set(mine.map((m) => m.id)), others = open ? shelfMotions().filter((m) => !kept.has(m.id)) : [];
  const use = (m: Motion) => { if (commit(`Move: ${m.name.toLowerCase()}`, onClips(ids, 'framing', (c, _t, s) => giveMotion(c, s, m, contextFor(p, s, c))))) showSection('Movement'); };
  const save = () => {
    const m = takeMotion(clip, seq, (name ?? '').trim() || 'My movement', contextFor(p, seq, clip));
    if (typeof m === 'string') { toast(m, 'warn'); return; }
    if (commit('Keep movement', (d) => { d.settings.motions = [m, ...projectMotions(d)]; })) { shelve(m); setName(null); toast(`Kept “${m.name}”. It is offered on every clip, here and in other projects.`, 'ok'); }
  };
  const drop = (m: Motion) => { if (kept.has(m.id)) commit('Delete movement preset', (d) => { d.settings.motions = projectMotions(d).filter((x) => x.id !== m.id); }); unshelve(m.id); again((n) => n + 1); };
  const group = (title: string, list: Motion[], own: boolean) => list.length > 0 && <section><h4>{title}</h4><div className="motions">{list.map((m) => (
    <div key={m.id} className="motion"><button type="button" disabled={!!blocked} title={blocked ?? undefined} onClick={() => use(m)}><Thumb m={m} /><span className="clamp-1">{m.name}</span></button>{own && <button type="button" className="mini" aria-label={`Delete ${m.name}`} title="Delete preset" onClick={() => drop(m)}><X size={11} /></button>}</div>))}</div></section>;
  return (
    <>
      <button ref={anchor} type="button" className="mini" aria-haspopup="dialog" aria-expanded={open} aria-label="Movement presets" title="Movement presets" onClick={() => setOpen((v) => !v)}><Wind size={13} /></button>
      {open && <Popover anchor={anchor} align="end" label="Movement presets" onClose={() => { setOpen(false); setName(null); }}>
        <div className="motion-menu">
          {name === null ? <Button size="sm" onClick={() => setName('')}>Keep this clip’s movement</Button>
            : <form className="row" onSubmit={(e) => { e.preventDefault(); save(); }}><input className="input sm" autoFocus aria-label="Name of the movement" placeholder="Name, such as Label in" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key !== 'Escape') e.stopPropagation(); }} /><Button size="sm" type="submit" tone="light">Keep</Button></form>}
          {group('In this project', mine, true)}
          {group('From other projects', others, true)}
          {group('Built in', BUILT_IN, false)}
          <p className="prop-hint">A preset moves around the place and size the clip has now, and replaces movement it already has.</p>
        </div>
      </Popover>}
    </>
  );
}

/** The movement itself on a small card, playing while the pointer is over it. */
function Thumb({ m }: { m: Motion }) {
  const ref = useRef<HTMLCanvasElement>(null), demo = useMemo(() => {
    const seq = { width: 96, height: 60, fps: { num: 30, den: 1 } } as Sequence, c = { id: m.id, kind: 'shape', start: 0, duration: 48, transform: { x: 48, y: 30, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, effects: [], box: [44, 26] } as unknown as VisualClip;
    const ctx = contextFor({ seed: 1 } as Project, seq, c as Clip);
    giveMotion(c, seq, m, ctx);
    return { c, ctx };
  }, [m]);
  useEffect(() => {
    const el = ref.current!, x = el.getContext('2d')!, host = el.closest('button')!, ink = getComputedStyle(el).color;
    const card = (f: number, alpha: number) => {
      const t = demo.c.transform, v = (a: unknown, d: number) => valueAt(a, f, demo.ctx, d);
      x.setTransform(1, 0, 0, 1, 0, 0);
      x.globalAlpha = alpha * Math.max(0.15, Math.min(1, v(t.opacity, 1)));
      x.translate(v(t.x, 48), v(t.y, 30)); x.rotate((v(t.rotation, 0) * Math.PI) / 180); x.scale(v(t.scale, 1), v(t.scale, 1));
      x.fillStyle = ink; x.beginPath(); x.roundRect(-22, -13, 44, 26, 3); x.fill();
    };
    const clear = () => { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 96, 60); }, draw = (f: number) => { clear(); card(f, 1); };
    let raf = 0, began = 0;
    // At rest the whole movement is on the card at once, from faint to solid.
    const still = () => { cancelAnimationFrame(raf); clear(); [0, 3, 7, 13, 47].forEach((f, i) => card(f, 0.16 + i * 0.13)); };
    const play = () => { began = performance.now(); const tick = (n: number) => { draw((((n - began) / 1000) * 30) % 60 > 48 ? 47 : (((n - began) / 1000) * 30) % 60); raf = requestAnimationFrame(tick); }; raf = requestAnimationFrame(tick); };
    still();
    host.addEventListener('pointerenter', play); host.addEventListener('pointerleave', still);
    return () => { cancelAnimationFrame(raf); host.removeEventListener('pointerenter', play); host.removeEventListener('pointerleave', still); };
  }, [demo]);
  return <canvas ref={ref} className={cx('motion-thumb')} width={96} height={60} aria-hidden />;
}
