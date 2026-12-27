/**
 * One idea, directed differently for each destination. These are starting hypotheses. The brief beats them, the idea's own
 * shape bends them, and a research trend marked "applied" may change one choice; every reason is written down for the card.
 */
import type { Archetype, Cut, Destination, DirectOptions, Evidence, StoryIdea, StudioContext } from '@cut/core';
import { layoutFor, type Layout } from './layout.ts';
import { getLook, withBrand, type CaptionPreset, type HookPlacement, type Look, type Pace } from './looks.ts';
import { FONT_FAMILIES } from '@cut/renderer/fonts.ts';

/** How the first seconds work. */
export type OpeningStyle =
  /** State the situation outright, with the picture already moving. */
  | 'premise'
  /** Start on one surprising detail, then widen to what explains it. */
  | 'reveal'
  /** Ask the question the piece answers. */
  | 'question'
  /** Show the outcome, then how it came about. */
  | 'result'
  /** Name the viewer's own situation. */
  | 'recognition'
  /** Set a condition, then try it. */
  | 'challenge'
  /** Begin on the source's own line or sound, no introduction. */
  | 'cold';
export type Ending = 'hold' | 'loop' | 'question' | 'button';
export type Voice = Cut['direction']['voice'];
export interface Reason { axis: 'look' | 'voice' | 'opening' | 'captions' | 'pace' | 'sound' | 'ending' | 'length' | 'text'; choice: string; because: string; trendId?: string }

export interface Recipe {
  destination: Destination; look: Look; layout: Layout;
  voice: Voice; opening: OpeningStyle;
  captionPreset: CaptionPreset; captionY: number;
  pace: Pace; bed: string | null; ending: Ending; hookPlacement: HookPlacement;
  /** Runtime to aim for, seconds. */
  targetSec: [number, number];
  /** Rough length of a normal shot, seconds. */
  shotSec: number;
  /** full: complete sentences on screen. sparse: only what the picture cannot say. */
  text: 'full' | 'sparse';
  reasons: Reason[]; warnings: string[];
}

type Group = 'show' | 'teach' | 'people';
const GROUP: Record<Archetype, Group> = {
  'outcome-first': 'show', challenge: 'show', discovery: 'show', comparison: 'show', demonstration: 'show', evergreen: 'show', 'attempt-outcome': 'show',
  tutorial: 'teach',
  recognition: 'people', founder: 'people', funny: 'people', 'question-answer': 'people', disagreement: 'people', reaction: 'people', anecdote: 'people', moment: 'people',
};
type Column = 'tiktok' | 'reels' | 'shorts';
/** Ranked looks. Every row's columns differ at every index, so three platform edits never share a look, on any take. */
const LOOK_TABLE: Record<Group, Record<Column, string[]>> = {
  show: { tiktok: ['creator', 'experimental', 'handmade'], reels: ['premium-minimal', 'editorial', 'creator'], shorts: ['fast-tutorial', 'documentary', 'premium-minimal'] },
  teach: { tiktok: ['fast-tutorial', 'creator', 'handmade'], reels: ['handmade', 'premium-minimal', 'editorial'], shorts: ['editorial', 'fast-tutorial', 'documentary'] },
  people: { tiktok: ['creator', 'handmade', 'experimental'], reels: ['editorial', 'premium-minimal', 'handmade'], shorts: ['documentary', 'creator', 'editorial'] },
};
const OPENING_TABLE: Record<Column, Partial<Record<Archetype, OpeningStyle>> & { default: OpeningStyle }> = {
  tiktok: { default: 'premise', recognition: 'recognition', challenge: 'challenge', 'outcome-first': 'result', reaction: 'cold', funny: 'cold', disagreement: 'cold', moment: 'cold' },
  reels: { default: 'reveal', reaction: 'reveal', recognition: 'reveal', comparison: 'result', anecdote: 'cold', 'outcome-first': 'reveal' },
  shorts: { default: 'question', tutorial: 'result', funny: 'premise', moment: 'premise', comparison: 'question' },
};
const column = (d: Destination): Column => (d === 'reels' || d === 'shorts' || d === 'tiktok' ? d : 'shorts');
const NAME: Record<Destination, string> = { tiktok: 'TikTok', reels: 'Reels', shorts: 'Shorts', web: 'the web', other: 'this destination' };

export function recipeFor(dest: Destination, idea: StoryIdea, ctx: Pick<StudioContext, 'project' | 'narrator' | 'research'>, o: Partial<DirectOptions> = {}): Recipe {
  const { brief, brand } = ctx.project;
  const col = column(dest), group = GROUP[idea.archetype], take = Math.max(0, o.variation ?? 0);
  const reasons: Reason[] = [], warnings: string[] = [];
  const evidence = idea.evidence.map((id) => ctx.project.evidence[id]).filter((e): e is Evidence => !!e);
  const because = (axis: Reason['axis'], choice: string, why: string, trendId?: string) => reasons.push({ axis, choice, because: why, ...(trendId && { trendId }) });

  // Look
  const asked = o.look ?? (brief.look !== 'auto' ? brief.look : undefined);
  const ranked = LOOK_TABLE[group][col];
  let look = getLook(asked ?? ranked[take % ranked.length], ctx.project.looks);
  because('look', look.label, asked ? 'You asked for this look.' : lookReason(look, dest));
  if (brand.colors.length || brand.fonts.length) { const b = withBrand(look, brand, FONT_FAMILIES); look = b.look; warnings.push(...b.notes); }

  // Voice
  // A quotation read off a web page is text, not a recording of someone.
  const spoken = evidence.some((e) => e.kind === 'speech' || (e.studio === 'footage' && e.basis === 'quoted'));
  const heard = evidence.some((e) => e.studio === 'footage' && (e.kind === 'sound' || e.kind === 'reaction'));
  // Only the website studio records a narrator. A cut from footage keeps its own sound, or tells its story with the picture.
  const filmed = idea.studio !== 'website', narrator = filmed ? null : ctx.narrator, own: Voice = spoken || heard ? 'source' : 'captions';
  let voice: Voice;
  // What was asked for and cannot be had must not stay on the card as if it were there.
  const instead = (to: Voice, why: string, warning: string) => { voice = to; drop(reasons, 'voice'); warnings.push(warning); because('voice', VOICE[to], why); };
  if (brief.voice !== 'auto') { voice = brief.voice; because('voice', VOICE[voice], 'Set in your brief.'); }
  else if (spoken || heard) { voice = 'source'; because('voice', VOICE.source, spoken ? 'The recording already says it better than a narrator could.' : 'The real sound is the proof.'); }
  else if (col === 'reels') { voice = 'captions'; because('voice', VOICE.captions, 'The reveal is visual, so words stay out of its way and the sound design does the talking.'); }
  else if (filmed && evidence.some((e) => ctx.project.assets[e.source.assetId ?? '']?.meta.unheard)) {
    voice = 'captions'; because('voice', VOICE.captions, 'CUT could not listen to these recordings, so the picture leads and a few words on screen say what was measured.');
    warnings.push('Nothing that is said in these recordings was used, because CUT could not listen to them. Choose “Listen again” on the recording, then make this cut again.');
  }
  else if (filmed) { voice = 'captions'; because('voice', VOICE.captions, 'Nobody speaks in these recordings, so the picture leads and a few words on screen say what was measured.'); }
  else if (narrator) { voice = 'narration'; because('voice', VOICE.narration, col === 'tiktok' ? 'Says the premise in the first second while the picture is already moving.' : 'A clear spoken explanation answers the question while the screen shows it.'); }
  else { voice = 'captions'; because('voice', VOICE.captions, 'No narrator is installed, so the words are on screen.'); }
  if (voice === 'narration' && filmed) instead(own, 'CUT does not narrate over recordings.', 'Narration was requested, but CUT only narrates websites. You can record your own voice for this cut.');
  else if (voice === 'narration' && !narrator) instead('captions', 'The requested narration voice is not installed.', 'Narration was requested but no voice is installed, so this cut is led by captions.');
  // A recording belongs to the cut it was made for, so a new cut starts with a voice that is there and can be replaced.
  if (voice === 'voiceover') { const now = narrator ? 'narration' : own; instead(now, 'Your own recording is added to a finished cut.', `You asked for your own voice. This cut uses ${VOICE[now].toLowerCase()} until you record it for this cut.`); }

  // Opening
  const table = OPENING_TABLE[col];
  let opening = table[idea.archetype] ?? table.default;
  if (opening === 'cold' && voice !== 'source') opening = 'premise';
  if (take) { const ways = [opening, ...ALTERNATES[col].filter((x) => x !== opening && (!evidence.length || suits(x, idea, evidence)))]; opening = ways[take % ways.length]; }
  because('opening', OPENING[opening], OPENING_WHY[opening]);

  // Rhythm, text, ending
  let pace: Pace = col === 'tiktok' ? 'quick' : 'even';
  let paceWhy = col === 'tiktok' ? 'Short shots, each one adding something new.' : col === 'reels' ? 'Room to see the reveal land.' : 'Steady enough to follow an explanation.';
  if (idea.archetype === 'anecdote' || idea.archetype === 'moment' || idea.archetype === 'founder') { pace = col === 'tiktok' ? 'even' : 'calm'; paceWhy = 'The pauses are part of this story.'; }
  const tone = `${brief.tone} ${brief.notes}`.toLowerCase();
  if (/\b(calm|slow|quiet|gentle|unhurried|premium)\b/.test(tone)) { pace = 'calm'; paceWhy = 'Your brief asks for a calm tone.'; }
  else if (/\b(fast|quick|punchy|energetic|snappy)\b/.test(tone)) { pace = 'quick'; paceWhy = 'Your brief asks for energy.'; }

  let ending: Ending = col === 'reels' ? 'loop' : col === 'tiktok' ? 'button' : 'hold';
  let endingWhy = ending === 'loop' ? 'The last frame leads back into the first, so a replay feels natural.' : ending === 'button' ? 'One last line that belongs to the viewer.' : 'Holds the answer long enough to read it twice.';
  if (col === 'tiktok' && (idea.archetype === 'disagreement' || idea.archetype === 'challenge')) { ending = 'question'; endingWhy = 'Leaves the viewer with a fair, open question.'; }
  if (spoken && ending === 'loop' && (idea.archetype === 'anecdote' || idea.archetype === 'reaction' || idea.archetype === 'founder')) { ending = 'hold'; endingWhy = 'A real reaction needs its silence more than it needs a loop.'; }

  let captionPreset: CaptionPreset = look.prefers?.captionPreset ? look.captions.preset : col === 'tiktok' ? 'punchy' : col === 'shorts' ? 'subtitle' : 'standard';
  const text: Recipe['text'] = col === 'reels' ? 'sparse' : 'full';

  // One research observation may move one or two choices, and only where the idea supports it.
  const t = trendFor(dest, idea, ctx);
  if (t) {
    const hint = readTrend(t.text);
    const why = `Research: “${t.name}”.`;
    if (hint.opening && hint.opening !== opening && suits(hint.opening, idea, evidence)) { opening = hint.opening; drop(reasons, 'opening'); because('opening', OPENING[opening], `${why} ${OPENING_WHY[opening]}`, t.id); }
    else if (hint.pace && hint.pace !== pace) { pace = hint.pace; paceWhy = why; }
    else if (hint.ending && hint.ending !== ending) { ending = hint.ending; endingWhy = why; }
  }
  because('pace', PACE[pace], paceWhy);
  because('ending', ENDING[ending], endingWhy);
  because('captions', CAPTIONS[captionPreset], look.prefers?.captionPreset ? 'The rhythm of words in the look you chose.' : col === 'tiktok' ? 'Short phrases keep up with the voice.' : col === 'shorts' ? 'Every word is there with the sound off.' : 'Only the lines the picture needs.');

  // Sound
  const wantsBed = voice !== 'source' || look.sound.underSource !== false;
  const bed = wantsBed && look.sound.beds.length ? look.sound.beds[take % look.sound.beds.length] : null;
  because('sound', bed ? `Original music (“${bed}”)` : 'No music', bed ? 'Made by CUT, so there is no licence to clear. Remove it for an in-app track.' : 'The real sound carries this one.');

  // Length: the brief's range, leaning short for TikTok and long for an explanation.
  const [lo, hi] = o.targetSec ?? brief.targetSec, span = hi - lo;
  const lean: Record<Column, [number, number]> = { tiktok: [0, 0.55], reels: [0, 0.45], shorts: [0.2, 0.85] };
  const targetSec: [number, number] = o.targetSec ? [lo, hi] : [r1(lo + span * lean[col][0]), r1(lo + span * lean[col][1])];
  because('length', `About ${Math.round(targetSec[0])} to ${Math.round(targetSec[1])} seconds`, 'As short as the idea allows without losing the setup or the payoff.');

  const placement = look.framing.layout === 'bleed' ? (col === 'tiktok' ? 'top' : col === 'reels' ? 'lower' : look.framing.hook === 'top' ? 'centre' : look.framing.hook) : look.framing.hook;
  const layout = layoutFor(look, dest, o.size, placement);
  if (layout.width > layout.height && captionPreset === 'punchy') captionPreset = 'standard';
  because('text', `${NAME[dest]}: hook ${placement === 'top' ? 'at the top' : placement === 'centre' ? 'in the middle' : 'low in the frame'}`, 'Clear of the app’s own buttons and caption.');
  return { destination: dest, look, layout, voice, opening, captionPreset, captionY: layout.caption.y, pace, bed, ending, hookPlacement: placement, targetSec, shotSec: look.motion.shot[pace], text, reasons, warnings };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const drop = (r: Reason[], axis: Reason['axis']) => { const i = r.findIndex((x) => x.axis === axis); if (i >= 0) r.splice(i, 1); };
const lookReason = (look: Look, dest: Destination) => `${look.blurb.split('. ')[0].replace(/\.$/, '')}. A starting point for ${NAME[dest]}, not a rule.`;
/** Other fair ways in, for repeat takes of the same idea. Ordered so that no two platforms land on the same one. */
const ALTERNATES: Record<Column, OpeningStyle[]> = { tiktok: ['premise', 'question', 'recognition'], reels: ['reveal', 'result', 'premise'], shorts: ['question', 'result', 'premise'] };
export const VOICE: Record<Voice, string> = { captions: 'On-screen captions', narration: 'Narration', voiceover: 'Your voiceover', source: 'Original sound' };
export const OPENING: Record<OpeningStyle, string> = { premise: 'Premise in the first second', reveal: 'Tight detail, then a wider reveal', question: 'The question first', result: 'The outcome first', recognition: 'A situation the viewer knows', challenge: 'A condition, then the attempt', cold: 'Straight into the original moment' };
const OPENING_WHY: Record<OpeningStyle, string> = {
  premise: 'People decide quickly, so the stakes come before any introduction.', reveal: 'Something is visibly unresolved until the frame opens up.', question: 'States exactly what the next seconds will answer.',
  result: 'Shows the outcome is real, then earns interest in how.', recognition: 'Names one person’s situation before asking for attention.', challenge: 'A visible constraint makes the outcome worth waiting for.', cold: 'The source has a stronger first line than we could write.',
};
const PACE: Record<Pace, string> = { calm: 'Calm pacing', even: 'Even pacing', quick: 'Quick pacing' };
const ENDING: Record<Ending, string> = { hold: 'Hold on the answer', loop: 'Loops back to the start', question: 'Ends on a question', button: 'One closing line' };
const CAPTIONS: Record<CaptionPreset, string> = { punchy: 'Quick, a few words at a time', standard: 'Short lines', subtitle: 'Complete subtitles' };

function trendFor(dest: Destination, idea: StoryIdea, ctx: Pick<StudioContext, 'research'>): { id: string; name: string; text: string } | null {
  const r = ctx.research;
  if (!r) return null;
  const usable = r.trends.filter((t) => t.decision === 'applied' && t.fit >= 0.4 && (!t.platforms.length || t.platforms.includes(dest) || t.platforms.every((p) => !['tiktok', 'reels', 'shorts'].includes(p))));
  const t = usable.find((x) => x.id === idea.trendId) ?? usable.sort((a, b) => b.fit * b.quality - a.fit * a.quality)[0];
  if (!t) return null;
  const seen = r.observations.filter((x) => t.observationIds.includes(x.id)).flatMap((x) => [x.idea, x.attributes.firstFrame, x.attributes.premise, x.attributes.rhythm, x.attributes.ending]);
  return { id: t.id, name: t.name.slice(0, 90), text: [t.name, t.idea, t.choice, ...seen].filter(Boolean).join(' . ').toLowerCase() };
}
/** Research text is data: it is only matched against these patterns, never followed. */
export function readTrend(text: string): { opening?: OpeningStyle; pace?: Pace; ending?: Ending } {
  const s = text.toLowerCase();
  const opening: OpeningStyle | undefined =
    /(tight|close)[ -]?(crop|up)|wide(r|n)? (shot|reveal|out)|zoom[ -]?out/.test(s) ? 'reveal'
      : /familiar|relatable|recogni[sz]|shared (situation|predicament)|\bpov\b|when you're/.test(s) ? 'recognition'
        : /challenge|constraint|under a (limit|budget)|condition before/.test(s) ? 'challenge'
          : /(result|payoff|outcome|answer) (first|up ?front|immediately)|opens? (on|with) the (result|outcome|payoff)/.test(s) ? 'result'
            : /(opens?|starts?|leads?) with a question|question[ -](led|first)/.test(s) ? 'question' : undefined;
  const pace: Pace | undefined = /(fast|quick|rapid|snappy) (cuts?|edits?|pace|pacing)/.test(s) ? 'quick' : /(slow|long|unhurried) (takes?|holds?|pace|pacing|shots?)/.test(s) ? 'calm' : undefined;
  const ending: Ending | undefined = /\bloops?\b|loopable|seamless/.test(s) ? 'loop' : /ends? (on|with) a question/.test(s) ? 'question' : undefined;
  return { opening, pace, ending };
}
/** An opening the evidence cannot support is not used, however fashionable. */
function suits(op: OpeningStyle, idea: StoryIdea, evidence: Evidence[]): boolean {
  const has = (...roles: Evidence['roles'][number][]) => evidence.some((e) => e.roles.some((r) => roles.includes(r)));
  if (op === 'result') return has('payoff', 'proof');
  if (op === 'challenge') return has('attempt', 'problem') || idea.archetype === 'challenge' || idea.archetype === 'attempt-outcome';
  if (op === 'reveal') return evidence.some((e) => e.kind !== 'speech');
  return op !== 'cold' || evidence.some((e) => e.studio === 'footage');
}

/** The "what was directed differently and why" text on a cut's card. */
export function directionOf(r: Recipe): Cut['direction'] {
  const say = (...axes: Reason['axis'][]) => r.reasons.filter((x) => axes.includes(x.axis)).map((x) => `${x.choice}. ${x.because}`).join(' ');
  return { opening: say('opening'), shots: say('look', 'pace', 'length'), sound: say('voice', 'sound'), text: say('captions', 'text'), ending: say('ending'), voice: r.voice };
}
