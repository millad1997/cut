/** After posting: posts and their numbers, what they say next to each other, and what to try next. */
import type { Brief } from '@cut/core';
import { GOALS } from '@cut/insights/goals.ts';
import { ArrowLeft, Plus } from 'lucide-react';
import { useEffect } from 'react';
import { navigate, to, type InsightsRoute } from '../router.ts';
import { useProject } from '../state/project.ts';
import { Button, Note, Segmented } from '../ui/index.tsx';
import './insights.css';
import { Playbook } from './Playbook.tsx';
import { PostPage } from './PostPage.tsx';
import { Posts } from './Posts.tsx';
import { Sheets } from './Sheets.tsx';
import { useGoal, useInsights, useInsightsData } from './state.ts';

export function GoalPicker({ projectId }: { projectId?: string }) {
  const { goal, set } = useGoal(projectId);
  return <label className="ap-goal"><span>What counts</span><select className="select" value={goal} title={GOALS[goal].note} onChange={(e) => set(e.target.value as Brief['goal'])}>{Object.entries(GOALS).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}</select></label>;
}

export function Insights({ route }: { route: InsightsRoute }) {
  const projectId = 'id' in route ? route.id : undefined, { data, error } = useInsightsData(), open = useInsights((s) => s.open), project = useProject((s) => (projectId && s.payload?.project.id === projectId ? s.payload.project : null));
  useEffect(() => () => useInsights.getState().open(null), []);
  if (!data) return <div className="ap-page">{error ? <Note tone="error" action={<Button size="sm" onClick={() => void useInsights.getState().load()}>Try again</Button>}>{error}</Note> : <div className="skeleton" style={{ height: 320 }} />}</div>;
  if (projectId && !project) return <div className="ap-page" aria-busy><div className="skeleton" style={{ height: 320 }} /></div>;
  return (
    <div className="ap-page">
      <header className="ap-head">
        {route.view === 'post' ? <a className="btn plain back" href={to.insights(projectId)}><ArrowLeft size={14} />All posts</a> : <h1>After posting</h1>}
        {route.view !== 'post' && <Segmented label="Show" value={route.view} options={[{ value: 'posts', label: 'Posts' }, { value: 'playbook', label: 'Playbook' }]} onChange={(v) => navigate(to.insights(projectId, v))} />}
        <span className="spacer" />
        <GoalPicker projectId={projectId} />
        {route.view !== 'post' && <><Button onClick={() => open({ kind: 'post', projectId })}><Plus size={14} />Add a post</Button><Button tone="light" onClick={() => open({ kind: 'numbers', projectId })}>Add numbers</Button></>}
      </header>
      {route.view === 'posts' ? <Posts data={data} project={project} /> : route.view === 'playbook' ? <Playbook data={data} project={project} /> : <PostPage key={route.post} data={data} postId={route.post} projectId={projectId} />}
      <Sheets />
    </div>
  );
}
