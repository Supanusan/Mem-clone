import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { prisma } from '../config/prisma.js';

const createdUserIds: string[] = [];

function uniqueEmail(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}@example.com`;
}

describe('Auth & Authorization Integration', () => {
  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await prisma.$disconnect();
  });

  it('registers, rejects duplicate email, and validates input', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_reg');

    const bad = await request(app).post('/api/v1/auth/register').send({
      name: 'A',
      email: 'not-an-email',
      password: '123',
    });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Alice',
      email,
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);
    expect(reg.body.data.user.email).toBe(email);
    expect(reg.body.data.user.passwordHash).toBeUndefined();
    expect(reg.headers['set-cookie']).toBeDefined();
    createdUserIds.push(reg.body.data.user.id);

    const dup = await request(app).post('/api/v1/auth/register').send({
      name: 'Alice 2',
      email,
      password: 'Password123!',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('CONFLICT');
  });

  it('enforces login credentials and protects /auth/me', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_login');

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Bob',
      email,
      password: 'Password123!',
    });
    createdUserIds.push(reg.body.data.user.id);

    const wrongPw = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'WrongPassword!',
    });
    expect(wrongPw.status).toBe(401);

    const login = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'Password123!',
    });
    expect(login.status).toBe(200);
    const loginCookies = login.headers['set-cookie'] as unknown as string[];

    const noAuth = await request(app).get('/api/v1/auth/me');
    expect(noAuth.status).toBe(401);

    const badToken = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', 'Bearer invalid.jwt.token');
    expect(badToken.status).toBe(401);

    const me = await request(app)
      .get('/api/v1/auth/me')
      .set('Cookie', loginCookies);
    expect(me.status).toBe(200);
    expect(me.body.data.user.email).toBe(email);
  });

  it('rotates refresh tokens and revokes family on token reuse', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_refresh');

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Carol',
      email,
      password: 'Password123!',
    });
    createdUserIds.push(reg.body.data.user.id);

    const initialCookies = reg.headers['set-cookie'] as unknown as string[];
    const origin = 'http://localhost:5173';

    const ref1 = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookies)
      .set('Origin', origin);
    expect(ref1.status).toBe(200);
    expect(ref1.headers['set-cookie']).toBeDefined();
    const rotatedCookies = ref1.headers['set-cookie'] as unknown as string[];

    const reuseOld = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', initialCookies)
      .set('Origin', origin);
    expect(reuseOld.status).toBe(401);

    const useRotatedAfterReuse = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotatedCookies)
      .set('Origin', origin);
    expect(useRotatedAfterReuse.status).toBe(401);
  });

  it('allows only one concurrent refresh and revokes the rotated token family on reuse', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_refresh_race');

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Concurrent Refresh User',
      email,
      password: 'Password123!',
    });
    expect(reg.status).toBe(201);
    createdUserIds.push(reg.body.data.user.id);

    const initialCookies = reg.headers['set-cookie'] as unknown as string[];
    const origin = 'http://localhost:5173';

    const [first, second] = await Promise.all([
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initialCookies)
        .set('Origin', origin),
      request(app)
        .post('/api/v1/auth/refresh')
        .set('Cookie', initialCookies)
        .set('Origin', origin),
    ]);

    expect([first.status, second.status].filter((status) => status === 200)).toHaveLength(1);
    expect([first.status, second.status].filter((status) => status === 401)).toHaveLength(1);

    const successfulResponse = first.status === 200 ? first : second;
    const rotatedCookies = successfulResponse.headers['set-cookie'] as unknown as string[];

    // A concurrent reuse is treated as token theft/replay, so the replacement
    // token issued by the winning request must also be revoked.
    const rotatedAttempt = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', rotatedCookies)
      .set('Origin', origin);
    expect(rotatedAttempt.status).toBe(401);
  });

  it('changes password, invalidates old sessions, and supports logout', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_pw');

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Dave',
      email,
      password: 'OldPassword123!',
    });
    createdUserIds.push(reg.body.data.user.id);
    const cookies = reg.headers['set-cookie'] as unknown as string[];

    const wrongCur = await request(app)
      .patch('/api/v1/auth/password')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ currentPassword: 'Wrong', newPassword: 'NewPassword123!' });
    expect(wrongCur.status).toBe(400);

    const okPw = await request(app)
      .patch('/api/v1/auth/password')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173')
      .send({ currentPassword: 'OldPassword123!', newPassword: 'NewPassword123!' });
    expect(okPw.status).toBe(200);

    const refAfterPw = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', cookies)
      .set('Origin', 'http://localhost:5173');
    expect(refAfterPw.status).toBe(401);

    const loginNew = await request(app).post('/api/v1/auth/login').send({
      email,
      password: 'NewPassword123!',
    });
    expect(loginNew.status).toBe(200);
    const newCookies = loginNew.headers['set-cookie'] as unknown as string[];

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', newCookies)
      .set('Origin', 'http://localhost:5173');
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.body.data.loggedOut).toBe(true);
  });

  it('updates profile details and manages active sessions', async () => {
    const app = createApp();
    const email = uniqueEmail('auth_settings');
    const password = 'SettingsPassword123!';
    const origin = 'http://localhost:5173';

    const reg = await request(app).post('/api/v1/auth/register').send({
      name: 'Settings User',
      email,
      password,
    });
    expect(reg.status).toBe(201);
    createdUserIds.push(reg.body.data.user.id);
    const currentCookies = reg.headers['set-cookie'] as unknown as string[];

    const secondLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Settings integration second device')
      .send({ email, password });
    expect(secondLogin.status).toBe(200);
    const secondCookies = secondLogin.headers['set-cookie'] as unknown as string[];

    const initialSessions = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Cookie', currentCookies);
    expect(initialSessions.status).toBe(200);
    expect(initialSessions.body.data.sessions).toHaveLength(2);

    const currentSession = initialSessions.body.data.sessions.find(
      (session: { isCurrent: boolean }) => session.isCurrent
    );
    const otherSession = initialSessions.body.data.sessions.find(
      (session: { isCurrent: boolean }) => !session.isCurrent
    );
    expect(currentSession).toBeDefined();
    expect(otherSession).toBeDefined();

    const revoked = await request(app)
      .delete(`/api/v1/auth/sessions/${otherSession.id}`)
      .set('Cookie', currentCookies)
      .set('Origin', origin);
    expect(revoked.status).toBe(200);
    expect(revoked.body.data).toEqual({ revoked: true, current: false });

    const revokedRefresh = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', secondCookies)
      .set('Origin', origin);
    expect(revokedRefresh.status).toBe(401);

    const sessionsAfterRevocation = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Cookie', currentCookies);
    expect(sessionsAfterRevocation.body.data.sessions).toHaveLength(1);
    expect(sessionsAfterRevocation.body.data.sessions[0].id).toBe(currentSession.id);

    const thirdLogin = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Settings integration logout device')
      .send({ email, password });
    const thirdCookies = thirdLogin.headers['set-cookie'] as unknown as string[];
    const logoutOtherSession = await request(app)
      .post('/api/v1/auth/logout')
      .set('Cookie', thirdCookies)
      .set('Origin', origin);
    expect(logoutOtherSession.status).toBe(200);

    const sessionsAfterLogout = await request(app)
      .get('/api/v1/auth/sessions')
      .set('Cookie', currentCookies);
    expect(sessionsAfterLogout.body.data.sessions).toHaveLength(1);

    const nameUpdate = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Cookie', currentCookies)
      .set('Origin', origin)
      .send({ name: 'Updated Settings User' });
    expect(nameUpdate.status).toBe(200);
    expect(nameUpdate.body.data.user.name).toBe('Updated Settings User');

    const emailWithoutPassword = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Cookie', currentCookies)
      .set('Origin', origin)
      .send({ email: 'changed_settings@example.com' });
    expect(emailWithoutPassword.status).toBe(400);

    const emailUpdate = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Cookie', currentCookies)
      .set('Origin', origin)
      .send({
        email: 'changed_settings@example.com',
        currentPassword: password,
      });
    expect(emailUpdate.status).toBe(200);
    expect(emailUpdate.body.data.user.email).toBe('changed_settings@example.com');

    const duplicate = await request(app).post('/api/v1/auth/register').send({
      name: 'Another User',
      email: 'duplicate_settings@example.com',
      password,
    });
    expect(duplicate.status).toBe(201);
    createdUserIds.push(duplicate.body.data.user.id);

    const duplicateEmailUpdate = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Cookie', currentCookies)
      .set('Origin', origin)
      .send({
        email: 'duplicate_settings@example.com',
        currentPassword: password,
      });
    expect(duplicateEmailUpdate.status).toBe(409);

    const currentRevoked = await request(app)
      .delete(`/api/v1/auth/sessions/${currentSession.id}`)
      .set('Cookie', currentCookies)
      .set('Origin', origin);
    expect(currentRevoked.status).toBe(200);
    expect(currentRevoked.body.data).toEqual({ revoked: true, current: true });
  });

});
