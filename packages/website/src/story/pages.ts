/**
 * Stories from pages that have nothing to operate. The page's own sentences are the material: an odd rule, a question with a dry
 * answer, two lines that set each other up. Everything here is the site's word, so lines are quoted and never presented as seen.
 */
import type { Capture, Evidence, Project, Rect } from '@cut/core';
import type { Beat, Draft } from './shapes.ts';
import { bare, quoted, sentence } from './say.ts';

export interface Block { e: Evidence; text: string; role: string; section: string; rect: Rect; capture: Capture; /** What the page calls this line, when it stands in a row next to its name: "Closed", and where that name is. */ label: string; labelRect?: Rect }

const STOP = new Set('about after again also always another anything around because before being between both could does doing down each every first from have here into just keep keeps last like made make makes many more most much never next nothing once only open other over page read same some such than that their them then there these they thing this those through time under until very want what when where which while with without work works would year years your people'.split(' '));
const stem = (w: string) => w.toLowerCase().replace(/[^\p{L}]/gu, '').replace(/(ing|ers?|es|ed|s)$/, '');
const content = (s: string): Set<string> => new Set((s.match(/[\p{L}]{4,}/gu) ?? []).filter((w) => !STOP.has(w.toLowerCase())).map(stem).filter((w) => w.length >= 4));
const sentences = (s: string): string[] => s.split(/(?<=[.!?]["”’]?)\s+/).filter(Boolean);
const ODD = /\b(rules?|never|nobody|no one|nothing|must|not allowed|only|always|except|broken|locked?|forbidden|banned|refuse[sd]?|secret|free|once|instead|unless)\b/i;

export function blocksOf(p: Pick<Project, 'evidence' | 'captures'>): Block[] {
  const rows = Object.values(p.evidence).filter((e) => e.kind === 'state' && Array.isArray(e.data.itemRects)).flatMap((e) => {
    const rects = e.data.itemRects as Rect[], names = ((e.data.set as { names?: string[] } | undefined)?.names ?? []);
    return rects.map((r, i) => ({ r, name: names[i] ?? '', captureId: e.source.captureId }));
  });
  const out: Block[] = [];
  for (const e of Object.values(p.evidence)) {
    const { captureId, rect, quote } = e.source, capture = captureId ? p.captures[captureId] : undefined, role = String(e.data.role ?? '');
    if (e.studio !== 'website' || e.kind !== 'copy' || !capture || !rect || !quote || capture.events.length || role === 'price' || quote.length > 230) continue;
    const cy = rect[1] + rect[3] / 2, beside = rows.find((x) => x.captureId === captureId && x.name.length <= 24 && x.r[0] + x.r[2] <= rect[0] + 1 && Math.abs(x.r[1] + x.r[3] / 2 - cy) < 14);
    out.push({ e, text: quote.trim(), role, section: String(e.data.section ?? ''), rect, capture, label: beside?.name ?? '', ...(beside ? { labelRect: beside.r } : {}) });
  }
  return out.sort((a, b) => (a.capture.id === b.capture.id ? a.rect[1] - b.rect[1] : 0));
}
/** How likely a line is to make someone look twice, from its wording and shape alone. */
export function oddness(b: Block): number {
  const parts = sentences(b.text), end = parts.at(-1) ?? '';
  return (ODD.test(b.text) ? 0.35 : 0) + (/\d/.test(b.text) ? 0.12 : 0) + (parts.length > 1 && end.length <= 44 ? 0.2 : 0) + (b.role === 'quote' ? 0.15 : 0) + (b.text.length <= 90 ? 0.12 : 0) + (parts[0].length <= 14 && parts.length > 1 ? 0.25 : 0);
}

const beat = (role: string, b: Block | undefined, line = '', note = ''): Beat => ({ role, ...(b ? { evidenceId: b.e.id } : {}), line, note });
const ids = (...b: (Block | undefined | null)[]) => [...new Set(b.filter((x): x is Block => !!x).map((x) => x.e.id))];
const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n).replace(/\s+\S*$/, '')}…`);

export function pageStories(p: Project, name: string, interactive: boolean): Draft[] {
  const all = blocksOf(p), head = all.find((b) => b.role === 'headline'), own = content(name), out: Draft[] = [];
  const body = all.filter((b) => (b.role === 'body' || b.role === 'lead' || b.role === 'quote') && b.capture.id === (head?.capture.id ?? b.capture.id) && b !== head && b.text.length >= 12);
  const lead = body.find((b) => b.role === 'lead'), heading = (b: Block) => all.find((x) => x.role === 'heading' && x.text === b.section && x.capture.id === b.capture.id);
  // What the page says is quoted on screen; the closing remark is ours, and it is only a remark.
  const viewer = 'Someone who likes places and things with a character of their own';
  const base = { viewer, shareLine: `Read what ${name} says` }, about = (b: Block) => `Read the bit about ${b.section ? `${b.section[0].toLowerCase()}${b.section.slice(1)}` : b.label.toLowerCase()}`;
  const claim: Draft = { ...base, shape: 'claim', key: 'description', archetype: 'evergreen', title: `What ${name} says it does`, hook: clip(p.sites[0]?.description || name, 90), firstFrame: 'The description from the page', payoff: 'The description', whyWatch: 'It repeats the site’s own description.', beats: [], evidence: Object.values(p.evidence).filter((e) => e.data.role === 'description').map((e) => e.id).slice(0, 1), reject: interactive ? 'It rests only on what the site says about itself. The filmed results are stronger.' : 'It only repeats what the site says about itself.' };
  if (claim.evidence.length) out.push(claim);
  if (!head) return out;
  const said = sentence(head.text), sign = `${name}.`, odd = [...body].filter((b) => b !== lead).sort((a, b) => oddness(b) - oddness(a));

  // Two lines that share an unusual word: the first sets up the second.
  const pair = body.flatMap((b) => { const shared = [...content(b.text)].filter((w) => content(head.text).has(w) && !own.has(w)); return shared.length && b !== lead ? [{ b, shared, rank: shared.length * 0.3 + oddness(b) + (b.label ? 0.2 : 0) + (b.text.length < 60 ? 0.2 : 0) }] : []; }).sort((a, b) => b.rank - a.rank)[0];
  // The line just above it, when it is short, gives the joke its rhythm.
  const above = pair && body[body.indexOf(pair.b) - 1], step = above && above.section === pair.b.section && above.text.length <= 60 ? above : lead && lead.text.length <= 90 ? lead : undefined;
  if (pair) out.push({ ...base, shape: 'callback', key: 'headline', archetype: 'funny', title: clip(bare(head.text), 60), shareLine: pair.b.section || pair.b.label ? about(pair.b) : base.shareLine, hook: quoted(bare(head.text)), firstFrame: 'The headline, large enough to fill the frame', payoff: quoted(pair.b.text), whyWatch: `The headline makes a promise and a line further down the page plays with it.`,
    beats: [beat('hook', head, said), ...(step ? [beat('setup', step)] : []), beat('payoff', pair.b, pair.b.label ? '' : 'Further down:'), beat('button', undefined, 'Fair enough.')], evidence: ids(head, step, pair.b), bonus: 0.2 });

  // A section whose first sentence is a one-word answer, or a heading that asks.
  const asks = body.map((b) => ({ b, h: heading(b) })).filter((x): x is { b: Block; h: Block } => !!x.h && (/\?$/.test(x.h.text) || /^what\b/i.test(x.h.text) && sentences(x.b.text)[0].length <= 24)).sort((x, y) => oddness(y.b) - oddness(x.b))[0];
  if (asks) {
    const q = /\?$/.test(asks.h.text) ? asks.h.text : `Guess ${asks.h.text[0].toLowerCase()}${asks.h.text.slice(1)}.`;
    out.push({ ...base, shape: 'question', key: asks.h.text, archetype: 'question-answer', title: bare(asks.h.text), shareLine: 'Guess before you look', hook: q, firstFrame: 'The question over the headline of the page', payoff: quoted(clip(asks.b.text, 90)), whyWatch: 'The answer is shorter and drier than people expect.', beats: [beat('hook', head, q), beat('payoff', asks.b), beat('button', undefined, /\?$/.test(asks.h.text) ? 'Makes sense.' : 'Fair enough.')], evidence: ids(head, asks.h, asks.b), bonus: 0.16 });
  }

  // The section with the strangest line, read in the order the page tells it.
  const strange = odd.find((b) => heading(b) && b.section !== asks?.b.section && b.section !== pair?.b.section && oddness(b) >= 0.3), title = strange && heading(strange);
  const [rule, next] = strange ? body.filter((b) => b.section === strange.section && b.capture.id === strange.capture.id) : [];
  if (rule && title) {
    const read = /\?$/.test(title.text) ? title.text : `Read ${/^(the|our|a|an|what|how|why|where|when)\b/i.test(title.text) ? `${title.text[0].toLowerCase()}${title.text.slice(1)}` : quoted(title.text)}.`;
    out.push({ ...base, shape: 'rule', key: rule.text, archetype: 'discovery', title: bare(title.text), shareLine: about(rule), hook: read, firstFrame: `${quoted(clip(rule.text, 50))} close up`, payoff: quoted(clip((next ?? rule).text, 90)), whyWatch: 'It is a specific detail that says more about the place than a description would.', beats: [beat('hook', title, read), beat('proof', rule), beat('payoff', next ?? rule), beat('button', undefined, 'Noted.')], evidence: ids(title, rule, next, head), bonus: 0.14 });
  }

  const detail = odd.find((b) => b !== rule && b !== asks?.b && b !== pair?.b) ?? rule;
  if (detail) out.push({ ...base, shape: 'whole', key: detail.text, archetype: 'demonstration', title: `A detail from ${name}`, shareLine: 'This line made me look twice', hook: quoted(clip(sentences(detail.text).at(-1)!, 70)), firstFrame: 'One line of the page, very close', payoff: quoted(bare(head.text)), whyWatch: 'It starts on a detail that makes no sense alone, then the page explains it.', beats: [beat('hook', detail, sentences(detail.text).at(-1)), beat('payoff', head, 'It makes sense in context.'), beat('button', undefined, sign)], evidence: ids(detail, head), bonus: 0.08 });

  // A list of steps the page itself counts.
  const steps = Object.values(p.evidence).find((e) => e.kind === 'state' && (e.data.set as { many?: string; sure?: boolean } | undefined)?.many === 'steps' && (e.data.set as { sure?: boolean }).sure);
  if (steps) {
    const set = steps.data.set as { label: string; names: string[] };
    out.push({ ...base, shape: 'howto', key: 'steps', archetype: 'tutorial', title: set.label, shareLine: 'So this is how it is made', hook: sentence(set.label), firstFrame: 'The heading, then the first step', payoff: quoted(set.names.at(-1)!), whyWatch: 'A real process, one step at a time.', beats: [{ role: 'hook', evidenceId: steps.id, line: sentence(set.label), note: '' }, ...set.names.slice(0, 5).map((n, i, a) => ({ role: i === a.length - 1 ? 'payoff' : 'step', evidenceId: steps.id, line: n, note: String(i) })), beat('button', undefined, sign)], evidence: [steps.id, head.e.id], bonus: 0.2 });
  }
  // With something to operate, only a line that is odd enough competes with a real result.
  return interactive ? out.filter((d) => d.reject || (d.shape === 'callback' || d.shape === 'rule')).map((d) => ({ ...d, bonus: (d.bonus ?? 0) - 0.15 })) : out;
}
