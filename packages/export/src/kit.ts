import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { flattenAudio, flattenCaptions, framesToSec, getSequence, newId, ResearchSnapshot, sequenceCues, toSRT, toVTT, type Cue, type Cut, type ExportRecord, type Project, type RenderSettings } from '@cut/core';
import { inProject } from '@cut/media';
import { inspectExport } from './inspect.ts';
import { writeCutPackage } from './package.ts';
import { cueSheet, postCopyText, sourceLog, testPlanText } from './papers.ts';
import { hasSound } from './plan.ts';
import { renderSequence, type RenderProgress } from './render.ts';
import { mixToFile } from './sound.ts';
import { StillRenderer } from './still.ts';

export interface ExportKitOptions {
  project: Project; projectDir: string; sequenceId: string; cutId?: string; settings: RenderSettings;
  signal?: AbortSignal; onProgress?(p: RenderProgress): void;
}

const EXT: Record<RenderSettings['container'], string> = { mp4: '.mp4', webm: '.webm', mov: '.mov', gif: '.gif', png: '' };
export const slug = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 60).replace(/-+$/, '') || 'cut';

/**
 * Renders a cut and everything that goes with it into its own folder under `exports/`.
 * The folder appears only when all of it is finished, so a cancelled or failed export leaves nothing half-made behind
 * (finished frames stay in the cache, so trying again is quick).
 */
export async function exportKit(o: ExportKitOptions): Promise<ExportRecord> {
  const { project: p, projectDir, settings: s, signal } = o, seq = getSequence(p, o.sequenceId);
  const cut = o.cutId ? p.cuts.find((c) => c.id === o.cutId) : p.cuts.find((c) => c.sequenceId === o.sequenceId);
  const base = slug([cut?.name ?? seq.name, openingLabel(p, o.sequenceId)].filter(Boolean).join(' '));
  const exportsDir = join(projectDir, 'exports'), staging = join(exportsDir, `.part-${newId('x')}`);
  const [from, to] = s.range ?? [0, seq.duration];
  const sidecars: ExportRecord['sidecars'] = [];
  const text = async (kind: ExportRecord['sidecars'][number]['kind'], name: string, body: string) => { await writeFile(join(staging, name), body); sidecars.push({ kind, file: name }); };
  const stage = (label: string) => o.onProgress?.({ frame: 1, total: 1, stage: label, fps: 0 });
  const sound = s.container === 'mp4' || s.container === 'webm' || s.container === 'mov';

  await mkdir(staging, { recursive: true });
  await clearAbandoned(exportsDir);
  try {
    const main = `${base}${EXT[s.container]}`;
    const r = await renderSequence({ project: p, projectDir, sequenceId: o.sequenceId, settings: s, outFile: join(staging, main), signal, onProgress: o.onProgress });
    const warnings = [...r.warnings];

    if (sound) {
      const hasMusic = flattenAudio(p, o.sequenceId).some((a) => a.bus === 'music' && a.to > from && a.from < to);
      if (hasMusic && s.music === 'full') {
        // The picture is identical, so this only joins finished frames with another mix.
        const name = `${base}-no-music${EXT[s.container]}`;
        await renderSequence({ project: p, projectDir, sequenceId: o.sequenceId, settings: { ...s, music: 'none' }, outFile: join(staging, name), signal, onProgress: (x) => o.onProgress?.({ ...x, stage: 'Making the version without music' }) });
        sidecars.push({ kind: 'clean-mix', file: name });
      }
      if (hasSound(p, o.sequenceId)) {
        stage('Writing the clean mix');
        await mixToFile({ project: p, projectDir, sequenceId: o.sequenceId, music: 'none', range: s.range, outFile: join(staging, `${base}-no-music.wav`), signal });
        sidecars.push({ kind: 'clean-mix', file: `${base}-no-music.wav` });
        if (s.stems) {
          const dir = join(staging, 'stems');
          await mixToFile({ project: p, projectDir, sequenceId: o.sequenceId, music: s.music, range: s.range, stemsDir: dir, outFile: join(dir, 'mix.wav'), signal });
          for (const n of (await readdir(dir)).sort()) sidecars.push({ kind: 'stems', file: `stems/${n}` });
        }
      }
    }

    for (const lang of [...new Set(flattenCaptions(p, o.sequenceId).map((c) => c.track.lang ?? 'en'))]) {
      const cues = shift(sequenceCues(p, o.sequenceId, lang), framesToSec(from, seq.fps), framesToSec(to, seq.fps));
      if (!cues.length) continue;
      await text('srt', `${base}.${lang}.srt`, toSRT(cues));
      await text('vtt', `${base}.${lang}.vtt`, toVTT(cues));
    }

    stage('Saving covers');
    const stills = new StillRenderer({ project: p, projectDir, sequenceId: o.sequenceId });
    try {
      await writeFile(join(staging, `${base}-first-frame.png`), await stills.draw(from, 'png'));
      sidecars.push({ kind: 'first-frame', file: `${base}-first-frame.png` });
      for (const [i, c] of coverFrames(cut, from, to).entries()) {
        const name = `${base}-cover-${i + 1}.png`;
        await writeFile(join(staging, name), await stills.draw(c, 'png'));
        sidecars.push({ kind: 'cover', file: name });
      }
    } finally { await stills.close(); }

    stage('Writing notes');
    const { research, problem } = await readResearch(p, projectDir);
    if (problem) warnings.push(problem);
    if (cut) {
      await text('post', `${base}-post.txt`, postCopyText(cut, p, o.sequenceId));
      if (cut.testPlan.length || (seq.openings?.variants.length ?? 0) > 1) await text('plan', `${base}-test-plan.md`, testPlanText(cut, p));
    }
    await text('sources', `${base}-sources.md`, sourceLog(p, o.sequenceId, { cut, research }));
    await text('cue-sheet', `${base}-cues.csv`, cueSheet(p, o.sequenceId, cut?.destination));
    if (research) { await copyFile(inProject(projectDir, p.research!.file), join(staging, 'research.json')); sidecars.push({ kind: 'research', file: 'research.json' }); }
    await writeCutPackage({ project: p, projectDir, sequenceId: o.sequenceId, outFile: join(staging, `${base}.cut`), signal });
    sidecars.push({ kind: 'project', file: `${base}.cut` });

    stage('Checking the finished file');
    const qa = await inspectExport(join(staging, main), { width: r.width, height: r.height, fps: r.fps, durationSec: r.durationSec, audio: r.hasAudio, audible: hasSound(p, o.sequenceId), loudness: r.loudness, container: s.container, alpha: s.alpha }, { signal });
    if (warnings.length) qa.push({ id: 'render-notes', label: 'Notes from rendering', status: 'warn', detail: warnings.join(' ') });

    const folder = await place(staging, exportsDir, base);
    const rel = (f: string) => `exports/${folder}/${f}`;
    return {
      id: newId('exp'), projectId: p.id, sequenceId: o.sequenceId, ...(cut && { cutId: cut.id, destination: cut.destination }), name: cut?.name ?? seq.name, createdAt: new Date().toISOString(),
      file: rel(main), bytes: r.bytes, width: r.width, height: r.height, durationSec: r.durationSec, fps: r.fps, settings: s, contentHash: r.contentHash, encoder: r.encoder,
      ...(r.loudness && { loudness: r.loudness }), sidecars: sidecars.map((x) => ({ ...x, file: rel(x.file) })), qa,
    };
  } catch (e) {
    await rm(staging, { recursive: true, force: true });
    throw e;
  }
}

/** Removes half-made folders from exports that were killed, not cancelled. */
async function clearAbandoned(dir: string): Promise<void> {
  for (const n of await readdir(dir)) {
    if (!n.startsWith('.part-')) continue;
    const s = await stat(join(dir, n)).catch(() => null);
    if (s && Date.now() - s.mtimeMs > 12 * 3_600_000) await rm(join(dir, n), { recursive: true, force: true });
  }
}

/** Moves the finished folder to its final name without ever replacing an earlier export. */
async function place(staging: string, dir: string, base: string): Promise<string> {
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (await stat(join(dir, name)).catch(() => null)) continue;
    await rename(staging, join(dir, name));
    return name;
  }
}

/** Names the opening when it is not the first one, so exports of alternatives are easy to tell apart. */
function openingLabel(p: Project, seqId: string): string {
  const o = getSequence(p, seqId).openings, i = o ? o.variants.findIndex((v) => v.id === o.active) : 0;
  return o && i > 0 ? `opening ${i + 1} ${o.variants[i].label}` : '';
}

function coverFrames(cut: Cut | undefined, from: number, to: number): number[] {
  const chosen = cut?.covers.map((c) => c.frame) ?? [];
  const list = chosen.length ? chosen : [cut?.promise?.paidAtFrame, Math.round(from + (to - from) * 0.4)].filter((x) => x !== undefined);
  return [...new Set(list)].filter((f) => f >= from && f < to);
}

const shift = (cues: Cue[], from: number, to: number): Cue[] => cues.filter((c) => c.t1 > from && c.t0 < to).map((c) => ({ ...c, t0: Math.max(0, c.t0 - from), t1: Math.min(to, c.t1) - from }));

async function readResearch(p: Project, projectDir: string): Promise<{ research: ResearchSnapshot | null; problem?: string }> {
  if (!p.research) return { research: null };
  const raw = await readFile(inProject(projectDir, p.research.file), 'utf8').catch(() => null);
  if (raw === null) return { research: null, problem: `The research record (${p.research.file}) is missing from the project folder, so it is not part of this export.` };
  try { return { research: ResearchSnapshot.parse(JSON.parse(raw)) }; } catch { return { research: null, problem: `The research record (${p.research.file}) could not be read, so it is not part of this export.` }; }
}
