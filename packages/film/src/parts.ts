/**
 * The page's own components as separate pictures: the ground they lie on, the boards, the answer and the result. They are
 * the layers the website studio verified against the real screenshot, grouped so that few surfaces move, and compared once
 * more with the filmed frame before anything is lifted. Without layers, whatever stands on plain ground can still be cut
 * out of the filmed frame itself; the ground under it is then the colour that surrounds it.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { hashJson, hashString, type Asset, type Capture, type DomLayer, type Rect, type StudioContext } from '@cut/core';
import { captureFrameAt } from '@cut/renderer';
import { extractLayers, layerTime, readShot, SiteSession } from '@cut/website';
import { elementRect, unionOf, visibleBox, type Material } from './material.ts';

export type PartRole = 'board' | 'answer' | 'result' | 'detail';
export interface Part { role: PartRole; label: string; asset: Asset; /** CSS px of the page. */ rect: Rect; /** Rounded corners the picture does not have itself, CSS px. */ radius?: number }
export interface Parts { ground: Asset; list: Part[]; /** Share of pixels that differ from the filmed frame when everything lies flat. */ diff: number }

const MAX = 90, LIMIT = 0.004, /** The website studio stores up to sixteen layers and the page. */ FULL = 17;
const overlap = (a: Rect, b: Rect): number => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? w * h : 0; };
const within = (a: Rect, b: Rect, share = 0.7): boolean => overlap(a, b) >= share * a[2] * a[3];

/** Stored layers, or a fresh and finer set when the site still answers. A set that stopped at its limit lacks pieces: half a grid would rise, so it is not used. */
async function layersOf(ctx: StudioContext, c: Capture): Promise<DomLayer[]> {
  const file = join(ctx.projectDir, 'captures', c.id, `film-layers-${hashString(c.frames.at(-1)!.hash).slice(0, 8)}.json`), stored = c.layers.filter((l) => l.verified.ok);
  if (existsSync(file)) try { return JSON.parse(await readFile(file, 'utf8')) as DomLayer[]; } catch { /* Made again below. */ }
  if (stored.length > 1 && c.layers.length < FULL) return stored;
  const usable = c.layers.length < FULL ? stored : [], shot = await readShot(ctx.projectDir, c.id);
  if (!shot) return usable;
  let session: SiteSession | null = null;
  try {
    // Without the permission to change a demo: a film is made from what was already filmed, so it never presses anything for real again.
    session = await SiteSession.open({ url: new URL(shot.plan.url), clockTime: shot.plan.clockTime, signal: ctx.signal });
    const fresh = (await extractLayers(session, { capture: c, plan: shot.plan, projectDir: ctx.projectDir, max: MAX })).filter((l) => l.verified.ok);
    if (fresh.length > usable.length) { await writeFile(file, JSON.stringify(fresh)); return fresh; }
  } catch (e) { if (ctx.signal.aborted) throw e; /* The site is not running any more; what was stored is still good. */ }
  finally { await session?.close().catch(() => {}); }
  return usable;
}

async function open(dir: string, file: string): Promise<Canvas> {
  const i = await loadImage(await readFile(join(dir, file))), c = createCanvas(i.width, i.height);
  c.getContext('2d').drawImage(i, 0, 0);
  return c;
}

export async function takeApart(ctx: StudioContext, m: Material): Promise<Parts | null> {
  return (await fromLayers(ctx, m)) ?? (m.steps.length ? await cutOut(ctx, m) : null);
}

async function keep(ctx: StudioContext, m: Material, s: Canvas, name: string, alpha: boolean, second: number): Promise<Asset> {
  const c = m.capture, folder = 'media/film', png = await s.encode('png'), hash = hashJson([c.id, name, png.length, hashString(png.toString('latin1'))]).slice(0, 16), path = `${folder}/${hash}.png`;
  await mkdir(join(ctx.projectDir, folder), { recursive: true });
  if (!existsSync(join(ctx.projectDir, path))) await writeFile(join(ctx.projectDir, path), png);
  return {
    id: `ast_part${hash}`, kind: 'image', name: `${c.name}: ${name}`.slice(0, 80), origin: 'capture', file: { path, scope: 'project', size: png.length, hash }, image: { width: s.width, height: s.height, alpha }, derived: {}, offline: false,
    rights: { provenance: `Part of the website shot “${c.name}”, filmed from ${c.finalUrl}`, allowed: {} }, tags: ['film-part'], testAsset: false, meta: { captureId: c.id, second },
  };
}

/** The result, and the answer inside the options, as pieces of the filmed frame. Only what is surrounded by one colour on all sides. */
async function cutOut(ctx: StudioContext, m: Material): Promise<Parts | null> {
  const c = m.capture, k = c.viewport.dpr, second = m.steps.at(-1)!.settled, frame = await open(ctx.projectDir, c.frames[captureFrameAt(c, second)].file), [px, py, pw, ph] = m.panel.map((v) => Math.round(v * k));
  const ground = createCanvas(pw, ph), pen = ground.getContext('2d'), page = frame.getContext('2d').getImageData(px, py, pw, ph).data, list: Part[] = [];
  pen.drawImage(frame, -px, -py);
  const at = (x: number, y: number) => (Math.min(ph - 1, Math.max(0, y)) * pw + Math.min(pw - 1, Math.max(0, x))) * 4, near = (a: number, b: number) => Math.abs(page[a] - page[b]) + Math.abs(page[a + 1] - page[b + 1]) + Math.abs(page[a + 2] - page[b + 2]) <= 18;
  const wanted: { role: PartRole; label: string; r: Rect }[] = [...(m.result ? [{ role: 'result' as const, label: 'Result', r: m.result }] : []), ...(m.answers.length <= 2 ? m.answers.map((r) => ({ role: 'answer' as const, label: 'Answer', r })) : [])];
  for (const { role, label, r } of wanted) {
    const x0 = Math.floor(r[0] * k) - px, y0 = Math.floor(r[1] * k) - py, x1 = Math.ceil((r[0] + r[2]) * k) - px, y1 = Math.ceil((r[1] + r[3]) * k) - py, gap = Math.round(3 * k), ring: number[] = [];
    if (x0 < gap || y0 < gap || x1 > pw - gap || y1 > ph - gap || list.some((p) => overlap(p.rect, r) > 0)) continue;
    for (let x = x0 - gap; x <= x1 + gap; x += 2) ring.push(at(x, y0 - gap), at(x, y1 + gap));
    for (let y = y0 - gap; y <= y1 + gap; y += 2) ring.push(at(x0 - gap, y), at(x1 + gap, y));
    if (ring.some((o) => !near(o, ring[0]))) continue;
    const seen = visibleBox([x0 - gap, y0 - gap, x1 + gap, y1 + gap], (x, y) => near(at(x, y), ring[0]));
    if (!seen) continue;
    // Without its outermost pixels, which already hold some of the ground's colour.
    const [a, b, e, d] = seen.box.map((v, i) => (i < 2 ? v + 1 : v - 1)), w = e + 1 - a, h = d + 1 - b, s = createCanvas(w, h);
    s.getContext('2d').drawImage(frame, -(a + px), -(b + py));
    pen.fillStyle = `rgb(${page[ring[0]]}, ${page[ring[0] + 1]}, ${page[ring[0] + 2]})`; pen.fillRect(a - 2, b - 2, w + 4, h + 4);
    // Bare type has no corners to round.
    const board = !near(at((a + e) >> 1, b + Math.round(2 * k)), ring[0]);
    list.push({ role, label, asset: await keep(ctx, m, s, label, false, second), rect: [(a + px) / k, (b + py) / k, w / k, h / k], ...(board && seen.radius ? { radius: seen.radius / k } : {}) });
  }
  return list.length ? { ground: await keep(ctx, m, ground, 'page behind the parts', false, second), list, diff: 0 } : null;
}

async function fromLayers(ctx: StudioContext, m: Material): Promise<Parts | null> {
  const c = m.capture, dir = ctx.projectDir, all = await layersOf(ctx, c), page = all.find((l) => l.id.startsWith('page@'));
  if (!page || all.length < 2) return null;
  const dpr = c.viewport.dpr, [px, py, pw, ph] = m.panel, W = Math.round(pw * dpr), H = Math.round(ph * dpr), at = layerTime(page);
  const items = all.filter((l) => l !== page).map((l) => ({ l, r: elementRect(l, c.viewport) })).filter((x) => overlap(x.r, m.panel) > 0.5 * x.r[2] * x.r[3]);
  // A section as large as the panel is not something that lies on it: it is the ground.
  const under = items.filter((x) => overlap(x.r, m.panel) > 0.9 * pw * ph), rest = items.filter((x) => !under.includes(x));
  if (!rest.length) return null;

  // Groups: the result with what is in it, the answer's own column or row, and every other board with the rest of its content.
  const small = (r: Rect) => r[2] * r[3] < 0.12 * pw * ph;
  const inResult = (r: Rect) => !!m.result && within(r, m.result, 0.8), isResult = (r: Rect) => inResult(r) && r[2] * r[3] > 0.7 * m.result![2] * m.result![3];
  const answers = (r: Rect) => small(r) && m.answers.length > 0 && m.answers.length <= 2 && !m.answers.some((a) => within(a, r) && r[2] * r[3] > a[2] * a[3] * 3) && m.answers.some((a) => {
    const column = Math.abs(r[0] + r[2] / 2 - a[0] - a[2] / 2) < a[2] * 0.2 && r[2] < a[2] * 1.4 && r[2] > a[2] * 0.6, row = Math.abs(r[1] + r[3] / 2 - a[1] - a[3] / 2) < a[3] * 0.2 && r[3] < a[3] * 1.4 && r[3] > a[3] * 0.6;
    return column || row;
  });
  const top = Math.min(...rest.map((x) => x.l.depth)), boards = rest.filter((x) => x.l.depth === top && !inResult(x.r) && !answers(x.r)), groups: { role: PartRole; label: string; members: typeof items }[] = boards.map((b) => ({ role: 'board', label: b.l.label, members: [b] }));
  for (const x of rest) {
    if (boards.includes(x)) continue;
    if (isResult(x.r) || (inResult(x.r) && !small(x.r))) { const g = groups.find((q) => q.role === 'result'); if (g) g.members.push(x); else groups.push({ role: 'result', label: x.l.label, members: [x] }); }
    else if (inResult(x.r)) groups.push({ role: 'detail', label: x.l.label, members: [x] });
    else if (answers(x.r)) groups.push({ role: 'answer', label: x.l.label, members: [x] });
    else { const g = groups.find((q) => q.role === 'board' && within(x.r, q.members[0].r)); if (g) g.members.push(x); else groups.push({ role: 'board', label: x.l.label, members: [x] }); }
  }
  // Pieces that only make sense together stay together.
  const details = groups.filter((g) => g.role === 'detail');
  if (details.length > 6) for (const d of details) { groups.splice(groups.indexOf(d), 1); groups.find((g) => g.role === 'result')?.members.push(...d.members); }

  const pictures = new Map<string, Canvas>(await Promise.all([page, ...items.map((x) => x.l)].map(async (l) => [l.id, await open(dir, l.file)] as const)));
  const ground = createCanvas(W, H), again = createCanvas(W, H), pen = again.getContext('2d');
  ground.getContext('2d').drawImage(pictures.get(page.id)!, -Math.round(px * dpr), -Math.round(py * dpr));
  for (const { l } of under) ground.getContext('2d').drawImage(pictures.get(l.id)!, Math.round(l.rect[0] * dpr) - Math.round(px * dpr), Math.round(l.rect[1] * dpr) - Math.round(py * dpr));
  pen.drawImage(ground, 0, 0);
  const cut = groups.map((g) => {
    const u = unionOf(g.members.map((x) => x.l.rect)), x0 = Math.max(Math.round(px * dpr), Math.round(u[0] * dpr)), y0 = Math.max(Math.round(py * dpr), Math.round(u[1] * dpr)), x1 = Math.min(Math.round(px * dpr) + W, Math.round((u[0] + u[2]) * dpr)), y1 = Math.min(Math.round(py * dpr) + H, Math.round((u[1] + u[3]) * dpr));
    if (x1 - x0 < 4 || y1 - y0 < 4) return null;
    const s = createCanvas(x1 - x0, y1 - y0), sc = s.getContext('2d');
    for (const { l } of g.members) sc.drawImage(pictures.get(l.id)!, Math.round(l.rect[0] * dpr) - x0, Math.round(l.rect[1] * dpr) - y0);
    pen.drawImage(s, x0 - Math.round(px * dpr), y0 - Math.round(py * dpr));
    return { g, s, rect: [x0 / dpr, y0 / dpr, (x1 - x0) / dpr, (y1 - y0) / dpr] as Rect };
  }).filter((x) => x !== null);

  const filmed = await open(dir, c.frames[captureFrameAt(c, at)].file), diff = difference(again, filmed, Math.round(px * dpr), Math.round(py * dpr));
  if (diff > LIMIT) return null;
  const list: Part[] = [];
  for (const { g, s, rect } of cut) list.push({ role: g.role, label: g.label, asset: await keep(ctx, m, s, g.label || g.role, true, at), rect });
  return { ground: await keep(ctx, m, ground, 'page behind the parts', false, at), list, diff };
}

function difference(a: Canvas, b: Canvas, x: number, y: number): number {
  const p = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, q = b.getContext('2d').getImageData(x, y, a.width, a.height).data;
  let bad = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) > 28 || Math.abs(p[i + 1] - q[i + 1]) > 28 || Math.abs(p[i + 2] - q[i + 2]) > 28) bad++;
  return bad / (p.length / 4);
}
