/**
 * From measurements to a look, and back to plain words. A learned look is one of CUT's own looks with up to seven groups moved
 * towards the reference, each by its own amount. The parts are worked out again whenever a control moves, so nothing drifts.
 * Used by the server and by the studio: no Node imports.
 */
import { BED_STYLES } from '@cut/audio';
import type { TextStyle, Transition } from '@cut/core';
import { contrast, readableOn } from '@cut/director/color.ts';
import { LOOKS, type Look, type Pace, type Palette } from '@cut/director/looks.ts';
import { FONTS } from '@cut/renderer/fonts.ts';
import { gradeTowards, groundFrom, isNeutral, typicalPixels, type ColourParams, type Tone } from './colour.ts';
import { weightNumber } from './glyphs.ts';
import { clamp, hex, least, median, mix, pool, rgbOf, round } from './stats.ts';
import { GROUPS, Learned, type Certainty, type GroupId, type Join, type Measurement, type Mix, type Spread, type Targets } from './types.ts';

export type LearnedLook = Look & { learned: Learned };
/** The learned part of a saved look, or null when it is an ordinary one or damaged. */
export function learnedOf(v: unknown): Learned | null { const r = Learned.safeParse((v as { learned?: unknown } | null)?.learned); return r.success ? r.data : null; }

type Refs = Measurement[];
const some = <T,>(refs: Refs, get: (m: Measurement) => T | null | undefined): T[] => refs.map(get).filter((x): x is T => x !== null && x !== undefined);
const avg = (v: number[]): number => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
export const pooled = (refs: Refs, get: (m: Measurement) => Spread | null | undefined): Spread | null => { const l = some(refs, get).filter((s) => s.n); return l.length ? pool(l) : null; };
export const certaintyOf = (refs: Refs, g: GroupId): Certainty => { const has = refs.filter((r) => r[g].data); return has.length ? least(...has.map((r) => r[g].certainty)) : 'none'; };

// ───────────── what to aim for ─────────────

const MIMIC: Record<Exclude<Join, 'other'>, NonNullable<Targets['transitions']>['kind']> = { cut: 'cut', dissolve: 'dissolve', dip: 'dip', whip: 'whip', wipe: 'slide' };
export function targetsFrom(refs: Refs): Targets {
  const shots = pooled(refs, (r) => r.rhythm.data?.shots), text = some(refs, (r) => r.captions.data), cam = some(refs, (r) => r.camera.data), tr = some(refs, (r) => r.transitions.data).filter((t) => t.n > 0), fr = some(refs, (r) => r.framing.data).filter((f) => f.basis === 'faces'), snd = some(refs, (r) => r.sound.data), beats = some(refs, (r) => r.rhythm.data?.beats);
  const size = pooled(refs, (r) => r.captions.data?.size), y = pooled(refs, (r) => r.captions.data?.y), words = pooled(refs, (r) => r.captions.data?.words), stem = pooled(refs, (r) => r.captions.data?.stem);
  const back = (k: 'box' | 'outline' | 'plain' | 'bare') => avg(text.map((t) => t.backing[k] ?? 0)), backing = back('box') >= 0.5 ? 'box' : back('outline') >= 0.5 ? 'outline' : back('box') + back('outline') > 0.6 ? (back('box') > back('outline') ? 'box' : 'outline') : 'bare';
  const tone = (k: 'brightness' | 'contrast' | 'saturation' | 'warmth') => pooled(refs, (r) => r.colour.data?.[k]);
  const pushes = cam.flatMap((c) => c.pushRate?.values ?? []), held = cam.flatMap((c) => c.shake.values.filter((v) => v > 1.2)), handheld = avg(cam.map((c) => c.handheld));
  const share = (k: Join) => avg(tr.map((t) => (t.counts[k] ?? 0) / t.n)), named = (['dissolve', 'dip', 'whip', 'wipe'] as const).map((k) => [k, share(k)] as const).sort((a, b) => b[1] - a[1]), total = named.reduce((n, [, s]) => n + s, 0), secs = pooled(refs, (r) => r.transitions.data?.seconds);
  const bright = tone('brightness'), music = snd.filter((s) => s.music !== null), bpms = some(refs, (r) => r.sound.data?.bpm);
  return {
    rhythm: shots && { shot: round(clamp(shots.median, 0.4, 15), 2), quick: round(clamp(shots.p25 / (shots.median || 1), 0.3, 1), 2), slow: round(clamp(shots.p75 / (shots.median || 1), 1, 3), 2), onBeat: round(beats.length ? clamp((avg(beats.map((b) => b.on.value)) - avg(beats.map((b) => b.chance))) / (1 - avg(beats.map((b) => b.chance)) || 1), 0, 1) : 0, 2) },
    captions: size && y && words && {
      size: round(clamp(size.median, 28, 220), 0), weight: stem ? weightNumber(stem.median) : 700, caps: avg(text.map((t) => t.caps.value)) >= 0.5, backing, words: round(clamp(words.median, 1, 20), 1), y: round(clamp(y.median, 0.05, 0.95), 3),
      color: (text.find((t) => t.color)?.color ?? '#ffffff').toLowerCase(), boxColor: (text.find((t) => t.boxColor)?.boxColor ?? '#111111').toLowerCase(),
    },
    colour: bright && { brightness: bright.median, contrast: tone('contrast')!.median, saturation: tone('saturation')!.median, warmth: tone('warmth')!.median, ground: groundFrom(some(refs, (r) => r.colour.data?.palette).flat(), bright.median > 0.5) },
    camera: cam.length ? { push: pushes.length ? round(clamp(median(pushes), -12, 12), 2) : 0, share: round(avg(cam.map((c) => c.push)), 2), shake: handheld >= 0.1 && held.length ? round(clamp(median(held), 0, 20), 2) : 0, held: round(handheld, 2) } : null,
    transitions: tr.length ? { kind: total >= 0.06 ? MIMIC[named[0][0]] : 'cut', share: total >= 0.06 ? round(total, 2) : 0, seconds: secs ? round(clamp(secs.median, 0.05, 2), 2) : 0.4 } : null,
    framing: fr.length ? { size: round(clamp(median(fr.map((f) => f.size.median)), 0.04, 0.9), 3), headroom: round(clamp(median(fr.map((f) => f.headroom?.median ?? 0.1)), 0, 0.6), 3) } : null,
    sound: snd.length ? { music: music.length ? avg(music.map((s) => s.music!)) >= 0.35 : bpms.length > 0, bpm: bpms.length ? round(clamp(median(bpms), 50, 200), 0) : null, level: 0, effects: round(clamp(median(some(refs, (r) => r.sound.data?.effects).concat(snd.every((s) => s.effects === null) ? [6] : [])), 0, 120), 0), range: round(clamp(median(snd.map((s) => s.range)), 0, 30), 1) } : null,
  };
}
/** Sure measurements start at full strength, rough ones a little weaker, and mere hints start switched off. */
export function mixFrom(refs: Refs, t: Targets): Learned['mix'] {
  return Object.fromEntries(GROUPS.map((g) => { const c = certaintyOf(refs, g); return [g, { on: t[g] !== null && (c === 'good' || c === 'fair'), amount: c === 'good' ? 100 : c === 'fair' ? 80 : 50 }]; })) as Learned['mix'];
}

// ───────────── which of CUT's looks it is nearest to ─────────────

interface Feature { off: number; weight: number; like: string }
function features(look: Look, t: Targets): Feature[] {
  const f: Feature[] = [], cap = look.type.caption, own = cap.box ? 'box' : cap.stroke ? 'outline' : 'bare', grade = look.framing.grade.find((g) => g.type === 'color')?.params as Partial<ColourParams> | undefined;
  if (t.rhythm) f.push({ off: Math.abs(Math.log2(t.rhythm.shot / look.motion.shot.even)), weight: 1.3, like: `shots of about ${t.rhythm.shot.toFixed(1)} s` });
  if (t.captions) {
    f.push({ off: Math.abs(Math.log2(t.captions.size / cap.size)) * 1.2, weight: 0.8, like: `${t.captions.size > 72 ? 'large' : t.captions.size < 52 ? 'small' : 'medium'} captions` });
    f.push({ off: t.captions.caps === cap.uppercase ? 0 : 1, weight: 0.8, like: t.captions.caps ? 'capital letters' : 'ordinary capitals' });
    f.push({ off: t.captions.backing === own ? 0 : 0.8, weight: 1, like: { box: 'words on a panel', outline: 'outlined words', bare: 'words without a panel' }[t.captions.backing] });
    f.push({ off: Math.abs(t.captions.weight - cap.weight) / 400, weight: 0.6, like: t.captions.weight >= 700 ? 'heavy letters' : 'light letters' });
    f.push({ off: Math.abs((t.captions.words <= 3.4 ? 0 : t.captions.words <= 9 ? 1 : 2) - ['punchy', 'standard', 'subtitle'].indexOf(look.captions.preset)) / 2, weight: 1, like: t.captions.words <= 3.4 ? 'a few words at a time' : 'whole lines of text' });
  }
  if (t.colour) f.push({ off: Math.abs(clamp(t.colour.saturation / 0.17, 0, 1.6) - (grade?.saturation ?? 1)) * 1.1, weight: 0.7, like: t.colour.saturation < 0.11 ? 'muted colour' : t.colour.saturation > 0.26 ? 'strong colour' : 'natural colour' });
  if (t.transitions) { const slow = t.transitions.share >= 0.35; f.push({ off: slow === (look.motion.cut !== null) ? (slow && look.motion.cut!.type !== t.transitions.kind ? 0.4 : 0) : 0.8, weight: 0.7, like: slow ? `${t.transitions.kind === 'dissolve' ? 'dissolves' : 'moving transitions'}` : 'straight cuts' }); }
  if (t.camera) f.push({ off: Math.abs(clamp(t.camera.push * t.camera.share * 0.02, 0, 0.06) - look.framing.drift) * 12, weight: 0.4, like: t.camera.share > 0.3 ? 'slow pushes' : 'a still camera' });
  if (t.sound) f.push({ off: t.sound.music === (look.sound.underSource !== false) ? 0 : 0.6, weight: 0.5, like: t.sound.music ? 'music' : 'no music' });
  return f;
}
export function nearestLook(t: Targets): { id: string; why: string; next: string } {
  const ranked = Object.values(LOOKS).map((l) => { const f = features(l, t), w = f.reduce((n, x) => n + x.weight, 0) || 1; return { l, f, score: f.reduce((n, x) => n + x.off * x.weight, 0) / w }; }).sort((a, b) => a.score - b.score);
  const best = ranked[0], alike = best.f.filter((x) => x.off < 0.35).sort((a, b) => b.weight - a.weight).slice(0, 3).map((x) => x.like);
  return { id: best.l.id, next: ranked[1].l.id, why: alike.length ? `${best.l.label} is the nearest of CUT’s own looks: both have ${alike.length > 1 ? `${alike.slice(0, -1).join(', ')} and ${alike.at(-1)}` : alike[0]}.` : `${best.l.label} is the nearest of CUT’s own looks, but not a close match.` };
}

// ───────────── the look itself ─────────────

const INK = { light: '#FFFFFF', dark: '#111214' };
/** The heaviest or lightest file a family has near the wanted weight. */
export function weightIn(family: string, want: number): number { const own = FONTS.filter((f) => f.family === family && !f.italic).map((f) => f.weight); return own.length ? own.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a)) : 400; }
const grades = new Map<string, ColourParams>();
function gradeFor(t: Tone): ColourParams {
  const key = [t.brightness, t.contrast, t.saturation, t.warmth].map((x) => x.toFixed(3)).join();
  let g = grades.get(key);
  if (!g) { if (grades.size > 200) grades.clear(); grades.set(key, (g = gradeTowards(typicalPixels(), t))); }
  return g;
}
export function transitionOf(t: NonNullable<Targets['transitions']>, fps = 30): Transition | null {
  const frames = Math.max(3, Math.min(45, Math.round(t.seconds * fps)));
  return t.kind === 'cut' ? null : t.kind === 'dissolve' ? { type: 'dissolve', frames } : t.kind === 'dip' ? { type: 'dip', frames, color: '#000000' } : t.kind === 'whip' ? { type: 'whip', frames, dir: 'left' } : { type: 'slide', frames, dir: 'left' };
}
/** Puts letters on something they can be read on. */
function dress(s: TextStyle, backing: NonNullable<Targets['captions']>['backing'], color: string, boxColor: string): TextStyle {
  const { box, stroke, shadow: _s, ...rest } = s, dark = contrast(color, INK.dark) >= contrast(color, INK.light);
  if (backing === 'box') { const bg = boxColor, ink = contrast(color, bg) >= 4.5 ? color : readableOn(bg); return { ...rest, color: ink, box: box ? { ...box, color: bg, mode: 'line' } : { color: bg, padX: round(s.size * 0.3, 0), padY: round(s.size * 0.12, 0), radius: round(s.size * 0.12, 0), mode: 'line' }, ...(rest.highlight?.color && contrast(rest.highlight.color, bg) < 3 && { highlight: { mode: 'none' as const } }) }; }
  const outline = dark ? INK.dark : INK.light;
  if (backing === 'outline') return { ...rest, color, stroke: { color: outline, width: Math.max(stroke?.width ?? 0, round(s.size * 0.16, 1)) } };
  return { ...rest, color, shadow: { color: `${outline}B3`, blur: round(s.size * 0.35, 1), x: 0, y: round(s.size * 0.04, 1) } };
}

const mixHex = (a: string, b: string, t: number): string => { const p = rgbOf(a), q = rgbOf(b); return hex(mix(p[0], q[0], t), mix(p[1], q[1], t), mix(p[2], q[2], t)); };
/** What a colour becomes when the ground behind it changes: the ground itself, its shades, and whatever has to stay readable on it. */
export function regrounded(own: Palette, ground: string): { shade(c: string): string; ink(c: string, least?: number): string } {
  const was = rgbOf(own.ground), now = rgbOf(ground), ink = contrast(own.ink, ground) >= 7 ? own.ink : readableOn(ground, '#F6F5F2', '#111214');
  return {
    shade: (c) => { const v = rgbOf(c); return hex(...([0, 1, 2].map((i) => now[i] + (v[i] - was[i]) * 0.6) as [number, number, number])); },
    ink: (c, least = 4.5) => (contrast(c, ground) >= least ? c : ink),
  };
}
function onGround(out: Look, ground: string): void {
  const own = structuredClone(out.palette), { shade, ink } = regrounded(own, ground), p = out.palette, soft = mixHex(ink(own.ink, 7), ground, 0.32);
  Object.assign(p, { ground, ink: ink(own.ink, 7), muted: contrast(own.muted, ground) >= 4.5 ? own.muted : contrast(soft, ground) >= 4.5 ? soft : ink(own.ink, 7), accent: ink(own.accent, 3) });
  if (p.accent !== own.accent) p.accentInk = ground;
  if (out.framing.texture) out.framing.texture.colors = out.framing.texture.colors.map((c) => (/^#[0-9a-f]{6}$/i.test(c) ? shade(c) : c));
  for (const t of Object.values(out.type)) if (!t.box && !t.stroke) t.color = ink(t.color);
  if (out.emphasis.color) out.emphasis.color = ink(out.emphasis.color, 3);
}
/** Letters as heavy as the reference's. When a typeface has no such weight, the one from the nearest of CUT's looks steps in. */
function heavier(own: TextStyle, want: number, stand: TextStyle): TextStyle {
  const has = weightIn(own.family, want), other = weightIn(stand.family, want);
  return Math.abs(has - want) > 180 && Math.abs(other - want) < Math.abs(has - want) - 100 ? { ...own, family: stand.family, weight: other, italic: false, lineHeight: stand.lineHeight, tracking: stand.tracking } : { ...own, weight: has };
}

export interface Parts { learned: Learned; id: string; label: string }
export function resolveLook({ learned: l, id, label }: Parts): LearnedLook {
  const base = LOOKS[l.base] ?? LOOKS['premium-minimal'], out = structuredClone(base) as LearnedLook, t = l.targets, amount = (g: GroupId): number => (l.mix[g].on && t[g] ? l.mix[g].amount / 100 : 0), bleed = base.framing.layout === 'bleed';
  out.id = id; out.label = label; out.learned = l;
  out.blurb = `${base.label}, moved towards ${l.references.length === 1 ? 'your reference' : `your ${l.references.length} references`}.`;

  const r = amount('rhythm');
  if (r && t.rhythm) { const even = clamp(mix(base.motion.shot.even, t.rhythm.shot, r), 0.5, 12), want: Record<Pace, number> = { quick: t.rhythm.shot * t.rhythm.quick, even: t.rhythm.shot, calm: t.rhythm.shot * t.rhythm.slow }; out.motion.shot = { quick: round(clamp(mix(base.motion.shot.quick, want.quick, r), 0.4, even), 2), even: round(even, 2), calm: round(Math.max(even, clamp(mix(base.motion.shot.calm, want.calm, r), 0.5, 15)), 2) }; }

  const c = amount('captions'), w = t.captions;
  if (c && w) {
    const swap = c >= 0.5, grow = clamp(mix(1, w.size / base.type.caption.size, c), 0.5, 2), aim = (s: TextStyle): number => mix(s.weight, w.weight, c), stand = swap ? LOOKS[nearestLook(t).id] : base, solid = (k: 'hook' | 'label' | 'callout' | 'caption'): TextStyle => heavier(out.type[k], aim(base.type[k]), stand.type[k]);
    let cap: TextStyle = { ...solid('caption'), size: round(clamp(base.type.caption.size * grow, 34, 170), 0), uppercase: swap ? w.caps : base.type.caption.uppercase };
    // Words that stand on the look's own ground keep its ink: a colour that worked on somebody's picture need not work there.
    if (swap) cap = bleed || base.captions.spot !== 'headline' || w.backing !== 'bare' ? dress(cap, w.backing, w.color, w.boxColor) : cap;
    out.type.caption = cap;
    const head = clamp(mix(1, w.size / base.type.caption.size, c * 0.5), 0.8, 1.25);
    for (const k of ['hook', 'label', 'callout'] as const) out.type[k] = { ...solid(k), uppercase: swap ? w.caps : out.type[k].uppercase, ...(k === 'hook' && { size: round(out.type.hook.size * head, 0) }) };
    if (swap) { out.captions = { ...out.captions, preset: w.words <= 3.4 ? 'punchy' : w.words <= 9 ? 'standard' : 'subtitle' }; out.prefers = { ...out.prefers, captionPreset: true }; }
    if (bleed) { const from = { edge: 0.63, low: 0.72, mid: 0.665, headline: 0.665 }[base.captions.spot]; out.captions = { ...out.captions, y: round(mix(from, w.y, c), 3) }; }
  }

  const col = amount('colour');
  if (col && t.colour) {
    const own = { exposure: 0, contrast: 0, saturation: 1, temperature: 0, ...(base.framing.grade.find((g) => g.type === 'color')?.params as Partial<ColourParams> | undefined) }, want = gradeFor(t.colour);
    const g = Object.fromEntries((Object.keys(want) as (keyof ColourParams)[]).map((k) => [k, round(mix(own[k], want[k], col), 3)])) as ColourParams;
    out.framing.grade = [...(isNeutral(g) ? [] : [{ type: 'color' as const, params: { ...g } }]), ...base.framing.grade.filter((x) => x.type !== 'color')];
    if (t.colour.ground && !bleed) onGround(out, mixHex(base.palette.ground, t.colour.ground, col));
  }

  const m = amount('camera');
  if (m && t.camera) {
    out.framing.drift = round(clamp(mix(base.framing.drift, clamp((t.camera.push / 100) * out.motion.shot.even, 0, 0.14) * Math.min(1, t.camera.share * 1.5), m), 0, 0.14), 3);
    // A preset can only shake every shot or none; `applyLook` shakes as many as the reference does.
    const shake = t.camera.held >= 0.4 ? t.camera.shake * m : 0;
    if (shake > 0.6) out.framing.grade = [...out.framing.grade, { type: 'shake', params: { amount: round(shake * SHAKE_PX, 1), speed: 3, rotation: 0.2, cover: 1 } }];
  }

  const j = amount('transitions');
  if (j && t.transitions) {
    const share = mix(base.motion.cut ? 1 : 0, t.transitions.share, j), wanted = transitionOf(t.transitions);
    out.motion.cut = share < 0.05 ? null : (j >= 0.5 || !base.motion.cut ? wanted ?? base.motion.cut : base.motion.cut);
    if (out.motion.cut) out.motion.cutShare = round(share, 2);
  }

  const s = amount('sound');
  if (s && t.sound) {
    if (!t.sound.music && s >= 0.5) { out.sound.beds = []; out.sound.underSource = false; }
    else if (t.sound.music) {
      if (s >= 0.5) out.sound.underSource = true;
      if (t.sound.bpm) { const { bed, bpm } = bedFor(t.sound.bpm, base.sound.beds); out.sound.beds = s >= 0.5 ? [bed, ...base.sound.beds.filter((b) => b !== bed)] : base.sound.beds; out.sound.bpm = round(mix(BED_STYLES.find((b) => b.id === out.sound.beds[0])?.bpm ?? bpm, bpm, s), 0); }
      out.sound.bedGain = round(base.sound.bedGain + t.sound.level * s, 1);
    }
    if (s >= 0.5) { if (t.sound.effects < 4) { out.sound.move = null; out.sound.hook = null; } else if (t.sound.effects > 14) out.sound.move ??= { gen: 'whoosh', gain: -5 }; }
  }
  return out;
}
/** Pixels of CUT's shake effect, on a 1080 canvas, that measure as one thousandth of the width. */
export const SHAKE_PX = 2.4;
/** The bed whose own tempo is nearest, with a preference for the ones the look would choose. Double and half time count as the same pulse. */
export function bedFor(bpm: number, liked: string[]): { bed: string; bpm: number } {
  const fold = (own: number) => [bpm, bpm * 2, bpm / 2].filter((b) => b >= 50 && b <= 200).sort((a, b) => Math.abs(Math.log2(a / own)) - Math.abs(Math.log2(b / own)))[0] ?? own;
  const best = BED_STYLES.map((b) => { const own = fold(b.bpm); return { bed: b.id, bpm: own, off: Math.abs(Math.log2(own / b.bpm)) + (liked.includes(b.id) ? liked.indexOf(b.id) * 0.02 : 0.12) + (own === bpm ? 0 : 0.08) }; }).sort((a, b) => a.off - b.off)[0];
  return { bed: best.bed, bpm: best.bpm };
}

export function learnLook(o: { references: Refs; id: string; label: string; now?: string; base?: string }): LearnedLook {
  const targets = targetsFrom(o.references), near = nearestLook(targets), now = o.now ?? new Date().toISOString(), base = o.base && LOOKS[o.base] ? o.base : near.id;
  return resolveLook({ id: o.id, label: o.label, learned: { version: 1, base, baseWhy: near.why, createdAt: now, updatedAt: now, mix: mixFrom(o.references, targets), targets, references: o.references } });
}
export interface LookChange { label?: string; base?: string; mix?: Partial<Record<GroupId, Partial<Mix>>>; targets?: { [G in GroupId]?: Partial<NonNullable<Targets[G]>> } }
/** Applies changes from the controls. Throws when a value makes no sense, so a bad edit cannot be saved. */
export function adjustLook(look: LearnedLook, change: LookChange, now = new Date().toISOString()): LearnedLook {
  const l = structuredClone(look.learned);
  if (change.base) { if (!LOOKS[change.base]) throw new Error(`There is no look called “${change.base}”.`); l.base = change.base; l.baseWhy = change.base === nearestLook(l.targets).id ? nearestLook(l.targets).why : `You chose ${LOOKS[change.base].label}.`; }
  for (const g of GROUPS) { Object.assign(l.mix[g], change.mix?.[g] ?? {}); const own = change.targets?.[g]; if (own && l.targets[g]) Object.assign(l.targets[g]!, own); }
  l.updatedAt = now;
  return resolveLook({ id: look.id, label: change.label?.trim().slice(0, 80) || look.label, learned: Learned.parse(l) });
}
/** What the references said before anybody changed a control. */
export function resetGroup(look: LearnedLook, g: GroupId): LearnedLook { const t = targetsFrom(look.learned.references), l = structuredClone(look.learned); (l.targets as Record<GroupId, unknown>)[g] = t[g]; l.mix[g] = mixFrom(l.references, t)[g]; return resolveLook({ id: look.id, label: look.label, learned: l }); }
export const isChanged = (l: Learned, g: GroupId): boolean => JSON.stringify(l.targets[g]) !== JSON.stringify(targetsFrom(l.references)[g]);

// ───────────── in words ─────────────

const s1 = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} s`, pc = (n: number) => `${Math.round(n * 100)}%`;
const COLOR_NAMES: [string, [number, number, number]][] = [['white', [255, 255, 255]], ['black', [0, 0, 0]], ['yellow', [255, 220, 40]], ['red', [220, 40, 40]], ['green', [60, 190, 80]], ['blue', [50, 100, 230]], ['orange', [255, 140, 30]], ['pink', [255, 110, 180]], ['grey', [128, 128, 128]], ['cream', [244, 238, 220]]];
export const colorName = (h: string): string => { const c = rgbOf(h); return COLOR_NAMES.reduce((a, b) => (dist(b[1], c) < dist(a[1], c) ? b : a))[0]; };
const dist = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** One or two sentences about what was measured, for the panel and for screen readers. */
export function describe(refs: Refs, g: GroupId): string {
  switch (g) {
    case 'rhythm': { const s = pooled(refs, (r) => r.rhythm.data?.shots); if (!s) return 'No shots could be measured.'; const i = refs.findIndex((r) => r.rhythm.data?.beats), b = refs[i]?.rhythm.data?.beats, all = refs.every((r) => r.rhythm.data?.beats), which = refs.length > 1 && !all ? ` In reference ${i + 1},` : ''; return `A shot lasts about ${s1(s.median)}. Half of them are between ${s1(s.p25)} and ${s1(s.p75)}.${!b || (refs.length > 1 && all) ? '' : b.on.lo > b.chance ? `${which} ${pc(b.on.value)} of the cuts land on the beat; ${pc(b.chance)} would by chance.` : `${which || ' The'}${which ? ' the' : ''} cuts do not follow the beat more than chance would.`}`; }
    case 'captions': {
      const all = some(refs, (r) => r.captions.data), size = pooled(refs, (r) => r.captions.data?.size), hold = pooled(refs, (r) => r.captions.data?.hold), words = pooled(refs, (r) => r.captions.data?.words);
      if (!all.length || !size || !hold || !words) return 'No words on screen were found.';
      const n = Math.round(words.median), kinds = new Set(all.map((t) => { const k = Object.entries(t.backing).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'bare'; return `${t.weight ?? 'plain'} ${t.color ? `${colorName(t.color)} ` : ''}letters${k === 'box' ? ' on a panel' : k === 'outline' ? ' with an outline' : ''}${t.caps.value >= 0.5 ? ', in capitals' : ''}`; }));
      return `About ${n} ${n === 1 ? 'word' : 'words'} at a time for ${s1(hold.median)}${kinds.size === 1 ? `, ${[...kinds][0]}.` : `. One has ${[...kinds].join('; another has ')}.`}`;
    }
    case 'colour': { const b = pooled(refs, (r) => r.colour.data?.brightness), sat = pooled(refs, (r) => r.colour.data?.saturation), wa = pooled(refs, (r) => r.colour.data?.warmth), co = pooled(refs, (r) => r.colour.data?.contrast); if (!b || !sat || !wa || !co) return 'Colour could not be measured.'; return `${b.median < 0.33 ? 'Dark' : b.median > 0.56 ? 'Bright' : 'Evenly lit'}, ${co.median > 0.78 ? 'strong contrast' : co.median < 0.52 ? 'soft contrast' : 'normal contrast'}, ${sat.median < 0.1 ? 'muted colour' : sat.median > 0.27 ? 'strong colour' : 'natural colour'}, ${wa.median > 0.07 ? 'warm' : wa.median < -0.03 ? 'cool' : 'neutral'}.`; }
    case 'camera': { const c = some(refs, (r) => r.camera.data); if (!c.length) return 'Camera movement could not be measured.'; const p = (['still', 'push', 'pan', 'handheld'] as const).map((k) => [k, avg(c.map((x) => x[k]))] as const).sort((a, b) => b[1] - a[1]), N = { still: 'still', push: 'pushing in or out', pan: 'panning', handheld: 'handheld' }; return `Mostly ${N[p[0][0]]} (${pc(p[0][1])} of the time)${p[1][1] >= 0.1 ? `, then ${N[p[1][0]]} (${pc(p[1][1])})` : ''}.`; }
    case 'transitions': { const t = some(refs, (r) => r.transitions.data).filter((x) => x.n); if (!t.length) return 'There is no transition to learn from.'; const n = t.reduce((q, x) => q + x.n, 0), cut = t.reduce((q, x) => q + (x.counts.cut ?? 0), 0); return cut === n ? `All ${n} are straight cuts.` : `${cut} of ${n} are straight cuts. ${JOIN_NAMES.filter(([k]) => k !== 'cut').map(([k, one, many]) => [t.reduce((q, x) => q + (x.counts[k] ?? 0), 0), one, many] as const).filter(([q]) => q > 0).map(([q, one, many]) => `${q} ${q === 1 ? one : many}`).join(', ')}.`; }
    case 'framing': { const f = some(refs, (r) => r.framing.data)[0]; if (!f) return 'No subject could be measured.'; const z = pooled(refs, (r) => r.framing.data?.size)!; return f.basis === 'faces' ? `Faces fill about ${pc(z.median)} of the height, ${z.median > 0.3 ? 'a close shot' : z.median > 0.14 ? 'a medium shot' : 'a wide shot'}.` : `What moves fills about ${pc(z.median)} of the height.`; }
    case 'sound': { const s = some(refs, (r) => r.sound.data)[0]; if (!s) return 'There is no sound to learn from.'; return `${s.music === null ? 'Music could not be recognised' : s.music >= 0.6 ? 'Music nearly all the way through' : s.music >= 0.2 ? 'Music part of the time' : 'No music, or very little'}${s.bpm ? ` at ${Math.round(s.bpm)} beats a minute` : ''}. ${s.range < 5 ? 'Even in loudness' : s.range > 10 ? 'Loud and quiet parts differ a lot' : 'Moderate changes in loudness'}, ${s.silence > 0.12 ? `silent ${pc(s.silence)} of the time` : 'hardly any silence'}.`; }
  }
}
export const JOIN_NAMES: [Join, string, string][] = [['cut', 'straight cut', 'straight cuts'], ['dissolve', 'dissolve', 'dissolves'], ['dip', 'dip to a flat colour', 'dips to a flat colour'], ['whip', 'whip', 'whips'], ['wipe', 'wipe or slide', 'wipes or slides'], ['other', 'other', 'others']];

/** Where two or three references do not agree, so an average would describe none of them. */
export function disagreements(refs: Refs): Partial<Record<GroupId, string>> {
  const out: Partial<Record<GroupId, string>> = {}, far = (v: number[], ratio: number) => v.length > 1 && Math.max(...v) / Math.max(1e-6, Math.min(...v)) > ratio, list = (v: string[]) => `${v.slice(0, -1).join(', ')} and ${v.at(-1)}`;
  const shots = some(refs, (r) => r.rhythm.data?.shots.median); if (far(shots, 1.8)) out.rhythm = `These references do not agree: their shots last ${list(shots.map(s1))}. CUT aims between them.`;
  const size = some(refs, (r) => r.captions.data?.size.median); if (far(size, 1.5)) out.captions = `These references do not agree: their words are ${list(size.map((x) => `${Math.round(x)} px`))} tall. CUT aims between them.`;
  const sat = some(refs, (r) => r.colour.data?.saturation.median); if (far(sat, 2)) out.colour = 'These references do not agree on colour: one is much more colourful than another. CUT aims between them.';
  const slow = some(refs, (r) => r.transitions.data).filter((t) => t.n).map((t) => 1 - (t.counts.cut ?? 0) / t.n); if (slow.length > 1 && Math.max(...slow) - Math.min(...slow) > 0.5) out.transitions = 'These references do not agree: one mostly cuts, another mostly blends.';
  const mus = some(refs, (r) => r.sound.data?.music); if (mus.length > 1 && Math.max(...mus) - Math.min(...mus) > 0.6) out.sound = 'These references do not agree: one has music and another does not.';
  return out;
}
