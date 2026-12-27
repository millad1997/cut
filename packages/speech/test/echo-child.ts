/** Stands in for an inference process in worker.test.ts. */
import { existsSync, writeFileSync } from 'node:fs';
import { serve } from '../src/engine/worker-host.ts';
serve({
  echo: (x: unknown) => ({ x, pid: process.pid }),
  fail: () => { throw Object.assign(new Error('The file is damaged.'), { hint: 'Export it again.' }); },
  sleep: (ms: number) => new Promise((ok) => setTimeout(ok, ms)),
  /** Blocks like a native decoder does: no messages are handled meanwhile. */
  block: (ms: number) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); return 'done'; },
  crashOnce: (flag: string) => { if (existsSync(flag)) return 'recovered'; writeFileSync(flag, ''); process.abort(); },
  crash: () => { console.error('bad input at 0x42'); process.exit(3); },
});
