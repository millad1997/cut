/** The editor in a real browser against the real server, with a generated recording and a generated page capture. */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import react from '@vitejs/plugin-react';
import { chromium, type Browser, type Page } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AudioClip, Capture, captionClips, CaptureClip, edit, makeSequence, makeTrack, SynthClip, TextClip, VideoClip, type Clip, type Project } from '@cut/core';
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
  it('finishes without errors in the page or on the server', () => { expect(problems).toEqual([]); });
});
