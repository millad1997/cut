import { flattenCaptions, fpsNumber, framesToSec, setCaptionText, type CaptionClip, type Project, type Sentence, type Sequence, type Track, type Transcript as Script } from '@cut/core';
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { clock } from '../../lib/format.ts';
import { toast } from '../../state/ui.ts';
import { Button, cx, Segmented } from '../../ui/index.tsx';
import { select } from '../commands.ts';
import { player } from '../engine/player.ts';
import { assertFree, lockReason, onTimeline } from '../logic/timeline.ts';
import { addWords, correctWord, missingRuns, placeWords, removeWords, speakingClips, wordAt } from '../logic/words.ts';
import { commit, preview, useEdited, useEditor, useHead, useSequence } from '../state.ts';
import { TextArea } from '../inspector/fields.tsx';

type Tab = 'words' | 'subtitles';
export function Transcript() {
  // Following a drag a moment late is fine here; holding the drag up is not.
  const p = useDeferredValue(useEdited()), seq = useDeferredValue(useSequence()), [tab, setTab] = useState<Tab | null>(null);
  const scripts = useMemo(() => (p && seq ? Object.values(p.transcripts).map((t) => ({ t, used: speakingClips(seq, t.assetId).length })).sort((a, b) => b.used - a.used) : []), [p?.transcripts, seq]);
  if (!p || !seq) return null;
  const captions = seq.tracks.filter((t) => t.kind === 'caption'), nested = flattenCaptions(p, seq.id).length;
  const now = tab ?? (scripts[0]?.used ? 'words' : captions.some((t) => t.clips.length) ? 'subtitles' : 'words');
  return (
    <div className="script">
      <div className="panel-bar"><Segmented size="sm" label="Show" value={now} onChange={setTab} options={[{ value: 'words', label: 'Transcript' }, { value: 'subtitles', label: 'Subtitles' }]} /></div>
      {now === 'words' ? scripts.length ? <Words key={seq.id} scripts={scripts} seq={seq} p={p} /> : <p className="panel-empty">No recording in this project has a transcript. CUT makes one when speech is found and the speech model is installed; subtitle files can be imported on the project page.</p>
        : <Subtitles seq={seq} tracks={captions} inside={nested} />}
    </div>
  );
}

function Words({ scripts, seq, p }: { scripts: { t: Script; used: number }[]; seq: Sequence; p: Project }) {
  const [id, setId] = useState(scripts[0].t.id), t = (scripts.find((s) => s.t.id === id) ?? scripts[0]).t, fps = fpsNumber(seq.fps);
  const [pickd, setPicked] = useState<[number, number] | null>(null), [editing, setEditing] = useState<number | null>(null), [only, setOnly] = useState(false), body = useRef<HTMLDivElement>(null);
  const spots = useMemo(() => placeWords(seq, t), [seq, t]), current = useHead((s) => wordAt(spots, s.frame, fps));
  const range = pickd && ([Math.min(...pickd), Math.max(...pickd)] as [number, number]);
  const chosen = range ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => range[0] + i) : [];
  const inCut = chosen.filter((i) => spots[i]).length, out = chosen.length - inCut;
  const spare = useMemo(() => t.words.flatMap((w, i) => (spots[i] && w.flags?.some((f) => f === 'filler' || f === 'repeat' || f === 'false-start') ? [i] : [])), [t, spots]);

  useEffect(() => { // Keep the spoken word in view while playing, but never fight a person who is reading elsewhere.
    if (current < 0 || !useHead.getState().rate) return;
    const el = body.current?.querySelector(`[data-w="${current}"]`), b = body.current?.getBoundingClientRect(), r = el?.getBoundingClientRect();
    if (el && b && r && (r.top < b.top + 30 || r.bottom > b.bottom - 60) && !body.current!.matches(':hover')) el.scrollIntoView({ block: 'center' });
  }, [current]);

  const drop = (ids: number[], label: string) => {
    let frames = 0;
    if (commit(label, onTimeline(seq.id, (s) => { frames = removeWords(s, t, placeWords(s, t), ids); if (!frames) throw new Error('Those words are not in the cut.'); }, { ripple: true }))) { toast(`Removed ${framesToSec(frames, seq.fps).toFixed(1)} seconds.`, 'info'); setPicked(null); }
  };
  const bring = () => {
    let first = -1;
    const at = player().frame;
    if (commit('Add words to the cut', onTimeline(seq.id, (s, q) => { for (const run of missingRuns(placeWords(s, t), chosen)) { const f = addWords(q, s, t, run, at); if (first < 0) first = f; } }, { ripple: true }))) { player().seek(first); setPicked(null); }
  };
  const correct = (i: number, text: string) => {
    setEditing(null);
    let n = 0;
    if (text.trim() && text.trim() !== t.words[i].text && commit('Correct word', (d) => { n = correctWord(d, t.id, i, text); }) && n) toast(`Also corrected in ${n === 1 ? 'one subtitle' : `${n} subtitles`}.`, 'info');
  };
  const latest = useRef(correct), onCorrect = useCallback((i: number, text: string) => latest.current(i, text), []);
  latest.current = correct;
  const down = (e: React.PointerEvent) => {
    const w = wordUnder(e.target);
    if (w === null || editing !== null || e.button !== 0) return;
    if (e.shiftKey && pickd) { setPicked([pickd[0], w]); return; }
    let to = w;
    const move = (m: PointerEvent) => { const n = wordUnder(document.elementFromPoint(m.clientX, m.clientY)); if (n !== null && n !== to) { to = n; setPicked([w, n]); getSelection()?.removeAllRanges(); } };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (to === w) { setPicked([w, w]); const s = spots[w]; if (s) { player().seek(Math.ceil(s.start)); select([s.clipId]); } } };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  };
  const key = (e: React.KeyboardEvent) => {
    if (!range || editing !== null) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && inCut) { e.preventDefault(); e.stopPropagation(); drop(chosen, 'Remove words'); }
    if (e.key === 'Enter' && range[0] === range[1]) { e.preventDefault(); e.stopPropagation(); setEditing(range[0]); }
    if (e.key === 'Escape') { e.stopPropagation(); setPicked(null); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); const n = Math.max(0, Math.min(t.words.length - 1, pickd![1] + (e.key === 'ArrowRight' ? 1 : -1))); setPicked(e.shiftKey ? [pickd![0], n] : [n, n]); const s = spots[n]; if (s && !e.shiftKey) player().seek(Math.ceil(s.start)); }
  };
  const sentences = t.sentences.filter((s) => !only || spots.slice(s.w0, s.w1).some(Boolean));
  return (
    <>
      <div className="panel-bar">
        {scripts.length > 1 ? <select className="select sm" aria-label="Recording" value={t.id} onChange={(e) => { setId(e.target.value); setPicked(null); }}>{scripts.map((s) => <option key={s.t.id} value={s.t.id}>{p.assets[s.t.assetId]?.name ?? 'Missing recording'}{s.used ? '' : ' (not in this cut)'}</option>)}</select> : <span className="clamp-1 quiet">{p.assets[t.assetId]?.name}</span>}
        <button type="button" className="mini-text" aria-pressed={only} onClick={() => setOnly((o) => !o)}>{only ? 'Show everything' : 'Only what is used'}</button>
      </div>
      <div className="script-body" ref={body} tabIndex={0} role="group" aria-label="Transcript. Click a word to go to it, drag to select several" onPointerDown={down} onKeyDown={key} onDoubleClick={(e) => { const w = wordUnder(e.target); if (w !== null) setEditing(w); }}>
        {sentences.map((s, i) => <Line key={s.id} s={s} t={t} used={t.words.slice(s.w0, s.w1).map((_, k) => (spots[s.w0 + k] ? '1' : '0')).join('')} name={s.speaker && s.speaker !== sentences[i - 1]?.speaker ? s.speaker : null}
          current={current >= s.w0 && current < s.w1 ? current : -1} from={range && range[1] >= s.w0 && range[0] < s.w1 ? Math.max(range[0], s.w0) : -1} to={range && range[1] >= s.w0 && range[0] < s.w1 ? Math.min(range[1], s.w1 - 1) : -1} editing={editing !== null && editing >= s.w0 && editing < s.w1 ? editing : -1} onCorrect={onCorrect} />)}
      </div>
      <div className="panel-foot">
        {range ? <>
          <span className="quiet">{chosen.length === 1 ? `“${t.words[range[0]].text}”` : `${chosen.length} words`}, {(t.words[range[1]].t1 - t.words[range[0]].t0).toFixed(1)} s</span>
          {inCut > 0 && <Button size="sm" onClick={() => drop(chosen, 'Remove words')}>Remove from cut</Button>}
          {out > 0 && <Button size="sm" tone="light" onClick={bring}>Add to cut</Button>}
          {chosen.length === 1 && <Button size="sm" tone="plain" onClick={() => setEditing(range[0])}>Correct</Button>}
        </> : spare.length > 0 ? <><span className="quiet">{spare.length === 1 ? 'One filler or repeat' : `${spare.length} fillers and repeats`} in this cut</span><Button size="sm" onClick={() => drop(spare, 'Remove fillers')}>Remove {spare.length === 1 ? 'it' : 'them'}</Button></>
          : <span className="quiet">Drag across words to add or remove them. Double-click to correct one.</span>}
      </div>
    </>
  );
}
const wordUnder = (el: EventTarget | null): number | null => { const w = (el as HTMLElement | null)?.closest?.('[data-w]') as HTMLElement | null; return w ? Number(w.dataset.w) : null; };

/** One sentence. Only re-rendered when something about it changes, which keeps an hour of speech quick. */
const Line = memo(function Line({ s, t, used, name, current, from, to, editing, onCorrect }: { s: Sentence; t: Script; /** One character per word: 1 when it is in the cut. */ used: string; name: string | null; current: number; from: number; to: number; editing: number; onCorrect(i: number, text: string): void }) {
  return (
    <div className="line">
      {name && <Speaker t={t} id={name} />}
      <span className="mono line-time">{clock(s.t0)}</span>
      <p>{t.words.slice(s.w0, s.w1).map((w, k) => {
        const i = s.w0 + k, f = w.flags ?? [];
        if (i === editing) return <input key={i} className="word-edit" autoFocus aria-label={`Correct “${w.text}”`} defaultValue={w.text} size={Math.max(4, w.text.length + 1)} onFocus={(e) => e.target.select()} onBlur={(e) => onCorrect(i, e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = w.text; e.currentTarget.blur(); } }} />;
        return <Fragment key={i}><span data-w={i} className={cx('w', used[k] === '1' ? 'in' : 'out', i === current && 'now', i >= from && i <= to && from >= 0 && 'sel', f.some((x) => x === 'filler' || x === 'repeat' || x === 'false-start') && 'spare', (f.includes('uncertain') || (w.conf ?? 1) < 0.5) && !f.includes('edited') && 'unsure')} title={f.includes('uncertain') ? 'CUT is not sure it heard this right' : w.original ? `Heard as “${w.original}”` : undefined}>{w.text}</span>{' '}</Fragment>;
      })}</p>
    </div>
  );
});
function Speaker({ t, id }: { t: Script; id: string }) {
  const [on, setOn] = useState(false), label = t.speakers[id]?.label ?? id;
  const save = (v: string) => { setOn(false); if (v.trim() && v.trim() !== label) commit('Name speaker', (p) => { const s = p.transcripts[t.id].speakers; s[id] = { ...s[id], label: v.trim() }; }); };
  if (!on) return <button type="button" className="speaker" title="Rename this speaker everywhere" onClick={() => setOn(true)}>{label}</button>;
  return <input className="input sm speaker-edit" autoFocus aria-label="Speaker name" defaultValue={label} onFocus={(e) => e.target.select()} onBlur={(e) => save(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setOn(false); }} />;
}

function Subtitles({ seq, tracks, inside }: { seq: Sequence; tracks: Track[]; inside: number }) {
  const [id, setId] = useState(tracks[0]?.id), track = tracks.find((t) => t.id === id) ?? tracks[0];
  const selection = useEditor((s) => s.selection), at = useHead((s) => track?.clips.findIndex((c) => s.frame >= c.start && s.frame < c.start + c.duration) ?? -1);
  if (!track?.clips.length) return <p className="panel-empty">{inside ? 'The subtitles of this cut are inside a nested timeline. Double-click it to open it.' : 'This cut has no subtitles. Add one from the Add panel.'}</p>;
  const set = (c: CaptionClip, v: string) => onTimeline(seq.id, (s) => { assertFree(s, s.tracks.find((t) => t.id === track.id)!, c, 'words'); setCaptionText(s, c.id, v); });
  return (
    <>
      {tracks.length > 1 && <div className="panel-bar"><select className="select sm" aria-label="Subtitle track" value={track.id} onChange={(e) => setId(e.target.value)}>{tracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
      <div className="script-body">{track.clips.map((c, i) => c.kind !== 'caption' ? null : (
        <div key={c.id} className={cx('cue', i === at && 'now', selection.includes(c.id) && 'sel')} onPointerDown={() => { select([c.id]); if (i !== at) player().seek(c.start); }}>
          <span className="mono line-time">{clock(framesToSec(c.start, seq.fps))}</span>
          <TextArea label={`Subtitle at ${clock(framesToSec(c.start, seq.fps))}`} rows={Math.max(1, Math.ceil(c.text.length / 30))} value={c.text} disabled={lockReason(seq, track, c, 'words')} onShow={(v) => { preview(set(c, v)); }} onSave={(v) => { commit('Edit subtitle', set(c, v)); }} />
        </div>))}</div>
    </>
  );
}
