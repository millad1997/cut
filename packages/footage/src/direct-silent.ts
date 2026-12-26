/**
 * Directs clips nobody speaks in. The picture tells it. Each try is followed as one continuous run, cuts fall on the beat, and
 * the moment something is hit lands on a strong one. The few words on screen say only what was measured; what the things are and
 * what should happen is the owner's to say.
 */
import type { OpeningSpec } from '@cut/director';
import { guardLine } from '@cut/director';
import { pathOf, union, type Box } from '@cut/media';
import { RACE_HEAD, type Cutter, type Framing } from './cutter.ts';
import { asSpecs, budgetFor, commonLength, finishSound, fit, hookOn, inTime, mostFor, overLength, type Directing, type Opener, type Scene } from './direct.ts';
import type { Beat } from './stories.ts';

/** How long the picture stays after something stops or is hit, so that it can be taken in. */
const SEE = 0.7;

export function directTries(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, dest = recipe.destination, attempts = s.beats.filter((x) => x.attempt && x.role !== 'payoff'), change = s.beats.filter((x) => x.role === 'correction').at(-1), paid = s.beats.find((x) => x.role === 'payoff')!;
  b.useBeat();
  if (!attempts.length) return montage(d);
  const motionOf = (x: Beat) => { const a = reel.get(x.assetId)!.analysis; return a.motion.length ? { from: a.motion[0].from, to: a.motion.at(-1)!.to, box: union(a.motion.map((m) => m.box)) } : { from: 0, to: a.durationSec, box: [0, 0, 1, 1] as Box }; };
  const length = (x: Beat) => reel.get(x.assetId)!.asset.video!.durationSec, last = attempts[attempts.length - 1], prev = attempts[attempts.length - 2] ?? last, hit = d.hit ?? paid.t0, name = (x: Beat) => `Try ${x.attempt}`;
  const follow: Framing = { type: 'one', subject: { type: 'action' } };
  if (paid.box) c.things = [{ assetId: paid.assetId, box: paid.box }];

  /** Follows what moves through a stretch of its recording, so that words can stay off it. */
  const trail = (x: Beat, from: number, to: number) => { const v = reel.get(x.assetId)!.analysis.vision; return v ? pathOf(v, Math.floor(from * v.perSecond), Math.ceil(to * v.perSecond)).map(([px, py], i) => ({ assetId: x.assetId, box: [Math.max(0, px - 0.035), Math.max(0, py - 0.06), 0.07, 0.12] as Box, matters: 4, when: [from + i / v.perSecond, from + (i + 1) / v.perSecond] as [number, number] })) : []; };

  const words: { text: string; at: number; to: number; evidenceId?: string }[] = [];
  const line = (text: string, at: number, to: number, evidenceId?: string) => { if (guardLine(text, d.facts).ok && to - at > 0.5) words.push({ text, at, to, evidenceId }); };
  const beat = (t: number, least = b.now + 0.6): number => { let e = b.snap(t); while (e < least) { const n = b.snap(e + 0.5); if (n <= e) return Math.max(e, least); e = n; } return e; };
  /** Wide enough for the end of the run and for the part that only moves in the last one, so that its stillness can be seen. */
  const whole = (x: Beat, t0: number, t1: number): Framing => {
    const v = reel.get(x.assetId)!.analysis.vision, spots = v ? pathOf(v, Math.floor(t0 * v.perSecond), Math.max(1, Math.ceil(t1 * v.perSecond))).map(([px, py]): Box => [px - 0.05, py - 0.05, 0.1, 0.1]) : [];
    return { type: 'wide', box: spots.length && paid.box ? union([...spots, paid.box]) : motionOf(x).box };
  };

  // ── the run of one try, cut in two on a beat: along with what moves, then wide enough to see where it gets ──
  const start = motionOf(prev).from + 0.1, stop = Math.min(motionOf(prev).to, length(prev)), side = d.idea.archetype === 'comparison' && attempts.length >= 2 && !!change;
  const openers: Opener[] = [], scenes: Scene[] = [], add = (x: Scene) => scenes.push(x);
  const stays = paid.need === 1 && s.strength >= 0.75, title = wordsFor(d);
  // What it is, in the owner's words, stands once in the body, because the other openings do not say it.
  const what = s.yours?.what && s.yours.what !== title && s.yours.what.length <= 48 && guardLine(s.yours.what, d.facts).ok ? ` ${s.yours.what}` : '';
  /** Only the story knows whether a single thing was moved between the tries. The film says no more than that. */
  const single = (s.measured ?? s.premise).includes('One thing changed.');
  /** Both tries from the same start. `from` is how far into the run this part begins. */
  const race = (o: Cutter, from: number, dur: number, at: number) => o.race([{ assetId: prev.assetId, start: motionOf(prev).from + offset, stop: motionOf(prev).to, name: name(prev) }, { assetId: last.assetId, start: motionOf(last).from + offset, stop: motionOf(last).to, name: name(last) }], { from, dur, at, area: raceArea(), ...(from === 0 && { close: begins() }), evidenceId: last.evidenceId });
  /** Where both runs begin, for a first look from close by. */
  const begins = (): [number, number] => { const v = reel.get(last.assetId)!.analysis.vision!, t = motionOf(last).from + offset, p = pathOf(v, Math.floor((t + 0.4) * v.perSecond), Math.ceil((t + 1.2) * v.perSecond)); return p.length ? [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length] : [0.5, 0.5]; };
  const raceArea = (): Box => { const all = [prev, last].flatMap((x) => { const m = motionOf(x), v = reel.get(x.assetId)!.analysis.vision!; return pathOf(v, Math.floor((m.from + 1) * v.perSecond), Math.floor(m.to * v.perSecond)); }), wide = union([motionOf(prev).box, motionOf(last).box, ...(paid.box ? [paid.box] : [])]), y0 = Math.min(...all.map((q) => q[1]), wide[1] + 0.15), y1 = Math.max(...all.map((q) => q[1]), paid.box ? paid.box[1] + paid.box[3] : 0); return [wide[0], Math.max(0, y0 - 0.08), wide[2], Math.min(1, y1 + 0.03) - Math.max(0, y0 - 0.08)]; };
  // How much of the very start is left out, so that the hit falls on a strong beat of a race that begins with the film.
  const offset = side ? late(b.nextBar.bind(b), b.snap.bind(b), hit - motionOf(last).from) : 0;

  if (side) openers.push({ kind: 'problem', label: 'Both tries at once', hypothesis: 'Two runs from the same start should make people look for the difference and stay for the end.', min: 1.6, max: Math.max(1.8, stop - start - 1.4), build: (o, sec) => { race(o, 0, sec, 0); hookOn(o, d, change ? single ? 'Same start. One thing changed.' : 'Same start. A different setup.' : 'Same start.', sec, { room: RACE_HEAD }); } });
  else openers.push({ kind: 'problem', label: 'The first try, from the start', hypothesis: 'Starting with the first try, with the goal already in the picture, should be easier to follow than starting with the ending.', min: 1.4, max: Math.max(1.6, motionOf(attempts[0]).to - motionOf(attempts[0]).from - 1.4), build: (o, sec) => {
    // Close on what moves for a moment, because it is small, and wide enough to see where it could get before two seconds are over.
    const x = attempts[0], t = motionOf(x).from + 0.1, cut = b.snap(1.2), shot = { beat: name(x), evidenceId: x.evidenceId };
    if (cut < 1.9 && sec - cut > 0.7) { o.shoot(x.assetId, t, cut, follow, { at: 0, ...shot }); o.shoot(x.assetId, t + cut, sec - cut, whole(x, t + cut, motionOf(x).to), { at: cut, ...shot }); } else o.shoot(x.assetId, t, sec, whole(x, t, motionOf(x).to), { at: 0, ...shot });
    o.things = [...c.things, ...(paid.box ? [{ assetId: x.assetId, box: paid.box, matters: 2 }] : []), ...trail(x, t, t + sec)];
    hookOn(o, d, title, sec, { alone: true });
  } });
  openers.push({ kind: 'result', label: 'The last moment first', hypothesis: 'Showing where it ends up should raise watch time if people want to see how it got there.', min: 1.4, max: length(paid) - hit + 0.6, build: (o, sec) => { o.shoot(paid.assetId, Math.max(0, hit - 0.6), sec, near(paid.box), { at: 0, beat: 'The result', evidenceId: paid.evidenceId }); hookOn(o, d, stays ? (attempts.length === 2 ? 'Two tries to get here.' : `${attempts.length} tries to get here.`) : 'The last try.', sec, { alone: true }); } });
  if (change) openers.push({ kind: 'line', label: single ? 'The one change first' : 'The change first', hypothesis: 'Starting on hands at work should earn more saves, because it shows the part people can copy.', min: 1.4, max: change.t1 - change.t0, build: (o, sec) => { o.shoot(change.assetId, change.t0, sec, near(change.box), { at: 0, beat: 'The change', evidenceId: change.evidenceId }); o.things = [{ assetId: change.assetId, box: change.box ?? [0.2, 0.2, 0.6, 0.6] }]; hookOn(o, d, single ? 'Only this changed.' : 'This is what changed.', sec, { alone: true }); } });
  openers.sort((x, y) => Number(y.kind === 'problem') - Number(x.kind === 'problem'));
  const handoff = Math.max(b.snap(commonLength(openers, 2.6)), 1.4);
  b.openingUntil(handoff);

  const adjust = (sec: number, final = false) => change && add({ name: 'change', need: 1, sec, least: 1.4, lay: (n) => {
    const t0 = b.now, dur = Math.min(beat(t0 + n, t0 + 1.2) - t0, change.t1 - change.t0), span = Math.min(change.t1 - change.t0, dur * 1.5), box = change.box ?? [0.2, 0.2, 0.6, 0.6] as Box;
    const shot = b.videoClip(change.assetId, { from: change.t0, to: change.t0 + span, speed: span / dur, sound: 'none', transition: null, beat: 'The change', evidenceId: change.evidenceId, crop: cropFor(d, change) }).picture;
    c.shown.push(shot); c.things.push({ assetId: change.assetId, box });
    line(final && single ? 'This is all that changed.' : 'This is what changed.', t0 + 0.08, b.now - 0.05, change.evidenceId);
  } });
  /**
   * The hit on a bar line, everything before it in one run without a jump, and a look at what it did. A closer clip of the same
   * thing is not cut in: nothing tells at which moment of the run it was filmed, and what moves would seem to jump back.
   */
  const finale = (x: Beat, sec: number) => add({ name: 'finale', need: 1, sec, least: 4.4, lay: (n) => {
    const t0 = b.now, m = motionOf(x), most = hit - m.from - 0.05, goal = strong(b, t0 + Math.min(most, Math.max(2.4, n - 2.4)), t0 + most, t0 + 2), from = hit - (goal - t0), at = (t: number) => from + (t - t0);
    const pre = Math.max(t0 + 0.7, b.snap(goal - 0.75)), close = pre - t0 > 3 ? [b.snap(t0 + (pre - t0) * 0.42), b.snap(t0 + (pre - t0) * 0.42 + 1.3)] : null, shoot = (p: number, q: number, f: Framing) => { if (q - p > 0.05) c.shoot(x.assetId, at(p), q - p, f, { at: p, beat: name(x), evidenceId: x.evidenceId }); };
    if (close && close[1] > close[0] + 0.5 && close[1] < pre - 0.4) { shoot(t0, close[0], follow); shoot(close[0], close[1], { ...follow, zoom: 0.62 }); shoot(close[1], pre, follow); } else { const mid = b.snap((t0 + pre) / 2); shoot(t0, mid, follow); shoot(mid, pre, follow); }
    line(`${name(x)}.`, t0 + 0.08, t0 + 1.5, x.evidenceId);
    const end = Math.min(beat(goal + 2.2, goal + 1.6), goal + length(paid) - hit);
    c.shoot(paid.assetId, at(pre), end - pre, near(paid.box), { at: pre, beat: 'The result', evidenceId: paid.evidenceId });
    b.payoff({ at: goal, text: 'It gets further this time', evidenceId: paid.evidenceId });
    d.hits = [...(d.hits ?? []), goal];
    if (stays) line(`${name(prev)} never got here.`, goal + 0.5, end, paid.evidenceId);
  } });

  if (side) {
    // One run without a break: the race that began in the opening goes on until the later try is done.
    const goal = hit - motionOf(last).from - offset, end = Math.min(beat(goal + 2.6, goal + 2), length(last) - motionOf(last).from - offset);
    add({ name: 'both', need: 1, sec: end - handoff, lay: () => {
      // Once it is decided, the picture goes closer to what happened, in the same run and at the same moment.
      const close = beat(goal + 0.65, goal + 0.5), at = motionOf(last).from + offset + close;
      race(c, handoff, close - handoff, handoff);
      c.shoot(last.assetId, at, end - close, near(paid.box), { at: close, beat: 'The result', evidenceId: paid.evidenceId });
      if (stays) line(`${name(prev)} never got here.`, close + 0.08, end - 0.05, paid.evidenceId);
      b.payoff({ at: goal, text: 'The second try gets further', evidenceId: paid.evidenceId }); d.hits = [goal];
    } });
    adjust(2.6, true);
    d.ending = 'Ends on the one thing that was different, so a second viewing starts with the answer in mind.';
  } else {
    // The first try goes on from where the opening left it, until it has stopped and been seen to stop.
    const first = attempts[0], m = motionOf(first), at0 = m.from + 0.1;
    add({ name: 'try', need: 1, sec: Math.max(1.2, m.to - at0 - handoff + SEE), lay: () => {
      const t0 = b.now, halt = t0 + Math.max(0.4, m.to - at0 - handoff), out = length(first) - at0, fall = beat(halt + SEE, t0 + 1);
      // Where the clip runs out first, the last beat it reaches is used; a few frames of its last picture do no harm, nobody is in it.
      const end = fall <= out + 0.2 ? fall : Math.max(t0 + 0.6, b.snap(out - 0.2) <= out + 0.2 ? b.snap(out - 0.2) : out);
      c.shoot(first.assetId, at0 + t0, end - t0, whole(first, at0 + t0, m.to), { beat: name(first), evidenceId: first.evidenceId });
      // The owner's words are longer, so they leave after two seconds and stay off what moves.
      const told = halt - t0 > 1.9 ? what : '';
      if (told) c.things.push(...trail(first, at0 + t0, at0 + t0 + 2.2));
      line(`${name(first)}.${told}`, t0 + 0.08, told ? Math.min(halt - 0.1, t0 + 2.2) : Math.max(t0 + 0.7, halt - 0.1), first.evidenceId);
      line('It stops here.', halt, end, first.evidenceId);
    } });
    for (const x of attempts.slice(1, -1)) add({ name: 'try', need: 2, sec: 3, least: 2, lay: (n) => { const q = motionOf(x), t0 = b.now, end = beat(t0 + n); c.shoot(x.assetId, Math.max(q.from, q.to + 0.4 - (end - t0)), end - t0, whole(x, q.to - n, q.to), { beat: name(x), evidenceId: x.evidenceId }); line(`${name(x)}.`, t0 + 0.08, end - 0.05, x.evidenceId); } });
    adjust(2.2);
    finale(last, 8);
    d.ending = 'Stays on the part that moved only in the last try.';
  }
  for (const x of fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff)) x.lay(x.sec);
  overLength(d);
  b.captionLines(words);
  c.placeLines();
  d.ending += rhythm(d);
  d.warnings.push('These clips have no sound of their own. The music is made by CUT and nothing you hear was recorded.');
  d.warnings.push(s.yours ? whoseWords(s.yours.all) : 'CUT can see what moves, not what it is for. Say in the brief what this shows and what should happen, then change the words on screen to match.');
  finishSound(d, null);
  return asSpecs(c, inTime(openers, handoff));
}
/** The first words on screen: the owner's, when there are any and they hold up, or else what was measured. */
const wordsFor = ({ story: s, facts }: Directing): string => (guardLine(s.premise, facts).ok ? s.premise : s.measured ?? s.premise);
const whoseWords = (all: string): string => `What this shows is told in your words: “${all}” CUT can see what moves, but not whether that is what happened, so watch the ending once.`;
const near = (box?: Box): Framing => (box ? { type: 'one', subject: { type: 'boxes', boxes: [box] } } : { type: 'one', subject: { type: 'action' } });
/** The bar line to put a hit on, or a beat when no bar line is close enough. */
function strong(b: Directing['b'], want: number, most: number, least: number): number {
  const bar = b.nextBar(want - 1.2);
  if (bar <= most && bar >= least) return bar;
  const t = b.snap(Math.min(want, most - 0.35));
  return Math.min(most, Math.max(least, t));
}
/** Seconds to leave out of the start of a run, so that a hit `after` seconds in falls on a bar line, or else on a beat. */
function late(bar: (t: number) => number, snap: (t: number) => number, after: number): number {
  for (let skip = 0.1; skip <= 0.9; skip += 1 / 30) if (Math.abs(bar(after - skip - 0.03) - (after - skip)) < 0.018) return skip;
  for (let skip = 0.1; skip <= 0.9; skip += 1 / 30) if (Math.abs(snap(after - skip) - (after - skip)) < 0.018) return skip;
  return 0.1;
}
/** How many cuts really fall on the beat. The card repeats this, whatever the plan was. */
function rhythm({ b, c, hits }: Directing): string {
  const cuts = [...new Set(c.shown.map((x) => x.start))].filter((f) => f > 0).map((f) => b.sec(f)), on = cuts.filter((t) => Math.abs(b.snap(t) - t) < 0.05).length, struck = (hits ?? []).some((t) => Math.abs(b.nextBar(t - 0.05) - t) < 0.05);
  return cuts.length ? ` ${on === cuts.length ? 'Every cut falls' : `${on} of ${cuts.length} cuts fall`} on the beat${struck ? ', and the hit on the first beat of a bar' : ''}.` : '';
}
function cropFor(d: Directing, x: Beat) {
  if (!x.box) return undefined;
  const src = d.reel.get(x.assetId)!.asset.video!, [, , w, h] = d.b.layout.picture, sa = src.width / src.height, a = w / h, cw = a < sa ? a / sa : 1, ch = a < sa ? 1 : sa / a, cx = x.box[0] + x.box[2] / 2, cy = x.box[1] + x.box[3] / 2;
  return [Math.min(1 - cw, Math.max(0, cx - cw / 2)), Math.min(1 - ch, Math.max(0, cy - ch / 2)), cw, ch] as [number, number, number, number];
}

/** Clips in the order they were filmed, cut on the beat. */
function montage(d: Directing): OpeningSpec[] {
  const { story: s, b, c } = d, paid = s.beats.find((x) => x.role === 'payoff')!, rest = s.beats, framing = (x: Beat): Framing => ({ type: 'one', subject: { type: 'action', box: x.box } });
  const opener = (kind: Opener['kind'], x: Beat, label: string, hypothesis: string, says = d.idea.title): Opener => ({ kind, label, hypothesis, min: 1.2, max: x.t1 - x.t0, build: (o, sec) => { o.shoot(x.assetId, x.t0, sec, framing(x), { at: 0, evidenceId: x.evidenceId }); hookOn(o, d, says, sec); } });
  const openers = [opener('result', paid, 'The liveliest moment first', 'The strongest movement should stop more people than the first clip does.'), opener('problem', rest[0], 'The first clip first', 'Starting where it started should help people follow the order.', s.yours ? wordsFor(d) : undefined)].filter((o, i, all) => !i || rest[0] !== paid || all.length < 2), handoff = b.snap(commonLength(openers, 2.2));
  b.openingUntil(handoff);
  const single = s.assetIds.length === 1, each = Math.max(1.1, Math.min(single ? 6 : 2.6, (d.recipe.targetSec[1] - handoff) / rest.length));
  for (const x of rest) { const from = b.now, n = Math.min(x.t1 - x.t0, Math.max(0.8, b.snap(from + each) - from)); c.shoot(x.assetId, x.t0, n, framing(x), { beat: x === paid ? 'The liveliest moment' : 'Clip', evidenceId: x.evidenceId }); if (x === paid) b.payoff({ at: from + 0.2, text: 'The liveliest moment', evidenceId: paid.evidenceId }); }
  d.ending += rhythm(d);
  d.warnings.push('These clips have no sound of their own. The music is made by CUT and nothing you hear was recorded.');
  if (s.yours) d.warnings.push(whoseWords(s.yours.all));
  finishSound(d, null);
  return asSpecs(c, inTime(openers, handoff));
}
