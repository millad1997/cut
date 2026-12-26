/** Uses the network. GDELT is the source proven here; the rest is covered by local servers in providers.test.ts. */
import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ResearchSnapshot } from '@cut/core';
import { describe, expect, it } from 'vitest';
import { confirmScreenshot, importResearch } from '../src/index.ts';
import { footageProject } from './projects.ts';

const root = resolve(import.meta.dirname, '../../..'), dir = join(root, '.cut-test/research');
const live = (which: string): Promise<ResearchSnapshot> => new Promise((ok, no) => {
  // Its own process, because Node reads NODE_USE_ENV_PROXY only when it starts.
  const c = spawn(process.execPath, [join(import.meta.dirname, 'live-run.ts'), which, 'gdelt'], { env: { ...process.env, NODE_USE_ENV_PROXY: '1', NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; c.stderr.on('data', (d) => { err += d; }); c.stdout.resume();
  c.on('close', (code) => (code ? no(new Error(err)) : readFile(join(dir, which, 'research.json'), 'utf8').then((s) => ok(ResearchSnapshot.parse(JSON.parse(s))), no)));
});

describe('live research', () => {
  it.each(['website', 'footage'])('reads this week’s news coverage for the %s project', async (which) => {
    await rm(join(dir, which), { recursive: true, force: true });
    const s = await live(which), g = s.sources.find((x) => x.id === 'gdelt')!;
    expect(g.status, g.note).toBe('ok'); expect(s.mode).toBe('mixed');
    const t = s.trends.filter((x) => x.windows.length); expect(t.length).toBeGreaterThan(0);
    for (const x of t) { const [a, b] = x.windows; expect(Date.parse(a.to) - Date.parse(a.from)).toBe(Date.parse(b.to) - Date.parse(b.from)); expect(Date.now() - Date.parse(a.to)).toBeLessThan(2 * 86_400_000); expect(a.sample).toBeGreaterThan(5000); }
    expect(s.trends.some((x) => x.decision === 'rejected')).toBe(true); expect(s.observations.filter((o) => o.sourceId === 'gdelt').every((o) => o.url && o.publishedAt && o.retrievedAt)).toBe(true);
  });
});

describe('screenshots', () => {
  it('reads figures from a picture on this computer and waits for confirmation', async () => {
    const { createCanvas } = await import('@napi-rs/canvas'), c = createCanvas(900, 420), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, 900, 420); x.fillStyle = '#111'; x.font = '44px sans-serif'; ['Reel insights', 'Views 12,345', 'Shares 678', 'Saves 91'].forEach((l, i) => x.fillText(l, 60, 90 + i * 85));
    const s = await importResearch(null, { kind: 'screenshot', image: c.toBuffer('image/png'), platform: 'reels' }, { project: footageProject() }), o = s.observations[0];
    expect(o.attributes.premise).toMatch(/12,345/); expect(o.metrics).toEqual([]); expect(o.limitations[0]).toMatch(/not confirmed/); expect(s.trends).toEqual([]); expect(s.mode).toBe('evergreen');
    const done = confirmScreenshot(s, o.id, o.attributes.premise!, { project: footageProject() }); expect(done.mode).toBe('manual'); expect(done.observations[0].metrics).toContainEqual({ name: 'Views', value: 12345, unit: '' });
  });
});
