import { createProject, type Job } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { canBeDemo, demoSites, isDemoSite, markDemo, stoppedIn } from '../src/project/demo.tsx';

const project = () => createProject('Demo');
describe('marking a site as a demo CUT may change', () => {
  it('keeps the address without its page, once, and takes it off again', () => {
    const p = project();
    markDemo(p, 'http://localhost:5173/tasks?x=1', true);
    markDemo(p, 'http://localhost:5173/', true);
    expect(demoSites(p)).toEqual(['http://localhost:5173']);
    expect(isDemoSite(p, 'http://localhost:5173/other')).toBe(true);
    expect(isDemoSite(p, 'http://localhost:3000/'), 'another port is another site').toBe(false);
    markDemo(p, 'http://localhost:5173/', false);
    expect(demoSites(p)).toEqual([]);
  });
  it('is not offered for a public site', () => {
    const p = project();
    markDemo(p, 'https://example.com/', true);
    expect(demoSites(p)).toEqual([]);
    expect(['https://example.com', 'http://localhost:3000', 'http://192.168.1.4:8080', 'http://10.0.0.2'].map(canBeDemo)).toEqual([false, true, true, true]);
  });
  it('ignores whatever else a project file holds there', () => { const p = project(); p.settings.demoSites = 'http://localhost:1'; expect(demoSites(p)).toEqual([]); p.settings.demoSites = [1, 'http://localhost:1']; expect(demoSites(p)).toEqual(['http://localhost:1']); });
  it('shows the switch only beside the note it answers', () => {
    const job = (stopped: unknown) => ({ result: { stopped } }) as unknown as Job, s = { sentence: 'x', origin: 'http://localhost:1', canAllow: true };
    expect(stoppedIn(job(s))).toEqual(s);
    for (const x of [undefined, { ...s, canAllow: false }, { ...s, origin: 'https://example.com' }, { ...s, sentence: 1 }]) expect(stoppedIn(job(x))).toBeNull();
  });
});
