import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';

const app = createApp();
let user1Token = '';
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


async function registerUser(prefix: string) {
  const email = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const res = await request(app).post('/api/v1/auth/register').send({
    name: prefix,
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  createdUserIds.push(res.body.data.user.id);
  return getAccessTokenFromCookies(res.headers['set-cookie'] as string[] | undefined);
}

describe('Notes CRUD, Versioning & Isolation Integration', () => {
  beforeAll(async () => {
    user1Token = await registerUser('notes_u1');
    user2Token = await registerUser('notes_u2');
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('creates, updates, versions, restores, archives, trashes, and permanently deletes notes', async () => {
    const created = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'First Note',
        contentMarkdown: '# Version 1\nInitial content',
        tags: ['PKM', 'Architecture'],
        isPinned: true,
        isFavorite: true,
      });
    expect(created.status).toBe(201);
    const noteId = created.body.data.id as string;
    expect(created.body.data.tags.map((t: { name: string }) => t.name).sort()).toEqual([
      'architecture',
      'pkm',
    ]);
    expect(created.body.data.versionCount).toBe(1);

    // Update with explicit version snapshot
    const updated = await request(app)
      .patch(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Updated Note',
        contentMarkdown: '# Version 2\nChanged content',
        saveVersion: true,
      });
    expect(updated.status).toBe(200);
    expect(updated.body.data.versionCount).toBe(2);

    const versions = await request(app)
      .get(`/api/v1/notes/${noteId}/versions`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(versions.status).toBe(200);
    expect(versions.body.data).toHaveLength(2);
    const v1Id = versions.body.data.find((v: { versionNumber: number }) => v.versionNumber === 1).id;

    // Restore version 1
    const restoredV1 = await request(app)
      .post(`/api/v1/notes/${noteId}/versions/${v1Id}/restore`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(restoredV1.status).toBe(200);
    expect(restoredV1.body.data.title).toBe('First Note');

    // Dashboard summary reflects pinned & favorite counts
    const dash = await request(app)
      .get('/api/v1/dashboard')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(dash.status).toBe(200);
    expect(dash.body.data.stats.totalNotes).toBeGreaterThanOrEqual(1);
    expect(dash.body.data.stats.pinnedCount).toBeGreaterThanOrEqual(1);
    expect(dash.body.data.stats.favoriteCount).toBeGreaterThanOrEqual(1);

    // Archive & verify filtering
    await request(app)
      .patch(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ isArchived: true });

    const archivedList = await request(app)
      .get('/api/v1/notes?view=archived')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(archivedList.body.data.some((n: { id: string }) => n.id === noteId)).toBe(true);

    // Soft-delete -> trash -> restore -> permanent delete
    const softDel = await request(app)
      .delete(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(softDel.status).toBe(200);
    expect(softDel.body.data.permanent).toBe(false);

    const trashList = await request(app)
      .get('/api/v1/notes?view=trash')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(trashList.body.data.some((n: { id: string }) => n.id === noteId)).toBe(true);

    const restoreRes = await request(app)
      .post(`/api/v1/notes/${noteId}/restore`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(restoreRes.status).toBe(200);
    expect(restoreRes.body.data.deletedAt).toBeNull();

    const permDel = await request(app)
      .delete(`/api/v1/notes/${noteId}?permanent=true`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(permDel.status).toBe(200);
    expect(permDel.body.data.permanent).toBe(true);

    const afterDel = await request(app)
      .get(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(afterDel.status).toBe(404);
  });

  it('returns lightweight note summaries for lists and dashboard previews', async () => {
    const created = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Payload Optimization Note',
        contentMarkdown: '# Private body\nThis content belongs only in the detail response.',
        contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
        tags: ['performance'],
        isPinned: true,
      });
    expect(created.status).toBe(201);
    const noteId = created.body.data.id as string;

    const list = await request(app)
      .get('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(list.status).toBe(200);
    const listNote = list.body.data.find((note: { id: string }) => note.id === noteId);
    expect(listNote).toMatchObject({
      id: noteId,
      title: 'Payload Optimization Note',
      isPinned: true,
      tags: [expect.objectContaining({ name: 'performance' })],
    });
    expect(listNote).not.toHaveProperty('contentMarkdown');
    expect(listNote).not.toHaveProperty('contentJson');
    expect(listNote).not.toHaveProperty('versionCount');

    const dashboard = await request(app)
      .get('/api/v1/dashboard')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(dashboard.status).toBe(200);
    for (const section of ['pinnedNotes', 'recentNotes', 'recentlyUpdatedNotes']) {
      const summary = dashboard.body.data[section].find((note: { id: string }) => note.id === noteId);
      expect(summary).toBeDefined();
      expect(summary).not.toHaveProperty('contentMarkdown');
      expect(summary).not.toHaveProperty('contentJson');
      expect(summary).not.toHaveProperty('versionCount');
    }

    const detail = await request(app)
      .get(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.contentMarkdown).toContain('This content belongs only');
    expect(detail.body.data.contentJson).toBeDefined();
  });

  it('enforces strict user isolation and validates UUID params', async () => {
    const u1Note = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'User 1 Secret' });
    const noteId = u1Note.body.data.id as string;

    const badUuid = await request(app)
      .get('/api/v1/notes/not-a-uuid')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(badUuid.status).toBe(400);

    const crossGet = await request(app)
      .get(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossGet.status).toBe(404);

    const crossPatch = await request(app)
      .patch(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ title: 'Hacked' });
    expect(crossPatch.status).toBe(404);

    const crossDelete = await request(app)
      .delete(`/api/v1/notes/${noteId}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossDelete.status).toBe(404);

    const crossVersions = await request(app)
      .get(`/api/v1/notes/${noteId}/versions`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossVersions.status).toBe(404);
  });

  it('paginates filtered note lists with total metadata and stable ordering', async () => {
    const tag = `pagination-${Date.now()}`;
    const createdIds: string[] = [];

    for (const title of ['Pagination A', 'Pagination B', 'Pagination C']) {
      const created = await request(app)
        .post('/api/v1/notes')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ title, tags: [tag] });
      expect(created.status).toBe(201);
      createdIds.push(created.body.data.id as string);
    }

    const pageOne = await request(app)
      .get(`/api/v1/notes?tag=${tag}&page=1&limit=2`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.data).toHaveLength(2);
    expect(pageOne.body.meta).toEqual({ page: 1, limit: 2, total: 3 });

    const pageTwo = await request(app)
      .get(`/api/v1/notes?tag=${tag}&page=2&limit=2`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data).toHaveLength(1);
    expect(pageTwo.body.meta).toEqual({ page: 2, limit: 2, total: 3 });

    const allIds = [...pageOne.body.data, ...pageTwo.body.data].map(
      (note: { id: string }) => note.id
    );
    expect(new Set(allIds).size).toBe(3);
    expect(allIds.sort()).toEqual([...createdIds].sort());

    const invalidPage = await request(app)
      .get(`/api/v1/notes?tag=${tag}&page=0`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidPage.status).toBe(400);
  });

});
