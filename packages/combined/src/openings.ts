/**
 * Three ways into the same body, each exactly as long as the others: the person, the result, and one line large enough to read
 * without sound. One line is on screen at a time. What is quoted is also said, and a sentence that names nothing stands under
 * a few words that say what it is about.
 */
import { readingSec, type CutBuilder } from '@cut/director';
import { askedOn } from '@cut/website/story/propose.ts';
import { headline, stamp } from './labels.ts';
import { BEAT } from './script.ts';
import { pages, shade, titled, type Job } from './shots.ts';
import type { Speech } from './speech.ts';
import { contextOf, outcomeOf, quote } from './stories.ts';
import { Talk, type Shot } from './talk.ts';

export interface Way { kind: 'person' | 'result' | 'line'; label: string; hypothesis: string; build(b: CutBuilder, sec: number): void }
export interface Ways { handoff: number; specs: Way[]; used: Speech[]; /** The sentence the first opening ends on: what the body's first words follow. */ last: Speech | undefined }
/** Seconds the picture has before the voice comes in, where the voice is shorter than the opening. */
const BREATH = 0.4;

export function openingsFor(j: Job): Ways {
  const { b, bond, recipe, stage, shape } = j, final = j.film.last, { roles: r } = bond, page = askedOn(j.ctx.project), o = outcomeOf(bond, page?.asks ? page.text : null), gap = 0.2, own = (shape === 'test' && r.count) || null, P = r.problem, told = shape === 'answer' || shape === 'person';
  // A claim that is checked is heard the way it was made, mistake and correction included.
  const whole = own ? bond.troubles.find((t) => t.kind === 'corrected' && t.speech.line === own.line)?.speech ?? own : null;
  const spare = bond.speech.find((s) => !r.told.includes(s) && s !== r.count && !r.after.includes(s) && !s.leans && s.line.t1 - s.line.t0 < 4.5) ?? null, loop = j.length === 'loop' && r.turn ? r.turn : null;
  const lead = loop ?? whole ?? P[0] ?? spare;
  // The second sentence about the problem opens the body of a story told in order. In the others it may lead, as long as the
  // screen says what it is about.
  const claim = own?.correction ? null : own, second = !claim && !loop && !told && P.length === 2 ? P[1] : null, about = second?.leans ? contextOf(bond, second) : null;
  const measure = new Talk(b, bond, recipe, stage, j.ctx.project.brief.cleanup), long = (s: Speech) => measure.measure(s, { tail: gap, fresh: true, whole: s === whole }), text = j.own ?? (lead ? lead.text : o.short);
  const sec = lead ? long(lead) : 2.4, handoff = b.sec(b.frame(Math.min(5.6, Math.max(loop ? 1.6 : 2.2, sec, Math.min(sec + 0.45, readingSec(text) * 0.86 + 0.08))))), fits = (s: Speech | null | undefined) => (s && !s.correction && long(s) <= handoff + 0.02 ? s : null);
  const line = fits(claim) ?? fits(second && (!second.leans || about) ? second : null) ?? fits(P[0]) ?? fits(spare), quoted = loop ? null : fits(whole ? null : lead) ?? fits(P[0]);
  const lead0: Way['kind'] = loop ? 'person' : recipe.opening === 'question' || shape === 'product' ? 'line' : recipe.opening === 'result' || recipe.opening === 'reveal' ? 'result' : 'person', mine = (k: Way['kind']) => (k === lead0 ? j.own : null);
  const talkOn = (q: CutBuilder, s: Speech, until: number, shown: boolean) => {
    const t = new Talk(q, bond, recipe, stage, j.ctx.project.brief.cleanup, 0, j.removed);
    // As much of the quiet before the sentence as was recorded, and there is time for.
    t.wait(Math.floor(Math.max(0, Math.min(BREATH, until - long(s) - 0.05, s.line.gap - 0.16)) * 30) / 30);
    j.unseen.set(q, t);
    return { t, heard: t.say(s, { tail: gap, fresh: true, whole: s === whole, beat: BEAT.problem, evidenceId: j.ev(s).id, shown }) };
  };
  /** Where the page ends above the words, nothing of the person may show below it. */
  const under = (scene: 'start' | 'answer') => (j.film.framer.page ? j.film.titled(scene).box : undefined);
  const used: Speech[] = lead ? [lead] : [], specs: Way[] = [], hasFace = !!bond.reel.asset.video;

  if (lead && hasFace) specs.push({ kind: 'person', label: whole ? 'The claim first' : 'The person first', hypothesis: whole?.correction ? 'A person getting a number wrong and putting it right should hold people until the page settles it.' : whole ? 'Hearing the claim first gives people something to check against the page.' : 'A face saying what went wrong should keep more people past two seconds than a page does.', build: (q, until) => {
    // Something else than what is being said would be read against it, so then the words said are left to the subtitle file.
    const words = mine('person') ?? (whole || loop ? null : shape === 'punch' && !/^“/.test(j.idea.hook) ? j.idea.hook : lead.text), { t, heard } = talkOn(q, lead, until, !!words);
    const count = whole && bond.matches.find((m) => m.moment.kind === 'start'), word = whole?.correction ? heard.at(whole.correction.to) : null, turn = count && word ? word.t0 - 0.1 : null;
    const shots: Shot[] = turn ? [{ from: 0, to: turn, kind: 'face' }, { from: turn, to: until, kind: stage.tile ? 'both' : 'page' }] : [{ from: 0, to: until, kind: 'face' }];
    t.person(shots, until);
    shade(j, q, 0, turn ?? until);
    if (turn) { const clips = pages(j, q, [{ at: turn, kind: shots[1].kind, scene: 'start', item: 0 }], [], 0, until, true, 'detail'); stamp(j, q, clips, turn + 0.4, until); }
    t.subtitles(shots);
    if (words) headline(j, q, words, 0, turn ?? until, { talk: t });
  } });

  specs.push({ kind: 'result', label: 'The result first', hypothesis: 'Seeing the answer on the page at once should raise average watch time if how it got there is the interesting part.', build: (q, until) => {
    if (quoted) talkOn(q, quoted, until, true).t.person([{ from: 0, to: until, kind: 'page' }], until, undefined, under('answer'));
    const { words } = titled(j, q, 'answer', until, quoted && hasFace ? 'detail' : 'picture', loop ? { tap: 0.35 } : {});
    headline(j, q, mine('result') ?? (quoted ? quote(quoted.text) : o.short), 0, until, { words });
    if (!quoted && !recipe.bed) new Talk(q, bond, recipe, stage, 'light').room(0, until);
  } });

  if (shape === 'product' && !loop && o.dare) specs.push({ kind: 'line', label: 'The question first', hypothesis: 'A question the page is about to answer should hold people who have never seen the speaker.', build: (q, until) => {
    const { words } = titled(j, q, 'start', until, 'picture');
    headline(j, q, mine('line') ?? o.dare, 0, until, { words });
    if (!recipe.bed) new Talk(q, bond, recipe, stage, 'light').room(0, until);
  } });
  else if (loop) specs.push({ kind: 'line', label: 'The line first', hypothesis: 'Saying what is about to happen while the page does it should hold people who watch without sound.', build: (q, until) => {
    const { t, heard } = talkOn(q, loop, until, true), step = bond.matches.find((m) => m.speech === loop && m.moment.steps.at(-1)?.id === final.id);
    t.person([{ from: 0, to: until, kind: 'page' }], until, undefined, under('answer'));
    const { words } = titled(j, q, 'answer', until, hasFace ? 'detail' : 'picture', { tap: Math.min(until - 0.5, (heard.at(step?.cue ?? 0)?.t0 ?? heard.first) + 0.04) });
    headline(j, q, mine('line') ?? quote(loop.text), 0, until, { words });
  } });
  else if (line) { used.push(line); specs.push({ kind: 'line', label: 'The line first', hypothesis: 'The strongest sentence, large enough to read without sound, should earn more sends than a face does.', build: (q, until) => {
    const { t } = talkOn(q, line, until, true);
    t.person([{ from: 0, to: until, kind: 'page' }], until, undefined, under('start'));
    const { clip, words } = titled(j, q, 'start', until, hasFace ? 'detail' : 'picture', { count: line === claim });
    if (line === claim) stamp(j, q, [clip], 0.9, until);
    headline(j, q, mine('line') ?? (line === claim ? line.text : quote(line.text)), 0, until, { words, about: line === second ? about : null });
  } }); }

  specs.sort((x, y) => Number(y.kind === lead0) - Number(x.kind === lead0));
  return { handoff, specs, used, last: lead ?? undefined };
}
