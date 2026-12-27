/**
 * A real check against the public sources, run as its own process:
 *   node packages/research/test/live-run.ts website|footage [provider ids, comma separated, or all] [output folder] [cache folder]
 * Behind a proxy set NODE_USE_ENV_PROXY=1 so Node uses HTTPS_PROXY.
 */
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { runResearch, saveSnapshot } from '../src/index.ts';
import { footageProject, websiteProject } from './projects.ts';

const which = process.argv[2] === 'footage' ? 'footage' : 'website', root = resolve(import.meta.dirname, '../../..'), out = resolve(process.argv[4] ?? `${root}/.cut-test/research/${which}`), cacheDir = resolve(process.argv[5] ?? `${root}/.cut-test/research/cache`);
await mkdir(out, { recursive: true });
const ids = process.argv[3] && process.argv[3] !== 'all' ? process.argv[3].split(',') : undefined, started = Date.now();
const snapshot = await runResearch({ project: which === 'footage' ? footageProject() : websiteProject(), projectDir: out, cacheDir, providers: ids, signal: new AbortController().signal });
const saved = await saveSnapshot(out, snapshot);
console.log(JSON.stringify({ out, ...saved, seconds: Math.round((Date.now() - started) / 100) / 10, mode: snapshot.mode, query: snapshot.query, sources: snapshot.sources.map((s) => [s.id, s.status, s.covers, s.note]), trends: snapshot.trends.map((t) => [t.decision, t.name, t.direction, t.growth, t.fit, t.quality, t.popularity]), limitations: snapshot.limitations }, null, 1));
