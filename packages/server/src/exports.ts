import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import type { ExportRecord } from '@cut/core';
import { notFound } from './errors.ts';
import { exists, readJson, writeAtomic } from './files.ts';

/** The list of finished files, kept beside them so a project folder stays complete when it is moved to another computer. */
export class ExportShelf {
  readonly #tail = new Map<string, Promise<unknown>>();
  #file(dir: string): string { return join(dir, 'exports', 'exports.json'); }

  /** Newest first. Files the user deleted in Finder are left out, because there is nothing to play. */
  async list(dir: string): Promise<ExportRecord[]> {
    await this.#tail.get(dir);
    const all = (await readJson<ExportRecord[]>(this.#file(dir))) ?? [];
    const there = await Promise.all(all.map((r) => exists(join(dir, r.file))));
    return all.filter((_, i) => there[i]).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }
  async get(dir: string, id: string): Promise<ExportRecord> {
    const r = (await this.list(dir)).find((x) => x.id === id);
    if (!r) throw notFound('That export');
    return r;
  }
  async add(dir: string, record: ExportRecord): Promise<void> {
    const run = (this.#tail.get(dir) ?? Promise.resolve()).then(async () => {
      await mkdir(join(dir, 'exports'), { recursive: true });
      const all = (await readJson<ExportRecord[]>(this.#file(dir))) ?? [];
      // Rendering the same thing again replaces the file, so the old entry would describe something that no longer exists.
      await writeAtomic(this.#file(dir), JSON.stringify([...all.filter((r) => r.id !== record.id && r.file !== record.file), record], null, 1));
    });
    this.#tail.set(dir, run.catch(() => undefined));
    await run;
  }
}
