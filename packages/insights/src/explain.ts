/**
 * Reasons viewers might have left, and issues that might make them leave.
 * Both read only what is on the timeline. Neither can see why anybody really left, so an explanation is always a hypothesis
 * and a predicted issue never carries audience numbers.
 */
import { at, framesToSec, type Cut, type Project } from '@cut/core';
import type { Drop } from './drops.ts';
import { gainAt, isBed, quietRanges, readTimeline, secs, short, stillStretch, type Span, type Timeline } from './timeline.ts';

export type AlternateKind = 'payoff-forward' | 'tighten-setup' | 'swap-opening' | 'hold-result' | 'remove-beat';
export type Cause = 'long-setup' | 'nothing-changes' | 'text-too-fast' | 'answer-given' | 'hard-to-read' | 'dead-air' | 'level-change' | 'new-subject' | 'weak-opening' | 'unclear-point' | 'not-for-them';
export interface Explanation {
  type: 'hypothesis'; cause: Cause;
  text: string;
  /** What is on the timeline there. These are facts; the text above is a guess built on them. */
  facts: string[];
  /** Changes that would test it, best first. */
  tests: AlternateKind[];
}
interface Found extends Explanation { score: number }

/** Thresholds are CUT's own rules of thumb for deciding what is worth looking at. They are not taken from any platform. */
export const RULES = { charsPerSec: 22, stillSec: 2.5, stillVideoSec: 4.5, quietSec: 0.9, words: 18, elements: 4, minTextPx: 34, levelDb: 6, lateResultShare: 0.6, tailSec: 4 };

interface Read extends Span { text: string; perSec: number }
/** Reading speed of every text and subtitle that overlaps a range. */
function readingSpeeds(t: Timeline, from: number, to: number): Read[] {
  return [...t.texts.map((x) => ({ from: x.from, to: x.to, text: x.clip.text })), ...t.captions].filter((x) => x.from < to && x.to > from && x.text.trim().length > 6)
    .map((x) => ({ ...x, perSec: x.text.trim().length / framesToSec(x.to - x.from, t.fps) }));
}
function textLoad(t: Timeline, frame: number): { words: number; elements: number; smallest: { px: number; text: string } | null } {
  const on = t.texts.filter((x) => x.from <= frame && x.to > frame), cue = t.captions.find((c) => c.from <= frame && c.to > frame);
  const count = (s: string) => s.split(/\s+/).filter(Boolean).length;
  const sizes = on.map((x) => ({ text: x.clip.text, px: (x.clip.style.size * at(x.clip.transform.scale, frame - x.origin, { fps: t.fps.num / t.fps.den, duration: x.clip.duration }) * 1080) / Math.min(t.width, t.height) })).sort((a, b) => a.px - b.px);
  return { words: on.reduce((n, x) => n + count(x.clip.text), 0) + (cue ? count(cue.text) : 0), elements: on.length + (cue ? 1 : 0), smallest: sizes[0] ?? null };
}
/** Jumps in level between neighbouring pieces of voice or original sound, and music starting or stopping. */
function levelChanges(t: Timeline): { frame: number; fact: string; db: number }[] {
  const out: { frame: number; fact: string; db: number }[] = [], s = (f: number) => secs(framesToSec(f, t.fps));
  const parts = t.audio.filter((a) => !isBed(a.clip) && a.clip.bus !== 'sfx').sort((a, b) => a.from - b.from);
  for (const a of parts) for (const b of parts) {
    if (a === b || Math.abs(a.to - b.from) > 3) continue;
    const db = gainAt(b, b.from, t.fps) - gainAt(a, a.to - 1, t.fps);
    if (Math.abs(db) >= RULES.levelDb) out.push({ frame: b.from, db: Math.abs(db), fact: `The level set on the sound goes ${db > 0 ? 'up' : 'down'} by ${Math.round(Math.abs(db))} dB at ${s(b.from)}.` });
  }
  for (const m of t.audio.filter((a) => isBed(a.clip) && a.clip.bus === 'music')) {
    if (m.from > 0) out.push({ frame: m.from, db: 6, fact: `Music starts at ${s(m.from)}.` });
    if (m.to < t.duration - 2) out.push({ frame: m.to, db: 6, fact: `Music stops at ${s(m.to)}.` });
  }
  return out;
}

export function explain(drop: Drop, project: Project, cut: Cut): [Explanation, Explanation] {
  const t = readTimeline(project, cut.sequenceId, cut), f = drop.steepestFrame, s = (x: number) => secs(framesToSec(x, t.fps)), fps = t.fps.num / t.fps.den;
  const found: Found[] = [];
  const add = (cause: Cause, score: number, text: string, facts: string[], tests: AlternateKind[]) => found.push({ type: 'hypothesis', cause, score, text, facts, tests });
  // Lines often end in a full stop of their own, which then ends the sentence too.
  const quote = (text: string) => `“${short(text)}”${/[.!?…]$/.test(short(text)) ? '' : '.'}`;
  const line = drop.moment.line ? `The line there is ${quote(drop.moment.line.text)}` : 'Nothing is being said there.';

  if (drop.zone === 'opening') {
    const text = drop.moment.onScreenText[0]?.text ?? t.texts[0]?.clip.text;
    add('weak-opening', 0.75, 'The opening may not tell the right viewer quickly enough that this is for them.', [text ? `The first text is ${quote(text)}` : 'There is no text on screen here.', line], ['swap-opening']);
  }
  const opening = drop.zone === 'opening', still = stillStretch(t, f), stillSec = framesToSec(still.to - still.from, t.fps), only = drop.moment.picture[0]?.kind === 'video';
  if (stillSec >= (only ? RULES.stillVideoSec : RULES.stillSec)) add('nothing-changes', 0.45 + Math.min(0.4, stillSec / 15), 'The picture may have stopped giving people anything new to look at.',
    [`There is no cut, new text, action or camera move from ${s(still.from)} to ${s(still.to)}.`, ...(only ? ['This is recorded footage, so there may be movement inside the shot that the timeline does not show. Replay it to check.'] : [])], ['tighten-setup', 'remove-beat']);
  const fast = readingSpeeds(t, drop.fromFrame, Math.max(drop.toFrame, drop.fromFrame + 1)).filter((r) => r.perSec > RULES.charsPerSec).sort((a, b) => b.perSec - a.perSec)[0];
  if (fast) add('text-too-fast', 0.5 + Math.min(0.35, (fast.perSec / RULES.charsPerSec - 1) / 2), 'People may not have had time to read the text, and lost the thread.', [`“${short(fast.text)}” is on screen for ${s(fast.to - fast.from)}, which is ${Math.round(fast.perSec)} characters a second.`], []);
  const load = textLoad(t, f);
  if (load.words > RULES.words || load.elements >= RULES.elements || (load.smallest && load.smallest.px < RULES.minTextPx)) add('hard-to-read', 0.55, 'The frame may be too hard to take in on a phone.',
    [`${load.words} words in ${load.elements} separate places are on screen at ${s(f)}.`, ...(load.smallest && load.smallest.px < RULES.minTextPx ? [`“${short(load.smallest.text, 40)}” is only ${Math.round(load.smallest.px)} pixels tall on a 1080-pixel-wide phone frame.`] : [])], []);
  const quiet = quietRanges(t, 0, t.duration).find((q) => q.from <= f && q.to > f), quietSec = quiet ? framesToSec(quiet.to - quiet.from, t.fps) : 0;
  const recording = t.audio.some((a) => a.from <= f && a.to > f && !isBed(a.clip) && a.clip.kind === 'audio');
  if (!opening && quiet && quietSec >= RULES.quietSec && t.audio.length && (t.words.length || !recording)) add('dead-air', 0.4 + Math.min(0.4, quietSec / 5), 'The sound may have gone empty, so people took it as the end or a lull.',
    [`No words or effects are on the timeline from ${s(quiet.from)} to ${s(quiet.to)}.${recording ? ' The recording is still playing, so there may be sound that is not speech.' : ''}`], ['tighten-setup']);
  const jump = levelChanges(t).filter((x) => x.frame >= drop.fromFrame - 0.3 * fps && x.frame <= drop.toFrame).sort((a, b) => b.db - a.db)[0];
  if (jump) add('level-change', 0.5 + Math.min(0.3, jump.db / 40), 'A sudden change in the sound may have been jarring.', [jump.fact], []);
  const cutThere = drop.moment.edits.find((e) => e.what === 'cut' && e.frame > 1);
  if (cutThere) add('new-subject', 0.42, 'The change of shot may have felt like a different video, or like the point had been left behind.', [`There is a ${cutThere.label} at ${secs(cutThere.sec)}.`, line], ['remove-beat']);

  if (!t.payoff) add('unclear-point', 0.4, 'People may not yet know what they are waiting for.', [`This is ${s(f)} in, and no moment in this cut is marked as the result.`, line], ['swap-opening', 'remove-beat']);
  else if (t.payoff.frame > f) add('long-setup', 0.35 + Math.min(opening ? 0.3 : 0.55, framesToSec(t.payoff.frame - f, t.fps) / 8 + framesToSec(f, t.fps) / 30), 'The setup may be running long, so people left before the result.', [`The result first appears at ${s(t.payoff.frame)}, ${s(t.payoff.frame - f)} after this point.`, line], ['payoff-forward', 'tighten-setup', 'remove-beat']);
  else { const since = framesToSec(f - t.payoff.frame, t.fps); add('answer-given', 0.4 + Math.min(0.5, since / 6), 'People may have got what they came for and seen no reason to stay.', [`The result appeared at ${s(t.payoff.frame)}, ${secs(since)} earlier, and the video goes on for another ${s(t.duration - f)}.`], f >= t.payoff.to ? ['remove-beat', 'hold-result'] : ['hold-result', 'remove-beat']); }
  add('not-for-them', 0.2, 'This may simply be where people outside the intended audience decide to go, whatever the edit does.', [`${Math.round(drop.fromPct)}% were still watching at ${secs(drop.fromSec)} of ${s(t.duration)}, and ${Math.round(drop.toPct)}% at ${secs(drop.toSec)}.`], ['swap-opening']);

  const [a, b] = found.sort((x, y) => y.score - x.score).map(({ score: _score, ...e }) => e);
  return [a, b];
}

export interface PredictedIssue {
  /** A rule of thumb applied to the edit. Nobody has watched anything yet. */
  type: 'predicted-issue';
  id: string; cause: Cause; fromFrame: number; toFrame: number; fromSec: number; toSec: number;
  message: string; rule: string; basis: 'cut-rule-of-thumb'; suggestion: string;
}

/** What might cost viewers, judged from the edit alone. Shown apart from anything measured. */
export function predictedIssues(project: Project, sequenceId: string, cut?: Cut | null): PredictedIssue[] {
  const t = readTimeline(project, sequenceId, cut), out: PredictedIssue[] = [], sec = (f: number) => framesToSec(f, t.fps), s = (f: number) => secs(sec(f));
  const add = (cause: Cause, r: Span, message: string, rule: string, suggestion: string) => out.push({ type: 'predicted-issue', id: `issue_${cause}_${r.from}`, cause, fromFrame: r.from, toFrame: r.to, fromSec: sec(r.from), toSec: sec(r.to), message, rule, basis: 'cut-rule-of-thumb', suggestion });
  if (t.payoff && t.payoff.frame > t.duration * RULES.lateResultShare && sec(t.payoff.frame) > 6) add('long-setup', { from: 0, to: t.payoff.frame }, `The result first appears at ${s(t.payoff.frame)} of ${s(t.duration)}.`, `The result comes after ${RULES.lateResultShare * 100}% of the video.`, 'Try moving the result earlier or tightening the setup.');
  const tail = t.payoff ? t.duration - t.payoff.to : 0;
  if (t.payoff && sec(tail) > RULES.tailSec) add('answer-given', { from: t.payoff.to, to: t.duration }, `The video goes on for ${s(tail)} after the result.`, `More than ${RULES.tailSec} s follow the result.`, 'Check that the ending gives people a reason to stay.');
  for (let f = 0; f < t.duration;) {
    const st = stillStretch(t, f), video = t.pictures.filter((p) => p.from <= st.from && p.to > st.from).pop()?.clip.kind === 'video', limit = video ? RULES.stillVideoSec : RULES.stillSec;
    const isPayoff = t.payoff && st.from >= t.payoff.from && st.to <= t.payoff.to;
    if (sec(st.to - st.from) >= limit && !isPayoff) add('nothing-changes', st, `No cut, new text, action or camera move from ${s(st.from)} to ${s(st.to)}.${video ? ' There may be movement inside the footage itself.' : ''}`, `More than ${limit} s without a change on the timeline.`, 'Trim it, or leave it if the stillness is earning its time.');
    f = Math.max(f + 1, st.to);
  }
  for (const r of readingSpeeds(t, 0, t.duration)) if (r.perSec > RULES.charsPerSec) add('text-too-fast', r, `“${short(r.text)}” is on screen for ${s(r.to - r.from)}.`, `Faster than ${RULES.charsPerSec} characters a second.`, 'Hold it longer or shorten the wording.');
  for (const x of t.texts) {
    const l = textLoad(t, x.from);
    if (l.words > RULES.words || l.elements >= RULES.elements) { if (!out.some((i) => i.cause === 'hard-to-read' && i.fromFrame === x.from)) add('hard-to-read', x, `${l.words} words in ${l.elements} places are on screen at ${s(x.from)}.`, `More than ${RULES.words} words, or ${RULES.elements} or more separate texts, at once.`, 'Show less at once.'); }
    else if (l.smallest && l.smallest.px < RULES.minTextPx && l.smallest.text === x.clip.text) add('hard-to-read', x, `“${short(x.clip.text, 40)}” is ${Math.round(l.smallest.px)} pixels tall at phone size.`, `Smaller than ${RULES.minTextPx} pixels on a 1080-pixel-wide frame.`, 'Make it bigger.');
  }
  // Without words or effects there is nothing to tell a pause from a video that is meant to be silent or music-only.
  if (t.words.length && t.audio.some((a) => !isBed(a.clip))) for (const q of quietRanges(t, 0, t.duration)) if (sec(q.to - q.from) >= RULES.quietSec * 1.5) add('dead-air', q, `No words or effects from ${s(q.from)} to ${s(q.to)}.`, `More than ${RULES.quietSec * 1.5} s with nothing said or heard on the timeline.`, 'Keep it if the pause sets up something. Otherwise trim it.');
  for (const j of levelChanges(t)) if (/dB/.test(j.fact)) add('level-change', { from: j.frame, to: j.frame + 1 }, j.fact, `A step of ${RULES.levelDb} dB or more between neighbouring sounds.`, 'Even out the two levels.');
  return out.sort((a, b) => a.fromFrame - b.fromFrame);
}
