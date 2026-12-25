import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';
import { syncWikiLinks } from '../services/graph.service.js';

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

describe('Organization, Graph & Search Integration', () => {
  beforeAll(async () => {
    user1Token = await registerUser('org_u1');
    user2Token = await registerUser('org_u2');
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('manages folders, collections, wiki-links, backlinks, and knowledge graph', async () => {
    const parent = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Engineering' });
    expect(parent.status).toBe(201);

    const child = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Architecture', parentId: parent.body.data.id });
    expect(child.status).toBe(201);

    const col = await request(app)
      .post('/api/v1/collections')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Core Specs' });
    expect(col.status).toBe(201);

    // Duplicate collection name rejected with 409
    const dupCol = await request(app)
      .post('/api/v1/collections')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Core Specs' });
    expect(dupCol.status).toBe(409);

    const target = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Distributed Consensus',
        contentMarkdown: 'Raft and Paxos fundamentals.',
        folderId: child.body.data.id,
        tags: ['systems'],
      });
    expect(target.status).toBe(201);

    const source = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Storage Engine Notes',
        contentMarkdown: 'Relies on [[Distributed Consensus]] for replication.',
        tags: ['systems'],
      });
    expect(source.status).toBe(201);

    // Add target note to collection and verify collection filter
    const addCol = await request(app)
      .post(`/api/v1/collections/${col.body.data.id}/notes/${target.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(addCol.status).toBe(200);

    const byCol = await request(app)
      .get(`/api/v1/notes?collectionId=${col.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(byCol.body.data).toHaveLength(1);
    expect(byCol.body.data[0].id).toBe(target.body.data.id);

    // Verify backlinks on target note
    const conn = await request(app)
      .get(`/api/v1/notes/${target.body.data.id}/connections`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(conn.status).toBe(200);
    expect(conn.body.data.backlinks).toHaveLength(1);
    expect(conn.body.data.backlinks[0].id).toBe(source.body.data.id);

    // Verify graph includes nodes and link
    const graph = await request(app)
      .get('/api/v1/graph')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(graph.status).toBe(200);
    expect(graph.body.data.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          source: source.body.data.id,
          target: target.body.data.id,
        }),
      ])
    );

    // Cross-user folder delete rejected with 404
    const crossDelFolder = await request(app)
      .delete(`/api/v1/folders/${child.body.data.id}`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossDelFolder.status).toBe(404);
  });

  it('supports full-text search, tag/folder filters, validation, and user isolation', async () => {
    const folder = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Search Folder' });

    await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Quantum Indexing',
        contentMarkdown: 'Hybrid search combines tsvector ranking with pgvector similarity.',
        folderId: folder.body.data.id,
        tags: ['search'],
      });

    await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({
        title: 'User2 Private Indexing',
        contentMarkdown: 'tsvector secret for user 2 only.',
        tags: ['search'],
      });

    const fts = await request(app)
      .get('/api/v1/search?q=tsvector')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(fts.status).toBe(200);
    expect(fts.body.data.results).toHaveLength(1);
    expect(fts.body.data.results[0].title).toBe('Quantum Indexing');

    const byFolderAndTag = await request(app)
      .get(`/api/v1/search?folderId=${folder.body.data.id}&tag=search`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(byFolderAndTag.status).toBe(200);
    expect(byFolderAndTag.body.data.results).toHaveLength(1);

    const badSearch = await request(app)
      .get('/api/v1/search?folderId=not-a-uuid&limit=999')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(badSearch.status).toBe(400);
    expect(badSearch.body.error.code).toBe('VALIDATION_ERROR');

    // Pagination returns disjoint, deterministically ordered full-text result pages.
    for (const title of ['Pagination Alpha', 'Pagination Beta', 'Pagination Gamma', 'Pagination Delta', 'Pagination Epsilon']) {
      const created = await request(app)
        .post('/api/v1/notes')
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ title, contentMarkdown: 'unique paginationneedle search fixture' });
      expect(created.status).toBe(201);
    }

    const pageOne = await request(app)
      .get('/api/v1/search?q=paginationneedle&mode=fulltext&page=1&limit=2')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(pageOne.status).toBe(200);
    expect(pageOne.body.data.results).toHaveLength(2);
    expect(pageOne.body.data.pagination).toEqual({ page: 1, limit: 2, hasMore: true });

    const pageTwo = await request(app)
      .get('/api/v1/search?q=paginationneedle&mode=fulltext&page=2&limit=2')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(pageTwo.status).toBe(200);
    expect(pageTwo.body.data.results).toHaveLength(2);
    expect(pageTwo.body.data.pagination).toEqual({ page: 2, limit: 2, hasMore: true });
    expect(pageTwo.body.data.results.map((item: { id: string }) => item.id))
      .not.toEqual(expect.arrayContaining(pageOne.body.data.results.map((item: { id: string }) => item.id)));

    const pageThree = await request(app)
      .get('/api/v1/search?q=paginationneedle&mode=fulltext&page=3&limit=2')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(pageThree.body.data.results).toHaveLength(1);
    expect(pageThree.body.data.pagination.hasMore).toBe(false);

    const invalidPage = await request(app)
      .get('/api/v1/search?page=21')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidPage.status).toBe(400);
  });
  it('synchronizes wiki links using matching active titles deterministically and atomically', async () => {
    const userId = createdUserIds[0]!;
    const oldestActiveId = '00000000-0000-4000-8000-000000000301';
    const newerActiveId = '00000000-0000-4000-8000-000000000302';
    const archivedId = '00000000-0000-4000-8000-000000000303';
    const oldest = new Date('2024-01-01T00:00:00.000Z');
    const newer = new Date('2025-01-01T00:00:00.000Z');

    await prisma.note.createMany({
      data: [
        { id: oldestActiveId, userId, title: '  Wiki Target  ', createdAt: oldest, updatedAt: oldest },
        { id: newerActiveId, userId, title: 'Wiki Target', createdAt: newer, updatedAt: newer },
        { id: archivedId, userId, title: 'Wiki Target', isArchived: true, createdAt: new Date('2023-01-01T00:00:00.000Z') },
      ],
    });

    // Add enough unrelated notes to exercise the targeted lookup path without
    // requiring synchronization to load the user's complete note collection.
    await prisma.note.createMany({
      data: Array.from({ length: 100 }, (_, index) => ({
        userId,
        title: `Unrelated wiki candidate ${index}`,
      })),
    });

    const source = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Wiki Link Source',
        contentMarkdown: 'References [[WIKI TARGET]].',
      });
    expect(source.status).toBe(201);

    const initialLinks = await prisma.noteLink.findMany({
      where: { userId, sourceNoteId: source.body.data.id },
    });
    expect(initialLinks).toHaveLength(1);
    expect(initialLinks[0]?.targetNoteId).toBe(oldestActiveId);
    expect(initialLinks[0]?.anchorText).toBe('WIKI TARGET');
    const initialCreatedAt = initialLinks[0]!.createdAt;

    // Re-syncing unchanged Markdown should not rewrite the existing edge.
    const unchanged = await request(app)
      .patch(`/api/v1/notes/${source.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ contentMarkdown: 'References [[WIKI TARGET]].' });
    expect(unchanged.status).toBe(200);
    const unchangedLinks = await prisma.noteLink.findMany({
      where: { userId, sourceNoteId: source.body.data.id },
    });
    expect(unchangedLinks).toHaveLength(1);
    expect(unchangedLinks[0]?.createdAt.getTime()).toBe(initialCreatedAt.getTime());

    const cleared = await request(app)
      .patch(`/api/v1/notes/${source.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ contentMarkdown: 'No wiki links remain.' });
    expect(cleared.status).toBe(200);
    const clearedLinks = await prisma.noteLink.findMany({
      where: { userId, sourceNoteId: source.body.data.id },
    });
    expect(clearedLinks).toHaveLength(0);
  });

  it('never creates wiki-links to another user\'s matching title', async () => {
    const foreignTarget = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ title: 'Private Cross User Target', contentMarkdown: 'Private.' });
    expect(foreignTarget.status).toBe(201);

    const source = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({
        title: 'Cross User Link Source',
        contentMarkdown: 'Attempts [[Private Cross User Target]].',
      });
    expect(source.status).toBe(201);

    const links = await prisma.noteLink.findMany({
      where: { userId: createdUserIds[0], sourceNoteId: source.body.data.id },
    });
    expect(links).toHaveLength(0);
  });

  it('serializes concurrent wiki-link syncs against the latest persisted Markdown', async () => {
    const userId = createdUserIds[0]!;
    const targetA = await prisma.note.create({
      data: { userId, title: 'Concurrent Target A' },
      select: { id: true },
    });
    const targetB = await prisma.note.create({
      data: { userId, title: 'Concurrent Target B' },
      select: { id: true },
    });
    const source = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Concurrent Link Source', contentMarkdown: 'Initial content.' });
    expect(source.status).toBe(201);

    const [updateA, updateB] = await Promise.all([
      request(app)
        .patch(`/api/v1/notes/${source.body.data.id}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ contentMarkdown: 'Latest candidate A [[Concurrent Target A]].' }),
      request(app)
        .patch(`/api/v1/notes/${source.body.data.id}`)
        .set('Authorization', `Bearer ${user1Token}`)
        .send({ contentMarkdown: 'Latest candidate B [[Concurrent Target B]].' }),
    ]);
    expect(updateA.status).toBe(200);
    expect(updateB.status).toBe(200);

    const persisted = await prisma.note.findUniqueOrThrow({
      where: { id: source.body.data.id },
      select: { contentMarkdown: true },
    });
    const links = await prisma.noteLink.findMany({
      where: { userId, sourceNoteId: source.body.data.id },
    });
    const expectedTargetId = persisted.contentMarkdown.includes('[[Concurrent Target A]]')
      ? targetA.id
      : targetB.id;
    expect(links.map((link) => link.targetNoteId)).toEqual([expectedTargetId]);
  });

  it('does not recreate wiki-links for a deleted source note', async () => {
    const source = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Deleted Wiki Source', contentMarkdown: 'No links.' });
    expect(source.status).toBe(201);

    await prisma.note.update({
      where: { id: source.body.data.id },
      data: {
        contentMarkdown: 'Deleted source references [[Should Not Link]].',
        deletedAt: new Date(),
      },
    });
    await syncWikiLinks(createdUserIds[0]!, source.body.data.id);

    const links = await prisma.noteLink.findMany({
      where: { sourceNoteId: source.body.data.id },
    });
    expect(links).toHaveLength(0);
  });

  it('bounds graph nodes and links with deterministic pagination metadata', async () => {
    const userId = createdUserIds[0]!;
    const alphaId = '00000000-0000-4000-8000-000000000101';
    const betaId = '00000000-0000-4000-8000-000000000102';
    const gammaId = '00000000-0000-4000-8000-000000000103';
    const deltaId = '00000000-0000-4000-8000-000000000104';
    const stableUpdatedAt = new Date('2099-01-01T00:00:00.000Z');

    await prisma.note.createMany({
      data: [
        { id: alphaId, userId, title: 'Bounded Graph Alpha', updatedAt: stableUpdatedAt },
        { id: betaId, userId, title: 'Bounded Graph Beta', updatedAt: stableUpdatedAt },
        { id: gammaId, userId, title: 'Bounded Graph Gamma', updatedAt: stableUpdatedAt },
        { id: deltaId, userId, title: 'Bounded Graph Delta', updatedAt: stableUpdatedAt },
      ],
    });
    await prisma.noteLink.createMany({
      data: [
        { userId, sourceNoteId: betaId, targetNoteId: alphaId, anchorText: 'Alpha' },
        { userId, sourceNoteId: gammaId, targetNoteId: alphaId, anchorText: 'Alpha' },
      ],
    });

    const first = await request(app)
      .get('/api/v1/graph?nodeLimit=3&linkLimit=1')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(first.status).toBe(200);
    expect(first.body.data.nodes.map((node: { id: string }) => node.id))
      .toEqual([alphaId, betaId, gammaId]);
    expect(first.body.data.pagination.hasMoreNodes).toBe(true);
    expect(first.body.data.links).toHaveLength(1);
    expect(first.body.data.pagination).toEqual({
      nodeLimit: 3,
      linkLimit: 1,
      hasMoreNodes: true,
      hasMoreLinks: true,
    });

    const second = await request(app)
      .get('/api/v1/graph?nodeLimit=3&linkLimit=1')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(second.body.data.nodes.map((node: { id: string }) => node.id))
      .toEqual(first.body.data.nodes.map((node: { id: string }) => node.id));

    const invalidLimit = await request(app)
      .get('/api/v1/graph?nodeLimit=301')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidLimit.status).toBe(400);

    const otherUserGraph = await request(app)
      .get('/api/v1/graph?nodeLimit=300&linkLimit=5000')
      .set('Authorization', `Bearer ${user2Token}`);
    expect(otherUserGraph.status).toBe(200);
    expect(otherUserGraph.body.data.nodes.map((node: { id: string }) => node.id))
      .not.toEqual(expect.arrayContaining([alphaId, betaId, gammaId]));

    const unauthenticated = await request(app).get('/api/v1/graph');
    expect(unauthenticated.status).toBe(401);

    const invalidLinkLimit = await request(app)
      .get('/api/v1/graph?linkLimit=5001')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidLinkLimit.status).toBe(400);
  });


  it('loads a bounded note neighborhood and enforces note ownership', async () => {
    const userId = createdUserIds[0]!;
    const seedId = '00000000-0000-4000-8000-000000000201';
    const neighborOneId = '00000000-0000-4000-8000-000000000202';
    const neighborTwoId = '00000000-0000-4000-8000-000000000203';
    const archivedNeighborId = '00000000-0000-4000-8000-000000000204';
    const deletedNeighborId = '00000000-0000-4000-8000-000000000205';
    const stableUpdatedAt = new Date('2099-02-01T00:00:00.000Z');

    await prisma.note.createMany({
      data: [
        { id: seedId, userId, title: 'Neighborhood Seed', updatedAt: stableUpdatedAt },
        { id: neighborOneId, userId, title: 'Neighborhood One', updatedAt: stableUpdatedAt },
        { id: neighborTwoId, userId, title: 'Neighborhood Two', updatedAt: stableUpdatedAt },
        { id: archivedNeighborId, userId, title: 'Archived Neighborhood', isArchived: true, updatedAt: stableUpdatedAt },
        { id: deletedNeighborId, userId, title: 'Deleted Neighborhood', deletedAt: stableUpdatedAt, updatedAt: stableUpdatedAt },
      ],
    });
    await prisma.noteLink.createMany({
      data: [
        { userId, sourceNoteId: seedId, targetNoteId: neighborOneId, anchorText: 'One' },
        { userId, sourceNoteId: neighborTwoId, targetNoteId: seedId, anchorText: 'Seed' },
        { userId, sourceNoteId: seedId, targetNoteId: archivedNeighborId, anchorText: 'Archived' },
        { userId, sourceNoteId: deletedNeighborId, targetNoteId: seedId, anchorText: 'Deleted' },
      ],
    });

    const expanded = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood?nodeLimit=1&linkLimit=10`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(expanded.status).toBe(200);
    expect(expanded.body.data.nodes.map((node: { id: string }) => node.id))
      .toContain(seedId);
    expect(expanded.body.data.nodes).toHaveLength(2);
    expect(expanded.body.data.nodes.map((node: { id: string }) => node.id))
      .not.toEqual(expect.arrayContaining([archivedNeighborId, deletedNeighborId]));
    expect(expanded.body.data.links).toHaveLength(1);
    expect(expanded.body.data.pagination).toEqual({
      nodeLimit: 1,
      linkLimit: 10,
      hasMoreNodes: true,
      hasMoreLinks: false,
    });

    const linkLimited = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood?nodeLimit=10&linkLimit=1`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(linkLimited.status).toBe(200);
    expect(linkLimited.body.data.pagination.hasMoreLinks).toBe(true);

    const otherUser = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(otherUser.status).toBe(404);

    const invalidId = await request(app)
      .get('/api/v1/graph/not-a-uuid/neighborhood')
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidId.status).toBe(400);

    const invalidNeighborhoodLimit = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood?nodeLimit=0`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(invalidNeighborhoodLimit.status).toBe(400);

    const unauthenticated = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood`);
    expect(unauthenticated.status).toBe(401);

    await prisma.note.update({ where: { id: seedId }, data: { isArchived: true } });
    const archivedSeed = await request(app)
      .get(`/api/v1/graph/${seedId}/neighborhood`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(archivedSeed.status).toBe(404);
  });

});
