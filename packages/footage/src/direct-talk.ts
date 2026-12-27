/** Directs what is told in words: a question and its answer, an argument, a lesson, an anecdote, one person talking to the camera. */
import { guardLine, type OpeningSpec } from '@cut/director';
import { STILL, type Framing } from './cutter.ts';
import { asSpecs, between, budgetFor, finishSound, fit, HEAR, mostFor, overLength, wayOpener, type Directing, type Opener, type Scene } from './direct.ts';
import type { Line } from './lines.ts';
import { plain, upper, type Reel } from './material.ts';
import { faceAt } from './people.ts';
import { bodyOf, fits, personFor, type Subject } from './reframe.ts';
import { punch, type Beat } from './stories.ts';
import { waysIn } from './ways-in.ts';

export const BEAT: Record<Beat['role'], string> = { problem: 'The problem', attempt: 'A try', failure: 'Still there', correction: 'Changed mind', turn: 'The cause', setup: 'The start', payoff: 'The result', reaction: 'Reaction', button: 'Last line', context: 'Context' };

export function directTalk(d: Directing): OpeningSpec[] {
  const { story: s, b, c, recipe, reel } = d, r = reel.get(s.assetIds[0])!, dest = recipe.destination, asked = s.beats.filter((x) => x.role === 'setup').flatMap((x) => x.lines).filter((l) => l.speaker !== undefined && s.beats.some((x) => x.role !== 'setup' && x.lines.some((y) => y.speaker !== l.speaker)));
  const beats = s.beats.filter((x) => !x.skip), told = beats.flatMap((x) => x.lines), paid = beats.find((x) => x.evidenceId === s.payoffId) ?? beats[beats.length - 1], talkers = new Set(told.map((l) => l.speaker)).size, premise = asked.find((l) => l.text === s.premise) ?? asked[asked.length - 1] ?? told[0];
  const host = asked[0]?.speaker, main = c.lead ?? told[0]?.speaker, page = recipe.look.framing.layout === 'page';
  const one = (speaker?: string): Subject => ({ type: 'person', speaker });
  /** Both people at once: side by side in a wide picture area, one above the other in a tall one. Whoever sits left in the room sits left here. */
  const pair = (from: number): Framing => {
    const p = personFor(r.analysis, { type: 'person', speaker: host }, from), g = personFor(r.analysis, { type: 'person', speaker: main }, from), beside = b.layout.picture[2] / b.layout.picture[3] > 0.95;
    if (!p || !g || p === g) return { type: 'one', subject: one(main) };
    const both = [bodyOf(faceAt(p, from)), bodyOf(faceAt(g, from))];
    if (fits(reelSize(r), b.layout.picture[2] / b.layout.picture[3], both, 0)) return { type: 'one', subject: { type: 'boxes', boxes: both }, zoom: 1 };
    const swap = beside && faceAt(p, from)[0] > faceAt(g, from)[0];
    return { type: 'stack', beside, top: one(swap ? main : host), bottom: one(swap ? host : main) };
  };

  // ── where the body starts, and the ways to get there ──
  const entry = waysIn({ lines: told, asked: told.filter((l) => asked.includes(l)), premise, paid, archetype: s.archetype, measure: (l, pauses) => c.measure(l, { ...HEAR, ...(pauses && { keepPauses: between(l) }) }), words: r.transcript?.words ?? [], listener: talkers > 1 && !!r.analysis.people.length, worth: punch, needed: (l) => paid.lines.includes(l) || (s.archetype === 'disagreement' && beats.some((x) => x.need === 1 && x.lines.includes(l))) });
  const lead = new Set(entry ? told.slice(0, entry.from) : []);
  const openers: Opener[] = (entry?.ways ?? []).map((w, n) => wayOpener(d, w, {
    ...(talkers > 1 && w.lines.at(-1)!.speaker && { listener: w.lines.at(-1)!.speaker }),
    // Each way in looks different from its first picture on. Two pictures share the frame only where the frame is tall enough for both to stay large.
    framing: (_c, l, i) => (i ? undefined : w.written ? { type: 'one', subject: { type: 'person', not: l.speaker }, step: 0.8 } : talkers > 1 && recipe.look.framing.layout === 'bleed' && (n === 0 ? l.speaker === host && dest !== 'tiktok' : n === 2) ? pair(l.t0) : { type: 'one', subject: one(l.speaker), step: n === 1 ? 0.8 : 1 }),
  }));
  if (entry) {
    b.openingUntil(entry.seconds);
    if (openers.length < 3) d.warnings.push(`Only ${openers.length === 1 ? 'one opening' : `${openers.length} openings`} can lead into this cut without repeating itself, cutting a sentence short or freezing somebody.`);
  }
  const handoff = entry?.seconds ?? 0;

  // ── the body ──
  const scenes: Scene[] = [], tail = (x: Beat, most: number) => Math.min(most, Math.max(0.16, x.lines[x.lines.length - 1].after - 0.15)), body = beats.map((x) => ({ ...x, lines: x.lines.filter((l) => !lead.has(l)) })).filter((x) => x.lines.length);
  let step = 0;
  const taught = dest === 'shorts' && s.archetype === 'tutorial', lesson = taught && recipe.look.framing.layout !== 'bleed', marks: { at: number; text: string }[] = [];
  c.onPicture = lesson; c.large = !lesson && page && b.height > b.width;
  const teach = (l: Line) => (taught && l.tags.has('instruction') ? imperative(l.text) : null), same = (l: Line, t: string) => t.split(' ').length >= (l.w1 - l.w0) * 0.75;
  body.forEach((x, i) => {
    const last = i === body.length - 1, need: Beat['need'] = i === 0 ? 1 : dest === 'reels' && x.need === 2 && x.evidenceId !== paid.evidenceId && !last ? 3 : x.need, pays = x.evidenceId === paid.evidenceId, next = body[i + 1];
    // Silence that belongs to the telling: before the payoff, and before a turn after somebody asked.
    const wait = pays || last ? [x.lines[0].t0 - 0.05, ...x.lines.slice(1).map((l) => l.t0 - 0.05)] : [], end = last ? tail(x, dest === 'reels' ? 1.3 : 1) : pays || next?.evidenceId === paid.evidenceId ? tail(x, 0.7) : tail(x, 0.24);
    const clash = talkers > 1 && dest === 'tiktok' && (x.role === 'correction' || x.role === 'reaction') && x.t1 - x.t0 < 3.6, answers = talkers > 1 && x.role === 'reaction' && x.t1 - x.t0 < 1.6;
    scenes.push({ name: x.role, need, sec: c.measure(x.lines, { tail: end }), lay: () => {
      const said = x.lines.filter((l) => { const t = teach(l); return t && same(l, t); }), heard = { type: 'person', not: x.lines[x.lines.length - 1].speaker } as Subject, reels = dest === 'reels' && talkers > 1;
      const p = c.talk(x.lines, {
        beat: BEAT[x.role], evidenceId: x.evidenceId, tail: end, keepPauses: wait, unsaid: said, ...(!pays && !last && !clash && { shows: s.inserts.filter((y) => y.says && x.lines.some((l) => y.says!.t >= l.t0 - 0.05 && y.says!.t < l.t1)) }),
        ...(clash ? { framing: () => pair(x.t0) } : answers && page ? { framing: () => ({ type: 'one', subject: one(x.lines[0].speaker), full: true }) } : {}),
        ...(reels && last && end > 0.8 && { close: { sec: Math.min(1.15, end - 0.2), framing: { type: 'one', subject: heard, full: page } } }),
      });
      if (pays) b.payoff({ at: p.from + 0.15, text: plain(paid.lines[paid.lines.length - 1].text), evidenceId: paid.evidenceId });
      for (const l of x.lines) { const text = teach(l), q = text ? p.pieces.find((y) => y.piece.words.some((w) => Math.abs(w.t0 - l.t0) < 0.02)) : null; if (text && q) { const from = q.at + Math.max(0, l.t0 - q.piece.from); if (lesson) marks.push({ at: from, text }); else b.step(++step, text, { at: from, to: Math.max(from + 2.6, q.at + Math.max(0, l.t1 - q.piece.from) + 0.3) }); } }
    } });
  });
  for (const x of fit(scenes, budgetFor(d) - handoff, mostFor(d) - handoff)) x.lay(x.sec);
  overLength(d);
  d.ending = lesson ? 'Holds the last piece of advice on screen.' : dest === 'reels' && talkers > 1 ? 'After the last line, stays on the listener for a moment.' : 'Ends on the last line, with the silence after it.';
  if (lesson) board(d, marks, handoff, told);
  // A name goes on screen only when its owner has typed it.
  const known = main && r.transcript?.speakers[main]?.label, who = known && !/^(?:speaker|voice|person)\s*\d*$/i.test(known) ? known : null;
  if (who && talkers > 1 && !lesson) nameTag(d, r, main!, who, handoff);
  c.subtitles();
  finishSound(d, r.asset.id);
  return asSpecs(c, openers);
}
const reelSize = (r: Reel) => ({ width: r.asset.video?.width ?? 16, height: r.asset.video?.height ?? 9 });

/** The advice stays up until the next piece of it, so it can be read, tried and photographed. */
function board(d: Directing, marks: { at: number; text: string }[], handoff: number, told: Line[]): void {
  const { b, c, recipe } = d, first = marks[0]?.at ?? c.now, before = told.filter((l) => c.used.has(l.id) && !l.tags.has('instruction'))[0];
  if (first - handoff > 1.2 && before && guardLine(before.text, d.facts).ok) b.hook(before.text, { at: handoff, to: first, animOut: STILL });
  // Two at a time, one under the other, so nothing that is still on screen has to move. Where there is no room for two, one by one.
  const { hook, safe, k } = b.layout, num = recipe.look.type.number, two = hook.maxHeight >= 390 * k, top = two ? hook.y - 24 * k : hook.y, room = Math.min(230 * k, safe[1] + safe[3] - top - (Math.min(num.size, 230) * Math.max(1, num.lineHeight) + 12) * k);
  marks.forEach((m, i) => {
    const second = two && i % 2 === 1, until = marks[two ? i - (i % 2) + 2 : i + 1]?.at ?? c.now, s = b.step(i + 1, m.text, { at: m.at, to: until, spot: { y: Math.round(top + (second ? room : 0)) } }), next = marks[i + 1];
    for (const t of [s.number, s.text]) { if (until === c.now) t.animOut = STILL; if (two && !second && next) t.transform.opacity = dimAt(b.frame(next.at) - t.start); }
  });
}
/** Steps back when the next piece of advice arrives, without becoming hard to read. */
const dimAt = (f: number) => ({ keys: [{ f: 0, v: 1, ease: 'hold' as const }, { f, v: 1, ease: 'inOut' as const }, { f: f + 9, v: 0.62, ease: 'hold' as const }] });

/** The guest's name under their face, in the first shot of theirs that lasts long enough to read it. It leaves with them. */
function nameTag(d: Directing, r: Reel, main: string, who: string, from: number): void {
  const { b, c, recipe } = d, l = b.layout, { panel, panelInk } = recipe.look.palette, shots: [number, number][] = [];
  for (let t = from; t < Math.min(c.now, from + 14); t += 0.1) if (c.faceOf(main, r.asset.id, t + 0.05)) { const x = shots.at(-1); if (x && t - x[1] < 0.15) x[1] = t; else shots.push([t, t]); }
  const shot = shots.find(([p, q]) => q - p >= 1.8), seen = shot && c.faceOf(main, r.asset.id, shot[0] + 0.1);
  if (!shot || !seen) return;
  const x = Math.round(Math.min(l.safe[0] + l.safe[2] - 330 * l.k, Math.max(l.safe[0] + 330 * l.k, seen.face[0] + seen.face[2] / 2)));
  b.label(who, { at: shot[0] + 0.15, to: Math.min(shot[1], shot[0] + 3), style: { family: recipe.look.type.caption.family, weight: 700, size: 52, color: panelInk, align: 'center', box: { color: panel, padX: 22, padY: 12, radius: recipe.look.framing.radius ? 14 : 0, mode: 'line' } }, spot: { x, y: Math.round(seen.face[1] + seen.face[3] + 60 * l.k), anchor: [0.5, 0], align: 'center', maxWidth: 660 * l.k, maxHeight: 130 * l.k, maxLines: 1 } });
}

/** "Then wipe it, slowly, before you test the edge" → "Wipe it". */
export function imperative(s: string): string | null { const t = plain(s.replace(/^(?:so|then|now|first|next|and|okay|just),? /i, '').split(/[,;:]| before | until | so that | because /i)[0]); return t.split(' ').length >= 2 && t.length <= 44 ? upper(t) : null; }
