/** Three ways into the same body, each exactly as long as the others: the person, the result, and one line large enough to read without sound. */
import { readingSec, type CutBuilder } from '@cut/director';
import { plain } from '@cut/footage/material.ts';
import { askedOn } from '@cut/website/story/propose.ts';
import { headline, stamp } from './labels.ts';
import type { Act } from './page.ts';
import { BEAT, type Switch } from './script.ts';
import { pages, type Job } from './shots.ts';
import type { Speech } from './speech.ts';
import { outcomeOf, quote } from './stories.ts';
import { Talk, type Shot } from './talk.ts';

export interface Way { kind: 'person' | 'result' | 'line'; label: string; hypothesis: string; build(b: CutBuilder, sec: number): void }
export function openingsFor(j: Job): { handoff: number; specs: Way[]; used: Speech[] } {
  const { b, bond, recipe, stage, film, shape } = j, { roles: r } = bond, page0 = askedOn(j.ctx.project), o = outcomeOf(bond, page0?.asks ? page0.text : null), gap = 0.2, own = (shape === 'test' && r.count) || null, P = r.problem, told = shape === 'answer' || shape === 'person';
  const measure = new Talk(b, bond, recipe, stage, j.ctx.project.brief.cleanup), whole = own ? bond.troubles.find((t) => t.kind === 'corrected' && t.usable && t.speech.line === own.line)?.speech ?? own : null;
  const spare = bond.speech.find((s) => !r.told.includes(s) && s !== r.count && !r.after.includes(s) && s.line.t1 - s.line.t0 < 4.5) ?? null, loop = j.length === 'loop' && r.turn ? r.turn : null;
  // The second sentence about the problem opens the body of a story told in order. In the others it is free to lead.
  const lead = loop ? [loop] : whole ? [whole] : P.length ? P.slice(0, 1) : spare ? [spare] : [], line = own ? own : !loop && !told && P.length === 2 ? P[1] : lead[0] ?? null;
  const say = (t: Talk, s: Speech, more: { tail?: number; shown?: boolean; whole?: boolean } = {}) => t.say(s, { tail: gap, fresh: true, whole: s === whole, beat: BEAT.problem, evidenceId: j.ev(s).id, ...more });
  const sec = lead.length ? lead.reduce((n, s) => n + measure.measure(s, { tail: gap, fresh: true, whole: s === whole }), 0) : 2.4, text = loop ? quote(loop.text) : [P.length ? quote(P[0].text) : o.short, j.idea.hook].sort((x, y) => y.length - x.length)[0], handoff = b.sec(b.frame(Math.min(5.6, Math.max(loop ? 1.6 : 2.2, sec, Math.min(sec + 0.45, readingSec(text) * 0.86 + 0.08)))));
  const talkOn = (q: CutBuilder, from = 0) => { const t = new Talk(q, bond, recipe, stage, j.ctx.project.brief.cleanup, from, j.removed); j.unseen.set(q, t); return t; };
  const page = (q: CutBuilder, sw: Switch[], acts: Act[], until: number, role: 'picture' | 'detail', titled = false) => {
    // Under a headline the page is laid lower, and its own colour carries on above it.
    if (titled && !stage.titled.own) q.add(role === 'detail' ? 'detail' : 'ground', { kind: 'texture', at: 0, dur: until, name: 'Page ground', texture: 'solid', colors: [(sw[0].scene === 'answer' ? film.over : film.sky) ?? film.ground ?? recipe.look.palette.ground], box: [q.width, stage.wide ? q.height : stage.titled.box[1]], transform: { x: q.width / 2, y: stage.wide ? q.height / 2 : stage.titled.box[1] / 2 } });
    return pages({ ...j, b: q }, q, sw, acts, 0, until, true, role, titled);
  };
  const used: Speech[] = [...lead], specs: Way[] = [], hasFace = !!bond.reel.asset.video, final = film.last;

  if (lead.length && hasFace) specs.push({ kind: 'person', label: whole ? 'The claim first' : 'The person first', hypothesis: whole?.correction ? 'A person getting a number wrong and putting it right should hold people until the page settles it.' : whole ? 'Hearing the claim first gives people something to check against the page.' : 'A face saying what went wrong should keep more people past two seconds than a page does.', build: (q, until) => {
    const t = talkOn(q), hook = loop ? null : j.idea.hook, same = (s: Speech) => !!hook && plain(hook).toLowerCase().includes(plain(s.text).toLowerCase()), heard = lead.map((s) => say(t, s, { shown: same(s) }));
    const count = whole && bond.matches.find((m) => m.moment.kind === 'start'), word = whole?.correction ? heard[0].at(whole.correction.to) : null, turn = count && word ? word.t0 - 0.1 : null;
    const shots: Shot[] = turn ? [{ from: 0, to: turn, kind: 'face' }, { from: turn, to: until, kind: stage.tile ? 'both' : 'page' }] : [{ from: 0, to: until, kind: 'face' }];
    t.person(shots, until);
    if (turn) { const clips = page(q, [{ at: turn, kind: shots[1].kind, scene: 'start', item: 0 }], [], until, 'detail'); stamp(j, q, clips, turn + 0.4, until); }
    t.subtitles(shots, hook ? shots[0] : undefined);
    if (hook) headline(j, q, hook, 0, Math.min(turn ?? until, until), t);
  } });

  specs.push({ kind: 'result', label: 'The result first', hypothesis: 'Seeing the answer on the page at once should raise average watch time if how it got there is the interesting part.', build: (q, until) => {
    page(q, [{ at: 0, kind: 'page', scene: 'answer', item: 0 }], loop ? [{ from: 0, taps: [{ tap: final, at: 0.35 }] }] : [], until, 'picture', true);
    headline(j, q, P.length && !loop ? quote(P[0].text) : o.short, 0, until);
    const tone = new Talk(q, bond, recipe, stage, 'light');
    if (!recipe.bed) tone.room(0, until);
  } });

  if (shape === 'product' && !loop && o.dare) specs.push({ kind: 'line', label: 'The question first', hypothesis: 'A question the page is about to answer should hold people who have never seen the speaker.', build: (q, until) => {
    page(q, [{ at: 0, kind: 'page', scene: 'start', item: 0 }], [], until, 'picture', true);
    headline(j, q, o.dare, 0, until);
    if (!recipe.bed) new Talk(q, bond, recipe, stage, 'light').room(0, until);
  } });
  else if (line) { used.push(line); specs.push({ kind: 'line', label: 'The line first', hypothesis: 'The strongest sentence, large enough to read without sound, should earn more sends than a face does.', build: (q, until) => {
    const t = talkOn(q);
    say(t, line, { shown: true });
    t.person([{ from: 0, to: until, kind: 'page' }], until);
    const clips = page(q, [{ at: 0, kind: 'page', scene: 'start', item: 0 }], [], until, hasFace ? 'detail' : 'picture', true);
    if (own) stamp(j, q, clips, 0.9, until);
    headline(j, q, own ? line.text : quote(line.text), 0, until);
  } }); }

  const lead0: Way['kind'] = loop ? 'person' : recipe.opening === 'question' || shape === 'product' ? 'line' : recipe.opening === 'result' || recipe.opening === 'reveal' ? 'result' : 'person';
  specs.sort((x, y) => Number(y.kind === lead0) - Number(x.kind === lead0));
  return { handoff, specs, used };
}
