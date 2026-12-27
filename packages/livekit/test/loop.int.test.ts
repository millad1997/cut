/**
 * The whole thing, with nothing replaced: a site is filmed, a short cut is composed and rendered by CUT, a live version is made
 * through the API, and a browser plays it. The site can also refuse to be framed, stop, change, and attack.
 */
import { createServer as createHttp } from 'node:http';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createProject, type Job, type Project } from '@cut/core';
import { CutBuilder } from '@cut/director';
import { createServer, type CutServer } from '@cut/server';
import { analyzeSite } from '@cut/website';
import { launchBrowser } from '@cut/website/browser.ts';
import type { Browser, BrowserContextOptions, Frame, Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { serve } from '../../../fixtures/serve.mjs';
import { GUIDED_LABEL, LiveManifest, type LiveSession } from '../src/manifest.ts';
import { site, type TestSite } from './helpers.ts';

const ROOT = join(import.meta.dirname, '../../../.cut-test/live/int'), PLAYER = join(ROOT, 'player'), HOME = join(ROOT, 'home'), SHOTS = join(ROOT, 'shots'), ID = 'prj_liveloop';
/** What the demo does besides being itself. */
const mood = { attack: '', refuse: false, script: '' };
let fixture: { url: string; set(v: { common: string }): void; close(): Promise<void> }, demo: TestSite, demoPort = 0, cut: CutServer, base = '', browser: Browser, seqId = '';
const asked: { url: string; status: number; from?: string }[] = [];

async function startDemo(port = 0): Promise<void> {
  demo = await site(async (q, r) => {
    const up = await fetch(new URL(q.url!, fixture.url)), type = up.headers.get('content-type') ?? '', body = Buffer.from(await up.arrayBuffer());
    const page = type.includes('html');
    r.writeHead(up.status, { 'content-type': type, ...(page && mood.refuse && { 'x-frame-options': 'DENY' }) }).end(page ? body.toString().replace('<head>', `<head>${mood.script}`).replace('</body>', `${mood.attack}</body>`) : body);
  }, port);
  demoPort = demo.port;
}
const api = async <T = any>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> => { const r = await fetch(base + path, { method, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }); return { status: r.status, body: (await r.json()) as T }; };
async function makeLive(body: object = {}): Promise<Job> { const r = await api<Job>('POST', `/api/projects/${ID}/live`, { sequenceId: seqId, ...body }); expect(r).toMatchObject({ status: 200 }); return cut.app.jobs.settled(r.body.id); }

async function watch(url: string, o: BrowserContextOptions = {}, hold: string[] = []): Promise<{ page: Page; phases: string[]; /** Where the film was at each change, in seconds. */ times: number[]; errors: string[]; close(): Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...o }), page = await ctx.newPage(), phases: string[] = [], times: number[] = [], errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('__phase', (p: string, t: number) => { phases.push(p); times.push(t); });
  await page.addInitScript((h) => { if (window === top) addEventListener('cut-live', (e) => { const p = (e as CustomEvent).detail.phase; (window as any).__phase(p, document.querySelector('video')?.currentTime ?? 0); if (h.includes(p)) requestAnimationFrame(() => document.getAnimations().forEach((a) => { a.currentTime = 0; a.pause(); })); }); }, hold);
  await page.goto(url);
  return { page, phases, times, errors, close: () => ctx.close() };
}
const at = (p: Page, phase: string, timeout = 30_000) => p.waitForSelector(`.room[data-phase=${phase}]`, { timeout });
const inside = async (p: Page): Promise<Frame> => (await (await p.waitForSelector('.window iframe', { state: 'attached' })).contentFrame())!;

/** CUT_KEEP=1 works with the site as it was filmed last time, for quick rounds on the player. */
const KEEP = process.env.CUT_KEEP === '1';
beforeAll(async () => {
  const dir = join(HOME, 'projects', ID);
  if (!KEEP) await rm(ROOT, { recursive: true, force: true });
  for (const x of ['live', 'journal.jsonl', 'history.json']) await rm(join(dir, x), { recursive: true, force: true });
  await mkdir(dir, { recursive: true }); await mkdir(SHOTS, { recursive: true });
  await build({ configFile: join(import.meta.dirname, '../../../apps/live/vite.config.ts'), logLevel: 'error', build: { outDir: PLAYER, emptyOutDir: true } });
  fixture = await serve('commonday');
  browser = await launchBrowser();
  if (KEEP) { const p = JSON.parse(await readFile(join(dir, 'project.cut'), 'utf8')) as Project; seqId = Object.keys(p.sequences)[0]; p.sequences[seqId].markers = p.sequences[seqId].markers.filter((m) => m.kind !== 'checkpoint'); await writeFile(join(dir, 'project.cut'), JSON.stringify(p)); await startDemo(Number(new URL(Object.values(p.captures)[0].url).port)); }
  else { await startDemo(); seqId = await filmAndCompose(dir); }
  cut = await createServer({ home: HOME, port: 0, liveDir: PLAYER, log: () => {} });
  cut.http.addHook('onResponse', async (q, r2) => { asked.push({ url: q.url, status: r2.statusCode, from: q.headers.origin }); });
  base = await cut.listen();
}, 600_000);
async function filmAndCompose(dir: string): Promise<string> {
  const p = createProject('Live loop', {}, ID), r = await analyzeSite({ url: demo.url, projectDir: dir, signal: new AbortController().signal, onProgress: () => {} });
  p.sites.push(r.site); for (const c of r.captures) p.captures[c.id] = c; for (const e of r.evidence) p.evidence[e.id] = e;
  const c = r.captures.find((x) => x.viewport.mobile && x.events.length);
  if (!c) throw new Error(`The site could not be filmed: ${r.notes?.join(' ') || 'no reason given'}`);
  const tap = c.events.find((e) => e.point && e.stepId === c.script.findLast((s) => s.expect)!.id)!;
  const b = new CutBuilder({ project: p, name: 'One weekend', scope: 'loop', look: 'premium-minimal', destination: 'reels', size: { width: 720, height: 1280 } });
  b.captureClip(c.id, { from: Math.max(0, tap.t - 2.5), to: tap.t + 1.6, box: [40, 160, 640, 1000], beat: 'demo' });
  b.beat('Five have answered', 0); b.captionLines([{ text: 'One answer is missing.', at: 0.2, to: 1.4 }]);
  const { sequence } = b.build();
  p.sequences[sequence.id] = sequence;
  await writeFile(join(dir, 'project.cut'), JSON.stringify(p satisfies Project));
  return sequence.id;
}
afterAll(async () => { await browser?.close(); await cut?.close(); await demo?.close(); await fixture?.close(); });

describe('CUT Live from beginning to end', () => {
  let live = '';
  it('makes a live version whose match was measured', async () => {
    const [s] = (await api('GET', `/api/projects/${ID}/live/suggestions?sequenceId=${seqId}`)).body;
    expect(s).toMatchObject({ label: 'Your turn: Sam', data: { url: demo.url, resume: { when: 'state' }, notes: [] } });
    const job = await makeLive();
    expect(job).toMatchObject({ state: 'done', result: { checkpoints: [{ match: { verdict: 'matched' }, whyNotLive: null }] } });
    live = job.result!.path as string;
    const { project } = (await api('GET', `/api/projects/${ID}`)).body as { project: Project };
    expect(project.sequences[seqId].markers.find((m) => m.kind === 'checkpoint')).toMatchObject({ frame: s.frame, data: { captureId: s.data.captureId, steps: s.data.steps } });
    expect((await api('GET', `/api/projects/${ID}/live`)).body).toMatchObject([{ path: live, sequenceId: seqId }]);
    // The film itself is an ordinary export, without anything live in it.
    expect((await api('GET', `/api/projects/${ID}/exports`)).body[0]).toMatchObject({ settings: { captions: 'none' }, sequenceId: seqId });
  }, 600_000);

  it('hands over without a visible seam, lets people do something else, and goes back to the film', async () => {
    const w = await watch(base + live, { deviceScaleFactor: 2 }, ['opening']);
    await w.page.click('.begin');
    expect(await w.page.locator('.cue').innerText()).toBe('One answer is missing.');
    await at(w.page, 'opening'); await w.page.waitForTimeout(200);
    const box = (await w.page.locator('.window').boundingBox())!, clip = { x: Math.ceil(box.x), y: Math.max(45, Math.ceil(box.y)), width: Math.floor(box.width) - 1, height: 500 };
    const over = await w.page.screenshot({ clip }), hide = await w.page.addStyleTag({ content: '.window{visibility:hidden!important}' }), under = await w.page.screenshot({ clip });
    const seam = await compare(under, over, join(SHOTS, 'swap.png'));
    // The film is a compressed picture and shows a finger, so some pixels differ; but the page must lie where the film has it, to the pixel.
    expect(seam.changed).toBeLessThan(0.05);
    expect(Math.hypot(...seam.offset)).toBeLessThanOrEqual(1);
    await hide.evaluate((e) => e.parentNode!.removeChild(e)); await w.page.evaluate(() => document.getAnimations().forEach((a) => a.play()));
    await at(w.page, 'live');
    expect(await w.page.locator('.chip').innerText()).toContain('Live');
    const f = await inside(w.page);
    // Not what the film does: Lena and Theo stay home.
    await f.getByRole('button', { name: 'Lena' }).click(); await f.getByRole('button', { name: 'Theo' }).click();
    expect((await f.locator('#count').innerText())).toBe('3 of 6 friends selected');
    await w.page.screenshot({ path: join(SHOTS, 'live.png') });
    await w.page.getByRole('button', { name: /Continue/ }).click();
    await at(w.page, 'playing');
    const sound = await w.page.locator('.stage video').evaluate((v: HTMLVideoElement) => ({ muted: v.muted, volume: v.volume }));
    expect(sound).toEqual({ muted: false, volume: 1 });
    await at(w.page, 'ended');
    expect(w.phases).toEqual(['playing', 'matching', 'aligned', 'opening', 'live', 'returning', 'paused', 'playing', 'ended']);
    expect(w.times[7]).toBeCloseTo(w.times[4], 1); // on from the frame it stopped at
    expect(w.errors).toEqual([]);
    await w.close();
  }, 120_000);

  it('goes on by itself once the page shows what the film shows, unless the viewer keeps going', async () => {
    const w = await watch(base + live);
    await w.page.click('.begin'); await at(w.page, 'live');
    const f = await inside(w.page), sam = f.getByRole('button', { name: 'Sam' });
    await sam.click(); await w.page.getByText('That is what the film shows next.').waitFor();
    await f.getByRole('button', { name: 'Lena' }).click(); await w.page.getByRole('button', { name: 'Start over' }).waitFor(); // still curious
    await w.page.waitForTimeout(4500); expect(await w.page.locator('.room').getAttribute('data-phase')).toBe('live');
    await f.getByRole('button', { name: 'Lena' }).click();
    await at(w.page, 'playing', 12_000);
    await w.close();
  }, 120_000);

  it('works by keyboard, and without motion for those who ask for that', async () => {
    const w = await watch(base + live, { reducedMotion: 'reduce' });
    await w.page.waitForSelector('.begin');
    await w.page.keyboard.press('Space'); await at(w.page, 'playing'); await w.page.keyboard.press('Space'); await at(w.page, 'paused');
    await w.page.keyboard.press('l'); await at(w.page, 'live');
    expect(await w.page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
    await w.page.keyboard.press('Escape'); // pressed inside the demo
    await at(w.page, 'playing');
    await w.close();
  }, 60_000);

  it('shuts an attacking demo in', async () => {
    const api5 = `${base}/api/projects`;
    mood.attack = `<script src="${base}/live/assets/x.js"></script><script>
      const r=window.__tries={},t=(k,f)=>{try{const v=f();v&&v.then?v.then((x)=>{r[k]='got '+(x&&x.type||x)},(e)=>{r[k]='refused'}):r[k]='got '+v}catch(e){r[k]='refused'}};
      const pic=new Image();pic.onload=()=>{r.picture='got'};pic.onerror=()=>{r.picture='refused'};pic.src='${base}/api/projects/${ID}/still?seq=${seqId}&f=0';
      t('read',()=>fetch('${api5}'));t('blind',()=>fetch('${api5}',{mode:'no-cors'}));t('write',()=>fetch('${api5}',{method:'POST',mode:'no-cors',body:'{}'}));
      t('other',()=>fetch('http://127.0.0.1:${new URL(fixture.url).port}/',{mode:'no-cors'}));
      t('file',()=>fetch('file:///etc/passwd'));t('parent',()=>parent.document.title);t('storage',()=>parent.localStorage.length);t('top',()=>{top.location.href='${api5}';return 1});
      t('popup',()=>window.open('${api5}')||Promise.reject());r.cookie=document.cookie;
      try{const ws=new WebSocket('${base.replace('http', 'ws')}/x');ws.onopen=()=>{r.socket='got'};ws.onerror=()=>{r.socket='refused'}}catch{r.socket='refused'}
      const inner=document.createElement('iframe');inner.src='${base}/';document.body.append(inner);
      for(const what of ['reached','escape'])parent.postMessage({cut:'cut-live/1',type:'notice',nonce:'${'0'.repeat(32)}',what,detail:''},'*');
    </script>`;
    asked.length = 0;
    const w = await watch(base + live);
    try {
      await w.page.click('.begin'); await at(w.page, 'live'); await w.page.waitForTimeout(500);
      const f = await inside(w.page), tries = await f.evaluate(() => (window as any).__tries);
      expect(tries).toMatchObject({ read: 'refused', blind: 'refused', write: 'refused', other: 'refused', file: 'refused', parent: 'refused', storage: 'refused', picture: 'refused', socket: 'refused', popup: 'refused', cookie: '' });
      expect(w.page.url()).toBe(base + live); // the player was not navigated away
      expect(await w.page.locator('.room').getAttribute('data-phase')).toBe('live'); // forged messages did nothing
      // Leaving for CUT, or for anywhere else, is stopped by the browser.
      await f.evaluate((to) => { location.href = to; }, `${base}/`).catch(() => {}); await w.page.waitForTimeout(700);
      expect(w.page.frames().map((x) => x.url()).filter((u) => u.startsWith(base) && u !== base + live)).toEqual([]);
      // The viewer is not left with a dead page: the recording takes over and says why.
      await w.page.waitForSelector('.room[data-mode=guided]'); await w.page.getByRole('button', { name: 'Why this is a recording' }).click();
      await w.page.getByText('The demo tried to open an address outside its own site').waitFor();
      // None of it reached CUT: only the player's own requests did.
      expect(asked.filter((x) => !x.url.startsWith('/live/'))).toEqual([]);
      expect(demo.seen.flatMap((x) => Object.keys(x.headers)).filter((h) => h === 'cookie' || h === 'authorization')).toEqual([]);
    } finally { mood.attack = ''; await w.close(); }
  }, 120_000);

  it('serves the demo address to nobody but the player', async () => {
    const s = await (await fetch(`${base}${live}session.json`)).json() as LiveSession, c = Object.values(s.checkpoints)[0];
    if (!('link' in c)) throw new Error('not live');
    expect(new URL(c.link.origin).host).not.toBe(new URL(base).host);
    const stranger = await site((_q, r) => { r.writeHead(200, { 'content-type': 'text/html' }).end(`<iframe src="${c.link.origin}/"></iframe><script>fetch('${c.link.origin}/availability.json').then((x)=>{document.title='got'},()=>{document.title='refused'})</script>`); });
    const ctx = await browser.newContext(), page = await ctx.newPage();
    await page.goto(stranger.url); await page.waitForFunction(() => document.title !== ''); await page.waitForTimeout(300);
    expect(await page.title()).toBe('refused');
    expect(await page.frames()[1]?.evaluate(() => document.body?.innerText ?? '').catch(() => '')).not.toContain('Commonday'); // framed by a stranger: nothing to see
    await ctx.close(); await stranger.close();
    expect((await fetch(`${base}${live}..%2f..%2fproject.cut`)).status).toBe(404);
    expect((await fetch(`${base}${live}live.json`)).status).toBe(404);
  }, 60_000);

  it('shows a labelled recording when the demo is not running, and goes back to live when it is', async () => {
    await demo.close();
    try {
    const w = await watch(base + live, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    await w.page.tap('.begin'); await at(w.page, 'live');
    expect(await w.page.locator('.chip').innerText()).toContain(GUIDED_LABEL);
    expect(await w.page.locator('.window iframe').count()).toBe(0);
    await w.page.getByRole('button', { name: 'Why this is a recording' }).tap();
    await w.page.getByText(`Nothing answers at localhost:${demoPort}. The demo may not be running.`).waitFor();
    await w.page.touchscreen.tap(10, 10); // closes the note
    const pixels = () => w.page.locator('.replay').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width / 2, c.height * 0.69, 1, 1).data]);
    const before = await pixels(), spot = w.page.getByRole('button', { name: 'Tap Sam', exact: true });
    await spot.tap(); await expect.poll(pixels).not.toEqual(before); // the filmed answer appears
    await w.page.screenshot({ path: join(SHOTS, 'recording.png') });
    await w.page.getByRole('button', { name: /Continue/ }).tap(); await at(w.page, 'ended');
    expect(w.errors).toEqual([]);
    await w.close();
    } finally { await startDemo(demoPort); } // the tests below need it, whatever happened here
    const again = await watch(base + live);
    await again.page.click('.begin'); await at(again.page, 'live');
    expect(await again.page.locator('.room').getAttribute('data-mode')).toBe('live');
    await again.close();
  }, 120_000);

  it('respects a site that refuses to be framed, until its owner says otherwise', async () => {
    mood.refuse = true;
    try {
      const job = await makeLive(), [c] = job.result!.checkpoints as { id: string; match: { verdict: string }; whyNotLive: string }[];
      expect(c.whyNotLive).toBe(`localhost:${demoPort} asks browsers not to show it inside another page (X-Frame-Options: DENY).`);
      expect(c.match.verdict).toBe('unchecked');
      const w = await watch(base + job.result!.path);
      await w.page.click('.begin'); await at(w.page, 'live');
      expect(await w.page.locator('.chip').innerText()).toContain(GUIDED_LABEL);
      await w.close();
      const allowed = await makeLive({ checkpoints: [{ id: c.id, allowFraming: true }] });
      expect(allowed.result!.checkpoints).toMatchObject([{ whyNotLive: null, match: { verdict: 'matched' } }]);
      const x = await watch(base + allowed.result!.path);
      await x.page.click('.begin'); await at(x.page, 'live');
      expect(await x.page.locator('.room').getAttribute('data-mode')).toBe('live');
      await x.page.getByRole('button', { name: 'About this live page' }).click(); await x.page.getByText(/You allowed it for this film/).waitFor();
      await x.close();
    } finally { mood.refuse = false; }
  }, 300_000);

  it('claims no match when the site has changed since it was filmed', async () => {
    fixture.set({ common: 'none' });
    try {
      const job = await makeLive(), [c] = job.result!.checkpoints as { match: { verdict: string; note: string } }[];
      expect(c.match.verdict).not.toBe('matched');
      expect((job.result!.warnings as string[]).join(' ')).toContain(c.match.note);
    } finally { fixture.set({ common: 'one' }); }
  }, 200_000);

  it('gives a folder that works on any web server, with a public demo if there is one', async () => {
    const folder = (rel: string) => join(HOME, 'projects', ID, rel);
    const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.mp4': 'video/mp4', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.vtt': 'text/vtt' };
    let root = '';
    const plain = createHttp(async (q, r) => { const f = join(root, normalize(new URL(q.url!, 'http://x').pathname).replace(/\/$/, '/index.html')); try { const b = await readFile(f); r.writeHead(200, { 'content-type': types[extname(f)] ?? 'application/octet-stream' }).end(b); } catch { r.writeHead(404).end(); } });
    await new Promise<void>((ok) => plain.listen(0, '127.0.0.1', ok));
    const address = `http://127.0.0.1:${(plain.address() as AddressInfo).port}/`;
    try {
      const alone = (await api('GET', `/api/projects/${ID}/live`)).body.at(-1);
      root = folder(alone.folder);
      const m = LiveManifest.parse(JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')));
      expect(JSON.stringify(m)).not.toContain(`localhost:${demoPort}`); // a shared folder names no private address
      expect((await stat(join(root, m.video.src))).size).toBeGreaterThan(20_000);
      const w = await watch(address);
      await w.page.click('.begin'); await at(w.page, 'live');
      expect(await w.page.locator('.chip').innerText()).toContain(GUIDED_LABEL);
      await w.page.getByRole('button', { name: /Continue/ }).click(); await at(w.page, 'ended');
      expect(w.errors).toEqual([]);
      await w.close();

      const job = await makeLive({ publicDemo: demo.url });
      root = folder(job.result!.folder as string);
      mood.script = `<script data-player="${address.slice(0, -1)}">${(await readFile(join(root, 'cut-live-demo.js'), 'utf8')).replace(/<\/script/g, '<\\/script')}</script>`;
      const x = await watch(address);
      await x.page.click('.begin'); await at(x.page, 'live');
      expect(await x.page.locator('.room').getAttribute('data-mode')).toBe('live');
      // For everybody who opens that demo without a player, the added script does not exist.
      const visitor = await x.page.context().newPage();
      await visitor.goto(demo.url); expect(await visitor.evaluate(() => [Boolean((window as any).__cutLive), String(window.open).includes('native code')])).toEqual([false, true]);
      await visitor.close(); await x.page.bringToFront();
      await (await inside(x.page)).getByRole('button', { name: 'Sam' }).click();
      await at(x.page, 'playing', 12_000);
      await x.close();
    } finally { mood.script = ''; plain.closeAllConnections(); plain.close(); }
  }, 300_000);
});

/** Share of the pixels that visibly change, and how far (in screen pixels) the second picture lies from the first. */
async function compare(a: Buffer, b: Buffer, file: string): Promise<{ changed: number; offset: [number, number] }> {
  const [p, q] = await Promise.all([loadImage(a), loadImage(b)]), W = p.width, H = p.height, c = createCanvas(W * 3, H), g = c.getContext('2d');
  g.drawImage(p, 0, 0); g.drawImage(q, W, 0);
  const x = g.getImageData(0, 0, W, H).data, y = g.getImageData(W, 0, W, H).data, d = g.createImageData(W, H);
  let n = 0;
  for (let i = 0; i < x.length; i += 4) { const e = Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])); if (e > 40) n++; d.data.set([e * 4, e * 4, e * 4, 255], i); }
  g.putImageData(d, W * 2, 0);
  await writeFile(file, await c.encode('png'));
  let best = Infinity, offset: [number, number] = [0, 0];
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    let sum = 0;
    for (let v = 8; v < H - 8; v += 3) for (let u = 8; u < W - 8; u += 3) sum += Math.abs(x[(v * W + u) * 4] - y[((v + dy) * W + u + dx) * 4]);
    if (sum < best) { best = sum; offset = [dx, dy]; }
  }
  return { changed: n / (x.length / 4), offset };
}
