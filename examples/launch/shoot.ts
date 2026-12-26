/**
 * The shoot. One person sits down at a clean CUT, types an address, drops a recording next to it and presses the button; the
 * camera films all of it. Nothing here draws an interface: every picture is the studio in this checkout doing its real work.
 *
 * Returns the rushes: the takes, the project CUT made on the way, and the facts the films may state about it.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Capture, Cut as CutRecord, ExportRecord, Project, Rect } from '@cut/core';
import type { SiteSession, View } from '@cut/website';
import { Cut, say, WORK } from './server.ts';
import { openStudio, Take } from './take.ts';

export const RUSHES = join(WORK, 'rushes');
/** What the studio looks like on a laptop, and in a tall window beside something else. */
const DESK: View = { width: 1280, height: 800, dpr: 2, mobile: false };
const TALL: View = { width: 620, height: 1102, dpr: 2, mobile: false };

export interface Made { cut: CutRecord; file: ExportRecord; openings: ExportRecord[] }
export interface Rushes {
  projectId: string; siteUrl: string;
  takes: Record<string, Capture>;
  /** Places in the takes, in page pixels, by name. */
  spots: Record<string, Rect>;
  /** Moments in the takes, in seconds, by name. */
  times: Record<string, number>;
  /** The finished website cut, the finished footage cut, and the third. */
  web: Made; film: Made; third: Made;
  /** Real minutes the work took on this computer, for the notes. */
  minutes: { reading: number; making: number };
}
export const readRushes = async (): Promise<Rushes | null> => JSON.parse(await readFile(join(RUSHES, 'rushes.json'), 'utf8').catch(() => 'null'));

const smooth = (u: number) => (u < 0.5 ? 4 * u ** 3 : 1 - (-2 * u + 2) ** 3 / 2);
/** Scrolls like a hand on a trackpad. */
async function scrollTo(t: Take, y: number, sec: number): Promise<void> {
  const from = await t.sp.page.evaluate(() => scrollY), n = Math.max(1, Math.round(sec * 30));
  for (let i = 1; i <= n; i++) { await t.sp.page.evaluate((v) => scrollTo(0, v), Math.round(from + (y - from) * smooth(i / n))); await t.roll(1 / 30); }
}
const top = (t: Take, selector: string, room = 80) => t.sp.page.evaluate(([s, r]) => { const e = document.querySelector(s as string); return e ? Math.max(0, e.getBoundingClientRect().top + scrollY - (r as number)) : 0; }, [selector, room] as const);

export async function shoot(cut: Cut, o: { siteUrl: string; footage: string[] }): Promise<Rushes> {
  const session = await openStudio(cut.url), takes: Rushes['takes'] = {}, spots: Rushes['spots'] = {}, times: Rushes['times'] = {}, minutes = { reading: 0, making: 0 };
  const stars = { ...(await studioTake(cut, session, o, { takes, spots, times, minutes })) };
  await session.close();
  const rushes: Rushes = { ...stars, siteUrl: o.siteUrl, takes, spots, times, minutes };
  await writeFile(join(RUSHES, 'rushes.json'), JSON.stringify(rushes, null, 1));
  await detailTakes(cut, rushes);
  await writeFile(join(RUSHES, 'rushes.json'), JSON.stringify(rushes, null, 1));
  return rushes;
}

type Notes = Pick<Rushes, 'takes' | 'spots' | 'times' | 'minutes'>;

/** From an empty home screen to three finished videos, in one page that is never reloaded. */
async function studioTake(cut: Cut, session: SiteSession, o: { siteUrl: string; footage: string[] }, n: Notes): Promise<Pick<Rushes, 'projectId' | 'web' | 'film' | 'third'>> {
  const t = await Take.open(session, { id: 'studio', name: 'CUT, from two inputs to finished cuts', view: DESK, dir: RUSHES }), host = new URL(o.siteUrl).host;
  if (!/Nothing here yet/.test((await t.text('.projects')).join(' '))) throw new Error('This home already has projects. The film starts on a clean one.');
  n.spots.pair = await t.need('.pair'); n.spots.web = await t.need('.half.web'); n.spots.film = await t.need('.half.film'); n.spots.entry = await t.need('.half.web .entry'); n.spots.drop = await t.need('.half.film .entry');
  await t.roll(0.6);

  say('Filming: an address and a recording go in');
  await t.press('.entry-input', 'Click into the address field', [0.2, 0.5]);
  n.times.typing = t.t;
  await t.type('.entry-input', host, 3);
  n.times.typed = t.t;
  await t.roll(0.5);
  const d = n.spots.drop, goal: [number, number] = [d[0] + d[2] * 0.42, d[1] + d[3] / 2], from: [number, number] = [goal[0] + 250, goal[1] + 330];
  n.times.carry = t.t;
  await t.carry(o.footage, Array.from({ length: 16 }, (_, i) => { const u = 1 - (1 - (i + 1) / 16) ** 3; return [from[0] + (goal[0] - from[0]) * u, from[1] + (goal[1] - from[1]) * u] as [number, number]; }), 0.4);
  n.times.dropped = t.t;
  await t.until('the project', async () => t.has('.source.web'), 2);
  n.times.project = t.t;
  await t.roll(0.8);

  const projectId = (await cut.projects())[0].id, read = async () => (await cut.project(projectId)).project;
  say(`Filming: CUT reads the page and the recording (${projectId})`);
  let from0 = Date.now();
  const resting = async () => { const j = await cut.jobs(projectId); return j.length > 1 && j.every((x) => !['queued', 'running'].includes(x.state)); };
  await t.lapse(0.6, 'reading both sources', resting, 25);
  n.minutes.reading = (Date.now() - from0) / 60_000;
  const failed = (await cut.jobs(projectId)).find((j) => j.state === 'failed');
  if (failed) throw new Error(`${failed.title}: ${failed.error?.message}`);
  n.times.read = t.t;
  await t.roll(1);
  if (!(await read()).ideas.length) throw new Error('CUT found no story in this material.');
  await t.until('the story ideas', async () => t.has('.idea'), 5);
  n.times.stories = t.t;
  await scrollTo(t, await top(t, '.ideas'), 0.9);
  await t.roll(1.4);
  n.spots.ideas = await t.need('.idea-sheet');
  n.times.storiesEnd = t.t;
  await scrollTo(t, 0, 0.7);
  await t.roll(0.4);

  say('Filming: Make my cuts');
  n.spots.make = await t.need('.make-button');
  n.times.press = t.t;
  await t.press('.make-button', 'Make my cuts');
  await t.roll(0.8);
  from0 = Date.now();
  await t.lapse(1.2, 'the first cut', async () => t.has('.cut'), 45);
  n.times.firstCut = t.t;
  await scrollTo(t, await top(t, '.results', 70), 0.7);
  await t.lapse(1.2, 'three finished videos', async () => (await resting()) && (await t.sp.page.locator('.phone-screen video').count()) >= 3, 60);
  n.minutes.making = (Date.now() - from0) / 60_000;
  await t.until('their pictures', () => t.sp.page.evaluate(() => [...document.querySelectorAll('video')].every((v) => v.readyState >= 2 || v.preload !== 'auto')), 2);
  n.times.made = t.t;
  await scrollTo(t, await top(t, '.cuts', 64), 0.5);
  await t.roll(0.6);
  for (const [i, b] of (await t.sp.page.evaluate(() => [...document.querySelectorAll('.cut .phone-screen')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] as [number, number, number, number]; }))).entries()) n.spots[`phone${i}`] = b;
  n.takes.studio = await t.finish();

  const { cuts } = await read(), files = await cut.exports(projectId), project = await read();
  const made = (c: CutRecord): Made => ({ cut: c, file: files.find((f) => f.cutId === c.id)!, openings: [] });
  const sources = (c: CutRecord) => project.ideas.find((i) => i.id === c.ideaId)?.studio;
  return { projectId, ...pick(project, cuts.map(made), sources) };
}

/** The before and after has to be heard, so the footage cut is one that rests on a comparison, whichever it is. */
function pick(p: Project, all: Made[], studio: (c: CutRecord) => string | undefined): Pick<Rushes, 'web' | 'film' | 'third'> {
  const web = all.find((m) => studio(m.cut) === 'website'), compares = (m: Made) => p.ideas.find((i) => i.id === m.cut.ideaId)?.archetype === 'comparison';
  const film = all.find((m) => studio(m.cut) === 'footage' && compares(m)) ?? all.find((m) => studio(m.cut) === 'footage');
  if (!web || !film) throw new Error(`The cuts do not cover both inputs: ${all.map((m) => `${studio(m.cut)} ${m.cut.name}`).join(', ')}.`);
  return { web, film, third: all.find((m) => m !== web && m !== film)! };
}

async function detailTakes(_cut: Cut, _r: Rushes): Promise<void> { /* the second unit */ }
