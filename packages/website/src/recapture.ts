/**
 * Films stored shots again after a site changed. Names, ids and order stay as they were, so an approved edit keeps
 * working, and every difference that matters is reported in words.
 */
import { newId, type Capture, type Evidence, type Progress, type Project } from '@cut/core';
import { launchBrowser, SiteSession, type StorageState } from './browser.ts';
import { film, readShot, writeShot, type Film, type FilmedStep, type ShotPlan } from './capture.ts';
import { isCrash, ShotError, throwIfAborted } from './errors.ts';
import { demoEvidence } from './evidence.ts';
import { layersFromPage } from './layers.ts';
import { mayReopen, parseSiteUrl, type MayChange } from './policy.ts';
import { allowed, stoppedBy, neededDuring, toBlame, type Stopped } from './report.ts';

export type ShotChange = { captureId: string; status: Capture['status']; detail: string };
export interface RecaptureOptions {
  project: Pick<Project, 'captures' | 'evidence'> & Partial<Pick<Project, 'sites'>>; projectDir: string; captureIds?: string[]; signal?: AbortSignal; onProgress?: Progress; storageState?: StorageState;
  /** What the user marked as demos CUT may change. Every other site is only read. See AnalyzeOptions. */
  mayChange?: MayChange;
}
export interface RecaptureResult {
  captures: Capture[]; changes: ShotChange[];
  /** Facts read again from the new film. Ids match the old ones, so replace them in the project. */
  evidence: Evidence[];
  /** Facts that no longer have anything to stand on. */
  withdrawn: { evidenceId: string; claim: string; captureId: string }[];
  /** Sentences for the user about what CUT refused or let through. */
  notes: string[];
  /** A shot could not be repeated because CUT only reads the site. */
  stopped?: Stopped;
}

const short = (t: string) => (t.length > 140 ? `${t.slice(0, 137)}...` : t);
const endText = (c: Capture, id: string) => c.anchors.find((a) => a.id === id)?.text.at(-1)?.text ?? '';
const isAct = (s: FilmedStep) => !['hold', 'wait', 'scrollTo'].includes(s.type);

/** What differs between two films of one script. Only words and counts can break a claim; looks can only make a shot outdated. */
export function compareShots(was: { capture: Capture; steps: FilmedStep[] }, now: { capture: Capture; steps: FilmedStep[] }, kind: ShotPlan['kind']): { status: Capture['status']; detail: string } {
  const before = was.steps.filter(isAct), after = now.steps.filter(isAct);
  for (const a of was.capture.anchors) {
    const n = now.capture.anchors.find((x) => x.id === a.id);
    if (a.track.some((k) => k.rect) && !n?.track.some((k) => k.rect)) return { status: 'missing-anchor', detail: `"${a.label}" is no longer on the page.` };
  }
  const result = kind === 'demo' ? was.capture.anchors.filter((a) => a.id === 'result' || a.id.startsWith('answer')) : was.capture.anchors;
  for (const a of result) {
    const x = endText(was.capture, a.id), y = endText(now.capture, a.id);
    if (x !== y) return { status: 'claim-changed', detail: kind === 'demo' ? `The result used to say "${short(x)}". It now says "${short(y)}".` : `The page used to say "${short(x)}". It now says "${short(y)}".` };
  }
  for (const [i, b] of before.entries()) {
    const a = after[i], n = (s?: FilmedStep) => JSON.stringify(s?.remaining.map((r) => [r.left, r.total]) ?? []);
    if (a && n(a) !== n(b)) {
      const x = b.remaining[0], y = a.remaining[0];
      return { status: 'claim-changed', detail: x && y ? `After "${b.label}" there used to be ${x.left} of ${x.total} left. Now there ${y.left === 1 ? 'is' : 'are'} ${y.left} of ${y.total}.` : `"${b.label}" no longer has the same effect.` };
    }
    const said = (c: Capture, s: FilmedStep) => c.anchors.find((k) => k.id === 'result')?.text.filter((k) => k.t <= s.t1 + 0.001).at(-1)?.text ?? '';
    if (a && said(was.capture, b) !== said(now.capture, a)) return { status: 'claim-changed', detail: `After "${b.label}" the page used to say "${short(said(was.capture, b))}". It now says "${short(said(now.capture, a))}".` };
  }
  for (const a of was.capture.anchors) {
    const x = endText(was.capture, a.id), y = endText(now.capture, a.id);
    if (x !== y) return { status: 'stale', detail: `The ${a.label.toLowerCase()} changed from "${short(x)}" to "${short(y)}". The result is the same, and the shot was filmed again.` };
  }
  const f = was.capture.fingerprint, g = now.capture.fingerprint;
  const same = was.capture.frames.length === now.capture.frames.length && was.capture.frames.every((x, i) => x.hash === now.capture.frames[i].hash);
  if (same) return { status: 'ok', detail: 'Nothing changed.' };
  const what = f.dom !== g.dom ? 'the layout of the filmed parts' : f.style !== g.style ? 'the look of the filmed parts' : 'something else in the picture';
  return { status: 'stale', detail: `The site changed ${what}. The result is the same, and the shot was filmed again.` };
}

/** Matches new facts to old ones by what they are for, so links from scripts and clips survive. */
export function carryEvidence(old: Evidence[], fresh: Evidence[]): { evidence: Evidence[]; withdrawn: Evidence[] } {
  const free = [...old], evidence: Evidence[] = [];
  const sign = (e: Evidence) => `${e.kind}|${e.roles.filter((r) => r !== 'hook').join()}`;
  for (const n of fresh) {
    const i = free.findIndex((e) => sign(e) === sign(n));
    evidence.push(i < 0 ? { ...n, id: newId('ev') } : { ...n, id: free.splice(i, 1)[0].id });
  }
  return { evidence, withdrawn: free };
}

/** A project may have lost its cache folder; the capture itself still holds enough to film again. */
function planFrom(c: Capture): ShotPlan {
  const page = c.script.length === 1 && c.script[0].type === 'hold';
  return {
    captureId: c.id, name: c.name, url: c.url, view: page ? { ...c.viewport, height: c.viewport.mobile ? 874 : 800 } : c.viewport, kind: page ? 'page' : c.script.some((s) => isAct({ type: s.type } as FilmedStep)) ? 'demo' : 'tour',
    script: c.script, anchors: c.anchors.map(({ id, label, target }) => ({ id, label, target })), prelude: [], clockTime: new Date(c.capturedAt).setHours(10, 0, 0, 0), fps: 30, operated: [], productName: '',
  };
}

const relaxed = (p: ShotPlan): ShotPlan => ({ ...p, script: p.script.map(({ expect: _drop, ...s }) => ({ ...s, ...(s.waitFor ? { waitFor: { stableMs: s.waitFor.stableMs, timeoutMs: 2500 } } : {}) })) });

/** The changed page becomes what the next check compares with. */
async function rebase(projectDir: string, plan: ShotPlan, now: Film): Promise<void> {
  const result = now.capture.anchors.find((a) => a.id === 'result')?.text ?? [];
  const script = plan.script.map((s) => {
    const done = now.steps.find((x) => x.stepId === s.id), said = done && result.filter((x) => x.t <= done.t1 + 0.001).at(-1)?.text;
    return { ...s, ...(s.waitFor?.text ? { waitFor: { ...s.waitFor, text: (said ?? '').slice(0, 80) || undefined } } : {}), ...(s.expect?.text ? { expect: { ...s.expect, text: (said ?? '').slice(0, 120) || undefined } } : {}) };
  });
  now.capture.script = script;
  now.plan = { ...plan, readOnly: now.plan.readOnly, script };
  await writeShot(projectDir, now);
}

export async function recapture(o: RecaptureOptions): Promise<RecaptureResult> {
  const out: RecaptureResult = { captures: [], changes: [], evidence: [], withdrawn: [], notes: [] };
  const wanted = o.captureIds ?? Object.keys(o.project.captures);
  const list = wanted.map((id) => { const c = o.project.captures[id]; if (!c) throw new Error(`There is no capture "${id}" in this project.`); return c; });
  if (!list.length) return out;
  const browser = await launchBrowser();
  const stop = () => { browser.close().catch(() => {}); };
  o.signal?.addEventListener('abort', stop, { once: true });
  try {
    const checked = new Set<string>(), through = new Map<string, { site: URL; written: number; sent: number }>();
    for (const [i, old] of list.entries()) {
      throwIfAborted(o.signal);
      o.onProgress?.({ stage: 'recapture', label: 'Filming again', progress: i / list.length, detail: old.name });
      const stored = await readShot(o.projectDir, old.id), plan = stored?.plan ?? planFrom(old), steps = stored?.steps ?? [];
      const from = o.project.sites?.map((s) => new URL(s.url)).filter((s) => s.origin === new URL(plan.url).origin) ?? [], again = new URL(plan.url);
      if (from.length && !from.some((s) => s.pathname + s.search === again.pathname + again.search) && !from.some((s) => mayReopen(again, s))) {
        const detail = `CUT did not open ${again.pathname} again, because its address says that opening it does something. The earlier shot was kept.`;
        out.captures.push({ ...old, status: 'failed', issues: [...old.issues, detail] }); out.changes.push({ captureId: old.id, status: 'failed', detail });
        continue;
      }
      const session = await SiteSession.open({ url: parseSiteUrl(plan.url), mayChange: o.mayChange, storageState: o.storageState, signal: o.signal, clockTime: plan.clockTime, browser });
      const facts = Object.values(o.project.evidence).filter((e) => e.source.captureId === old.id);
      const report = (status: Capture['status'], detail: string, c: Capture) => { out.captures.push({ ...c, status, issues: status === 'ok' ? c.issues : [...c.issues.filter((x) => x.startsWith('Filmed in real time') || x.startsWith('The page is ')), detail] }); out.changes.push({ captureId: old.id, status, detail }); };
      /**
       * This shot was made when the site could still be changed, and now something it does was refused. Then a different result says
       * nothing about the site, so the shot and its facts stay as they are.
       */
      const held = (): Stopped | null => {
        const acts = new Set(plan.script.filter((s) => isAct({ type: s.type } as FilmedStep)).map((s) => s.label || s.type));
        return session.local && plan.readOnly !== true ? stoppedBy(toBlame(neededDuring(session.blocked).filter((b) => acts.has(b.during)), neededDuring(session.blocked, true)), session) : null;
      };
      const keep = (why: Stopped) => { out.stopped ??= why; report('failed', `${why.sentence} The earlier shot was kept.`, old); };
      const layers = old.layers.length ? { atEnd: async (sp: Parameters<typeof layersFromPage>[0], f: Film) => { f.capture.layers = await layersFromPage(sp, { projectDir: o.projectDir, captureId: old.id, at: plan.kind === 'page' ? 0 : f.capture.durationSec, named: f.capture.anchors.filter((a) => !a.id.startsWith('control-')).map((a) => ({ sel: a.target.selector, label: a.label })) }); } } : {};
      const refresh = (f: Film) => {
        if (plan.demo) {
          const r = carryEvidence(facts, demoEvidence(plan.demo, f, plan));
          out.evidence.push(...r.evidence);
          out.withdrawn.push(...r.withdrawn.map((e) => ({ evidenceId: e.id, claim: e.claim, captureId: old.id })));
          return;
        }
        for (const e of facts) {
          const a = f.capture.anchors.find((x) => x.target.selector === e.source.selector), text = a?.text.at(-1)?.text;
          if (!e.source.quote || !e.source.selector || text === e.source.quote) out.evidence.push(e);
          else if (text && e.claim.includes(e.source.quote)) out.evidence.push({ ...e, claim: e.claim.replace(e.source.quote, text), source: { ...e.source, quote: text, ...(a!.track[0]?.rect ? { rect: a!.track[0].rect! } : {}) } });
          else if (a) out.withdrawn.push({ evidenceId: e.id, claim: e.claim, captureId: old.id });
          else out.evidence.push(e);
        }
      };
      try {
        if (!checked.has(session.site.host)) { await session.checkRobots(); checked.add(session.site.host); }
        const next = await film(session, plan, { projectDir: o.projectDir, signal: o.signal, ...layers });
        const c = compareShots({ capture: old, steps }, next, plan.kind), stopped = c.status === 'ok' || c.status === 'stale' ? null : held();
        if (stopped) { await writeShot(o.projectDir, { ...next, plan, steps }); keep(stopped); }
        else if (c.status === 'ok') report('ok', c.detail, { ...old, status: 'ok', issues: next.capture.issues });
        else if (c.status === 'stale') {
          // The verdict describes the old footage. The new footage is current, so it is not marked.
          out.captures.push({ ...next.capture, status: 'ok' });
          out.changes.push({ captureId: old.id, ...c });
          refresh(next);
        } else { report(c.status, c.detail, next.capture); refresh(next); }
      } catch (e) {
        throwIfAborted(o.signal);
        if (session.breach) throw session.breach;
        if (!(e instanceof ShotError)) { if (!isCrash(e)) throw e; report('failed', 'The browser page crashed while this was filmed. The earlier shot was kept.', old); continue; }
        const stopped = isCrash(e) ? null : held();
        if (stopped) { keep(stopped); continue; }
        // Another answer from a server that was only asked: asking once more could change it once more.
        const asks = !session.demo && session.asked.size ? [...session.asked][0] : null;
        if (e.kind === 'claim-changed' && !asks) {
          // Film what the page does now, so the difference can be seen and not only read.
          try {
            const next = await film(session, relaxed(plan), { projectDir: o.projectDir, signal: o.signal, ...layers });
            await rebase(o.projectDir, plan, next);
            const c = compareShots({ capture: old, steps }, next, plan.kind);
            report('claim-changed', c.status === 'claim-changed' ? c.detail : e.message, next.capture);
            refresh(next);
            continue;
          } catch (again) { if (!(again instanceof ShotError)) throw again; }
        }
        report(e.kind, `${e.message}${e.kind === 'claim-changed' && asks ? ` CUT did not try it a second time, because it asks ${session.site.host} for ${asks}, and that may change something there.` : ''} The earlier shot was kept.`, old);
        // A page that crashed, or a control CUT may not press, disproves nothing. Only a page seen without the fact does.
        if (e.kind !== 'failed') for (const f of facts) out.withdrawn.push({ evidenceId: f.id, claim: f.claim, captureId: old.id });
      } finally {
        await session.close();
        const sum = through.get(session.site.origin) ?? { site: session.site, written: 0, sent: 0 };
        through.set(session.site.origin, { ...sum, written: sum.written + session.written, sent: sum.sent + session.sent });
        if (session.breach) throw session.breach;
      }
    }
    for (const x of through.values()) { const n = allowed(x); if (n) out.notes.push(n); }
    if (out.stopped) out.notes.push(out.stopped.sentence);
    o.onProgress?.({ stage: 'recapture', progress: 1, detail: `${out.changes.filter((c) => c.status !== 'ok').length} of ${list.length} shots changed` });
    return out;
  } finally {
    o.signal?.removeEventListener('abort', stop);
    await browser.close().catch(() => {});
  }
}
