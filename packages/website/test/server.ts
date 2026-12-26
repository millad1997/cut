import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';
import type { AddressInfo } from 'node:net';

const root = join(import.meta.dirname, 'sites');
/** Serves test/sites and records every request that is not a read. */
export async function serveSites(rewrite?: (path: string, html: string) => string): Promise<{ url: string; writes: string[]; close(): Promise<void> }> {
  const writes: string[] = [];
  const server = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
    if (req.method !== 'GET') { writes.push(`${req.method} ${path}`); res.writeHead(204).end(); return; }
    try {
      let body = await readFile(join(root, path.endsWith('/') ? join(path, 'index.html') : path), 'utf8');
      if (rewrite) body = rewrite(path, body);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
    } catch { res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>'); }
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, writes, close: () => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
