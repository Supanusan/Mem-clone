import { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as aiService from '../services/ai/ai.service.js';
import { reindexUserNotes } from '../services/search.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

const uuidParam = z.object({ id: z.string().uuid() });
const reindexBody = z.object({
  limit: z.coerce.number().int().positive().max(25).optional(),
  cursor: z.string().uuid().optional(),
  noteId: z.string().uuid().optional(),
});
const askBody = z.object({
  question: z.string().trim().min(2).max(1000),
});

export const aiRouter = Router();
aiRouter.use(requireAuth);

aiRouter.get('/status', (_req, res) => sendSuccess(res, aiService.getAIStatus()));

aiRouter.post(
  '/reindex',
  validate({ body: reindexBody }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await reindexUserNotes(req.user!.id, req.body))
  )
);

aiRouter.post(
  '/notes/:id/summarize',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await aiService.summarizeNote(req.user!.id, String(req.params.id)))
  )
);

aiRouter.post(
  '/notes/:id/extract',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await aiService.extractKeyInfo(req.user!.id, String(req.params.id)))
  )
);

aiRouter.post(
  '/notes/:id/suggest-tags',
  validate({ params: uuidParam }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await aiService.suggestTags(req.user!.id, String(req.params.id)))
  )
);

aiRouter.post(
  '/ask',
  validate({ body: askBody }),
  asyncHandler(async (req, res) =>
    sendSuccess(res, await aiService.askKnowledgeBase(req.user!.id, req.body.question))
  )
);
