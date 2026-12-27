/** The two sources read together: which recording talks about which demonstration, and what each sentence can do in a story. */
import type { Evidence, Project, StudioContext, Transcript } from '@cut/core';
import { hashString } from '@cut/core';
import { evidence as evidenceFor, evidenceId } from '@cut/footage/material.ts';
import { materialOf, reels, type Reel } from '@cut/footage';
import { punch as punchOf } from '@cut/footage/stories.ts';
import { shownIn, type Shown } from '@cut/website/story/demo.ts';
import { shortName } from '@cut/website/story/say.ts';
import { align, type Alignment, type Match, type Trouble } from './match.ts';
import { joinEchoes, mend, type Speech, type Spelling } from './speech.ts';

export interface Roles {
  /** Who is talking, from what they say about themselves: "Ada, who made this planner". */
  who: string | null;
  /** One or two sentences that set up why this matters, before anything is shown. */
  problem: Speech[];
  /** Sentences the product carries out, in order. */
  told: Speech[];
  /** The sentence that announces the deciding step, and the one that states the result. */
  turn: Speech | null; proof: Speech | null;
  /** A plain count of what is on the page. */
  count: Speech | null;
  after: Speech[];
  /** The last dry word on it. */
  punch: Speech | null;
}
export interface Bond extends Alignment { reel: Reel; transcript: Transcript; spellings: Spelling[]; site: string; roles: Roles }

export const siteOf = (p: Project): string => shortName(p.sites[0]?.productName || p.brand.name || p.name);

/** The strongest pair of recording and demonstration. `bonds` is sorted, best first; pairs with nothing in common have strength 0. */
export async function bondsOf(ctx: Pick<StudioContext, 'project' | 'projectDir'>): Promise<{ bonds: Bond[]; reels: Reel[]; shown: Shown[] }> {
  const { project: p } = ctx, all = reels(await materialOf(ctx)), shown = shownIn(p), site = siteOf(p), names = [site, ...shown.flatMap((s) => s.facts.inputs?.names ?? [])];
  const bonds = all.filter((r) => r.transcript && r.lines.length).flatMap((reel) => { const { transcript, spellings } = mend(reel.transcript!, names, reel.analysis.sound); return shown.map((s): Bond => { const a = align(joinEchoes(reel.lines, transcript.words), transcript.words, s); return { ...a, reel, transcript, spellings, site, roles: rolesIn(a, reel, site) }; }); });
  return { bonds: bonds.sort((a, b) => b.strength - a.strength), reels: all, shown };
}

const MADE = /\bi (made|built|started|founded|designed|created|run|wrote|develop(?:ed)?)\b/i;
function whoIs(speech: Speech[], site: string): string | null {
  const own = speech.slice(0, 6), names = own.flatMap((s) => { const m = /\b(?:i'm|i am|my name is|this is) (\p{Lu}\p{L}+)/u.exec(s.tokens.join(' ').replace(/[‘’]/g, "'").replace(/\bI('m| am)/g, "i$1").replace(/\b(My|This)\b/g, (x) => x.toLowerCase())); return m && !s.line.unsure.some((u) => u.startsWith(m[1])) ? [m[1]] : []; });
  const made = own.flatMap((s) => { const m = MADE.exec(s.tokens.join(' ')); return m && s.tokens.join(' ').toLowerCase().includes(site.toLowerCase()) ? [`${m[1].toLowerCase()} ${site}`] : []; });
  return names[0] && made[0] ? `${names[0]}, who ${made[0]}` : names[0] ?? null;
}

const secondsOf = (s: Speech[]) => s[s.length - 1].line.t1 - s[0].line.t0;
export function rolesIn(a: Alignment, reel: Reel, site: string): Roles {
  const { matches, speech } = a, acts = matches.filter((m) => m.moment.kind !== 'start'), told = [...new Set(acts.map((m) => m.speech))], roles: Roles = { who: whoIs(speech, site), problem: [], told, turn: null, proof: null, count: matches.find((m) => m.moment.kind === 'start')?.speech ?? null, after: [], punch: null };
  if (!told.length) return roles;
  const small = (s: Speech) => s.line.tags.has('greeting') || s.line.tags.has('farewell'), first = told[0].line, last = told[told.length - 1].line;
  roles.turn = acts.findLast((m) => m.moment.kind === 'last' || m.moment.kind === 'act')?.speech ?? null;
  roles.proof = acts.findLast((m) => m.moment.kind === 'answer')?.speech ?? null;

  const before = speech.filter((s) => s.line.index < first.index && first.t0 - s.line.t1 < 60 && !small(s) && s !== roles.count);
  let best = 0.62;
  for (let i = 0; i < before.length; i++) for (const own of [before.slice(i, i + 1), before.slice(i, i + 2)]) {
    if (own.length === 2 && own[1].line.index !== own[0].line.index + 1) continue;
    const sec = secondsOf(own), v = own.reduce((n, s) => n + punchOf(s.line) + (s.line.tags.has('problem') ? 0.2 : 0) + (s.tense === 'past' ? 0.15 : 0), 0) / Math.sqrt(own.length) - Math.max(0, sec - 6) * 0.2 - (i ? 0 : 0.01) - (own[0].leans ? 0.4 : 0);
    if (sec >= 1.2 && sec <= 9 && v > best) { best = v; roles.problem = own; }
  }
  // Sentences that were left out because the page contradicts them still count as places in the recording.
  const end = Math.max(last.index, ...a.troubles.filter((t) => t.kind === 'contradicts').map((t) => t.speech.line.index)), rest = speech.filter((s) => s.line.index > end && s.line.t0 - last.t1 < 25 && !small(s) && s !== roles.count);
  const stop = rest.findIndex((s, i) => s.line.gap > 6 || i > 5);
  roles.after = stop < 0 ? rest : rest.slice(0, stop);
  const close = roles.after.at(-1);
  if (close && close.line.t1 - close.line.t0 <= 5.5) roles.punch = close;
  return roles;
}

/** What the film shows for one sentence. */
export const matchesOf = (b: Bond, s: Speech): Match[] => b.matches.filter((m) => m.speech === s);
export const troublesOf = <K extends Trouble['kind']>(b: Alignment, kind: K): Extract<Trouble, { kind: K }>[] => b.troubles.filter((t): t is Extract<Trouble, { kind: K }> => t.kind === kind);

/** The project's own evidence for a sentence, or a new one in the same form when the footage studio had no use for it. */
export function evidenceOfSpeech(p: Project, b: Bond, s: Speech): Evidence {
  const { line } = s, id = evidenceId(b.reel.asset, 'speech', line.t0), known = p.evidence[id] ?? Object.values(p.evidence).filter((e) => e.studio === 'footage' && e.source.assetId === line.assetId && e.source.quote && (e.source.t0 ?? 1e9) <= line.t0 + 0.05 && (e.source.t1 ?? 0) >= line.t1 - 0.05).sort((x, y) => (x.source.t1! - x.source.t0!) - (y.source.t1! - y.source.t0!))[0];
  if (known) return known;
  return evidenceFor(b.reel.asset, { kind: 'speech', claim: `The speaker says: “${line.text}”`, basis: 'quoted', roles: ['context'], t0: line.t0, t1: line.t1, quote: line.text, strength: 0.6 });
}
export const keyOf = (b: Bond): string => hashString(`${b.reel.asset.file.hash ?? b.reel.asset.id}|${b.shown.facts.demoId}`).slice(0, 8);
