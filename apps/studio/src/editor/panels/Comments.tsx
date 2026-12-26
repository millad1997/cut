import { framesToSec, newId, type Comment, type Project, type Sequence } from '@cut/core';
import { Check, RotateCcw, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ago, clockTenths } from '../../lib/format.ts';
import { Button, cx, IconButton } from '../../ui/index.tsx';
import { player } from '../engine/player.ts';
import { commit, useEdited, useEditor, useHead, useSequence } from '../state.ts';

const change = (id: string, fn: (c: Comment, list: Comment[]) => void) => (d: Project) => { const c = d.comments.find((x) => x.id === id); if (c) fn(c, d.comments); };
export const commentsOn = (p: Project, seqId: string): Comment[] => p.comments.filter((c) => c.sequenceId === seqId).sort((a, b) => a.frame - b.frame);

/** Notes tied to a moment. They stay in the project and never reach an export. */
export function Comments() {
  const p = useEdited(), seq = useSequence();
  return p && seq ? <List p={p} seq={seq} /> : null;
}
function List({ p, seq }: { p: Project; seq: Sequence }) {
  const at = useHead((s) => (s.rate ? -1 : s.settled)), chosen = useEditor((s) => s.comment), [text, setText] = useState(''), [old, setOld] = useState(false), box = useRef<HTMLTextAreaElement>(null);
  const all = commentsOn(p, seq.id), open = all.filter((c) => !c.resolved), solved = all.filter((c) => c.resolved), time = (f: number) => clockTenths(framesToSec(f, seq.fps));
  const add = () => {
    const t = text.trim(), id = newId('cmt'), frame = player().frame;
    if (!t || !commit('Add comment', (d) => { d.comments.push({ id, sequenceId: seq.id, frame, text: t, createdAt: new Date().toISOString(), resolved: false }); })) return;
    setText(''); useEditor.setState({ comment: id });
  };
  useEffect(() => { if (chosen) document.querySelector(`[data-comment="${chosen}"]`)?.scrollIntoView({ block: 'nearest' }); }, [chosen]);
  const row = (c: Comment) => <Row key={c.id} c={c} time={time(c.frame)} on={chosen === c.id} here={c.frame === at} />;
  return (
    <div className="script">
      <form className="direct-ask" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label htmlFor="comment-text">Comment at <span className="mono">{at < 0 ? 'the playhead' : time(at)}</span></label>
        <textarea id="comment-text" ref={box} className="textarea" rows={2} value={text} onFocus={() => player().pause()} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } if (e.key === 'Escape') e.currentTarget.blur(); }} />
        <Button size="sm" type="submit" tone={text.trim() ? 'light' : undefined} disabled={!text.trim()}>Add comment</Button>
      </form>
      <div className="script-body">
        {!all.length && <p className="panel-empty">Write down what to come back to. Comments sit on the timeline at their moment and move along when time is added or taken out before them. They are never part of an export.</p>}
        {open.map(row)}
        {solved.length > 0 && <button type="button" className="mini-text" aria-expanded={old} onClick={() => setOld((v) => !v)}>{old ? 'Hide' : 'Show'} {solved.length} resolved</button>}
        {old && solved.map(row)}
      </div>
    </div>
  );
}
function Row({ c, time, on, here }: { c: Comment; time: string; on: boolean; here: boolean }) {
  const [editing, setEditing] = useState(false);
  const save = (v: string) => { setEditing(false); if (v.trim() && v.trim() !== c.text) commit('Edit comment', change(c.id, (x) => { x.text = v.trim(); })); };
  return (
    <div className={cx('note-row', on && 'on', c.resolved && 'old')} data-comment={c.id}>
      {editing ? <textarea className="textarea" autoFocus rows={2} aria-label="Comment" defaultValue={c.text} onBlur={(e) => save(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { e.currentTarget.value = c.text; e.currentTarget.blur(); } }} />
        : <button type="button" className="note-text" title="Go there. Double-click to edit" onClick={() => { useEditor.setState({ comment: c.id }); player().pause(); player().seek(c.frame); }} onDoubleClick={() => setEditing(true)}><small className="mono">{time}{here ? ', here' : ''}<em>{ago(c.createdAt)}</em></small><span>{c.text}</span></button>}
      <IconButton size="sm" label={c.resolved ? 'Open again' : 'Resolve'} onClick={() => commit(c.resolved ? 'Reopen comment' : 'Resolve comment', change(c.id, (x) => { x.resolved = !c.resolved; }))}>{c.resolved ? <RotateCcw size={13} /> : <Check size={14} />}</IconButton>
      <IconButton size="sm" label="Delete comment" onClick={() => commit('Delete comment', change(c.id, (x, l) => { l.splice(l.indexOf(x), 1); }))}><X size={13} /></IconButton>
    </div>
  );
}
