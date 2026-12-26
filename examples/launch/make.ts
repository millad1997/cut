/**
 * CUT launches CUT.
 *
 *   node examples/launch/make.ts            everything, from an empty home to the finished films
 *   node examples/launch/make.ts --films    only the films, from the last shoot
 *
 * Starts the real server and studio on a clean home, films somebody using them, cuts a vertical and a horizontal film from that and
 * from the files CUT exported on the way, makes the live version, and checks what came out. See README.md.
 */
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { checkCut } from '@cut/director';
import type { Cut as CutRecord, ExportRecord, Project } from '@cut/core';
import { serve } from '../../fixtures/serve.mjs';
import { check, readable, type Finding } from './check.ts';
import { horizontal } from './film.ts';
import { drive, makeLive } from './live.ts';
import { gather, remember, store } from './material.ts';
import { buildApps, Cut, makeFootage, say, WORK } from './server.ts';
import { readRushes, RUSHES, shoot } from './shoot.ts';
import { vertical } from './vertical.ts';

const FINAL = join(WORK, 'final'), SITE_PORT = Number(process.env.CUT_LAUNCH_SITE_PORT ?? 3000), films = process.argv.includes('--films');

/** Exports one film with the export kit, in the server's own queue, and copies what belongs to it into `final/`. */
async function finish(cut: Cut, project: Project, dir: string, c: CutRecord, name: string, captions: 'burned' | 'none'): Promise<ExportRecord> {
  say(`Rendering ${name}`);
  const known = new Set((await cut.exports(project.id)).map((e) => e.id));
  await cut.done(project.id, (await cut.render(project.id, c.sequenceId, { quality: 'high', captions }, c.id)).id, 240);
  const r = (await cut.exports(project.id)).find((e) => !known.has(e.id))!;
  await copyFile(join(dir, r.file), join(FINAL, `${name}.mp4`));
  for (const s of r.sidecars) { const ext = /(\.en\.(?:srt|vtt)|-post\.txt|-sources\.md|-cues\.csv|-test-plan\.md|-cover-\d+\.png|-first-frame\.png|-no-music\.(?:mp4|wav)|\.cut)$/.exec(s.file)?.[1]; if (ext) await copyFile(join(dir, s.file), join(FINAL, `${name}${ext}`)); }
  return r;
}

async function main(): Promise<void> {
  await mkdir(FINAL, { recursive: true });
  const site = await serve('commonday', { port: SITE_PORT });
  let cut: Cut | null = null;
  try {
    if (!films) {
      say('Building the studio and the player');
      await buildApps();
      say('Making the test recording');
      await makeFootage();
      await rm(RUSHES, { recursive: true, force: true }); await rm(join(WORK, 'home'), { recursive: true, force: true });
    }
    cut = films ? await Cut.use() : await Cut.start();
    const rushes = films ? await readRushes() : await shoot(cut, { siteUrl: site.url });
    if (!rushes) throw new Error('There is no shoot to cut from yet. Run without --films first.');
    const stuff = await gather(cut, rushes), a = vertical(stuff), b = horizontal(stuff);
    await remember(stuff);
    const project = await store(cut, stuff, [a, b]);
    for (const x of [a, b]) for (const note of checkCut(project, x.cut)) say(`${x.cut.name}: ${note}`);

    const short = await finish(cut, project, stuff.dir, a.cut, 'cut-launch-vertical', 'burned');
    // Every spoken line of the film is already in the pictures of the finished videos. As a file of its own it also serves the live player.
    const film = await finish(cut, project, stuff.dir, b.cut, 'cut-launch-film', 'none');
    const dry = (x: ExportRecord) => join(stuff.dir, x.sidecars.find((q) => /-no-music\.mp4$/.test(q.file))!.file);
    const findings: Finding[] = [
      ...await check({ id: 'vertical', file: join(stuff.dir, short.file), dry: dry(short), project, projectDir: stuff.dir, sequence: project.sequences[a.cut.sequenceId], expect: { width: 1080, height: 1920, from: 20, to: 30 }, words: [/let me start again/i, /six friends, eight weekends/i, /who.s booking it/i, /on cables/i, /one loose screw/i] }),
      ...await check({ id: 'film', file: join(stuff.dir, film.file), dry: dry(film), project, projectDir: stuff.dir, sequence: project.sequences[b.cut.sequenceId], expect: { width: 1920, height: 1080, from: 40, to: 60 }, words: [/let me start again/i, /so clean/i, /on cables/i, /one loose screw/i] }),
    ];
    const live = await makeLive(cut, project.id, b.cut.sequenceId, undefined, b.handover, site.url), handed = b.handover / 30, length = project.sequences[b.cut.sequenceId].duration / 30, same = (x: string, y: string) => x.replace(/[\s·]/g, '') === y.replace(/[\s·]/g, '');
    const now = (await cut.project(project.id)).project, chose = await drive(cut, live, now, b.cut.sequenceId, 'choose'), looked = await drive(cut, live, now, b.cut.sequenceId, 'continue');
    findings.push(
      { what: 'live: the page takes over where the film has it', ok: live.match.verdict === 'matched', found: `${live.match.verdict}, ${live.match.note || `${Math.round((live.match.swap ?? 0) * 1000) / 10}% of the picture changes`}` },
      { what: 'live: the page really answers', ok: /2 weekends/.test(chose.before) && /1 weekend works/.test(chose.after), found: `“${chose.before}” before, “${chose.after}” after` },
      { what: 'live: whoever chose Sam does not see it undone', ok: chose.resumedAt > handed && same(chose.after, chose.shows), found: `handed over at ${handed.toFixed(2)} s, back at ${chose.resumedAt.toFixed(2)} s, where the film shows “${chose.shows}”` },
      { what: 'live: whoever did not sees the film choose him', ok: Math.abs(looked.resumedAt - handed) < 0.2 && same(looked.before, looked.shows), found: `left with “${looked.after}”, back at ${looked.resumedAt.toFixed(2)} s, where the film shows “${looked.shows}”` },
      { what: 'live: the film plays to its end', ok: (chose.ended ?? 0) > length - 0.5, found: `ended at ${chose.ended?.toFixed(2)} s of ${length.toFixed(2)} s. ${chose.phases.map((p) => p.phase).join(', ')}` },
      { what: 'live: nothing broke in the player', ok: !chose.problems.length && !looked.problems.length, found: [...chose.problems, ...looked.problems].join(' ') || 'no errors' },
    );
    await writeFile(join(FINAL, 'checks.txt'), `${readable(findings)}\n`);
    console.log(`\n${readable(findings)}\n`);
    say(`Finished files are in ${FINAL}`);
    if (findings.some((x) => !x.ok)) process.exitCode = 1;
  } finally { await cut?.stop(); await site.close(); }
}
await main();
