/**
 * Directs a folder of clips from the command line and shows the result, for judging an edit without the app.
 *
 *   node packages/footage/test/look.ts <folder>                         what CUT would make from it
 *   node packages/footage/test/look.ts <folder> <idea> <destination>    a contact sheet of that cut and of its other openings
 *   … --options '{"targetSec":[45,90]}'   --every 0.5   --width 200     directing options, seconds between pictures, their width
 *   … --render standard --opening 2                                     a finished file with everything the export kit adds
 *
 * <folder> is a path, or the name of a folder in .cut-test/footage. <idea> is a number from the list or a kind such as "anecdote".
 * Everything lands in .cut-test/footage-studio/<folder name>/.
 */
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { DEFAULT_RENDER, openProject, type Destination, type Project, type StudioContext } from '@cut/core';
import { exportKit, StillRenderer } from '@cut/export';
import { analyzeFootage, studio } from '../src/index.ts';
import { FOOTAGE, OUT, openBench } from './bench.ts';

const { values: o, positionals: [folder, which, destination = 'tiktok'] } = parseArgs({ allowPositionals: true, options: { options: { type: 'string' }, every: { type: 'string', default: '1' }, width: { type: 'string', default: '180' }, render: { type: 'string' }, opening: { type: 'string', default: '1' } } });
if (!folder) { console.log('Give a folder of clips.'); process.exit(1); }
const path = /[/\\.]/.test(folder) ? resolve(folder) : join(FOOTAGE, folder), b = await openBench(basename(path), path), signal = new AbortController().signal, p: Project = b.project;
const r = await analyzeFootage({ assets: Object.values(p.assets), project: p, projectDir: b.dir, signal, onProgress: () => {} });
for (const t of r.transcripts) { p.transcripts[t.id] = t; p.assets[t.assetId].transcriptId = t.id; }
p.evidence = Object.fromEntries(r.evidence.map((e) => [e.id, e]));
b.save(p);
const ctx: StudioContext = { project: p, projectDir: b.dir, writer: null, narrator: null, research: null, signal, onProgress: (x) => { if (x.stage === 'ideas' && (x.progress ?? 0) > 0.9) console.log(x.label); } };
const ideas = await studio.propose(ctx);
if (!which) {
  ideas.forEach((i, n) => console.log(`${n} ${i.status === 'rejected' ? 'left out' : i.archetype} | ${i.title}${i.rejectedReason ? ` | ${i.rejectedReason}` : ` | ${i.hook} | ${i.payoff}`}`));
  for (const x of studio.pick(ctx, ideas)) console.log(`${x.destination}: ${ideas.find((i) => i.id === x.ideaId)!.title}. ${x.why}`);
  process.exit(0);
}
const idea = ideas.find((i) => i.archetype === which && i.status !== 'rejected') ?? ideas[Number(which)];
if (!idea) { console.log('There is no such idea in this folder.'); process.exit(1); }
const plan = await studio.direct(ctx, idea, { destination: destination as Destination, ...(o.options && JSON.parse(o.options)) }), main = plan.sequences[0], fps = main.fps.num / main.fps.den;
const q = openProject(JSON.parse(JSON.stringify({ ...p, evidence: { ...p.evidence, ...Object.fromEntries((plan.evidence ?? []).map((e) => [e.id, e])) }, sequences: Object.fromEntries(plan.sequences.map((s) => [s.id, s])), cuts: [plan.cut] })));
const name = `${idea.archetype}-${destination}`, sheets = join(b.dir, 'sheets');
mkdirSync(sheets, { recursive: true });
writeFileSync(join(sheets, `${name}.cut`), JSON.stringify(q));
console.log(`${plan.cut.name}: ${(main.duration / fps).toFixed(1)} s, ${plan.cut.look}, openings ${main.openings?.variants.map((v) => v.label).join(' / ')}`);
for (const w of plan.cut.warnings) console.log(`  ${w}`);

if (o.render) {
  const n = Number(o.opening) - 1, v = main.openings?.variants[n], seq = q.sequences[main.id];
  if (n && v) { seq.openings!.active = v.id; for (const t of seq.tracks) for (const c of t.clips) if (c.id === seq.openings!.clipId && c.kind === 'sequence') c.sequenceId = v.sequenceId; }
  const e = await exportKit({ project: q, projectDir: b.dir, sequenceId: main.id, cutId: plan.cut.id, settings: { ...DEFAULT_RENDER, quality: o.render as typeof DEFAULT_RENDER.quality } }), out = join(OUT, 'final', `${basename(path)}-${name}${n ? `-opening${n + 1}` : ''}.mp4`);
  mkdirSync(join(OUT, 'final'), { recursive: true });
  copyFileSync(join(b.dir, e.file), out);
  console.log(`${out}: ${e.width} × ${e.height}, ${e.qa.filter((x) => x.status !== 'pass').map((x) => `${x.label}: ${x.detail}`).join(' ') || `all ${e.qa.length} checks passed`}`);
} else for (const [k, seq] of plan.sequences.entries()) {
  const step = Number(o.every) * fps, w = Number(o.width), h = Math.round((w * seq.height) / seq.width), n = Math.ceil(seq.duration / step), cols = Math.min(n, Math.max(1, Math.floor(1900 / (w + 4)))), c = createCanvas(cols * (w + 4), Math.ceil(n / cols) * (h + 18)), x = c.getContext('2d'), still = new StillRenderer({ project: q, projectDir: b.dir, sequenceId: seq.id, width: w, fast: true });
  x.fillStyle = '#888'; x.fillRect(0, 0, c.width, c.height); x.font = '12px sans-serif'; x.fillStyle = '#fff';
  for (let i = 0; i < n; i++) { const f = Math.min(seq.duration - 1, Math.round(i * step)), X = (i % cols) * (w + 4), Y = Math.floor(i / cols) * (h + 18); x.drawImage(await loadImage(await still.draw(f, 'jpeg')), X, Y); x.fillText(`${(f / fps).toFixed(2)} s`, X + 4, Y + h + 13); }
  await still.close();
  const file = join(sheets, `${name}${k ? `-opening${k}` : ''}.png`);
  writeFileSync(file, c.toBuffer('image/png')); console.log(file);
}
process.exit(0);
