// Provider for any OpenAI-compatible Chat Completions API (Hetzner, OpenAI, Ollama, LM Studio, vLLM…).
//
// Provider interface (every provider implements this):
//   id, name, configured, defaultModel, setupHint
//   listModels({ signal })            → Promise<string[]>
//   chat({ model, messages, tools, signal, maxTokens, temperature })
//                                     → async iterable of events:
//        { type: 'text', text }        visible answer text (streamed)
//        { type: 'reasoning', text }   the model's thinking, if it exposes it
//        { type: 'tool_calls', calls: [{ id, name, arguments }] }   arguments = JSON string
//        { type: 'done', finishReason, usage }
//   Errors are thrown as ProviderError.

// Embedding, rerank and speech models can't chat: keep them out of the model list.
const NON_CHAT_MODEL = /(^|[/_-])(bge|embed|embedding|rerank|reranker|whisper|tts)([/_-]|$)/i;

export class ProviderError extends Error {
  constructor(message, { status = 0, code = 'provider_error', retryAfter = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export class OpenAICompatibleProvider {
  constructor({
    id,
    name,
    baseUrl,
    apiKey = '',
    keyRequired = true,
    defaultModel = '',
    models = [],
    setupHint = '',
    extraBody = {},
    timeoutMs = 120_000,
    fetchImpl = (...args) => fetch(...args),
  }) {
    Object.assign(this, { id, name, apiKey, keyRequired, defaultModel, setupHint, extraBody, timeoutMs, fetchImpl });
    this.baseUrl = (baseUrl || '').replace(/\/+$/, '');
    this.fallbackModels = models;
    this.modelCache = null;
  }

  get configured() {
    return Boolean(this.baseUrl && (this.apiKey || !this.keyRequired));
  }

  headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.apiKey) h.Authorization = `Bearer ${this.apiKey}`;
    return h;
  }

  async request(path, init, signal) {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    let res;
    try {
      res = await this.fetchImpl(this.baseUrl + path, {
        ...init,
        headers: this.headers(),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (timeout.aborted) throw new ProviderError(`${this.name} did not answer in time.`, { code: 'timeout' });
      throw new ProviderError(`Could not reach ${this.name}: ${err.message}`, { code: 'network' });
    }
    if (!res.ok) throw await errorFromResponse(res, this.name);
    return res;
  }

  async listModels({ signal } = {}) {
    if (this.modelCache && Date.now() - this.modelCache.at < 5 * 60_000) return this.modelCache.models;
    try {
      const res = await this.request('/models', { method: 'GET' }, signal);
      const data = await res.json();
      const models = (data.data || []).map((m) => m.id).filter((id) => id && !NON_CHAT_MODEL.test(id));
      if (models.length) {
        this.modelCache = { at: Date.now(), models };
        return models;
      }
    } catch (err) {
      if (!this.fallbackModels.length) throw err;
    }
    return this.fallbackModels;
  }

  /** The model to use: the requested one, else the default if the provider still offers it, else the first offered. */
  async resolveModel(model) {
    if (model) return model;
    try {
      const list = await this.listModels();
      if (list.length && !list.includes(this.defaultModel)) return list[0];
    } catch {
      /* fall back to the default */
    }
    return this.defaultModel;
  }

  async *chat({ model, messages, tools, signal, maxTokens = 1500, temperature = 0.4 }) {
    const body = {
      model: model || this.defaultModel,
      messages,
      stream: true,
      max_tokens: maxTokens,
      temperature,
      ...this.extraBody,
    };
    if (tools?.length) body.tools = tools;
    const res = await this.request('/chat/completions', { method: 'POST', body: JSON.stringify(body) }, signal);

    const calls = []; // tool calls are streamed in pieces, keyed by index
    const think = new ThinkSplitter();
    let finishReason = null;
    let usage = null;

    for await (const data of sseData(res.body)) {
      if (data === '[DONE]') break;
      let chunk;
      try {
        chunk = JSON.parse(data);
      } catch {
        continue;
      }
      if (chunk.error) throw new ProviderError(chunk.error.message || 'Provider error', { code: 'provider_error' });
      if (chunk.usage) usage = chunk.usage;
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      const delta = choice.delta || choice.message || {};
      const reasoning = delta.reasoning_content ?? delta.reasoning;
      if (reasoning) yield { type: 'reasoning', text: reasoning };
      if (delta.content) yield* think.push(delta.content);
      for (const tc of delta.tool_calls || []) {
        const i = tc.index ?? calls.length;
        calls[i] ??= { id: '', name: '', arguments: '' };
        if (tc.id) calls[i].id = tc.id;
        if (tc.function?.name) calls[i].name += tc.function.name;
        if (tc.function?.arguments) calls[i].arguments += tc.function.arguments;
      }
      if (choice.finish_reason) finishReason = choice.finish_reason;
    }
    yield* think.flush();
    const complete = calls.filter((c) => c && c.name);
    complete.forEach((c, i) => (c.id ||= `call_${i}`));
    if (complete.length) yield { type: 'tool_calls', calls: complete };
    yield { type: 'done', finishReason, usage };
  }
}

async function errorFromResponse(res, name) {
  let message = `${name} returned HTTP ${res.status}`;
  try {
    const text = await res.text();
    const json = JSON.parse(text);
    message = json.error?.message || json.message || message;
  } catch {
    /* keep default */
  }
  if (res.status === 429) {
    const retryAfter = Number(res.headers.get('retry-after')) || null;
    return new ProviderError(`${name} rate limit reached.`, { status: 429, code: 'rate_limited', retryAfter });
  }
  if (res.status === 401 || res.status === 403) {
    const detail = message === `${name} returned HTTP ${res.status}` ? '' : ` ${message}`;
    return new ProviderError(`${name} refused the request (${res.status}).${detail}`, { status: res.status, code: 'auth' });
  }
  return new ProviderError(message, { status: res.status });
}

/** Yield the `data:` payloads of a Server-Sent Events stream. */
export async function* sseData(body) {
  const decoder = new TextDecoder();
  let buffer = '';
  let dataLines = [];
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (line === '') {
        if (dataLines.length) yield dataLines.join('\n');
        dataLines = [];
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).replace(/^ /, ''));
      }
    }
  }
  if (dataLines.length) yield dataLines.join('\n');
}

/**
 * Some models (e.g. Qwen3) put their reasoning inline as <think>…</think>.
 * Splits streamed text into reasoning and visible text, even when tags are cut across chunks.
 */
export class ThinkSplitter {
  constructor() {
    this.inThink = false;
    this.pending = '';
  }

  *push(text) {
    this.pending += text;
    while (this.pending) {
      const tag = this.inThink ? '</think>' : '<think>';
      const at = this.pending.indexOf(tag);
      if (at >= 0) {
        yield* this.emit(this.pending.slice(0, at));
        this.pending = this.pending.slice(at + tag.length);
        this.inThink = !this.inThink;
        continue;
      }
      // Keep a possible partial tag at the end for the next chunk.
      let keep = 0;
      for (let k = Math.min(tag.length - 1, this.pending.length); k > 0; k--) {
        if (tag.startsWith(this.pending.slice(-k))) {
          keep = k;
          break;
        }
      }
      yield* this.emit(this.pending.slice(0, this.pending.length - keep));
      this.pending = this.pending.slice(this.pending.length - keep);
      break;
    }
  }

  *flush() {
    yield* this.emit(this.pending);
    this.pending = '';
  }

  *emit(text) {
    if (text) yield { type: this.inThink ? 'reasoning' : 'text', text };
  }
}
