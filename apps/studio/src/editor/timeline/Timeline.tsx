import { clipEnd, fpsNumber, framesToSec, makeTrack, type Sequence, type Track } from '@cut/core';
import { Bookmark, Captions, Eye, EyeOff, FoldHorizontal, Headphones, Lock, LockOpen, Magnet, MoreHorizontal, MousePointer2, Plus, Scissors, SquareSplitHorizontal, ArrowLeftRight, Trash2, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { mod } from '../../lib/format.ts';
import { Button, cx, IconButton, Menu, Popover, type MenuItem } from '../../ui/index.tsx';
import * as cmd from '../commands.ts';
import { player } from '../engine/player.ts';
import { remove } from '../logic/timeline.ts';
import { Guard } from '../Guard.tsx';
import { focusField, openTimeline } from '../nav.ts';
import { cancelPreview, currentSequence, selected, under, useEd, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { useSize } from '../useSize.ts';
import { LockForm, MarkerForm } from './Forms.tsx';
import { colours, draw, label } from './draw.ts';
import { DockSwitch } from './DockSwitch.tsx';
import { marquee, markRange, moveMarker, moveSelection, pullFade, resizeLane, rollCut, scrub, slipSource, trimEdge, type Drag, type Note } from './drag.ts';
import { setDropTarget } from './drop.ts';
import { hitTest, lanesHeight, lanesOf, TOP, type Hit, type Lane } from './layout.ts';
import { OpeningPick } from './OpeningPick.tsx';

/** Drawn only for cuts that have something to show, and loaded only then. */
const Retention = lazy(() => import('./Retention.tsx'));

const MAX_SCALE = 24;
export function zoomTo(scale: number, around?: number): void {
  const { scale: was, left, set } = useEditor.getState(), seq = currentSequence(), width = timelineWidth();
  if (!seq || !width) return;
  const min = Math.min(1, (width * 0.6) / seq.duration), next = Math.max(min, Math.min(MAX_SCALE, scale)), head = useHead.getState().frame;
  const inView = head >= left && head <= left + width / was, px = around ?? (inView ? (head - left) * was : width / 2);
  set({ scale: next, left: clampLeft(left + px / was - px / next, next, seq, width) });
}
let width = 0;
const timelineWidth = (): number => width;
const clampLeft = (left: number, scale: number, seq: Sequence, w: number): number => Math.max(-8 / scale, Math.min(left, Math.max(-8 / scale, seq.duration - (w * 0.75) / scale)));
export function fitTimeline(): void { const seq = currentSequence(); if (seq && width) useEditor.getState().set({ scale: Math.min(MAX_SCALE, (width - 40) / seq.duration), left: -8 / ((width - 40) / seq.duration) }); }

export function Timeline() {
  const project = useEdited(), seq = useSequence();
  const { selection, range, tool, set, shown, comment, leftPanel } = useEd('selection', 'range', 'tool', 'set', 'shown', 'comment', 'leftPanel');
  const box = useRef<HTMLDivElement>(null), base = useRef<HTMLCanvasElement>(null), over = useRef<HTMLCanvasElement>(null), size = useSize(box);
  const [scrollY, setScrollY] = useState(0), [menu, setMenu] = useState<{ x: number; y: number; hit: Hit } | null>(null), [editing, setEditing] = useState<{ x: number; marker: string } | null>(null);
  const hover = useRef<{ hit: Hit; x: number; y: number } | null>(null), drag = useRef<{ d: Drag; note: Note | null; x: number; y: number; moved: boolean } | null>(null);
  const lanes = useMemo(() => (seq ? lanesOf(seq) : []), [seq]), total = lanesHeight(lanes);
  const chosen = useMemo(() => new Set(selection), [selection]);
  const notes = useMemo(() => project?.comments.filter((c) => c.sequenceId === seq?.id && !c.resolved) ?? [], [project?.comments, seq?.id]);
  const live = useRef({ scrollY, lanes, seq });
  live.current = { scrollY, lanes, seq };
  width = size.w;

  useEffect(() => { if (size.w && seq?.id) fitTimeline(); }, [seq?.id, size.w > 0]);
  useEffect(() => { setScrollY((y) => Math.max(0, Math.min(y, total - (size.h - TOP)))); }, [total, size.h]);

  // ── painting: clips when something changed, the playhead on its own layer every frame ──
  const queued = useRef(0);
  const paintBase = useRef(() => {});
  paintBase.current = () => {
    const c = base.current;
    if (!c || !project || !seq || !size.w) return;
    const ctx = prepare(c, size.w, size.h);
    const { scale, left } = useEditor.getState();
    draw(ctx, { p: project, seq, lanes, w: size.w, h: size.h, scale, left, scrollY, selection: chosen, hover: hover.current?.hit.zone === 'clip' ? hover.current.hit.clip.id : null, range, small: player().small, changed: repaint, dragging: !!drag.current?.moved, marks: shown?.marks ?? [], comments: notes, comment: leftPanel === 'comments' ? comment : null });
  };
  const repaint = useCallback(() => { if (!queued.current) queued.current = requestAnimationFrame(() => { queued.current = 0; paintBase.current(); }); }, []);
  useLayoutEffect(() => { paintBase.current(); paintOver(); });
  useEffect(() => { const s = player().smallListeners; s.add(repaint); void document.fonts.ready.then(repaint); return () => { s.delete(repaint); cancelAnimationFrame(queued.current); queued.current = 0; }; }, [repaint]);

  const paintOver = useCallback(() => {
    const c = over.current, { scrollY, seq } = live.current, { scale, left } = useEditor.getState();
    if (!c || !seq || !c.parentElement) return;
    const w = c.parentElement.clientWidth, h = c.parentElement.clientHeight, ctx = prepare(c, w, h), k = colours(), x = (f: number) => (f - left) * scale;
    ctx.clearRect(0, 0, w, h);
    const head = useHead.getState().frame, a = Math.round(x(head)), d = drag.current;
    if (d?.d.box) { const b = d.d.box, bx = x(Math.min(b.f0, b.f1)), by = TOP + Math.min(b.y0, b.y1) - scrollY, bw = Math.abs(b.f1 - b.f0) * scale, bh = Math.abs(b.y1 - b.y0); ctx.fillStyle = 'rgb(242 242 242 / 0.1)'; ctx.strokeStyle = k['text-2']; ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx + 0.5, by + 0.5, bw, bh); }
    if (a >= -8 && a <= w + 8) {
      if (scale > 5) { ctx.fillStyle = 'rgb(242 242 242 / 0.12)'; ctx.fillRect(a, 0, scale, h); }
      ctx.fillStyle = k['text-1']; ctx.fillRect(a, 0, 1.5, h);
      ctx.beginPath(); ctx.moveTo(a - 5.25, 0); ctx.lineTo(a + 6.75, 0); ctx.lineTo(a + 6.75, 7); ctx.lineTo(a + 0.75, 14); ctx.lineTo(a - 5.25, 7); ctx.fill();
    }
    if (d?.note) {
      if (d.note.guide !== null) { const g = Math.round(x(d.note.guide)); ctx.fillStyle = k.warn; ctx.fillRect(g, TOP - 4, 1, h); }
      const bad = useEditor.getState().refused === d.note.text, tw = Math.min(480, measure(ctx, d.note.text));
      const nx = Math.max(6, Math.min(w - tw - 18, d.x + 14)), ny = Math.max(TOP + 2, Math.min(h - 26, d.y - 30));
      ctx.fillStyle = bad ? k['warn-dim'] : k['text-1']; ctx.beginPath(); ctx.roundRect(nx, ny, tw + 14, 21, 3); ctx.fill();
      label(ctx, d.note.text, nx + 7, ny + 14, tw + 2, bad ? k.warn : k['on-accent'], 11);
    }
  }, []);
  useEffect(() => useHead.subscribe((s, was) => {
    if (s.frame === was.frame) return;
    const { seq } = live.current, { scale, left } = useEditor.getState(), w = width;
    // While playing the view turns like a page, so clips hold still under the eye.
    if (s.rate && seq && w && ((s.frame - left) * scale > w * 0.94 || s.frame < left)) set({ left: clampLeft(s.frame - (w * 0.06) / scale, scale, seq, w) });
    else paintOver();
  }), [paintOver, set]);

  // Scrolling and zooming only repaint; nothing in the page has to be rebuilt for them.
  useEffect(() => useEditor.subscribe((s, was) => { if (s.left !== was.left || s.scale !== was.scale) { repaint(); paintOver(); } }), [repaint, paintOver]);

  // ── pointer ──
  const local = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const at = (x: number, y: number): Hit => { const { left, scale } = useEditor.getState(); return hitTest(seq!, lanes, { left, scale, scrollY }, range, x, y, notes); };
  const cursorFor = (h: Hit): string => {
    if (h.zone === 'ruler') return h.edge ? 'ew-resize' : h.marker || h.comment ? 'pointer' : 'default';
    if (h.zone === 'lock') return h.lock ? 'pointer' : 'default';
    if (tool === 'slip' && (h.zone === 'clip' || h.zone === 'cut')) return 'ew-resize';
    if (h.zone === 'cut') return 'col-resize';
    return h.zone === 'clip' && h.part !== 'body' ? 'ew-resize' : 'default';
  };

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!seq || e.button !== 0) return;
    const { x, y } = local(e), h = at(x, y), laneY = y - TOP + scrollY;
    e.currentTarget.focus({ preventScroll: true }); // also saves whatever field was being typed in
    e.currentTarget.setPointerCapture(e.pointerId);
    const begin = (d: Drag, now = false) => { drag.current = { d, note: null, x, y, moved: now }; set({ onTimeline: true }); if (now) d.move(h.frame, laneY, e); };
    if (h.zone === 'ruler' && h.comment) { const c = notes.find((n) => n.id === h.comment)!; set({ comment: c.id, leftPanel: 'comments' }); player().pause(); player().seek(c.frame); return; }
    if (h.zone === 'ruler') { begin(h.edge ? markRange(h.frame, h.edge) : e.shiftKey ? markRange(h.frame) : h.marker ? moveMarker(seq, h.marker) : scrub(), !h.edge && !e.shiftKey && !h.marker); return; }
    if (h.zone === 'lock') { if (h.lock) setMenu({ x, y, hit: h }); else begin(scrub(), true); return; }
    if (h.zone === 'lane') { if (!e.shiftKey) cmd.select([]); begin(marquee(lanes, h.frame, laneY, e.shiftKey)); return; }
    if (h.zone === 'cut') { cmd.select([h.left.id, h.right.id]); begin(tool === 'slip' ? slipSource(seq, h.right, h.frame) : rollCut(seq, h.left, h.right, h.frame)); return; }
    const mine = selection.includes(h.clip.id), extend = e.shiftKey || e.metaKey || e.ctrlKey;
    if (extend) cmd.select([h.clip.id], { add: true }); else if (!mine) cmd.select([h.clip.id]);
    if (tool === 'slip') { begin(slipSource(seq, h.clip, h.frame)); return; }
    if ((h.part === 'fadeIn' || h.part === 'fadeOut') && 'fadeIn' in h.clip) { begin(pullFade(seq, h.clip, h.part, h.frame)); return; }
    if (h.part === 'fadeIn' || h.part === 'fadeOut') return;
    if (h.part !== 'body') { begin(trimEdge(seq, h.clip, h.part, h.frame)); return; }
    if (!extend) begin(moveSelection(seq, lanes, h, mine ? selection : [h.clip.id], e.altKey));
  };
  const last = useRef<{ x: number; y: number; altKey: boolean; shiftKey: boolean } | null>(null);
  const stepDrag = useCallback(() => {
    const d = drag.current, p = last.current, { scrollY } = live.current, { left, scale } = useEditor.getState();
    if (!d || !p) return;
    d.x = p.x; d.y = p.y;
    d.note = d.d.move(left + p.x / scale, p.y - TOP + scrollY, p);
    paintOver();
  }, [paintOver]);
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!seq) return;
    const p = local(e), d = drag.current;
    if (d) {
      if (!d.moved && Math.hypot(p.x - d.x, p.y - d.y) < 4) return;
      d.moved = true;
      last.current = { ...p, altKey: e.altKey, shiftKey: e.shiftKey };
      e.currentTarget.style.cursor = d.d.cursor;
      stepDrag();
      return;
    }
    const h = at(p.x, p.y), was = hover.current?.hit;
    hover.current = { hit: h, ...p };
    e.currentTarget.style.cursor = cursorFor(h);
    if ((was?.zone === 'clip' ? was.clip.id : null) !== (h.zone === 'clip' ? h.clip.id : null)) repaint();
    e.currentTarget.title = h.zone === 'clip' && h.clip.evidenceId ? project?.evidence[h.clip.evidenceId]?.claim ?? '' : h.zone === 'ruler' && h.comment ? notes.find((n) => n.id === h.comment)?.text ?? '' : h.zone === 'ruler' && h.marker ? seq.markers.find((m) => m.id === h.marker)?.label ?? '' : '';
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null; last.current = null;
    if (!d) return;
    set({ onTimeline: false }); player().peek(null);
    e.currentTarget.style.cursor = '';
    if (d.moved) d.d.end();
    else {
      d.d.cancel();
      const { x, y } = local(e), h = at(x, y);
      if (h.zone === 'ruler' && h.marker) player().seek(seq!.markers.find((m) => m.id === h.marker)!.frame);
      else if (h.zone === 'lane' || h.zone === 'ruler') player().seek(Math.floor(h.frame));
      // A plain click on one clip of a larger selection means that clip.
      else if (h.zone === 'clip' && !e.shiftKey && !e.metaKey && !e.ctrlKey && selection.length > 1) cmd.select([h.clip.id]);
    }
    repaint(); paintOver();
  };
  const cancel = useCallback(() => { const d = drag.current; if (!d) return false; drag.current = null; d.d.cancel(); cancelPreview(); player().peek(null); useEditor.setState({ onTimeline: false }); repaint(); paintOver(); return true; }, [paintOver, repaint]);
  useEffect(() => { // Escape abandons a drag before anything else reacts to it.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && cancel()) { e.preventDefault(); e.stopImmediatePropagation(); } };
    addEventListener('keydown', key, true);
    return () => removeEventListener('keydown', key, true);
  }, [cancel]);
  useEffect(() => { // Holding a drag at either end scrolls on.
    const timer = setInterval(() => {
      const d = drag.current, p = last.current, { seq } = live.current, { left, scale } = useEditor.getState();
      if (!d?.moved || !p || !seq) return;
      const by = p.x < 28 ? p.x - 28 : p.x > width - 28 ? p.x - width + 28 : 0;
      if (!by) return;
      set({ left: clampLeft(left + (by * 0.6) / scale, scale, seq, width) });
      requestAnimationFrame(stepDrag);
    }, 30);
    return () => clearInterval(timer);
  }, [set, stepDrag]);

  useEffect(() => { // React attaches wheel listeners as passive, which would let the page zoom.
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const { seq, lanes } = live.current, { scale, left } = useEditor.getState();
      if (!seq) return;
      const unit = e.deltaMode === 1 ? 16 : 1, dx = e.deltaX * unit, dy = e.deltaY * unit;
      if (e.ctrlKey || e.metaKey || e.altKey) { zoomTo(scale * Math.exp(-dy * (e.ctrlKey && Math.abs(dy) < 40 ? 0.01 : 0.003)), local(e).x); return; }
      const over = lanesHeight(lanes) - (el.clientHeight - TOP), vertical = Math.abs(dy) > Math.abs(dx) && !e.shiftKey && over > 0;
      if (vertical) setScrollY((y) => Math.max(0, Math.min(over, y + dy))); else set({ left: clampLeft(left + (Math.abs(dx) > Math.abs(dy) ? dx : dy) / scale, scale, seq, width) });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [set]);

  // Lets a row of the Add panel be dropped here.
  useEffect(() => setDropTarget((cx, cy) => {
    const r = box.current?.getBoundingClientRect(), { lanes, scrollY } = live.current, { left, scale } = useEditor.getState();
    if (!r || cx < r.left || cx > r.right || cy < r.top || cy > r.bottom) return null;
    const y = cy - r.top - TOP + scrollY;
    return { frame: Math.max(0, left + (cx - r.left) / scale), trackId: lanes.find((l) => y >= l.y && y < l.y + l.h)?.track.id ?? null };
  }), []);

  /** Next clip in reading order: along its track, then the track below. False past the last one, so Tab can leave. */
  const walk = (dir: 1 | -1): boolean => {
    if (!seq) return false;
    const all = lanes.flatMap((l) => l.track.clips.map((clip) => ({ clip, lane: l }))), i = all.findIndex((x) => x.clip.id === selection[0]), f = useHead.getState().frame;
    const start = under(seq, f).findLast((x) => x.clip.kind === 'video' || x.clip.kind === 'capture')?.clip ?? all[0]?.clip, next = i < 0 ? all.find((x) => x.clip === start) : all[i + dir];
    if (!next) return false;
    const { clip, lane } = next, { left, scale } = useEditor.getState(), from = left, to = left + size.w / scale;
    cmd.select([clip.id]);
    if (clip.start < from || Math.min(clipEnd(clip), clip.start + 40 / scale) > to) set({ left: clampLeft(clip.start - 40 / scale, scale, seq, size.w) });
    setScrollY((y) => (lane.y < y ? lane.y : lane.y + lane.h > y + size.h - TOP ? lane.y + lane.h - (size.h - TOP) : y));
    if (f < clip.start || f >= clipEnd(clip)) { player().pause(); player().seek(clip.start); }
    return true;
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && walk(e.shiftKey ? -1 : 1)) { e.preventDefault(); return; }
    const c = seq?.tracks.flatMap((t) => t.clips).find((x) => x.id === selection[0]);
    if (e.key !== 'Enter' || !c) return;
    e.preventDefault(); e.stopPropagation();
    if (c.kind === 'sequence') openTimeline(c.sequenceId); else focusField(c.kind === 'text' || c.kind === 'caption' ? 'text' : 'transform' in c ? 'transform.x' : 'gain');
  };

  const doubleClick = (e: ReactPointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    if (!seq) return;
    const { x, y } = local(e), h = at(x, y);
    if (h.zone === 'ruler' && h.marker) { const { left, scale } = useEditor.getState(); setEditing({ x: (seq.markers.find((m) => m.id === h.marker)!.frame - left) * scale, marker: h.marker }); return; }
    if (h.zone !== 'clip') return;
    if (h.clip.kind === 'sequence') openTimeline(h.clip.sequenceId);
    else if (h.clip.kind === 'text' || h.clip.kind === 'caption') focusField('text');
  };
  const context = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!seq) return;
    const { x, y } = local(e), h = at(x, y);
    if (h.zone === 'clip' && !selection.includes(h.clip.id)) cmd.select([h.clip.id]);
    setMenu({ x, y, hit: h });
  };
  if (!seq || !project) return null;
  const one = selected(seq, selection);

  return (
    <section className="tl" aria-label="Timeline">
      <TimelineBar seq={seq} />
      <Guard name="retention graph"><Suspense fallback={null}><Retention seqId={seq.id} width={size.w} /></Suspense></Guard>
      <div className="tl-body">
        <div className="tl-heads">
          <div className="tl-corner"><AddTrack /></div>
          <div className="tl-heads-clip"><div style={{ transform: `translateY(${-scrollY}px)` }}>{lanes.map((l) => <TrackHead key={l.track.id} lane={l} seq={seq} />)}</div></div>
        </div>
        <div className="tl-canvas" ref={box} data-testid="timeline" tabIndex={0} role="group" aria-label="Clips. Tab goes to the next clip, Enter opens it, Escape clears the selection" onKeyDown={key} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => cancel()} onPointerLeave={() => { if (!drag.current) { hover.current = null; repaint(); } }} onDoubleClick={doubleClick} onContextMenu={context}>
          <canvas ref={base} aria-hidden /><canvas ref={over} aria-hidden />
          <p className="sr-only" aria-live="polite">{one.length === 1 ? `${cmd.clipName(one[0].clip, project)}, on ${one[0].track.name}, ${framesToSec(one[0].clip.start, seq.fps).toFixed(1)} to ${framesToSec(clipEnd(one[0].clip), seq.fps).toFixed(1)} seconds` : one.length ? `${one.length} clips selected` : 'No clip selected'}</p>
          {menu && <ContextMenu at={menu} seq={seq} onClose={() => setMenu(null)} onMarker={(m) => setEditing({ x: menu.x, marker: m })} />}
          {editing && <Anchored x={editing.x} y={20} label="Marker" onClose={() => setEditing(null)}>{(close) => <MarkerForm seq={seq} id={editing.marker} onDone={close} />}</Anchored>}
        </div>
      </div>
      <Overview seq={seq} width={size.w} />
    </section>
  );
}

function prepare(c: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D {
  const r = devicePixelRatio || 1, W = Math.round(w * r), H = Math.round(h * r);
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  const ctx = c.getContext('2d')!;
  ctx.setTransform(r, 0, 0, r, 0, 0);
  return ctx;
}
const measure = (ctx: CanvasRenderingContext2D, t: string): number => { ctx.font = `500 11px ${colours()['font-ui']}`; return ctx.measureText(t).width; };

/** A popover tied to a point on the canvas. */
function Anchored({ x, y, label, onClose, children }: { x: number; y: number; label: string; onClose(): void; children(close: () => void): React.ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null), [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return <><span ref={ref} style={{ position: 'absolute', left: x, top: y, width: 1, height: 1 }} />{ready && <Popover anchor={ref} label={label} onClose={onClose}>{children(onClose)}</Popover>}</>;
}

function ContextMenu({ at, seq, onClose, onMarker }: { at: { x: number; y: number; hit: Hit }; seq: Sequence; onClose(): void; onMarker(id: string): void }) {
  const h = at.hit, sel = useEditor((s) => s.selection), g = selected(seq, sel), items: MenuItem[] = [];
  const locked = g.length > 0 && g.every((x) => x.clip.locked), on = g.every((x) => x.clip.enabled), linked = g.some((x) => x.clip.linkId);
  if (h.zone === 'clip' || h.zone === 'cut') {
    if (h.zone === 'clip' && h.clip.kind === 'sequence') { const id = h.clip.sequenceId; items.push({ label: 'Open', run: () => openTimeline(id) }); }
    items.push(
      { label: 'Split at playhead', note: 'S', run: () => cmd.splitAtPlayhead() },
      { label: 'Cut', note: `${mod}X`, run: cmd.cutSelection }, { label: 'Copy', note: `${mod}C`, run: () => { cmd.copySelection(); } }, { label: 'Paste at playhead', note: `${mod}V`, run: cmd.paste },
      { label: on ? 'Switch off' : 'Switch on', rule: true, note: 'B', run: () => cmd.setEnabled(sel, !on) }, { label: linked ? 'Unlink picture and sound' : 'Link selected clips', disabled: !linked && sel.length < 2, run: () => cmd.setLinked(sel, !linked) }, { label: locked ? 'Unlock clip' : 'Lock clip', run: () => cmd.toggleClipLock(sel) }, { label: 'Mark as range', note: '/', run: cmd.rangeFromSelection },
      { label: 'Delete', rule: true, note: 'Del', danger: true, run: () => cmd.deleteSelection(false) }, { label: 'Delete and close the gap', note: 'Shift+Del', danger: true, run: () => cmd.deleteSelection(true) },
    );
  } else if (h.zone === 'lane') {
    if (h.lane) { const id = h.lane.track.id; items.push({ label: 'Close this gap', disabled: !h.lane.track.clips.some((c) => c.start > h.frame), run: () => cmd.closeGap(id, Math.floor(h.frame)) }); }
    items.push({ label: 'Paste at playhead', note: `${mod}V`, run: cmd.paste });
  } else if (h.zone === 'ruler') {
    if (h.marker) { const id = h.marker; items.push({ label: 'Name marker', run: () => onMarker(id) }, { label: 'Delete marker', danger: true, run: () => cmd.editMarker(id, null) }); }
    else items.push({ label: 'Add marker at playhead', note: 'M', run: cmd.addMarker }, { label: 'Clear range', note: 'Shift+X', run: () => useEditor.getState().set({ range: { in: null, out: null } }) });
  } else if (h.lock) { const id = h.lock; items.push({ label: 'Remove this lock', run: () => cmd.removeLock(id) }); }
  if (!items.length) return null;
  return <Anchored x={at.x} y={at.y} label="Actions" onClose={onClose}>{(close) => (
    <div className="menu" role="menu">{items.map((m) => <div key={m.label} role="none">{m.rule && <hr />}<button type="button" role="menuitem" className={cx(m.danger && 'danger')} disabled={m.disabled} onClick={() => { close(); m.run?.(); }}>{m.label}{m.note && <small className="mono">{m.note}</small>}</button></div>)}</div>
  )}</Anchored>;
}

function TimelineBar({ seq }: { seq: Sequence }) {
  const { tool, snapping, ripple, scrubAudio, scale, set, selection, range } = useEd('tool', 'snapping', 'ripple', 'scrubAudio', 'scale', 'set', 'selection', 'range');
  const lockRef = useRef<HTMLButtonElement>(null), [locking, setLocking] = useState(false);
  const canLock = selection.length > 0 || (range.in !== null && range.out !== null), min = Math.min(1, (Math.max(200, width) * 0.6) / seq.duration), t = Math.log(scale / min) / Math.log(MAX_SCALE / min);
  return (
    <div className="tl-bar" role="toolbar" aria-label="Timeline tools">
      <DockSwitch />
      <i className="rule" />
      <IconButton size="sm" label="Select and trim (V)" aria-pressed={tool === 'select'} onClick={() => set({ tool: 'select' })}><MousePointer2 size={14} /></IconButton>
      <IconButton size="sm" label="Slip: change what a clip shows without moving it (Y)" aria-pressed={tool === 'slip'} onClick={() => set({ tool: 'slip' })}><ArrowLeftRight size={14} /></IconButton>
      <i className="rule" />
      <IconButton size="sm" label="Split at playhead (S)" onClick={(e) => cmd.splitAtPlayhead(e.shiftKey)}><Scissors size={14} /></IconButton>
      <IconButton size="sm" label="Delete (Del). With Shift, also closes the gap" disabled={!selection.length} onClick={(e) => cmd.deleteSelection(e.shiftKey || ripple)}><Trash2 size={14} /></IconButton>
      <i className="rule" />
      <Button size="sm" tone="plain" aria-pressed={snapping} title="Snap to edits, markers and the playhead (N)" onClick={() => set({ snapping: !snapping })}><Magnet size={13} />Snap</Button>
      <Button size="sm" tone="plain" aria-pressed={ripple} title="Trims and deletes move everything after them (R)" onClick={() => set({ ripple: !ripple })}><FoldHorizontal size={13} />Ripple</Button>
      <IconButton size="sm" label="Hear sound while scrubbing" aria-pressed={scrubAudio} onClick={() => set({ scrubAudio: !scrubAudio })}><Headphones size={14} /></IconButton>
      <i className="rule" />
      <IconButton size="sm" label="Add marker (M)" onClick={cmd.addMarker}><Bookmark size={14} /></IconButton>
      <Button ref={lockRef} size="sm" tone="plain" disabled={!canLock} title={canLock ? 'Protect this part from changes' : 'Select clips or mark a range first'} onClick={() => setLocking((v) => !v)}><Lock size={13} />Lock part</Button>
      {locking && <Popover anchor={lockRef} label="Lock part of the timeline" onClose={() => setLocking(false)}><LockForm onDone={() => setLocking(false)} /></Popover>}
      <OpeningPick seq={seq} />
      <span className="spacer" />
      <IconButton size="sm" label="Zoom out (−)" onClick={() => zoomTo(scale / 1.5)}><ZoomOut size={14} /></IconButton>
      <input className="slim" type="range" aria-label="Timeline zoom" min={0} max={1} step={0.001} value={Math.max(0, Math.min(1, t))} onChange={(e) => zoomTo(min * (MAX_SCALE / min) ** Number(e.target.value))} style={{ '--at': `${Math.max(0, Math.min(1, t)) * 100}%` } as React.CSSProperties} />
      <IconButton size="sm" label="Zoom in (+)" onClick={() => zoomTo(scale * 1.5)}><ZoomIn size={14} /></IconButton>
      <Button size="sm" tone="plain" title="Show the whole cut (Shift+Z)" onClick={fitTimeline}>Fit</Button>
    </div>
  );
}

function AddTrack() {
  const add = (kind: Track['kind'], name: string) => cmd.change('Add track', (s) => { const last = s.tracks.findLastIndex((t) => (kind === 'audio' ? true : t.kind !== 'audio')); s.tracks.splice(last + 1, 0, makeTrack(kind, name)); });
  return <Menu size="sm" align="start" label="Add a track" trigger={<><Plus size={13} />Track</>} items={[{ label: 'Picture and text', icon: <SquareSplitHorizontal size={14} />, run: () => add('visual', 'Picture') }, { label: 'Subtitles', icon: <Captions size={14} />, run: () => add('caption', 'Subtitles') }, { label: 'Sound', icon: <Volume2 size={14} />, run: () => add('audio', 'Sound') }]} />;
}

const TrackHead = memo(function TrackHead({ lane, seq }: { lane: Lane; seq: Sequence }) {
  const { track } = lane, sound = track.kind === 'audio', [naming, setNaming] = useState(false);
  const alike = seq.tracks.filter((t) => t.kind === track.kind), i = alike.findIndex((t) => t.id === track.id);
  const shift = (by: number) => cmd.change('Reorder tracks', (s) => { const a = s.tracks.findIndex((t) => t.id === track.id), b = s.tracks.findIndex((t) => t.id === alike[i + by].id); const [t] = s.tracks.splice(a, 1); s.tracks.splice(b, 0, t); });
  const drop = () => { if (cmd.change('Delete track', (s) => { const t = s.tracks.find((x) => x.id === track.id)!; if (t.clips.length) remove(s, t.clips.filter((c) => !c.linkId).map((c) => c.id), false); if (t.locked || t.clips.some((c) => c.locked)) throw new Error(`Track “${t.name}” is locked. Unlock it first.`); s.tracks.splice(s.tracks.findIndex((x) => x.id === t.id), 1); })) cmd.select([]); };
  const rename = (v: string) => { setNaming(false); if (v.trim() && v.trim() !== track.name) cmd.setTrack(track.id, 'Rename track', { name: v.trim() }); };
  const resize = (e: ReactPointerEvent<HTMLElement>) => {
    e.preventDefault();
    const r = resizeLane(seq, track.id), y = e.clientY, el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (m) => r.move(m.clientY - y);
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; r.end(); };
  };
  // Upwards on screen is later in the list for pictures, because the last layer is on top.
  const up = sound ? -1 : 1;
  return (
    <div className={cx('tl-head', (track.hidden || track.muted) && 'off')} style={{ height: lane.h, marginBottom: 2 }}>
      {naming ? <input className="input" autoFocus defaultValue={track.name} aria-label="Track name" onFocus={(e) => e.target.select()} onBlur={(e) => rename(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') rename(e.currentTarget.value); if (e.key === 'Escape') setNaming(false); }} />
        : <span className="tl-name clamp-1" title={track.name} onDoubleClick={() => setNaming(true)}>{track.name}</span>}
      <Menu size="sm" className="tl-more" align="start" label={`More for ${track.name}`} trigger={<MoreHorizontal size={13} />} items={[
        { label: 'Rename', run: () => setNaming(true) }, { label: 'Move up', disabled: !alike[i + up], run: () => shift(up) }, { label: 'Move down', disabled: !alike[i - up], run: () => shift(-up) },
        { label: 'Select its clips', run: () => cmd.select(track.clips.map((c) => c.id)) }, { label: 'Delete track', danger: true, rule: true, run: drop },
      ]} />
      {sound ? <>
        <button type="button" className="tl-flag" aria-pressed={track.solo} title={track.solo ? 'Stop solo. Exports contain only solo tracks while this is on' : 'Solo: hear only this track'} onClick={() => cmd.setTrack(track.id, track.solo ? 'Solo off' : 'Solo track', { solo: !track.solo })}>S</button>
        <IconButton size="sm" label={track.muted ? 'Turn sound on' : 'Mute'} aria-pressed={track.muted} onClick={() => cmd.setTrack(track.id, track.muted ? 'Unmute track' : 'Mute track', { muted: !track.muted })}>{track.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}</IconButton>
      </> : <IconButton size="sm" label={track.hidden ? 'Show' : 'Hide'} aria-pressed={track.hidden} onClick={() => cmd.setTrack(track.id, track.hidden ? 'Show track' : 'Hide track', { hidden: !track.hidden })}>{track.hidden ? <EyeOff size={13} /> : <Eye size={13} />}</IconButton>}
      <IconButton size="sm" label={track.locked ? 'Unlock track' : 'Lock track'} aria-pressed={track.locked} onClick={() => cmd.setTrack(track.id, track.locked ? 'Unlock track' : 'Lock track', { locked: !track.locked })}>{track.locked ? <Lock size={13} /> : <LockOpen size={13} />}</IconButton>
      <i className="tl-resize" onPointerDown={resize} aria-hidden />
    </div>
  );
});

/** The whole cut in miniature. Drag to move the view. */
function Overview({ seq, width: w }: { seq: Sequence; width: number }) {
  const { left, scale, set } = useEd('left', 'scale', 'set'), ref = useRef<HTMLDivElement>(null);
  const head = useHead((s) => s.settled), total = Math.max(seq.duration, left + w / scale), a = Math.max(0, left / total), b = Math.min(1, (left + w / scale) / total);
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const r = ref.current!.getBoundingClientRect(), f = (x: number) => ((x - r.left) / r.width) * total, start = f(e.clientX), inside = start >= left && start <= left + w / scale, from = inside ? left : start - w / scale / 2;
    e.currentTarget.setPointerCapture(e.pointerId);
    set({ left: clampLeft(from, scale, seq, w) });
    e.currentTarget.onpointermove = (m) => set({ left: clampLeft(from + f(m.clientX) - start, scale, seq, w) });
    e.currentTarget.onpointerup = (m) => { const el = m.currentTarget as HTMLElement; el.onpointermove = el.onpointerup = null; };
  };
  return <div className="tl-overview"><span className="mono quiet">{(seq.duration / fpsNumber(seq.fps)).toFixed(1)} s</span><div ref={ref} onPointerDown={down}><i style={{ left: `${a * 100}%`, width: `${Math.max(0.5, (b - a) * 100)}%` }} /><b style={{ left: `${(head / total) * 100}%` }} /></div></div>;
}
