import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../server/index.js';
import { createAssistantApi } from '../server/assistant.js';
import { createProviders } from '../server/providers/index.js';
import { ProviderError } from '../server/providers/openai-compatible.js';
import { RateLimiter } from '../server/rate-limit.js';

async function serve(api) {
  const server = createServer(createApp({ api }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Parse an SSE response body into [{ event, data }]. */
async function readEvents(res) {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? 'null');
      return { event, data };
    });
}

const post = (base, body) =>
  fetch(base + '/api/assistant/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const ask = (content = 'Why does add9 sound bright?') => ({ messages: [{ role: 'user', content }] });

test('providers endpoint reports status and setup hints, never the key', async () => {
  const env = { HETZNER_API_KEY: 'super-secret-key' };
  const s = await serve(createAssistantApi(env));
  try {
    const res = await fetch(s.base + '/api/assistant/providers');
    const raw = await res.text();
    assert.ok(!raw.includes('super-secret-key'));
    const data = JSON.parse(raw);
    assert.equal(data.defaultProvider, 'hetzner');
    const hz = data.providers.find((p) => p.id === 'hetzner');
    assert.equal(hz.configured, true);
    assert.equal(hz.defaultModel, 'Qwen/Qwen3.6-35B-A3B-FP8');
    const oa = data.providers.find((p) => p.id === 'openai');
    assert.equal(oa.configured, false);
    assert.match(oa.setupHint, /OPENAI_COMPAT_BASE_URL/);
  } finally {
    s.close();
  }
});

test('chat streams the answer as SSE and ends with done', async () => {
  const s = await serve(createAssistantApi({ ASSISTANT_ENABLE_MOCK: '1' }, { providers: createProviders({ ASSISTANT_ENABLE_MOCK: '1' }) }));
  try {
    const res = await post(s.base, { ...ask(), provider: 'mock', context: { chord: 'Cadd9' } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/event-stream/);
    const events = await readEvents(res);
    assert.equal(events.at(-1).event, 'done');
    const text = events.filter((e) => e.event === 'text').map((e) => e.data.text).join('');
    assert.match(text, /Offline demo/);
  } finally {
    s.close();
  }
});

test('passes messages, model and context to the conversation; trims long histories', async () => {
  let seen;
  const providers = createProviders({ ASSISTANT_ENABLE_MOCK: '1' });
  const run = async (o) => {
    seen = o;
    o.send('text', { text: 'ok' });
  };
  const s = await serve(createAssistantApi({ ASSISTANT_ENABLE_MOCK: '1' }, { providers, run }));
  try {
    const messages = Array.from({ length: 31 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    await (await post(s.base, { messages, provider: 'mock', model: 'mock-1', context: { view: 'explore' } })).text();
    assert.equal(seen.messages.length, 24);
    assert.equal(seen.messages.at(-1).content, 'm30');
    assert.equal(seen.model, 'mock-1');
    assert.deepEqual(seen.context, { view: 'explore' });
  } finally {
    s.close();
  }
});

test('rejects invalid requests and unconfigured providers', async () => {
  const s = await serve(createAssistantApi({}));
  try {
    const bad = [
      {},
      { messages: [] },
      { messages: [{ role: 'system', content: 'x' }] },
      { messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: 'y' }] },
      { messages: [{ role: 'user', content: 'x'.repeat(9000) }] },
      { ...ask(), context: 'nope' },
    ];
    for (const body of bad) assert.equal((await post(s.base, body)).status, 400, JSON.stringify(body).slice(0, 80));
    const res = await post(s.base, { ...ask(), provider: 'hetzner' });
    assert.equal(res.status, 409);
    assert.match((await res.json()).setupHint, /HETZNER_API_KEY/);
    assert.equal((await post(s.base, { ...ask(), provider: 'nope' })).status, 404);
    const raw = await fetch(s.base + '/api/assistant/chat', { method: 'POST', body: '{oops' });
    assert.equal(raw.status, 400);
  } finally {
    s.close();
  }
});

test('provider errors become an error event with code and retry time', async () => {
  const providers = createProviders({ ASSISTANT_ENABLE_MOCK: '1' });
  const run = async () => {
    throw new ProviderError('Hetzner Inference rate limit reached.', { status: 429, code: 'rate_limited', retryAfter: 12 });
  };
  const s = await serve(createAssistantApi({}, { providers, run }));
  try {
    const events = await readEvents(await post(s.base, { ...ask(), provider: 'mock' }));
    assert.deepEqual(events.at(-1), {
      event: 'error',
      data: { code: 'rate_limited', message: 'Hetzner Inference rate limit reached.', retryAfter: 12 },
    });
  } finally {
    s.close();
  }
});

test('unexpected errors are not leaked to the client', async () => {
  const providers = createProviders({ ASSISTANT_ENABLE_MOCK: '1' });
  const run = async () => {
    throw new TypeError('internal detail /home/secret');
  };
  const origError = console.error;
  console.error = () => {};
  const s = await serve(createAssistantApi({}, { providers, run }));
  try {
    const events = await readEvents(await post(s.base, { ...ask(), provider: 'mock' }));
    assert.equal(events.at(-1).data.code, 'internal');
    assert.ok(!JSON.stringify(events).includes('/home/secret'));
  } finally {
    console.error = origError;
    s.close();
  }
});

test('closing the connection aborts the running answer', async () => {
  const providers = createProviders({ ASSISTANT_ENABLE_MOCK: '1' });
  let aborted;
  const finished = new Promise((resolve) => {
    aborted = resolve;
  });
  const run = async ({ signal, send }) => {
    send('text', { text: 'start' });
    await new Promise((resolve) => signal.addEventListener('abort', resolve));
    aborted(true);
  };
  const s = await serve(createAssistantApi({}, { providers, run }));
  try {
    const controller = new AbortController();
    const res = await fetch(s.base + '/api/assistant/chat', {
      method: 'POST',
      body: JSON.stringify({ ...ask(), provider: 'mock' }),
      signal: controller.signal,
    });
    const reader = res.body.getReader();
    await reader.read(); // first event arrived
    controller.abort();
    assert.equal(await Promise.race([finished, new Promise((r) => setTimeout(() => r(false), 2000))]), true);
  } finally {
    s.close();
  }
});

test('rate limiter waits for a free slot within the minute window', async () => {
  let t = 0;
  const waits = [];
  const limiter = new RateLimiter(2, { now: () => t, sleep: async (ms) => (t += ms) });
  assert.equal(await limiter.acquire(), true);
  assert.equal(await limiter.acquire(), true);
  assert.equal(await limiter.acquire({ maxWaitMs: 1000 }), false, 'gives up if the wait is too long');
  t = 45_000;
  assert.equal(await limiter.acquire({ onWait: (s) => waits.push(s) }), true);
  assert.ok(t >= 60_000, 'waited until the first request left the window');
  assert.equal(waits[0], 16);
});
