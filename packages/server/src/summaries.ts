import type { DatabaseSync } from 'node:sqlite';
import type { ExportRecord, Project, ProjectSummary } from '@cut/core';
import type { ExportShelf } from './exports.ts';
import type { ProjectStore } from './store.ts';

/** A picture for the project grid: the newest cut, otherwise a finished cover, a shot of the site, or a frame of footage. */
function thumbOf(p: Project, exports: ExportRecord[]): string | undefined {
  const at = `/api/projects/${p.id}`;
  const file = (rel: string) => `${at}/files/${rel.split('/').map(encodeURIComponent).join('/')}`;
  const cut = p.cuts[p.cuts.length - 1];
  if (cut && p.sequences[cut.sequenceId]) return `${at}/still?seq=${encodeURIComponent(cut.sequenceId)}&f=${cut.covers[0]?.frame ?? 0}&w=360`;
  const cover = exports.flatMap((e) => e.sidecars).find((s) => s.kind === 'cover');
  if (cover) return file(cover.file);
  const shot = Object.values(p.captures).find((c) => c.frames.length);
  if (shot) return file(shot.frames[0].file);
  const footage = Object.values(p.assets).filter((a) => a.origin === 'import' && !a.offline);
  const video = footage.find((a) => a.kind === 'video' && a.derived.proxy) ?? footage.find((a) => a.kind === 'image');
  return video && `${at}/assets/${encodeURIComponent(video.id)}/frame?t=${((video.video?.durationSec ?? 0) * 0.2).toFixed(2)}&w=360`;
}

export function summarise(p: Project, exports: ExportRecord[]): ProjectSummary {
  const footage = Object.values(p.assets).filter((a) => a.origin === 'import');
  const seconds = footage.reduce((n, a) => n + (a.kind === 'image' ? 0 : (a.video?.durationSec ?? a.audio?.durationSec ?? 0)), 0);
  const thumb = thumbOf(p, exports);
  return {
    id: p.id, name: p.name, createdAt: p.createdAt, updatedAt: p.updatedAt,
    studios: [...(p.sites.length ? (['website'] as const) : []), ...(footage.some((a) => a.kind !== 'image') ? (['footage'] as const) : [])],
    cuts: p.cuts.length, exports: exports.length, offlineAssets: footage.filter((a) => a.offline).length,
    ...(thumb && { thumb }), ...(seconds > 0 && { durationSec: seconds }),
  };
}

/** The project list, without reading every project file each time: a summary stays valid while its file is unchanged. */
export class Summaries {
  readonly #db: DatabaseSync;
  readonly #store: ProjectStore;
  readonly #exports: ExportShelf;
  readonly #log: (m: string, e?: unknown) => void;
  constructor(db: DatabaseSync, store: ProjectStore, exports: ExportShelf, log: (m: string, e?: unknown) => void) { this.#db = db; this.#store = store; this.#exports = exports; this.#log = log; }

  async list(): Promise<ProjectSummary[]> {
    const all = await Promise.all((await this.#store.ids()).map((id) => this.#one(id).catch((e) => {
      // A damaged project must stay visible, or it would look as if CUT had lost it.
      this.#log(`Project ${id} cannot be read.`, e);
      return { id, name: `${id} (cannot be read)`, createdAt: '', updatedAt: '', studios: [], cuts: 0, exports: 0, offlineAssets: 0 } satisfies ProjectSummary;
    })));
    return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }
  async #one(id: string): Promise<ProjectSummary> {
    const exports = await this.#exports.list(this.#store.dir(id));
    if (this.#store.isOpen(id)) return summarise((await this.#store.read(id)).project, exports);
    const mtime = await this.#store.modified(id);
    const known = this.#db.prepare('SELECT summary FROM summaries WHERE id=? AND mtime_ms=?').get(id, mtime) as { summary: string } | undefined;
    if (known) return { ...(JSON.parse(known.summary) as ProjectSummary), exports: exports.length };
    const s = summarise((await this.#store.read(id)).project, exports);
    this.#db.prepare('INSERT INTO summaries VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET mtime_ms=excluded.mtime_ms, summary=excluded.summary').run(id, mtime, JSON.stringify(s));
    return s;
  }
}
