/** Directs clips nobody speaks in. The picture tells it; the few words on screen say only what was measured, and nothing pretends to be recorded sound. */
import type { OpeningSpec } from '@cut/director';
import { guardLine } from '@cut/director';
import { pathOf, union, type Box } from '@cut/media';
import type { Framing } from './cutter.ts';
import { asSpecs, budgetFor, commonLength, finishSound, fit, hookOn, mostFor, overLength, type Directing, type Opener, type Scene } from './direct.ts';
import type { Beat } from './stories.ts';

const ORDINAL = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];

export function directTries(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, dest = recipe.destination, attempts = s.beats.filter((x) => x.attempt && x.role !== 'payoff'), changes = s.beats.filter((x) => x.role === 'correction'), paid = s.beats.find((x) => x.role === 'payoff')!, setup = s.beats.filter((x) => x.role === 'setup');
  const lines: { text: string; at: number; to: number; evidenceId?: string }[] = [];
  const line = (text: string, at: number, to: number, evidenceId?: string) => { if (guardLine(text, d.facts).ok && to - at > 0.5) lines.push({ text, at, to, evidenceId }); };
  const motionOf = (x: Beat) => { const a = reel.get(x.assetId)!.analysis; return a.motion.length ? { from: a.motion[0].from, to: a.motion.at(-1)!.to, box: union(a.motion.map((m) => m.box)) } : { from: 0, to: a.durationSec, box: [0, 0, 1, 1] as Box }; };
  const follow: Framing = { type: 'one', subject: { type: 'action' } }, whole = (x: Beat): Framing => ({ type: 'wide', box: motionOf(x).box }), at = (box?: Box): Framing => (box ? { type: 'one', subject: { type: 'boxes', boxes: [box] } } : follow);
  /** Where a try stops, together with the part that only moves in the last one: its stillness has to be seen to mean something later. */
  const stop = (x: Beat, t0: number, t1: number): Framing => {
    const v = reel.get(x.assetId)!.analysis.vision, spots = v ? pathOf(v, Math.floor(t0 * v.perSecond), Math.max(1, Math.ceil(t1 * v.perSecond))).map(([px, py]): Box => [px - 0.05, py - 0.05, 0.1, 0.1]) : [];
    return spots.length && paid.box ? { type: 'wide', box: union([...spots, paid.box]) } : whole(x);
  };
  const first = attempts[0], last = attempts[attempts.length - 1], nearer = s.inserts[0];
  b.useBeat();

  if (!first) return montage(d);
  const openers: Opener[] = [], done = motionOf(first), change = changes[0], stays = paid.need === 1 && s.strength >= 0.75;
  openers.push({ kind: 'problem', label: 'The first try, as it stops', hypothesis: 'Watching it stop short should make more people stay for the second try than the finished run does.', min: 1.6, max: Math.max(1.8, first.t1 - first.t0 - 0.5), build: (o, sec) => { o.shoot(first.assetId, Math.max(first.t0 + 0.3, Math.min(first.t1, done.to + 0.2) - sec), sec, follow, { at: 0, beat: 'First try', evidenceId: first.evidenceId }); hookOn(o, d, s.premise, sec); } });
  openers.push({ kind: 'result', label: 'The last moment first', hypothesis: 'Showing where it ends up should raise watch time if people want to see how it got there.', min: 1.4, max: paid.t1 - paid.t0 + 0.4, build: (o, sec) => { const from = Math.max(0, paid.t0 - 0.4); o.shoot(paid.assetId, from, sec, at(paid.box), { at: 0, beat: 'The result', evidenceId: paid.evidenceId }); hookOn(o, d, attempts.length === 2 ? 'This is the second try.' : 'This is the last try.', sec); } });
  if (change) openers.push({ kind: 'line', label: 'The one change first', hypothesis: 'Starting on hands at work should earn more saves, because it shows the part people can copy.', min: 1.4, max: change.t1 - change.t0, build: (o, sec) => { o.shoot(change.assetId, change.t0, sec, at(change.box), { at: 0, beat: 'The change', evidenceId: change.evidenceId }); hookOn(o, d, 'One thing changed.', sec); } });
  const lead: Opener['kind'] = dest === 'reels' ? 'result' : dest === 'shorts' ? 'line' : 'problem';
  openers.sort((x, y) => Number(y.kind === lead) - Number(x.kind === lead));
  const handoff = b.snap(commonLength(openers, 2.6), 'beat');
  b.openingUntil(handoff);

  const scenes: Scene[] = [], add = (x: Scene) => scenes.push(x), beats = (sec: number, most: number) => (n: number) => { const e = b.snap(b.now + n); return Math.min(most, Math.max(0.5, e - b.now)) || sec; };
  /** Runs from the start of the movement to where it ends, wide at the end so that the place it stops can be seen. */
  const run = (x: Beat, sec: number, need: Scene['need']) => add({ name: 'try', need, sec, least: 2.2, lay: (n) => {
    const m = motionOf(x), from = Math.max(x.t0, m.from + 0.15), t0 = b.now, close = Math.max(1, n - 1.6), end = Math.min(m.to + 0.3, x.t1);
    c.shoot(x.assetId, from, close, follow, { beat: `${ORDINAL[x.attempt! - 1]} try`, evidenceId: x.evidenceId });
    const t1 = Math.max(from + close, end - 1.6);
    c.shoot(x.assetId, t1, n - close, stop(x, t1, t1 + n - close), { beat: 'Where it ends', evidenceId: x.evidenceId });
    line(`${ORDINAL[x.attempt! - 1]} try.`, t0 + 0.1, t0 + 1.6, x.evidenceId);
    line('It ends here.', b.now - Math.min(1.1, n - close), b.now - 0.05, x.evidenceId);
  } });
  const adjust = (x: Beat) => add({ name: 'change', need: 1, sec: 2.2, least: 1.4, lay: (n) => { const t0 = b.now, dur = beats(2.2, x.t1 - x.t0)(n), span = Math.max(dur, Math.min(x.t1 - x.t0, dur * 1.5)), shot = b.videoClip(x.assetId, { from: x.t0, to: x.t0 + span, speed: span / dur, sound: 'none', transition: null, beat: 'The change', evidenceId: x.evidenceId, crop: x.box ? cropFor(d, x) : undefined }).picture; if (x.box) c.keepSeen(x.box, shot, t0, b.now); line('Then one thing is moved.', t0 + 0.1, b.now - 0.05, x.evidenceId); } });
  const finale = (sec: number, brief = false) => {
    // The moment itself lands on a bar line; the run before it gives up a little of its start for that.
    const lay = (n: number) => {
      const x = last, m = motionOf(x), t0 = b.now, near = nearer && dest !== 'shorts' ? (brief ? 1.2 : 1.7) : 0, want = Math.max(brief ? 1.8 : 2.4, n), bar = b.nextBar(t0 + want - 0.6), total = Math.min(bar - t0 > want + 1.2 ? want : bar - t0, paid.t0 - m.from + near), lead = brief ? 0 : Math.min(1.7, total * 0.35), rest = total - lead - near;
      if (lead) c.shoot(x.assetId, m.from + 0.15, lead, follow, { beat: `${ORDINAL[x.attempt! - 1]} try`, evidenceId: x.evidenceId });
      if (near) c.shoot(x.assetId, 0, near, { type: 'insert', insert: nearer, part: 'change' }, { beat: 'Closer', evidenceId: nearer.evidenceId });
      c.shoot(x.assetId, paid.t0 - rest, rest, follow, { beat: `${ORDINAL[x.attempt! - 1]} try`, evidenceId: x.evidenceId });
      line(`${ORDINAL[x.attempt! - 1]} try.`, t0 + 0.1, t0 + Math.max(1.2, lead), x.evidenceId);
      const p = b.now, hold = Math.min(paid.t1 - paid.t0, 2.8);
      const [shot] = c.shoot(paid.assetId, paid.t0, hold, at(paid.box), { beat: 'The result', evidenceId: paid.evidenceId });
      if (paid.box) c.keepSeen(paid.box, shot, p, p + hold);
      b.payoff({ at: p + 0.15, text: 'It gets further this time', evidenceId: paid.evidenceId });
      if (stays) line('This part stayed still the first time.', p + 0.7, p + hold, paid.evidenceId);
    };
    add({ name: 'finale', need: 1, sec: sec + 2.8, least: brief ? 4 : 5.4, lay: (n) => lay(n - 2.8) });
  };

  if (d.idea.archetype === 'comparison' && attempts.length >= 2) {
    // The first try, the change, then both tries at once from the same start. The one that stops early waits.
    run(attempts[attempts.length - 2], 3.4, 2);
    for (const x of changes) adjust(x);
    const a = attempts[attempts.length - 2], ma = motionOf(a), mz = motionOf(last), sec = Math.min(6.5, Math.max(ma.to - ma.from, 3)), path = [a, last].flatMap((x) => { const r = reel.get(x.assetId)!.analysis, m = motionOf(x), v = r.vision!; return pathOf(v, Math.floor((m.from + 1.2) * v.perSecond), Math.floor(m.to * v.perSecond)); }), wide = union([ma.box, mz.box]), y0 = Math.min(...path.map((q) => q[1])), y1 = Math.max(...path.map((q) => q[1])), area: Box = [wide[0], Math.max(0, y0 - 0.06), wide[2], Math.min(1, y1 + 0.06) - Math.max(0, y0 - 0.06)];
    add({ name: 'both', need: 1, sec, least: 3.5, lay: (n) => { const t0 = b.now; c.compare({ assetId: a.assetId, from: ma.from + 0.15 }, { assetId: last.assetId, from: mz.from + 0.15 }, n, area, { beat: 'Both tries', evidenceId: last.evidenceId }); line('Both tries, from the same start.', t0 + 0.1, t0 + 2.6, last.evidenceId); } });
    finale(1.2, true);
  } else {
    if (dest === 'shorts') for (const x of setup) add({ name: 'setup', need: 3, sec: 1.4, lay: (n) => { c.shoot(x.assetId, x.t0, n, whole(x), { beat: 'Setting up', evidenceId: x.evidenceId }); } });
    attempts.slice(0, -1).forEach((x, i) => { run(x, Math.min(4.6, done.to - done.from), i ? 2 : 1); });
    for (const x of changes) adjust(x);
    finale(5.2);
  }
  for (const x of fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff)) x.lay(x.sec);
  overLength(d);
  d.ending = 'Holds on the part that only moved in the last try, on a bar line of the music.';
  b.captionLines(lines);
  d.warnings.push('These clips have no sound of their own. The music is made by CUT and nothing you hear was recorded.');
  finishSound(d, null);
  return asSpecs(c, openers);
}
function cropFor(d: Directing, x: Beat) {
  const src = d.reel.get(x.assetId)!.asset.video!, [, , w, h] = d.b.layout.picture, sa = src.width / src.height, a = w / h, cw = a < sa ? a / sa : 1, ch = a < sa ? 1 : sa / a, cx = x.box![0] + x.box![2] / 2, cy = x.box![1] + x.box![3] / 2;
  return [Math.min(1 - cw, Math.max(0, cx - cw / 2)), Math.min(1 - ch, Math.max(0, cy - ch / 2)), cw, ch] as [number, number, number, number];
}

/** Clips in the order they were filmed, cut on the beat. */
function montage(d: Directing): OpeningSpec[] {
  const { story: s, b, c } = d, paid = s.beats.find((x) => x.role === 'payoff')!, rest = s.beats, framing = (x: Beat): Framing => ({ type: 'one', subject: { type: 'action', box: x.box } });
  const opener = (kind: Opener['kind'], x: Beat, label: string, hypothesis: string): Opener => ({ kind, label, hypothesis, min: 1.2, max: x.t1 - x.t0, build: (o, sec) => { o.shoot(x.assetId, x.t0, sec, framing(x), { at: 0, evidenceId: x.evidenceId }); hookOn(o, d, d.idea.title, sec); } });
  const openers = [opener('result', paid, 'The liveliest moment first', 'The strongest movement should stop more people than the first clip does.'), opener('problem', rest[0], 'The first clip first', 'Starting where it started should help people follow the order.')].filter((o, i, all) => !i || rest[0] !== paid || all.length < 2), handoff = b.snap(commonLength(openers, 2.2));
  b.openingUntil(handoff);
  const single = s.assetIds.length === 1, each = Math.max(1.1, Math.min(single ? 6 : 2.6, (d.recipe.targetSec[1] - handoff) / rest.length));
  for (const x of rest) { const from = b.now, n = Math.min(x.t1 - x.t0, Math.max(0.8, b.snap(from + each) - from)); c.shoot(x.assetId, x.t0, n, framing(x), { beat: x === paid ? 'The liveliest moment' : 'Clip', evidenceId: x.evidenceId }); if (x === paid) b.payoff({ at: from + 0.2, text: 'The liveliest moment', evidenceId: paid.evidenceId }); }
  d.warnings.push('These clips have no sound of their own. The music is made by CUT and nothing you hear was recorded.');
  finishSound(d, null);
  return asSpecs(c, openers);
}
