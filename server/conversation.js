// Runs one assistant answer: builds the prompt, calls the provider, runs tool calls,
// and forwards events to the client.

import { ProviderError } from './providers/openai-compatible.js';
import { systemPrompt } from './prompt.js';
import { runTool, toolDefinitions } from './tools.js';

const MAX_ROUNDS = 4; // provider requests per answer (Hetzner allows 10 per minute)
const MAX_CALLS_PER_ROUND = 6;
// Reasoning models think before answering; leave room for both (Hetzner: 100k output tokens/min).
const MAX_TOKENS = 6000;

/**
 * @param {object} o
 * @param {object} o.provider   provider instance (see providers/openai-compatible.js)
 * @param {string} o.model
 * @param {Array}  o.messages   [{ role: 'user'|'assistant', content }]
 * @param {object} o.context    snapshot of what the user sees in the app
 * @param {RateLimiter} [o.limiter]
 * @param {AbortSignal} o.signal
 * @param {(event: string, data: object) => void} o.send
 */
export async function runConversation(o) {
  const { provider, model, messages, context, limiter, signal, send, maxRounds = MAX_ROUNDS } = o;
  const useTools = provider.supportsTools !== false;
  const ctx = { instrument: context?.instrument === 'ukulele' ? 'ukulele' : 'guitar' };
  const convo = [{ role: 'system', content: systemPrompt(context, { tools: useTools }) }, ...messages];

  for (let round = 0; round < maxRounds; round++) {
    await takeSlot(provider, limiter, signal, send);
    if (signal.aborted) return;
    // On the last round, offer no tools so the model has to answer.
    const tools = useTools && round < maxRounds - 1 ? toolDefinitions() : undefined;
    let text = '';
    let calls = [];
    let finishReason = null;
    try {
      for await (const ev of provider.chat({ model, messages: convo, tools, signal, maxTokens: MAX_TOKENS })) {
        if (ev.type === 'text') {
          text += ev.text;
          send('text', { text: ev.text });
        } else if (ev.type === 'reasoning') {
          send('reasoning', { text: ev.text });
        } else if (ev.type === 'tool_calls') {
          calls = ev.calls;
        } else if (ev.type === 'done') {
          finishReason = ev.finishReason;
        }
      }
    } catch (err) {
      // Some providers/models reject the `tools` parameter: remember that and answer without tools.
      if (useTools && round === 0 && !text && toolsUnsupported(err)) {
        provider.supportsTools = false;
        send('status', { mode: 'no-tools' });
        return runConversation(o);
      }
      throw err;
    }
    if (!calls.length) {
      if (!text.trim() && finishReason === 'length') {
        throw new ProviderError('The model used up its answer length while thinking. Try again, or ask a narrower question.', { code: 'length' });
      }
      return;
    }

    convo.push({
      role: 'assistant',
      content: text || null,
      tool_calls: calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.arguments } })),
    });
    calls.forEach((c, i) => {
      const out =
        i < MAX_CALLS_PER_ROUND ? runTool(c.name, c.arguments, ctx) : { result: { error: 'Too many tool calls at once' }, error: 'limit' };
      send('tool', { name: c.name, args: parseArgs(c.arguments), ok: !out.error, ui: out.ui || null });
      convo.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(out.result) });
    });
    if (text) send('text', { text: '\n\n' });
  }
}

async function takeSlot(provider, limiter, signal, send) {
  if (!limiter) return;
  const ok = await limiter.acquire({ signal, onWait: (s) => send('status', { waiting: s }) });
  if (!ok && !signal.aborted) {
    throw new ProviderError(`${provider.name} rate limit reached.`, { code: 'rate_limited', retryAfter: 60 });
  }
}

function toolsUnsupported(err) {
  return err instanceof ProviderError && err.status === 400 && /tool|function/i.test(err.message);
}

function parseArgs(raw) {
  try {
    return JSON.parse(raw || '{}');
  } catch {
    return {};
  }
}
