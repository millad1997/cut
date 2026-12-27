/**
 * Finds out what a page does by using it. Nothing here knows any particular site: strategies come from the kinds of
 * controls on the page, every action is followed by a comparison of the whole page, and only what visibly changed counts.
 */
import type { ActionStep, Target } from '@cut/core';
import { performStep, Targets, type Drive } from './actions.ts';
import { DESKTOP, PHONE, type Blocked, type SitePage, type SiteSession, type View } from './browser.ts';
import { isCrash, ShotError, throwIfAborted } from './errors.ts';
import { ambientKeys, answering, cornerLabel, judgeOutcome, normaliseGroups, outputChanges, remainingIn, type Outcome, type OutputChange, type Remaining } from './observe.ts';
import { COMPUTES, harmlessKey, keyDoes, keyName, neverTouch } from './policy.ts';
import { saysItFailed, neededDuring, toBlame } from './report.ts';
import type { Snapshot } from './types.ts';
import { steadyWords, wordsGone, type SiteControl, type SiteUnderstanding } from './understand.ts';
import { dateFor, numbersFor, slidesFor, wantsNumber, wordsFor } from './values.ts';
import { listWords, nounFor, slug, type Noun } from './words.ts';

export type DemoKind = 'toggles' | 'choices' | 'input' | 'select' | 'slider' | 'stepper' | 'button' | 'disclosure' | 'keyboard' | 'hover';

/** How each kind of demonstration weighs before looking at its result: a computed answer beats a panel that opens. */
const WEIGHT: Record<DemoKind, number> = { toggles: 0.5, input: 0.48, slider: 0.44, select: 0.42, stepper: 0.36, choices: 0.36, button: 0.38, keyboard: 0.3, hover: 0.2, disclosure: 0.16 };

export interface Plan {
  id: string; kind: DemoKind; title: string; view: View; steps: ActionStep[];
  /** Tried only when the steps alone changed nothing: the button next to the fields, or Enter. */
  fallback?: ActionStep[];
  /** Skipped when this other plan already gave a result. */
  unless?: string;
  /** The set of alike controls this operates. */
  inputs?: { label: string; names: string[]; hints: string[]; used: number };
  /** These are buttons beside the entries of a list, one for each. */
  records?: true;
}
export interface StepResult {
  stepId: string; label: string; type: ActionStep['type']; value?: string;
  /** What changed since the step before, most result-like first. */
  outputs: OutputChange[];
  remaining: Remaining[];
  navigated: string | null;
}
export interface Contrast {
  stepIds: string[];
  /** The action that makes the difference, e.g. switching one person off. */
  what: string; name: string;
  outcome: Outcome;
}
export interface Demo {
  id: string; kind: DemoKind; title: string; view: View; steps: ActionStep[];
  inputs?: { label: string; noun: Noun | null; count: number; names: string[]; used: number };
  options?: { label: string; noun: Noun | null; count: number; key: string; sel: string; names: string[] };
  /** Result words and counts after each step, against the untouched page. */
  results: StepResult[];
  outcome: Outcome;
  /** For toggles: how many are left when each single one is taken away again. */
  without: { name: string; left: number; names: string[] }[];
  contrast: Contrast | null;
  repeatable: boolean; varies: boolean;
  score: number; why: string[];
}
export interface Exploration { demos: Demo[]; tried: { title: string; result: string }[]; skipped: { name: string; reason: string }[]; ambient: string[]; /** Refused requests that explain why an idea led to nothing. */ held?: Blocked[]; /** Controls that did nothing for no known reason, although something was refused meanwhile. */ idle?: string[] }

const quick = (sp: SitePage): Drive => ({ pass: async (ms) => (await sp.advance(ms)).moved, event: () => {}, touch: () => {}, glide: false, frameMs: 1000 / 30 });
const REST = { stableMs: 700, timeoutMs: 2600 };

// ───────────────────────────── planning ─────────────────────────────

const pattern = (k: string) => k.replace(/:nth-of-type\(\d+\)/g, '');
/** Menus that hold actions ("Delete", "Archive") are menus of buttons. */
const choosable = (c: SiteControl) => c.control.options.filter((o) => o.value !== c.control.value && o.label && !neverTouch(o.label, 'choice'));
const isOn = (c: SiteControl) => Boolean(c.control.checked ?? c.control.pressed ?? c.control.selected);

export function makePlans(site: SiteUnderstanding, s: Snapshot, today: number, view: View = site.phoneReady ? PHONE : DESKTOP, demo = false): Plan[] {
  const usable = site.controls.filter((c) => c.allowed);
  const plans: Plan[] = [], taken = new Set<SiteControl>();
  const ids = new Set<string>();
  const step = (type: ActionStep['type'], target: Target | undefined, label: string, value?: string): ActionStep => {
    let id = `${type}-${slug(target?.name || value || label)}`;
    for (let n = 2; ids.has(id); n++) id = `${type}-${slug(target?.name || value || label)}-${n}`;
    ids.add(id);
    return { id, type, label, ...(target ? { target } : {}), ...(value !== undefined ? { value } : {}), waitFor: { ...REST } };
  };
  const add = (p: Omit<Plan, 'id' | 'view'> & { view?: View }) => { ids.clear(); const id = `${p.kind}-${slug(p.title)}`, n = plans.filter((x) => x.id === id || x.id.startsWith(`${id}--`)).length; plans.push({ view, ...p, id: n ? `${id}--${n + 1}` : id }); };
  const tap = (c: SiteControl) => step('tap', c.target, `Tap ${c.target.name}`);

  // Alike controls sitting together: checkboxes, pressed-state buttons, chips, tabs.
  const groups = new Map<string, SiteControl[]>();
  for (const c of usable) {
    if (!['toggle', 'choice', 'tab', 'button'].includes(c.kind)) continue;
    if (c.kind === 'button' && COMPUTES.test(c.target.name ?? '')) continue;
    const key = [c.kind, pattern(c.control.k), c.control.type === 'radio' || c.control.type === 'checkbox' ? c.control.inputName : ''].join('|');
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  for (const list of groups.values()) {
    if (list.length < (list[0].kind === 'button' ? 3 : 2)) continue;
    list.forEach((c) => taken.add(c));
    const single = list[0].kind === 'tab' || list[0].kind === 'choice';
    const off = list.filter((c) => !isOn(c));
    const use = (off.length ? off : list).slice(0, single ? 4 : list.length <= 10 ? 10 : 4);
    const label = list.map((c) => c.control.label).find(Boolean) ?? '';
    add({ kind: single ? 'choices' : 'toggles', title: label || listWords(use.map((c) => c.target.name ?? ''), 3), steps: use.map(tap), inputs: { label, names: list.map((c) => c.target.name ?? ''), hints: list[0].control.cls.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2), used: use.length }, ...(list.some((c) => c.kind === 'button' && c.control.perRecord) ? { records: true as const } : {}) });
  }

  // Fields that belong together, then the button beside them if they do nothing by themselves.
  const heading = site.headline, scopes = new Map<string, SiteControl[]>();
  for (const c of usable) if (['text', 'number', 'date', 'select', 'range'].includes(c.kind)) scopes.set(c.control.scope, [...(scopes.get(c.control.scope) ?? []), c]);
  // Two fields called "Price" need their box's name to be told apart, in labels and in claims.
  const known = (c: SiteControl): Target => (c.control.label && usable.some((x) => x !== c && x.target.name === c.target.name && x.control.label !== c.control.label) ? { ...c.target, text: `${c.target.name} (${c.control.label})` } : c.target);
  const isTyped = (c: SiteControl) => c.kind === 'text' || c.kind === 'number' || c.kind === 'date';
  const fill = (fields: SiteControl[], inScope: (c: SiteControl) => boolean, unless?: string): string | null => {
    const typed = fields.filter(isTyped).slice(0, 6), first: ActionStep[] = [];
    let second: ActionStep | null = null;
    for (const c of typed) {
      const values: string[] = c.kind === 'number' || c.kind === 'text' && wantsNumber(c.control) ? numbersFor(c.control) : c.kind === 'date' ? [dateFor(c.control, today)] : wordsFor(c.control, s, { description: site.description, heading });
      if (!values.length) continue;
      const target = known(c), called = target.text ?? target.name;
      first.push(step('type', target, `Type ${values[0]} into ${called}`, values[0]));
      if (values[1] && !second) second = step('type', target, `Type ${values[1]} into ${called}`, values[1]);
    }
    if (!first.length) return null;
    // On a demo it would really be said. The words are typed, and stay there.
    const says = demo && typed.some((c) => neverTouch(`${c.target.name} ${c.control.placeholder}`) !== null);
    const button = says ? undefined : usable.find((c) => c.kind === 'button' && !taken.has(c) && inScope(c) && COMPUTES.test(c.target.name ?? '') && !/\b(reset|clear|start over)\b/i.test(c.target.name ?? ''));
    const menu = fields.find((c) => c.kind === 'select');
    const choices = menu ? choosable(menu).slice(0, 2).map((o) => step('select', menu.target, `Choose ${o.label} in ${menu.target.name}`, o.value)) : [];
    const enter = says || typed.some((c) => c.control.form) ? [] : [step('press', first.at(-1)!.target, 'Press Enter', 'Enter')];
    const names = [...new Set(typed.map((c) => c.target.name ?? ''))].filter(Boolean);
    add({ kind: 'input', title: listWords(names, 3) || 'Input', steps: [...first, ...(choices.length ? choices : second ? [second] : [])], fallback: button ? [tap(button)] : enter, unless });
    return plans.at(-1)!.id;
  };
  // Some answers need every field: two prices to compare sit in two boxes but make one question.
  const everything = [...scopes.values()].flat(), typedAll = everything.filter(isTyped);
  const together = [...scopes.values()].filter((f) => f.some(isTyped)).length > 1 && typedAll.length <= 6 ? fill(everything, () => true) : null;
  for (const [scope, fields] of scopes) {
    const filled = fill(fields, (c) => c.control.scope === scope, together ?? undefined);
    for (const c of fields.filter((x) => x.kind === 'range').slice(0, 3)) add({ kind: 'slider', title: c.target.name ?? 'Slider', steps: slidesFor(c.control).map((v) => step('slide', c.target, `Move ${c.target.name} to ${v}`, v)) });
    if (!filled) for (const c of fields.filter((x) => x.kind === 'select').slice(0, 3)) {
      const steps = choosable(c).slice(0, 3).map((o) => step('select', c.target, `Choose ${o.label} in ${c.target.name}`, o.value));
      if (steps.length) add({ kind: 'select', title: c.target.name ?? 'Menu', steps });
    }
  }

  const free = usable.filter((c) => !taken.has(c));
  for (const c of free.filter((x) => x.kind === 'button' && /^\s*[+→▶]\s*$|\b(add|plus|increase|next|more)\b/i.test(x.target.name ?? '') && !(x.control.type === 'submit' && x.control.form)).slice(0, 2)) { taken.add(c); add({ kind: 'stepper', title: c.target.name ?? '+', steps: [tap(c), tap(c), tap(c)].map((x, i) => ({ ...x, id: `${x.id.replace(/-\d$/, '')}-${i + 1}` })) }); }
  for (const c of free.filter((x) => x.control.expanded !== null && x.control.expanded === false).slice(0, 2)) { taken.add(c); add({ kind: 'disclosure', title: c.target.name ?? 'Details', steps: [tap(c)] }); }
  for (const c of free.filter((x) => !taken.has(x) && x.kind === 'button' && COMPUTES.test(x.target.name ?? '')).slice(0, 4)) add({ kind: 'button', title: c.target.name ?? 'Button', steps: [tap(c)] });
  for (const k of site.page.keys.map((x) => ({ ...x, key: keyName(x.key) })).filter((x) => x.key && harmlessKey(x.key) && !keyDoes(x.key, site.page.keys)).slice(0, 3)) add({ kind: 'keyboard', title: k.hint || k.key, view: DESKTOP, steps: [step('press', undefined, `Press ${k.key}`, k.key)] });
  for (const h of site.page.hover.slice(0, 4)) add({ kind: 'hover', title: h.name || 'Hover', view: DESKTOP, steps: [step('hover', { selector: h.sel, text: h.name }, `Point at ${h.name || 'the element'}`)] });
  return plans.sort((a, b) => WEIGHT[b.kind] - WEIGHT[a.kind]).slice(0, 14);
}

// ───────────────────────────── trying ─────────────────────────────

export interface Reading { s: Snapshot; canvases: Map<string, string> }
export async function read(sp: SitePage): Promise<Reading> {
  const s = await sp.snapshot(), canvases = new Map<string, string>();
  for (const c of s.canvases.slice(0, 3)) canvases.set(c.sel, (await sp.screenshot({ clip: c.r, rough: true })).toString('base64').slice(-4000));
  return { s, canvases };
}

/** Everything seen while running one plan on one fresh page. */
interface Trial { start: Reading; results: StepResult[]; steps: ActionStep[]; end: Reading; sp: SitePage; targets: Targets; ambient: Set<string>; operated: string[] }

export async function openReady(session: SiteSession, site: Pick<SiteUnderstanding, 'prelude'>, view: View, o: { seed?: number; url?: string; collect?: boolean } = {}): Promise<{ sp: SitePage; targets: Targets }> {
  const sp = await session.page(view, { seed: o.seed });
  sp.collect = o.collect === true;
  await sp.open(o.url);
  const targets = new Targets(sp);
  await clearView(sp, targets, site.prelude);
  return { sp, targets };
}
/** Closes what stands in front of the page, the same way every time a page is opened. */
export async function clearView(sp: SitePage, targets: Targets, prelude: SiteUnderstanding['prelude']): Promise<void> {
  for (const p of prelude) if (await targets.tryResolve(p.target)) await performStep(sp, targets, { id: 'prelude', type: 'tap', target: p.target, label: p.label, waitFor: { stableMs: 300, timeoutMs: 1500 } }, quick(sp), { notice: true });
  if (prelude.length) { await sp.mouse.move(-10, -10); await sp.settle({ stableMs: 200, timeoutMs: 1500 }); }
}

/** Groups that react, leaving out the ones made of the controls themselves. */
export function remainingAll(start: Snapshot, now: Snapshot, operated: string[]): Remaining[] {
  const before = new Map(normaliseGroups(start).map((g) => [g.key, g]));
  return normaliseGroups(now).flatMap((g) => {
    const b = before.get(g.key);
    if (!b || b.items.some((i) => operated.some((k) => k === i.k || k.startsWith(`${i.k} > `) || i.k.startsWith(`${k} > `)))) return [];
    const r = remainingIn(b, g);
    return r ? [r] : [];
  });
}

/** Compares the page with how it was before a step and with how it was at the start. */
export async function observe(sp: SitePage, prev: Reading, start: Reading, st: ActionStep, operated: string[], ambient: Set<string>): Promise<{ result: StepResult; now: Reading }> {
  const now = await read(sp);
  const outputs = outputChanges(prev.s, now.s, { operated, ambient });
  for (const [sel, h] of now.canvases) if (prev.canvases.has(sel) && prev.canvases.get(sel) !== h) outputs.push({ region: sel, before: '', after: '', live: false, fontSize: 0, rect: now.s.canvases.find((c) => c.sel === sel)!.r, score: 1.5 });
  // The words a shot will later wait for are read the same way the shot reads them.
  for (const o of outputs.slice(0, 3)) if (o.after) o.after = (await sp.lib('matches', o.region)).text.slice(0, 400) || o.after;
  const moved = new URL(now.s.url).pathname !== new URL(prev.s.url).pathname;
  return { now, result: { stepId: st.id, label: st.label, type: st.type, ...(st.value !== undefined ? { value: st.value } : {}), outputs, remaining: remainingAll(start.s, now.s, operated), navigated: moved ? now.s.url : null } };
}

/** Structural keys of the controls a script uses. What a pointer reveals sits inside the thing it points at, so that one is not left out. */
export function keysOf(s: Snapshot, steps: ActionStep[]): string[] {
  const key = (t: Target) => (s.controls.find((c) => c.sels.includes(t.selector)) ?? s.controls.filter((c) => c.role === t.role && c.name === t.name)[t.nth ?? 0])?.k ?? t.selector;
  return [...new Set(steps.flatMap((x) => (x.target && x.type !== 'hover' ? [key(x.target)] : [])))];
}

/** A press that looks like reading and yet gives another answer each time. CUT may be changing something with it, so it stops. */
class Restless extends ShotError {
  constructor(message: string) { super('failed', message); this.name = 'Restless'; }
}
const sameAct = (a: ActionStep | undefined, b: ActionStep): boolean => a !== undefined && a.type === b.type && a.value === b.value && a.target?.selector === b.target?.selector;

async function tryPlan(session: SiteSession, site: SiteUnderstanding, plan: Plan, seed: number, tell: { opened(start: Reading): void; /** Paths the page read from its server because of what CUT did. */ ended(asked: string[]): void }): Promise<Trial> {
  const { sp, targets } = await openReady(session, site, plan.view, { seed });
  try {
    const start = await read(sp);
    tell.opened(start);
    // Whatever moves while nobody touches the page is not a result.
    await sp.advance(1000);
    const ambient = ambientKeys(start.s, (await read(sp)).s);
    const operated = keysOf(start.s, plan.steps.concat(plan.fallback ?? []));
    const results: StepResult[] = [], steps: ActionStep[] = [];
    let now = start;
    const run = async (list: ActionStep[]) => {
      for (const st of list) {
        await performStep(sp, targets, st, quick(sp));
        // Left over the control, the mouse would add a hover style to the comparison.
        if (st.type !== 'hover') { await sp.mouse.move(-10, -10); await sp.lib('tick', 1000); }
        const o = await observe(sp, now, start, st, operated, ambient);
        now = o.now; results.push(o.result); steps.push(st);
        if (!session.demo && o.result.outputs.length && sameAct(steps.at(-2), st)) {
          const { differed } = await sp.askedServer();
          if (differed) throw new Restless(restlessNote(st, session, differed));
        }
        if (o.result.navigated) break;
        // If the server hears of it, one entry has to be enough: it may have become another one by that.
        if (plan.records && !session.demo && (await sp.askedServer()).paths.length) break;
      }
    };
    await run(plan.steps);
    if (plan.fallback?.length && !results.some((r) => r.outputs.length || r.remaining.length)) await run(plan.fallback);
    tell.ended((await sp.askedServer()).paths);
    return { start, results, steps, end: now, sp, targets, ambient, operated };
  } catch (e) { tell.ended((await sp.askedServer()).paths); await sp.close(); throw e; }
}

// ───────────────────────────── judging ─────────────────────────────

const quoteTexts = (s: Snapshot) => s.texts.filter((t) => !t.ofControl).map((t) => t.t);

function nounsFor(plan: Plan, start: Snapshot, optionKey: string | undefined): { input: Noun | null; option: Noun | null; optionLabel: string; optionNames: string[]; optionCount: number; optionSel: string } {
  const texts = quoteTexts(start), groups = normaliseGroups(start);
  const g = optionKey ? groups.find((x) => x.key === optionKey) : undefined;
  const names = g ? (g.kind === 'matrix' ? g.colLabels : g.items.map((i) => i.name)) : [];
  const count = g ? (g.kind === 'matrix' ? g.cols : g.items.length) : 0;
  let input: Noun | null = null;
  if (plan.inputs) {
    // In a table the corner cell usually names the rows, which hold the controls.
    const table = groups.find((x) => x.kind === 'matrix' && x.rows === plan.inputs!.names.length);
    const corner = table ? cornerLabel(start, table) : '';
    input = nounFor({ count: plan.inputs.names.length, label: corner || (table && plan.inputs.label === table.label ? '' : plan.inputs.label), hints: plan.inputs.hints, names: plan.inputs.names, texts });
  }
  const option = g ? nounFor({ count, label: g.kind === 'matrix' || groups.some((x) => x.kind === 'matrix' && x.label === g.label) ? '' : g.label, hints: g.hints, names, texts, avoid: input ? [input.many] : [] }) : null;
  return { input, option, optionLabel: g?.label ?? '', optionNames: names, optionCount: count, optionSel: g?.sel ?? '' };
}

function judge(plan: Plan, t: Trial): { outcome: Outcome; nouns: ReturnType<typeof nounsFor> } {
  const total = outputChanges(t.start.s, t.end.s, { operated: t.operated, ambient: t.ambient });
  const last = t.results.at(-1);
  // Prefer the block that answered the last action; otherwise what differs from the untouched page.
  const outputs = [...total].sort((a, b) => b.score - a.score || Number(last?.outputs.some((o) => o.region === b.region)) - Number(last?.outputs.some((o) => o.region === a.region)));
  const remaining = answering(last?.remaining ?? [], (key) => t.results.map((r) => r.remaining.find((x) => x.key === key)?.left ?? null), plan.kind === 'toggles' && !isSingleChoice(t.results));
  const outcome = judgeOutcome(outputs, remaining, (key) => nounsFor(plan, t.start.s, key).option);
  if (outcome.type === 'nothing' && t.results.some((r) => r.outputs.length)) {
    const o = t.results.flatMap((r) => r.outputs)[0];
    return { outcome: { ...outcome, type: 'changed', region: o.region, before: o.before, text: o.after }, nouns: nounsFor(plan, t.start.s, undefined) };
  }
  return { outcome, nouns: nounsFor(plan, t.start.s, outcome.counted?.key) };
}

function rate(plan: Plan, t: Trial, o: Outcome): { score: number; why: string[] } {
  const why: string[] = [];
  let s = WEIGHT[plan.kind];
  const add = (n: number, reason: string) => { s += n; if (n > 0) why.push(reason); };
  if (o.counted) add(o.counted.how === 'filtered' ? 0.1 : 0.2, `${o.counted.left} of ${o.counted.of} left after ${t.steps.length} steps`);
  if (o.type === 'one') add(0.12, 'exactly one is left');
  if (o.type === 'none' && o.counted) add(0.04, 'nothing is left');
  if (o.live) add(0.08, 'the page announces the result');
  if (o.type === 'value') add(0.1, 'a number answers the input');
  if (o.text && o.text.length <= 80) add(0.05, 'the result is short enough to read');
  const moving = t.results.filter((r) => r.outputs.length || r.remaining.length).length;
  s += 0.08 * (moving / Math.max(1, t.results.length));
  if (moving === t.results.length) why.push('every step changes something');
  if (t.steps.length > 8) s -= 0.03 * (t.steps.length - 8);
  if (o.region) {
    // Cause and effect read best when both fit one phone screen.
    const boxes = [...t.end.s.controls.filter((c) => t.operated.includes(c.k)).map((c) => c.r), ...t.end.s.texts.filter((x) => x.k === o.region || x.k.startsWith(`${o.region} > `) || x.live === o.region).map((x) => x.r)];
    if (boxes.length) { const top = Math.min(...boxes.map((b) => b[1])), bottom = Math.max(...boxes.map((b) => b[1] + b[3])); if (bottom - top < plan.view.height * 0.9) add(0.06, 'the control and the result fit one screen'); }
  }
  if (t.results.some((r) => r.navigated)) s -= 0.3;
  if (!o.consistent) s -= 0.15;
  return { score: Math.round(Math.max(0, Math.min(1, s)) * 1000) / 1000, why };
}

/** From "all on", switches each one off and on again to learn which single choice decides the result. */
async function leaveOneOut(t: Trial, plan: Plan, counted: NonNullable<Outcome['counted']>): Promise<Demo['without']> {
  const out: Demo['without'] = [];
  for (const st of t.steps) {
    await performStep(t.sp, t.targets, st, quick(t.sp));
    const now = await t.sp.snapshot();
    const r = remainingAll(t.start.s, now, t.operated).find((x) => x.key === counted.key);
    out.push({ name: st.target?.name ?? '', left: r ? r.left : counted.of, names: r ? r.names : [] });
    await performStep(t.sp, t.targets, st, quick(t.sp));
  }
  return out;
}

const signature = (results: StepResult[], o: Outcome) => JSON.stringify([o.type, o.text, o.counted?.left, results.map((r) => [r.stepId, r.outputs[0]?.after ?? '', r.remaining.map((x) => x.left)])]);

const restlessNote = (st: ActionStep | undefined, session: SiteSession, path: string): string => `“${(st?.target?.name || st?.label || 'A control').slice(0, 60)}” gave another answer when CUT used it again, so CUT stopped using it. It asks ${session.site.host} for ${path}, and that may change something there.`;

export async function explore(session: SiteSession, site: SiteUnderstanding, start: Snapshot, o: { /** What the start page says each time. */ steady?: Set<string>; view?: View; signal?: AbortSignal; budgetMs?: number; keep?: number; onProgress?: (done: number, total: number, label: string) => void } = {}): Promise<Exploration> {
  const plans = makePlans(site, start, session.clockTime, o.view, session.demo), keep = o.keep ?? 3, until = Date.now() + (o.budgetMs ?? 35_000);
  const out: Exploration = { demos: [], tried: [], skipped: site.controls.filter((c) => !c.allowed).map((c) => ({ name: c.target.name || c.target.selector, reason: c.reason ?? 'not allowed' })), ambient: [], held: [] };
  const found: { plan: Plan; demo: Demo }[] = [], view = o.view ?? (site.phoneReady ? PHONE : DESKTOP);
  const idle: { names: string[]; refused: Blocked[] }[] = [], worked: Blocked[] = [];
  let steady = o.steady, before: { plan: Plan; asked: string[] } | null = null;
  const stopped = new Set<string>();
  /**
   * The start page as the next idea finds it. When words that always stood there are gone and the idea before made the page ask its
   * server for something, that question changed more than the page.
   */
  const compare = (plan: Plan, now: Reading): void => {
    if (session.demo || !steady || plan.view.width !== view.width) return;
    const gone = wordsGone(steady, now.s), last = before;
    if (!gone.length) return;
    // From here on this is what the page says.
    steady = steadyWords(now.s, now.s);
    if (!last?.asked.length) return;
    stopped.add(last.plan.id);
    session.note(`After CUT used “${(last.plan.steps.at(-1)?.target?.name || last.plan.title).slice(0, 60)}”, the start page no longer said the same, so CUT stopped using it. It asks ${session.site.host} for ${last.asked[0]}, and that seems to change something there.`);
    if (last.plan.id === plan.id) throw new Restless('it seems to change something on the site');
  };
  const watch = (plan: Plan) => ({ opened: (now: Reading) => compare(plan, now), ended: (asked: string[]) => { before = { plan, asked }; } });
  for (const [i, plan] of plans.entries()) {
    throwIfAborted(o.signal);
    if (Date.now() > until) { session.note(`CUT stopped trying things after ${i} of ${plans.length} ideas to keep the wait short.`); break; }
    if (plan.unless && found.some((f) => f.plan.id === plan.unless)) continue;
    o.onProgress?.(i, plans.length, plan.title);
    let t: Trial;
    const mark = session.blocked.length, refused = () => neededDuring(session.blocked.slice(mark));
    const nothing = () => idle.push({ names: [plan.kind === 'toggles' || plan.kind === 'choices' ? plan.title : plan.steps.concat(plan.fallback ?? []).findLast((x) => x.type === 'tap' || x.type === 'press')?.target?.name || plan.title], refused: refused() });
    try { t = await session.withFreshPage(() => tryPlan(session, site, plan, 1, watch(plan))); }
    catch (e) {
      if (!(e instanceof ShotError)) throw e;
      if (e instanceof Restless) session.note(e.message); else if (!isCrash(e)) nothing();
      out.tried.push({ title: plan.title, result: e.message });
      continue;
    }
    try {
      for (const k of t.ambient) if (!out.ambient.includes(k)) out.ambient.push(k);
      const { outcome, nouns } = judge(plan, t);
      if (outcome.type === 'nothing') { nothing(); out.tried.push({ title: plan.title, result: 'nothing on the page changed' }); continue; }
      // An apology for a request CUT refused is not what the product does.
      if (refused().length && saysItFailed(outcome.text) && !saysItFailed(outcome.before)) { nothing(); out.tried.push({ title: plan.title, result: `did not work without the requests CUT refused: ${describeResult({ outcome })}` }); continue; }
      worked.push(...refused());
      const { score, why } = rate(plan, t, outcome);
      const demo: Demo = {
        id: plan.id, kind: plan.kind, title: plan.title, view: plan.view, steps: t.steps, results: t.results, outcome, without: [], contrast: null, repeatable: false, varies: false, score, why,
        ...(plan.inputs ? { inputs: { label: plan.inputs.label, noun: nouns.input, count: plan.inputs.names.length, names: plan.inputs.names, used: t.steps.length } } : {}),
        ...(outcome.counted ? { options: { label: nouns.optionLabel, noun: nouns.option, count: nouns.optionCount, key: outcome.counted.key, sel: nouns.optionSel, names: nouns.optionNames } } : {}),
      };
      if (plan.kind === 'toggles' && isSingleChoice(t.results)) demo.kind = 'choices';
      const heard = (before as { asked: string[] } | null)?.asked.length ?? 0;
      if (demo.kind === 'toggles' && outcome.counted && !(plan.records && heard && !session.demo) && t.steps.length >= 2 && t.steps.length <= 8) demo.without = await leaveOneOut(t, plan, outcome.counted).catch((e) => { if (e instanceof ShotError) return []; throw e; });
      out.tried.push({ title: plan.title, result: describeResult(demo) });
      found.push({ plan, demo });
    } finally { await t.sp.close(); }
  }

  // The best ones run again from a fresh page, with other random numbers, in the order they will be filmed.
  found.sort((a, b) => b.demo.score - a.demo.score);
  for (const { plan, demo } of found.slice(0, keep + 1)) {
    if (out.demos.length >= keep) break;
    throwIfAborted(o.signal);
    if (stopped.has(plan.id)) continue;
    o.onProgress?.(plans.length, plans.length, `Checking "${demo.title}" again`);
    const steps = decisiveLast(demo);
    let t: Trial;
    try { t = await session.withFreshPage(() => tryPlan(session, site, { ...plan, steps, fallback: undefined }, 2, watch(plan))); }
    catch (e) { if (!(e instanceof ShotError)) throw e; if (e instanceof Restless && !stopped.has(plan.id)) session.note(e.message); out.tried.push({ title: demo.title, result: `did not work a second time: ${e.message}` }); continue; }
    try {
      const again = judge(plan, t).outcome;
      demo.repeatable = again.type === demo.outcome.type && again.text === demo.outcome.text && again.counted?.left === demo.outcome.counted?.left && (steps !== demo.steps || signature(t.results, again) === signature(demo.results, demo.outcome));
      demo.varies = !demo.repeatable;
      const asked = (before as { asked: string[] } | null)?.asked ?? [];
      // Another answer from the page alone is chance. When its server was asked as well, the asking may be what changed it.
      if (demo.varies && !session.demo && asked.length) { session.note(restlessNote(steps.at(-1), session, asked[0])); out.tried.push({ title: demo.title, result: 'gave another answer the second time' }); continue; }
      if (demo.varies) { demo.score = Math.round(demo.score * 0.6 * 1000) / 1000; demo.why.push('the result is different each time'); }
      demo.steps = steps; demo.results = t.results; demo.outcome = again;
      demo.contrast = findContrast(demo);
      await steadyRegion(t.sp, demo);
      out.demos.push(demo);
    } finally { await t.sp.close(); }
  }
  // Nothing came after the last idea that would have shown what it left behind.
  const last = before as { plan: Plan; asked: string[] } | null;
  if (last?.asked.length && !session.demo && steady) {
    const { sp } = await openReady(session, site, view);
    try { compare(last.plan, await read(sp)); } catch (e) { if (!(e instanceof Restless)) throw e; } finally { await sp.close(); }
  }
  out.demos = out.demos.filter((d) => !stopped.has(d.id));
  const held = idle.flatMap((x) => x.refused);
  if (held.length) {
    const always = [...worked, ...neededDuring(session.blocked, true)], left = toBlame(held, always);
    out.held = left.length ? toBlame(left, await pressOnText(session, site, view)) : [];
    out.idle = [...new Set(idle.filter((x) => x.refused.length && !x.refused.some((b) => out.held!.includes(b))).flatMap((x) => x.names))];
  }
  // Demonstrations that were not checked twice are listed, but never offered.
  out.demos.sort((a, b) => b.score - a.score);
  return out;
}

/** What a page sends when somebody presses on plain text. A page that counts every press does it there too, so that request is nobody's answer. */
async function pressOnText(session: SiteSession, site: SiteUnderstanding, view: View): Promise<Blocked[]> {
  const word = site.copy.find((c) => c.role === 'headline') ?? site.copy.find((c) => c.role === 'heading' || c.role === 'lead' || c.role === 'body');
  if (!word || word.url !== site.url) return [];
  const { sp } = await openReady(session, site, view);
  try {
    const from = session.blocked.length, [b] = await sp.lib('boxes', [{ id: 'word', sel: word.selector }]);
    if (!b.box || b.box[1] < 0 || b.box[1] + b.box[3] > view.height) return [];
    const [x, y] = [b.box[0] + Math.min(b.box[2] / 2, 40), b.box[1] + b.box[3] / 2];
    if (await sp.lib('coveredBy', word.selector, x, y) || (await sp.lib('facts', word.selector, { x, y })).length > 1) return [];
    sp.doing = 'pressing on plain text';
    sp.pressed = true;
    await sp.mouse.move(x, y); await sp.mouse.down(); await sp.mouse.up();
    await sp.settle({ stableMs: 300, timeoutMs: 1500 });
    return session.blocked.slice(from);
  } catch (e) { if (e instanceof ShotError) return []; throw e; } finally { await sp.close(); }
}

/** Tapping one chip may switch the previous one off, as filters do. Then it is a choice between options, not a set of switches. */
function isSingleChoice(results: StepResult[]): boolean {
  if (results.length < 2) return false;
  return results.some((r, i) => i > 0 && r.remaining.some((x) => x.how === 'filtered' && x.left > (results[i - 1].remaining.find((y) => y.key === x.key)?.left ?? Infinity)));
}

/** Puts the choice that decides the result at the end, so the last tap is the one that matters. Keeps page order when it already is. */
export function decisiveLast(d: Demo): ActionStep[] {
  const left = d.outcome.counted?.left;
  if (left === undefined || !d.without.length) return d.steps;
  const last = d.without.at(-1)!;
  if (last.left > left) return d.steps;
  let best = -1;
  d.without.forEach((w, i) => { if (w.left > left && (best < 0 || w.left >= d.without[best].left)) best = i; });
  return best < 0 ? d.steps : [...d.steps.slice(0, best), ...d.steps.slice(best + 1), d.steps[best]];
}

/** The opposite case, taken only from things that were actually seen. */
export function findContrast(d: Demo): Contrast | null {
  const c = d.outcome.counted;
  if (c && d.without.length) {
    const last = d.steps.at(-1)!, w = d.without.find((x) => x.name === last.target?.name && x.left > c.left) ?? [...d.without].sort((a, b) => b.left - a.left).find((x) => x.left > c.left);
    if (!w) return null;
    const st = d.steps.find((x) => x.target?.name === w.name)!;
    return { stepIds: [st.id], what: `without ${w.name}`, name: w.name, outcome: { ...d.outcome, type: w.left === 1 ? 'one' : 'several', text: '', before: '', counted: { ...c, left: w.left, names: w.names, keys: [] }, stated: null, consistent: true } };
  }
  // For inputs and menus: the last two values that gave different answers.
  const shown = d.results.map((r) => ({ r, out: r.outputs.find((o) => o.region === d.outcome.region) ?? r.outputs[0] })).filter((x) => x.out?.after);
  const b = shown.at(-1), a = shown.at(-2);
  if (!a || !b || a.out.after === b.out.after) return null;
  return { stepIds: [a.r.stepId], what: a.r.label, name: a.r.value ?? a.r.label, outcome: { ...d.outcome, text: a.out.after, before: a.out.before, counted: undefined, type: d.outcome.type === 'value' ? 'value' : 'changed' } };
}

/** Replaces structural paths by the best selector for the same element. */
async function steadyRegion(sp: SitePage, d: Demo): Promise<void> {
  const o = d.outcome;
  if (!o.region) return;
  o.text = (await sp.lib('matches', o.region)).text.slice(0, 400) || o.text;
  const path = o.region, best = (await sp.lib('selectorsFor', path))[0] ?? path;
  o.region = best;
  for (const r of d.results) for (const x of r.outputs) if (x.region === path) x.region = best;
  if (d.contrast?.outcome.region === path) d.contrast.outcome.region = best;
}

export function describeResult(d: Pick<Demo, 'outcome' | 'options'>): string {
  const c = d.outcome.counted, noun = d.options?.noun;
  if (c) return `${c.left} of ${c.of}${noun?.sure ? ` ${noun.many}` : ''} left${c.left && c.left <= 3 ? `: ${listWords(c.names)}` : ''}${d.outcome.consistent ? '' : ' (the page says something else)'}`;
  return d.outcome.text ? `"${d.outcome.text.slice(0, 120)}"` : 'the picture changed';
}
