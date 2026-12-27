/**
 * Films a script. The page only moves when CUT steps its clock, so every picture has an exact time, and a shot can be
 * taken again with the same result. Pointer, touch rings, zooms and highlights are left to the composition.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { hashString, newId, type ActionStep, type Anchor, type Capture, type CaptureEvent, type Target } from '@cut/core';
import { performStep, Targets, type Drive } from './actions.ts';
import { wait, type SitePage, type SiteSession, type View } from './browser.ts';
import { ShotError, throwIfAborted } from './errors.ts';
import { ambientKeys } from './observe.ts';
import { keysOf, observe, openReady, read, type Demo, type Reading, type StepResult } from './explore.ts';
import type { Box } from './types.ts';
import type { SiteUnderstanding } from './understand.ts';
import { slug } from './words.ts';

export interface AnchorSpec { id: string; label: string; target: Target }
/** Everything needed to take the same shot again. Stored next to the pictures as shot.json. */
export interface ShotPlan {
  captureId: string; name: string; url: string; view: View; kind: 'demo' | 'tour' | 'page';
  script: ActionStep[]; anchors: AnchorSpec[];
  prelude: SiteUnderstanding['prelude'];
  /** The page's own "now" while filming, in ms since 1970. */
  clockTime: number;
  /** Pictures per second while something moves. */
  fps: number;
  /** Keys of the controls the script uses, so their own look is not read as a result. */
  operated: string[];
  productName: string;
  /** Whether everything the page sent to change something was refused. Missing in shots from the time when local sites could still be changed. */
  readOnly?: boolean;
  /** The demonstration being filmed, so its facts can be read again after a reshoot. */
  demo?: Demo;
}
export interface FilmedStep extends StepResult { t0: number; t1: number; scrollY: number }
export interface Film { capture: Capture; plan: ShotPlan; steps: FilmedStep[]; mode: 'virtual' | 'timed' }

const round = (n: number, d = 1000) => Math.round(n * d) / d;

/** Collects pictures, events and tracked boxes along one clock. */
class Reel implements Drive {
  readonly glide = true;
  readonly frameMs: number;
  t = 0;
  stepId: string | undefined;
  readonly frames: Capture['frames'] = [];
  readonly events: CaptureEvent[] = [];
  readonly anchors: Anchor[];
  private readonly writes: Promise<void>[] = [];
  private readonly sp: SitePage;
  private readonly dir: string;
  private readonly rel: string;
  private readonly timed: boolean;
  private readonly started = performance.now();
  private dirty = true;
  /** Page time one step ago: everything still was where it was last seen. */
  private before = 0;

  constructor(sp: SitePage, projectDir: string, plan: ShotPlan, timed: boolean) {
    this.sp = sp;
    this.frameMs = 1000 / plan.fps;
    this.rel = `captures/${plan.captureId}`;
    this.dir = join(projectDir, this.rel);
    this.timed = timed;
    this.anchors = plan.anchors.map((a) => ({ ...a, track: [], text: [] }));
  }

  touch(): void { this.dirty = true; }
  event(e: Omit<CaptureEvent, 't' | 'stepId'>): void {
    const r = (v: number[]) => v.map((n) => round(n, 100));
    this.events.push({ ...e, t: round(this.t), ...(this.stepId ? { stepId: this.stepId } : {}), ...(e.point ? { point: r(e.point) as [number, number] } : {}), ...(e.rect ? { rect: r(e.rect) as Box } : {}) });
  }

  async pass(ms: number): Promise<boolean> {
    return this.timed ? this.passLive(ms) : this.passStepped(ms);
  }

  private async passStepped(ms: number): Promise<boolean> {
    let any = false;
    for (let left = ms; left > 1e-6; left -= this.frameMs) {
      const step = Math.min(this.frameMs, left);
      const a = await this.sp.advance(step);
      this.before = round(this.t);
      this.t += step / 1000;
      if (a.moved || a.endless || this.dirty) await this.shoot();
      any ||= a.moved;
    }
    return any;
  }
  /** For pages that run on real time (a playing video): pictures as fast as they come, with the time they were taken. */
  private async passLive(ms: number): Promise<boolean> {
    const until = this.t + ms / 1000;
    let any = false;
    do {
      this.before = round(this.t);
      this.t = (performance.now() - this.started) / 1000;
      await this.shoot();
      any ||= (await this.sp.lib('activity')).mutations > 0;
    } while ((performance.now() - this.started) / 1000 < until);
    return any;
  }

  async shoot(): Promise<void> {
    this.dirty = false;
    const png = await this.sp.screenshot();
    const hash = createHash('sha1').update(png).digest('hex').slice(0, 20);
    if (this.frames.at(-1)?.hash !== hash) {
      const file = `${this.rel}/${hash}.png`;
      this.frames.push({ t: round(this.t), file, hash });
      // Named by content: identical pictures share one file, and an older version of the shot keeps its own.
      if (!existsSync(join(this.dir, `${hash}.png`))) {
        const done = writeFile(join(this.dir, `${hash}.png`), png);
        // Reported by finish(); without this a full disk would end the process before the shot can say why.
        done.catch(() => {});
        this.writes.push(done);
      }
    }
    await this.look();
  }

  /** Notes where the tracked elements are. A box that jumps also gets its old place just before, so nothing glides between. */
  async look(): Promise<void> {
    const seen = await this.sp.lib('boxes', this.anchors.map((a) => ({ id: a.id, sel: a.target.selector })));
    const t = round(this.t);
    for (const [i, b] of seen.entries()) {
      const a = this.anchors[i], last = a.track.at(-1);
      const same = last && (last.rect === null ? b.box === null : b.box !== null && last.rect.every((v, n) => Math.abs(v - b.box![n]) < 0.26));
      if (!same) {
        if (last && this.before > last.t && this.before < t) a.track.push({ t: this.before, rect: last.rect });
        if (last && last.t === t) last.rect = b.box; else a.track.push({ t, rect: b.box });
      }
      if (b.box && a.text.at(-1)?.text !== b.text) {
        if (a.text.length && a.id === 'result') this.changed(b.box, b.text, a.label);
        a.text.push({ t, text: b.text });
      }
    }
  }
  /** A counter running up is one change with a start and an end, not thirty. */
  private changed(rect: Box, text: string, label: string): void {
    const near = this.events.filter((e) => e.type === 'change' && this.t - e.t < 0.15 && e.stepId === this.stepId);
    if (near.length && this.events.filter((e) => e.type === 'change' && e.stepId === this.stepId).length > 1) { const e = near.at(-1)!; e.t = round(this.t); e.text = text; e.rect = rect; return; }
    this.event({ type: 'change', rect, text, label });
  }
  async finish(): Promise<void> { await Promise.all(this.writes); }
}

/** With page time stopped, does the picture still change? Then something runs on real time and cannot be stepped. */
async function realTimeReason(sp: SitePage): Promise<string | null> {
  const a = await sp.lib('activity');
  const one = await sp.screenshot({ rough: true });
  await wait(260);
  const two = await sp.screenshot({ rough: true });
  if (one.equals(two)) return a.playing ? 'a video plays on the page' : null;
  return a.playing ? 'a video plays on the page' : 'part of the page moves on real time';
}

export interface FilmOptions {
  projectDir: string; signal?: AbortSignal; onFrame?: (sec: number) => void;
  /** 30 unless given; 60 gives smoother motion for twice the pictures. */
  fps?: number;
  /** Called while the page still stands as the last picture shows it. */
  atEnd?: (sp: SitePage, film: Film) => Promise<void>;
}

/** Films a plan on a page that is already open and untouched. */
async function roll(sp: SitePage, targets: Targets, plan: ShotPlan, o: FilmOptions): Promise<Film> {
  await mkdir(join(o.projectDir, 'captures', plan.captureId), { recursive: true });
  const real = await realTimeReason(sp);
  const issues: string[] = [];
  if (real) {
    issues.push(`Filmed in real time because ${real}: about ten pictures a second instead of every frame.`);
    await sp.goLive();
  }
  const reel = new Reel(sp, o.projectDir, plan, real !== null);
  const steps: FilmedStep[] = [];
  const start = await read(sp);
  await reel.shoot();
  let prev: Reading = start;
  const ambient = new Set<string>();
  for (const st of plan.script) {
    throwIfAborted(o.signal);
    reel.stepId = st.id;
    const t0 = round(reel.t);
    await performStep(sp, targets, st, reel);
    // On a phone nothing hovers once the finger has lifted.
    if (sp.view.mobile && st.type !== 'hold') { await sp.mouse.move(-10, -10); reel.touch(); await reel.pass(reel.frameMs); }
    if (st.type === 'hold' || st.type === 'wait' || st.type === 'scrollTo') {
      if (st === plan.script[0]) { const now = await read(sp); for (const k of ambientKeys(start.s, now.s)) ambient.add(k); prev = now; }
      steps.push({ stepId: st.id, label: st.label, type: st.type, outputs: [], remaining: steps.at(-1)?.remaining ?? [], navigated: null, t0, t1: round(reel.t), scrollY: (await sp.lib('scrollInfo', null)).y });
      continue;
    }
    reel.event({ type: 'settle', label: st.label });
    const { result, now } = await observe(sp, prev, start, st, plan.operated, ambient);
    prev = now;
    steps.push({ ...result, t0, t1: round(reel.t), scrollY: now.s.sy });
    o.onFrame?.(reel.t);
  }
  await reel.look();
  await reel.finish();
  const ids = plan.anchors.map((a) => a.target.selector);
  const print = await sp.lib('fingerprint', ids.length ? ids : ['body']);
  const capture: Capture = {
    id: plan.captureId, name: plan.name, url: plan.url, finalUrl: sp.page.url(), pageTitle: prev.s.title, capturedAt: new Date().toISOString(), viewport: { ...plan.view },
    script: plan.script, frames: reel.frames, durationSec: round(reel.t), events: reel.events, anchors: reel.anchors, layers: [],
    fingerprint: { text: hashString(print.text), dom: hashString(print.dom), style: hashString(print.style), resources: await usedFiles(sp) }, status: 'ok', issues,
  };
  return finishFilm(sp, { capture, plan, steps, mode: real ? 'timed' : 'virtual' }, o);
}

async function finishFilm(sp: SitePage, film: Film, o: FilmOptions): Promise<Film> {
  await o.atEnd?.(sp, film);
  await writeShot(o.projectDir, film);
  return film;
}
export async function writeShot(projectDir: string, film: Film): Promise<void> {
  await writeFile(join(projectDir, 'captures', film.plan.captureId, 'shot.json'), JSON.stringify({ plan: film.plan, steps: film.steps }, null, 1));
}
/** The stored script and observations of a capture, or null when its folder was cleaned out. */
export async function readShot(projectDir: string, captureId: string): Promise<{ plan: ShotPlan; steps: FilmedStep[] } | null> {
  try { return JSON.parse(await readFile(join(projectDir, 'captures', captureId, 'shot.json'), 'utf8')); } catch { return null; }
}

/** The files the page was built from, without query strings, which often hold tokens or timestamps. */
async function usedFiles(sp: SitePage): Promise<Capture['fingerprint']['resources']> {
  const out: Capture['fingerprint']['resources'] = [];
  for (const [url, body] of [...sp.resources].slice(0, 60)) {
    const b = await body, u = new URL(url);
    if (b && /^https?:$/.test(u.protocol)) out.push({ url: u.origin + u.pathname, hash: createHash('sha1').update(b).digest('hex').slice(0, 16) });
  }
  return out.sort((a, b) => a.url.localeCompare(b.url));
}

/** Opens a fresh page and films a stored plan. Used for first takes and for reshoots alike. */
export async function film(session: SiteSession, plan: ShotPlan, o: FilmOptions): Promise<Film> {
  if (plan.kind === 'page') return stillFromPlan(session, plan, o);
  return session.withFreshPage(async () => {
    const { sp, targets } = await openReady(session, plan, plan.view, { url: plan.url, collect: true });
    try { return await roll(sp, targets, { ...plan, readOnly: !session.demo }, o); } finally { await sp.close(); }
  });
}

// ───────────────────────────── from a demonstration to a script ─────────────────────────────

const unionOf = (b: Box[]): Box => { const x = Math.min(...b.map((r) => r[0])), y = Math.min(...b.map((r) => r[1])); return [x, y, Math.max(...b.map((r) => r[0] + r[2])) - x, Math.max(...b.map((r) => r[1] + r[3])) - y]; };

/** Writes the shooting script for a demonstration, framed for the page as it is laid out right now. */
export async function scriptFor(sp: SitePage, demo: Demo, headline: Target | null, o: { brief?: boolean; /** The words of the result are other ones each time, so the shot waits for the page to rest and not for them. */ varies?: boolean } = {}): Promise<{ script: ActionStep[]; anchors: AnchorSpec[] }> {
  const boxes = async (sels: string[]) => (await sp.lib('boxes', sels.map((sel) => ({ id: sel, sel })))).flatMap((b) => (b.box ? [{ sel: b.id, box: b.box }] : []));
  const controls = [...new Set(demo.steps.map((s) => s.target?.selector).filter((s): s is string => Boolean(s)))];
  const region = demo.outcome.region, options = demo.options?.sel ?? '';
  const vh = sp.view.height, at = (await sp.lib('scrollInfo', null)).y;
  const script: ActionStep[] = [{ id: 'start', type: 'hold', value: '900', label: 'Before anything is done' }];

  // Keep the controls, the reacting items and the result on one screen when they fit; drop the least important first.
  let framed = false;
  for (const set of [[...controls, options, region], [...controls, region], [...controls, options], controls]) {
    const b = await boxes(set.filter(Boolean));
    if (!b.length) continue;
    const u = unionOf(b.map((x) => x.box));
    if (u[3] > vh * 0.92) continue;
    framed = set.includes(region) || !region;
    if (u[1] < 0 || u[1] + u[3] > vh - 12) {
      const first = b.reduce((x, y) => (y.box[1] < x.box[1] ? y : x)).sel;
      const top = Math.max(16, Math.round((vh - u[3]) / 2));
      if (at + u[1] - top > 4) script.push({ id: 'frame', type: 'scrollTo', target: { selector: first }, value: `top=${top}`, label: 'Bring it into view' }, { id: 'look', type: 'hold', value: '500', label: 'Before anything is done' });
    }
    break;
  }

  const act = (st: ActionStep, suffix: string, text: string | undefined, rest: number): ActionStep => ({
    ...st, id: st.id + suffix,
    waitFor: { ...(region && text ? { selector: region, ...(o.varies ? {} : { text: text.slice(0, 80) }) } : {}), stableMs: rest, timeoutMs: 6000 },
  });
  const said = (i: number) => demo.results[i]?.outputs.find((x) => x.after && (x.region === region || demo.outcome.live && x.live))?.after;
  demo.steps.forEach((st, i) => {
    const last = i === demo.steps.length - 1;
    const quick = (demo.kind === 'toggles' || demo.kind === 'stepper') && !last;
    const s = act(st, '', last ? demo.outcome.text : said(i), quick ? 260 : 320);
    if (last && region && demo.outcome.text && !o.varies) s.expect = { selector: region, text: demo.outcome.text.slice(0, 120) };
    script.push(s);
    // Different answers need time to be read; a run of taps needs rhythm.
    if (!quick && !last && said(i)) script.push({ id: `read-${i + 1}`, type: 'hold', value: '1100', label: `Read the result of "${st.label}"` });
  });
  if (!framed && region) script.push({ id: 'to-result', type: 'scrollTo', target: { selector: region }, value: 'center', label: 'Bring the result into view' });
  script.push({ id: 'result', type: 'hold', value: '2400', label: 'The result' });

  // Taking the deciding choice back, then making it again, shows why the result is what it is. Only worth it when both are in view.
  if (demo.kind === 'toggles' && demo.contrast && framed && !o.brief) {
    const st = demo.steps.find((x) => x.id === demo.contrast!.stepIds[0]);
    if (st) script.push(act({ ...st, label: `Undo: ${st.label}` }, '-off', undefined, 300), { id: 'contrast', type: 'hold', value: '1300', label: demo.contrast.what }, act({ ...st, label: `${st.label} again` }, '-on', demo.outcome.text, 300), { id: 'result-again', type: 'hold', value: '1800', label: 'The result again' });
  }

  const anchors: AnchorSpec[] = [];
  const add = (id: string, label: string, target: Target) => { let x = id; for (let n = 2; anchors.some((a) => a.id === x); n++) x = `${id}-${n}`; anchors.push({ id: x, label, target }); };
  if (headline) add('headline', 'Headline', headline);
  if (region) add('result', 'Result', { selector: region });
  if (options && options !== region) add('options', demo.options!.label || 'Options', { selector: options });
  for (const st of demo.steps) if (st.target && !anchors.some((a) => a.target.selector === st.target!.selector)) { const called = st.target.text || st.target.name || 'control'; add(`control-${slug(called)}`, called, st.target); }
  demo.outcome.counted?.keys.slice(0, 6).forEach((k, i) => add(i ? `answer-${i + 1}` : 'answer', demo.outcome.counted!.names[i] ?? 'Answer', { selector: k, text: demo.outcome.counted!.names[i] }));
  return { script, anchors };
}

export async function filmDemo(session: SiteSession, site: SiteUnderstanding, demo: Demo, view: View, o: FilmOptions & { name?: string; /** Leaves out the contrasting case. */ brief?: boolean }): Promise<Film> {
  return session.withFreshPage(() => demoFilm(session, site, demo, view, o));
}
async function demoFilm(session: SiteSession, site: SiteUnderstanding, demo: Demo, view: View, o: Parameters<typeof filmDemo>[4]): Promise<Film> {
  const { sp, targets } = await openReady(session, site, view, { collect: true });
  try {
    const s = await sp.snapshot();
    const h = site.copy.find((c) => c.role === 'headline');
    // A demo that remembers what was done to it ("5 tasks", "6 tasks") never gives the same answer twice. The facts are read from the film, so they hold for it.
    const varies = session.demo && demo.varies;
    const { script, anchors } = await scriptFor(sp, demo, h ? { selector: h.selector, text: h.text } : null, { ...o, varies });
    const plan: ShotPlan = {
      captureId: newId('cap'), name: o.name ?? `${demo.title} (${view.mobile ? 'phone' : 'desktop'})`, url: site.url, view, kind: 'demo', script, anchors, prelude: site.prelude,
      clockTime: session.clockTime, fps: o.fps ?? 30, operated: keysOf(s, demo.steps), productName: site.productName, readOnly: !session.demo, demo,
    };
    const f = await roll(sp, targets, plan, o), counted = demo.outcome.counted;
    if (counted && !varies) {
      // Some pages answer only in colour, so there are no words to wait for. Then the count itself has to be right.
      const left = f.steps.find((x) => x.stepId === demo.steps.at(-1)!.id)?.remaining.find((r) => r.key === counted.key)?.left;
      if (left !== counted.left && (left !== undefined || view.width === demo.view.width)) throw new ShotError('claim-changed', `The film shows ${left ?? 'an unknown number'} of ${counted.of} left, but ${counted.left} were expected.`);
    }
    return f;
  } finally { await sp.close(); }
}

// ───────────────────────────── pages without a workflow ─────────────────────────────

/** Whole-page pictures stay well inside what every graphics system accepts as one image. */
export const MAX_PAGE_HEIGHT = 5400;

/** Slides down the page once, so pictures and sections that load on sight are there. */
async function wakePage(sp: SitePage): Promise<void> {
  const i = await sp.lib('scrollInfo', null);
  for (let y = 0; y < Math.min(i.max, MAX_PAGE_HEIGHT); y += i.vh * 0.8) { await sp.lib('scrollToY', y); await sp.advance(120); await sp.networkIdle(1500); }
  await sp.lib('scrollToY', 0);
  await sp.settle({ stableMs: 300, timeoutMs: 2500 });
}

export interface PageSpot { id: string; label: string; selector: string; text: string }

/** The whole page as one sharp picture; the camera moves over it later. Coordinates are page coordinates. */
export async function filmPage(session: SiteSession, site: Pick<SiteUnderstanding, 'prelude' | 'productName'>, url: string, view: View, spots: PageSpot[], o: FilmOptions & { name: string }): Promise<Film> {
  return stillFromPlan(session, {
    captureId: newId('cap'), name: o.name, url, view, kind: 'page', script: [{ id: 'page', type: 'hold', value: '6000', label: 'The whole page' }],
    anchors: spots.map((s) => ({ id: s.id, label: s.label, target: { selector: s.selector, text: s.text } })), prelude: site.prelude, clockTime: session.clockTime, fps: o.fps ?? 30, operated: [], productName: site.productName,
  }, o);
}

const stillFromPlan = (session: SiteSession, plan: ShotPlan, o: FilmOptions): Promise<Film> => session.withFreshPage(() => pageStill(session, { ...plan, readOnly: !session.demo }, o));
async function pageStill(session: SiteSession, plan: ShotPlan, o: FilmOptions): Promise<Film> {
  const { sp } = await openReady(session, plan, plan.view, { url: plan.url, collect: true });
  try {
    await wakePage(sp);
    const s = await sp.snapshot(), height = Math.min(MAX_PAGE_HEIGHT, Math.max(plan.view.height, s.docH));
    const png = await sp.screenshot({ full: { width: plan.view.width, height } });
    const hash = createHash('sha1').update(png).digest('hex').slice(0, 20), rel = `captures/${plan.captureId}`;
    await mkdir(join(o.projectDir, rel), { recursive: true });
    await writeFile(join(o.projectDir, rel, `${hash}.png`), png);
    const seen = await sp.lib('boxes', plan.anchors.map((a) => ({ id: a.id, sel: a.target.selector })));
    const gone = plan.anchors.filter((_, i) => !seen[i].box);
    if (gone.length && plan.anchors.length && gone.length === plan.anchors.length) throw new ShotError('missing-anchor', `None of the parts this picture was about are on ${new URL(plan.url).pathname} any more.`);
    const print = await sp.lib('fingerprint', plan.anchors.length ? plan.anchors.map((a) => a.target.selector) : ['body']);
    const issues = s.docH > MAX_PAGE_HEIGHT ? [`The page is ${s.docH} px tall; the picture holds the first ${MAX_PAGE_HEIGHT} px.`] : [];
    const capture: Capture = {
      id: plan.captureId, name: plan.name, url: plan.url, finalUrl: sp.page.url(), pageTitle: s.title, capturedAt: new Date().toISOString(), viewport: { ...plan.view, height },
      script: plan.script, frames: [{ t: 0, file: `${rel}/${hash}.png`, hash }], durationSec: 6, events: [],
      anchors: plan.anchors.map((a, i) => ({ ...a, track: [{ t: 0, rect: seen[i].box }], text: seen[i].box ? [{ t: 0, text: seen[i].text }] : [] })), layers: [],
      fingerprint: { text: hashString(print.text), dom: hashString(print.dom), style: hashString(print.style), resources: await usedFiles(sp) }, status: 'ok', issues,
    };
    return await finishFilm(sp, { capture, plan, steps: [], mode: 'virtual' }, o);
  } finally { await sp.close(); }
}

/** A calm scroll through a page with a stop at each part worth reading. */
export async function filmTour(session: SiteSession, site: Pick<SiteUnderstanding, 'prelude' | 'productName'>, url: string, view: View, stops: PageSpot[], o: FilmOptions & { name: string }): Promise<Film> {
  const script: ActionStep[] = [{ id: 'start', type: 'hold', value: '1200', label: 'Top of the page' }];
  for (const s of stops) script.push({ id: `to-${s.id}`, type: 'scrollTo', target: { selector: s.selector }, value: 'top=150', label: `Scroll to "${s.label.slice(0, 60)}"` }, { id: `at-${s.id}`, type: 'hold', value: '1500', label: s.label.slice(0, 80) });
  return film(session, {
    captureId: newId('cap'), name: o.name, url, view, kind: 'tour', script, anchors: stops.map((s) => ({ id: s.id, label: s.label, target: { selector: s.selector, text: s.text } })), prelude: site.prelude, clockTime: session.clockTime, fps: o.fps ?? 30, operated: [], productName: site.productName,
  }, o);
}
