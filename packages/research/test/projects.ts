/** Small projects for tests. Their evidence is written for the test and is not real material. */
import { createProject, Evidence, SiteSummary, type Brief, type Project, type StoryIdea } from '@cut/core';

const ev = (id: string, studio: 'website' | 'footage', kind: Evidence['kind'], roles: Evidence['roles'], claim: string): Evidence => Evidence.parse({ id, studio, kind, roles, claim, basis: 'observed', source: {} });
export const site = (o: Partial<SiteSummary> & { url: string; productName: string }): SiteSummary => SiteSummary.parse({ title: o.productName, interactive: true, capturedAt: '2026-12-26T00:00:00.000Z', ...o });

export function websiteProject(brief: Partial<Brief> = {}): Project {
  const p = createProject('Untitled', { topic: 'planning group travel with friends', audience: 'friends planning a trip', market: 'United Kingdom', ...brief }, 'prj_site');
  p.sites = [site({ url: 'http://localhost:4173/', productName: 'Sixfold', title: 'Sixfold | One weekend for everyone', description: 'Pick a weekend everyone can make.' })];
  for (const e of [ev('w1', 'website', 'state', ['hook', 'problem'], 'Six rows of availability do not line up.'), ev('w2', 'website', 'interaction', ['attempt'], 'Selecting a person removes dates.'), ev('w3', 'website', 'state', ['payoff', 'proof'], 'One date remains after all six are selected.')]) p.evidence[e.id] = e;
  return p;
}
export function footageProject(brief: Partial<Brief> = {}): Project {
  const p = createProject('Untitled', { topic: 'home audio repair', audience: 'hobbyists', ...brief }, 'prj_foot');
  for (const e of [ev('f1', 'footage', 'sound', ['problem', 'hook'], 'The amplifier hums.'), ev('f2', 'footage', 'action', ['attempt', 'failure'], 'The first repair does not remove the hum.'), ev('f3', 'footage', 'comparison', ['payoff', 'proof'], 'The hum is gone after the second repair.'), ev('f4', 'footage', 'speech', ['setup'], 'The speaker explains the fault.'), ev('f5', 'footage', 'reaction', ['reaction'], 'The speaker laughs with relief.')]) p.evidence[e.id] = e;
  return p;
}
export const idea = (id: string, archetype: StoryIdea['archetype'], studio: StoryIdea['studio'] = 'website', total = 0.6): StoryIdea => ({ id, studio, title: `Idea ${id}`, archetype, hook: '', firstFrame: '', viewer: '', payoff: '', shareLine: '', whyWatch: '', sourceNote: '', evidence: [], beats: [], score: { total, parts: {} }, evergreen: true, status: 'proposed', writer: 'rules' });
