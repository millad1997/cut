/** Starts CUT: `node packages/server/src/main.ts`. */
import { describeError } from './errors.ts';
import { createServer } from './server.ts';

// Node marks its built-in SQLite as experimental. That is a note for developers, not for someone starting CUT.
process.removeAllListeners('warning');
process.on('warning', (w) => { if (w.name !== 'ExperimentalWarning') console.warn(w.stack ?? w.message); });
// A stray failure in one feature must not end everyone's work; the job or request it belongs to reports it.
process.on('unhandledRejection', (e) => console.error('[cut] A background step failed.', e));

const fail = (e: unknown): never => {
  const d = describeError(e);
  console.error(`CUT could not start. ${d.message}${d.hint ? `\n${d.hint}` : ''}`);
  if (d.unexpected) console.error(e);
  process.exit(1);
};

const server = await createServer().catch(fail);
let stopping = false;
const stop = () => {
  if (stopping) process.exit(1); // asked twice: leave now, the journal has everything
  stopping = true;
  const timer = setTimeout(() => { console.error('[cut] Some work did not stop in time.'); process.exit(1); }, 15_000);
  server.close().then(() => { clearTimeout(timer); process.exit(0); }, (e) => { console.error('[cut] Closing failed.', e); process.exit(1); });
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

const url = await server.listen().catch(async (e) => { await server.close(); return fail(e); });
console.log(`CUT is running at ${url}`);
console.log(`Projects are kept in ${server.home}`);
