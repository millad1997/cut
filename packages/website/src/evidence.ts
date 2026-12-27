/** Turns filmed runs into statements that are true of the film. Every number here was counted in the shot it points to. */
import { newId, type Evidence, type SourceLoc } from '@cut/core';
import type { Film } from './capture.ts';
import type { Demo, DemoKind } from './explore.ts';
import { normaliseGroups, type OutcomeType } from './observe.ts';
import type { Box, Snapshot } from './types.ts';
import type { CopyBlock, SiteUnderstanding } from './understand.ts';
import { cap, countOf, listWords, nounFor, type Noun } from './words.ts';

export interface CountedSet {
  label: string; count: number; names: string[];
  /** Words for them. Use only when `sure` is true; otherwise say "options" or name them. */
  one: string; many: string; sure: boolean; from: Noun['from'] | null;
}
export interface FactStep {
  id: string; label: string; action: string; name: string; value?: string;
  t0: number; t1: number;
  /** How many options were left after this step, and which, when CUT could count them. */
  left?: number; leftNames?: string[];
  /** Result words on the page after this step. */
  said: string;
}
/** `evidence.data` of every interaction. All times are seconds of the capture named in the evidence's source. */
export interface DemoFacts {
  demoId: string; kind: DemoKind; title: string; angle: 'phone' | 'desktop';
  repeatable: boolean; varies: boolean;
  inputs: (CountedSet & { used: number }) | null;
  options: CountedSet | null;
  steps: FactStep[];
  outcome: { type: OutcomeType; left?: number; of?: number; names: string[]; said: string; before: string; t0: number; t1: number; anchor: string; consistent: boolean };
  contrast: { what: string; name: string; type: OutcomeType; left?: number; names: string[]; said: string; t0: number; t1: number } | null;
  /** With everything chosen, how many are left when each single choice is taken away. Seen while exploring, not filmed. */
  without: { name: string; left: number; names: string[] }[];
}

const set = (label: string, count: number, names: string[], noun: Noun | null): CountedSet => ({ label, count, names, one: noun?.one ?? '', many: noun?.many ?? '', sure: noun?.sure ?? false, from: noun?.from ?? null });
const some = (n: number, s: CountedSet | null, fallback = 'option') => countOf(n, s?.sure ? s : { one: fallback, many: `${fallback}s` });
const quote = (raw: string) => { const t = raw.replace(/^[“"]([^“”"]*)[”"]$/, '$1'); return `"${t.length > 160 ? `${t.slice(0, 157).trimEnd()}...` : t}"`; };
/** Ends a sentence that closes on a quotation without doubling the full stop. */
const end = (s: string) => (/[.!?]"$/.test(s) ? s : `${s}.`);

/** Reads the facts back from the film itself, so they hold for the pictures and not only for an earlier try. */
export function factsOf(demo: Demo, film: Film): DemoFacts {
  const key = demo.options?.key, cap2 = film.capture;
  const said = (t: number) => cap2.anchors.find((a) => a.id === 'result')?.text.filter((x) => x.t <= t + 0.001).at(-1)?.text ?? '';
  const acted = film.steps.filter((s) => !['hold', 'wait', 'scrollTo'].includes(s.type));
  const target = (id: string) => { const t = film.plan.script.find((x) => x.id === id)?.target; return t?.text || t?.name || ''; };
  const nextHold = (t1: number) => film.steps.find((s) => s.type === 'hold' && s.t0 >= t1 - 0.001)?.t1 ?? cap2.durationSec;
  const steps: FactStep[] = acted.map((s) => {
    const r = key ? s.remaining.find((x) => x.key === key) : undefined;
    return { id: s.stepId, label: s.label, action: s.type, name: target(s.stepId), ...(s.value !== undefined ? { value: s.value } : {}), t0: s.t0, t1: s.t1, ...(r ? { left: r.left, leftNames: r.names } : {}), said: said(s.t1) };
  });
  const main = steps.filter((s) => !/-(off|on)$/.test(s.id)), last = main.at(-1)!;
  const off = steps.find((s) => s.id.endsWith('-off'));
  const o = demo.outcome;
  const pair = demo.contrast && !off ? main.find((s) => s.id === demo.contrast!.stepIds[0]) : undefined;
  const of = demo.options?.count;
  const type: OutcomeType = last.left === undefined ? o.type : o.consistent ? (last.left === 0 ? 'none' : last.left === 1 ? 'one' : 'several') : 'changed';
  return {
    demoId: demo.id, kind: demo.kind, title: demo.title, angle: film.plan.view.mobile ? 'phone' : 'desktop', repeatable: demo.repeatable, varies: demo.varies,
    inputs: demo.inputs ? { ...set(demo.inputs.label, demo.inputs.count, demo.inputs.names, demo.inputs.noun), used: demo.inputs.used } : null,
    options: demo.options ? set(demo.options.label, demo.options.count, demo.options.names, demo.options.noun) : null,
    steps,
    outcome: { type, ...(last.left !== undefined ? { left: last.left, of } : {}), names: last.leftNames ?? [], said: last.said || o.text, before: said(0), t0: last.t1, t1: nextHold(last.t1), anchor: 'result', consistent: o.consistent },
    contrast: off ? { what: demo.contrast!.what, name: demo.contrast!.name, type: off.left === undefined ? 'changed' : off.left === 0 ? 'none' : off.left === 1 ? 'one' : 'several', ...(off.left !== undefined ? { left: off.left } : {}), names: off.leftNames ?? [], said: off.said, t0: off.t1, t1: nextHold(off.t1) }
      : pair ? { what: demo.contrast!.what, name: demo.contrast!.name, type: demo.contrast!.outcome.type, names: [], said: pair.said, t0: pair.t1, t1: nextHold(pair.t1) } : null,
    without: demo.without,
  };
}

const verb = (s: FactStep): string => {
  switch (s.action) {
    case 'type': return `Typing ${quote(s.value ?? '')} into ${quote(s.name)}`;
    case 'select': return s.label.replace(/^Choose /, 'Choosing ').replace(/ in (.*)$/, ' in "$1"');
    case 'slide': return `Moving ${quote(s.name)} to ${s.value}`;
    case 'press': return `Pressing ${cap(s.value ?? '')}`;
    case 'hover': return `Pointing at ${quote(s.name)}`;
    default: return `Tapping ${quote(s.name)}`;
  }
};

/** "Choosing all 5 guests leaves 1 of 7 dishes: Falafel." */
export function outcomeClaim(f: DemoFacts): string {
  const o = f.outcome, last = f.steps.filter((s) => !/-(off|on)$/.test(s.id)).at(-1)!;
  const tail = f.varies ? ' The result differs from one run to the next; this is what the filmed one showed.' : '';
  if (o.left !== undefined && o.of && o.consistent) {
    const who = f.kind === 'toggles' && f.inputs ? `Choosing ${f.inputs.used === f.inputs.count ? 'all ' : ''}${some(f.inputs.used, f.inputs)}${f.inputs.used < f.inputs.count ? ` of ${f.inputs.count}` : ''}` : verb(last);
    const of = f.options?.sure ? ` ${o.of === 1 ? f.options.one : f.options.many}` : '';
    return `${who} leaves ${o.left === 0 ? `none of the ${o.of}${of || ' options'}` : `${o.left} of ${o.of}${of || ' options'}`}${o.left && o.left <= 4 && o.names.every((n) => n.length < 60) ? `: ${listWords(o.names)}` : ''}.${tail}`;
  }
  if (f.kind === 'stepper' && o.said && f.steps.length > 1) return `${end(`${verb(last)} ${f.steps.length} times takes it from ${quote(o.before)} to ${quote(o.said)}`)}${tail}`;
  if (o.said) return `${end(`${verb(last)} shows ${quote(o.said)}${o.before && o.before !== o.said && o.before.length < 60 ? ` where it said ${quote(o.before)}` : ''}`)}${tail}`;
  return `${verb(last)} visibly changes the page.${tail}`;
}

export function demoEvidence(demo: Demo, film: Film, site: { productName: string }): Evidence[] {
  const f = factsOf(demo, film), c = film.capture, out: Evidence[] = [];
  const rectAt = (id: string, t: number): Box | undefined => c.anchors.find((a) => a.id === id)?.track.filter((x) => x.t <= t + 0.001).at(-1)?.rect ?? undefined;
  const loc = (t0: number, t1: number, anchor?: string, q?: string): SourceLoc => {
    const a = anchor ? c.anchors.find((x) => x.id === anchor) : undefined, rect = anchor ? rectAt(anchor, t1) : undefined;
    return { captureId: c.id, t0, t1, url: c.finalUrl, ...(a ? { selector: a.target.selector } : {}), ...(rect ? { rect } : {}), ...(q ? { quote: q } : {}) };
  };
  const add = (e: Omit<Evidence, 'id' | 'studio' | 'context' | 'data'> & { context?: SourceLoc[] }) => out.push({ id: newId('ev'), studio: 'website', context: [], data: f as unknown as Record<string, unknown>, ...e });
  const main = f.steps.filter((s) => !/-(off|on)$/.test(s.id)), first = main[0], last = main.at(-1)!;
  const base = Math.max(0.05, Math.min(1, demo.score * (f.outcome.consistent ? 1 : 0.6)));

  if (f.inputs && f.options) {
    const both = f.inputs.sure && f.options.sure;
    add({ kind: 'state', roles: ['hook', 'setup', 'context'], claim: `${site.productName} shows ${some(f.inputs.count, f.inputs, 'switch')} and ${some(f.options.count, f.options)}.`, basis: 'observed', source: loc(0, first.t0, 'options'), strength: both ? 0.75 : 0.45 });
  } else add({ kind: 'state', roles: ['setup'], claim: f.outcome.before ? end(`Before anything is done, the page says ${quote(f.outcome.before)}`) : end(`The page is waiting for ${quote(first.name || demo.title)}`), basis: 'observed', source: loc(0, first.t0, 'result', f.outcome.before || undefined), strength: 0.4 });

  // Main statement: the whole action and what came of it.
  add({ kind: 'interaction', roles: ['proof', 'payoff', ...(f.outcome.type === 'one' || f.outcome.type === 'none' ? ['hook' as const] : [])], claim: outcomeClaim(f), basis: 'observed', source: loc(first.t0, f.outcome.t1, 'result', f.outcome.said || undefined), strength: base, context: [loc(f.outcome.t0, f.outcome.t1, c.anchors.some((a) => a.id === 'answer') ? 'answer' : 'result')] });

  if (main.length > 1 && f.kind !== 'stepper') {
    const prev = main.at(-2)!;
    if (last.left !== undefined && prev.left !== undefined && prev.left !== last.left) {
      add({ kind: 'interaction', roles: ['turn'], claim: `${demo.kind === 'toggles' ? `Adding ${last.name}` : verb(last)} takes it from ${some(prev.left, f.options)} to ${last.left === 0 ? 'none' : last.left}.`, basis: 'observed', source: loc(last.t0, last.t1, 'result', last.said || undefined), strength: Math.min(1, base * 0.95) });
    } else if (last.left === undefined) for (const [i, s] of main.slice(0, -1).entries()) if (s.said && s.said !== (i ? main[i - 1].said : f.outcome.before)) add({ kind: 'interaction', roles: ['proof', 'attempt'], claim: end(`${verb(s)} shows ${quote(s.said)}`), basis: 'observed', source: loc(s.t0, film.steps.find((x) => x.type === 'hold' && x.t0 >= s.t1)?.t1 ?? s.t1, 'result', s.said), strength: base * 0.8 });
    else if (last.left !== undefined && demo.kind !== 'toggles') for (const s of main.slice(0, -1)) if (s.left !== undefined) add({ kind: 'interaction', roles: ['attempt', 'proof'], claim: `${verb(s)} leaves ${s.left} of ${f.outcome.of}${f.options?.sure ? ` ${f.options.many}` : ''}.`, basis: 'observed', source: loc(s.t0, s.t1, 'result', s.said || undefined), strength: base * 0.7 });
  }
  if (f.contrast && f.kind !== 'stepper') {
    const x = f.contrast;
    const claim = x.left !== undefined ? `${cap(x.what)}, ${x.left === 0 ? 'nothing is' : x.left === 1 ? `${some(1, f.options)} is` : `${some(x.left, f.options)} are`} left${x.left && x.left <= 4 ? `: ${listWords(x.names)}` : ''}` : `${verb(main.find((s) => s.t1 === x.t0) ?? main[0])} shows ${quote(x.said)}, and ${verb(last).replace(/^./, (m) => m.toLowerCase())} shows ${quote(f.outcome.said)}`;
    add({ kind: 'comparison', roles: f.outcome.type === 'none' ? ['correction', 'context'] : ['problem', 'context'], claim: end(claim), basis: 'observed', source: loc(x.t0, x.t1, 'result', x.said || undefined), strength: Math.min(1, base * 0.85), context: [loc(f.outcome.t0, f.outcome.t1, 'result')] });
  }
  return out;
}

const PROBLEM = /\?$|\b(tired of|struggl|hard to|can['’]t|cannot|never|otherwise|too (many|much|long)|no more|without the)\b/i;

/** What the page says about itself. Quoted or attributed, never presented as something CUT saw happen. */
export function copyEvidence(site: SiteUnderstanding, copy: CopyBlock[], still: Film, o: { url: string; max?: number; /** Areas the page writes results into. What they say at rest is not a statement about the product. */ changing?: string[] }): Evidence[] {
  const out: Evidence[] = [], name = site.productName, shot = still.capture;
  const at = (b: { selector: string; rect: Box; text: string }): SourceLoc => ({ captureId: shot.id, t0: 0, t1: shot.durationSec, url: o.url, selector: b.selector, rect: b.rect, quote: b.text });
  const fits = (r: Box) => r[1] + r[3] <= shot.viewport.height;
  const push = (b: CopyBlock, roles: Evidence['roles'], basis: Evidence['basis'], claim: string, strength: number, data: Record<string, unknown>) => { if (fits(b.rect)) out.push({ id: newId('ev'), studio: 'website', kind: 'copy', roles, claim, basis, source: at(b), strength, context: [], data: { page: o.url, ...data } }); };
  const claims = new Set(site.claims.filter((c) => c.url === o.url || !c.url).map((c) => c.text));
  let section = '';
  for (const b of copy) {
    if (out.length >= (o.max ?? 14)) break;
    if (/\bfooter\b/.test(b.selector) || o.changing?.some((k) => b.selector === k || b.selector.startsWith(`${k} > `))) continue;
    if (b.role === 'heading' || b.role === 'headline') section = b.text;
    if (b.role === 'headline') push(b, PROBLEM.test(b.text) ? ['hook', 'problem'] : ['hook', 'context'], 'quoted', end(`The headline of ${name} reads ${quote(b.text)}`), b.text === name ? 0.2 : 0.55, { role: b.role });
    else if (b.role === 'heading') push(b, PROBLEM.test(b.text) ? ['problem', 'setup'] : ['context'], 'quoted', end(`A heading on the page reads ${quote(b.text)}`), 0.3, { role: b.role, level: b.level });
    else if (b.term) push(b, ['context', 'proof'], 'attributed', end(`${name} lists ${quote(b.term)} as ${quote(b.text)}`), 0.35, { role: 'detail', term: b.term, section });
    else if (b.role === 'lead' || b.role === 'body') { if (b.text.length >= 20) push(b, PROBLEM.test(b.text) ? ['problem', 'setup'] : b.role === 'lead' ? ['context', 'proof'] : ['context'], 'attributed', `${name} says: ${quote(b.text)}`, b.role === 'lead' ? 0.45 : [...claims].some((c) => b.text.includes(c)) ? 0.4 : 0.35, { role: b.role, section }); }
    else if (b.role === 'quote') push(b, ['context'], 'quoted', `The page quotes someone: ${quote(b.text)}`, 0.3, { role: b.role, section });
    else if (b.role === 'price') push(b, ['context'], 'attributed', `${name} lists a price of ${b.text}${section ? ` under ${quote(section)}` : ''}.`, 0.25, { role: b.role, section });
  }
  return out;
}

/** Lists on a page without a workflow: the items were counted, their content is the site's word. */
export function listEvidence(site: { productName: string }, s: Snapshot, still: Film, url: string): Evidence[] {
  const texts = s.texts.map((t) => t.t), out: Evidence[] = [];
  for (const g of normaliseGroups(s)) {
    if (g.kind !== 'list' || g.items.length < 3 || g.items.length > 40 || g.items.some((i) => i.flags.interactive || !i.t || i.t.length > 160)) continue;
    const xs = g.items.map((i) => i.r), x0 = Math.min(...xs.map((r) => r[0])), y0 = Math.min(...xs.map((r) => r[1]));
    const rect: Box = [x0, y0, Math.max(...xs.map((r) => r[0] + r[2])) - x0, Math.max(...xs.map((r) => r[1] + r[3])) - y0];
    // Paragraphs in a row and the two halves of a definition list are alike, but they are not a list of things.
    if (/ » (p|dt|dd)$/.test(g.key)) continue;
    // Navigation bars and whole-page sections are structure, not content.
    if (/\b(nav|header|footer)\b/.test(g.container) || rect[3] > still.capture.viewport.height * 0.7 || y0 + rect[3] > still.capture.viewport.height) continue;
    const noun = nounFor({ count: g.items.length, label: g.label, hints: [], names: g.items.map((i) => i.name), texts });
    out.push({
      id: newId('ev'), studio: 'website', kind: 'state', roles: ['proof', 'context'], basis: 'observed', strength: noun?.sure ? 0.5 : 0.35,
      claim: `${site.productName} lists ${noun?.sure ? countOf(g.items.length, noun) : `${g.items.length} things`}${g.label ? ` under ${quote(g.label)}` : ''}: ${listWords(g.items.map((i) => i.t.replace(/[.;,]$/, '')), 5)}.`,
      source: { captureId: still.capture.id, t0: 0, t1: still.capture.durationSec, url, selector: g.sel, rect, quote: g.items.map((i) => i.t).join(' / ').slice(0, 400) }, context: [],
      data: { set: set(g.label, g.items.length, g.items.map((i) => i.t), noun), itemRects: g.items.map((i) => i.r) },
    });
  }
  return out.slice(0, 5);
}
