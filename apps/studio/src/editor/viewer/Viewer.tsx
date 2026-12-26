import { fpsNumber, isPlatform, PLATFORMS, safeArea, timecode, type Platform, type Sequence } from '@cut/core';
import { ChartNoAxesColumn, ChevronFirst, ChevronLast, Expand, LoaderCircle, Pause, Play, Repeat, SkipBack, SkipForward, Smartphone, StepBack, StepForward, TriangleAlert, VolumeX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useInsets } from '../../state/playback.ts';
import { Button, cx, IconButton, Popover } from '../../ui/index.tsx';
import { jumpToEdit, select, setIn, setOut } from '../commands.ts';
import { player, usePreview } from '../engine/player.ts';
import { focusField } from '../nav.ts';
import { currentProject, useEditor, useHead, useSequence, type Overlay, type ViewSize } from '../state.ts';
import { useSize } from '../useSize.ts';
import { Handles } from './Handles.tsx';
import { Scopes } from './Scopes.tsx';
import { clipAt } from './stage.ts';

export const PHONE_WIDTH = 360;
const MARGIN = 14;

export function Viewer() {
  const seq = useSequence(), view = useEditor((s) => s.view), overlay = useEditor((s) => s.overlay), scopes = useEditor((s) => s.scopes);
  const stage = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), room = useSize(stage);
  useEffect(() => { const p = player(); p.attach(canvas.current); return () => p.attach(null); }, [seq?.id]);
  const size = seq ? sizeOf(seq, view, room) : { w: 0, h: 0 }, k = seq ? size.w / seq.width : 1;
  useEffect(() => { const r = Math.min(2, devicePixelRatio || 1); player().resize(Math.round(size.w * r), Math.round(size.h * r)); }, [size.w, size.h]);
  if (!seq) return null;
  const pick = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const p = currentProject(), r = canvas.current!.getBoundingClientRect(), x = (e.clientX - r.left) / k, y = (e.clientY - r.top) / k;
    if (!p) return;
    const id = x < 0 || y < 0 || x > seq.width || y > seq.height ? null : clipAt(p, seq, useHead.getState().frame, x, y, player().host);
    select(id ? [id] : []);
  };
  const edit = () => { const c = seq.tracks.flatMap((t) => t.clips).find((x) => x.id === useEditor.getState().selection[0]); if (c?.kind === 'text' || c?.kind === 'caption') focusField('text'); };
  return (
    <div className="ed-viewer" id="viewer">
      <div className="stage" ref={stage} onPointerDown={pick} onDoubleClick={edit}>
        <div className={cx('picture', view === 'phone' && 'as-phone')} style={{ width: size.w, height: size.h }}>
          <canvas ref={canvas} data-testid="preview" role="img" aria-label="Preview of the current frame" />
          <SafeAreas seq={seq} overlay={overlay} k={k} />
          <Handles k={k} />
        </div>
        <StageNotes />
        {scopes && <Scopes />}
      </div>
      <Transport seq={seq} scale={k} />
    </div>
  );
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
  const { waiting, warnings, noProxy, sound, soundProblem } = usePreview(), playing = useHead((s) => s.rate !== 0), refused = useEditor((s) => (s.onTimeline ? null : s.refused));
  const notes = [
    ...(refused ? [refused] : []), ...warnings,
    ...(playing && noProxy.length ? [`${noProxy.length === 1 ? `“${noProxy[0]}” has` : `${noProxy.length} recordings have`} no light copy yet, so playback shows single frames of it. Exports are not affected.`] : []),
    ...(sound === 'failed' ? [`No sound: ${soundProblem}`] : []),
  ];
  return <>{waiting && !playing && <span className="stage-wait" role="status"><LoaderCircle size={13} className="spin" aria-hidden />Loading the exact frame</span>}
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
/** Accepts 1:04:12 (minutes, seconds, frames), 4:12 (seconds, frames), 4.5 (seconds) and 130f. */
export function parseTime(text: string, seq: Sequence): number | null {
  const t = text.trim(), fps = fpsNumber(seq.fps);
  if (/^\d+f$/i.test(t)) return parseInt(t, 10);
  if (/^\d+(\.\d+)?s?$/.test(t)) return Math.round(parseFloat(t) * fps);
  const parts = t.split(/[:.;]/).map(Number);
  if (!parts.length || parts.length > 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [f = 0, s = 0, m = 0, h = 0] = parts.reverse();
  return Math.round((h * 3600 + m * 60 + s) * Math.round(fps) + f);
}

const VIEWS: { value: string; label: string }[] = [{ value: 'fit', label: 'Fit' }, { value: 'phone', label: 'Phone size' }, { value: '0.5', label: '50%' }, { value: '1', label: '100%' }, { value: '2', label: '200%' }];
function Transport({ seq, scale }: { seq: Sequence; scale: number }) {
  const rate = useHead((s) => s.rate), { loop, view, overlay, scopes, set, range } = useEditor(), { sound, quality } = usePreview();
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
        <IconButton size="sm" label="Set in point (I)" onClick={setIn} aria-pressed={range.in !== null}><ChevronFirst size={16} /></IconButton>
        <IconButton size="sm" label="Previous edit (Up)" onClick={() => jumpToEdit(-1)}><SkipBack size={14} /></IconButton>
        <IconButton size="sm" label="One frame back (Left)" onClick={() => { p.pause(); p.seek(p.frame - 1); }}><StepBack size={14} /></IconButton>
        <IconButton className="play" tone="light" label={rate ? 'Pause (Space)' : 'Play (Space)'} onClick={() => p.toggle()}>{rate ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</IconButton>
        <IconButton size="sm" label="One frame forward (Right)" onClick={() => { p.pause(); p.seek(p.frame + 1); }}><StepForward size={14} /></IconButton>
        <IconButton size="sm" label="Next edit (Down)" onClick={() => jumpToEdit(1)}><SkipForward size={14} /></IconButton>
        <IconButton size="sm" label="Set out point (O)" onClick={setOut} aria-pressed={range.out !== null}><ChevronLast size={16} /></IconButton>
      </div>
      <div className="ed-transport-side end">
        <IconButton size="sm" label="Loop (Shift+Space)" aria-pressed={loop} onClick={() => set({ loop: !loop })}><Repeat size={14} /></IconButton>
        <IconButton size="sm" label="Colour scopes" aria-pressed={scopes} onClick={() => set({ scopes: !scopes })}><ChartNoAxesColumn size={14} /></IconButton>
        <Button ref={guide} size="sm" tone="plain" aria-pressed={overlay !== 'none'} title="App overlays and safe areas (G)" onClick={() => setGuides((g) => !g)}><Smartphone size={13} /><span className="when-wide">Guides</span></Button>
        {guides && <Popover anchor={guide} align="end" label="Guides" onClose={() => setGuides(false)}><GuideMenu tall={tall} onDone={() => setGuides(false)} /></Popover>}
        <select className="select sm" aria-label="Preview size" value={String(view)} title={`Showing at ${Math.round(scale * (devicePixelRatio || 1) * 100)}%`} onChange={(e) => set({ view: ['fit', 'phone'].includes(e.target.value) ? (e.target.value as ViewSize) : Number(e.target.value) })}>{VIEWS.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}</select>
        <IconButton size="sm" label="Full screen (F)" onClick={toggleFullscreen}><Expand size={14} /></IconButton>
      </div>
    </div>
  );
}
function GuideMenu({ tall, onDone }: { tall: boolean; onDone(): void }) {
  const { overlay, set } = useEditor();
  const options: { value: Overlay; label: string }[] = [{ value: 'none', label: 'No guides' }, ...(tall ? (['tiktok', 'reels', 'shorts'] as const).map((v) => ({ value: v, label: PLATFORMS[v].name })) : []), { value: 'title', label: 'Title-safe margin' }];
  return <div className="menu" role="menu">{options.map((o) => <button key={o.value} type="button" role="menuitemradio" aria-checked={overlay === o.value} onClick={() => { set({ overlay: o.value }); onDone(); }}><span className="tick">{overlay === o.value ? '✓' : ''}</span>{o.label}</button>)}
    {overlay !== 'none' && overlay !== 'title' && isPlatform(overlay) && <p className="menu-note">{PLATFORMS[overlay].note}</p>}</div>;
}
export function toggleFullscreen(): void {
  const el = document.getElementById('viewer');
  if (document.fullscreenElement) void document.exitFullscreen(); else void el?.requestFullscreen().catch(() => undefined);
}
