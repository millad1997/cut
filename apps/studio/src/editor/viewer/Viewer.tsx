import { isPlatform, PLATFORMS, safeArea, timecode, type Platform, type Sequence } from '@cut/core';
import { ChartNoAxesColumn, ChevronFirst, ChevronLast, Expand, LoaderCircle, Pause, Play, Repeat, SkipBack, SkipForward, Smartphone, StepBack, StepForward, TriangleAlert, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useInsets } from '../../state/playback.ts';
import { Button, cx, IconButton, Popover } from '../../ui/index.tsx';
import { jumpToEdit, setIn, setOut } from '../commands.ts';
import { player, usePreview } from '../engine/player.ts';
import { parseTime } from '../logic/parse.ts';
import { focusField } from '../nav.ts';
import { useEd, useEditor, useHead, useSequence, type Overlay, type ViewSize } from '../state.ts';
import { useSize } from '../useSize.ts';
import { Handles } from './Handles.tsx';
import { Scopes } from './Scopes.tsx';
import { CompareBar, Sides, useComparable } from './Sides.tsx';
import { SuggestionBar } from '../direct/Direct.tsx';
import { pickAt } from './pick.ts';

export const PHONE_WIDTH = 360;
const MARGIN = 14;

export function Viewer() {
  const seq = useSequence(), view = useEditor((s) => s.view), scopes = useEditor((s) => s.scopes), compare = useEditor((s) => s.compare), whole = useComparable();
  const stage = useRef<HTMLDivElement>(null), room = useSize(stage);
  const size = seq ? sizeOf(seq, view, room) : { w: 0, h: 0 }, k = seq ? size.w / seq.width : 1, against = whole?.sequences[seq?.id ?? ''];
  if (!seq) return null;
  const edit = () => { const c = seq.tracks.flatMap((t) => t.clips).find((x) => x.id === useEditor.getState().selection[0]); if (c?.kind === 'text' || c?.kind === 'caption') focusField('text'); };
  return (
    <div className="ed-viewer" id="viewer">
      {compare ? <CompareBar seq={seq} /> : <SuggestionBar />}
      <div className="stage" ref={stage} onPointerDown={(e) => { if (e.button === 0) pickAt(e.clientX, e.clientY); }} onDoubleClick={edit}>
        {compare && whole && against ? room.w > 0 && <Sides p={whole} seq={against} c={compare} room={room} /> : <Picture key={seq.id} seq={seq} size={size} k={k} phone={view === 'phone'} />}
        <StageNotes />
        {scopes && !compare && <Scopes />}
      </div>
      <Transport seq={seq} scale={k} />
    </div>
  );
}
function Picture({ seq, size, k, phone }: { seq: Sequence; size: { w: number; h: number }; k: number; phone: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null), overlay = useEditor((s) => s.overlay), pipette = useEditor((s) => s.pipette);
  useEffect(() => { const p = player(); p.attach(canvas.current); return () => p.attach(null); }, []);
  useEffect(() => { const r = Math.min(2, devicePixelRatio || 1); player().resize(Math.round(size.w * r), Math.round(size.h * r)); }, [size.w, size.h]);
  return (
    <div className={cx('picture', phone && 'as-phone')} style={{ width: size.w, height: size.h }}>
      <canvas ref={canvas} data-testid="preview" role="img" aria-label="Preview of the current frame" />
      <SafeAreas seq={seq} overlay={overlay} k={k} />
      {pipette ? <button type="button" className="pipette" aria-label="Click something that should be grey or white" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { const c = canvas.current!, r = c.getBoundingClientRect(); pipette(...average(c, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height)); }} /> : <Handles k={k} />}
    </div>
  );
}
/** Mean colour of a few pixels around a point, so noise in one of them does not decide. */
function average(c: HTMLCanvasElement, u: number, v: number): [number, number, number] {
  const n = 7, t = document.createElement('canvas'), x = t.getContext('2d')!, sum = [0, 0, 0];
  t.width = t.height = n;
  x.drawImage(c, Math.round(u * c.width - n / 2), Math.round(v * c.height - n / 2), n, n, 0, 0, n, n);
  const d = x.getImageData(0, 0, n, n).data;
  for (let i = 0; i < d.length; i += 4) for (let j = 0; j < 3; j++) sum[j] += d[i + j] / (n * n);
  return sum as [number, number, number];
}
function sizeOf(seq: Sequence, view: ViewSize, room: { w: number; h: number }): { w: number; h: number } {
  const ratio = seq.width / seq.height, fit = Math.max(40, Math.min(room.w - MARGIN * 2, (room.h - MARGIN * 2) * ratio));
  const w = view === 'fit' ? fit : view === 'phone' ? (ratio < 1 ? PHONE_WIDTH : Math.min(PHONE_WIDTH * 2, fit)) : seq.width * view / (devicePixelRatio || 1);
  return { w: Math.round(w), h: Math.round(w / ratio) };
}

/** What an app covers, or the title-safe margin. Only a guide on screen; the renderer knows nothing of it. */
function SafeAreas({ seq, overlay, k }: { seq: Sequence; overlay: Overlay; k: number }) {
  if (overlay === 'none') return null;
  if (overlay === 'title' || seq.width >= seq.height) { const a = safeArea('other', seq.width, seq.height); return <div className="safe" aria-hidden><i className="safe-line" style={{ left: a.x * k, top: a.y * k, width: a.w * k, height: a.h * k }} /></div>; }
  return <AppOverlay platform={overlay} seq={seq} k={k} />;
}
function AppOverlay({ platform, seq, k }: { platform: Platform; seq: Sequence; k: number }) {
  const p = PLATFORMS[platform], at = useInsets(platform), kx = (seq.width / p.width) * k, ky = (seq.height / p.height) * k, rail = p.overlay.find((o) => o.kind === 'rail');
  return (
    <div className="safe" aria-hidden>
      <i className="cover" style={{ left: 0, top: 0, width: '100%', height: at.top * ky }}><span>{p.name.replace(/^(Instagram|YouTube) /, '')} header</span></i>
      <i className="cover" style={{ left: 0, bottom: 0, width: (p.width - at.right) * kx, height: at.bottom * ky }}><span>Caption and account</span></i>
      {rail && <i className="cover" style={{ right: 0, top: rail.y * ky, width: at.right * kx, bottom: 0 }}><span>Buttons</span></i>}
      <i className="safe-line" style={{ left: p.safe.left * kx, top: at.top * ky, width: (p.width - p.safe.left - at.right) * kx, height: (p.height - at.top - at.bottom) * ky }} />
    </div>
  );
}

function StageNotes() {
  const { waiting, warnings, noProxy, offline, replaced, sound, soundProblem } = usePreview(), playing = useHead((s) => s.rate !== 0), refused = useEditor((s) => (s.onTimeline ? null : s.refused));
  const comparing = useEditor((s) => !!s.compare);
  const notes = [
    ...(refused ? [refused] : []), ...offline.map((n) => `“${n}” is not where it used to be, so an export would be missing it. Relink it on the project page.`), ...replaced.map((n) => `“${n}” was replaced by another version on disk. This shows the old one. Choose which to use on the project page.`), ...warnings,
    ...(playing && noProxy.length ? [`${noProxy.length === 1 ? `“${noProxy[0]}” has` : `${noProxy.length} recordings have`} no light copy yet, so playback shows single frames of it. Exports are not affected.`] : []),
    ...(sound === 'failed' ? [`No sound: ${soundProblem}`] : []),
  ];
  return <>{waiting && !playing && !comparing && <span className="stage-wait" role="status"><LoaderCircle size={13} className="spin" aria-hidden />Loading the exact frame</span>}
    {notes.length > 0 && <div className="stage-notes" role="status">{notes.slice(0, 3).map((n) => <p key={n}><TriangleAlert size={13} aria-hidden />{n}</p>)}{sound === 'failed' && <button type="button" className="link" onClick={() => player().retrySound()}>Try the sound again</button>}</div>}</>;
}

function Clock({ seq }: { seq: Sequence }) {
  const frame = useHead((s) => s.frame), ref = useRef<HTMLInputElement>(null), [typing, setTyping] = useState(false);
  const go = (text: string) => { setTyping(false); const f = parseTime(text, seq); if (f !== null) player().seek(f); };
  return (
    <div className="clock mono">
      {typing ? <input ref={ref} autoFocus aria-label="Go to time" defaultValue={timecode(frame, seq.fps).slice(3)} onFocus={(e) => e.target.select()} onBlur={() => setTyping(false)} onKeyDown={(e) => { if (e.key === 'Enter') go(e.currentTarget.value); if (e.key === 'Escape') setTyping(false); e.stopPropagation(); }} />
        : <button type="button" data-testid="clock" title="Minutes, seconds, frames. Click to type a time" onClick={() => { player().pause(); setTyping(true); }}>{timecode(frame, seq.fps).slice(3)}</button>}
      <span className="quiet">{timecode(seq.duration, seq.fps).slice(3)}</span>
    </div>
  );
}
const VIEWS: { value: string; label: string }[] = [{ value: 'fit', label: 'Fit' }, { value: 'phone', label: 'Phone size' }, { value: '0.5', label: '50%' }, { value: '1', label: '100%' }, { value: '2', label: '200%' }];
function Transport({ seq, scale }: { seq: Sequence; scale: number }) {
  const rate = useHead((s) => s.rate), { loop, view, overlay, scopes, set, range } = useEd('loop', 'view', 'overlay', 'scopes', 'set', 'range'), { sound, quality } = usePreview();
  const guide = useRef<HTMLButtonElement>(null), [guides, setGuides] = useState(false), p = player();
  const tall = seq.height > seq.width;
  return (
    <div className="ed-transport">
      <div className="ed-transport-side">
        <Clock seq={seq} />
        {sound === 'updating' || sound === 'loading' ? <span className="ed-chip" role="status"><LoaderCircle size={12} className="spin" aria-hidden />{sound === 'loading' ? 'Mixing sound' : 'Updating sound'}</span> : sound === 'failed' ? <span className="ed-chip warn"><VolumeX size={12} aria-hidden />No sound</span> : null}
        {rate !== 0 && rate !== 1 && <span className="ed-chip mono">{rate}×</span>}
        {rate !== 0 && quality < 1 && <span className="ed-chip" title="The preview is drawn smaller so playback stays smooth. Exports are always full size.">Preview {Math.round(quality * 100)}%</span>}
      </div>
      <div className="ed-transport-main">
        <IconButton size="sm" className="roomy" label="Set in point (I)" onClick={setIn} aria-pressed={range.in !== null}><ChevronFirst size={16} /></IconButton>
        <IconButton size="sm" className="roomier" label="Previous edit (Up)" onClick={() => jumpToEdit(-1)}><SkipBack size={14} /></IconButton>
        <IconButton size="sm" label="One frame back (Left)" onClick={() => { p.pause(); p.seek(p.frame - 1); }}><StepBack size={14} /></IconButton>
        <IconButton className="play" tone="light" label={rate ? 'Pause (Space)' : 'Play (Space)'} onClick={() => p.toggle()}>{rate ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</IconButton>
        <IconButton size="sm" label="One frame forward (Right)" onClick={() => { p.pause(); p.seek(p.frame + 1); }}><StepForward size={14} /></IconButton>
        <IconButton size="sm" className="roomier" label="Next edit (Down)" onClick={() => jumpToEdit(1)}><SkipForward size={14} /></IconButton>
        <IconButton size="sm" className="roomy" label="Set out point (O)" onClick={setOut} aria-pressed={range.out !== null}><ChevronLast size={16} /></IconButton>
      </div>
      <div className="ed-transport-side end">
        <IconButton size="sm" className="roomier" label="Loop (Shift+Space)" aria-pressed={loop} onClick={() => set({ loop: !loop })}><Repeat size={14} /></IconButton>
        <IconButton size="sm" className="roomy" label="Colour scopes" aria-pressed={scopes} onClick={() => set({ scopes: !scopes })}><ChartNoAxesColumn size={14} /></IconButton>
        <Button ref={guide} size="sm" tone="plain" aria-pressed={overlay !== 'none'} title="App overlays and safe areas (G)" onClick={() => setGuides((g) => !g)}><Smartphone size={13} /><span className="when-wide">Guides</span></Button>
        {guides && <Popover anchor={guide} align="end" label="Guides" onClose={() => setGuides(false)}><GuideMenu tall={tall} onDone={() => setGuides(false)} /></Popover>}
        <select className="select sm" aria-label="Preview size" value={String(view)} title={`Showing at ${Math.round(scale * (devicePixelRatio || 1) * 100)}%`} onChange={(e) => set({ view: ['fit', 'phone'].includes(e.target.value) ? (e.target.value as ViewSize) : Number(e.target.value) })}>{VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select>
        <IconButton size="sm" label="Full screen (F)" onClick={toggleFullscreen}><Expand size={14} /></IconButton>
      </div>
    </div>
  );
}
function GuideMenu({ tall, onDone }: { tall: boolean; onDone(): void }) {
  const { overlay, set } = useEd('overlay', 'set');
  const options: { value: Overlay; label: string }[] = [{ value: 'none', label: 'No guides' }, ...(tall ? (['tiktok', 'reels', 'shorts'] as const).map((v) => ({ value: v, label: PLATFORMS[v].name })) : []), { value: 'title', label: 'Title-safe margin' }];
  return <div className="menu" role="menu">{options.map((o) => <button key={o.value} type="button" role="menuitemradio" aria-checked={overlay === o.value} onClick={() => { set({ overlay: o.value }); onDone(); }}><span className="tick">{overlay === o.value ? '✓' : ''}</span>{o.label}</button>)}
    {overlay !== 'none' && overlay !== 'title' && isPlatform(overlay) && <p className="menu-note">{PLATFORMS[overlay].note}</p>}</div>;
}
export function toggleFullscreen(): void {
  const el = document.getElementById('viewer');
  if (document.fullscreenElement) void document.exitFullscreen(); else void el?.requestFullscreen().catch(() => undefined);
}
