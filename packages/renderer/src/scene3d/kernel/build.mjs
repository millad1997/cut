/** Compiles kernel.c and stores the result as text in kernel.wasm.ts, so that bundlers and Node load it the same way. */
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const here = import.meta.dirname, out = join(here, 'kernel.wasm');
execFileSync(process.env.CLANG ?? 'clang', ['--target=wasm32', '-O3', '-msimd128', '-ffreestanding', '-fno-math-errno', '-nostdlib', '-Wall', '-Wl,--no-entry,--import-memory,--export=__heap_base,--strip-all,-z,stack-size=65536', '-o', out, join(here, 'kernel.c')], { stdio: 'inherit' });
const wasm = readFileSync(out), source = createHash('sha256').update(readFileSync(join(here, 'kernel.c'))).digest('hex').slice(0, 16);
rmSync(out);
writeFileSync(join(here, 'kernel.wasm.ts'), `/** Generated from kernel.c (${source}) by build.mjs. Do not edit. */\nexport const KERNEL = '${wasm.toString('base64')}';\n`);
console.log(`kernel.wasm.ts: ${wasm.length} bytes`);
