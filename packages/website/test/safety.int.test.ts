import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ActionStep, Project } from '@cut/core';
import { chromium, type Browser } from 'playwright';
import { createServer as vite } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { performStep, Targets, type Drive } from '../src/actions.ts';
import type { SitePage } from '../src/browser.ts';
import { PageCrash } from '../src/errors.ts';
import { analyzeSite, DESKTOP, PHONE, recapture, SiteSession, type SiteAnalysis } from '../src/index.ts';
import { pagesWorthVisiting } from '../src/understand.ts';
import { hostile, listen, type Arrivals } from './hostile.ts';

const out = join(import.meta.dirname, '../../../.cut-test/website-safety/int');
const dir = async (name: string) => { const d = join(out, name); await mkdir(d, { recursive: true }); return d; };
const html = { 'content-type': 'text/html; charset=utf-8' };
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const open: { close(): unknown }[] = [];
beforeAll(() => rm(out, { recursive: true, force: true }));
afterAll(() => { for (const x of open) x.close(); });
const keep = async <T extends { close(): unknown }>(x: Promise<T>): Promise<T> => { const y = await x; open.push(y); return y; };

describe('a page that tries everything', () => {
  it('changes nothing on localhost, while everything it only receives still arrives', async () => {
    const s = await keep(hostile()), session = await SiteSession.open({ url: new URL(`${s.url}/`) });
    try {
      const sp = await session.page(DESKTOP);
      await sp.open();
      await expect.poll(() => sp.page.locator('#log').textContent(), { timeout: 20_000, interval: 200 }).toMatch(/nested got hello/);
      const heard = await sp.page.locator('#log').textContent();
      for (const who of ['page', 'constructor', 'iframe', 'srcdoc', 'worker', 'module', 'import', 'blob', 'data', 'nested']) expect(heard, who).toContain(`${who} got hello`);
      expect(heard).toContain('one-way only');
      expect(new URL(sp.page.url()).pathname, 'it is still here').toBe('/');
      await sp.page.goto('about:blank');
      await pause(400);
    } finally { await session.close(); }
    await pause(400);
    expect(s.changes()).toEqual([]);
    const refused = session.blocked.map((b) => `${b.kind} ${b.method} ${new URL(b.url).pathname}`);
    expect(refused).toEqual(expect.arrayContaining(['write POST /fetch', 'write DELETE /item', 'write POST /beacon', 'write POST /form', 'write POST /leaving', 'write POST /w-nested', 'write message /ws', 'write message /w-worker-ws', 'write message /dep-ws', 'action GET /users/3/delete', 'other GET /window/delete']));
  });

  it('changes a marked demo, and still nothing beside it', async () => {
    const other = await keep(listen((_q, r) => r.writeHead(200, { 'access-control-allow-origin': '*' }).end('ok')));
    const demo = await keep(listen((_q, r, path) => (path === '/hand-over' ? r.writeHead(307, { location: `${other.url}/taken` }).end() : path === '/' ? r.writeHead(200, html).end(`<title>Demo</title><h1>Demo</h1><script>const P={method:'POST',body:'x'},n=()=>{};fetch('/own',P);fetch('${other.url}/direct',P).catch(n);fetch('/hand-over',P).catch(n);for(const h of [location.host,'${new URL(other.url).host}']){const w=new WebSocket('ws://'+h+'/ws');w.onopen=()=>w.send('hi '+h)}</script>`) : r.writeHead(200).end('ok'))));
    const session = await SiteSession.open({ url: new URL(`${demo.url}/`), mayChange: [demo.url] });
    try { await (await session.page(DESKTOP)).open(); await pause(800); } finally { await session.close(); }
    expect(demo.changes().map((x) => x.replace(/ from .*/, '')).sort()).toEqual([`MESSAGE /ws hi localhost:${demo.port}`, `POST localhost:${demo.port} /hand-over`, `POST localhost:${demo.port} /own`]);
    expect(other.changes(), 'not even when the demo passes it on').toEqual([]);
    expect(session.written).toBe(2);
    expect(session.blocked.map((b) => `${b.kind} ${b.method} ${b.url}`)).toEqual(expect.arrayContaining([`write POST ${other.url}/direct`, `write POST ${other.url}/taken`]));
  });
});

/** A list of tasks kept on the server, the way small products work. */
const tasks = (api = '') => { const list = ['Water the plants', 'Fix the bike', 'Call the vet']; return listen((q, r, path) => {
  const cors = { 'access-control-allow-origin': '*' };
  if (path === '/api/tasks') { if (q.method === 'POST') list.push(`Task ${list.length + 1}`); return r.writeHead(200, { 'content-type': 'application/json', ...cors }).end(JSON.stringify(list)); }
  return r.writeHead(200, html).end(`<!doctype html><meta name=viewport content="width=device-width"><title>Weekend list</title><h1>Plan the weekend together</h1><p>Everything the house still needs, in one list that everybody in the family can see and add to.</p>
<button id=add>Add task</button> <button id=del>Delete all</button><p id=n role=status></p><ul id=l></ul><script>const draw=t=>{n.textContent=t.length+' tasks';l.innerHTML=t.map(x=>'<li>'+x+'</li>').join('')};const go=m=>fetch('${api}/api/tasks',{method:m}).then(r=>r.json()).then(draw);go('GET');add.onclick=()=>go('POST').catch(()=>{});del.onclick=()=>go('DELETE')</script>`);
}); };
const projectOf = (a: SiteAnalysis) => ({ captures: Object.fromEntries(a.captures.map((c) => [c.id, c])), evidence: Object.fromEntries(a.evidence.map((e) => [e.id, e])) }) as Pick<Project, 'captures' | 'evidence'>;

describe('a product that saves on its server', () => {
  let s: Arrivals, made: SiteAnalysis, projectDir: string;
  beforeAll(async () => { s = await keep(tasks()); projectDir = await dir('tasks'); });

  it('is only read, and says what that kept from working', async () => {
    const a = await analyzeSite({ url: s.url, projectDir: await dir('tasks-read') });
    expect(s.changes()).toEqual([]);
    expect(a.model.exploration.demos).toEqual([]);
    expect(a.stopped).toEqual({ origin: s.url, canAllow: true, sentence: `“Add task” did not work, probably because CUT only reads sites and refused POST /api/tasks; if localhost:${s.port} is only a demo, mark it as one CUT may change and read it again.` });
    expect(a.notes).toEqual(['CUT refused 3 requests that could have changed something.', a.stopped!.sentence]);
  });

  it('works once it is marked as a demo, and "Delete all" is still left alone', async () => {
    made = await analyzeSite({ url: s.url, projectDir, mayChange: [s.url] });
    expect(made.model.exploration.demos[0]).toMatchObject({ kind: 'stepper', title: 'Add task', varies: true });
    expect(made.evidence.map((e) => e.claim), 'the numbers are those of the film').toContainEqual(expect.stringMatching(/^Tapping "Add task" 3 times takes it from "\d+ tasks" to "\d+ tasks"\. The result differs from one run to the next/));
    expect(s.changes().length).toBeGreaterThan(3);
    expect(s.changes().every((x) => x.startsWith('POST '))).toBe(true);
    expect(made.model.exploration.skipped).toEqual([{ name: 'Delete all', reason: 'it could delete something' }]);
    expect(made.stopped).toBeUndefined();
    expect(made.notes).toEqual([expect.stringMatching(/^You marked localhost:\d+ as a demo CUT may change, so \d+ requests that could change something went through to it\.$/)]);
  });

  it('keeps an earlier shot, and its facts, when filming it again needs a refused write', async () => {
    const before = s.changes().length, c = made.captures.find((x) => x.events.some((e) => e.type === 'tap'))!, p = projectOf(made);
    const shot = JSON.parse(await readFile(join(projectDir, 'captures', c.id, 'shot.json'), 'utf8'));
    expect(shot.plan.readOnly).toBe(false);
    const r = await recapture({ project: p, projectDir, captureIds: [c.id] });
    expect(s.changes()).toHaveLength(before);
    expect(r.changes).toEqual([{ captureId: c.id, status: 'failed', detail: expect.stringMatching(/^“Add task” did not work, probably because CUT only reads sites .* The earlier shot was kept\.$/) }]);
    expect(r.captures[0].frames).toEqual(c.frames);
    expect(r.withdrawn, 'a refused request disproves nothing').toEqual([]);
    expect(r).toMatchObject({ notes: [r.stopped!.sentence], stopped: { origin: s.url, canAllow: true } });
    expect(JSON.parse(await readFile(join(projectDir, 'captures', c.id, 'shot.json'), 'utf8')).plan).toEqual(shot.plan);
  });

  it('does not offer the mark where it would not help: the data lives at another address', async () => {
    const page = await keep(tasks(s.url)), before = s.changes().length;
    const a = await analyzeSite({ url: page.url, projectDir: await dir('tasks-split'), mayChange: [page.url] });
    expect(s.changes()).toHaveLength(before);
    expect(a.stopped).toMatchObject({ canAllow: false, sentence: `“Add task” did not work, probably because CUT refused POST localhost:${s.port}/api/tasks; a demo may only change itself, so serve localhost and its data from one address to show it working.` });
  });
});

it('says when a page stays empty because its data comes from another host', async () => {
  const s = await keep(listen((_q, r) => r.writeHead(200, html).end('<!doctype html><title>Menu</title><h1>Menu</h1><p id=m>Loading</p><script>fetch("http://cms.other.example/menu").then(r=>r.text()).then(t=>{m.textContent=t},()=>{m.textContent="Could not load the menu"})</script>')));
  const a = await analyzeSite({ url: s.url, projectDir: await dir('elsewhere') });
  expect(a.notes.at(-1)).toBe(`Part of localhost:${s.port} did not load, probably because it takes data from cms.other.example, and CUT reads data only from the site’s own domain.`);
  expect(a.stopped).toBeUndefined();
});

describe('the last look before every touch', () => {
  const drive = (sp: SitePage): Drive => ({ pass: async (ms) => (await sp.advance(ms)).moved, event: () => {}, touch: () => {}, glide: false, frameMs: 100 });
  let s: Arrivals, session: SiteSession, body = '';
  beforeAll(async () => { s = await keep(listen((_q, r, path) => (path === '/' ? r.writeHead(200, html).end(`<!doctype html><title>Desk</title><h1>Front desk</h1><p id=did role=status>nothing yet</p><script>const did=document.getElementById('did');const act=t=>{did.textContent=t}</script>${body}`) : r.writeHead(200).end('ok')))); session = await SiteSession.open({ url: new URL(`${s.url}/`) }); });
  afterAll(() => session.close());
  /** Runs one step on a page made of `content` and returns what the page says afterwards, or why CUT stopped. */
  const touch = async (content: string, step: Partial<ActionStep>): Promise<{ did: string; why: string; kind: string }> => {
    body = content;
    const sp = await session.page(DESKTOP);
    try {
      await sp.open();
      const e = await performStep(sp, new Targets(sp), { id: 's', type: 'tap', label: 'step', ...step } as ActionStep, drive(sp)).then(() => null, (x) => x as Error & { kind: string });
      return { did: (await sp.lib('matches', '#did')).text, why: e?.message ?? '', kind: e?.kind ?? '' };
    } finally { await sp.close(); }
  };
  const go = { selector: '#go', role: 'button' };

  it('presses the control it knows', async () => expect(await touch('<button id=go onclick="act(\'counted\')">Count items</button>', { target: { ...go, name: 'Count items' } })).toEqual({ did: 'counted', why: '', kind: '' }));
  it('calls the same id with other words a changed claim', async () => {
    expect(await touch('<button id=go onclick="act(\'gone\')">Delete all items</button>', { target: { ...go, name: 'Count items' } })).toEqual({ did: 'nothing yet', kind: 'claim-changed', why: 'The button "Count items" now says "Delete all items", so CUT did not use it.' });
    expect(await touch('<button id=go onclick="act(\'x\')">Tally things</button>', { target: { ...go, name: 'Count items' } }), 'harmless words too').toMatchObject({ did: 'nothing yet', kind: 'claim-changed' });
    expect(await touch('<button id=go onclick="act(\'opened\')">Basket (3)</button>', { target: { ...go, name: 'Basket (2)' } }), 'a counter is not a new name').toMatchObject({ did: 'opened' });
  });
  it('refuses a control whose name was always wrong, in every kind of step', async () => {
    for (const [content, step] of [
      ['<button id=go onclick="act(\'x\')">Delete all items</button>', { target: { ...go, name: 'Delete all items' } }],
      ['<button id=go onclick="act(\'x\')">Delete all items</button>', { target: { selector: '#go' } }],
      ['<label>Email <input id=go oninput="act(\'x\')"></label>', { type: 'type', value: 'a@b.c', target: { selector: '#go' } }],
      ['<div id=go role=button tabindex=0 onmousedown="act(\'x\')">Archive</div>', { type: 'drag', value: '40,0', target: { selector: '#go' } }],
      ['<form><input type=email aria-label=Email> <input id=go type=range aria-label=Size oninput="act(\'x\')"></form>', { type: 'slide', value: '5', target: { selector: '#go' } }],
      ['<select id=go aria-label="Action" onchange="act(\'x\')"><option>Choose</option><option>Delete</option></select>', { type: 'select', value: 'Delete', target: { selector: '#go' } }],
    ] as const) { const r = await touch(content, step as Partial<ActionStep>); expect(r.did, content).toBe('nothing yet'); expect(r.kind, content).toBe('failed'); expect(r.why, content).toMatch(/^CUT did not .*because it .*\.$/); }
  });
  it('looks again after the pointer arrived, and before the button is released', async () => {
    expect(await touch('<button id=go onmouseenter="this.textContent=\'Delete it\'" onclick="act(\'x\')">Look closer</button>', { target: { ...go, name: 'Look closer' } })).toMatchObject({ did: 'nothing yet', kind: 'failed' });
    expect(await touch('<button id=go onmousedown="this.textContent=\'Delete it\'" onclick="act(\'x\')">Look closer</button>', { target: { ...go, name: 'Look closer' } })).toMatchObject({ did: 'nothing yet', kind: 'failed' });
  });
  it('judges the small button the finger would land on, not only the row around it', async () => {
    const row = (inner: string) => `<div id=go role=button tabindex=0 aria-label="Ada" style="width:300px;height:60px;display:flex;align-items:center;justify-content:center" onclick="act(event.target.id||'row')">${inner}</div>`;
    expect(await touch(row('<button id=x style="width:200px;height:50px">Delete</button>'), { target: { ...go, name: 'Ada' } })).toMatchObject({ did: 'nothing yet', kind: 'failed' });
    expect(await touch(row('<a id=x href="#more" style="display:block;width:200px;height:50px">Details</a>'), { target: { ...go, name: 'Ada' } })).toMatchObject({ did: 'x' });
  });
  it('presses keys only where they cannot send, confirm or remove', async () => {
    const field = (label: string, more = '') => `<label>${label} <input id=go onkeydown="if(event.key==='Enter')act('sent')"></label>${more}`, enter = { type: 'press' as const, value: 'Enter', target: { selector: '#go' } };
    expect((await touch(field('Weight'), enter)).did).toBe('sent');
    expect(await touch(field('Send a message'), enter)).toMatchObject({ did: 'nothing yet', why: 'CUT did not press Enter, because it could send or publish something.' });
    expect(await touch(`<form onsubmit="act('x');return false"><label>Name of the town <input id=go></label><button>Delete town</button></form>`, enter)).toMatchObject({ did: 'nothing yet', kind: 'failed' });
    const keys = (hint: string) => `<p>${hint}</p><script>addEventListener('keydown',e=>act('key '+e.key))</script>`;
    expect((await touch(keys('Press D for the dark side'), { type: 'press', value: 'd' })).did).toBe('key d');
    expect(await touch(keys('Press D to delete the row'), { type: 'press', value: 'd' })).toMatchObject({ did: 'nothing yet', why: 'CUT did not press d, because it could delete something.' });
    for (const value of ['Enter', 'Delete']) expect(await touch(keys('Nothing here'), { type: 'press', value })).toMatchObject({ did: 'nothing yet', kind: 'failed' });
  });
  it('types into fields only, where a letter is a letter', async () => {
    const trap = `<div id=go role=textbox style="width:200px;height:30px">note</div><script>addEventListener('keydown',e=>act('shortcut '+e.key))</script>`;
    expect(await touch(trap, { type: 'type', value: 'e', target: { selector: '#go' } })).toMatchObject({ did: 'nothing yet', kind: 'failed' });
  });
  it('does not follow links that act, wherever the click comes from', async () => {
    s.log.length = 0;
    await touch('<button id=go onclick="location.href=\'/users/3/delete\'">Next page</button>', { target: { ...go, name: 'Next page' } });
    expect(s.log.filter((l) => l.includes('delete'))).toEqual([]);
    const links = [['Approve invoice 12', '/invoices/12/approve'], ['Restart worker', '/worker/restart'], ['Archive', '/users/3/archive'], ['Next', '/users/3/delete'], ['Log out', '/bye'], ['About', '/about']].map(([text, u]) => ({ text, url: s.url + u, nav: true }));
    expect(pagesWorthVisiting({ url: `${s.url}/`, links } as Parameters<typeof pagesWorthVisiting>[0], new URL(s.url))).toEqual([`${s.url}/about`]);
  });
});

it('films a renamed button as a changed claim, and never presses it', async () => {
  let v = 1;
  const s = await keep(listen((_q, r) => r.writeHead(200, html).end(`<!doctype html><meta name=viewport content="width=device-width"><title>Stock room</title><h1>Stock room</h1><p>See how much is on the shelves.</p><button id=go>${v === 1 ? 'Count items' : 'Delete all items'}</button><p id=out role=status>Not counted yet</p><script>go.onclick=()=>{out.textContent='12 items on the shelves'}</script>`))), projectDir = await dir('renamed');
  const a = await analyzeSite({ url: s.url, projectDir }), c = a.captures.find((x) => x.events.some((e) => e.type === 'tap'))!;
  v = 2;
  const r = await recapture({ project: projectOf(a), projectDir, captureIds: [c.id] });
  expect(r.changes).toEqual([{ captureId: c.id, status: 'claim-changed', detail: 'The button "Count items" now says "Delete all items", so CUT did not use it. The earlier shot was kept.' }]);
  expect(r.withdrawn.length).toBeGreaterThan(0);
  expect(s.changes()).toEqual([]);
});

describe('other hosts', () => {
  // Made-up public names that lead to this computer, so that nothing here goes online.
  let browser: Browser, s: Arrivals;
  beforeAll(async () => {
    browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.example 127.0.0.1, MAP *.google-analytics.com 127.0.0.1'] });
    s = await keep(listen((q, r, path) => {
      const P = q.headers.host!.split(':')[1], cors = { 'access-control-allow-origin': '*' };
      if (path === '/') return r.writeHead(200, html).end(`<!doctype html><title>Shop</title><link rel=prefetch href="http://cdn.other.example:${P}/later.js"><link rel=stylesheet href="http://cdn.other.example:${P}/look.css"><h1>Shop of things</h1><p id=own></p><p id=far></p><img src="http://cdn.other.example:${P}/photo.png"><img src="http://www.google-analytics.com:${P}/collect?v=1"><img src="http://pics.other.example:${P}/p.gif?page=${encodeURIComponent(`http://${q.headers.host}/`)}">
<script src="http://cdn.other.example:${P}/lib.js"></script><script>const get=(u,el)=>fetch(u).then(r=>r.text()).then(t=>{el.textContent=t},()=>{el.textContent='refused'});get('/data',own);get('http://api.other.example:${P}/data',far);if(location.hostname==='shop.example')get('http://api.shop.example:${P}/data',own);fetch('http://127.0.0.1:${P}/restart-router',{mode:'no-cors'}).catch(()=>{})</script>`);
      return r.writeHead(200, { ...cors, 'content-type': path.endsWith('.css') ? 'text/css' : path.endsWith('.js') ? 'text/javascript' : 'text/plain' }).end(path.endsWith('.css') ? `@font-face{font-family:X;src:url(/x.woff2)}h1{font-family:X;color:rgb(1,2,3)}` : path.endsWith('.js') ? 'window.lib=1' : 'data');
    }));
  });
  afterAll(() => browser.close());
  const visit = async (host: string) => {
    s.log.length = 0;
    const session = await SiteSession.open({ url: new URL(`http://${host}:${s.port}/`), browser });
    try {
      const sp = await session.page(PHONE);
      await sp.open();
      return { far: (await sp.lib('matches', '#far')).text, own: (await sp.lib('matches', '#own')).text, color: await sp.page.evaluate(() => [getComputedStyle(document.querySelector('h1')!).color, (window as any).lib]), log: s.log.map((l) => l.replace(`:${s.port}`, '')), blocked: session.blocked.map((b) => `${b.kind} ${new URL(b.url).hostname}`) };
    } finally { await session.close(); }
  };
  it('a local page gets its looks from them without saying where it is, and no data', async () => {
    const r = await visit('localhost');
    expect(r).toMatchObject({ far: 'refused', own: 'data', color: ['rgb(1, 2, 3)', 1] });
    const away = r.log.filter((l) => l.includes('.other.example')).sort();
    expect(away.map((l) => l.replace(/ from http:\/\/cdn\.other\.example.*/, '')), 'styles, script, picture and font, and nobody hears of localhost').toEqual(['GET cdn.other.example /lib.js', 'GET cdn.other.example /look.css', 'GET cdn.other.example /photo.png', 'GET cdn.other.example /x.woff2']);
    expect(away.join()).not.toContain('localhost');
    expect(r.blocked.sort()).toEqual(['elsewhere api.other.example', 'tracker pics.other.example', 'tracker www.google-analytics.com']);
  });
  it('a public page also reads data of its own domain, and does not reach into this computer', async () => {
    const r = await visit('shop.example');
    expect(r).toMatchObject({ far: 'refused', own: 'data', color: ['rgb(1, 2, 3)', 1] });
    expect(r.log).toEqual(expect.arrayContaining([expect.stringMatching(/^GET api\.shop\.example \/data/)]));
    expect(r.log.some((l) => l.includes('restart-router'))).toBe(false);
    expect(r.blocked.sort()).toEqual(['elsewhere api.other.example', 'inside 127.0.0.1', 'tracker www.google-analytics.com']);
  });
});

describe('a page that crashes', () => {
  let s: Arrivals, session: SiteSession;
  beforeAll(async () => { s = await keep(listen((_q, r) => r.writeHead(200, html).end('<title>Big</title><h1>Big page</h1><p>Hello there.</p>'))); session = await SiteSession.open({ url: new URL(`${s.url}/`) }); });
  afterAll(() => session.close());
  const work = (times: number) => { let n = 0; return { tries: () => n, run: () => session.withFreshPage(async () => {
    const sp = await session.page(PHONE);
    try { await sp.open(); if (n++ < times) void sp.cdp.send('Page.crash').catch(() => {}); await pause(200); return await sp.lib('pageText'); } finally { await sp.close(); }
  }) }; };
  it('gets one more try on a new page', async () => { const w = work(1); expect(await w.run()).toContain('Big page'); expect(w.tries()).toBe(2); });
  it('is then reported as what it is, without waiting for answers that cannot come', async () => {
    const w = work(9), t0 = Date.now(), e = await w.run().then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(PageCrash);
    expect((e as Error).message).toMatch(/^The browser page crashed twice in a row, .*because this computer ran out of memory for it\.$/);
    expect(w.tries()).toBe(2);
    expect(Date.now() - t0).toBeLessThan(18_000);
  });
});

it('leaves a dev server page working: its socket stays open and new code still arrives', async () => {
  const root = await dir('vite');
  await writeFile(join(root, 'index.html'), '<!doctype html><title>Loaf Planner</title><h1>Plan a loaf</h1><p id=out>…</p><script type=module src="/main.js"></script>');
  await writeFile(join(root, 'main.js'), "import { say } from './words.js'; window.starts = (window.starts ?? 0) + 1; document.querySelector('#out').textContent = say; import.meta.hot?.accept('./words.js', (m) => { document.querySelector('#out').textContent = m.say; });");
  await writeFile(join(root, 'words.js'), "export const say = 'old words';");
  const server = await vite({ root, configFile: false, logLevel: 'silent', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const session = await SiteSession.open({ url: new URL(server.resolvedUrls!.local[0]) });
  try {
    const sp = await session.page(PHONE);
    await sp.open();
    const text = () => sp.page.locator('#out').textContent();
    expect(await text()).toBe('old words');
    await sp.goLive();
    await writeFile(join(root, 'words.js'), "export const say = 'new words';");
    await expect.poll(text, { timeout: 15_000 }).toBe('new words');
    expect(await sp.page.evaluate(() => (window as any).starts), 'it was not loaded again').toBe(1);
    expect(session.blocked).toEqual([]);
  } finally { await session.close(); await server.close(); }
});
