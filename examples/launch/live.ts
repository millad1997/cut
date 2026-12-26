/**
 * The live version of the horizontal film, made through CUT's own route, and two people at the player: browsers that watch, take
 * over at the checkpoint and use the sample page for real. One does what the film is about to do and must not see it done again; the
 * other only looks around and presses Continue, and must see it. What they saw is written down.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Project } from '@cut/core';
import { pagesAt } from '@cut/livekit/pages.ts';
import { launchBrowser } from '@cut/website/browser.ts';
import { Cut, say, WORK } from './server.ts';

const HANDOVER = 'Your turn: choose Sam';
export interface Match { verdict: string; score: number | null; swap: number | null; note: string }
export interface Live { path: string; folder: string; match: Match }
export interface Drive { path: string; phases: { phase: string; film: number }[]; /** What the page said when it was handed over, and when it was given back. */ before: string; after: string; resumedAt: number; /** What the film shows on the first picture after that. */ shows: string; ended: number | null; problems: string[] }

export async function makeLive(cut: Cut, projectId: string, sequenceId: string, exportId: string | undefined, frame: number, url: string): Promise<Live> {
  say('Making the live version');
  const job = await cut.call<{ id: string }>('POST', `/api/projects/${projectId}/live`, { sequenceId, ...(exportId && { exportId }), checkpoints: [{ frame, label: HANDOVER, instructions: 'Your turn. This is the real page. Five friends are in. Tap Sam.', url }] });
  const [done] = await cut.done(projectId, job.id, 60), r = done.result as { path: string; folder: string; checkpoints: { match: Match; whyNotLive: string | null }[] };
  if (r.checkpoints[0].whyNotLive) throw new Error(`The checkpoint is not live: ${r.checkpoints[0].whyNotLive}`);
  return { path: r.path, folder: r.folder, match: r.checkpoints[0].match };
}

/** What the filmed page says in its result box on this frame of the film. */
function inTheFilm(p: Project, sequenceId: string, frame: number): string {
  const page = pagesAt(p, sequenceId, frame).find((x) => p.captures[x.captureId]?.anchors.some((a) => a.id === 'result'));
  return page ? (p.captures[page.captureId].anchors.find((a) => a.id === 'result')!.text.findLast((x) => x.t <= page.time + 0.002)?.text ?? '') : '';
}
const plain = (s: string) => s.replace(/\s+/g, ' ').trim();

/** `does`: tries something of their own and then taps Sam, or taps Lena away and presses Continue. */
export async function drive(cut: Cut, live: Live, project: Project, sequenceId: string, does: 'choose' | 'continue'): Promise<Drive> {
  say(does === 'choose' ? 'Somebody watches it, takes over and chooses Sam' : 'Somebody else takes over, chooses nobody new and goes on');
  const shots = join(WORK, 'proof'), browser = await launchBrowser(), phases: Drive['phases'] = [], problems: string[] = [], all = does === 'choose';
  await mkdir(shots, { recursive: true });
  if (all) await rm(join(shots, 'video'), { recursive: true, force: true });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, ...(all && { recordVideo: { dir: join(shots, 'video'), size: { width: 1280, height: 720 } } }) }), page = await ctx.newPage(), shoot = (name: string) => (all ? page.screenshot({ path: join(shots, name) }) : Promise.resolve());
    page.on('pageerror', (e) => problems.push(e.message));
    await page.exposeFunction('__phase', (phase: string, film: number) => { phases.push({ phase, film: Math.round(film * 100) / 100 }); });
    await page.addInitScript(() => { if (window === top) addEventListener('cut-live', (e) => (window as never as { __phase(p: string, t: number): void }).__phase((e as CustomEvent).detail.phase, document.querySelector('video')?.currentTime ?? 0)); });
    await page.goto(cut.url + live.path);
    await shoot('live-1-start.png');
    await page.click('.begin');
    const at = (phase: string, sec: number) => page.waitForSelector(`.room[data-phase=${phase}]`, { timeout: sec * 1000 });
    await at('live', 90);
    await page.waitForTimeout(600);
    await shoot('live-2-your-turn.png');
    const frame = (await (await page.waitForSelector('.window iframe', { state: 'attached' })).contentFrame())!, says = async () => plain(await frame.locator('#result').innerText()), before = await says();
    // Something the film never does: Lena stays home.
    await frame.getByRole('button', { name: 'Lena' }).click(); await page.waitForTimeout(500);
    await shoot('live-3-own-choice.png');
    if (all) { await frame.getByRole('button', { name: 'Lena' }).click(); await page.waitForTimeout(400); await frame.getByRole('button', { name: 'Sam' }).click(); await page.waitForTimeout(700); }
    const after = await says();
    await shoot('live-4-the-answer.png');
    if (!all) await page.getByRole('button', { name: /^Continue/ }).click();
    await at('returning', 30);
    await at('playing', 30);
    const back = phases.findLast((x) => x.phase === 'playing')!, resumedAt = back.film;
    await shoot('live-5-the-film-goes-on.png');
    if (all) await at('ended', 120);
    const ended = all ? await page.locator('.stage video').evaluate((v) => (v as HTMLVideoElement).currentTime) : null;
    await ctx.close();
    const r: Drive = { path: live.path, phases, before, after, resumedAt, shows: plain(inTheFilm(project, sequenceId, Math.floor(resumedAt * 30 + 0.01))), ended, problems };
    await writeFile(join(shots, `live-${does}.json`), JSON.stringify(r, null, 1));
    return r;
  } finally { await browser.close(); }
}
