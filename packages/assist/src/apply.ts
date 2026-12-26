import {
  activateOpening, assertUnlocked, clearRange, clipEnd, edit, framesToSec, getSequence, isAnimated, lockAt, LockedError, newId, rippleDelete, secToFrames, setCaptionText, sourceTimeAt, unmapTime,
  type AudioClip, type Change, type Clip, type Project, type Sequence, type TextStyle, type Track, type VisualClip,
} from '@cut/core';
import { LOOKS, type Look } from '@cut/director';
import type { Constraints, Intent } from './intents.ts';

export interface AssistEnv {
  /** Stretches of a source with no speech and no other meaningful sound, in source seconds; null when CUT cannot tell. */
  quietSpans(assetId: string): Promise<[number, number][] | null>;
}
export interface Applied { summary: string; detail?: string; sequenceId: string; range?: [number, number]; change: Change; project: Project }
/** Something the request asked for that cannot be done here; the message is shown to the user. */
export class CannotDo extends Error {}

const sec = (s: number) => `${s.toFixed(1).replace(/\.0$/, '')} s`;
const isMusic = (t: Track, c: Clip) => t.kind === 'audio' && 'bus' in c && c.bus === 'music';
const paidAt = (p: Project, seq: Sequence): number | null => p.cuts.find((c) => c.sequenceId === seq.id)?.promise?.paidAtFrame ?? seq.markers.find((m) => m.kind === 'payoff')?.frame ?? null;
const family = (p: Project, id: string): Sequence[] => { const s = getSequence(p, id); return [s, ...(s.openings?.variants.map((v) => p.sequences[v.sequenceId]).filter(Boolean) ?? [])]; };

/** Closes [from,to) while the music plays on: a bed must never jump because a pause was removed above it. */
function tighten(seq: Sequence, from: number, to: number): void {
  const held: { t: Track; c: Clip }[] = [];
  for (const t of seq.tracks) for (const c of [...t.clips]) if (isMusic(t, c) && clipEnd(c) > from) { assertUnlocked(seq, t, c, c.start, clipEnd(c), 'music'); held.push({ t, c }); t.clips.splice(t.clips.indexOf(c), 1); }
  try { rippleDelete(seq, from, to); } finally {
    for (const { t, c } of held) { if (c.start >= to) c.start -= to - from; c.duration = Math.max(1, Math.min(c.duration, seq.duration - c.start)); t.clips.push(c); t.clips.sort((a, b) => a.start - b.start); }
  }
}

/** Copies `len` frames starting at `from` into a standalone sequence, without music (the main bed keeps playing underneath). */
function excerpt(seq: Sequence, from: number, len: number, name: string): Sequence {
  const s = JSON.parse(JSON.stringify(seq)) as Sequence;
  s.id = newId('seq'); s.name = name; s.role = 'opening'; s.locks = []; s.markers = []; delete s.openings; delete s.parent;
  for (const t of s.tracks) {
    t.id = newId('trk'); t.locked = false;
    for (const c of t.clips) c.locked = false;
    t.clips = t.clips.filter((c) => !isMusic(t, c));
    clearRange(s, t, 0, from); clearRange(s, t, from + len, Math.max(s.duration, from + len) + 1);
    for (const c of t.clips) { c.start -= from; c.id = newId('clip'); if ('in' in c) delete c.in; }
  }
  s.tracks = s.tracks.filter((t) => t.clips.length);
  s.duration = len;
  return s;
}

interface Pause { from: number; to: number; before: string }
/** Silent gaps between spoken words as they fall on the timeline. */
async function pauses(p: Project, seq: Sequence, env: AssistEnv, min: number): Promise<{ found: Pause[]; unknown: boolean }> {
  const found: Pause[] = [], fps = seq.fps;
  let unknown = false;
  for (const t of seq.tracks) for (const c of t.clips) {
    if (c.kind !== 'audio' || c.bus === 'music' || c.timeMap) continue;
    const tr = Object.values(p.transcripts).find((x) => x.assetId === c.assetId), quiet = await env.quietSpans(c.assetId);
    if (!quiet) { unknown = true; continue; }
    const a = c.sourceIn, b = sourceTimeAt(c, c.duration, fps), at = (s: number) => c.start + Math.round(((s - a) / c.speed) * (fps.num / fps.den));
    for (const [q0, q1] of quiet) {
      const x = Math.max(a, q0), y = Math.min(b, q1);
      if (y - x < min) continue;
      const next = tr?.sentences.find((s) => s.t1 > y - 0.05 && s.t0 < y + 1.5) ?? tr?.sentences.find((s) => s.t0 >= y - 0.05);
      found.push({ from: at(x), to: at(y), before: next?.text ?? '' });
    }
  }
  return { found: found.sort((x, y) => x.from - y.from), unknown };
}

const luma = (hex: string) => { const m = /^#([0-9a-f]{6})/i.exec(hex); if (!m) return 1; const v = parseInt(m[1], 16); return (0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255)) / 255; };
function restyleText(old: TextStyle, next: TextStyle, look: Look, onGround: boolean, k: number): TextStyle {
  const size = Math.min(next.size * k, old.size * 1.15);
  const color = old.box ? old.color : onGround ? look.palette.ink : luma(old.color) > 0.5 ? look.palette.onPicture : look.palette.ink;
  return { ...next, size, align: old.align, color, box: old.box ? { ...old.box, color: look.palette.panel, radius: next.box?.radius ?? old.box.radius } : undefined, ...(old.box ? { color: look.palette.panelInk } : {}) };
}
function restyle(p: Project, seqId: string, look: Look): void {
  for (const s of family(p, seqId)) {
    const k = Math.min(s.width, s.height) / 1080, oldGround = s.background;
    s.background = look.palette.ground;
    for (const t of s.tracks) {
      if (t.captionStyle) { assertUnlocked(s, t, null, 0, s.duration, 'captions'); t.captionStyle = restyleText(t.captionStyle, look.type.caption, look, false, k); }
      for (const c of t.clips) {
        if (c.locked || t.locked || lockAt(s, t, c.start, clipEnd(c), 'framing')) continue;
        if (c.kind === 'text') { const next = c.role === 'hook' || c.role === 'title' ? look.type.hook : c.role === 'callout' ? look.type.callout : look.type.label; c.style = restyleText(c.style, next, look, !c.style.box && Math.abs(luma(oldGround) - luma(c.style.color)) > 0.4, k); if (c.animIn) c.animIn = { ...look.motion.labelIn, ...(c.role === 'hook' ? look.motion.hookIn : {}), frames: Math.min(c.animIn.frames, look.motion.hookIn.frames) }; }
        if (c.kind === 'texture' && c.box[0] >= s.width * 0.98) c.colors = c.colors.map((_, i) => (i ? look.framing.texture?.colors[i] ?? look.palette.ground : look.palette.ground));
        if (c.kind === 'capture') { c.radius = look.framing.radius * k; if (isAnimated(c.view)) for (const key of (c.view as { keys: { ease?: unknown }[] }).keys) key.ease = look.motion.ease as never; }
        if (c.kind === 'synth' && c.bus === 'music' && look.sound.beds[0]) c.params = { ...c.params, style: look.sound.beds[0] };
        if (c.kind === 'synth' && c.bus === 'sfx' && typeof c.gain === 'number') c.gain -= 2;
      }
    }
  }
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
        return run('Open on the payoff', (d) => {
          const s = d.sequences[seqId], ex = excerpt(seq, at, len, 'Payoff first');
          for (const t of s.tracks) for (const c of t.clips) { assertUnlocked(s, t, c, c.start, clipEnd(c)); c.start += len; }
          for (const m of s.markers) m.frame += len;
          s.duration += len;
          d.sequences[ex.id] = ex;
          s.tracks.push({ id: newId('trk'), kind: 'visual', name: 'Payoff first', locked: false, hidden: false, muted: false, solo: false, height: 64, burnIn: true, clips: [{ id: newId('clip'), kind: 'sequence', name: 'Payoff first', sequenceId: ex.id, sourceIn: 0, start: 0, duration: len, box: [s.width, s.height], locked: false, enabled: true, transform: { x: s.width / 2, y: s.height / 2, scale: 1, rotation: 0, anchor: [0.5, 0.5], opacity: 1 }, blend: 'normal', effects: [] }] });
        }, { range: [0, len], detail: `Repeats the payoff for ${sec(framesToSec(len, fps))} at the start.` });
      }
      const from = Math.max(body, Math.min(at - f(0.3), seq.duration - o.handoff));
      return run('Open on the payoff', (d) => {
        const ex = excerpt(seq, from, o.handoff, 'Payoff first'), s = d.sequences[seqId];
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
      const r = run(`Restyle as ${look.label}`, (d) => restyle(d, seqId, look), { detail: 'Changes type, colours, corners, easing and sound character. Every cut stays on the same frame.' });
      if (r.project.sequences[seqId].duration !== seq.duration) throw new Error('Restyling must not change timing.');
      return r;
    }
    case 'dead-air': {
      const { found, unknown } = await pauses(p, seq, env, intent.longerThan ?? 0.6);
      if (!found.length) throw new CannotDo(unknown ? 'CUT cannot tell silence from quiet sound in this material yet. Let the footage analysis finish and ask again.' : 'There are no pauses longer than about half a second to remove.');
      const target = intent.keepPauseBefore === undefined ? null : intent.keepPauseBefore === 'last' ? found.filter((x) => x.before).at(-1) ?? found.at(-1)! : found.find((x) => norm(x.before).includes(norm(intent.keepPauseBefore!))) ?? null;
      if (intent.keepPauseBefore && !target) throw new CannotDo(`There is no pause before “${intent.keepPauseBefore}” on this timeline, so nothing was removed.`);
      const breath = f(0.18), cuts = found.filter((x) => x !== target && !shielded(x.from, x.to)).map((x) => [x.from + breath, x.to - breath] as const).filter(([a, b]) => b > a);
      if (!cuts.length) throw new CannotDo('The only pauses here are ones you asked to keep.');
      const total = framesToSec(cuts.reduce((s, [a, b]) => s + b - a, 0), fps);
      return run(`Remove ${cuts.length} pause${cuts.length === 1 ? '' : 's'}`, (d) => { for (const [a, b] of [...cuts].reverse()) tighten(d.sequences[seqId], a, b); }, { detail: `Takes out ${sec(total)} and leaves a natural breath at each join.${target ? ` Keeps the ${sec(framesToSec(target.to - target.from, fps))} pause before “${target.before.slice(0, 60)}”.` : ''}` });
    }
    case 'length': {
      const goal = f(intent.seconds);
      if (goal >= seq.duration) throw new CannotDo(`This is already ${sec(framesToSec(seq.duration, fps))}. CUT will not pad it.`);
      const { found } = await pauses(p, seq, env, 0.45);
      let need = seq.duration - goal;
      const cuts: [number, number][] = [];
      for (const x of [...found].filter((y) => !shielded(y.from, y.to)).sort((a, b) => b.to - b.from - (a.to - a.from))) { if (need <= 0) break; const a = x.from + f(0.15), b = Math.min(x.to - f(0.15), a + need); if (b > a) { cuts.push([a, b]); need -= b - a; } }
      if (need > f(0.2)) throw new CannotDo(`Removing every pause only gets this to ${sec(framesToSec(goal + need, fps))}. Going to ${sec(intent.seconds)} would mean cutting something that is said or shown. Tell me which part can go.`);
      return run(`Shorten to ${sec(intent.seconds)}`, (d) => { for (const [a, b] of cuts.sort((x, y) => y[0] - x[0])) tighten(d.sequences[seqId], a, b); }, { detail: `Only pauses were removed (${cuts.length}).` });
    }
    case 'captions': return run(intent.show !== undefined ? `Turn captions ${intent.show ? 'on' : 'off'}` : intent.move ? `Move captions ${intent.move}` : `Make captions ${intent.size! > 1 ? 'larger' : 'smaller'}`, (d) => {
      let any = false;
      for (const s of family(d, seqId)) for (const t of s.tracks) if (t.kind === 'caption') {
        any = true; assertUnlocked(s, t, null, 0, s.duration, 'captions');
        if (intent.show !== undefined) t.hidden = !intent.show;
        if (intent.size && t.captionStyle) t.captionStyle.size = Math.round(Math.min(s.width * 0.12, Math.max(s.width * 0.035, t.captionStyle.size * intent.size)));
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
      if (intent.where === 'payoff') throw new CannotDo('Holding a moment in the middle of a cut needs a freeze or a longer take. Select the clip and drag its right edge with ripple on.');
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
      if (!hits.length) throw new CannotDo(`Nobody says “${intent.quote}” on this timeline.`);
      if (hits.some(([a, b]) => shielded(a, b))) throw new CannotDo('That line is inside the part you asked to leave alone.');
      return run(`Cut “${intent.quote}”`, (d) => { for (const [a, b] of [...hits].reverse()) tighten(d.sequences[seqId], a, b); }, { range: hits[0], detail: 'Check that what remains still means what was said.' });
    }
    case 'remove-shot': {
      const main = seq.tracks.filter((t) => t.kind === 'visual').sort((a, b) => b.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)).length - a.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)).length)[0];
      const shots = main?.clips.filter((c) => ['video', 'capture', 'image', 'scene3d'].includes(c.kind)) ?? [], c = shots.at(intent.index < 0 ? intent.index : intent.index - 1);
      if (!c) throw new CannotDo(`There ${shots.length === 1 ? 'is one shot' : `are ${shots.length} shots`} on the main picture track after the opening.`);
      if (shielded(c.start, clipEnd(c))) throw new CannotDo('That shot is inside the part you asked to leave alone.');
      return run('Remove a shot', (d) => tighten(d.sequences[seqId], c.start, clipEnd(c)), { range: [c.start, clipEnd(c)] });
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
