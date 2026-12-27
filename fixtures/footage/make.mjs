import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OUT } from './lib.mjs';
const want = process.argv[2] ?? 'all';
for (const name of ['repair', 'marbles', 'interview', 'founder']) if (want === 'all' || want === name) { const m = await import(`./${name}.mjs`); const r = await m[name](); await writeFile(join(OUT, `${name}.json`), JSON.stringify(r, null, 1)); console.log(name, r.files); }
