import type { Job, Platform, Project, StoryIdea } from '@cut/core';
import { ExternalLink, Play, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { api } from '../api.ts';
import { clock, plural } from '../lib/format.ts';
import { useJobs } from '../state/jobs.ts';
import { toastError } from '../state/ui.ts';
import { Button, cx } from '../ui/index.tsx';
import { Picture } from '../ui/Picture.tsx';
import { savedQuality } from './quality.tsx';
import { ALL_PLATFORMS, bestIdeas, ideaPicture, ideaSource, isIdeasJob, isUsable, PLATFORM_NAME } from './model.ts';
import { SourceViewer } from './SourceViewer.tsx';

/** Which platforms each idea should be made for. */
export type Picks = Record<string, Platform[]>;
export const countPicks = (p: Picks): number => Object.values(p).reduce((n, l) => n + l.length, 0);

const ARCHETYPE: Record<StoryIdea['archetype'], string> = {
  recognition: 'Recognition', 'outcome-first': 'Outcome first', challenge: 'Challenge', tutorial: 'Mini tutorial', discovery: 'Discovery', comparison: 'Comparison', founder: 'Founder story', funny: 'Funny reveal',
  'question-answer': 'Question and answer', disagreement: 'Disagreement', 'attempt-outcome': 'Attempt and outcome', reaction: 'Reaction', demonstration: 'Demonstration', anecdote: 'Anecdote', moment: 'Moment', evergreen: 'Evergreen',
};

export function Ideas({ project, jobs, picks, onPicks }: { project: Project; jobs: Job[]; picks: Picks; onPicks(p: Picks): void }) {
  const [viewing, setViewing] = useState<{ assetId: string; at: number } | null>(null);
  const [more, setMore] = useState(false);
  const good = bestIdeas(project.ideas), shown = more ? good : good.filter((i, n) => n < 6 || picks[i.id]?.length);
  const weak = project.ideas.filter((i) => i.status === 'rejected');
  const each = Math.min(3, good.length), all = ['three', 'six', 'nine'][each - 1];
  const thinking = jobs.some((j) => isIdeasJob(j) || ((j.kind === 'make' || j.kind === 'site' || j.kind === 'media') && !project.ideas.length));
  const start = async (run: () => Promise<Job>, failed: string) => { try { useJobs.getState().put(await run()); } catch (e) { toastError(e, failed); } };
  const toggle = (id: string, p: Platform) => { const have = picks[id] ?? []; onPicks({ ...picks, [id]: have.includes(p) ? have.filter((x) => x !== p) : [...have, p] }); };
  const asset = viewing && project.assets[viewing.assetId];

  if (!project.ideas.length) {
    if (!isUsable(project)) return null;
    return (
      <section className="ideas" aria-labelledby="ideas-title">
        <header className="section-head"><h2 id="ideas-title">Story ideas</h2></header>
        <div className="empty">
          <p>{thinking ? 'CUT is reading the source. Up to six different stories will be listed here, each with its evidence.' : 'CUT looks for up to six different stories in your source. Making cuts does this by itself, or you can look at the ideas first.'}</p>
          {!thinking && <Button onClick={() => void start(() => api.ideas(project.id), 'CUT could not look for ideas.')}>Find ideas first</Button>}
        </div>
      </section>
    );
  }
  return (
    <section className="ideas" aria-labelledby="ideas-title">
      <header className="section-head">
        <h2 id="ideas-title">Story ideas</h2>
        <p>Tick a platform on any idea to make exactly that.</p>
        <span className="spacer" />
        <Button size="sm" tone="plain" busy={thinking} onClick={() => void start(() => api.ideas(project.id, true), 'CUT could not look for new ideas.')}>{!thinking && <RefreshCw size={13} />}New ideas</Button>
        {all && <Button size="sm" title={`${each === 1 ? 'This idea' : each === 2 ? 'Both ideas' : 'The three best ideas'}, directed separately for all three platforms`} onClick={() => void start(() => api.make(project.id, { platforms: ALL_PLATFORMS, count: 3, matrix: true, quality: savedQuality() }), 'CUT could not start.')}>Make all {all}</Button>}
      </header>
      <ol className="idea-sheet">{shown.map((idea) => <Idea key={idea.id} project={project} idea={idea} picked={picks[idea.id] ?? []} onToggle={(p) => toggle(idea.id, p)} onWatch={(assetId, at) => setViewing({ assetId, at })} />)}</ol>
      {good.length > shown.length && <Button size="sm" className="more-ideas" onClick={() => setMore(true)}>Show {plural(good.length - shown.length, 'more idea', 'more ideas')}</Button>}
      {weak.length > 0 && (
        <details className="weak" open={good.length < 3}>
          <summary>{plural(weak.length, 'idea')} turned down</summary>
          <ul>{weak.map((i) => <li key={i.id}><b>{i.title}</b><span>{i.rejectedReason ?? 'No reason was recorded.'}</span></li>)}</ul>
        </details>
      )}
      {asset && <SourceViewer project={project} asset={asset} at={viewing.at} onClose={() => setViewing(null)} />}
    </section>
  );
}

function Idea({ project, idea, picked, onToggle, onWatch }: { project: Project; idea: StoryIdea; picked: Platform[]; onToggle(p: Platform): void; onWatch(assetId: string, at: number): void }) {
  const picture = ideaPicture(project, idea, 360), source = ideaSource(project, idea);
  const made = new Set(project.cuts.filter((c) => c.ideaId === idea.id).map((c) => c.destination));
  return (
    <li className={cx('idea', picked.length > 0 && 'picked')}>
      <div className="idea-top">
        {picture && <Picture src={picture} alt="" loading="lazy" />}
        <div><p className={cx('idea-kind', idea.studio)}>{ARCHETYPE[idea.archetype]}{idea.variationOf && ', a variation'}</p><h3>{idea.hook || idea.title}</h3></div>
      </div>
      <dl>
        <dt>First frame</dt><dd>{idea.firstFrame}</dd>
        <dt>For</dt><dd>{idea.viewer}</dd>
        <dt>Payoff</dt><dd>{idea.payoff}</dd>
        <dt>Why watch</dt><dd>{idea.whyWatch}</dd>
        {idea.shareLine && <><dt>Sent with</dt><dd>“{idea.shareLine}”</dd></>}
        <dt>Source</dt><dd>{idea.sourceNote} {source && ('assetId' in source
          ? <button type="button" className="link idea-source" onClick={() => onWatch(source.assetId, source.t0)}><Play size={10} fill="currentColor" aria-hidden /><span className="mono">{clock(source.t0)}</span></button>
          : <a className="link idea-source" href={source.href} target="_blank" rel="noreferrer noopener">Open<ExternalLink size={11} aria-hidden /></a>)}</dd>
      </dl>
      <div className="idea-pick" role="group" aria-label={`Make “${idea.title}” for`}>
        {ALL_PLATFORMS.map((p) => <button key={p} type="button" aria-pressed={picked.includes(p)} title={made.has(p) ? `Already made as a ${PLATFORM_NAME[p]}. Tick to make another take.` : `Make as a ${PLATFORM_NAME[p]}`} onClick={() => onToggle(p)}>{PLATFORM_NAME[p]}{made.has(p) && <span className="made"> made</span>}</button>)}
      </div>
    </li>
  );
}
