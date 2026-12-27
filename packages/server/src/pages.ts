/** Serves the two browser apps. Unknown addresses get the app itself, which shows the right page. */
import { join } from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { notFound, UserError } from './errors.ts';
import { exists, insideFolder, sendFile } from './files.ts';
import { LIVE_CSP, STUDIO_CSP } from './security.ts';

const NOT_BUILT = (what: string) => `<!doctype html><meta charset="utf-8"><title>CUT</title><body style="font:16px/1.5 system-ui;margin:15vh auto;max-width:34em;padding:0 1em"><h1 style="font-size:1.25em">${what} has not been built yet</h1><p>Stop CUT, run <code>npm run build</code> in its folder, then start it again.</p>`;

export function pageRoutes(http: FastifyInstance, dirs: { studio: string; live: string }): void {
  const app = async (req: FastifyRequest, reply: FastifyReply, root: string, rel: string, csp: string, title: string): Promise<FastifyReply> => {
    const index = join(root, 'index.html');
    if (!(await exists(index))) return reply.code(503).type('text/html; charset=utf-8').send(NOT_BUILT(title));
    const wantsPage = !/\.[a-z0-9]{1,8}$/i.test(rel);
    const file = rel && !wantsPage ? await insideFolder(root, rel) : index;
    reply.header('content-security-policy', csp);
    // Vite puts a content hash in asset names, so those can be kept for good; the page itself must always be current.
    return sendFile(req, reply, file, { cache: rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  };
  http.route<{ Params: { '*'?: string } }>({ method: ['GET', 'HEAD'], url: '/live/*', handler: (req, reply) => app(req, reply, dirs.live, req.params['*'] ?? '', LIVE_CSP, 'CUT Live') });
  http.get('/live', (_req, reply) => reply.redirect('/live/'));
  http.route<{ Params: { '*'?: string } }>({ method: ['GET', 'HEAD'], url: '/*', handler: (req, reply) => {
    const rel = req.params['*'] ?? '';
    if (rel === 'api' || rel.startsWith('api/')) throw notFound('That address');
    return app(req, reply, dirs.studio, rel, STUDIO_CSP, 'The studio');
  } });
  http.setNotFoundHandler(() => { throw new UserError('That address was not found.', { status: 404 }); });
}
