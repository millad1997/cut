import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { downloadFile } from '../src/models/download.ts';
import { ensureModel, modelStatus, requireModel } from '../src/models/install.ts';
import { MODELS } from '../src/models/registry.ts';

const body = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 31) % 251)), sha256 = createHash('sha256').update(body).digest('hex');
type Mode = 'ok' | 'drop' | 'stall' | 'changed' | 'missing' | 'no-range';
let server: Server, url: string, dir: string, mode: Mode, requests: string[], served: Buffer;
/** The server hangs up only after the client has kept something. */
let received: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cut-dl-')); mode = 'ok'; requests = []; served = body; received = 0;
  server = createServer((req, res) => {
    requests.push(req.headers.range ?? 'all');
    if (mode === 'missing') { res.writeHead(404).end(); return; }
    const from = mode === 'no-range' ? 0 : Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0), rest = served.subarray(from);
    res.writeHead(from ? 206 : 200, { 'Content-Length': rest.length });
    if (mode === 'drop') { mode = 'ok'; res.write(rest.subarray(0, 100_000)); const t = setInterval(() => { if (received) { clearInterval(t); res.destroy(); } }, 5); } else if (mode === 'stall') { mode = 'ok'; res.write(rest.subarray(0, 50_000)); } else res.end(rest);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/file`;
});
afterEach(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
const get = (o: object = {}, urls = [url]) => downloadFile(urls, join(dir, 'f'), { bytes: body.length, sha256, retryMs: 5, stallMs: 200, ...o });

describe('downloadFile', () => {
  it('continues after a dropped connection instead of starting again', async () => {
    mode = 'drop'; const seen: number[] = [];
    await get({ onProgress: (p: { stage: string; bytes: number }) => { if (p.stage === 'downloading') { seen.push(p.bytes); received = p.bytes; } } });
    expect(readFileSync(join(dir, 'f')).equals(body)).toBe(true);
    expect(requests[0]).toBe('all'); expect(requests[1]).toMatch(/^bytes=[1-9]\d*-$/); expect(seen.at(-1)).toBe(body.length);
    expect(existsSync(join(dir, 'f.part'))).toBe(false);
  });
  it('continues a part left by an earlier session, and notices a silent server', async () => {
    writeFileSync(join(dir, 'f.part'), body.subarray(0, 1234)); mode = 'stall';
    await get();
    expect(requests[0]).toBe('bytes=1234-'); expect(requests).toHaveLength(2);
  });
  it('starts over when the server ignores ranges', async () => {
    writeFileSync(join(dir, 'f.part'), Buffer.alloc(1000, 7)); mode = 'no-range';
    await get(); expect(readFileSync(join(dir, 'f')).equals(body)).toBe(true);
  });
  it('refuses a replaced file unless it was accepted', async () => {
    served = Buffer.from(body); served[5] ^= 1;
    await expect(get()).rejects.toThrow(/not the one CUT was tested with/);
    expect(existsSync(join(dir, 'f'))).toBe(false); expect(existsSync(join(dir, 'f.part'))).toBe(false);
    await get({ acceptChanged: true }); expect(statSync(join(dir, 'f')).size).toBe(body.length);
  });
  it('refuses a file of another size before downloading it', async () => {
    served = body.subarray(0, 1000);
    await expect(get()).rejects.toThrow(/1000 bytes, expected 300000/);
  });
  it('uses the next address when one is gone, and explains when all are', async () => {
    mode = 'missing';
    await expect(get()).rejects.toThrow(/answered 404/); expect(requests).toHaveLength(1);
    mode = 'ok'; await get({}, ['http://127.0.0.1:1/gone', url]);
  });
  it('stops when cancelled and keeps the part', async () => {
    const stop = new AbortController(); mode = 'stall';
    const p = get({ signal: stop.signal, stallMs: 10_000 }); setTimeout(() => stop.abort(), 100);
    await expect(p).rejects.toMatchObject({ name: 'AbortError' }); expect(statSync(join(dir, 'f.part')).size).toBe(50_000);
  });
});

describe('ensureModel', () => {
  const spec = { id: 'test-model', label: 'Test model', purpose: '', licence: 'MIT', licenceUrl: '', tier: 'optional' as const, bytes: 0, sha256: '', urls: [''], archive: 'tar.bz2' as const, files: ['a.txt', 'sub/b.txt'] };
  const before = process.env.CUT_MODELS;
  beforeEach(() => {
    process.env.CUT_MODELS = join(dir, 'models');
    mkdirSync(join(dir, 'src', 'pkg', 'sub'), { recursive: true });
    writeFileSync(join(dir, 'src', 'pkg', 'a.txt'), 'a'); writeFileSync(join(dir, 'src', 'pkg', 'sub', 'b.txt'), 'b');
    expect(spawnSync('tar', ['-cjf', join(dir, 'pkg.tar.bz2'), '-C', join(dir, 'src'), 'pkg']).status).toBe(0);
    served = readFileSync(join(dir, 'pkg.tar.bz2'));
    MODELS.push({ ...spec, bytes: served.length, sha256: createHash('sha256').update(served).digest('hex'), urls: [url] });
  });
  afterEach(() => { MODELS.splice(MODELS.findIndex((m) => m.id === spec.id), 1); if (before === undefined) delete process.env.CUT_MODELS; else process.env.CUT_MODELS = before; });

  it('installs a whole folder, shares one download between callers and does nothing the second time', async () => {
    expect(modelStatus('test-model').state).toBe('missing');
    expect(() => requireModel('test-model')).toThrow(/not installed/);
    const [a, b] = await Promise.all([ensureModel('test-model'), ensureModel('test-model')]);
    expect(a).toBe(b); expect(requests).toHaveLength(1);
    expect(readFileSync(join(a, 'sub/b.txt'), 'utf8')).toBe('b'); expect(modelStatus('test-model').state).toBe('ready');
    await ensureModel('test-model'); expect(requests).toHaveLength(1);
  });
  it('repairs a folder with missing files', async () => {
    mkdirSync(join(dir, 'models', 'test-model'), { recursive: true }); writeFileSync(join(dir, 'models', 'test-model', 'a.txt'), 'old');
    expect(modelStatus('test-model').state).toBe('broken');
    await ensureModel('test-model'); expect(readFileSync(join(dir, 'models/test-model/a.txt'), 'utf8')).toBe('a');
  });
  it('leaves nothing behind when an archive lacks a file', async () => {
    MODELS.at(-1)!.files = ['a.txt', 'gone.onnx'];
    await expect(ensureModel('test-model')).rejects.toThrow(/gone.onnx is missing/); expect(existsSync(join(dir, 'models/test-model'))).toBe(false);
  });
});

it('every model states its licence, size, checksum and source', () => {
  for (const m of MODELS) {
    expect(m.sha256, m.id).toMatch(/^[0-9a-f]{64}$/); expect(m.bytes).toBeGreaterThan(100_000); expect(m.licence).toBeTruthy(); expect(m.licenceUrl).toMatch(/^https:/); expect(m.purpose).toMatch(/\.$/);
    for (const u of m.urls) expect(u).toMatch(/^(https:\/\/(github\.com\/k2-fsa|storage\.googleapis\.com\/mediapipe-models)\/|oci:ai\/)/);
  }
  expect(new Set(MODELS.map((m) => m.id)).size).toBe(MODELS.length);
});
