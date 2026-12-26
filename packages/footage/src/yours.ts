/**
 * What the owner of silent clips says they show. It is the only source for what things are and what they are for, so it is quoted,
 * never extended: a sentence is used as it was typed, or turned into the question it asks. CUT keeps saying for itself only what
 * it measured, and never that what should happen did happen.
 */
import { evidenceId, plain, upper } from './material.ts';
import type { Asset, Evidence } from '@cut/core';

export interface Yours {
  /** Everything that was typed, tidied. */
  all: string;
  /** What we are looking at, and what should happen. Each a whole sentence of the owner. */
  what?: string; goal?: string;
  /** The goal as a question: "The marble should hit the bell" asks "Will the marble hit the bell?" */
  asks?: string;
}

const GOAL = /\b(?:should|ought to|ha(?:s|ve) to|needs? to|must|supposed to|meant to|wants? to|want (?:it|them|the|this|that|my)\b|try(?:ing)? to|tries to|goal|aim is|idea is|hope(?:s|d|fully)?|until)\b/i;
const ASK = /^(?:(?:and|then|but|so|at the end|in the end|finally),? )*((?:the|a|an|my|our|his|her|their|this|that|these|those|it|they|he|she|we|i)\b(?: [\p{L}\p{N}'-]+){0,4}?) (?:should|ought to|has to|have to|needs to|need to|must|is supposed to|are supposed to|is meant to|are meant to) (?!be able\b)([^.?!]{2,60})$/iu;
const NEVER = /^(?:not|never)\b/i;

export function readYours(text: string | undefined): Yours | null {
  const all = (text ?? '').replace(/https?:\/\/\S+/g, ' ').replace(/\p{Extended_Pictographic}/gu, ' ').replace(/\s*[—–]\s*/g, ', ').replace(/!+/g, '.').replace(/[ \t]+/g, ' ').trim();
  if (!/\p{L}{2,}/u.test(all)) return null;
  // One sentence each. "A marble run, and the marble should hit the bell" holds two things as well.
  const parts = all.split(/(?<=[.?])\s+|\n+/).flatMap((s) => { const m = /^(.{4,}?)[,;:] (?:and |then |but |so )?(.+)$/.exec(s); return m && !GOAL.test(m[1]) && ASK.test(m[2].replace(/[.?]+$/, '')) ? [m[1], m[2]] : [s]; });
  const sentences = parts.map((s) => upper(s.trim().replace(/^[-*•]\s*/, '').replace(/[,;:]$/, ''))).filter((s) => /\p{L}{2,}/u.test(s)).map((s) => (/[.?]$/.test(s) ? s : `${s}.`));
  const goal = sentences.find((s) => GOAL.test(s)), what = sentences.find((s) => s !== goal && !GOAL.test(s)), m = goal && ASK.exec(plain(goal));
  const lower = (s: string) => (/^(?:I|I'm)\b/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
  return { all: sentences.join(' '), ...(what && { what }), ...(goal && { goal }), ...(m && !NEVER.test(m[2]) && !/^(?:i|we)$/i.test(m[1]) && { asks: `Will ${lower(m[1])} ${m[2].trim()}?` }) };
}

/** The first of these that is short enough to be read in a moment. A long sentence is only used up to its first comma when that much makes sense on its own. */
export function shortest(max: number, ...lines: (string | undefined)[]): string | undefined {
  for (const l of lines) if (l && l.length <= max) return l;
  for (const l of lines) { const head = l && /^([^,;:(]{8,})[,;:(]/.exec(l)?.[1].trim(); if (head && head.length < max && head.split(' ').length >= 3) return `${head}.`; }
  return undefined;
}

/** The answer as a fact: somebody says so. Another answer is another fact, so an old one never lingers behind the same name. */
export function yoursAsEvidence(a: Asset, y: Yours): Evidence {
  return { id: evidenceId(a, `yours:${y.all}`, 0), studio: 'footage', kind: 'copy', roles: ['context', 'hook'], claim: `You said about these clips: “${y.all}”`, basis: 'quoted', source: { assetId: a.id, t0: 0, t1: 0, quote: y.all }, strength: 0.7, context: [], data: {} };
}
