/** Directs something that is tried until it works: what was wrong, the wrong guesses, the real cause, the difference, the reaction. */
import { guardLine, type OpeningSpec } from '@cut/director';
import { grow, STILL, type Cutter, type Framing, type Placed } from './cutter.ts';
import { asSpecs, budgetFor, commonLength, finishSound, fit, hookOn, inTime, mostFor, numberIn, overLength, quote, spoken, voiceLevel, wayOpener, type Directing, type Opener, type Scene } from './direct.ts';
import { BEAT } from './direct-talk.ts';
import type { Line } from './lines.ts';
import { plain, upper, type Reel } from './material.ts';
import { faceAt } from './people.ts';
import { personFor } from './reframe.ts';
import { punch, type Beat } from './stories.ts';

/** "This tap has been dripping since March" → "Why was this tap dripping?" Null when the sentence is built differently. */
export function whyQuestion(problem: string): string | null {
  const m = /^(?:so,? |okay,? )?((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:has|have|had) been ([\p{L}]+ing)\b/iu.exec(problem) ?? /^(?:so,? |okay,? )?((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:is|was|keeps|kept) ([\p{L}]+ing)\b/iu.exec(problem);
  if (m) return `Why was ${m[1].toLowerCase()} ${m[2].toLowerCase()}?`;
  const w = /^((?:this|that|the|my|our) (?:[\p{L}'-]+ ){0,2}?[\p{L}'-]+) (?:won't|doesn't|does not|didn't|will not) ([\p{L}]+)\b/iu.exec(problem);
  return w ? `Why won’t ${w[1].toLowerCase()} ${w[2].toLowerCase()}?` : null;
}
/** Said with a finger on it, it is "this little valve"; written over the picture, "The little valve". */
export const named = (s: string): string => upper(s.replace(/^(?:this|that|my|our|your)\b/i, 'the'));

export function directArc(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, r = reel.get(s.assetIds[0])!, dest = recipe.destination, beats = s.beats, say = (role: Beat['role']) => beats.filter((x) => x.role === role && x.kind === 'say');
  const heard = beats.filter((x) => x.kind === 'hear'), won = beats.find((x) => x.role === 'payoff')!, faults = heard.filter((x) => x !== won), trouble = faults[0], insert = s.inserts[0], speaker = r.lines.find((l) => l.speaker)?.speaker;
  const thing = won.box ?? trouble?.box, button = say('button').at(-1), reaction = say('reaction')[0], problem = say('problem').find((x) => !x.lines[0].tags.has('listen')) ?? say('problem')[0], cause = say('turn')[0], ruled = say('correction')[0], fix = beats.find((x) => x.kind === 'do' && x.role === 'turn');
  const both = (from: number, to: number) => c.together(r.asset.id, from, to, thing, speaker);
  const caption = (text: string, at: number, to: number, f: Framing) => { if (guardLine(text, d.facts).ok) c.note(text, at, to, f.type === 'stack'); };
  const roomy = recipe.look.framing.layout !== 'bleed';
  c.onPicture = roomy && (dest === 'shorts' || (d.idea.archetype === 'demonstration' && s.suspects.length > 1));
  // Subtitles stay off the part that is worked on and off the screen that shows the difference.
  c.things = [...(fix?.box ? [{ assetId: r.asset.id, box: fix.box }] : []), ...(thing ? [{ assetId: r.asset.id, box: thing, matters: fix?.box ? 0.5 : 1 }] : []), ...s.inserts.flatMap((x) => (x.box ? [{ assetId: x.assetId, box: x.box }] : []))];

  // The two passages are compared by ear, so they play equally loud. Nothing else is done to either of them.
  const loud = (x?: Beat) => r.analysis.sound?.passages.find((p) => x && Math.abs(p.t0 - x.t0) < 0.1)?.lufs, gap = (loud(trouble) ?? 0) - (loud(won) ?? 0), even = trouble && won.kind === 'hear' && Math.abs(gap) >= 1 ? Math.round(Math.max(-6, Math.min(6, gap)) * 10) / 10 : 0;
  /** Hands at work are much quieter than a voice. Raised until they can be heard, and no further than the room allows. */
  const level = r.analysis.sound?.level ?? [], voice = voiceLevel(c, s), lift = (x: Beat): number => {
    const own = level.slice(Math.floor(x.t0 * 100), Math.ceil(x.t1 * 100)).sort((p, q) => p - q), top = own[Math.floor(own.length * 0.95)] ?? -60;
    return Math.round(Math.max(0, Math.min(10, voice - 12 - top, voice - 32 - (r.analysis.sound?.floor ?? -60))) * 10) / 10;
  };

  // ── the body ── Scenes are planned first, so that the openings can be chosen around what the body already says.
  const scenes: Scene[] = [], add = (x: Scene) => scenes.push(x), tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15));
  const laid = new Set<Beat>(), once = (x: Beat) => !laid.has(x) && !!laid.add(x), saidHere = new Set<Line>();
  const talk = (x: Beat, o: Partial<Parameters<Cutter['talk']>[1]> & { need?: Beat['need']; lines?: Line[]; after?: (p: Placed) => void } = {}) => {
    if (!once(x)) return;
    const { need, after: then, lines = x.lines, ...rest } = o;
    lines.forEach((l) => saidHere.add(l));
    add({ name: x.role, need: need ?? (refuted(x) ? 1 : x.need), sec: c.measure(lines, rest), lay: () => { const p = c.talk(lines, { beat: x.role === 'setup' ? 'The test' : BEAT[x.role], evidenceId: x.evidenceId, ...rest }); then?.(p); } });
  };
  const listen = (x: Beat, sec: number, label: string, o: { need?: Beat['need']; note?: string; pay?: boolean; transition?: 'accent' } = {}) => once(x) && add({ name: 'hear', need: o.need ?? 1, sec: Math.min(sec, x.t1 - x.t0), least: Math.min(1.2, x.t1 - x.t0), lay: (n) => {
    const from = x.t0, f = both(from, from + n), h = c.hear(r.asset.id, from + 0.02, from + 0.02 + n, f, { beat: label, evidenceId: x.evidenceId, transition: o.transition, gain: x === won ? even : 0 });
    if (o.pay) b.payoff({ at: h.from + 0.15, text: 'The difference is heard', evidenceId: x.evidenceId });
    if (o.note) caption(o.note, h.from + 0.12, h.to - 0.05, f);
  } });
  /** A wrong guess has to be heard when it is taken back later. */
  const refuted = (x: Beat) => x.role === 'attempt' && x.lines.some((l) => l.is && beats.some((y) => y.lines.some((z) => z.not && sameThing(z.not, l.is!))));
  /** Hands at work under their own sound, from the nearer clip when there is one. */
  const work = (x: Beat, sec: number, need: Beat['need']) => {
    const from = x.hits?.length ? Math.max(x.t0, x.hits[0] - 0.25) : x.t0, n = Math.min(sec, x.t1 - from);
    const f: Framing = insert && x.role === 'turn' ? { type: 'insert', insert, part: 'change' } : { type: 'one', subject: { type: 'boxes', boxes: [x.box!, ...faceBox(r, from)] }, zoom: 0.9 };
    if (once(x)) add({ name: 'work', need, sec: n, least: Math.min(1, n), lay: (dur) => { c.hear(r.asset.id, from, from + dur, f, { beat: 'The fix', evidenceId: x.evidenceId, gain: lift(x), fadeIn: 0.14, fadeOut: 0.18 }); } });
  };
  const covered = (x: Beat) => { // The loose part is shown while it is being named, once the speaker has been seen saying so.
    if (!insert?.still || !x.lines.length) return {};
    const len = c.measure(x.lines), from = Math.min(len * 0.32, 1.25);
    return { cover: { insert, part: 'still' as const, from, to: Math.min(len, from + Math.min(2.2, insert.still[1] - insert.still[0])) } };
  };
  const hum = trouble && r.analysis.sound!.passages.some((p) => Math.abs(p.t0 - trouble.t0) < 0.1 && p.hum > 12) ? '[electrical hum]' : trouble ? '[noise]' : '', clear = won.kind === 'hear' && hum ? (hum === '[noise]' ? '[same sound, no noise]' : '[same sound, no hum]') : '';

  // Words beside the picture: a question, a numbered suspect, "Before", the answer. Each stays until the next one.
  const signs: { at: number; text: string; n?: number; still?: boolean }[] = [];
  const sign = (text: string, o: { n?: number; still?: boolean } = {}) => signs.push({ at: c.now, text, ...o });
  /** Runs `f` when the first of the scenes added since `k` begins, whichever of them were dropped by then. */
  const when = (k: number, f: () => void) => { let done = false; for (const x of scenes.slice(k)) { const lay = x.lay; x.lay = (n) => { if (!done) f(); done = true; lay(n); }; } };

  // ── parts of the story ──
  const right = s.suspects.find((x) => x.right), wrong = s.suspects.filter((x) => !x.right), test = say('setup')[0], cost = button?.lines.find((l) => l.tags.has('number')), q = whyQuestion(problem?.lines[0].text ?? '');
  const before = (sec: number, x = trouble) => { const k = scenes.length; if (x) listen(x, sec, 'Before', { note: hum }); else if (problem) talk(problem); if (x) when(k, () => sign('Before')); };
  const outcome = (sec: number, o: { test?: boolean; sign?: string; accent?: boolean } = {}) => {
    if (o.test !== false) { const k = scenes.length; for (const x of say('setup')) talk(x, { need: 2 }); if (o.sign) when(k, () => sign('')); }
    const k = scenes.length;
    if (won.kind === 'hear') listen(won, sec, o.sign ?? 'The result', { note: clear, pay: true, ...(o.accent && { transition: 'accent' as const }) }); else talk(won, { after: (p) => b.payoff({ at: p.from + 0.2, text: plain(won.lines[0].text), evidenceId: won.evidenceId }) });
    when(k, () => sign(o.sign ?? ''));
  };
  /** The cause while it is named, then the repair under its own name. */
  const why = (sec: number, title?: string) => {
    const k = scenes.length;
    if (cause) talk(cause, covered(cause)); else if (ruled) talk(ruled);
    if (title !== undefined) when(k, () => sign(title));
    const w = scenes.length;
    for (const x of beats) if (x.kind === 'do' && x.role === 'turn') work(x, sec, 1);
    if (title && sec >= 1) when(w, () => sign('The fix'));
  };
  const react = (hold: number, need: Beat['need'] = 1) => { if (reaction) talk(reaction, { need, tail: tail(reaction, hold) }); };
  const lastWord = () => { if (button) talk(button, { tail: tail(button, 1.2), keepPauses: button.lines.slice(1).map((l) => l.t0 - 0.05) }); };
  /** Ends on the answer in large type, long enough to read it twice. */
  const answer = () => {
    if (!button || !once(button)) return;
    const l = button.lines.filter((x) => x.is || x === button.lines[button.lines.length - 1]).slice(-1), line = l[0], end = tail(button, 1.1);
    saidHere.add(line);
    add({ name: 'answer', need: 1, sec: c.measure(l, { tail: end }), lay: () => { if (roomy) sign(`${plain(line.text)}.`); c.talk(l, { beat: 'The answer', evidenceId: button.evidenceId, tail: end, captions: !roomy }); } });
  };
  /** The tries as they happened, up to the outcome. */
  const tries = (o: { all: boolean }) => {
    for (const x of beats) {
      if (x === won || x.role === 'setup' || x.role === 'reaction' || x.role === 'button' || x.role === 'payoff' || x.lines[0]?.tags.has('listen') || (!o.all && (x.attempt ?? 1) > 1) || (!o.all && x === ruled && cause)) continue;
      if (x.kind === 'hear') { if (x !== trouble || faults.length < 2) listen(x, 1.5, 'Still there', { note: hum }); } else if (x.kind === 'do') work(x, x.role === 'turn' ? 2 : 1.2, x.role === 'turn' ? 1 : 3); else talk(x, x === cause ? covered(x) : {});
    }
  };
  /** One suspect after another: its name, one sentence that rules it out, and most of the time for the one it was. */
  const suspects = () => {
    s.suspects.forEach((x, i) => {
      const k = scenes.length;
      if (x.right) { if (cause) talk(cause, covered(cause)); when(k, () => sign(named(x.text), { n: i + 1 })); const w = scenes.length; for (const y of beats) if (y.kind === 'do' && y.role === 'turn') work(y, 3, 1); if (w === scenes.length) return; return; }
      const guess = beats.find((y) => y.attempt === x.attempt && y.role === 'attempt' && y.kind === 'say'), verdict = beats.filter((y) => y.attempt === x.attempt && y.role === 'failure' && y.kind === 'say').sort((p, z) => punch(z.lines[0]) - punch(p.lines[0]))[0];
      if (guess) talk(guess, { need: 1 });
      if (ruled?.lines.some((l) => l.not && sameThing(l.not, x.text))) talk(ruled); else if (verdict) talk(verdict, { need: 1 });
      when(k, () => sign(`${named(x.text)}?`, { n: i + 1 }));
    });
    if (cause) talk(cause, covered(cause));
  };

  // ── the order ── The idea decides what kind of telling this is; the destination decides how it starts, what it leaves out and how it ends.
  const telling = s.suspects.length >= 2 && (d.idea.archetype === 'demonstration' || d.idea.archetype === 'tutorial') ? 'steps' : won.kind === 'hear' && trouble && d.idea.archetype === 'comparison' ? 'sides' : reaction && d.idea.archetype === 'reaction' ? 'face' : 'order';
  const title = right && roomy ? 'The cause' : undefined, tiny = (d.asked ?? Infinity) <= 12 && trouble && won.kind === 'hear';
  const finish = () => {
    if (dest === 'reels') { react(0.9); d.ending = 'Holds the reaction after the last words.'; } else if (dest === 'shorts') { if (telling !== 'steps') react(0.35, 2); answer(); d.ending = 'Ends on the answer in large type, long enough to read it twice.'; } else { react(0.5); lastWord(); d.ending = LAST_WORD; }
  };
  if (tiny) { before(1.6); outcome(2.2, { test: false, sign: 'After' }); if (d.asked! > 8) react(0.3); } else if (telling === 'steps') {
    if (dest === 'reels' && problem) talk(problem);
    suspects();
    // Side by side in time: the last faulty sound, then the same sound without the fault.
    if (faults.length > 1 && won.kind === 'hear') before(1.3, faults[faults.length - 1]);
    outcome(3, { test: faults.length < 2, sign: 'After' }); finish();
  } else if (telling === 'sides') {
    if (dest === 'tiktok') {
      before(2); outcome(2.4, { test: false, sign: 'After' }); react(0.4);
      if (wrong[0]) for (const x of beats) if (x.attempt === wrong[0].attempt && x.role === 'attempt' && x.kind === 'say') talk(x);
      why(2, ''); lastWord(); d.ending = LAST_WORD;
    } else { if (dest === 'shorts' && problem) talk(problem); before(2.4); why(2.4, title); outcome(3.1, { sign: 'After' }); finish(); }
  } else if (telling === 'face') {
    outcome(2.6, { test: dest === 'shorts' }); react(0.9);
    if (problem) talk(problem);
    if (dest === 'reels') { why(2.4, title); d.ending = 'Ends on the repair itself.'; } else { tries({ all: false }); if (dest === 'shorts') { answer(); d.ending = 'Ends on the answer in large type.'; } else { lastWord(); d.ending = LAST_WORD; } }
  } else { tries({ all: dest !== 'reels' }); outcome(2.5, { accent: true }); finish(); }

  // ── ways in ──
  const openers: Opener[] = [], useful = usefulLine(d, [...(ruled ? [ruled] : []), ...(cause ? [cause] : []), ...say('attempt'), ...say('failure')], saidHere), asks = dest === 'shorts' && q;
  const wideShot = (t: number): Framing => (dest === 'reels' && thing ? { type: 'reveal', tight: thing, wide: { type: 'boxes', boxes: [thing, ...faceBox(r, t).map((f) => grow(f, 0.12))] } } : both(t, t + 2));
  if (trouble) openers.push({ kind: 'problem', label: 'The problem, heard first', hypothesis: 'Hearing what is wrong before any explanation should keep more people past two seconds than a spoken introduction.', min: 1.6, max: trouble.t1 - trouble.t0 - 0.1, build: (o, sec) => {
    const f = dest === 'reels' ? wideShot(trouble.t0) : both(trouble.t0, trouble.t0 + sec);
    o.hear(r.asset.id, trouble.t0 + 0.02, trouble.t0 + 0.02 + sec, f, { beat: 'The problem', evidenceId: trouble.evidenceId });
    hookOn(o, d, asks ? q : cost ? quote(cost.text) : q ?? quote(problem!.lines[0].text), sec, { emphasis: !asks && cost ? numberIn(cost.text) : undefined, over: f });
  } });
  else if (problem) openers.push(wayOpener(d, spoken(d, problem.lines.slice(0, 2), { kind: 'problem', label: 'The problem first', hypothesis: 'Starting on the complaint itself should reach people who have the same one.' })));
  if (won.kind === 'hear') openers.push({ kind: 'result', label: 'The clean result first', hypothesis: 'Starting on the sound people want, with the answer already on screen, should raise average watch time if the how is the interesting part.', min: 1.6, max: won.t1 - won.t0 - 0.1, build: (o, sec) => {
    const from = Math.max(won.t0 + 0.02, won.t1 - 0.12 - sec), f = dest === 'reels' ? wideShot(from) : both(from, from + sec);
    o.hear(r.asset.id, from, from + sec, f, { beat: 'The result', evidenceId: won.evidenceId, gain: even });
    const told = button?.lines.find((l) => l.is) ?? cause?.lines[0];
    if (told) hookOn(o, d, quote(told.text), sec, { over: f });
  } });
  else openers.push(wayOpener(d, spoken(d, won.lines.slice(0, 2), { kind: 'result', label: 'The result first', hypothesis: 'Showing that it worked should raise watch time if the how is the interesting part.' })));
  // It gives the answer away, so it is its own headline and never stands under the question it answers.
  if (useful) openers.push(wayOpener(d, spoken(d, useful, { label: 'The most useful line first', hypothesis: 'One complete, useful sentence should earn more saves than either sound.' }), { framing: (_c, l) => (thing && !roomy ? { type: 'one', subject: { type: 'person', speaker: l.speaker }, zoom: 0.86 } : undefined) }));
  // The first opening is the one this destination would post. One that repeats the body is offered, never first.
  const lead: Opener['kind'] = recipe.opening === 'result' || (recipe.opening === 'reveal' && dest === 'reels') ? 'result' : 'problem';
  openers.sort((x, y) => Number(y.kind === lead) - Number(x.kind === lead));
  const handoff = commonLength(openers, 2.8);
  b.openingUntil(handoff);
  if (dest === 'shorts' && !tiny && roomy && q) signs.push({ at: handoff, text: q, still: true });

  for (const x of fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff)) x.lay(x.sec);
  overLength(d);
  signs.forEach((x, i) => {
    const to = signs[i + 1]?.at ?? c.now, from = Math.max(x.at, handoff);
    if (!x.text || to - from < 0.6 || !guardLine(x.text, d.facts).ok) return;
    if (x.n) b.step(x.n, x.text, { at: from, to });
    else if (roomy) b.hook(x.text, { at: from, to, ...(x.still && { animIn: STILL }), ...((x.still || i === signs.length - 1) && { animOut: STILL }) });
    else if (x.text.length < 16) b.label(x.text, { at: from, to, spot: { x: b.layout.safe[0] + 28 * b.layout.k, y: b.layout.safe[1] + 28 * b.layout.k, anchor: [0, 0], align: 'left' } }); else b.hook(x.text, { at: from, to: Math.min(to, from + 3.2), animIn: STILL, animOut: STILL });
  });
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, inTime(openers, handoff));
}
const LAST_WORD = 'Ends on the last line as it was said, with the silence after it.';
const sameThing = (a: string, b: string) => a.split(' ').at(-1) === b.split(' ').at(-1);
const faceBox = (r: Reel, t: number) => { const p = personFor(r.analysis, { type: 'person' }, t); return p ? [faceAt(p, t)] : []; };
/** A complete thought that helps even without the rest: what it was not, and what it was. Better still when the body does not say it again. */
function usefulLine(d: Directing, beats: Beat[], body: Set<Line>): Line[] | null {
  const lines = beats.flatMap((x) => x.lines).sort((a, b) => a.t0 - b.t0), options: { l: Line[]; v: number }[] = [];
  lines.forEach((l, i) => { for (const own of [[l], lines.slice(i, i + 2)]) {
    const next = own[own.length - 1], sec = next.t1 - l.t0;
    if ((own.length === 2 && next.index !== l.index + 1) || own.some((x) => x.unsure.length || x.text.length > 76)) continue;
    if (sec < 1.4 || sec > 4.3 || own.reduce((n, x) => n + x.w1 - x.w0, 0) < 4) continue;
    options.push({ l: own, v: punch(l) + (own.some((x) => x.is && !x.tags.has('hypothesis')) ? 0.4 : 0) + (own.some((x) => x.not) ? 0.3 : 0) - (/^(?:no,? wait|so)\b/i.test(l.text) ? 0.3 : 0) - (next.t1 - next.t0 < 0.8 ? 0.2 : 0) - own.filter((x) => body.has(x)).length * 0.12 });
  } });
  return options.sort((a, b) => b.v - a.v)[0]?.l ?? null;
}
