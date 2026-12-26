/** What is written around the picture, the music under it, and the names of things: who is talking, what was checked, the first line on screen. */
import type { CaptureClip, Rect, Sequence, TextAnim, TextStyle } from '@cut/core';
import { coveredBy, guardLine, measureText, readingSec, rightLimit, scaleStyle, type CutBuilder, type TextSpot } from '@cut/director';
import { matchesOf } from './bond.ts';
import type { Act } from './page.ts';
import type { Item } from './script.ts';
import { kinds, type Job } from './shots.ts';
import type { Kind } from './stage.ts';
import type { Heard, Shot, Talk } from './talk.ts';

const STILL: TextAnim = { type: 'none', frames: 0, stagger: 0, by: 'block' };

/** Who is talking, once, where the look has a place for it. Returns the seconds for which the product's name can be read there. */
export function byline(j: Job, b: CutBuilder, shots: Shot[], /** Second at which the last dry line begins: nothing competes with it. */ stop: number): number {
  const who = j.bond.roles.who, at = j.stage.byline, look = j.recipe.look, k = b.layout.k;
  if (!who || !at || !guardLine(who, [...j.facts, ...j.bond.speech.slice(0, 6).map((x) => x.text), who.split(',')[0]]).ok) return 0;
  const need = readingSec(who) * 0.86 + 0.6, s = shots.map((x) => ({ from: x.from + 0.25, to: Math.min(x.to, stop, x.from + (at.on === 'face' ? 3 : 60)), kind: x.kind })).find((x) => x.kind === at.on && x.to - x.from >= need);
  if (!s) return 0;
  b.text(at.on === 'face' ? who : who.replace(', who ', ' '), { at: s.from, to: s.to, role: 'label', style: { ...look.type.label, size: Math.max(38, look.type.label.size * 0.9), align: 'left' }, spot: { x: Math.round(at.x), y: Math.round(at.y), anchor: [0, 1], align: 'left', maxWidth: Math.round(at.maxWidth), maxHeight: Math.round(150 * k), maxLines: 2 }, animIn: look.motion.labelIn, animOut: look.motion.labelOut });
  return who.includes(j.bond.site) ? s.to - s.from : 0;
}
/** Seconds the product's name stays up when it is the last thing in a cut. */
export const SIGN_SEC = 1.15;
/** One closing line of ours in the place the words had until then: what the page answered when nobody says it, or the product's name. */
export function closing(j: Job, b: CutBuilder, text: string, at: number, to: number, kind: Kind): void {
  if (!guardLine(text, j.facts).ok) return;
  const { look } = j.recipe, k = b.layout.k, w = j.stage.words[kind], cap = b.layout.caption, hook = look.type.hook, centred = look.type.caption.align === 'center', x = centred ? b.width / 2 : j.stage.byline?.on === 'both' ? j.stage.byline.x : b.layout.hook.x - b.layout.hook.maxWidth * b.layout.hook.anchor[0];
  const style: TextStyle = { ...hook, align: centred ? 'center' : 'left', size: Math.round(Math.min(hook.size, look.type.caption.size * 1.35)), ...(kind === 'face' && j.stage.shade && { shadow: { color: look.palette.ground, blur: 26 * k, x: 0, y: 0 } }) };
  b.text(text, { at, to, role: 'credit', style, minSize: 44, spot: { x: Math.round(x), y: Math.round(w.y ?? cap.y), anchor: [centred ? 0.5 : 0, 0.5], align: style.align, maxWidth: Math.round(w.wrap ?? cap.wrap), maxHeight: Math.round(200 * k), maxLines: 1 }, animIn: look.motion.labelIn, animOut: STILL });
}
/** Quiet under the voice, and gone before the last dry line, which gets the room to itself. */
export function music(j: Job, b: CutBuilder, from: number, until: number, punch: Heard | null): void {
  if (!j.recipe.bed) return;
  const base = (j.recipe.look.sound.bedGain ?? -3) - 5, bed = b.bed({ gain: base });
  if (!bed || !punch) return;
  const f = (t: number) => b.frame(t), stop = Math.max(from + 0.5, Math.min(punch.first - 0.35, punch.from + 0.1));
  bed.gain = { keys: [{ f: 0, v: base, ease: 'linear' }, { f: f(stop - 0.5), v: base, ease: 'linear' }, { f: f(stop), v: base - 34, ease: 'linear' }, { f: f(until), v: base - 34 }] };
}
/** What was said, held against the page: a small label once the page has settled it, beside the answer and never on it. */
export function verdicts(j: Job, b: CutBuilder, clips: CaptureClip[], heard: Heard[], items: Item[], acts: Act[]): void {
  const { film, bond } = j, f = bond.shown.facts;
  heard.forEach((h, i) => {
    const ms = matchesOf(bond, items[i].speech), drop = ms.find((m) => m.moment.kind === 'drop'), end = ms.find((m) => m.moment.kind === 'answer'), tap = drop && acts.flatMap((a) => a.taps).filter((t) => t.at < h.to).at(-1);
    if (drop && tap && f.options && tap.tap.left !== undefined) stamp(j, b, clips, tap.at + tap.tap.shown - tap.tap.t0 + 0.3, h.to + 1.1, acts);
    if (end) stamp(j, b, clips, Math.max(h.first + 0.2, Math.min((h.at(end.cue)?.t1 ?? h.first) + 0.3, h.said - 0.9)), h.said + 0.1, acts);
  });
}
export function stamp(j: Job, b: CutBuilder, clips: CaptureClip[], at: number, until: number, acts: Act[] = []): void {
  const clip = clips.find((c) => c.start <= b.frame(at) && c.start + c.duration > b.frame(at) + 20), { film, recipe } = j, k = b.layout.k, text = 'Checked';
  if (!clip) return;
  const to = Math.min(until, b.sec(clip.start + clip.duration)), top = (clip.transform.y as number) - clip.box[1] / 2, left = (clip.transform.x as number) - clip.box[0] / 2;
  // The camera may still be moving, so the place is where the answer will come to rest.
  const said = acts.flatMap((a) => a.taps).filter((t) => t.at <= at).at(-1)?.tap.answer ?? film.last.answer, panel = b.locate(clip, said?.area ?? film.answer, to - 0.05), type = b.locate(clip, said?.type ?? film.headline, to - 0.05), ink = (said?.ink ?? []).map((r) => b.locate(clip, r, to - 0.05)), style = recipe.look.type.callout, m = measureText(text, scaleStyle(style, k), 1e6), w = m.width + 2 * (style.box?.padX ?? 0) * k, h = m.height + 2 * (style.box?.padY ?? 0) * k;
  const foot = Math.min(panel[1] + panel[3], top + clip.box[1]), right = Math.min(panel[0] + panel[2], left + clip.box[0], rightLimit(b.destination, b.width, b.height, panel[1], foot, 40 * k)) - 26 * k, clear = (x: number, y: number) => [type, ...ink].every((r) => x > r[0] + r[2] + 12 * k || x + w < r[0] - 12 * k || y > r[1] + r[3] + 6 * k || y + h < r[1] - 6 * k);
  if (to - at < 0.8) return;
  const spot = [{ x: right - w, y: type[1] + type[3] / 2 - h / 2 }, { x: right - w, y: foot - 22 * k - h }, { x: type[0], y: Math.max(panel[1] + panel[3], ...ink.map((r) => r[1] + r[3])) + 22 * k }].find((s) => clear(s.x, s.y) && s.y > panel[1] && s.y + h < top + clip.box[1] && !coveredBy([s.x, s.y, w, h], b.destination, b.width, b.height));
  // No blank corner on the page: the label goes to the person, or to where the look keeps its labels.
  const { stage } = j, t = stage.tile?.box, l = b.layout.label, cap = recipe.look.type.caption, words = (stage.words.page.y ?? l.y + 4 * h) - cap.size * cap.lineHeight * k, side = t && (t[2] >= b.width * 0.9 ? { x: rightLimit(b.destination, b.width, b.height, t[1] + 28 * k, t[1] + 28 * k + h, 40 * k) - 26 * k - w, y: t[1] + 28 * k } : { x: Math.min(t[0] + t[2] - w * 0.86, b.width - w - 30 * k), y: t[1] + t[3] - h * 0.62 });
  const place = spot ?? (kinds.get(clip) === 'both' && side ? side : { x: l.x - l.anchor[0] * w, y: stage.bleed || stage.wide ? l.y : Math.max(b.layout.safe[1], Math.min(l.y, words - h - 14 * k)) });
  if (!coveredBy([place.x, place.y, w, h], b.destination, b.width, b.height)) b.text(text, { at, to, role: 'callout', style, spot: { x: Math.round(place.x), y: Math.round(place.y), anchor: [0, 0], align: 'left', maxWidth: Math.ceil(w) + 8, maxHeight: 200 * k, maxLines: 1 }, animIn: recipe.look.motion.labelIn, animOut: STILL });
}
/** Tracks are called what they hold. */
export function name(s: Sequence): void { for (const t of s.tracks) if (t.kind === 'visual' && t.clips.length) { if (/^Picture/.test(t.name) && t.clips.every((c) => c.kind === 'video' || c.kind === 'sequence') && t.clips.some((c) => c.kind === 'video')) t.name = 'Person'; else if (/^(?:Picture|Detail)/.test(t.name) && t.clips.every((c) => c.kind === 'capture')) t.name = 'Page'; else if (t.clips.every((c) => c.kind === 'texture' && c.name === t.clips[0].name)) t.name = t.clips[0].name; } }
/** Lines that are set as headlines are not drawn twice, but the subtitle files still need them. */
export function subtitleFile(b: CutBuilder, talk: Talk | undefined, s: Sequence): void {
  if (!talk?.unseen.length) return;
  const w = talk.unseen, start = b.frame(w[0].t0), end = Math.min(s.duration, b.frame(w[w.length - 1].t1) + 6);
  s.tracks.push({ id: b.id('trk'), kind: 'caption', name: 'Subtitle file only', locked: false, hidden: false, muted: false, solo: false, height: 44, lang: 'en', burnIn: false, clips: [{ id: b.id('cap'), kind: 'caption', name: '', start, duration: Math.max(1, end - start), locked: false, enabled: true, text: w.map((x) => x.text).join(' '), words: w.map((x) => ({ text: x.text, f0: b.frame(x.t0) - start, f1: Math.max(b.frame(x.t0) - start + 1, b.frame(x.t1) - start) })) }] });
}
/** Text for the first seconds. A line that goes beyond the evidence is not shown. */
export function headline(j: Job, b: CutBuilder, text: string, at: number, to: number, o: { /** The clear area next to a picture of the page. */ words?: Rect; /** Given when the person fills the picture: the words stay off the face. */ talk?: Talk; /** What the line is about, small above it, when the line does not say so. */ about?: string | null }): void {
  const facts = [...j.facts, ...j.bond.speech.map((s) => s.text)], g = guardLine(text, facts), { stage, film } = j, l = b.layout, k = l.k, look = j.recipe.look;
  if (!g.ok) { j.warnings.push(`The opening text “${text}” was left out: ${g.problems[0]}`); return; }
  let spot: Partial<TextSpot> | undefined = o.words && film.framer.spot(o.words, { lines: stage.wide ? 6 : 3 }), style: Partial<TextStyle> = {};
  const face = o.talk && stage.bleed ? o.talk.faceOn(at + 0.2) : null;
  if (face) {
    // Between chin and subtitles when there is no clear space above the hair.
    const top = l.safe[1] + 24 * k, above = face.top - top - 16 * k, low = Math.round(face.chin + face.high * 0.3), end = l.caption.y + 60 * k, wide = (y: number) => Math.round(2 * Math.min(rightLimit(b.destination, b.width, b.height, y, y + 260 * k, 60 * k) - b.width / 2, b.width / 2 - 60 * k)), left = l.hook.align === 'left';
    spot = above > 210 * k ? { y: Math.round(top), anchor: [l.hook.anchor[0], 0], maxHeight: Math.round(above), maxLines: 2 } : { x: left ? l.hook.x : Math.round(b.width / 2), y: Math.round(Math.min(low, end - 300 * k)), anchor: [left ? 0 : 0.5, 0], maxWidth: wide(low), maxHeight: Math.round(Math.max(300 * k, end - low)), maxLines: 3 };
  } else if (o.talk && stage.shade) {
    // Over the picture, where it has faded into the look's ground.
    const foot = l.safe[1] + l.safe[3];
    spot = { y: Math.round(foot - 30 * k), anchor: [l.hook.anchor[0], 1], maxHeight: Math.round(stage.shade[3] * 0.86), maxLines: 3 };
    style = { size: Math.round(look.type.hook.size * 0.86), shadow: { color: look.palette.ground, blur: 26 * k, x: 0, y: 0 } };
  }
  const about = o.about && guardLine(o.about, facts).ok ? o.about : null, small: TextStyle = { ...look.type.label, size: Math.max(50, look.type.label.size * 1.15), align: look.type.hook.align }, high = about ? (small.size * small.lineHeight + 2 * (small.box?.padY ?? 0)) * k + 22 * k : 0;
  const at0 = { ...l.hook, ...spot }, v = at0.anchor[1], first = b.hook(text, { at, to, animOut: STILL, minSize: 56, spot: { ...spot, y: at0.y + (v === 0 ? high : v === 0.5 ? high / 2 : 0), maxHeight: at0.maxHeight - high }, ...(Object.keys(style).length && { style }) });
  if (!about) return;
  const size = measureText(first.text, first.style, first.maxWidth, first.maxLines).height, top = (first.transform.y as number) - size * v - (first.style.box?.padY ?? 0);
  b.text(about, { at, to, role: 'label', style: small, spot: { x: at0.x, y: Math.round(top - 22 * k), anchor: [at0.anchor[0], 1], align: at0.align, maxWidth: at0.maxWidth, maxHeight: Math.round(120 * k), maxLines: 1 }, minSize: 36, animOut: STILL });
}
