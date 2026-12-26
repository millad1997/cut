import { newId } from './ids.ts';
import { Brief, FORMAT, Project, SCHEMA_VERSION, type Clip, type Rational, type Sequence, type Track } from './schema.ts';
import { DEFAULT_BUSES } from './schema.ts';
import { FPS_30 } from './time.ts';

export function createProject(name: string, brief: Partial<Brief> = {}, id = newId('prj')): Project {
  const now = new Date().toISOString();
  let seed = 0;
  for (const c of id) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  return Project.parse({ format: FORMAT, schemaVersion: SCHEMA_VERSION, id, name, createdAt: now, updatedAt: now, seed: seed % 1_000_000, brief: Brief.parse(brief) });
}

type Migration = (raw: any) => any;
/** migrations[n] upgrades a version-n file to version n+1. */
const migrations: Record<number, Migration> = {};

/** Parses any supported project file. Throws with a readable reason; never guesses at damaged data. */
export function openProject(raw: unknown): Project {
  let p = raw as any;
  if (!p || typeof p !== 'object' || p.format !== FORMAT) throw new Error('This is not a CUT project file.');
  if (p.schemaVersion > SCHEMA_VERSION) throw new Error(`This project was made by a newer version of CUT (format ${p.schemaVersion}; this version reads up to ${SCHEMA_VERSION}).`);
  while (p.schemaVersion < SCHEMA_VERSION) {
    const m = migrations[p.schemaVersion];
    if (!m) throw new Error(`No upgrade path from project format ${p.schemaVersion}.`);
    p = m(p);
  }
  const r = Project.safeParse(p);
  if (!r.success) {
    const i = r.error.issues[0];
    throw new Error(`The project file is damaged at ${i.path.join('.') || 'its root'}: ${i.message}`);
  }
  return r.data;
}

export function makeTrack(kind: Track['kind'], name: string, clips: Clip[] = [], extra: Partial<Track> = {}): Track {
  return { id: newId('trk'), kind, name, locked: false, hidden: false, muted: false, solo: false, height: kind === 'visual' ? 64 : 44, burnIn: true, clips, ...extra };
}

export function makeSequence(o: { name: string; width: number; height: number; fps?: Rational; duration: number; id?: string; role?: Sequence['role']; tracks?: Track[]; background?: string }): Sequence {
  return {
    id: o.id ?? newId('seq'), name: o.name, width: o.width, height: o.height, fps: o.fps ?? FPS_30, duration: o.duration, background: o.background ?? '#000000',
    tracks: o.tracks ?? [], buses: structuredClone(DEFAULT_BUSES), master: { lufs: -14, truePeak: -1, normalize: true }, markers: [], locks: [], role: o.role ?? 'cut',
  };
}
