import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';

const app = createApp();
const createdUserIds: string[] = [];

async function registerUser(label: string) {
  const email = `${label}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const response = await request(app).post('/api/v1/auth/register').send({
    name: label,
    email,
    password: 'Password123!',
  });

  expect(response.status).toBe(201);
  createdUserIds.push(response.body.data.user.id);

  // Access tokens are intentionally issued only as HttpOnly cookies, not JSON fields.
  const cookies = response.headers['set-cookie'] as string[] | undefined;
  const accessCookie = cookies?.find((cookie) => cookie.startsWith('memai_access_token='));
  expect(accessCookie).toBeDefined();
  const accessToken = decodeURIComponent(accessCookie!.split(';', 1)[0]!.split('=').slice(1).join('='));

  return { accessToken };
}

describe('Collection update integration', () => {
  afterAll(async () => {
    if (createdUserIds.length) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('allows owners to rename collections, update descriptions, and rejects duplicates or foreign ownership', async () => {
    const owner = await registerUser('collection_owner');
    const otherUser = await registerUser('collection_other');

    const create = await request(app)
      .post('/api/v1/collections')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Reading List', description: 'Initial description' });
    expect(create.status).toBe(201);

    const other = await request(app)
      .post('/api/v1/collections')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Research Notes' });
    expect(other.status).toBe(201);

    const updated = await request(app)
      .patch(`/api/v1/collections/${create.body.data.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Books to Read', description: 'Updated description' });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({
      id: create.body.data.id,
      name: 'Books to Read',
      description: 'Updated description',
    });

    const clearedDescription = await request(app)
      .patch(`/api/v1/collections/${create.body.data.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ description: null });
    expect(clearedDescription.status).toBe(200);
    expect(clearedDescription.body.data.description).toBeNull();

    const duplicateName = await request(app)
      .patch(`/api/v1/collections/${create.body.data.id}`)
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Research Notes' });
    expect(duplicateName.status).toBe(409);

    const foreignUpdate = await request(app)
      .patch(`/api/v1/collections/${create.body.data.id}`)
      .set('Authorization', `Bearer ${otherUser.accessToken}`)
      .send({ name: 'Not Yours' });
    expect(foreignUpdate.status).toBe(404);
  });
});
