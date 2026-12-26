/**
 * What a film may show and say, read from a project: the best filmed interaction with its steps and times, the part of the
 * page where it happens, and lines that rest on evidence. Nothing here is specific to a site.
 */
import type { Asset, Capture, DomLayer, Evidence, Project, Rect, SiteSummary } from '@cut/core';
import { factsFrom, guardLine, styleProblems, tidyLine } from '@cut/director';
import type { DemoFacts } from '@cut/website';
import { cap, listWords, numberWord } from '@cut/website/words.ts';

export interface Step {
  id: string;
  /** Capture seconds: when the control is touched, and when the page has finished reacting. */
  t: number; settled: number;
  /** The control in CSS px of the capture. */
  rect: Rect; name: string; kind: string; value?: string;
  /** Options left after this step, when the page counts them. */
  left?: number;
  /** Result words on the page after this step. */
  said: string;
  /** Seconds after `t` at which a key was pressed. */
  strokes: number[];
}
export interface Material {
  site: SiteSummary; product: string;
  capture: Capture;
  /** The interaction, in order. Empty for a site without one. */
  steps: Step[];
  facts: DemoFacts | null;
  /** The evidence that the outcome rests on. */
  proof: Evidence | null;
  /** Where the result appears, and the answer inside the options when there is one. */
  result: Rect | null; answers: Rect[]; options: Rect | null;
  /** The working area of the page, in CSS px: controls, options and result with room around them. */
  panel: Rect;
  /** Everything a line may state; see `factsFrom`. */
  known: string[];
  headline: Evidence | null;
  /** Other sentences from the page, best first. */
  copy: string[];
  /** Places on the page worth looking at, top to bottom. */
  spots: Rect[];
  /** The result as a board of its own that can rise from the page while it is still playing. */
  lift: Lift | null;
}
/** A board on plain ground: where it is, how round its corners are, and the colour of the page beneath it. */
export interface Lift { rect: Rect; radius: number; under: string }
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

/** A short moment from the owner's own footage that can open a film: somebody naming the situation, in full and with its sound. */
export interface Spoken { asset: Asset; t0: number; t1: number; quote: string; evidence: Evidence }
export function spokenOf(p: Project): Spoken | null {
  const fit = Object.values(p.evidence).flatMap((evidence): Spoken[] => {
    const { assetId, t0, t1, quote } = evidence.source, asset = assetId ? p.assets[assetId] : undefined;
    if (evidence.studio !== 'footage' || !asset?.video || asset.offline || t0 === undefined || t1 === undefined || t1 - t0 < 1.4 || t1 - t0 > 8 || !evidence.roles.some((r) => r === 'hook' || r === 'problem' || r === 'setup')) return [];
    return [{ asset, t0, t1, quote: quote?.trim() ?? '', evidence }];
  });
  return fit.sort((a, b) => b.evidence.strength - a.evidence.strength)[0] ?? null;
}

const inside = (a: Rect, b: Rect, share = 0.6): boolean => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 && w * h >= share * Math.min(a[2] * a[3], b[2] * b[3]); };
export const unionOf = (rs: Rect[]): Rect => { const x = Math.min(...rs.map((r) => r[0])), y = Math.min(...rs.map((r) => r[1])); return [x, y, Math.max(...rs.map((r) => r[0] + r[2])) - x, Math.max(...rs.map((r) => r[1] + r[3])) - y]; };
export const rectAt = (c: Capture, id: string, t: number): Rect | null => c.anchors.find((a) => a.id === id)?.track.filter((k) => k.t <= t + 0.001).at(-1)?.rect ?? null;
export const textAt = (c: Capture, id: string, t: number): string => c.anchors.find((a) => a.id === id)?.text.filter((k) => k.t <= t + 0.001).at(-1)?.text ?? '';
/** Layers are stored with 36 px of room for shadows; this is the element itself, as far as the page edge lets us tell. */
export const elementRect = (l: Pick<DomLayer, 'rect'>, view: { width: number; height: number }): Rect => {
  const x0 = l.rect[0] <= 0.5 ? 0 : l.rect[0] + 36, y0 = l.rect[1] <= 0.5 ? 0 : l.rect[1] + 36, x1 = l.rect[0] + l.rect[2] >= view.width - 0.5 ? view.width : l.rect[0] + l.rect[2] - 36, y1 = l.rect[1] + l.rect[3] >= view.height - 0.5 ? view.height : l.rect[1] + l.rect[3] - 36;
  return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)];
};

const isFacts = (d: unknown): d is DemoFacts => !!d && typeof d === 'object' && 'steps' in d && 'outcome' in d;
const ACTIONS = new Set(['tap', 'type', 'press', 'select', 'slide', 'hover', 'drag']);

/** A value as the visitor reads it: a menu shows a name where the page keeps a code. */
function shown(c: Capture, step: Capture['script'][number], value: string | undefined, t: number): string | undefined {
  const own = step.type === 'select' ? c.anchors.find((a) => a.id.startsWith('control') && a.target.selector === step.target?.selector) : undefined;
  return (own && textAt(c, own.id, t).replace(/\s+/g, ' ').trim()) || value;
}
function stepsOf(c: Capture, facts: DemoFacts): Step[] {
  const main = c.script.filter((s) => ACTIONS.has(s.type) && !/-(off|on)$/.test(s.id)), steps = main.flatMap((s): Step[] => {
    const mine = c.events.filter((e) => e.stepId === s.id), first = mine.find((e) => e.point || e.rect), f = facts.steps.find((x) => x.id === s.id);
    const rect = mine.find((e) => e.rect && e.type !== 'change')?.rect ?? (s.target ? c.anchors.find((a) => a.target.selector === s.target!.selector)?.track.at(-1)?.rect : null);
    if (!first || !rect) return [];
    const settled = mine.find((e) => e.type === 'settle')?.t ?? first.t + 0.6, value = shown(c, s, f?.value ?? (s.type === 'type' ? s.value : undefined), settled);
    return [{ id: s.id, t: first.t, settled, rect, name: f?.name || s.target?.text || s.target?.name || '', kind: s.type, ...(value !== undefined ? { value } : {}), ...(f?.left !== undefined ? { left: f.left } : {}), said: textAt(c, 'result', settled), strokes: mine.filter((e) => e.type === 'type' || e.type === 'key').map((e) => e.t - first.t) }];
  });
  // A film waits between steps, and it must wait before the next touch, never on it.
  steps.forEach((s, i) => { const next = steps[i + 1]; if (next) s.settled = Math.max(s.t, Math.min(s.settled, next.t - 0.04)); });
  return steps;
}

export class FilmError extends Error { constructor(message: string) { super(message); this.name = 'FilmError'; } }

/** `wide` prefers a desktop shot, otherwise a phone shot; either is used when it is the only one. */
export function readMaterial(p: Project, wide: boolean): Material {
  const site = p.sites[0], shots = Object.values(p.captures).filter((c) => c.frames.length && c.status !== 'failed');
  if (!site || !shots.length) throw new FilmError('A film needs a filmed website. Paste an address first, then make the film.');
  const all = Object.values(p.evidence), known = [...factsFrom(all), site.productName, site.title].filter(Boolean);
  const headline = all.find((e) => e.kind === 'copy' && e.data.role === 'headline' && e.source.quote) ?? null;
  const copy = all.filter((e) => e.kind === 'copy' && e.source.quote && ['lead', 'description', 'body'].includes(String(e.data.role))).sort((a, b) => b.strength - a.strength).flatMap((e) => e.source.quote!.match(/[^.!?]+[.!?]?/g) ?? []).map((s) => s.trim()).filter((s) => s.split(/\s+/).length >= 4);
  const proven = all.filter((e) => isFacts(e.data) && e.basis === 'observed' && e.roles.includes('payoff')).sort((a, b) => b.strength - a.strength);
  for (const proof of proven) {
    const facts = proof.data as unknown as DemoFacts, own = p.captures[proof.source.captureId ?? ''];
    if (!own) continue;
    known.push(...facts.steps.map((s) => stop(s.label)));
    const ids = facts.steps.filter((s) => !/-(off|on)$/.test(s.id)).map((s) => s.id);
    // The same steps filmed at another width count as the same demonstration only when they end in the same words.
    const same = shots.filter((c) => ids.every((id) => c.script.some((s) => s.id === id)) && (c === own || textAt(c, 'result', 1e9) === textAt(own, 'result', facts.outcome.t0)));
    const reads = [same.find((c) => c.viewport.mobile !== wide) ?? own, ...same].filter((c, i, all) => all.indexOf(c) === i).flatMap((capture) => {
      const steps = stepsOf(capture, facts);
      if (!steps.length) return [];
      const end = steps.at(-1)!.settled, result = rectAt(capture, 'result', end), options = rectAt(capture, 'options', end);
      return [{ capture, steps, end, result, options, panel: panelOf(capture, [...steps.map((s) => s.rect), ...(result ? [result] : []), ...(options ? [options] : [])]) }];
    });
    // Pages that stretch across a wide window leave a strip to film; the phone's version of the same thing is then easier to read.
    const flat = (r: (typeof reads)[number]) => r.panel[2] / r.panel[3], first = reads[0], other = reads.slice(1).sort((a, b) => flat(a) - flat(b))[0], use = first && other && flat(first) > STRIP && flat(other) < flat(first) * 0.8 ? other : first;
    if (!use) continue;
    const { capture, steps, end, result, options } = use, answers = capture.anchors.filter((a) => a.id.startsWith('answer')).flatMap((a) => { const r = rectAt(capture, a.id, end); return r ? [r] : []; });
    return { site, product: p.brand.name || site.productName, capture, steps, facts, proof, result, answers: facts.outcome.type === 'none' ? [] : answers, options, panel: shaped(capture, use.panel), known, headline, copy, spots: [], lift: null };
  }
  // Nothing to operate: the page's own sections are the material. The whole page as one picture beats a film of scrolling.
  const still = [...shots].sort((a, b) => (a.frames.length - b.frames.length) || (Number(b.viewport.mobile !== wide) - Number(a.viewport.mobile !== wide)))[0], spots = sectionsOf(still, wide);
  const top = still.layers.find((l) => l.id.startsWith('page'))?.rect[3] ?? still.viewport.height, first = spots.find((r) => r[1] + r[3] <= top) ?? spots[0] ?? [0, 0, still.viewport.width, Math.min(still.viewport.height, still.viewport.width)];
  return { site, product: p.brand.name || site.productName, capture: still, steps: [], facts: null, proof: headline, result: null, answers: [], options: null, panel: first, known, headline, copy, spots, lift: null };
}
/** A heading with what belongs to it, as far as it fits a frame; pictures between two headings count as their own. */
function sectionsOf(c: Capture, wide: boolean): Rect[] {
  const W = c.viewport.width, most = W * (wide ? 0.95 : 1.5), blocks = c.anchors.flatMap((a) => { const r = a.track[0]?.rect; return r ? [{ r, head: a.id === 'headline' || a.id.startsWith('heading') }] : []; }).sort((x, y) => x.r[1] - y.r[1]), out: Rect[] = [];
  let run: Rect[] = [];
  const flush = () => { if (run.length) { const u = unionOf(run); out.push([0, u[1], W, u[3]]); } run = []; };
  for (const { r, head } of blocks) {
    // A long stretch without words between two of them is a picture.
    const end = run.length ? unionOf(run)[1] + unionOf(run)[3] : r[1];
    if (r[1] - end > W * 0.35) { flush(); out.push([0, end + W * 0.04, W, Math.min(most, r[1] - end - W * 0.08)]); }
    const u = run.length ? unionOf([...run, r]) : r;
    if (run.length && ((head && unionOf(run)[3] > W * 0.3) || u[3] > most)) flush();
    run.push(r);
  }
  flush();
  return out.filter((r) => r[3] > W * 0.12);
}

const grow = (r: Rect, m: number): Rect => [r[0] - m, r[1] - m, r[2] + m * 2, r[3] + m * 2];
function clampTo(c: Capture, r: Rect, maxH = Infinity): Rect {
  const x = Math.max(0, r[0]), y = Math.max(0, r[1]), w = Math.min(c.viewport.width, r[0] + r[2]) - x, h = Math.min(c.viewport.height, r[1] + r[3], y + maxH) - y;
  // An even number of filmed pixels, so that the middle of the panel can lie on the middle of a frame.
  const even = (v: number) => Math.round(v) - ((Math.round(v) * c.viewport.dpr) % 2 ? 1 : 0);
  return [Math.round(x), Math.round(y), even(w), even(h)];
}
/** Wider than this many times its height, an area is a strip. */
const STRIP = 2.5;
const partsOf = (c: Capture): Rect[] => c.layers.filter((l) => l.verified.ok && !l.id.startsWith('page')).map((l) => elementRect(l, c.viewport));
/** Takes in what stands next to a strip, nearest first, until it has a shape that fills a frame. */
function shaped(c: Capture, r: Rect): Rect {
  let u = r;
  const gap = (q: Rect) => Math.max(u[1] - q[1] - q[3], q[1] - u[1] - u[3]), near = [...partsOf(c), ...c.anchors.flatMap((a) => { const q = a.track.at(-1)?.rect; return q ? [q] : []; })].filter((q) => q[2] * q[3] > 0 && q[3] < c.viewport.height * 0.6);
  while (u[2] / u[3] > STRIP) {
    const next = near.filter((q) => gap(q) >= 0 && unionOf([u, q])[3] < u[2] / 1.2).sort((a, b) => gap(a) - gap(b))[0];
    if (!next) break;
    u = unionOf([u, next]);
  }
  const lack = u[2] / STRIP - u[3];
  return clampTo(c, lack > 0 ? [u[0], u[1] - lack * 0.4, u[2], u[3] + lack] : u);
}
/** Whole components, never half of one: any part of the page that holds something needed is included entirely. */
function panelOf(c: Capture, needed: Rect[]): Rect {
  const page = c.viewport.width * c.viewport.height, parts = partsOf(c).filter((r) => r[2] * r[3] < page * 0.6);
  let u = unionOf([...needed, ...parts.filter((r) => needed.some((n) => inside(n, r, 0.8)))]);
  // Something that sticks out of the area by a little belongs to it.
  for (const r of parts) if (inside(r, u, 0.5) && !inside(r, u, 0.999) && r[2] < u[2] * 1.3 && r[3] < u[3] * 0.6) u = unionOf([u, r]);
  return clampTo(c, u);
}

/** True when a part of the page shows one colour only. */
export function isBlank(c: Capture, r: Rect, p: Pixels): boolean {
  const k = p.width / c.viewport.width, at = (u: number, v: number) => (Math.min(p.height - 1, Math.round((r[1] + r[3] * v) * k)) * p.width + Math.min(p.width - 1, Math.round((r[0] + r[2] * u) * k))) * 4, first = at(0.5, 0.5);
  let odd = 0;
  for (let i = 0; i < 900; i++) { const o = at(((i % 30) + 0.5) / 30, (Math.floor(i / 30) + 0.5) / 30); if (Math.abs(p.data[o] - p.data[first]) + Math.abs(p.data[o + 1] - p.data[first + 1]) + Math.abs(p.data[o + 2] - p.data[first + 2]) > 24) odd++; }
  return odd < 18;
}

/** The visible box of something on plain ground, with its outline, inside [x0, y0, x1, y1] (inclusive pixels); `plain` tells ground from thing. Its corner radius comes from how far the ground reaches in along the diagonal. */
export function visibleBox([x0, y0, x1, y1]: Rect, plain: (x: number, y: number) => boolean): { box: Rect; radius: number } | null {
  const row = (y: number) => { for (let x = x0; x <= x1; x++) if (!plain(x, y)) return true; return false; }, column = (x: number) => { for (let y = y0; y <= y1; y++) if (!plain(x, y)) return true; return false; };
  let [a, b, c, d] = [x0, y0, x1, y1];
  while (b < d && !row(b)) b++;
  while (d > b && !row(d)) d--;
  while (a < c && !column(a)) a++;
  while (c > a && !column(c)) c--;
  if (c - a < 4 || d - b < 4) return null;
  let deep = 0;
  while (deep < Math.min(c - a, d - b) / 3 && plain(a + deep, b + deep)) deep++;
  return { box: [a, b, c, d], radius: deep <= 1 ? 0 : deep / (1 - Math.SQRT1_2) };
}
/** Reads from the pictures whether `r` is a board of its own: one colour all around it, always the same, and another just inside every edge. */
export function liftOf(c: Capture, r: Rect, pictures: Pixels[]): Lift | null {
  const k = pictures[0].width / c.viewport.width, gap = Math.round(3 * k), x0 = Math.floor(r[0] * k) - gap, y0 = Math.floor(r[1] * k) - gap, x1 = Math.ceil((r[0] + r[2]) * k) - 1 + gap, y1 = Math.ceil((r[1] + r[3]) * k) - 1 + gap;
  let under: [number, number, number] | null = null, all: Rect | null = null, radius = Infinity;
  for (const { data, width, height } of pictures) {
    if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) return null;
    const first = (y0 * width + x0) * 4, u = (under ??= [data[first], data[first + 1], data[first + 2]]), plain = (x: number, y: number) => { const o = (y * width + x) * 4; return Math.abs(data[o] - u[0]) + Math.abs(data[o + 1] - u[1]) + Math.abs(data[o + 2] - u[2]) <= 14; };
    for (let x = x0; x <= x1; x += 2) if (!plain(x, y0) || !plain(x, y1)) return null;
    for (let y = y0; y <= y1; y += 2) if (!plain(x0, y) || !plain(x1, y)) return null;
    const seen = visibleBox([x0, y0, x1, y1], plain);
    if (!seen) return null;
    const [a, b, e, d] = seen.box, skip = Math.ceil(seen.radius) + gap;
    if (d - b < 20 * k || e - a < 40 * k) return null;
    // Bare lines of text have ground right behind them; a board is filled all along its edge.
    let tested = 0, open = 0;
    const look = (x: number, y: number) => { tested++; if (plain(x, y)) open++; };
    for (let x = a + skip; x <= e - skip; x++) { look(x, b + gap); look(x, d - gap); }
    for (let y = b + skip; y <= d - skip; y++) { look(a + gap, y); look(e - gap, y); }
    if (!tested || open > tested * 0.05) return null;
    all = all ? [Math.min(all[0], a), Math.min(all[1], b), Math.max(all[2], e), Math.max(all[3], d)] : seen.box;
    radius = Math.min(radius, seen.radius);
  }
  const [a, b, e, d] = all!;
  // The outermost pixels already hold some of the page's colour, which would show as a bright line against a dark room.
  return { rect: [(a + 1) / k, (b + 1) / k, (e - 1 - a) / k, (d - 1 - b) / k], radius: radius / k, under: `rgb(${under!.join(', ')})` };
}

/**
 * Room around the working area that cuts through nothing. On each side it looks outwards for empty rows (or columns) in the
 * filmed picture; a line of text that sits too close to be left out is taken in whole. All sides end on the same ground
 * where that is possible, so a card is taken with its own edge and never cut through its padding.
 */
export function withRoom(c: Capture, r: Rect, pictures: Pixels[]): Rect {
  const k = pictures[0].width / c.viewport.width, [x0, y0, x1, y1] = [r[0], r[1], r[0] + r[2], r[1] + r[3]], REACH = 96, last = pictures[pictures.length - 1];
  /** The one colour of the line `d` px outside of a side, or null when something is on it. */
  const quiet = (side: number, d: number): number | null => {
    let color: number | null = null;
    for (const { data, width, height } of pictures) {
      const across = side % 2 === 0, at = Math.round((side === 0 ? x0 - d : side === 2 ? x1 + d - 1 : side === 1 ? y0 - d : y1 + d - 1) * k), from = Math.round((across ? y0 : x0) * k), to = Math.round((across ? y1 : x1) * k);
      if (at < 0 || at >= (across ? width : height)) return null;
      let odd = 0, first = -1;
      for (let i = from; i < to; i += 2) { const o = (across ? i * width + at : at * width + i) * 4; if (first < 0) { first = o; continue; } if (Math.abs(data[o] - data[first]) + Math.abs(data[o + 1] - data[first + 1]) + Math.abs(data[o + 2] - data[first + 2]) > 18) odd++; }
      if (odd > (to - from) / 2 / 200) return null;
      if (data === last.data) color = (data[first] << 16) | (data[first + 1] << 8) | data[first + 2];
    }
    return color;
  };
  const alike = (a: number, b: number) => Math.abs((a >> 16) - (b >> 16)) + Math.abs(((a >> 8) & 255) - ((b >> 8) & 255)) + Math.abs((a & 255) - (b & 255)) <= 8;
  /** Stretches between which nothing is cut, nearest first, with the colour they show. */
  const gaps = [0, 1, 2, 3].map((n) => {
    const out: { lo: number; hi: number; color: number }[] = [];
    for (let d = 2, from = 0, was: number | null = null; d <= REACH + 40; d++) {
      const now = quiet(n, d);
      if (now === null || was === null || !alike(now, was)) { from = d; was = now; }
      if (now !== null && d - from === 8) out.push({ lo: from + 3, hi: d - 2, color: now });
      else if (now !== null && d - from > 8) out[out.length - 1].hi = d - 2;
    }
    return out.filter((g) => g.lo <= REACH);
  });
  const shared = gaps.flat().map((g) => g.color).map((color) => ({ color, sides: gaps.filter((s) => s.some((g) => alike(g.color, color))).length, far: Math.max(...gaps.map((s) => s.find((g) => alike(g.color, color))?.lo ?? 0)) })).sort((a, b) => b.sides - a.sides || a.far - b.far)[0];
  const chosen = gaps.map((s) => (shared && s.find((g) => alike(g.color, shared.color))) || s[0] || { lo: 0, hi: 0 }), want = Math.max(8, Math.min(30, ...chosen.filter((g) => g.hi > 0).map((g) => g.hi))), out = chosen.map(({ lo, hi }) => Math.min(hi, Math.max(lo, want)));
  return clampTo(c, [r[0] - out[0], r[1] - out[1], r[2] + out[0] + out[2], r[3] + out[1] + out[3]]);
}

// ───────────────────────────── lines ─────────────────────────────

export interface Lines {
  /** Two short lines that set the situation, shown one after the other. */
  premise: [string, string] | [string];
  /** What changes with each step but the last: a value and what it is. `start` is the count before anything is done. */
  readout: { value: string; label: string }[]; start: { value: string; label: string } | null;
  /** Names the deciding action. */
  turn: string;
  /** What came of it. */
  outcome: string;
  /** The product's own words, for the end. */
  close: string;
  warnings: string[];
}
/** Small counts are written out, unless the sentence also holds a measurement, a time or a large number: "One weekend works for all six", but "Gas 7, 425 °F". */
const digits = (s: string): string => (/\d{3,}|\d[.,:]\d|[°%$€£]|\d\s?(?:g|kg|mg|ml|l|cm|mm|m|km|px|pt|am|pm|min|sec|s|h)\b|\p{Lu}\p{Ll}* \d/u.test(s) ? s : s.replace(/(?<![\w–-])(\d{1,2})(?![\w–-])/g, (m, d) => (Number(d) <= 20 ? numberWord(Number(d)) : m)));
const spell = (s: string): string => digits(/^0 \p{L}/u.test(s) ? s.replace(/^0/, 'No') : s).replace(/^\p{Ll}/u, (m) => m.toUpperCase());
const stop = (s: string): string => (/[.?!…]$/.test(s) ? s : `${s}.`);
/** Splits one sentence into two parts of about the same length, never after a small word. */
export function halves(s: string): [string, string] | [string] {
  const w = s.split(/\s+/);
  if (w.length < 5) return [s];
  let best = 1, cost = Infinity;
  for (let i = 2; i < w.length - 1; i++) { const a = w.slice(0, i).join(' ').length, b = w.slice(i).join(' ').length, c = Math.abs(a - b) + (/^(a|an|the|of|to|in|on|for|and|or|is|are|your|every)$/i.test(w[i - 1]) ? 9 : 0); if (c < cost) { cost = c; best = i; } }
  return [w.slice(0, best).join(' '), w.slice(best).join(' ')];
}
/** "Price (Small pack)" → "Small pack, price"; "Weight (g)" → "Weight, g". */
const label = (name: string): string => { const m = /^(.*?)\s*\((.*)\)$/.exec(name); return !m ? cap(name) : /\p{L}{3}/u.test(m[2]) ? `${cap(m[2])}, ${m[1].toLowerCase()}` : `${cap(m[1])}, ${m[2]}`; };

export function linesFor(m: Material, avoid: string[] = []): Lines {
  const f = m.facts, warnings: string[] = [], quote = m.headline?.source.quote ?? '';
  const fine = (s: string, max = 60) => /\p{L}{2,}/u.test(s) && !styleProblems(s, { maxChars: max, avoid }).length && guardLine(s, m.known).ok;
  const first = (options: string[], fallback: string): string => options.map((s) => tidyLine(s)).find((s) => fine(s)) ?? fallback;
  let premise: Lines['premise'];
  if (f?.inputs?.sure && f.options?.sure) premise = [stop(cap(`${numberWord(f.inputs.count)} ${f.inputs.count === 1 ? f.inputs.one : f.inputs.many}`)), stop(cap(`${numberWord(f.options.count)} ${f.options.count === 1 ? f.options.one : f.options.many}`))];
  else if (quote && fine(quote, 80)) premise = halves(quote);
  else premise = [m.product];
  // The page's own sentences are quoted as they are, unless they boast. The headline comes back only if the film has not opened on it.
  const hint = /^(press|click|tap|hover|scroll|type|select|choose|drag|swipe|enter|fill in|toggle)\b/i, own = (s: string) => !hint.test(s) && (fine(s, 60) || (s.length <= 60 && !styleProblems(s, { avoid }).length && !/\b(best|fastest|easiest|cheapest|free|instant\w*|sav(e|es|ing)|trusted|loved|guarantee\w*|only|every|always|never|\d+x)\b|[#%$€£]/i.test(s)));
  const opened = premise.join(' ') === quote, rest = premise.reduce((t, l) => t.replace(new RegExp(l.replace(/[^\p{L}\p{N} ]/gu, '\\$&'), 'i'), ''), quote).trim();
  const close = [opened ? '' : rest, ...m.copy, m.site.promise].filter((s) => /\p{L}{3}/u.test(s) && own(s)).map(stop)[0] ?? '';
  // A page that is only read speaks for itself; its headline is kept for the end.
  if (!f) return { premise, readout: [], start: null, turn: '', outcome: '', close: quote && own(quote) ? stop(quote) : close, warnings };

  const last = m.steps.at(-1)!, before = m.steps.slice(0, -1).filter((s) => s.name === last.name && s.value !== undefined).at(-1), o = f.outcome;
  const turn = first([
    last.value !== undefined && before && !/[\s,]/.test(`${before.value}${last.value}`) ? `From ${before.value} to ${last.value}.` : '',
    last.value !== undefined ? `${label(last.name)}: ${last.value}.` : '',
    m.steps.length > 1 && last.name.length < 24 ? `Then ${last.name}.` : '',
    last.name.length < 30 ? stop(cap(last.name)) : '',
  ], '');
  // The page's own words for the result. Separate blocks are joined with a middle dot when they are read, and a number that was typed in begins one of its own; the first that is a sentence speaks for them.
  const typed = new Set(m.steps.map((s) => s.value).filter((v) => v && /^\d/.test(v))), apart = (x: string) => x.replace(/(\d ?[°%$€£]?\p{L}{0,2}) (\d[\d.,]*)/gu, (all, a, b) => (typed.has(b) ? `${a} · ${b}` : all));
  const blocks = apart(textAt(m.capture, 'result', last.settled)).split(' · ').map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean), said = blocks.find((x) => /\p{L}{2,}\s+\S/u.test(x)) ?? blocks[0] ?? '';
  const sentence = /^(.{6,}?[.?!])(?:\s|$)/.exec(said)?.[1] ?? said, bare = o.names.reduce((t, n) => t.replace(n, ''), said).replace(/[\s:,]+$/, '').replace(/\s+/g, ' ').trim(), many = f.options?.sure ? f.options.many : 'options';
  const outcome = first([
    sentence.length <= 48 ? stop(spell(sentence)) : '', sentence.length <= 48 ? stop(sentence) : '', bare.split(' ').length > 2 ? stop(spell(bare)) : '',
    o.left !== undefined && o.of ? (o.left === 0 ? `None of the ${numberWord(o.of)} ${many}.` : `${cap(numberWord(o.left))} of ${numberWord(o.of)} ${many}.`) : '',
    o.names.length && o.names.length <= 2 ? stop(listWords(o.names)) : '',
    said.length <= 60 ? stop(said) : '',
  ], '');
  if (!outcome) warnings.push('The result is shown without a line of its own, because no wording short enough was supported by the page.');
  // The page's own short answer to a step says more than what was put in.
  const answer = (x: Step): string => { const a = apart(x.said).split(' · ')[0].trim(); return a.length <= 9 && /\d/.test(a) ? a : ''; };
  const readout = m.steps.slice(0, -1).map((s) => {
    if (s.left !== undefined) return { value: String(s.left), label: `${s.left === 1 ? f.options?.one ?? 'option' : many} left` };
    if (s.value === undefined) return { value: s.name, label: '' };
    const a = answer(s), full = `${s.name}: ${s.value}`;
    return a && full.length <= 34 ? { value: a, label: full } : { value: s.value, label: label(s.name) };
  });
  const start = f.options?.sure && m.steps[0].left !== undefined ? { value: String(f.options.count), label: `${many} open` } : null;
  return { premise, readout, start, turn, outcome, close, warnings };
}
