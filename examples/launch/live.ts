/**
 * The live version of the horizontal film, made through CUT's own route, and a person at the player: a browser that watches,
 * takes over at the checkpoint, uses the sample page for real, and lets the film go on. What it saw is written down.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { launchBrowser } from '@cut/website/browser.ts';
import { Cut, say, WORK } from './server.ts';

export interface Drive { path: string; match: { verdict: string; score: number | null; swap: number | null; note: string }; phases: { phase: string; film: number }[]; before: string; after: string; resumedAt: number; ended: number; problems: string[] }

export async function makeLive(cut: Cut, projectId: string, sequenceId: string, exportId: string | undefined, frame: number, url: string): Promise<{ path: string; folder: string; match: Drive['match'] }> {
  say('Making the live version');
  const job = await cut.call<{ id: string }>('POST', `/api/projects/${projectId}/live`, { sequenceId, ...(exportId && { exportId }), checkpoints: [{ frame, label: 'Your turn: choose Sam', instructions: 'Your turn. This is the real page. Five friends are in. Tap Sam.', url }] });
  const [done] = await cut.done(projectId, job.id, 60), r = done.result as { path: string; folder: string; checkpoints: { match: Drive['match']; whyNotLive: string | null }[] };
  if (r.checkpoints[0].whyNotLive) throw new Error(`The checkpoint is not live: ${r.checkpoints[0].whyNotLive}`);
  return { path: r.path, folder: r.folder, match: r.checkpoints[0].match };
}

export async function drive(cut: Cut, live: { path: string; match: Drive['match'] }): Promise<Drive> {
  say('Somebody watches it and takes over');
  const shots = join(WORK, 'proof'), browser = await launchBrowser(), phases: Drive['phases'] = [], problems: string[] = [];
  await rm(join(shots, 'video'), { recursive: true, force: true }); await mkdir(shots, { recursive: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, recordVideo: { dir: join(shots, 'video'), size: { width: 1280, height: 720 } } }), page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(e.message));
    await page.exposeFunction('__phase', (phase: string, film: number) => { phases.push({ phase, film: Math.round(film * 100) / 100 }); });
    await page.addInitScript(() => { if (window === top) addEventListener('cut-live', (e) => (window as never as { __phase(p: string, t: number): void }).__phase((e as CustomEvent).detail.phase, document.querySelector('video')?.currentTime ?? 0)); });
    await page.goto(cut.url + live.path);
    await page.screenshot({ path: join(shots, 'live-1-start.png') });
    await page.click('.begin');
    const at = (phase: string, sec: number) => page.waitForSelector(`.room[data-phase=${phase}]`, { timeout: sec * 1000 });
    await at('live', 90);
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(shots, 'live-2-your-turn.png') });
    const frame = (await (await page.waitForSelector('.window iframe', { state: 'attached' })).contentFrame())!, before = (await frame.locator('#result').innerText()).replace(/\s+/g, ' ');
    // First something the film never does: Lena stays home, then changes her mind. Then what it is waiting for.
    await frame.getByRole('button', { name: 'Lena' }).click(); await page.waitForTimeout(500);
    await page.screenshot({ path: join(shots, 'live-3-own-choice.png') });
    await frame.getByRole('button', { name: 'Lena' }).click(); await page.waitForTimeout(400);
    await frame.getByRole('button', { name: 'Sam' }).click(); await page.waitForTimeout(700);
    const after = (await frame.locator('#result').innerText()).replace(/\s+/g, ' ');
    await page.screenshot({ path: join(shots, 'live-4-the-answer.png') });
    await at('playing', 30);
    const resumedAt = await page.locator('.stage video').evaluate((v) => (v as HTMLVideoElement).currentTime);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: join(shots, 'live-5-the-film-goes-on.png') });
    await at('ended', 120);
    const ended = await page.locator('.stage video').evaluate((v) => (v as HTMLVideoElement).currentTime);
    await ctx.close();
    const r: Drive = { path: live.path, match: live.match, phases, before, after, resumedAt, ended, problems };
    await writeFile(join(shots, 'live.json'), JSON.stringify(r, null, 1));
    return r;
  } finally { await browser.close(); }
}
