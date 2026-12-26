/**
 * The shoot. One person sits down at a clean CUT, types an address, drops a recording next to it and presses the button; the
 * camera films all of it. Nothing here draws an interface: every picture is the studio in this checkout doing its real work.
 *
 * Returns the rushes: the takes, the project CUT made on the way, and the facts the films may state about it.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Capture, Cut as CutRecord, Destination, ExportRecord, Project, Rect, StoryIdea } from '@cut/core';
import type { SiteSession, View } from '@cut/website';
import { Cut, say, WORK } from './server.ts';
import { openStudio, Take } from './take.ts';

export const RUSHES = join(WORK, 'rushes');
/** What the studio looks like on a laptop, and in a tall window beside something else. */
const DESK: View = { width: 1280, height: 720, dpr: 2, mobile: false };
/** Room for a whole timeline, in the shape of the film, so that the editor can fill the picture exactly. */
const EDIT: View = { width: 1440, height: 810, dpr: 2, mobile: false };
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
/** The studio scrolls inside its own window, under the bar at the top. */
const at = (t: Take) => t.sp.page.evaluate(() => document.querySelector('.app-main')!.scrollTop);
/** Scrolls like a hand on a trackpad; in no time at all, it jumps there unseen. */
async function scrollTo(t: Take, y: number, sec: number): Promise<void> {
  const from = await at(t), n = Math.max(1, Math.round(sec * 30));
  for (let i = 1; i <= n; i++) { await t.sp.page.evaluate((v) => { document.querySelector('.app-main')!.scrollTop = v; }, Math.round(from + (y - from) * smooth(i / n))); if (sec) await t.roll(1 / 30); }
  if (!sec) await t.skip(0.3);
}
/** Where to scroll so that an element stands `room` px below the top of the window. */
const top = (t: Take, selector: string, room = 80) => t.sp.page.evaluate(([s, r]) => { const e = document.querySelector(s as string); return e ? Math.max(0, e.getBoundingClientRect().top + document.querySelector('.app-main')!.scrollTop - (r as number)) : 0; }, [selector, room] as const);
/** Where to scroll so that an element is wholly in the window, or null when it already is. */
const reach = (t: Take, selector: string, room = 60) => t.sp.page.evaluate(([s, r]) => { const b = document.querySelector(s as string)!.getBoundingClientRect(), m = document.querySelector('.app-main')!; return b.bottom + (r as number) > innerHeight ? m.scrollTop + b.bottom + (r as number) - innerHeight : b.top - (r as number) < 48 ? m.scrollTop + b.top - (r as number) - 48 : null; }, [selector, room] as const);

export async function shoot(cut: Cut, o: { siteUrl: string; footage: string[] }): Promise<Rushes> {
  const session = await openStudio(cut.url), takes: Rushes['takes'] = {}, spots: Rushes['spots'] = {}, times: Rushes['times'] = {}, minutes = { reading: 0, making: 0 };
  await tallTake(cut, session, o, { takes, spots, times, minutes });
  const stars = { ...(await studioTake(cut, session, o, { takes, spots, times, minutes })) };
  await session.close();
  const rushes: Rushes = { ...stars, siteUrl: o.siteUrl, takes, spots, times, minutes };
  await writeFile(join(RUSHES, 'rushes.json'), JSON.stringify(rushes, null, 1));
  await detailTakes(cut, rushes);
  await writeFile(join(RUSHES, 'rushes.json'), JSON.stringify(rushes, null, 1));
  return rushes;
}

type Notes = Pick<Rushes, 'takes' | 'spots' | 'times' | 'minutes'>;

/** Both inputs again in a tall window, where the two halves stand one above the other. It starts a real project too, which is then put in the trash. */
export async function tallTake(cut: Cut, session: SiteSession, o: { siteUrl: string; footage: string[] }, n: Notes): Promise<void> {
  say('Filming: the two inputs in a tall window');
  const t = await Take.open(session, { id: 'inputs', name: 'An address and a recording go into CUT, tall window', view: TALL, dir: RUSHES });
  n.spots.tallWeb = await t.need('.half.web'); n.spots.tallFilm = await t.need('.half.film'); n.spots.tallEntry = await t.need('.half.web .entry'); n.spots.tallDrop = await t.need('.half.film .entry');
  await t.roll(0.4);
  await t.press('.entry-input', 'Click into the address field', [0.2, 0.5]);
  n.times.tallTyping = t.t;
  await t.type('.entry-input', new URL(o.siteUrl).host, 2);
  n.times.tallTyped = t.t;
  await t.roll(0.2);
  const d = n.spots.tallDrop, goal: [number, number] = [d[0] + d[2] * 0.4, d[1] + d[3] / 2];
  n.times.tallCarry = t.t;
  await t.carry(o.footage, Array.from({ length: 12 }, (_, i) => { const u = 1 - (1 - (i + 1) / 12) ** 3; return [goal[0] + 200 * (1 - u), goal[1] + 420 * (1 - u)] as [number, number]; }), 0.25);
  n.times.tallDropped = t.t;
  await t.until('the project', async () => t.has('.source.web'), 2);
  await t.roll(0.8);
  n.takes.inputs = await t.finish();
  const [p] = await cut.projects();
  await cut.call('DELETE', `/api/projects/${p.id}`);
  if ((await cut.projects()).length) throw new Error('This home already has projects. The film starts on a clean one.');
}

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
  const wanted = choose((await read()).ideas), more = '.more-ideas';
  // The list shows six stories at first. The rest is opened before the camera gets there.
  if (await t.has(more)) { await t.sp.page.click(more); await scrollTo(t, 0, 0); }
  n.times.stories = t.t;
  await scrollTo(t, await top(t, '.ideas', 70), 0.8);
  await t.roll(0.8);
  n.spots.ideas = await t.need('.idea-sheet');
  say(`Filming: choosing ${wanted.map((w) => w.idea.hook).join(' / ')}`);
  // Down the page, the way somebody reads it.
  const listed = await t.text('.idea h3'), order = wanted.map((w) => ({ ...w, nth: listed.map((x) => x.trim()).indexOf((w.idea.hook || w.idea.title).trim()) + 1 })).sort((x, y) => x.nth - y.nth);
  for (const [i, w] of order.entries()) {
    const { nth } = w, tick = `.idea:nth-child(${nth}) .idea-pick button:nth-child(${['tiktok', 'reels', 'shorts'].indexOf(w.to) + 1})`;
    if (!nth) throw new Error(`“${w.idea.hook}” is not on the page.`);
    const y = await reach(t, tick);
    if (y !== null) await scrollTo(t, y, 0.5);
    n.times[`tick${i}`] = t.t; n.spots[`idea${i}`] = await t.need(`.idea:nth-child(${nth})`);
    await t.press(tick, `Make “${w.idea.hook}” as a ${w.to}`);
    await t.roll(0.35);
  }
  n.times.storiesEnd = t.t;
  await scrollTo(t, 0, 0.6);
  await t.roll(0.4);

  say('Filming: the button');
  n.spots.make = await t.need('.make-button');
  n.times.press = t.t;
  await t.press('.make-button', 'Make the cuts');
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

  const project = await read(), files = await cut.exports(projectId);
  const made = (w: Wanted): Made => { const c = project.cuts.find((x) => x.ideaId === w.idea.id && x.destination === w.to)!; return { cut: c, file: files.find((f) => f.cutId === c.id)!, openings: [] }; };
  const [web, film, third] = wanted.map(made);
  return { projectId, web, film, third };
}

interface Wanted { idea: StoryIdea; to: Destination }
/** One story from the page and two from the recording: the comparison that can be heard, and the one that ends in a line. */
function choose(ideas: StoryIdea[]): Wanted[] {
  const good = ideas.filter((i) => i.status !== 'rejected').sort((a, b) => b.score.total - a.score.total), of = (studio: StoryIdea['studio'], kind: StoryIdea['archetype']) => good.find((i) => i.studio === studio && i.archetype === kind) ?? good.find((i) => i.studio === studio);
  const web = of('website', 'recognition'), film = of('footage', 'comparison'), third = of('footage', 'attempt-outcome');
  if (!web || !film || !third) throw new Error(`CUT did not find a story in both inputs: ${good.map((i) => `${i.studio} ${i.title}`).join(', ')}.`);
  return [{ idea: web, to: 'tiktok' }, { idea: film, to: 'reels' }, { idea: third, to: 'shorts' }];
}

/** The second unit: openings side by side, phones playing, the editor, and the same results in a tall window. */
async function detailTakes(cut: Cut, r: Rushes): Promise<void> {
  const p = r.projectId, { web, film } = r;
  say('Rendering every opening of the cuts');
  for (const m of [web, film, r.third]) await cut.done(p, (await cut.call<{ id: string }>('POST', `/api/projects/${p}/cuts/${m.cut.id}/openings/render`, { quality: 'standard' })).id, 45);
  const project = (await cut.project(p)).project, files = await cut.exports(p);
  for (const m of [web, film, r.third]) m.openings = files.filter((f) => f.cutId === m.cut.id && f.id !== m.file.id);
  const session = await openStudio(cut.url);
  const loaded = (t: Take) => t.until('the videos', () => t.sp.page.evaluate(() => { const v = [...document.querySelectorAll('video')]; return v.length > 0 && v.every((x) => x.readyState >= 1); }), 3);

  say('Filming: three finished videos on phones');
  let t = await Take.open(session, { id: 'phones', name: 'Finished cuts playing in CUT', at: `#/p/${p}`, view: DESK, dir: RUSHES });
  await t.until('the cuts', () => t.has('.cut video'), 3); await loaded(t);
  await scrollTo(t, await top(t, '.cuts', 56), 0);
  await t.roll(0.3);
  await t.sp.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Play all/.test(b.textContent ?? ''))!.click());
  r.times.phones = t.t;
  await t.roll(5);
  for (const [i, b] of (await t.sp.page.evaluate(() => [...document.querySelectorAll('.cut .phone-screen')].map((e) => { const q = e.getBoundingClientRect(); return [q.x, q.y, q.width, q.height] as [number, number, number, number]; }))).entries()) r.spots[`phone${i}`] = b;
  r.takes.phones = await t.finish();

  say('Filming: the same in a tall window');
  t = await Take.open(session, { id: 'tall', name: 'Finished cuts in a tall window', at: `#/p/${p}`, view: TALL, dir: RUSHES });
  await t.until('the cuts', () => t.has('.cut video'), 3); await loaded(t);
  await scrollTo(t, await top(t, '.results', 70), 0);
  await t.roll(0.3);
  await t.sp.page.evaluate(() => [...document.querySelectorAll('button')].find((b) => /Play all/.test(b.textContent ?? ''))!.click());
  r.times.tall = t.t;
  await t.roll(4);
  for (const [i, b] of (await t.sp.page.evaluate(() => [...document.querySelectorAll('.cut .phone-screen')].map((e) => { const q = e.getBoundingClientRect(); return [q.x, q.y, q.width, q.height] as [number, number, number, number]; }))).entries()) r.spots[`tall${i}`] = b;
  r.takes.tall = await t.finish();

  for (const [id, m] of [['openings', web], ['openings-film', film]] as const) {
    say(`Filming: the openings of ${m.cut.name}`);
    t = await Take.open(session, { id, name: `Openings of ${m.cut.name}, side by side`, at: `#/p/${p}`, view: DESK, dir: RUSHES });
    await t.until('the cuts', () => t.has('.cut video'), 3);
    await t.sp.page.evaluate((c) => (document.querySelector(`#cut-${c} .openings > .btn`) as HTMLElement).click(), m.cut.id);
    await t.until('the dialog', () => t.has('.compare video'), 2); await loaded(t); await t.skip(0.5);
    await t.roll(0.3);
    r.times[`${id}-play`] = t.t;
    await t.press('.compare-bar button', 'Play all together');
    await t.roll(2.6);
    for (let i = 0; i < 3; i++) r.spots[`${id}${i}`] = await t.need(`.compare > li:nth-child(${i + 1}) .phone-screen`);
    const next = await t.sp.page.evaluate(() => [...document.querySelectorAll('.compare > li')].findIndex((e) => !e.classList.contains('on')) + 1);
    r.times[`${id}-use`] = t.t; r.spots[`${id}-use`] = await t.need(`.compare > li:nth-child(${next})`);
    await t.press(`.compare > li:nth-child(${next}) .compare-text .btn`, 'Use this one');
    await t.until('the switch', () => t.sp.page.evaluate((k) => document.querySelector(`.compare > li:nth-child(${k})`)!.classList.contains('on'), next), 1);
    await t.roll(0.9);
    r.takes[id] = await t.finish();
    // The rest of the shoot uses the cut as CUT made it.
    await cut.call('POST', `/api/projects/${p}/cuts/${m.cut.id}/opening`, { variantId: project.sequences[m.cut.sequenceId].openings!.active });
  }

  say('Filming: the editor');
  t = await Take.open(session, { id: 'editor', name: `${film.cut.name} in the editor`, at: `#/p/${p}/edit/${film.cut.sequenceId}`, view: EDIT, dir: RUSHES });
  await t.until('the timeline', () => t.has('.tl-canvas canvas'), 3);
  const ready = async () => !(await t.has('.stage-wait')) && !(await t.has('.ed-chip'));
  await t.skip(1); await new Promise((ok) => setTimeout(ok, 4000)); await t.until('the exact frame', ready, 3); await t.skip(0.5);
  await t.roll(0.3);
  const lane = await t.need('.tl-canvas'), seq = project.sequences[film.cut.sequenceId], px = (f: number) => lane[0] + 8 + (f / seq.duration) * (lane[2] - 40), paid = film.cut.promise?.paidAtFrame ?? Math.round(seq.duration * 0.6);
  r.spots.lanes = lane; r.spots.stage = await t.need('.ed-stage, [data-testid=preview]'); r.spots.timeline = await t.need('.tl');
  r.times.scrub = t.t;
  await t.drag([px(4), lane[1] + 12], [px(paid + 50), lane[1] + 12], 3.4, (u) => u * u * (3 - 2 * u), ready);
  r.times.scrubbed = t.t;
  await t.roll(0.8);
  r.takes.editor = await t.finish();
  await session.close();
}
