import type { Project } from '@cut/core';
import { useState } from 'react';
import { api } from '../api.ts';
import { useJobs } from '../state/jobs.ts';
import { useProject } from '../state/project.ts';
import { toastError } from '../state/ui.ts';
import { Button } from '../ui/index.tsx';
import { setBrief } from './brief.ts';
import { showsQuestion } from './shows.ts';

/** One question about clips without speech. Leaving it is fine: everything then works from what CUT can see. */
export function WhatIsShown({ project }: { project: Project }) {
  const state = showsQuestion(project), now = project.brief.shows ?? '';
  const [open, setOpen] = useState(false), [text, setText] = useState(now), [busy, setBusy] = useState(false);
  if (!state) return null;
  if (state !== 'open' && !open) return (
    <p className="shows-said">{state === 'answered' ? <span>You said: “{now}”</span> : null}<Button size="sm" tone="plain" onClick={() => { setText(now); setOpen(true); }}>{state === 'answered' ? 'Change this' : 'Say what these clips show'}</Button></p>
  );
  const save = async (value: string) => {
    setOpen(false);
    if (value === project.brief.shows || !setBrief(value ? 'Say what the clips show' : 'Leave out what the clips show', { shows: value })) return;
    if (!value && !now) return;
    setBusy(true);
    // The ideas are worded again once the answer has reached the server. Cuts that were made already stay as they are.
    try { await useProject.getState().refresh(); useJobs.getState().put(await api.ideas(project.id, true)); }
    catch (e) { toastError(e, 'Your answer is saved, but the ideas were not worded again.'); }
    finally { setBusy(false); }
  };
  return (
    <form className="shows" onSubmit={(e) => { e.preventDefault(); void save(text.trim()); }}>
      <label htmlFor="shows"><strong>What are we looking at, and what should happen?</strong> Nobody speaks in these clips. CUT sees what moves, but not what it is for. A sentence or two is enough, and CUT uses your own words for titles and post text.</label>
      <textarea id="shows" className="textarea" rows={2} maxLength={600} value={text} placeholder="A marble run on the kitchen wall. The marble should hit the bell." onChange={(e) => setText(e.target.value)} />
      <div>
        <Button size="sm" type="submit" busy={busy} disabled={!text.trim() && !now}>Use my words</Button>
        <Button size="sm" tone="plain" type="button" onClick={() => (state === 'open' ? void save('') : setOpen(false))}>{state === 'open' ? 'Not now' : 'Cancel'}</Button>
      </div>
    </form>
  );
}
