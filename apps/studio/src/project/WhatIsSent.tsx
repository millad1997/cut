import type { Project } from '@cut/core';
import { buildQuery } from '@cut/research/query.ts';

const queryOf = (project: Project) => buildQuery({ ...project, settings: { ...project.settings, research: 'on' } });
/** Uses the same function as the research itself, so this is exactly what would leave the computer. */
export function wordsSent(project: Project): string[] { const q = queryOf(project); return q.allowed ? [...q.terms, ...(q.region ? [q.market] : [])] : []; }
export function WhatIsSent({ project }: { project: Project }) {
  const words = wordsSent(project);
  if (!words.length) return <p><b>{project.brief.topic ? 'CUT cannot put this topic into everyday words without risking a private name, so nothing can be looked up yet. Try a plainer one under About, such as “group travel”.' : 'There is no topic yet, so there is nothing to look up. Add one under About.'}</b></p>;
  return <div className="sent"><p>Research now sends no more than these words:</p><p className="why-sent">{words.map((t) => <code key={t}>{t}</code>)}</p></div>;
}
