import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import * as authController from '../controllers/auth.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const createAuthLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many authentication attempts. Please try again later.',
        },
      });
    },
  });

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});


const updateProfileSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80).optional(),
    email: z.string().trim().email('Valid email is required').max(254).optional(),
    currentPassword: z.string().min(1).max(128).optional(),
  })
  .refine((data) => data.name !== undefined || data.email !== undefined, {
    message: 'At least one profile field must be provided',
  });

const sessionParamsSchema = z.object({
  sessionId: z.string().uuid(),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

export function createAuthRouter() {
  const router = Router();
  const loginLimiter = createAuthLimiter();
  const registerLimiter = createAuthLimiter();

  router.post('/register', registerLimiter, validate({ body: registerSchema }), asyncHandler(authController.register));
  router.post('/login', loginLimiter, validate({ body: loginSchema }), asyncHandler(authController.login));
  router.post('/refresh', asyncHandler(authController.refresh));
  router.post('/logout', asyncHandler(authController.logout));
  router.get('/me', requireAuth, asyncHandler(authController.me));

  router.patch(
    '/profile',
    requireAuth,
    validate({ body: updateProfileSchema }),
    asyncHandler(authController.updateProfile)
  );
  router.get('/sessions', requireAuth, asyncHandler(authController.listSessions));
  router.delete(
    '/sessions/:sessionId',
    requireAuth,
    validate({ params: sessionParamsSchema }),
    asyncHandler(authController.revokeSession)
  );

  router.patch(
    '/password',
    requireAuth,
    validate({ body: changePasswordSchema }),
    asyncHandler(authController.changePassword)
  );

  return router;
}

export const authRouter = createAuthRouter();
