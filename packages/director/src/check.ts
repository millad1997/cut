/** Looks over a finished cut the way a careful editor would before showing it to anyone. Every finding is something to act on. */
import {
  PLATFORMS, clipEnd, fpsNumber, isPlatform, sourceTimeAt, walk,
  type CaptionClip, type Clip, type Cut, type Evidence, type Project, type Rect, type Sequence, type TextClip, type TextStyle, type Track,
} from '@cut/core';
import { clipBounds } from '@cut/renderer';
import { createCanvas, loadImage, type Image } from '@napi-rs/canvas';
import { contrast, contrastOf, luminance, parseHex, relativeLuminance } from './color.ts';
import { factsFrom, guardLine } from './facts.ts';
import { captureRect, readingSec } from './framing.ts';
import { coveredBy } from './layout.ts';
import { measuringHost } from './measure.ts';

const PICTURES = new Set<Clip['kind']>(['video', 'image', 'capture', 'scene3d', 'sequence', 'particles']);
const MAX_CPS = 20;
/** A headline with this in front of its name is on screen while it is being said, so the voice decides how long it stays. */
export const SAID = 'Said: ';

const sequencesOf = (p: Project, cut: Cut): Sequence[] => {
  const main = p.sequences[cut.sequenceId];
  return main ? [main, ...(main.openings?.variants ?? []).map((v) => p.sequences[v.sequenceId]).filter((s): s is Sequence => !!s)] : [];
};
/** The frame at which a text clip is judged: settled, before it leaves. */
const settledFrame = (c: { start: number; duration: number }) => c.start + Math.min(c.duration - 1, Math.max(0, Math.floor(c.duration * 0.6)));
type Words = { seq: Sequence; track: Track; clip: TextClip | CaptionClip };
const wordsOf = (s: Sequence): Words[] => s.tracks.filter((t) => !t.hidden).flatMap((track) => track.clips.filter((c): c is TextClip | CaptionClip => c.enabled && (c.kind === 'text' || c.kind === 'caption')).map((clip) => ({ seq: s, track, clip })));

export function checkCut(p: Project, cut: Cut): string[] {
  const out: string[] = [];
  const say = (s: string) => { if (!out.includes(s)) out.push(s); };
  const main = p.sequences[cut.sequenceId];
  if (!main) return [`The timeline for “${cut.name}” is missing.`];
  const fps = fpsNumber(main.fps), at = (f: number) => `${(f / fps).toFixed(1)} s`;
  const evidence = Object.values(p.evidence);

  promise(p, cut, main, say, at);
  openings(p, main, say, at);
  if (main.master.lufs < -16 || main.master.lufs > -13) say(`The loudness target is ${main.master.lufs} LUFS; these apps play back at about −14.`);
  if (main.master.truePeak > -1) say(`The peak limit is ${main.master.truePeak} dB; keep it at −1 dB or lower so the upload does not distort.`);
  if (!main.master.normalize) say('Loudness levelling is off for this cut.');
  if (isPlatform(cut.destination) && main.duration / fps > PLATFORMS[cut.destination].maxSec) say(`This is longer than ${PLATFORMS[cut.destination].name} allows (${PLATFORMS[cut.destination].maxSec} s).`);

  const facts = evidence.length ? [...factsFrom(evidence), ...p.sites.flatMap((s) => [s.productName, s.title]), p.brand.name].filter(Boolean) : null;
  const fast: { text: string; cps: number }[] = [];
  // A line that returns, or stays up across a cut, has to be readable once and not every time.
  const longest = new Map<string, number>();
  for (const { clip } of sequencesOf(p, cut).flatMap(wordsOf)) longest.set(clip.text, Math.max(longest.get(clip.text) ?? 0, clip.duration));
  for (const seq of sequencesOf(p, cut)) {
    const where = seq === main ? '' : `Opening “${main.openings?.variants.find((v) => v.sequenceId === seq.id)?.label ?? seq.name}”: `;
    for (const t of seq.tracks) structure(p, seq, t, (s) => say(where + s), at);
    gaps(seq, (s) => say(where + s), at);
    for (const w of wordsOf(seq)) {
      const { clip } = w, frame = settledFrame(clip), quote = `“${brief(clip.text)}”`;
      const sec = clip.duration / fps;
      if (clip.kind === 'caption') { const cps = clip.text.length / sec; if (cps > MAX_CPS) fast.push({ text: clip.text, cps }); } else {
        const need = readingSec(clip.text) * 0.85, shown = sec - ((clip.animIn?.frames ?? 0) / 2 + (clip.animOut?.frames ?? 0)) / fps;
        if (shown < need && clip.text.length > 2 && longest.get(clip.text)! / fps < need && !clip.name.startsWith(SAID)) say(`${where}${quote} at ${at(clip.start)} is readable for ${shown.toFixed(1)} s and needs about ${need.toFixed(1)} s.`);
      }
      const rect = clipBounds(p, seq.id, clip.id, frame, measuringHost());
      if (rect) {
        const hit = coveredBy(rect, cut.destination, seq.width, seq.height, 6);
        if (hit) say(`${where}${quote} at ${at(clip.start)} sits under ${hit}.`);
        const c = contrastProblem(p, w, rect, frame);
        if (c) say(`${where}${quote} at ${at(clip.start)} ${c}`);
      }
      if (rect && hidesSubject(p, seq, rect, frame)) say(`${where}${quote} at ${at(clip.start)} covers the part of the page being pointed at.`);
      const thing = rect && hidesThing(p, seq, rect, frame);
      if (thing) say(`${where}${quote} at ${at(clip.start)} covers ${thing}.`);
      const spoken = clip.kind === 'caption' && clip.words.length > 0;
      // A step's numeral counts the steps, not something in the source.
      if (facts && !spoken && !/^\d{1,2}$/.test(clip.text.trim())) { const g = guardLine(clip.text, facts); if (!g.ok) say(`${where}${quote}: ${g.problems[0]}`); }
    }
  }
  repeats(p, main, say);
  for (const seq of sequencesOf(p, cut)) { const where = seq === main ? '' : `Opening “${main.openings?.variants.find((v) => v.sequenceId === seq.id)?.label ?? seq.name}”: `; answered(p, seq, (s) => say(where + s), at); hollow(p, seq, cut, (s) => say(where + s), at); }
  if (fast.length) { const worst = fast.sort((a, b) => b.cps - a.cps)[0]; say(`${fast.length === 1 ? 'One subtitle is' : `${fast.length} subtitles are`} faster than ${MAX_CPS} characters a second. The fastest is “${brief(worst.text)}” at ${worst.cps.toFixed(0)}.`); }
  const speaks = main.tracks.some((t) => t.kind === 'audio' && t.clips.some((c) => c.kind === 'audio' && c.bus === 'voice')), captioned = sequencesOf(p, cut).some((s) => s.tracks.some((t) => t.kind === 'caption' && !t.hidden && t.clips.length));
  if (speaks && !captioned) say('Someone speaks, but there are no subtitles, so this makes no sense with the sound off.');
  return out;
}
/**
 * What is worth a look in this cut as it stands now: what was fixed drops out, what an edit broke comes in, and what the
 * studio settled on purpose stays settled. Notes that no check can repeat, such as a word to listen to, are kept.
 */
export function editNotes(p: Project, cut: Cut): string[] {
  const then = cut.checks ?? [], settled = new Set(then.filter((x) => !cut.warnings.includes(x)));
  return [...new Set([...cut.warnings.filter((w) => !then.includes(w)), ...checkCut(p, cut).filter((x) => !settled.has(x))])];
}
const brief = (s: string) => { const t = s.replace(/\s+/g, ' '); return t.length > 46 ? `${t.slice(0, 44).trimEnd()}…` : t; };

function promise(p: Project, cut: Cut, main: Sequence, say: (s: string) => void, at: (f: number) => string): void {
  const pr = cut.promise;
  if (!pr) { say('Nothing records where the hook’s promise is paid off. Mark the payoff frame.'); return; }
  const f = pr.paidAtFrame;
  if (f < 0 || f >= main.duration) { say(`The payoff is marked at ${at(f)}, after the cut has ended.`); return; }
  const ev: Evidence | undefined = pr.evidenceId ? p.evidence[pr.evidenceId] : undefined;
  if (pr.evidenceId && !ev) { say(`The evidence behind “${brief(pr.text)}” is no longer in the project.`); return; }
  let shows = false, until = 0;
  walk(p, main.id, (c, track, seq, offset, from, to) => {
    if (f < from || f >= to || track.hidden) return;
    const direct = !!pr.evidenceId && c.evidenceId === pr.evidenceId;
    const src = ev?.source;
    let bySource = false;
    if (src && ((c.kind === 'capture' && c.captureId === src.captureId) || ((c.kind === 'video' || c.kind === 'audio' || c.kind === 'image') && c.assetId === src.assetId))) {
      if (c.kind === 'image') bySource = true;
      else { const t = sourceTimeAt(c.kind === 'capture' ? { sourceIn: 0, speed: 1, timeMap: c.timeMap } : c, f - offset - c.start, seq.fps); bySource = (src.t0 === undefined || t >= src.t0 - 0.35) && (src.t1 === undefined || c.kind === 'capture' || t <= src.t1 + 0.35); }
    }
    if (direct || bySource || (!pr.evidenceId && PICTURES.has(c.kind))) { shows = true; until = Math.max(until, to); }
  });
  if (!shows) say(`“${brief(pr.text)}” should be visible or audible at ${at(f)}, but nothing from its source is playing there.`);
  else if (until - f < fpsNumber(main.fps) * 0.6) say(`The payoff at ${at(f)} is only on for ${((until - f) / fpsNumber(main.fps)).toFixed(1)} s. Hold it longer.`);
}

function openings(p: Project, main: Sequence, say: (s: string) => void, at: (f: number) => string): void {
  const o = main.openings;
  if (!o) return;
  const slot = main.tracks.flatMap((t) => t.clips).find((c) => c.id === o.clipId);
  if (!slot || slot.kind !== 'sequence') { say('The opening’s place on the timeline is missing.'); return; }
  if (slot.start !== 0 || clipEnd(slot) !== o.handoff) say(`The opening should run from the first frame to the handoff at ${at(o.handoff)}.`);
  for (const v of o.variants) {
    const s = p.sequences[v.sequenceId];
    if (!s) say(`The opening “${v.label}” is missing.`);
    else if (s.duration !== o.handoff) say(`The opening “${v.label}” is ${s.duration} frames long instead of ${o.handoff}, so the body would shift.`);
    else if (s.width !== main.width || s.height !== main.height) say(`The opening “${v.label}” has a different frame size from the cut.`);
  }
  if (!o.variants.some((v) => v.id === o.active && v.sequenceId === slot.sequenceId)) say('The opening on the timeline is not the one marked as active.');
  const music = main.tracks.flatMap((t) => t.clips).filter((c) => (c.kind === 'synth' || c.kind === 'audio') && c.bus === 'music');
  if (music.length && !music.some((c) => c.start < o.handoff && clipEnd(c) > o.handoff)) say('The music stops or starts exactly at the handoff, so swapping openings would be audible.');
}

function structure(p: Project, seq: Sequence, t: Track, say: (s: string) => void, at: (f: number) => string): void {
  const clips = [...t.clips].sort((a, b) => a.start - b.start);
  clips.forEach((c, i) => {
    const next = clips[i + 1];
    const allowed = next && 'in' in next && next.in ? next.in.frames : 0;
    if (next && clipEnd(c) - next.start > allowed) say(`Two clips overlap on “${t.name}” at ${at(next.start)}.`);
    if (clipEnd(c) > seq.duration) say(`A clip on “${t.name}” runs past the end of the cut.`);
    if (c.kind === 'capture') { const cap = p.captures[c.captureId]; if (!cap) say(`A website shot at ${at(c.start)} is missing its capture.`); else if (cap.status !== 'ok') say(`The website shot “${cap.name}” at ${at(c.start)} is marked ${cap.status.replace('-', ' ')}.${cap.issues.length ? ` ${cap.issues.at(-1)}` : ''} Film it again before publishing.`); }
    if (c.kind === 'video' || c.kind === 'audio') {
      const a = p.assets[c.assetId];
      if (!a) { say(`Media used at ${at(c.start)} is not in the project.`); return; }
      if (a.offline) say(`“${a.name}” cannot be found on disk. Relink it.`);
      else if (a.changed) say(`Another file has been saved under the name of “${a.name}”. Choose which version to use before exporting.`);
      const len = c.kind === 'video' ? a.video?.durationSec : a.audio?.durationSec;
      if (len !== undefined && sourceTimeAt(c, c.duration - 1, seq.fps) > len + 0.1) say(`“${a.name}” at ${at(c.start)} runs past the end of its source, which would show as a frozen or black picture.`);
    }
  });
}

function gaps(seq: Sequence, say: (s: string) => void, at: (f: number) => string): void {
  const visual = seq.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((t) => t.clips.filter((c) => c.enabled));
  const spans = (cs: Clip[]) => cs.map((c) => [c.start, clipEnd(c)] as const);
  const empty = (list: (readonly [number, number])[]) => {
    const out: [number, number][] = [];
    let end = 0;
    for (const [a, b] of [...list].sort((x, y) => x[0] - y[0])) { if (a > end) out.push([end, a]); end = Math.max(end, b); }
    if (end < seq.duration) out.push([end, seq.duration]);
    return out.filter(([a, b]) => b - a > 1);
  };
  const content = visual.filter((c) => PICTURES.has(c.kind) || c.kind === 'text');
  for (const [a, b] of empty(spans(content))) say(visual.some((c) => c.kind === 'texture' && c.start <= a && clipEnd(c) >= b) ? `Only the background is showing from ${at(a)} to ${at(b)}.` : `The screen is empty from ${at(a)} to ${at(b)}.`);
}

/** Words over more than a fifth of a highlighted element hide what the viewer was just told to look at. */
function hidesSubject(p: Project, seq: Sequence, text: Rect, frame: number): boolean {
  return seq.tracks.flatMap((t) => t.clips).some((c) => {
    const f = frame - c.start;
    if (c.kind !== 'capture' || f < 0 || f >= c.duration) return false;
    return c.highlights.some((h) => {
      const r = f >= h.from && f < h.to ? captureRect(c, h, p.captures[c.captureId], f, fpsNumber(seq.fps)) : null;
      if (!r) return false;
      const w = Math.min(r[0] + r[2], text[0] + text[2]) - Math.max(r[0], text[0]), t = Math.min(r[1] + r[3], text[1] + text[3]) - Math.max(r[1], text[1]);
      return w > 0 && t > 0 && w * t > 0.2 * r[2] * r[3];
    });
  });
}

/** Recorded things a story turns on carry their place in the picture. Words over them hide what is being talked about. */
function hidesThing(p: Project, seq: Sequence, text: Rect, frame: number): string | null {
  const things = Object.values(p.evidence).filter((e) => e.data.subject === true && Array.isArray(e.data.box) && e.source.assetId);
  if (!things.length) return null;
  for (const c of seq.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((t) => t.clips)) {
    if (c.kind !== 'video' || !c.enabled || frame < c.start || frame >= clipEnd(c)) continue;
    const [cx, cy, cw, ch] = cropNow(c.crop, frame - c.start), x0 = (c.transform.x as number) - c.box[0] / 2, y0 = (c.transform.y as number) - c.box[1] / 2;
    for (const e of things) {
      if (e.source.assetId !== c.assetId) continue;
      const [bx, by, bw, bh] = e.data.box as Rect, r: Rect = [x0 + ((bx - cx) / cw) * c.box[0], y0 + ((by - cy) / ch) * c.box[1], (bw / cw) * c.box[0], (bh / ch) * c.box[1]];
      // Cut off by the edge of the picture it is only a corner of something; nobody looks there.
      const seen = Math.max(0, Math.min(r[0] + r[2], x0 + c.box[0]) - Math.max(r[0], x0)) * Math.max(0, Math.min(r[1] + r[3], y0 + c.box[1]) - Math.max(r[1], y0));
      if (seen < 0.6 * r[2] * r[3]) continue;
      const w = Math.min(r[0] + r[2], text[0] + text[2], x0 + c.box[0]) - Math.max(r[0], text[0], x0), h = Math.min(r[1] + r[3], text[1] + text[3], y0 + c.box[1]) - Math.max(r[1], text[1], y0);
      if (w > 0 && h > 0 && w * h > 0.25 * Math.min(r[2] * r[3], text[2] * text[3])) return 'the thing the story is about';
    }
  }
  return null;
}
const cropNow = (crop: Extract<Clip, { kind: 'video' }>['crop'], f: number): Rect => {
  if (!crop) return [0, 0, 1, 1];
  if (Array.isArray(crop)) return crop as Rect;
  const keys = (crop as { keys: { f: number; v: Rect }[] }).keys, i = Math.max(0, keys.findLastIndex((k) => k.f <= f)), a = keys[i], b = keys[i + 1], t = b ? (f - a.f) / (b.f - a.f) : 0;
  return a.v.map((v, j) => v + ((b ?? a).v[j] - v) * t) as Rect;
};
/** The opening on the timeline and the body saying the same thing: fine for a phrase, a mistake for a sentence. Sounds may be compared twice. */
function repeats(p: Project, main: Sequence, say: (s: string) => void): void {
  const slot = main.openings && main.tracks.flatMap((t) => t.clips).find((c) => c.id === main.openings!.clipId), open = slot?.kind === 'sequence' ? p.sequences[slot.sequenceId] : undefined, fps = fpsNumber(main.fps);
  if (!open) return;
  const heard = (s: Sequence) => s.tracks.filter((t) => t.kind === 'audio' && !t.muted).flatMap((t) => t.clips).flatMap((c) => (c.kind === 'audio' && (c.bus === 'voice' || c.bus === 'source') && c.name !== 'Room tone' && !['sound', 'comparison', 'action'].includes(p.evidence[c.evidenceId ?? '']?.kind) ? [{ id: c.assetId, a: c.sourceIn, z: c.sourceIn + (c.duration / fps) * c.speed }] : []));
  const body = heard(main), sec = heard(open).reduce((n, x) => n + body.reduce((m, y) => m + (y.id === x.id ? Math.max(0, Math.min(x.z, y.z) - Math.max(x.a, y.a)) : 0), 0), 0);
  if (sec > 1.5) say(`The opening plays ${sec.toFixed(1)} s that the rest plays again. Another opening would not repeat itself.`);
}
/** A question that is answered while it is still on screen leaves nothing to wait for. */
function answered(p: Project, seq: Sequence, say: (s: string) => void, at: (f: number) => string): void {
  if (seq.role !== 'opening') return;
  const clips = seq.tracks.flatMap((t) => t.clips);
  for (const q of clips) if (q.kind === 'text' && q.role === 'hook' && /\?["”’)]?$/.test(q.text.trim())) {
    const told = clips.find((c) => c.id !== q.id && c.evidenceId && p.evidence[c.evidenceId]?.data.answers === true && Math.min(clipEnd(c), clipEnd(q)) - Math.max(c.start, q.start) > fpsNumber(seq.fps) * 0.3);
    if (told) say(`“${brief(q.text)}” is answered at ${at(told.start)}, while it is still being asked.`);
  }
}
/** More than a third of what the app leaves free showing nothing but ground, for longer than a second. */
function hollow(p: Project, seq: Sequence, cut: Cut, say: (s: string) => void, at: (f: number) => string): void {
  if (!isPlatform(cut.destination) || seq.height <= seq.width) return;
  const { safe } = PLATFORMS[cut.destination], ky = seq.height / 1920, top = safe.top * ky, bottom = seq.height - safe.bottom * ky, step = Math.round(fpsNumber(seq.fps) / 4), rows = 24;
  let since = -1;
  const visual = seq.tracks.filter((t) => t.kind !== 'audio' && !t.hidden).flatMap((t) => t.clips).filter((c) => c.enabled && (PICTURES.has(c.kind) || c.kind === 'text' || c.kind === 'caption' || c.kind === 'texture' && c.name === 'Matching surround'));
  for (let f = 0; f < seq.duration; f += step) {
    const full = new Array<boolean>(rows).fill(false);
    for (const c of visual) if (c.start <= f && clipEnd(c) > f) { const r = c.kind === 'sequence' ? [0, 0, seq.width, seq.height] : clipBounds(p, seq.id, c.id, f, measuringHost()); if (r) for (let i = 0; i < rows; i++) { const y = top + ((i + 0.5) * (bottom - top)) / rows; if (y >= r[1] && y <= r[1] + r[3]) full[i] = true; } }
    let run = 0, most = 0;
    for (const x of full) { run = x ? 0 : run + 1; most = Math.max(most, run); }
    if (most / rows > 0.36) { if (since < 0) since = f; } else since = -1;
    if (since >= 0 && f - since >= fpsNumber(seq.fps) * 1.2) { say(`More than a third of the screen is empty from ${at(since)}.`); return; }
  }
}

/** Null when the words stand out from whatever is behind them, as far as that can be told without drawing the picture. */
function contrastProblem(p: Project, { seq, track, clip }: Words, rect: Rect, frame: number): string | null {
  const style: TextStyle | undefined = clip.kind === 'text' ? clip.style : track.captionStyle ? { ...track.captionStyle, ...clip.style } : undefined;
  if (!style) return null;
  const large = style.size * (1080 / Math.min(seq.width, seq.height)) >= 56, need = large ? 3 : 4.5;
  const verdict = (ratio: number, on: string) => (ratio < need ? `has too little contrast with ${on} (${ratio.toFixed(1)}:1, needs ${need}:1).` : null);
  if (style.box && (parseHex(style.box.color)?.a ?? 1) >= 0.7) return verdict(contrast(style.color, style.box.color.slice(0, 7)), 'its panel');
  if (style.stroke && style.stroke.width >= style.size * 0.05) return verdict(contrast(style.color, style.stroke.color), 'its outline');
  const visual = seq.tracks.filter((t) => t.kind === 'visual' && !t.hidden).flatMap((t) => t.clips).filter((c) => c.enabled && c.id !== clip.id && c.start <= frame && clipEnd(c) > frame);
  const overlaps = (r: Rect) => r[0] < rect[0] + rect[2] && r[0] + r[2] > rect[0] && r[1] < rect[1] + rect[3] && r[1] + r[3] > rect[1];
  const under = (c: Clip) => { const b = clipBounds(p, seq.id, c.id, frame, measuringHost()); return b ? overlaps(b) : false; };
  const picture = visual.find((c) => PICTURES.has(c.kind) && under(c));
  if (picture) return style.shadow && style.shadow.blur > 0 ? null : 'sits straight on the picture with nothing behind it.';
  const ground = visual.find((c) => c.kind === 'texture' && under(c));
  return verdict(contrast(style.color, ground?.kind === 'texture' ? ground.colors[0] : seq.background), 'the background');
}

/**
 * Measures contrast on the real picture for words that sit straight on it, which `checkCut` cannot do. `draw` returns one encoded
 * frame of a project; `renderStill` from @cut/export fits: (project, sequenceId, frame, width) => renderStill({ …, format: 'png' }).
 */
export async function checkPixels(p: Project, cut: Cut, draw: (project: Project, sequenceId: string, frame: number, width: number) => Promise<Uint8Array>): Promise<string[]> {
  const out: string[] = [];
  for (const seq of sequencesOf(p, cut)) for (const { clip, track } of wordsOf(seq)) {
    const style = clip.kind === 'text' ? clip.style : { ...track.captionStyle, ...clip.style } as TextStyle;
    if (!style.color || style.box || (style.stroke && style.stroke.width >= style.size * 0.05)) continue;
    const frame = settledFrame(clip), rect = clipBounds(p, seq.id, clip.id, frame, measuringHost());
    if (!rect) continue;
    const without: Project = { ...p, sequences: { ...p.sequences, [seq.id]: { ...seq, tracks: seq.tracks.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== clip.id) })) } } };
    const image = await loadImage(await draw(without, seq.id, frame, 270)), behind = luminances(image, rect, seq);
    if (!behind) continue;
    // The 10th and 90th percentiles: a few bright pixels do not matter, a bright half does.
    const l = luminance(style.color), ratio = Math.min(contrastOf(l, behind.low), contrastOf(l, behind.high)), need = style.size * (1080 / Math.min(seq.width, seq.height)) >= 56 ? 3 : 4.5;
    if (ratio < need) out.push(`“${brief(clip.text)}” is hard to read against the picture behind it (${ratio.toFixed(1)}:1, needs ${need}:1).`);
  }
  return [...new Set(out)];
}
function luminances(image: Image, rect: Rect, seq: Sequence): { low: number; high: number } | null {
  const k = image.width / seq.width, canvas = createCanvas(image.width, image.height), ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0);
  const x = Math.max(0, Math.floor(rect[0] * k)), y = Math.max(0, Math.floor(rect[1] * k)), w = Math.min(image.width - x, Math.ceil(rect[2] * k)), h = Math.min(image.height - y, Math.ceil(rect[3] * k));
  if (w < 1 || h < 1) return null;
  const d = ctx.getImageData(x, y, w, h).data, l: number[] = [];
  for (let i = 0; i < d.length; i += 4) l.push(relativeLuminance(d[i], d[i + 1], d[i + 2]));
  l.sort((a, b) => a - b);
  return { low: l[Math.floor(l.length * 0.1)], high: l[Math.floor(l.length * 0.9)] };
}
