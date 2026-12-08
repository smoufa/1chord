// Provider registry. To add a provider: write a module exporting a factory `(env) => provider`
// (see openai-compatible.js for the interface) and add it to FACTORIES.

import { OpenAICompatibleProvider } from './openai-compatible.js';
import { MockProvider } from './mock.js';

const FACTORIES = {
  // Hetzner Experiments Inference API — https://experiments.hetzner.com/docs/inference
  hetzner: (env, opts) =>
    new OpenAICompatibleProvider({
      id: 'hetzner',
      name: 'Hetzner Inference',
      baseUrl: env.HETZNER_BASE_URL || 'https://inference.hetzner.com/v1',
      apiKey: env.HETZNER_API_KEY || '',
      // The live /models list is authoritative (it changes during the experimental phase);
      // these are only used when it can't be fetched.
      defaultModel: env.HETZNER_MODEL || 'z-ai/glm-5.3-flash',
      models: ['z-ai/glm-5.3-flash', 'z-ai/glm-5.3'],
      setupHint: 'Add HETZNER_API_KEY=… to the .env file next to package.json, then restart `npm start`.',
      ...opts,
    }),

  // Any other OpenAI-compatible endpoint: OpenAI, Ollama (http://localhost:11434/v1), LM Studio, vLLM…
  openai: (env, opts) =>
    new OpenAICompatibleProvider({
      id: 'openai',
      name: env.OPENAI_COMPAT_NAME || 'OpenAI-compatible',
      baseUrl: env.OPENAI_COMPAT_BASE_URL || '',
      apiKey: env.OPENAI_COMPAT_API_KEY || '',
      keyRequired: false, // local servers like Ollama need no key
      defaultModel: env.OPENAI_COMPAT_MODEL || '',
      setupHint: 'Set OPENAI_COMPAT_BASE_URL (and OPENAI_COMPAT_API_KEY / OPENAI_COMPAT_MODEL if needed) in .env.',
      ...opts,
    }),

  mock: (env) => (env.ASSISTANT_ENABLE_MOCK === '1' ? new MockProvider() : null),
};

/**
 * Create all providers. Unconfigured ones are kept (so the UI can show how to set them up),
 * except the mock, which only exists when enabled.
 */
export function createProviders(env = process.env, opts = {}) {
  const providers = new Map();
  for (const [id, make] of Object.entries(FACTORIES)) {
    const p = make(env, opts[id]);
    if (!p) continue;
    // A 1Password reference (op://…) that wasn't resolved means the app wasn't started via `op run`.
    if (typeof p.apiKey === 'string' && p.apiKey.startsWith('op://')) {
      p.apiKey = '';
      p.setupHint = 'The API key in .env is a 1Password reference. Start the app with `npm run start:1password` so 1Password fills it in.';
    }
    providers.set(id, p);
  }
  return providers;
}

/** The provider to use by default: ASSISTANT_PROVIDER if configured, else the first configured one. */
export function defaultProviderId(providers, env = process.env) {
  const wanted = env.ASSISTANT_PROVIDER;
  if (wanted && providers.get(wanted)?.configured) return wanted;
  for (const [id, p] of providers) if (p.configured) return id;
  return providers.keys().next().value;
}
