import { ArrowRight, FolderOpen } from 'lucide-react';
import { useId, useRef, useState, type FormEvent } from 'react';
import { BrowseDialog } from '../browse/BrowseDialog.tsx';
import { checkAddress } from '../lib/address.ts';
import { sortPicked, type Picked } from '../lib/files.ts';
import { hostOf } from '../lib/format.ts';
import type { Material } from '../state/intake.ts';
import { Button, cx } from '../ui/index.tsx';
import { FootageStrip, WebsiteStrip } from './Strips.tsx';
import { useDropTarget, useFileDrag } from './useDropTarget.ts';

/**
 * The two ways in, as two clips of equal size meeting at a slanted edit. A website address left in the field when
 * footage arrives goes into the same project, so starting a combined project takes no extra step.
 */
export function SourcePair({ onStart, busy }: { onStart(m: Material): Promise<boolean>; busy: boolean }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [browsing, setBrowsing] = useState(false);
  const urlId = useId();
  const input = useRef<HTMLInputElement>(null), files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
  const dragging = useFileDrag();
  const address = text.trim() ? checkAddress(text) : null;
  const both = address?.ok ? address.url : undefined;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const a = checkAddress(text);
    if (!a.ok) { setProblem(a.problem); input.current?.focus(); return; }
    await onStart({ url: a.url });
  };
  const footage = (picked: Picked) => void onStart({ picked, url: both });
  const { hot, handlers } = useDropTarget(footage);
  const fromPicker = (el: HTMLInputElement) => {
    const list = [...(el.files ?? [])];
    if (list.length) footage(sortPicked(list, el === folder.current ? list[0].webkitRelativePath.split('/')[0] : undefined));
    el.value = '';
  };

  return (
    <section className={cx('pair', dragging && 'dragging')} aria-label="Start with a website or with footage">
      <div className="half web">
        <div className="half-face">
          <div className="half-body">
            <h2>Paste a website</h2>
            <p>CUT opens it, uses it, and films what it really does.</p>
            <form className="entry" onSubmit={submit} noValidate>
              <label className="sr-only" htmlFor={urlId}>Website address</label>
              <input ref={input} id={urlId} className="entry-input" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false} placeholder="yourproduct.com or localhost:3000" value={text}
                aria-invalid={!!problem || undefined} aria-describedby={`${urlId}-note`} onChange={(e) => { setText(e.target.value); setProblem(''); }} />
              <Button type="submit" tone="web" className="entry-go" busy={busy && !!text}>Film it<ArrowRight size={16} /></Button>
            </form>
            <p className={cx('entry-note', problem && 'problem')} id={`${urlId}-note`} role={problem ? 'alert' : undefined}>
              {problem || (both ? 'Drop footage too and both go into one project.' : 'Pages on this computer work too.')}
            </p>
          </div>
          <WebsiteStrip />
        </div>
      </div>
      <div className={cx('half film', hot && 'hot')} {...handlers}>
        <div className="half-face">
          <div className="half-body">
            <h2>Drop in footage</h2>
            <p>CUT listens, watches, and finds the moments worth keeping.</p>
            <div className="entry">
              <button type="button" className="entry-drop" onClick={() => files.current?.click()} disabled={busy}>{hot ? 'Let go to add it' : 'Drag files or a folder here'}</button>
              <Button tone="film" className="entry-go" onClick={() => setBrowsing(true)} disabled={busy}><FolderOpen size={16} />Browse</Button>
            </div>
            <p className="entry-note">
              {both ? `Goes into one project with ${hostOf(both)}.` : <>Browse uses files where they are. Dropping makes a copy. <button type="button" className="link" onClick={() => folder.current?.click()}>Copy a folder</button></>}
            </p>
            <input ref={files} type="file" hidden multiple accept="video/*,audio/*,image/*,.mkv,.mts,.m2ts,.mxf" onChange={(e) => fromPicker(e.currentTarget)} />
            <input ref={folder} type="file" hidden {...{ webkitdirectory: '' }} onChange={(e) => fromPicker(e.currentTarget)} />
          </div>
          <FootageStrip />
        </div>
      </div>
      {browsing && <BrowseDialog title="Choose footage on this computer" onClose={() => setBrowsing(false)} onChoose={(paths) => { setBrowsing(false); void onStart({ paths, url: both }); }} />}
    </section>
  );
}
