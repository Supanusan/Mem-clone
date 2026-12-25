import crypto from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import type { AIProvider } from '../services/ai/ai.provider.js';
import {
  indexNoteEmbedding,
  searchNotes,
  validateEmbeddingVector,
} from '../services/search.service.js';

const app = createApp();
let user1Id = '';
let user1Token = '';
let user2Id = '';
let user2Token = '';
const createdUserIds: string[] = [];

function getAccessTokenFromCookies(rawCookies: string[] | string | undefined): string {
  const cookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
  const accessCookie = cookies.find((cookie) => cookie.startsWith('memai_access_token='));
  if (!accessCookie) {
    throw new Error('Registration response did not include the access-token cookie');
  }
  const value = accessCookie.split(';', 1)[0]?.slice('memai_access_token='.length);
  if (!value) {
    throw new Error('Access-token cookie was empty');
  }
  return decodeURIComponent(value);
}


function makeMockProvider(
  name: string,
  embeddingModel: string,
  vectorFactory: (text: string) => number[] | null,
  configured = true
): AIProvider {
  return {
    name,
    embeddingModel,
    isConfigured: () => configured,
    chat: async () => 'mocked',
    embed: async (text: string) => vectorFactory(text),
  };
}

function unitVec(dims: number, activeIndex: number): number[] {
  const vec = new Array<number>(dims).fill(0);
  vec[activeIndex % dims] = 1;
  return vec;
}

describe('Stage 5.1 Flexible Embedding Architecture & Isolation', () => {
  beforeAll(async () => {
    const email1 = `emb_u1_${Date.now()}@example.com`;
    const email2 = `emb_u2_${Date.now()}@example.com`;
    const r1 = await request(app).post('/api/v1/auth/register').send({
      name: 'Emb U1',
      email: email1,
      password: 'Password123!',
    });
    const r2 = await request(app).post('/api/v1/auth/register').send({
      name: 'Emb U2',
      email: email2,
      password: 'Password123!',
    });
    user1Id = r1.body.data.user.id;
    user1Token = getAccessTokenFromCookies(r1.headers['set-cookie'] as string[] | undefined);
    user2Id = r2.body.data.user.id;
    user2Token = getAccessTokenFromCookies(r2.headers['set-cookie'] as string[] | undefined);
    createdUserIds.push(user1Id, user2Id);
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects malformed, empty, zero-magnitude, and non-finite vectors', () => {
    expect(validateEmbeddingVector(null)).toBeNull();
    expect(validateEmbeddingVector([])).toBeNull();
    expect(validateEmbeddingVector([0, 0, 0])).toBeNull();
    expect(validateEmbeddingVector([1, Number.NaN, 0])).toBeNull();
    expect(validateEmbeddingVector([1, Number.POSITIVE_INFINITY, 0])).toBeNull();
    expect(validateEmbeddingVector([1, Number.NEGATIVE_INFINITY, 0])).toBeNull();
    expect(validateEmbeddingVector(new Array(16001).fill(0.1))).toBeNull();
    expect(validateEmbeddingVector([0.5, 0.5])).toEqual([0.5, 0.5]);
  });

  it.each([768, 1024, 1536, 3072])(
    'accepts, stores, and queries valid %i-dimensional embeddings',
    async (dims) => {
      const note = await request(app)
        .post('/api/v1/notes')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({
          title: `Note ${dims}d`,
          contentMarkdown: `Semantic content for ${dims} dimensions`,
        });
      const noteId = note.body.data.id as string;

      const provider = makeMockProvider(
        'mock-provider',
        `model-${dims}`,
        () => unitVec(dims, 0)
      );

      const ok = await indexNoteEmbedding(user1Id, noteId, provider);
      expect(ok).toBe(true);

      const stored = await prisma.noteEmbedding.findFirst({
        where: { noteId, userId: user1Id },
      });
      expect(stored?.provider).toBe('mock-provider');
      expect(stored?.model).toBe(`model-${dims}`);
      expect(stored?.dimension).toBe(dims);

      const res = await searchNotes(
        user1Id,
        { q: 'unrelated query', mode: 'semantic' },
        provider
      );
      expect(res.semanticUsed).toBe(true);
      expect(res.results.some((r) => r.id === noteId)).toBe(true);
    }
  );

  it('prevents semantic search from mixing models or dimensions', async () => {
    const nGemini = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Gemini 768 Note', contentMarkdown: 'Alpha concept' });
    const nOllama = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Ollama 768 Note', contentMarkdown: 'Beta concept' });
    const nOpenAI = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'OpenAI 1536 Note', contentMarkdown: 'Gamma concept' });

    const gemini768 = makeMockProvider('gemini', 'text-embedding-004', () => unitVec(768, 1));
    const ollama768 = makeMockProvider('ollama', 'nomic-embed-text', () => unitVec(768, 1));
    const openai1536 = makeMockProvider('openai', 'text-embedding-3-small', () => unitVec(1536, 1));

    await indexNoteEmbedding(user1Id, nGemini.body.data.id, gemini768);
    await indexNoteEmbedding(user1Id, nOllama.body.data.id, ollama768);
    await indexNoteEmbedding(user1Id, nOpenAI.body.data.id, openai1536);

    // Querying with Gemini 768 must return ONLY Gemini note, not Ollama 768 or OpenAI 1536
    const geminiRes = await searchNotes(user1Id, { q: 'concept', mode: 'semantic' }, gemini768);
    expect(geminiRes.results.map((r) => r.id)).toEqual([nGemini.body.data.id]);

    // Querying with Ollama 768 must return ONLY Ollama note
    const ollamaRes = await searchNotes(user1Id, { q: 'concept', mode: 'semantic' }, ollama768);
    expect(ollamaRes.results.map((r) => r.id)).toEqual([nOllama.body.data.id]);

    // Querying with OpenAI 1536 must return ONLY OpenAI note
    const openaiRes = await searchNotes(user1Id, { q: 'concept', mode: 'semantic' }, openai1536);
    expect(openaiRes.results.map((r) => r.id)).toEqual([nOpenAI.body.data.id]);
  });

  it('enforces user ownership isolation on semantic search', async () => {
    const u2Note = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ title: 'User 2 Private Vector', contentMarkdown: 'Secret semantic content' });

    const provider = makeMockProvider('openai', 'text-embedding-3-small', () => unitVec(1536, 2));
    await indexNoteEmbedding(user2Id, u2Note.body.data.id, provider);

    const u1Res = await searchNotes(user1Id, { q: 'secret', mode: 'semantic' }, provider);
    expect(u1Res.results.some((r) => r.id === u2Note.body.data.id)).toBe(false);
  });

  it('handles legacy embeddings safely without mixing into active models', async () => {
    const note = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Legacy Vector Note', contentMarkdown: 'Historical data' });
    const noteId = note.body.data.id as string;

    const vecLiteral = `[${unitVec(1536, 3).join(',')}]`;
    await prisma.$executeRaw`
      INSERT INTO note_embeddings (
        id, note_id, user_id, chunk_index, chunk_text, embedding, provider, model, dimension, content_hash, created_at
      )
      VALUES (
        ${crypto.randomUUID()}, ${noteId}, ${user1Id}, 0, 'Historical data',
        ${vecLiteral}::vector, 'openai', 'legacy:openai', 1536, 'legacyhash', NOW()
      )
    `;

    const activeOpenAI = makeMockProvider('openai', 'text-embedding-3-small', () => unitVec(1536, 3));
    const res = await searchNotes(user1Id, { q: 'historical', mode: 'semantic' }, activeOpenAI);
    expect(res.results.some((r) => r.id === noteId)).toBe(false);
  });

  it('preserves full-text search and AI_PROVIDER=none fallback and rejects invalid provider vectors', async () => {
    const note = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Fallback FTS Note',
        contentMarkdown: 'UniqueKeywordStage51 in markdown body',
      });
    const noteId = note.body.data.id as string;

    const badProvider = makeMockProvider('openai', 'bad-model', () => [Number.NaN, 1]);
    expect(await indexNoteEmbedding(user1Id, noteId, badProvider)).toBe(false);

    const noop = makeMockProvider('none', 'none', () => null, false);
    const res = await searchNotes(user1Id, { q: 'UniqueKeywordStage51', mode: 'hybrid' }, noop);
    expect(res.semanticEnabled).toBe(false);
    expect(res.semanticUsed).toBe(false);
    expect(res.results.map((r) => r.id)).toContain(noteId);
  });
});
