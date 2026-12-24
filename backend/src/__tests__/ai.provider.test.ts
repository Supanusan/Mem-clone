import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../config/logger.js';
import {
  GeminiProvider,
  NoopAIProvider,
  OllamaProvider,
  OpenAIProvider,
  createAIProvider,
} from '../services/ai/ai.provider.js';

const FAKE_GEMINI_KEY = 'AIzaFakeGeminiSecretKey12345';
const FAKE_OPENAI_KEY = 'sk-fake-openai-secret-key-98765';

describe('Stage 5.2 AI Providers Security & Reliability', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('NoopAIProvider', () => {
    it('reports unconfigured, throws on chat, and returns null on embed', async () => {
      const noop = new NoopAIProvider();
      expect(noop.name).toBe('none');
      expect(noop.isConfigured()).toBe(false);
      await expect(noop.chat()).rejects.toThrow('AI provider is not configured');
      expect(await noop.embed()).toBeNull();
      expect(createAIProvider('none')).toBeInstanceOf(NoopAIProvider);
    });
  });

  describe('GeminiProvider', () => {
    it('sends x-goog-api-key header and never puts API key in chat or embed URLs', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'Gemini reply' }] } }],
            }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              embedding: { values: [0.1, 0.2, 0.3] },
            }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const gemini = new GeminiProvider({ apiKey: FAKE_GEMINI_KEY, timeoutMs: 5000 });
      expect(gemini.isConfigured()).toBe(true);

      const chatRes = await gemini.chat([
        { role: 'system', content: 'Be concise' },
        { role: 'user', content: 'Hello' },
      ]);
      expect(chatRes).toBe('Gemini reply');

      const [chatUrl, chatInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(chatUrl).not.toContain(FAKE_GEMINI_KEY);
      expect(chatUrl).not.toContain('key=');
      expect((chatInit.headers as Record<string, string>)['x-goog-api-key']).toBe(FAKE_GEMINI_KEY);
      expect(chatInit.signal).toBeInstanceOf(AbortSignal);

      const embedRes = await gemini.embed('Test embedding');
      expect(embedRes).toEqual([0.1, 0.2, 0.3]);

      const [embedUrl, embedInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(embedUrl).not.toContain(FAKE_GEMINI_KEY);
      expect(embedUrl).not.toContain('key=');
      expect((embedInit.headers as Record<string, string>)['x-goog-api-key']).toBe(FAKE_GEMINI_KEY);
    });

    it('handles HTTP failures safely without leaking API key in errors or logs', async () => {
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue(new Response('Unauthorized', { status: 401 })) as unknown as typeof fetch;

      const gemini = new GeminiProvider({ apiKey: FAKE_GEMINI_KEY });

      let caughtMessage = '';
      try {
        await gemini.chat([{ role: 'user', content: 'Hi' }]);
      } catch (err) {
        caughtMessage = (err as Error).message;
      }

      expect(caughtMessage).toContain('HTTP 401');
      expect(caughtMessage).toContain('auth_error');
      expect(caughtMessage).not.toContain(FAKE_GEMINI_KEY);

      const loggedText = JSON.stringify(warnSpy.mock.calls);
      expect(loggedText).not.toContain(FAKE_GEMINI_KEY);
    });
  });

  describe('OpenAIProvider', () => {
    it('sends Bearer auth and expected payloads for chat and embed', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ choices: [{ message: { content: 'OpenAI reply' } }] }),
            { status: 200 }
          )
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ data: [{ embedding: [0.5, 0.6] }] }),
            { status: 200 }
          )
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const openai = new OpenAIProvider({
        apiKey: FAKE_OPENAI_KEY,
        chatModel: 'gpt-4o-mini',
        embeddingModel: 'text-embedding-3-small',
      });

      expect(await openai.chat([{ role: 'user', content: 'Ping' }])).toBe('OpenAI reply');
      const [chatUrl, chatInit] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(chatUrl).toBe('https://api.openai.com/v1/chat/completions');
      expect((chatInit.headers as Record<string, string>).Authorization).toBe(
        `Bearer ${FAKE_OPENAI_KEY}`
      );
      expect(JSON.parse(chatInit.body as string)).toMatchObject({
        model: 'gpt-4o-mini',
        messages: [{ role: 'user', content: 'Ping' }],
      });

      expect(await openai.embed('Vectorize me')).toEqual([0.5, 0.6]);
      const [embedUrl, embedInit] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(embedUrl).toBe('https://api.openai.com/v1/embeddings');
      expect(JSON.parse(embedInit.body as string)).toEqual({
        model: 'text-embedding-3-small',
        input: 'Vectorize me',
      });
    });

    it('handles HTTP 400/403/429/500, timeouts, invalid JSON, and malformed embeddings safely', async () => {
      const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      const openai = new OpenAIProvider({ apiKey: FAKE_OPENAI_KEY, timeoutMs: 250 });

      for (const status of [400, 403, 429, 502]) {
        globalThis.fetch = vi
          .fn()
          .mockResolvedValueOnce(new Response('err', { status })) as unknown as typeof fetch;
        await expect(openai.chat([{ role: 'user', content: 'hi' }])).rejects.toThrow(
          `HTTP ${status}`
        );
      }

      // Timeout error
      const timeoutErr = new DOMException('Timed out', 'TimeoutError');
      globalThis.fetch = vi.fn().mockRejectedValueOnce(timeoutErr) as unknown as typeof fetch;
      await expect(openai.chat([{ role: 'user', content: 'hi' }])).rejects.toThrow('timed out');

      // Invalid JSON
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(new Response('not-json', { status: 200 })) as unknown as typeof fetch;
      await expect(openai.chat([{ role: 'user', content: 'hi' }])).rejects.toThrow('invalid JSON');

      // Missing / malformed embedding vector -> returns null
      globalThis.fetch = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: [{ embedding: [Number.NaN] }] }), { status: 200 })
        ) as unknown as typeof fetch;
      expect(await openai.embed('test')).toBeNull();

      expect(JSON.stringify(warnSpy.mock.calls)).not.toContain(FAKE_OPENAI_KEY);
    });
  });

  describe('OllamaProvider', () => {
    it('supports custom base URLs for chat and embed', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ message: { content: 'Local LLM' } }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ embedding: [0.1, 0.2] }), { status: 200 })
        );
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const ollama = new OllamaProvider({
        baseUrl: 'http://127.0.0.1:11435/',
        chatModel: 'llama3.2',
        embeddingModel: 'nomic-embed-text',
      });

      expect(await ollama.chat([{ role: 'user', content: 'Hi' }])).toBe('Local LLM');
      expect((fetchMock.mock.calls[0] as [string])[0]).toBe('http://127.0.0.1:11435/api/chat');

      expect(await ollama.embed('Hello')).toEqual([0.1, 0.2]);
      expect((fetchMock.mock.calls[1] as [string])[0]).toBe(
        'http://127.0.0.1:11435/api/embeddings'
      );
    });

    it('caches availability checks and marks unreachable services cleanly', async () => {
      vi.spyOn(logger, 'warn').mockImplementation(() => logger);
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ models: [] }), { status: 200 }));
      globalThis.fetch = fetchMock as unknown as typeof fetch;

      const ollama = new OllamaProvider({
        baseUrl: 'http://localhost:11434',
        healthTtlMs: 30_000,
      });

      expect(await ollama.checkAvailability()).toBe(true);
      // Second call uses cache (no extra fetch)
      expect(await ollama.checkAvailability()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Network failure on embed marks unreachable within TTL
      globalThis.fetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('connect ECONNREFUSED')) as unknown as typeof fetch;
      expect(await ollama.embed('test')).toBeNull();
      expect(ollama.isConfigured()).toBe(false);
    });
  });
});
