import {
  activateOpening, assertUnlocked, clipEnd, edit, framesToSec, getSequence, insertTime, lockAt, LockedError, mapTime, newId, rippleDelete, secToFrames, setCaptionText, sourceTimeAt, unmapTime, withCutFrames,
  type AudioClip, type Change, type Clip, type Project, type Sequence, type Track, type VisualClip,
} from '@cut/core';
import { checkCut, LOOKS, measureText } from '@cut/director';
import { cleanStart, excerpt } from './excerpt.ts';
import type { Constraints, Intent } from './intents.ts';
import { restyle, type Restyled } from './restyle.ts';
import { pausesOf, punchPauses, spoken } from './speech.ts';

export interface AssistEnv {
  /** Stretches of a source with no speech and no other meaningful sound, in source seconds; null when CUT cannot tell. */
  quietSpans(assetId: string): Promise<[number, number][] | null>;
}
export interface Applied { summary: string; detail?: string; sequenceId: string; range?: [number, number]; change: Change; project: Project }
/** Something the request asked for that cannot be done here; the message is shown to the user. */
export class CannotDo extends Error {}

const sec = (s: number) => `${s.toFixed(1).replace(/\.0$/, '')} s`;
const narration = (p: Project, seq: Sequence, id: string): boolean => { const c = seq.tracks.flatMap((t) => t.clips).find((x) => x.id === id); return c?.kind === 'audio' && p.assets[c.assetId]?.origin === 'narration'; };
const isMusic = (t: Track, c: Clip) => t.kind === 'audio' && 'bus' in c && c.bus === 'music';
const paidAt = (p: Project, seq: Sequence): number | null => p.cuts.find((c) => c.sequenceId === seq.id)?.promise?.paidAtFrame ?? seq.markers.find((m) => m.kind === 'payoff')?.frame ?? null;
const family = (p: Project, id: string): Sequence[] => { const s = getSequence(p, id); return [s, ...(s.openings?.variants.map((v) => p.sequences[v.sequenceId]).filter(Boolean) ?? [])]; };

/** For an edit that adds or takes out time: the covers and the payoff stay on their shots. */
const timed = (seqId: string, recipe: (d: Project) => void) => (d: Project): void => withCutFrames(d, d.sequences[seqId], () => recipe(d));

/** Closes [from,to) while the music plays on: a bed must never jump because a pause was removed above it. */
function tighten(seq: Sequence, from: number, to: number): void {
  const held: { t: Track; c: Clip }[] = [];
  for (const t of seq.tracks) for (const c of [...t.clips]) if (isMusic(t, c) && clipEnd(c) > from) { assertUnlocked(seq, t, c, c.start, clipEnd(c), 'music'); held.push({ t, c }); t.clips.splice(t.clips.indexOf(c), 1); }
  try { rippleDelete(seq, from, to); } finally {
    for (const { t, c } of held) { if (c.start >= to) c.start -= to - from; c.duration = Math.max(1, Math.min(c.duration, seq.duration - c.start)); t.clips.push(c); t.clips.sort((a, b) => a.start - b.start); }
  }
}

const short = (t: string): string => { const v = t.replace(/[.\s]+$/, ''); return v.length > 52 ? `${v.slice(0, 50).trimEnd()}…` : v; };

/** Keeps the shot with the payoff up for longer: a page simply stays, a recording plays on where there is quiet material left. */
function holdShot(p: Project, seq: Sequence, at: number, add: number, run: (summary: string, recipe: (d: Project) => void, extra?: Partial<Applied>) => Applied): Applied {
  const shot = seq.tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips).findLast((c) => (c.kind === 'capture' || c.kind === 'video') && at >= c.start && at < clipEnd(c));
  if (!shot || (shot.kind !== 'capture' && shot.kind !== 'video')) throw new CannotDo('The payoff is not on a shot that can be held.');
  const end = clipEnd(shot), group = [shot.id, ...seq.tracks.flatMap((t) => t.clips.filter((c) => c.id !== shot.id && shot.linkId && c.linkId === shot.linkId).map((c) => c.id))], seconds = framesToSec(add, seq.fps);
  if (shot.kind === 'video') {
    const from = sourceTimeAt(shot, shot.duration, seq.fps), to = from + seconds * shot.speed, asset = p.assets[shot.assetId];
    if (shot.timeMap || to > (asset?.video?.durationSec ?? 0) - 0.05 || Object.values(p.transcripts).some((t) => t.assetId === shot.assetId && t.words.some((w) => w.t1 > from + 0.05 && w.t0 < to))) throw new CannotDo(`The recording has nothing quiet left after this moment to hold on. Select the clip and choose Freeze under Curves, Speed.`);
  }
  return run(`Hold the payoff ${sec(seconds)} longer`, timed(seq.id, (d) => {
    const s = d.sequences[seq.id], held: { t: Track; c: Clip }[] = [];
    for (const t of s.tracks) for (const c of [...t.clips]) if (isMusic(t, c) && clipEnd(c) > end) { assertUnlocked(s, t, c, c.start, clipEnd(c), 'music'); held.push({ t, c }); t.clips.splice(t.clips.indexOf(c), 1); }
    insertTime(s, end, add);
    for (const t of s.tracks) for (const c of t.clips) if (group.includes(c.id) || (t.kind === 'visual' && c.kind === 'text' && clipEnd(c) === end)) {
      assertUnlocked(s, t, c, c.start, clipEnd(c));
      if (c.kind === 'capture') { const z = c.timeMap.at(-1)!; c.timeMap.push({ f: Math.max(z.f, c.duration) + add, s: mapTime(c.timeMap, c.duration) }); }
      c.duration += add;
    }
    for (const { t, c } of held) { if (c.start >= end) c.start += add; else c.duration += add; t.clips.push(c); t.clips.sort((a, b) => a.start - b.start); }
  }), { range: [end, end + add], detail: 'Everything after it moves back by the same time.' });
}

const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();

/** Runs one intent. Throws CannotDo or LockedError with a sentence for the user; the project passed in is never modified. */
export async function applyIntent(p: Project, seqId: string, intent: Intent, limits: Constraints, env: AssistEnv): Promise<Applied> {
  const seq = getSequence(p, seqId), fps = seq.fps, f = (s: number) => secToFrames(s, fps), body = seq.openings?.handoff ?? 0;
  const shield: [number, number] | null = limits.protect ? [limits.protect.from === 'after-opening' ? body : f(limits.protect.from), (limits.protect.from === 'after-opening' ? body : f(limits.protect.from)) + f(limits.protect.seconds)] : null;
  const shielded = (a: number, b: number) => !!shield && a < shield[1] && b > shield[0];
  const run = (summary: string, recipe: (d: Project) => void, extra: Partial<Applied> = {}): Applied => { const r = edit(p, summary, recipe); if (!r.change.patches.length) throw new CannotDo('That is already how it is.'); return { summary, sequenceId: seqId, ...extra, change: r.change, project: r.project }; };
  switch (intent.do) {
    case 'payoff-first': {
      const at = paidAt(p, seq);
      if (at === null) throw new CannotDo('CUT does not know which moment is the payoff here. Add a payoff marker to it and ask again.');
      const o = seq.openings;
      if (!o) {
        const len = Math.min(f(2), seq.duration - at);
        if (shield) throw new CannotDo('This timeline has no separate opening, so putting the payoff first would push back the part you asked to leave alone.');
        return run('Open on the payoff', timed(seqId, (d) => {
          const s = d.sequences[seqId], ex = excerpt(p, seq, at, len, 'Payoff first');
          for (const t of s.tracks) for (const c of t.clips) { assertUnlocked(s, t, c, c.start, clipEnd(c)); c.start += len; }
          for (const m of s.markers) m.frame += len;
          s.duration += len;
          d.sequences[ex.id] = ex;
          s.tracks.push({ id: newId('trk'), kind: 'visual', name: 'Payoff first', locked: false, hidden: false, muted: false, solo: false, height: 64, burnIn: true, clips: [{ id: newId('clip'), kind: 'sequence', name: 'Payoff first', sequenceId: ex.id, sourceIn: 0, start: 0, duration: len, box: [s.width, s.height], locked: false, enabled: true, transform: { x: s.width / 2, y: s.height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] }] });
        }), { range: [0, len], detail: `Repeats the payoff for ${sec(framesToSec(len, fps))} at the start.` });
      }
      const from = Math.max(body, Math.min(cleanStart(seq, at, fps.num / fps.den), seq.duration - o.handoff));
      return run('Open on the payoff', (d) => {
        const ex = excerpt(p, seq, from, o.handoff, 'Payoff first'), s = d.sequences[seqId];
        d.sequences[ex.id] = ex;
        s.openings!.variants.push({ id: ex.id, label: 'Payoff first', hypothesis: 'Seeing the outcome at once gives people a reason to watch how it happened.', sequenceId: ex.id });
        activateOpening(d, seqId, ex.id);
      }, { range: [0, o.handoff], detail: `Added as a new opening of the same length. Everything from ${sec(framesToSec(o.handoff, fps))} on is untouched, and the old opening is still there to switch back to.` });
    }
    case 'opening': {
      const o = seq.openings;
      const v = typeof intent.pick === 'number' ? o?.variants[intent.pick - 1] : o?.variants.find((x) => norm(x.label).includes(norm(String(intent.pick))));
      if (!v) throw new CannotDo(o ? `This cut has ${o.variants.length} openings: ${o.variants.map((x) => x.label).join(', ')}.` : 'This timeline has no alternative openings.');
      return run(`Use the opening “${v.label}”`, (d) => activateOpening(d, seqId, v.id), { range: [0, o!.handoff] });
    }
    case 'look': {
      const look = LOOKS[intent.look];
      if (!look) throw new CannotDo(`There is no look called “${intent.look}”.`);
      const cut = p.cuts.find((c) => c.sequenceId === seqId), was = cut?.look;
      if (was === look.id) throw new CannotDo(`This cut already has the ${look.label.toLowerCase()} look. Name what should change, such as the captions, the music or the text.`);
      let done: Restyled = { kept: 0, changed: 0 };
      const r = run(`Restyle as ${look.label}`, (d) => { done = restyle(d, p, family(d, seqId), look, was); if (!done.changed) throw new LockedError('Everything this would change'); const c = d.cuts.find((x) => x.id === cut?.id); if (c) c.look = look.id; });
      if (r.project.sequences[seqId].duration !== seq.duration) throw new Error('Restyling must not change timing.');
      // The same check a new cut goes through, so a restyle never quietly makes text hard to read.
      const before = cut ? checkCut(p, cut) : [], fresh = cut ? checkCut(r.project, r.project.cuts.find((c) => c.id === cut.id)!).filter((w) => !before.includes(w)) : [];
      return { ...r, detail: `Type, colours, corners, transitions and sound character. Every cut stays on the same frame.${done.kept ? ` ${done.kept === 1 ? 'One locked clip keeps' : `${done.kept} locked clips keep`} the old look.` : ''}${fresh.length ? ` Worth a look: ${fresh[0]}` : ''}` };
    }
    case 'dead-air': {
      const { found, unknown, narrated } = await pausesOf(p, seq, env.quietSpans, intent.longerThan ?? 0.5), hz = fps.num / fps.den, breath = f(0.18);
      if (!found.length) throw new CannotDo(narrated ? 'The gaps between the narrated lines are where something happens on the page, so there is no dead air to remove.' : unknown ? 'CUT cannot tell silence from quiet sound in this material yet. Let the footage analysis finish and ask again.' : 'There are no pauses longer than about half a second to remove.');
      const wish = intent.keepPauseBefore, named = wish !== undefined && wish !== 'last' && wish !== 'payoff';
      const targets = wish === undefined ? [] : named ? found.filter((x) => norm(x.before).includes(norm(wish))).slice(0, 1).map((pause) => ({ pause, what: '' })) : punchPauses(found, spoken(p, seq), paidAt(p, seq), hz, wish);
      if (named && !targets.length) throw new CannotDo(`There is no pause before “${wish}” on this timeline, so nothing was removed.`);
      const split = () => { const stay = new Set(targets.map((x) => x.pause)), free = found.filter((x) => !stay.has(x) && !shielded(x.from, x.to)); return { busy: free.filter((x) => x.job && x.job !== 'the ending'), cuts: free.filter((x) => !x.job).map((x) => [x.from + breath, x.to - breath] as const).filter(([a, b]) => b - a >= 0.15 * hz) }; };
      let { busy, cuts } = split();
      // With two candidates for the punchline and nothing else to remove, the last thing said is the one people mean.
      if (!cuts.length && targets.length > 1) { targets.shift(); ({ busy, cuts } = split()); }
      const said = (x: { from: number; to: number; before: string }, what = '') => `the ${sec(framesToSec(x.to - x.from, fps))} pause at ${sec(framesToSec(x.from, fps))}${what === 'the payoff' ? ', which leads up to the payoff' : what && x.before ? ` before ${what}, “${short(x.before)}”` : x.before ? ` before “${short(x.before)}”` : ''}`;
      const stays = [targets.length ? `Keeps ${targets.map((x) => said(x.pause, x.what)).join(' and ')}.` : '', busy.length ? `Also keeps ${said(busy[0])}, because there is ${busy[0].job} in it${busy.length > 1 ? `, and ${busy.length - 1} more like it` : ''}.` : ''].filter(Boolean).join(' ');
      if (!cuts.length) throw new CannotDo(`There is no other dead air in this cut. ${stays}`.trim());
      const total = framesToSec(cuts.reduce((s, [a, b]) => s + b - a, 0), fps);
      return run(`Remove ${cuts.length} pause${cuts.length === 1 ? '' : 's'}`, timed(seqId, (d) => { for (const [a, b] of [...cuts].reverse()) tighten(d.sequences[seqId], a, b); }), { detail: `Takes out ${sec(total)} and leaves a natural breath at each join. ${stays}`.trim() });
    }
    case 'length': {
      const goal = f(intent.seconds);
      if (goal >= seq.duration) throw new CannotDo(`This is already ${sec(framesToSec(seq.duration, fps))}. CUT will not pad it.`);
      const found = (await pausesOf(p, seq, env.quietSpans, 0.45)).found.filter((x) => !x.job);
      let need = seq.duration - goal;
      const cuts: [number, number][] = [];
      for (const x of found.filter((y) => !shielded(y.from, y.to)).sort((a, b) => b.to - b.from - (a.to - a.from))) { if (need <= 0) break; const a = x.from + f(0.15), b = Math.min(x.to - f(0.15), a + need); if (b > a) { cuts.push([a, b]); need -= b - a; } }
      if (need > f(0.2)) {
        const pay = paidAt(p, seq), spare = spoken(p, seq).filter((x) => !narration(p, seq, x.clipId) && x.from >= body && !shielded(x.from, x.to) && !(pay !== null && pay >= x.from - 6 && pay < x.to + 6)).sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, 2);
        throw new CannotDo(`Removing every pause only gets this to ${sec(framesToSec(goal + need, fps))}. Going to ${sec(intent.seconds)} would mean cutting something that is said or shown.${spare.length ? ` You could ask to cut ${spare.map((x) => `“${short(x.text)}” (${sec(framesToSec(x.to - x.from, fps))})`).join(' or ')}.` : ' Tell me which part can go.'}`);
      }
      return run(`Shorten to ${sec(intent.seconds)}`, timed(seqId, (d) => { for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) tighten(d.sequences[seqId], a, b); }), { detail: `Only pauses were removed (${cuts.length}).` });
    }
    case 'captions': return run(intent.show !== undefined ? `Turn captions ${intent.show ? 'on' : 'off'}` : intent.move ? `Move captions ${intent.move}` : `Make captions ${intent.size! > 1 ? 'larger' : 'smaller'}`, (d) => {
      let any = false;
      for (const s of family(d, seqId)) for (const t of s.tracks) if (t.kind === 'caption') {
        any = true; assertUnlocked(s, t, null, 0, s.duration, 'captions');
        for (const c of t.clips) if (c.locked) assertUnlocked(s, t, c, c.start, clipEnd(c), 'captions');
        if (intent.show !== undefined) t.hidden = !intent.show;
        if (intent.size && t.captionStyle) {
          const was = t.captionStyle.size, now = Math.round(Math.min(s.width * 0.12, Math.max(s.width * 0.035, was * intent.size)));
          t.captionStyle.size = now;
          // The second speaker's subtitles carry a size of their own.
          for (const c of t.clips) if (c.kind === 'caption' && c.style?.size) c.style.size = Math.round((c.style.size * now) / was);
        }
        if (intent.move) t.captionY = Math.round(Math.min(s.height * 0.85, Math.max(s.height * 0.12, (t.captionY ?? s.height * 0.66) + (intent.move === 'up' ? -1 : 1) * s.height * 0.07)));
        if (intent.color && t.captionStyle) t.captionStyle.color = intent.color;
      }
      if (!any) throw new CannotDo('There are no captions on this timeline.');
    });
    case 'replace-text': {
      let hits = 0;
      const want = norm(intent.from);
      return run(`Change “${intent.from}” to “${intent.to}”`, (d) => {
        for (const s of family(d, seqId)) for (const t of s.tracks) for (const c of t.clips) {
          if ((c.kind !== 'text' && c.kind !== 'caption') || !norm(c.text).includes(want)) continue;
          const next = c.text.replace(new RegExp(intent.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'), () => intent.to);
          if (next === c.text) continue;
          hits++;
          if (c.kind === 'caption') setCaptionText(s, c.id, next); else { assertUnlocked(s, t, c, c.start, clipEnd(c), 'captions'); c.text = next; c.spans = []; }
        }
        if (!hits) throw new CannotDo(`“${intent.from}” does not appear in any text or caption here.`);
      });
    }
    case 'hook-text': {
      const now = seq.openings && getSequence(p, seq.openings.variants.find((v) => v.id === seq.openings!.active)?.sequenceId ?? seqId), says = (c: Clip) => c.kind === 'text' && (c.role === 'hook' || c.role === 'title');
      const place = [now, seq].find((s) => s?.tracks.some((t) => t.clips.some((c) => says(c) && (s !== seq || c.start < f(4)))));
      if (!place) throw new CannotDo('This cut has no headline at the start. Add a text there, or quote the words to change.');
      const which = place === now ? seq.openings!.variants.find((v) => v.id === seq.openings!.active)!.label : '';
      return run(`Make the hook say “${short(intent.to)}”`, (d) => {
        const s = d.sequences[place.id], t = s.tracks.find((x) => x.clips.some(says))!, c = t.clips.find(says)!;
        if (c.kind !== 'text') return;
        assertUnlocked(s, t, c, c.start, clipEnd(c), 'captions');
        // Longer words get smaller rather than spreading over the picture below them.
        const inner = c.maxWidth - (c.style.box?.padX ?? 0) * 2, high = (text: string, size: number) => measureText(text, { ...c.style, size }, inner).height, room = high(c.text, c.style.size) * 1.03;
        let size = c.style.size;
        while (size > c.style.size * 0.6 && high(intent.to, size) > room) size *= 0.96;
        c.text = intent.to; c.spans = []; c.style.size = Math.round(size);
      }, { range: place === now ? [0, seq.openings!.handoff] : undefined, detail: which ? `In the opening “${which}”. The other openings keep their own words.` : undefined });
    }
    case 'level': {
      const name = { voice: 'voice', source: 'original sound', sfx: 'effects', music: 'music' }[intent.bus];
      return run(typeof intent.db === 'number' ? `${intent.db > 0 ? 'Raise' : 'Lower'} the ${name} by ${Math.abs(intent.db)} dB` : `Turn the ${name} ${intent.db}`, (d) => {
        const s = d.sequences[seqId], used = family(d, seqId).some((x) => x.tracks.some((t) => t.clips.some((c) => 'bus' in c && c.bus === intent.bus)));
        if (!used) throw new CannotDo(`There is no ${name} on this timeline.`);
        if (intent.bus === 'music') { const l = lockAt(s, null, 0, s.duration, 'music'); if (l) throw new LockedError('The music', l.id); }
        const b = s.buses.find((x) => x.id === intent.bus);
        if (!b) throw new CannotDo(`This timeline has no ${name} channel.`);
        if (typeof intent.db === 'number') b.gain = Math.max(-40, Math.min(12, b.gain + intent.db)); else b.muted = intent.db === 'off';
      });
    }
    case 'hold': {
      const add = f(intent.seconds), at = intent.where === 'end' ? seq.duration : paidAt(p, seq);
      if (at === null) throw new CannotDo('CUT does not know which moment is the payoff here. Add a payoff marker to it and ask again.');
      if (intent.where === 'payoff') return holdShot(p, seq, at, add, run);
      return run(`Hold the ending ${sec(intent.seconds)} longer`, (d) => {
        const s = d.sequences[seqId], old = s.duration;
        for (const t of s.tracks) for (const c of t.clips) if (clipEnd(c) === old && c.kind !== 'audio' && (t.kind !== 'audio' || isMusic(t, c))) { assertUnlocked(s, t, c, c.start, clipEnd(c)); if ('timeMap' in c && c.timeMap) { const last = c.timeMap.at(-1)!; c.timeMap.push({ f: Math.max(last.f, c.duration) + add, s: last.s }); } c.duration += add; }
        s.duration = old + add;
      }, { range: [at, at + add] });
    }
    case 'remove-line': {
      const want = norm(intent.quote), hits: [number, number][] = [];
      for (const t of seq.tracks) for (const c of t.clips) {
        if (c.kind !== 'audio') continue;
        const tr = Object.values(p.transcripts).find((x) => x.assetId === c.assetId);
        if (!tr) continue;
        const words = tr.words.map((w) => norm(w.text)), parts = want.split(' ');
        for (let i = 0; i + parts.length <= words.length; i++) if (parts.every((w, j) => words[i + j] === w)) { const map = [{ f: 0, s: c.sourceIn }, { f: c.duration, s: sourceTimeAt(c as AudioClip, c.duration, fps) }], a = unmapTime(map, tr.words[i].t0), b = unmapTime(map, tr.words[i + parts.length - 1].t1); if (a !== null && b !== null) hits.push([c.start + Math.max(0, Math.round(a) - 1), c.start + Math.min(c.duration, Math.round(b) + 2)]); }
      }
      // A narrated line was laid over the picture, so taking it out leaves the picture alone.
      const voiced = hits.length ? [] : seq.tracks.flatMap((t) => t.clips.filter((c) => narration(p, seq, c.id) && norm(c.name).includes(want)));
      if (voiced.length) return run(`Take out “${intent.quote}”`, (d) => {
        const s = d.sequences[seqId];
        for (const v of voiced) for (const t of s.tracks) for (const c of [...t.clips]) if (c.id === v.id || (c.kind === 'caption' && norm(c.text) === norm(v.name) && c.start < clipEnd(v) && clipEnd(c) > v.start)) { assertUnlocked(s, t, c, c.start, clipEnd(c)); t.clips.splice(t.clips.indexOf(c), 1); }
      }, { range: [voiced[0].start, clipEnd(voiced[0])], detail: 'Only the voice goes. The picture stays as it was.' });
      if (!hits.length) throw new CannotDo(`Nobody says “${intent.quote}” on this timeline. Quote words that are said there, or select the part and delete it.`);
      if (hits.some(([a, b]) => shielded(a, b))) throw new CannotDo('That line is inside the part you asked to leave alone.');
      return run(`Cut “${intent.quote}”`, timed(seqId, (d) => { for (const [a, b] of [...hits].reverse()) tighten(d.sequences[seqId], a, b); }), { range: hits[0], detail: 'Check that what remains still means what was said.' });
    }
    case 'remove-shot': {
      const main = seq.tracks.filter((t) => t.kind === 'visual').sort((a, b) => b.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)).length - a.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)).length)[0];
      const shots = main?.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)) ?? [], c = shots.at(intent.index < 0 ? intent.index : intent.index - 1);
      if (!c) throw new CannotDo(`There ${shots.length === 1 ? 'is one shot' : `are ${shots.length} shots`} on the main picture track after the opening.`);
      if (shielded(c.start, clipEnd(c))) throw new CannotDo('That shot is inside the part you asked to leave alone.');
      return run('Remove a shot', timed(seqId, (d) => tighten(d.sequences[seqId], c.start, clipEnd(c))), { range: [c.start, clipEnd(c)] });
    }
    case 'closer': {
      const at = paidAt(p, seq);
      return run(intent.where === 'payoff' ? 'Move in on the payoff' : 'Frame everything tighter', (d) => {
        let any = false;
        for (const s of family(d, seqId)) for (const t of s.tracks) for (const c of t.clips) {
          if (intent.where === 'payoff' && (s.id !== seqId || at === null || c.start > at || clipEnd(c) <= at)) continue;
          if (s.id === seqId && shielded(c.start, clipEnd(c))) continue;
          const zoom = (v: number[], i: number) => { v[i] /= intent.amount; };
          if (c.kind === 'capture') { assertUnlocked(s, t, c, c.start, clipEnd(c), 'framing'); any = true; if (Array.isArray(c.view)) zoom(c.view, 2); else if ('keys' in c.view) c.view.keys.forEach((k) => zoom(k.v, 2)); }
          if (c.kind === 'video') { assertUnlocked(s, t, c, c.start, clipEnd(c), 'framing'); any = true; const tr = (c as VisualClip).transform; if (typeof tr.scale === 'number') tr.scale *= intent.amount; else if ('keys' in tr.scale) tr.scale.keys.forEach((k) => { k.v *= intent.amount; }); }
        }
        if (!any) throw new CannotDo('There is no picture there to move in on.');
      });
    }
    case 'lock': return run(`${intent.on ? 'Lock' : 'Unlock'} ${intent.what === 'all' ? 'everything' : intent.what}`, (d) => {
      const s = d.sequences[seqId];
      if (intent.on) s.locks.push({ id: newId('lock'), from: 0, to: s.duration, trackIds: [], what: [intent.what], reason: 'locked from chat' });
      else { const before = s.locks.length; s.locks = s.locks.filter((l) => !(intent.what === 'all' || l.what.includes(intent.what))); if (s.locks.length === before) throw new CannotDo('Nothing like that is locked.'); }
    });
  }
}
