/**
 * Makes everything in this folder again, the way a person would: through CUT's own server, from an address and from dropped files.
 *
 *   node examples/make.ts                      all of it
 *   node examples/make.ts website footage      only these (website, footage, together, more)
 *
 * The films in launch/ have a script of their own. Sources are test material: invented products, drawn people, computer voices.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ExportRecord, Job, Platform, Project } from '@cut/core';
import { serve } from '../fixtures/serve.mjs';
import { recording, startApp, type AppUnderTest } from '../tests/app.ts';

const HERE = fileURLToPath(new URL('./', import.meta.url)), ALL = ['website', 'footage', 'together', 'more'] as const;
type Part = (typeof ALL)[number];
const asked = process.argv.slice(2).filter((x): x is Part => (ALL as readonly string[]).includes(x)), parts: readonly Part[] = asked.length ? asked : ALL;
const say = (s: string) => console.log(`${new Date().toTimeString().slice(0, 8)}  ${s}`);

interface Made { file: string; title: string; from: string; seconds: number; bytes: number; lufs?: number; checks: string }
const made: Record<string, Made[]> = {};

const drop = async (app: AppUnderTest, id: string, files: string[]) => {
  const form = new FormData();
  for (const f of files) form.append('files', new Blob([new Uint8Array(await readFile(f))]), basename(f));
  const r = await fetch(`${app.base}/api/projects/${id}/media`, { method: 'POST', body: form });
  if (!r.ok) throw new Error(await r.text());
  await app.finish(await r.json() as Job);
};
const checksOf = (e: ExportRecord) => { const bad = e.qa.filter((q) => q.status !== 'pass'); if (bad.some((q) => q.status === 'fail')) throw new Error(`${e.file}: ${bad.map((q) => q.detail).join(' ')}`); return bad.length ? `${e.qa.length - bad.length} of ${e.qa.length} passed, note: ${bad.map((q) => q.detail).join(' ')}` : `${e.qa.length} of ${e.qa.length} passed`; };

/** Copies one finished cut and what belongs to it under a short, steady name. */
async function keep(dir: string, p: Project, e: ExportRecord, folder: string, name: string, from: string, extras = true): Promise<void> {
  const to = join(HERE, folder), cut = p.cuts.find((c) => c.id === e.cutId);
  await mkdir(to, { recursive: true });
  await copyFile(join(dir, e.file), join(to, `${name}.mp4`));
  const endings: Record<string, string> = { srt: '.en.srt', vtt: '.en.vtt', post: '-post.txt', sources: '-sources.md', plan: '-test-plan.md', 'cue-sheet': '-cues.csv' };
  let covers = 0;
  if (extras) for (const s of e.sidecars) {
    const ending = s.kind === 'cover' ? `-cover-${++covers}.png` : endings[s.kind];
    if (ending) await copyFile(join(dir, s.file), join(to, `${name}${ending}`));
    // One editable project for each source is enough to try them. Website shots make them large.
    if (s.kind === 'project' && name === 'tiktok') await copyFile(join(dir, s.file), join(to, `${name}.cut`));
  }
  (made[folder.split('/')[0]] ??= []).push({ file: `${folder}/${name}.mp4`, title: cut?.name.replace(/ \([^)]*\)$/, '') ?? e.name, from, seconds: e.durationSec, bytes: e.bytes, lufs: e.loudness?.lufs, checks: checksOf(e) });
}
const NAME: Record<string, string> = { tiktok: 'tiktok', reels: 'reel', shorts: 'short' };

async function social(app: AppUnderTest, id: string, folder: string, from: string, platforms: Platform[] = ['tiktok', 'reels', 'shorts']): Promise<ExportRecord[]> {
  const list = await app.make(id, { platforms, count: platforms.length, quality: 'standard' }), p = await app.project(id);
  if (list.length < platforms.length) throw new Error(`${folder}: ${list.length} of ${platforms.length} cuts came out.`);
  for (const e of list) await keep(app.dir(id), p, e, folder, NAME[e.destination ?? ''] ?? 'cut', from);
  return list;
}
/** The other ways in for one cut. Everything after the opening is the same in all of them. */
async function openings(app: AppUnderTest, id: string, e: ExportRecord, folder: string): Promise<void> {
  const p = await app.project(id), cut = p.cuts.find((c) => c.id === e.cutId)!, o = p.sequences[cut.sequenceId].openings!;
  await app.finish(await app.call<Job>('POST', `projects/${id}/cuts/${cut.id}/openings/render`, { quality: 'draft' }));
  const files = (await app.exports(id)).filter((x) => x.cutId === cut.id && x.id !== e.id), lines = [`# Openings of “${cut.name}”`, '', `The first ${(o.handoff / 30).toFixed(1)} seconds differ. Everything after that is the same, so a difference in the numbers comes from the opening.`, ''];
  for (const [i, v] of o.variants.entries()) {
    const f = files.find((x) => x.name.includes(v.label) || x.sequenceId === v.sequenceId) ?? files[i], letter = 'ABCDEF'[i];
    if (!f) continue;
    await keep(app.dir(id), p, f, `${folder}/openings`, `${NAME[e.destination ?? '']}-${letter}`, '', false);
    made[folder].at(-1)!.title = `Opening ${letter}: ${v.label}`;
    lines.push(`- **${letter}. ${v.label}**${v.id === o.active ? ' (used in the cut)' : ''}. ${v.hypothesis}`);
  }
  await writeFile(join(HERE, folder, 'openings', 'README.md'), `${lines.join('\n')}\n`);
}

const site = async (name: string, use: (url: string) => Promise<void>) => { const s = await serve(name); try { await use(s.url); } finally { await s.close(); } };
const jobs: Record<Part, (app: AppUnderTest) => Promise<void>> = {
  website: (app) => site('commonday', async (url) => {
    const id = await app.create('Commonday');
    await app.site(id, url);
    const list = await social(app, id, 'website', 'One address: a page where friends compare free weekends');
    await openings(app, id, list.find((e) => e.destination === 'tiktok')!, 'website');
  }),
  async footage(app) {
    const files = await recording('repair'), id = await app.create('Speaker repair'), to = join(HERE, 'recordings/repair');
    await mkdir(to, { recursive: true });
    for (const f of files) await copyFile(f, join(to, basename(f)));
    await drop(app, id, files);
    const list = await social(app, id, 'footage', 'Two dropped files: a person repairs a humming speaker');
    await openings(app, id, list.find((e) => e.destination === 'tiktok')!, 'footage');
  },
  together: (app) => site('commonday', async (url) => {
    const files = await recording('founder'), id = await app.create('Commonday with its maker');
    await Promise.all([app.site(id, url), drop(app, id, files)]);
    await social(app, id, 'together', 'The same address and a recording of the person who made it');
  }),
  async more(app) {
    await site('nightlibrary', async (url) => {
      const id = await app.create('Night Library');
      await app.site(id, url);
      const [e] = await app.make(id, { platforms: ['reels'], count: 1, quality: 'standard' });
      await keep(app.dir(id), await app.project(id), e, 'more', 'page-without-controls', 'A page that has nothing to press');
    });
    const files = await recording('marbles'), id = await app.create('Marble run'), to = join(HERE, 'recordings/marbles');
    await mkdir(to, { recursive: true });
    for (const f of files) await copyFile(f, join(to, basename(f)));
    await drop(app, id, files);
    const [e] = await app.make(id, { platforms: ['tiktok'], count: 1, quality: 'standard' });
    await keep(app.dir(id), await app.project(id), e, 'more', 'folder-without-speech', 'Five clips in which nobody speaks');
  },
};

process.env.CUT_WRITER ??= 'none';
const app = await startApp('examples');
try {
  for (const part of parts) {
    say(`Making ${part}`);
    await rm(join(HERE, part), { recursive: true, force: true });
    await jobs[part](app);
    const rows = made[part].map((m) => `| [${m.file.split('/').slice(1).join('/')}](${m.file.split('/').slice(1).join('/')}) | ${m.title} | ${m.seconds.toFixed(1)} s | ${(m.bytes / 1e6).toFixed(1)} MB | ${m.lufs?.toFixed(1) ?? ''} | ${m.checks} |`);
    await writeFile(join(HERE, part, 'README.md'), `# ${{ website: 'From one website address', footage: 'From dropped recordings', together: 'From both in one project', more: 'Harder sources' }[part]}\n\n${[...new Set(made[part].map((m) => m.from).filter(Boolean))].join('. ')}. Made by \`node examples/make.ts ${part}\` through CUT's own server, without any choices by a person. All of it is test material.\n\n| File | Story | Length | Size | LUFS | CUT's own checks |\n|---|---|---|---|---|---|\n${rows.join('\n')}\n\nBeside each cut: subtitles, covers, post text with search phrases, source log, test plan and cue sheet. A \`.cut\` file opens from CUT's home screen with “Open a .cut file”.\n`);
    say(`${part}: ${(await readdir(join(HERE, part))).length} files`);
  }
} finally { await app.close(); }
