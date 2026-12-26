import { AudioLines, FileText, Keyboard, Plus, SlidersHorizontal } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cx, Dialog, IconButton } from '../ui/index.tsx';
import './editor.css';
import { closePlayer, openPlayer, player } from './engine/player.ts';
import { closeWorkshop } from './engine/workshop.ts';
import { Guard } from './Guard.tsx';
import { Inspector } from './inspector/Inspector.tsx';
import { openingOf } from './logic/timeline.ts';
import { containers, openTimeline } from './nav.ts';
import { Add } from './panels/Add.tsx';
import { Mixer } from './panels/Mixer.tsx';
import { Transcript } from './panels/Transcript.tsx';
import { onKey, SHORTCUTS } from './shortcuts.ts';
import { cancelPreview, currentProject, useEd, useEdited, useEditor, useHead, type LeftPanel, type RightPanel } from './state.ts';
import { Timeline } from './timeline/Timeline.tsx';
import { useSize } from './useSize.ts';
import { PHONE_WIDTH, Viewer } from './viewer/Viewer.tsx';

const LEFT = 280, RIGHT = 308, RAIL = 40, BAR = 44;
/** The picture keeps at least this much room; panels and timeline give way first. */
const MIN_W = 380, MIN_H = 250;

/** Nothing picked or half-done carries over from the last time the editor was open. */
const FRESH_START = { trail: [], enterAt: 0, selection: [], key: null, draft: null, refused: null, range: { in: null, out: null }, crop: false, help: false };

export function Editor({ sequenceId }: { sequenceId: string }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => { useEditor.getState().set({ seqId: sequenceId, ...FRESH_START }); useHead.setState({ frame: 0, settled: 0, rate: 0 }); openPlayer(); setReady(true); return () => { closePlayer(); closeWorkshop(); setReady(false); }; }, []);
  useLayoutEffect(() => {
    const s = useEditor.getState();
    if (s.seqId === sequenceId) return;
    cancelPreview();
    // Arriving some other way than through a clip or the breadcrumb leaves the old path meaningless.
    const p = currentProject(), outer = s.trail.at(-1), known = !outer || (p && containers(p, sequenceId).includes(outer));
    s.set({ seqId: sequenceId, selection: [], key: null, crop: false, range: { in: null, out: null }, trail: known ? s.trail : [], enterAt: 0 });
    player().seek(s.enterAt);
  }, [sequenceId]);
  useEffect(() => {
    // A button keeps the focus after a mouse click, and would then swallow the space bar meant for playback.
    const click = (e: MouseEvent) => { if (e.detail) (e.target as HTMLElement).closest?.<HTMLElement>('.ed button')?.blur(); };
    addEventListener('keydown', onKey); addEventListener('click', click);
    return () => { removeEventListener('keydown', onKey); removeEventListener('click', click); };
  }, []);
  return ready ? <Layout /> : null;
}
// Vite replaces the condition, so none of this reaches a build.
if (import.meta.env.DEV) void import('./dev/hook.ts').then(({ hook }) => { (window as unknown as { __cut: typeof hook }).__cut = hook; });
export default Editor;

function Layout() {
  const { leftPanel, rightPanel, timelineHeight, view, set, help } = useEd('leftPanel', 'rightPanel', 'timelineHeight', 'view', 'set', 'help'), ref = useRef<HTMLDivElement>(null), size = useSize(ref), last = useRef<'left' | 'right'>('right');
  const togglePanel = (side: 'left' | 'right', panel: LeftPanel | RightPanel) => { last.current = side; set(side === 'left' ? { leftPanel: leftPanel === panel ? null : (panel as LeftPanel) } : { rightPanel: rightPanel === panel ? null : (panel as RightPanel) }); };
  const both = size.w - RAIL * 2 - LEFT - RIGHT >= MIN_W, tight = size.w - RAIL * 2 - RIGHT < MIN_W;
  const left = leftPanel && (both || !rightPanel || last.current === 'left') ? leftPanel : null, right = rightPanel && (both || !left) ? rightPanel : null;
  // At phone size the timeline makes room, because judging a cut at its real size is the point.
  const wanted = view === 'phone' ? Math.min(timelineHeight, size.h - BAR - (PHONE_WIDTH * 16) / 9 - 24) : timelineHeight, tl = size.h ? Math.max(150, Math.min(wanted, size.h - BAR - MIN_H)) : timelineHeight;
  // Notices sit beside the picture while editing; at the bottom of the window they would cover the timeline.
  useEffect(() => {
    const s = document.documentElement.style;
    s.setProperty('--ed-x', `${RAIL + (left ? LEFT : 0) + 12}px`); s.setProperty('--ed-y', `${tl + BAR + 12}px`);
  }, [left, tl]);
  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    const el = e.currentTarget, y = e.clientY;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => set({ timelineHeight: Math.round(Math.max(150, Math.min(size.h - BAR - MIN_H, tl + y - m.clientY))) });
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; };
  };
  return (
    <div className="ed" ref={ref} style={{ gridTemplateRows: `auto minmax(0, 1fr) ${tl}px` }}>
      <Trail />
      <div className={cx('ed-main', tight && 'tight')}>
        <nav className="ed-rail" aria-label="Left panels">
          <IconButton label="Transcript and subtitles" aria-pressed={left === 'transcript'} onClick={() => togglePanel('left', 'transcript')}><FileText size={16} /></IconButton>
          <IconButton label="Add to the timeline" aria-pressed={left === 'add'} onClick={() => togglePanel('left', 'add')}><Plus size={17} /></IconButton>
        </nav>
        {left && <aside className="panel" style={{ width: LEFT }} aria-label={left === 'transcript' ? 'Transcript' : 'Add'}><Guard key={left} name={left === 'transcript' ? 'transcript' : 'list'}>{left === 'transcript' ? <Transcript /> : <Add />}</Guard></aside>}
        <Guard name="preview"><Viewer /></Guard>
        {right && <aside className="panel right" style={{ width: RIGHT }} aria-label={right === 'inspector' ? 'Inspector' : 'Mixer'}><Guard key={right} name={right}>{right === 'inspector' ? <Inspector /> : <Mixer />}</Guard></aside>}
        <nav className="ed-rail right" aria-label="Right panels">
          <IconButton label="Inspector" aria-pressed={right === 'inspector'} onClick={() => togglePanel('right', 'inspector')}><SlidersHorizontal size={16} /></IconButton>
          <IconButton label="Mixer" aria-pressed={right === 'mixer'} onClick={() => togglePanel('right', 'mixer')}><AudioLines size={16} /></IconButton>
          <span className="spacer" />
          <IconButton label="Keyboard shortcuts (?)" onClick={() => set({ help: true })}><Keyboard size={16} /></IconButton>
        </nav>
      </div>
      <div className="ed-timeline"><i className="ed-split" role="separator" aria-orientation="horizontal" aria-label="Resize the timeline" onPointerDown={drag} onDoubleClick={() => set({ timelineHeight: 340 })} /><Guard name="timeline"><Timeline /></Guard></div>
      {help && <Shortcuts onClose={() => set({ help: false })} />}
    </div>
  );
}

/** Where this timeline sits, while it is one inside another. */
function Trail() {
  const p = useEdited(), { trail, seqId } = useEd('trail', 'seqId'), here = p?.sequences[seqId];
  if (!p || !here) return null;
  const known = trail.filter((id) => p.sequences[id]), path = known.length ? known : containers(p, seqId).slice(0, 1), of = openingOf(p, seqId);
  if (!path.length) return null;
  return (
    <nav className="trail" aria-label="Open timelines">
      {path.map((id) => <span key={id}><button type="button" className="link" onClick={() => openTimeline(id)}>{p.sequences[id].name}</button><i aria-hidden>/</i></span>)}
      <strong>{of ? `Opening: ${of.label}` : here.name}</strong>
      {of && <em>Always {of.handoff} frames, so it stays interchangeable</em>}
    </nav>
  );
}

function Shortcuts({ onClose }: { onClose(): void }) {
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return <Dialog title="Keyboard shortcuts" width={860} onClose={onClose}><div className="keys">{groups.map((g) => <section key={g}><h3>{g}</h3><dl>{SHORTCUTS.filter((s) => s.group === g).map((s) => <div key={s.keys + s.label}><dt>{s.keys.split(/ {2}/).map((k) => <kbd key={k}>{k}</kbd>)}</dt><dd>{s.label}</dd></div>)}</dl></section>)}</div></Dialog>;
}
