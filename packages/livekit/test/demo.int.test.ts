/**
 * The replay against real input: a person's clicks and keys (Playwright's trusted ones) bring the page to a state, a picture is
 * taken, and then CUT's script has to bring a fresh copy to the same picture through the demo address.
 */
import type { Browser, Page } from 'playwright';
import type { ActionStep } from '@cut/core';
import { launchBrowser } from '@cut/website/browser.ts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { linkOf } from '../src/build.ts';
import type { CheckpointData, Mark } from '../src/manifest.ts';
import { DemoProxy } from '../src/proxy.ts';
import { checkDemo } from '../src/verify.ts';
import { html, site, type TestSite } from './helpers.ts';

const STYLE = `<style>body{margin:0;font:18px/1.4 sans-serif;background:#f6f5f1;color:#1c1b19}main{padding:24px;display:grid;gap:18px}output,.out{display:block;padding:16px;background:#1f4438;color:#fff;font-size:26px;border-radius:12px}input,select,button{font:inherit;padding:8px}.track{width:300px;height:12px;background:#cbd;position:relative;margin:10px 0}.knob{position:absolute;top:-8px;width:28px;height:28px;margin-left:-14px;border-radius:50%;background:#624}</style>`;
const TOOLS = `<!doctype html><meta name=viewport content="width=device-width"><title>Tools</title>${STYLE}<main>
<h1>Tools</h1>
<label>Name <input id=name></label><output id=hello>Hello nobody</output>
<label>Size <select id=size><option value=s>Small</option><option value=l>Large</option></select></label><label>Amount <input id=amount type=range min=0 max=10 value=2></label><output id=sum>Small, 2</output>
<div class=track><div class=knob role=slider aria-label=Mix aria-valuemin=0 aria-valuemax=100 aria-valuenow=0 tabindex=0></div></div><output id=mix>Mix 0</output>
<label><input id=ok type=checkbox> Agree</label><output id=agree>Not agreed</output>
<div style="height:900px"></div><button id=far>Far below</button><output id=low>Not reached</output><div style="height:300px"></div></main>
<script>const $=(x)=>document.getElementById(x);
$('name').addEventListener('input',(e)=>{setTimeout(()=>{$('hello').textContent='Hello '+(e.target.value||'nobody')},80)});
const sum=()=>{$('sum').textContent=$('size').selectedOptions[0].text+', '+$('amount').value};$('size').onchange=sum;$('amount').oninput=sum;
const knob=document.querySelector('.knob'),track=knob.parentElement;let drag=false;knob.onpointerdown=()=>{drag=true};addEventListener('pointermove',(e)=>{if(!drag)return;const r=track.getBoundingClientRect(),v=Math.round(Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*100);knob.style.left=v+'%';knob.setAttribute('aria-valuenow',v);$('mix').textContent='Mix '+v});addEventListener('pointerup',()=>{drag=false});
$('ok').onchange=(e)=>{$('agree').textContent=e.target.checked?'Agreed':'Not agreed'};
$('far').onclick=()=>{$('low').textContent='Reached';$('low').animate([{opacity:0},{opacity:1}],400)};
localStorage.visits=Number(localStorage.visits||0)+1;if(localStorage.visits>1)$('hello').textContent='Welcome back';</script>`;
const PAGES: Record<string, string> = {
  '/': TOOLS,
  '/start': `<!doctype html><title>One</title>${STYLE}<main><h1>First page</h1><a id=go href="/next?from=start">Go on</a><a id=away href="https://example.com/">Away</a></main>`,
  '/next?from=start': `<!doctype html><title>Two</title>${STYLE}<main><h1>Second page</h1><button id=b>Open</button><output id=o>Closed</output><script>document.getElementById('b').onclick=()=>{document.getElementById('o').textContent='Open now'}</script></main>`,
  '/strict': `<!doctype html><title>Strict</title>${STYLE}<main><button id=b>Press</button><output id=o>Waiting</output><script nonce=abc>document.getElementById('b').onclick=()=>{document.getElementById('o').textContent='Pressed'}</script></main>`,
};
let s: TestSite, browser: Browser, changed = false;
beforeAll(async () => {
  browser = await launchBrowser();
  s = await site((q, r) => { const p = PAGES[q.url!]; if (!p) return void r.writeHead(404).end(); html(r, changed ? p.replace('Hello nobody', 'Hello stranger').replace("'Hello '", "'Good morning '") : p, q.url === '/strict' ? { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-abc'" } : {}); });
});
afterAll(async () => { await browser.close(); await s.close(); });

const step = (id: string, type: ActionStep['type'], selector: string, value?: string, extra: Partial<ActionStep> = {}): ActionStep => ({ id, type, target: { selector }, label: id, ...(value !== undefined && { value }), ...extra });
/** Does it by hand, remembers what the page looks like, then lets CUT do it. */
async function both(path: string, steps: ActionStep[], byHand: (p: Page) => Promise<void>, marks: string[], before?: () => void) {
  const window = { width: 400, height: 700 }, ctx = await browser.newContext({ viewport: window, deviceScaleFactor: 2 }), page = await ctx.newPage();
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => { const x = new CSSStyleSheet(); x.replaceSync('html{scrollbar-width:none}'); document.adoptedStyleSheets = [x]; }));
  await page.goto(s.url.slice(0, -1) + path); await byHand(page); await page.waitForTimeout(600);
  const filmed = await page.screenshot({ caret: 'hide' });
  const list: Mark[] = await page.evaluate((sels) => sels.map((selector) => { const e = document.querySelector<HTMLElement>(selector)!, r = e.getBoundingClientRect(); return { selector, text: e.innerText.replace(/\s+/g, ' ').trim(), rect: [r.left, r.top, r.width, r.height] as [number, number, number, number] }; }), marks);
  await ctx.close();
  before?.();
  const proxy = await DemoProxy.open({ url: s.url, parents: ['self'] });
  try {
    const link = linkOf({ url: s.url, window, mobile: true, steps, marks: list } as unknown as CheckpointData, proxy.origin, path, proxy.changes);
    const run = () => checkDemo({ link, startUrl: proxy.origin + proxy.startPath(path), density: 2, filmed, filmedScroll: 0, filmedDensity: 2, placement: null, frame: null, frameSize: window, browser });
    return { first: await run(), again: await run() };
  } finally { await proxy.close(); }
}

describe('bringing a fresh page to the filmed state', () => {
  it('types, chooses, slides, drags and ticks like a person', async () => {
    const r = await both('/', [
      step('type', 'type', '#name', 'Ada', { waitFor: { selector: '#hello', text: 'Hello Ada' } }), step('pick', 'select', '#size', 'l'), step('slide', 'slide', '#amount', '7', { expect: { selector: '#sum', text: 'Large, 7' } }),
      step('mix', 'slide', '.knob', '60', { waitFor: { selector: '#mix', text: 'Mix 60' } }), step('agree', 'tap', '#ok', undefined, { waitFor: { selector: '#agree', text: 'Agreed' } }),
    ], async (p) => {
      await p.fill('#name', 'Ada'); await p.selectOption('#size', 'l'); await p.focus('#amount'); for (let i = 0; i < 5; i++) await p.keyboard.press('ArrowRight');
      const k = (await p.locator('.knob').boundingBox())!, t = (await p.locator('.track').boundingBox())!;
      await p.mouse.move(k.x + 14, k.y + 14); await p.mouse.down(); await p.mouse.move(t.x + t.width * 0.6, k.y + 14, { steps: 4 }); await p.mouse.up(); await p.check('#ok'); await p.mouse.move(0, 0); await p.focus('#name');
    }, ['#hello', '#sum', '#mix', '#agree']);
    expect(r.first.failed).toBeNull();
    expect(r.first.match).toMatchObject({ verdict: 'matched' });
    // The page greets returning visitors differently. Each viewing starts as if nobody had been there.
    expect(r.again.match).toMatchObject({ verdict: 'matched' });
  });
  it('scrolls to where the film was', async () => {
    const r = await both('/', [step('far', 'tap', '#far', undefined, { waitFor: { selector: '#low', text: 'Reached' } })], async (p) => { await p.locator('#far').evaluate((e) => { const b = e.getBoundingClientRect(); scrollTo(0, Math.round(b.top + scrollY - (innerHeight - b.height) / 2)); }); await p.click('#far'); await p.mouse.move(0, 0); }, ['#low', '#far']);
    expect(r.first).toMatchObject({ failed: null, match: { verdict: 'matched' } });
  });
  it('keeps going when a tap opens another page of the site', async () => {
    const r = await both('/start', [step('go', 'tap', '#go'), step('open', 'tap', '#b', undefined, { waitFor: { selector: '#o', text: 'Open now' } })], async (p) => { await p.click('#go'); await p.waitForURL('**/next*'); await p.click('#b'); await p.mouse.move(0, 0); }, ['#o', 'h1']);
    expect(r.first).toMatchObject({ failed: null, match: { verdict: 'matched' } });
  });
  it('works under a strict script policy', async () => {
    const r = await both('/strict', [step('press', 'tap', '#b', undefined, { waitFor: { selector: '#o', text: 'Pressed' } })], async (p) => { await p.click('#b'); await p.mouse.move(0, 0); }, ['#o']);
    expect(r.first).toMatchObject({ failed: null, match: { verdict: 'matched' } });
  });
  it('claims no match when the site has changed, and says what is different', async () => {
    const r = await both('/', [step('type', 'type', '#name', 'Ada')], async (p) => { await p.fill('#name', 'Ada'); }, ['#hello'], () => { changed = true; });
    changed = false;
    expect(r.first.match.verdict).not.toBe('matched');
    expect(r.first.match.note).toContain('Good morning Ada');
  });
  it('reports the step that cannot be done any more', async () => {
    const r = await both('/', [step('gone', 'tap', '#nothing')], async () => {}, ['#hello']);
    expect(r.first).toMatchObject({ failed: '“#nothing” is not on the page any more.', match: { verdict: 'different', score: null } });
  });
});
