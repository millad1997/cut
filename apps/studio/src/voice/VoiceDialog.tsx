/** Putting a person's own voice in a cut: recorded while the picture plays, or added as a file. */
import type { Job, Project } from '@cut/core';
import { FileAudio, Mic, Play, RotateCcw, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, url, type Script, type VoiceoverRequest } from '../api.ts';
import { contentHash } from '../lib/content-hash.ts';
import { clock } from '../lib/format.ts';
import { defaultSettings } from '../project/ExportDialog.tsx';
import { markJobSeen } from '../project/JobList.tsx';
import type { Result } from '../project/model.ts';
import { useJobs, waitForJob } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx, Dialog, Field, Note, ProgressBar, Segmented } from '../ui/index.tsx';
import { fromFile, microphoneProblem, record, type Recording, type Take } from './recorder.ts';
import './voice.css';

type Phase = 'ready' | 'counting' | 'recording' | 'review' | 'placing' | 'done';
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function VoiceDialog({ project, r, onClose }: { project: Project; r: Result; onClose(): void }) {
  const { cut, sequence, file } = r, wide = sequence.width > sequence.height;
  const [script, setScript] = useState<Script | null>(null), [phase, setPhase] = useState<Phase>('ready'), [count, setCount] = useState(3), [problem, setProblem] = useState(''), [now, setNow] = useState(0);
  const [take, setTake] = useState<Take | null>(null), [picked, setPicked] = useState<VoiceoverRequest['place'] | null>(null), [original, setOriginal] = useState<VoiceoverRequest['original']>('lower'), [jobId, setJobId] = useState(''), [playing, setPlaying] = useState(false);
  const video = useRef<HTMLVideoElement>(null), audio = useRef<HTMLAudioElement>(null), meter = useRef<HTMLElement>(null), picker = useRef<HTMLInputElement>(null), recording = useRef<Recording | null>(null), lines = useRef<HTMLOListElement>(null), alive = useRef(true);
  const job = useJobs((s) => (jobId ? s.jobs[jobId] : undefined));
  /** Somebody already talks in this cut, so it has to be decided what happens to them. */
  const heard = useMemo(() => new Set([sequence.id, ...(sequence.openings?.variants.map((v) => v.sequenceId) ?? [])].flatMap((id) => project.sequences[id]?.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === 'audio' && c.enabled ? [project.assets[c.assetId]?.origin] : []))) ?? [])), [project, sequence]);
  const speech = heard.has('import'), narrated = heard.has('narration') || heard.has('voiceover');
  /** Spoken along with the picture, a take already has its timing. Anything else is laid out by the script, when there is one. */
  const place = picked ?? (take?.recorded && file ? 'whole' : script?.lines.length ? 'lines' : 'whole');

  useEffect(() => { api.script(project.id, cut.id).then(setScript, (e) => { setScript({ lines: [], seconds: 0 }); toastError(e, 'The script could not be read.'); }); }, [project.id, cut.id]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; recording.current?.cancel(); }; }, []);
  useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);
  // One clock for the words, the meter and the end of the film.
  useEffect(() => {
    if (phase !== 'recording' && !playing) return;
    let raf = requestAnimationFrame(function tick() {
      setNow(video.current?.currentTime ?? 0);
      if (meter.current && recording.current) meter.current.style.transform = `scaleX(${recording.current.level()})`;
      raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [phase, playing]);
  const line = script?.lines.findLastIndex((l) => l.from <= now + 0.15) ?? -1;
  useEffect(() => { if (phase === 'recording' || playing) lines.current?.children[Math.max(0, line)]?.scrollIntoView({ block: 'nearest' }); }, [line, phase, playing]);

  const begin = async () => {
    setProblem(''); setTake(null); setNow(0);
    let rec: Recording | null = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot record sound here. Open CUT at 127.0.0.1 in Chrome or Safari.');
      const ready = navigator.mediaDevices.getUserMedia({ audio: true }); // asks for permission before the count, not during it
      for (const t of (await ready).getTracks()) t.stop();
      setPhase('counting');
      for (const n of [3, 2, 1]) { setCount(n); await wait(650); if (!alive.current) return; }
      rec = await record();
      if (!alive.current) { rec.cancel(); return; }
      recording.current = rec;
      setPhase('recording');
      const v = video.current;
      if (v) { v.muted = true; v.currentTime = 0; await v.play().catch(() => {}); }
      rec.filmStarts();
    } catch (e) { rec?.cancel(); recording.current = null; setPhase('ready'); setProblem(microphoneProblem(e)); }
  };
  const finish = async () => {
    const rec = recording.current;
    if (!rec) return;
    recording.current = null;
    video.current?.pause();
    const t = await rec.stop();
    if (!alive.current) return;
    setTake(t); setPicked(null); setPhase('review'); setNow(0);
  };
  const choose = (f: File | undefined) => { if (!f) return; setProblem(''); setTake(fromFile(f)); setPicked(null); setPhase('review'); setNow(0); };
  const listen = () => {
    const a = audio.current, v = video.current;
    if (!a) return;
    if (!a.paused) { a.pause(); v?.pause(); return; }
    a.currentTime = take!.startsAt;
    if (v) { v.muted = true; v.currentTime = 0; void v.play().catch(() => {}); }
    void a.play().catch((e) => toastError(e, 'The recording could not be played.'));
  };
  const use = async () => {
    audio.current?.pause(); video.current?.pause();
    setPhase('placing'); setProblem('');
    try {
      const j = await api.voiceover(project.id, cut.id, take!.blob, take!.name, { place, startsAt: take!.recorded && place === 'whole' ? take!.startsAt : 0, original: speech ? original : 'keep', recorded: take!.recorded });
      useJobs.getState().put(j); setJobId(j.id);
      const end = await waitForJob(j.id);
      await useProject.getState().refresh();
      if (!alive.current) return;
      markJobSeen(j.id);
      if (end.state === 'done') setPhase('done'); else { setPhase('review'); if (end.state === 'failed') setProblem([end.error?.message, end.error?.hint].filter(Boolean).join(' ')); }
    } catch (e) { setPhase('review'); setProblem(e instanceof Error ? e.message : String(e)); }
  };
  const again = async () => { try { useJobs.getState().put(await api.render(project.id, { sequenceId: sequence.id, cutId: cut.id, settings: defaultSettings() })); onClose(); } catch (e) { toastError(e, 'The video was not started.'); } };
  const undo = async () => { await useProject.getState().undo(); setPhase('review'); setJobId(''); };

  const counting = phase === 'counting', live = phase === 'recording';
  const foot = phase === 'done' ? <><Button onClick={() => void undo()}>Undo</Button><Button onClick={onClose}>Close</Button><Button tone="light" onClick={() => void again()}>Make the video again</Button></>
    : phase === 'review' ? <><Button onClick={() => { setTake(null); setPhase('ready'); }}><RotateCcw size={14} />Start over</Button><Button tone="light" onClick={() => void use()}>Use it in this cut</Button></>
      : phase === 'placing' ? <><span className="voice-foot">You can close this. It goes on by itself.</span><Button onClick={onClose}>Close</Button></> : <Button onClick={onClose}>Cancel</Button>;
  return (
    <Dialog title={`Your voice in “${cut.name}”`} width={wide ? 1000 : 880} onClose={onClose} foot={foot}>
      <div className={cx('voice', wide && 'wide')}>
        <div className="voice-screen" style={{ aspectRatio: `${sequence.width} / ${sequence.height}` }}>
          {file ? <video ref={video} src={url.file(project.id, file.file)} muted playsInline preload="auto" aria-label={`${cut.name}, without sound`} onEnded={() => { if (playing) audio.current?.pause(); }} />
            : <img src={url.still(project.id, sequence.id, 0, 540, contentHash(project, sequence.id))} alt={`First frame of ${cut.name}`} />}
          {counting && <p className="voice-count" role="status">{count}</p>}
          {live && <p className="voice-on"><i aria-hidden />Recording</p>}
        </div>
        <div className="voice-side">
          {phase === 'done' ? <Placed job={job} /> : phase === 'placing' ? <Placing job={job} /> : (
            <>
              <div>
                <h3>{script?.lines.some((l) => !l.spoken) ? 'Words on screen, as a guide' : 'Script'}</h3>
                {!script ? <div className="skeleton" style={{ height: 160 }} aria-busy /> : script.lines.length ? (
                  <ol className="voice-script" ref={lines} tabIndex={0} aria-label="Script">{script.lines.map((l, i) => <li key={l.id} className={cx((live || playing) && i === line && 'now', (live || playing) && i < line && 'past')}><span className="mono">{clock(l.from)}</span>{l.text}</li>)}</ol>
                ) : <p className="quiet">This cut has no words of its own. Say what you like; it is placed as one piece.</p>}
              </div>
              {problem && <Note tone="error">{problem}</Note>}
              {(phase === 'ready' || counting || live) && (
                <div className="voice-record">
                  {live ? <Button tone="light" autoFocus onClick={() => void finish()}><Square size={13} fill="currentColor" />Stop</Button> : <Button tone="film" busy={counting} onClick={() => void begin()}>{!counting && <Mic size={15} />}Record</Button>}
                  {live ? <span className="bar voice-level" role="meter" aria-label="Loudness"><i ref={meter} /></span> : <><span className="quiet">or</span><Button disabled={counting} onClick={() => picker.current?.click()}><FileAudio size={14} />Add a recording</Button></>}
                  <input ref={picker} type="file" hidden accept="audio/*,video/*,.m4a,.aac,.flac,.opus" onChange={(e) => { choose(e.target.files?.[0]); e.target.value = ''; }} />
                  {!live && <p className="quiet">{file ? 'The picture plays without sound while you speak.' : 'Make the video first if you want to see it while you speak.'} Your recording stays on this computer.</p>}
                </div>
              )}
              {phase === 'review' && take && (
                <div className="voice-review">
                  <audio ref={audio} src={take.url} preload="auto" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)} />
                  <Button onClick={listen}>{playing ? <Square size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}{playing ? 'Stop' : take.recorded && file ? 'Play it with the picture' : `Play ${take.name}`}</Button>
                  {!!script?.lines.length && <Field label="Where it goes" hint={place === 'lines' ? 'Each line starts at the moment the script has it. CUT listens for the words to find them.' : take.recorded ? 'Exactly as you spoke it while the picture played.' : 'As one piece from the first frame.'}>{() => <Segmented label="Where it goes" value={place} options={[{ value: 'whole', label: take.recorded ? 'Keep my timing' : 'In one piece' }, { value: 'lines', label: 'Line by line' }]} onChange={setPicked} />}</Field>}
                  {speech && <Field label="People already talking in this cut">{() => <Segmented label="People already talking in this cut" value={original} options={[{ value: 'keep', label: 'As they are' }, { value: 'lower', label: 'Quieter' }, { value: 'off', label: 'Left out' }]} onChange={setOriginal} />}</Field>}
                  <p className="quiet">{narrated ? 'It takes the place of the narration.' : 'It gets its own track.'} {speech && original === 'keep' ? 'The subtitles stay with the people in the cut.' : 'The subtitles follow what you say.'} You can undo it.</p>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function Placing({ job }: { job?: Job }) {
  const doing = job?.stages.findLast((s) => s.state === 'running');
  return <div className="voice-wait" role="status"><h3>{doing?.label ?? 'Sending your recording'}</h3><ProgressBar value={job?.progress ?? null} label={doing?.label ?? 'Sending your recording'} /></div>;
}
function Placed({ job }: { job?: Job }) {
  const r = (job?.result ?? {}) as { placed?: string; pieces?: number; words?: number; subtitles?: 'all' | 'there' | 'none'; warnings?: string[] };
  const subtitles = r.subtitles === 'all' ? ' The subtitles now say what you said.' : r.subtitles === 'there' ? ' Where you speak, the subtitles say what you said.' : '';
  return (
    <div className="voice-wait">
      <h3>Your voice is in the cut.</h3>
      <p>{r.placed === 'lines' ? `${r.pieces === 1 ? 'One line was' : `${r.pieces} lines were`} placed where the script had them.` : 'It was placed as one piece.'}{subtitles} The finished video still has the old sound until you make it again.</p>
      {(r.warnings ?? []).map((w) => <Note key={w} tone="warn">{w}</Note>)}
    </div>
  );
}
