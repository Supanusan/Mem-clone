import { env } from '../../config/env.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIProvider {
  readonly name: string;
  readonly embeddingModel: string;
  isConfigured(): boolean;
  chat(messages: ChatMessage[]): Promise<string>;
  embed(text: string): Promise<number[] | null>;
}

class NoopAIProvider implements AIProvider {
  public readonly name = 'none';
  public readonly embeddingModel = 'none';
  isConfigured() {
    return false;
  }
  async chat(): Promise<string> {
    throw new Error('AI provider is not configured');
  }
  async embed(): Promise<number[] | null> {
    return null;
  }
}

class OpenAIProvider implements AIProvider {
  public readonly name = 'openai';
  private readonly apiKey = env.OPENAI_API_KEY;
  private readonly chatModel = env.AI_CHAT_MODEL || 'gpt-4o-mini';
  public readonly embeddingModel = env.AI_EMBEDDING_MODEL || 'text-embedding-3-small';

  isConfigured() {
    return Boolean(this.apiKey);
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.chatModel, messages, temperature: 0.3 }),
    });
    if (!res.ok) throw new Error(`OpenAI chat error (${res.status})`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content?.trim() ?? '';
  }

  async embed(text: string): Promise<number[] | null> {
    const res = await fetch('https://api.openai.com/v1/embeddings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.embeddingModel, input: text.slice(0, 8000) }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { data?: Array<{ embedding?: number[] }> };
    return data.data?.[0]?.embedding ?? null;
  }
}

class GeminiProvider implements AIProvider {
  public readonly name = 'gemini';
  private readonly apiKey = env.GEMINI_API_KEY;
  private readonly chatModel = env.AI_CHAT_MODEL || 'gemini-2.0-flash';
  public readonly embeddingModel = env.AI_EMBEDDING_MODEL || 'text-embedding-004';

  isConfigured() {
    return Boolean(this.apiKey);
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    const systemInstruction = messages
      .filter((m) => m.role === 'system')
      .map((m) => m.content)
      .join('\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.chatModel}:generateContent?key=${this.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(systemInstruction
            ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
            : {}),
          contents,
        }),
      }
    );
    if (!res.ok) throw new Error(`Gemini chat error (${res.status})`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  }

  async embed(text: string): Promise<number[] | null> {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${this.embeddingModel}:embedContent?key=${this.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: { parts: [{ text: text.slice(0, 8000) }] },
        }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: { values?: number[] } };
    return data.embedding?.values ?? null;
  }
}

class OllamaProvider implements AIProvider {
  public readonly name = 'ollama';
  private readonly baseUrl = env.OLLAMA_BASE_URL.replace(/\/$/, '');
  private readonly chatModel = env.AI_CHAT_MODEL || 'llama3.2';
  public readonly embeddingModel = env.AI_EMBEDDING_MODEL || 'nomic-embed-text';

  isConfigured() {
    return Boolean(this.baseUrl);
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.chatModel, messages, stream: false }),
    });
    if (!res.ok) throw new Error(`Ollama chat error (${res.status})`);
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content?.trim() ?? '';
  }

  async embed(text: string): Promise<number[] | null> {
    const res = await fetch(`${this.baseUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.embeddingModel, prompt: text.slice(0, 8000) }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { embedding?: number[] };
    return data.embedding ?? null;
  }
}

export function createAIProvider(): AIProvider {
  switch (env.AI_PROVIDER) {
    case 'openai':
      return new OpenAIProvider();
    case 'gemini':
      return new GeminiProvider();
    case 'ollama':
      return new OllamaProvider();
    default:
      return new NoopAIProvider();
  }
}

export const aiProvider: AIProvider = createAIProvider();
