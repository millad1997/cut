/**
 * The unfinished work on one recording. Studying an hour takes many minutes, so every piece that is done is written down at once,
 * one line of JSON each. After a pause, a restart or a crash the study goes on from the last whole line. The file goes away when
 * the study is finished, because by then everything is in the analysis and the transcript.
 */
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export class Pieces {
  private readonly file: string;
  private have = new Map<string, unknown>();
  private constructor(file: string) { this.file = file; }

  /** `key` names the recording and the methods; pieces made from another file or in another way are thrown away. */
  static open(dir: string, assetId: string, key: string): Pieces {
    const p = new Pieces(join(dir, 'derived', assetId, 'unfinished.jsonl'));
    let text = '';
    try { text = readFileSync(p.file, 'utf8'); } catch { /* nothing was left over */ }
    const lines = text.split('\n'), whole = text.endsWith('\n');
    // A crash can cut the last line short.
    if (!whole) lines.pop();
    if (read(lines[0])?.[0] === key) for (const l of lines.slice(1)) { const x = read(l); if (x) p.have.set(x[0], x[1]); }
    if (!p.have.size || !whole) {
      mkdirSync(dirname(p.file), { recursive: true });
      writeFileSync(p.file, [[key], ...p.have].map((x) => `${JSON.stringify(x)}\n`).join(''));
    }
    return p;
  }
  get size(): number { return this.have.size; }
  get<T>(key: string): T | undefined { return this.have.get(key) as T | undefined; }
  put(key: string, value: unknown): void { this.have.set(key, value); appendFileSync(this.file, `${JSON.stringify([key, value])}\n`); }
  /** Everything is written where it belongs now. */
  done(): void { this.have.clear(); rmSync(this.file, { force: true }); }
}
const read = (line: string | undefined): [string, unknown?] | null => { try { const x = JSON.parse(line ?? '') as unknown; return Array.isArray(x) && typeof x[0] === 'string' ? (x as [string, unknown?]) : null; } catch { return null; } };
