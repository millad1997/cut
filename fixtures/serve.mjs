// Serves the fixture sites. `serve()` is used by tests; run directly for manual use.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('./sites/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

// Weekends each friend can make. Everyone narrows the field; the last person decides it.
const FREE = { Maya: [1, 2, 4, 5, 6, 8], Theo: [1, 3, 4, 5, 6, 7], Priya: [1, 2, 5, 6, 7], Jonas: [1, 3, 5, 6, 8], Lena: [2, 5, 6, 7] };
const LAST = { one: [1, 3, 5, 8], none: [1, 3, 8], several: [1, 5, 6, 8] };
export function availability(common = 'one') {
  if (!LAST[common]) throw new Error(`Unknown variation "${common}"`);
  return { weekends: ['Jan 9–10', 'Jan 16–17', 'Jan 23–24', 'Jan 30–31', 'Feb 6–7', 'Feb 13–14', 'Feb 20–21', 'Feb 27–28'], people: Object.entries({ ...FREE, Sam: LAST[common] }).map(([name, free]) => ({ name, free })) };
}

/** Starts one site. `set({ common })` changes the data behind the same URL, as a real product update would. */
export async function serve(site, { port = 0, common = 'one' } = {}) {
  const state = { common };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (site === 'commonday' && path === '/availability.json') { res.writeHead(200, { 'content-type': TYPES['.json'], 'cache-control': 'no-store' }); res.end(JSON.stringify(availability(state.common))); return; }
    const file = join(root, site, normalize(path === '/' ? '/index.html' : path));
    try {
      if (!file.startsWith(join(root, site))) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
      res.end(body);
    } catch { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('Not found'); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { url: `http://localhost:${server.address().port}/`, set: (v) => Object.assign(state, v), close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--common');
  const common = i > 0 ? process.argv[i + 1] : 'one';
  for (const [site, port] of [['commonday', 4811], ['shelfmath', 4812], ['nightlibrary', 4813]]) console.log(site.padEnd(14), (await serve(site, { port, common })).url);
}
