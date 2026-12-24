import crypto from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import type { AIProvider } from '../services/ai/ai.provider.js';
import {
  indexNoteEmbedding,
  reindexUserNotes,
  searchNotes,
} from '../services/search.service.js';

const app = createApp();
const createdUserIds: string[] = [];
let user1Id = '';
let user2Id = '';

function unitVector(dimensions: number, x: number, y = 0): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  vector[0] = x;
  vector[1] = y;
  return vector;
}

function mockProvider(embed: AIProvider['embed']): AIProvider {
  return {
    name: 'stage54-provider',
    embeddingModel: 'stage54-model',
    isConfigured: () => true,
    chat: async () => 'test response',
    embed,
  };
}

async function createNote(userId: string, title: string, contentMarkdown = 'Test content', folderId?: string) {
  return prisma.note.create({
    data: {
      userId,
      title,
      contentMarkdown,
      ...(folderId ? { folderId } : {}),
    },
    select: { id: true },
  });
}

async function insertEmbedding(
  userId: string,
  noteId: string,
  chunkIndex: number,
  chunkText: string,
  vector: number[]
) {
  const vectorLiteral = `[${vector.join(',')}]`;
  const contentHash = crypto.createHash('sha256').update(chunkText).digest('hex');
  await prisma.$executeRaw`
    INSERT INTO note_embeddings (
      id, note_id, user_id, chunk_index, chunk_text, embedding,
      provider, model, dimension, content_hash, created_at
    )
    VALUES (
      ${crypto.randomUUID()}, ${noteId}, ${userId}, ${chunkIndex}, ${chunkText},
      ${vectorLiteral}::vector, 'stage54-provider', 'stage54-model',
      ${vector.length}, ${contentHash}, NOW()
    )
  `;
}

describe('Stage 5.4 semantic search and indexing regressions', () => {
  beforeAll(async () => {
    const first = await requestRegister('stage54_user1');
    const second = await requestRegister('stage54_user2');
    user1Id = first;
    user2Id = second;
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  async function requestRegister(prefix: string): Promise<string> {
    const response = await import('supertest').then(({ default: request }) =>
      request(app).post('/api/v1/auth/register').send({
        name: prefix,
        email: `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`,
        password: 'Password123!',
      })
    );
    expect(response.status).toBe(201);
    const id = response.body.data.user.id as string;
    createdUserIds.push(id);
    return id;
  }

  it('aggregates chunk similarity with MAX and returns each note only once', async () => {
    const strongest = await createNote(user1Id, 'Strongest multi-chunk note');
    const runnerUp = await createNote(user1Id, 'Runner-up note');

    // Chunk 0 is weaker, but chunk 1 is an exact match. The note should rank by its best chunk.
    await insertEmbedding(user1Id, strongest.id, 0, 'weaker passage', unitVector(768, 0.8, 0.6));
    await insertEmbedding(user1Id, strongest.id, 1, 'best passage', unitVector(768, 1, 0));
    await insertEmbedding(user1Id, runnerUp.id, 0, 'runner-up passage', unitVector(768, 0.9, Math.sqrt(0.19)));

    const provider = mockProvider(async () => unitVector(768, 1, 0));
    const result = await searchNotes(
      user1Id,
      { q: 'semantic ranking query', mode: 'semantic', limit: 10 },
      provider
    );

    expect(result.semanticUsed).toBe(true);
    expect(result.results.map((note) => note.id)).toEqual([strongest.id, runnerUp.id]);
    expect(result.results.filter((note) => note.id === strongest.id)).toHaveLength(1);
  });

  it('applies folder and tag filters to semantic results', async () => {
    const folder = await prisma.folder.create({
      data: { userId: user1Id, name: 'Semantic filter folder' },
      select: { id: true },
    });
    const included = await createNote(user1Id, 'Included semantic note', 'Included content', folder.id);
    const excluded = await createNote(user1Id, 'Excluded semantic note');
    const tag = await prisma.tag.create({
      data: { userId: user1Id, name: 'semantic-filter' },
      select: { id: true },
    });
    await prisma.noteTag.create({ data: { noteId: included.id, tagId: tag.id } });

    await insertEmbedding(user1Id, included.id, 0, 'included chunk', unitVector(768, 1, 0));
    await insertEmbedding(user1Id, excluded.id, 0, 'excluded chunk', unitVector(768, 1, 0));

    const provider = mockProvider(async () => unitVector(768, 1, 0));
    const byFolder = await searchNotes(
      user1Id,
      { q: 'semantic filter query', mode: 'semantic', folderId: folder.id },
      provider
    );
    expect(byFolder.results.map((note) => note.id)).toEqual([included.id]);

    const byTag = await searchNotes(
      user1Id,
      { q: 'semantic filter query', mode: 'semantic', tag: 'semantic-filter' },
      provider
    );
    expect(byTag.results.map((note) => note.id)).toEqual([included.id]);
  });

  it('does not allow a stale in-flight index to overwrite a newer note snapshot', async () => {
    const note = await createNote(user1Id, 'Concurrent indexing note', 'OLD snapshot');
    let releaseOld!: (vector: number[]) => void;
    let signalOldStarted!: () => void;
    const oldStarted = new Promise<void>((resolve) => {
      signalOldStarted = resolve;
    });
    const oldVector = new Promise<number[]>((resolve) => {
      releaseOld = resolve;
    });

    const provider = mockProvider(async (text) => {
      if (text.includes('OLD snapshot')) {
        signalOldStarted();
        return oldVector;
      }
      return unitVector(768, 1, 0);
    });

    const staleIndex = indexNoteEmbedding(user1Id, note.id, provider);
    await oldStarted;

    await prisma.note.update({
      where: { id: note.id },
      data: { contentMarkdown: 'NEW snapshot' },
    });
    expect(await indexNoteEmbedding(user1Id, note.id, provider)).toBe(true);

    releaseOld(unitVector(768, 0, 1));
    expect(await staleIndex).toBe(false);

    const stored = await prisma.noteEmbedding.findMany({
      where: { noteId: note.id, userId: user1Id },
    });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.chunkText).toContain('NEW snapshot');
  });

  it('removes old chunks rather than partially replacing them when a later chunk embedding fails', async () => {
    const note = await createNote(user1Id, 'Atomic replacement note', 'Original snapshot');
    const workingProvider = mockProvider(async () => unitVector(768, 1, 0));
    expect(await indexNoteEmbedding(user1Id, note.id, workingProvider)).toBe(true);

    await prisma.note.update({
      where: { id: note.id },
      data: { contentMarkdown: 'A'.repeat(6500) },
    });

    let calls = 0;
    const failingProvider = mockProvider(async () => {
      calls += 1;
      return calls === 1 ? unitVector(768, 1, 0) : null;
    });
    expect(await indexNoteEmbedding(user1Id, note.id, failingProvider)).toBe(false);

    const stored = await prisma.noteEmbedding.findMany({
      where: { noteId: note.id, userId: user1Id },
    });
    expect(stored).toHaveLength(0);
  });

  it('does not reindex another user\'s note by noteId', async () => {
    const privateNote = await createNote(user2Id, 'Other user private note');
    const provider = mockProvider(async () => unitVector(768, 1, 0));

    const result = await reindexUserNotes(user1Id, { noteId: privateNote.id }, provider);

    expect(result).toEqual({
      processed: 0,
      failed: 1,
      remaining: false,
      nextCursor: null,
      complete: true,
    });
    const embeddings = await prisma.noteEmbedding.findMany({
      where: { noteId: privateNote.id },
    });
    expect(embeddings).toHaveLength(0);
  });
});
