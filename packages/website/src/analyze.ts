/** From one address to pictures and facts: understand the page, try it, film what worked, and write down what is true. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { hashString, newId, type Capture, type Evidence, type Progress, type SiteSummary } from '@cut/core';
import { DESKTOP, PHONE, SiteSession, type Blocked, type SitePage, type StorageState, type View } from './browser.ts';
import { filmDemo, filmPage, filmTour, type Film, type PageSpot, type ShotPlan } from './capture.ts';
import { isCrash, ShotError, SiteError, throwIfAborted } from './errors.ts';
import { copyEvidence, demoEvidence, factsOf, listEvidence, type DemoFacts } from './evidence.ts';
import { explore, openReady, type Demo, type Exploration } from './explore.ts';
import { layersFromPage } from './layers.ts';
import { parseSiteUrl, type MayChange } from './policy.ts';
import { allowed, didNothing, looksUnloaded, neededDuring, openedNote, refusals, stoppedBy, toBlame, withoutData, type Stopped } from './report.ts';
import type { Snapshot } from './types.ts';
import { pagesWorthVisiting, readStates, steadyWords, understand, visit, wordsGone, type CopyBlock, type SiteUnderstanding, type VisitedPage } from './understand.ts';
import { listWords, slug } from './words.ts';

export interface AnalyzeOptions {
  url: string; projectDir: string; signal?: AbortSignal; onProgress?: Progress;
  /**
   * What the user marked as a demo CUT may change: origins, `true` for this site, or a function that is asked before every request, so that
   * permission taken back ends at once. Writes to exactly that origin then pass, all but deletions. It has no effect on a public site.
   * Without it CUT only reads.
   */
  mayChange?: MayChange;
  /** Cookies and storage the user chose to hand over. CUT never signs in by itself. */
  storageState?: StorageState;
  /** Upper limit for trying things, in ms. */
  exploreMs?: number;
}
/** Everything learned about a site, saved as `site.modelFile`. */
export interface SiteModel {
  version: 1; site: SiteUnderstanding; pages: VisitedPage[]; exploration: Exploration;
  /** Every take. `facts` holds the times and results as they are in that take, so a second angle can be cut to the same beats. */
  shots: { captureId: string; name: string; angle: 'phone' | 'desktop'; kind: ShotPlan['kind']; demoId?: string; facts?: DemoFacts }[];
  blocked: Blocked[]; notes: string[]; clockTime: number;
  /** Something did not work because CUT refused a write. */
  stopped?: Stopped;
}
export interface SiteAnalysis { site: SiteSummary; captures: Capture[]; evidence: Evidence[]; model: SiteModel; /** Sentences for the user about limits CUT ran into. */ notes: string[]; /** The note about something that did not work because CUT only reads, with what an interface needs to offer the way out. */ stopped?: Stopped }

/** Scores below this are kept in the model but are too weak to carry a video. */
const WORTH_FILMING = 0.3;

export async function analyzeSite(o: AnalyzeOptions): Promise<SiteAnalysis> {
  const url = parseSiteUrl(o.url), say: Progress = o.onProgress ?? (() => {});
  say({ stage: 'open', label: 'Opening the site', progress: 0, detail: url.host });
  const session = await SiteSession.open({ url, mayChange: o.mayChange, storageState: o.storageState, signal: o.signal });
  // Closing the browser ends whatever it is waiting for, so a cancel takes effect at once.
  const stop = () => { session.close().catch(() => {}); };
  o.signal?.addEventListener('abort', stop, { once: true });
  try {
    await session.checkRobots();
    const done = await run(session, o, say);
    if (session.breach) throw session.breach;
    return done;
  } catch (e) {
    throwIfAborted(o.signal);
    if (session.breach) throw session.breach;
    if (isCrash(e)) throw new SiteError('crashed', e instanceof ShotError ? e.message : `The browser page of ${url.host} crashed.`, 'Close other programs to free memory, then try again.');
    throw e instanceof ShotError ? new SiteError('browser', e.message, 'Check that the page works in your own browser, then try again.') : e;
  } finally {
    o.signal?.removeEventListener('abort', stop);
    await session.close();
  }
}

async function run(session: SiteSession, o: AnalyzeOptions, say: Progress): Promise<SiteAnalysis> {
  // ── understand ──
  const look = (view: View) => session.withFreshPage(async () => {
    const { sp, model } = await open(session, view);
    try { return await understand(session, sp, model, (p) => reload(session, view, p)); } finally { await sp.close(); }
  });
  let read = await look(PHONE), phone: View = PHONE;
  if (read.snapshot.docW > PHONE.width && read.snapshot.docW <= 460) {
    // Slightly too wide for a small phone, but a larger one shows all of it.
    phone = { ...PHONE, width: Math.min(440, Math.ceil(read.snapshot.docW)) };
    read = await look(phone);
  }
  if (!read.site.phoneReady) {
    session.note(read.site.phoneNote);
    const wide = await look(DESKTOP);
    read = { ...wide, site: { ...wide.site, phoneReady: false, phoneNote: read.site.phoneNote } };
  }
  const { site, snapshot } = read;
  const view = site.phoneReady ? phone : DESKTOP;
  say({ stage: 'understand', label: 'Reading the site', progress: 0.4, detail: site.productName });
  await session.withFreshPage(async () => {
    const { sp } = await open(session, DESKTOP);
    try {
      await readStates(sp, site.controls.filter((c) => c.kind !== 'link'));
      // Hover effects only exist where there is a mouse.
      if (view.mobile) site.page.hover = (await sp.lib('model')).hover;
    } finally { await sp.close(); }
  });

  const pages: VisitedPage[] = [];
  let steady = read.steady;
  const worth = pagesWorthVisiting(site.page, session.site, 3, session.demo);
  if (session.local && !session.demo) {
    const more = pagesWorthVisiting(site.page, session.site, 3, true).filter((u) => !worth.includes(u)).map((u) => new URL(u).pathname.slice(0, 60));
    if (more.length) session.note(`CUT did not open ${listWords(more)} by itself, because a link on a local site can also start something. Add ${more.length === 1 ? 'its address' : 'their addresses'} if ${more.length === 1 ? 'it belongs' : 'they belong'} in the videos.`);
  }
  for (const u of worth.filter((x) => session.mayVisit(new URL(x)))) {
    const at = new URL(u), pathname = (at.pathname + at.search).slice(0, 120);
    session.opened.push(pathname);
    let page: VisitedPage | null = null;
    try { page = await session.withFreshPage(async () => { const p = await session.page(view); try { return await visit(session, p, u, o.signal); } finally { await p.close(); } }); }
    catch (e) { throwIfAborted(o.signal); if (session.breach) throw session.breach; session.note(`${pathname} could not be read: ${e instanceof Error ? e.message : String(e)}`); }
    // A link can look like any other and still do something. Whatever it did shows on the page it was found on, if it shows anywhere.
    const now = await session.withFreshPage(() => reload(session, view, site.prelude)), gone = wordsGone(steady, now);
    if (gone.length) {
      steady = steadyWords(now, now);
      session.note(`After CUT opened ${pathname}, the start page no longer said “${gone[0].slice(0, 80).replace(/[\s.…]+$/, '')}”. Opening that address seems to change something on ${session.site.host}, so CUT did not open it again and followed no other link.`);
      break;
    }
    if (page) pages.push(page);
  }
  site.claims.push(...pages.flatMap((p) => p.claims).filter((c) => !site.claims.some((x) => x.text === c.text)));
  say({ stage: 'understand', progress: 1, detail: `${site.controls.length} controls, ${pages.length + 1} ${pages.length ? 'pages' : 'page'}` });

  // ── try ──
  const exploration = await explore(session, site, snapshot, {
    steady, view, signal: o.signal, budgetMs: o.exploreMs, onProgress: (done, total, label) => say({ stage: 'explore', label: 'Trying what it does', progress: total ? done / total : 1, detail: label }),
  });

  // ── film ──
  const worthy = exploration.demos.filter((d) => d.score >= WORTH_FILMING), best = worthy.at(0);
  const base = { projectDir: o.projectDir, signal: o.signal };
  const takeApart = (at: (f: Film) => number) => async (sp2: SitePage, f: Film) => {
    f.capture.layers = await layersFromPage(sp2, { projectDir: o.projectDir, captureId: f.capture.id, at: at(f), named: f.capture.anchors.filter((a) => !a.id.startsWith('control-')).map((a) => ({ sel: a.target.selector, label: a.label })) });
  };
  let done = 0, total = worthy.length + (best?.view.mobile ? 1 : 0) + 1;
  /** Takes shots two at a time where there are cores for it. A shot that fails is reported and left out. */
  const shootAll = async (takes: { name: string; run: () => Promise<Film> }[]): Promise<(Film | null)[]> => {
    const films: (Film | null)[] = takes.map(() => null), queue = takes.map((t, i) => ({ ...t, i }));
    const worker = async () => {
      for (let t = queue.shift(); t; t = queue.shift()) {
        throwIfAborted(o.signal);
        say({ stage: 'film', label: 'Filming', progress: done / total, detail: t.name });
        try { films[t.i] = await t.run(); }
        catch (e) { if (!(e instanceof ShotError)) throw e; session.note(`The shot "${t.name}" was dropped: ${e.message}`); }
        done++;
      }
    };
    await Promise.all(availableParallelism() >= 4 ? [worker(), worker()] : [worker()]);
    return films;
  };
  const evidence: Evidence[] = [], films: { film: Film; demo?: Demo }[] = [];
  const spots = spotsOf(site.copy);
  const shots = await shootAll([
    ...worthy.map((demo, i) => ({ name: demo.title, run: () => filmDemo(session, site, demo, demo.view, { ...base, atEnd: i === 0 ? takeApart((f) => f.capture.durationSec) : undefined }) })),
    ...(best?.view.mobile ? [{ name: `${best.title} (desktop)`, run: () => filmDemo(session, site, best, DESKTOP, { ...base, brief: true }) }] : []),
    { name: 'The whole page', run: () => filmPage(session, site, site.url, view, spots, { ...base, name: `${site.productName}: the page`, atEnd: best ? undefined : takeApart(() => 0) }) },
  ]);
  worthy.forEach((demo, i) => { const film = shots[i]; if (film) { films.push({ film, demo }); evidence.push(...demoEvidence(demo, film, site)); } });
  const second = best?.view.mobile ? shots[worthy.length] : null, still = shots.at(-1) ?? null;
  if (second) films.push({ film: second, demo: best });
  if (still) {
    films.push({ film: still });
    evidence.push(...copyEvidence(site, site.copy, still, { url: site.url, changing: exploration.demos.map((d) => d.outcome.region).filter(Boolean) }), ...listEvidence(site, snapshot, still, site.url));
  }
  const interactive = films.some((f) => f.demo !== undefined);
  if (!interactive) {
    const stops = stopsOf(site.copy, spots, snapshot.docH - view.height), more = pages.slice(0, 2);
    total += more.length + 1;
    const extra = await shootAll([
      ...more.map((p) => ({ name: p.title || p.url, run: () => filmPage(session, site, p.url, view, spotsOf(p.copy), { ...base, name: p.title || p.url }) })),
      ...(snapshot.docH > view.height * 1.25 && stops.length ? [{ name: 'A look through the page', run: () => filmTour(session, site, site.url, view, stops, { ...base, name: `${site.productName}: a look through` }) }] : []),
    ]);
    extra.forEach((film, i) => { if (!film) return; films.push({ film }); if (more[i]) evidence.push(...copyEvidence(site, more[i].copy, film, { url: more[i].url, max: 5 })); });
  }
  if (site.description && !evidence.some((e) => e.source.quote === site.description)) {
    evidence.push({ id: newId('ev'), studio: 'website', kind: 'copy', roles: ['context'], claim: `${site.productName} describes itself as: "${site.description}"`, basis: 'attributed', source: { url: site.url, quote: site.description }, strength: 0.4, context: [], data: { page: site.url, role: 'description' } });
  }
  // A page that opens empty, or with an apology, usually asked its server for the content in a way that could also change it.
  const unloaded = looksUnloaded(snapshot, site.page.media.videos + (site.page.media.images ?? 0));
  const held = exploration.held ?? [], atStart = unloaded ? toBlame(neededDuring(session.blocked, true), []) : [];
  const stopped = stoppedBy(held, session) ?? stoppedBy(atStart, session) ?? undefined;
  for (const n of [openedNote(session.opened), refusals(session.blocked), allowed(session), stopped?.sentence, withoutData(held, session.site) ?? withoutData(atStart, session.site), didNothing(exploration.idle ?? [])]) if (n) session.note(n);

  // ── write down ──
  const full: SiteModel = {
    version: 1, site, pages, exploration, blocked: session.blocked, notes: session.notes, clockTime: session.clockTime, ...(stopped ? { stopped } : {}),
    shots: films.map(({ film, demo }) => ({ captureId: film.capture.id, name: film.capture.name, ...(demo ? { demoId: demo.id, facts: factsOf(demo, film) } : {}), angle: film.plan.view.mobile ? 'phone' : 'desktop', kind: film.plan.kind })),
  };
  const modelFile = `captures/site-${hashString(site.url).slice(0, 12)}.json`;
  await mkdir(join(o.projectDir, 'captures'), { recursive: true });
  await writeFile(join(o.projectDir, modelFile), JSON.stringify(full, null, 1));
  say({ stage: 'film', progress: 1, detail: `${films.length} shots, ${evidence.length} facts` });
  const summary: SiteSummary = {
    url: site.url, title: site.title, productName: site.productName, description: site.description, promise: site.promise, audience: site.audience, problem: site.problem,
    colors: site.colors, fonts: site.fonts, interactive,
    pages: [{ url: site.url, title: site.title, fingerprint: still?.capture.fingerprint.text ?? '' }, ...pages.map((p) => ({ url: p.url, title: p.title, fingerprint: p.fingerprint }))],
    claims: site.claims.map((c) => ({ text: c.text, url: c.url, verified: false })), modelFile, capturedAt: new Date().toISOString(),
  };
  return { site: summary, captures: films.map((f) => f.film.capture), evidence, model: full, notes: session.notes, ...(stopped ? { stopped } : {}) };
}

/** The full model behind a site summary, or null when its file was removed. */
export async function readModel(projectDir: string, site: Pick<SiteSummary, 'modelFile'>): Promise<SiteModel | null> {
  if (!site.modelFile) return null;
  try { return JSON.parse(await readFile(join(projectDir, site.modelFile), 'utf8')) as SiteModel; } catch { return null; }
}

async function open(session: SiteSession, view: View) {
  const sp = await session.page(view);
  return { sp, model: await sp.open() };
}
async function reload(session: SiteSession, view: View, prelude: SiteUnderstanding['prelude']): Promise<Snapshot> {
  // Other random numbers than the first time, so that what differs by chance is not taken for something that stays.
  const { sp } = await openReady(session, { prelude }, view, { seed: 2 });
  try { return await sp.snapshot(); } finally { await sp.close(); }
}

/** Up to five resting places for a scroll: headings first, far enough apart that each one is a new view. */
function stopsOf(copy: CopyBlock[], spots: PageSpot[], maxScroll: number): PageSpot[] {
  const placed = spots.filter((s) => s.id !== 'headline').map((s) => ({ s, c: copy.find((c) => c.selector === s.selector)! })).map((x) => ({ ...x, y: x.c.rect[1] - 150 }));
  const heads = placed.filter((x) => x.c.role === 'heading'), out: typeof placed = [];
  for (const x of heads.length >= 2 ? heads : placed) if (x.y > 120 && x.y < maxScroll + 150 && x.y - (out.at(-1)?.y ?? 0) >= 220) out.push(x);
  const picked = out.slice(0, 4), end = placed.at(-1);
  // Finish at the bottom when the headings stop short of it.
  if (end && !picked.includes(end) && maxScroll - (picked.at(-1)?.y ?? 0) > 120) picked.push(end);
  return picked.map((x) => x.s);
}

/** The parts of a page worth pointing a camera at, named so they keep their names when the site changes. */
export function spotsOf(copy: CopyBlock[]): PageSpot[] {
  const out: PageSpot[] = [], used = new Set<string>();
  for (const c of copy) {
    if (c.role === 'label' || c.text.length < 3 || out.length >= 14) continue;
    let id = c.role === 'headline' ? 'headline' : `${c.role}-${slug(c.text.split(/\s+/).slice(0, 4).join(' '))}`;
    for (let n = 2; used.has(id); n++) id = `${id.replace(/-\d+$/, '')}-${n}`;
    used.add(id);
    out.push({ id, label: c.text.slice(0, 80), selector: c.selector, text: c.text });
  }
  return out;
}
