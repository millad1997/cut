/** The editor in a real browser against the real server, with a generated recording and a generated page capture. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AudioClip, Capture, captionClips, CaptureClip, Cut, edit, makeSequence, makeTrack, SequenceClip, ShapeClip, SynthClip, TextClip, VideoClip, type Clip, type Project, type Sequence } from '@cut/core';
import { buildDerived, ffmpeg, importAsset } from '@cut/media';
import { createServer, type CutServer } from '../../../../packages/server/src/server.ts';
import type { hook } from '../../src/editor/dev/hook.ts';

const repo = fileURLToPath(new URL('../../../../', import.meta.url)), work = join(repo, '.cut-test/editor/int');
declare global { interface Window { __cut: typeof hook } }

let server: CutServer, browser: Browser, page: Page, base = '', id = '';
const problems: string[] = [];
const api = async <T,>(method: string, path: string, body?: object): Promise<T> => { const r = await fetch(`${base}/api${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }), t = await r.text(); if (!r.ok) throw new Error(`${method} ${path}: ${t}`); return JSON.parse(t) as T; };
const saved = () => page.waitForFunction(() => window.__cut.project().saving === 'saved');
/** The project as the server has it, which is what an export would use. */
const stored = async (): Promise<Project> => { await saved(); return (await api<{ project: Project }>('GET', `/projects/${id}`)).project; };
const clipOf = async <K extends Clip['kind']>(clip: string) => (await stored()).sequences.main.tracks.flatMap((t) => t.clips).find((c) => c.id === clip) as Extract<Clip, { kind: K }>;
const spot = async (clip: string, frames?: number) => (await page.evaluate(([c, f]) => window.__cut.spot(c as string, 0.5, (f as number | null) ?? undefined), [clip, frames ?? null]))!;
async function drag(from: { x: number; y: number }, dx: number, dy = 0): Promise<void> { await page.mouse.move(from.x, from.y); await page.mouse.down(); for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + (dx * i) / 6, from.y + (dy * i) / 6); await page.mouse.up(); }
/** The same, for the timeline with openings. */
const story = async (): Promise<Sequence> => (await stored()).sequences.story;
const storyClip = async <K extends Clip['kind']>(clip: string) => (await story()).tracks.flatMap((t) => t.clips).find((c) => c.id === clip) as Extract<Clip, { kind: K }>;
const undoLabel = () => page.evaluate(() => window.__cut.project().payload?.undoLabel);

beforeAll(async () => {
  rmSync(work, { recursive: true, force: true }); mkdirSync(join(work, 'page'), { recursive: true });
  // Built with the test hook, into its own folder, so nobody's build or dev server is touched.
  writeFileSync(join(work, 'page/index.html'), '<!doctype html><html lang="en"><body><div id="root"></div><script type="module" src="../../../../apps/studio/src/main.tsx"></script></body></html>');
  await build({
    configFile: false, root: join(work, 'page'), base: './', logLevel: 'error', plugins: [react()], cacheDir: join(work, 'vite'),
    resolve: { alias: [...['core', 'renderer', 'audio'].map((n) => ({ find: new RegExp(`^@cut/${n}$`), replacement: join(repo, `packages/${n}/src/index.ts`) })), { find: '@fonts', replacement: join(repo, 'node_modules/@expo-google-fonts') }], dedupe: ['react', 'react-dom', 'zustand', 'immer', 'zod'] },
    define: { __MOCK_MEDIA__: '""', 'import.meta.env.DEV': 'true' }, build: { outDir: join(work, 'studio'), target: 'es2023', chunkSizeWarningLimit: 2000 },
  });
  const film = join(work, 'film.mp4');
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=8', '-f', 'lavfi', '-i', 'sine=f=330:d=8:r=48000', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-threads', '2', film]);
  server = await createServer({ home: join(work, 'home'), port: 0, studioDir: join(work, 'studio'), log: (m, e) => { problems.push(`server: ${m} ${e ?? ''}`); } });
  base = await server.listen();
  const { project, rev } = await api<{ project: Project; rev: number }>('POST', '/projects', { name: 'Editor check' });
  id = project.id;
  const dir = join(work, 'home/projects', id), asset = await importAsset(film);
  asset.derived = await buildDerived(asset, dir);
  mkdirSync(join(dir, 'captures/page'), { recursive: true });
  const frames = ['#2f7d5b', '#c8503a'].map((colour, i) => { const c = createCanvas(390, 700), x = c.getContext('2d'); x.fillStyle = colour; x.fillRect(0, 0, 390, 700); writeFileSync(join(dir, `captures/page/${i}.png`), c.toBuffer('image/png')); return { t: i, file: `captures/page/${i}.png`, hash: `h${i}` }; });
  const { change } = edit(project, 'Set up', (d) => {
    d.assets[asset.id] = asset;
    d.captures.page = Capture.parse({ id: 'page', name: 'Page', url: 'http://localhost/', finalUrl: 'http://localhost/', capturedAt: new Date(0).toISOString(), viewport: { width: 390, height: 700, dpr: 1, mobile: true }, script: [], frames, durationSec: 2, events: [], anchors: [], fingerprint: { text: '', dom: '', style: '' } });
    const place = { x: 270, y: 480 }, box: [number, number] = [540, 960], shot = (n: string, start: number, sourceIn: number) => [VideoClip.parse({ id: n, name: n, kind: 'video', start, duration: 60, assetId: asset.id, sourceIn, box, transform: place, linkId: n }), AudioClip.parse({ id: `${n}s`, name: n, kind: 'audio', start, duration: 60, assetId: asset.id, sourceIn, linkId: n, bus: 'source' })] as const;
    const a = shot('one', 0, 1), b = shot('two', 60, 4);
    d.sequences.main = makeSequence({ id: 'main', name: 'Check', width: 540, height: 960, duration: 180, tracks: [
      makeTrack('visual', 'Shots', [a[0], b[0], CaptureClip.parse({ id: 'shot', kind: 'capture', name: 'Page shot', start: 120, duration: 60, captureId: 'page', timeMap: [{ f: 0, s: 0 }, { f: 60, s: 2 }], box, transform: place, view: [195, 350, 390] })]),
      makeTrack('visual', 'Text', [TextClip.parse({ id: 'title', kind: 'text', start: 0, duration: 60, text: 'Hello', style: { family: 'Inter', size: 60 }, maxWidth: 400, transform: { x: 270, y: 200 } })]),
      makeTrack('caption', 'Subtitles', captionClips([{ t0: 0.2, t1: 0.6, text: 'first' }, { t0: 0.7, t1: 1.1, text: 'words' }], { num: 30, den: 1 }).map((c) => ({ ...c, id: 'cue' }))),
      makeTrack('audio', 'Sound', [a[1], b[1]]), makeTrack('audio', 'Taps', [SynthClip.parse({ id: 'tap', kind: 'synth', generator: 'tap', start: 130, duration: 8, bus: 'sfx' })]),
    ] });
    // A cut with two openings, a page shot that pays off, and words, for everything beyond plain cutting.
    const plain = (n: string, fill: string) => makeSequence({ id: n, name: n, width: 540, height: 960, duration: 30, role: 'opening', tracks: [makeTrack('visual', 'Colour', [ShapeClip.parse({ id: `${n}-fill`, kind: 'shape', shape: 'rect', start: 0, duration: 30, box: [540, 960], transform: place, fill })])] });
    d.sequences.red = plain('red', '#b03030'); d.sequences.blue = plain('blue', '#3050b0');
    const long = (n: string, start: number, sourceIn: number) => { const [v, s] = shot(n, start, sourceIn); return [{ ...v, duration: 90 }, { ...s, duration: 90 }] as const; }, first = long('first', 30, 0), last = long('last', 210, 4);
    d.sequences.story = { ...makeSequence({ id: 'story', name: 'Story', width: 540, height: 960, duration: 300, tracks: [
      makeTrack('visual', 'Opening', [SequenceClip.parse({ id: 'lead', kind: 'sequence', name: 'Opening', start: 0, duration: 30, sequenceId: 'red', box, transform: place })]),
      makeTrack('visual', 'Shots', [first[0], CaptureClip.parse({ id: 'proof', kind: 'capture', name: 'Proof', start: 120, duration: 90, captureId: 'page', timeMap: [{ f: 0, s: 0 }, { f: 90, s: 0.9 }], box, transform: place, view: [195, 350, 390] }), last[0]]),
      makeTrack('visual', 'Text', [TextClip.parse({ id: 'tag', kind: 'text', start: 40, duration: 60, text: 'Look here', style: { family: 'Inter', size: 60 }, maxWidth: 400, transform: { x: 270, y: 200 } })]),
      { ...makeTrack('caption', 'Subtitles', captionClips([{ t0: 2, t1: 2.6, text: 'some' }, { t0: 2.6, t1: 3.2, text: 'words' }], { num: 30, den: 1 }).map((c) => ({ ...c, id: 'line' }))), captionY: 640, captionStyle: TextClip.shape.style.parse({ family: 'Inter', size: 40 }) },
      makeTrack('audio', 'Sound', [first[1], last[1]]),
    ] }), openings: { handoff: 30, clipId: 'lead', active: 'red', variants: [{ id: 'red', label: 'Red', hypothesis: 'Red holds.', sequenceId: 'red' }, { id: 'blue', label: 'Blue', hypothesis: 'Blue holds.', sequenceId: 'blue' }] } };
    d.cuts.push(Cut.parse({ id: 'cut', ideaId: 'none', destination: 'tiktok', sequenceId: 'story', name: 'Story', look: 'creator', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'captions' }, post: { caption: '' }, promise: { text: 'It works', paidAtFrame: 120 }, createdAt: new Date(0).toISOString() }));
  });
  await api('POST', `/projects/${id}/patch`, { baseRev: rev, label: change.label, patches: change.patches, inverse: change.inverse });
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('pageerror', (e) => problems.push(`page: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  await page.goto(`${base}/#/p/${id}/edit/main`);
  await page.waitForFunction(() => window.__cut?.sequence());
  await page.waitForFunction(() => window.__cut.player().sound.state === 'ready');
});
afterAll(async () => { await browser?.close(); await server?.close(); });

describe('the editor', () => {
  // One failure must not take the tests after it along.
  afterEach(async ({ task }) => { if (task.result?.state !== 'fail') return; await page.screenshot({ path: join(work, `${task.name.slice(0, 40).replace(/\W+/g, '-')}.png`) }); await page.keyboard.press('Escape'); await page.evaluate(() => window.__cut.editor().set({ dock: 'cut', compare: null })); });
  const pixel = (u: number, v: number) => page.evaluate(([x, y]) => { const c = document.querySelector<HTMLCanvasElement>('[data-testid=preview]')!, t = document.createElement('canvas'); t.width = t.height = 1; const g = t.getContext('2d')!; g.drawImage(c, c.width * x, c.height * y, 1, 1, 0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]; }, [u, v]);

  it('plays picture and sound together', async () => {
    await page.click('[aria-label="Play (Space)"]');
    await page.waitForFunction(() => window.__cut.head().frame > 45);
    const d = await page.evaluate(() => window.__cut.player().debug);
    expect(d.clock.audio).toBe(true);
    expect(Math.abs(d.stats.drift)).toBeLessThan(0.15);
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => window.__cut.head().rate)).toBe(0);
  });
  it('scrubs to the frame under the pointer and shows the page as it was filmed then', async () => {
    const from = await page.evaluate(() => window.__cut.ruler(10)), to = await page.evaluate(() => window.__cut.ruler(125.5));
    await drag(from, to.x - from.x);
    expect(await page.evaluate(() => window.__cut.head().frame)).toBe(125);
    await expect.poll(() => pixel(0.5, 0.5)).toEqual([0x2f, 0x7d, 0x5b]);
    await page.evaluate(() => window.__cut.player().seek(165));
    await expect.poll(() => pixel(0.5, 0.5)).toEqual([0xc8, 0x50, 0x3a]);
  });
  it('trims a shot with its sound in one undo step', async () => {
    const scale = await page.evaluate(() => window.__cut.editor().scale);
    await drag(await spot('two', 59), -20 * scale);
    const v = await clipOf('two'), s = await clipOf('twos');
    expect(v.duration).toBeGreaterThanOrEqual(38); expect(v.duration).toBeLessThanOrEqual(42);
    expect(s.duration).toBe(v.duration);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await clipOf('two')).duration).toBe(60);
  });
  it('splits at the playhead and undoes it', async () => {
    const p = await spot('one');
    await page.mouse.click(p.x, p.y);
    await page.evaluate(() => window.__cut.player().seek(30));
    await page.keyboard.press('s');
    expect((await stored()).sequences.main.tracks[0].clips.map((c) => [c.start, c.duration])).toEqual([[0, 30], [30, 30], [60, 60], [120, 60]]);
    expect(await undoLabel()).toBe('Split clip');
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await stored()).sequences.main.tracks[0].clips.length).toBe(3);
  });
  it('corrects a subtitle and keeps its word times', async () => {
    const before = await clipOf<'caption'>('cue'), p = await spot('cue');
    await page.mouse.dblclick(p.x, p.y);
    await page.locator('textarea[data-field=text]').fill('better words');
    await page.keyboard.press('Control+Enter');
    const after = await clipOf<'caption'>('cue');
    expect(after.text).toBe('better words');
    expect(after.words.map((w) => [w.f0, w.f1])).toEqual(before.words.map((w) => [w.f0, w.f1]));
  });
  it('locks a track, explains the refusal and unlocks it again', async () => {
    await page.locator('.tl-head', { hasText: 'Shots' }).getByLabel('Lock track').click();
    expect((await stored()).sequences.main.tracks[0].locked).toBe(true);
    await drag(await spot('two'), 30);
    expect((await clipOf('two')).start).toBe(60);
    await expect.poll(() => page.locator('.toast').allInnerTexts()).toContainEqual(expect.stringContaining('“Shots” is locked'));
    await page.locator('.tl-head', { hasText: 'Shots' }).getByLabel('Unlock track').click();
    expect((await stored()).sequences.main.tracks[0].locked).toBe(false);
  });
  it('protects a marked part after a lock is added to it', async () => {
    const p = await spot('two');
    await page.mouse.click(p.x, p.y);
    await page.getByText('Lock part').click();
    await page.getByLabel('Reason').fill('approved');
    await page.getByText('Add lock').click();
    expect((await stored()).sequences.main.locks).toMatchObject([{ from: 60, to: 120, what: ['all'], reason: 'approved' }]);
    await drag(await spot('two'), 40);
    expect((await clipOf('two')).start).toBe(60);
  });
  it('animates a property with keyframes and changes its easing', async () => {
    const p = await spot('title', 20);
    await page.mouse.click(p.x, p.y);
    await page.evaluate(() => window.__cut.player().seek(5));
    await page.getByLabel('Add scale keyframe').click();
    await page.evaluate(() => window.__cut.player().seek(45));
    const field = page.locator('[data-field="transform.scale"]');
    await field.click(); await page.keyboard.press('Control+a'); await page.keyboard.type('150'); await page.keyboard.press('Enter');
    await page.locator('.key-dot').first().click();
    await page.getByLabel('Easing', { exact: true }).selectOption('outBack');
    expect((await clipOf<'text'>('title')).transform.scale).toEqual({ keys: [{ f: 5, v: 1, ease: 'outBack' }, { f: 45, v: 1.5 }] });
  });
  // ───────────── a cut with openings ─────────────

  const wait = (ms: number) => page.waitForTimeout(ms), pressIn = async (clip: string, along = 0.5) => { const p = (await page.evaluate(([c, a]) => window.__cut.spot(c as string, a as number), [clip, along]))!; await page.mouse.click(p.x, p.y); };
  const dock = (name: string) => page.getByRole('group', { name: 'Lower part of the window' }).or(page.getByLabel('Lower part of the window')).first().getByText(name, { exact: true }).click();
  const middle = async (selector: string, nth = 0) => { const r = (await page.locator(selector).nth(nth).boundingBox())!; return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; };
  const seek = (f: number) => page.evaluate((n) => window.__cut.player().seek(n), f), head = () => page.evaluate(() => window.__cut.head().frame);
  const side = (name: string) => page.evaluate((n) => { const c = document.querySelector<HTMLCanvasElement>(`[data-side="${n}"] canvas`)!, t = document.createElement('canvas'); t.width = t.height = 1; const g = t.getContext('2d')!; g.drawImage(c, c.width / 2, c.height / 2, 1, 1, 0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)]; }, name);
  const RED = [0xb0, 0x30, 0x30], BLUE = [0x30, 0x50, 0xb0], PROOF = [0x2f, 0x7d, 0x5b];

  it('shows the openings side by side without sound, and switches between them', async () => {
    await page.goto(`${base}/#/p/${id}/edit/story`);
    await page.waitForFunction(() => window.__cut.sequence()?.id === 'story');
    await page.getByText('Compare', { exact: true }).click();
    await expect.poll(() => side('red')).toEqual(RED);
    await expect.poll(() => side('blue')).toEqual(BLUE);
    expect(await page.locator('.stage-bar').innerText()).toContain('sound is off');
    await page.locator('[data-side=blue]').getByText('Use this').click();
    const s = await story();
    expect([s.openings!.active, s.duration]).toEqual(['blue', 300]);
    await page.locator('.stage-bar').getByText('Done').click();
    await seek(10);
    await expect.poll(() => pixel(0.5, 0.5)).toEqual(BLUE);
    // The switch beside the timeline does the same in one press.
    await page.locator('.opening-pick').getByText('A', { exact: true }).click();
    expect((await story()).openings!.active).toBe('red');
    await expect.poll(() => pixel(0.5, 0.5)).toEqual(RED);
  });

  it('turns a request into changes that can be seen, left out, applied and undone together', async () => {
    await page.click('[aria-label="Say what to change"]');
    expect(await page.locator('.direct-try').innerText()).toContain('Put the payoff first');
    await page.fill('#direct-text', 'Put the payoff first and leave the next five seconds alone, and make the captions bigger');
    await page.keyboard.press('Enter');
    await page.locator('.direct-step').nth(1).waitFor();
    const before = await story();
    expect(before.openings!.variants).toHaveLength(2); // nothing is saved by looking
    await expect.poll(() => pixel(0.5, 0.5)).toEqual(PROOF);
    await page.locator('.stage-bar').getByText('Before').click();
    await expect.poll(() => pixel(0.5, 0.5)).toEqual(RED);
    await page.locator('.stage-bar').getByText('After').click();
    await page.locator('.direct-step', { hasText: 'captions' }).locator('input').uncheck({ force: true });
    await expect.poll(() => page.locator('.direct .btn', { hasText: /^Apply$/ }).isEnabled()).toBe(true);
    await page.locator('.direct .btn', { hasText: /^Apply$/ }).click();
    const after = await story();
    expect(after.openings!.variants.map((v) => v.label)).toEqual(['Red', 'Blue', 'Payoff first']);
    expect(after.openings!.active).toBe(after.openings!.variants[2].id);
    expect(after.tracks.find((t) => t.kind === 'caption')!.captionStyle!.size).toBe(40);
    expect(after.tracks[1]).toEqual(before.tracks[1]);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await story()).openings).toEqual(before.openings);
  });
  it('leaves locked parts alone and says which request it left out', async () => {
    const { project, rev } = await api<{ project: Project; rev: number }>('GET', `/projects/${id}`), { change } = edit(project, 'Lock subtitles', (d) => { d.sequences.story.locks.push({ id: 'keep', from: 0, to: 300, trackIds: [], what: ['captions'], reason: 'approved words' }); });
    await api('POST', `/projects/${id}/patch`, { baseRev: rev, label: change.label, patches: change.patches, inverse: change.inverse });
    await page.waitForFunction(() => window.__cut.sequence()?.locks.length === 1);
    await page.fill('#direct-text', 'Make the captions bigger');
    await page.keyboard.press('Enter');
    await expect.poll(() => page.locator('.direct-skip').allInnerTexts()).toEqual([expect.stringContaining('approved words')]);
    expect(await page.locator('.direct-step').count()).toBe(0);
    await page.locator('.direct .btn', { hasText: 'Clear' }).click();
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await story()).locks).toEqual([]);
  });

  it('draws a measured graph on the timeline’s own scale and replays a drop', async () => {
    const post = await api<{ id: string }>('POST', '/insights/posts', { platform: 'tiktok', title: 'Test', durationSec: 10, uploadedAt: '2026-12-20T10:00:00.000Z', uploadedPrecision: 'time' });
    await api('POST', `/insights/posts/${post.id}/attach`, { projectId: id, cutId: 'cut', posted: { from: 'now' } });
    const shares = [100, 98, 96, 94, 92, 70, 68, 66, 64, 62, 60];
    await api('POST', `/insights/posts/${post.id}/curve`, { text: `Time (seconds),Audience retention (%)\n${shares.map((v, t) => `${t},${v}`).join('\n')}`, name: 'curve.csv', durationSec: 10 });
    await dock('Curves'); await dock('Timeline'); // coming back reads the numbers again
    await page.locator('.ap-lane-plot').waitFor();
    const at = await page.evaluate(() => window.__cut.ruler(200)), plot = (await page.locator('.ap-lane-plot').boundingBox())!;
    await page.mouse.click(at.x + 0.5, plot.y + 20);
    expect(await head()).toBe(200);
    const from = await page.evaluate(() => window.__cut.ruler(120)), to = await page.evaluate(() => window.__cut.ruler(150)), mark = await middle('.ap-lane-plot button');
    expect(mark.x).toBeGreaterThan(from.x - 1); expect(mark.x).toBeLessThan(to.x + 1);
    await page.locator('.ap-lane-plot button').first().click();
    await page.waitForFunction(() => window.__cut.head().rate === 1);
    expect(await page.locator('.ap-lane-aside').innerText()).toContain('92%');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.__cut.player().pause());
    await page.locator('.ap-lane-title').click(); // folded, so the rest has the whole timeline
  });

  it('edits curves: keys, handles, springs and several keys at once', async () => {
    await seek(45); await pressIn('tag', 0.9); await dock('Curves');
    await page.click('[aria-label="Animate another property"]'); await page.locator('.menu').getByText('Rotation', { exact: true }).click();
    const box = (await page.locator('[data-testid=curves]').boundingBox())!;
    await page.mouse.dblclick(box.x + box.width * 0.6, box.y + box.height * 0.5);
    await expect.poll(() => page.locator('.knot').count()).toBe(2);
    const keys = async () => ((await storyClip<'text'>('tag')).transform.rotation as { keys: { f: number; v: number; ease?: unknown }[] }).keys;
    await drag(await middle('.knot', 1), 0, -60);
    const [a, z] = await keys();
    expect(a).toMatchObject({ f: 5, v: 0 }); expect(z.v).toBeGreaterThan(0);
    // The curve moves with its handle, and the numbers behind it are the same Bézier the renderer reads.
    await page.locator('.knot').first().click();
    await drag(await middle('[data-arm="5:out"]'), -40, -40);
    expect((await keys())[0].ease).toMatchObject({ bezier: [expect.any(Number), expect.any(Number), expect.any(Number), expect.any(Number)] });
    await page.locator('.dock-tools [aria-haspopup]').first().click();
    await page.getByRole('radio', { name: 'Lively spring' }).click();
    await page.keyboard.press('Escape');
    expect((await keys())[0].ease).toHaveProperty('spring');
    // Around both keys, then both by the same amount.
    await drag({ x: box.x + 10, y: box.y + 30 }, box.width - 20, box.height - 40);
    expect(await page.evaluate(() => window.__cut.editor().key)).toMatchObject({ f: 5, more: [z.f] });
    await page.keyboard.press('Alt+Shift+ArrowRight');
    expect((await keys()).map((k) => k.f)).toEqual([15, z.f + 10]);
    await page.locator('.dock-tools').getByText('Fit').click();
    await dock('Timeline');
  });
  it('keeps a movement and gives it to another clip, then bends its path on the picture', async () => {
    await page.click('[aria-label="Movement presets"]'); await page.getByText('Keep this clip’s movement').click();
    await page.keyboard.type('Tag turn'); await page.keyboard.press('Enter');
    await expect.poll(async () => ((await stored()).settings as { motions?: { name: string }[] }).motions?.map((m) => m.name)).toEqual(['Tag turn']);
    await page.keyboard.press('Escape'); await pressIn('last'); await page.click('[aria-label="Movement presets"]');
    await page.locator('.motion', { hasText: 'Tag turn' }).locator('button').first().click(); await page.keyboard.press('Escape');
    expect((await storyClip<'video'>('last')).transform.rotation).toMatchObject({ keys: [{ f: 15 }, {}] });
    await pressIn('tag', 0.9); await page.click('[aria-label="Movement presets"]'); await page.locator('.motion', { hasText: 'Swing in' }).locator('button').first().click(); await page.keyboard.press('Escape');
    await seek(50); await page.locator('[data-path-key]').first().waitFor();
    const was = (await storyClip<'text'>('tag')).transform;
    await drag(await middle('[data-path-key]'), 30, 40);
    const now = (await storyClip<'text'>('tag')).transform, start = (v: unknown) => (v as { keys: { v: number }[] }).keys[0].v;
    expect(start(now.x)).toBeGreaterThan(start(was.x)); expect(start(now.y)).toBeGreaterThan(start(was.y));
    await drag(await middle('[data-path-arm]'), 0, 60);
    expect((await storyClip<'text'>('tag')).transform.y).not.toEqual(now.y);
  });

  it('connects effects as nodes, refuses a circle and turns a plain line back into a list', async () => {
    await pressIn('proof'); await seek(130); await dock('Nodes'); await page.getByText('Start with nodes').click();
    const add = async (n: string) => { await page.click('[aria-label="Add a node"]'); await page.locator('.menu').getByText(n, { exact: true }).click(); }, port = (type: string, p: string) => middle(`[data-type=${type}] [data-port$=":${p}"]`);
    const graph = async () => (await storyClip<'capture'>('proof')).graph!, line = async () => { const g = await graph(), t = (n: string) => g.nodes.find((x) => x.id === n)!.type; return g.edges.map((e) => `${t(e.from)}>${t(e.to)}.${e.port}`).sort(); };
    await expect.poll(() => pixel(0.5, 0.3)).toEqual(PROOF);
    await add('Invert');
    await expect.poll(() => pixel(0.5, 0.3)).not.toEqual(PROOF); // the picture follows at once
    await add('Blur'); await add('Plain colour'); await add('Combine');
    expect(await line()).toEqual(['blur>merge.in', 'input>invert.in', 'invert>blur.in', 'merge>output.in', 'solid>merge.over']);
    const from = await port('blur', 'out'), to = await port('invert', 'in');
    await drag(from, to.x - from.x, to.y - from.y);
    await expect.poll(() => page.locator('.toast').allInnerTexts()).toContainEqual(expect.stringContaining('round in circles'));
    expect(await line()).toHaveLength(5);
    await page.getByText('Back to a list').click();
    await expect.poll(() => page.locator('.toast').allInnerTexts()).toContainEqual(expect.stringContaining('“Combine” only exists as a node'));
    const loose = await port('merge', 'over');
    await drag(loose, -40, 90); // pulled away from its input, the connection is gone
    expect(await line()).not.toContain('solid>merge.over');
    for (const t of ['merge', 'solid']) { await page.locator(`[data-type=${t}] .node-head strong`).click(); await page.keyboard.press('Delete'); }
    await page.getByText('Back to a list').click();
    const c = await storyClip<'capture'>('proof');
    expect([c.graph, c.effects.map((e) => e.type)]).toEqual([undefined, ['invert', 'blur']]);
    await dock('Timeline');
  });

  it('grades by eye and measures the picture on screen', async () => {
    await pressIn('last', 0.6); await seek(250);
    await page.click('[aria-label="Colour scopes"]');
    const drawn = () => page.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('[data-testid=scope]')!, d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) n = (n * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7) >>> 0; return n; });
    const seen = new Set<number>();
    for (const name of ['RGB', 'Luma', 'Vector', 'Levels']) { await page.locator('.scopes').getByText(name, { exact: true }).click(); await wait(350); seen.add(await drawn()); }
    expect(seen.size).toBe(4);
    const flat = await drawn();
    await page.click('[aria-label="Adjust colour"]');
    await drag(await middle('[aria-label="Lights (gain)"].well'), 0, 30); await drag(await middle('.plane'), 25, 0);
    const v = (await storyClip<'video'>('last')).effects.find((e) => e.type === 'color')!.params;
    expect(v.gain).toBeLessThan(1); expect(v.temperature).toBeGreaterThan(0);
    await expect.poll(drawn).not.toBe(flat);
    await page.click('[aria-label="Colour scopes"]');
  });

  it('changes speed inside a shot without changing what follows', async () => {
    await pressIn('first', 0.9); await dock('Curves'); await page.locator('.dock-row', { hasText: 'Speed' }).locator('button').first().click();
    await seek(75); await page.getByText('Split at playhead').click();
    await page.locator('.dock-tools').getByText('50%', { exact: true }).click(); // the stretch after the split is picked
    const c = await storyClip<'video'>('first'), m = c.timeMap!, pace = (i: number) => (m[i + 1].s - m[i].s) / ((m[i + 1].f - m[i].f) / 30);
    expect(pace(0)).toBeCloseTo(1, 1); expect(pace(1)).toBeCloseTo(0.5, 1);
    expect([c.start + c.duration, (await storyClip('proof')).start]).toEqual([120, 120]); // it stops at its neighbour
    expect((await storyClip<'audio'>('firsts')).timeMap).toEqual(m); // its sound keeps in step
    await dock('Timeline');
  });
  it('pulls a fade out of a sound, and drags subtitles to another height', async () => {
    const p = (await page.evaluate(() => window.__cut.spot('firsts', 0, 0)))!, scale = await page.evaluate(() => window.__cut.editor().scale);
    await page.mouse.move(p.x + 40, p.y); await wait(60);
    const corner = await page.evaluate(() => { const s = window.__cut.sequence()!, r = window.__cut.spot('firsts', 0, 0)!; return { ...r, h: s.tracks.at(-1)!.height }; });
    await drag({ x: corner.x + 8, y: corner.y - corner.h * 0.38 }, 20 * scale);
    const f = (await storyClip<'audio'>('firsts')).fadeIn;
    expect(f).toBeGreaterThanOrEqual(17); expect(f).toBeLessThanOrEqual(23);
    await pressIn('line'); await seek(65);
    await page.locator('[data-handle=caption]').waitFor();
    await drag(await middle('[data-handle=caption]'), 0, -60);
    expect((await story()).tracks.find((t) => t.kind === 'caption')!.captionY).toBeLessThan(600);
  });
  it('walks from clip to clip with Tab and takes a recording from the list onto a track', async () => {
    await pressIn('first', 0.9); await page.keyboard.press('Tab');
    expect(await page.evaluate(() => window.__cut.editor().selection)).toEqual(['proof']);
    expect(await head()).toBe(120);
    await page.keyboard.press('Shift+Tab');
    expect(await page.evaluate(() => window.__cut.editor().selection)).toEqual(['first']);
    await page.click('[aria-label="Add to the timeline"]');
    const row = await middle('.add-row'), at = await page.evaluate(() => window.__cut.ruler(240)), lane = (await spot('tag', 0)).y;
    await drag(row, at.x - row.x, lane - row.y);
    const added = (await story()).tracks.find((t) => t.name === 'Text')!.clips.find((c) => c.kind === 'video');
    expect(Math.abs(added!.start - 240)).toBeLessThan(6);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await story()).tracks.find((t) => t.name === 'Text')!.clips.length).toBe(1);
  });

  it('keeps comments on their moment', async () => {
    await page.click('[aria-label="Comments"]'); await seek(150);
    await page.fill('#comment-text', 'Hold this longer'); await page.keyboard.press('Enter');
    await expect.poll(async () => (await stored()).comments).toMatchObject([{ sequenceId: 'story', frame: 150, text: 'Hold this longer', resolved: false }]);
    await seek(0); await page.locator('.note-text').click();
    expect(await head()).toBe(150);
    await page.locator('.note-row').getByLabel('Resolve').click();
    expect((await stored()).comments[0].resolved).toBe(true);
    expect(await page.locator('.note-row').count()).toBe(0);
  });
  it('puts a kept version beside the cut, lists what changed and goes there', async () => {
    await page.click('[aria-label="Compare with a version"]');
    await page.getByLabel('Version name').fill('Approved'); await page.getByText('Keep', { exact: true }).click();
    await page.locator('.ver-row', { hasText: 'Approved' }).waitFor();
    await pressIn('tag', 0.9); await page.locator('textarea[data-field=text]').fill('Over here'); await page.keyboard.press('Control+Enter');
    await page.locator('.opening-pick').getByText('B', { exact: true }).click(); await saved();
    await page.locator('.ver-row', { hasText: 'Approved' }).click();
    await page.locator('.diffs li').first().waitFor();
    expect((await page.locator('.diffs button span').allInnerTexts()).sort()).toEqual(['Opens with “Blue” instead of “Red”', '“Look here” is now “Over here”']);
    await page.locator('.diffs button', { hasText: 'Opens with' }).click();
    expect(await head()).toBe(0);
    await expect.poll(() => side('then')).toEqual(RED); await expect.poll(() => side('now')).toEqual(BLUE);
    await page.locator('.diffs button', { hasText: 'Over here' }).click();
    expect(await head()).toBe(40);
    await page.keyboard.press('Space'); await page.waitForFunction(() => window.__cut.head().frame > 55); await page.keyboard.press('Space');
    const times = await page.locator('.side-time').allInnerTexts();
    expect(times).toHaveLength(2); expect(times[0]).toBe(times[1]); // one clock for both
    await page.getByText('Bring this cut back').click();
    const s = await story();
    expect([s.openings!.active, (await storyClip<'text'>('tag')).text]).toEqual(['red', 'Look here']);
  });

  it('finishes without errors in the page or on the server', () => { expect(problems).toEqual([]); });
});
