/** Mixing process: mixes one sequence into one file and ends. */
import { writeMix, type FromMixer, type MixOrder } from './sound.ts';

const finish = (m: FromMixer) => { process.send?.(m, () => process.exit(0)); };
let told = 0;
process.once('message', (o: MixOrder) => {
  writeMix(o, (fraction) => { if (fraction - told < 0.01 || !process.connected) return; told = fraction; process.send!({ type: 'progress', fraction } satisfies FromMixer); }).then(
    (info) => finish({ type: 'done', info }),
    (e: Error & { hint?: string; detail?: string }) => finish({ type: 'error', message: e.message, hint: e.hint ?? (e.cause as { hint?: string } | undefined)?.hint, detail: e.detail ?? e.stack }),
  );
});
// CUT has gone: nobody needs this mix any more.
process.on('disconnect', () => process.exit(0));
