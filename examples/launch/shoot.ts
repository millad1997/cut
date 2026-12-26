/**
 * The shoot. One person sits down at a clean CUT, twice: once in a window as narrow as a phone, for the vertical film, where a
 * single press of the button makes everything; once on a laptop, for the horizontal film, where three stories are chosen by hand.
 * Nothing here draws an interface: every picture is the studio in this checkout doing its real work.
 *
 * Returns the rushes: the takes, the projects CUT made on the way, and the facts the films may state about them.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Capture, Cut as CutRecord, Destination, ExportRecord, Project, Rect, StoryIdea } from '@cut/core';
import type { SiteSession, View } from '@cut/website';
import { Cut, FOLDER, say, WORK } from './server.ts';
import { openStudio, Take } from './take.ts';

export const RUSHES = join(WORK, 'rushes');
/** What the studio looks like on a laptop. Three pictures' worth of pixels, because the cameras go close. */
const DESK: View = { width: 1280, height: 720, dpr: 3, mobile: false };
/** Exactly the shape of a vertical film: what fills this window fills the film, at a size a phone can show. */
const NARROW: View = { width: 400, height: 712, dpr: 3, mobile: false };
/** The narrowest window that shows a dialog with three phones and their buttons whole. */
const THREE: View = { width: 780, height: 1388, dpr: 2, mobile: false };
/** Room for a whole timeline, in the shape of the film, so that the editor can fill the picture exactly. */
const EDIT: View = { width: 1440, height: 810, dpr: 2, mobile: false };

export interface Made { cut: CutRecord; file: ExportRecord; openings: ExportRecord[] }
/** One visit to CUT: the project it left behind. */
export interface Visit {
  projectId: string;
  /** Every finished cut, in the order CUT lists them. */
  made: Made[];
  /** Real minutes the work took on this computer: reading the sources, the first finished video, all of them. */
  minutes: { reading: number; first: number; making: number };
}
export interface Rushes {
  siteUrl: string;
  takes: Record<string, Capture>;
  /** Places in the takes, in page pixels, by name. */
  spots: Record<string, Rect>;
  /** Moments in the takes, in seconds, by name. */
  times: Record<string, number>;
  narrow: Visit; desk: Visit;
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
const rectsOf = (t: Take, selector: string) => t.sp.page.evaluate((s) => [...document.querySelectorAll(s)].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height] as [number, number, number, number]; }), selector);
/** Seconds each video on the page has played. */
const played = (t: Take, selector: string) => t.sp.page.evaluate((s) => [...document.querySelectorAll<HTMLVideoElement>(s)].map((v) => v.currentTime), selector);
const pictures = (t: Take) => t.until('the pictures of the videos', () => t.sp.page.evaluate(() => [...document.querySelectorAll('video')].every((v) => v.readyState >= 2 || v.preload !== 'auto')), 2);

type Notes = Pick<Rushes, 'takes' | 'spots' | 'times'>;

export async function shoot(cut: Cut, o: { siteUrl: string }): Promise<Rushes> {
  const session = await openStudio(cut.url), n: Notes = { takes: {}, spots: {}, times: {} };
  if ((await cut.projects()).length) throw new Error('This home already has projects. The film starts on a clean one.');
  const narrow = await narrowTake(cut, session, o.siteUrl, n), desk = await deskTake(cut, session, o.siteUrl, n);
  await session.close();
  const rushes: Rushes = { siteUrl: o.siteUrl, ...n, narrow, desk }, save = () => writeFile(join(RUSHES, 'rushes.json'), JSON.stringify(rushes, null, 1));
  await save();
  await detailTakes(cut, rushes);
  await save();
  return rushes;
}

/** An address is typed and a folder dropped next to it; the page changes to the new project by itself. */
async function putIn(t: Take, n: Notes, prefix: string, siteUrl: string, o: { frames: number; steps: number; from: [number, number]; hold: number; pause: number }): Promise<void> {
  await t.press('.entry-input', 'Click into the address field', [0.2, 0.5]);
  n.times[`${prefix}Typing`] = t.t;
  await t.type('.entry-input', new URL(siteUrl).host, o.frames);
  n.times[`${prefix}Typed`] = t.t;
  await t.roll(o.pause);
  const d = await t.need('.half.film .entry'), goal: [number, number] = [d[0] + d[2] * 0.4, d[1] + d[3] / 2];
  n.times[`${prefix}Carry`] = t.t;
  await t.carry([FOLDER], Array.from({ length: o.steps }, (_, i) => { const u = 1 - (1 - (i + 1) / o.steps) ** 3; return [goal[0] + o.from[0] * (1 - u), goal[1] + o.from[1] * (1 - u)] as [number, number]; }), o.hold);
  n.times[`${prefix}Dropped`] = t.t;
  await t.until('the project', async () => t.has('.source.web'), 2);
  n.times[`${prefix}Project`] = t.t;
}
const resting = (cut: Cut, id: string) => async () => { const j = await cut.jobs(id); return j.length > 1 && j.every((x) => !['queued', 'running'].includes(x.state)); };
async function reading(cut: Cut, t: Take, id: string, every: number): Promise<number> {
  const from = Date.now();
  await t.lapse(every, 'reading both sources', resting(cut, id), 25);
  const failed = (await cut.jobs(id)).find((j) => j.state === 'failed');
  if (failed) throw new Error(`${failed.title}: ${failed.error?.message}`);
  return (Date.now() - from) / 60_000;
}
/** What came out, in the order CUT lists it. */
async function results(cut: Cut, id: string): Promise<Made[]> {
  const { project } = await cut.project(id), files = await cut.exports(id);
  return project.cuts.map((c) => ({ cut: c, file: files.find((f) => f.cutId === c.id)!, openings: [] }));
}

/** The whole way in one window: an address, a folder, one button, and the first finished video plays on a phone. */
async function narrowTake(cut: Cut, session: SiteSession, siteUrl: string, n: Notes): Promise<Visit> {
  const t = await Take.open(session, { id: 'narrow', name: 'CUT in a narrow window, from two inputs to a finished video', view: NARROW, dir: RUSHES }), minutes = { reading: 0, first: 0, making: 0 };
  if (!/Nothing here yet/.test((await t.text('.projects')).join(' '))) throw new Error('This home already has projects. The film starts on a clean one.');
  n.spots.narrowWeb = await t.need('.half.web'); n.spots.narrowFilm = await t.need('.half.film'); n.spots.narrowDrop = await t.need('.half.film .entry');
  await t.roll(0.4);
  say('Filming, narrow window: an address and a folder go in');
  await putIn(t, n, 'narrow', siteUrl, { frames: 2, steps: 12, from: [180, 260], hold: 0.25, pause: 0.2 });
  await t.roll(0.4);
  const projectId = (await cut.projects())[0].id;
  say(`Filming, narrow window: CUT reads both (${projectId})`);
  minutes.reading = await reading(cut, t, projectId, 0.8);
  await t.roll(0.6);
  if (!(await cut.project(projectId)).project.ideas.length) throw new Error('CUT found no story in this material.');

  say('Filming, narrow window: one button');
  await scrollTo(t, 0, 0);
  n.spots.narrowMake = await t.need('.make-button'); n.times.narrowPress = t.t;
  await t.press('.make-button', 'Make my cuts', [0.82, 0.62]);
  await t.roll(0.5);
  const from = Date.now(), since = () => (Date.now() - from) / 60_000;
  await t.lapse(0.8, 'the work to start', async () => t.has('.jobs .job, .job'), 5).catch(() => undefined);
  if (await t.has('.job')) await scrollTo(t, await top(t, '.job', 90), 0.6);
  n.times.narrowWork = t.t;
  await t.lapse(1, 'the first cut', async () => t.has('.cut'), 45);
  await scrollTo(t, await top(t, '.cut', 66), 0.7);
  n.times.narrowFirst = t.t;
  await t.lapse(0.8, 'a finished video', async () => t.has('.cut .phone-screen video'), 60);
  minutes.first = since();
  // The finished one is brought into the middle, whichever it is.
  const phone = `#${await t.sp.page.evaluate(() => document.querySelector('.phone-screen video')!.closest('.cut')!.id)}`;
  await scrollTo(t, await top(t, phone, 66), 0);
  await pictures(t);
  n.times.narrowReady = t.t; n.spots.narrowPhone = await t.need(`${phone} .phone-screen`); n.spots.narrowCut = await t.need(phone);
  await t.roll(0.5);
  // With its sound on, as somebody who wants to hear it has it.
  await t.press(`${phone} [aria-label="Sound on"]`, 'Sound on');
  await t.roll(0.3);
  await t.press(`${phone} .phone-play`, 'Play it');
  n.times.narrowPlay = t.t;
  await t.roll(2.5);
  // How far the video was when this picture was taken; the film goes on from the same moment in the file.
  n.times.narrowPlayed = (await played(t, `${phone} video`))[0]; n.times.narrowEnd = t.t;
  const first = phone.slice('#cut-'.length);
  await t.until('all finished videos', async () => (await resting(cut, projectId)()) && (await t.sp.page.locator('.phone-screen video').count()) >= 3, 60);
  minutes.making = since();
  n.takes.narrow = await t.finish();
  const made = await results(cut, projectId);
  return { projectId, minutes, made: made.sort((a, b) => Number(b.cut.id === first) - Number(a.cut.id === first)) };
}

/** From an empty home screen to three finished videos next to each other, in one page that is never reloaded. */
async function deskTake(cut: Cut, session: SiteSession, siteUrl: string, n: Notes): Promise<Visit> {
  const t = await Take.open(session, { id: 'studio', name: 'CUT on a laptop, from two inputs to finished cuts', view: DESK, dir: RUSHES }), minutes = { reading: 0, first: 0, making: 0 }, before = new Set((await cut.projects()).map((p) => p.id));
  n.spots.pair = await t.need('.pair'); n.spots.web = await t.need('.half.web'); n.spots.film = await t.need('.half.film'); n.spots.entry = await t.need('.half.web .entry'); n.spots.drop = await t.need('.half.film .entry');
  await t.roll(0.6);

  say('Filming, laptop: an address and a folder go in');
  await putIn(t, n, 'desk', siteUrl, { frames: 3, steps: 16, from: [250, 330], hold: 0.4, pause: 0.5 });
  await t.roll(0.8);
  const projectId = (await cut.projects()).find((p) => !before.has(p.id))!.id, read = async () => (await cut.project(projectId)).project;
  say(`Filming, laptop: CUT reads the page and the recording (${projectId})`);
  // The two halves of the list at the left grow while it reads; the film follows them.
  t.follow('list-web', 'The website in the list', '.source.web'); t.follow('list-film', 'The footage in the list', '.source.film');
  minutes.reading = await reading(cut, t, projectId, 0.6);
  n.times.read = t.t;
  await t.roll(1);
  await t.until('the story ideas', async () => t.has('.idea'), 5);
  const wanted = choose((await read()).ideas), more = '.more-ideas';
  // The list shows six stories at first. The rest is opened before the camera gets there.
  if (await t.has(more)) { await t.sp.page.click(more); await scrollTo(t, 0, 0); }
  await scrollTo(t, await top(t, '.ideas', 70), 0.8);
  say(`Filming, laptop: choosing ${wanted.map((w) => w.idea.hook).join(' / ')}`);
  // Down the page, the way somebody reads it.
  const listed = await t.text('.idea h3'), order = wanted.map((w) => ({ ...w, nth: listed.map((x) => x.trim()).indexOf((w.idea.hook || w.idea.title).trim()) + 1 })).sort((x, y) => x.nth - y.nth);
  for (const [i, w] of order.entries()) {
    const { nth } = w, tick = `.idea:nth-child(${nth}) .idea-pick button:nth-child(${['tiktok', 'reels', 'shorts'].indexOf(w.to) + 1})`;
    if (!nth) throw new Error(`“${w.idea.hook}” is not on the page.`);
    const y = await reach(t, `.idea:nth-child(${nth})`, 20);
    if (y !== null) await scrollTo(t, y, 0.5);
    await t.roll(0.3);
    n.times[`tick${i}`] = t.t; n.spots[`idea${i}`] = await t.need(`.idea:nth-child(${nth})`); n.spots[`tick${i}`] = await t.need(tick);
    await t.press(tick, `Make “${w.idea.hook}” as a ${w.to}`);
    await t.roll(0.5);
    n.times[`ticked${i}`] = t.t;
  }
  await scrollTo(t, 0, 0.6);
  await t.roll(0.4);

  say('Filming, laptop: the button');
  n.spots.make = await t.need('.make-button'); n.times.press = t.t;
  await t.press('.make-button', 'Make the cuts', [0.9, 0.66]);
  await t.roll(0.8);
  const from = Date.now(), since = () => (Date.now() - from) / 60_000, finished = () => t.sp.page.locator('.phone-screen video').count();
  await t.lapse(0.8, 'the first cut', async () => t.has('.cut'), 45);
  await scrollTo(t, await top(t, '.results', 64), 0.7);
  n.times.firstCut = t.t;
  // The moments at which each video is there to be played, for the cut of the film.
  await t.lapse(0.8, 'the first finished video', async () => (await finished()) >= 1, 60);
  minutes.first = since(); n.times.done0 = t.t;
  await t.lapse(0.8, 'the second', async () => (await finished()) >= 2, 60);
  n.times.done1 = t.t;
  await t.lapse(0.8, 'three finished videos', async () => (await finished()) >= 3 && (await resting(cut, projectId)()), 60);
  minutes.making = since(); n.times.done2 = t.t;
  await pictures(t);
  await t.roll(0.8);
  n.times.made = t.t;
  for (const [i, b] of (await rectsOf(t, '.cut .phone-screen')).entries()) n.spots[`phone${i}`] = b;
  n.spots.cuts = await t.need('.cuts');
  await t.sp.page.evaluate(() => [...document.querySelectorAll('.results .section-head button')].find((b) => /Play all/.test(b.textContent ?? ''))!.setAttribute('data-film', 'play'));
  await t.press('[data-film=play]', 'Play all');
  n.times.play = t.t;
  await t.roll(4);
  n.times.playEnd = t.t;
  (await played(t, '.phone-screen video')).forEach((v, i) => { n.times[`played${i}`] = v; });
  n.takes.studio = await t.finish();
  return { projectId, minutes, made: await results(cut, projectId) };
}

interface Wanted { idea: StoryIdea; to: Destination }
/** One story from the page and two from the recording: the comparison that can be heard, and the one that ends in a line. */
function choose(ideas: StoryIdea[]): Wanted[] {
  const good = ideas.filter((i) => i.status !== 'rejected').sort((a, b) => b.score.total - a.score.total), of = (studio: StoryIdea['studio'], kind: StoryIdea['archetype']) => good.find((i) => i.studio === studio && i.archetype === kind) ?? good.find((i) => i.studio === studio);
  const web = of('website', 'recognition'), film = of('footage', 'comparison'), third = of('footage', 'attempt-outcome');
  if (!web || !film || !third) throw new Error(`CUT did not find a story in both inputs: ${good.map((i) => `${i.studio} ${i.title}`).join(', ')}.`);
  return [{ idea: web, to: 'shorts' }, { idea: film, to: 'reels' }, { idea: third, to: 'tiktok' }];
}
/** The finished cut of a visit that was made from this input, in this way if there is one. */
export function pick(project: Project, v: Visit, studio: StoryIdea['studio'], ...kinds: StoryIdea['archetype'][]): Made {
  const of = (m: Made) => project.ideas.find((i) => i.id === m.cut.ideaId)!, mine = v.made.filter((m) => of(m).studio === studio), m = kinds.map((k) => mine.find((x) => of(x).archetype === k)).find(Boolean) ?? (kinds.length ? undefined : mine[0]);
  if (!m) throw new Error(`CUT made no ${kinds.join(' or ')} cut from the ${studio === 'website' ? 'page' : 'recording'}. It made: ${v.made.map((x) => x.cut.name).join(', ')}.`);
  return m;
}

/** The second unit: the openings of one cut playing side by side on phones, and the editor. */
async function detailTakes(cut: Cut, r: Rushes): Promise<void> {
  say('Rendering every opening of the cuts');
  const project = { narrow: (await cut.project(r.narrow.projectId)).project, desk: (await cut.project(r.desk.projectId)).project };
  const web = r.narrow.made[0], film = pick(project.desk, r.desk, 'footage', 'comparison'), every: [Visit, Made][] = [[r.narrow, web], ...r.desk.made.map((m) => [r.desk, m] as [Visit, Made])];
  for (const [v, m] of every) await cut.done(v.projectId, (await cut.call<{ id: string }>('POST', `/api/projects/${v.projectId}/cuts/${m.cut.id}/openings/render`, { quality: 'standard' })).id, 45);
  for (const [v, m] of every) m.openings = (await cut.exports(v.projectId)).filter((f) => f.cutId === m.cut.id && /-opening-\d+\b/.test(f.file));
  const session = await openStudio(cut.url);

  // Three finished files of one cut on phones next to each other, played from one clock, and then another one is chosen.
  {
    const p = r.narrow.projectId;
    say(`Filming: the openings of ${web.cut.name}`);
    const t = await Take.open(session, { id: 'openings', name: `Openings of ${web.cut.name}, side by side`, at: `#/p/${p}`, view: THREE, dir: RUSHES });
    await t.until('the cuts', () => t.has('.cut video'), 3);
    await t.sp.page.evaluate((c) => (document.querySelector(`#cut-${c} .openings > .btn`) as HTMLElement).click(), web.cut.id);
    await t.until('the dialog', () => t.has('.compare video'), 2);
    await t.until('the videos', () => t.sp.page.evaluate(() => { const v = [...document.querySelectorAll('video')]; return v.length > 0 && v.every((x) => x.readyState >= 1); }), 3);
    await t.skip(0.5);
    r.spots.dialog = await t.need('dialog[open], [role=dialog]');
    await t.roll(0.3);
    await t.press('.compare-bar button', 'Play all together');
    r.times.openingsPlay = t.t;
    await t.roll(1.5);
    (await rectsOf(t, '.compare > li .phone-screen')).forEach((b, i) => { r.spots[`openings${i}`] = b; });
    // The last one: it looks least like the first.
    const next = await t.sp.page.evaluate(() => [...document.querySelectorAll('.compare > li')].findLastIndex((e) => !e.classList.contains('on')) + 1), use = `.compare > li:nth-child(${next}) .compare-text .btn`;
    r.times.openingsUse = t.t; r.spots.openingsNext = await t.need(`.compare > li:nth-child(${next})`); r.spots.openingsUse = await t.need(use);
    await t.press(use, 'Use this one');
    await t.until('the switch', () => t.sp.page.evaluate((k) => document.querySelector(`.compare > li:nth-child(${k})`)!.classList.contains('on'), next), 1);
    await t.roll(1.4);
    r.takes.openings = await t.finish();
    // The rest of the shoot uses the cut as CUT made it.
    await cut.call('POST', `/api/projects/${p}/cuts/${web.cut.id}/opening`, { variantId: project.narrow.sequences[web.cut.sequenceId].openings!.active });
  }

  say('Filming: the editor');
  const t = await Take.open(session, { id: 'editor', name: `${film.cut.name} in the editor`, at: `#/p/${r.desk.projectId}/edit/${film.cut.sequenceId}`, view: EDIT, dir: RUSHES });
  await t.until('the timeline', () => t.has('.tl-canvas canvas'), 3);
  const ready = async () => !(await t.has('.stage-wait')) && !(await t.has('.ed-chip'));
  await t.skip(1); await new Promise((ok) => setTimeout(ok, 4000)); await t.until('the exact frame', ready, 3, 16); await t.skip(0.5);
  // A little more room for the tracks, so that the sound is in the picture too.
  { const e = await t.need('.ed-split'), x = e[0] + e[2] * 0.7, y = e[1] + e[3] / 2; await t.sp.mouse.move(x, y); await t.sp.mouse.down(); await t.sp.mouse.move(x, y - 84, { steps: 4 }); await t.sp.mouse.up(); await t.sp.mouse.move(700, 300); await t.skip(0.5); await t.until('the exact frame', ready, 3, 16); await t.skip(0.3); }
  await t.roll(0.3);
  const heads = await t.sp.page.evaluate(() => { const c = document.querySelector('.tl-heads-clip')!.getBoundingClientRect(); return [...document.querySelectorAll('.tl-head')].map((e) => { const q = e.getBoundingClientRect(); return [q.top, Math.min(q.bottom, c.bottom)]; }).filter(([a, b]) => b - a > 14); });
  heads.forEach(([a, b], i) => { r.spots[`row${String(i).padStart(2, '0')}`] = [0, a, EDIT.width, b - a]; });
  const paid = film.cut.promise?.paidAtFrame ?? 300;
  r.spots.stage = await t.need('[data-testid=preview]');
  // The playhead runs through the cut on the arrow keys, four frames to a picture, and every picture waits for the exact frame.
  await t.sp.page.focus('.tl-canvas');
  r.times.scrub = t.t;
  for (let q = 0; q < paid + 60; q += 4) {
    for (let k = 0; k < 4; k++) await t.sp.keyboard.press('ArrowRight');
    await t.sp.advance(17);
    await t.until('the exact frame', async () => !(await t.has('.stage-wait')), 1, 17);
    await t.roll(1 / 30);
  }
  r.times.scrubbed = t.t;
  await t.roll(0.8);
  r.takes.editor = await t.finish();
  await session.close();
}
