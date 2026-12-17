import type { NextFunction, Request, Response } from 'express';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME } from './auth.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getAllowedOrigins(): Set<string> {
  return new Set(
    env.CORS_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  );
}

function extractRequestOrigin(req: Request): string | null {
  const origin = req.get('origin');
  if (origin) return origin.trim();

  const referer = req.get('referer');
  if (referer) {
    try {
      return new URL(referer).origin;
    } catch {
      return null;
    }
  }
  return null;
}

export function csrfProtection(req: Request, _res: Response, next: NextFunction) {
  if (SAFE_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  // Bearer-authenticated requests are not vulnerable to browser cookie CSRF
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return next();
  }

  const hasAuthCookie = Boolean(
    req.cookies?.[ACCESS_COOKIE_NAME] || req.cookies?.[REFRESH_COOKIE_NAME]
  );
  if (!hasAuthCookie) {
    return next();
  }

  const requestOrigin = extractRequestOrigin(req);
  const allowedOrigins = getAllowedOrigins();
  if (!requestOrigin || !allowedOrigins.has(requestOrigin)) {
    return next(ApiError.forbidden('Invalid or missing request origin'));
  }

  next();
}
