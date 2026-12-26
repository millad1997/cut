import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { anthropicWriter } from '../src/write/anthropic.ts';
import { writerOptions } from '../src/write/index.ts';
import { localWriterModel } from '../src/write/local.ts';
import { ollamaUrl, ollamaWriter } from '../src/write/ollama.ts';
import { forClaude, forGrammar, mismatches } from '../src/write/schema.ts';

const schema = { type: 'object', additionalProperties: false, required: ['hooks'], properties: { hooks: { type: 'array', items: { type: 'string', maxLength: 20 }, minItems: 2, maxItems: 2 }, mood: { anyOf: [{ const: 'dry' }, { type: 'null' }] } } };
const good = JSON.stringify({ hooks: ['One date.', 'Six friends.'] });
let server: Server, base: string, replies: { status?: number; body: unknown; headers?: Record<string, string> }[], got: { url: string; headers: IncomingHttpHeaders; body: any }[];
beforeEach(async () => {
  replies = []; got = [];
  server = createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    got.push({ url: req.url!, headers: req.headers, body: s ? JSON.parse(s) : null });
    const r = req.url === '/api/tags' ? { body: { models: [{ name: 'nomic-embed-text:latest', size: 9 }, { name: 'tiny:1b', size: 1 }, { name: 'qwen3:8b', size: 5 }] } } : replies.shift()!;
    res.writeHead(('status' in r && r.status) || 200, 'headers' in r ? r.headers : {}).end(typeof r.body === 'string' ? r.body : JSON.stringify(r.body));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { server.closeAllConnections(); server.close(); });

describe('Claude', () => {
  const claude = () => anthropicWriter({ apiKey: 'sk-test', baseUrl: base, retryMs: 1 })!;
  const says = (text: string, stop_reason = 'end_turn') => ({ body: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], stop_reason } });
  it('is marked as leaving the computer and is absent without a key', () => {
    expect(claude()).toMatchObject({ local: false, label: 'Claude (claude-opus-5-6)' });
    const key = process.env.ANTHROPIC_API_KEY; delete process.env.ANTHROPIC_API_KEY;
    try { expect(anthropicWriter()).toBeNull(); } finally { if (key) process.env.ANTHROPIC_API_KEY = key; }
  });
  it('asks for structured output and sends nothing the model refuses', async () => {
    replies = [says(good)];
    expect(await claude().json({ system: 'S', prompt: 'P', schema, temperature: 0.8, seed: 4, maxTokens: 100 })).toEqual({ hooks: ['One date.', 'Six friends.'] });
    const { url, headers, body } = got[0];
    expect(url).toBe('/v1/messages'); expect(headers).toMatchObject({ 'x-api-key': 'sk-test', 'anthropic-version': '2026-10-21' });
    expect(body).toMatchObject({ model: 'claude-opus-5-6', system: 'S', messages: [{ role: 'user', content: 'P' }], output_config: { format: { type: 'json_schema' } } });
    for (const k of ['temperature', 'seed', 'top_p', 'tool_choice', 'tools', 'thinking']) expect(body).not.toHaveProperty(k);
    expect(JSON.stringify(body.output_config.format.schema)).not.toMatch(/maxLength|minItems|maxItems/);
  });
  it('checks limits itself and asks once more, saying what was wrong', async () => {
    replies = [says(JSON.stringify({ hooks: ['only one'] })), says(good)];
    await claude().json({ system: '', prompt: 'P', schema });
    expect(got[1].body.messages[0].content).toContain('must have at least 2 items');
  });
  it('waits and retries when overloaded, and explains a bad key at once', async () => {
    replies = [{ status: 529, body: {} }, { status: 429, body: {}, headers: { 'retry-after': '0' } }, says(good)];
    await claude().json({ system: '', prompt: '', schema }); expect(got).toHaveLength(3);
    replies = [{ status: 401, body: { error: { message: 'invalid x-api-key' } } }];
    await expect(claude().json({ system: '', prompt: '', schema })).rejects.toMatchObject({ message: 'The Anthropic API key was not accepted.', hint: expect.stringContaining('ANTHROPIC_API_KEY') }); expect(got).toHaveLength(4);
  });
  it('reports a refusal and does not repeat it; discards an unfinished answer', async () => {
    replies = [{ body: { content: [], stop_reason: 'refusal' } }];
    await expect(claude().json({ system: '', prompt: '', schema })).rejects.toThrow('Claude declined'); expect(got).toHaveLength(1);
    replies = [says('{"hooks":["a"', 'schema_enforcement_failed'), says(good)];
    expect(await claude().json({ system: '', prompt: '', schema })).toBeTruthy();
  });
  it('can be cancelled', async () => {
    const stop = new AbortController(); stop.abort();
    await expect(claude().json({ system: '', prompt: '', schema, signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' }); expect(got).toHaveLength(0);
  });
});

describe('Ollama', () => {
  const lines = (text: string, done_reason = 'stop') => ({ body: `${[...text].map((c) => JSON.stringify({ message: { content: c } })).join('\n')}\n${JSON.stringify({ done: true, done_reason })}\n` });
  it('uses the largest model that writes, with the schema, seed and temperature', async () => {
    replies = [lines(good)];
    const w = (await ollamaWriter(base))!;
    expect(w).toMatchObject({ id: 'ollama:qwen3:8b', local: true });
    expect(await w.json({ system: 'S', prompt: 'P', schema, seed: 4, temperature: 0.2, maxTokens: 50 })).toEqual({ hooks: ['One date.', 'Six friends.'] });
    expect(got[1].body).toMatchObject({ model: 'qwen3:8b', format: schema, options: { seed: 4, temperature: 0.2, num_predict: 50 } });
  });
  it('gives more room after an answer was cut off', async () => {
    replies = [lines('{"hooks":["On', 'length'), lines(good)];
    await (await ollamaWriter(base))!.json({ system: '', prompt: '', schema, maxTokens: 50 });
    expect(got[2].body.options.num_predict).toBe(100);
  });
  it('is null when nothing answers, and knows which addresses are this computer', async () => {
    expect(await ollamaWriter('http://127.0.0.1:1')).toBeNull();
    expect(ollamaUrl({ OLLAMA_HOST: '0.0.0.0' })).toBe('http://127.0.0.1:11434'); expect(ollamaUrl({})).toBe('http://127.0.0.1:11434'); expect(ollamaUrl({ OLLAMA_HOST: 'studio.local:9000' })).toBe('http://studio.local:9000');
  });
});

it('schema checks cover what CUT asks for', () => {
  expect(mismatches(schema, { hooks: ['a', 'b'], mood: null })).toEqual([]);
  expect(mismatches(schema, { hooks: ['a', 'x'.repeat(21)], mood: 'loud' })).toEqual(['the answer.hooks[1] must have at most 20 characters', 'the answer.mood has the wrong form']);
  expect(mismatches(schema, {})).toEqual(['the answer.hooks is missing']);
  expect(mismatches({ $defs: { n: { type: 'integer', minimum: 1 } }, type: 'array', items: { $ref: '#/$defs/n' } }, [1, 0.5, 0])).toEqual(['the answer[1] must be integer', 'the answer[2] must be at least 1']);
  expect(forClaude(schema).properties.hooks).toEqual({ type: 'array', items: { type: 'string', description: 'Must be at most 20 characters.' }, description: 'Must be at least 2 items and at most 2 items.' });
  expect(forGrammar(schema).properties.mood).toEqual({ oneOf: [{ const: 'dry' }, { type: 'null' }] });
});
it('a custom model file must exist', () => {
  process.env.CUT_WRITER_MODEL = '/nowhere/x.gguf';
  try { expect(localWriterModel(48)).toBeNull(); } finally { delete process.env.CUT_WRITER_MODEL; }
});

it('says where the words go for every writer, also for an Ollama on another computer', async () => {
  const before = process.env.OLLAMA_HOST, ollama = async (host: string) => { process.env.OLLAMA_HOST = host; return (await writerOptions()).find((o) => o.id === 'ollama')!; };
  try {
    expect(await ollama(base)).toMatchObject({ local: true, detail: 'Uses qwen3:8b.' });
    expect(await ollama('http://192.0.2.1:9')).toMatchObject({ local: false });
  } finally { if (before === undefined) delete process.env.OLLAMA_HOST; else process.env.OLLAMA_HOST = before; }
});
