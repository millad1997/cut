/**
 * Puts another look on a finished cut without moving a frame or a box. Type keeps the room it had, so a headline that fitted
 * still fits; what changes is its character, its colours, the framing of the picture, the transitions and the sound.
 */
import { assertUnlocked, clipEnd, isAnimated, lockAt, newId, type Clip, type Project, type Sequence, type TextClip, type TextStyle, type Track } from '@cut/core';
import { contrast, LOOKS, measureText, measuringHost, type Look } from '@cut/director';
import { clipBounds } from '@cut/renderer';

type Part = keyof Look['type'];
const PICTURES = new Set<Clip['kind']>(['video', 'image', 'capture', 'scene3d']);
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const meets = (a: readonly number[], b: readonly number[]): boolean => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];

/** What a line of text is to the viewer, which decides the style it takes from the look. */
function partOf(c: TextClip, old: Look | undefined, k: number): Part {
  if (/^[\p{Sc}]?\d[\d.,]{0,5}\s?%?$/u.test(c.text.trim()) && c.style.size > (old?.type.hook.size ?? 90) * k * 1.3) return 'number';
  return c.role === 'hook' || c.role === 'title' ? 'hook' : c.role === 'callout' ? 'callout' : 'label';
}
/** True when a picture is behind the words at any time they are up. */
function overPicture(p: Project, s: Sequence, c: Clip): boolean {
  const host = measuringHost(), frame = (f: number) => clipBounds(p, s.id, c.id, f, host);
  return s.tracks.some((t) => t.kind === 'visual' && !t.hidden && t.clips.some((x) => {
    if (!PICTURES.has(x.kind) || !x.enabled || x.start >= clipEnd(c) || clipEnd(x) <= c.start) return false;
    const f = Math.floor((Math.max(x.start, c.start) + Math.min(clipEnd(x), clipEnd(c))) / 2), a = frame(f), b = clipBounds(p, s.id, x.id, f, host);
    return !!a && !!b && meets(a, b);
  }));
}

function textStyle(c: TextClip, part: Part, look: Look, old: Look | undefined, onPicture: boolean, k: number): TextStyle {
  const was = c.style, next = copy(look.type[part]), pal = look.palette, panel = was.box ?? next.box;
  const style: TextStyle = { ...next, align: was.align, color: part === 'number' ? pal.accent : part === 'label' && was.size < next.size * k * 1.3 ? pal.muted : pal.ink };
  if (!onPicture) { delete style.box; delete style.stroke; delete style.shadow; if (contrast(style.color, pal.ground) < 3) style.color = pal.ink; }
  else if (panel) { style.box = { padX: panel.padX, padY: panel.padY, radius: next.box?.radius ?? look.type.callout.box?.radius ?? 0, mode: panel.mode, color: part === 'number' ? pal.accent : pal.panel }; style.color = part === 'number' ? pal.accentInk : pal.panelInk; }
  else { style.color = pal.onPicture; if (was.shadow) style.shadow = was.shadow; if (was.stroke) style.stroke = was.stroke; if (!was.shadow && !was.stroke) style.shadow = { color: 'rgba(0,0,0,0.5)', blur: 20 * k, x: 0, y: 3 * k }; }
  // The largest size of the new type that stays inside the room the old type had.
  const room = (s: TextStyle) => { const m = measureText(c.text, s, c.maxWidth - (s.box ? s.box.padX * 2 : 0)); return { w: m.width + (s.box?.padX ?? 0) * 2, h: m.height + (s.box?.padY ?? 0) * 2, lines: m.lines }; };
  const had = room(was), ratio = old ? next.size / old.type[part].size : 1;
  let size = was.size * Math.min(1.25, Math.max(0.9, ratio));
  for (; size > was.size * 0.6; size *= 0.97) { const now = room({ ...style, size }); if (now.w <= had.w * 1.03 && now.h <= had.h * 1.03 && now.lines <= had.lines) break; }
  return { ...style, size: Math.round(size) };
}
function captionStyle(was: TextStyle, look: Look, onPicture: boolean, k: number): TextStyle {
  const next = copy(look.type.caption), pal = look.palette, size = Math.round(Math.min(was.size * 1.1, Math.max(was.size * 0.85, next.size * k)));
  if (!onPicture) return { ...next, size, align: was.align };
  if (next.box) return { ...next, size, align: was.align, color: pal.panelInk, box: { ...next.box, color: next.box.color } };
  return { ...next, size, align: was.align, color: pal.onPicture, stroke: undefined, shadow: { color: 'rgba(0,0,0,0.62)', blur: Math.round(size * 0.3), x: 0, y: Math.round(size * 0.04) } };
}

/** Second voices are told apart by colour; these are tried in turn until one reads well on what is behind the words. */
const VOICES = ['#7FE0C3', '#FFB59E', '#0B5D4B', '#8A2A12'];
/**
 * A subtitle with a style of its own, such as the second speaker's or one that sits on a panel. Whatever it had in common
 * with its track it has in common again; what set it apart still does, in colours of the new look.
 */
function ownCaption(own: Partial<TextStyle>, was: TextStyle, now: TextStyle, look: Look, old: Look | undefined, onPicture: boolean): Partial<TextStyle> {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b), pal = look.palette;
  const out = Object.fromEntries(Object.entries(copy(own)).filter(([key, v]) => !same(v, was[key as keyof TextStyle]))) as Partial<TextStyle>;
  if (out.size) out.size = Math.round((out.size * now.size) / was.size);
  if (out.box && same(out.box.color, old?.palette.panel)) out.box.color = pal.panel;
  if (out.highlight) { if (!now.highlight || now.highlight.mode === 'none') delete out.highlight; else out.highlight = { ...now.highlight, ...(now.highlight.mode === 'color' && { color: now.color }) }; }
  if (out.color) {
    const behind = (out.box?.color ?? now.box?.color ?? (onPicture ? '#3a3a3a' : pal.ground)).slice(0, 7), voice = out.color, reads = (c: string) => c.toLowerCase() !== now.color.toLowerCase() && contrast(c.slice(0, 7), behind) >= 4.5;
    if (out.box && same(voice, old?.palette.panelInk)) out.color = pal.panelInk;
    else { const next = [voice, pal.accent, ...VOICES].find(reads); if (next) out.color = next; else { delete out.color; out.italic = !now.italic; } }
  }
  return out;
}

export interface Restyled { /** Clips that kept their look because they are locked. */ kept: number; changed: number }
export function restyle(p: Project, view: Project, seqs: Sequence[], look: Look, oldId: string | undefined): Restyled {
  const old = oldId ? LOOKS[oldId] : undefined, out: Restyled = { kept: 0, changed: 0 };
  for (const s of seqs) {
    const k = Math.min(s.width, s.height) / 1080, free = (t: Track, c: Clip, what: 'framing' | 'music' | 'captions') => !(c.locked || t.locked || lockAt(s, t, c.start, clipEnd(c), what));
    // The ground lies under every frame, the locked ones too.
    if (!s.locks.some((l) => !l.trackIds.length && l.what.includes('all'))) s.background = look.palette.ground;
    for (const t of s.tracks) {
      if (t.captionStyle && t.clips.length) {
        let ok = !t.clips.some((c) => c.locked);
        if (ok) try { assertUnlocked(s, t, null, 0, s.duration, 'captions'); } catch { ok = false; }
        if (ok) {
          const was = copy(t.captionStyle), over = t.clips.some((c) => overPicture(view, s, c)), now = captionStyle(was, look, over, k);
          t.captionStyle = now; out.changed++;
          for (const c of t.clips) if (c.kind === 'caption' && c.style) { const own = ownCaption(c.style, was, now, look, old, over); if (Object.keys(own).length) c.style = own; else delete c.style; }
        } else out.kept += t.clips.length;
      }
      for (const c of t.clips) {
        if (c.kind === 'caption' || c.kind === 'audio') continue;
        if (!free(t, c, c.kind === 'synth' ? 'music' : 'framing')) { if (c.kind !== 'synth') out.kept++; continue; }
        if (c.kind === 'synth') { out.changed += Number(restyleSound(c, look, old)); continue; }
        if (c.kind === 'sequence') continue;
        out.changed++;
        if (c.kind === 'text') {
          const part = partOf(c, old, k), over = overPicture(view, s, c), m = look.motion;
          c.style = textStyle(c, part, look, old, over, k);
          for (const span of c.spans) { delete span.family; if (span.color) { if (look.emphasis.color && contrast(look.emphasis.color, c.style.box?.color.slice(0, 7) ?? (over ? '#444444' : look.palette.ground)) >= 3) span.color = look.emphasis.color; else delete span.color; } if (look.emphasis.italic) span.italic = true; }
          // Entrances keep their length, so words arrive no later than they did.
          if (c.animIn) c.animIn = { ...(part === 'hook' ? m.hookIn : m.labelIn), frames: Math.max(1, Math.min(c.animIn.frames, m.hookIn.frames)) };
          if (c.animOut) c.animOut = { ...(part === 'hook' ? m.hookOut : m.labelOut), frames: Math.min(c.animOut.frames, Math.max(1, m.hookOut.frames)) };
        }
        if (c.kind === 'texture' && c.box[0] >= s.width * 0.98) {
          const x = look.framing.texture;
          if (x && c.texture !== 'solid') { c.texture = x.texture; c.colors = [...x.colors]; c.params = copy(x.params ?? {}); } else { c.texture = 'solid'; c.colors = [look.palette.ground]; c.params = {}; }
        }
        if (c.kind === 'shape' && c.fill && old && c.fill.toLowerCase() === old.palette.accent.toLowerCase()) c.fill = look.palette.accent;
        if (c.kind === 'capture') {
          // A page that fills the frame has no corners to round.
          if (!isAnimated(c.radius) && (c.box[0] < s.width * 0.999 || c.box[1] < s.height * 0.999)) c.radius = Math.round(look.framing.radius * k);
          if (isAnimated(c.view)) for (const key of (c.view as { keys?: { ease?: unknown }[] }).keys ?? []) if (key.ease !== 'hold') key.ease = copy(look.motion.ease);
          for (const h of c.highlights) if (old && h.color.toLowerCase() === old.palette.accent.toLowerCase()) h.color = look.palette.accent;
        }
        if (c.kind === 'video' || c.kind === 'image') {
          // Only the old look's own grade makes way. Colour set by hand stays.
          const theirs = (old?.framing.grade ?? []).map((g) => JSON.stringify([g.type, g.params]));
          c.effects = c.effects.filter((e) => !theirs.includes(JSON.stringify([e.type, e.params])));
          for (const g of look.framing.grade) if (!c.effects.some((e) => e.type === g.type)) c.effects.push({ id: newId('fx'), type: g.type, enabled: true, params: copy(g.params) });
        }
        for (const side of ['in', 'out'] as const) { const x = c[side], calm = look.motion.cut ?? look.motion.accent; if (x && PICTURES.has(c.kind)) c[side] = { ...copy(['whip', 'zoom', 'flash'].includes(x.type) ? look.motion.accent : calm), frames: x.frames }; }
      }
    }
  }
  return out;
}
function restyleSound(c: Extract<Clip, { kind: 'synth' }>, look: Look, old: Look | undefined): boolean {
  if (c.generator === 'bed') { const style = look.sound.beds[0]; if (!style || c.params.style === style) return false; const { bpm: _bpm, ...rest } = c.params; c.params = { ...rest, style }; return true; }
  const swap = (['tap', 'key'] as const).find((n) => c.generator === n || c.generator === old?.sound[n].gen);
  if (c.bus !== 'sfx' || !swap) return false;
  const to = look.sound[swap], from = old?.sound[swap];
  c.generator = to.gen;
  if (from && typeof c.gain === 'number') c.gain = c.gain + to.gain - from.gain;
  return true;
}
