// HTTP routes of the assistant API:
//   GET  /api/assistant/providers          → providers, their status and the default
//   GET  /api/assistant/models?provider=id → model ids of a provider
//   POST /api/assistant/chat               → answer as Server-Sent Events:
//        status {waiting} · reasoning {text} · text {text} · tool {…} · error {code,message,retryAfter} · done {}

import { createProviders, defaultProviderId } from './providers/index.js';
import { runConversation } from './conversation.js';
import { RateLimiter } from './rate-limit.js';

const MAX_BODY = 256 * 1024;
const MAX_MESSAGES = 24;
const MAX_CHARS = 8000;
// Requests per minute allowed by each provider (Hetzner: 10 per API key).
const RATE_LIMITS = { hetzner: 10 };

export function createAssistantApi(env = process.env, { providers = createProviders(env), run = runConversation } = {}) {
  const limiters = new Map([...providers.keys()].map((id) => [id, new RateLimiter(RATE_LIMITS[id] || 0)]));

  const routes = {
    'GET /api/assistant/providers': async (req, res) => {
      json(res, 200, {
        defaultProvider: defaultProviderId(providers, env),
        providers: [...providers.values()].map((p) => ({
          id: p.id,
          name: p.name,
          configured: p.configured,
          defaultModel: p.defaultModel,
          setupHint: p.configured ? '' : p.setupHint,
        })),
      });
    },

    'GET /api/assistant/models': async (req, res, url) => {
      const p = providers.get(url.searchParams.get('provider'));
      if (!p) return json(res, 404, { error: 'Unknown provider' });
      if (!p.configured) return json(res, 409, { error: 'Provider not configured', setupHint: p.setupHint });
      try {
        json(res, 200, { models: await p.listModels() });
      } catch (err) {
        json(res, 502, { error: err.message });
      }
    },

    'POST /api/assistant/chat': async (req, res) => {
      let body;
      try {
        body = JSON.parse(await readBody(req));
      } catch (err) {
        return json(res, 400, { error: err.message === 'too large' ? 'Request too large' : 'Invalid JSON' });
      }
      const problem = validate(body);
      if (problem) return json(res, 400, { error: problem });
      const provider = providers.get(body.provider || defaultProviderId(providers, env));
      if (!provider) return json(res, 404, { error: 'Unknown provider' });
      if (!provider.configured) return json(res, 409, { error: 'Provider not configured', setupHint: provider.setupHint });

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const controller = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });
      const send = (event, data) => {
        if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        await run({
          provider,
          model: (await provider.resolveModel?.(body.model)) || body.model || provider.defaultModel,
          messages: body.messages.slice(-MAX_MESSAGES),
          context: body.context || null,
          limiter: limiters.get(provider.id),
          signal: controller.signal,
          send,
        });
        send('done', {});
      } catch (err) {
        if (!controller.signal.aborted) {
          if (!err.code) console.error(err);
          send('error', {
            code: err.code || 'internal',
            message: err.code ? err.message : 'Something went wrong while answering.',
            retryAfter: err.retryAfter ?? null,
          });
        }
      }
      res.end();
    },
  };

  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return json(res, 404, { error: 'Not found' });
    await route(req, res, url);
  };
}

function validate(body) {
  if (!body || typeof body !== 'object') return 'Body must be an object';
  const { messages, context, provider, model } = body;
  if (!Array.isArray(messages) || !messages.length) return 'messages must be a non-empty array';
  for (const m of messages) {
    if (!m || !['user', 'assistant'].includes(m.role)) return 'Each message needs role user or assistant';
    if (typeof m.content !== 'string' || m.content.length > MAX_CHARS) return `Message content must be a string up to ${MAX_CHARS} characters`;
  }
  if (messages[messages.length - 1].role !== 'user') return 'The last message must be from the user';
  if (context != null && (typeof context !== 'object' || JSON.stringify(context).length > 8000)) return 'Invalid context';
  if (provider != null && typeof provider !== 'string') return 'Invalid provider';
  if (model != null && typeof model !== 'string') return 'Invalid model';
  return null;
}

async function readBody(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new Error('too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
