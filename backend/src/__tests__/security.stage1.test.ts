import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';

const app = createApp();

let user1Token = '';
let user2Token = '';
const createdUserIds: string[] = [];

async function registerTestUser(prefix: string) {
  const email = `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
  const res = await request(app).post('/api/v1/auth/register').send({
    name: prefix,
    email,
    password: 'Password123!',
  });
  expect(res.status).toBe(201);
  createdUserIds.push(res.body.data.user.id);
  return res.body.data.accessToken as string;
}

describe('Stage 1 Security & Cross-User Isolation', () => {
  beforeAll(async () => {
    user1Token = await registerTestUser('sec_u1');
    user2Token = await registerTestUser('sec_u2');
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('blocks SVG and HTML uploads', async () => {
    const svgRes = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), {
        filename: 'xss.svg',
        contentType: 'image/svg+xml',
      });
    expect(svgRes.status).toBe(400);

    const htmlRes = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', Buffer.from('<html><script>alert(1)</script></html>'), {
        filename: 'page.html',
        contentType: 'text/html',
      });
    expect(htmlRes.status).toBe(400);
  });

  it('validates magic bytes and rejects spoofed MIME or script content in text', async () => {
    const spoofedPng = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', Buffer.from('not actually a png'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(spoofedPng.status).toBe(400);

    const scriptTxt = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', Buffer.from('hello <script>alert(1)</script>'), {
        filename: 'note.txt',
        contentType: 'text/plain',
      });
    expect(scriptTxt.status).toBe(400);
  });

  it('sets nosniff, restrictive CSP, and safe Content-Disposition on attachment responses', async () => {
    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const upPng = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', validPng, { filename: 'ok.png', contentType: 'image/png' });
    expect(upPng.status).toBe(201);

    const getPng = await request(app)
      .get(`/api/v1/files/${upPng.body.data.id}/content`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(getPng.status).toBe(200);
    expect(getPng.headers['x-content-type-options']).toBe('nosniff');
    expect(getPng.headers['content-security-policy']).toContain('sandbox');
    expect(getPng.headers['content-disposition']).toMatch(/^inline;/);

    const upTxt = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${user1Token}`)
      .attach('file', Buffer.from('clean plain text'), {
        filename: 'readme.txt',
        contentType: 'text/plain',
      });
    expect(upTxt.status).toBe(201);

    const getTxt = await request(app)
      .get(`/api/v1/files/${upTxt.body.data.id}/content`)
      .set('Authorization', `Bearer ${user1Token}`);
    expect(getTxt.status).toBe(200);
    expect(getTxt.headers['content-disposition']).toMatch(/^attachment;/);

    // Cross-user file access must fail with 404
    const crossRead = await request(app)
      .get(`/api/v1/files/${upPng.body.data.id}/content`)
      .set('Authorization', `Bearer ${user2Token}`);
    expect(crossRead.status).toBe(404);
  });

  it('prevents cross-user folderId assignment in createNote and updateNote', async () => {
    const u2Folder = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ name: 'User2 Private Folder' });
    expect(u2Folder.status).toBe(201);

    const createCross = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'Attempt', folderId: u2Folder.body.data.id });
    expect(createCross.status).toBe(404);

    const u1Note = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ title: 'My Note' });
    expect(u1Note.status).toBe(201);

    const updateCross = await request(app)
      .patch(`/api/v1/notes/${u1Note.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ folderId: u2Folder.body.data.id });
    expect(updateCross.status).toBe(404);
  });

  it('prevents cross-user parentId and circular folder hierarchies in updateFolder', async () => {
    const u2Folder = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user2Token}`)
      .send({ name: 'U2 Parent' });
    const fA = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Folder A' });
    const fB = await request(app)
      .post('/api/v1/folders')
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ name: 'Folder B', parentId: fA.body.data.id });

    // Cross-user parent
    const crossParent = await request(app)
      .patch(`/api/v1/folders/${fA.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ parentId: u2Folder.body.data.id });
    expect(crossParent.status).toBe(404);

    // Circular hierarchy: A -> B -> A
    const cycleRes = await request(app)
      .patch(`/api/v1/folders/${fA.body.data.id}`)
      .set('Authorization', `Bearer ${user1Token}`)
      .send({ parentId: fB.body.data.id });
    expect(cycleRes.status).toBe(400);
  });
});
