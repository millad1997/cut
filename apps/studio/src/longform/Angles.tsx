/** Several recordings of one event: put on one clock by their sound, cut to whoever talks, and changed by hand for any stretch. */
import { clipEnd, framesToSec, type Job, type Project, type VideoClip } from '@cut/core';
import { replan } from '@cut/footage/long/angles/switch.ts';
import { covers, editLongform, longform, mastersOf, secondAt, setAngle, toAngle, toEvent, type AngleGroup, type MasterInfo } from '@cut/footage/long/model.ts';
import { Pause, Play, Scissors, Undo2, Volume2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { url } from '../api.ts';
import { clock, clockTenths, plural } from '../lib/format.ts';
import { to } from '../router.ts';
import { isActive, useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, Checkbox, cx, Note } from '../ui/index.tsx';
import { longApi } from './api.ts';
import { change, recordings, useLong } from './state.ts';

/** Angles are told apart by lightness and by number, never by colour alone. */
const TONE = ['#c9c9c9', '#8d8d8d', '#e9b9a9', '#6a6a6a', '#b0876d', '#a5b4bd'];
export function Angles({ project, jobs }: { project: Project; jobs: Job[] }) {
  const groups = Object.values(longform(project).groups), finding = jobs.find((j) => j.input.task === 'angles' && isActive(j)), last = jobs.find((j) => j.input.task === 'angles' && !isActive(j)), [open, setOpen] = useState<string | null>(null), g = groups.find((x) => x.id === open) ?? groups[0];
  const find = async () => { try { useJobs.getState().put(await longApi.angles(project.id)); } catch (e) { toastError(e, 'The recordings were not compared.'); } };
  const notes = (last?.result?.notes as string[] | undefined) ?? [];
  if (!g) return (
    <div className="lf-none"><div className="empty"><h3>Did several cameras or microphones record the same thing?</h3><p>CUT compares what they heard, lines them up to a fraction of a frame, and corrects clocks that ran a little fast or slow. Then the picture follows whoever talks.</p>
      <Button tone="film" size="lg" busy={!!finding} disabled={recordings(project).length < 2} onClick={() => void find()}>Find recordings of the same event</Button>{recordings(project).length < 2 && <p>There is only one recording in this project.</p>}{notes.map((n) => <Note key={n}>{n}</Note>)}</div></div>
  );
  return (
    <div className="lf-angles">
      {groups.length > 1 && <div className="platforms" role="group" aria-label="Events">{groups.map((x) => <button key={x.id} type="button" aria-pressed={x.id === g.id} onClick={() => setOpen(x.id)}>{x.name}</button>)}</div>}
      <Group key={g.id} project={project} g={g} onFind={() => void find()} finding={!!finding} notes={notes} />
    </div>
  );
}

function Group({ project, g, onFind, finding, notes }: { project: Project; g: AngleGroup; onFind(): void; finding: boolean; notes: string[] }) {
  const m = mastersOf(project).find((x) => x.info.groupId === g.id), [busy, setBusy] = useState(false);
  const build = async () => { setBusy(true); try { await longApi.master(project.id, { groupId: g.id }); await useProject.getState().refresh(); } catch (e) { toastError(e, 'The angles were not put together.'); } finally { setBusy(false); } };
  return (
    <>
      {m ? <Switcher project={project} g={g} m={m} /> : <div className="lf-angles-open"><h2>{plural(g.angles.length, 'recording')} of one event</h2><p>They are on one clock now. The sound comes from “{project.assets[g.soundId]?.name}”, the clearest of them.</p><Button tone="film" size="lg" busy={busy} onClick={() => void build()}>Cut between the angles</Button></div>}
      <section className="lf-block lf-sync" aria-label="How well they fit"><header><h3>How they fit together</h3><Button size="sm" tone="plain" busy={finding} onClick={onFind}>Compare again</Button></header>
        <table><thead><tr><th>Recording</th><th>Starts</th><th>Clock</th><th>Off by at most</th><th>Shows</th><th>Sound</th></tr></thead><tbody>{g.angles.map((a, i) => { const at = -toEvent(a, 0), ppm = Math.round((a.rate - 1) * 1e6); return <tr key={a.assetId}><td><i style={{ background: TONE[i % TONE.length] }} aria-hidden />{i + 1}. {a.label}</td><td className="mono">{a.assetId === g.refId ? 'sets the clock' : `${Math.abs(at).toFixed(3)} s ${at > 0 ? 'earlier' : 'later'}`}</td><td className="mono">{ppm ? `${Math.abs(ppm)} millionths ${ppm > 0 ? 'fast' : 'slow'}, corrected` : 'even'}</td><td className="mono">{a.assetId === g.refId ? '–' : `${a.errorMs.toFixed(1)} ms`}</td><td>{a.wide ? 'Everybody' : Object.keys(a.shows).map((v) => voice(project, g, v)).join(', ') || 'Nobody CUT recognised'}</td><td>{a.assetId === g.soundId ? <span className="lf-sound"><Volume2 size={13} aria-hidden />In use</span> : `${Math.max(0, a.sound.voiceDb - a.sound.floorDb)} dB above noise`}</td></tr>; })}</tbody></table>
        {notes.map((n) => <p key={n} className="quiet">{n}</p>)}
      </section>
    </>
  );
}
const voice = (p: Project, g: AngleGroup, id: string): string => { const t = p.assets[g.soundId]?.transcriptId; return (t && p.transcripts[t]?.speakers[id]?.label) || 'Someone'; };

function Switcher({ project, g, m }: { project: Project; g: AngleGroup; m: { sequence: Project['sequences'][string]; info: MasterInfo } }) {
  const { sequence: seq, info } = m, sound = g.angles.find((a) => a.assetId === info.assetId)!, videos = useRef(new Map<string, HTMLVideoElement>()), screen = useRef<HTMLCanvasElement>(null), head = useRef<HTMLDivElement>(null), strip = useRef<HTMLDivElement>(null), audio = useRef<HTMLAudioElement>(null), [playing, setPlaying] = useState(false), [frame, setFrame] = useState(0), [mark, setMark] = useState<[number, number] | null>(null), at = useRef(0), dirty = useRef(true);
  const shots = useMemo(() => (seq.tracks.find((t) => t.id === info.pictureTrack)?.clips ?? []).filter((c): c is VideoClip => c.kind === 'video'), [seq, info.pictureTrack]), fps = seq.fps, now = shots.find((c) => frame >= c.start && frame < clipEnd(c)), seen = g.angles.filter((a) => project.assets[a.assetId]?.video);
  const state = useRef({ seq, info, shots, g, sound }); state.current = { seq, info, shots, g, sound };
  // One clock: the master's sound. The pictures of all angles are pulled to it, exactly as the export places them.
  const event = (f: number) => { const s = state.current, sec = secondAt(s.seq, s.info, f); return sec === null ? null : toEvent(s.sound, sec); };
  const pull = (f: number, hard: boolean) => { const e = event(f); if (e === null) return; for (const a of state.current.g.angles) { const v = videos.current.get(a.assetId); if (!v) continue; const want = toAngle(a, e); if (hard || Math.abs(v.currentTime - want) > 0.09) v.currentTime = Math.max(0, want); v.playbackRate = a.rate; } };
  const paint = () => { dirty.current = false; const s = state.current, c = screen.current, shot = s.shots.find((x) => at.current >= x.start && at.current < clipEnd(x)), v = shot && videos.current.get(shot.assetId); if (c && v && v.readyState >= 2) { const x = c.getContext('2d')!, k = Math.max(c.width / v.videoWidth, c.height / v.videoHeight); x.drawImage(v, (c.width - v.videoWidth * k) / 2, (c.height - v.videoHeight * k) / 2, v.videoWidth * k, v.videoHeight * k); } if (head.current && strip.current) head.current.style.transform = `translateX(${(at.current / s.seq.duration) * strip.current.clientWidth}px)`; };
  useEffect(() => { dirty.current = true; }, [shots, frame]);
  const show = (f: number) => { at.current = Math.max(0, Math.min(seq.duration - 1, Math.round(f))); setFrame(at.current); };
  const go = (f: number) => { show(f); const el = audio.current; if (el) el.currentTime = secondAt(seq, info, at.current) ?? 0; pull(at.current, true); };
  useEffect(() => { let raf = 0; const loop = () => { const el = audio.current, s = state.current; if (el && !el.paused) { const clips = s.seq.tracks.find((t) => t.id === s.info.soundTrack)?.clips ?? [], c = clips.find((x) => x.kind === 'audio' && el.currentTime >= x.sourceIn - 0.02 && el.currentTime < x.sourceIn + framesToSec(x.duration, s.seq.fps) - 0.01); if (c?.kind === 'audio') { at.current = c.start + Math.floor(((el.currentTime - c.sourceIn) * s.seq.fps.num) / s.seq.fps.den + 1e-6); setFrame((f) => (f === at.current ? f : at.current)); pull(at.current, false); } else { const next = clips.find((x) => x.kind === 'audio' && x.sourceIn > el.currentTime); if (next?.kind === 'audio') { el.currentTime = next.sourceIn; } else el.pause(); } } if (dirty.current || (el && !el.paused)) paint(); raf = requestAnimationFrame(loop); }; raf = requestAnimationFrame(loop); return () => cancelAnimationFrame(raf); }, []);
  useEffect(() => { for (const v of videos.current.values()) if (playing) void v.play().catch(() => {}); else v.pause(); if (!playing) pull(at.current, true); }, [playing]);
  const toggle = () => { const el = audio.current; if (!el) return; if (el.paused) { if (Math.abs((secondAt(seq, info, at.current) ?? 0) - el.currentTime) > 0.2) el.currentTime = secondAt(seq, info, at.current) ?? 0; void el.play(); } else el.pause(); };
  const span: [number, number] = mark && mark[1] - mark[0] > 2 ? mark : now ? [now.start, clipEnd(now)] : [0, seq.duration], choose = (id: string) => { if (change('Choose an angle', (d) => setAngle(d, seq.id, span[0], span[1], id))) setMark(null); };
  useEffect(() => {
    const key = (e: KeyboardEvent) => { const el = e.target as HTMLElement; if (e.metaKey || e.ctrlKey || e.altKey || el.closest?.('input, textarea, select, dialog, [popover]')) return; if (e.key === ' ' && !el.closest?.('button, a')) { e.preventDefault(); toggle(); } const n = Number(e.key); if (n >= 1 && n <= seen.length) { e.preventDefault(); choose(seen[n - 1].assetId); } if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); go(at.current + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 25 : 1)); } if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const c = [...shots.map((x) => x.start), seq.duration - 1], t = e.key === 'ArrowUp' ? c.findLast((x) => x < at.current) : c.find((x) => x > at.current); if (t !== undefined) go(t); } };
    addEventListener('keydown', key); return () => removeEventListener('keydown', key);
  });
  const x2f = (e: { clientX: number }) => { const r = strip.current!.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * seq.duration); }, own = g.overrides.length, off = (a: (typeof seen)[number]) => { const e0 = event(span[0]), e1 = event(span[1] - 1), [c0, c1] = covers(project, a); return e0 === null || e1 === null || e0 < c0 - 0.02 || e1 > c1 + 0.02; };
  const option = (patch: Partial<AngleGroup['options']>) => change('Change how angles are cut', (d) => { Object.assign(editLongform(d).groups[g.id].options, patch); replan(d, seq.id); });
  return (
    <section className="lf-switch" aria-label="Cut between angles">
      <div className="lf-switch-top" style={{ '--n': Math.min(4, Math.max(2, seen.length)) } as React.CSSProperties}>
        <div className="lf-screen"><canvas ref={screen} width={seq.width > 1280 ? 1280 : seq.width} height={Math.round(((seq.width > 1280 ? 1280 : seq.width) * seq.height) / seq.width)} aria-label="The master" /><div className="lf-screen-bar"><Button size="sm" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={14} /> : <Play size={14} />}</Button><span className="mono">{clockTenths(framesToSec(frame, fps))} of {clock(framesToSec(seq.duration, fps))}</span><span className="quiet clamp-1">{now?.name}{now?.beat ? `. ${now.beat}` : ''}</span></div></div>
        <div className="lf-multi" role="group" aria-label="Choose the angle">{seen.map((a, i) => <button key={a.assetId} type="button" className={cx(now?.assetId === a.assetId && 'on')} disabled={off(a)} aria-pressed={now?.assetId === a.assetId} title={off(a) ? 'This camera was not recording here' : `Show this angle (${i + 1})`} onClick={() => choose(a.assetId)}><video ref={(el) => { if (el) videos.current.set(a.assetId, el); else videos.current.delete(a.assetId); }} src={url.file(project.id, project.assets[a.assetId].derived.proxy ?? '')} muted playsInline preload="auto" onSeeked={() => { dirty.current = true; }} onLoadedData={() => { dirty.current = true; pull(at.current, true); }} /><span><kbd>{i + 1}</kbd>{a.label}</span></button>)}</div>
      </div>
      <audio ref={audio} src={url.file(project.id, project.assets[info.assetId].derived.audio ?? '')} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
      <div className="lf-shots" ref={strip} onPointerDown={(e) => { const f = x2f(e); go(f); setMark(null); const move = (q: PointerEvent) => { const z = x2f(q); setMark(Math.abs(z - f) > seq.duration / 300 ? [Math.min(f, z), Math.max(f, z)] : null); }, up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); }; addEventListener('pointermove', move); addEventListener('pointerup', up); }}>
        {shots.map((c) => { const i = g.angles.findIndex((a) => a.assetId === c.assetId); return <i key={c.id} className={cx(c === now && 'on')} style={{ left: `${(c.start / seq.duration) * 100}%`, width: `${(c.duration / seq.duration) * 100}%`, top: `${4 + (i / g.angles.length) * 58}px`, height: `${58 / g.angles.length - 2}px`, background: TONE[i % TONE.length] }} title={`${c.name}. ${c.beat ?? 'You chose this angle'}`} />; })}
        {g.overrides.map((o) => { const f = (e: number) => { const s = toAngle(sound, e); let best = 0; for (const c of seq.tracks.find((t) => t.id === info.soundTrack)?.clips ?? []) if (c.kind === 'audio' && c.sourceIn <= s) best = Math.min(clipEnd(c), c.start + ((s - c.sourceIn) * fps.num) / fps.den); return best; }; return <b key={o.id} style={{ left: `${(f(o.from) / seq.duration) * 100}%`, width: `${(Math.max(2, f(o.to) - f(o.from)) / seq.duration) * 100}%` }} title="You chose this" />; })}
        {mark && <u style={{ left: `${(mark[0] / seq.duration) * 100}%`, width: `${((mark[1] - mark[0]) / seq.duration) * 100}%` }} />}
        <div className="lf-head" ref={head} aria-hidden />
      </div>
      <div className="lf-switch-do">
        <p>{mark && mark[1] - mark[0] > 2 ? <>A choice now applies to <b className="mono">{clockTenths(framesToSec(mark[0], fps))} to {clockTenths(framesToSec(mark[1], fps))}</b>.</> : <>A choice applies to the shot under the playhead. Drag over the strip to choose a stretch.</>} {plural(shots.length, 'shot')}, {(framesToSec(seq.duration, fps) / Math.max(1, shots.length)).toFixed(1)} s each on average.</p>
        <label className="lf-min">Shortest shot<select className="select" value={g.options.minShot} onChange={(e) => option({ minShot: Number(e.target.value) })}>{[1, 1.5, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n} s</option>)}</select></label>
        <Checkbox label="Show the listener now and then" checked={g.options.reactions} onChange={(v) => option({ reactions: v })} />
        <Button size="sm" disabled={!own} onClick={() => change('Let CUT choose the angles again', (d) => { editLongform(d).groups[g.id].overrides = []; replan(d, seq.id); })}><Undo2 size={13} />{own ? `Give ${plural(own, 'choice')} back` : 'No choices of yours'}</Button>
        <Button size="sm" onClick={() => useLong.getState().set({ view: 'full', assetId: info.assetId })}>Clean up and export</Button>
        <a className="btn plain sm" href={to.edit(project.id, seq.id)}><Scissors size={13} />Editor</a>
      </div>
    </section>
  );
}
