import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';

const app = createApp();
let accessToken = '';
const createdUserIds: string[] = [];

describe('Stage 5.3 authenticated re-index endpoint', () => {
  beforeAll(async () => {
    const email = `reindex_${Date.now()}@example.com`;
    const response = await request(app).post('/api/v1/auth/register').send({
      name: 'Reindex Test',
      email,
      password: 'Password123!',
    });
    expect(response.status).toBe(201);
    accessToken = response.body.data.accessToken;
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

  it('rejects invalid batch limits', async () => {
    const response = await request(app)
      .post('/api/v1/ai/reindex')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ limit: 26 });
    expect(response.status).toBe(400);
  });
});
