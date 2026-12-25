import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';

const app = createApp();

let bearerToken = '';
let authCookies: string[] = [];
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


describe('Stage 2 API Security & Reliability', () => {
  beforeAll(async () => {
    const email = `stage2_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Stage2 User',
      email,
      password: 'Password123!',
    });
    expect(res.status).toBe(201);
    createdUserIds.push(res.body.data.user.id);
    bearerToken = getAccessTokenFromCookies(res.headers['set-cookie'] as string[] | undefined);
    const rawCookies = res.headers['set-cookie'];
    authCookies = Array.isArray(rawCookies) ? rawCookies : rawCookies ? [rawCookies] : [];
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects invalid noteId UUIDs with 400 and accepts valid UUIDs on /files', async () => {
    const invalidQuery = await request(app)
      .get('/api/v1/files?noteId=not-a-uuid')
      .set('Authorization', `Bearer ${bearerToken}`);
    expect(invalidQuery.status).toBe(400);
    expect(invalidQuery.body.error.code).toBe('VALIDATION_ERROR');

    const validUuid = '11111111-1111-4111-8111-111111111111';
    const validQuery = await request(app)
      .get(`/api/v1/files?noteId=${validUuid}`)
      .set('Authorization', `Bearer ${bearerToken}`);
    expect(validQuery.status).toBe(200);
    expect(validQuery.body.success).toBe(true);

    const invalidUploadNoteId = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${bearerToken}`)
      .field('noteId', 'invalid-uuid')
      .attach('file', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(invalidUploadNoteId.status).toBe(400);
  });

  it('returns 413 on oversized file uploads and 400 on unexpected Multer field', async () => {
    const oversized = Buffer.alloc(env.MAX_FILE_SIZE_MB * 1024 * 1024 + 1024, 0x41);
    const tooLargeRes = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${bearerToken}`)
      .attach('file', oversized, { filename: 'huge.txt', contentType: 'text/plain' });
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.body.error.code).toBe('PAYLOAD_TOO_LARGE');

    const wrongFieldRes = await request(app)
      .post('/api/v1/files/upload')
      .set('Authorization', `Bearer ${bearerToken}`)
      .attach('wrongField', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(wrongFieldRes.status).toBe(400);
    expect(wrongFieldRes.body.error.code).toBe('UPLOAD_ERROR');
  });

  it('enforces CSRF Origin checks on cookie-authenticated mutations while preserving Bearer auth', async () => {
    // Cookie auth + untrusted Origin -> 403
    const evilOriginRes = await request(app)
      .post('/api/v1/notes')
      .set('Cookie', authCookies)
      .set('Origin', 'https://evil.example')
      .send({ title: 'CSRF Attempt' });
    expect(evilOriginRes.status).toBe(403);

    // Cookie auth + missing Origin -> 403
    const missingOriginRes = await request(app)
      .post('/api/v1/notes')
      .set('Cookie', authCookies)
      .send({ title: 'CSRF Missing Origin' });
    expect(missingOriginRes.status).toBe(403);

    // Cookie auth + allowed Origin -> 201
    const allowedOrigin = env.CORS_ORIGIN.split(',')[0]!.trim();
    const legitCookieRes = await request(app)
      .post('/api/v1/notes')
      .set('Cookie', authCookies)
      .set('Origin', allowedOrigin)
      .send({ title: 'Legit Cookie Note' });
    expect(legitCookieRes.status).toBe(201);

    // Bearer auth without Origin -> 201
    const bearerRes = await request(app)
      .post('/api/v1/notes')
      .set('Authorization', `Bearer ${bearerToken}`)
      .send({ title: 'Legit Bearer Note' });
    expect(bearerRes.status).toBe(201);
  });

  it('enforces strict rate limiting (429) on login and registration without blocking normal APIs', async () => {
    const rateApp = createApp();

    // Exhaust login limiter (20 requests)
    for (let i = 0; i < 20; i++) {
      const res = await request(rateApp)
        .post('/api/v1/auth/login')
        .send({ email: 'nonexistent@example.com', password: 'WrongPassword123!' });
      expect(res.status).toBe(401);
    }

    const blockedLogin = await request(rateApp)
      .post('/api/v1/auth/login')
      .send({ email: 'nonexistent@example.com', password: 'WrongPassword123!' });
    expect(blockedLogin.status).toBe(429);
    expect(blockedLogin.body.error.code).toBe('RATE_LIMITED');

    // Exhaust register limiter (20 requests) with invalid body (still counts against limiter)
    for (let i = 0; i < 20; i++) {
      const res = await request(rateApp)
        .post('/api/v1/auth/register')
        .send({ email: 'bad-email', password: '123' });
      expect(res.status).toBe(400);
    }

    const blockedRegister = await request(rateApp)
      .post('/api/v1/auth/register')
      .send({ email: 'bad-email', password: '123' });
    expect(blockedRegister.status).toBe(429);
    expect(blockedRegister.body.error.code).toBe('RATE_LIMITED');

    // Normal authenticated APIs remain unaffected
    const notesRes = await request(rateApp)
      .get('/api/v1/notes')
      .set('Authorization', `Bearer ${bearerToken}`);
    expect(notesRes.status).toBe(200);
  });
});
