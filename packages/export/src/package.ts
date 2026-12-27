import { mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { collectDeps, FORMAT, openProject, sourceTimeAt, type Asset, type Project, type Transcript } from '@cut/core';
import { inProject, MediaError } from '@cut/media';
import { withoutKeys } from './addresses.ts';
import { openZip } from './unzip.ts';
import { writeZip, type ZipEntry } from './zip.ts';

/**
 * The part of a project one cut needs, complete in itself: its sequences and openings, the idea and evidence behind it,
 * and only the media it uses. Everything else stays private to the project.
 */
export function projectForCut(p: Project, sequenceId: string): Project {
  const sequences = new Set<string>(), assets = new Set<string>(), captures = new Set<string>();
  const include = (id: string) => {
    if (sequences.has(id) || !p.sequences[id]) return;
    const d = collectDeps(p, id);
    d.assets.forEach((a) => assets.add(a)); d.captures.forEach((c) => captures.add(c));
    for (const s of d.sequences) if (!sequences.has(s)) { sequences.add(s); p.sequences[s]?.openings?.variants.forEach((v) => include(v.sequenceId)); }
  };
  include(sequenceId);
  // Clips that are switched off are not rendered, but the package must still open without gaps.
  for (const id of [...sequences]) for (const t of p.sequences[id].tracks) for (const c of t.clips) {
    if ('assetId' in c) assets.add(c.assetId);
    if (c.kind === 'capture') captures.add(c.captureId);
    if (c.kind === 'sequence') include(c.sequenceId);
  }
  if (p.brand.logoAssetId) assets.add(p.brand.logoAssetId);

  const cuts = p.cuts.filter((c) => sequences.has(c.sequenceId)), ideas = p.ideas.filter((i) => cuts.some((c) => c.ideaId === i.id));
  const evidence = new Set<string>(ideas.flatMap((i) => i.evidence).concat(cuts.flatMap((c) => c.promise?.evidenceId ?? [])));
  for (const id of sequences) for (const t of p.sequences[id].tracks) for (const c of t.clips) if (c.evidenceId) evidence.add(c.evidenceId);
  const pick = <T>(r: Record<string, T>, ids: Iterable<string>) => Object.fromEntries([...ids].filter((i) => r[i]).map((i) => [i, r[i]]));
  const kept = pick(p.assets, assets), looks = pick(p.looks, cuts.map((c) => c.look));
  return {
    ...p, format: FORMAT, cuts, ideas, looks,
    // What was meant for CUT alone: the things to leave out would otherwise be named in the very file that leaves them out.
    brief: { ...p.brief, exclude: [], notes: '' }, brand: { ...p.brand, avoid: [] }, settings: {}, evidence: pick(p.evidence, evidence), captures: pick(p.captures, captures),
    sequences: Object.fromEntries([...sequences].map((id) => { const { parent, ...s } = p.sequences[id]; return [id, { ...s, ...(parent && sequences.has(parent.sequenceId) && { parent }), markers: s.markers.filter((m) => !m.data?.removed) }]; })),
    // Working copies are made again on opening. The quieter copy of a recording holds everything that was said on it, so it stays here too.
    assets: Object.fromEntries(Object.entries(kept).map(([id, a]) => [id, { ...a, ...withoutFolders(a), derived: a.derived.audioClean && !isRecording(a) ? { audioClean: a.derived.audioClean } : {} }])),
    transcripts: Object.fromEntries(Object.entries(p.transcripts).filter(([, t]) => assets.has(t.assetId)).map(([id, t]) => [id, onlySpoken(t, usedRanges(p, sequences, t.assetId))])),
    sites: captures.size ? p.sites.map(({ modelFile: _m, ...s }) => s) : [],
    comments: p.comments.filter((c) => sequences.has(c.sequenceId)),
  };
}

/** Somebody's own file, whether CUT uses it where it is or has a copy in the project. A voiceover spoken into CUT exists nowhere else, so it is not one. */
const isRecording = (a: Asset): boolean => a.file.scope === 'original' || (a.origin === 'import' && a.kind !== 'image');
/** Folder names say who somebody is and what else they work on. The file name and its fingerprint are enough to link the recording again. */
function withoutFolders(a: Asset): Pick<Asset, 'file' | 'rights'> {
  if (!isRecording(a)) return { file: a.file, rights: a.rights };
  return { file: { ...a.file, scope: 'original', path: a.file.path.split(/[\\/]/).pop()! }, rights: { ...a.rights, provenance: a.rights.provenance.replace(/(^|\s)(?:[A-Za-z]:\\|\/).*[\\/]/, '$1') } };
}

/** Source seconds of one recording that the given sequences play or show. */
function usedRanges(p: Project, sequences: Iterable<string>, assetId: string): [number, number][] {
  const out: [number, number][] = [];
  for (const id of sequences) for (const t of p.sequences[id].tracks) for (const c of t.clips) {
    if ((c.kind !== 'audio' && c.kind !== 'video') || c.assetId !== assetId) continue;
    const times = c.timeMap ? c.timeMap.map((k) => k.s) : [c.sourceIn, sourceTimeAt(c, c.duration, p.sequences[id].fps)];
    out.push([Math.min(...times), Math.max(...times)]);
  }
  return out;
}
/**
 * A package is made to be passed on, so it carries the words of the cut and nothing else that was said on the recording,
 * least of all something a speaker asked to leave out. The recording itself is only referenced; it can be transcribed again.
 */
function onlySpoken(t: Transcript, ranges: [number, number][]): Transcript {
  const kept = new Map<number, number>(), words = t.words.filter((w, i) => { const mid = (w.t0 + w.t1) / 2, used = ranges.some(([a, b]) => mid >= a && mid < b); if (used) kept.set(i, kept.size); return used; });
  const sentences = t.sentences.flatMap((s) => {
    const at = Array.from({ length: s.w1 - s.w0 }, (_, k) => s.w0 + k).filter((i) => kept.has(i));
    if (!at.length) return [];
    const w0 = kept.get(at[0])!, w1 = kept.get(at[at.length - 1])! + 1;
    return [at.length === s.w1 - s.w0 ? { ...s, w0, w1 } : { ...s, w0, w1, t0: words[w0].t0, t1: words[w1 - 1].t1, text: words.slice(w0, w1).map((w) => w.text).join(' ') }];
  });
  return { ...t, words, sentences };
}

/** Every file in the project folder that its media needs. Working copies are not among them: they can be made again. */
function filesOf(p: Project): Set<string> {
  const names = new Set<string>();
  for (const a of Object.values(p.assets)) { if (a.file.scope === 'project') names.add(a.file.path); if (a.derived.audioClean) names.add(a.derived.audioClean); }
  for (const c of Object.values(p.captures)) { c.frames.forEach((f) => names.add(f.file)); c.layers.forEach((l) => names.add(l.file)); }
  return names;
}

/** Writes an editable `.cut` package: the project, the media CUT made for it, and the research it used. Recordings are named, not included: they hold more than the cut shows. */
export async function writeCutPackage(o: { project: Project; projectDir: string; sequenceId: string; outFile: string; signal?: AbortSignal }): Promise<{ files: number; originals: string[] }> {
  const p = withoutKeys(projectForCut(o.project, o.sequenceId)), names = filesOf(p);
  for (const [id, c] of Object.entries(p.captures)) if (c.url !== o.project.captures[id].url) c.issues.push('The rest of this page’s address was left out of this copy, because it can be a private key. Filming the page again may need it.');
  if (p.research && await stat(inProject(o.projectDir, p.research.file)).catch(() => null)) names.add(p.research.file);
  else delete (p as { research?: unknown }).research;
  const entries: ZipEntry[] = [{ name: 'project.cut', data: JSON.stringify(p) }];
  for (const name of [...names].sort()) {
    const file = inProject(o.projectDir, name);
    if (!(await stat(file).catch(() => null))) throw new MediaError(`The project package needs ${name}, which is missing from the project folder.`);
    entries.push({ name: name.split('\\').join('/'), file });
  }
  await writeZip(o.outFile, entries, o.signal);
  return { files: entries.length, originals: Object.values(p.assets).filter((a) => a.file.scope === 'original').map((a) => a.file.path) };
}

const PLAIN_ID = /^[\w-]{1,80}$/;
/** Where a package may put its files. CUT keeps its own books beside these folders, and nobody else's package may write in them. */
const MEDIA_PLACE = /^(?:research\.json|(?:media|captures|derived|research)\/(?:[^/\\\0]+\/)*[^/\\\0]+)$/;

/**
 * Reads a `.cut` package into an empty folder. It can come from anybody: only files its own project names are taken out, only
 * into folders for media, and recordings it refers to count as missing until they are linked on this computer.
 */
export async function readCutPackage(o: { file: string; outDir: string; room?: number; signal?: AbortSignal }): Promise<{ project: Project; originals: string[] }> {
  const refuse = (why: string) => new MediaError(`This project file cannot be opened: ${why}`);
  const zip = await openZip(o.file);
  try {
    if (!zip.items.has('project.cut')) throw new MediaError('This is not a CUT project file.');
    let raw: unknown;
    try { raw = JSON.parse(await zip.text('project.cut', 400_000_000)); } catch (e) { if (e instanceof SyntaxError) throw refuse('its project data is damaged.'); throw e; }
    let project: Project;
    try { project = openProject(raw); } catch (e) { throw new MediaError((e as Error).message); }
    // Ids become names of files and folders later on.
    for (const group of [project.assets, project.captures, project.transcripts, project.sequences, project.evidence, project.looks] as Record<string, { id?: string }>[])
      for (const [key, x] of Object.entries(group)) if (!PLAIN_ID.test(key) || (x.id !== undefined && x.id !== key)) throw refuse('a name inside it is not allowed.');
    for (const x of [...project.cuts, ...project.ideas]) if (!PLAIN_ID.test(x.id)) throw refuse('a name inside it is not allowed.');

    const names = filesOf(project);
    if (project.research) { if (zip.items.has(project.research.file)) names.add(project.research.file); else delete (project as { research?: unknown }).research; }
    let total = 0;
    for (const name of names) {
      if (name.split('/').some((x) => x === '..' || x === '.') || !MEDIA_PLACE.test(name)) throw refuse('it wants to put a file where none belongs.');
      const item = zip.items.get(name);
      if (!item) throw refuse(`${name.split('/').pop()} is missing from it.`);
      total += item.size;
    }
    if (o.room !== undefined && total > o.room) throw new MediaError('There is not enough free disk space to open this project.', { hint: 'Free some space, then try again.' });
    for (const name of names) {
      o.signal?.throwIfAborted();
      const to = inProject(o.outDir, name);
      await mkdir(dirname(to), { recursive: true });
      await zip.extract(name, to, o.signal);
    }

    for (const a of Object.values(project.assets)) {
      a.derived = a.derived.audioClean ? { audioClean: a.derived.audioClean } : {};
      if (a.file.scope === 'original') { a.file = { ...a.file, path: a.file.path.split(/[\\/]/).pop() || a.name }; a.offline = true; delete a.changed; }
    }
    for (const x of project.sites) delete x.modelFile;
    // Choices such as looking things up online belong to the person at this computer, not to the file.
    project.settings = {};
    return { project, originals: Object.values(project.assets).filter((a) => a.file.scope === 'original').map((a) => a.id) };
  } finally { await zip.close(); }
}
