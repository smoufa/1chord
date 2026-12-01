// Offline provider for tests and demos. It follows the provider interface (see openai-compatible.js)
// and behaves like a small tool-using model: it looks up the chord in context, then answers.

export class MockProvider {
  constructor({ delayMs = 15 } = {}) {
    this.id = 'mock';
    this.name = 'Offline demo';
    this.configured = true;
    this.defaultModel = 'mock-1';
    this.setupHint = '';
    this.delayMs = delayMs;
  }

  async listModels() {
    return ['mock-1'];
  }

  async *chat({ messages, tools, signal }) {
    const last = messages[messages.length - 1];
    const userText = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
    const chord = /Selected chord: (\S+) \(/.exec(messages[0]?.content || '')?.[1];
    const toolNames = (tools || []).map((t) => t.function.name);

    // First turn: call a tool if the question is about voicings/shapes.
    if (last.role === 'user' && toolNames.includes('find_voicings') && /voicing|shape|play|finger/i.test(userText) && chord) {
      yield { type: 'reasoning', text: 'The user wants shapes; I will look them up.' };
      yield {
        type: 'tool_calls',
        calls: [{ id: 'call_mock_1', name: 'find_voicings', arguments: JSON.stringify({ chord, max: 3 }) }],
      };
      yield { type: 'done', finishReason: 'tool_calls' };
      return;
    }

    const usedTool = last.role === 'tool';
    const answer = chord
      ? `${usedTool ? 'Here are some shapes for' : 'About'} [[${chord}]]:\n\n- Strum it slowly and listen for the **colour note** on top.\n- Compare it with the plain chord to hear what changes.\n\n*Offline demo answer — configure a provider in \`.env\` for real answers.*`
      : 'Hi! Pick a chord and ask me anything about it. *(Offline demo answer.)*';
    for (const word of answer.split(/(?<= )/)) {
      if (signal?.aborted) return;
      await new Promise((r) => setTimeout(r, this.delayMs));
      yield { type: 'text', text: word };
    }
    yield { type: 'done', finishReason: 'stop' };
  }
}
