import { readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import { stableStringify, type Asset } from '@cut/core';
import { applyDraft, draftFromTranscripts, nameTopic } from '../brief.ts';
import { limiter } from '../cache.ts';
import { UserError } from '../errors.ts';
import { exists, isInside, mediaKind, readJson, toRelative, writeAtomic } from '../files.ts';
import type { TaskContext, TaskSpec } from '../jobs.ts';
import { errorText, plural, proposeIdeas, refreshResearch, type Kit } from './shared.ts';

export interface Failure { path: string; name: string; error: string }
const MAX_FILES = 2000;
const NOT_MEDIA = 'This is not a video, sound or picture file CUT knows.';

/** Lists the media files behind a mix of files and folders. Hidden files and folders are skipped; link loops cannot trap it. */
export async function expandPaths(paths: string[], kit: Pick<Kit, 'log'>): Promise<{ files: string[]; failures: Failure[] }> {
  const files = new Set<string>(), seen = new Set<string>(), failures: Failure[] = [];
  const visit = async (path: string, given: boolean): Promise<void> => {
    let real: string, s: Awaited<ReturnType<typeof stat>>;
    try { real = await realpath(path); s = await stat(real); } catch (e) {
      if (given) failures.push({ path, name: basename(path), error: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'This file or folder does not exist any more.' : errorText(e, kit) });
      return;
    }
    if (s.isDirectory()) {
      if (seen.has(real)) return;
      seen.add(real);
      let names: string[];
      try { names = (await readdir(real)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); } catch (e) { failures.push({ path, name: basename(path), error: errorText(e, kit) }); return; }
      for (const n of names) if (!n.startsWith('.')) await visit(join(real, n), false);
    } else if (s.isFile()) {
      if (mediaKind(path)) files.add(path);
      else if (given) failures.push({ path, name: basename(path), error: NOT_MEDIA });
    }
    if (files.size > MAX_FILES) throw new UserError(`That is more than ${MAX_FILES} media files.`, { hint: 'Add the folders you need one at a time.', retryable: false });
  };
  for (const p of paths) {
    if (!isAbsolute(p)) { failures.push({ path: p, name: basename(p), error: 'CUT needs the full path of this file.' }); continue; }
    await visit(p, true);
  }
  return { files: [...files], failures };
}

/** Makes proxies, sound and waveforms for several assets. One unreadable file is reported and the rest carry on. */
export async function prepareAssets(kit: Kit, t: TaskContext, stage: string, assets: Asset[], failures: Failure[]): Promise<Asset[]> {
  const { dir } = await kit.store.read(t.projectId);
  const { buildDerived } = await kit.services.use('media', 'buildDerived');
  const share = new Map(assets.map((a) => [a.id, 0]));
  const steps = 4; // sound, waveform, light copy, thumbnails
  const show = (detail: string) => t.update(stage, { state: 'running', progress: [...share.values()].reduce((a, b) => a + b, 0) / assets.length, detail });
  const turn = limiter(2), ready: Asset[] = [];
  await Promise.all(assets.map((a) => turn(async () => {
    t.signal.throwIfAborted();
    const done = new Map<string, number>();
    try {
      const derived = await buildDerived(a, dir, { signal: t.signal, onProgress: (p) => {
        done.set(p.stage, p.progress);
        share.set(a.id, Math.min(1, [...done.values()].reduce((x, y) => x + y, 0) / steps));
        show(p.label ? `${a.name}: ${p.label.charAt(0).toLowerCase()}${p.label.slice(1)}` : a.name);
      } });
      await kit.store.change(t.projectId, `Prepare ${a.name}`, (d) => {
        const now = d.assets[a.id];
        // Another recording may have been put behind it meanwhile. Writing down what is there already would end up in the undo history for nothing.
        if (now?.file.hash === a.file.hash && stableStringify({ ...now.derived, ...derived }) !== stableStringify(now.derived)) now.derived = { ...now.derived, ...derived };
      }, { origin: 'system', undoable: false });
      ready.push({ ...a, derived: { ...a.derived, ...derived } });
    } catch (e) {
      if (t.signal.aborted) throw e;
      failures.push({ path: a.file.path, name: a.name, error: errorText(e, kit) });
      await kit.store.change(t.projectId, `Prepare ${a.name}`, (d) => { if (d.assets[a.id]) d.assets[a.id].meta.failed = errorText(e, kit); }, { origin: 'system', undoable: false });
    }
    share.set(a.id, 1);
    show(a.name);
  })));
  return assets.map((a) => ready.find((r) => r.id === a.id)).filter((a) => a !== undefined);
}

/** How the footage studio begins its notes about a recording it could not listen to, and about one with nothing to listen to. */
const UNHEARD = 'Nothing was transcribed', NO_SOUND = 'This clip has no sound.';
/** Lets the next study of a recording make the parts again that were left out. The sound counts as studied even when a model for it was missing. */
async function reopen(file: string): Promise<void> {
  const x = await readJson<{ skipped?: string[]; done?: Record<string, string> }>(file).catch(() => null);
  if (x?.done) await writeAtomic(file, JSON.stringify({ ...x, skipped: [], done: { ...x.done, sound: undefined } }));
}

/** Up to 12 dB: enough for a fan or a street, little enough that a voice keeps its room. */
const NOISE_STRENGTH = 0.5;
/** A copy with less steady noise for speech from noisy rooms. Most recordings do not get one. It is a help, so nothing fails without it. */
async function cleanVoices(kit: Kit, t: TaskContext, stage: string, assets: Asset[]): Promise<void> {
  const { denoise, modelStatus } = await kit.services.use('speech', 'denoise', 'modelStatus');
  if (modelStatus('denoise-gtcrn').state !== 'ready') { t.skip(stage, 'The noise reduction model is not installed'); return; }
  const { dir } = await kit.store.read(t.projectId), done: string[] = [];
  await t.step(stage, async (onProgress) => {
    for (const [i, a] of assets.entries()) {
      const to = `${dirname(a.derived.audio!)}/clean.wav`;
      try {
        const r = await denoise(join(dir, a.derived.audio!), join(dir, to), { strength: NOISE_STRENGTH, signal: t.signal, onProgress: (p) => onProgress({ stage, label: 'Lowering background noise', progress: (i + p) / assets.length, detail: a.name }) });
        if (!r.applied) continue;
        done.push(a.name);
        await kit.store.change(t.projectId, `Lower the noise in ${a.name}`, (d) => { const now = d.assets[a.id]; if (now?.file.hash === a.file.hash) { now.derived.audioClean = to; now.meta.cleaned = r.reason; } }, { origin: 'system', undoable: false });
      } catch (e) { if (t.signal.aborted) throw e; kit.log(`Lowering the noise in ${a.name} failed.`, e); }
    }
  });
}

export const mediaTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: true,
  async run(t) {
    t.stages([
      { id: 'read', label: 'Reading the files', weight: 1 },
      { id: 'prepare', label: 'Preparing them for editing', weight: 4 },
      { id: 'understand', label: 'Finding what happens in them', weight: 4 },
      { id: 'clean', label: 'Lowering background noise', weight: 1 },
      { id: 'research', label: 'Checking what is moving in this topic', weight: 1 },
      { id: 'ideas', label: 'Finding stories', weight: 2 },
    ]);
    const { dir } = await kit.store.read(t.projectId);
    let failures: Failure[] = [];
    const report = () => t.result({ failures });

    const added = await t.step('read', async () => {
      const ids = new Set((t.memo.assets as string[] | undefined) ?? []);
      const { importAsset } = await kit.services.use('media', 'importAsset');
      const list = await expandPaths(t.input.paths as string[], kit);
      const refused = ((t.input.refused as string[] | undefined) ?? []).map((name) => ({ path: name, name, error: NOT_MEDIA }));
      failures = [...refused, ...list.failures];
      report();
      let skipped = 0;
      for (const [i, file] of list.files.entries()) {
        t.signal.throwIfAborted();
        t.update('read', { state: 'running', progress: i / list.files.length, detail: basename(file) });
        const owned = isInside(dir, file);
        const known = Object.values((await kit.store.read(t.projectId)).project.assets).find((a) => (a.file.scope === 'project' ? join(dir, a.file.path) : a.file.path) === file);
        if (known) {
          const prepared = known.kind === 'image' || known.derived.audio || known.derived.proxy;
          // What could not be looked at before, for example without the speech models, is tried again.
          if (prepared && !ids.has(known.id) && !known.meta.skipped && !t.input.again) skipped++; else ids.add(known.id);
          continue;
        }
        try {
          const asset = await importAsset(file, { signal: t.signal, ...(owned && { projectDir: dir }) });
          if (owned && asset.file.scope !== 'project') asset.file = { ...asset.file, scope: 'project', path: toRelative(dir, file) };
          await kit.store.change(t.projectId, `Add ${asset.name}`, (d) => { d.assets[asset.id] = asset; }, { origin: 'system', undoable: false });
          ids.add(asset.id);
          t.remember({ assets: [...ids] });
        } catch (e) {
          if (t.signal.aborted) throw e;
          failures.push({ path: file, name: basename(file), error: errorText(e, kit) });
          report();
        }
      }
      const { project } = await kit.store.read(t.projectId);
      const assets = [...ids].map((id) => project.assets[id]).filter((a) => a !== undefined);
      t.result({ assets: assets.map((a) => a.id), alreadyThere: skipped });
      if (!assets.length) {
        if (skipped && !failures.length) return assets;
        if (failures.length) throw new UserError(failures.length === 1 ? `${failures[0].name} could not be added: ${failures[0].error}` : `None of the ${failures.length} files could be added. The first problem: ${failures[0].error}`, { retryable: true });
        throw new UserError('There are no video, sound or picture files in there.', { retryable: false });
      }
      return assets;
    });
    if (!added.length) {
      for (const s of ['prepare', 'understand', 'clean', 'research', 'ideas']) t.skip(s, 'These files are already in the project');
      return;
    }

    const before = failures.length;
    const ready = await t.step('prepare', () => prepareAssets(kit, t, 'prepare', added, failures));
    report();
    if (!ready.length) throw new UserError(`None of these files could be prepared: ${failures[before].error}`);
    if (failures.length) t.warn(`${plural(failures.length, 'file')} could not be used: ${failures.map((f) => f.name).slice(0, 5).join(', ')}${failures.length > 5 ? ' and others' : ''}.`);

    const { project: current } = await kit.store.read(t.projectId);
    if (current.sites.length && ready.every((a) => a.kind === 'image')) {
      // A logo or product picture added to a website project is material for the editor, not a recording to search for stories.
      for (const s of ['understand', 'clean', 'research', 'ideas']) t.skip(s, 'Pictures are ready to use as they are');
      return;
    }
    const watchable = ready.filter((a) => a.kind !== 'image' || ready.every((x) => x.kind === 'image'));
    await t.step('understand', async (onProgress) => {
      const { analyzeFootage } = await kit.services.use('footage', 'analyzeFootage');
      const { project } = await kit.store.read(t.projectId);
      for (const a of watchable) if (a.meta.skipped || t.input.again) await reopen(join(dir, `derived/${a.id}/analysis.json`));
      const r = await analyzeFootage({ assets: watchable, project, projectDir: dir, signal: t.signal, onProgress });
      const files = new Map<string, string>();
      for (const [id, analysis] of Object.entries(r.analyses)) {
        const rel = `derived/${id}/analysis.json`;
        if (!(await exists(join(dir, rel)))) await writeFile(join(dir, rel), JSON.stringify(analysis));
        files.set(id, rel);
      }
      const left = new Map(Object.entries(r.analyses).map(([id, x]) => [id, ((x as { skipped?: string[] }).skipped ?? []).filter((s) => s !== NO_SOUND)]));
      for (const note of new Set([...left.values()].flat())) t.warn(`${watchable.filter((a) => left.get(a.id)?.includes(note)).map((a) => a.name).join(', ')}: ${note}${note.startsWith(UNHEARD) ? ' Install what is missing in Setup, then choose “Listen again” on the recording.' : ''}`);
      const heard = [...Object.values(project.transcripts).filter((x) => !r.transcripts.some((y) => y.assetId === x.assetId)), ...r.transcripts];
      const draft = await nameTopic(await kit.services.writer(project), heard.flatMap((x) => x.sentences.map((q) => q.text)).join(' '), draftFromTranscripts(heard), [], t.signal);
      await kit.store.change(t.projectId, `Study ${plural(watchable.length, 'recording')}`, (d) => {
        const fresh = new Set(watchable.map((a) => a.id));
        for (const [id, e] of Object.entries(d.evidence)) if (e.studio === 'footage' && e.source.assetId && fresh.has(e.source.assetId)) delete d.evidence[id];
        for (const tr of r.transcripts) { d.transcripts[tr.id] = tr; if (d.assets[tr.assetId]) d.assets[tr.assetId].transcriptId = tr.id; }
        for (const e of r.evidence) d.evidence[e.id] = e;
        for (const [id, rel] of files) if (d.assets[id]) d.assets[id].derived.analysis = rel;
        for (const [id, notes] of left) {
          const meta = d.assets[id]?.meta;
          if (!meta) continue;
          if (notes.length) meta.skipped = notes; else delete meta.skipped;
          // Nobody may claim that a recording has no speech in it when nobody has listened.
          if (notes.some((s) => s.startsWith(UNHEARD))) meta.unheard = true; else delete meta.unheard;
        }
        applyDraft(d, draft);
      }, { origin: 'system', undoable: false });
      t.result({ transcripts: r.transcripts.length, evidence: r.evidence.length });
    });
    // Where a noise is what the recording is about, a hum that somebody repairs, it has to stay as it was.
    const heard = (await kit.store.read(t.projectId)).project, about = new Set(Object.values(heard.evidence).filter((e) => e.kind === 'sound').map((e) => e.source.assetId));
    const talk = heard.brief.cleanup === 'none' ? [] : watchable.map((a) => heard.assets[a.id]).filter((a) => a?.derived.audio && !a.derived.audioClean && !about.has(a.id) && Object.values(heard.transcripts).some((x) => x.assetId === a.id && x.words.length));
    if (talk.length) await cleanVoices(kit, t, 'clean', talk); else t.skip('clean', heard.brief.cleanup === 'none' ? 'The sound stays as it was recorded' : 'Nothing here needs it');
    await refreshResearch(kit, t, 'research', false);
    await proposeIdeas(kit, t, 'ideas', ['footage', 'combined']);
  },
});

/** Rebuilds the working files of assets, for example after a file was relinked. */
export const proxyTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: true,
  async run(t) {
    t.stages([{ id: 'prepare', label: 'Preparing the files for editing', weight: 4 }, { id: 'clean', label: 'Lowering background noise', weight: 1 }]);
    const { project } = await kit.store.read(t.projectId);
    const assets = (t.input.assetIds as string[]).map((id) => project.assets[id]).filter((a) => a !== undefined);
    if (!assets.length) throw new UserError('Those files are no longer in the project.', { retryable: false });
    const failures: Failure[] = [];
    await t.step('prepare', () => prepareAssets(kit, t, 'prepare', assets, failures));
    t.result({ failures });
    if (failures.length === assets.length) throw new UserError(failures[0].error);
    // An edit that was opened from a file asks for the quieter copy without having it.
    const { project: now } = await kit.store.read(t.projectId), wanted = new Set(Object.values(now.sequences).flatMap((s) => s.tracks.flatMap((k) => k.clips.flatMap((c) => (c.kind === 'audio' && c.clean ? [c.assetId] : [])))));
    const quiet = assets.map((a) => now.assets[a.id]).filter((a) => a && wanted.has(a.id) && a.derived.audio && !a.derived.audioClean);
    if (quiet.length) await cleanVoices(kit, t, 'clean', quiet); else t.skip('clean', 'Nothing here needs it');
  },
});
