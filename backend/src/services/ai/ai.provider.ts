import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIProvider {
  readonly name: string;
  readonly embeddingModel: string;
  isConfigured(): boolean;
  checkAvailability?(): Promise<boolean>;
  chat(messages: ChatMessage[]): Promise<string>;
  embed(text: string): Promise<number[] | null>;
}

export interface ProviderOptions {
  apiKey?: string;
  baseUrl?: string;
  chatModel?: string;
  embeddingModel?: string;
  timeoutMs?: number;
  healthTtlMs?: number;
}

function classifyHttpStatus(status: number): string {
  if (status === 401 || status === 403) return 'auth_error';
  if (status === 429) return 'rate_limited';
  if (status >= 400 && status < 500) return 'bad_request';
  if (status >= 500) return 'server_error';
  return 'http_error';
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return err.name === 'TimeoutError' || err.name === 'AbortError';
}

function isValidVector(vec: unknown): vec is number[] {
  return (
    Array.isArray(vec) &&
    vec.length > 0 &&
    vec.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

async function fetchProviderJson<T>(
  provider: string,
  operation: 'chat' | 'embed' | 'health',
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (isTimeoutError(err)) {
      logger.warn({ provider, operation, timeoutMs }, 'AI provider request timed out');
      throw new Error(`${provider} ${operation} timed out after ${timeoutMs}ms`);
    }
    const message = err instanceof Error ? err.message : 'Network error';
    logger.warn({ provider, operation, errMessage: message }, 'AI provider network failure');
    throw new Error(`${provider} ${operation} network failure: ${message}`);
  }

  if (!res.ok) {
    const category = classifyHttpStatus(res.status);
    logger.warn(
      { provider, operation, status: res.status, category },
      'AI provider returned HTTP error'
    );
    throw new Error(`${provider} ${operation} failed with HTTP ${res.status} (${category})`);
  }

  try {
    return (await res.json()) as T;
  } catch {
    logger.warn({ provider, operation, status: res.status }, 'AI provider returned invalid JSON');
    throw new Error(`${provider} ${operation} returned invalid JSON`);
  }
}

export class NoopAIProvider implements AIProvider {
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

export class OpenAIProvider implements AIProvider {
  public readonly name = 'openai';
  private readonly apiKey: string;
  private readonly chatModel: string;
  public readonly embeddingModel: string;
  private readonly timeoutMs: number;

  constructor(opts: ProviderOptions = {}) {
    this.apiKey = opts.apiKey ?? env.OPENAI_API_KEY;
    this.chatModel = opts.chatModel ?? (env.AI_CHAT_MODEL || 'gpt-4o-mini');
    this.embeddingModel = opts.embeddingModel ?? (env.AI_EMBEDDING_MODEL || 'text-embedding-3-small');
    this.timeoutMs = opts.timeoutMs ?? env.AI_TIMEOUT_MS;
  }

  isConfigured() {
    return Boolean(this.apiKey);
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    const data = await fetchProviderJson<{
      choices?: Array<{ message?: { content?: string } }>;
    }>(
      this.name,
      'chat',
      'https://api.openai.com/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({ model: this.chatModel, messages, temperature: 0.3 }),
      },
      this.timeoutMs
    );
    return data.choices?.[0]?.message?.content?.trim() ?? '';
  }

  async embed(text: string): Promise<number[] | null> {
    try {
      const data = await fetchProviderJson<{ data?: Array<{ embedding?: unknown }> }>(
        this.name,
        'embed',
        'https://api.openai.com/v1/embeddings',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
          },
          body: JSON.stringify({ model: this.embeddingModel, input: text.slice(0, 8000) }),
        },
        this.timeoutMs
      );
      const vec = data.data?.[0]?.embedding;
      if (!isValidVector(vec)) {
        logger.warn({ provider: this.name, model: this.embeddingModel }, 'Malformed OpenAI embedding');
        return null;
      }
      return vec;
    } catch {
      return null;
    }
  }
}

export class GeminiProvider implements AIProvider {
  public readonly name = 'gemini';
  private readonly apiKey: string;
  private readonly chatModel: string;
  public readonly embeddingModel: string;
  private readonly timeoutMs: number;

  constructor(opts: ProviderOptions = {}) {
    this.apiKey = opts.apiKey ?? env.GEMINI_API_KEY;
    this.chatModel = opts.chatModel ?? (env.AI_CHAT_MODEL || 'gemini-2.0-flash');
    this.embeddingModel = opts.embeddingModel ?? (env.AI_EMBEDDING_MODEL || 'text-embedding-004');
    this.timeoutMs = opts.timeoutMs ?? env.AI_TIMEOUT_MS;
  }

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

    const data = await fetchProviderJson<{
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    }>(
      this.name,
      'chat',
      `https://generativelanguage.googleapis.com/v1beta/models/${this.chatModel}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          ...(systemInstruction
            ? { systemInstruction: { parts: [{ text: systemInstruction }] } }
            : {}),
          contents,
        }),
      },
      this.timeoutMs
    );
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? '';
  }

  async embed(text: string): Promise<number[] | null> {
    try {
      const data = await fetchProviderJson<{ embedding?: { values?: unknown } }>(
        this.name,
        'embed',
        `https://generativelanguage.googleapis.com/v1beta/models/${this.embeddingModel}:embedContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: JSON.stringify({
            content: { parts: [{ text: text.slice(0, 8000) }] },
          }),
        },
        this.timeoutMs
      );
      const vec = data.embedding?.values;
      if (!isValidVector(vec)) {
        logger.warn({ provider: this.name, model: this.embeddingModel }, 'Malformed Gemini embedding');
        return null;
      }
      return vec;
    } catch {
      return null;
    }
  }
}

export class OllamaProvider implements AIProvider {
  public readonly name = 'ollama';
  private readonly baseUrl: string;
  private readonly chatModel: string;
  public readonly embeddingModel: string;
  private readonly timeoutMs: number;
  private readonly healthTtlMs: number;
  private cachedReachable: boolean | null = null;
  private lastCheckAt = 0;

  constructor(opts: ProviderOptions = {}) {
    const rawUrl = opts.baseUrl ?? env.OLLAMA_BASE_URL;
    this.baseUrl = rawUrl.trim().replace(/\/$/, '');
    this.chatModel = opts.chatModel ?? (env.AI_CHAT_MODEL || 'llama3.2');
    this.embeddingModel = opts.embeddingModel ?? (env.AI_EMBEDDING_MODEL || 'nomic-embed-text');
    this.timeoutMs = opts.timeoutMs ?? env.AI_TIMEOUT_MS;
    this.healthTtlMs = opts.healthTtlMs ?? 30_000;
  }

  private hasValidUrl(): boolean {
    if (!this.baseUrl) return false;
    try {
      const parsed = new URL(this.baseUrl);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  isConfigured(): boolean {
    if (!this.hasValidUrl()) return false;
    if (this.cachedReachable === false && Date.now() - this.lastCheckAt < this.healthTtlMs) {
      return false;
    }
    return true;
  }

  async checkAvailability(): Promise<boolean> {
    if (!this.hasValidUrl()) return false;
    const now = Date.now();
    if (this.cachedReachable !== null && now - this.lastCheckAt < this.healthTtlMs) {
      return this.cachedReachable;
    }

    try {
      await fetchProviderJson<unknown>(
        this.name,
        'health',
        `${this.baseUrl}/api/tags`,
        { method: 'GET' },
        Math.min(this.timeoutMs, 2000)
      );
      this.cachedReachable = true;
      this.lastCheckAt = Date.now();
      return true;
    } catch {
      this.cachedReachable = false;
      this.lastCheckAt = Date.now();
      return false;
    }
  }

  async chat(messages: ChatMessage[]): Promise<string> {
    try {
      const data = await fetchProviderJson<{ message?: { content?: string } }>(
        this.name,
        'chat',
        `${this.baseUrl}/api/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.chatModel, messages, stream: false }),
        },
        this.timeoutMs
      );
      this.cachedReachable = true;
      this.lastCheckAt = Date.now();
      return data.message?.content?.trim() ?? '';
    } catch (err) {
      if (err instanceof Error && (err.message.includes('network failure') || err.message.includes('timed out'))) {
        this.cachedReachable = false;
        this.lastCheckAt = Date.now();
      }
      throw err;
    }
  }

  async embed(text: string): Promise<number[] | null> {
    try {
      const data = await fetchProviderJson<{ embedding?: unknown }>(
        this.name,
        'embed',
        `${this.baseUrl}/api/embeddings`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.embeddingModel, prompt: text.slice(0, 8000) }),
        },
        this.timeoutMs
      );
      this.cachedReachable = true;
      this.lastCheckAt = Date.now();
      if (!isValidVector(data.embedding)) {
        logger.warn({ provider: this.name, model: this.embeddingModel }, 'Malformed Ollama embedding');
        return null;
      }
      return data.embedding;
    } catch (err) {
      if (err instanceof Error && (err.message.includes('network failure') || err.message.includes('timed out'))) {
        this.cachedReachable = false;
        this.lastCheckAt = Date.now();
      }
      return null;
    }
  }
}

export function createAIProvider(
  providerName: string = env.AI_PROVIDER,
  opts: ProviderOptions = {}
): AIProvider {
  switch (providerName) {
    case 'openai':
      return new OpenAIProvider(opts);
    case 'gemini':
      return new GeminiProvider(opts);
    case 'ollama':
      return new OllamaProvider(opts);
    default:
      return new NoopAIProvider();
  }
}

export const aiProvider: AIProvider = createAIProvider();
