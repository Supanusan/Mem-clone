import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import type { AIProvider } from '../services/ai/ai.provider.js';
import { reindexUserNotes } from '../services/search.service.js';

const app = createApp();
let accessToken = '';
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


describe('Stage 5.3 authenticated re-index endpoint', () => {
  beforeAll(async () => {
    const email = `reindex_${Date.now()}@example.com`;
    const response = await request(app).post('/api/v1/auth/register').send({
      name: 'Reindex Test',
      email,
      password: 'Password123!',
    });
    expect(response.status).toBe(201);
    accessToken = getAccessTokenFromCookies(response.headers['set-cookie'] as string[] | undefined);
    createdUserIds.push(response.body.data.user.id);
  });

  afterAll(async () => {
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects unauthenticated re-index requests', async () => {
    const response = await request(app).post('/api/v1/ai/reindex').send({});
    expect(response.status).toBe(401);
  });

  it('validates cursor and note identifiers as UUIDs', async () => {
    const badCursor = await request(app)
      .post('/api/v1/ai/reindex')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ cursor: 'not-a-uuid' });
    expect(badCursor.status).toBe(400);

    const badNoteId = await request(app)
      .post('/api/v1/ai/reindex')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ noteId: 'not-a-uuid' });
    expect(badNoteId.status).toBe(400);
  });


  it('reindexes chunked notes in bounded, resumable batches', async () => {
    const userId = createdUserIds[0]!;
    const notes = await Promise.all(
      Array.from({ length: 3 }, (_, index) =>
        prisma.note.create({
          data: {
            userId,
            title: `Chunked reindex note ${index}`,
            contentMarkdown: `note-${index}-${'x'.repeat(7000)}`,
          },
          select: { id: true },
        })
      )
    );
    const provider: AIProvider = {
      name: 'reindex-test',
      embeddingModel: 'reindex-test-model',
      isConfigured: () => true,
      chat: async () => 'test',
      embed: async () => {
        const vector = new Array<number>(768).fill(0);
        vector[0] = 1;
        return vector;
      },
    };

    const first = await reindexUserNotes(userId, { limit: 2 }, provider);
    expect(first).toEqual({
      processed: 2,
      failed: 0,
      remaining: true,
      nextCursor: expect.any(String),
      complete: false,
    });

    const second = await reindexUserNotes(
      userId,
      { limit: 2, cursor: first.nextCursor! },
      provider
    );
    expect(second).toEqual({
      processed: 1,
      failed: 0,
      remaining: false,
      nextCursor: null,
      complete: true,
    });

    const embeddings = await prisma.noteEmbedding.findMany({
      where: { userId, noteId: { in: notes.map((note) => note.id) } },
      orderBy: [{ noteId: 'asc' }, { chunkIndex: 'asc' }],
    });
    expect(embeddings).toHaveLength(6);
    for (const note of notes) {
      const noteChunks = embeddings.filter((embedding) => embedding.noteId === note.id);
      expect(noteChunks.map((chunk) => chunk.chunkIndex)).toEqual([0, 1]);
      expect(noteChunks.every((chunk) => chunk.provider === provider.name)).toBe(true);
      expect(noteChunks.every((chunk) => chunk.dimension === 768)).toBe(true);
      expect(noteChunks.every((chunk) => chunk.chunkText.length <= 6000)).toBe(true);
    }
  });

  it('rejects invalid batch limits', async () => {
    const response = await request(app)
      .post('/api/v1/ai/reindex')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ limit: 26 });
    expect(response.status).toBe(400);
  });
});
