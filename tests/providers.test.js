import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { OpenAICompatibleProvider, ProviderError, ThinkSplitter } from '../server/providers/openai-compatible.js';
import { createProviders, defaultProviderId } from '../server/providers/index.js';

/** A tiny fake OpenAI-compatible server. `handler(req, body)` returns { status, headers, chunks | json }. */
async function fakeApi(handler) {
  const requests = [];
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ method: req.method, url: req.url, headers: req.headers, body });
    const out = handler(req, body);
    if (out.chunks) {
      res.writeHead(out.status || 200, { 'Content-Type': 'text/event-stream', ...out.headers });
      for (const c of out.chunks) res.write(typeof c === 'string' ? c : `data: ${JSON.stringify(c)}\n\n`);
      res.end('data: [DONE]\n\n');
    } else {
      res.writeHead(out.status || 200, { 'Content-Type': 'application/json', ...out.headers });
      res.end(JSON.stringify(out.json ?? {}));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/v1`, requests, close: () => server.close() };
}

const delta = (d, finish = null) => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });

async function collect(iter) {
  const events = [];
  for await (const e of iter) events.push(e);
  return events;
}

const textOf = (events, type = 'text') => events.filter((e) => e.type === type).map((e) => e.text).join('');

test('streams text, sends auth and model, reports finish reason', async () => {
  const api = await fakeApi(() => ({ chunks: [delta({ role: 'assistant' }), delta({ content: 'Hel' }), delta({ content: 'lo' }), delta({}, 'stop')] }));
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'secret', defaultModel: 'm1' });
    const events = await collect(p.chat({ messages: [{ role: 'user', content: 'hi' }] }));
    assert.equal(textOf(events), 'Hello');
    assert.deepEqual(events.at(-1), { type: 'done', finishReason: 'stop', usage: null });
    const req = api.requests[0];
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer secret');
    assert.equal(req.body.model, 'm1');
    assert.equal(req.body.stream, true);
  } finally {
    api.close();
  }
});

test('assembles tool calls streamed in pieces', async () => {
  const api = await fakeApi(() => ({
    chunks: [
      delta({ tool_calls: [{ index: 0, id: 'c1', type: 'function', function: { name: 'find_voi', arguments: '' } }] }),
      delta({ tool_calls: [{ index: 0, function: { name: 'cings', arguments: '{"chord":' } }] }),
      delta({ tool_calls: [{ index: 0, function: { arguments: '"Cmaj7"}' } }] }),
      delta({ tool_calls: [{ index: 1, id: 'c2', function: { name: 'chord_notes', arguments: '{"chord":"C"}' } }] }),
      delta({}, 'tool_calls'),
    ],
  }));
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k' });
    const tools = [{ type: 'function', function: { name: 'find_voicings', parameters: { type: 'object' } } }];
    const events = await collect(p.chat({ model: 'm', messages: [], tools }));
    const calls = events.find((e) => e.type === 'tool_calls').calls;
    assert.deepEqual(calls, [
      { id: 'c1', name: 'find_voicings', arguments: '{"chord":"Cmaj7"}' },
      { id: 'c2', name: 'chord_notes', arguments: '{"chord":"C"}' },
    ]);
    assert.equal(api.requests[0].body.tools.length, 1);
  } finally {
    api.close();
  }
});

test('separates reasoning: reasoning_content field and inline <think> tags split across chunks', async () => {
  const api = await fakeApi(() => ({
    chunks: [
      delta({ reasoning_content: 'plan…' }),
      delta({ content: '<thi' }),
      delta({ content: 'nk>hidden</th' }),
      delta({ content: 'ink>Visible <b>' }),
      // SSE payload split across TCP writes and with CRLF line endings
      'data: {"choices":[{"delta":{"content":" answer"}}]}\r',
      '\n\r\n',
    ],
  }));
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k' });
    const events = await collect(p.chat({ model: 'm', messages: [] }));
    assert.equal(textOf(events, 'reasoning'), 'plan…hidden');
    assert.equal(textOf(events), 'Visible <b> answer');
  } finally {
    api.close();
  }
});

test('turns HTTP errors into ProviderError with useful codes', async () => {
  let mode = 429;
  const api = await fakeApi(() =>
    mode === 429
      ? { status: 429, headers: { 'Retry-After': '17' }, json: { error: { message: 'slow down' } } }
      : mode === 401
        ? { status: 401, json: { error: { message: 'bad key' } } }
        : { status: 400, json: { error: { message: 'model not found' } } },
  );
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k' });
    const run = () => collect(p.chat({ model: 'm', messages: [] }));
    await assert.rejects(run, (e) => e instanceof ProviderError && e.code === 'rate_limited' && e.retryAfter === 17);
    mode = 401;
    await assert.rejects(run, (e) => e.code === 'auth' && e.status === 401 && /bad key/.test(e.message));
    mode = 400;
    await assert.rejects(run, (e) => e.status === 400 && /model not found/.test(e.message));
  } finally {
    api.close();
  }
});

test('lists models from /models, falls back to the built-in list when unreachable', async () => {
  const api = await fakeApi(() => ({ json: { data: [{ id: 'a' }, { id: 'b' }] } }));
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k', models: ['x'] });
    assert.deepEqual(await p.listModels(), ['a', 'b']);
    await p.listModels();
    assert.equal(api.requests.length, 1, 'model list is cached');
  } finally {
    api.close();
  }
  const offline = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: 'http://127.0.0.1:9/v1', apiKey: 'k', models: ['x'] });
  assert.deepEqual(await offline.listModels(), ['x']);
});

test('hides non-chat models and falls back when the default model is gone', async () => {
  const api = await fakeApi(() => ({ json: { data: [{ id: 'BAAI/bge-m3' }, { id: 'z-ai/glm-5.3-flash' }, { id: 'text-embedding-3-small' }, { id: 'zai-org/GLM-5.3' }] } }));
  try {
    const p = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k', defaultModel: 'Qwen/gone' });
    assert.deepEqual(await p.listModels(), ['z-ai/glm-5.3-flash', 'zai-org/GLM-5.3']);
    assert.equal(await p.resolveModel(), 'z-ai/glm-5.3-flash');
    assert.equal(await p.resolveModel('picked'), 'picked');
    const q = new OpenAICompatibleProvider({ id: 't', name: 'Test', baseUrl: api.url, apiKey: 'k', defaultModel: 'zai-org/GLM-5.3' });
    assert.equal(await q.resolveModel(), 'zai-org/GLM-5.3');
  } finally {
    api.close();
  }
});

test('ThinkSplitter passes through text without tags unchanged', () => {
  const s = new ThinkSplitter();
  const out = [...s.push('a < b and c <t'), ...s.push('ag>'), ...s.flush()];
  assert.equal(out.map((e) => e.text).join(''), 'a < b and c <tag>');
  assert.ok(out.every((e) => e.type === 'text'));
});

test('registry: Hetzner is always listed; configured providers become the default', () => {
  const none = createProviders({});
  assert.equal(none.get('hetzner').configured, false);
  assert.ok(none.get('hetzner').setupHint.includes('HETZNER_API_KEY'));
  assert.equal(none.has('mock'), false);

  const env = { HETZNER_API_KEY: 'k', OPENAI_COMPAT_BASE_URL: 'http://localhost:11434/v1', ASSISTANT_PROVIDER: 'openai' };
  const ps = createProviders(env);
  assert.equal(ps.get('hetzner').configured, true);
  assert.equal(ps.get('hetzner').baseUrl, 'https://inference.hetzner.com/v1');
  assert.equal(ps.get('openai').configured, true, 'local OpenAI-compatible servers need no key');
  assert.equal(defaultProviderId(ps, env), 'openai');
  assert.equal(defaultProviderId(ps, { ASSISTANT_PROVIDER: 'nope' }), 'hetzner');
  assert.ok(createProviders({ ASSISTANT_ENABLE_MOCK: '1' }).has('mock'));
});

test('an unresolved 1Password reference is not used as a key', () => {
  const hz = createProviders({ HETZNER_API_KEY: 'op://Private/Hetzner/credential' }).get('hetzner');
  assert.equal(hz.configured, false);
  assert.equal(hz.apiKey, '');
  assert.match(hz.setupHint, /npm run start:1password/);
});
