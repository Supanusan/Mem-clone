import type { Request, Response } from 'express';
import { env } from '../config/env.js';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from '../middleware/auth.js';
import * as authService from '../services/auth.service.js';
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/apiResponse.js';
import { parseDurationMs } from '../utils/jwt.js';

function setAuthCookies(res: Response, accessToken: string, refreshToken: string) {
  const isProd = env.NODE_ENV === 'production';
  const accessMaxAge = parseDurationMs(env.JWT_ACCESS_EXPIRES_IN, 15 * 60 * 1000);
  const refreshMaxAge = parseDurationMs(env.JWT_REFRESH_EXPIRES_IN, 7 * 24 * 60 * 60 * 1000);

  res.cookie(ACCESS_COOKIE_NAME, accessToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: accessMaxAge,
    path: '/',
  });

  res.cookie(REFRESH_COOKIE_NAME, refreshToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: refreshMaxAge,
    path: '/api/v1/auth',
  });
}

function clearAuthCookies(res: Response) {
  res.clearCookie(ACCESS_COOKIE_NAME, { path: '/' });
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/v1/auth' });
}

export async function register(req: Request, res: Response) {
  const result = await authService.registerUser(req.body, req.get('user-agent'));
  setAuthCookies(res, result.accessToken, result.refreshToken);
  return sendSuccess(res, { user: result.user }, 201);
}

export async function login(req: Request, res: Response) {
  const result = await authService.loginUser(req.body, req.get('user-agent'));
  setAuthCookies(res, result.accessToken, result.refreshToken);
  return sendSuccess(res, { user: result.user });
}

export async function refresh(req: Request, res: Response) {
  const rawToken =
    (req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined) ||
    (req.body?.refreshToken as string | undefined);

  if (!rawToken) {
    throw ApiError.unauthorized('Refresh token missing');
  }

  const result = await authService.refreshSession(rawToken, req.get('user-agent'));
  setAuthCookies(res, result.accessToken, result.refreshToken);
  return sendSuccess(res, { user: result.user });
}

export async function logout(req: Request, res: Response) {
  const rawToken =
    (req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined) ||
    (req.body?.refreshToken as string | undefined);

  await authService.logoutSession(rawToken);
  clearAuthCookies(res);
  return sendSuccess(res, { loggedOut: true });
}

export async function me(req: Request, res: Response) {
  const user = await authService.getUserProfile(req.user!.id);
  return sendSuccess(res, { user });
}

export async function changePassword(req: Request, res: Response) {
  await authService.changeUserPassword(
    req.user!.id,
    req.body.currentPassword,
    req.body.newPassword
  );
  clearAuthCookies(res);
  return sendSuccess(res, { passwordUpdated: true });
}


export async function updateProfile(req: Request, res: Response) {
  const user = await authService.updateUserProfile(req.user!.id, req.body);
  return sendSuccess(res, { user });
}

export async function listSessions(req: Request, res: Response) {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const sessions = await authService.getUserSessions(req.user!.id, rawRefreshToken);
  return sendSuccess(res, { sessions });
}

export async function revokeSession(req: Request, res: Response) {
  const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as string | undefined;
  const sessionId = Array.isArray(req.params.sessionId)
    ? req.params.sessionId[0]
    : req.params.sessionId;
  if (!sessionId) {
    throw ApiError.badRequest('Session ID is required');
  }

  const current = await authService.revokeUserSession(
    req.user!.id,
    sessionId,
    rawRefreshToken
  );

  if (current) {
    clearAuthCookies(res);
  }

  return sendSuccess(res, { revoked: true, current });
}
