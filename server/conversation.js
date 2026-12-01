// Runs one assistant answer: builds the prompt, calls the provider, forwards events to the client.

import { ProviderError } from './providers/openai-compatible.js';

/**
 * @param {object} o
 * @param {object} o.provider   provider instance
 * @param {string} o.model
 * @param {Array}  o.messages   [{ role: 'user'|'assistant', content }]
 * @param {object} o.context    snapshot of what the user sees in the app
 * @param {RateLimiter} [o.limiter]
 * @param {AbortSignal} o.signal
 * @param {(event: string, data: object) => void} o.send
 */
export async function runConversation({ provider, model, messages, context, limiter, signal, send }) {
  const convo = [{ role: 'system', content: systemPrompt(context) }, ...messages];
  if (limiter) {
    const ok = await limiter.acquire({ signal, onWait: (s) => send('status', { waiting: s }) });
    if (!ok) {
      if (signal.aborted) return;
      throw new ProviderError(`${provider.name} rate limit reached.`, { code: 'rate_limited', retryAfter: 60 });
    }
  }
  for await (const ev of provider.chat({ model, messages: convo, signal })) {
    if (ev.type === 'text' || ev.type === 'reasoning') send(ev.type, { text: ev.text });
  }
}

function systemPrompt(context) {
  return [
    'You are the music assistant inside 1Chord, a guitar and ukulele chord practice app.',
    'Help with music theory and guitar/ukulele playing. Be concise and practical.',
    context ? `Current app context (JSON): ${JSON.stringify(context)}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
