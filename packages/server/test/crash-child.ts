/** Edits one project as fast as it can and prints each confirmed revision, until the test kills it. */
import { createServer } from '../src/index.ts';

const [home, id] = process.argv.slice(2);
const { http } = await createServer({ home, saveDelayMs: 40 });
const call = (method: 'GET' | 'POST', url: string, payload?: object) => http.inject({ method, url, headers: { host: 'localhost' }, ...(payload && { payload }) });
let { rev } = (await call('GET', `/api/projects/${id}`)).json() as { rev: number };
for (let n = 1; ; n++) {
  const undo = n % 5 === 0;
  const r = undo ? await call('POST', `/api/projects/${id}/undo`) : await call('POST', `/api/projects/${id}/patch`, { baseRev: rev, label: `Edit ${n}`, patches: [{ op: 'replace', path: ['name'], value: `Name ${n}` }], inverse: [] });
  const body = r.json() as { rev: number; project?: { name: string } };
  rev = body.rev;
  process.stdout.write(`${rev} ${undo ? body.project!.name : `Name ${n}`}\n`);
}
