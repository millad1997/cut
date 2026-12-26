/** The footage studio: what could be made from these recordings, which three to make first, and how each one is directed. */
import type { Archetype, Destination, Evidence, Platform, StoryIdea, Studio, StudioContext } from '@cut/core';
import { hashString } from '@cut/core';
import { dedupeIdeas, factsFrom, guardLine, writeLines } from '@cut/director';
import { direct, quote } from './direct.ts';
import { named, whyQuestion } from './direct-arc.ts';
import { imperative } from './direct-talk.ts';
import { clock, materialOf, plain, upper } from './material.ts';
import { findStories, punch, raises, type Found, type Story } from './stories.ts';
import { shortest } from './yours.ts';

const WANTED = 6;

export const studio: Studio = {
  id: 'footage',
  async propose(ctx) {
    ctx.onProgress({ stage: 'ideas', label: 'Reading what was said and seen', progress: 0.1 });
    const m = await materialOf(ctx), found = findStories(m), evidence: Record<string, Evidence> = { ...Object.fromEntries(found.evidence.map((e) => [e.id, e])), ...ctx.project.evidence };
    const ideas = found.stories.flatMap((s) => ideasFrom(s, evidence));
    const ranked = dedupeIdeas(ideas, { max: WANTED, evidence }), good = ranked.filter((i) => i.status !== 'rejected');
    // Titles and share lines may be worded better by the writer; every suggestion is checked against the evidence.
    for (const [n, i] of good.entries()) {
      ctx.onProgress({ stage: 'ideas', label: `Wording “${i.title}”`, progress: 0.3 + (0.6 * n) / good.length });
      if (!ctx.writer) break;
      const facts = factsFrom(i.evidence.map((id) => evidence[id]).filter((e) => !!e));
      const w = await writeLines(ctx, { facts, idea: i, candidates: 3, lines: [{ id: 'share', purpose: 'what someone would type when they send this video to one particular friend', fallback: i.shareLine, maxChars: 90 }] });
      i.shareLine = w[0]; i.writer = w.report.some((r) => r.engine !== 'rules') ? w.report.find((r) => r.engine !== 'rules')!.engine : 'rules';
    }
    const aside = found.aside.map((a): StoryIdea => blank(`aside${a.assetId}${a.t0}`, { title: `A passage at ${clock(a.t0)} was left out`, archetype: 'moment', hook: '', sourceNote: `${m.assets[a.assetId]?.name ?? 'Recording'}, ${clock(a.t0)} to ${clock(a.t1)}`, status: 'rejected', rejectedReason: `${a.why} CUT does not use it anywhere.` }));
    if (good.length < WANTED) ctx.onProgress({ stage: 'ideas', label: shortfall(found, good.length), progress: 0.95 });
    return [...ranked, ...aside];
  },

  pick(ctx, ideas) {
    const usable = ideas.filter((i) => i.status !== 'rejected'), places = ctx.project.brief.platforms, out: { ideaId: string; destination: Destination; why: string }[] = [];
    let best = -1, chosen: StoryIdea[] = [];
    // Every way to give each place its own idea; the lists are short.
    const search = (k: number, sofar: StoryIdea[], score: number) => {
      if (k === places.length || sofar.length === usable.length) { if (score > best) { best = score; chosen = sofar; } return; }
      for (const i of usable) if (!sofar.includes(i)) search(k + 1, [...sofar, i], score + i.score.total + SUITS[places[k]][i.archetype]! * 0.35 - (sofar.some((x) => x.archetype === i.archetype) ? 0.12 : 0));
    };
    search(0, [], 0);
    chosen.forEach((i, k) => out.push({ ideaId: i.id, destination: places[k], why: WHY[i.archetype] ?? 'A complete moment that stands on its own.' }));
    // Fewer stories than places: the strongest one is told again, directed differently.
    for (let k = chosen.length; k < places.length && chosen.length; k++) out.push({ ideaId: chosen[k % chosen.length].id, destination: places[k], why: 'The recordings hold fewer stories than places, so this one is directed a second way.' });
    return out;
  },

  direct: (ctx, idea, o) => direct(ctx, idea, o),
};

const rate = (o: Partial<Record<Archetype, number>>, rest: number) => new Proxy(o, { get: (t, k) => (k in t ? t[k as Archetype] : rest) }) as Record<Archetype, number>;
/** Where a kind of story is a reasonable first try. Starting points, not findings. */
const SUITS: Record<Platform, Record<Archetype, number>> = {
  tiktok: rate({ 'attempt-outcome': 1, disagreement: 1, challenge: 0.9, reaction: 0.8, funny: 0.8, anecdote: 0.75 }, 0.4),
  reels: rate({ comparison: 1, anecdote: 0.95, reaction: 0.85, funny: 0.8, moment: 0.7, 'question-answer': 0.7 }, 0.4),
  shorts: rate({ demonstration: 1, tutorial: 1, 'question-answer': 0.9, comparison: 0.6 }, 0.4),
};
const WHY: Partial<Record<Archetype, string>> = {
  'attempt-outcome': 'Tries, wrong guesses and an outcome hold attention in order.', comparison: 'The before and after can be judged by ear or eye in seconds.', demonstration: 'It answers one question step by step.', disagreement: 'Two people hold different views and one of them gives a reason.',
  anecdote: 'It is a complete story with a turn and an ending.', tutorial: 'Someone can do this at home after watching.', 'question-answer': 'One clear question gets one clear answer.', reaction: 'The reaction is real and easy to share.',
};

const blank = (key: string, o: Partial<StoryIdea>): StoryIdea => ({ id: `idea_${hashString(key).slice(0, 8)}`, studio: 'footage', title: '', archetype: 'moment', hook: '', firstFrame: '', viewer: '', payoff: '', shareLine: '', whyWatch: '', sourceNote: '', evidence: [], beats: [], score: { total: 0, parts: {} }, evergreen: true, status: 'proposed', writer: 'rules', ...o });

function shortfall(f: Found, n: number): string {
  if (!n) return 'Nothing in these recordings makes a complete story yet. Longer clips, or clips with speech or a repeated try, would help.';
  const weak = f.stories.filter((s) => s.weak).length, aside = f.aside.length;
  return `${n === 1 ? 'One idea is' : `${n} ideas are`} strong enough. ${[weak ? `${weak} more ${weak === 1 ? 'passage is' : 'passages are'} too thin to stand alone` : '', aside ? `${aside} ${aside === 1 ? 'was' : 'were'} left out because somebody asked` : ''].filter(Boolean).join(', and ') || (n === 1 ? 'The rest of the recording belongs to the same story' : 'The rest of the recording repeats them')}.`;
}

export function ideasFrom(s: Story, evidence: Record<string, Evidence>): StoryIdea[] {
  const ids = [...new Set([...s.beats.map((b) => b.evidenceId), ...s.inserts.map((i) => i.evidenceId), ...(s.extra ?? [])])], first = s.beats[0], last = s.beats[s.beats.length - 1], quoteOf = (id: string) => evidence[id]?.source.quote;
  const say = (role: Story['beats'][number]['role']) => s.beats.find((b) => b.role === role && b.kind === 'say'), beat = (b: Story['beats'][number]) => ({ role: b.role, evidenceId: b.evidenceId, line: b.lines.map((l) => l.text).join(' '), note: evidence[b.evidenceId]?.claim ?? '' });
  const files = s.assetIds.length, note = `${files > 1 ? `${files} clips` : 'One recording'}, ${clock(first.t0)} to ${clock(last.t1)}`;
  const base = (key: string, o: Partial<StoryIdea>) => blank(`${s.key}:${key}`, { title: s.title, archetype: s.archetype, sourceNote: note, evidence: ids, beats: s.beats.map(beat), score: { total: s.strength, parts: { story: s.strength } }, ...(s.weak && { status: 'rejected' as const, rejectedReason: s.weak }), ...o });

  if (s.shape === 'arc') {
    const problem = say('problem'), button = say('button'), reaction = say('reaction'), test = say('setup'), ruled = say('correction'), cost = button?.lines.find((l) => l.tags.has('number')), right = s.suspects.find((x) => x.right), wrong = s.suspects.filter((x) => !x.right), q = whyQuestion(problem?.lines[0].text ?? ''), heard = evidence[s.payoffId]?.kind === 'comparison';
    const bought = s.beats.some((b) => b.lines.some((l) => /\b(?:bought|spent|paid|ordered)\b/i.test(l.text))), hums = /\bhum\b/.test(evidence[s.payoffId]?.claim ?? '');
    const viewer = 'Someone who has blamed the wrong thing before finding the real one', share = bought && wrong.length ? 'Check the small thing before you buy the big one.' : wrong.length ? 'Check the simple thing first.' : 'This is what mine does too.';
    const main = base('arc', { hook: cost ? quote(cost.text) : quote(problem?.lines[0].text ?? s.premise), firstFrame: heard ? 'The fault plays while the person who has it listens' : 'The person describes the problem', viewer, payoff: button ? plain(button.lines[button.lines.length - 1].text) : 'It works at the end', shareLine: share, whyWatch: 'Each wrong guess makes you want to know what it really was' });
    const out = [main];
    const what = hums ? 'hum' : 'noise', tested = test && plain(test.lines[0].text.replace(/^(?:okay|so|alright),? /i, ''));
    if (heard) out.push(base('compare', {
      archetype: 'comparison', title: tested ? upper(tested) : 'Before and after, at the same level', hook: `Hear the ${what}. Then hear it gone.`, firstFrame: 'The sound people want, before any explanation', viewer: 'Anyone who can hear the difference and wonders what caused it',
      payoff: tested ? `${upper(tested)}, without the ${what}` : `The same passage, without the ${what}`, shareLine: 'Listen to this with headphones.', whyWatch: 'The difference can be judged by ear in seconds', beats: s.beats.filter((b) => b.kind !== 'say' || ['turn', 'setup', 'reaction'].includes(b.role)).map(beat), variationOf: main.id,
    }));
    const denied = ruled?.lines.find((l) => l.not);
    if (right && wrong.length >= 2) out.push(base('steps', {
      archetype: 'demonstration', title: q ?? (denied ? plain(denied.text) : `What it was: ${named(right.text).toLowerCase()}`), hook: q ?? quote(problem?.lines[0].text ?? s.premise), firstFrame: 'One complete sentence about what it was not', viewer: 'Someone with the same fault who wants to know where to look first',
      payoff: `It was ${named(right.text).replace(/^T/, 't')}`, shareLine: `${wrong.map((x) => `${named(x.text)}?`).join(' ')} ${wrong.length === 2 ? 'Neither.' : 'None of those.'}`, whyWatch: 'It answers one question by ruling things out', variationOf: main.id,
    }));
    const relief = reaction?.lines[reaction.lines.length - 1].text ?? '';
    if (reaction && heard) out.push(base('reaction', {
      archetype: 'reaction', title: plain(relief), hook: quote(relief), firstFrame: 'A face, before the reason for it is known', viewer: 'People who like the moment something finally works', payoff: plain(reaction.lines[0].text),
      shareLine: 'That face when it finally works.', whyWatch: 'The relief is real and you hear what caused it', beats: s.beats.filter((b) => b.role !== 'attempt').map(beat), variationOf: main.id,
    }));
    // Hooks made by rule still have to be supported; the plain quotation is the fallback.
    for (const i of out) if (!guardLine(i.hook, factsFrom(ids.map((id) => evidence[id]).filter((e) => !!e))).ok) i.hook = quote(problem?.lines[0].text ?? s.premise);
    return out;
  }
  if (s.shape === 'tries') {
    const still = evidence[s.payoffId]?.data.stillBefore === true, payoff = still ? 'A part that stayed still the first time moves in the last try' : evidence[s.payoffId]?.claim ?? '', facts = factsFrom(ids.map((id) => evidence[id]).filter((e) => !!e));
    // The owner's sentence goes in front of what CUT can say by itself, as long as it is one people read in a breath.
    const own = s.yours && shortest(100, s.yours.what, s.yours.goal), sent = (line: string) => (own && guardLine(own, facts).ok ? `${own} ${line}` : line), hook = guardLine(s.premise, facts).ok ? s.premise : s.measured ?? s.premise;
    const main = base('tries', { hook, firstFrame: 'The first try begins', viewer: 'People who like watching something get worked out', payoff, shareLine: sent('Watch what one small change does.'), whyWatch: 'You see both tries and the one change between them' });
    if (!s.beats.some((b) => b.attempt)) return [{ ...main, viewer: 'People who like to watch it happen', firstFrame: 'The liveliest moment', shareLine: sent('All of it, in order.'), whyWatch: 'It shows the order things happened in' }];
    return [main, base('side', {
      archetype: 'comparison', title: 'Both tries at once', hook: 'They start the same way.', firstFrame: 'The last moment of the last try', viewer: 'People who look for the difference', payoff,
      shareLine: sent('Spot what changed.'), whyWatch: 'Two tries run side by side from the same start', beats: s.beats.filter((b) => b.role !== 'setup').map(beat), variationOf: main.id,
    })];
  }
  const asked = s.beats.find((b) => b.role === 'setup'), paid = s.beats.find((b) => b.evidenceId === s.payoffId)!, told = s.beats.filter((b) => b.role !== 'setup'), step = told.flatMap((b) => b.lines).find((l) => l.tags.has('instruction'));
  // What people send is the line itself; who it is for is whoever has asked the same question.
  const good = told.filter((b) => !b.skip).flatMap((b) => b.lines).filter((l) => l.w1 - l.w0 >= 4 && l.text.length <= 80 && !raises(l) && !l.unsure.length).sort((a, b) => punch(b) - punch(a));
  // An argument is named after the answer, never after the belief it takes apart. What people send adds something to the title and leaves the ending alone.
  const title = s.archetype === 'disagreement' ? plain(good.find((l) => l.speaker !== asked?.lines[0].speaker)?.text ?? s.title) : s.title, open = s.archetype === 'disagreement' || s.archetype === 'tutorial' ? good : good.filter((l) => !paid.lines.includes(l) && !last.lines.includes(l)), other = (open.length ? open : good).find((l) => plain(l.text) !== title), sent = other ? quote(other.text) : '', asker = asked && /\?$/.test(s.premise) ? `Anyone who would ask ${quote(s.premise)}` : 'People who know this situation';
  const words: Partial<Record<Archetype, [viewer: string, share: string, why: string]>> = {
    disagreement: ['People who have heard this repeated and never checked', sent, 'Two people disagree and one gives a reason'], tutorial: ['Someone who is about to do this themselves', step ? `${imperative(step.text) ?? plain(step.text)}.` : sent, 'You can try it straight away'],
    anecdote: [asker, sent, 'You want to know what happened next, and so does the person asking'], 'question-answer': [asker, sent, 'One question gets a real answer'], moment: [asker, sent, 'It is a complete thought in under a minute'],
  };
  const [viewer, shareLine, whyWatch] = words[s.archetype] ?? words.moment!, lines = told.flatMap((b) => b.lines);
  // "Give me one tip" is how the lesson was asked for; what people want to read is the lesson.
  const advice = s.archetype === 'tutorial' ? lines.filter((l) => l.tags.has('instruction')).flatMap((l) => imperative(l.text) ?? []).slice(0, 3) : [], hook = s.archetype === 'tutorial' && asked?.lines.some((l) => l.tags.has('ask')) ? `${plain(lines[0].text)}.` : s.premise.endsWith('?') ? s.premise : quote(s.premise);
  return [base('talk', { title, hook, firstFrame: 'The person who tells it, mid-sentence', viewer, payoff: advice.length ? advice.join('. ') : plain(quoteOf(paid.evidenceId) ?? paid.lines.map((l) => l.text).join(' ')), shareLine, whyWatch, sourceNote: `${asked ? 'Question and answer' : 'One speaker'}, ${clock(first.t0)} to ${clock(last.t1)}` })];
}
export async function understand(ctx: StudioContext): Promise<Found> { return findStories(await materialOf(ctx)); }
