import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import multipart from '@fastify/multipart';
import Fastify, { type FastifyInstance } from 'fastify';
import type { App } from './app.ts';
import { stayAwake } from './awake.ts';
import { FileCache } from './cache.ts';
import { defaultHome, DemoSites, lockHome, makeHome, openDatabase, Prefs, whyNot } from './db.ts';
import { describeError, messageOf, UserError } from './errors.ts';
import { EventHub } from './events.ts';
import { ExportShelf } from './exports.ts';
import { JobQueue, type Lane } from './jobs.ts';
import { logTo } from './log.ts';
import { pageRoutes } from './pages.ts';
import { allTasks } from './pipelines/index.ts';
import type { Kit } from './pipelines/shared.ts';
import { pictureRoutes } from './routes/pictures.ts';
import { filmRoutes } from './routes/films.ts';
import { insightsRoutes } from './routes/insights.ts';
import { liveRoutes } from './routes/live.ts';
import { longformRoutes } from './routes/longform.ts';
import { projectRoutes } from './routes/projects.ts';
import { referenceRoutes } from './routes/reference.ts';
import { chatRoutes } from './routes/chat.ts';
import { demoRoutes } from './routes/demo.ts';
import { researchRoutes } from './routes/research.ts';
import { systemRoutes } from './routes/system.ts';
import { voiceRoutes } from './routes/voice.ts';
import { workRoutes } from './routes/work.ts';
import { assertLocalRequest, COMMON_HEADERS } from './security.ts';
import { Services, type ServiceOverrides } from './services.ts';
import { ProjectStore } from './store.ts';
import { Summaries } from './summaries.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
export const DEFAULT_PORT = 4747;

export interface ServerOptions {
  /** Where projects live. Default: CUT_HOME, or ~/CUT. */
  home?: string;
  port?: number;
  /** Replaces packages, or single functions of them. Used by tests. */
  services?: ServiceOverrides;
  /** Origins besides our own that may call the API, for the Vite dev server. */
  allowedOrigins?: string[];
  studioDir?: string; liveDir?: string;
  concurrency?: Partial<Record<Lane, number>>;
  /** How long edits may sit in the journal before the project file is written. */
  saveDelayMs?: number;
  log?(message: string, error?: unknown): void;
}
export interface CutServer { http: FastifyInstance; app: App; home: string; /** Starts answering on 127.0.0.1 and returns the address. */ listen(): Promise<string>; close(): Promise<void> }

/** Builds a server without listening yet, so tests can call it directly. */
export async function createServer(o: ServerOptions = {}): Promise<CutServer> {
  const home = resolve(o.home ?? process.env.CUT_HOME ?? defaultHome());
  const log = o.log ?? logTo(home);
  makeHome(home);
  const unlock = lockHome(home);
  let db: ReturnType<typeof openDatabase>;
  try { db = openDatabase(home); } catch (e) { unlock(); throw whyNot(home, e); }

  const events = new EventHub(), exports = new ExportShelf(), prefs = new Prefs(db), services = new Services(o.services ?? {}, log), cache = new FileCache();
  const store = new ProjectStore({ home, events, demos: new DemoSites(db), saveDelayMs: o.saveDelayMs, log });
  const kit: Kit = { store, services, events, exports, prefs, log };
  const cores = availableParallelism();
  let rest = () => {};
  const jobs = new JobQueue({ db, events, log, onWorking: (working) => { rest(); rest = working ? stayAwake() : () => {}; }, tasks: allTasks(kit), limits: { render: cores >= 10 ? 2 : 1, analysis: 2, light: 3, ...o.concurrency } });

  const http = Fastify({ bodyLimit: 64 * 1024 * 1024, forceCloseConnections: true, routerOptions: { maxParamLength: 2000 } });
  const version = (JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { version: string }).version;
  const app: App = { ...kit, http, home, version, db, jobs, cache };

  // Without a parser for plain text, a form on another site cannot smuggle JSON in as a “simple” request.
  http.removeContentTypeParser('text/plain');
  await http.register(multipart, { limits: { fileSize: 512 * 1024 ** 3, files: 2000, parts: 4000 } });
  const allowedOrigins = new Set([...(o.allowedOrigins ?? []), ...(process.env.CUT_ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean)]);
  http.addHook('onRequest', async (req, reply) => {
    reply.headers(COMMON_HEADERS);
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    assertLocalRequest({ method: req.method, path: req.url, headers: req.headers, allowedOrigins });
  });
  http.setErrorHandler((e, req, reply) => {
    const d = describeError(e);
    const left = (e as NodeJS.ErrnoException).code === 'ECONNRESET' && req.raw.destroyed; // the browser went away, for example in the middle of an upload
    if (d.unexpected && d.status >= 500 && !left) log(`${req.method} ${req.url} failed.`, e);
    return reply.code(d.status).type('application/json').send(JSON.stringify({ error: d.message, ...(d.hint && { hint: d.hint }), ...d.extra }));
  });

  projectRoutes(app, new Summaries(db, store, exports, log));
  workRoutes(app);
  demoRoutes(app);
  pictureRoutes(app);
  systemRoutes(app);
  chatRoutes(app);
  referenceRoutes(app);
  insightsRoutes(app);
  filmRoutes(app);
  longformRoutes(app);
  voiceRoutes(app);
  researchRoutes(app);
  liveRoutes(app, o.liveDir ?? join(REPO, 'apps/live/dist'));
  pageRoutes(http, { studio: o.studioDir ?? join(REPO, 'apps/studio/dist'), live: o.liveDir ?? join(REPO, 'apps/live/dist') });
  jobs.start();
  void store.tidy().catch((e) => log('Tidying up after an interrupted opening failed.', e));

  let closing: Promise<void> | undefined;
  return {
    http, app, home,
    async listen() {
      const port = o.port ?? Number(process.env.CUT_PORT || DEFAULT_PORT);
      try { return await http.listen({ port, host: '127.0.0.1' }); } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EADDRINUSE') throw new UserError(`Port ${port} is already used by another program.`, { hint: 'Close that program, or start CUT with another port, for example CUT_PORT=4848.', cause: e });
        throw e;
      }
    },
    close() {
      closing ??= (async () => {
        events.close();
        // Jobs stop first: what they still write must reach projects that are open.
        await jobs.close();
        await http.close();
        await store.close();
        await services.close().catch((e) => log(`Stopping helpers failed: ${messageOf(e)}`));
        db.close();
        unlock();
      })();
      return closing;
    },
  };
}
