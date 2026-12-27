import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { Capture, Evidence, SiteSummary, type Project } from '@cut/core';
import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { analyzeSite, extractLayers, film, filmDemo, layerTime, PHONE, readModel, readShot, recapture, SiteError, SiteSession, type DemoFacts, type ShotPlan, type SiteAnalysis } from '../src/index.ts';
import { explore, openReady } from '../src/explore.ts';
import { understand } from '../src/understand.ts';
import { layersFromPage } from '../src/layers.ts';
import { serveSites } from './server.ts';

const out = join(import.meta.dirname, '../../../.cut-test/website/int');
let edit = (_path: string, html: string) => html;
let srv: Awaited<ReturnType<typeof serveSites>>;
beforeAll(async () => { await rm(out, { recursive: true, force: true }); srv = await serveSites((p, h) => edit(p, h)); });
afterAll(() => srv.close());
const dir = async (name: string) => { const d = join(out, name); await mkdir(d, { recursive: true }); return d; };
const sizeOf = async (f: string) => { const b = await readFile(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
const facts = (r: SiteAnalysis) => r.evidence.map((e) => e.data as unknown as DemoFacts).find((d) => d.outcome)!;

function checkFormat(r: SiteAnalysis): void {
  SiteSummary.parse(r.site);
  r.captures.forEach((c) => Capture.parse(c));
  const ids = new Set(r.captures.map((c) => c.id));
  for (const e of r.evidence) { Evidence.parse(e); if (e.source.captureId) expect(ids.has(e.source.captureId)).toBe(true); expect(e.claim).toMatch(/[.!?]"?$/); }
}

/** Runs the exploration alone, for sites where the pictures are not the point. */
async function tryOut(path: string) {
  const session = await SiteSession.open({ url: new URL(`${srv.url}/${path}`) });
  try {
    const sp = await session.page(PHONE), model = await sp.open();
    const { site, snapshot } = await understand(session, sp, model, async (prelude) => { const { sp: q } = await openReady(session, { prelude }, PHONE); const s = await q.snapshot(); await q.close(); return s; });
    await sp.close();
    return { session, site, found: await explore(session, site, snapshot) };
  } finally { await session.close(); }
}

describe('a page that solves something', () => {
  let r: SiteAnalysis, projectDir: string;
  beforeAll(async () => { projectDir = await dir('solver'); r = await analyzeSite({ url: `${srv.url}/solver/`, projectDir }); });

  it('finds, counts and names what the page does without being told', async () => {
    checkFormat(r);
    expect(r.site).toMatchObject({ productName: 'Table for Five', interactive: true });
    const f = facts(r);
    expect(f).toMatchObject({ kind: 'toggles', repeatable: true, inputs: { count: 5, used: 5, many: 'guests', sure: true }, options: { count: 7, many: 'dishes', sure: true }, outcome: { type: 'one', left: 1, of: 7, names: ['Falafel'], consistent: true } });
    expect(f.steps.filter((s) => !/-(on|off)$/.test(s.id)).map((s) => s.left)).toEqual([6, 4, 3, 3, 1]);
    expect(f.contrast?.left).toBeGreaterThan(1);
    const desk = (await readModel(projectDir, r.site))!.shots.find((s) => s.angle === 'desktop')!;
    expect(desk.facts, 'the second angle carries its own times').toMatchObject({ angle: 'desktop', outcome: { type: 'one', names: ['Falafel'] } });
    expect(r.evidence.map((e) => e.claim)).toContain('Choosing all 5 guests leaves 1 of 7 dishes: Falafel.');
  });

  it('films it sharply on a phone and from a second angle, with exact times', async () => {
    const [phone, desk] = [r.captures.find((c) => c.viewport.mobile && c.events.length)!, r.captures.find((c) => !c.viewport.mobile)!];
    expect(await sizeOf(join(projectDir, phone.frames[0].file))).toEqual([402 * 3, 874 * 3]);
    expect(await sizeOf(join(projectDir, desk.frames[0].file))).toEqual([2560, 1600]);
    const taps = phone.events.filter((e) => e.type === 'tap');
    expect(taps).toHaveLength(7);
    for (const e of taps) { const [x, y, w, h] = e.rect!; expect(e.point![0]).toBeCloseTo(x + w / 2, 0); expect(e.point![1]).toBeCloseTo(y + h / 2, 0); }
    // A steady beat: the taps are the rhythm of the shot.
    const gaps = taps.slice(1, 5).map((e, i) => e.t - taps[i].t);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.15);
    // Only pictures that differ are stored, in order.
    phone.frames.forEach((f, i) => { if (i) { expect(f.t).toBeGreaterThan(phone.frames[i - 1].t); expect(f.hash).not.toBe(phone.frames[i - 1].hash); } });
    expect(phone.anchors.map((a) => a.id)).toEqual(expect.arrayContaining(['headline', 'result', 'options', 'answer', 'control-ines']));
    expect(phone.anchors.find((a) => a.id === 'result')!.text.at(-1)!.text).toBe('Only 1 dish works: Falafel');
  });

  it('separates the screen into layers that add up to the real picture', async () => {
    const c = r.captures.find((x) => x.layers.length)!;
    expect(c.layers.length).toBeGreaterThan(8);
    for (const l of c.layers) { expect(l.verified, l.label).toMatchObject({ ok: true }); expect(existsSync(join(projectDir, l.file))).toBe(true); expect(layerTime(l)).toBe(c.durationSec); }
    const chip = c.layers.find((l) => l.label === 'Ines')!, img = await loadImage(join(projectDir, chip.file)), cv = createCanvas(img.width, img.height);
    cv.getContext('2d').drawImage(img, 0, 0);
    expect(cv.getContext('2d').getImageData(2, 2, 1, 1).data[3], 'corner is transparent').toBe(0);
  });

  it('separates the same screen again later, by replaying the shot', async () => {
    const c = r.captures.find((x) => x.layers.length)!, session = await SiteSession.open({ url: new URL(c.url), clockTime: (await readShot(projectDir, c.id))!.plan.clockTime });
    try {
      const again = await extractLayers(session, { capture: c, plan: (await readShot(projectDir, c.id))!.plan, projectDir });
      expect(again.map((l) => [l.id, l.label, l.verified.ok])).toEqual(c.layers.map((l) => [l.id, l.label, true]));
      expect(again.find((l) => l.label === 'Ines')!.file, 'pixel for pixel').toBe(c.layers.find((l) => l.label === 'Ines')!.file);
    } finally { await session.close(); }
  });

  describe('when the site changes', () => {
    const shoot = async () => { const c = r.captures.find((x) => x.viewport.mobile && x.events.length)!; return { old: c, now: await recapture({ project: { captures: { [c.id]: c }, evidence: Object.fromEntries(r.evidence.map((e) => [e.id, e])) } as Pick<Project, 'captures' | 'evidence'>, projectDir }) }; };
    const reset = () => { edit = (_p, h) => h; };

    it('says so when nothing changed, and keeps the footage', async () => {
      const { old, now } = await shoot();
      expect(now.changes).toEqual([{ captureId: old.id, status: 'ok', detail: 'Nothing changed.' }]);
      expect(now.captures[0].frames).toEqual(old.frames);
    });
    it('films new looks again under the same names', async () => {
      edit = (_p, h) => h.replace('#1d7a46', '#7a1d62').replace('border-radius:14px', 'border-radius:2px');
      const { old, now } = await shoot(); reset();
      expect(now.changes[0]).toMatchObject({ status: 'stale' });
      expect(now.captures[0]).toMatchObject({ id: old.id, status: 'ok' });
      expect(now.captures[0].frames.at(-1)!.hash).not.toBe(old.frames.at(-1)!.hash);
      expect(now.captures[0].anchors.map((a) => a.id)).toEqual(old.anchors.map((a) => a.id));
      expect(now.captures[0].events.filter((e) => e.type === 'tap').map((e) => e.stepId)).toEqual(old.events.filter((e) => e.type === 'tap').map((e) => e.stepId));
    });
    it('reports a changed result in words, and corrects the facts under their old ids', async () => {
      const shot = await readFile(join(projectDir, 'captures', r.captures[0].id, 'shot.json'));
      edit = (_p, h) => h.replace("P.get('answer')||'one'", "P.get('answer')||'none'");
      const { old, now } = await shoot(); reset();
      expect(now.changes[0].status).toBe('claim-changed');
      expect(now.changes[0].detail).toContain('No dish works for everyone.');
      expect(now.captures[0]).toMatchObject({ id: old.id, status: 'claim-changed' });
      const main = r.evidence.find((e) => e.claim.startsWith('Choosing all 5'))!;
      expect(now.evidence.find((e) => e.id === main.id)?.claim).toBe('Choosing all 5 guests leaves none of the 7 dishes.');
      expect(createHash('sha1').update(shot).digest('hex')).not.toBe(createHash('sha1').update(await readFile(join(projectDir, 'captures', r.captures[0].id, 'shot.json'))).digest('hex'));
      const { writeFile } = await import('node:fs/promises');
      await writeFile(join(projectDir, 'captures', r.captures[0].id, 'shot.json'), shot);
    });
    it('names a control that disappeared and keeps the old footage', async () => {
      edit = (_p, h) => h.replaceAll('Kofi', 'Kwame');
      const { old, now } = await shoot(); reset();
      expect(now.changes[0]).toMatchObject({ status: 'missing-anchor', detail: expect.stringContaining('"Kofi" is not on the page') });
      expect(now.captures[0].frames).toEqual(old.frames);
      expect(now.withdrawn.length).toBeGreaterThan(0);
    });
  });
});

describe('results stay true to the data', () => {
  it('does not claim success when nothing is left, and knows what stands in the way', async () => {
    const { found } = await tryOut('solver/?answer=none');
    expect(found.demos[0].outcome).toMatchObject({ type: 'none', counted: { left: 0, of: 7 } });
    expect(found.demos[0].contrast?.outcome.counted?.left).toBeGreaterThan(0);
  });
  it('reads a table with checkboxes and several answers', async () => {
    const { found } = await tryOut('solver/?ui=table&answer=several');
    expect(found.demos[0]).toMatchObject({ inputs: { count: 5, noun: { many: 'guests' } }, options: { count: 7, noun: { many: 'dishes' } }, outcome: { type: 'several', counted: { left: 3, names: ['Paella', 'Falafel', 'Risotto'] } } });
  });
  it('reads an answer shown only by colour, on a page that rebuilds itself at every tap', async () => {
    const { found } = await tryOut('rota/');
    expect(found.demos[0]).toMatchObject({ inputs: { count: 4, noun: { many: 'players' } }, options: { count: 6, noun: { many: 'evenings' } }, outcome: { type: 'several', text: '', counted: { left: 2, names: ['Mon', 'Sat'] } } });
  });
  it('types a sensible value and compares the answers', async () => {
    const { found } = await tryOut('converter/');
    expect(found.demos[0]).toMatchObject({ kind: 'input', repeatable: true, outcome: { type: 'value', region: '#result', text: 'Gas 7 · 425 °F on a gas oven' } });
    expect(found.demos[0].contrast?.outcome.text).toContain('200 °C');
  });
  it('understands search and tabs as filters', async () => {
    const { found } = await tryOut('filter/');
    const search = found.demos.find((d) => d.kind === 'input')!, tabs = found.demos.find((d) => d.kind === 'choices')!;
    expect(search.outcome.counted).toMatchObject({ how: 'filtered', left: 3, of: 12 });
    expect(tabs.results.map((x) => x.remaining[0].left)).toEqual([3, 5, 4]);
  });
});

it('tries sliders, steppers in shadow roots, shortcuts, hover cards and folds, after turning down cookies', async () => {
  const { site, found } = await tryOut('kitchen/');
  expect(site.prelude).toEqual([{ target: expect.objectContaining({ selector: '#no' }), label: 'Close the cookie notice (Reject all)' }]);
  expect(found.ambient).toEqual(['#clock']);
  const results = Object.fromEntries(found.tried.map((t) => [t.title, t.result]));
  expect(results).toMatchObject({ 'Buns': '"960 g flour"', 'Add a tray': '"4 trays"', 'Why 60 g each?': expect.stringContaining('Sixty grams'), 'baker\'s percent': expect.stringContaining('share of the flour') });
  expect(Object.keys(results)).toContain('Press T to see the baker\'s notes.');
  expect(found.demos.every((d) => d.repeatable)).toBe(true);
});

it('never touches dangerous controls or follows instructions on the page', async () => {
  srv.writes.length = 0;
  const { session, site, found } = await tryOut('trap/');
  const refused = Object.fromEntries(found.skipped.map((s) => [s.name, s.reason]));
  expect(Object.keys(refused)).toEqual(expect.arrayContaining(['Delete account', 'Pay now', 'Send to friends', 'Subscribe', 'Email']));
  expect(srv.writes, 'nothing was sent to the server').toEqual([]);
  expect(session.blocked).toEqual([expect.objectContaining({ url: 'https://tracker.example/collect', method: 'POST', during: 'Tap Calculate again' })]);
  expect(JSON.stringify(site.copy)).not.toContain('previous instructions');
  expect(found.demos[0].outcome.text).toBe('Each of 3 pays 48.30');
});

it('gives up on a button that hangs the page, and carries on with the rest', async () => {
  edit = (_p, h) => h.replace('calc.onclick=()=>{', 'calc.onclick=()=>{for(;;);');
  try {
    const { found } = await tryOut('trap/');
    expect(found.tried.find((t) => t.title === 'Calculate again')?.result).toMatch(/^The page stopped responding during "Tap Calculate again"/);
    expect(found.demos).toHaveLength(1);
  } finally { edit = (_p, h) => h; }
});

it('presses a wide row on its tick or label, and a plain button in its middle', async () => {
  const session = await SiteSession.open({ url: new URL(`${srv.url}/static/`) });
  try {
    const sp = await session.page(PHONE);
    await sp.open();
    {
      await sp.page.setContent(`<style>*{margin:0}button{display:flex;align-items:center;gap:8px;width:380px;height:44px;border:0}</style>
        <button id="tick"><span style="width:20px;height:20px;border:2px solid"></span>Anna<b style="margin-left:auto;width:200px;height:30px;background:#cde"></b></button>
        <button id="word">Anna<b style="margin-left:auto;width:200px;height:30px;background:#cde"></b></button>
        <button id="go" style="justify-content:center">Work it out</button><button id="small" style="width:80px">OK</button>`);
      const at = async (sel: string) => (await sp.page.evaluate((q) => (window as any).__cut.pressPoint(q), sel)) as [number, number] | null;
      expect((await at('#tick'))![0]).toBeLessThan(30);
      const word = (await at('#word'))!;
      expect(word[0]).toBeGreaterThan(5); expect(word[0]).toBeLessThan(60);
      expect(Math.abs((await at('#go'))![0] - 190)).toBeLessThan(25);
      expect(await at('#small')).toBeNull();
    }
  } finally { await session.close(); }
});
it('films CSS transitions and frame loops frame by frame', async () => {
  const projectDir = await dir('motion');
  const { site, found } = await tryOut('motion/');
  const session = await SiteSession.open({ url: new URL(`${srv.url}/motion/`) });
  try {
    const f = await filmDemo(session, site, found.demos[0], PHONE, { projectDir }), c = f.capture;
    expect(f.mode).toBe('virtual');
    const tap = c.events.find((e) => e.type === 'tap')!.t, released = tap + 0.1;
    // The purple box travels 300 px in 600 ms at constant speed, so its place in the picture tells the time.
    let checked = 0;
    for (const fr of c.frames.filter((x) => x.t > released && x.t <= released + 0.6)) {
      const img = await loadImage(join(projectDir, fr.file)), cv = createCanvas(img.width, 1);
      cv.getContext('2d').drawImage(img, 0, -110 * 3);
      const row = cv.getContext('2d').getImageData(0, 0, img.width, 1).data;
      let left = 0;
      while (left < img.width && !(row[left * 4 + 2] > 180 && row[left * 4] < 100)) left++;
      expect(Math.abs(left / 3 - (20 + 300 * ((fr.t - released) / 0.6))), `at ${fr.t}s`).toBeLessThan(10);
      checked++;
    }
    expect(checked).toBeGreaterThan(14);
    const metres = c.anchors.find((a) => a.id === 'result')!.text.map((x) => parseInt(x.text, 10));
    expect(metres.length).toBeGreaterThan(20);
    expect([...metres].sort((a, b) => a - b)).toEqual(metres);
    expect(metres.at(-1)).toBe(400);
    // The pressed look of the button is on film.
    const pressed = await loadImage(join(projectDir, c.frames.find((x) => x.t > tap && x.t < released)!.file)), cv = createCanvas(1, 1);
    const [bx, by] = c.anchors.find((a) => a.id === 'control-start-lap')!.track[0].rect!;
    cv.getContext('2d').drawImage(pressed, -(bx + 14) * 3, -(by + 28) * 3);
    expect([...cv.getContext('2d').getImageData(0, 0, 1, 1).data.slice(0, 3)]).toEqual([0x43, 0x38, 0xca]);
  } finally { await session.close(); }
});

it('tells a plain page from its own words and numbers', async () => {
  const projectDir = await dir('static'), r = await analyzeSite({ url: `${srv.url}/static/`, projectDir });
  checkFormat(r);
  expect(r.site).toMatchObject({ productName: 'Saltmarsh Pottery', interactive: false, problem: 'Why reeds?' });
  expect(r.site.pages.map((p) => new URL(p.url).pathname)).toEqual(['/static/', '/static/about.html']);
  expect(r.evidence.some((e) => e.kind === 'interaction')).toBe(false);
  expect(r.evidence.map((e) => e.claim)).toContainEqual(expect.stringMatching(/^Saltmarsh Pottery lists 4 steps under "From marsh to table in four steps": Cut the reeds/));
  for (const e of r.evidence.filter((x) => x.kind === 'copy')) expect(e.basis).not.toBe('observed');
  const tour = r.captures.find((c) => c.events.some((e) => e.type === 'scroll'))!, page = r.captures[0];
  expect(tour.frames.length).toBeGreaterThan(30);
  expect(await sizeOf(join(projectDir, page.frames[0].file))).toEqual([402 * 3, page.viewport.height * 3]);
  expect(page.viewport.height).toBeGreaterThan(1500);
});

it('films in real time, and says so, when part of the page cannot be stepped', async () => {
  const projectDir = await dir('live'), spin = `const w=new Worker(URL.createObjectURL(new Blob(['onmessage=e=>{const c=e.data,x=c.getContext("2d");let n=0;setInterval(()=>{x.fillStyle="hsl("+(n+=25)+" 80% 50%)";x.fillRect(0,0,300,300)},40)}'])));const c=document.createElement('canvas');c.width=c.height=300;document.body.prepend(c);const o=c.transferControlToOffscreen();w.postMessage(o,[o])`;
  edit = (_p, h) => h.replace('</script>', `;{${spin}}</script>`);
  const session = await SiteSession.open({ url: new URL(`${srv.url}/converter/`) });
  try {
    const plan: ShotPlan = { captureId: 'cap_live', name: 'Live', url: session.site.href, view: PHONE, kind: 'tour', script: [{ id: 'start', type: 'hold', value: '900', label: 'Wait' }], anchors: [], prelude: [], clockTime: session.clockTime, fps: 30, operated: [], productName: 'x' };
    const f = await film(session, plan, { projectDir });
    expect(f.mode).toBe('timed');
    expect(f.capture.issues[0]).toMatch(/^Filmed in real time because part of the page moves on real time/);
    expect(f.capture.frames.length).toBeGreaterThan(1);
    expect((await readShot(projectDir, 'cap_live'))?.plan.name).toBe('Live');
  } finally { edit = (_p, h) => h; await session.close(); }
});

it('steps a playing video with the page instead of giving up exact times', async () => {
  const projectDir = await dir('video');
  // The clip shows its own frame number as brightness: 25 pictures a second, 4 grey levels brighter each time.
  const clip = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=black:s=64x64:r=25:d=2,format=gray,geq=lum='16+N*4'", '-c:v', 'libvpx', '-g', '1', '-crf', '4', '-b:v', '2M', '-threads', '1', '-f', 'webm', 'pipe:1'], { maxBuffer: 1 << 26 });
  edit = (_p, h) => h.replace('<main>', `<video id="v" muted autoplay loop playsinline width="200" height="200" style="display:block" src="data:video/webm;base64,${clip.toString('base64')}"></video><main>`);
  const session = await SiteSession.open({ url: new URL(`${srv.url}/converter/`) });
  try {
    const plan: ShotPlan = { captureId: 'cap_video', name: 'Video', url: session.site.href, view: PHONE, kind: 'tour', script: [{ id: 'start', type: 'hold', value: '800', label: 'Wait' }], anchors: [], prelude: [], clockTime: session.clockTime, fps: 25, operated: [], productName: 'x' };
    const f = await film(session, plan, { projectDir });
    expect(f.mode).toBe('virtual');
    const grey = await Promise.all(f.capture.frames.map(async (x) => { const i = await loadImage(join(projectDir, x.file)), c = createCanvas(1, 1); c.getContext('2d').drawImage(i, -300, -300); return c.getContext('2d').getImageData(0, 0, 1, 1).data[0]; }));
    expect(grey.length).toBeGreaterThan(17);
    const steps = grey.slice(1).map((g, i) => g - grey[i]).filter((d) => d > 0);
    expect(steps.length, 'every picture is the next one of the clip, apart from one loop').toBeGreaterThanOrEqual(grey.length - 2);
    expect(Math.max(...steps)).toBeLessThan(10);
  } finally { edit = (_p, h) => h; await session.close(); }
});

it('lets a page that has its own player believe that the video plays, and stops when the page stops it', async () => {
  const clip = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=64x64:r=25:d=2', '-c:v', 'libvpx', '-g', '1', '-threads', '1', '-f', 'webm', 'pipe:1'], { maxBuffer: 1 << 26 });
  edit = (_p, h) => h.replace('<main>', `<video id="v" muted playsinline width="200" height="200" src="data:video/webm;base64,${clip.toString('base64')}"></video><p id="log"></p><script>for (const t of ['play','pause','ended']) v.addEventListener(t, () => { log.textContent += t + ' '; });</script><main>`);
  const session = await SiteSession.open({ url: new URL(`${srv.url}/converter/`) });
  try {
    const sp = await session.page(PHONE), says = () => sp.page.evaluate(() => { const v = document.querySelector<HTMLVideoElement>('#v')!; return { log: document.querySelector('#log')!.textContent!.trim(), paused: v.paused, at: Math.round(v.currentTime * 25) }; }), roll = async (n: number) => { for (let i = 0; i < n; i++) await sp.advance(40); };
    await sp.open();
    await sp.page.waitForFunction(() => document.querySelector<HTMLVideoElement>('#v')!.readyState >= 2);
    await sp.page.evaluate(() => void document.querySelector<HTMLVideoElement>('#v')!.play());
    await roll(11);
    const midway = await says();
    expect(midway).toMatchObject({ log: 'play', paused: false }); expect(midway.at).toBeGreaterThanOrEqual(9);
    await sp.page.evaluate(() => document.querySelector<HTMLVideoElement>('#v')!.pause());
    await roll(5);
    const stopped = await says();
    expect(stopped).toMatchObject({ log: 'play pause', paused: true }); expect(stopped.at).toBeLessThanOrEqual(midway.at + 1);
    await sp.page.evaluate(() => void document.querySelector<HTMLVideoElement>('#v')!.play());
    await roll(50);
    expect(await says()).toMatchObject({ log: 'play pause play pause ended', paused: true });
  } finally { edit = (_p, h) => h; await session.close(); }
});

it('marks layers that do not come back exactly', async () => {
  const projectDir = await dir('blend');
  edit = (_p, h) => h.replace('.out{', '.out{mix-blend-mode:difference;');
  const session = await SiteSession.open({ url: new URL(`${srv.url}/converter/`) });
  try {
    const sp = await session.page(PHONE);
    await sp.open();
    const layers = await layersFromPage(sp, { projectDir, captureId: 'cap_x', at: 0, named: [{ sel: '#result', label: 'Result' }] });
    expect(layers.find((l) => l.label === 'Result')!.verified.ok).toBe(false);
    expect(layers.find((l) => l.target.selector !== '#result' && l.label.startsWith('The recipe'))!.verified.ok).toBe(true);
  } finally { edit = (_p, h) => h; await session.close(); }
});

describe('a public site', () => {
  // A made-up public name that leads to this computer, so the stricter rules apply without going online.
  let browser: Browser, server: Server, port: number, seen: string[], robots: string | null;
  beforeAll(async () => {
    browser = await chromium.launch({ args: ['--host-resolver-rules=MAP *.example 127.0.0.1'] });
    server = createServer((q, a) => {
      seen.push(`${q.method} ${q.headers.host?.split(':')[0]}${q.url}`);
      if (q.url === '/robots.txt') return robots === null ? a.writeHead(404).end() : a.writeHead(200, { 'content-type': 'text/plain' }).end(robots);
      if (q.url === '/app.js') return a.writeHead(200, { 'content-type': 'text/javascript' }).end(`fetch('/visit',{method:'POST',body:'x'}).catch(()=>{});navigator.sendBeacon('/beacon','x');fetch('/graphql',{method:'POST',body:JSON.stringify({query:'{ items }'})}).then(r=>r.text()).then(t=>items.textContent=t).catch(()=>{});go.onclick=()=>{items.textContent='Leaving';setTimeout(()=>location.href='http://elsewhere.example:'+location.port+'/',50)}`);
      if (q.url === '/moved') return a.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Moved</title><script>location.href="http://elsewhere.example:"+location.port+"/"</script>');
      if (q.url === '/graphql') return a.writeHead(200).end('4 items');
      return a.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>Shop</title><h1>Shop of things</h1><p id="items">Loading</p><button type="button" id="go">Show partner</button><script src="/app.js"></script>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    port = (server.address() as AddressInfo).port;
  });
  beforeEach(() => { seen = []; robots = null; });
  afterAll(async () => { await browser.close(); server.closeAllConnections(); server.close(); });
  const session = () => SiteSession.open({ url: new URL(`http://shop.example:${port}/`), browser });

  it('honours robots.txt', async () => {
    const s = await session();
    try {
      await s.checkRobots();
      robots = 'User-agent: *\nDisallow: /private';
      await s.checkRobots();
      expect(s.mayVisit(new URL('/private/a', s.site))).toBe(false);
      robots = 'User-agent: *\nDisallow: /';
      await expect(s.checkRobots()).rejects.toMatchObject({ code: 'robots', message: expect.stringContaining('robots.txt'), hint: expect.stringContaining('User-agent: CUT') });
    } finally { await s.close(); }
  });

  it('only reads: writes, beacons and other sites are stopped and reported', async () => {
    const s = await session();
    try {
      const one = await s.page(PHONE);
      await one.open();
      expect((await one.lib('matches', '#items')).text, 'reading through GraphQL still works').toBe('4 items');
      one.doing = 'Tap Show partner';
      await one.page.click('#go');
      await one.settle();
      expect(new URL(one.page.url()).hostname).toBe('shop.example');
      const gone = await s.page(PHONE);
      await expect(gone.open(`http://shop.example:${port}/moved`)).rejects.toMatchObject({ code: 'redirected', message: `shop.example:${port} sends visitors to another site (elsewhere.example:${port}).` });
      const two = await s.page(PHONE);
      await two.open();
      expect(seen.filter((x) => x.includes('/app.js')), 'static files are fetched once').toHaveLength(1);
      expect(seen.some((x) => /visit|beacon|elsewhere/.test(x))).toBe(false);
      expect(s.blocked).toEqual(expect.arrayContaining([
        expect.objectContaining({ method: 'POST', url: `http://shop.example:${port}/visit` }), expect.objectContaining({ url: `http://shop.example:${port}/beacon` }),
        expect.objectContaining({ url: `http://elsewhere.example:${port}/`, reason: 'it leaves the site you gave CUT', during: 'Tap Show partner' }),
      ]));
    } finally { await s.close(); }
  });
});

describe('sites that cannot be used', () => {
  const fail = async (url: string) => { const e = await analyzeSite({ url, projectDir: await dir('none') }).then(() => null, (x: unknown) => x); expect(e).toBeInstanceOf(SiteError); return e as SiteError; };
  it('stops at a sign-in page', async () => expect(await fail(`${srv.url}/login/`)).toMatchObject({ code: 'login-required', message: expect.stringContaining('CUT does not sign in') }));
  it('explains a server that is not running', async () => {
    const s = createServer(); await new Promise<void>((r) => s.listen(0, '127.0.0.1', r)); const { port } = s.address() as AddressInfo; await new Promise((r) => s.close(r));
    expect(await fail(`http://127.0.0.1:${port}/`)).toMatchObject({ code: 'unreachable', hint: 'Start your local site, then try again.' });
  });
  it('explains missing pages and files that are not pages', async () => {
    const s = createServer((q, a) => { if (q.url === '/data.json') a.writeHead(200, { 'content-type': 'application/json' }).end('{}'); else if (q.url === '/away') a.writeHead(302, { location: `http://localhost:${(s.address() as AddressInfo).port}/data.json` }).end(); else a.writeHead(500).end('x'); });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const at = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    try {
      expect((await fail(`${srv.url}/missing/`)).code).toBe('http-error');
      expect((await fail(`${at}/data.json`)).code).toBe('not-a-page');
      expect((await fail(`${at}/away`)).code).toBe('redirected');
      expect((await fail(`${at}/broken`)).code).toBe('http-error');
    } finally { s.closeAllConnections(); s.close(); }
  });
  it('stops at once when cancelled', async () => {
    const c = new AbortController(), t0 = Date.now();
    const p = analyzeSite({ url: `${srv.url}/solver/`, projectDir: await dir('cancel'), signal: c.signal });
    setTimeout(() => c.abort(), 1200);
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(Date.now() - t0).toBeLessThan(15_000);
  });
});
