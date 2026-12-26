/** The launch project: the rushes, the finished files and the raw recording, gathered in a CUT project like any other, with their rights. */
import { cp, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { at as valueAt, mapTime, openProject, sequenceCues, sourceTimeAt, type Asset, type Capture, type Cue, type Cut as CutRecord, type Evidence, type ExportRecord, type Project, type Rights, type Sequence, type StoryIdea, type Transcript, type Vec3, type Vec4 } from '@cut/core';
import { decodeWav } from '@cut/audio';
import { buildDerived, importAsset } from '@cut/media';
import { Cut, say, WORK } from './server.ts';
import { pick, RUSHES, type Made, type Rushes, type Visit } from './shoot.ts';

export interface Film { asset: Asset; /** Name of the file CUT wrote. */ file: string; /** Everything said or shown as a subtitle in it. */ cues: Cue[]; made: Made; /** The project it was cut in. */ source: Project }
export interface Stuff {
  project: Project; dir: string; rushes: Rushes;
  /** Finished files of the narrow visit: the first one that was ready, and the one from the recording. */
  narrow: { web: Film; film: Film };
  /** Finished files of the laptop visit: from the page, the comparison from the recording, and the story that ends in a line. */
  desk: { web: Film; film: Film; third: Film; /** The other openings of the three, rendered as files of their own. */ others: Film[] };
  /** The third again, exported without captions in the picture. CUT puts them where they suit that video; here the line stands elsewhere. */
  bare: Film;
  /** The recording as it came out of the camera. */
  raw: Asset; words: Transcript;
  /** The other file in the folder: a close-up without sound. */
  close: Asset;
  /** CUT's own shots of the sample page: on a phone in the narrow visit, on a phone and a laptop in the other. */
  page: Capture; phone: Capture; desktop: Capture;
}
const EVERYWHERE: Rights['allowed'] = { tiktok: 'yes', reels: 'yes', shorts: 'yes', web: 'yes', other: 'yes' };
export const NOTE = 'The page and the recording are generated test material: an invented product, a drawn person and computer voices. No real customer, recording or result is shown.';
/** “About a minute”, “About 2 minutes”. More than a quarter of a minute over counts as one more. */
export const about = (minutes: number): string => { const n = Math.max(1, Math.ceil(minutes - 0.25)); return n === 1 ? 'About a minute' : `About ${n} minutes`; };

/** Finds last time's launch project, or makes one. */
export async function gather(cut: Cut, rushes: Rushes): Promise<Stuff> {
  const known = (await cut.projects()).find((p) => p.name === 'CUT launch');
  const id = known?.id ?? (await cut.call<{ project: Project }>('POST', '/api/projects', { name: 'CUT launch' })).project.id, dir = cut.dir(id);
  let { project } = await cut.project(id);
  const have = (file: string) => Object.values(project.assets).find((a) => a.file.path === file), fresh: Asset[] = [];
  const add = async (file: string, name: string, provenance: string, origin: Asset['origin']): Promise<Asset> => {
    const old = have(file);
    if (old?.derived.audio || (old && !old.audio)) return old;
    say(`Adding ${basename(file)}`);
    const a = await importAsset(file, { origin, name });
    a.rights = { provenance, owner: 'CUT examples', license: 'Made for this example', allowed: EVERYWHERE, note: NOTE }; a.testAsset = true;
    a.derived = await buildDerived(a, dir, {});
    fresh.push(a);
    return a;
  };
  const visit = async (v: Visit) => {
    const source = (await cut.project(v.projectId)).project, from = cut.dir(v.projectId), files = await cut.exports(v.projectId);
    const film = async (m: Made, x: ExportRecord, name = x.name): Promise<Film> => {
      const asset = await add(join(from, x.file), name, `Rendered by CUT from ${v.projectId} in this checkout`, 'render'), copy: Project = structuredClone(source), o = copy.sequences[m.cut.sequenceId].openings;
      // Each file has its own opening, and with it its own words.
      if (o) { const at = variantOf(x, source, m); if (at) { o.active = at; const clip = copy.sequences[m.cut.sequenceId].tracks.flatMap((t) => t.clips).find((c) => c.id === o.clipId); if (clip?.kind === 'sequence') clip.sequenceId = o.variants.find((q) => q.id === at)!.sequenceId; } }
      return { asset, file: basename(x.file), cues: sequenceCues(copy, m.cut.sequenceId), made: m, source: copy };
    };
    const shot = (mobile: boolean): Capture => { const c = Object.values(source.captures).find((x) => x.viewport.mobile === mobile && x.events.some((e) => e.type === 'tap')); if (!c) throw new Error('CUT filmed no interaction on the sample page.'); return c; };
    return { source, from, files, film, shot };
  };
  const a = await visit(rushes.narrow), b = await visit(rushes.desk);
  const main = (v: typeof a, m: Made) => v.film(m, m.file), narrow = { web: await main(a, pick(a.source, rushes.narrow, 'website')), film: await main(a, pick(a.source, rushes.narrow, 'footage', 'comparison')) };
  if (narrow.web.made.cut.id !== rushes.narrow.made[0].cut.id) throw new Error('The first video CUT finished in the narrow window is not the one from the page. The vertical film is built around that one; shoot again.');
  const [web, film, third] = [pick(b.source, rushes.desk, 'website'), pick(b.source, rushes.desk, 'footage', 'comparison'), pick(b.source, rushes.desk, 'footage', 'attempt-outcome')], others: Film[] = [];
  const desk = { web: await main(b, web), film: await main(b, film), third: await main(b, third), others };
  const without = (l: ExportRecord[]) => l.find((e) => e.cutId === third.cut.id && e.settings.captions === 'none');
  let plain = without(b.files);
  if (!plain) {
    say(`Exporting ${third.cut.name} without captions`);
    await cut.done(rushes.desk.projectId, (await cut.render(rushes.desk.projectId, third.cut.sequenceId, { quality: 'standard', captions: 'none' }, third.cut.id)).id, 45);
    plain = without(await cut.exports(rushes.desk.projectId))!;
  }
  const bare = await b.film(third, plain, `${third.cut.name}, without captions`);
  for (const m of [web, film, third]) for (const x of m.openings) others.push(await b.film(m, x));
  const dropped = Object.values(b.source.assets), recording = dropped.find((x) => x.video && x.audio && x.transcriptId)!, detail = dropped.find((x) => x.video && !x.audio)!, take = (x: Asset) => add(x.file.scope === 'project' ? join(b.from, x.file.path) : x.file.path, x.name, 'Test recording generated by fixtures/footage/repair.mjs, dropped into CUT on camera', 'import');
  const raw = await take(recording), close = await take(detail);

  // CUT's own shots of the sample page come along whole, so that a checkpoint can repeat their steps.
  const page = a.shot(true), phone = b.shot(true), desktop = b.shot(false), captures = [...Object.values(rushes.takes), page, phone, desktop];
  for (const c of captures) if (!existsSync(join(dir, 'captures', c.id))) await cp(join(c === page ? a.from : c === phone || c === desktop ? b.from : RUSHES, 'captures', c.id), join(dir, 'captures', c.id), { recursive: true });
  const words: Transcript = { ...structuredClone(b.source.transcripts[recording.transcriptId!]), assetId: raw.id };

  // What CUT itself saw and heard comes along too: the finished videos repeat it, so the films do.
  const seen = Object.values(b.source.evidence).filter((e) => (e.source.captureId && [phone.id, desktop.id].includes(e.source.captureId)) || e.source.assetId === recording.id).map((e): Evidence => ({ ...e, source: { ...e.source, ...(e.source.assetId && { assetId: raw.id }) }, context: [] }));
  const stuff = { rushes, dir, narrow, desk, bare, raw, words, close, page, phone, desktop }, evidence = [...seen, ...facts(stuff)];
  await cut.patch(id, 'Gather the material', [
    ...fresh.map((x) => ({ op: 'add' as const, path: ['assets', x.id], value: x })), ...captures.map((c) => ({ op: 'add' as const, path: ['captures', c.id], value: c })),
    ...evidence.map((e) => ({ op: 'add' as const, path: ['evidence', e.id], value: e })), { op: 'add', path: ['transcripts', words.id], value: words }, { op: 'replace', path: ['sites'], value: b.source.sites }, { op: 'replace', path: ['ideas'], value: IDEAS },
    { op: 'replace', path: ['brief'], value: { ...project.brief, topic: 'CUT, a local video studio', audience: 'People with something to show and no edit yet', goal: 'visits', platforms: ['reels'], notes: NOTE, assumed: [] } },
  ]);
  ({ project } = await cut.project(id));
  return { project, ...stuff };
}
/** An export is named after its opening unless it is the first one. */
function variantOf(x: ExportRecord, p: Project, m: Made): string | undefined {
  const v = p.sequences[m.cut.sequenceId].openings?.variants ?? [], n = /-opening-(\d+)\b/.exec(x.file)?.[1];
  return v[n ? Number(n) - 1 : 0]?.id;
}

/**
 * Where a finished video shows its source: the moment of the page or the recording that is in the picture at `frame`, and the scale
 * and offset that take source pixels to pixels of the finished video. With these the raw material can stand behind the finished
 * video so exactly that a line drawn anywhere across both divides one picture.
 */
export interface Under { sec: number; scale: number; x: number; y: number }
export function under(film: Film, frame: number, sourceSize: [number, number]): Under {
  const look = (seqId: string, at: number): Under | null => {
    for (const t of film.source.sequences[seqId].tracks) for (const c of t.clips) {
      const q = at - c.start;
      if (t.kind !== 'visual' || q < 0 || q >= c.duration || !('transform' in c)) continue;
      if (c.kind === 'sequence') { const inside = look(c.sequenceId, q + c.sourceIn); if (inside) return inside; }
      if (c.kind !== 'capture' && c.kind !== 'video') continue;
      const now = { fps: 30, duration: c.duration }, n = (v: unknown) => valueAt(v as number, q, now), [w, h] = c.box, left = n(c.transform.x) - w / 2, topY = n(c.transform.y) - h / 2;
      if (c.kind === 'capture') { const v = valueAt(c.view, q, now) as Vec3, scale = w / v[2]; return { sec: mapTime(c.timeMap, q), scale, x: left - (v[0] - v[2] / 2) * scale, y: topY + h / 2 - v[1] * scale }; }
      const crop = (c.crop ? valueAt(c.crop, q, now) : [0, 0, 1, 1]) as Vec4, scale = Math.max(w / (crop[2] * sourceSize[0]), h / (crop[3] * sourceSize[1]));
      return { sec: sourceTimeAt(c, q, { num: 30, den: 1 }), scale, x: left - crop[0] * sourceSize[0] * scale, y: topY - crop[1] * sourceSize[1] * scale };
    }
    return null;
  };
  const u = look(film.made.cut.sequenceId, frame);
  if (!u) throw new Error(`${film.made.cut.name} shows neither the page nor the recording at frame ${frame}.`);
  return u;
}

/** The second at which to start with a line of a finished video: just before it is said, but never on the last pictures of the shot before. */
export function lineStart(film: Film, sec: number): number {
  const at = Math.round(sec * 30) - 1, shots = film.source.sequences[film.made.cut.sequenceId].tracks.filter((t) => t.kind === 'visual').flatMap((t) => t.clips).filter((c) => c.kind === 'video' || c.kind === 'capture');
  return Math.max(at, ...shots.flatMap((c) => [c.start, c.start + c.duration]).filter((e) => Math.abs(e - at) <= 4)) / 30;
}

/** The middle of the quietest tenth of a second in this stretch of a file: a place where a sentence can end. */
export function pauseIn(dir: string, asset: Asset, from: number, to: number): number {
  const pcm = decodeWav(readFileSync(join(dir, asset.derived.audio!))), x = pcm.channels[0], n = Math.round(pcm.sampleRate * 0.1);
  let best = from, least = Infinity;
  for (let t = from; t < to - 0.1; t += 0.01) { const a = Math.round(t * pcm.sampleRate); let sum = 0; for (let i = a; i < a + n; i++) sum += x[i] * x[i]; if (sum < least) { least = sum; best = t + 0.05; } }
  return best;
}

const IDEAS: StoryIdea[] = [
  { id: 'idea_launch_cut', studio: 'combined', title: 'From this', archetype: 'comparison', hook: 'CUT made this video from this web page.', firstFrame: 'A finished video playing, with the words “CUT made this video”.', viewer: 'Somebody with a product page, a phone full of takes, and no edit', payoff: 'An address and a folder go in, one button is pressed, and the videos play.', shareLine: 'We have both of these.', whyWatch: 'The video peels back to the page it was made from.', sourceNote: 'Everything filmed in CUT itself.', evidence: ['ev_in', 'ev_press', 'ev_first', 'ev_web', 'ev_compare', 'ev_files'], beats: [], score: { total: 1, parts: {} }, evergreen: true, status: 'made', writer: 'person' },
  { id: 'idea_launch_film', studio: 'combined', title: 'The splice', archetype: 'demonstration', hook: 'A web page and a raw recording come together.', firstFrame: 'A web page and a raw recording, side by side.', viewer: 'Somebody deciding whether to install CUT', payoff: 'Finished videos play in CUT and on phones, and in the live version the viewer can use the page themselves.', shareLine: 'It films the page by using it.', whyWatch: 'The interface is the set.', sourceNote: 'Everything filmed in CUT itself.', evidence: ['ev_desk_in', 'ev_page', 'ev_choose', 'ev_made', 'ev_desk_web', 'ev_desk_compare', 'ev_editor', 'ev_desk_files'], beats: [], score: { total: 1, parts: {} }, evergreen: true, status: 'made', writer: 'person' },
];

/** What the films may say, each with the place where it can be seen. */
function facts(s: Omit<Stuff, 'project'>): Evidence[] {
  const { rushes: r, narrow, desk, raw, bare } = s, host = new URL(r.siteUrl).host, T = r.times;
  const paid = (x: Film) => (x.made.cut.promise?.paidAtFrame ?? 0) / 30, e = (id: string, kind: Evidence['kind'], claim: string, source: Evidence['source'], roles: Evidence['roles'], data = {}): Evidence => ({ id, studio: 'website', kind, roles, claim, basis: 'observed', source, strength: 1, context: [], data });
  const result = (x: Film) => x.made.cut.promise?.text ?? '', real = (v: Visit) => `${v.minutes.making.toFixed(1)} minutes after the button was pressed on this computer`;
  return [
    e('ev_raw', 'sound', 'The recording as it was dropped in, from its first second, false start included.', { assetId: raw.id, t0: 0 }, ['problem']),
    e('ev_in', 'interaction', `The address ${host} is typed into CUT and a folder with a recording and a close-up is dropped next to it.`, { captureId: 'narrow', t0: T.narrowTyping, t1: T.narrowDropped }, ['setup']),
    e('ev_press', 'interaction', '“Make my cuts” is pressed, with nothing else chosen.', { captureId: 'narrow', t0: T.narrowPress }, ['setup']),
    e('ev_first', 'state', `The first finished video can be played in CUT ${r.narrow.minutes.first.toFixed(1)} minutes after the button was pressed on this computer, and is played.`, { captureId: 'narrow', t0: T.narrowFirst, t1: T.narrowEnd }, ['payoff']),
    e('ev_web', 'visual', `The finished ${narrow.web.made.cut.name}, made from the page: ${result(narrow.web)}`, { assetId: narrow.web.asset.id, t0: paid(narrow.web) }, ['proof']),
    e('ev_openings', 'state', 'Three openings of one cut play side by side, and another one is chosen.', { captureId: 'openings', t0: T.openingsPlay, t1: T.openingsUse }, ['context']),
    e('ev_compare', 'comparison', 'The person in the recording repairs her speaker. CUT found the hum before, its cause and the clean sound after, and put them next to each other at the level they were recorded.', { assetId: narrow.film.asset.id, t0: paid(narrow.film) }, ['proof', 'payoff']),
    e('ev_files', 'visual', 'A file exported by CUT, playing to its last line.', { assetId: bare.asset.id, t0: 0 }, ['payoff']),
    e('ev_desk_in', 'interaction', `The address ${host} is typed into CUT and a folder with a recording and a close-up is dropped next to it.`, { captureId: 'studio', t0: T.deskTyping, t1: T.deskDropped }, ['setup']),
    e('ev_reading', 'state', 'CUT opens the page, films three shots of it, and studies the recording.', { captureId: 'studio', t0: T.deskProject, t1: T.read }, ['context']),
    e('ev_page', 'interaction', `CUT uses the sample page. Five friends leave two weekends; with Sam one is left. ${result(desk.web)}`, { captureId: s.desktop.id, t0: 0 }, ['proof']),
    e('ev_choose', 'interaction', 'CUT lists its story ideas. Three are ticked and the button is pressed.', { captureId: 'studio', t0: T.tick0, t1: T.press }, ['setup']),
    e('ev_made', 'state', `Three finished videos appear side by side in CUT, ${real(r.desk)}, and are played together.`, { captureId: 'studio', t0: T.firstCut, t1: T.playEnd }, ['payoff']),
    e('ev_desk_web', 'visual', `The finished ${desk.web.made.cut.name} next to the moment of the page it shows.`, { assetId: desk.web.asset.id, t0: paid(desk.web) }, ['proof']),
    e('ev_desk_compare', 'comparison', 'The person in the recording repairs her speaker. CUT found the hum before, its cause and the clean sound after, and put them next to each other at the level they were recorded.', { assetId: desk.film.asset.id, t0: paid(desk.film) }, ['proof', 'payoff']),
    e('ev_editor', 'state', `${desk.film.made.cut.name} open in the editor, with its tracks.`, { captureId: 'editor', t0: T.scrub }, ['context']),
    e('ev_desk_files', 'visual', 'Files exported by CUT, playing.', { assetId: desk.third.asset.id, t0: 0 }, ['payoff']),
  ];
}

/** Replaces the two films in the project. */
export async function store(cut: Cut, s: Stuff, films: { cut: CutRecord; sequences: Sequence[] }[]): Promise<Project> {
  const now = (await cut.project(s.project.id)).project, mine = new Set(films.map((x) => x.cut.id)), prefix = films.map((x) => x.sequences.map((q) => q.id.replace(/\d.*$/, ''))).flat();
  const next: Project = { ...now, sequences: { ...Object.fromEntries(Object.entries(now.sequences).filter(([id]) => !prefix.some((x) => id.startsWith(x)))), ...Object.fromEntries(films.flatMap((x) => x.sequences).map((q) => [q.id, q])) }, cuts: [...now.cuts.filter((c) => !mine.has(c.id)), ...films.map((x) => x.cut)] };
  openProject(next);
  await cut.patch(s.project.id, 'Edit the launch films', [{ op: 'replace', path: ['sequences'], value: next.sequences }, { op: 'replace', path: ['cuts'], value: next.cuts }]);
  return next;
}
/** For quick looks without the server. */
export const remember = (s: Stuff): Promise<void> => writeFile(join(WORK, 'stuff.json'), JSON.stringify(s));
export const recall = async (): Promise<Stuff> => JSON.parse(await readFile(join(WORK, 'stuff.json'), 'utf8'));
