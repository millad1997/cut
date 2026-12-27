/**
 * Recurring video ideas CUT knows how to turn into an edit. A report names a trend in its own words; matching it to one
 * of these groups variations together and says what the edit would need from this project's own material.
 */
import type { Archetype, Project } from '@cut/core';

/** What this project's own source can show. Read from evidence, never from the trend. */
export interface Facts { analysed: boolean; website: boolean; footage: boolean; action: boolean; attempt: boolean; comparison: number; payoff: boolean; reaction: boolean; speech: boolean; detail: boolean; situation: boolean; price: boolean }
export function factsOf(p: Project): Facts {
  const e = Object.values(p.evidence), role = (...r: string[]) => e.some((x) => x.roles.some((k) => r.includes(k))), kind = (...k: string[]) => e.some((x) => k.includes(x.kind));
  const website = p.sites.length > 0 || Object.keys(p.captures).length > 0 || e.some((x) => x.studio === 'website');
  const footage = e.some((x) => x.studio === 'footage') || Object.values(p.assets).some((a) => a.origin === 'import' && a.kind === 'video');
  return {
    analysed: e.length > 0, website, footage, action: kind('interaction', 'action'), attempt: role('attempt', 'failure', 'correction'), comparison: e.filter((x) => x.kind === 'comparison').length,
    payoff: role('payoff', 'proof'), reaction: kind('reaction') || role('reaction'), speech: kind('speech'), detail: kind('state', 'visual', 'interaction', 'action'), situation: role('problem', 'setup') || kind('interaction', 'speech'),
    price: e.some((x) => /[£$€]\s?\d|\b(price|cost|costs|per month|free|discount)\b/i.test(x.claim)),
  };
}
type Fit = [fit: number, why: string];
export interface Format {
  id: string; name: string; idea: string; match: RegExp;
  archetypes: Partial<Record<Archetype, number>>;
  fit(f: Facts): Fit; website: string; footage: string;
}
const needs = (ok: boolean, good: Fit, bad: Fit): Fit => (ok ? good : bad);

export const FORMATS: Format[] = [
  { id: 'familiar', name: 'Name a familiar situation first', idea: 'Open on a situation the intended viewer recognises before explaining anything.',
    match: /\b(relatab\w+|familiar situations?|call ?outs?|pov\b|when you(['’]re| are)?\b|that friend who|if you('ve| have)? ever|we['’]ve all)/i,
    archetypes: { recognition: 1, anecdote: 0.7, funny: 0.7, 'question-answer': 0.55, founder: 0.5, reaction: 0.5 },
    fit: (f) => needs(f.situation, [0.75, 'The source shows a situation or a problem a specific viewer would recognise.'], [0.4, 'The source does not state a problem or situation clearly enough to open on.']),
    website: 'Open on the problem as the viewer meets it, then show the product action.', footage: 'Start with the line that makes the intended viewer feel recognised.' },
  { id: 'constraint', name: 'One challenge under a visible constraint', idea: 'Set a condition, attempt it, and show the real outcome including a miss.',
    match: /\b(challenges?|constraints?|under \$?\d+|only \d+|without (using|spending)|in (one|under a) (minute|hour|day)|on a budget of)\b/i,
    archetypes: { challenge: 1, 'attempt-outcome': 0.9, demonstration: 0.6, tutorial: 0.45, 'outcome-first': 0.45 },
    fit: (f) => needs((f.action || f.attempt) && f.payoff, [0.75, 'The source shows an action and what came of it, so the outcome can be shown honestly.'], [0.3, 'The source has no attempt with a visible outcome, so a challenge would have to be made up.']),
    website: 'Try one product action under a visible constraint and show the actual result.', footage: 'State the condition before the attempt and keep the real reaction.' },
  { id: 'reveal', name: 'Tight crop, then a wider reveal', idea: 'Start on one surprising detail in a close-up and widen to the full picture that explains it.',
    match: /\b(tight crop|crop(ped)?\b.{0,40}\bclose|close[- ]?up\b.{0,60}\b(wide|reveal|full)|zoom(ing|s)? out|wider (frame|shot|reveal)|not right now,? honey|full picture)/i,
    archetypes: { 'outcome-first': 0.8, discovery: 0.9, reaction: 0.85, funny: 0.75, demonstration: 0.6, moment: 0.6, comparison: 0.5 },
    fit: (f) => needs(f.detail, [0.65, 'The source has a picture that can open on one detail and widen without changing its meaning.'], [0.25, 'The source has no picture with a detail that a wider frame would explain.']),
    website: 'Start on the surprising detail, then reveal the full screen that explains it.', footage: 'Open on one person’s reaction and widen to show the cause.' },
  { id: 'then-now', name: 'Then and now', idea: 'Match an earlier version with the present one so the change is the story.',
    match: /\b(then (and|vs\.?|versus) now|past[- ]to[- ]present|throwback|old photos?|years? ago|before (and|&|vs\.?|\/) ?after|baby faces?|glow[- ]?up|transformation|used to (look|be))\b/i,
    archetypes: { comparison: 1, 'attempt-outcome': 0.8, founder: 0.6, anecdote: 0.4 },
    fit: (f) => needs(f.comparison > 0 || (f.attempt && f.payoff), [0.7, 'The source holds a genuine earlier and later state to match.'], [0.2, 'The source has no real earlier version, and CUT will not stage one.']),
    website: 'Match-cut two genuine states of the product.', footage: 'Align an early attempt with the finished take.' },
  { id: 'four-versions', name: 'One subject in four versions', idea: 'Show the same subject across four seasons or uses in quick succession.',
    match: /\b(four seasons|(all )?4 seasons|spring,? summer|\d+ (looks|versions|outfits|styles) (of|in|for)|one (girl|person|outfit),)/i,
    archetypes: { comparison: 0.6, discovery: 0.4 },
    fit: (f) => needs(f.comparison >= 4, [0.6, 'The source has four verified variations to show.'], [0.12, 'It needs four genuine variations of one subject, and the source does not have them.']),
    website: 'Compare four verified use cases.', footage: 'Use seasonal framing only when the recordings really span it.' },
  { id: 'steps', name: 'A promise of steps to copy', idea: 'Say what the viewer will be able to do, then show each step.',
    match: /\b(tutorials?|how[- ]to|step[- ]by[- ]step|hacks?|tips (for|to)|recipes?|guides?|teach(es|ing)?)\b/i,
    archetypes: { tutorial: 1, demonstration: 0.85, 'attempt-outcome': 0.5 },
    fit: (f) => needs(f.action && f.payoff, [0.65, 'The source shows real steps and what they lead to.'], [0.25, 'The source does not show enough steps for someone to copy.']),
    website: 'Name the result, then show the shortest real path to it.', footage: 'Name the result, then keep the hands and the steps in view.' },
  { id: 'question', name: 'Open with a question', idea: 'Open with a question the viewer wants settled and answer it on screen.',
    match: /\b(curiosity (question|gap)|opens? (on|with) a question|guess (the|what)|did you know|quiz|which (one|is))\b/i,
    archetypes: { 'question-answer': 1, discovery: 0.6, disagreement: 0.7, tutorial: 0.4 },
    fit: (f) => needs(f.payoff, [0.6, 'The source contains an answer that can be shown.'], [0.25, 'The source has no clear answer to pay off a question.']),
    website: 'Ask what the screen is about to settle, then show it settle.', footage: 'Start with the question as it was asked and keep the complete answer.' },
  { id: 'result-first', name: 'Result first', idea: 'Open on the result, then show how it happened.',
    match: /\b(result first|payoff first|end result|final (result|look)|hands[- ]on|product in (someone['’]s )?hands?|unbox\w*|reveal(ing|s)?)\b/i,
    archetypes: { 'outcome-first': 1, comparison: 0.6, demonstration: 0.6, 'attempt-outcome': 0.6 },
    fit: (f) => needs(f.payoff, [0.6, 'The source shows a finished result that can open the cut.'], [0.2, 'The source never shows a finished result.']),
    website: 'Open on the finished screen, then go back one step.', footage: 'Open on the finished result, then show the attempt.' },
  { id: 'reaction', name: 'A real reaction', idea: 'Let someone’s unprompted reaction carry the point.',
    match: /\b(reactions?|reacting|duets?|stitch(es)?|blind (test|taste)|surpris(e|ed|ing) (someone|my|a))\b/i,
    archetypes: { reaction: 1, funny: 0.7, moment: 0.7 },
    fit: (f) => needs(f.reaction, [0.7, 'The footage holds a genuine reaction.'], [0.12, 'There is no real reaction in the source, and CUT will not fake one.']),
    website: 'Use only with a filmed reaction to the real product.', footage: 'Keep the reaction whole, with the silence before it.' },
  { id: 'diary', name: 'A day or routine', idea: 'Follow one person through a day or a routine.',
    match: /\b(day in (the|my) life|vlog(mas)?|routine|sunday reset|morning (routine|with)|get ready with me|grwm|week in)\b/i,
    archetypes: { anecdote: 0.6, moment: 0.5, founder: 0.5 },
    fit: (f) => needs(f.footage && f.speech && !f.website, [0.5, 'The recordings follow a person, which a routine needs.'], [0.15, 'The source does not follow one person through a day.']),
    website: 'Does not suit a screen recording on its own.', footage: 'Keep the order of the day.' },
  { id: 'sound-led', name: 'A borrowed sound', idea: 'The post depends on a specific song or clip that others are using.',
    match: /\b(audio|sound|song|lip[- ]?sync\w*|danc(e|es|ing)|chorus|lyrics?|remix|beat drop|track|interview clip|soundbite)\b/i,
    archetypes: {},
    fit: () => [0.1, 'It depends on someone else’s recording. CUT has no rights to it, so use the clean mix and add the sound inside the app if you want it.'],
    website: 'Deliver a clean mix and add the sound in the app.', footage: 'Deliver a clean mix and add the sound in the app.' },
];
export const formatOf = (text: string): Format | null => FORMATS.find((f) => f.match.test(text)) ?? null;
export const formatById = (id: string): Format | undefined => FORMATS.find((f) => f.id === id);
