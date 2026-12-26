/**
 * The page's own components as separate pictures: the ground they lie on, the boards, the answer and the result. They are
 * the layers the website studio verified against the real screenshot, grouped so that few surfaces move, and compared once
 * more with the filmed frame before anything is lifted. Without layers a film simply does not take the page apart.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas';
import { hashJson, hashString, type Asset, type Capture, type DomLayer, type Rect, type StudioContext } from '@cut/core';
import { captureFrameAt } from '@cut/renderer';
import { extractLayers, layerTime, readShot, SiteSession } from '@cut/website';
import { elementRect, unionOf, type Material } from './material.ts';

export type PartRole = 'board' | 'answer' | 'result' | 'detail';
export interface Part { role: PartRole; label: string; asset: Asset; /** CSS px of the page. */ rect: Rect }
export interface Parts { ground: Asset; list: Part[]; /** Share of pixels that differ from the filmed frame when everything lies flat. */ diff: number }

const MAX = 90, LIMIT = 0.004;
const overlap = (a: Rect, b: Rect): number => { const w = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]), h = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? w * h : 0; };
const within = (a: Rect, b: Rect, share = 0.7): boolean => overlap(a, b) >= share * a[2] * a[3];

/** Stored layers, or a fresh and finer set when the site still answers. A set that stopped at its limit may lack pieces. */
async function layersOf(ctx: StudioContext, c: Capture): Promise<DomLayer[]> {
  const file = join(ctx.projectDir, 'captures', c.id, `film-layers-${hashString(c.frames.at(-1)!.hash).slice(0, 8)}.json`), stored = c.layers.filter((l) => l.verified.ok);
  if (existsSync(file)) try { return JSON.parse(await readFile(file, 'utf8')) as DomLayer[]; } catch { /* Made again below. */ }
  if (stored.length > 1 && c.layers.length < 17) return stored;
  const shot = await readShot(ctx.projectDir, c.id);
  if (!shot) return stored;
  let session: SiteSession | null = null;
  try {
    session = await SiteSession.open({ url: new URL(shot.plan.url), clockTime: shot.plan.clockTime, signal: ctx.signal });
    const fresh = (await extractLayers(session, { capture: c, plan: shot.plan, projectDir: ctx.projectDir, max: MAX })).filter((l) => l.verified.ok);
    if (fresh.length > stored.length) { await writeFile(file, JSON.stringify(fresh)); return fresh; }
  } catch (e) { if (ctx.signal.aborted) throw e; /* The site is not running any more; what was stored is still good. */ }
  finally { await session?.close().catch(() => {}); }
  return stored;
}

async function open(dir: string, file: string): Promise<Canvas> {
  const i = await loadImage(await readFile(join(dir, file))), c = createCanvas(i.width, i.height);
  c.getContext('2d').drawImage(i, 0, 0);
  return c;
}

export async function takeApart(ctx: StudioContext, m: Material): Promise<Parts | null> {
  const c = m.capture, dir = ctx.projectDir, all = await layersOf(ctx, c), page = all.find((l) => l.id.startsWith('page@'));
  if (!page || all.length < 2) return null;
  const dpr = c.viewport.dpr, [px, py, pw, ph] = m.panel, W = Math.round(pw * dpr), H = Math.round(ph * dpr), at = layerTime(page);
  const items = all.filter((l) => l !== page).map((l) => ({ l, r: elementRect(l, c.viewport) })).filter((x) => overlap(x.r, m.panel) > 0.5 * x.r[2] * x.r[3]);
  if (!items.length) return null;

  // Groups: the result with what is in it, the answer's own column or row, and every other board with the rest of its content.
  const small = (r: Rect) => r[2] * r[3] < 0.12 * pw * ph;
  const inResult = (r: Rect) => !!m.result && within(r, m.result, 0.8), isResult = (r: Rect) => inResult(r) && r[2] * r[3] > 0.7 * m.result![2] * m.result![3];
  const answers = (r: Rect) => small(r) && m.answers.length > 0 && m.answers.length <= 2 && !m.answers.some((a) => within(a, r) && r[2] * r[3] > a[2] * a[3] * 3) && m.answers.some((a) => {
    const column = Math.abs(r[0] + r[2] / 2 - a[0] - a[2] / 2) < a[2] * 0.2 && r[2] < a[2] * 1.4 && r[2] > a[2] * 0.6, row = Math.abs(r[1] + r[3] / 2 - a[1] - a[3] / 2) < a[3] * 0.2 && r[3] < a[3] * 1.4 && r[3] > a[3] * 0.6;
    return column || row;
  });
  const boards = items.filter((x) => x.l.depth === 1 && !inResult(x.r) && !answers(x.r)), groups: { role: PartRole; label: string; members: typeof items }[] = boards.map((b) => ({ role: 'board', label: b.l.label, members: [b] }));
  for (const x of items) {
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
  const folder = 'media/film';
  await mkdir(join(dir, folder), { recursive: true });
  const save = async (s: Canvas, name: string, alpha: boolean): Promise<Asset> => {
    const png = await s.encode('png'), hash = hashJson([c.id, name, png.length, hashString(png.toString('latin1'))]).slice(0, 16), path = `${folder}/${hash}.png`;
    if (!existsSync(join(dir, path))) await writeFile(join(dir, path), png);
    return {
      id: `ast_part${hash}`, kind: 'image', name: `${c.name}: ${name}`.slice(0, 80), origin: 'capture', file: { path, scope: 'project', size: png.length, hash }, image: { width: s.width, height: s.height, alpha }, derived: {}, offline: false,
      rights: { provenance: `Part of the website shot “${c.name}”, filmed from ${c.finalUrl}`, allowed: {} }, tags: ['film-part'], testAsset: false, meta: { captureId: c.id, second: at },
    };
  };
  const list: Part[] = [];
  for (const { g, s, rect } of cut) list.push({ role: g.role, label: g.label, asset: await save(s, g.label || g.role, true), rect });
  return { ground: await save(ground, 'page behind the parts', false), list, diff };
}

function difference(a: Canvas, b: Canvas, x: number, y: number): number {
  const p = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, q = b.getContext('2d').getImageData(x, y, a.width, a.height).data;
  let bad = 0;
  for (let i = 0; i < p.length; i += 4) if (Math.abs(p[i] - q[i]) > 28 || Math.abs(p[i + 1] - q[i + 1]) > 28 || Math.abs(p[i + 2] - q[i + 2]) > 28) bad++;
  return bad / (p.length / 4);
}
