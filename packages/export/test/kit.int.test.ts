import { mkdirSync, rmSync } from 'node:fs';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createCanvas } from '@napi-rs/canvas';
import { DEFAULT_RENDER, openProject, type Capture, type Cut } from '@cut/core';
import { importAsset, probe } from '@cut/media';
import { cfr, OUT } from '../../media/test/testmedia.ts';
import { exportKit } from '../src/kit.ts';
import { caption, captured, project, sound, synth, text, video } from './builders.ts';

process.env.CUT_RENDER_WORKERS ??= '2';
const dir = join(OUT, 'kit-test');
beforeAll(() => { rmSync(dir, { recursive: true, force: true }); mkdirSync(join(dir, 'captures/shot'), { recursive: true }); });

async function make() {
  const a = await importAsset(await cfr());
  const c = createCanvas(390, 844), x = c.getContext('2d');
  x.fillStyle = '#fafafa'; x.fillRect(0, 0, 390, 844); x.fillStyle = '#123'; x.font = '40px sans-serif'; x.fillText('Weekends', 40, 200);
  await writeFile(join(dir, 'captures/shot/0.png'), await c.encode('png'));
  const p = project({ width: 540, height: 960, duration: 90, assets: [a], visual: [[video(a.id, 0, 45, 540, 960, { evidenceId: 'ev1' }), captured('shot', 45, 45, 540, 960)], [text('Can we even go?', 0, 45, 540, 960)]], captions: [caption('First line', 5, 30), caption('Second line', 50, 30)], audio: [[sound(a.id, 0, 90)], [synth('bed', 0, 90, { bus: 'music' })]] });
  p.captures.shot = { id: 'shot', name: 'Calendar', url: 'http://localhost:1/?_share=SECRET', finalUrl: 'http://localhost:1/?_share=SECRET', pageTitle: 'Trip', capturedAt: '2026-01-02T10:00:00Z', viewport: { width: 390, height: 844, dpr: 1, mobile: true }, script: [], frames: [{ t: 0, file: 'captures/shot/0.png', hash: 'x' }], durationSec: 1.5, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: 'ok', issues: [] } satisfies Capture;
  p.evidence.ev1 = { id: 'ev1', studio: 'footage', kind: 'visual', roles: [], claim: 'The bars change every frame', basis: 'observed', source: { assetId: a.id, t0: 0, t1: 1 }, strength: 1, context: [], data: {} };
  p.cuts = [{ id: 'cut1', ideaId: 'i', destination: 'tiktok', sequenceId: 'main', name: 'Can we even go?', look: 'x', direction: { opening: '', shots: '', sound: '', text: '', ending: '', voice: 'captions' }, post: { caption: 'Six friends.', title: '', searchPhrases: [], hashtags: [] }, covers: [{ frame: 60, label: 'Result' }], testPlan: ['Post once.'], warnings: [], approved: false, createdAt: '2026-01-01' } satisfies Cut];
  return p;
}

describe('exportKit', () => {
  it('delivers every file it lists, in one folder that appears only when finished', async () => {
    const p = await make(), original = p.assets[Object.keys(p.assets)[0]].file.path, before = createHash('sha256').update(await readFile(original)).digest('hex');
    const r = await exportKit({ project: p, projectDir: dir, sequenceId: 'main', settings: { ...DEFAULT_RENDER, quality: 'draft', stems: true } });
    expect(r.file).toBe('exports/can-we-even-go/can-we-even-go.mp4');
    expect(await readdir(join(dir, 'exports'))).toEqual(['can-we-even-go']);
    const kinds = r.sidecars.map((s) => s.kind);
    for (const k of ['srt', 'vtt', 'cover', 'first-frame', 'clean-mix', 'stems', 'post', 'sources', 'plan', 'cue-sheet', 'project']) expect(kinds).toContain(k);
    for (const s of r.sidecars) expect((await stat(join(dir, s.file))).size, s.file).toBeGreaterThan(0);
    // Nothing in the folder is unlisted.
    const listed = new Set([r.file, ...r.sidecars.map((s) => s.file)]);
    for (const f of await readdir(join(dir, 'exports/can-we-even-go'), { recursive: true, withFileTypes: true })) if (f.isFile()) expect(listed.has(join(f.parentPath, f.name).slice(dir.length + 1)), f.name).toBe(true);
    expect(r.qa.filter((c) => c.status === 'fail')).toEqual([]);
    expect(r.loudness!.lufs).toBeGreaterThan(-20);
    expect(await readFile(join(dir, 'exports/can-we-even-go/can-we-even-go.en.srt'), 'utf8')).toContain('00:00:00,167 --> 00:00:01,167\nFirst line');
    const clean = await probe(join(dir, 'exports/can-we-even-go/can-we-even-go-no-music.mp4'));
    expect(clean.video!.durationSec).toBeCloseTo(3, 2);
    expect(createHash('sha256').update(await readFile(original)).digest('hex')).toBe(before);

    const zip = unzipSync(await readFile(join(dir, 'exports/can-we-even-go/can-we-even-go.cut')));
    expect(Object.keys(zip).sort()).toEqual(['captures/shot/0.png', 'project.cut']);
    const packed = openProject(JSON.parse(strFromU8(zip['project.cut'])));
    expect(packed.sequences.main.duration).toBe(90);
    // The address the page was opened with can be a key; the project keeps it, the export does not.
    expect(packed.captures.shot).toMatchObject({ url: 'http://localhost:1/', issues: [expect.stringContaining('left out of this copy')] });
    expect(p.captures.shot).toMatchObject({ url: 'http://localhost:1/?_share=SECRET', issues: [] });
    for (const f of await readdir(join(dir, 'exports/can-we-even-go'))) if (/\.(md|txt|csv|srt|vtt)$/.test(f)) expect(await readFile(join(dir, 'exports/can-we-even-go', f), 'utf8'), f).not.toContain('SECRET');

    const again = await exportKit({ project: p, projectDir: dir, sequenceId: 'main', settings: { ...DEFAULT_RENDER, quality: 'draft' } });
    expect(again.file).toBe('exports/can-we-even-go-2/can-we-even-go.mp4');
  });
  it('leaves no folder behind when cancelled', async () => {
    const p = await make(), c = new AbortController(), n = (await readdir(join(dir, 'exports'))).length;
    p.sequences.main.background = '#445566';
    await mkdir(join(dir, 'exports'), { recursive: true });
    await expect(exportKit({ project: p, projectDir: dir, sequenceId: 'main', settings: { ...DEFAULT_RENDER, quality: 'standard' }, signal: c.signal, onProgress: (x) => { if (x.frame > 10) c.abort(); } })).rejects.toThrow(/Cancelled/);
    expect(await readdir(join(dir, 'exports'))).toHaveLength(n);
  });
});
