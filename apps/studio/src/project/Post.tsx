/** The text that goes with a post. What is changed here is saved in the project, one undoable step per field. */
import { disclosureOf, isPlatform, ownDisclosure, PLATFORMS, type Cut, type Destination, type PostCopy, type Project } from '@cut/core';
import { Pencil, Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useProject } from '../state/project.ts';
import { Button, cx, IconButton } from '../ui/index.tsx';
import { copyText, CopyRow } from './Facts.tsx';

/** “#cats, dogs  #Cats” is two tags: written the way people type them, saved without the sign. */
export function parseTags(text: string): string[] {
  const seen = new Set<string>();
  return text.split(/[\s,#]+/).map((t) => t.replace(/[^\p{L}\p{N}_]/gu, '')).filter((t) => t && !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase()));
}
const showTags = (tags: string[]): string => tags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' ');
/** How much of the space an app gives is used, or null where no limit is known. */
export function roomFor(d: Destination, field: 'caption' | 'title', length: number): { limit: number; over: boolean } | null {
  const limit = isPlatform(d) ? (field === 'caption' ? PLATFORMS[d].captionLimit : PLATFORMS[d].titleLimit) : undefined;
  return limit ? { limit, over: length > limit } : null;
}

export function Post({ project, cut }: { project: Project; cut: Cut }) {
  const [editing, setEditing] = useState<boolean | null>(null); // null until it was opened once, so the focus is only moved for somebody who comes back
  return editing ? <PostEditor cut={cut} onDone={() => setEditing(false)} /> : <PostText project={project} cut={cut} back={editing === false} onEdit={() => setEditing(true)} />;
}

function PostText({ project, cut, back, onEdit }: { project: Project; cut: Cut; back: boolean; onEdit(): void }) {
  const { caption, title, searchPhrases, hashtags } = cut.post, tags = showTags(hashtags), disclosure = disclosureOf(project, cut);
  return (
    <dl className="facts post">
      {title && <div><dt>Title</dt><dd>{title}</dd><CopyRow text={title} what="title" /></div>}
      {caption && <div><dt>Caption</dt><dd className="pre">{caption}</dd><CopyRow text={[caption, disclosure.text].filter(Boolean).join('\n\n')} what="caption" /></div>}
      {disclosure.text && <div><dt>Disclosure</dt><dd>{disclosure.text}<small>{[caption && 'Copied with the caption.', disclosure.reminder].filter(Boolean).join(' ')}</small></dd></div>}
      <div><dt>Search phrases</dt><dd>{searchPhrases.length ? <ul>{searchPhrases.map((s) => <li key={s.phrase}><button type="button" className="link" title="Copy" onClick={() => void copyText(s.phrase, 'phrase')}>{s.phrase}</button><small>{s.why}</small></li>)}</ul> : 'None. Nothing in the source or research supports a specific phrase.'}</dd></div>
      {tags && <div><dt>Hashtags</dt><dd>{tags}</dd><CopyRow text={tags} what="hashtags" /></div>}
      <div><Button size="sm" className="post-edit" autoFocus={back} onClick={onEdit}><Pencil size={12} />Edit post text</Button></div>
      {cut.testPlan.length > 0 && <div><dt>After posting</dt><dd><ol>{cut.testPlan.map((t) => <li key={t}>{t}</li>)}</ol></dd></div>}
    </dl>
  );
}

const OWN = 'Added by you';
function PostEditor({ cut, onDone }: { cut: Cut; onDone(): void }) {
  const { post } = cut, [adding, setAdding] = useState('');
  const save = (label: string, change: Partial<PostCopy>) => useProject.getState().edit(`${label} of ${cut.name}`, (d) => { const c = d.cuts.find((x) => x.id === cut.id); if (c) Object.assign(c.post, change); });
  const phrases = (label: string, change: (list: PostCopy['searchPhrases']) => PostCopy['searchPhrases']) => save(label, { searchPhrases: change(structuredClone(post.searchPhrases)) });
  const add = () => { const phrase = adding.trim(); if (phrase && !post.searchPhrases.some((p) => p.phrase.toLowerCase() === phrase.toLowerCase())) phrases('Add a search phrase', (l) => [...l, { phrase, why: OWN }]); setAdding(''); };
  return (
    <form className="post-editor" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <PostField autoFocus label="Title" value={post.title} room={(n) => roomFor(cut.destination, 'title', n)} onSave={(title) => save('Change the title', { title })} />
      <PostField label="Caption" rows={4} value={post.caption} room={(n) => roomFor(cut.destination, 'caption', n)} onSave={(caption) => save('Change the caption', { caption })} />
      <PostField label="Hashtags" value={showTags(post.hashtags)} placeholder="#weekend #groupchat" onSave={(v) => save('Change the hashtags', { hashtags: parseTags(v) })} />
      <PostField label="Disclosure" value={ownDisclosure(post)} placeholder="Ad, or gifted. A computer voice is added by itself." onSave={(v) => save('Change the disclosure', { disclosure: v || undefined })} />
      <fieldset>
        <legend>Search phrases</legend>
        <ul>
          {post.searchPhrases.map((s, i) => (
            <li key={`${i} ${s.phrase}`}>
              <PostField bare label={`Search phrase ${i + 1}`} value={s.phrase} onSave={(phrase) => phrases(phrase ? 'Change a search phrase' : 'Remove a search phrase', (l) => (phrase ? l.with(i, { phrase, why: l[i].why }) : l.toSpliced(i, 1)))} />
              <IconButton size="sm" label={`Remove “${s.phrase}”`} onClick={() => phrases('Remove a search phrase', (l) => l.toSpliced(i, 1))}><X size={13} /></IconButton>
              <PostField bare quiet label={`Why ${s.phrase}`} value={s.why} placeholder="Why people would search this" onSave={(why) => phrases('Change why a phrase was chosen', (l) => l.with(i, { ...l[i], why }))} />
            </li>
          ))}
          <li><input className="input" aria-label="New search phrase" value={adding} placeholder="What would somebody type?" onChange={(e) => setAdding(e.target.value)} /><IconButton size="sm" label="Add this phrase" type="submit" disabled={!adding.trim()}><Plus size={14} /></IconButton></li>
        </ul>
      </fieldset>
      <div className="post-foot"><Button size="sm" onClick={() => { add(); onDone(); }}>Done</Button><p>The text file saved next to a finished video keeps the wording it was made with.</p></div>
    </form>
  );
}

/** Saves on Enter or when the field is left, so each change is one step in the undo list. */
function PostField({ label, value, rows, placeholder, room, bare, quiet, autoFocus, onSave }: { autoFocus?: boolean; label: string; value: string; rows?: number; placeholder?: string; room?(length: number): { limit: number; over: boolean } | null; bare?: boolean; quiet?: boolean; onSave(v: string): void }) {
  const id = useId(), [draft, setDraft] = useState(value), [from, setFrom] = useState(value);
  if (from !== value) { setFrom(value); setDraft(value); }
  const save = () => { if (draft.trim() !== value) onSave(draft.trim()); }, r = room?.(draft.length);
  const shared = { id, value: draft, placeholder, autoFocus, onBlur: save, onChange: (e: { target: { value: string } }) => setDraft(e.target.value), ...(bare && { 'aria-label': label }) };
  const field = rows ? <textarea className="textarea" rows={rows} {...shared} /> : <input className={cx('input', quiet && 'quiet')} {...shared} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }} />;
  if (bare) return field;
  return <div className="field"><label className="field-label" htmlFor={id}>{label}{r && <span className={cx('mono', r.over && 'over')}>{draft.length}/{r.limit}<span className="sr-only">{r.over ? ' characters, too long for this app' : ' characters'}</span></span>}</label>{field}</div>;
}
