import type { Job } from '@cut/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { canBeDemo, isDemoSite, RISK, setDemo, stoppedIn, useDemos } from '../src/project/demo.tsx';
import { useUi } from '../src/state/ui.ts';

const DEMO = 'http://localhost:5173';
describe('marking a site as a demo CUT may change', () => {
  it('goes by the address without its page', () => {
    expect(isDemoSite([DEMO], `${DEMO}/other?x=1`)).toBe(true);
    expect(isDemoSite([DEMO], 'http://localhost:3000/'), 'another port is another site').toBe(false);
    expect(isDemoSite([], DEMO)).toBe(false);
  });
  it('is offered for this computer and the private network, wherever the reader calls an address local', () => {
    expect(['http://localhost:3000', 'http://192.168.1.4:8080', 'http://api.my-app.test:3000', 'http://shop.dev.localhost:3000', 'http://a.b.internal', 'http://169.254.1.4', 'http://[fd00::1]:3000', 'http://nas.lan', 'http://127.0.0.1.nip.io:3000'].filter((u) => !canBeDemo(u))).toEqual([]);
    expect(['https://example.com', 'http://8.8.8.8', 'http://localhost.evil.com'].filter(canBeDemo)).toEqual([]);
  });
  it('shows the switch only beside the note it answers', () => {
    const job = (stopped: unknown) => ({ result: { stopped } }) as unknown as Job, s = { sentence: 'x', origin: 'http://localhost:1', canAllow: true };
    expect(stoppedIn(job(s))).toEqual(s);
    for (const x of [undefined, { ...s, canAllow: false }, { ...s, origin: 'https://example.com' }, { ...s, sentence: 1 }]) expect(stoppedIn(job(x))).toBeNull();
  });
});

describe('what the interface says about it', () => {
  let answer: (r: { status: number; body: unknown }) => void, asked: unknown[] = [];
  const said = () => useUi.getState().toasts.map((t) => [t.message, t.detail].filter(Boolean).join(' '));
  beforeEach(() => {
    asked = []; useUi.setState({ toasts: [] }); useDemos.setState({ byProject: { p: [DEMO] } });
    vi.stubGlobal('fetch', (url: string, o: RequestInit) => { if (o.method === 'GET') return Promise.resolve(new Response('{"demoSites":[]}')); asked.push([o.method, url, JSON.parse(String(o.body))]); return new Promise((ok) => { answer = (r) => ok(new Response(JSON.stringify(r.body), { status: r.status })); }); });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('says that CUT only reads once the server says so, and what was stopped for it', async () => {
    const done = setDemo('p', `${DEMO}/`, false);
    await new Promise((r) => setTimeout(r, 20));
    expect([said(), useDemos.getState().byProject.p]).toEqual([[], [DEMO]]);
    expect(asked).toEqual([['PUT', '/api/projects/p/demo-sites', { url: `${DEMO}/`, allow: false }]]);
    answer({ status: 200, body: { demoSites: [], stopped: 1 } });
    expect(await done).toBe(true);
    expect([said(), useDemos.getState().byProject.p]).toEqual([['CUT only reads localhost:5173 from now on. The work on it that was under way was stopped.'], []]);
  });
  it('promises nothing it cannot keep when somebody allows it', async () => {
    const done = setDemo('p', DEMO, true);
    answer({ status: 200, body: { demoSites: [DEMO], stopped: 0 } });
    await done;
    expect(said()[0]).toContain(RISK);
    expect(RISK).toBe('CUT avoids buttons it recognises as delete, pay, send, publish or sign out, but it can miss some. Mark only sites whose data you can lose.');
  });
  it('passes on what the server says when the work has not ended', async () => {
    const done = setDemo('p', DEMO, false);
    answer({ status: 503, body: { error: 'CUT may no longer change localhost:5173, but the work on it has not ended yet.' } });
    expect(await done).toBe(false);
    expect(said()).toEqual(['CUT may no longer change localhost:5173, but the work on it has not ended yet.']);
  });
});
