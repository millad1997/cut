import type { Cut, Project } from '@cut/core';
import { useState } from 'react';
import { clock } from '../lib/format.ts';
import { useProject } from '../state/project.ts';
import { Button } from '../ui/index.tsx';
import { fillGap, GAP, gapsIn, type Gap } from './unclear.ts';

/** Asks for the words CUT could not hear, right under the video that shows them. */
export function Unclear({ project, cut, onPlay }: { project: Project; cut: Cut; onPlay(sec: number): void }) {
  const gaps = gapsIn(project, cut);
  if (!gaps.length) return null;
  return (
    <div className="unclear" role="group" aria-label="Words CUT could not make out">
      <p>{gaps.length === 1 ? 'CUT could not make out one word. Type it before you post.' : `CUT could not make out ${gaps.length} words. Type them before you post.`}</p>
      {gaps.map((g) => <Row key={g.text} gap={g} onPlay={onPlay} onSave={(word) => useProject.getState().edit(`Type “${word}”`, (d) => fillGap(d, d.cuts.find((c) => c.id === cut.id)!, g, word))} />)}
    </div>
  );
}

function Row({ gap, onPlay, onSave }: { gap: Gap; onPlay(sec: number): void; onSave(word: string): boolean }) {
  const [word, setWord] = useState(''), [before, after] = [gap.text.slice(0, GAP.exec(gap.text)!.index), gap.text.slice(GAP.exec(gap.text)!.index).replace(GAP, '')];
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (word.trim()) onSave(word.trim()); }}>
      <span>{before}</span>
      <input value={word} onChange={(e) => setWord(e.target.value)} placeholder={gap.kind} aria-label={`The missing ${gap.kind === 'name' ? 'name' : 'word'} in “${gap.text}”`} size={Math.max(8, word.length + 1)} />
      <span>{after}</span>
      <Button size="sm" type="button" onClick={() => onPlay(Math.max(0, gap.at - 0.6))}>Hear it<span className="mono">{clock(gap.at)}</span></Button>
      <Button size="sm" type="submit" disabled={!word.trim()}>Put it in</Button>
    </form>
  );
}
