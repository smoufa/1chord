// Checks a configured provider against the real API: models, streaming, tool calling, reasoning.
// Usage: npm run check-provider [-- <provider-id> [model]]     (reads .env; never prints the key)

import { createProviders, defaultProviderId } from '../server/providers/index.js';
import { runConversation } from '../server/conversation.js';
import { toolDefinitions } from '../server/tools.js';

const providers = createProviders(process.env);
const id = process.argv[2] || defaultProviderId(providers, process.env);
const p = providers.get(id);
if (!p?.configured) {
  console.error(`Provider "${id}" is not configured. ${p?.setupHint || ''}`);
  process.exit(1);
}
const model = process.argv[3] || p.defaultModel;
console.log(`Provider: ${p.name}  ·  model: ${model}\n`);

const results = [];
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push([true, name]);
    console.log(`✔ ${name} (${Date.now() - t0} ms)${detail ? `\n    ${detail}` : ''}`);
  } catch (err) {
    results.push([false, name]);
    console.log(`✖ ${name}: ${err.code ? `[${err.code}] ` : ''}${err.message}`);
  }
}

async function collect(iter) {
  const out = { text: '', reasoning: '', calls: [], chunks: 0 };
  for await (const ev of iter) {
    if (ev.type === 'text') (out.text += ev.text), out.chunks++;
    if (ev.type === 'reasoning') out.reasoning += ev.text;
    if (ev.type === 'tool_calls') out.calls = ev.calls;
  }
  return out;
}

await check('lists models', async () => (await p.listModels()).join(', '));

await check('streams a plain answer', async () => {
  const r = await collect(p.chat({ model, messages: [{ role: 'user', content: 'Name the notes of a C major triad. One short sentence.' }], maxTokens: 400 }));
  if (!r.text.trim()) throw new Error('empty answer');
  return `${r.chunks} text chunks${r.reasoning ? `, ${r.reasoning.length} chars of reasoning` : ', no reasoning output'} → "${r.text.trim().slice(0, 100)}"`;
});

await check('calls a tool when asked for shapes', async () => {
  const r = await collect(
    p.chat({
      model,
      messages: [
        { role: 'system', content: 'You help with guitar chords. Use the tools for chord shapes.' },
        { role: 'user', content: 'How do I play Cmaj7 on guitar?' },
      ],
      tools: toolDefinitions(),
      maxTokens: 600,
    }),
  );
  if (!r.calls.length) throw new Error(`no tool call; answered: "${r.text.trim().slice(0, 120)}"`);
  return r.calls.map((c) => `${c.name}(${c.arguments})`).join(', ');
});

await check('full assistant answer with tools (end to end)', async () => {
  const events = [];
  await runConversation({
    provider: p,
    model,
    messages: [{ role: 'user', content: 'Give me two easy ways to play this chord and say why it sounds dreamy.' }],
    context: { instrument: 'guitar', view: 'explore', chord: 'Cmaj7', chordName: 'Major 7' },
    signal: AbortSignal.timeout(120_000),
    send: (event, data) => events.push({ event, data }),
  });
  const tools = events.filter((e) => e.event === 'tool').map((e) => e.data.name);
  const text = events.filter((e) => e.event === 'text').map((e) => e.data.text).join('');
  if (!text.trim()) throw new Error('empty answer');
  return `tools: ${tools.join(', ') || 'none'}${p.supportsTools === false ? ' (fell back to prompt-only)' : ''}\n    ${text.trim().replace(/\n+/g, ' ').slice(0, 300)}…`;
});

const failed = results.filter(([ok]) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed. (Uses up to ~6 requests of the rate limit.)`);
process.exit(failed ? 1 : 0);
