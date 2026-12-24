import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as searchService from '../services/search.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const searchQuerySchema = z.object({
  q: z.string().optional(),
  tag: z.string().optional(),
  folderId: z.string().uuid().optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  mode: z.enum(['hybrid', 'fulltext', 'semantic']).optional(),
  page: z.coerce.number().int().positive().max(20).optional(),
  limit: z.coerce.number().int().positive().max(50).optional(),
});

export const searchRouter = Router();
searchRouter.use(requireAuth);

searchRouter.get(
  '/',
  validate({ query: searchQuerySchema }),
  asyncHandler(async (req, res) => {
    const data = await searchService.searchNotes(req.user!.id, req.query);
    return sendSuccess(res, data);
  })
);
