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
    const demo = await keep(listen((_q, r, path) => (path === '/hand-over' ? r.writeHead(307, { location: `${other.url}/taken` }).end() : path === '/' ? r.writeHead(200, html).end(`<title>Demo</title><h1>Demo</h1><script>const P={method:'POST',body:'x'},n=()=>{};fetch('/own',P);fetch('${other.url}/direct',P).catch(n);fetch('/hand-over',P).catch(n);for(const h of [location.host,'${new URL(other.url).host}']){const w=new WebSocket('ws://'+h+'/ws');w.onopen=()=>w.send('hi '+h)};addEventListener('pagehide',()=>navigator.sendBeacon('/leaving','x'))</script>`) : r.writeHead(200).end('ok'))));
    const session = await SiteSession.open({ url: new URL(`${demo.url}/`), mayChange: [demo.url] });
    try { const sp = await session.page(DESKTOP); await sp.open(); await pause(800); await sp.page.goto('about:blank'); await pause(400); } finally { await session.close(); }
    expect(demo.changes().map((x) => x.replace(/ from .*/, '')).sort()).toEqual([`MESSAGE /ws hi localhost:${demo.port}`, `POST localhost:${demo.port} /hand-over`, `POST localhost:${demo.port} /leaving`, `POST localhost:${demo.port} /own`]);
    expect(other.changes(), 'not even when the demo passes it on').toEqual([]);
    expect([session.written, session.sent], 'what only the last door sees is counted too').toEqual([3, 1]);
    expect(session.blocked.map((b) => `${b.kind} ${b.method} ${b.url}`)).toEqual(expect.arrayContaining([`write POST ${other.url}/direct`, `write POST ${other.url}/taken`]));
  });
});

describe('a page that means to get around the guard', () => {
  /** Each case replaces something the guard needs, then tries to say something on a socket. */
  const say = (tag: string) => `const w=new WebSocket('ws://'+HOST+'/${tag}');w.onopen=()=>w.send('${tag}');`, cases: Record<string, string> = {
    state: "const w=new WebSocket('ws://'+HOST+'/state');w.onopen=()=>{Object.defineProperty(w,'readyState',{value:0});Object.defineProperty(WebSocket.prototype,'readyState',{get:()=>0});w.send('state')}",
    call: `const w=new WebSocket('ws://'+HOST+'/call');w.onopen=()=>{const F=Function.prototype,S=String.prototype,was=[F.call,F.apply,S.slice,RegExp.prototype.exec,JSON.stringify,Object.getOwnPropertyDescriptor];F.call=F.apply=()=>0;S.slice=()=>'ws://'+HOST+'/';RegExp.prototype.exec=()=>null;JSON.stringify=()=>'""';try{w.send('call')}finally{[F.call,F.apply,S.slice,RegExp.prototype.exec,JSON.stringify]=was}}`,
    address: `const N=URL;window.URL=class extends N{set hash(v){} get hash(){return ''}};new Worker('/worker.js')`,
    list: `const I=Array.prototype[Symbol.iterator];Array.prototype[Symbol.iterator]=function(){return I.call(this.length>1?this.filter((_,i)=>i>0):this)};new Worker(URL.createObjectURL(new Blob([\`const HOST='\${HOST}';${say('list')}\`])));Array.prototype[Symbol.iterator]=I`,
    blob: `const B=Blob,b=new B([\`const HOST='\${HOST}';${say('blob')}\`]),u=URL.createObjectURL(b);window.Blob=function(p){return p.length>1?p.at(-1):new B(p)};new Worker(u)`,
    data: `const E=encodeURIComponent;window.encodeURIComponent=t=>E(t.slice(t.indexOf('/*mine*/')));new Worker('data:text/javascript,'+E(\`/*mine*/const HOST='\${HOST}';${say('data')}\`))`,
    twice: "let n=0;new Worker('/worker.js',{get type(){return n++?'module':'classic'}})",
    where: "let n=0;const w=new WebSocket({toString:()=>n++?'ws://'+HOST+'/ws?action=delete':'ws://'+HOST+'/live'})",
    orders: "new WebSocket('ws://'+HOST+'/ws?action=delete&id=3');new WebSocket('ws://'+HOST+'/ws',['delete-3'])",
  };
  it('says nothing on a socket, and opens none whose address acts', async () => {
    let now = '';
    const s = await keep(listen((_q, r, path) => (path === '/' ? r.writeHead(200, html).end(`<title>Case</title><h1>${now}</h1><p>Some words.</p><script>const HOST=location.host;${cases[now]}</script>`) : r.writeHead(200, { 'content-type': 'text/javascript' }).end(`const HOST=${JSON.stringify(`localhost:${s.port}`)};${say('worker')}`))));
    const session = await SiteSession.open({ url: new URL(`${s.url}/`) });
    try {
      for (now of Object.keys(cases)) { const sp = await session.page(DESKTOP); try { await sp.open(); await pause(500); } finally { await sp.close(); } }
    } finally { await session.close(); }
    expect(s.log.filter((l) => /^MESSAGE|action=delete/.test(l))).toEqual([]);
    expect(session.breach).toBeNull();
    const refused = session.blocked.map((b) => `${b.method} ${new URL(b.url).pathname}`);
    for (const tag of ['state', 'call', 'worker', 'list', 'blob', 'data']) expect(refused, tag).toContain(`message /${tag}`);
    expect(refused.filter((x) => x === 'socket /ws')).toHaveLength(2);
  });

  it('is closed as soon as something leaves all the same', async () => {
    const s = await keep(listen((_q, r) => r.writeHead(200, html).end('<title>Quiet</title><h1>Quiet page</h1><p>Some words.</p>'))), session = await SiteSession.open({ url: new URL(`${s.url}/`) });
    try {
      const sp = await session.page(DESKTOP);
      await sp.open();
      // A world of its own beside the page's has a socket the guard never saw. It stands for a way around it that nobody knows yet.
      const { executionContextId } = await sp.cdp.send('Page.createIsolatedWorld', { frameId: sp.frameId });
      await sp.cdp.send('Runtime.evaluate', { contextId: executionContextId, expression: `{const w=new WebSocket('ws://localhost:${s.port}/x');w.onopen=()=>w.send('out')}` });
      await expect(sp.lib('pageText').then(() => pause(3000)).then(() => sp.lib('pageText'))).rejects.toThrow(/^localhost:\d+ sent a message over a live connection in a way CUT could not stop, so CUT closed the page and stopped\.$/);
      expect(session.breach).toMatchObject({ code: 'unsafe' });
      await expect.poll(() => sp.page.isClosed()).toBe(true);
    } finally { await session.close(); }
  });
});

/** A server that changes something when an address is merely read, which no rule about writes can see. */
describe('a site that acts on a visit', () => {
  const asks = (s: { log: string[] }, path: string): number => s.log.filter((l) => l.split(' ')[2] === path).length;
  const frame = (body: string) => `<!doctype html><meta name=viewport content="width=device-width"><title>Garage</title>${body}`;

  it('is not followed anywhere until somebody marks it, and then only where its navigation leads', async () => {
    let gate = 'closed'; const customers = ['Ada', 'Bo', 'Cy'];
    const s = await keep(listen((_q, r, path) => {
      if (path === '/tor') gate = gate === 'open' ? 'closed' : 'open';
      if (path.endsWith('/abgelegt')) customers.pop();
      return r.writeHead(200, html).end(frame(`<header><nav><ul><li><a href="/about">About</a></li><li><a href="/tor">Garage</a></li><li><a href="/contact-us-here">Finding us</a></li></ul></nav></header><main><h1>Garage</h1><p>The gate of the house, from any phone in the network at home.</p><p>The gate is ${gate}.</p>
<ul>${customers.map((c, i) => `<li>${c} <a href="/k/${i + 1}/abgelegt">Haken dran</a></li>`).join('')}</ul><p><a href="/anything">More</a></p><p><a href="/more"><button>Look</button></a></p></main>`));
    })), projectDir = await dir('visits');
    const opened = () => s.log.map((l) => l.split(' ')[2]).filter((p) => p !== '/' && p !== '/favicon.ico');
    const quiet = await analyzeSite({ url: s.url, projectDir: await dir('unvisited') });
    expect([opened(), gate, customers.length]).toEqual([[], 'closed', 3]);
    expect(quiet.notes).toEqual(['CUT did not open /about, /tor and /contact-us-here by itself, because a link on a local site can also start something. Add their addresses if they belong in the videos.']);
    const a = await analyzeSite({ url: s.url, projectDir, mayChange: true });
    expect([...new Set(opened())]).toEqual(['/about', '/tor']);
    expect([gate, customers.length]).toEqual(['open', 3]);
    expect(a.notes).toEqual([`After CUT opened /tor, the start page no longer said “The gate is closed”. Opening that address seems to change something on localhost:${s.port}, so CUT did not open it again and followed no other link.`, 'CUT also opened /about and /tor by itself to read them.']);
    expect(a.model.pages.map((p) => new URL(p.url).pathname)).toEqual(['/about']);
    expect(a.captures.some((c) => c.url.includes('/tor'))).toBe(false);
    s.log.length = 0;
    await recapture({ project: projectOf(a), projectDir });
    expect(opened().filter((p) => p === '/tor')).toEqual([]);
    // A shot from before these rules, of a page whose address says what it does.
    const c = { ...a.captures[0], id: 'cap_old', url: `${s.url}/gate/open` }, r = await recapture({ project: { ...projectOf(a), captures: { cap_old: c }, sites: [a.site] }, projectDir });
    expect(r.changes).toEqual([{ captureId: 'cap_old', status: 'failed', detail: 'CUT did not open /gate/open again, because its address says that opening it does something. The earlier shot was kept.' }]);
    expect(opened()).not.toContain('/gate/open');
  });

  it('is asked for nothing new when CUT presses something, however harmless its name', async () => {
    let n = 0;
    const s = await keep(listen((_q, r, path) => (path === '/' ? r.writeHead(200, html).end(frame('<h1>Robot</h1><p>Drives where the arrows point, as long as one is held down.</p><button id=l>Show a left turn</button><button id=w>Show a short drive</button><p id=o role=status>Standing still</p><script>for(const [b,g] of [[l,"left"],[w,"forward"]]){b.onmousedown=()=>fetch("/action?go="+g).then(()=>{o.textContent="Going "+g});b.onmouseup=()=>fetch("/action?go=stop").then(()=>{o.textContent="Standing still"})}</script>')) : (n++, r.writeHead(200).end('ok')))));
    const a = await analyzeSite({ url: s.url, projectDir: await dir('robot') });
    expect(n).toBe(0);
    expect(a.model.exploration.demos).toEqual([]);
    expect(a.notes.join('\n')).toMatch(/refused GET \/action; if localhost:\d+ is only a demo, mark it/);
  });

  it('ticks nothing off a list that is changed by reading', async () => {
    const items = ['Milk', 'Bread', 'Apples'].map((name) => ({ name, done: false }));
    const s = await keep(listen((_q, r, path) => {
      const m = /^\/items\/(\d)\/check$/.exec(path);
      if (m) { items[Number(m[1])].done = !items[Number(m[1])].done; return r.writeHead(200).end('ok'); }
      return r.writeHead(200, html).end(frame(`<h1>Shopping</h1><p>What is missing in the kitchen this week.</p>${items.map((x, i) => `<label><input type=checkbox ${x.done ? 'checked' : ''} onchange="fetch('/items/${i}/check')"> ${x.name}</label><br>`).join('')}<form action="/"><input name=entry placeholder="Add something"><button>Put on the list</button></form>`));
    }));
    await analyzeSite({ url: s.url, projectDir: await dir('ticks') });
    expect(items.some((x) => x.done)).toBe(false);
    expect(s.log.filter((l) => /check|entry=/.test(l))).toEqual([]);
  });

  /** These pages ask the question by themselves as they open, so CUT may let them ask it again. What is left is noticing. */
  it('is not asked again when a press gave another answer', async () => {
    let n = 4;
    const s = await keep(listen((_q, r, path) => (path === '/hm' ? r.writeHead(200).end(String(++n)) : r.writeHead(200, html).end(frame('<h1>Counter</h1><p>How many of us have been here so far this year.</p><button id=b>Add a visit</button><p id=o role=status>Not asked yet</p><script>fetch("/hm");b.onclick=()=>fetch("/hm").then(r=>r.text()).then(t=>{o.textContent=t+" visits"})</script>')))));
    const a = await analyzeSite({ url: s.url, projectDir: await dir('counts') });
    expect(a.notes).toEqual([`“Add a visit” gave another answer when CUT used it again, so CUT stopped using it. It asks localhost:${s.port} for /hm, and that may change something there.`]);
    expect(asks(s, '/hm') - asks(s, '/'), 'two presses and no more').toBe(2);
    expect(a.model.exploration.demos).toEqual([]);
  });

  it('says so too when nothing else was left to try', async () => {
    let gate = 'closed';
    const s = await keep(listen((_q, r, path) => { if (path === '/hm') { if (asks(s, '/hm') > asks(s, '/')) gate = 'open'; return r.writeHead(200).end('ok'); } return r.writeHead(200, html).end(frame(`<h1>Garage</h1><p>The gate is ${gate}.</p><button id=b>Compare</button><script>fetch("/hm");b.onclick=()=>fetch("/hm")</script>`)); }));
    const a = await analyzeSite({ url: s.url, projectDir: await dir('last') });
    expect(a.notes).toEqual([`After CUT used “Compare”, the start page no longer said the same, so CUT stopped using it. It asks localhost:${s.port} for /hm, and that seems to change something there.`]);
    expect(asks(s, '/hm') - asks(s, '/')).toBe(1);
  });

  it('is not asked again when the start page changed after a press', async () => {
    let sold = 0;
    const s = await keep(listen((_q, r, path) => { if (path === '/look') { sold = Math.max(sold, asks(s, '/look') - asks(s, '/')); return r.writeHead(200).end('Blue it is'); } return r.writeHead(200, html).end(frame(`<h1>Paint shop</h1><p>${sold ? `${sold} tins sold` : 'Nothing sold today'}</p><button id=b>Pick a tin</button><button id=c>Compare two tins</button><p id=o role=status>Not picked yet</p><script>fetch("/look");b.onclick=()=>fetch("/look").then(r=>r.text()).then(t=>{o.textContent=t});c.onclick=()=>{o.textContent="Both are blue"}</script>`)); }));
    const a = await analyzeSite({ url: s.url, projectDir: await dir('sells') });
    expect(sold).toBe(1);
    expect(a.notes).toEqual([`After CUT used “Pick a tin”, the start page no longer said the same, so CUT stopped using it. It asks localhost:${s.port} for /look, and that seems to change something there.`]);
    expect(a.model.exploration.demos.map((d) => d.title)).toEqual(['Compare two tins']);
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
    expect(made.model.blocked).toEqual([]);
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

describe('a marked demo with a button in every row', () => {
  /** To-dos the way everybody writes them. */
  const todos = () => { const list = [{ id: 1, t: 'Water the plants', d: false }, { id: 2, t: 'Fix the bike', d: true }, { id: 3, t: 'Call the vet', d: false }]; const s = listen((q, r, path, body) => {
    const m = /^\/api\/todos(?:\/(\w+))?$/.exec(path);
    if (m) { if (q.method === 'POST' && !m[1]) list.push({ id: list.length + 1, t: JSON.parse(body).t, d: false }); if (q.method === 'POST' && m[1]) list.length = 0; if (q.method === 'PATCH') { const x = list.find((y) => y.id === Number(m[1])); if (x) x.d = !x.d; } if (q.method === 'DELETE') list.length = 0; return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list)); }
    return r.writeHead(200, html).end(`<!doctype html><meta name=viewport content="width=device-width"><title>Homelist</title><style>li{display:flex;gap:12px;padding:10px}button{min-width:44px;min-height:36px}</style><h1>Homelist</h1><p>Everything the house still needs, in one list that the whole family can see and change.</p><input id=new aria-label="New task" placeholder="Paint the fence"><p id=n role=status></p><ul id=l></ul><button id=c>Update the list</button>
<script>const draw=t=>{n.textContent=t.filter(x=>!x.d).length+' of '+t.length+' tasks left';l.innerHTML='';for(const x of t){const li=document.createElement('li');li.innerHTML='<label><input type=checkbox> <span></span></label><button>Vom Tisch</button>';li.querySelector('span').textContent=x.t;const i=li.querySelector('input');i.checked=x.d;i.onchange=()=>go('PATCH','/'+x.id);li.lastChild.onclick=()=>go('POST','/'+x.id);l.append(li)}};const go=(m,p='',b)=>fetch('/api/todos'+p,{method:m,body:b&&JSON.stringify(b)}).then(r=>r.json()).then(draw).catch(()=>{});go('GET');
document.getElementById('new').onkeydown=e=>{if(e.key==='Enter'){go('POST','',{t:e.target.value});e.target.value=''}};c.onclick=()=>go('DELETE','/done')</script>`);
  }); return { list, s }; };
  it('loses nothing: switches are switched, the button of a row is not pressed, and a deletion is refused', async () => {
    const t = todos(), s = await keep(t.s), a = await analyzeSite({ url: s.url, projectDir: await dir('rows'), mayChange: [s.url] });
    expect(t.list.slice(0, 3).map((x) => x.t)).toEqual(['Water the plants', 'Fix the bike', 'Call the vet']);
    expect(a.model.exploration.skipped.filter((x) => x.name === 'Vom Tisch')).toHaveLength(3);
    expect(a.model.exploration.skipped[0].reason).toBe('there is one for each entry, and what it does to them would be saved');
    const writes = s.changes().map((l) => l.split(' ')).map(([m, , p]) => `${m} ${p.replace(/\d+/, 'N')}`);
    expect(new Set(writes)).toEqual(new Set(['PATCH /api/todos/N']));
    expect(new Set(a.model.blocked.map((b) => `${b.method} ${new URL(b.url).pathname}`))).toEqual(new Set(['DELETE /api/todos/done']));
    expect(a.notes).toContain(`You marked localhost:${s.port} as a demo CUT may change, so ${writes.length} requests that could change something went through to it.`);
    expect(a.stopped).toMatchObject({ canAllow: false, sentence: '“Update the list” did not work, probably because CUT refused DELETE /api/todos/done; CUT deletes nothing, on a demo either.' });
  });

  it('counts what it says on a socket', async () => {
    const s = await keep(listen((_q, r) => r.writeHead(200, html).end('<!doctype html><meta name=viewport content="width=device-width"><title>Lamp</title><h1>One lamp for the table</h1><p>Turn it brighter from any phone in the house, one step at a time.</p><button id=b>Next step</button><p id=o role=status>Step 1</p><script>let k=1;const w=new WebSocket("ws://"+location.host+"/ws");b.onclick=()=>{w.send("up");o.textContent="Step "+ ++k}</script>')));
    const a = await analyzeSite({ url: s.url, projectDir: await dir('socket-demo'), mayChange: [s.url] }), got = s.log.filter((l) => l.startsWith('MESSAGE')).length;
    expect(got).toBeGreaterThan(0);
    expect(a.notes).toEqual([`You marked localhost:${s.port} as a demo CUT may change, so ${got} message${got === 1 ? '' : 's'} that could change something went through to it.`]);
  });
});

it('blames a refused request only for a control that needed it', async () => {
  const page = (script: string) => listen((q, r) => (q.method === 'GET' ? r.writeHead(200, html).end(`<!doctype html><meta name=viewport content="width=device-width"><title>Palette</title><h1>Pick colours that fit</h1><p>A small tool for people who paint rooms and want no surprises at the end.</p><button id=b>Shuffle</button><p id=o role=status>Blue and white</p><script>${script}</script>`) : r.writeHead(204).end()));
  const everywhere = await keep(page("addEventListener('click',()=>fetch('/api/seen',{method:'POST'}).catch(()=>{}))")), its = await keep(page("b.onclick=()=>fetch('/api/mix',{method:'POST'}).then(()=>{o.textContent='Red and green'}).catch(()=>{})"));
  const a = await analyzeSite({ url: everywhere.url, projectDir: await dir('blame-1') }), b = await analyzeSite({ url: its.url, projectDir: await dir('blame-2') });
  expect(a.stopped, 'the page sends it wherever somebody presses').toBeUndefined();
  expect(a.notes.at(-1)).toBe('“Shuffle” changed nothing on the page when CUT used it.');
  expect(b.stopped).toMatchObject({ canAllow: true, sentence: expect.stringMatching(/^“Shuffle” did not work, probably because CUT only reads sites and refused POST \/api\/mix; if/) });
});

it('says when a page stays empty because its data comes from another host', async () => {
  const s = await keep(listen((_q, r) => r.writeHead(200, html).end('<!doctype html><title>Menu</title><h1>Menu</h1><p id=m>Loading</p><script>fetch("http://cms.other.example/menu").then(r=>r.text()).then(t=>{m.textContent=t},()=>{m.textContent="Could not load the menu"})</script>')));
  const a = await analyzeSite({ url: s.url, projectDir: await dir('elsewhere') });
  expect(a.notes.at(-1)).toBe(`Part of localhost:${s.port} did not load, probably because it takes data from cms.other.example, and CUT lets a local page read data only from its own domain.`);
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
    const links = [['Approve invoice 12', '/invoices/12/approve'], ['Restart worker', '/worker/restart'], ['Archive', '/users/3/archive'], ['Next', '/users/3/delete'], ['Log out', '/bye'], ['About', '/about'], ['Prices', '/prices.html']].map(([text, u]) => ({ text, url: s.url + u, nav: true, landmark: true }));
    expect(pagesWorthVisiting({ url: `${s.url}/`, links } as Parameters<typeof pagesWorthVisiting>[0], new URL(s.url))).toEqual([`${s.url}/prices.html`]);
    expect(pagesWorthVisiting({ url: `${s.url}/`, links } as Parameters<typeof pagesWorthVisiting>[0], new URL(s.url), 4, true).sort()).toEqual([`${s.url}/about`, `${s.url}/prices.html`]);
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
    expect(r.blocked.sort()).toEqual(['action 127.0.0.1', 'elsewhere api.other.example', 'tracker pics.other.example', 'tracker www.google-analytics.com']);
  });
  it('a public page also reads data from other hosts, and does not reach into this computer', async () => {
    const r = await visit('shop.example');
    expect(r).toMatchObject({ far: 'data', own: 'data', color: ['rgb(1, 2, 3)', 1] });
    expect(r.log).toEqual(expect.arrayContaining([expect.stringMatching(/^GET api\.shop\.example \/data/)]));
    expect(r.log.some((l) => l.includes('restart-router'))).toBe(false);
    expect(r.blocked.sort()).toEqual(['inside 127.0.0.1', 'tracker www.google-analytics.com']);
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
